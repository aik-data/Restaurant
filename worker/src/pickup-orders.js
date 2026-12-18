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
 * TEST MODE (PICKUP_MODE = "test" in wrangler.toml): no payment is taken;
 * orders are marked TEST everywhere.
 * LIVE MODE (PICKUP_MODE = "live"): the customer pays on Clover's payment page
 * first (clover.js). Until Clover confirms the payment the order waits in the
 * checkouts table, holding its pickup time; then it becomes an order, shows in
 * the kitchen app, is emailed and prints in Clover. Unpaid ones lapse after
 * half an hour, and cancelling a paid order in the kitchen app refunds it.
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { pickupSlots, pickupTotals, toMinutes, timeLabel, optionsText, customerOptionsText, sideText, isSoupSide } from "../../site/src/lib/pickup.js";
import { liveStatus } from "./live.js";
import {
  insertOrder, getOrder, hasDatabase, database, recentSends, recordSend, setOrderEmails, setOrderFields,
  insertCheckout, getCheckout, checkoutBySession, setCheckoutSession, moveCheckout, checkoutsHolding, staleCheckouts,
  checkoutsToFind, claimCheck, usedPayments, getSettings, setSetting,
} from "./store.js";
import { findPromo, claimPromo, attachPromo, unclaimPromo, releasePromo, prettyCode, saveCustomer, queueThanks } from "./promos.js";
import { cloverReady, taxRateFor, checkoutLines, createCheckout, signatureOk, readNotice, getPayment, paymentWentThrough, paidCents, nameOrder, printOrder, onlineOrderType, createFreeOrder, ordersBetween, findCheckoutPayment, giftTender, recordGiftPayment, deleteOrder } from "./clover.js";
import { giftForOrder, holdGift, releaseGift, checkoutsWithGift, useForOrder, codeEnd, giftPaymentNotice, takeFromCard, normalizeCode } from "./giftcards.js";
import { notify, inBackground } from "./push.js";
import { linkPaymentNotice } from "./paylinks.js";
import { deliveryForOrder, bookDelivery, clockText, courierName, arriveText } from "./deliveries.js";
import { clean, oneLine, escapeHtml, money, layout, detailsTableHtml, sendEmail, senderFor, respond, nowFor, isEmail, isPhone, readJson, clientKey } from "./shared.js";

const WIDTH = 32; // characters across a receipt printer
const pad = (left, right) => left + " ".repeat(Math.max(1, WIDTH - left.length - right.length)) + right;
const rule = "-".repeat(WIDTH);
/** "3 items" */
const itemCount = (order) => { const n = order.items.reduce((t, l) => t + (Number(l.qty) || 0), 0); return `${n} item${n === 1 ? "" : "s"}`; };

/** Words wrapped to the width of the receipt */
function wrap(text) {
  const out = [];
  let line = "";
  for (const w of String(text).split(/\s+/).filter(Boolean)) {
    if ((line + " " + w).trim().length > WIDTH) { if (line) out.push(line); line = w.slice(0, WIDTH); } else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  return out;
}
const stars = "*".repeat(WIDTH);

/**
 * The kitchen ticket, line by line, as it prints. A food allergy is boxed in stars
 * at the top, before the dishes. prices: false leaves the money off (what kitchen
 * staff see; the owners see it all)
 */
export function ticketLines(order, { prices = true } = {}) {
  const d = order.delivery;
  const head = d ? `${courierName(d).toUpperCase()} DELIVERY` : "ONLINE PICKUP";
  const out = [
    order.test ? pad(head, "** TEST **") : head,
    pad(order.number, (order.asap ? "ASAP ~" : d ? "Ready " : "Pickup ") + timeLabel(toMinutes(order.pickup_time))),
    order.name,
    order.phone,
  ];
  // Where the driver takes it (the kitchen bags and labels it for them), and when the customer wants it
  if (d) out.push(...wrap("Deliver to: " + d.address), ...(d.instructions ? wrap("Note: " + d.instructions) : []));
  if (d?.deliverAt && d.deliverAt !== "asap") out.push(`Wanted there at ${timeLabel(toMinutes(d.deliverAt))}`);
  out.push(rule);
  if (order.allergy) out.push(stars, "FOOD ALLERGY:", ...wrap(order.allergy), stars);
  for (const l of order.items) {
    out.push(prices ? pad(`${l.qty}  ${l.name}`.slice(0, WIDTH - 9), money(l.amount)) : `${l.qty}  ${l.name}`.slice(0, WIDTH));
    // Garlic bread ordered on its own: on top of what comes with the entrées (which the ticket doesn't list)
    if (l.extra) out.push("   EXTRA ORDER (paid)");
    // Gluten-free, which soup (the soup of the day), the side, dressing and extras, indented under the dish
    if (l.gf) out.push("   GLUTEN-FREE");
    if (l.soup && !isSoupSide(l.side)) out.push(`   Soup: ${l.soup}`.slice(0, WIDTH));
    if (l.side) out.push(`   Side: ${sideText(l)}`.slice(0, WIDTH));
    if (l.dressing) out.push(`   Dressing: ${l.dressing}`.slice(0, WIDTH));
    for (const a of l.addOns || []) out.push(`   + ${a.name}`.slice(0, WIDTH));
  }
  out.push(rule);
  if (order.notes) out.push(...wrap("Notes: " + order.notes), rule);
  if (prices) {
    out.push(pad("Subtotal", money(order.subtotal)));
    if (order.discount) out.push(pad(`Promo ${prettyCode(order.promo_code)}`.slice(0, WIDTH - 9), "-" + money(order.discount)));
    out.push(pad("Tax", money(order.tax)));
    if (order.delivery) out.push(pad(d.free ? `Delivery (promo ${prettyCode(order.promo_code)})`.slice(0, WIDTH - 9) : "Delivery", deliveryAmount(d)), pad(d.courier === "uber" ? "Driver tip" : "Dasher tip", money(order.tip)));
    else out.push(pad("Tip", money(order.tip)));
    out.push(pad("TOTAL", money(order.total)));
    if (order.gift) out.push(pad(`Gift card ${codeEnd(order.gift.code)}`, "-" + money(order.gift.gift)), pad(order.payment_id ? "Paid by card" : "Left to pay", money(cardPart(order))));
  }
  out.push(order.test ? "TEST ORDER: NOT CHARGED" : order.gift && !order.payment_id ? "PAID BY GIFT CARD" : order.payment_id ? (order.gift ? "PAID ONLINE + GIFT CARD" : "PAID ONLINE") : "NOTHING TO PAY");
  return out;
}

/** What went on the customer's card when a gift card paid part of the order */
const cardPart = (order) => Math.max(0, Math.round((order.total - (order.gift?.gift || 0)) * 100) / 100);

/** What the customer paid for delivery: "$10.00", or "FREE" with a free-delivery code */
const deliveryAmount = (d) => (d.free ? "FREE" : money(d.charge));

/** The dishes and totals. options: what's said under each dish (the customer's copy says the garlic bread that comes with it) */
function itemsTableHtml(order, options = optionsText) {
  const row = (a, b, style = "") => `<tr><td style="padding:6px 0;border-top:1px solid #eee3d1;${style}">${a}</td><td style="padding:6px 0;border-top:1px solid #eee3d1;text-align:right;white-space:nowrap;${style}">${b}</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:15px;">` +
    order.items.map((l) => row(`${l.qty} × ${escapeHtml(l.name)}${options(l) ? `<br><span style="color:#6b5e57;font-size:14px;">${escapeHtml(options(l))}</span>` : ""}`, money(l.amount))).join("") +
    row("Subtotal", money(order.subtotal), "color:#6b5e57;") +
    (order.discount ? row(`Promo code ${escapeHtml(prettyCode(order.promo_code))}`, "-" + money(order.discount), "color:#6b5e57;") : "") +
    row("Tax", money(order.tax), "color:#6b5e57;") +
    (order.delivery ? row(order.delivery.free ? `Delivery (${courierName(order.delivery)}), free with code ${escapeHtml(prettyCode(order.promo_code))}` : `Delivery (${courierName(order.delivery)})`, deliveryAmount(order.delivery), "color:#6b5e57;") : "") +
    row(escapeHtml(order.tipLabel || (order.delivery ? (order.delivery.courier === "uber" ? "Driver tip" : "Dasher tip") : "Tip")), money(order.tip), "color:#6b5e57;") +
    row(`<strong>${order.payment_id && !order.gift ? "Total paid" : "Total"}</strong>`, `<strong>${money(order.total)}</strong>`, "border-top:2px solid #2b211c;") +
    (order.gift ? row(`Gift card ${escapeHtml(codeEnd(order.gift.code))}`, "-" + money(order.gift.gift), "color:#6b5e57;") + row(order.payment_id ? "Paid by card" : "Left to pay", money(cardPart(order)), "color:#6b5e57;") + (order.gift.left != null ? row("Still on the gift card", money(order.gift.left), "color:#6b5e57;") : "") : "") +
    `</table>`;
}

const testBanner = (who) => `<p style="margin:0 0 16px;background:#fff4cc;border-radius:8px;padding:10px 14px;font-size:14px;"><strong>Test order:</strong> no card was charged. ${who}</p>`;

/** "ASAP, about 5:40 PM" or "5:45 PM" */
const whenText = (order) => (order.asap ? "ASAP, about " : "") + timeLabel(toMinutes(order.pickup_time));

/** A delivery order, for the emails: where it goes, when it should arrive, the DoorDash or Uber tracking link */
function deliveryHtml(order, { forCustomer }) {
  const d = order.delivery;
  const arrive = d.dropoffAt ? arriveText(d.dropoffAt, d.deliverAt) : "";
  const parts = [`<p style="margin:0 0 16px;font-size:18px;"><strong>${forCustomer ? (arrive ? `Arriving ${arrive}` : "On its way soon") : `${courierName(d)} delivery: ready ${order.asap ? "by about " : "at "}${timeLabel(toMinutes(order.pickup_time))}${d.deliverAt && d.deliverAt !== "asap" ? `, wanted there at ${timeLabel(toMinutes(d.deliverAt))}` : ""}`}</strong><br><span style="font-size:15px;">To ${escapeHtml(d.address)}${d.instructions ? ` (${escapeHtml(d.instructions)})` : ""}</span></p>`];
  if (d.trackingUrl) parts.push(`<p style="margin:0 0 16px;"><a href="${escapeHtml(d.trackingUrl)}" style="display:inline-block;background:#2b211c;color:#fff;text-decoration:none;border-radius:999px;padding:10px 18px;">${forCustomer ? "Track your delivery" : "Track the Dasher"}</a></p>`);
  else if (!forCustomer && d.status === "to_book") parts.push(`<p style="margin:0 0 16px;background:#fde8e3;border-radius:8px;padding:10px 14px;"><strong>Book the DoorDash delivery by ${clockText(d.bookBy)}.</strong> The order in the kitchen app has everything to copy into DoorDash's page.</p>`);
  else if (!forCustomer && d.status !== "booked") parts.push(`<p style="margin:0 0 16px;background:#fde8e3;border-radius:8px;padding:10px 14px;"><strong>${courierName(d)} isn't booked yet.</strong> Open the kitchen app to book it.</p>`);
  return parts.join("");
}

function restaurantPickupEmail(order) {
  const kind = order.delivery ? "Delivery order" : "Pickup order";
  const subject = `${order.test ? "TEST " : ""}${order.allergy ? "FOOD ALLERGY: " : ""}${kind} ${order.number}: ${whenText(order)} today, ${money(order.total)}`;
  const html = layout(`${kind} ${order.number}`, `
    ${order.test ? testBanner("Online ordering is in test mode.") : ""}
    ${order.allergy ? `<p style="margin:0 0 16px;background:#fde8e3;border:2px solid #b8402f;border-radius:8px;padding:12px 14px;font-size:16px;"><strong style="color:#b8402f;">Food allergy:</strong> ${escapeHtml(order.allergy)}</p>` : ""}
    ${order.delivery ? deliveryHtml(order, { forCustomer: false }) : `<p style="margin:0 0 16px;font-size:18px;"><strong>${order.asap ? `As soon as possible: ready by about ${timeLabel(toMinutes(order.pickup_time))}` : `Pickup at ${timeLabel(toMinutes(order.pickup_time))} today`}</strong></p>`}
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
  if (order.delivery) return customerDeliveryEmail(order);
  const when = timeLabel(toMinutes(order.pickup_time));
  const ready = order.asap ? `Ready around ${when} today` : `Ready for pickup at ${when} today`;
  const first = order.name.split(" ")[0];
  const subject = `${order.test ? "TEST: " : ""}Your Perfetto pickup order ${order.number}: ready ${order.asap ? "around" : "at"} ${when}`;
  const html = layout(`Thanks, ${first}! Your pickup order is in.`, `
    ${order.test ? testBanner("This was a test of our online ordering.") : ""}
    <p style="margin:0 0 16px;font-size:18px;"><strong>${ready}</strong><br><span style="font-size:15px;">${escapeHtml(DATA.info.name)}, ${escapeHtml(DATA.info.address)}, ${escapeHtml(DATA.info.city)}</span></p>
    <p style="margin:0 0 16px;">Order number <strong>${order.number}</strong>. Give us your name at the counter.</p>
    ${itemsTableHtml(order, customerOptionsText)}
    ${order.allergy ? `<p style="margin:16px 0 0;"><strong>Food allergy:</strong> ${escapeHtml(order.allergy)}. We've flagged your order for the kitchen. For a severe allergy, please call us too.</p>` : ""}
    ${order.notes ? `<p style="margin:16px 0 0;"><strong>Your notes:</strong> ${escapeHtml(order.notes)}</p>` : ""}
    <p style="margin:24px 0 0;">Need to change something? Call us at <a href="${DATA.info.phoneHref}" style="color:#b8402f;">${escapeHtml(DATA.info.phone)}</a>.</p>
    <p style="margin:16px 0 0;">Thank you,<br>The Perfetto family</p>
  `);
  const text = `Thanks, ${first}! Your Perfetto pickup order ${order.number} is in.\n${ready}, ${DATA.info.address}, ${DATA.info.city}.\n\n` +
    order.items.map((l) => `${l.qty} x ${l.name}${customerOptionsText(l) ? ` (${customerOptionsText(l)})` : ""}: ${money(l.amount)}`).join("\n") +
    (order.discount ? `\nPromo code ${prettyCode(order.promo_code)}: -${money(order.discount)}` : "") +
    `\nTotal: ${money(order.total)}${order.test ? " (test order, not charged)" : ""}` + giftText(order) +
    (order.allergy ? `\n\nFood allergy: ${order.allergy}. We've flagged your order for the kitchen. For a severe allergy, please call us too.` : "") +
    `\n\nQuestions? Call ${DATA.info.phone}.\n\nThe Perfetto family`;
  return { subject, html, text };
}

/** "Gift card PF-…-W4HT: -$20.00 / Paid by card: $12.40", for the plain-text emails */
const giftText = (order) => (order.gift ? `\nGift card ${codeEnd(order.gift.code)}: -${money(order.gift.gift)}\n${order.payment_id ? "Paid by card" : "Left to pay"}: ${money(cardPart(order))}${order.gift.left != null ? `\nStill on the gift card: ${money(order.gift.left)}` : ""}` : "");

function customerDeliveryEmail(order) {
  const d = order.delivery;
  const arrive = d.dropoffAt ? arriveText(d.dropoffAt, d.deliverAt) : "";
  const first = order.name.split(" ")[0];
  const subject = `${order.test ? "TEST: " : ""}Your Perfetto delivery order ${order.number}${arrive ? `: arriving ${arrive}` : ""}`;
  const html = layout(`Thanks, ${first}! Your delivery order is in.`, `
    ${order.test ? testBanner("This was a test of our online ordering.") : ""}
    ${deliveryHtml(order, { forCustomer: true })}
    <p style="margin:0 0 16px;">Order number <strong>${order.number}</strong>. We cook it fresh, then ${courierName(d) === "Uber" ? "an Uber" : "a DoorDash"} driver brings it to you${d.trackingUrl ? ": the link above shows where they are" : ""}.</p>
    ${itemsTableHtml(order)}
    ${order.allergy ? `<p style="margin:16px 0 0;"><strong>Food allergy:</strong> ${escapeHtml(order.allergy)}. We've flagged your order for the kitchen. For a severe allergy, please call us too.</p>` : ""}
    ${order.notes ? `<p style="margin:16px 0 0;"><strong>Your notes:</strong> ${escapeHtml(order.notes)}</p>` : ""}
    <p style="margin:24px 0 0;">Need to change something? Call us at <a href="${DATA.info.phoneHref}" style="color:#b8402f;">${escapeHtml(DATA.info.phone)}</a>.</p>
    <p style="margin:16px 0 0;">Thank you,<br>The Perfetto family</p>
  `);
  const text = `Thanks, ${first}! Your Perfetto delivery order ${order.number} is in.\n${arrive ? `Arriving about ${arrive}` : "On its way soon"} to ${d.address}.${d.trackingUrl ? `\nTrack it: ${d.trackingUrl}` : ""}\n\n` +
    order.items.map((l) => `${l.qty} x ${l.name}${optionsText(l) ? ` (${optionsText(l)})` : ""}: ${money(l.amount)}`).join("\n") +
    (order.discount ? `\nPromo code ${prettyCode(order.promo_code)}: -${money(order.discount)}` : "") +
    `\nDelivery: ${d.free ? `FREE (code ${prettyCode(order.promo_code)})` : money(d.charge)}\nTotal: ${money(order.total)}${order.test ? " (test order, not charged)" : ""}` + giftText(order) +
    (order.allergy ? `\n\nFood allergy: ${order.allergy}. We've flagged your order for the kitchen. For a severe allergy, please call us too.` : "") +
    `\n\nQuestions? Call ${DATA.info.phone}.\n\nThe Perfetto family`;
  return { subject, html, text };
}

/** Pickup emails come from their own sender, so they stand out from catering in the inbox */
const fromFor = (env) => senderFor(env, "pickup");

/**
 * The DoorDash tracking link staff pasted once they booked a delivery by hand (deliveries.js
 * manualStep), emailed to the customer. Returns whether it went out.
 */
export async function sendTrackingEmail(env, order) {
  const d = order.delivery;
  const from = fromFor(env);
  if (!d?.trackingUrl || !env.RESEND_API_KEY || !from || !isEmail(order.email)) return false;
  const first = order.name.split(" ")[0];
  const arrive = d.dropoffAt ? arriveText(d.dropoffAt, d.deliverAt) : "";
  const subject = `${order.test ? "TEST: " : ""}Track your Perfetto delivery ${order.number}`;
  const html = layout(`Your order ${order.number} has a DoorDash driver`, `
    <p style="margin:0 0 16px;">Hi ${escapeHtml(first)}, your delivery is booked with DoorDash${arrive ? ` and should arrive ${escapeHtml(arrive)}` : ""}.</p>
    <p style="margin:0 0 16px;"><a href="${escapeHtml(d.trackingUrl)}" style="display:inline-block;background:#2b211c;color:#fff;text-decoration:none;border-radius:999px;padding:10px 18px;">Track your delivery</a></p>
    <p style="margin:0 0 16px;">To ${escapeHtml(d.address)}${d.instructions ? ` (${escapeHtml(d.instructions)})` : ""}.</p>
    <p style="margin:24px 0 0;">Questions? Call us at <a href="${DATA.info.phoneHref}" style="color:#b8402f;">${escapeHtml(DATA.info.phone)}</a>.</p>
    <p style="margin:16px 0 0;">Thank you,<br>The Perfetto family</p>
  `);
  const text = `Hi ${first}, your Perfetto delivery ${order.number} is booked with DoorDash${arrive ? ` and should arrive ${arrive}` : ""}.\nTrack it: ${d.trackingUrl}\n\nQuestions? Call ${DATA.info.phone}.\n\nThe Perfetto family`;
  try {
    await sendEmail(env.RESEND_API_KEY, { from, to: [order.email], reply_to: inbox(env), subject, html, text });
    return true;
  } catch (err) {
    console.error("Tracking email failed:", err.message);
    return false;
  }
}

const inbox = (env) => String(env.CATERING_TO_EMAIL || DATA.info.orderEmail || "").split(",").map((s) => s.trim()).filter(Boolean);

/** How long a food allergy can be (it prints at the top of the ticket, and on the dishes in Clover) */
export const ALLERGY_MAX = 150;

// More orders than this from one connection in an hour are refused, so a script can't fill
// the kitchen app with fake orders or send confirmation emails to strangers
export const ORDERS_PER_HOUR = 10;

/** A long random key for an order waiting for payment (it's also in the link back from Clover) */
function randomKey() {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** What the pickup page shows once the order is in */
function doneBody(order) {
  return {
    ok: true, test: order.test, number: order.number, asap: order.asap, pickupTime: order.pickup_time, pickupLabel: timeLabel(toMinutes(order.pickup_time)),
    lines: order.items, subtotal: order.subtotal, discount: order.discount, promoCode: order.promo_code ? prettyCode(order.promo_code) : null,
    tax: order.tax, tip: order.tip, tipLabel: order.tipLabel || (order.tip ? "Tip" : "No tip"), total: order.total,
    ticket: ticketLines(order), emailed: order.emailed !== false, confirmationSent: order.confirmation_sent !== false,
    allergy: order.allergy || "",
    gift: order.gift ? { end: codeEnd(order.gift.code), amount: order.gift.gift, pay: cardPart(order), covers: order.gift.covers, left: order.gift.left ?? null } : null,
    delivery: order.delivery ? {
      address: order.delivery.address, charge: order.delivery.charge, free: !!order.delivery.free, booked: order.delivery.status === "booked",
      dropoffLabel: order.delivery.dropoffAt ? arriveText(order.delivery.dropoffAt, order.delivery.deliverAt) : "", trackingUrl: order.delivery.trackingUrl || null,
    } : null,
  };
}

/**
 * Everything after an order is saved: the customer list and the thank-you offer, a
 * notification on the owners' phones, the two emails. Never fails: the order is in either way.
 * Returns the thank-you offer if this first order queued one.
 */
async function afterOrder(env, ctx, order, specials, now) {
  let thanks = null;
  try {
    const contact = await saveCustomer(env, { name: order.name, email: order.email, phone: order.phone }, specials === true, now);
    thanks = await queueThanks(env, order, contact, now);
  } catch (err) {
    console.error("Couldn't save the customer or the thank-you offer:", err.message);
  }
  const pushed = notify(env, {
    title: `New ${order.delivery ? "delivery" : "pickup"} order ${order.number}${order.test ? " (test)" : ""}${order.allergy ? " · FOOD ALLERGY" : ""}`,
    body: `${whenText(order)} · ${order.name} · ${itemCount(order)}${order.allergy ? ` · Allergy: ${order.allergy}` : ""}${order.delivery?.status === "to_book" ? ` · Book it on DoorDash by ${clockText(order.delivery.bookBy)}` : ""}`,
    tag: order.number,
  });
  // Emails: the order is already saved (and in the kitchen app) if these fail
  let emailed = false, confirmationSent = false;
  const from = fromFor(env);
  if (env.RESEND_API_KEY && from) {
    try {
      const m = restaurantPickupEmail(order);
      await sendEmail(env.RESEND_API_KEY, { from, to: inbox(env), reply_to: order.email, ...m });
      emailed = true;
    } catch (err) { console.error("Pickup email to the restaurant failed:", err.message); }
    try {
      const m = customerPickupEmail(order);
      await sendEmail(env.RESEND_API_KEY, { from, to: [order.email], reply_to: inbox(env), ...m });
      confirmationSent = true;
    } catch (err) { console.error("Pickup confirmation failed:", err.message); }
  }
  // The kitchen app flags an order whose emails didn't go out
  await setOrderEmails(env, order.id, emailed, confirmationSent);
  order.emailed = emailed;
  order.confirmation_sent = confirmationSent;
  await inBackground(ctx, pushed);
  return thanks;
}

/**
 * The "Online pickup" order type's id in Clover, looked up (or made) once and kept in the
 * settings. If Clover won't, it's tried again the next day, and orders go without it.
 */
async function orderTypeId(env) {
  const s = await getSettings(env);
  const kept = s.cloverOrderType;
  if (kept?.id) return kept.id;
  const today = new Date().toISOString().slice(0, 10);
  if (kept?.failed === today) return null;
  try {
    const t = await onlineOrderType(env);
    await setSetting(env, "cloverOrderType", { id: t.id, label: t.label, made: t.made });
    if (t.made) console.log(`Made the "${t.label}" order type in Clover`);
    return t.id;
  } catch (err) {
    console.error("Couldn't find or make the online order type in Clover:", err.message);
    await setSetting(env, "cloverOrderType", { failed: today, error: err.message.slice(0, 160) });
    return null;
  }
}

/** A live order there was nothing to pay for (a promo code covered it all): it never went through Clover's payment page */
export const FREE = "Nothing to pay";
/** ...or a gift card paid for all of it */
export const GIFT_PAID = "Paid by gift card";
const isFree = (order) => !order.test && !order.payment_id && (order.pay_note === FREE || order.pay_note === GIFT_PAID);

/**
 * The "Gift card" tender's id in Clover (clover.js giftTender), looked up (or made) once and
 * kept in the settings; tried again the next day if Clover won't.
 */
async function giftTenderId(env) {
  const s = await getSettings(env);
  const kept = s.cloverGiftTender;
  if (kept?.id) return kept.id;
  const today = new Date().toISOString().slice(0, 10);
  if (kept?.failed === today) return null;
  try {
    const t = await giftTender(env);
    await setSetting(env, "cloverGiftTender", { id: t.id, label: t.label, made: t.made });
    if (t.made) console.log(`Made the "${t.label}" tender in Clover`);
    return t.id;
  } catch (err) {
    console.error("Couldn't find or make the Gift card tender in Clover:", err.message);
    await setSetting(env, "cloverGiftTender", { failed: today, error: err.message.slice(0, 160) });
    return null;
  }
}

/**
 * Records what a gift card paid for an order in Clover, with the "Gift card" tender, so
 * Clover's sales and tenders add up: on the order made with its dishes (it paid for all the
 * food), or, when it paid part of the food, on an order of its own ("Gift card toward P-1047")
 * that isn't printed. Never fails; what happened is kept on the order's gift.
 */
async function recordGiftInClover(env, order, cloverId) {
  const g = order.gift;
  if (!g || g.recorded) return;
  let note;
  try {
    const tenderId = await giftTenderId(env);
    if (!tenderId) throw new Error("No Gift card tender in Clover");
    let on = cloverId;
    if (g.covers === "part") {
      on = await createFreeOrder(env, order, {
        title: `${order.number} GIFT CARD`, note: `Gift card ${codeEnd(g.code)} toward online order ${order.number} (${order.name})`, orderTypeId: null,
        total: g.gift, dishes: false, lines: [{ name: `Gift card toward ${order.number}`, price: g.food, note: `${codeEnd(g.code)} · tax ${money(g.tax)}` }],
      });
    }
    if (!on) throw new Error("No Clover order for the gift card");
    const tip = g.covers === "all" ? order.tip : 0;
    const paid = await recordGiftPayment(env, on, { tenderId, amount: Math.round((g.gift - tip) * 100) / 100, tip, ref: `${order.number}-gift` });
    note = { recorded: true, clover_order_id: on, clover_payment_id: paid?.id || null, removed_at: null, needs_void: false };
  } catch (err) {
    console.error(`Couldn't record ${order.number}'s gift card in Clover:`, err.message);
    note = { recorded: false, record_error: err.message.slice(0, 160) };
  }
  order.gift = { ...g, ...note };
  await setOrderFields(env, order.id, { gift: order.gift });
}

/**
 * A cancelled order's gift card payment taken out of Clover: the Clover order it was
 * recorded on (made by the website: the order with the dishes, or the gift card's own
 * order) is deleted. If Clover won't, the order is marked needs_void, and the owners see
 * it on the Gift cards tab (and in the nightly email) until they say it's voided.
 * Returns words for the log.
 */
export async function removeGiftFromClover(env, order, now = new Date()) {
  const g = order.gift;
  if (!g?.recorded || !g.clover_order_id) return "";
  try {
    await deleteOrder(env, g.clover_order_id);
    order.gift = { ...g, recorded: false, removed_at: now.toISOString(), removed_order: g.clover_order_id, clover_order_id: null, clover_payment_id: null, needs_void: false };
    const fields = { gift: order.gift };
    if (order.clover_order_id === g.clover_order_id) { fields.clover_order_id = null; order.clover_order_id = null; }
    await setOrderFields(env, order.id, fields);
    return " (and took its Gift card payment out of Clover)";
  } catch (err) {
    console.error(`Couldn't take ${order.number}'s gift card payment out of Clover:`, err.message);
    order.gift = { ...g, needs_void: true, void_error: String(err.message).slice(0, 160) };
    await setOrderFields(env, order.id, { gift: order.gift });
    return `. Clover wouldn't remove its ${money(g.gift)} Gift card payment: void it on Clover, then tap Done on the Gift cards tab`;
  }
}

/**
 * A cancelled order brought back: its gift card payment goes back into Clover. If it was
 * taken out, it's recorded again (an order paid all by gift card is made, and printed, again);
 * if Clover wouldn't take it out, it's still there and nothing needs doing.
 */
export async function restoreGiftInClover(env, order) {
  const g = order.gift;
  if (!g) return "";
  if (g.needs_void) {
    order.gift = { ...g, needs_void: false, void_error: null };
    await setOrderFields(env, order.id, { gift: order.gift });
    return "";
  }
  if (!g.removed_at || order.test) return "";
  if (g.covers === "part") await recordGiftInClover(env, order, null);
  else await printInClover(env, order);
  return order.gift.recorded ? " (its Gift card payment is back in Clover)" : ". Its Gift card payment couldn't be put back in Clover: ring it up there";
}

/**
 * Names a paid order in Clover (its number, pickup time and customer), labels it with
 * the "Online pickup" order type, and prints it on the restaurant's order printer.
 * An order with nothing to pay is made in Clover first (with its dishes and the promo
 * code), since no payment made one. Never fails; the kitchen app shows whether it printed.
 */
async function printInClover(env, order) {
  if (!env.CLOVER_API_TOKEN || !env.CLOVER_MERCHANT_ID || !(order.payment_id || isFree(order))) return;
  let cloverId = order.clover_order_id;
  let printed = "";
  try {
    const when = (order.asap ? "ASAP ~" : "") + timeLabel(toMinutes(order.pickup_time));
    const naming = async () => ({
      orderTypeId: await orderTypeId(env),
      title: `${order.number} ${order.delivery ? courierName(order.delivery).toUpperCase() : "PICKUP"} ${when}${order.allergy ? " ALLERGY" : ""}`,
      note: `${order.allergy ? `FOOD ALLERGY: ${order.allergy}\n` : ""}${order.delivery ? `${courierName(order.delivery)} delivery to ${order.delivery.address}` : "Online pickup"} ${when} · ${order.name} · ${order.phone}${order.gift ? ` · GIFT CARD ${money(order.gift.gift)}` : ""}${order.payment_id || order.gift ? "" : " · NOTHING TO PAY"}${order.notes ? `\nNotes: ${order.notes}` : ""}`,
    });
    let named = false;
    // A gift card that paid for all the food: the order printed is the one made here with the dishes
    // (Clover's payment page, if any, only had the tip and delivery)
    const giftDishes = order.gift && order.gift.covers !== "part";
    if (!cloverId && order.payment_id && !giftDishes) cloverId = (await getPayment(env, order.payment_id))?.order?.id || null;
    else if (!cloverId) {
      const g = order.gift;
      const delivered = g?.covers === "all" && order.delivery && Number(order.delivery.charge) > 0;
      cloverId = await createFreeOrder(env, order, {
        ...(await naming()), discountName: order.promo_code ? `Promo ${prettyCode(order.promo_code)}` : "Promo",
        ...(g ? { total: g.covers === "all" ? Math.round((order.total - order.tip) * 100) / 100 : g.gift } : {}),
        lines: delivered ? [{ name: `Delivery (${courierName(order.delivery)})`, price: order.delivery.charge }] : [],
      });
      named = true;
    }
    if (cloverId && order.gift) await recordGiftInClover(env, order, cloverId);
    if (!cloverId) printed = "Clover didn't say which order the payment was for";
    else {
      if (!named) {
        try { await nameOrder(env, cloverId, await naming()); } catch (err) { console.error(`Couldn't name ${order.number} in Clover:`, err.message); }
      }
      await printOrder(env, cloverId);
      printed = "sent";
    }
  } catch (err) {
    console.error(`Couldn't print ${order.number} in Clover:`, err.message);
    printed = err.message.slice(0, 160);
  }
  await setOrderFields(env, order.id, { clover_order_id: cloverId, printed });
  order.clover_order_id = cloverId;
  order.printed = printed;
}

export async function handlePickup(request, env, origin, ctx) {
  const body = await readJson(request);
  if (!body || typeof body !== "object") return respond(400, { error: "Invalid request." }, origin);
  if (clean(body.website, 200)) return respond(200, { ok: true }, origin); // spam trap

  if (!hasDatabase(env)) return respond(503, { error: "Online ordering isn't set up yet. Please call us to order." }, origin);
  const liveMode = env.PICKUP_MODE === "live";
  if (liveMode && !cloverReady(env)) return respond(503, { error: "Online payment isn't connected yet. Please call us to order." }, origin);

  const now = nowFor(env);
  const live = await liveStatus(env, now);
  const slots = pickupSlots(DATA, live, now);
  if (!slots.open) return respond(400, { error: slots.message }, origin);
  // "asap" = as soon as possible, worked out now on the server's clock. A delivery's ready time is
  // worked back from when they want it to get there (deliveryForOrder, below)
  const delivering = body.fulfillment === "delivery";
  let asap = !delivering && body.pickupTime === "asap";
  let slot = delivering ? null : asap ? slots.asap : slots.slots.find((s) => s.time === body.pickupTime && !s.full);
  if (!delivering && !slot) return respond(400, { error: "That pickup time isn't available anymore. Please choose another one." }, origin);

  const name = oneLine(clean(body.name, 100));
  const phone = oneLine(clean(body.phone, 40));
  const email = oneLine(clean(body.email, 200));
  const notes = clean(body.notes, 500);
  // A food allergy: the box ticked, and what it is (it goes at the top of the kitchen ticket)
  const allergy = body.hasAllergy === false ? "" : oneLine(clean(body.allergy, ALLERGY_MAX));
  if (!name) return respond(400, { error: "Please enter your name." }, origin);
  if (!isPhone(phone)) return respond(400, { error: "Please enter a phone number we can reach you at." }, origin);
  if (!isEmail(email)) return respond(400, { error: "Please enter a valid email address." }, origin);
  if (body.hasAllergy === true && !allergy) return respond(400, { error: "Tell us what the food allergy is, or untick the allergy box." }, origin);

  // A personal promo code: it must belong to this email address, and still work today
  let promo = null;
  if (clean(body.promo, 40)) {
    const found = await findPromo(env, body.promo, email, live.date, phone);
    if (found.error) return respond(400, { error: found.error, promo: true }, origin);
    promo = found.promo;
  }
  if (promo?.type === "delivery" && body.fulfillment !== "delivery") {
    return respond(400, { error: "That code is for free delivery. Choose delivery to use it, or remove the code.", promo: true }, origin);
  }
  let totals = pickupTotals(DATA, live, body.items, body.tip, promo);
  if (totals.problems.length) return respond(400, { error: totals.problems[0] }, origin);
  if (!totals.lines.length) return respond(400, { error: "Please add at least one dish." }, origin);
  // Delivery by DoorDash (deliveries.js): the price is the quote the page showed, asked again if it's old
  let delivery = null;
  if (body.fulfillment === "delivery") {
    // A free-delivery code: a new DoorDash price needn't go back to the customer, it's free to them either way
    const free = promo?.type === "delivery" && totals.subtotal >= promo.min;
    const r = await deliveryForOrder(env, body, { slots, subtotal: totals.subtotal, tip: totals.tip, name, phone, free }, now);
    if (r.error) return respond(r.status, { error: r.error, field: r.field, ...(r.quote ? { deliveryChanged: true, quote: r.quote } : {}) }, origin);
    delivery = r.delivery;
    slot = r.slot;
    asap = r.slot.asap;
    totals = pickupTotals(DATA, live, body.items, body.tip, promo, { fee: delivery.charge, by: courierName(delivery) });
    // Free with the code: the customer pays nothing for it, the restaurant pays DoorDash (Sales shows it)
    if (totals.deliveryFree) delivery = { ...delivery, free: true, quoteCharge: delivery.charge, charge: 0 };
  }
  if (promo && totals.promoShort > 0) {
    const what = promo.type === "delivery" ? "Free delivery is" : "Your promo code is";
    return respond(400, { error: `${what} for orders of ${money(promo.min)} or more. Add ${money(totals.promoShort)} more, or remove the code.`, promo: true }, origin);
  }
  // A price changed (in Clover, or the owners' menu) since the page worked out the total: show the new one first
  if (typeof body.expectTotal === "number" && Math.round(body.expectTotal * 100) !== Math.round(totals.total * 100)) {
    return respond(409, { error: `A price on our menu just changed, so your total is now ${money(totals.total)}. Please check your order and place it again.`, menuChanged: true }, origin);
  }

  // A gift card (giftcards.js): it pays like a promo, before tax, then the tip and delivery
  let gift = null;
  if (clean(body.giftCode, 40)) {
    // The customer's own earlier try, never paid, holds the card: it gives it back first
    const code = normalizeCode(body.giftCode);
    if (code) {
      for (const h of await checkoutsWithGift(env, code)) {
        if (await moveCheckout(env, h.id, ["open"], "replaced")) await releaseGift(env, h.gift, "Started the order again", now);
      }
    }
    const g = await giftForOrder(env, body.giftCode, totals, typeof body.expectGift === "number" ? body.expectGift : undefined);
    if (g.error) return respond(g.changed ? 409 : 400, { error: g.error, gift: true, ...(g.changed ? { giftChanged: true, balance: g.balance } : {}) }, origin);
    gift = { code: g.code, ...g.split };
  }

  const who = clientKey(request);
  if (who && (await recentSends(env, "pickup", who, 60)) >= ORDERS_PER_HOUR) {
    return respond(429, { error: `You've placed several orders in the last hour. To order more, please call us at ${DATA.info.phone}.` }, origin);
  }

  const record = {
    pickup_date: live.date, pickup_time: slot.time, asap, name, phone, email, notes, allergy,
    items: totals.lines, subtotal: totals.subtotal, tax: totals.tax, tip: totals.tip, total: totals.total,
    promo_code: promo?.code || null, discount: totals.discount, tipLabel: totals.tipLabel, delivery, gift,
  };
  // Live: the customer pays on Clover's page first; the order is made when Clover confirms it
  if (liveMode && Math.round((gift ? gift.pay : totals.total) * 100) > 0) {
    if (who) await recordSend(env, "pickup", who);
    return startCheckout(env, origin, { ...record, specials: body.specials === true }, promo, now);
  }

  // Test mode (or nothing to pay): the order goes straight in.
  // The code is marked used before the order is saved, so two orders can't both use it
  if (promo && !(await claimPromo(env, promo.code, now))) return respond(400, { error: "That promo code has already been used.", promo: true }, origin);
  // ...and the gift card's amount comes off it (only while the balance covers it)
  if (gift) {
    const held = await holdGift(env, gift.code, gift, "", now);
    if (!held.ok) {
      if (promo) await unclaimPromo(env, promo.code);
      return respond(409, { error: "Your gift card's balance just changed. Please check your order and place it again.", gift: true, giftChanged: true, balance: held.balance }, origin);
    }
    gift.useId = held.useId;
    gift.left = held.balance; // what's left on the card, for the emails
  }
  let order;
  try {
    order = await insertOrder(env, { ...record, test: !liveMode, pay_note: liveMode ? (gift ? GIFT_PAID : FREE) : null });
  } catch (err) {
    if (promo) await unclaimPromo(env, promo.code);
    if (gift) await releaseGift(env, gift, "The order didn't go through", now);
    throw err;
  }
  if (promo) await attachPromo(env, promo.code, order.id, now);
  if (gift) await useForOrder(env, gift.useId, order.id);
  if (who) await recordSend(env, "pickup", who);
  // A delivery is booked before the emails, so they have DoorDash's tracking link
  if (order.delivery) await bookDelivery(env, order, now);
  // Nothing to pay: no payment made the order in Clover, so it's made there now and printed
  const [thanks] = await Promise.all([afterOrder(env, ctx, order, body.specials === true, now), liveMode ? printInClover(env, order) : null]);
  // (The thank-you offer isn't shown on the website: it just arrives by email.)
  return respond(200, { ...doneBody(order), thanks: thanks ? { amount: thanks.amount, min: thanks.min, days: thanks.days, hours: thanks.hours } : null }, origin);
}

/** Live mode: holds the pickup time and the promo code, and opens Clover's payment page */
async function startCheckout(env, origin, record, promo, now) {
  if (promo && !(await claimPromo(env, promo.code, now))) {
    // The customer's own earlier checkout, never paid, has the code: this one takes it over
    const held = await checkoutsHolding(env, promo.code);
    if (!held.length) return respond(400, { error: "That promo code has already been used.", promo: true }, origin);
    for (const h of held) {
      if ((await moveCheckout(env, h.id, ["open"], "replaced")) && h.order?.gift) await releaseGift(env, h.order.gift, "Started the order again", now);
    }
  }
  const id = randomKey();
  const gift = record.gift;
  if (gift) {
    // The customer's own earlier checkout, never paid, holds the card: it gives it back first
    for (const h of await checkoutsWithGift(env, gift.code)) {
      if (await moveCheckout(env, h.id, ["open"], "replaced")) await releaseGift(env, h.gift, "Started the order again", now);
    }
    const held = await holdGift(env, gift.code, gift, id, now);
    if (!held.ok) {
      if (promo) await releasePromo(env, promo.code);
      return respond(409, { error: "Your gift card's balance just changed. Please check your order and place it again.", gift: true, giftChanged: true, balance: held.balance }, origin);
    }
    gift.useId = held.useId;
    gift.left = held.balance; // what's left on the card, for the emails
    gift.ref = id;
  }
  try {
    await insertCheckout(env, { id, order: record }, now);
  } catch (err) {
    if (gift) await releaseGift(env, gift, "The order didn't go through", now);
    throw err;
  }
  let page;
  try {
    const tax = await taxRateFor(env, DATA.pickup.taxRate);
    const site = String(env.SITE_URL || "https://perfettotehachapi.com").replace(/\/+$/, "");
    page = await createCheckout(env, record, checkoutLines(record, tax, { gift: gift ? gift.food : 0 }), {
      success: `${site}/pickup?paid=${id}`,
      failure: `${site}/pickup?unpaid=${id}`,
      cancel: `${site}/pickup?unpaid=${id}`,
    });
  } catch (err) {
    console.error("Clover's payment page didn't open:", err.message);
    await moveCheckout(env, id, ["open"], "failed", { note: err.message.slice(0, 200) });
    if (promo) await releasePromo(env, promo.code);
    if (gift) await releaseGift(env, gift, "Clover's payment page didn't open", now);
    return respond(502, { error: `We couldn't open the payment page. Please try again, or call us at ${DATA.info.phone} to order.` }, origin);
  }
  await setCheckoutSession(env, id, page.sessionId);
  return respond(200, { ok: true, pay: page.href, checkout: id, total: record.total, ...(gift ? { charge: gift.pay } : {}) }, origin);
}

/**
 * GET /pickup/checkout?id=...: has the customer's payment come through? The page they
 * come back to from Clover asks until it has.
 *   { status: "waiting" } still on Clover's side; { status: "paid", order } the order is in;
 *   { status: "unpaid" } they left without paying (or took too long).
 * POST /pickup/checkout/cancel { id }: they came back without paying, so the pickup
 * time and promo code are free again.
 */
export async function handleCheckout(request, env, origin, path, ctx) {
  if (!hasDatabase(env)) return respond(503, { error: "Online ordering isn't set up yet." }, origin);
  if (path === "/pickup/checkout/cancel") {
    if (request.method !== "POST") return respond(405, { error: "Method not allowed" }, origin);
    const body = (await readJson(request, 2000)) || {};
    const c = await getCheckout(env, clean(body.id, 64));
    if (c && (await moveCheckout(env, c.id, ["open"], "cancelled"))) {
      if (c.promo_code) await releasePromo(env, c.promo_code);
      if (c.order.gift) await releaseGift(env, c.order.gift, "Left Clover's payment page without paying", nowFor(env));
    }
    return respond(200, { ok: true }, origin);
  }
  if (request.method !== "GET") return respond(405, { error: "Method not allowed" }, origin);
  let c = await getCheckout(env, clean(new URL(request.url).searchParams.get("id"), 64));
  if (!c) return respond(404, { error: "We couldn't find that order." }, origin);
  // Clover's payment notice hasn't made the order yet: the Worker looks for the payment in
  // Clover itself, once they've been back a little while, and at most every few seconds
  const now = nowFor(env);
  if ((c.status === "open" || c.status === "expired") && c.session_id && cloverReady(env)
    && now.getTime() - Date.parse(c.created_at) >= LOOK_AFTER_MS && (await claimCheck(env, c.id, now, LOOK_EVERY_MS))) {
    try {
      if (await findPaidCheckouts(env, ctx, [c])) c = await getCheckout(env, c.id);
    } catch (err) {
      console.error("Couldn't look for the payment in Clover:", err.message);
    }
  }
  if (c.status === "paid" && c.order_id) {
    const order = await getOrder(env, c.order_id);
    order.tipLabel = c.order.tipLabel;
    return respond(200, { status: "paid", order: { ...doneBody(order), email: order.email } }, origin);
  }
  if (c.status === "open" || c.status === "paying") return respond(200, { status: "waiting" }, origin);
  return respond(200, { status: "unpaid" }, origin);
}

/** Every 15 minutes: checkouts nobody paid for give back their pickup time and promo code */
export async function expireCheckouts(env) {
  if (!hasDatabase(env)) return 0;
  let n = 0;
  for (const c of await staleCheckouts(env, nowFor(env))) {
    if (!(await moveCheckout(env, c.id, ["open"], "expired"))) continue;
    n++;
    if (c.promo_code) await releasePromo(env, c.promo_code);
    if (c.order.gift) await releaseGift(env, c.order.gift, "Not paid in time", nowFor(env));
  }
  return n;
}

const plain = (status, text) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

/**
 * POST /clover/webhook: Clover's notice that a customer paid on its payment page (set in
 * Clover: Hosted Checkout settings → Webhook URL https://perfettotehachapi.com/api/clover/webhook).
 * Clover's servers send it, so there's no website to check; instead:
 *   - the signature must match CLOVER_WEBHOOK_SECRET (once it's saved), and
 *   - the Worker asks Clover about the payment itself (with the merchant API token).
 * Then the waiting checkout becomes an order (settleCheckout). A repeat notice does nothing.
 * A notice with the wrong signature isn't taken on its word, but the Worker looks for the
 * payment in Clover itself (findPaidCheckouts), so a secret that doesn't match Clover's
 * doesn't keep a paid order from the kitchen. What each notice did is kept for the owners'
 * Clover check (cloverNotice).
 */
export async function handleCloverWebhook(request, env, ctx) {
  if (request.method !== "POST") return plain(405, "Method not allowed");
  const raw = await request.text();
  if (raw.length > 20000) return plain(413, "Too large");
  let body;
  try { body = JSON.parse(raw); } catch { return plain(400, "Not JSON"); }
  if (!hasDatabase(env)) return plain(503, "Not set up");
  const n = readNotice(body);
  let answer;
  try {
    answer = await takeNotice(request, env, ctx, raw, n);
  } catch (err) {
    if (n.type === "PAYMENT") await keepNotice(env, n, 500, `Error: ${err.message}`);
    throw err;
  }
  if (n.type === "PAYMENT") await keepNotice(env, n, ...answer);
  return plain(...answer);
}

/** What the last payment notice from Clover did, for the owners' Clover check */
async function keepNotice(env, n, status, text) {
  try {
    await setSetting(env, "cloverNotice", { at: new Date().toISOString(), status, result: String(text).slice(0, 120), paid: n.status === "APPROVED" });
  } catch (err) {
    console.error("Couldn't keep what Clover's payment notice did:", err.message);
  }
}

async function takeNotice(request, env, ctx, raw, n) {
  const secret = env.CLOVER_WEBHOOK_SECRET;
  const signed = !!secret && (await signatureOk(secret, request.headers.get("Clover-Signature"), raw));
  if (secret && !signed) {
    console.error("A Clover payment notice had the wrong signature. Check CLOVER_WEBHOOK_SECRET.");
    // Not taken on its word: the Worker looks for the payment in Clover itself
    const c = n.type === "PAYMENT" && n.sessionId ? await checkoutBySession(env, n.sessionId) : null;
    if (c && c.status !== "paid" && cloverReady(env)) {
      try { await findPaidCheckouts(env, ctx, [c]); } catch (err) { console.error("Couldn't look for the payment in Clover:", err.message); }
    }
    return [401, "Bad signature"];
  }
  if (n.merchantId && env.CLOVER_MERCHANT_ID && n.merchantId !== env.CLOVER_MERCHANT_ID) return [200, "Another merchant"];
  if (n.type && n.type !== "PAYMENT") return [200, "Not a payment"];
  if (n.status !== "APPROVED") {
    if (n.status) console.log(`Clover: a payment was ${n.status.toLowerCase()} (checkout ${n.sessionId || "?"})`);
    return [200, "Not approved"];
  }
  const c = n.sessionId ? await checkoutBySession(env, n.sessionId) : null;
  if (!c) {
    // A catering payment link's payment page (paylinks.js)
    const done = n.sessionId ? await linkPaymentNotice(env, ctx, n.sessionId, n, signed, nowFor(env)) : null;
    if (done) return done;
    // A gift card bought on the website (giftcards.js)
    const card = n.sessionId ? await giftPaymentNotice(env, ctx, n.sessionId, n, signed, nowFor(env)) : null;
    if (card) return card;
    console.error(`Clover: a payment notice for a checkout the website doesn't know (${n.sessionId || "none"})`);
    return [200, "Unknown checkout"];
  }
  if (c.status === "paid") return [200, "Already done"];
  if (!n.paymentId) return [400, "No payment"];

  // Clover's own word on the payment
  let payment = null;
  if (env.CLOVER_API_TOKEN && env.CLOVER_MERCHANT_ID) {
    try {
      payment = await getPayment(env, n.paymentId);
      if (payment === null && !signed) return [400, "No such payment"];
    } catch (err) {
      console.error("Couldn't check the payment with Clover:", err.message);
      if (!signed) return [503, "Couldn't check the payment"];
    }
  } else if (!signed) {
    return [503, "Can't check the payment"];
  }
  return settleCheckout(env, ctx, c, n.paymentId, payment);
}

/**
 * A paid checkout becomes an order: it shows in the kitchen app, the emails go out, and it
 * prints on the restaurant's order printer. Only one caller makes the order (Clover's
 * notice and the Worker's own look in Clover can come at once). Returns [status, text].
 */
async function settleCheckout(env, ctx, c, paymentId, payment) {
  if (c.status === "paid") return [200, "Already done"];
  if (await orderForPayment(env, paymentId)) return [200, "Payment already used"];
  if (payment && !paymentWentThrough(payment)) return [200, "Payment didn't go through"];
  const before = c.status;
  if (!(await moveCheckout(env, c.id, [before], "paying"))) return [200, "Already being handled"];
  const now = nowFor(env);
  // Paid after it had run out or been replaced: its gift card amount was given back, so it comes off again
  if (before !== "open" && c.order.gift) {
    const again = await takeFromCard(env, c.order.gift.code, Math.round(c.order.gift.gift * 100), { kind: "online", ref: c.id, who: "Website", note: "Paid late" }, now);
    if (again.ok) c.order.gift.useId = again.useId;
    else {
      c.order.gift.short = true;
      console.error(`Checkout ${c.id} was paid late, but its gift card ${codeEnd(c.order.gift.code)} no longer covers ${money(c.order.gift.gift)}`);
    }
  }
  let order;
  try {
    order = await orderFromCheckout(env, c, paymentId, payment, now);
  } catch (err) {
    await moveCheckout(env, c.id, ["paying"], before);
    throw err;
  }
  await moveCheckout(env, c.id, ["paying"], "paid", { order_id: order.id, payment_id: paymentId });
  // A delivery is booked first, so the emails have DoorDash's tracking link
  await inBackground(ctx, (async () => {
    if (order.delivery) await bookDelivery(env, order, now).catch((err) => console.error(`Booking ${order.number}'s delivery failed:`, err.message));
    await Promise.all([afterOrder(env, ctx, order, c.order.specials, now), printInClover(env, order)]);
  })());
  return [200, "OK"];
}

// The page back from Clover looks in Clover itself once they've been back this long, and at most this often
const LOOK_AFTER_MS = 10_000;
const LOOK_EVERY_MS = 8_000;

/**
 * Looks in Clover for the payments of checkouts whose payment notice hasn't made the order
 * (it can go missing, or be signed with a secret that doesn't match). Clover's payment page
 * makes an order of the website's dishes, so a paid checkout is found among Clover's recent
 * orders (findCheckoutPayment), then checked with Clover like a notice's payment and made
 * into the order. Returns how many it found.
 */
export async function findPaidCheckouts(env, ctx, checkouts) {
  if (!checkouts.length || !env.CLOVER_API_TOKEN || !env.CLOVER_MERCHANT_ID) return 0;
  const from = Math.min(...checkouts.map((c) => Date.parse(c.created_at))) - 2 * 60e3;
  const orders = await ordersBetween(env, from, nowFor(env).getTime() + 5 * 60e3);
  if (!orders.length) return 0;
  const used = await usedPayments(env, orders.flatMap((o) => (o.payments?.elements || []).map((p) => p.id)));
  let found = 0;
  for (const c of checkouts) {
    const p = findCheckoutPayment(c, orders, used);
    if (!p) continue;
    used.add(p.id);
    let payment = p;
    try {
      const full = await getPayment(env, p.id);
      if (full === null) continue; // Clover has no such payment after all
      payment = { ...p, ...full, order: full.order?.id ? full.order : p.order };
    } catch (err) {
      console.error("Couldn't check the payment with Clover:", err.message);
    }
    const [, text] = await settleCheckout(env, ctx, c, p.id, payment);
    if (text === "OK") {
      found++;
      console.log(`Clover: found the payment for checkout ${c.id} without its payment notice`);
    }
  }
  return found;
}

/** Every minute: checkouts paid in the last couple of hours whose payment notice didn't come */
export async function findMissedPayments(env, ctx) {
  if (!hasDatabase(env) || !cloverReady(env) || env.PICKUP_MODE !== "live") return 0;
  const waiting = await checkoutsToFind(env, nowFor(env));
  return waiting.length ? findPaidCheckouts(env, ctx, waiting) : 0;
}

/** An order that already has this payment (the same payment can't pay for two orders) */
async function orderForPayment(env, paymentId) {
  return (await database(env)).prepare("SELECT id FROM orders WHERE payment_id = ?1").bind(paymentId).first();
}

/** Saves a paid checkout as an order */
async function orderFromCheckout(env, c, paymentId, payment, now) {
  const o = c.order;
  let pickupTime = o.pickup_time;
  // As soon as possible: worked out again from when the payment came in, never earlier than promised
  if (o.asap) {
    const s = pickupSlots(DATA, await liveStatus(env, now), now);
    if (s.open && s.asap && s.asap.time > pickupTime) pickupTime = s.asap.time;
  }
  // What Clover charged. Clover works the tax out line by line, so it can differ by a cent or two
  // (With a gift card, the customer's card paid only the rest: gift.pay)
  const want = Math.round((o.gift ? o.gift.pay : o.total) * 100);
  const got = payment ? paidCents(payment) : want;
  let { tax, total } = o;
  let note = null;
  if (Math.abs(got - want) <= 3) {
    tax = Math.round(o.tax * 100 + got - want) / 100;
    total = Math.round(o.total * 100 + got - want) / 100;
  } else {
    note = `Clover charged ${money(got / 100)}; the order came to ${money(want / 100)}.`;
    console.error(`Clover: ${note} (checkout ${c.id})`);
  }
  if (o.gift?.short) note = `${note ? note + " " : ""}Paid late: the gift card ${codeEnd(o.gift.code)} no longer had ${money(o.gift.gift)} on it. Collect it from the customer.`;
  const { specials: _s, tipLabel, ...fields } = o;
  const order = await insertOrder(env, {
    ...fields, pickup_time: pickupTime, tax, total, test: false,
    checkout_id: c.id, payment_id: paymentId, paid: got / 100, pay_note: note,
    // A gift card that paid for all the food: the dishes' order is made in Clover when it prints (printInClover)
    clover_order_id: o.gift && o.gift.covers !== "part" ? null : payment?.order?.id || null,
  });
  order.tipLabel = tipLabel;
  if (o.promo_code) await attachPromo(env, o.promo_code, order.id, now);
  if (o.gift?.useId) await useForOrder(env, o.gift.useId, order.id);
  return order;
}
