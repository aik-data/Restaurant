/*
 * Online pickup orders (POST /pickup), from perfettotehachapi.com/pickup.
 * ------------------------------------------------------------
 * The order is checked again here with the same code the page uses
 * (site/src/lib/pickup.js): dishes and prices from the menu file, the
 * sold-out list, the pickup time, tax and tip. Then it is saved (so it shows
 * in the kitchen app), and the restaurant and the customer are emailed.
 *
 * A personal promo code (promos.js) comes off the food before tax; the order's
 * customer goes on the customer list (and the email list if they ticked the
 * box), and a first order queues the thank-you offer for the next day.
 *
 * TEST MODE (PICKUP_MODE = "test" in wrangler.toml, for now): no payment is
 * taken; orders are marked TEST everywhere. When Clover is connected, live mode
 * will send the customer to Clover's payment page first, save the order as
 * waiting for payment, and do the rest (print, emails) when Clover confirms.
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { pickupSlots, pickupTotals, toMinutes, timeLabel, optionsText } from "../../site/src/lib/pickup.js";
import { liveStatus } from "./live.js";
import { insertOrder, hasDatabase, recentSends, recordSend, setOrderEmails } from "./store.js";
import { findPromo, claimPromo, attachPromo, unclaimPromo, prettyCode, saveCustomer, queueThanks } from "./promos.js";
import { notify, inBackground } from "./push.js";
import { clean, oneLine, escapeHtml, money, layout, detailsTableHtml, sendEmail, senderFor, respond, nowFor, isEmail, isPhone, readJson, clientKey } from "./shared.js";

const WIDTH = 32; // characters across a receipt printer
const pad = (left, right) => left + " ".repeat(Math.max(1, WIDTH - left.length - right.length)) + right;
const rule = "-".repeat(WIDTH);
/** "3 items" */
const itemCount = (order) => { const n = order.items.reduce((t, l) => t + (Number(l.qty) || 0), 0); return `${n} item${n === 1 ? "" : "s"}`; };

/** The kitchen ticket, line by line, as it prints */
/** The kitchen ticket. prices: false leaves the money off (what kitchen staff see; the owners see it all) */
export function ticketLines(order, { prices = true } = {}) {
  const out = [
    order.test ? "ONLINE PICKUP          ** TEST **" : "ONLINE PICKUP",
    pad(order.number, (order.asap ? "ASAP ~" : "Pickup ") + timeLabel(toMinutes(order.pickup_time))),
    order.name,
    order.phone,
    rule,
  ];
  for (const l of order.items) {
    out.push(prices ? pad(`${l.qty}  ${l.name}`.slice(0, WIDTH - 9), money(l.amount)) : `${l.qty}  ${l.name}`.slice(0, WIDTH));
    // The side and extras, indented under the dish
    if (l.side) out.push(`   Side: ${l.side}`.slice(0, WIDTH));
    for (const a of l.addOns || []) out.push(`   + ${a.name}`.slice(0, WIDTH));
  }
  out.push(rule);
  if (order.notes) {
    const words = ("Notes: " + order.notes).split(/\s+/);
    let line = "";
    for (const w of words) {
      if ((line + " " + w).trim().length > WIDTH) { out.push(line); line = w; } else line = (line + " " + w).trim();
    }
    if (line) out.push(line);
    out.push(rule);
  }
  if (prices) {
    out.push(pad("Subtotal", money(order.subtotal)));
    if (order.discount) out.push(pad(`Promo ${prettyCode(order.promo_code)}`.slice(0, WIDTH - 9), "-" + money(order.discount)));
    out.push(pad("Tax", money(order.tax)), pad("Tip", money(order.tip)), pad("TOTAL", money(order.total)));
  }
  out.push(order.test ? "TEST ORDER: NOT CHARGED" : "PAID ONLINE");
  return out;
}

function itemsTableHtml(order) {
  const row = (a, b, style = "") => `<tr><td style="padding:6px 0;border-top:1px solid #eee3d1;${style}">${a}</td><td style="padding:6px 0;border-top:1px solid #eee3d1;text-align:right;white-space:nowrap;${style}">${b}</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:15px;">` +
    order.items.map((l) => row(`${l.qty} × ${escapeHtml(l.name)}${optionsText(l) ? `<br><span style="color:#6b5e57;font-size:14px;">${escapeHtml(optionsText(l))}</span>` : ""}`, money(l.amount))).join("") +
    row("Subtotal", money(order.subtotal), "color:#6b5e57;") +
    (order.discount ? row(`Promo code ${escapeHtml(prettyCode(order.promo_code))}`, "-" + money(order.discount), "color:#6b5e57;") : "") +
    row("Tax", money(order.tax), "color:#6b5e57;") + row(escapeHtml(order.tipLabel || "Tip"), money(order.tip), "color:#6b5e57;") +
    row("<strong>Total</strong>", `<strong>${money(order.total)}</strong>`, "border-top:2px solid #2b211c;") +
    `</table>`;
}

const testBanner = (who) => `<p style="margin:0 0 16px;background:#fff4cc;border-radius:8px;padding:10px 14px;font-size:14px;"><strong>Test order:</strong> no card was charged. ${who}</p>`;

/** "ASAP, about 5:40 PM" or "5:45 PM" */
const whenText = (order) => (order.asap ? "ASAP, about " : "") + timeLabel(toMinutes(order.pickup_time));

function restaurantPickupEmail(order) {
  const subject = `${order.test ? "TEST " : ""}Pickup order ${order.number}: ${whenText(order)} today, ${money(order.total)}`;
  const html = layout(`Pickup order ${order.number}`, `
    ${order.test ? testBanner("Online ordering is in test mode.") : ""}
    <p style="margin:0 0 16px;font-size:18px;"><strong>${order.asap ? `As soon as possible: ready by about ${timeLabel(toMinutes(order.pickup_time))}` : `Pickup at ${timeLabel(toMinutes(order.pickup_time))} today`}</strong></p>
    ${detailsTableHtml([["Name", order.name], ["Phone", order.phone], ["Email", order.email]])}
    ${itemsTableHtml(order)}
    ${order.notes ? `<h2 style="font-size:16px;margin:20px 0 6px;">Notes</h2><p style="margin:0;white-space:pre-wrap;">${escapeHtml(order.notes)}</p>` : ""}
    <h2 style="font-size:16px;margin:20px 0 6px;">Kitchen ticket</h2>
    <pre style="margin:0;padding:12px;background:#fcf9f3;border-radius:8px;font-size:13px;line-height:1.4;">${escapeHtml(ticketLines(order).join("\n"))}</pre>
    <p style="margin:16px 0 0;font-size:14px;">It's also in the Perfetto Kitchen app. Reply to this email to reach ${escapeHtml(order.name)}.</p>
  `);
  const text = ticketLines(order).join("\n") + `\n\nEmail: ${order.email}\nReply to this email to reach the customer.`;
  return { subject, html, text };
}

function customerPickupEmail(order) {
  const when = timeLabel(toMinutes(order.pickup_time));
  const ready = order.asap ? `Ready around ${when} today` : `Ready for pickup at ${when} today`;
  const first = order.name.split(" ")[0];
  const subject = `${order.test ? "TEST: " : ""}Your Perfetto pickup order ${order.number}: ready ${order.asap ? "around" : "at"} ${when}`;
  const html = layout(`Thanks, ${first}! Your pickup order is in.`, `
    ${order.test ? testBanner("This was a test of our online ordering.") : ""}
    <p style="margin:0 0 16px;font-size:18px;"><strong>${ready}</strong><br><span style="font-size:15px;">${escapeHtml(DATA.info.name)}, ${escapeHtml(DATA.info.address)}, ${escapeHtml(DATA.info.city)}</span></p>
    <p style="margin:0 0 16px;">Order number <strong>${order.number}</strong>. Give us your name at the counter.</p>
    ${itemsTableHtml(order)}
    ${order.notes ? `<p style="margin:16px 0 0;"><strong>Your notes:</strong> ${escapeHtml(order.notes)}</p>` : ""}
    <p style="margin:24px 0 0;">Need to change something? Call us at <a href="${DATA.info.phoneHref}" style="color:#b8402f;">${escapeHtml(DATA.info.phone)}</a>.</p>
    <p style="margin:16px 0 0;">Thank you,<br>The Perfetto family</p>
  `);
  const text = `Thanks, ${first}! Your Perfetto pickup order ${order.number} is in.\n${ready}, ${DATA.info.address}, ${DATA.info.city}.\n\n` +
    order.items.map((l) => `${l.qty} x ${l.name}${optionsText(l) ? ` (${optionsText(l)})` : ""}: ${money(l.amount)}`).join("\n") +
    (order.discount ? `\nPromo code ${prettyCode(order.promo_code)}: -${money(order.discount)}` : "") +
    `\nTotal: ${money(order.total)}${order.test ? " (test order, not charged)" : ""}\n\nQuestions? Call ${DATA.info.phone}.\n\nThe Perfetto family`;
  return { subject, html, text };
}

/** Pickup emails come from their own sender, so they stand out from catering in the inbox */
const fromFor = (env) => senderFor(env, "pickup");

const inbox = (env) => String(env.CATERING_TO_EMAIL || DATA.info.orderEmail || "").split(",").map((s) => s.trim()).filter(Boolean);

// More orders than this from one connection in an hour are refused, so a script can't fill
// the kitchen app with fake orders or send confirmation emails to strangers
export const ORDERS_PER_HOUR = 10;

export async function handlePickup(request, env, origin, ctx) {
  const body = await readJson(request);
  if (!body || typeof body !== "object") return respond(400, { error: "Invalid request." }, origin);
  if (clean(body.website, 200)) return respond(200, { ok: true }, origin); // spam trap

  if (!hasDatabase(env)) return respond(503, { error: "Online ordering isn't set up yet. Please call us to order." }, origin);
  if (env.PICKUP_MODE === "live") return respond(503, { error: "Online payment isn't connected yet. Please call us to order." }, origin);

  const now = nowFor(env);
  const live = await liveStatus(env, now);
  const slots = pickupSlots(DATA, live, now);
  if (!slots.open) return respond(400, { error: slots.message }, origin);
  // "asap" = as soon as possible, worked out now on the server's clock
  const asap = body.pickupTime === "asap";
  const slot = asap ? slots.asap : slots.slots.find((s) => s.time === body.pickupTime && !s.full);
  if (!slot) return respond(400, { error: "That pickup time isn't available anymore. Please choose another one." }, origin);

  const name = oneLine(clean(body.name, 100));
  const phone = oneLine(clean(body.phone, 40));
  const email = oneLine(clean(body.email, 200));
  const notes = clean(body.notes, 500);
  if (!name) return respond(400, { error: "Please enter your name." }, origin);
  if (!isPhone(phone)) return respond(400, { error: "Please enter a phone number we can reach you at." }, origin);
  if (!isEmail(email)) return respond(400, { error: "Please enter a valid email address." }, origin);

  // A personal promo code: it must belong to this email address, and still work today
  let promo = null;
  if (clean(body.promo, 40)) {
    const found = await findPromo(env, body.promo, email, live.date);
    if (found.error) return respond(400, { error: found.error, promo: true }, origin);
    promo = found.promo;
  }
  const totals = pickupTotals(DATA, live, body.items, body.tip, promo);
  if (totals.problems.length) return respond(400, { error: totals.problems[0] }, origin);
  if (!totals.lines.length) return respond(400, { error: "Please add at least one dish." }, origin);
  if (promo && totals.promoShort > 0) {
    return respond(400, { error: `Your promo code is for orders of ${money(promo.min)} or more. Add ${money(totals.promoShort)} more, or remove the code.`, promo: true }, origin);
  }

  const who = clientKey(request);
  if (who && (await recentSends(env, "pickup", who, 60)) >= ORDERS_PER_HOUR) {
    return respond(429, { error: `You've placed several orders in the last hour. To order more, please call us at ${DATA.info.phone}.` }, origin);
  }

  // The code is marked used before the order is saved, so two orders can't both use it
  if (promo && !(await claimPromo(env, promo.code, now))) return respond(400, { error: "That promo code has already been used.", promo: true }, origin);
  let order;
  try {
    order = await insertOrder(env, {
      pickup_date: live.date, pickup_time: slot.time, asap, name, phone, email, notes,
      items: totals.lines, subtotal: totals.subtotal, tax: totals.tax, tip: totals.tip, total: totals.total, test: true,
      promo_code: promo?.code || null, discount: totals.discount,
    });
  } catch (err) {
    if (promo) await unclaimPromo(env, promo.code);
    throw err;
  }
  if (promo) await attachPromo(env, promo.code, order.id);
  order.tipLabel = totals.tipLabel;
  if (who) await recordSend(env, "pickup", who);

  // The customer list, and the thank-you offer after a first order. Never stops the order.
  let thanks = null;
  try {
    const contact = await saveCustomer(env, { name, email, phone }, body.specials === true, now);
    thanks = await queueThanks(env, order, contact, now);
  } catch (err) {
    console.error("Couldn't save the customer or the thank-you offer:", err.message);
  }
  // A notification on the owners' phones, sent while the emails go out
  const pushed = notify(env, {
    title: `New pickup order ${order.number}${order.test ? " (test)" : ""}`,
    body: `${whenText(order)} · ${name} · ${itemCount(order)}`,
    tag: order.number,
  });

  // Emails: the order is already saved (and in the kitchen app) if these fail
  let emailed = false, confirmationSent = false;
  const from = fromFor(env);
  if (env.RESEND_API_KEY && from) {
    try {
      const m = restaurantPickupEmail(order);
      await sendEmail(env.RESEND_API_KEY, { from, to: inbox(env), reply_to: email, ...m });
      emailed = true;
    } catch (err) { console.error("Pickup email to the restaurant failed:", err.message); }
    try {
      const m = customerPickupEmail(order);
      await sendEmail(env.RESEND_API_KEY, { from, to: [email], reply_to: inbox(env), ...m });
      confirmationSent = true;
    } catch (err) { console.error("Pickup confirmation failed:", err.message); }
  }
  // The kitchen app flags an order whose emails didn't go out
  await setOrderEmails(env, order.id, emailed, confirmationSent);
  await inBackground(ctx, pushed);

  return respond(200, {
    ok: true, test: true, number: order.number, asap, pickupTime: slot.time, pickupLabel: slot.label,
    lines: totals.lines, subtotal: totals.subtotal, discount: totals.discount, promoCode: promo ? prettyCode(promo.code) : null,
    tax: totals.tax, tip: totals.tip, tipLabel: totals.tipLabel, total: totals.total,
    ticket: ticketLines(order), emailed, confirmationSent,
    thanks: thanks ? { amount: thanks.amount, min: thanks.min, days: thanks.days, hours: thanks.hours } : null,
  }, origin);
}
