/*
 * Online pickup orders (POST /pickup), from perfettotehachapi.com/pickup.
 * ------------------------------------------------------------
 * The order is checked again here with the same code the page uses
 * (site/src/lib/pickup.js): dishes and prices from the menu file, the
 * sold-out list, the pickup time, tax and tip. Then it is saved (so it shows
 * in the kitchen app), and the restaurant and the customer are emailed.
 *
 * TEST MODE (PICKUP_MODE = "test" in wrangler.toml, for now): no payment is
 * taken; orders are marked TEST everywhere. When Clover is connected, live mode
 * will send the customer to Clover's payment page first, save the order as
 * waiting for payment, and do the rest (print, emails) when Clover confirms.
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { pickupSlots, pickupTotals, toMinutes, timeLabel } from "../../site/src/lib/pickup.js";
import { liveStatus } from "./live.js";
import { insertOrder, hasDatabase } from "./store.js";
import { clean, oneLine, escapeHtml, money, layout, detailsTableHtml, sendEmail, respond, nowFor, isEmail, isPhone, readJson } from "./shared.js";

const WIDTH = 32; // characters across a receipt printer
const pad = (left, right) => left + " ".repeat(Math.max(1, WIDTH - left.length - right.length)) + right;
const rule = "-".repeat(WIDTH);

/** The kitchen ticket, line by line, as it prints */
export function ticketLines(order) {
  const out = [
    order.test ? "ONLINE PICKUP          ** TEST **" : "ONLINE PICKUP",
    pad(order.number, "Pickup " + timeLabel(toMinutes(order.pickup_time))),
    order.name,
    order.phone,
    rule,
  ];
  for (const l of order.items) out.push(pad(`${l.qty}  ${l.name}`.slice(0, WIDTH - 9), money(l.amount)));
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
  out.push(pad("Subtotal", money(order.subtotal)), pad("Tax", money(order.tax)), pad("Tip", money(order.tip)), pad("TOTAL", money(order.total)));
  out.push(order.test ? "TEST ORDER: NOT CHARGED" : "PAID ONLINE");
  return out;
}

function itemsTableHtml(order) {
  const row = (a, b, style = "") => `<tr><td style="padding:6px 0;border-top:1px solid #eee3d1;${style}">${a}</td><td style="padding:6px 0;border-top:1px solid #eee3d1;text-align:right;white-space:nowrap;${style}">${b}</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:15px;">` +
    order.items.map((l) => row(`${l.qty} × ${escapeHtml(l.name)}`, money(l.amount))).join("") +
    row("Subtotal", money(order.subtotal), "color:#6b5e57;") + row("Tax", money(order.tax), "color:#6b5e57;") + row(escapeHtml(order.tipLabel || "Tip"), money(order.tip), "color:#6b5e57;") +
    row("<strong>Total</strong>", `<strong>${money(order.total)}</strong>`, "border-top:2px solid #2b211c;") +
    `</table>`;
}

const testBanner = (who) => `<p style="margin:0 0 16px;background:#fff4cc;border-radius:8px;padding:10px 14px;font-size:14px;"><strong>Test order:</strong> no card was charged. ${who}</p>`;

function restaurantPickupEmail(order) {
  const when = timeLabel(toMinutes(order.pickup_time));
  const subject = `${order.test ? "TEST " : ""}Pickup order ${order.number}: ${when} today, ${money(order.total)}`;
  const html = layout(`Pickup order ${order.number}`, `
    ${order.test ? testBanner("Online ordering is in test mode.") : ""}
    <p style="margin:0 0 16px;font-size:18px;"><strong>Pickup at ${when} today</strong></p>
    ${detailsTableHtml([["Name", order.name], ["Phone", order.phone], ["Email", order.email]])}
    ${itemsTableHtml(order)}
    ${order.notes ? `<h2 style="font-size:16px;margin:20px 0 6px;">Notes</h2><p style="margin:0;white-space:pre-wrap;">${escapeHtml(order.notes)}</p>` : ""}
    <h2 style="font-size:16px;margin:20px 0 6px;">Kitchen ticket</h2>
    <pre style="margin:0;padding:12px;background:#fcf9f3;border-radius:8px;font-size:13px;line-height:1.4;">${escapeHtml(ticketLines(order).join("\n"))}</pre>
    <p style="margin:16px 0 0;font-size:14px;">Mark it ready in the Perfetto Kitchen app and the customer gets an email. Reply to this email to reach ${escapeHtml(order.name)}.</p>
  `);
  const text = ticketLines(order).join("\n") + `\n\nEmail: ${order.email}\nReply to this email to reach the customer.`;
  return { subject, html, text };
}

function customerPickupEmail(order) {
  const when = timeLabel(toMinutes(order.pickup_time));
  const first = order.name.split(" ")[0];
  const subject = `${order.test ? "TEST: " : ""}Your Perfetto pickup order ${order.number} for ${when}`;
  const html = layout(`Thanks, ${first}! Your order is in.`, `
    ${order.test ? testBanner("This was a test of our online ordering.") : ""}
    <p style="margin:0 0 16px;font-size:18px;"><strong>Pickup at ${when} today</strong><br><span style="font-size:15px;">${escapeHtml(DATA.info.name)}, ${escapeHtml(DATA.info.address)}, ${escapeHtml(DATA.info.city)}</span></p>
    <p style="margin:0 0 16px;">Order number <strong>${order.number}</strong>. We'll email you when it's ready.</p>
    ${itemsTableHtml(order)}
    ${order.notes ? `<p style="margin:16px 0 0;"><strong>Your notes:</strong> ${escapeHtml(order.notes)}</p>` : ""}
    <p style="margin:24px 0 0;">Need to change something? Call us at <a href="${DATA.info.phoneHref}" style="color:#b8402f;">${escapeHtml(DATA.info.phone)}</a>.</p>
    <p style="margin:16px 0 0;">Thank you,<br>The Perfetto family</p>
  `);
  const text = `Thanks, ${first}! Your Perfetto pickup order ${order.number} is in.\nPickup at ${when} today, ${DATA.info.address}, ${DATA.info.city}.\n\n` +
    order.items.map((l) => `${l.qty} x ${l.name}: ${money(l.amount)}`).join("\n") +
    `\nTotal: ${money(order.total)}${order.test ? " (test order, not charged)" : ""}\n\nQuestions? Call ${DATA.info.phone}.\n\nThe Perfetto family`;
  return { subject, html, text };
}

/** "Your order is ready", sent when the kitchen app marks an order ready */
export async function sendReadyEmail(env, order) {
  const from = env.CATERING_FROM_EMAIL;
  if (!env.RESEND_API_KEY || !from) return false;
  const first = order.name.split(" ")[0];
  const subject = `${order.test ? "TEST: " : ""}Your Perfetto order ${order.number} is ready`;
  const html = layout(`${first}, your order is ready!`, `
    <p style="margin:0 0 16px;font-size:18px;">Order <strong>${order.number}</strong> is ready for pickup.</p>
    <p style="margin:0 0 16px;">${escapeHtml(DATA.info.name)}<br>${escapeHtml(DATA.info.address)}, ${escapeHtml(DATA.info.city)}</p>
    <p style="margin:0;">See you soon,<br>The Perfetto family</p>
  `);
  try {
    await sendEmail(env.RESEND_API_KEY, { from, to: [order.email], reply_to: inbox(env), subject, html, text: `Order ${order.number} is ready for pickup at ${DATA.info.address}. See you soon!` });
    return true;
  } catch (err) {
    console.error("Ready email failed:", err.message);
    return false;
  }
}

const inbox = (env) => String(env.CATERING_TO_EMAIL || DATA.info.orderEmail || "").split(",").map((s) => s.trim()).filter(Boolean);

export async function handlePickup(request, env, origin) {
  const body = await readJson(request);
  if (!body || typeof body !== "object") return respond(400, { error: "Invalid request." }, origin);
  if (clean(body.website, 200)) return respond(200, { ok: true }, origin); // spam trap

  if (!hasDatabase(env)) return respond(503, { error: "Online ordering isn't set up yet. Please call us to order." }, origin);
  if (env.PICKUP_MODE === "live") return respond(503, { error: "Online payment isn't connected yet. Please call us to order." }, origin);

  const now = nowFor(env);
  const live = await liveStatus(env, now);
  const slots = pickupSlots(DATA, live, now);
  if (!slots.open) return respond(400, { error: slots.message }, origin);
  const slot = slots.slots.find((s) => s.time === body.pickupTime && !s.full);
  if (!slot) return respond(400, { error: "That pickup time isn't available anymore. Please choose another one." }, origin);

  const name = oneLine(clean(body.name, 100));
  const phone = oneLine(clean(body.phone, 40));
  const email = oneLine(clean(body.email, 200));
  const notes = clean(body.notes, 500);
  if (!name) return respond(400, { error: "Please enter your name." }, origin);
  if (!isPhone(phone)) return respond(400, { error: "Please enter a phone number we can reach you at." }, origin);
  if (!isEmail(email)) return respond(400, { error: "Please enter a valid email address." }, origin);

  const totals = pickupTotals(DATA, live, body.items, body.tip);
  if (totals.problems.length) return respond(400, { error: totals.problems[0] }, origin);
  if (!totals.lines.length) return respond(400, { error: "Please add at least one dish." }, origin);

  const order = await insertOrder(env, {
    pickup_date: live.date, pickup_time: slot.time, name, phone, email, notes,
    items: totals.lines, subtotal: totals.subtotal, tax: totals.tax, tip: totals.tip, total: totals.total, test: true,
  });
  order.tipLabel = totals.tipLabel;

  // Emails: the order is already saved (and in the kitchen app) if these fail
  let emailed = false, confirmationSent = false;
  const from = env.CATERING_FROM_EMAIL;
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

  return respond(200, {
    ok: true, test: true, number: order.number, pickupTime: slot.time, pickupLabel: slot.label, readyText: slots.readyText,
    lines: totals.lines, subtotal: totals.subtotal, tax: totals.tax, tip: totals.tip, tipLabel: totals.tipLabel, total: totals.total,
    ticket: ticketLines(order), emailed, confirmationSent,
  }, origin);
}
