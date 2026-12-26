/*
 * Perfetto gift cards.
 * ------------------------------------------------------------
 * The restaurant's own gift cards: a code (PF-7KQ9-M2XD-W4HT, site/src/lib/giftcards.js)
 * and a balance kept here, in the kitchen database. No plastic and no card company.
 *
 * Where a card comes from: every card is tied to a payment or to an owner.
 *   - Bought on the website (/gift-cards): the buyer pays on Clover's payment page, and only
 *     once Clover confirms the payment (its notice, or the Worker finding the payment in
 *     Clover) is the code made and emailed: to the buyer, or to the person it's for, now or
 *     on the day chosen (with a copy to the buyer). Test mode: no payment, marked TEST.
 *   - Sold at the counter (kitchen app, Gift cards): rung up in Clover first as the "Gift
 *     card" item, then made here (staff or owners), shown on screen and emailed if wanted.
 *     Tonight's total sold is on the tab, to match Clover's.
 *   - Given by the owners (owner PIN): a comp, with a note saying why.
 * Spending it:
 *   - Online pickup and delivery (pickup-orders.js): the card pays like a promo, for the food
 *     before tax plus the tax on it, then the tip and delivery; whatever is left goes on the
 *     customer's card (giftSplit). What it pays is taken off when the order is placed (held
 *     while the customer is on Clover's payment page, and given back if they don't pay).
 *     Live mode records it in Clover with the "Gift card" tender, so Clover's sales add up.
 *   - Dining in (kitchen app): look up the code, take off an amount (and the tip), then close
 *     the check on the Clover device with External Gift Card (tenderName). Undo works the same night.
 * Taking money off a card is a single database step that only works while the balance
 * covers it, so a card can't be spent twice at once. Every change is kept (gift_card_uses).
 * Owners can cash out a card with less than $10 left (California law), and void a card.
 * The public balance check (/gift-cards) shows the balance only, and is limited per connection.
 *
 *   POST /giftcards/balance { code }          -> { balance }
 *   POST /giftcards/buy { amount, name, email, phone, toName, toEmail, message, sendOn }
 *                                             -> { pay, id } (live) or { ok, done } (test)
 *   GET  /giftcards/buy?id=                   -> { status: waiting | paid | unpaid, ... }
 *   GET  /giftcards/offer?for=list            -> { bonus: { spend, bonus, until, from, through, list } | null } (the owners'
 *                                                bonus offer; one for the email list only with for=list, its emails' link)
 *   GET  /kitchen/giftcards?q=                -> the Gift cards tab (kitchen.js)
 *   POST /kitchen/giftcards { action, ... }   -> lookup, use, undo, sell, comp, cashOut, void, refund, send
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { addDays, tehachapiNow } from "../../site/src/lib/pickup.js";
import { BONUS_MAX, BONUS_SPEND_MIN, BONUS_TERMS, LIST_OFFER, CASH_OUT_UNDER, CODE_ALPHABET, GIFT_AMOUNTS, GIFT_TERMS, bonusFor, GIFT_MAX, GIFT_MIN, SEND_DAYS_MAX, codeEnd, giftAmount, giftSplit, goodDates, normalizeCode, outsideDates } from "../../site/src/lib/giftcards.js";
import { database, hasDatabase, addLog, recentSends, recordSend, getSettings, setSetting, getOrder, setOrderFields, orderNumber } from "./store.js";
import { cloverReady, createCheckout, getPayment, paymentWentThrough, giftCardItem, giftTender, ordersBetween, paidCents, refundPayment } from "./clover.js";
import { notify, inBackground } from "./push.js";
import { bonusEmails, saveCustomer, stopBonusEmails } from "./promos.js";
import { clean, oneLine, escapeHtml, money, respond, nowFor, isEmail, isPhone, isDate, readJson, clientKey, sendEmail, senderFor, layout } from "./shared.js";

export { giftSplit, normalizeCode, codeEnd };

const site = (env) => String(env.SITE_URL || "https://perfettotehachapi.com").replace(/\/+$/, "");
const nowIso = () => new Date().toISOString();
const c = (dollars) => Math.round(Number(dollars || 0) * 100);
const d = (cents) => Math.round(Number(cents || 0)) / 100;
const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "";
const longDate = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const dayOf = (now) => tehachapiNow(now).date;

/** Balance checks per connection per hour (each one, right or wrong, counts) */
export const CHECKS_PER_HOUR = 20;
/** Gift card purchases per connection per hour */
export const BUYS_PER_HOUR = 6;
export const MESSAGE_MAX = 300;
/** A card bought online waits this long for its payment before it lapses */
const BUY_HOLD_MINUTES = 60;

export const GIFT_LINE = "Perfetto gift card";
export const balanceUrl = (env) => `${site(env)}/gift-cards#balance`;
export const giftImageUrl = (env) => `${site(env)}/email/gift-card.gif`;

/* ---------- codes ---------- */

/** A new code: 12 characters, 5 random bits each */
export function newCode() {
  const b = crypto.getRandomValues(new Uint8Array(12));
  const s = [...b].map((x) => CODE_ALPHABET[x & 31]).join("");
  return `PF-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

/* ---------- the database ---------- */

const cardRow = (r) => r && ({ ...r, amount: d(r.amount), balance: d(r.balance), test: !!r.test });
const useRow = (r) => r && ({ ...r, amount: d(r.amount), tip: d(r.tip) });

export async function getCard(env, code) {
  const k = normalizeCode(code);
  if (!k) return null;
  return cardRow(await (await database(env)).prepare("SELECT * FROM gift_cards WHERE code = ?1").bind(k).first());
}

async function cardUses(env, code, limit = 50) {
  const { results } = await (await database(env)).prepare("SELECT * FROM gift_card_uses WHERE code = ?1 ORDER BY id DESC LIMIT ?2").bind(code, limit).all();
  return results.map(useRow);
}

async function addUse(env, u, now) {
  const r = await (await database(env)).prepare("INSERT INTO gift_card_uses (code, at, date, kind, amount, tip, order_id, ref, who, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)")
    .bind(u.code, now.toISOString(), dayOf(now), u.kind, Math.round(u.amount), Math.round(u.tip || 0), u.order_id ?? null, u.ref || "", u.who || "", u.note || "").run();
  return Number(r.meta.last_row_id);
}

/**
 * Makes a card: { amount (dollars), source, buyer..., to..., message, send_on, created_by, note, test }.
 * Codes are random; on the (very unlikely) chance one is taken, another is drawn.
 */
async function insertCard(env, card, now) {
  const db = await database(env);
  for (let i = 0; i < 5; i++) {
    const code = newCode();
    try {
      await db.prepare("INSERT INTO gift_cards (code, created_at, amount, balance, source, buyer_name, buyer_email, buyer_phone, to_name, to_email, message, send_on, buy_id, payment_id, clover_order_id, created_by, note, test, valid_from, valid_through, offer_run) VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)")
        .bind(code, now.toISOString(), c(card.amount), card.source, card.buyer_name || "", card.buyer_email || "", card.buyer_phone || "", card.to_name || "", card.to_email || "", card.message || "", card.send_on || "",
          card.buy_id || null, card.payment_id || null, card.clover_order_id || null, card.created_by || "", card.note || "", card.test ? 1 : 0, card.valid_from || "", card.valid_through || "", card.offer_run || "").run();
    } catch (err) {
      if (/gift_cards_one_bonus/.test(err.message)) throw new Error("That subscriber already has this offer's bonus card");
      if (/UNIQUE|PRIMARY/i.test(err.message)) continue;
      throw err;
    }
    await addUse(env, { code, kind: card.source === "comp" || card.source === "bonus" ? "comp" : "bought", amount: c(card.amount), who: card.created_by || "Website", ref: card.payment_id || "", note: card.note || "" }, now);
    return getCard(env, code);
  }
  throw new Error("Couldn't make a new gift card code");
}

/**
 * Takes cents (and a tip in cents) off a card, in one step that only works while the balance
 * covers it. Returns { ok: true, useId, balance } or { ok: false, balance }.
 */
export async function takeFromCard(env, code, cents, use, now) {
  const db = await database(env);
  const total = Math.round(cents) + Math.round(use.tip || 0);
  if (!(total > 0)) return { ok: false, balance: null };
  const r = await db.prepare("UPDATE gift_cards SET balance = balance - ?2 WHERE code = ?1 AND status = 'active' AND balance >= ?2").bind(code, total).run();
  const card = await getCard(env, code);
  if (!(r.meta?.changes > 0)) return { ok: false, balance: card?.status === "active" ? card.balance : null };
  const useId = await addUse(env, { ...use, code, amount: -Math.round(cents), tip: Math.round(use.tip || 0) }, now);
  return { ok: true, useId, balance: card.balance };
}

/** Puts cents back on a card (an order cancelled, a checkout not paid, an undo). Returns the new balance. */
export async function putBack(env, code, cents, use, now) {
  const db = await database(env);
  if (!(Math.round(cents) > 0)) return null;
  await db.prepare("UPDATE gift_cards SET balance = balance + ?2 WHERE code = ?1").bind(code, Math.round(cents)).run();
  await addUse(env, { ...use, code, amount: Math.round(cents) }, now);
  return (await getCard(env, code))?.balance ?? null;
}

/** The order a gift card use paid for, once it's saved (a checkout's use is made before the order) */
export async function useForOrder(env, useId, orderId) {
  if (!useId) return;
  await (await database(env)).prepare("UPDATE gift_card_uses SET order_id = ?2 WHERE id = ?1").bind(useId, orderId).run();
}

/* ---------- online orders (pickup-orders.js) ---------- */

/**
 * Checks a gift card for an order (pickupTotals' totals): the card's split, or { error }.
 * expect (optional, dollars): what the page showed coming off the card. day: the pickup day.
 */
export async function giftForOrder(env, rawCode, totals, expect, day = dayOf(nowFor(env))) {
  const code = normalizeCode(rawCode);
  if (!code) return { error: "That gift card code isn't right. It looks like PF-XXXX-XXXX-XXXX." };
  const card = await getCard(env, code);
  if (!card || card.status !== "active") return { error: "We couldn't find that gift card. Check the code, or call us." };
  if (!!card.test !== (env.PICKUP_MODE !== "live")) return { error: "That gift card can't be used here." };
  if (!(card.balance > 0)) return { error: "That gift card has no balance left." };
  const closed = outsideDates(card.valid_from, card.valid_through, day);
  if (closed) return { error: closed };
  const split = giftSplit(totals, card.balance, DATA.pickup.taxRate);
  if (!split) return { error: "That gift card can't pay for this order." };
  if (typeof expect === "number" && c(expect) !== c(split.gift)) {
    return { error: `Your gift card's balance changed: it now pays ${money(split.gift)}. Please check your order and place it again.`, changed: true, balance: card.balance };
  }
  return { code, card, split };
}

/** Takes an order's gift card amount off the card (when it's placed, or held for Clover's payment page) */
export async function holdGift(env, code, split, ref, now) {
  return takeFromCard(env, code, c(split.gift), { kind: "online", ref, who: "Website", note: split.covers === "all" ? "Paid the whole order" : `Paid ${money(split.gift)}; the rest by card` }, now);
}

/** Gives an order's gift card amount back (a checkout that wasn't paid, or a cancelled order) */
export async function releaseGift(env, gift, why, now, who = "Website") {
  if (!gift?.code || !(c(gift.gift) > 0)) return null;
  return putBack(env, gift.code, c(gift.gift), { kind: "refund", ref: gift.ref || "", who, note: why }, now);
}

/** Every open checkout holding this card (the customer starting over): they give it back */
export async function checkoutsWithGift(env, code) {
  const { results } = await (await database(env)).prepare("SELECT id, order_json FROM checkouts WHERE status = 'open' AND order_json LIKE ?1").bind(`%"code":"${code}"%`).all();
  return results.map((r) => { try { return { id: r.id, gift: JSON.parse(r.order_json).gift }; } catch { return { id: r.id, gift: null }; } }).filter((x) => x.gift?.code === code);
}

/* ---------- the public balance check ---------- */

export async function handleGiftCards(request, env, origin, path, ctx) {
  if (!hasDatabase(env)) return respond(503, { error: "Gift cards aren't set up yet. Please call us." }, origin);
  const now = nowFor(env);
  // Cards scheduled for today go out (the 15-minute schedule does this too; the sandbox has no schedule)
  inBackground(ctx, sendDueCards(env, now).catch((err) => console.error("Sending scheduled gift cards failed:", err.message)));
  if (path === "/giftcards/balance") {
    if (request.method !== "POST") return respond(405, { error: "Method not allowed" }, origin);
    const who = clientKey(request);
    if (who && (await recentSends(env, "giftcheck", who, 60)) >= CHECKS_PER_HOUR) {
      return respond(429, { error: "Too many balance checks from here. Please try again in an hour, or ask us at the restaurant." }, origin);
    }
    if (who) await recordSend(env, "giftcheck", who);
    const body = (await readJson(request, 1000)) || {};
    const code = normalizeCode(body.code);
    if (!code) return respond(400, { error: "That code isn't right. It looks like PF-XXXX-XXXX-XXXX." }, origin);
    const card = await getCard(env, code);
    if (!card || card.status !== "active") return respond(404, { error: "We couldn't find that gift card. Check the code and try again." }, origin);
    // A bonus card's dates, and why it doesn't work today (if it doesn't)
    const dates = card.valid_from || card.valid_through ? { from: card.valid_from, through: card.valid_through, closed: outsideDates(card.valid_from, card.valid_through, dayOf(now)) } : {};
    return respond(200, { balance: card.balance, ...dates }, origin);
  }
  if (path === "/giftcards/offer") {
    // The bonus offer, if the owners have one on (the gift card page shows it); one for the email list only with its link
    const offer = await bonusOffer(env, dayOf(now));
    const shown = offer && (!forList(offer) || new URL(request.url).searchParams.get("for") === LIST_OFFER);
    return respond(200, { bonus: shown ? { spend: offer.spend, bonus: offer.bonus, until: offer.until || "", from: offer.from || "", through: offer.through || "", list: forList(offer) } : null }, origin);
  }
  if (path === "/giftcards/buy") {
    if (request.method === "POST") return startBuy(request, env, origin, ctx, now);
    if (request.method === "GET") return buyStatus(env, origin, ctx, new URL(request.url).searchParams.get("id"), now);
    return respond(405, { error: "Method not allowed" }, origin);
  }
  return respond(404, { error: "Not found" }, origin);
}

/* ---------- buying one online ---------- */

function randomKey() {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The buyer's form, checked: { buy } or { error, field } */
export function readBuy(body, today) {
  const amount = giftAmount(body?.amount);
  if (!amount) return { error: `Choose an amount from ${money(GIFT_MIN)} to ${money(GIFT_MAX)}, in whole dollars.`, field: "amount" };
  const name = oneLine(clean(body.name, 100));
  const email = oneLine(clean(body.email, 200));
  const phone = oneLine(clean(body.phone, 40));
  if (!name) return { error: "Please enter your name.", field: "name" };
  if (!isEmail(email)) return { error: "Please enter a valid email address.", field: "email" };
  if (phone && !isPhone(phone)) return { error: "Please enter a phone number we can reach you at, or leave it blank.", field: "phone" };
  const gift = body.forSomeone === true;
  const toName = gift ? oneLine(clean(body.toName, 100)) : "";
  const toEmail = gift ? oneLine(clean(body.toEmail, 200)) : "";
  const message = gift ? clean(body.message, MESSAGE_MAX) : "";
  let sendOn = gift ? String(body.sendOn || "") : "";
  if (gift && !toName) return { error: "Who is it for? Enter their name.", field: "toName" };
  if (gift && !isEmail(toEmail)) return { error: "Enter their email address, so we can send it to them.", field: "toEmail" };
  if (sendOn && (!isDate(sendOn) || sendOn < today)) return { error: "Choose today or a day coming up to send it.", field: "sendOn" };
  if (sendOn && sendOn > addDays(today, SEND_DAYS_MAX)) return { error: "Choose a day within the next year.", field: "sendOn" };
  if (sendOn === today) sendOn = "";
  return { buy: { amount, name, email, phone, toName, toEmail, message, sendOn, specials: body.specials === true } };
}

async function startBuy(request, env, origin, ctx, now) {
  const body = await readJson(request, 4000);
  if (!body || typeof body !== "object") return respond(400, { error: "Invalid request." }, origin);
  if (clean(body.website, 200)) return respond(200, { ok: true }, origin); // spam trap
  const r = readBuy(body, dayOf(now));
  if (r.error) return respond(400, { error: r.error, field: r.field }, origin);
  const live = env.PICKUP_MODE === "live";
  if (live && !cloverReady(env)) return respond(503, { error: "Card payments aren't working just now. Please try again later, or call us." }, origin);
  const who = clientKey(request);
  if (who && (await recentSends(env, "giftbuy", who, 60)) >= BUYS_PER_HOUR) {
    return respond(429, { error: `You've started several gift cards in the last hour. To buy more, please call us at ${DATA.info.phone}.` }, origin);
  }
  if (who) await recordSend(env, "giftbuy", who);
  const b = r.buy;
  // The bonus is settled now, before paying: what the page shows is what they get, even if the offer ends meanwhile
  const quote = await quoteBonus(env, b, body.offer === LIST_OFFER, dayOf(now));
  if (quote.error) return respond(409, { error: quote.error, field: "email", noBonus: true }, origin);
  // (A subscriber who came without the email's link gets a bonus the page didn't mention: that's fine)
  const surprise = quote.bonus?.run && body.offer !== LIST_OFFER && !body.expectBonus;
  if (typeof body.expectBonus === "number" && !surprise && body.expectBonus !== (quote.bonus?.amount || 0)) {
    return respond(409, { error: quote.bonus ? `The bonus offer just changed: this gift card now comes with a ${money(quote.bonus.amount)} bonus card. Please check it and try again.` : "The bonus offer has ended, so this gift card doesn't come with a bonus card. You can still buy it.", bonusChanged: true }, origin);
  }
  b.bonus = quote.bonus;
  const id = randomKey();
  const db = await database(env);
  await db.prepare("INSERT INTO gift_card_buys (id, created_at, amount, data) VALUES (?1, ?2, ?3, ?4)").bind(id, now.toISOString(), c(b.amount), JSON.stringify(b)).run();

  // Test mode: no payment; the card is made now, marked TEST
  if (!live) {
    const card = await issueCard(env, ctx, { id, data: b, amount: c(b.amount) }, null, null, now, true);
    return respond(200, { ok: true, test: true, done: doneBody(env, card, card.bonusCard) }, origin);
  }

  const back = `${site(env)}/gift-cards?bought=${encodeURIComponent(id)}`;
  const itemId = await giftItemId(env);
  const item = itemId ? { id: itemId } : null;
  const line = (ref) => ({
    name: `${GIFT_LINE} ${money(b.amount)}`, price: c(b.amount), unitQty: 1,
    note: (b.toName ? `For ${b.toName}${b.sendOn ? `, sent ${b.sendOn}` : ""}` : "Gift card").slice(0, 120),
    ...(ref ? { itemRefUuid: ref } : {}),
  });
  let page;
  try {
    try {
      page = await createCheckout(env, { name: b.name, email: b.email, phone: b.phone }, [line(item?.id)], { success: back, failure: back + "&failed=1", cancel: back + "&cancelled=1" });
    } catch (err) {
      if (!item) throw err;
      console.error("Clover's payment page with the Gift card item didn't open; trying without it:", err.message);
      page = await createCheckout(env, { name: b.name, email: b.email, phone: b.phone }, [line(null)], { success: back, failure: back + "&failed=1", cancel: back + "&cancelled=1" });
    }
  } catch (err) {
    console.error("Clover's payment page for a gift card didn't open:", err.message);
    await db.prepare("UPDATE gift_card_buys SET status = 'failed' WHERE id = ?1").bind(id).run();
    return respond(502, { error: `We couldn't open the payment page. Please try again, or call us at ${DATA.info.phone}.` }, origin);
  }
  await db.prepare("UPDATE gift_card_buys SET session_id = ?2, href = ?3 WHERE id = ?1").bind(id, page.sessionId, page.href).run();
  return respond(200, { ok: true, pay: page.href, id }, origin);
}

async function getBuy(env, id) {
  const r = await (await database(env)).prepare("SELECT * FROM gift_card_buys WHERE id = ?1").bind(String(id || "")).first();
  if (!r) return null;
  let data = {};
  try { data = JSON.parse(r.data); } catch { /* keep empty */ }
  return { ...r, data };
}

/** What the page shows once the card is made: never the code (it's in the email) */
const doneBody = (env, card, bonus = null) => ({
  bonus: bonus ? bonus.amount : 0, ...(bonus?.valid_through || bonus?.valid_from ? { bonusGood: goodDates(bonus.valid_from, bonus.valid_through) } : {}),
  amount: card.amount, toName: card.to_name || "", toEmail: card.to_email || "", email: card.buyer_email,
  // sent: on its way (now, or already sent on its day); false while it waits for its day
  sendOn: card.send_on || "", sent: !!card.sent_at || !card.send_on || card.send_on <= dayOf(nowFor(env)), test: card.test,
});

const LOOK_AFTER_MS = 10_000;
const LOOK_EVERY_MS = 8_000;

/**
 * The "Gift card" item's id in Clover (clover.js giftCardItem: found, or made non-revenue),
 * looked up once and kept in the settings; tried again the next day if Clover won't.
 * Live only; null in test mode or without Clover.
 */
export async function giftItemId(env) {
  if (env.PICKUP_MODE !== "live" || !cloverReady(env)) return null;
  const kept = (await getSettings(env)).cloverGiftItem;
  if (kept?.id) return kept.id;
  const today = new Date().toISOString().slice(0, 10);
  if (kept?.failed === today) return null;
  try {
    const it = await giftCardItem(env);
    await setSetting(env, "cloverGiftItem", { id: it.id, name: it.name, isRevenue: it.isRevenue });
    if (it.made) await addLog(env, "Website", 'Added a "Gift card" item to Clover (non-revenue, price entered at the register)');
    else if (it.fixed) await addLog(env, "Website", `Set Clover's "${it.name}" item to non-revenue`);
    return it.id;
  } catch (err) {
    console.error("Couldn't find or make the Gift card item in Clover:", err.message);
    await setSetting(env, "cloverGiftItem", { failed: today, error: String(err.message).slice(0, 160) });
    return null;
  }
}

/**
 * What staff tap on the Clover device to close a check paid with a Perfetto gift card: the tender's
 * name as Clover has it (Clover's own "External Gift Card", here), once the order system has found it
 */
export const tenderName = (settings) => settings?.cloverGiftTender?.label || "External Gift Card";

/**
 * The "Gift card" tender's id in Clover (clover.js giftTender), looked up (or made) once and
 * kept in the settings; tried again the next day if Clover won't.
 */
export async function giftTenderId(env) {
  const s = await getSettings(env);
  const kept = s.cloverGiftTender;
  if (kept?.id) return kept.id;
  const today = new Date().toISOString().slice(0, 10);
  if (kept?.failed === today) return null;
  try {
    const t = await giftTender(env);
    await setSetting(env, "cloverGiftTender", { id: t.id, label: t.label, made: t.made });
    if (t.made) await addLog(env, "Website", `Added a "${t.label}" tender to Clover, for closing checks paid with a Perfetto gift card`);
    return t.id;
  } catch (err) {
    console.error("Couldn't find or make the Gift card tender in Clover:", err.message);
    await setSetting(env, "cloverGiftTender", { failed: today, error: err.message.slice(0, 160) });
    return null;
  }
}

async function buyStatus(env, origin, ctx, id, now) {
  let b = await getBuy(env, clean(id, 64));
  if (!b) return respond(404, { error: "We couldn't find that gift card." }, origin);
  // Clover's notice hasn't come: look for the payment in Clover, a little while after they're back, at most every few seconds
  if (b.status === "open" && b.session_id && cloverReady(env) && now.getTime() - Date.parse(b.created_at) >= LOOK_AFTER_MS) {
    const claimed = await (await database(env)).prepare("UPDATE gift_card_buys SET checked_at = ?2 WHERE id = ?1 AND (checked_at IS NULL OR checked_at < ?3)")
      .bind(b.id, now.toISOString(), new Date(now.getTime() - LOOK_EVERY_MS).toISOString()).run();
    if (claimed.meta?.changes > 0) {
      try {
        if (await findBuyPayment(env, ctx, b, now)) b = await getBuy(env, b.id);
      } catch (err) { console.error("Couldn't look for the gift card payment in Clover:", err.message); }
    }
  }
  if (b.status === "paid" && b.code) {
    const bonus = cardRow(await (await database(env)).prepare("SELECT * FROM gift_cards WHERE buy_id = ?1 AND source = 'bonus'").bind(b.id).first());
    return respond(200, { status: "paid", done: doneBody(env, await getCard(env, b.code), bonus) }, origin);
  }
  if (b.status === "open" || b.status === "issuing") {
    if (now.getTime() - Date.parse(b.created_at) > BUY_HOLD_MINUTES * 60e3) return respond(200, { status: "unpaid" }, origin);
    return respond(200, { status: "waiting", amount: d(b.amount) }, origin);
  }
  return respond(200, { status: "unpaid" }, origin);
}

/** Clover's payment page makes an order of the one gift card line: the buy's payment is the one paid for its amount */
async function findBuyPayment(env, ctx, b, now) {
  const from = Date.parse(b.created_at) - 2 * 60e3;
  const orders = await ordersBetween(env, from, now.getTime() + 5 * 60e3);
  const want = `${GIFT_LINE} ${money(d(b.amount))}`.toLowerCase();
  const db = await database(env);
  for (const o of orders) {
    const lines = o.lineItems?.elements || [];
    if (lines.length !== 1 || String(lines[0].name || "").trim().toLowerCase() !== want) continue;
    for (const p of o.payments?.elements || []) {
      if (!p?.id || !paymentWentThrough(p) || paidCents(p) !== b.amount) continue;
      const used = await db.prepare("SELECT 1 FROM gift_card_buys WHERE payment_id = ?1").bind(p.id).first();
      if (used) continue;
      const card = await issueCard(env, ctx, b, p.id, { ...p, order: { id: o.id } }, now, false);
      if (card) { console.log(`Clover: found the payment for gift card buy ${b.id} without its payment notice`); return true; }
    }
  }
  return false;
}

/**
 * Clover's payment notice for a gift card's payment page (from handleCloverWebhook, after the
 * signature and merchant checks). Returns [status, text] for Clover, or null if it isn't one.
 */
export async function giftPaymentNotice(env, ctx, sessionId, n, signed, now) {
  const r = await (await database(env)).prepare("SELECT id FROM gift_card_buys WHERE session_id = ?1").bind(String(sessionId)).first();
  if (!r) return null;
  const b = await getBuy(env, r.id);
  if (b.status === "paid") return [200, "Already done"];
  if (!n.paymentId) return [400, "No payment"];
  let payment = null;
  if (env.CLOVER_API_TOKEN && env.CLOVER_MERCHANT_ID) {
    try {
      payment = await getPayment(env, n.paymentId);
      if (payment === null && !signed) return [400, "No such payment"];
    } catch (err) {
      console.error("Couldn't check the gift card payment with Clover:", err.message);
      if (!signed) return [503, "Couldn't check the payment"];
    }
  } else if (!signed) return [503, "Can't check the payment"];
  if (payment && !paymentWentThrough(payment)) return [200, "Payment didn't go through"];
  const card = await issueCard(env, ctx, b, n.paymentId, payment, now, false);
  return [200, card ? "OK" : "Already done"];
}

/**
 * Makes the card for a paid buy (once: Clover's notice and the Worker's own look can come at
 * once), sends the emails and tells the owners' phones. Returns the card, or null if another
 * caller made it.
 */
async function issueCard(env, ctx, b, paymentId, payment, now, test) {
  const db = await database(env);
  const moved = await db.prepare("UPDATE gift_card_buys SET status = 'issuing' WHERE id = ?1 AND status = 'open'").bind(b.id).run();
  if (!(moved.meta?.changes > 0)) return null;
  const paid = payment ? paidCents(payment) : b.amount;
  if (payment && paid !== b.amount) console.error(`A ${money(d(b.amount))} gift card was paid ${money(d(paid))} (buy ${b.id})`);
  let card;
  try {
    const x = b.data;
    card = await insertCard(env, {
      amount: d(b.amount), source: "online", buyer_name: x.name, buyer_email: x.email, buyer_phone: x.phone,
      to_name: x.toName, to_email: x.toEmail, message: x.message, send_on: x.sendOn, buy_id: b.id,
      payment_id: paymentId, clover_order_id: payment?.order?.id || null, created_by: "Website", test,
    }, now);
  } catch (err) {
    await db.prepare("UPDATE gift_card_buys SET status = 'open' WHERE id = ?1").bind(b.id).run();
    throw err;
  }
  await db.prepare("UPDATE gift_card_buys SET status = 'paid', code = ?2, payment_id = ?3 WHERE id = ?1").bind(b.id, card.code, paymentId).run();
  // The owners' bonus offer: a bonus card for the buyer, as it was when they went to pay
  let bonus = null;
  try { bonus = await bonusCard(env, card, "Website", now, test, b.id, b.data.bonus); } catch (err) { console.error(`Bonus card for ${codeEnd(card.code)} failed:`, err.message); }
  const words = `${test ? "TEST " : ""}Gift card ${money(card.amount)} bought online by ${card.buyer_name}${card.to_name ? ` for ${card.to_name}` : ""} (${codeEnd(card.code)})${bonus ? `, with a ${money(bonus.amount)} bonus card (${codeEnd(bonus.code)})` : ""}`;
  await addLog(env, "Website", words);
  // The buyer joins the customer list, and the email list if they ticked the box (as with pickup orders)
  try { await saveCustomer(env, { name: card.buyer_name, email: card.buyer_email, phone: card.buyer_phone || "" }, b.data.specials === true, now, "giftcard"); }
  catch (err) { console.error("Couldn't save the gift card buyer:", err.message); }
  await inBackground(ctx, Promise.all([
    notify(env, { title: `Gift card sold online${test ? " (test)" : ""}`, body: words, tag: `gift-${card.code}`, url: "#gifts" }),
    sendCardEmails(env, card, now),
    bonus ? send(env, bonus.buyer_email, cardEmail(env, bonus)) : null,
  ]).catch((err) => console.error("Gift card notice or emails failed:", err.message)));
  card.bonusCard = bonus;
  return card;
}

/* ---------- the owners' bonus offer ---------- */

/** The bonus offer if it's on today: { on, spend, bonus, until } or null */
export async function bonusOffer(env, today) {
  const o = (await getSettings(env)).giftBonus;
  return o && bonusFor(o, Infinity, today) ? o : null;
}

/** Only for people on the email list, buying online with the address that's on it (or for everyone) */
const forList = (offer) => offer?.audience === "list";
/** The gift card page's link in promo emails */
export const bonusLink = (env) => `${site(env)}/gift-cards?offer=${LIST_OFFER}`;

/** What a gift card of this amount earns, kept with the purchase: { amount, spend, bonus, from, through, run } or null */
function bonusTerms(offer, amount, today) {
  const total = bonusFor(offer, amount, today);
  return total ? { amount: total, spend: offer.spend, bonus: offer.bonus, from: offer.from || "", through: offer.through || "", run: forList(offer) ? offer.run : "" } : null;
}

/**
 * The bonus a purchase on the website will get: { bonus: terms or null }, or { error } when the
 * offer is for the email list and this address isn't on it, or has had its bonus.
 * viaLink: they came with the email's link, so the page promised it and says why not. Without
 * it the page doesn't mention a list offer, but a subscriber buying with their address still gets it.
 */
async function quoteBonus(env, buy, viaLink, today) {
  const offer = await bonusOffer(env, today);
  const terms = bonusTerms(offer, buy.amount, today);
  if (!terms || !forList(offer)) return { bonus: terms };
  const db = await database(env);
  const email = buy.email.toLowerCase();
  const on = await db.prepare("SELECT 1 AS x FROM contacts WHERE email = ?1 AND list = 'subscribed'").bind(email).first();
  if (!on) return !viaLink ? { bonus: null } : { error: "This bonus is for people on our email list, and that email address isn't on it. Use the address our email came to, or buy the gift card without the bonus." };
  const had = await db.prepare("SELECT 1 AS x FROM gift_cards WHERE source = 'bonus' AND status = 'active' AND offer_run = ?1 AND lower(buyer_email) = ?2").bind(terms.run, email).first();
  if (had) return !viaLink ? { bonus: null } : { error: "That email address already got its bonus card from this offer (it's one per person). You can still buy the gift card without a bonus." };
  return { bonus: terms };
}

/**
 * The bonus card a gift card bought earns (the owners' offer), for the buyer: made and
 * returned, or null when there's none. Emailed by the caller. terms: what the purchase was
 * promised (quoteBonus); without it (sold at the counter), the offer now, if it's for everyone.
 */
async function bonusCard(env, card, who, now, test, buyId = null, terms = undefined) {
  if (terms === undefined) {
    const offer = await bonusOffer(env, dayOf(now));
    terms = forList(offer) ? null : bonusTerms(offer, card.amount, dayOf(now));
  }
  if (!terms) return null;
  return insertCard(env, {
    amount: terms.amount, valid_from: terms.from, valid_through: terms.through, offer_run: terms.run, source: "bonus", buyer_name: card.buyer_name, buyer_email: card.buyer_email, buyer_phone: card.buyer_phone,
    created_by: who, note: `Bonus with ${codeEnd(card.code)} (${money(terms.bonus)} for every ${money(terms.spend)})`, test, buy_id: buyId,
  }, now);
}

/* ---------- the emails ---------- */

/** "Perfetto Gift Cards <giftcards@...>", on the pickup sender's domain ("Perfetto SANDBOX Gift Cards" in the sandbox) */
export function giftSender(env) {
  const base = senderFor(env, "pickup");
  const m = /^\s*(.*?)\s*<[^@>]+@([^>]+)>\s*$/.exec(base);
  if (!m) return base;
  return `${m[1].replace(/\s*(Pickup Orders|Pickup)\s*$/i, "") || "Perfetto"} Gift Cards <giftcards@${m[2]}>`;
}
const from = giftSender;
/** "JANUARY 31, 2027" */
const goodDay = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).toUpperCase();
const inbox = (env) => String(env.CATERING_TO_EMAIL || DATA.info.orderEmail || "").split(",").map((s) => s.trim()).filter(Boolean);

/**
 * The gift card itself, as an email: the card sliding out of its envelope (an animated
 * picture), then the amount, the code, the message and how to use it, as text. The
 * picture has no amount on it, so the one picture serves every card.
 */
export function cardEmail(env, card, { copy = false } = {}) {
  const forSomeone = !!card.to_email;
  const to = firstName(card.to_name);
  const fromWho = firstName(card.buyer_name) || card.buyer_name;
  const isBonus = card.source === "bonus";
  // A bonus card's dates: the expiration in capitals, beside the code (California Civil Code 1749.5: at least 10 point, on the front)
  const from = card.valid_from ? `GOOD STARTING ${goodDay(card.valid_from)}` : "";
  const expires = card.valid_through ? `EXPIRES ${goodDay(card.valid_through)}` : "";
  const terms = expires ? BONUS_TERMS : GIFT_TERMS;
  const subject = (card.test ? "TEST: " : "") + (isBonus ? `Your ${money(card.amount)} Perfetto bonus card` : copy
    ? `Your Perfetto gift card for ${card.to_name}${card.sent_at || !card.send_on ? " is on its way" : ` arrives ${longDate(card.send_on)}`}`
    : forSomeone ? `${fromWho} sent you a Perfetto gift card` : `Your Perfetto gift card`);
  const hello = isBonus
    ? `Thank you${card.buyer_name ? `, ${escapeHtml(firstName(card.buyer_name))}` : ""}, for giving Perfetto! Here's a ${escapeHtml(money(card.amount))} bonus card, just for you.`
    : copy
    ? `Here's your copy of the gift card for ${escapeHtml(card.to_name)}${card.send_on && !card.sent_at ? `. We'll email it to them on ${escapeHtml(longDate(card.send_on))}` : `. We just emailed it to them`}.`
    : forSomeone ? `${escapeHtml(to ? `${to}, ` : "")}${escapeHtml(card.buyer_name)} sent you dinner at Perfetto.` : `Thank you${card.buyer_name ? `, ${escapeHtml(firstName(card.buyer_name))}` : ""}! Here's your gift card.`;
  const msg = card.message ? `
          <tr><td style="padding:0 32px 26px;">
            <p style="margin:0;font-family:Georgia,'Times New Roman',serif;font-style:italic;font-size:19px;line-height:1.5;color:#1C1612;text-align:center;">“${escapeHtml(card.message).replace(/\n/g, "<br>")}”</p>
            ${forSomeone ? `<p style="margin:10px 0 0;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#87652A;text-align:center;">From ${escapeHtml(card.buyer_name)}</p>` : ""}
          </td></tr>` : "";
  const button = (href, label, dark) => `<a href="${escapeHtml(href)}" style="display:inline-block;margin:4px 6px;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:bold;font-size:15px;${dark ? "background:#1C1612;color:#F3EADC;" : "background:#ffffff;color:#1C1612;border:1px solid #d9cbb3;"}">${label}</a>`;
  const html = `<!doctype html><html><head><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"></head>
<body style="margin:0;padding:0;background:#F3EADC;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3EADC;">
  <tr><td align="center" style="padding:28px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FBF6EE;border-radius:18px;overflow:hidden;font-family:Helvetica,Arial,sans-serif;color:#1C1612;">
      ${card.test ? `<tr><td style="background:#fff4cc;padding:10px 20px;font-size:14px;"><strong>Test gift card:</strong> made in the sandbox; nothing was charged.</td></tr>` : ""}
      <tr><td style="padding:0;background:#F3EADC;"><img src="${escapeHtml(giftImageUrl(env))}" width="560" alt="A Perfetto gift card slides out of its envelope" style="display:block;width:100%;max-width:560px;height:auto;border:0;"></td></tr>
      <tr><td style="padding:30px 32px 6px;text-align:center;">
        <p style="margin:0 0 6px;font-family:Georgia,serif;font-style:italic;font-size:22px;color:#87652A;">Perfetto</p>
        <p style="margin:0 0 18px;font-size:16px;line-height:1.55;color:#62564C;">${hello}</p>
        <p style="margin:0;font-size:12px;letter-spacing:0.16em;text-transform:uppercase;color:#87652A;">${isBonus ? "Bonus card" : "Gift card"}</p>
        <p style="margin:2px 0 18px;font-family:Georgia,serif;font-size:56px;line-height:1.1;color:#1C1612;">${money(card.amount)}</p>
      </td></tr>
      <tr><td style="padding:0 32px 26px;text-align:center;">
        <p style="margin:0 0 8px;font-size:12px;letter-spacing:0.16em;text-transform:uppercase;color:#62564C;">Your code</p>
        <p style="margin:0;display:inline-block;background:#0F0C0A;color:#D3AE6B;border-radius:12px;padding:14px 22px;font-family:'Courier New',Courier,monospace;font-size:24px;letter-spacing:0.08em;font-weight:bold;">${escapeHtml(card.code)}</p>
        ${[from, expires].filter(Boolean).map((t) => `<p style="margin:12px 0 0;font-size:18px;line-height:1.3;font-weight:bold;color:#1C1612;">${t}</p>`).join("")}
      </td></tr>
      ${msg}
      <tr><td style="padding:0 32px 26px;text-align:center;">
        ${button(`${site(env)}/pickup`, "Order pickup", true)}${button(balanceUrl(env), "Check balance", false)}
      </td></tr>
      <tr><td style="padding:22px 32px 26px;border-top:1px solid #eee3d1;font-size:14px;line-height:1.6;color:#62564C;">
        <strong style="color:#1C1612;">How to use it</strong><br>
        Dining in: show this email (or the code) when you pay.<br>
        Pickup orders: enter the code at checkout on our website.<br>
        ${expires ? "What you don't spend stays on the card until it expires." : "What you don't spend stays on the card."}
        <span style="display:block;margin-top:10px;font-size:12px;line-height:1.5;color:#8a7d72;">${escapeHtml(terms)}</span>
      </td></tr>
      <tr><td style="padding:16px 32px 22px;background:#F5EEE3;font-size:12px;color:#62564C;text-align:center;">
        ${escapeHtml(DATA.info.name)} · ${escapeHtml(DATA.info.address)}, ${escapeHtml(DATA.info.city)} · ${escapeHtml(DATA.info.phone)}
      </td></tr>
    </table>
  </td></tr>
</table></body></html>`;
  const text = `${copy ? `Your copy of the gift card for ${card.to_name}.` : forSomeone ? `${card.buyer_name} sent you a Perfetto gift card.` : isBonus ? "Your Perfetto bonus card." : "Your Perfetto gift card."}\n\n` +
    `Amount: ${money(card.amount)}\nCode: ${card.code}\n${[from, expires].filter(Boolean).map((t) => t + "\n").join("")}${card.message ? `\n"${card.message}"\n` : ""}\n` +
    `Dining in: show the code when you pay. Pickup orders: enter it at checkout on ${site(env)}/pickup\nCheck your balance: ${balanceUrl(env)}\n\n${terms}\n\n${DATA.info.name}, ${DATA.info.address}, ${DATA.info.city} · ${DATA.info.phone}`;
  return { subject, html, text };
}

async function send(env, to, m) {
  if (!env.RESEND_API_KEY || !from(env)) throw new Error("Email isn't set up yet.");
  await sendEmail(env.RESEND_API_KEY, { from: from(env), to: [to], reply_to: inbox(env), ...m });
}

/**
 * A new card's emails: to the person it's for (unless it's for later: then the schedule
 * sends it on the day), and the buyer's copy. A card for the buyer themselves is one email.
 * Never fails; what went out is noted on the card.
 */
export async function sendCardEmails(env, card, now) {
  const db = await database(env);
  const today = dayOf(now);
  const later = !!card.to_email && card.send_on && card.send_on > today;
  try {
    if (card.to_email && !later) {
      await send(env, card.to_email, cardEmail(env, card));
      card.sent_at = now.toISOString();
      await db.prepare("UPDATE gift_cards SET sent_at = ?2, send_error = NULL WHERE code = ?1").bind(card.code, card.sent_at).run();
    }
    if (card.buyer_email) {
      await send(env, card.buyer_email, cardEmail(env, card, { copy: !!card.to_email }));
      await db.prepare("UPDATE gift_cards SET receipt_at = ?2 WHERE code = ?1").bind(card.code, now.toISOString()).run();
      if (!card.to_email) await db.prepare("UPDATE gift_cards SET sent_at = ?2 WHERE code = ?1").bind(card.code, now.toISOString()).run();
    }
  } catch (err) {
    console.error(`Gift card ${codeEnd(card.code)} email failed:`, err.message);
    await db.prepare("UPDATE gift_cards SET send_error = ?2 WHERE code = ?1").bind(card.code, err.message.slice(0, 200)).run();
  }
}

/** To the buyer, when a card they scheduled goes out: "Your gift to Maria was delivered" */
export function deliveredEmail(env, card) {
  const subject = `Your gift card for ${card.to_name} was delivered`;
  const words = `Your ${money(card.amount)} Perfetto gift card for ${card.to_name} was emailed to ${card.to_email} today, just as you planned.`;
  return {
    subject,
    html: layout(subject, `<p style="margin:0 0 14px;">Hi ${escapeHtml(firstName(card.buyer_name))},</p><p style="margin:0 0 14px;">${escapeHtml(words)}</p><p style="margin:0;">Thank you for sharing Perfetto. Grazie!</p>`),
    text: `Hi ${firstName(card.buyer_name)},\n\n${words}\n\nThank you for sharing Perfetto. Grazie!`,
  };
}

/** Cards scheduled for today or before that haven't gone out (every 15 minutes, and when a gift card page is used) */
export async function sendDueCards(env, now = nowFor(env)) {
  if (!hasDatabase(env)) return 0;
  const db = await database(env);
  const { results } = await db.prepare("SELECT * FROM gift_cards WHERE status = 'active' AND to_email != '' AND sent_at IS NULL AND send_on != '' AND send_on <= ?1 AND (send_error IS NULL OR send_error NOT LIKE 'tried:%') LIMIT 10").bind(dayOf(now)).all();
  let n = 0;
  for (const r of results) {
    const card = cardRow(r);
    // Taken first, so two runs at once don't both send it
    const took = await db.prepare("UPDATE gift_cards SET sent_at = ?2 WHERE code = ?1 AND sent_at IS NULL").bind(card.code, now.toISOString()).run();
    if (!(took.meta?.changes > 0)) continue;
    try {
      await send(env, card.to_email, cardEmail(env, card));
      n++;
      // The buyer hears it went out (a note, not a failure if it doesn't)
      if (card.buyer_email && card.buyer_email !== card.to_email) await send(env, card.buyer_email, deliveredEmail(env, card)).catch((err) => console.error(`Gift card ${codeEnd(card.code)} delivered note failed:`, err.message));
    } catch (err) {
      console.error(`Scheduled gift card ${codeEnd(card.code)} failed:`, err.message);
      await db.prepare("UPDATE gift_cards SET sent_at = NULL, send_error = ?2 WHERE code = ?1").bind(card.code, ("tried: " + err.message).slice(0, 200)).run();
    }
  }
  return n;
}

/* ---------- the kitchen app's Gift cards tab ---------- */

const KINDS = { bought: "Bought", comp: "Given", online: "Online order", "dine-in": "Dining in", refund: "Put back", undo: "Undone", "cash-out": "Cashed out", void: "Voided", refunded: "Refunded to their card" };

/** A card as the tab shows it. Staff see the balance and tonight's uses, not who bought it. */
function cardForTab(card, uses, role, today) {
  const owner = role === "owner";
  return {
    code: card.code, amount: card.amount, balance: card.balance, status: card.status, source: card.source, test: card.test,
    created_at: card.created_at, cashOut: card.status === "active" && card.balance > 0 && card.balance < CASH_OUT_UNDER && !card.valid_through,
    good: goodDates(card.valid_from, card.valid_through), closed: outsideDates(card.valid_from, card.valid_through, today),
    ...(owner ? {
      buyer_name: card.buyer_name, buyer_email: card.buyer_email, buyer_phone: card.buyer_phone, to_name: card.to_name, to_email: card.to_email,
      message: card.message, send_on: card.send_on, sent_at: card.sent_at, send_error: card.send_error, created_by: card.created_by, note: card.note, payment_id: card.payment_id,
      refundable: refundable(card), refunded: card.refunded ? d(card.refunded) : 0, from: card.valid_from, through: card.valid_through,
    } : { to_name: card.to_name }),
    uses: uses.filter((u) => owner || u.date === today).map((u) => ({
      id: u.id, at: u.at, date: u.date, kind: u.kind, label: KINDS[u.kind] || u.kind, amount: u.amount, tip: u.tip, who: u.who, note: u.note, order_id: u.order_id,
      undone: !!u.undone_at, canUndo: u.kind === "dine-in" && !u.undone_at && u.date === today,
    })),
  };
}

/** The owners' activity list: what each filter shows (gift_card_uses kinds) */
const ACTIVITY = {
  all: null, sold: ["bought"], given: ["comp"], used: ["dine-in", "online"], back: ["refund", "undo"], cashout: ["cash-out"], void: ["void", "refunded"],
};

/** The owners' cards in groups: what each lists (?1: today). A bonus card past its last day has nothing to spend. */
const OPEN = "(g.status = 'active' AND g.balance > 0 AND (g.valid_through = '' OR g.valid_through >= ?1))";
const GROUPS = {
  open: OPEN, // money left on it
  unused: `(${OPEN} AND g.balance = g.amount)`, // never used
  mail: "(g.status = 'active' AND g.to_email != '' AND g.sent_at IS NULL AND (g.send_on > ?1 OR g.send_error IS NOT NULL))", // its email is for a later day, or didn't go out
  spent: `(NOT ${OPEN})`, // used up, voided or expired
};

/** Gift cards sold and used in each of the last 12 months, this one last: { month: "2026-12", sold, used } in dollars */
async function giftMonths(db, today, test) {
  const [y, m] = today.split("-").map(Number);
  const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(y, m - 12 + i, 1)).toISOString().slice(0, 7));
  const { results } = await db.prepare(
    "SELECT substr(u.date, 1, 7) AS month, SUM(CASE WHEN u.kind = 'bought' THEN u.amount ELSE 0 END) AS sold, SUM(CASE WHEN u.kind = 'dine-in' THEN u.tip - u.amount WHEN u.kind != 'bought' THEN -u.amount ELSE 0 END) AS used " +
    "FROM gift_card_uses u JOIN gift_cards g ON g.code = u.code WHERE u.date >= ?1 AND g.test = ?2 AND u.kind IN ('bought', 'dine-in', 'online', 'refund') AND (u.kind != 'dine-in' OR u.undone_at IS NULL) GROUP BY 1"
  ).bind(`${months[0]}-01`, test).all();
  const at = new Map(results.map((r) => [r.month, r]));
  return months.map((month) => ({ month, sold: d(at.get(month)?.sold || 0), used: d(at.get(month)?.used || 0) }));
}

/** How the bonus offer has done since it began: bonus cards given, what's been spent of them, and gift cards sold; null with no offer */
async function bonusResults(db, offer, test) {
  if (!offer?.run) return null;
  const b = await db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS given, COALESCE(SUM(CASE WHEN status = 'active' THEN amount - balance ELSE 0 END), 0) AS used FROM gift_cards WHERE source = 'bonus' AND test = ?1 AND created_at >= ?2").bind(test, offer.run).first();
  const s = await db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS sold FROM gift_cards WHERE source IN ('online', 'counter') AND test = ?1 AND created_at >= ?2").bind(test, offer.run).first();
  return { since: dayOf(new Date(offer.run)), cards: Number(b.n), given: d(b.given), used: d(b.used), sold: Number(s.n), soldAmount: d(s.sold) };
}

/**
 * The Gift cards tab: a day's uses and totals (today, or an earlier day for the owners);
 * for the owners, the cards (one of GROUPS, or a search: q), what's outstanding, the last 12
 * months, and every card's activity (filter kind, the latest limit of it).
 * opts: { date, show, kind, limit }
 */
export async function giftCardsScreen(env, role, q, now, opts = {}) {
  const db = await database(env);
  const today = dayOf(now);
  const owner = role === "owner";
  const shown = owner && isDate(String(opts.date || "")) && opts.date <= today ? opts.date : today;
  await sendDueCards(env, now).catch((err) => console.error("Sending scheduled gift cards failed:", err.message));
  // Clover's Gift card item (counter sales) and Gift card tender (closing a check paid with a card), set up once
  if (role === "owner" && env.PICKUP_MODE === "live" && cloverReady(env)) {
    await Promise.all([
      giftItemId(env).catch((err) => console.error("Gift card item:", err.message)),
      giftTenderId(env).catch((err) => console.error("Gift card tender:", err.message)),
    ]);
  }
  const { results: tonight } = await db.prepare("SELECT u.*, g.to_name, g.buyer_name FROM gift_card_uses u JOIN gift_cards g ON g.code = u.code WHERE u.date = ?1 ORDER BY u.id DESC LIMIT 300").bind(shown).all();
  const sum = (kind) => tonight.filter((u) => u.kind === kind && !u.undone_at).reduce((n, u) => n + Math.abs(u.amount), 0);
  const totals = {
    sold: d(tonight.filter((u) => u.kind === "bought").reduce((n, u) => n + u.amount, 0)),
    soldCounter: d(tonight.filter((u) => u.kind === "bought" && u.who !== "Website").reduce((n, u) => n + u.amount, 0)),
    dineIn: d(sum("dine-in")),
    dineInTips: d(tonight.filter((u) => u.kind === "dine-in" && !u.undone_at).reduce((n, u) => n + u.tip, 0)),
    online: d(tonight.filter((u) => u.kind === "online").reduce((n, u) => n - u.amount, 0) - tonight.filter((u) => u.kind === "refund").reduce((n, u) => n + u.amount, 0)),
    comps: d(sum("comp")),
    cashOut: d(sum("cash-out")),
  };
  const useForList = (u) => ({
    id: u.id, code: u.code, end: codeEnd(u.code), at: u.at, date: u.date, kind: u.kind, label: KINDS[u.kind] || u.kind, amount: d(u.amount), tip: d(u.tip), who: u.who, note: u.note,
    order_id: u.order_id, undone: !!u.undone_at, canUndo: u.kind === "dine-in" && !u.undone_at && u.date === today,
  });
  const out = {
    today, day: shown, totals,
    tonight: tonight.map(useForList),
    amounts: GIFT_AMOUNTS, min: GIFT_MIN, max: GIFT_MAX, cashOutUnder: CASH_OUT_UNDER,
    bonus: await bonusOffer(env, today),
    tender: tenderName(await getSettings(env)),
  };
  if (role !== "owner") return out;
  const test = env.PICKUP_MODE === "live" ? 0 : 1;
  const names = Object.keys(GROUPS);
  const o = await db.prepare(`SELECT ${names.map((k) => `COUNT(CASE WHEN ${GROUPS[k]} THEN 1 END) AS ${k}_n, COALESCE(SUM(CASE WHEN ${GROUPS[k]} THEN g.balance ELSE 0 END), 0) AS ${k}_b`).join(", ")} FROM gift_cards g WHERE g.test = ?2`).bind(today, test).first();
  out.groups = Object.fromEntries(names.map((k) => [k, { cards: Number(o[`${k}_n`]), balance: d(o[`${k}_b`]) }]));
  out.outstanding = out.groups.open;
  out.show = Object.hasOwn(GROUPS, opts.show) ? opts.show : "open";
  const term = oneLine(clean(q, 100)).toLowerCase();
  const code = normalizeCode(term), end = term.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(-4); // a whole code, or its last characters
  // Each card, and when it was last spent from
  const cards = "SELECT g.*, (SELECT MAX(u.at) FROM gift_card_uses u WHERE u.code = g.code AND u.kind IN ('dine-in', 'online') AND u.undone_at IS NULL) AS last_used FROM gift_cards g WHERE";
  const { results } = term
    ? await db.prepare(`${cards} g.code = ?1 OR (?2 != '' AND g.code LIKE '%' || ?2) OR instr(lower(g.buyer_name), ?3) OR instr(lower(g.buyer_email), ?3) OR instr(lower(g.to_name), ?3) OR instr(lower(g.to_email), ?3) ORDER BY g.created_at DESC LIMIT 50`)
      .bind(code, end, term).all()
    : await db.prepare(`${cards} ${GROUPS[out.show]} ORDER BY g.created_at DESC LIMIT 300`).bind(today).all();
  const listed = (r) => {
    const card = cardRow(r);
    return {
      code: card.code, amount: card.amount, balance: card.balance, status: card.status, source: card.source, test: card.test, created_at: card.created_at,
      buyer_name: card.buyer_name, to_name: card.to_name, send_on: card.send_on, sent_at: card.sent_at, send_error: card.send_error,
      closed: outsideDates(card.valid_from, card.valid_through, today), last_used: r.last_used || "",
    };
  };
  out.cards = results.map(listed);
  // The last ones made, to find again beside the form that makes them
  out.latest = (await db.prepare(`${cards} g.source != 'bonus' ORDER BY g.created_at DESC LIMIT 5`).all()).results.map(listed);
  out.q = term;
  out.months = await giftMonths(db, today, test);
  // Every card's activity, newest first: sold, given, used, put back, cashed out, voided
  const kind = Object.hasOwn(ACTIVITY, opts.kind) ? opts.kind : "all";
  const kinds = ACTIVITY[kind];
  const limit = Math.min(Math.max(Math.round(Number(opts.limit)) || 25, 25), 500);
  const { results: act } = await db.prepare(`SELECT u.* FROM gift_card_uses u${kinds ? ` WHERE u.kind IN (${kinds.map((_, i) => `?${i + 2}`).join(", ")})` : ""} ORDER BY u.id DESC LIMIT ?1`)
    .bind(limit + 1, ...(kinds || [])).all();
  out.activity = act.slice(0, limit).map(useForList);
  out.activityMore = act.length > limit;
  out.activityKind = kind;
  out.activityLimit = limit;
  out.needsVoid = await needsVoid(env);
  out.bonusSetting = (await getSettings(env)).giftBonus || null;
  out.bonusResults = await bonusResults(db, out.bonusSetting, test);
  out.bonusEmails = await bonusEmails(env, out.bonusSetting);
  out.bonusLink = bonusLink(env);
  return out;
}

/**
 * The nightly email's gift card part (nightly.js): a line with the day's gift cards
 * (sold, spent), and what doesn't match Clover. report is the day's sales report
 * (sales.js): its "Gift card" tender is what dine-in checks were closed with on Clover, and
 * giftCards.sold what was paid for gift cards there (at the register and on the website).
 * Returns { line, issues }.
 */
export async function giftNightNotes(env, date, report) {
  const db = await database(env);
  const live = env.PICKUP_MODE === "live";
  const { results } = await db.prepare("SELECT u.kind, u.amount, u.tip, u.undone_at, u.who FROM gift_card_uses u JOIN gift_cards g ON g.code = u.code WHERE u.date = ?1 AND g.test = ?2").bind(date, live ? 0 : 1).all();
  const sum = (rows, f) => rows.reduce((n, u) => n + f(u), 0);
  const sold = sum(results.filter((u) => u.kind === "bought"), (u) => u.amount);
  const dineIn = sum(results.filter((u) => u.kind === "dine-in" && !u.undone_at), (u) => -u.amount + u.tip);
  const online = sum(results.filter((u) => u.kind === "online" || u.kind === "refund"), (u) => -u.amount);
  const comps = sum(results.filter((u) => u.kind === "comp"), (u) => u.amount);
  const parts = [
    sold ? `${money(d(sold))} sold` : "", comps ? `${money(d(comps))} given` : "",
    dineIn ? `${money(d(dineIn))} used dining in` : "", online > 0 ? `${money(d(online))} used online` : "",
  ].filter(Boolean);
  const issues = [];
  if (live && report?.clover && !report.error) {
    const tender = (report.tenders || []).filter((t) => /\bgift\s*cards?\b/i.test(t.name)).reduce((n, t) => n + c(t.amount), 0);
    if (tender !== dineIn) {
      issues.push(tender > dineIn
        ? `Gift cards: checks closed on Clover with ${tenderName(await getSettings(env))} come to ${money(d(tender))}, but only ${money(d(dineIn))} was taken off cards in the kitchen app. Look up the card and take the rest off it, or fix the check on Clover.`
        : `Gift cards: ${money(d(dineIn))} was taken off cards in the kitchen app, but checks closed on Clover with ${tenderName(await getSettings(env))} come to ${money(d(tender))}. A check may have been closed with another tender (or undo the use in the kitchen app).`);
    }
    const cloverSold = c(report.now?.giftCards?.sold || 0);
    if (cloverSold !== sold) {
      issues.push(cloverSold > sold
        ? `Gift cards: ${money(d(cloverSold))} of gift cards were paid for on Clover, but only ${money(d(sold))} of cards were made. Make the missing card in the kitchen app (Gift cards, Sold).`
        : `Gift cards: ${money(d(sold))} of cards were made, but only ${money(d(cloverSold))} was paid for gift cards on Clover. Check that each card sold at the counter was rung up as the Gift card item.`);
    }
  }
  for (const n of await needsVoid(env)) issues.push(`${n.number} (${n.name}) was cancelled, but its ${money(n.amount)} Gift card payment is still on Clover: void it there, then tap Done on the Gift cards tab.`);
  return { line: parts.join(" · "), issues };
}

/** Cancelled online orders whose Gift card payment Clover wouldn't remove: void them on Clover */
export async function needsVoid(env) {
  const db = await database(env);
  const { results } = await db.prepare(`SELECT id, name, gift, created_at FROM orders WHERE gift LIKE '%"needs_void":true%' ORDER BY id DESC LIMIT 50`).all();
  return results.map((r) => {
    const g = JSON.parse(r.gift || "{}");
    return { id: r.id, number: orderNumber(r.id), name: r.name, amount: g.gift, end: codeEnd(g.code), cloverOrder: g.clover_order_id || null, at: r.created_at };
  });
}

/**
 * Gift cards over a stretch of days, for the Sales tab (sales.js): the kitchen app's own record,
 * the same as the Gift cards tab. Sold is money taken for cards (online and at the counter);
 * used is what cards paid for (dining in with tips, and online orders); given is the owners'
 * cards and bonus cards; refunded went back to buyers' cards. Not sales: a card is counted as
 * sales on the day it's spent, as the food it buys.
 */
export async function giftTotals(env, from, to) {
  const out = { sold: 0, soldCount: 0, used: 0, usedDineIn: 0, usedOnline: 0, given: 0, refunded: 0 };
  if (!hasDatabase(env)) return out;
  const test = env.PICKUP_MODE === "live" ? 0 : 1;
  const { results } = await (await database(env)).prepare(
    "SELECT u.kind, u.amount, u.tip, u.undone_at FROM gift_card_uses u JOIN gift_cards g ON g.code = u.code WHERE u.date >= ?1 AND u.date <= ?2 AND g.test = ?3"
  ).bind(from, to, test).all();
  let sold = 0, dineIn = 0, online = 0, given = 0, refunded = 0;
  for (const u of results) {
    if (u.kind === "bought") { sold += u.amount; out.soldCount++; }
    else if (u.kind === "dine-in" && !u.undone_at) dineIn += Math.abs(u.amount) + (u.tip || 0); // with the tip, as on the Gift cards tab
    else if (u.kind === "online") online -= u.amount;
    else if (u.kind === "refund") online -= u.amount; // an online order cancelled: put back on the card
    else if (u.kind === "comp") given += u.amount;
    else if (u.kind === "refunded") refunded += Math.abs(u.amount);
  }
  return { ...out, sold: d(sold), used: d(dineIn + online), usedDineIn: d(dineIn), usedOnline: d(online), given: d(given), refunded: d(refunded) };
}

/** What's still on cards now: the restaurant owes it in food (bonus cards past their last day aren't owed) */
export async function giftOutstanding(env) {
  if (!hasDatabase(env)) return { cards: 0, balance: 0 };
  const o = await (await database(env)).prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(g.balance), 0) AS b FROM gift_cards g WHERE ${OPEN} AND g.test = ?2`).bind(dayOf(nowFor(env)), env.PICKUP_MODE === "live" ? 0 : 1).first();
  return { cards: Number(o?.n || 0), balance: d(o?.b || 0) };
}

const OWNER_ONLY = new Set(["sell", "comp", "cashOut", "void", "refund", "send", "cloverVoided", "bonus", "bonus.reset"]);

/** A card bought online, with money left and not refunded yet: its balance can go back to the buyer's card */
const refundable = (card) => card.source === "online" && card.status === "active" && card.balance > 0 && !card.refund_id && (!!card.payment_id || !!card.test);

/**
 * A change from the Gift cards tab. user: { who, role }. Returns { done, card? }.
 *   lookup { code }                 the card, its balance and uses
 *   use    { code, amount, tip, note }   dining in: takes amount + tip off the card
 *   undo   { id }                   puts a dining-in use back (the same night)
 *   sell   { amount, name, email, toName, toEmail, message }   sold at the counter (rung up in Clover first; owners)
 *   comp   { amount, ..., note }    given by the owners
 *   cashOut { code }                pays out a balance under $10 (owners)
 *   void   { code, note }           a lost or misused card: its balance goes (owners)
 *   refund { code, note, amount }   a card bought online: voided, and what's left on it refunded to the
 *                                   buyer's card through Clover; amount is the balance the owner saw (owners)
 *   send   { code, email? }         emails the card again (to another address if given)
 *   cloverVoided { id }             a cancelled order's Gift card payment voided on Clover by hand (owners)
 *   bonus  { on, spend, bonus, until, from, through, audience }   the bonus offer: a $bonus card for every
 *                                   $spend, through until; the bonus card works from..through ('' for any
 *                                   day); audience all, or list (the email list, one each) (owners)
 *   bonus.reset { sure }            back to no offer, ready for a new one; its emails still waiting don't go
 *                                   out. While it's on and people have been emailed about it, only with sure (owners)
 */
export async function giftCardAction(env, user, a, refuse, now) {
  const { who, role } = user;
  if (OWNER_ONLY.has(a.action) && role !== "owner") refuse("Only the owners can do that. Unlock the owner settings first.");
  const today = dayOf(now);
  const test = env.PICKUP_MODE !== "live";
  const found = async () => {
    const code = normalizeCode(a.code);
    if (!code) refuse("That code isn't right. It looks like PF-XXXX-XXXX-XXXX.");
    const card = await getCard(env, code);
    if (!card) refuse("No gift card has that code. Check it and try again.");
    return card;
  };
  const show = async (card, done) => ({ done, card: cardForTab(await getCard(env, card.code), await cardUses(env, card.code), role, today) });
  const log = (text) => addLog(env, who, text);

  switch (a.action) {
    case "lookup": {
      const card = await found();
      return show(card, "");
    }
    case "use": {
      const card = await found();
      if (card.status !== "active") refuse("That gift card was voided. It can't be used.");
      const closed = outsideDates(card.valid_from, card.valid_through, today);
      if (closed) refuse(closed);
      const amount = c(a.amount), tip = c(a.tip);
      if (!(amount >= 0) || !(tip >= 0) || amount + tip <= 0) refuse("Enter how much to take off the card.");
      if (amount + tip > c(card.balance)) refuse(`The card only has ${money(card.balance)} on it. Take ${money(card.balance)} and the rest by another payment.`);
      const note = oneLine(clean(a.note, 80));
      const r = await takeFromCard(env, card.code, amount, { kind: "dine-in", tip, who, note }, now);
      if (!r.ok) refuse(r.balance == null ? "That gift card can't be used." : `The card only has ${money(r.balance)} on it now.`);
      const words = `Took ${money(d(amount + tip))} off gift card ${codeEnd(card.code)}${tip ? ` (${money(d(tip))} tip)` : ""}${note ? ` for ${note}` : ""}; ${money(r.balance)} left`;
      await log(words);
      return show(card, `${words}. Close the check on Clover with ${tenderName(await getSettings(env))}.`);
    }
    case "undo": {
      const db = await database(env);
      const u = useRow(await db.prepare("SELECT * FROM gift_card_uses WHERE id = ?1").bind(Number(a.id)).first());
      if (!u || u.kind !== "dine-in") refuse("That can't be undone.");
      if (u.undone_at) refuse("That was already undone.");
      if (u.date !== today) refuse("Only tonight's can be undone. Ask the owners to fix an older one.");
      const took = await db.prepare("UPDATE gift_card_uses SET undone_at = ?2, undone_by = ?3 WHERE id = ?1 AND undone_at IS NULL").bind(u.id, now.toISOString(), who).run();
      if (!(took.meta?.changes > 0)) refuse("That was already undone.");
      const back = c(-u.amount) + c(u.tip);
      const balance = await putBack(env, u.code, back, { kind: "undo", ref: String(u.id), who, note: "Undid a dining-in use" }, now);
      const words = `Put ${money(d(back))} back on gift card ${codeEnd(u.code)}; ${money(balance)} on it`;
      await log(words);
      return show({ code: u.code }, `${words}. Void the Gift card payment on Clover too.`);
    }
    case "sell":
    case "comp": {
      const amount = giftAmount(a.amount);
      if (!amount) refuse(`Choose an amount from ${money(GIFT_MIN)} to ${money(GIFT_MAX)}, in whole dollars.`);
      const email = oneLine(clean(a.email, 200));
      const toName = oneLine(clean(a.toName, 100));
      const toEmail = oneLine(clean(a.toEmail, 200));
      if (email && !isEmail(email)) refuse("That email address isn't right.");
      if (toEmail && !isEmail(toEmail)) refuse("Their email address isn't right.");
      const name = oneLine(clean(a.name, 100));
      if (a.action === "sell" && !name) refuse("Type the customer's name.");
      if (a.action === "comp" && !toName) refuse("Type their name.");
      const note = oneLine(clean(a.note, 160));
      if (a.action === "comp" && !note) refuse("Say why it's given (it goes in the log).");
      const card = await insertCard(env, {
        amount, source: a.action === "comp" ? "comp" : "counter", buyer_name: name, buyer_email: email,
        to_name: toName, to_email: toEmail, message: clean(a.message, MESSAGE_MAX), created_by: who, note, test,
      }, now);
      const bonus = a.action === "sell" ? await bonusCard(env, card, who, now, test) : null;
      const words = (a.action === "comp" ? `Gave a ${money(amount)} gift card ${codeEnd(card.code)}${toName ? ` to ${toName}` : ""}: ${note}` : `Sold a ${money(amount)} gift card at the counter ${codeEnd(card.code)} to ${name}`) +
        (bonus ? `, with a ${money(bonus.amount)} bonus card ${codeEnd(bonus.code)}` : "");
      await log(words);
      if (card.to_email || card.buyer_email) await sendCardEmails(env, card, now);
      let bonusSent = true;
      if (bonus?.buyer_email) await send(env, bonus.buyer_email, cardEmail(env, bonus)).catch((err) => { bonusSent = false; console.error("Bonus card email failed:", err.message); });
      const emailed = card.to_email || card.buyer_email;
      const failed = !!emailed && !!(await getCard(env, card.code)).send_error; // sendCardEmails notes it on the card
      const mailWords = !emailed ? "" : failed ? ` The email didn't go out: give them the code, or open the card and tap "Email it".` : !bonusSent ? ` Emailed to ${emailed}, but the bonus card's email didn't go out. Its code: ${bonus.code}` : ` Emailed to ${emailed}.`;
      const out = await show(card, `${words}.${mailWords}${a.action === "sell" ? ` Make sure it was rung up on Clover as the "Gift card" item.` : ""}`);
      return bonus ? { ...out, bonusCard: { code: bonus.code, amount: bonus.amount, from: bonus.valid_from, through: bonus.valid_through } } : out;
    }
    case "cashOut": {
      const card = await found();
      if (card.status !== "active" || !(card.balance > 0)) refuse("That card has nothing on it to cash out.");
      if (card.valid_through) refuse("That's a free bonus card with an expiration date: it can't be cashed out.");
      if (card.balance >= CASH_OUT_UNDER) refuse(`Only a card with less than ${money(CASH_OUT_UNDER)} on it can be cashed out.`);
      const r = await takeFromCard(env, card.code, c(card.balance), { kind: "cash-out", who, note: "Paid out in cash" }, now);
      if (!r.ok) refuse("The balance just changed. Look the card up again.");
      const words = `Cashed out ${money(card.balance)} from gift card ${codeEnd(card.code)}`;
      await log(words);
      return show(card, `${words}. Pay it from the register.`);
    }
    case "void": {
      const card = await found();
      if (card.status !== "active") refuse("That card is already voided.");
      const note = oneLine(clean(a.note, 160));
      if (!note) refuse("Say why it's voided (it goes in the log).");
      const db = await database(env);
      const r = await db.prepare("UPDATE gift_cards SET status = 'void', balance = 0, note = CASE WHEN note = '' THEN ?2 ELSE note || ' · ' || ?2 END WHERE code = ?1 AND status = 'active'").bind(card.code, note).run();
      if (!(r.meta?.changes > 0)) refuse("That card is already voided.");
      await addUse(env, { code: card.code, kind: "void", amount: -c(card.balance), who, note }, now);
      const words = `Voided gift card ${codeEnd(card.code)} (${money(card.balance)} left on it): ${note}`;
      await log(words);
      return show(card, words);
    }
    case "refund": {
      const card = await found();
      if (card.refund_id) refuse("That card was refunded already.");
      if (card.source !== "online") refuse("Only a card bought on the website can be refunded here. For one sold at the counter, void it, then refund the sale on the Clover device.");
      if (card.status !== "active") refuse("That card was voided, so there's nothing on it to refund. Refund it on Clover (Transactions) if you need to.");
      if (!(card.balance > 0)) refuse("There's nothing left on that card to refund.");
      if (!card.payment_id && !card.test) refuse("Clover's payment for that card wasn't found. Void it, then refund it on Clover (Transactions).");
      const note = oneLine(clean(a.note, 160));
      if (!note) refuse("Say why it's refunded (it goes in the log).");
      const cents = c(card.balance);
      if (a.amount !== undefined && c(a.amount) !== cents) refuse(`The card's balance changed to ${money(card.balance)} just now. Look at it again before refunding.`);
      const db = await database(env);
      // Voided first, so it can't be spent while Clover refunds it
      const off = await db.prepare("UPDATE gift_cards SET status = 'void', balance = 0 WHERE code = ?1 AND status = 'active' AND balance = ?2 AND refund_id IS NULL").bind(card.code, cents).run();
      if (!(off.meta?.changes > 0)) refuse("That card changed just now. Look at it again before refunding.");
      let refundId = "TEST";
      if (!card.test) {
        const partial = cents < c(card.amount);
        const r = await refundPayment(env, { paymentId: card.payment_id, cloverOrderId: card.clover_order_id, key: `gift-refund-${card.code}`, amount: partial ? cents : undefined });
        if (!r.ok) {
          // Back as it was: nothing refunded, nothing lost
          await db.prepare("UPDATE gift_cards SET status = 'active', balance = ?2 WHERE code = ?1 AND status = 'void' AND refund_id IS NULL").bind(card.code, cents).run();
          console.error(`Gift card refund ${codeEnd(card.code)} failed:`, r.error);
          refuse(`Clover didn't refund it (${r.error.slice(0, 160)}). The card is still good, with ${money(card.balance)} on it. Try again, or void it and refund it on Clover (Transactions).`);
        }
        refundId = r.id || "refunded";
      }
      await db.prepare("UPDATE gift_cards SET refund_id = ?2, refunded = ?3, note = CASE WHEN note = '' THEN ?4 ELSE note || ' · ' || ?4 END WHERE code = ?1")
        .bind(card.code, refundId, cents, `Refunded: ${note}`).run();
      await addUse(env, { code: card.code, kind: "refunded", amount: -cents, ref: refundId, who, note }, now);
      // Its bonus card, if the purchase earned one, goes with it
      let extra = "";
      if (card.buy_id) {
        const bonus = await db.prepare("SELECT * FROM gift_cards WHERE buy_id = ?1 AND source = 'bonus' AND status = 'active'").bind(card.buy_id).first();
        if (bonus) {
          const gone = await db.prepare("UPDATE gift_cards SET status = 'void', balance = 0, note = CASE WHEN note = '' THEN ?2 ELSE note || ' · ' || ?2 END WHERE code = ?1 AND status = 'active'")
            .bind(bonus.code, `Its gift card ${codeEnd(card.code)} was refunded`).run();
          if (gone.meta?.changes > 0) {
            await addUse(env, { code: bonus.code, kind: "void", amount: -bonus.balance, who, note: `Its gift card ${codeEnd(card.code)} was refunded` }, now);
            extra = `, and voided its ${money(d(bonus.amount))} bonus card ${codeEnd(bonus.code)} (${money(d(bonus.balance))} left)`;
          }
        }
      }
      const words = `${card.test ? "TEST: " : ""}Refunded ${money(card.balance)} to ${card.buyer_name || "the buyer"}'s card for gift card ${codeEnd(card.code)} and voided it${extra}: ${note}`;
      await log(words);
      return show(card, `${words}.${card.test ? " (Test card: nothing went to Clover.)" : " It shows on Clover as a refund; the money is back on their card in a few days."}`);
    }
    case "send": {
      const card = await found();
      if (card.status !== "active") refuse("That card was voided.");
      const to = oneLine(clean(a.email, 200)) || card.to_email || card.buyer_email;
      if (!isEmail(to)) refuse("Enter the email address to send it to.");
      try {
        await send(env, to, cardEmail(env, card));
      } catch (err) {
        refuse(`The email didn't go out: ${err.message.slice(0, 120)}`);
      }
      if (to === card.to_email && !card.sent_at) await (await database(env)).prepare("UPDATE gift_cards SET sent_at = ?2, send_error = NULL WHERE code = ?1").bind(card.code, now.toISOString()).run();
      const words = `Emailed gift card ${codeEnd(card.code)} to ${to}`;
      await log(words);
      return show(card, words);
    }
    case "bonus": {
      if (a.on !== true) {
        const was = (await getSettings(env)).giftBonus;
        await setSetting(env, "giftBonus", { ...(was || {}), on: false });
        const words = "Turned off the gift card bonus";
        await log(words);
        return { done: words };
      }
      const spend = giftAmount(a.spend), bonus = Math.round(Number(a.bonus));
      if (!spend || spend < BONUS_SPEND_MIN) refuse(`"For every" has to be at least ${money(BONUS_SPEND_MIN)} (whole dollars).`);
      if (!(bonus >= 1 && bonus <= BONUS_MAX) || bonus !== Number(a.bonus)) refuse(`The bonus card can be ${money(1)} to ${money(BONUS_MAX)}, in whole dollars.`);
      if (bonus >= spend) refuse("The bonus has to be less than the card it comes with.");
      const until = String(a.until || "");
      if (until && (!isDate(until) || until < today)) refuse("Choose an end date that hasn't passed, or leave it empty.");
      // The days the bonus card itself works
      const from = String(a.from || ""), through = String(a.through || "");
      if (from && !isDate(from)) refuse("Choose the bonus card's first day, or leave it empty.");
      if (through && (!isDate(through) || through < today)) refuse("Choose a last day for the bonus card that hasn't passed, or leave it empty.");
      if (from && through && through < from) refuse("The bonus card's last day is before its first day.");
      if (through && !until) refuse("Choose the last day of the offer too, so nobody earns a bonus card that has already expired.");
      if (through && through < until) refuse("The bonus card would expire before the offer ends. Give it a later last day.");
      const audience = a.audience === "list" ? "list" : "all";
      // One bonus per subscriber each time the offer runs: changing it, or turning it off and on before its last day, is the same run
      const was = (await getSettings(env)).giftBonus;
      const run = was?.run && ((await bonusOffer(env, today)) || (was.until && was.until >= today)) ? was.run : now.toISOString();
      await setSetting(env, "giftBonus", { on: true, spend, bonus, until, from, through, audience, run, by: who, at: now.toISOString() });
      const words = `Gift card bonus on${audience === "list" ? " for the email list" : ""}: a ${money(bonus)} bonus for every ${money(spend)}${until ? `, until ${longDate(until)}` : ""}${from || through ? `; the bonus card works ${goodDates(from, through)}` : ""}`;
      await log(words);
      return { done: words };
    }
    case "bonus.reset": {
      const was = (await getSettings(env)).giftBonus;
      if (!was) refuse("The bonus offer is already reset.");
      const mail = await bonusEmails(env, was);
      const on = !!(await bonusOffer(env, today));
      // The app asks harder when people were promised it: this catches a screen from before the email went out
      if (on && mail.sent && a.sure !== true) refuse(`An email about this bonus has gone to ${mail.sent} ${mail.sent === 1 ? "person" : "people"}. Tap Refresh, then reset it again.`);
      await stopBonusEmails(env, was);
      await setSetting(env, "giftBonus", null);
      const words = `Reset the gift card bonus offer (it was ${money(was.bonus)} for every ${money(was.spend)}${on ? ", and still on" : ""})${mail.queued ? `. ${mail.queued} ${mail.queued === 1 ? "email" : "emails"} about it won't go out` : ""}`;
      await log(words);
      return { done: words };
    }
    case "cloverVoided": {
      const order = await getOrder(env, Number(a.id));
      if (!order?.gift?.needs_void) refuse("That one's already done.");
      await setOrderFields(env, order.id, { gift: { ...order.gift, needs_void: false, recorded: false, voided_by: who, voided_at: now.toISOString() } });
      const words = `Voided ${order.number}'s ${money(order.gift.gift)} Gift card payment on Clover`;
      await log(words);
      return { done: words };
    }
    default:
      refuse("Unknown action.");
  }
}
