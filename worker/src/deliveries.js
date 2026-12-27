/*
 * Delivery by DoorDash for online orders (the pickup page's "Delivery" choice).
 * ------------------------------------------------------------
 * Once the owners turn delivery on (kitchen app Settings; delivery-settings.js), booked one of two ways:
 *
 * BY HAND (mode "manual", DoorDash Drive On-Demand: no API approval needed). The price is the
 * owners' fee for how far the address is (straight-line miles from the restaurant; too far and
 * the page says so). Once it's paid
 * the order waits in the kitchen app as "to_book", with when to book it by (BOOK_AHEAD_MIN before
 * it's ready): staff copy the details into DoorDash's booking page, then tap Booked with what
 * DoorDash charged and, if they like, its tracking link (emailed to the customer). If DoorDash
 * cancels, "DoorDash cancelled" puts it back to book again. The order's delivery has manual: true.
 *
 * AUTOMATICALLY, with DoorDash (mode "api", doordash.js) or Uber Direct (mode "uber", uber.js): only
 * where that company's keys are saved (the sandbox for now). Both work the same way here; the order's
 * delivery has courier: "uber" for Uber (DoorDash's has none), and Uber's quotes are "PF-U-" + Uber's id.
 *   1. The page asks for a quote (POST /pickup/delivery) once it has an address and a
 *      time. The customer pays DoorDash's fee rounded up to the next dollar
 *      (deliveryCharge in lib/pickup.js). The quote is kept here, so the order says
 *      only which quote it used and the page can't change the price.
 *   2. The order comes in (pickup-orders.js). A quote is good for 5 minutes, so one
 *      that's older than 4, or for another time or another order total, is asked
 *      again: same price, it goes on; a new price, the customer sees it before paying.
 *   3. Once it's paid (in test mode, right away) the delivery is booked: the quote is
 *      accepted if it's still good. If not, DoorDash is asked again and the
 *      restaurant covers up to $2 more (EXTRA_OK_CENTS) by itself. More than that and
 *      the order waits in the kitchen app for the owners: "Book anyway", or call the
 *      customer. A booking that fails waits there too.
 * The order's delivery (orders.delivery, JSON):
 *   { address, instructions, quoteId, quotedAt, fee (DoorDash's quote, cents), charge (the
 *     customer's, dollars), dropoffAt, status: "quoted" | "booked" | "needs_ok" | "failed",
 *     id (the booked delivery), bookedFee (cents), extra (cents over the quote), trackingUrl,
 *     ddStatus, dasher, pending: { id, fee, at } (a new price waiting for the owners), error, tries,
 *     pickupAt (the Dasher at the restaurant, DoorDash's estimate), checkedAt, cancelError }
 *   status "cancelled": the order was cancelled (and the delivery with it, if it was booked).
 *   Booked by hand: { manual: true, miles, status: "to_book" | "booked", bookBy, bookedFee (what
 *   staff said DoorDash charged, cents), trackingUrl (if they pasted it), bookedBy }.
 *
 * After it's booked, DoorDash tells the website how the delivery is going (POST /doordash/webhook,
 * set in the Developer Portal: the kitchen app's Settings shows the address and the key to
 * paste there), and the website asks DoorDash itself every couple of minutes while the
 * kitchen app is open, or on the every-minute schedule (refreshDeliveries), in case a notice
 * doesn't come. Once the Dasher has the food the order is marked picked up. If DoorDash
 * cancels it, it waits in the kitchen app for the owners again ("Book with DoorDash").
 * Cancelling the order in the kitchen app cancels the delivery first (cancelOrderDelivery).
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { deliveryCharge, deliveryTimeFor, pickupSlots, pickupTotals, tehachapiNow, toMinutes, travelMinutes } from "../../site/src/lib/pickup.js";
import { liveStatus } from "./live.js";
import { doordashReady, quoteDelivery, acceptQuote, getDelivery, cancelDelivery, usPhone, webhookKey } from "./doordash.js";
import { uberReady, uberQuote, uberBook, uberGet, uberTip, uberCancel, uberSigned, readUberNotice, UBER_QUOTE_GOOD_MS } from "./uber.js";
import { geocode } from "./address.js";
import { BOOK_AHEAD_MIN, RESTAURANT, WINDOW_MIN, dropoffEstimate, deliveryFees, deliveryMode, deliveryOn, deliveryReach, feeFor, milesBetween } from "./delivery-settings.js";
import { getSettings, hasDatabase, recentSends, recordSend, saveQuote, getQuote, setOrderFields, setOrderStatus, dropOldQuotes, orderByDelivery, openDeliveries } from "./store.js";
import { notify } from "./push.js";
import { clean, oneLine, respond, nowFor, readJson, clientKey, money } from "./shared.js";

/** The restaurant covers up to this much more than the quote by itself; more waits for the owners */
export const EXTRA_OK_CENTS = 200;
/** A quote is good for 5 minutes at DoorDash; older than this it's asked again before it's used */
export const QUOTE_FRESH_MS = 4 * 60e3;
const QUOTE_GOOD_MS = 5 * 60e3 - 15e3; // still accepted until just before DoorDash lets it go
const QUOTES_PER_HOUR = 30;

export { deliveryOn };

/** "PF-K7MQ2X9A": our id for a DoorDash delivery (it has to be new every time) */
function newId(prefix = "PF") {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return prefix + "-" + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => letters[b % letters.length]).join("");
}

/** When the food is ready (today, "17:45") as a time for DoorDash, or null for "as soon as it can" (ready within 15 minutes) */
export function pickupAtFor(now, hhmm) {
  const ahead = toMinutes(hhmm) - tehachapiNow(now).minutes;
  if (ahead <= 15) return null;
  const at = new Date(now.getTime() + ahead * 60e3);
  at.setUTCSeconds(0, 0);
  return at.toISOString();
}

/** When the food is ready (today, "17:45"; now if that's already past) */
export function readyAtFor(now, hhmm) {
  const at = new Date(now.getTime() + Math.max(0, toMinutes(hhmm) - tehachapiNow(now).minutes) * 60e3);
  at.setUTCSeconds(0, 0);
  return at;
}

/** "10.6 miles" */
const milesWords = (m) => `${Math.round(m * 10) / 10} miles`;

/** A time from DoorDash as the page shows it: "7:42 PM" */
export const clockText = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" }) : "");

/** "5:40–5:55 PM": when a delivery should get there, for the customer, a window from the estimate rounded down to 5 minutes */
export function windowText(iso) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "";
  const from = clockText(new Date(Math.floor(t / 300e3) * 300e3).toISOString());
  const to = clockText(new Date(Math.floor(t / 300e3) * 300e3 + WINDOW_MIN * 60e3).toISOString());
  return from.slice(-2) === to.slice(-2) ? `${from.slice(0, -3)}–${to}` : `${from}–${to}`;
}

/** What DoorDash said, for a customer */
function customerWords(error) {
  if (/not serviceable|outside|too far|distance|unsupported|address/i.test(error || "")) {
    return "DoorDash can't deliver to that address. Please check it, or choose pickup.";
  }
  return "We couldn't get a delivery price just now. Please try again in a moment, or choose pickup.";
}

/**
 * When it gets there, for the customer: "around 6:30 PM" for the time they asked for, or a window
 * ("6:25–6:40 PM") as soon as possible. deliverAt: "asap" or "18:30"
 */
export const arriveText = (dropoffAt, deliverAt) => (deliverAt && deliverAt !== "asap" ? `around ${clockText(dropoffAt)}` : windowText(dropoffAt));

/** The page's quote, as the page shows it (travel: minutes from ready to the door, for its delivery times) */
const quoteBody = (q) => ({
  quote: q.id, fee: q.charge, dropoffAt: q.dropoff_at, dropoffLabel: arriveText(q.dropoff_at, q.deliver_at),
  travel: travelMinutes(q.miles), deliverAt: q.deliver_at || "asap", readyTime: q.pickup_time, at: q.created_at,
});

/** "asap", or the time the customer wants it to get there ("18:30") */
const readDeliverAt = (body) => (/^\d\d:\d\d$/.test(String(body?.deliverAt || "")) ? String(body.deliverAt) : "asap");
const TIME_GONE = { error: "That delivery time isn't available anymore. Please choose another one.", field: "time" };

/** A price from the owners' fees, booked by hand later ("PF-M..." quotes) */
const isManualQuote = (q) => String(q?.id || "").startsWith("PF-M");
/** How a quote's delivery is booked: "manual", "uber" ("PF-U-..." quotes) or "api" (DoorDash) */
const quoteMode = (q) => (isManualQuote(q) ? "manual" : String(q?.id || "").startsWith("PF-U-") ? "uber" : "api");
/** The id the courier knows a kept quote by (Uber's own; DoorDash's is ours) */
const courierQuoteId = (id) => (String(id).startsWith("PF-U-") ? String(id).slice(5) : id);

/**
 * Who brings a delivery booked automatically: DoorDash (doordash.js) or Uber (uber.js), asked
 * the same way. quote(q) -> { ok, quote: { id, fee (cents), dropoffAt } }; book(quoteId, order
 * details) -> { ok, delivery }; get and cancel a booked one. A delivery's status is in DoorDash's
 * words either way (uber.js puts Uber's into them).
 */
const COURIERS = {
  doordash: {
    name: "DoorDash",
    driver: "Dasher",
    ready: doordashReady,
    goodMs: QUOTE_GOOD_MS,
    freshMs: QUOTE_FRESH_MS,
    quote: (env, q, now) => quoteDelivery(env, { ...q, id: q.id || newId("PF-Q") }, now),
    book: (env, quoteId, o, now) => acceptQuote(env, quoteId, { tip: o.tip, phone: o.customerPhone }, now),
    get: getDelivery,
    cancel: cancelDelivery,
  },
  uber: {
    name: "Uber",
    driver: "driver",
    ready: uberReady,
    goodMs: UBER_QUOTE_GOOD_MS,
    freshMs: UBER_QUOTE_GOOD_MS - 2 * 60e3,
    quote: uberQuote,
    book: (env, quoteId, o, now) => uberBook(env, { ...o, quoteId }, now),
    get: uberGet,
    cancel: uberCancel,
  },
};
/** The courier of a delivery (or of a mode: "uber", or DoorDash's "api") */
const courierOf = (d) => COURIERS[(typeof d === "string" ? d === "uber" : d?.courier === "uber") ? "uber" : "doordash"];
/** "DoorDash" or "Uber": who brings this delivery (booked by hand, it's DoorDash) */
export const courierName = (d) => (d?.manual ? "DoorDash" : courierOf(d).name);

/**
 * The delivery price for an address, kept so the order can name it: from the owners' fees by
 * distance (booked by hand), or from DoorDash or Uber (booked automatically). args.deliverAt is
 * when the customer wants it ("asap" or "18:30"): the kitchen's ready time is worked back from it
 * with how long the trip takes (lib/pickup.js deliveryTimes), and the courier is told it.
 * slots: pickupSlots now. Returns { quote (the stored row) } or { error, field?, tooFar? }.
 */
async function makeQuote(env, settings, args, now, slots) {
  const mode = deliveryMode(env, settings);
  const at = await geocode(env, args.address);
  const miles = at.ok ? Math.round(milesBetween(RESTAURANT, at) * 10) / 10 : null;
  const plan = { ...args, at, miles };
  return mode === "manual" ? feeQuote(env, settings, plan, now, slots) : courierQuote(env, mode, plan, now, slots);
}

/** When the kitchen has it ready and when it gets there (ISO), for the time asked for: { ready, dropoffAt } or null */
function whenFor(slots, miles, deliverAt, now) {
  const w = deliveryTimeFor(slots, travelMinutes(miles), deliverAt);
  if (!w) return null;
  return { ready: w.ready, dropoffAt: w.asap ? dropoffEstimate(readyAtFor(now, w.ready), miles) : readyAtFor(now, w.arrive).toISOString() };
}

/** The owners' fee for how far the address is (straight-line, as DoorDash measures it) */
async function feeQuote(env, settings, { address, instructions, deliverAt, orderValue, at, miles }, now, slots) {
  if (!at.ok) {
    return { error: at.down
      ? "We couldn't check the delivery distance just now. Please try again in a moment, or choose pickup."
      : "We couldn't find that address. Check it, or choose it from the list as you type." };
  }
  const fees = deliveryFees(settings);
  const fee = feeFor(fees, miles);
  if (fee === null) {
    return { tooFar: true, miles, reach: deliveryReach(fees), error: `Sorry, that's too far for delivery: we deliver up to ${milesWords(deliveryReach(fees))} from the restaurant, and that address is about ${milesWords(miles)} away. Please choose pickup.` };
  }
  const when = whenFor(slots, miles, deliverAt, now);
  if (!when) return TIME_GONE;
  const q = {
    id: newId("PF-M"), created_at: now.toISOString(), address, instructions: instructions || "", pickup_time: when.ready,
    order_value: orderValue, fee: Math.round(fee * 100), charge: fee, miles, deliver_at: deliverAt, dropoff_at: when.dropoffAt,
  };
  await saveQuote(env, q);
  return { quote: q };
}

/** Asks DoorDash or Uber for a price and keeps it */
async function courierQuote(env, mode, { address, instructions, phone, name, deliverAt, orderValue, tip, at, miles }, now, slots) {
  const uber = mode === "uber";
  const c = courierOf(mode);
  const ours = newId("PF-Q");
  // The courier is told when the food is ready (worked back from when the customer wants it)
  const when = whenFor(slots, miles, deliverAt, now);
  if (!when) return TIME_GONE;
  const r = await c.quote(env, { id: ours, address, instructions, phone: usPhone(phone) || usPhone(DATA.info.phone), name, orderValue: Math.max(1, orderValue), pickupAt: pickupAtFor(now, when.ready), tip }, now);
  if (!r.ok) {
    console.error(`${c.name} quote failed:`, r.error);
    return uber ? uberSaidNo(r, at) : { error: customerWords(r.error), detail: r.error };
  }
  if (typeof r.quote.fee !== "number") return { error: customerWords("") };
  const q = {
    id: uber ? "PF-U-" + r.quote.id : ours, created_at: now.toISOString(), address, instructions: instructions || "", pickup_time: when.ready,
    order_value: orderValue, fee: r.quote.fee, charge: deliveryCharge(r.quote.fee), miles, deliver_at: deliverAt,
    // Ours from the distance (or the time asked for); the courier's only when the address couldn't be placed
    dropoff_at: miles != null || !r.quote.dropoffAt || deliverAt !== "asap" ? when.dropoffAt : r.quote.dropoffAt,
  };
  await saveQuote(env, q);
  return { quote: q };
}

/** Uber's no, for a customer: too far (and how far), no drivers free, or no such address */
function uberSaidNo(r, at) {
  if (r.code === "address_undeliverable") {
    const miles = at.ok ? Math.round(milesBetween(RESTAURANT, at) * 10) / 10 : null;
    return { tooFar: true, miles, reach: null, detail: r.error, error: `Sorry, Uber can't deliver to that address${miles != null ? ` (it's about ${milesWords(miles)} from the restaurant)` : ""}. Please choose pickup.` };
  }
  if (r.code === "address_undeliverable_limited_couriers" || r.code === "couriers_busy" || r.status === 503) {
    return { detail: r.error, error: "No Uber drivers are free near us right now. Please try again in a few minutes, or choose pickup." };
  }
  if (r.code === "unknown_location" || /geocod|address/i.test(r.error || "")) {
    return { detail: r.error, error: "We couldn't find that address. Check it, or choose it from the list as you type." };
  }
  return { detail: r.error, error: "We couldn't get a delivery price just now. Please try again in a moment, or choose pickup." };
}

/** Reads the delivery fields an order or a quote request sends */
function readAddress(body) {
  return {
    address: oneLine(clean(body?.address, 300)),
    instructions: oneLine(clean(body?.instructions, 250)),
  };
}

/**
 * POST /pickup/delivery { address, instructions?, phone?, name?, items, tip, deliverAt }:
 * a delivery price for the pickup page.
 */
export async function handleDelivery(request, env, origin) {
  if (!hasDatabase(env)) return respond(503, { error: "Online ordering isn't set up yet." }, origin);
  const settings = await getSettings(env);
  if (!deliveryOn(env, settings)) return respond(400, { error: "Delivery isn't available right now. Please choose pickup." }, origin);
  const who = clientKey(request);

  if (request.method !== "POST") return respond(405, { error: "Method not allowed" }, origin);

  const body = await readJson(request, 20000);
  if (!body || typeof body !== "object") return respond(400, { error: "Invalid request." }, origin);
  const { address, instructions } = readAddress(body);
  if (address.length < 8 || !/\d/.test(address)) return respond(400, { error: "Enter the delivery address: street number and name, city and ZIP.", field: "address" }, origin);
  const now = nowFor(env);
  const live = await liveStatus(env, now);
  const slots = pickupSlots(DATA, live, now);
  if (!slots.open) return respond(400, { error: slots.message }, origin);
  const totals = pickupTotals(DATA, live, body.items, body.tip);
  if (who && (await recentSends(env, "dquote", who, 60)) >= QUOTES_PER_HOUR) {
    return respond(429, { error: `That's a lot of delivery prices in an hour. Please call us at ${DATA.info.phone} to order.` }, origin);
  }
  if (who) await recordSend(env, "dquote", who);
  const r = await makeQuote(env, settings, { address, instructions, phone: body.phone, name: oneLine(clean(body.name, 100)), deliverAt: readDeliverAt(body), orderValue: totals.subtotal, tip: Math.round(totals.tip * 100) }, now, slots);
  if (r.error) return respond(400, { error: r.error, field: r.field || "address", ...(r.tooFar ? { tooFar: true, miles: r.miles, reach: r.reach } : {}) }, origin);
  // Now and then: quotes from yesterday are of no more use
  if (Math.random() < 0.05) await dropOldQuotes(env, new Date(now.getTime() - 24 * 3600e3).toISOString()).catch(() => {});
  return respond(200, { ok: true, ...quoteBody(r.quote) }, origin);
}

/**
 * The order's delivery, checked when the order comes in (pickup-orders.js). body.deliveryQuote is
 * the quote the page showed, body.deliverAt when they want it; slots pickupSlots now; subtotal the
 * food. Returns
 *   { delivery, slot: { time (the kitchen's ready time), asap } } the order's delivery (the price is the quote's),
 *   { status, error, field?, quote? } to tell the customer (409 with quote: a new price to look at first).
 */
export async function deliveryForOrder(env, body, { slots, subtotal, tip, name, phone, free = false }, now) {
  const settings = await getSettings(env);
  if (!deliveryOn(env, settings)) return { status: 400, error: "Delivery isn't available right now. Please choose pickup." };
  const mode = deliveryMode(env, settings);
  const { address, instructions } = readAddress(body);
  let q = await getQuote(env, body.deliveryQuote);
  if (!q || q.address !== address || (q.instructions || "") !== instructions) {
    return { status: 400, error: "Please get the delivery price again for this address.", field: "address" };
  }
  // When they want it, with the trip the quote was for: still to be had, and the ready time it gives
  const deliverAt = readDeliverAt(body);
  const when = deliveryTimeFor(slots, travelMinutes(q.miles), deliverAt);
  if (!when) return { status: 400, ...TIME_GONE };
  // An old quote, or one from before the owners changed how deliveries are booked, is asked again
  const old = quoteMode(q) !== mode || (mode !== "manual" && now.getTime() - Date.parse(q.created_at) > courierOf(mode).freshMs) || (mode === "manual" && now.getTime() - Date.parse(q.created_at) > QUOTE_FRESH_MS);
  if (old || (q.deliver_at || "asap") !== deliverAt || q.pickup_time !== when.ready || Math.abs(q.order_value - subtotal) > 0.004) {
    const r = await makeQuote(env, settings, { address, instructions, phone, name, deliverAt, orderValue: subtotal, tip: Math.round(tip * 100) }, now, slots);
    if (r.error) return { status: 400, error: r.error, field: r.field || "address" };
    if (r.quote.charge !== q.charge && !free) {
      return { status: 409, error: `The delivery price is now ${money(r.quote.charge)} (it was ${money(q.charge)}). Check your total, then place your order again.`, quote: quoteBody(r.quote) };
    }
    q = r.quote;
  }
  return {
    quoteId: q.id,
    slot: { time: q.pickup_time, asap: deliverAt === "asap" },
    delivery: {
      address, instructions, quoteId: q.id, quotedAt: q.created_at, fee: q.fee, charge: q.charge, dropoffAt: q.dropoff_at, status: "quoted", miles: q.miles ?? null,
      deliverAt,
      ...(isManualQuote(q) ? { manual: true } : quoteMode(q) === "uber" ? { courier: "uber" } : {}),
    },
  };
}

/**
 * Books an order's delivery with DoorDash (after payment; in test mode, right away). The quote
 * is accepted while it's still good; after that DoorDash is asked again and up to $2 more is
 * covered by the restaurant. More than that waits for the owners (status "needs_ok"),
 * unless force (an owner tapped "Book anyway"). Never fails: what happened is saved on the
 * order (and the owners' phones are told when they need to step in). Returns the delivery.
 */
export async function bookDelivery(env, order, now = new Date(), { force = false, who = "" } = {}) {
  const d = order.delivery;
  if (!d || d.status === "booked") return d;
  if (d.manual) {
    // Booked by hand: it waits for staff in the kitchen app, with when to book it by
    if (d.status !== "quoted") return d;
    const bookBy = new Date(Math.max(now.getTime(), readyAtFor(now, order.pickup_time).getTime() - BOOK_AHEAD_MIN * 60e3));
    bookBy.setUTCSeconds(0, 0);
    const next = { ...d, status: "to_book", bookBy: bookBy.toISOString() };
    await setOrderFields(env, order.id, { delivery: next });
    order.delivery = next;
    return next;
  }
  const c = courierOf(d);
  const tip = Math.round((Number(order.tip) || 0) * 100);
  const phone = usPhone(order.phone);
  let next = { ...d, tries: (d.tries || 0) + 1, error: null };
  // What the courier needs to book it (Uber wants it all again; DoorDash only the tip and phone)
  const details = (try_) => ({
    address: d.address, instructions: d.instructions, name: order.name, phone: phone || usPhone(DATA.info.phone), customerPhone: phone,
    orderValue: Math.max(1, Number(order.subtotal) || 0), tip, pickupAt: pickupAtFor(now, order.pickup_time), number: order.number,
    items: (order.items || []).map((l) => ({ name: l.name, qty: l.qty })), key: `${order.number}-${next.tries}${try_}`, test: !!order.test,
  });
  let stop = false; // the courier said no in a way asking again won't fix
  const booked = (delivery, fee, extra) => ({
    ...next, status: "booked", id: delivery.id, bookedFee: fee, extra: Math.max(0, extra), bookedAt: now.toISOString(), bookedBy: who || null,
    trackingUrl: delivery.trackingUrl, ddStatus: delivery.status || "created", dropoffAt: bookedDropoff(d, delivery), pickupAt: delivery.pickupAt || null,
    dasher: null, pending: null, cancelError: null, cancelledAt: null, checkedAt: null,
    // Uber takes only so much of a tip when booking: the rest is added when the driver has the food (addTip)
    tip: d.courier === "uber" && delivery.tip < tip ? { want: tip, sent: delivery.tip, due: true, tries: 0, error: null } : null,
  });
  // Ours again, from when the food's ready (later than planned if it's booked late); the courier's if the distance isn't known
  // (the time they asked for, unless it's booked so late that can't be met)
  const bookedDropoff = (d, delivery) => {
    if (d.miles == null && delivery.dropoffAt && (d.deliverAt || "asap") === "asap") return delivery.dropoffAt;
    const est = dropoffEstimate(readyAtFor(now, order.pickup_time), d.miles);
    return d.deliverAt && d.deliverAt !== "asap" && d.dropoffAt && Date.parse(d.dropoffAt) > Date.parse(est) ? d.dropoffAt : est;
  };
  const fresh = (iso) => now.getTime() - Date.parse(iso) < c.goodMs;

  // The price the owners said yes to, or the customer's own quote, while DoorDash still holds it
  const held = force && d.pending && fresh(d.pending.at) ? d.pending : d.status === "quoted" && fresh(d.quotedAt) ? { id: courierQuoteId(d.quoteId), fee: d.fee } : null;
  if (held) {
    const r = await c.book(env, held.id, details("a"), now);
    if (r.ok) next = booked(r.delivery, r.delivery.fee ?? held.fee, (r.delivery.fee ?? held.fee) - d.fee);
    else console.error(`Booking ${order.number}'s delivery with its quote failed:`, r.error);
    if (!r.ok && r.code === "live_keys") { next = { ...next, status: "failed", error: r.error }; stop = true; }
  }
  if (next.status !== "booked" && !stop) {
    // Asked again: the restaurant covers a little more by itself
    const r = await c.quote(env, {
      id: newId("PF-" + order.number), address: d.address, instructions: d.instructions, phone: phone || usPhone(DATA.info.phone), name: order.name,
      orderValue: Math.max(1, Number(order.subtotal) || 0), pickupAt: pickupAtFor(now, order.pickup_time), tip,
    }, now);
    if (!r.ok || typeof r.quote.fee !== "number") {
      next = { ...next, status: "failed", error: (r.error || `${c.name} didn't give a price.`).slice(0, 300) };
    } else {
      const extra = r.quote.fee - d.fee;
      if (extra > EXTRA_OK_CENTS && !force) {
        next = { ...next, status: "needs_ok", pending: { id: r.quote.id, fee: r.quote.fee, at: now.toISOString() } };
      } else {
        const a = await c.book(env, r.quote.id, details("b"), now);
        next = a.ok ? booked(a.delivery, a.delivery.fee ?? r.quote.fee, (a.delivery.fee ?? r.quote.fee) - d.fee) : { ...next, status: "failed", error: a.error.slice(0, 300) };
      }
    }
  }
  await setOrderFields(env, order.id, { delivery: next });
  order.delivery = next;
  if (next.status === "needs_ok") {
    await notify(env, {
      title: `${order.number}: ${c.name}'s price went up`,
      body: `${money(next.pending.fee / 100)} now, ${money(d.fee / 100)} quoted. Open the kitchen app to book it anyway, or call ${order.name}.`,
      tag: order.number + "-delivery",
    });
  } else if (next.status === "failed") {
    await notify(env, { title: `${order.number}: the ${c.name} delivery isn't booked`, body: `Open the kitchen app to try again, or call ${order.name}. ${next.error}`.slice(0, 180), tag: order.number + "-delivery" });
  }
  return next;
}

/** How a delivery stands, in a few words (the kitchen app, the receipt) */
export function deliveryWords(d) {
  if (!d) return "";
  if (d.manual && d.status === "to_book") return `DoorDash delivery to book on DoorDash's website${d.bookBy ? ` by ${clockText(d.bookBy)}` : ""}${d.error ? ` (${d.error})` : ""}`;
  if (d.manual && d.status === "booked") return `Booked on DoorDash${d.bookedFee != null ? ` (${money(d.bookedFee / 100)})` : ""}`;
  const who = courierName(d);
  if (d.status === "booked") return `${who} booked${d.ddStatus && d.ddStatus !== "created" ? ` (${String(d.ddStatus).replace(/_/g, " ")})` : ""}${d.dropoffAt ? `, drop-off about ${clockText(d.dropoffAt)}` : ""}`;
  if (d.status === "needs_ok") return `${who}'s price went up to ${money(d.pending.fee / 100)} (quoted ${money(d.fee / 100)}): book it anyway, or call the customer`;
  if (d.status === "failed") return `${who} delivery not booked: ${d.error || "try again"}`;
  return `${who} delivery waiting to be booked`;
}


/* ---------- after it's booked: how it's going, and cancelling ---------- */

/** DoorDash's delivery statuses in the order they happen: a notice that comes late never takes one back */
const FORWARD = ["created", "confirmed", "enroute_to_pickup", "arrived_at_pickup", "picked_up", "enroute_to_dropoff", "arrived_at_dropoff", "delivered", "cancelled", "enroute_to_return", "arrived_at_return", "returned"];
/** Nothing more happens after these */
const FINISHED = new Set(["delivered", "returned"]);
/** A driver has the delivery */
const DRIVER_ON = new Set(["confirmed", "enroute_to_pickup", "arrived_at_pickup", "picked_up", "enroute_to_dropoff", "arrived_at_dropoff"]);
/** The Dasher has the food */
const WITH_DASHER = new Set(["picked_up", "enroute_to_dropoff", "arrived_at_dropoff", "delivered"]);
/** Still on its way (not finished, not cancelled): the website keeps asking DoorDash how it's going */
export const stillGoing = (d) => d?.status === "booked" && !d.manual && !FINISHED.has(d.ddStatus) && d.ddStatus !== "cancelled";

/** DoorDash's notices (event_name) as delivery statuses. Older and newer names both */
const EVENTS = {
  DELIVERY_CREATED: "created",
  DASHER_CONFIRMED: "confirmed",
  DASHER_ENROUTE_TO_PICKUP: "enroute_to_pickup",
  DASHER_CONFIRMED_PICKUP_ARRIVAL: "arrived_at_pickup",
  DASHER_CONFIRMED_STORE_ARRIVAL: "arrived_at_pickup",
  DASHER_ARRIVED_AT_PICKUP: "arrived_at_pickup",
  DASHER_PICKED_UP: "picked_up",
  DASHER_ENROUTE_TO_DROPOFF: "enroute_to_dropoff",
  DASHER_CONFIRMED_DROPOFF_ARRIVAL: "arrived_at_dropoff",
  DASHER_CONFIRMED_CONSUMER_ARRIVAL: "arrived_at_dropoff",
  DASHER_ARRIVED_AT_DROPOFF: "arrived_at_dropoff",
  DASHER_DROPPED_OFF: "delivered",
  DELIVERY_DELIVERED: "delivered",
  DELIVERY_CANCELLED: "cancelled",
  DELIVERY_RETURN_INITIALIZED: "enroute_to_return",
  DASHER_ENROUTE_TO_RETURN: "enroute_to_return",
  DASHER_CONFIRMED_RETURN_ARRIVAL: "arrived_at_return",
  DELIVERY_RETURNED: "returned",
  DASHER_RETURNED: "returned",
};

/** A notice from DoorDash, as a change to a delivery (readDelivery's fields and why it was cancelled) */
export function readNotice(body) {
  const event = String(body?.event_name || body?.event || "").toUpperCase();
  const said = String(body?.delivery_status || "").toLowerCase();
  return {
    id: String(body?.external_delivery_id || ""),
    event,
    status: EVENTS[event] || (FORWARD.includes(said) ? said : ""),
    dasher: body?.dasher_name || null,
    dasherPhone: body?.dasher_dropoff_phone_number || body?.dasher_phone_number || null,
    trackingUrl: body?.tracking_url || null,
    pickupAt: body?.pickup_time_estimated || null,
    dropoffAt: body?.dropoff_time_estimated || null,
    reason: body?.cancellation_reason_message || body?.cancellation_reason || null,
  };
}

/** "dasher_cancelled" -> "dasher cancelled" */
const reasonWords = (r) => String(r || "").replace(/_/g, " ").trim().slice(0, 140);

/**
 * Saves what DoorDash said about an order's delivery (a notice, or the website asking).
 * u: { status, dasher, dasherPhone, trackingUrl, pickupAt, dropoffAt, reason }. Once the
 * Dasher has the food, the order is marked picked up; if DoorDash cancelled it, the owners
 * are told and it waits for them in the kitchen app. Returns the delivery.
 */
export async function deliveryUpdate(env, order, u, now = new Date()) {
  const d = order.delivery;
  if (!d) return d;
  const next = { ...d, checkedAt: now.toISOString() };
  for (const k of ["dasher", "dasherPhone", "trackingUrl", "pickupAt"]) if (u[k]) next[k] = u[k];
  const was = d.ddStatus || "created";
  const moved = u.status && u.status !== was && !FINISHED.has(was) && FORWARD.indexOf(u.status) > FORWARD.indexOf(was);
  // When it'll get there: the courier's estimate once a driver has it (it follows the driver), ours until then
  const status = moved ? u.status : was;
  if (u.dropoffAt && Number.isFinite(Date.parse(u.dropoffAt)) && (u.dasher || DRIVER_ON.has(status))) next.dropoffAt = u.dropoffAt;
  let tell = null;
  if (moved) {
    next.ddStatus = u.status;
    next.ddAt = now.toISOString();
    if (u.status === "cancelled" && d.status === "booked") {
      // DoorDash cancelled it (no Dasher came, say): the owners book it again or call the customer
      next.status = "failed";
      next.error = `${courierName(d)} cancelled the delivery${u.reason ? ` (${reasonWords(u.reason)})` : ""}`;
      if (order.status !== "cancelled") tell = { title: `${order.number}: ${courierName(d)} cancelled the delivery`, body: `Open the kitchen app to book it again, or call ${order.name}.` };
    }
    if (u.status === "enroute_to_return" && order.status !== "cancelled") {
      tell = { title: `${order.number}: the ${courierOf(d).driver} is bringing the food back`, body: `${courierName(d)} couldn't deliver it${u.reason ? ` (${reasonWords(u.reason)})` : ""}. Call ${order.name}.` };
    }
  }
  await setOrderFields(env, order.id, { delivery: next });
  order.delivery = next;
  // The Dasher just took the food: picked up, as the "Driver took it" button would mark it (once: an
  // owner's Undo stays undone)
  if (moved && WITH_DASHER.has(next.ddStatus) && !WITH_DASHER.has(was) && (order.status === "new" || order.status === "ready")) {
    await setOrderStatus(env, order.id, "picked_up");
    order.status = "picked_up";
  }
  if (tell) await notify(env, { ...tell, tag: order.number + "-delivery" }).catch(() => {});
  return addTip(env, order, now);
}

/** Uber lets a tip be raised from here on */
const TIP_OPEN = new Set(["enroute_to_dropoff", "arrived_at_dropoff", "delivered"]);
const TIP_TRIES = 5;

/**
 * The rest of the driver's tip, when Uber took only part of it at booking: the customer paid it
 * for the driver, so it's added as soon as Uber allows it. When Uber says no, the owners are
 * told how much didn't go through; no answer is tried again at the next check. Returns the delivery.
 */
async function addTip(env, order, now) {
  const d = order.delivery, t = d.tip;
  if (!t?.due || d.status !== "booked" || !TIP_OPEN.has(d.ddStatus)) return d;
  const r = await uberTip(env, d.id, t.want, t.sent, now);
  const sent = Math.max(t.sent, r.tip), tries = t.tries + 1;
  const again = !r.ok && (r.status <= 0 || r.status === 401 || r.status === 429 || r.status >= 500) && tries < TIP_TRIES;
  const next = { ...d, tip: { want: t.want, sent, due: again, tries, error: r.ok ? null : String(r.error || "").slice(0, 300) } };
  await setOrderFields(env, order.id, { delivery: next });
  order.delivery = next;
  if (!r.ok && !again) {
    console.error(`${order.number}'s driver didn't get the whole tip:`, r.error);
    await notify(env, {
      title: `${order.number}: the driver didn't get the whole tip`,
      body: `Uber took ${money(sent / 100)} of the ${money(t.want / 100)} ${order.name} left. Give back the other ${money((t.want - sent) / 100)}, or ask Uber to add it.`,
      tag: order.number + "-tip",
    }).catch(() => {});
  }
  return next;
}

/** Orders from this far back can still have a delivery on its way */
const OPEN_FOR_MS = 36 * 3600e3;
/** The website asks DoorDash about a delivery at most this often (a notice from DoorDash counts) */
const CHECK_EVERY_MS = 2 * 60e3;

/**
 * Asks DoorDash how deliveries that are on their way are going, in case a notice didn't come:
 * those not heard about for a couple of minutes, at most `limit` at a time. While the kitchen
 * app is open (kitchen.js), and on the every-minute schedule (index.js). Never fails.
 */
export async function refreshDeliveries(env, now = new Date(), { limit = 4 } = {}) {
  if (!(doordashReady(env) || uberReady(env)) || !hasDatabase(env)) return 0;
  let checked = 0;
  try {
    const due = (await openDeliveries(env, new Date(now.getTime() - OPEN_FOR_MS).toISOString()))
      .filter((o) => (stillGoing(o.delivery) || (o.delivery?.tip?.due && o.delivery.ddStatus === "delivered")) && courierOf(o.delivery).ready(env) && !(now.getTime() - Date.parse(o.delivery.checkedAt || o.delivery.bookedAt || 0) < CHECK_EVERY_MS))
      .slice(0, limit);
    for (const o of due) {
      const r = await courierOf(o.delivery).get(env, o.delivery.id, now);
      if (r.ok) await deliveryUpdate(env, o, { ...r.delivery, reason: r.delivery.cancelReason }, now);
      else await setOrderFields(env, o.id, { delivery: { ...o.delivery, checkedAt: now.toISOString() } }); // try again in a while
      checked++;
    }
  } catch (err) {
    console.error("Checking on deliveries failed:", err.message);
  }
  return checked;
}

/** "Bearer abc", "Basic abc" or "abc" is the key; compared without giving away how much matched */
async function keyMatches(header, key) {
  const given = String(header || "").trim().replace(/^(bearer|basic)\s+/i, "");
  if (!given || !key) return false;
  // As typed, or the way standard Basic authentication sends it (base64 of "name:key")
  const tries = [given];
  try {
    const decoded = atob(given);
    tries.push(decoded, decoded.slice(decoded.indexOf(":") + 1));
  } catch { /* not base64 */ }
  const hash = async (t) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
  const b = await hash(key);
  let ok = false;
  for (const t of tries) {
    const a = await hash(t);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    if (diff === 0) ok = true;
  }
  return ok;
}

const plain = (status, text) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

/**
 * POST /doordash/webhook: DoorDash's notice of how a delivery is going (set in the DoorDash
 * Developer Portal → Webhooks, with the key from the kitchen app's Settings in its
 * Authorization box; DoorDash sends that text with each notice). A notice about a delivery
 * the website doesn't know is thanked and forgotten, so DoorDash doesn't keep sending it.
 */
export async function handleDoorDashWebhook(request, env) {
  if (request.method !== "POST") return plain(405, "Method not allowed");
  if (!doordashReady(env) || !hasDatabase(env)) return plain(503, "Not set up");
  if (!(await keyMatches(request.headers.get("Authorization"), await webhookKey(env)))) return plain(401, "Not allowed");
  const raw = await request.text();
  if (raw.length > 50000) return plain(413, "Too large");
  let body;
  try { body = JSON.parse(raw); } catch { return plain(400, "Not JSON"); }
  const u = readNotice(body);
  if (!u.id) return plain(200, "No delivery");
  const now = nowFor(env);
  const order = await orderByDelivery(env, u.id, new Date(now.getTime() - 7 * 24 * 3600e3).toISOString());
  if (!order || order.delivery?.courier === "uber") return plain(200, "Not ours");
  await deliveryUpdate(env, order, u, now);
  return plain(200, "OK");
}

/**
 * POST /uber/webhook: Uber's notice of how a delivery is going (set in the Uber Direct dashboard →
 * Developer → Webhooks, whose signing key is saved in Cloudflare as UBER_WEBHOOK_SECRET; Uber signs
 * each notice with it). Delivery status and courier notices; others are thanked and forgotten.
 */
export async function handleUberWebhook(request, env) {
  if (request.method !== "POST") return plain(405, "Method not allowed");
  if (!uberReady(env) || !env.UBER_WEBHOOK_SECRET || !hasDatabase(env)) return plain(503, "Not set up");
  const raw = await request.text();
  if (raw.length > 100000) return plain(413, "Too large");
  if (!(await uberSigned(env, request.headers, raw))) return plain(401, "Not allowed");
  let body;
  try { body = JSON.parse(raw); } catch { return plain(400, "Not JSON"); }
  const u = readUberNotice(body);
  if (!u.id || !/^event\.(delivery_status|courier_update)$/.test(u.event)) return plain(200, "Nothing to do");
  const now = nowFor(env);
  const order = await orderByDelivery(env, u.id, new Date(now.getTime() - 7 * 24 * 3600e3).toISOString());
  if (!order || order.delivery?.courier !== "uber") return plain(200, "Not ours");
  await deliveryUpdate(env, order, u, now);
  return plain(200, "OK");
}

/**
 * The order is being cancelled (kitchen.js): its delivery goes with it. A booked one is
 * cancelled with DoorDash, unless it's already delivered or done; one that wasn't booked yet
 * just won't be. Returns words for the change log ("" when there's nothing to say).
 */
export async function cancelOrderDelivery(env, order, now = new Date()) {
  const d = order.delivery;
  if (!d || d.status === "cancelled") return "";
  if (d.status !== "booked") {
    await setOrderFields(env, order.id, { delivery: { ...d, status: "cancelled", pending: null, cancelledAt: now.toISOString() } });
    return "";
  }
  if (d.ddStatus === "delivered") return "";
  if (d.manual) {
    // Booked by hand on DoorDash's website: only there can it be cancelled
    await setOrderFields(env, order.id, { delivery: { ...d, status: "cancelled", cancelledAt: now.toISOString() } });
    return ". It was booked on DoorDash's website, so cancel the delivery there too";
  }
  if (FINISHED.has(d.ddStatus) || d.ddStatus === "cancelled") {
    await setOrderFields(env, order.id, { delivery: { ...d, status: "cancelled", cancelledAt: now.toISOString() } });
    return "";
  }
  const c = courierOf(d);
  const r = await c.cancel(env, d.id, now);
  if (r.ok) {
    await setOrderFields(env, order.id, { delivery: { ...d, status: "cancelled", ddStatus: "cancelled", cancelledAt: now.toISOString(), cancelError: null } });
    return WITH_DASHER.has(d.ddStatus) || ["confirmed", "enroute_to_pickup", "arrived_at_pickup"].includes(d.ddStatus)
      ? `, cancelled the ${c.name} delivery (a ${c.driver} was already on it, so ${c.name} may still charge for it)`
      : `, cancelled the ${c.name} delivery`;
  }
  console.error(`Cancelling ${order.number}'s delivery failed:`, r.error);
  await setOrderFields(env, order.id, { delivery: { ...d, cancelError: String(r.error).slice(0, 300) } });
  return `. ${c.name} didn't cancel the delivery (${String(r.error).replace(/^(DoorDash|Uber) said: /, "").slice(0, 160)}): call ${c.name} support so the ${c.driver} doesn't bring it`;
}

/**
 * What delivery cost and brought in over some orders (History and Sales; leave out the
 * cancelled ones first): { orders, free (free with a code), charged (customers paid, dollars),
 * cost (DoorDash's fees for the booked ones, dollars), covered (cost - charged: what the
 * restaurant paid itself; less than 0 when rounding up brought in more than DoorDash cost) }
 */
export function deliveryTally(orders) {
  let n = 0, free = 0, charged = 0, cost = 0;
  for (const o of orders) {
    const d = o.delivery;
    if (!d) continue;
    n++;
    if (d.free) free++;
    charged += Math.round((Number(d.charge) || 0) * 100);
    if (d.status === "booked") cost += Math.round(Number(d.bookedFee) || 0);
  }
  return { orders: n, free, charged: charged / 100, cost: cost / 100, covered: (cost - charged) / 100 };
}

/* ---------- booked by hand on DoorDash's website (kitchen app) ---------- */

/** A tracking link staff pasted: an https link, or "" */
function readTrackingLink(text, refuse) {
  const s = String(text || "").trim();
  if (!s) return "";
  let u;
  try { u = new URL(s); } catch { refuse("Paste the whole tracking link from DoorDash (starting https://), or leave it empty."); }
  if (u.protocol !== "https:") refuse("Paste the whole tracking link from DoorDash (starting https://), or leave it empty.");
  return u.toString().slice(0, 500);
}

/**
 * A step staff take on a delivery booked by hand (kitchen.js "delivery.manual"):
 *   "booked": booked on DoorDash's website. cost (what DoorDash charged, dollars) is needed, so
 *     Sales shows what delivery really cost; trackingUrl is optional and emailed to the customer
 *     the first time it's given (onTracking). Taken again, it corrects the cost or the link.
 *   "cancelled": DoorDash cancelled it (no Dasher, say): back to book again, or call the customer.
 * refuse(message) throws. Returns { delivery, words } (words for the change log).
 */
export async function manualStep(env, order, step, { cost, trackingUrl, who = "" }, refuse, now = new Date(), onTracking = null) {
  const d = order.delivery;
  if (!d?.manual) refuse("That order's delivery isn't booked by hand.");
  if (order.status === "cancelled" || d.status === "cancelled") refuse(`${order.number} is cancelled.`);
  let next, words;
  if (step === "booked") {
    const c = Math.round(Number(cost) * 100);
    if (cost === "" || cost == null || !(c >= 0 && c <= 10000)) refuse("Enter what DoorDash charged for it, from DoorDash's page (for example 7.99).");
    const link = readTrackingLink(trackingUrl, refuse);
    const again = d.status === "booked";
    next = {
      ...d, status: "booked", bookedFee: c, trackingUrl: link || d.trackingUrl || null, error: null,
      ...(again ? {} : { bookedAt: now.toISOString(), bookedBy: who || null, ddStatus: "created" }),
    };
    words = again ? `Changed ${order.number}'s DoorDash delivery (${money(c / 100)}${link ? ", tracking link" : ""})` : `Booked ${order.number}'s delivery on DoorDash (${money(c / 100)})`;
    await setOrderFields(env, order.id, { delivery: next });
    order.delivery = next;
    if (link && link !== d.trackingUrl && onTracking) {
      const sent = await onTracking(order).catch(() => false);
      words += sent ? ", and emailed the customer the tracking link" : ". The tracking link email didn't go out";
    }
    return { delivery: next, words };
  }
  if (step === "cancelled") {
    if (d.status !== "booked") refuse(`${order.number}'s delivery isn't booked yet.`);
    next = { ...d, status: "to_book", bookBy: now.toISOString(), bookedFee: null, trackingUrl: null, ddStatus: null, error: "DoorDash cancelled it", tries: (d.tries || 0) + 1 };
    await setOrderFields(env, order.id, { delivery: next });
    order.delivery = next;
    return { delivery: next, words: `Marked ${order.number}'s DoorDash delivery cancelled by DoorDash: to book again` };
  }
  refuse("Unknown delivery step.");
}
