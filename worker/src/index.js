/*
 * Perfetto catering email backend (Cloudflare Worker)
 * ------------------------------------------------------------
 * The order page (site/src/pages/order.astro, published as /order.html) POSTs
 * catering requests here, and the private events page (events.astro,
 * /events.html) POSTs event inquiries. The Worker:
 *   1. checks the request (for orders, it recomputes the estimate from the
 *      site's own menu data, so prices in the emails can't be tampered with)
 *   2. emails the restaurant through Resend (Reply goes to the customer)
 *   3. emails the customer a confirmation with what happens next
 * Catering orders get a quote number, and both emails carry the quote as a
 * PDF (src/quote-pdf.js). Event inquiries have no prices, so no PDF.
 * While catering prices are off (cateringPrices in menu-data.js), a catering
 * order is a simple request: the event, the dishes the guest would like and
 * notes. Any package or trays sent are ignored, and neither email has prices
 * or a PDF; the restaurant replies with a menu and a price.
 *
 * One-time setup:
 *   1. Buy the domain and verify it in Resend (add the DNS records Resend shows).
 *   2. Cloudflare dashboard → Workers & Pages → Create application → Import a
 *      repository → this repo, root directory "worker", name "perfetto-catering".
 *   3. Add the two secrets below, then put the Worker's URL in
 *      cateringEndpoint in site/src/lib/menu-data.js (the website rebuilds
 *      itself once that change is on main).
 *
 * Menu, prices and the estimate logic come from site/src/lib (shared with the website).
 *
 * Settings (Cloudflare dashboard → the Worker → Settings → Variables and Secrets):
 *   RESEND_API_KEY       secret   Resend API key
 *   CATERING_TO_EMAIL    optional where new requests go (comma-separate for several).
 *                                 Leave it unset to use info.orderEmail in menu-data.js
 *                                 (eatperfetto@gmail.com).
 *   CATERING_FROM_EMAIL  secret   sender on a domain verified in Resend,
 *                                 e.g. "Perfetto Catering <catering@perfettotehachapi.com>"
 *   EVENTS_FROM_EMAIL    optional sender for private event inquiries; unset, it's
 *                                 "Perfetto Events <events@...>" on the catering sender's domain
 *   PICKUP_FROM_EMAIL    optional sender for pickup orders; unset, "Perfetto Pickup Orders <pickup@...>"
 *   PROMO_FROM_EMAIL     optional sender for promo emails and the email list; unset, "Perfetto <specials@...>"
 *   RESERVATIONS_FROM_EMAIL optional sender for reservations; unset, "Perfetto Reservations <reservations@...>"
 *   TIMESHEET_FROM_EMAIL optional sender for the hours emailed to the accountant; unset, "Perfetto Timesheets <timesheets@...>"
 *   EMAILS_PER_DAY       variable the email plan's daily limit (wrangler.toml); "0" once the plan has none
 *   SITE_URL             variable the website, for links in emails (wrangler.toml)
 *   ALLOWED_ORIGINS      variable websites allowed to send orders (set in wrangler.toml)
 */

import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import * as EST from "../../site/src/lib/estimate.js";
import { requestDishes } from "../../site/src/lib/estimate.js";
import { quotePdfBase64 } from "./quote-pdf.js";
import { TIME_ZONE, clean, oneLine, escapeHtml, money, todayInTehachapi, detailsTableHtml, layout, sendEmail, senderFor, allowedOrigin, respond, nowFor, isDate, clientKey } from "./shared.js";
import { liveStatus } from "./live.js";
import { recentSends, recordSend, insertRequest, hasDatabase } from "./store.js";
import { notify, inBackground } from "./push.js";
import { handlePickup, handleCheckout, handleCloverWebhook, expireCheckouts, findMissedPayments } from "./pickup-orders.js";
import { handleKitchen } from "./kitchen.js";
import { handlePromos, sendPromoEmails } from "./promos.js";
import { syncMenu } from "./menu.js";
import { readAhead } from "./sales.js";
import { nightlyEmail } from "./nightly.js";
import { handlePayLink } from "./paylinks.js";
import { handleGiftCards, sendDueCards } from "./giftcards.js";
import { handleReservations, remindReservations } from "./reservations.js";
import { handleDelivery, handleDoorDashWebhook, handleUberWebhook, refreshDeliveries } from "./deliveries.js";

// The schedule that looks for paid online orders whose Clover payment notice didn't come (wrangler.toml)
const EVERY_MINUTE = "* * * * *";

const MAX_BODY = 20000;
// Catering and event requests from one connection in an hour (each sends two emails)
export const REQUESTS_PER_HOUR = 6;
const LIMITS = { eventType: 80, date: 10, time: 5, name: 100, phone: 40, email: 200, address: 300, notes: 2000 };

/* ---------- helpers ---------- */




function formatDate(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

/** "Q-20261203-K7MQ": the date in Tehachapi and four random letters/digits */
function quoteNumber() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I to mix up on the phone
  const rand = crypto.getRandomValues(new Uint8Array(4));
  return "Q-" + todayInTehachapi().replace(/-/g, "") + "-" + Array.from(rand, (b) => letters[b % letters.length]).join("");
}

function formatTime(hhmm) {
  if (!/^\d{2}:\d{2}$/.test(hhmm)) return "";
  const [h, m] = hhmm.split(":").map(Number);
  return (h % 12 || 12) + ":" + String(m).padStart(2, "0") + " " + (h >= 12 ? "PM" : "AM");
}

/* ---------- request checks ---------- */

// Guest counts must be whole numbers ("1e2" would otherwise be read as 1)
function wholeNumber(v) {
  return typeof v === "number" ? (Number.isInteger(v) ? String(v) : "") : /^\s*\d+\s*$/.test(String(v ?? "")) ? String(v).trim() : "";
}

/** Catering prices on the website (menu-data.js): false = catering orders are simple requests, no prices */
export const cateringPrices = () => DATA.cateringPrices !== false;

function readOrder(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  const order = {};
  Object.keys(LIMITS).forEach((k) => { order[k] = clean(o[k], LIMITS[k]); });
  ["eventType", "date", "time", "name", "phone", "email", "address"].forEach((k) => { order[k] = oneLine(order[k]); });
  order.guests = wholeNumber(o.guests);
  order.packageId = clean(o.packageId, 40);
  order.picks = o.picks && typeof o.picks === "object" ? o.picks : {};
  order.upgrades = o.upgrades && typeof o.upgrades === "object" ? o.upgrades : {};
  order.boxes = o.boxes && typeof o.boxes === "object" ? o.boxes : {};
  order.trays = Array.isArray(o.trays) ? o.trays.slice(0, 40) : [];
  order.extras = Array.isArray(o.extras) ? o.extras.slice(0, 40) : [];
  order.fulfillment = o.fulfillment === "delivery" ? "delivery" : "pickup";
  order.chafers = o.chafers === true;
  order.website = clean(o.website, 200);
  // The dishes the guest would like (the request form while prices are off): names from our own list only
  const known = new Set(requestDishes(DATA).flatMap((g) => g.items));
  order.dishes = Array.isArray(o.dishes) ? [...new Set(o.dishes.map((d) => String(d)))].filter((d) => known.has(d)) : [];
  if (!cateringPrices()) {
    // Prices are off: nothing priced comes in, whatever was sent
    Object.assign(order, { packageId: "", picks: {}, upgrades: {}, boxes: {}, trays: [], extras: [], chafers: false });
  } else order.dishes = [];
  return order;
}

/** today: the date in Tehachapi (a fixed one in the tests, TEST_NOW) */
function findProblem(order, est, today = todayInTehachapi()) {
  if (!order.name) return "Please enter your name.";
  if (!order.phone || order.phone.replace(/\D/g, "").length < 7) return "Please enter a phone number we can reach you at.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(order.email)) return "Please enter a valid email address.";
  if (!order.eventType) return "Please choose an event type.";
  if (!isDate(order.date)) return "Please choose an event date.";
  if (order.date < today) return "Please choose an event date in the future.";
  if (est.guests < 1) return "Please enter the number of guests.";
  if (order.fulfillment === "delivery" && !order.address) return "Please enter a delivery address.";
  if (!cateringPrices()) return ""; // a request: the dishes and notes are up to them
  if (order.packageId && !est.pkg) return "Please choose one of our catering packages.";
  if (est.problems.length) return est.problems[0].message;
  if (!est.hasFood && !order.notes) return "Choose a package or trays, or describe what you'd like in the notes.";
  return "";
}

/* ---------- email content ---------- */

function detailRows(order, est) {
  const when = formatDate(order.date) + (order.time ? " at " + formatTime(order.time) : "");
  return [
    ["Event", order.eventType],
    ["Date", when],
    ["Guests", String(est.guests)],
    ["Pickup / delivery", order.fulfillment === "delivery" ? "Delivery to " + order.address : "Pickup at " + DATA.info.address],
  ];
}

function orderTableHtml(est) {
  const rows = est.lines.map((l) => l.sub
    ? `<tr><td style="padding:2px 0 2px 16px;color:#6b5e57;font-size:13px;" colspan="2">${escapeHtml(l.label)}</td></tr>`
    : `<tr><td style="padding:8px 0 4px;border-top:1px solid #eee3d1;">${escapeHtml(l.label)}</td><td style="padding:8px 0 4px;border-top:1px solid #eee3d1;text-align:right;white-space:nowrap;">${money(l.amount)}</td></tr>`
  ).join("");
  const totalRow = est.hasFood
    ? `<tr><td style="padding:12px 0 0;border-top:2px solid #2b211c;font-weight:bold;">Estimated total</td><td style="padding:12px 0 0;border-top:2px solid #2b211c;text-align:right;font-weight:bold;font-size:18px;color:#7a1f1f;">${money(est.total)}</td></tr>`
    : `<tr><td style="padding:8px 0;color:#6b5e57;" colspan="2">No package or trays chosen. See notes.</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:15px;">${rows}${totalRow}</table>`;
}



function orderText(order, est, quote) {
  const out = ["Quote: " + quote.number + (quote.attached ? " (PDF attached)" : "")].concat(detailRows(order, est).map(([k, v]) => k + ": " + v));
  out.push("", "ORDER");
  est.lines.forEach((l) => out.push(l.sub ? "    · " + l.label : "  - " + l.label + ": " + money(l.amount)));
  if (est.hasFood) out.push("Estimated total: " + money(est.total));
  if (order.notes) out.push("", "Notes: " + order.notes);
  return out.join("\n");
}

function restaurantEmail(order, est, quote) {
  const shortDate = new Date(order.date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const subject = `New catering request: ${order.eventType}, ${shortDate}, ${est.guests} guests (${quote.number})`;
  const contact = [["Name", order.name], ["Phone", order.phone], ["Email", order.email]];
  const html = layout("New catering request", `
    <p style="margin:0 0 16px;background:#fff4cc;border-radius:8px;padding:10px 14px;font-size:14px;">
      Reply to this email to reach ${escapeHtml(order.name)} directly. Once confirmed, send the invoice from the Clover dashboard (Virtual Terminal → Send Invoice).
    </p>
    <p style="margin:0 0 16px;font-size:14px;">Quote <strong>${escapeHtml(quote.number)}</strong>${quote.attached ? " is attached as a PDF. The customer got the same quote with their confirmation." : "."}</p>
    <h2 style="font-size:16px;margin:0 0 6px;">Customer</h2>
    ${detailsTableHtml(contact)}
    <h2 style="font-size:16px;margin:0 0 6px;">Event</h2>
    ${detailsTableHtml(detailRows(order, est))}
    <h2 style="font-size:16px;margin:0 0 6px;">Order</h2>
    ${orderTableHtml(est)}
    ${order.chafers ? '<p style="margin:16px 0 0;font-size:14px;">✔ Chafing dishes requested</p>' : ""}
    ${order.notes ? `<h2 style="font-size:16px;margin:20px 0 6px;">Notes</h2><p style="margin:0;white-space:pre-wrap;">${escapeHtml(order.notes)}</p>` : ""}
  `);
  const text = "NEW CATERING REQUEST\n\n" + contact.map(([k, v]) => k + ": " + v).join("\n") + "\n\n" + orderText(order, est, quote) +
    "\n\nReply to this email to reach the customer. Send the invoice from Clover: Virtual Terminal → Send Invoice.";
  return { subject, html, text };
}

function customerEmail(order, est, quote) {
  const firstName = order.name.split(" ")[0];
  const subject = "We received your catering request: Perfetto Italian Restaurant";
  const html = layout(`Thanks, ${firstName}! We got your request.`, `
    <p style="margin:0 0 20px;">Here's a copy of your catering request. Nothing has been charged. Your quote number is <strong>${escapeHtml(quote.number)}</strong>${quote.attached ? ", and the quote is attached as a PDF to keep or share" : ""}.</p>
    <h2 style="font-size:16px;margin:0 0 8px;">What happens next</h2>
    <ol style="margin:0 0 24px;padding-left:20px;">
      <li style="margin-bottom:4px;">We'll call or email you within one business day to confirm the date, headcount and menu.</li>
      <li style="margin-bottom:4px;">Once confirmed, we'll email you a secure invoice to pay by card.</li>
      <li>Events of 50+ guests: a 25% deposit holds your date.</li>
    </ol>
    <h2 style="font-size:16px;margin:0 0 6px;">Your event</h2>
    ${detailsTableHtml(detailRows(order, est))}
    <h2 style="font-size:16px;margin:0 0 6px;">Your order</h2>
    ${orderTableHtml(est)}
    <p style="margin:8px 0 0;font-size:12px;color:#6b5e57;">Estimate before tax and gratuity. Final pricing confirmed by Perfetto.</p>
    ${order.notes ? `<h2 style="font-size:16px;margin:20px 0 6px;">Your notes</h2><p style="margin:0;white-space:pre-wrap;">${escapeHtml(order.notes)}</p>` : ""}
    <p style="margin:24px 0 0;">Questions or changes? Just reply to this email or call us at <a href="${DATA.info.phoneHref}" style="color:#b8402f;">${escapeHtml(DATA.info.phone)}</a>.</p>
    <p style="margin:16px 0 0;">Thank you,<br>The Perfetto family</p>
  `);
  const text = `Thanks, ${firstName}! We got your catering request. Nothing has been charged. Your quote number is ${quote.number}${quote.attached ? " (PDF attached)" : ""}.\n\n` +
    "WHAT HAPPENS NEXT\n1. We'll call or email you within one business day to confirm.\n2. Once confirmed, we'll email you a secure invoice to pay by card.\n3. Events of 50+ guests: a 25% deposit holds your date.\n\n" +
    orderText(order, est, quote) + `\n\nQuestions? Reply to this email or call ${DATA.info.phone}.\n\nThe Perfetto family`;
  return { subject, html, text };
}

/* ---------- requests while catering prices are off: no prices, no quote ---------- */

const dishesHtml = (order) => order.dishes.length
  ? `<ul style="margin:0;padding-left:20px;">${order.dishes.map((d) => `<li style="margin-bottom:2px;">${escapeHtml(d)}</li>`).join("")}</ul>`
  : '<p style="margin:0;color:#6b5e57;">None picked. See notes.</p>';
function requestText(order, est, number) {
  const out = ["Request: " + number].concat(detailRows(order, est).map(([k, v]) => k + ": " + v));
  out.push("", "DISHES THEY'D LIKE", ...(order.dishes.length ? order.dishes.map((d) => "  - " + d) : ["  None picked. See notes."]));
  if (order.notes) out.push("", "Notes: " + order.notes);
  return out.join("\n");
}

function restaurantRequestEmail(order, est, number) {
  const shortDate = new Date(order.date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const subject = `New catering request: ${order.eventType}, ${shortDate}, ${est.guests} guests (${number})`;
  const contact = [["Name", order.name], ["Phone", order.phone], ["Email", order.email]];
  const html = layout("New catering request", `
    <p style="margin:0 0 16px;background:#fff4cc;border-radius:8px;padding:10px 14px;font-size:14px;">
      Reply to this email to reach ${escapeHtml(order.name)} directly with a menu and price. Once they're happy with it, send the invoice from the Clover dashboard (Virtual Terminal → Send Invoice).
    </p>
    <p style="margin:0 0 16px;font-size:14px;">Request <strong>${escapeHtml(number)}</strong>. Catering prices are off on the website, so they haven't seen a price.</p>
    <h2 style="font-size:16px;margin:0 0 6px;">Customer</h2>
    ${detailsTableHtml(contact)}
    <h2 style="font-size:16px;margin:0 0 6px;">Event</h2>
    ${detailsTableHtml(detailRows(order, est))}
    <h2 style="font-size:16px;margin:0 0 6px;">Dishes they'd like</h2>
    ${dishesHtml(order)}
    ${order.notes ? `<h2 style="font-size:16px;margin:20px 0 6px;">Notes</h2><p style="margin:0;white-space:pre-wrap;">${escapeHtml(order.notes)}</p>` : ""}
  `);
  const text = "NEW CATERING REQUEST\n\n" + contact.map(([k, v]) => k + ": " + v).join("\n") + "\n\n" + requestText(order, est, number) +
    "\n\nReply to this email to reach the customer with a menu and price. Send the invoice from Clover: Virtual Terminal → Send Invoice.";
  return { subject, html, text };
}

function customerRequestEmail(order, est, number) {
  const firstName = order.name.split(" ")[0];
  const subject = "We received your catering request: Perfetto Italian Restaurant";
  const html = layout(`Thanks, ${firstName}! We got your request.`, `
    <p style="margin:0 0 20px;">Here's a copy of your catering request. Nothing has been charged. Your request number is <strong>${escapeHtml(number)}</strong>.</p>
    <h2 style="font-size:16px;margin:0 0 8px;">What happens next</h2>
    <ol style="margin:0 0 24px;padding-left:20px;">
      <li style="margin-bottom:4px;">We'll call or email you within one business day to plan your menu and give you a price.</li>
      <li>Once you're happy with it, we'll email you a secure invoice to pay by card.</li>
    </ol>
    <h2 style="font-size:16px;margin:0 0 6px;">Your event</h2>
    ${detailsTableHtml(detailRows(order, est))}
    <h2 style="font-size:16px;margin:0 0 6px;">Dishes you'd like</h2>
    ${dishesHtml(order)}
    ${order.notes ? `<h2 style="font-size:16px;margin:20px 0 6px;">Your notes</h2><p style="margin:0;white-space:pre-wrap;">${escapeHtml(order.notes)}</p>` : ""}
    <p style="margin:24px 0 0;">Questions or changes? Just reply to this email or call us at <a href="${DATA.info.phoneHref}" style="color:#b8402f;">${escapeHtml(DATA.info.phone)}</a>.</p>
    <p style="margin:16px 0 0;">Thank you,<br>The Perfetto family</p>
  `);
  const text = `Thanks, ${firstName}! We got your catering request. Nothing has been charged. Your request number is ${number}.\n\n` +
    "WHAT HAPPENS NEXT\n1. We'll call or email you within one business day to plan your menu and give you a price.\n2. Once you're happy with it, we'll email you a secure invoice to pay by card.\n\n" +
    requestText(order, est, number) + `\n\nQuestions? Reply to this email or call ${DATA.info.phone}.\n\nThe Perfetto family`;
  return { subject, html, text };
}

/* ---------- Resend ---------- */


/* ---------- HTTP ---------- */



/* ---------- private event inquiries ---------- */

const EVENT_LIMITS = { eventType: 80, date: 10, altDate: 10, timeOfDay: 40, style: 60, budget: 40, name: 100, phone: 40, email: 200, notes: 2000 };

function readEvent(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  const ev = {};
  Object.keys(EVENT_LIMITS).forEach((k) => { ev[k] = clean(o[k], EVENT_LIMITS[k]); });
  Object.keys(EVENT_LIMITS).filter((k) => k !== "notes").forEach((k) => { ev[k] = oneLine(ev[k]); });
  const g = parseInt(wholeNumber(o.guests), 10);
  ev.guests = isNaN(g) || g < 0 ? 0 : Math.min(g, EST.MAX_GUESTS);
  ev.website = clean(o.website, 200);
  return ev;
}

function findEventProblem(ev, today = todayInTehachapi()) {
  if (!ev.name) return "Please enter your name.";
  if (!ev.phone || ev.phone.replace(/\D/g, "").length < 7) return "Please enter a phone number we can reach you at.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ev.email)) return "Please enter a valid email address.";
  if (!ev.eventType) return "Please choose the type of event.";
  if (!isDate(ev.date)) return "Please choose a preferred date.";
  if (ev.date < today) return "Please choose a date in the future.";
  if (ev.altDate && (!isDate(ev.altDate) || ev.altDate < today)) ev.altDate = "";
  if (ev.guests < 1) return "Please enter the number of guests.";
  return "";
}

function eventRows(ev) {
  return [
    ["Event", ev.eventType],
    ["Preferred date", formatDate(ev.date)],
    ...(ev.altDate ? [["Backup date", formatDate(ev.altDate)]] : []),
    ["Time of day", ev.timeOfDay || "Not sure yet"],
    ["Guests", String(ev.guests)],
    ["Food style", ev.style || "Not sure yet"],
    ...(ev.budget ? [["Budget", ev.budget]] : []),
  ];
}

function restaurantEventEmail(ev) {
  const shortDate = new Date(ev.date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const subject = `New private event inquiry: ${ev.eventType}, ${shortDate}, ${ev.guests} guests`;
  const contact = [["Name", ev.name], ["Phone", ev.phone], ["Email", ev.email]];
  const html = layout("New private event inquiry", `
    <p style="margin:0 0 16px;background:#fff4cc;border-radius:8px;padding:10px 14px;font-size:14px;">
      Reply to this email to reach ${escapeHtml(ev.name)} directly.
    </p>
    <h2 style="font-size:16px;margin:0 0 6px;">Contact</h2>
    ${detailsTableHtml(contact)}
    <h2 style="font-size:16px;margin:0 0 6px;">Event</h2>
    ${detailsTableHtml(eventRows(ev))}
    ${ev.notes ? `<h2 style="font-size:16px;margin:4px 0 6px;">Notes</h2><p style="margin:0;white-space:pre-wrap;">${escapeHtml(ev.notes)}</p>` : ""}
  `);
  const text = "NEW PRIVATE EVENT INQUIRY\n\n" + contact.concat(eventRows(ev)).map(([k, v]) => k + ": " + v).join("\n") +
    (ev.notes ? "\n\nNotes: " + ev.notes : "") + "\n\nReply to this email to reach them.";
  return { subject, html, text };
}

function customerEventEmail(ev) {
  const firstName = ev.name.split(" ")[0];
  const day = new Date(ev.date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  const subject = `Your event inquiry for ${day}`;
  const html = layout(`Thanks, ${firstName}! Let's plan your event.`, `
    <p style="margin:0 0 20px;">We received your inquiry and will be in touch within one business day to talk about dates, menu and details. Nothing is booked or charged yet.</p>
    <h2 style="font-size:16px;margin:0 0 6px;">What you told us</h2>
    ${detailsTableHtml(eventRows(ev))}
    ${ev.notes ? `<h2 style="font-size:16px;margin:4px 0 6px;">Your notes</h2><p style="margin:0;white-space:pre-wrap;">${escapeHtml(ev.notes)}</p>` : ""}
    <p style="margin:24px 0 0;">Questions? Just reply to this email or call us at <a href="${DATA.info.phoneHref}" style="color:#b8402f;">${escapeHtml(DATA.info.phone)}</a>.</p>
    <p style="margin:16px 0 0;">Thank you,<br>The Perfetto family</p>
  `);
  const text = `Thanks, ${firstName}! We received your private event inquiry and will be in touch within one business day.\n\n` +
    eventRows(ev).map(([k, v]) => k + ": " + v).join("\n") + (ev.notes ? "\n\nNotes: " + ev.notes : "") +
    `\n\nQuestions? Reply to this email or call ${DATA.info.phone}.\n\nThe Perfetto family`;
  return { subject, html, text };
}

/* ---------- sending: restaurant copy first, then the customer's confirmation ---------- */

/** Returns { setUp, emailed (the restaurant's copy went), confirmationSent } */
async function deliver(env, kind, customerAddress, ownerMsg, customerMsg, attachments = []) {
  const { RESEND_API_KEY, CATERING_FROM_EMAIL } = env;
  const from = senderFor(env, kind);
  // The order inbox: the dashboard setting if there is one, else the menu file's
  const CATERING_TO_EMAIL = String(env.CATERING_TO_EMAIL || DATA.info.orderEmail || "");
  if (!RESEND_API_KEY || !CATERING_TO_EMAIL || !CATERING_FROM_EMAIL) {
    console.error("Missing RESEND_API_KEY, CATERING_FROM_EMAIL or an order inbox");
    return { setUp: false, emailed: false, confirmationSent: false };
  }
  const restaurantInbox = CATERING_TO_EMAIL.split(",").map((s) => s.trim()).filter(Boolean);

  // 1. The restaurant's copy: if this fails, the customer is told to call
  try {
    await sendEmail(RESEND_API_KEY, {
      from, to: restaurantInbox, reply_to: customerAddress,
      subject: ownerMsg.subject, html: ownerMsg.html, text: ownerMsg.text,
      ...(attachments.length ? { attachments } : {}),
    });
  } catch (err) {
    console.error("Restaurant email failed:", err.message);
    return { setUp: true, emailed: false, confirmationSent: false };
  }

  // 2. The customer's confirmation: nice to have, the request is already in
  let confirmationSent = true;
  try {
    await sendEmail(RESEND_API_KEY, {
      from, to: [customerAddress], reply_to: restaurantInbox,
      subject: customerMsg.subject, html: customerMsg.html, text: customerMsg.text,
      ...(attachments.length ? { attachments } : {}),
    });
  } catch (err) {
    confirmationSent = false;
    console.error("Customer confirmation failed:", err.message);
  }

  return { setUp: true, emailed: true, confirmationSent };
}

/** Too many requests from this connection in the last hour? (Needs the database; without it there's no limit.) */
async function overLimit(env, who) {
  return !!who && (await recentSends(env, "request", who, 60)) >= REQUESTS_PER_HOUR;
}
const tooMany = (origin) => respond(429, { error: `You've sent several requests in the last hour. Please call us at ${DATA.info.phone} and we'll help you directly.` }, origin);

/**
 * Sends the two emails, then saves the request for the kitchen app's Catering
 * tab (flagged if the restaurant's copy didn't go out: the customer was asked
 * to call), notifies the owners' phones, and counts it toward the hourly limit.
 */
async function sendAndSave(env, ctx, who, origin, record, emails) {
  const sent = await deliver(env, record.kind, record.email, ...emails);
  if (!sent.setUp) return respond(500, { error: "Email is not set up yet." }, origin);
  await insertRequest(env, { ...record, emailed: sent.emailed, confirmation_sent: sent.confirmationSent });
  const shortDate = new Date(record.event_date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const pushed = notify(env, {
    title: record.kind === "event" ? "New private event inquiry" : "New catering request",
    body: `${record.title} · ${shortDate} · ${record.guests} guests · ${record.name}${sent.emailed ? "" : " (email didn't go out: call them)"}`,
    tag: `request-${record.kind}-${record.email}-${record.event_date}`,
    url: "#catering",
  });
  await inBackground(ctx, pushed);
  if (!sent.emailed) return respond(502, { error: "Could not send your request." }, origin);
  if (who) await recordSend(env, "request", who);
  return respond(200, { ok: true, confirmationSent: sent.confirmationSent }, origin);
}

async function handleRequest(request, env, origin, ctx) {
  const who = clientKey(request);
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY) return respond(413, { error: "Request too large." }, origin);

  let parsed;
  try { parsed = JSON.parse(rawBody); } catch (e) { return respond(400, { error: "Invalid request." }, origin); }

  // Private event inquiry (events.html)
  if (parsed && parsed.kind === "event") {
    const ev = readEvent(parsed);
    if (ev.website) return respond(200, { ok: true }, origin); // spam trap
    const problem = findEventProblem(ev, todayInTehachapi(nowFor(env)));
    if (problem) return respond(400, { error: problem }, origin);
    if (await overLimit(env, who)) return tooMany(origin);
    const record = {
      kind: "event", event_date: ev.date, name: ev.name, phone: ev.phone, email: ev.email, guests: ev.guests,
      title: ev.eventType, details: { rows: eventRows(ev) }, notes: ev.notes,
    };
    return sendAndSave(env, ctx, who, origin, record, [restaurantEventEmail(ev), customerEventEmail(ev)]);
  }

  // Catering order (order.html)
  const order = readOrder(parsed);
  if (order.website) return respond(200, { ok: true }, origin); // spam trap filled in: pretend it worked
  const est = EST.estimate(order, DATA);
  const problem = findProblem(order, est, todayInTehachapi(nowFor(env)));
  if (problem) return respond(400, { error: problem }, origin);
  // Dates the kitchen app marked as fully booked for catering
  const live = await liveStatus(env, nowFor(env));
  if (live.blackout.includes(order.date)) {
    return respond(400, { error: `We're fully booked for catering on ${formatDate(order.date)}. Please choose another date, or call us at ${DATA.info.phone}.` }, origin);
  }
  if (await overLimit(env, who)) return tooMany(origin);

  // Catering prices off: a request, with no prices or PDF
  if (!cateringPrices()) {
    const number = quoteNumber();
    const rows = detailRows(order, est).concat(order.dishes.length ? [["Dishes they'd like", order.dishes.join(", ")]] : []);
    const record = {
      kind: "catering", event_date: order.date, name: order.name, phone: order.phone, email: order.email, guests: est.guests,
      title: order.eventType, notes: order.notes, total: null, quote: number, details: { rows, lines: [], chafers: false, dishes: order.dishes },
    };
    return sendAndSave(env, ctx, who, origin, record, [restaurantRequestEmail(order, est, number), customerRequestEmail(order, est, number), []]);
  }

  // The quote PDF goes with both emails; if it can't be made, they go without it
  const quote = { number: quoteNumber() };
  let attachments = [];
  try {
    const issued = new Date(todayInTehachapi() + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
    const content = quotePdfBase64({ number: quote.number, issued, order, est, data: DATA, details: detailRows(order, est), money });
    attachments = [{ filename: `Perfetto-quote-${quote.number}.pdf`, content }];
    quote.attached = true;
  } catch (err) {
    console.error("Quote PDF failed:", err.message);
  }
  const record = {
    kind: "catering", event_date: order.date, name: order.name, phone: order.phone, email: order.email, guests: est.guests,
    title: order.eventType, notes: order.notes, total: est.hasFood ? est.total : null, quote: quote.number,
    details: { rows: detailRows(order, est), lines: est.lines, chafers: order.chafers },
  };
  return sendAndSave(env, ctx, who, origin, record, [restaurantEmail(order, est, quote), customerEmail(order, est, quote), attachments]);
}

/*
 * Routes
 *   POST /           catering order or private event inquiry
 *   POST /pickup     online pickup order (pickup-orders.js); in live mode it opens
 *                    Clover's payment page, and the order waits for Clover's notice:
 *   POST /clover/webhook  Clover's notice that a customer paid (clover.js, pickup-orders.js)
 *   POST /doordash/webhook  DoorDash's notice of how a delivery is going (deliveries.js)
 *   POST /uber/webhook      Uber's notice of how a delivery is going (deliveries.js)
 *   GET  /pickup/checkout, POST /pickup/checkout/cancel
 *                    the page back from Clover: has the payment come through?
 *   POST /giftcards/balance, POST /giftcards/buy, GET /giftcards/buy, GET /giftcards/offer
 *                    the gift card page: a card's balance, and buying one on Clover's payment page (giftcards.js)
 *   GET  /pay/link, POST /pay/link
 *                    a catering payment link's page (/pay), and its Clover payment page (paylinks.js)
 *   GET  /status     what the kitchen app controls, for the website, the menu's Clover prices included (live.js, menu.js)
 *   POST /pickup/promo, /list/join, /list/confirm, /list/unsubscribe
 *                    promo codes at checkout and the email list (promos.js)
 *   GET  /reservations/times, POST /reservations, GET /reservations/manage, POST /reservations/cancel
 *                    the Reserve page and the guest's own link to see or cancel (reservations.js)
 *   /kitchen/...     the Perfetto Kitchen app (kitchen.js)
 * And every 15 minutes (wrangler.toml, [triggers]): promo emails that are due go out (promos.js),
 * orders nobody paid for give back their pickup times, the morning reminder to tonight's
 * reservations (from 10 a.m.), and one job with Clover: the menu at the
 * top of the hour (menu.js), older in-store sales the other quarter hours (sales.js). At 10 p.m.
 * the owners get the day's sales instead (nightly.js).
 */
export default {
  async fetch(request, env, ctx) {
    const origin = allowedOrigin(request, env);
    const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      if (!origin) return new Response(null, { status: 403 });
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization",
          "Access-Control-Max-Age": "86400",
          Vary: "Origin",
        },
      });
    }

    if (path === "/status") {
      if (request.method !== "GET") return respond(405, { error: "Method not allowed" }, origin);
      return respond(200, await liveStatus(env, nowFor(env)), origin);
    }
    // One-click unsubscribe: the email service (Gmail, Yahoo) posts it from its own servers, with
    // no website behind it. The signed link is the permission, so it doesn't need a listed website.
    if (path === "/list/unsubscribe") return handlePromos(request, env, origin, path);
    // Clover's payment notices come from Clover's servers; the signature and a check with Clover are the permission
    if (path === "/clover/webhook") return handleCloverWebhook(request, env, ctx);
    // DoorDash's notices of how a delivery is going: the key it sends is the permission (deliveries.js)
    if (path === "/doordash/webhook") return handleDoorDashWebhook(request, env);
    // Uber's notices: signed with the webhook's signing key (deliveries.js, uber.js)
    if (path === "/uber/webhook") return handleUberWebhook(request, env);
    if (!origin) return respond(403, { error: "Not allowed." }, "");
    const promos = await handlePromos(request, env, origin, path);
    if (promos) return promos;
    const reserve = await handleReservations(request, env, origin, path, ctx);
    if (reserve) return reserve;
    if (path === "/pickup") {
      if (request.method !== "POST") return respond(405, { error: "Method not allowed" }, origin);
      return handlePickup(request, env, origin, ctx);
    }
    if (path === "/pickup/checkout" || path === "/pickup/checkout/cancel") return handleCheckout(request, env, origin, path, ctx);
    // Delivery by DoorDash: a price for the pickup page, and addresses while typing (deliveries.js)
    if (path === "/pickup/delivery" || path === "/pickup/address") return handleDelivery(request, env, origin, path);
    if (path === "/pay/link") {
      if (!hasDatabase(env)) return respond(503, { error: "Payments aren't set up yet. Please call us." }, origin);
      return handlePayLink(request, env, origin, nowFor(env));
    }
    // Gift cards: the balance check and buying one (giftcards.js)
    if (path === "/giftcards/balance" || path === "/giftcards/buy" || path === "/giftcards/offer") return handleGiftCards(request, env, origin, path, ctx);
    if (path.startsWith("/kitchen/")) return handleKitchen(request, env, origin, path, ctx);
    if (path !== "/") return respond(404, { error: "Not found" }, origin);
    if (request.method !== "POST") return respond(405, { error: "Method not allowed" }, origin);
    return handleRequest(request, env, origin, ctx);
  },

  // Every minute: paid online orders whose Clover payment notice didn't come (pickup-orders.js).
  // Every 15 minutes: promo emails that are due (thank-you offers, scheduled promo emails),
  // unpaid checkouts that ran out, and the morning reminders to tonight's reservations
  async scheduled(event, env, ctx) {
    if (event?.cron === EVERY_MINUTE) {
      ctx.waitUntil(findMissedPayments(env, ctx).catch((err) => console.error("Looking for missed Clover payments failed:", err.message)));
      // DoorDash deliveries on their way, in case a notice didn't come (deliveries.js; never fails)
      ctx.waitUntil(refreshDeliveries(env, nowFor(env)));
      return;
    }
    ctx.waitUntil(sendPromoEmails(env).catch((err) => console.error("Promo emails failed:", err.message)));
    ctx.waitUntil(expireCheckouts(env).catch((err) => console.error("Expiring unpaid checkouts failed:", err.message)));
    ctx.waitUntil(sendDueCards(env, nowFor(env)).catch((err) => console.error("Sending scheduled gift cards failed:", err.message)));
    ctx.waitUntil(remindReservations(env, nowFor(env)).catch((err) => console.error("Reservation reminders failed:", err.message)));
    ctx.waitUntil(scheduledClover(event, env));
  },
};

/**
 * The owners' nightly sales email (nightly.js), then one job with Clover. A run of the
 * schedule only gets a few milliseconds of computing time on Cloudflare's free plan, so
 * the jobs take turns: the Clover menu's prices for the website at the top of the hour
 * (menu.js), older in-store sales for the Sales tab the other quarter hours (sales.js),
 * and neither when the nightly email goes out.
 */
async function scheduledClover(event, env) {
  const now = nowFor(env);
  let sent = false;
  try { sent = (await nightlyEmail(env, now)).sent; } catch (err) { console.error("The nightly sales email failed:", err.message); }
  if (sent || !env.CLOVER_MERCHANT_ID || !env.CLOVER_API_TOKEN) return;
  const quarter = Math.floor(new Date(event?.scheduledTime ?? now.getTime()).getUTCMinutes() / 15);
  if (quarter === 0) {
    try {
      const r = await syncMenu(env);
      if (!r.ok) console.error("Reading the Clover menu failed:", r.error);
    } catch (err) { console.error("Reading the Clover menu failed:", err.message); }
  } else {
    try { await readAhead(env, now); } catch (err) { console.error("Reading sales from Clover failed:", err.message); }
  }
}

// exposed for tests
export const _internal = { readOrder, findProblem, restaurantEmail, customerEmail, readEvent, findEventProblem, formatDate, formatTime };
