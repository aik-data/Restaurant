/*
 * Customers, the email list and personal promo codes.
 * ------------------------------------------------------------
 * Customers: every pickup order adds (or updates) a contact, one per email
 * address. A contact is on the email list only if they asked: the "Email me
 * Perfetto coupons and important updates" box at checkout, or the sign-up form (which emails a link
 * to confirm, so nobody can sign up someone else). Every promo email has an
 * unsubscribe link, and the one-click unsubscribe header Gmail and Yahoo show.
 *
 * Personal promo codes: each code belongs to one email address and works once,
 * on an order placed with that email address, so a code posted on Facebook is
 * no use to anyone else. Codes come from:
 *   - the thank-you offer: a day after a customer's first online order (new
 *     email address and phone number), "$5 off your next order of $30 or more,
 *     good for 14 days". The owners set the amounts in the kitchen app, or turn
 *     it off. It goes to every first-time customer who hasn't unsubscribed; the
 *     checkout page and the privacy policy say so.
 *   - the welcome code: when someone confirms their email for the list (and hasn't
 *     ordered online yet), "$5 off your first online order of $30 or more, good for
 *     30 days", emailed right away and shown on the page the link opens. One per
 *     email address, ever, and it works only on a first online order (giveWelcome).
 *     The owners set the amounts in the kitchen app, or turn it off; the sign-up
 *     forms say so (live.js welcomeFor).
 *   - promo emails the owners send from the kitchen app to people on the list,
 *     each person with their own code
 *   - a code the owners make for one customer (to make up for a mistake, say)
 * A cancelled order gives its code back.
 *
 * Sending: promo emails wait in the outbox and go out in batches, from the
 * Worker's schedule (every 15 minutes, wrangler.toml). The owners' promo emails
 * go out the next day the restaurant is closed (Sunday or Monday, 10 AM), when
 * no order emails need the room, unless they choose "right now". The email plan's daily limit (EMAILS_PER_DAY: 100 on Resend's free
 * plan, "0" for none) is shared with order emails, so on a limited plan promo
 * emails leave room for orders (EMAIL_RESERVE), wait while online ordering is
 * open (they go out after the dinner rush), and what doesn't fit goes the next day.
 *
 * Routes (public):
 *   POST /pickup/promo      { code, email, phone, items, tip } -> the discount, or why the code doesn't work
 *   POST /list/join         { email, name } -> emails a link to confirm; { ok, welcome: the welcome code's terms or null }
 *   POST /list/confirm      { c, t } -> on the list; { ok, name, welcome: their welcome code or null }
 *   POST /list/unsubscribe  { c, t }, or ?c=&t= (one-click unsubscribe) -> off the list, no more offers
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { addDays, hoursOn, pickupTotals, promoLabel, promoText, tehachapiNow, toMinutes } from "../../site/src/lib/pickup.js";
import { bonusFor, goodDates, LIST_OFFER } from "../../site/src/lib/giftcards.js";
import { liveStatus, THANKS_DEFAULT, thanksOffer, welcomeFor, welcomeOffer } from "./live.js";
import { deliveryOn } from "./delivery-settings.js";
import { database, getSettings, hasDatabase, phoneKey, recentSends, recordSend, setSetting, vaultPutOnce } from "./store.js";
import { guestHistory } from "./guests.js";
import { clean, clientKey, escapeHtml, isDate, isEmail, money, nowFor, oneLine, readJson, respond, sendEmail, senderFor } from "./shared.js";

export { THANKS_DEFAULT, thanksOffer };
/** Emails a day kept free for orders and requests on a plan with a daily limit */
export const EMAIL_RESERVE = 15;
const BATCH = 100; // Resend's batch limit
const RESEND_BATCH_URL = "https://api.resend.com/emails/batch";
const WRONG_CODES_PER_HOUR = 20;
const JOINS_PER_HOUR = 5;

/* ---------- small helpers ---------- */

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L to mix up
/** What someone typed -> "PF7K3MQ9XA" (capitals, no dashes or spaces) */
export const normalizeCode = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);
/** "PF7K3MQ9XA" -> "PF-7K3M-Q9XA" */
export const prettyCode = (c) => (c && c.length === 10 ? `${c.slice(0, 2)}-${c.slice(2, 6)}-${c.slice(6)}` : c || "");
function newCode() {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return "PF" + Array.from(r, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

const WEEKDAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const weekdayOf = (ymd) => new Date(ymd + "T12:00:00Z").getUTCDay();
/** "Tuesdays and Wednesdays" */
export function dayList(days) {
  const names = days.map((d) => WEEKDAYS[d]);
  return names.length < 3 ? names.join(" and ") : names.slice(0, -1).join(", ") + " and " + names.at(-1);
}
/** "Friday, December 18" */
export const longDate = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const siteUrl = (env) => String(env.SITE_URL || "https://perfettotehachapi.com").replace(/\/+$/, "");
const inbox = (env) => String(env.CATERING_TO_EMAIL || DATA.info.orderEmail || "").split(",").map((s) => s.trim()).filter(Boolean);
const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "";
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
/** Which orders count as customers' orders: in test mode the test orders, once live only real ones */
const orderFilter = (env) => (env.PICKUP_MODE === "live" ? "AND test = 0" : "");
/**
 * This email address (or this phone number, when there is one) has an online order, not
 * cancelled: a welcome code is for a first one, so signing up again with another email
 * address doesn't earn a second one for the same customer.
 */
async function orderedBefore(d, env, email, phone = "") {
  const key = phone ? phoneKey(phone) : "";
  return !!(await d.prepare(`SELECT 1 AS x FROM orders WHERE (lower(email) = ?1 OR (?2 != '' AND phone_key = ?2)) AND status != 'cancelled' ${orderFilter(env)} LIMIT 1`).bind(email, key).first());
}
/** The headers that give promo emails Gmail's and Yahoo's one-click unsubscribe */
const listHeaders = (links) => ({ "List-Unsubscribe": `<${links.oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });


/** A clock time in Tehachapi on a date ("2026-12-06", "10:00") as an ISO time, summer or winter */
export function tehachapiIso(ymd, hhmm) {
  const [y, m, d] = ymd.split("-").map(Number);
  const target = toMinutes(hhmm);
  let t = Date.UTC(y, m - 1, d) + (target + 8 * 60) * 60000; // as if Pacific Standard Time
  const local = tehachapiNow(new Date(t));
  if (local.date === ymd) t -= (local.minutes - target) * 60000; // daylight time lands an hour late
  return new Date(t).toISOString();
}

/**
 * When the owners' promo emails go out: the next day the restaurant is closed
 * (regular days off and holiday closures), at 10 AM; today if it's a closed day
 * and not yet evening. Returns { at: ISO time, day, text: "Sunday, December 6, 10 AM" }.
 */
export async function nextClosedSend(env, now) {
  const live = await liveStatus(env, now);
  const t = tehachapiNow(now);
  for (let i = 0; i < 21; i++) {
    const day = addDays(t.date, i);
    if (hoursOn(day, DATA.info.schedule, live)) continue;
    if (i === 0) {
      if (t.minutes >= 18 * 60) continue;
      if (t.minutes >= 10 * 60) return { at: now.toISOString(), day, text: "Today (we're closed)" };
    }
    return { at: tehachapiIso(day, "10:00"), day, text: `${longDate(day)}, 10 AM` };
  }
  return { at: now.toISOString(), day: t.date, text: "Right away" };
}

/* ---------- unsubscribe and confirm links ---------- */

async function listKey(env) {
  return vaultPutOnce(env, "listKey", b64url(crypto.getRandomValues(new Uint8Array(32))));
}

/** A signature for one contact and one purpose ("u" unsubscribe, "c" confirm), so links can't be made up */
async function linkToken(env, purpose, id) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(await listKey(env)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${purpose}:${id}`))).slice(0, 24);
}

async function tokenOk(env, purpose, id, token) {
  if (!Number.isInteger(id) || id < 1 || typeof token !== "string") return false;
  const want = await linkToken(env, purpose, id);
  if (want.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

export async function unsubscribeLinks(env, contactId) {
  const t = await linkToken(env, "u", contactId);
  return {
    page: `${siteUrl(env)}/email?a=unsubscribe&c=${contactId}&t=${t}`,
    oneClick: `${siteUrl(env)}/api/list/unsubscribe?c=${contactId}&t=${t}`,
  };
}
const confirmLink = async (env, contactId) => `${siteUrl(env)}/email?a=confirm&c=${contactId}&t=${await linkToken(env, "c", contactId)}`;

/* ---------- customers ---------- */

/**
 * Adds or updates the customer behind an order (or a reservation: source 'reservation');
 * optIn = they ticked "Email me Perfetto coupons and important updates"
 */
export async function saveCustomer(env, { name, email, phone }, optIn, now, source = "order") {
  const d = await database(env);
  const e = email.trim().toLowerCase();
  const at = now.toISOString();
  await d.prepare("INSERT INTO contacts (email, name, phone, created_at, source) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(email) DO UPDATE SET name = excluded.name, phone = CASE WHEN excluded.phone = '' THEN contacts.phone ELSE excluded.phone END")
    .bind(e, name, phone, at, source).run();
  if (optIn) await d.prepare("UPDATE contacts SET list = 'subscribed', list_at = ?2 WHERE email = ?1 AND list != 'subscribed'").bind(e, at).run();
  return d.prepare("SELECT * FROM contacts WHERE email = ?1").bind(e).first();
}

/**
 * Queues the thank-you offer if this is the customer's first online order
 * (no earlier order, not cancelled, with the same email address or phone number).
 * Returns the offer as queued, or null.
 */
export async function queueThanks(env, order, contact, now) {
  const offer = thanksOffer(await getSettings(env));
  if (!offer.on || !contact || contact.list === "unsubscribed") return null;
  const d = await database(env);
  const earlier = await d.prepare(
    "SELECT COUNT(*) AS n FROM orders WHERE id != ?1 AND status != 'cancelled' AND test = ?2 AND (lower(email) = ?3 OR (?4 != '' AND phone_key = ?4))"
  ).bind(order.id, order.test ? 1 : 0, order.email.trim().toLowerCase(), phoneKey(order.phone)).first();
  if (Number(earlier?.n) > 0) return null;
  const after = new Date(now.getTime() + offer.hours * 3600e3).toISOString();
  await d.prepare("INSERT OR IGNORE INTO outbox (kind, contact_id, order_id, send_after, created_at) VALUES ('thanks', ?1, ?2, ?3, ?4)")
    .bind(contact.id, order.id, after, now.toISOString()).run();
  return offer;
}

/* ---------- promo codes ---------- */

/**
 * Checks a code for an order placed with `email` for pickup on `pickupDate`.
 * Returns { promo: { code, type, value, min, expires, days } } or { error, unknown?, wrongEmail? }.
 */
/** phone: the order's, when known (a welcome code is for a first order by email address or phone) */
export async function findPromo(env, raw, email, pickupDate, phone = "") {
  const code = normalizeCode(raw);
  if (!code) return { error: "Enter your promo code." };
  const d = await database(env);
  const row = await d.prepare("SELECT * FROM promo_codes WHERE code = ?1").bind(code).first();
  if (!row) return { error: "That promo code isn't right. Check it against the email we sent you.", unknown: true };
  if (row.void_at) return { error: "That promo code was cancelled. Please call us if that's a mistake." };
  // A code held by the customer's own unpaid checkout (they left Clover's payment page) still works for them
  if (row.used_at && (row.order_id || !(await d.prepare("SELECT 1 AS x FROM checkouts WHERE promo_code = ?1 AND status = 'open'").bind(code).first()))) {
    return { error: "That promo code has already been used." };
  }
  const e = String(email || "").trim().toLowerCase();
  if (!isEmail(e)) return { error: "Enter your email address first: the code works with the email address it was sent to." };
  if (row.email !== e) return { error: "That code works only with the email address it was sent to. Please use that email address on your order.", wrongEmail: true };
  if (pickupDate > row.expires) return { error: `That promo code expired on ${longDate(row.expires)}.` };
  const days = row.days ? row.days.split(",").map(Number) : [];
  if (days.length && !days.includes(weekdayOf(pickupDate))) return { error: `That code works on ${dayList(days)}.` };
  if (row.kind === "welcome" && (await orderedBefore(d, env, e, String(phone || "")))) {
    return { error: "That welcome code is for a first online order, and you've ordered with us before. Thanks for coming back!" };
  }
  if (row.type === "delivery" && !(await deliveryOk(env))) {
    return { error: "That code is for free delivery, and we aren't delivering right now. Please call us if you have a question." };
  }
  return { promo: { code, ...promoOf(row), expires: row.expires } };
}

/** A promo_codes row as the totals and the emails use it: { type, value, min, max (0: no limit), days } */
const promoOf = (c) => ({ type: c.type, value: Number(c.value), min: Number(c.min_order), max: Number(c.max_off) || 0, days: c.days ? c.days.split(",").map(Number) : [] });

/** Marks a code used before the order is saved, so two orders can't both use it. False if it was just used. */
export async function claimPromo(env, code, now) {
  const d = await database(env);
  const r = await d.prepare("UPDATE promo_codes SET used_at = ?2 WHERE code = ?1 AND used_at IS NULL AND void_at IS NULL").bind(code, now.toISOString()).run();
  return Number(r.meta?.changes) === 1;
}

export async function attachPromo(env, code, orderId, now = new Date()) {
  const d = await database(env);
  // used_at stays as it was claimed, or is set now (a payment that came in after its checkout ran out)
  await d.prepare("UPDATE promo_codes SET order_id = ?2, used_at = COALESCE(used_at, ?3) WHERE code = ?1").bind(code, orderId, now.toISOString()).run();
}

/** An unpaid checkout gave up its code: it works again, unless an order has it */
export async function releasePromo(env, code) {
  const d = await database(env);
  await d.prepare("UPDATE promo_codes SET used_at = NULL WHERE code = ?1 AND order_id IS NULL AND NOT EXISTS (SELECT 1 FROM checkouts WHERE promo_code = ?1 AND status IN ('open', 'paying'))").bind(code).run();
}

/** The order wasn't saved after all: the code works again */
export async function unclaimPromo(env, code) {
  const d = await database(env);
  await d.prepare("UPDATE promo_codes SET used_at = NULL, order_id = NULL WHERE code = ?1").bind(code).run();
}

/** A cancelled order gives its code back; bringing the order back uses it again (if it's still free) */
export async function promoForCancelled(env, order, cancelled, now) {
  if (!order.promo_code) return;
  const d = await database(env);
  if (cancelled) await d.prepare("UPDATE promo_codes SET used_at = NULL, order_id = NULL WHERE code = ?1 AND order_id = ?2").bind(order.promo_code, order.id).run();
  else await d.prepare("UPDATE promo_codes SET used_at = ?3, order_id = ?2 WHERE code = ?1 AND used_at IS NULL").bind(order.promo_code, order.id, now.toISOString()).run();
}

/** Makes a personal code and returns it */
async function makeCode(d, { contactId, email, kind, campaignId = null, type, value, min, max = 0, days = [], expires, by = "", note = "", test = false, now }) {
  for (let i = 0; i < 5; i++) {
    const code = newCode();
    try {
      await d.prepare(
        "INSERT INTO promo_codes (code, contact_id, email, kind, campaign_id, type, value, min_order, max_off, days, expires, created_at, created_by, note, test) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)"
      ).bind(code, contactId, email, kind, campaignId, type, value, min, type === "percent" ? Number(max) || 0 : 0, days.join(","), expires, now.toISOString(), by, note, test ? 1 : 0).run();
      return code;
    } catch (err) {
      if (!/UNIQUE|constraint/i.test(String(err.message))) throw err; // the same code twice: try another
    }
  }
  throw new Error("Couldn't make a unique promo code");
}

/* ---------- the emails ---------- */

const button = (href, label) =>
  `<p style="margin:20px 0;"><a href="${escapeHtml(href)}" style="display:inline-block;background:#2b211c;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:999px;font-weight:bold;">${escapeHtml(label)}</a></p>`;

const paragraphs = (text) => text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  .map((p) => `<p style="margin:0 0 14px;">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("");

/** The owners' gift card bonus (Gift cards tab) while it's on, or null: a promo email can carry it instead of a code */
const giftBonusOn = (settings, today) => (bonusFor(settings.giftBonus, Infinity, today) ? settings.giftBonus : null);

/**
 * The promo emails for this run of the gift card bonus: { sent, queued, last } are how many went out,
 * how many still wait, and when the last one went. A run starts when the bonus is turned on (its `run`).
 */
export async function bonusEmails(env, bonus) {
  const since = bonus?.run || bonus?.at;
  if (!since) return { sent: 0, queued: 0, last: "" };
  const d = await database(env);
  const r = await d.prepare(
    `SELECT COUNT(CASE WHEN o.status = 'sent' THEN 1 END) AS sent, COUNT(CASE WHEN o.status = 'queued' THEN 1 END) AS queued, MAX(o.sent_at) AS last
       FROM outbox o JOIN campaigns c ON c.id = o.campaign_id WHERE c.offer LIKE '%"type":"giftcard"%' AND c.created_at >= ?1`
  ).bind(since).first();
  return { sent: Number(r?.sent || 0), queued: Number(r?.queued || 0), last: r?.last || "" };
}

/** The ones still waiting don't go out: the bonus was reset, and a later one isn't what they're about */
export async function stopBonusEmails(env, bonus) {
  const since = bonus?.run || bonus?.at;
  if (!since) return;
  const d = await database(env);
  const which = `SELECT id FROM campaigns WHERE offer LIKE '%"type":"giftcard"%' AND created_at >= ?1`;
  await d.batch([
    d.prepare(`UPDATE outbox SET status = 'skipped', note = 'The gift card bonus was reset' WHERE status = 'queued' AND campaign_id IN (${which})`).bind(since),
    d.prepare(`UPDATE campaigns SET status = 'stopped' WHERE status = 'sending' AND id IN (${which})`).bind(since),
  ]);
}
const giftBonusText = (g) => `Get a ${money(g.bonus)} bonus for every ${money(g.spend)} in gift cards you buy`;

/** The gift card bonus in a promo email: what you get, until when, the bonus card's dates */
function bonusLines(g, email) {
  return {
    until: g.until ? `Buy by ${longDate(g.until)}` : "",
    good: g.from || g.through ? `The bonus card can be used ${goodDates(g.from, g.through)}.${g.through ? " The gift card you buy never expires." : ""}` : "",
    who: g.audience === "list" ? `Just for our email list, one bonus card per person: use this email address (${email}) when you buy.` : "",
  };
}
function bonusBox(g, email) {
  const l = bonusLines(g, email);
  return `<div style="margin:20px 0;padding:16px 18px;border:1px dashed #b8402f;border-radius:10px;text-align:center;">
    <div style="font-size:18px;font-weight:bold;">${escapeHtml(giftBonusText(g))}</div>
    ${l.until ? `<div style="font-size:15px;margin-top:6px;"><strong>${escapeHtml(l.until)}</strong></div>` : ""}
    ${l.good ? `<div style="font-size:14px;margin-top:6px;">${escapeHtml(l.good)}</div>` : ""}
  </div>`;
}

/** The code, what it's worth and until when */
function codeBox(code, promo, expires) {
  const days = promo.days?.length ? `<div style="font-size:14px;">Good on ${escapeHtml(dayList(promo.days))}</div>` : "";
  return `<div style="margin:20px 0;padding:16px 18px;border:1px dashed #b8402f;border-radius:10px;text-align:center;">
    <div style="font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#6b5e57;">Your code</div>
    <div style="font-family:'Courier New',Courier,monospace;font-size:24px;font-weight:bold;letter-spacing:.06em;margin:6px 0;color:#2b211c;">${escapeHtml(prettyCode(code))}</div>
    <div style="font-size:15px;">${escapeHtml(promoText(promo))}</div>${days}
    <div style="font-size:15px;margin-top:4px;"><strong>Good through ${escapeHtml(longDate(expires))}</strong></div>
  </div>`;
}

/** Who the code works for; first: a welcome code, for a first online order only */
const codeWho = (email, first, delivery = false) => (first
  ? `the code works on your first online pickup order, placed with this email address (${email})`
  : delivery ? `the code works once, on a delivery order placed online with this email address (${email})`
  : `the code works once, on a pickup order placed with this email address (${email})`);

const codeTerms = (email, first = false, promo = null) =>
  `<p style="margin:0 0 14px;font-size:13px;color:#6b5e57;">Just for you: ${escapeHtml(codeWho(email, first, promo?.type === "delivery"))}. ${promo?.type === "delivery" ? "Tap Order online, choose Delivery, and it's filled in, or enter it at checkout." : "Tap Order pickup and it's filled in, or enter it at checkout."}</p>`;

const codeTextLines = (code, promo, expires, email, orderUrl, first = false) =>
  `Your code: ${prettyCode(code)}\n${promoText(promo)}${promo.days?.length ? `, on ${dayList(promo.days)}` : ""}.\nGood through ${longDate(expires)}.\n\n` +
  `Order ${promo?.type === "delivery" ? "online" : "pickup"}: ${orderUrl}\nJust for you: ${codeWho(email, first, promo?.type === "delivery")}.`;

/** A promo email's frame: the same plain letter as the order emails, with why they got it and how to stop */
function letter(inner, why, unsubscribeUrl) {
  return `<!doctype html><html><body style="margin:0;padding:0;">
<div style="max-width:600px;margin:0 auto;padding:24px 20px;font-family:Helvetica,Arial,sans-serif;font-size:15px;color:#2b211c;line-height:1.55;">
  <p style="margin:0 0 18px;font-family:Georgia,serif;font-style:italic;font-size:20px;color:#7a1f1f;">Perfetto</p>
  ${inner}
  <p style="margin:28px 0 0;padding-top:12px;border-top:1px solid #eee3d1;font-size:12px;color:#6b5e57;">
    ${escapeHtml(DATA.info.name)} · ${escapeHtml(DATA.info.address)}, ${escapeHtml(DATA.info.city)} · ${escapeHtml(DATA.info.phone)}
  </p>
  <p style="margin:6px 0 0;font-size:12px;color:#6b5e57;">${why} <a href="${escapeHtml(unsubscribeUrl)}" style="color:#6b5e57;">Unsubscribe</a></p>
</div></body></html>`;
}

const textFooter = (why, unsubscribeUrl) =>
  `\n\n--\n${DATA.info.name}, ${DATA.info.address}, ${DATA.info.city}, ${DATA.info.phone}\n${why.replace(/<[^>]+>/g, "")}\nUnsubscribe: ${unsubscribeUrl}`;

/** The welcome code, right after someone confirms their email for the list */
export function welcomeEmail({ name, email, code, promo, expires, links, site }) {
  const first = firstName(name);
  const orderUrl = `${site}/pickup?code=${prettyCode(code)}`;
  const subject = `Welcome to Perfetto${first ? `, ${first}` : ""}! Here's ${promoLabel(promo)} your first order`;
  const why = "You're getting this because you joined the Perfetto email list.";
  const html = letter(`
    <p style="margin:0 0 14px;">Hi${first ? ` ${escapeHtml(first)}` : ""},</p>
    <p style="margin:0 0 14px;">Thanks for joining our email list! Here's your welcome code for your first online pickup order. We'll also send you coupons and important updates now and then.</p>
    ${codeBox(code, promo, expires)}
    ${button(orderUrl, "Order pickup")}
    ${codeTerms(email, true)}
    <p style="margin:16px 0 0;">See you soon,<br>The Perfetto family</p>
  `, why, links.page);
  const text = `Hi${first ? ` ${first}` : ""},\n\nThanks for joining our email list! Here's your welcome code for your first online pickup order.\n\n` +
    codeTextLines(code, promo, expires, email, orderUrl, true) + "\n\nSee you soon,\nThe Perfetto family" + textFooter(why, links.page);
  return { subject, html, text };
}

/** The thank-you offer, a day after a first order */
export function thanksEmail({ name, email, code, promo, expires, test, onList, links, site }) {
  const first = firstName(name);
  const orderUrl = `${site}/pickup?code=${prettyCode(code)}`;
  const subject = `${test ? "TEST: " : ""}Thanks${first ? `, ${first}` : ""}! Here's ${promoLabel(promo)} your next pickup order`;
  const why = "You're getting this one-time thank-you because you ordered pickup online from Perfetto." +
    (onList ? "" : ` Want more coupons and updates? <a href="${escapeHtml(site)}/join" style="color:#6b5e57;">Join our email list</a>.`);
  const html = letter(`
    <p style="margin:0 0 14px;">Hi${first ? ` ${escapeHtml(first)}` : ""},</p>
    <p style="margin:0 0 14px;">Thank you for ordering pickup from Perfetto. We hope you loved it! Here's ${escapeHtml(promoText(promo))}, from our family to yours.</p>
    ${codeBox(code, promo, expires)}
    ${button(orderUrl, promo?.type === "delivery" ? "Order delivery" : "Order pickup")}
    ${codeTerms(email, false, promo)}
    <p style="margin:16px 0 0;">See you soon,<br>The Perfetto family</p>
  `, why, links.page);
  const text = `Hi${first ? ` ${first}` : ""},\n\nThank you for ordering pickup from Perfetto. We hope you loved it! Here's ${promoText(promo)}.\n\n` +
    codeTextLines(code, promo, expires, email, orderUrl) + "\n\nSee you soon,\nThe Perfetto family" + textFooter(why, links.page);
  return { subject, html, text };
}

/** A promo email the owners wrote, with the person's own code if it has an offer */
export function campaignEmail({ name, email, subject, message, code, promo, expires, bonus = null, links, site, test = false }) {
  const first = firstName(name);
  const giftUrl = `${site}/gift-cards?offer=${LIST_OFFER}`;
  const b = bonus ? bonusLines(bonus, email) : null;
  const orderUrl = code ? `${site}/pickup?code=${prettyCode(code)}` : `${site}/pickup`;
  const why = "You're getting this because you joined the Perfetto email list.";
  const html = letter(`
    <p style="margin:0 0 14px;">Hi${first ? ` ${escapeHtml(first)}` : ""},</p>
    ${paragraphs(message)}
    ${bonus ? bonusBox(bonus, email) : code ? codeBox(code, promo, expires) : ""}
    ${bonus ? button(giftUrl, "Buy a gift card") : button(orderUrl, promo?.type === "delivery" ? "Order delivery" : "Order pickup")}
    ${b?.who ? `<p style="margin:0 0 14px;font-size:13px;color:#6b5e57;">${escapeHtml(b.who)}</p>` : code ? codeTerms(email, false, promo) : ""}
    <p style="margin:16px 0 0;">The Perfetto family</p>
  `, why, links.page);
  const text = `Hi${first ? ` ${first}` : ""},\n\n${message.trim()}\n\n` +
    (bonus ? [`${giftBonusText(bonus)}.`, b.until && `${b.until}.`, b.good, `\nBuy a gift card: ${giftUrl}`, b.who].filter(Boolean).join("\n")
      : code ? codeTextLines(code, promo, expires, email, orderUrl) : `Order pickup: ${orderUrl}`) + "\n\nThe Perfetto family" + textFooter(why, links.page);
  return { subject: (test ? "TEST: " : "") + subject, html, text };
}

/** A code the owners made for one customer */
export function giftEmail({ name, email, code, promo, expires, note, links, site }) {
  const first = firstName(name);
  const orderUrl = `${site}/pickup?code=${prettyCode(code)}`;
  const subject = promo?.type === "delivery"
    ? `${first ? `${first}, here's` : "Here's"} free delivery on your next order`
    : `${first ? `${first}, here's` : "Here's"} ${promoLabel(promo)} your next pickup order`;
  const why = "You're getting this because the Perfetto family made this code just for you.";
  const html = letter(`
    <p style="margin:0 0 14px;">Hi${first ? ` ${escapeHtml(first)}` : ""},</p>
    ${paragraphs(note || "A little thank-you from all of us at Perfetto.")}
    ${codeBox(code, promo, expires)}
    ${button(orderUrl, promo?.type === "delivery" ? "Order delivery" : "Order pickup")}
    ${codeTerms(email, false, promo)}
    <p style="margin:16px 0 0;">The Perfetto family</p>
  `, why, links.page);
  const text = `Hi${first ? ` ${first}` : ""},\n\n${(note || "A little thank-you from all of us at Perfetto.").trim()}\n\n` +
    codeTextLines(code, promo, expires, email, orderUrl) + "\n\nThe Perfetto family" + textFooter(why, links.page);
  return { subject, html, text };
}

/** "Tap to confirm" after the sign-up form */
export function confirmEmail({ name, url }) {
  const first = firstName(name);
  const subject = "Confirm your email for Perfetto coupons and updates";
  const html = `<!doctype html><html><body style="margin:0;padding:0;">
<div style="max-width:600px;margin:0 auto;padding:24px 20px;font-family:Helvetica,Arial,sans-serif;font-size:15px;color:#2b211c;line-height:1.55;">
  <p style="margin:0 0 18px;font-family:Georgia,serif;font-style:italic;font-size:20px;color:#7a1f1f;">Perfetto</p>
  <p style="margin:0 0 14px;">Hi${first ? ` ${escapeHtml(first)}` : ""},</p>
  <p style="margin:0 0 14px;">Tap the button to join the Perfetto email list. We send coupons and important updates, and every email has a link to stop them.</p>
  ${button(url, "Yes, add me to the list")}
  <p style="margin:0 0 14px;font-size:13px;color:#6b5e57;">Didn't sign up? Just ignore this email and you won't hear from us.</p>
  <p style="margin:28px 0 0;padding-top:12px;border-top:1px solid #eee3d1;font-size:12px;color:#6b5e57;">
    ${escapeHtml(DATA.info.name)} · ${escapeHtml(DATA.info.address)}, ${escapeHtml(DATA.info.city)} · ${escapeHtml(DATA.info.phone)}
  </p>
</div></body></html>`;
  const text = `Hi${first ? ` ${first}` : ""},\n\nTo join the Perfetto email list, open this link:\n${url}\n\nWe send coupons and important updates. Didn't sign up? Just ignore this email.\n\n${DATA.info.name}, ${DATA.info.address}, ${DATA.info.city}`;
  return { subject, html, text };
}

/* ---------- sending ---------- */

/** Emails sent today (by the email service's day, UTC): orders and requests send two each, plus promo and list emails */
export async function emailsToday(env, now) {
  const d = await database(env);
  const since = now.toISOString().slice(0, 10) + "T00:00:00.000Z";
  const r = await d.prepare(
    "SELECT (SELECT COUNT(*) FROM orders WHERE created_at >= ?1) AS o, (SELECT COUNT(*) FROM requests WHERE created_at >= ?1) AS r, (SELECT COUNT(*) FROM outbox WHERE status = 'sent' AND sent_at >= ?1) AS p"
  ).bind(since).first();
  return 2 * Number(r?.o || 0) + 2 * Number(r?.r || 0) + Number(r?.p || 0);
}

/** How many promo emails may go out now: { left, hold?: "dinner" | "limit", limit, used } */
export async function emailBudget(env, now) {
  const limit = Number.parseInt(env.EMAILS_PER_DAY ?? "100", 10);
  if (!(limit > 0)) return { left: 3 * BATCH, limit: 0, used: 0 };
  const t = tehachapiNow(now);
  const live = await liveStatus(env, now);
  const hours = hoursOn(t.date, DATA.info.schedule, live);
  const used = await emailsToday(env, now);
  // The sandbox has no real orders to leave room for, and no schedule to send what's held: "Right now" is now
  if (live.anyTime) { const left = Math.max(0, limit - used); return { left, limit, used, ...(left ? {} : { hold: "limit" }) }; }
  // While online ordering is open (and half an hour either side), order emails come first
  if (hours && t.minutes >= toMinutes(hours.open) - 30 && t.minutes <= toMinutes(hours.close) + 30) return { left: 0, hold: "dinner", limit, used };
  const left = Math.max(0, limit - EMAIL_RESERVE - used);
  return { left, limit, used, ...(left ? {} : { hold: "limit" }) };
}

async function sendBatch(apiKey, messages, idempotencyKey) {
  const res = await fetch(RESEND_BATCH_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(messages),
  });
  if (res.ok) return { ok: true };
  const detail = await res.text().catch(() => "");
  // 429: over the plan's limit or sending too fast, try again later; 5xx: the service had a problem
  return { ok: false, wait: res.status === 429, retry: res.status >= 500, error: `Resend ${res.status}: ${detail.slice(0, 200)}` };
}

/** One outbox row -> { message, code } to send, or { skip: why } */
async function buildMessage(env, d, row, ctx) {
  const { offer, campaigns, now, from, site } = ctx;
  if (!row.email) return { skip: "The customer is gone" };
  const today = tehachapiNow(now).date;
  const links = await unsubscribeLinks(env, row.contact_id);
  const base = { from, to: [row.email], reply_to: inbox(env), headers: listHeaders(links) };
  const codeRow = async () => (row.code ? d.prepare("SELECT * FROM promo_codes WHERE code = ?1").bind(row.code).first() : null);
  const remember = async (code) => { await d.prepare("UPDATE outbox SET code = ?2 WHERE id = ?1").bind(row.id, code).run(); return code; };

  if (row.kind === "thanks") {
    if (!offer.on) return { skip: "The thank-you offer was turned off" };
    if (row.list === "unsubscribed") return { skip: "Unsubscribed" };
    const order = await d.prepare("SELECT status, test FROM orders WHERE id = ?1").bind(row.order_id).first();
    if (!order || order.status === "cancelled") return { skip: "The order was cancelled" };
    let c = await codeRow();
    if (!c) {
      const promo = { type: "dollars", value: offer.amount, min: offer.min };
      const code = await remember(await makeCode(d, { contactId: row.contact_id, email: row.email, kind: "thanks", ...promo, expires: addDays(today, offer.days), test: !!order.test, now }));
      c = await d.prepare("SELECT * FROM promo_codes WHERE code = ?1").bind(code).first();
    }
    const promo = { ...promoOf(c), days: [] };
    return { code: c.code, message: { ...base, ...thanksEmail({ name: row.name, email: row.email, code: c.code, promo, expires: c.expires, test: !!c.test, onList: row.list === "subscribed", links, site }) } };
  }

  if (row.kind === "campaign") {
    if (!campaigns.has(row.campaign_id)) campaigns.set(row.campaign_id, await d.prepare("SELECT * FROM campaigns WHERE id = ?1").bind(row.campaign_id).first());
    const camp = campaigns.get(row.campaign_id);
    if (!camp || camp.status === "stopped") return { skip: "Stopped" };
    if (row.list !== "subscribed") return { skip: "Not on the list anymore" };
    const o = camp.offer ? JSON.parse(camp.offer) : null;
    if (o?.type === "giftcard") {
      // As the offer is now; one still waiting when the offer ends doesn't go out
      const bonus = giftBonusOn(ctx.settings, today);
      if (!bonus) return { skip: "The gift card bonus ended" };
      return { code: null, message: { ...base, ...campaignEmail({ name: row.name, email: row.email, subject: camp.subject, message: camp.message, bonus, links, site }) } };
    }
    let c = null;
    if (o) {
      c = await codeRow();
      if (!c) {
        const expires = o.until || addDays(today, o.validDays);
        const code = await remember(await makeCode(d, { contactId: row.contact_id, email: row.email, kind: "email", campaignId: camp.id, type: o.type, value: o.value, min: o.min, max: o.max || 0, days: o.days || [], expires, by: camp.created_by, now }));
        c = await d.prepare("SELECT * FROM promo_codes WHERE code = ?1").bind(code).first();
      }
    }
    const promo = c ? promoOf(c) : null;
    return { code: c?.code || null, message: { ...base, ...campaignEmail({ name: row.name, email: row.email, subject: camp.subject, message: camp.message, code: c?.code, promo, expires: c?.expires, links, site }) } };
  }

  if (row.kind === "welcome") {
    // Only one that didn't go out right away (giveWelcome) waits here
    if (row.list === "unsubscribed") return { skip: "Unsubscribed" };
    const c = await codeRow();
    if (!c || c.void_at) return { skip: "The code was cancelled" };
    if (c.used_at) return { skip: "The code was used already" };
    return { code: c.code, message: { ...base, ...welcomeEmail({ name: row.name, email: row.email, code: c.code, promo: promoOf(c), expires: c.expires, links, site }) } };
  }

  if (row.kind === "gift") {
    if (row.list === "unsubscribed") return { skip: "Unsubscribed" };
    const c = await codeRow();
    if (!c || c.void_at) return { skip: "The code was cancelled" };
    const promo = promoOf(c);
    return { code: c.code, message: { ...base, ...giftEmail({ name: row.name, email: row.email, code: c.code, promo, expires: c.expires, note: c.note, links, site }) } };
  }
  return { skip: "Unknown kind" };
}

/**
 * Sends what's due in the outbox, within today's email budget. Called by the
 * schedule and right after the owners send something. Returns { sent, held? }.
 */
export async function sendPromoEmails(env, now = nowFor(env), { batches = 3 } = {}) {
  const from = senderFor(env, "promo");
  if (!env.RESEND_API_KEY || !from || !hasDatabase(env)) return { sent: 0, held: "setup" };
  const d = await database(env);
  const budget = await emailBudget(env, now);
  const room = Math.min(budget.left, batches * BATCH);
  let sent = 0;
  if (room > 0) {
    const { results: rows } = await d.prepare(
      "SELECT o.*, c.email, c.name, c.list FROM outbox o LEFT JOIN contacts c ON c.id = o.contact_id WHERE o.status = 'queued' AND o.send_after <= ?1 ORDER BY o.send_after, o.id LIMIT ?2"
    ).bind(now.toISOString(), room).all();
    const settings = await getSettings(env);
    const ctx = { settings, offer: thanksOffer(settings), campaigns: new Map(), now, from, site: siteUrl(env) };
    const ready = [];
    const finished = []; // [id, status, note]
    for (const row of rows) {
      try {
        const m = await buildMessage(env, d, row, ctx);
        if (m.skip) finished.push([row.id, "skipped", m.skip]);
        else ready.push({ row, ...m });
      } catch (err) {
        console.error("Couldn't write a promo email:", err.message);
        finished.push([row.id, "failed", "Couldn't be written"]);
      }
    }
    const at = now.toISOString();
    for (let i = 0; i < ready.length; i += BATCH) {
      const chunk = ready.slice(i, i + BATCH);
      const res = await sendBatch(env.RESEND_API_KEY, chunk.map((x) => x.message), `outbox-${chunk[0].row.id}-${chunk.at(-1).row.id}-${chunk[0].row.tries}`);
      if (res.ok) {
        await d.batch(chunk.map((x) => d.prepare("UPDATE outbox SET status = 'sent', sent_at = ?2 WHERE id = ?1").bind(x.row.id, at)));
        sent += chunk.length;
        continue;
      }
      console.error("Promo emails didn't send:", res.error);
      if (res.wait) break; // over the limit: the rest wait for the next run
      await d.batch(chunk.map((x) => (res.retry && x.row.tries < 4
        ? d.prepare("UPDATE outbox SET tries = tries + 1 WHERE id = ?1").bind(x.row.id)
        : d.prepare("UPDATE outbox SET status = 'failed', tries = tries + 1, note = ?2 WHERE id = ?1").bind(x.row.id, res.error.slice(0, 120)))));
    }
    if (finished.length) await d.batch(finished.map(([id, status, note]) => d.prepare("UPDATE outbox SET status = ?2, note = ?3 WHERE id = ?1").bind(id, status, note)));
  }
  // A campaign with nothing left to send is done
  await d.prepare("UPDATE campaigns SET status = 'sent' WHERE status = 'sending' AND NOT EXISTS (SELECT 1 FROM outbox WHERE outbox.campaign_id = campaigns.id AND outbox.status = 'queued')").run();
  return { sent, ...(budget.hold ? { held: budget.hold } : {}) };
}

/* ---------- public routes ---------- */

/** "Apply" at checkout: does the code work for this email address and this order? */
async function checkCode(request, env, origin) {
  const body = (await readJson(request, 20000)) || {};
  const who = clientKey(request);
  if (who && (await recentSends(env, "promo-miss", who, 60)) >= WRONG_CODES_PER_HOUR) {
    return respond(429, { error: `Too many promo codes tried. Please call us at ${DATA.info.phone}.` }, origin);
  }
  const now = nowFor(env);
  const live = await liveStatus(env, now);
  const found = await findPromo(env, body.code, oneLine(clean(body.email, 200)), live.date, oneLine(clean(body.phone, 40)));
  if (found.error) {
    if (found.unknown && who) await recordSend(env, "promo-miss", who);
    return respond(400, { error: found.error, wrongEmail: !!found.wrongEmail }, origin);
  }
  const p = found.promo;
  const totals = pickupTotals(DATA, live, body.items, body.tip, p);
  return respond(200, {
    ok: true,
    promo: { code: prettyCode(p.code), type: p.type, value: p.value, min: p.min, max: p.max, expires: p.expires, days: p.days, label: promoLabel(p), text: promoText(p), expiresText: longDate(p.expires) },
    discount: totals.discount, short: totals.promoShort,
  }, origin);
  // (A free-delivery code: the page works out the free delivery itself, with pickupTotals and its delivery price)
}

async function join(request, env, origin) {
  const body = (await readJson(request, 2000)) || {};
  // Every "done" answer is the same, whoever it's for: with the welcome code's terms for the form to mention
  const done = async () => respond(200, { ok: true, welcome: welcomeFor(await getSettings(env)) }, origin);
  if (clean(body.website, 200)) return done(); // spam trap
  const email = oneLine(clean(body.email, 200)).toLowerCase();
  const name = oneLine(clean(body.name, 100));
  if (!isEmail(email)) return respond(400, { error: "Please enter a valid email address." }, origin);
  const who = clientKey(request);
  if (who && (await recentSends(env, "join", who, 60)) >= JOINS_PER_HOUR) {
    return respond(429, { error: "That's several sign-ups in the last hour. Please try again later." }, origin);
  }
  if (who) await recordSend(env, "join", who);
  const d = await database(env);
  const now = nowFor(env);
  await d.prepare("INSERT INTO contacts (email, name, created_at, source) VALUES (?1, ?2, ?3, 'signup') ON CONFLICT(email) DO UPDATE SET name = CASE WHEN contacts.name = '' THEN excluded.name ELSE contacts.name END")
    .bind(email, name, now.toISOString()).run();
  const contact = await d.prepare("SELECT * FROM contacts WHERE email = ?1").bind(email).first();
  // Already on the list, or a link went out in the last 10 minutes: nothing more to send (same answer either way)
  if (contact.list === "subscribed") return done();
  const recent = await d.prepare("SELECT COUNT(*) AS n FROM outbox WHERE kind = 'confirm' AND contact_id = ?1 AND sent_at > ?2")
    .bind(contact.id, new Date(now.getTime() - 10 * 60000).toISOString()).first();
  if (Number(recent?.n) > 0) return done();
  // Someone who unsubscribed stays unsubscribed until they confirm, so nobody can undo it for them
  if (contact.list === "none") await d.prepare("UPDATE contacts SET list = 'pending', list_at = ?2 WHERE id = ?1").bind(contact.id, now.toISOString()).run();
  const sent = await sendList(env, contact, confirmEmail({ name: contact.name || name, url: await confirmLink(env, contact.id) }), now, "confirm");
  if (!sent) return respond(502, { error: `We couldn't send the email just now. Please try again later.` }, origin);
  return done();
}

/** Sends one list email (a sign-up confirmation) right away, and counts it */
async function sendList(env, contact, msg, now, kind) {
  const from = senderFor(env, "promo");
  if (!env.RESEND_API_KEY || !from) return false;
  const d = await database(env);
  let ok = true;
  try {
    await sendEmail(env.RESEND_API_KEY, { from, to: [contact.email], reply_to: inbox(env), ...msg });
  } catch (err) {
    ok = false;
    console.error("List email failed:", err.message);
  }
  await d.prepare("INSERT INTO outbox (kind, contact_id, send_after, status, sent_at, created_at) VALUES (?1, ?2, ?3, ?4, ?3, ?3)")
    .bind(kind, contact.id, now.toISOString(), ok ? "sent" : "failed").run();
  return ok;
}

/** Reads { c, t } from a JSON body, or ?c=&t= (the one-click unsubscribe sends a form body instead) */
async function linkParams(request) {
  const url = new URL(request.url);
  let c = url.searchParams.get("c"), t = url.searchParams.get("t");
  if (!c || !t) {
    const body = (await readJson(request, 2000)) || {};
    c = body.c; t = body.t;
  }
  return { id: Number(c), token: String(t || "") };
}

async function confirm(request, env, origin) {
  const { id, token } = await linkParams(request);
  if (!(await tokenOk(env, "c", id, token))) return respond(400, { error: "That link doesn't work. Please sign up again." }, origin);
  const d = await database(env);
  const contact = await d.prepare("SELECT * FROM contacts WHERE id = ?1").bind(id).first();
  if (!contact) return respond(400, { error: "That link doesn't work. Please sign up again." }, origin);
  const now = nowFor(env);
  await d.prepare("UPDATE contacts SET list = 'subscribed', list_at = ?2 WHERE id = ?1").bind(id, now.toISOString()).run();
  let welcome = null;
  try {
    welcome = await giveWelcome(env, contact, now);
  } catch (err) {
    console.error("Couldn't give the welcome code:", err.message);
  }
  return respond(200, { ok: true, name: firstName(contact.name), welcome }, origin);
}

/** A welcome code as the page after confirming shows it */
const welcomeForPage = (c) => ({ code: prettyCode(c.code), label: promoLabel(promoOf(c)), text: promoText(promoOf(c)), expires: c.expires, expiresText: longDate(c.expires) });

/**
 * The welcome code, once someone confirms their email for the list: their own code for a
 * first online order, emailed right away and shown on the page the link opens. Only for an
 * email address that hasn't ordered online, and one per address, ever: tapping the link
 * again shows the same code (while it's still good) without another email.
 * Returns the code for the page, or null.
 */
export async function giveWelcome(env, contact, now) {
  const d = await database(env);
  const today = tehachapiNow(now).date;
  const mine = () => d.prepare("SELECT * FROM promo_codes WHERE kind = 'welcome' AND email = ?1").bind(contact.email).first();
  const had = await mine();
  if (had) return had.used_at || had.void_at || had.expires < today ? null : welcomeForPage(had);
  const offer = welcomeOffer(await getSettings(env));
  if (!offer.on || (await orderedBefore(d, env, contact.email, contact.phone || ""))) return null;
  let code;
  try {
    code = await makeCode(d, { contactId: contact.id, email: contact.email, kind: "welcome", type: "dollars", value: offer.amount, min: offer.min, expires: addDays(today, offer.days), now });
  } catch (err) {
    const other = await mine(); // the link was tapped twice at once, and the other tap made it
    if (other) return welcomeForPage(other);
    throw err;
  }
  const c = await d.prepare("SELECT * FROM promo_codes WHERE code = ?1").bind(code).first();
  await sendWelcome(env, d, contact, c, now);
  return welcomeForPage(c);
}

/** Emails the welcome code now; if that doesn't work, it waits in the outbox for the schedule to send */
async function sendWelcome(env, d, contact, c, now) {
  const from = senderFor(env, "promo");
  const links = await unsubscribeLinks(env, contact.id);
  let sent = false;
  if (env.RESEND_API_KEY && from) {
    try {
      const msg = welcomeEmail({ name: contact.name, email: contact.email, code: c.code, promo: promoOf(c), expires: c.expires, links, site: siteUrl(env) });
      await sendEmail(env.RESEND_API_KEY, { from, to: [contact.email], reply_to: inbox(env), headers: listHeaders(links), ...msg });
      sent = true;
    } catch (err) {
      console.error("The welcome email didn't go out (it waits in the outbox):", err.message);
    }
  }
  const at = now.toISOString();
  await d.prepare("INSERT INTO outbox (kind, contact_id, code, send_after, status, sent_at, created_at) VALUES ('welcome', ?1, ?2, ?3, ?4, ?5, ?3)")
    .bind(contact.id, c.code, at, sent ? "sent" : "queued", sent ? at : null).run();
}

export async function unsubscribe(env, id, by = "") {
  const d = await database(env);
  const at = nowFor(env).toISOString();
  await d.batch([
    d.prepare("UPDATE contacts SET list = 'unsubscribed', list_at = ?2 WHERE id = ?1").bind(id, at),
    d.prepare("UPDATE outbox SET status = 'skipped', note = ?2 WHERE contact_id = ?1 AND status = 'queued'").bind(id, by ? `Unsubscribed by ${by}` : "Unsubscribed"),
  ]);
}

async function unsubscribeRoute(request, env, origin) {
  const { id, token } = await linkParams(request);
  if (!(await tokenOk(env, "u", id, token))) return respond(400, { error: "That link doesn't work. Please call us and we'll take you off the list." }, origin);
  await unsubscribe(env, id);
  return respond(200, { ok: true }, origin);
}

/** The public routes above; null if the path isn't one of them */
export async function handlePromos(request, env, origin, path) {
  const routes = { "/pickup/promo": checkCode, "/list/join": join, "/list/confirm": confirm, "/list/unsubscribe": unsubscribeRoute };
  const route = routes[path];
  if (!route) return null;
  if (request.method !== "POST") return respond(405, { error: "Method not allowed" }, origin);
  if (!hasDatabase(env)) return respond(503, { error: "This isn't set up yet. Please call us." }, origin);
  return route(request, env, origin);
}

/* ---------- the owners' Customers tab (kitchen.js checks it's the owners) ---------- */

/**
 * Every contact with their order count, spend and last order, and their reservations (made, not
 * declined) and visits (seated), newest activity first. Matched by email address here; a
 * customer's own page (guests.js) also finds what they did under their phone number.
 */
async function contactsWithOrders(env) {
  const d = await database(env);
  const { results } = await d.prepare(
    `SELECT c.*, COALESCE(s.n, 0) AS orders, COALESCE(s.spent, 0) AS spent, s.first AS first_order, s.last AS last_order,
       COALESCE(v.n, 0) AS reservations, COALESCE(v.seated, 0) AS visits, v.last AS last_visit
     FROM contacts c LEFT JOIN (SELECT lower(email) AS e, COUNT(*) AS n, SUM(total) AS spent, MIN(pickup_date) AS first, MAX(pickup_date) AS last
       FROM orders WHERE status != 'cancelled' ${orderFilter(env)} GROUP BY lower(email)) s ON s.e = c.email
     LEFT JOIN (SELECT lower(email) AS e, COUNT(*) AS n, SUM(CASE WHEN status = 'seated' THEN 1 ELSE 0 END) AS seated, MAX(CASE WHEN status = 'seated' THEN date END) AS last
       FROM reservations WHERE status != 'declined' AND email != '' GROUP BY lower(email)) v ON v.e = c.email
     ORDER BY MAX(COALESCE(s.last, ''), COALESCE(v.last, ''), substr(c.created_at, 1, 10)) DESC, c.id DESC LIMIT 5000`
  ).all();
  return results.map((r) => ({ ...r, orders: Number(r.orders), spent: Math.round(Number(r.spent) * 100) / 100, reservations: Number(r.reservations), visits: Number(r.visits), last_visit: r.last_visit || null }));
}

/** Who each promo email can go to: people on the list, narrowed down */
export const AUDIENCES = {
  all: { label: "Everyone on the list", test: () => true },
  customers: { label: "On the list and ordered online", test: (c) => c.orders > 0 },
  regulars: { label: "Regulars: 3 or more orders", test: (c) => c.orders >= 3 },
  lapsed: { label: "Haven't ordered in 60 days", test: (c, today) => c.orders > 0 && c.last_order < addDays(today, -60) },
  never: { label: "On the list, never ordered online", test: (c) => c.orders === 0 },
};
const inAudience = (key, c, today) => c.list === "subscribed" && AUDIENCES[key].test(c, today);

/** Signed up for the email list (confirmed or not) and hasn't placed an online order yet */
const notOrdered = (c) => (c.list === "subscribed" || c.list === "pending") && c.orders === 0;

export async function customersData(env, url, today) {
  const all = await contactsWithOrders(env);
  const q = oneLine(clean(url.searchParams.get("q"), 60)).toLowerCase();
  const filter = url.searchParams.get("filter") || "all";
  const digits = q.replace(/\D/g, "");
  const filters = {
    all: () => true,
    list: (c) => c.list === "subscribed",
    regulars: (c) => c.orders >= 3 || c.visits >= 3,
    lapsed: (c) => c.orders > 0 && c.last_order < addDays(today, -60),
    unsubscribed: (c) => c.list === "unsubscribed",
    notordered: notOrdered,
  };
  const keep = filters[filter] || filters.all;
  const list = all.filter((c) => keep(c) && (!q || c.name.toLowerCase().includes(q) || c.email.includes(q) || (digits.length >= 4 && c.phone.replace(/\D/g, "").includes(digits))));
  return {
    counts: {
      people: all.length,
      customers: all.filter((c) => c.orders > 0).length,
      subscribed: all.filter((c) => c.list === "subscribed").length,
      pending: all.filter((c) => c.list === "pending").length,
      unsubscribed: all.filter((c) => c.list === "unsubscribed").length,
      notOrdered: all.filter(notOrdered).length,
    },
    customers: list.slice(0, 500).map(({ source, ...c }) => ({ ...c, source })),
    more: list.length > 500,
  };
}

/**
 * One customer: their orders, codes and the promo emails they got, and their history and KPIs
 * across online orders, reservations and catering (guests.js: stats, tags, timeline)
 */
export async function customerData(env, id, today) {
  const d = await database(env);
  const c = await d.prepare("SELECT * FROM contacts WHERE id = ?1").bind(id).first();
  if (!c) return null;
  const [orders, codes, emails] = await Promise.all([
    d.prepare(`SELECT id, pickup_date, pickup_time, total, discount, promo_code, status, test FROM orders WHERE lower(email) = ?1 ${orderFilter(env)} ORDER BY id DESC LIMIT 30`).bind(c.email).all(),
    d.prepare(`SELECT p.*, camp.subject, ${ORDER_COLUMNS} FROM promo_codes p LEFT JOIN campaigns camp ON camp.id = p.campaign_id LEFT JOIN orders r ON r.id = p.order_id WHERE p.contact_id = ?1 ORDER BY p.created_at DESC LIMIT 30`).bind(id).all(),
    d.prepare("SELECT o.kind, o.status, o.sent_at, o.send_after, o.note, camp.subject FROM outbox o LEFT JOIN campaigns camp ON camp.id = o.campaign_id WHERE o.contact_id = ?1 ORDER BY o.id DESC LIMIT 30").bind(id).all(),
  ]);
  const history = await guestHistory(env, c, today);
  return {
    contact: c,
    orders: orders.results.map((o) => ({ ...o, number: "P-" + (1000 + o.id) })),
    codes: codes.results.map(codeForApp),
    emails: emails.results,
    ...history,
    stats: { ...history.stats, codes: { ...history.stats.codes, received: codes.results.length } },
  };
}

/** The order a code was used on, for the codes lists (orders joined as r) */
const ORDER_COLUMNS = "r.total AS order_total, r.discount AS order_discount, r.pickup_date AS order_date";

function codeForApp(p) {
  return {
    code: prettyCode(p.code), email: p.email, name: p.name ?? undefined, kind: p.kind, campaign: p.subject || null,
    ...promoOf(p),
    label: promoText(promoOf(p)),
    expires: p.expires, created_at: p.created_at, created_by: p.created_by, note: p.note,
    used_at: p.used_at, order: p.order_id ? "P-" + (1000 + p.order_id) : null, void_at: p.void_at, test: !!p.test,
    // The order it was used on: its total, what the code took off, and its pickup day
    orderTotal: p.order_total == null ? null : Number(p.order_total),
    discount: p.order_discount == null ? null : Number(p.order_discount),
    orderDate: p.order_date || null,
  };
}

/** Where codes came from, for the Codes list's "From" filter: all, welcome, thanks, gift, email, or c<campaign id> */
function codeSource(v) {
  const from = String(v || "all");
  if (["welcome", "thanks", "gift", "email"].includes(from)) return { from, kind: from, campaign: 0 };
  const m = /^c(\d{1,9})$/.exec(from);
  return m ? { from, kind: "", campaign: Number(m[1]) } : { from: "all", kind: "", campaign: 0 };
}
const CODE_STATUSES = ["all", "unused", "used", "expired"];

/** Everything the Promotions screens show */
export async function promosData(env, url, today) {
  const d = await database(env);
  const settings = await getSettings(env);
  const contacts = await contactsWithOrders(env);
  const q = normalizeCode(url.searchParams.get("q") || "");
  const qText = oneLine(clean(url.searchParams.get("q"), 60)).toLowerCase();
  // The outbox and the codes share the kind's name: thanks, gift, welcome
  const stat = (kind) => d.prepare(
    `SELECT (SELECT COUNT(*) FROM outbox WHERE kind = ?1 AND status = 'sent') AS sent,
            (SELECT COUNT(*) FROM outbox WHERE kind = ?1 AND status = 'queued') AS queued,
            (SELECT COUNT(*) FROM promo_codes p JOIN orders r ON r.id = p.order_id WHERE p.kind = ?1 AND r.status != 'cancelled') AS used,
            (SELECT COALESCE(SUM(r.total), 0) FROM promo_codes p JOIN orders r ON r.id = p.order_id WHERE p.kind = ?1 AND r.status != 'cancelled') AS revenue`
  ).bind(kind).first();
  // The codes list: searched (code, name or email), from one source, and used or not
  const source = codeSource(url.searchParams.get("from"));
  const status = CODE_STATUSES.includes(url.searchParams.get("status")) ? url.searchParams.get("status") : "all";
  const matches = `(?1 = '' OR p.code LIKE '%' || ?1 || '%' OR p.email LIKE '%' || ?2 || '%' OR lower(c.name) LIKE '%' || ?2 || '%')
       AND (?3 = '' OR p.kind = ?3) AND (?4 = 0 OR p.campaign_id = ?4)`;
  const state = "CASE WHEN p.void_at IS NOT NULL THEN 'cancelled' WHEN p.used_at IS NOT NULL THEN 'used' WHEN p.expires < ?5 THEN 'expired' ELSE 'unused' END";
  const [thanks, gifts, welcomes, campaigns, codes, codeCounts] = await Promise.all([
    stat("thanks"),
    stat("gift"),
    stat("welcome"),
    d.prepare(
      `SELECT c.*,
         (SELECT COUNT(*) FROM outbox o WHERE o.campaign_id = c.id AND o.status = 'sent') AS sent,
         (SELECT COUNT(*) FROM outbox o WHERE o.campaign_id = c.id AND o.status = 'queued') AS queued,
         (SELECT MIN(send_after) FROM outbox o WHERE o.campaign_id = c.id AND o.status = 'queued') AS next_at,
         (SELECT COUNT(*) FROM outbox o WHERE o.campaign_id = c.id AND o.status = 'failed') AS failed,
         (SELECT COUNT(*) FROM outbox o WHERE o.campaign_id = c.id AND o.status = 'skipped') AS skipped,
         (SELECT COUNT(*) FROM promo_codes p JOIN orders r ON r.id = p.order_id WHERE p.campaign_id = c.id AND r.status != 'cancelled') AS used,
         (SELECT COALESCE(SUM(r.total), 0) FROM promo_codes p JOIN orders r ON r.id = p.order_id WHERE p.campaign_id = c.id AND r.status != 'cancelled') AS revenue
       FROM campaigns c ORDER BY c.id DESC LIMIT 30`
    ).all(),
    d.prepare(
      `SELECT * FROM (SELECT p.*, c.name, camp.subject, ${ORDER_COLUMNS}, ${state} AS state
         FROM promo_codes p LEFT JOIN contacts c ON c.id = p.contact_id LEFT JOIN campaigns camp ON camp.id = p.campaign_id LEFT JOIN orders r ON r.id = p.order_id
         WHERE ${matches})
       WHERE ?6 = 'all' OR state = ?6 OR (?6 = 'expired' AND state = 'cancelled')
       ORDER BY created_at DESC LIMIT 200`
    ).bind(q, qText, source.kind, source.campaign, today, status).all(),
    d.prepare(`SELECT ${state} AS state, COUNT(*) AS n FROM promo_codes p LEFT JOIN contacts c ON c.id = p.contact_id WHERE ${matches} GROUP BY state`)
      .bind(q, qText, source.kind, source.campaign, today).all(),
  ]);
  const count = (...states) => codeCounts.results.filter((r) => states.includes(r.state)).reduce((n, r) => n + Number(r.n), 0);
  const num = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v) || 0]));
  const budget = await emailBudget(env, nowFor(env));
  const queued = await d.prepare("SELECT COUNT(*) AS n FROM outbox WHERE status = 'queued'").first();
  const next = await nextClosedSend(env, nowFor(env));
  return {
    offer: thanksOffer(settings),
    welcome: welcomeOffer(settings),
    nextClosed: next,
    giftBonus: giftBonusOn(settings, today),
    thanks: num(thanks),
    gifts: num(gifts),
    welcomes: num(welcomes),
    campaigns: campaigns.results.map((c) => ({
      id: c.id, created_at: c.created_at, created_by: c.created_by, subject: c.subject, message: c.message, audience: c.audience,
      audienceLabel: AUDIENCES[c.audience]?.label || c.audience, offer: c.offer ? JSON.parse(c.offer) : null, status: c.status, total: c.total,
      next_at: c.next_at || null, sent: Number(c.sent), queued: Number(c.queued), failed: Number(c.failed), skipped: Number(c.skipped), used: Number(c.used), revenue: Number(c.revenue),
    })),
    codes: codes.results.map(codeForApp),
    // How many codes match the search and "From", by whether they were used (expired counts cancelled ones too)
    codeCounts: { all: count("unused", "used", "expired", "cancelled"), unused: count("unused"), used: count("used"), expired: count("expired", "cancelled") },
    codeFilter: { status, from: source.from },
    audiences: Object.fromEntries(Object.entries(AUDIENCES).map(([k, a]) => [k, { label: a.label, count: contacts.filter((c) => inAudience(k, c, today)).length }])),
    sending: { limit: budget.limit, used: budget.used, left: budget.left, hold: budget.hold || null, queued: Number(queued?.n || 0), reserve: EMAIL_RESERVE },
  };
}

/* ---------- the owners' changes (kitchen.js logs them; refuse() turns away bad input) ---------- */

const whole = (v) => Number.isInteger(Number(v)) ? Number(v) : NaN;
const roundCents = (v) => Math.round(Number(v) * 100) / 100;

/** A promo email's or a gift's offer, as the app sends it; null for none */
export function readOffer(o, today, refuse, deliveryOk = false) {
  if (!o || typeof o !== "object" || !o.type || o.type === "none") return null;
  if (o.type === "delivery" && !deliveryOk) refuse("Free delivery codes work once delivery is on (Settings → Delivery by DoorDash).");
  // Free delivery: nothing off the food, the delivery's free (on a delivery order of at least the minimum)
  const type = o.type === "percent" ? "percent" : o.type === "delivery" ? "delivery" : "dollars";
  const value = type === "percent" ? whole(o.value) : type === "delivery" ? 0 : roundCents(o.value);
  if (type === "dollars" && !(value >= 1 && value <= 100)) refuse("The discount is $1 to $100.");
  if (type === "percent" && !(value >= 5 && value <= 50)) refuse("The discount is 5% to 50%.");
  const min = roundCents(o.min || 0);
  if (!(min >= 0 && min <= 500)) refuse("The order minimum is $0 to $500.");
  // A percent-off code can take off at most this many dollars (0 or empty: no limit)
  const max = type === "percent" ? roundCents(o.max || 0) : 0;
  if (!(max === 0 || (max >= 1 && max <= 500))) refuse("The most off is $1 to $500, or leave it empty for no limit.");
  let validDays = null, until = null;
  if (o.until) {
    if (!isDate(o.until) || o.until < today) refuse("Choose a last day that hasn't passed.");
    if (o.until > addDays(today, 180)) refuse("A code can last up to 6 months.");
    until = o.until;
  } else {
    validDays = whole(o.validDays);
    if (!(validDays >= 1 && validDays <= 90)) refuse("A code lasts 1 to 90 days.");
  }
  const open = DATA.info.schedule.days;
  const days = Array.isArray(o.days) ? [...new Set(o.days.map(Number))].filter((d) => open.includes(d)).sort() : [];
  return { type, value, min, max, validDays, until, days: days.length === open.length ? [] : days };
}

/** A promo email's offer: a code (readOffer), or the gift card bonus as it's set on the Gift cards tab */
async function campaignOffer(env, o, today, refuse) {
  if (o?.type !== "giftcard") return { offer: readOffer(o, today, refuse, await deliveryOk(env)), bonus: null };
  const bonus = giftBonusOn(await getSettings(env), today);
  if (!bonus) refuse("Turn on the bonus offer first (Gift cards tab), then send its email.");
  const { spend, until, from, through, audience } = bonus;
  return { offer: { type: "giftcard", value: bonus.bonus, min: spend, until: until || null, from: from || "", through: through || "", audience: audience || "all" }, bonus };
}

/** Delivery by DoorDash is on (delivery-settings.js), so a free-delivery code can be used */
const deliveryOk = async (env) => deliveryOn(env, await getSettings(env));

function readEmailText(a, refuse) {
  const subject = oneLine(clean(a.subject, 120));
  const message = clean(a.message, 3000);
  if (!subject) refuse("Write a subject line.");
  if (!message) refuse("Write a message.");
  return { subject, message };
}

/**
 * The owners' promo changes. Returns the words for the change log.
 * Actions: offer.set, welcome.set, campaign.test, campaign.send, campaign.stop, code.void,
 * code.gift, contact.unsubscribe, contact.invite (a code isn't extended: it ends on its date)
 */
export async function promoAction(env, who, a, today, refuse) {
  const d = await database(env);
  const now = nowFor(env);
  switch (a.action) {
    case "offer.set": {
      const on = a.on === true;
      const amount = roundCents(a.amount), min = roundCents(a.min), days = whole(a.days), hours = whole(a.hours);
      if (!(amount >= 1 && amount <= 50)) refuse("The thank-you discount is $1 to $50.");
      if (!(min >= 0 && min <= 200)) refuse("The order minimum is $0 to $200.");
      if (!(days >= 3 && days <= 60)) refuse("The code lasts 3 to 60 days.");
      if (!(hours >= 1 && hours <= 168)) refuse("Send it 1 to 168 hours after the first order.");
      await setSetting(env, "thanksOffer", { on, amount, min, days, hours });
      return on
        ? `Set the thank-you offer: ${promoText({ type: "dollars", value: amount, min })}, good for ${days} days, sent ${hours} hours after a first order`
        : "Turned off the thank-you offer after a first order";
    }
    case "welcome.set": {
      const on = a.on === true;
      const amount = roundCents(a.amount), min = roundCents(a.min), days = whole(a.days);
      if (!(amount >= 1 && amount <= 50)) refuse("The welcome discount is $1 to $50.");
      if (!(min >= 0 && min <= 200)) refuse("The order minimum is $0 to $200.");
      if (!(days >= 3 && days <= 90)) refuse("The code lasts 3 to 90 days.");
      await setSetting(env, "welcomeOffer", { on, amount, min, days });
      return on
        ? `Set the welcome code for joining the email list: ${promoText({ type: "dollars", value: amount, min })} on a first online order, good for ${days} days`
        : "Turned off the welcome code for joining the email list";
    }
    case "campaign.test": {
      const { subject, message } = readEmailText(a, refuse);
      const { offer, bonus } = await campaignOffer(env, a.offer, today, refuse);
      const from = senderFor(env, "promo");
      if (!env.RESEND_API_KEY || !from) refuse("Email isn't set up yet.");
      const sample = "PFTEST0000"; // never a real code: 0 isn't in the codes' alphabet
      const msg = campaignEmail({
        name: who, email: inbox(env)[0] || "", subject, message, test: true, site: siteUrl(env),
        bonus, code: offer && !bonus ? sample : null, promo: bonus ? null : offer, expires: offer && !bonus ? offer.until || addDays(today, offer.validDays) : null,
        links: { page: `${siteUrl(env)}/email`, oneClick: `${siteUrl(env)}/email` },
      });
      try {
        await sendEmail(env.RESEND_API_KEY, { from, to: inbox(env), ...msg });
      } catch (err) {
        console.error("Test promo email failed:", err.message);
        refuse("The test email didn't go out. Please try again in a minute.");
      }
      await d.prepare("INSERT INTO outbox (kind, contact_id, send_after, status, sent_at, created_at) VALUES ('test', 0, ?1, 'sent', ?1, ?1)").bind(now.toISOString()).run();
      return `Sent a test of "${subject}" to the restaurant's inbox`;
    }
    case "campaign.send": {
      const { subject, message } = readEmailText(a, refuse);
      const { offer, bonus } = await campaignOffer(env, a.offer, today, refuse);
      if (!AUDIENCES[a.audience]) refuse("Choose who it goes to.");
      if (!env.RESEND_API_KEY || !senderFor(env, "promo")) refuse("Email isn't set up yet.");
      // The next closed day (Sunday or Monday morning), unless they chose right now
      const when = a.when === "now" ? null : await nextClosedSend(env, now);
      if (bonus?.until && when && when.day > bonus.until) refuse(`The gift card bonus ends ${longDate(bonus.until)}, before this email would go out (${when.text}). Choose "Right now", or give the bonus a later last day.`);
      const people = (await contactsWithOrders(env)).filter((c) => inAudience(a.audience, c, today));
      if (!people.length) refuse("Nobody is in that group yet.");
      const res = await d.prepare("INSERT INTO campaigns (created_at, created_by, subject, message, offer, audience, status, total) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'sending', ?7)")
        .bind(now.toISOString(), who, subject, message, offer ? JSON.stringify(offer) : "", a.audience, people.length).run();
      const id = Number(res.meta.last_row_id);
      const at = when ? when.at : now.toISOString();
      for (let i = 0; i < people.length; i += 100) {
        await d.batch(people.slice(i, i + 100).map((c) => d.prepare("INSERT INTO outbox (kind, contact_id, campaign_id, send_after, created_at) VALUES ('campaign', ?1, ?2, ?3, ?4)").bind(c.id, id, at, now.toISOString())));
      }
      const n = people.length;
      const offerWords = bonus ? `, with the gift card bonus (${money(bonus.bonus)} for every ${money(bonus.spend)})` : offer ? `, each with their own code for ${promoText(offer)}` : "";
      if (at > now.toISOString()) {
        return `Scheduled "${subject}" for ${longDate(when.day)} at 10 AM, to ${n} ${n === 1 ? "person" : "people"}${offerWords}`;
      }
      const out = await sendPromoEmails(env, now, { batches: 1 });
      const later = n - out.sent;
      const whenText = !later ? "" : out.held === "dinner" ? ` (${out.sent ? `${out.sent} sent, the rest` : "they"} go out after the dinner rush)` : out.held === "limit" || out.held ? ` (${out.sent} sent, the rest go out as the daily email limit allows)` : ` (${out.sent} sent so far)`;
      return `Sent "${subject}" to ${n} ${n === 1 ? "person" : "people"}${offerWords}${whenText}`;
    }
    case "campaign.stop": {
      const camp = await d.prepare("SELECT * FROM campaigns WHERE id = ?1").bind(whole(a.id)).first();
      if (!camp) refuse("That email wasn't found.");
      const r = await d.prepare("UPDATE outbox SET status = 'skipped', note = 'Stopped' WHERE campaign_id = ?1 AND status = 'queued'").bind(camp.id).run();
      await d.prepare("UPDATE campaigns SET status = 'stopped' WHERE id = ?1 AND status = 'sending'").bind(camp.id).run();
      return `Stopped "${camp.subject}" (${Number(r.meta?.changes) || 0} not sent)`;
    }
    case "code.void": {
      const code = normalizeCode(a.code);
      const r = await d.prepare("UPDATE promo_codes SET void_at = ?2 WHERE code = ?1 AND used_at IS NULL AND void_at IS NULL").bind(code, now.toISOString()).run();
      if (Number(r.meta?.changes) !== 1) refuse("That code is already used or cancelled.");
      return `Cancelled promo code ${prettyCode(code)}`;
    }
    case "code.gift": {
      // For a customer in the app (contactId), or anyone by the email address the owners type in:
      // they're added as a customer who isn't on the email list (and someone already here keeps their place on it)
      let c;
      if (a.contactId != null) c = await d.prepare("SELECT * FROM contacts WHERE id = ?1").bind(whole(a.contactId)).first();
      else {
        const email = oneLine(clean(a.email, 200)).toLowerCase();
        if (!isEmail(email)) refuse("Type their email address: the code only works with it.");
        await d.prepare("INSERT INTO contacts (email, name, created_at, source) VALUES (?1, ?2, ?3, 'owners') ON CONFLICT(email) DO UPDATE SET name = CASE WHEN contacts.name = '' THEN excluded.name ELSE contacts.name END")
          .bind(email, oneLine(clean(a.name, 100)), now.toISOString()).run();
        c = await d.prepare("SELECT * FROM contacts WHERE email = ?1").bind(email).first();
      }
      if (!c) refuse("That customer wasn't found.");
      const offer = readOffer({ ...a.offer, type: a.offer?.type || "dollars" }, today, refuse, await deliveryOk(env));
      if (!offer) refuse("Choose the discount.");
      const note = clean(a.note, 600);
      const expires = offer.until || addDays(today, offer.validDays);
      const code = await makeCode(d, { contactId: c.id, email: c.email, kind: "gift", type: offer.type, value: offer.value, min: offer.min, max: offer.max, days: offer.days, expires, by: who, note, now });
      let how = "not emailed: read it to them";
      if (a.send === true) {
        if (c.list === "unsubscribed") how = "not emailed, they unsubscribed: read it to them";
        else {
          await d.prepare("INSERT INTO outbox (kind, contact_id, code, send_after, created_at) VALUES ('gift', ?1, ?2, ?3, ?3)").bind(c.id, code, now.toISOString()).run();
          const out = await sendPromoEmails(env, now, { batches: 1 });
          how = out.sent ? "emailed" : out.held === "dinner" ? "emails after the dinner rush" : "emails as the daily email limit allows";
        }
      }
      return `Made promo code ${prettyCode(code)} for ${c.name || c.email}: ${promoText(offer)}, good through ${longDate(expires)} (${how})`;
    }
    case "contact.unsubscribe": {
      const c = await d.prepare("SELECT * FROM contacts WHERE id = ?1").bind(whole(a.id)).first();
      if (!c) refuse("That customer wasn't found.");
      await unsubscribe(env, c.id, who);
      return `Took ${c.name || c.email} off the email list and offers`;
    }
    case "contact.invite": {
      const c = await d.prepare("SELECT * FROM contacts WHERE id = ?1").bind(whole(a.id)).first();
      if (!c) refuse("That customer wasn't found.");
      if (c.list === "subscribed") refuse("They're already on the list.");
      if (!(await sendList(env, c, confirmEmail({ name: c.name, url: await confirmLink(env, c.id) }), now, "confirm"))) refuse("The email didn't go out. Please try again in a minute.");
      return `Emailed ${c.name || c.email} a link to join the email list`;
    }
    default:
      return null;
  }
}
