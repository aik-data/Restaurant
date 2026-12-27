/*
 * The Perfetto Kitchen app's backend (/kitchen/...), used by
 * perfettotehachapi.com/kitchen on the owners' phones.
 * ------------------------------------------------------------
 * Two PINs, two views. Sign-in is a PIN and a name ("Mom", "Dad") that goes in
 * the change log; the phone then keeps a signed pass for 180 days.
 *   - Staff PIN -> the kitchen view: tonight's pickup orders (no prices),
 *     Ready / Picked up, pause, busy mode, "sold out tonight", and upcoming
 *     catering jobs (no prices). The KITCHEN_PIN secret, until the owners
 *     change it in the app (stored as a salted hash in the vault).
 *   - Owner PIN -> everything: sales, the menu, hours, the website notice,
 *     catering statuses, cancelling orders, changing the staff PIN.
 *     The OWNER_PIN secret. Until it's set, the staff PIN opens everything
 *     (as before the two views existed).
 * On the shared kitchen tablet the owner PIN "unlocks" the owner view for an
 * hour (the app locks it again after 10 minutes without use), and the
 * tablet stays signed in with the staff PIN underneath.
 * Every request is checked here, so a staff pass can't read sales or change
 * settings however it's sent. Changing a PIN signs out the passes made with it.
 * Wrong PINs are counted: 8 in 15 minutes locks that connection out for a while.
 *
 *   POST /kitchen/login   { pin, name, unlock? } -> { token, name, role, expires }
 *   GET  /kitchen/state                     -> everything the app shows
 *   POST /kitchen/action  { action, ... }   -> the new state (catering too: request.add, .edit and .status,
 *                                              and payment links, request.payLink, .email, .off; owner, paylinks.js)
 *   GET  /kitchen/history?from&to&q         -> past pickup orders with daily totals (owner)
 *   GET  /kitchen/sales?from&to[&refresh=1][&day=6] -> the whole restaurant's sales, in store (Clover) and
 *                                              online, next to an earlier stretch (owner, sales.js)
 *   GET  /kitchen/dish?name                 -> one dish's last half year, week by week (owner, dish.js)
 *   GET  /kitchen/specials                  -> how each of the owners' specials sold when it ran (owner, dish.js)
 *   GET  /kitchen/log?before&kind&who&q     -> who changed what, all the way back, a page at a time (owner)
 *   GET  /kitchen/insights                  -> every night's sales for 400 days, for Home, questions, the year and the night's story (owner, insights.js)
 *   GET  /kitchen/clover                    -> are the Clover keys saved, and do they work? (owner)
 *   GET  /kitchen/customers?q&filter        -> customers and the email list (owner, promos.js)
 *   GET  /kitchen/customer?id               -> one customer's orders, codes and emails (owner)
 *   GET  /kitchen/promos?q&status&from    -> the welcome and thank-you offers, promo emails and codes (owner)
 *   GET  /kitchen/reservations?date         -> a night's reservations and tables held (reservations.js)
 *   POST /kitchen/reservations { action, ... } -> add, edit, seat, cancel, confirm or decline one;
 *                                              the settings, a night's tables and Got it in the
 *                                              reservation log (owner). Past the limits:
 *                                              409 { error, over } unless override: true
 *   GET  /kitchen/tables                    -> the dining room: the tables, tonight's open Clover checks and
 *                                              the kitchen's tickets (both views; tables.js)
 *   POST /kitchen/tables  { action, ... }   -> seat, hold, move or join tables; print a ticket, or print it
 *                                              again; its settings and layout (owner)
 *   GET  /kitchen/tables/menu               -> the order pad's menu, each dish with its Clover price (pad.js)
 *   GET  /kitchen/timesheet                 -> who's on the clock (both views; timesheet.js)
 *   POST /kitchen/timesheet { kind, pin }   -> an employee clocks in or out with their own PIN
 *   POST /kitchen/timesheet/hours { pin }   -> an employee's own shifts, this pay period and the last
 *   GET  /kitchen/employees?period          -> employees, their PINs and a pay period's hours (owner)
 *   POST /kitchen/employees { action, ... } -> add, change or remove employees and shifts; the
 *                                              accountant's email; email a pay period to them (owner)
 *   GET  /kitchen/menu                      -> the website menu and its links to Clover (owner, menu.js)
 *   POST /kitchen/menu    { action, ... }   -> refresh from Clover, link, edit, add, hide... (owner)
 *   GET  /kitchen/push/key                  -> the key a phone needs to turn notifications on
 *   GET  /kitchen/giftcards?q&date&all&kind&limit -> the Gift cards tab: a day's uses and totals, and for the
 *                                              owners every card (search q; all: used-up ones too), what's
 *                                              outstanding and all the cards' activity (giftcards.js)
 *   POST /kitchen/giftcards { action, ... } -> look up, use (dining in), undo (both views);
 *                                              sell at the counter, give, cash out, void, email again (owner)
 *   POST /kitchen/push/subscribe   { subscription }   this phone gets notifications
 *   POST /kitchen/push/unsubscribe { endpoint }       ...and stops
 *   POST /kitchen/push/test        { endpoint }       sends this phone a test notification
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { addDays, pickupMenu, pickupSlots, pickupHours, daysText, stockList, tehachapiNow, timeLabel, toMinutes } from "../../site/src/lib/pickup.js";
import { liveStatus, outOfStock, soupsFrom, tonightSoldOut } from "./live.js";
import { cloverItem, cloverItems, database, menuEdits, getSettings, setSetting, addLog, recentLog, logLines, logPeople, ordersOn, ordersBetween, getOrder, setOrderStatus, setOrderFields, recentFailedLogins, recordFailedLogin, clearFailedLogins, hasDatabase, listRequests, getRequest, addRequest, changeRequest, setRequestStatus, addPushSub, removePushSub, vaultGet, vaultSet, getPayLink, setPayLinkFields, payLinksByRequest } from "./store.js";
import { MAX_LINK, emailPayLink, linkForOwners, linkWords, makePayLink } from "./paylinks.js";
import { notify, readSubscription, vapidKeys } from "./push.js";
import { clean, oneLine, respond, nowFor, readJson, isDate, isEmail, isPhone, formatDate, money } from "./shared.js";
import { refundPayment, checkClover, recentOrders, cloverReady } from "./clover.js";
import { doordashReady, deliveryQuote, usPhone, webhookKey } from "./doordash.js";
import { bookDelivery, cancelOrderDelivery, deliveryTally, manualStep, refreshDeliveries } from "./deliveries.js";
import { bookingLink, courierFor, deliveryFees, deliveryMode, deliveryOn, MODES, modeReady, readBookingLink, readFees } from "./delivery-settings.js";
import { uberReady, uberTestQuote } from "./uber.js";
import { sendTrackingEmail, ticketLines, removeGiftFromClover, restoreGiftInClover } from "./pickup-orders.js";
import { customersData, customerData, promosData, promoAction, promoForCancelled } from "./promos.js";
import { addOnList, menuScreen, menuChange } from "./menu.js";
import { keepPrint, MAX_PRINTS, savedPrints } from "./prints.js";
import { fullNight, keepSpecial, MAX_RUN_DAYS, MAX_TONIGHT, plannedSpecials, savedSpecials, specialId, specialPrice, specialsScreen, tonightSpecials } from "./specials.js";
import { salesReport } from "./sales.js";
import { changeKind } from "../../site/src/lib/changes.js";
import { dishPage, specialsRecord } from "./dish.js";
import { insights } from "./insights.js";
import { nightlyEmail } from "./nightly.js";
import { OverLimit, reservationAction, reservationSummary, reservationsScreen } from "./reservations.js";
import { clockScreen, employeeAction, employeesScreen, missingClockOuts, myHours, punch } from "./timesheet.js";
import { cloverOnlyId } from "./pad.js";
import { floorSettings, tableAction, tablesMenu, tablesScreen, ticketOrders, tidyTickets } from "./tables.js";
import { codeEnd, giftCardAction, giftCardsScreen, releaseGift, takeFromCard } from "./giftcards.js";

const PASS_DAYS = 180;
const UNLOCK_MINUTES = 60;
const MAX_WRONG_PINS = 8;
const LOCKOUT_MINUTES = 15;

/* ---------- PINs and signed passes ---------- */

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
// Back to text as UTF-8, so a name like "Papà" comes back as it was typed
const fromB64url = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
const sha256 = async (text) => b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The staff PIN the owners set in the app ({ salt, hash }), or null while it's still KITCHEN_PIN */
const storedStaffPin = (env) => vaultGet(env, "staffPin").catch(() => null);

async function isStaffPin(env, pin) {
  const stored = await storedStaffPin(env);
  if (stored) return sameText(await sha256(stored.salt + ":" + pin), stored.hash);
  return sameText(pin, String(env.KITCHEN_PIN));
}
const isOwnerPin = (env, pin) => !!env.OWNER_PIN && sameText(pin, String(env.OWNER_PIN));

/**
 * What a pass of each kind is signed with: its PIN (so changing the PIN signs
 * those passes out) and the long random email key. Kitchen and owner passes
 * use different keys, so one can't pass for the other.
 */
async function sign(env, role, payload) {
  const pin = role === "owner"
    ? (env.OWNER_PIN ? "owner-pin:" + env.OWNER_PIN : "staff-pin-opens-all:" + env.KITCHEN_PIN)
    : ((await storedStaffPin(env))?.hash || "staff-pin:" + env.KITCHEN_PIN);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`${role}:${pin}:${env.RESEND_API_KEY || ""}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
}

async function makePass(env, name, role, minutes) {
  const expires = Date.now() + minutes * 60_000;
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ n: name, r: role, e: expires })));
  return { token: payload + "." + (await sign(env, role, payload)), expires };
}

/** Who a valid pass belongs to and what it opens ({ who, role }), or null */
async function checkPass(env, request) {
  const m = /^Bearer (.+)\.(.+)$/.exec(request.headers.get("Authorization") || "");
  if (!m) return null;
  let p;
  try { p = JSON.parse(fromB64url(m[1])); } catch { return null; }
  if (!p || typeof p.n !== "string" || !(p.e > Date.now()) || (p.r !== "kitchen" && p.r !== "owner")) return null;
  if (!sameText(await sign(env, p.r, m[1]), m[2])) return null;
  return { who: p.n, role: p.r };
}

/* ---------- what the app shows ---------- */

/** The website's address (links the owners paste elsewhere) */
const siteBase = (env) => String(env.SITE_URL || "https://perfettotehachapi.com").replace(/\/+$/, "");

/** An order as kitchen staff see it: what to cook and who it's for, no money and no email address */
function forKitchen(o) {
  const { subtotal, tax, tip, total, email, discount, promo_code, payment_id, paid, clover_order_id, refund_id, refund_error, pay_note, ...rest } = o;
  return {
    ...rest,
    items: (o.items || []).map(({ price, amount, ...l }) => (l.addOns ? { ...l, addOns: l.addOns.map(({ price: _p, ...a }) => a) } : l)),
    ticket: ticketLines(o, { prices: false }),
    // A delivery: where it goes and how DoorDash is doing, without the money
    delivery: o.delivery ? {
      address: o.delivery.address, instructions: o.delivery.instructions, status: o.delivery.status, ddStatus: o.delivery.ddStatus || "", courier: o.delivery.courier || null,
      dropoffAt: o.delivery.dropoffAt || null, pickupAt: o.delivery.pickupAt || null, trackingUrl: o.delivery.trackingUrl || null, dasher: o.delivery.dasher || null,
      error: o.delivery.error || null, cancelError: o.delivery.cancelError || null,
      // Booked by hand: how far, when to book it by, and what DoorDash's page asks for (the food's value and the Dasher's tip)
      ...(o.delivery.manual ? {
        manual: true, miles: o.delivery.miles ?? null, bookBy: o.delivery.bookBy || null, booked: o.delivery.status === "booked",
        ...(o.delivery.status === "to_book" ? { orderValue: subtotal, dasherTip: tip } : {}),
      } : {}),
    } : null,
  };
}

/** Catering as kitchen staff see it: upcoming jobs (not declined), what to make, no prices, quotes or budgets */
function cateringForKitchen(requests, today) {
  return requests
    .filter((r) => r.event_date >= today && r.status !== "declined")
    .map((r) => ({
      // Billing steps (invoiced, paid) are the owners' business: to the kitchen it's new or confirmed
      id: r.id, kind: r.kind, event_date: r.event_date, name: r.name, phone: r.phone, guests: r.guests, title: r.title, notes: r.notes, status: r.status === "new" ? "new" : "confirmed", created_at: r.created_at,
      details: {
        rows: (r.details.rows || []).filter(([k]) => k !== "Budget"),
        lines: (r.details.lines || []).map((l) => ({ label: l.label, sub: !!l.sub })),
        chafers: !!r.details.chafers,
        time: r.details.time || "",
      },
    }));
}

/*
 * Busy in the restaurant? While online orders are open (and busy mode is off), the app
 * suggests giving online orders more time when Clover has RUSH_CHECKS or more checks
 * rung up in the last RUSH_MINUTES (the website's own orders left out). Clover is
 * asked at most every 3 minutes, however many phones have the app open.
 */
const RUSH_CHECKS = 12;
const RUSH_MINUTES = 30;
const RUSH_EVERY_MS = 3 * 60e3;

async function rush(env, settings, now, live, slots, orders) {
  if (!env.CLOVER_API_TOKEN || !env.CLOVER_MERCHANT_ID || !slots.open || live.busyMinutes) return null;
  const kept = settings.storeRush;
  let checks = kept?.checks ?? 0;
  if (!kept || now.getTime() - Date.parse(kept.at) >= RUSH_EVERY_MS) {
    try {
      const website = new Set(orders.map((o) => o.clover_order_id).filter(Boolean));
      const tickets = await ticketOrders(env, live.date); // the $0 orders made to print a table's ticket
      checks = (await recentOrders(env, now.getTime() - RUSH_MINUTES * 60e3)).filter((id) => !website.has(id) && !tickets.has(id)).length;
    } catch (err) {
      console.error("Couldn't read recent checks from Clover:", err.message);
      checks = 0;
    }
    await setSetting(env, "storeRush", { at: now.toISOString(), checks });
  }
  return checks >= RUSH_CHECKS ? { checks, minutes: RUSH_MINUTES } : null;
}

async function state(env, { who, role }) {
  const now = nowFor(env);
  const settings = await getSettings(env);
  const live = await liveStatus(env, now, settings);
  const orders = await ordersOn(env, live.date);
  const slots = pickupSlots(DATA, live, now);
  const common = {
    who,
    role,
    today: live.date,
    // Which Clover item each of tonight's specials is, the price typed for it (null: Clover's),
    // which saved special it is and its last day (its editor shows them)
    live: { ...live, specials: tonightSpecials(settings, live.date).map((x, i) => ({ ...live.specials[i], ref: x.ref, typed: x.price, saved: x.saved, until: x.until })) },
    menu: pickupMenu(DATA, live),
    // Every dish on the menu or pickup page, with whether it's in stock (the Menu tab's stock picker)
    stock: stockList(DATA, live),
    slots,
    rush: await rush(env, settings, now, live, slots, orders),
    soldOutTonight: tonightSoldOut(settings, live.date),
    // Tonight's soup and the soups saved to pick from
    soups: soupsFrom(settings, live.date),
    schedule: DATA.info.schedule,
    // The prep time, and when online orders are taken (the Hours tab sets it)
    pickup: { leadMinutes: DATA.pickup.leadMinutes, hours: pickupHours(DATA, live) },
    // Online reservations on or off, tonight's, and big-party requests waiting (the tab's badge);
    // for the owners, the reservations new to them (the reservation log)
    reservations: await reservationSummary(env, settings.reservations, live.date, role),
    // Delivery (delivery-settings.js): booked by hand on DoorDash's website ("manual"), or automatically
    // with DoorDash ("api") or Uber ("uber"); who brings it; and DoorDash's page for booking one by hand
    deliveryMode: deliveryMode(env, settings),
    deliveryCourier: courierFor(deliveryMode(env, settings)),
    deliveryLink: bookingLink(settings),
    // The dining room (tables.js): on, or off until the owners turn it on. The tables come from /kitchen/tables
    floor: { on: floorSettings(env, settings).on },
  };
  if (role === "kitchen") {
    return { ...common, orders: orders.map(forKitchen), requests: cateringForKitchen(await listRequests(env), live.date), log: [] };
  }
  return {
    ...common,
    orders: orders.map((o) => ({ ...o, ticket: ticketLines(o) })),
    requests: await withPayLinks(env, await listRequests(env)),
    log: await recentLog(env, 30),
    // The specials saved to pick from, and the ones planned for a later night (specials.js)
    specials: await specialsScreen(env, settings),
    planned: plannedSpecials(settings, live.date).map(({ saved, name, from, until }) => ({ saved, name, from, until })),
    // The ways of printing menus and cards they saved (prints.js)
    prints: savedPrints(settings),
    // So the owners' settings can say whether the staff really are kept out of them
    ownerPin: !!env.OWNER_PIN,
    staffPinChanged: !!(await storedStaffPin(env)),
    // Catering payment links can take cards (paylinks.js)
    cloverPay: cloverReady(env),
    // DoorDash keys saved (doordash.js): the Settings tab offers a test delivery quote. Only the sandbox has them
    doordash: doordashReady(env),
    // Uber Direct keys saved (uber.js): deliveries can be booked with Uber, and Settings offers a test quote
    uber: uberReady(env),
    // Where Uber sends how deliveries are going (Settings: to add in the Uber Direct dashboard), and
    // whether its signing key is saved in Cloudflare (UBER_WEBHOOK_SECRET)
    uberWebhook: uberReady(env) ? { url: siteBase(env) + "/api/uber/webhook", signed: !!env.UBER_WEBHOOK_SECRET } : null,
    // Delivery by DoorDash is on for online orders (the owners' switch in Settings; deliveries.js)
    deliveryOn: deliveryOn(env, settings),
    // The owners' delivery fees by distance and their DoorDash booking link, as saved ("" for DoorDash's usual page)
    deliveryFees: deliveryFees(settings),
    deliveryOwnLink: settings.delivery?.link || "",
    // Where DoorDash sends how deliveries are going, and the key it sends (Settings: to paste in DoorDash's Developer Portal)
    doordashWebhook: doordashReady(env) ? { url: siteBase(env) + "/api/doordash/webhook", key: await webhookKey(env) } : null,
    // The nightly sales email (nightly.js): on unless turned off, and whether email is set up
    nightly: { on: settings.nightlyEmail !== false, ready: !!(env.RESEND_API_KEY && env.CATERING_TO_EMAIL && env.CATERING_FROM_EMAIL), sent: settings.nightlySent?.at ? settings.nightlySent.date : null },
    // Forgotten clock-outs to fix (the Employees tab's badge; timesheet.js)
    timesheet: { missing: await missingClockOuts(env, now) },
  };
}

/** The owners see each request's payment links (paylinks.js) */
async function withPayLinks(env, requests) {
  const links = await payLinksByRequest(env);
  return requests.map((r) => ({ ...r, links: (links.get(r.id) || []).map((l) => linkForOwners(env, l)) }));
}

/* ---------- changes ---------- */

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const NOTICE_LINKS = ["", "order", "events", "pickup", "gift-cards", "#menu", "#catering", "#visit"];
const shortDate = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const hoursText = (open, close) => `${timeLabel(toMinutes(open))} to ${timeLabel(toMinutes(close))}`;

class Refusal extends Error {}
const refuse = (msg) => { throw new Refusal(msg); };

// What kitchen staff may change; everything else is for the owners
const KITCHEN_CAN = new Set(["order.status", "pause", "busy", "soldOut.tonight", "soup", "soup.clear", "soup.remove", "delivery.manual"]);
const MAX_SOUPS = 60; // the soups kept to pick from (the oldest drop off)
const SPECIAL_DESC = 300; // as long as a dish's description
const MAX_SPECIAL_PRICE = 500;
const MAX_JOB = 50000; // a catering job's price, in dollars
class NotAllowed extends Error {}

async function apply(env, { who, role }, a, today) {
  if (role !== "owner") {
    if (!KITCHEN_CAN.has(a.action)) throw new NotAllowed("Only the owners can change that.");
    if (a.action === "order.status" && !["ready", "picked_up"].includes(a.status)) throw new NotAllowed("Only the owners can cancel an order or bring one back.");
  }
  const s = await getSettings(env);
  // Each change is logged, and its words come back to the app ("Saved: Marked P-1001 ready")
  const log = async (text) => { await addLog(env, who, text); return text; };
  // A dish on the menu or pickup page (out-of-stock ones too, so they can be put back), one of tonight's specials, or one that's only in Clover
  const dishFor = async (id) => {
    const live = await liveStatus(env, nowFor(env));
    if (id.startsWith("special-")) {
      const sp = live.specials.find((x) => x.id === id);
      return sp ? { id, name: sp.name, special: true } : null;
    }
    // Only in Clover, not on the website: on the servers' order pad (pad.js)
    if (id.startsWith("clover-")) { const c = (await cloverItems(env)).find((x) => cloverOnlyId(x.ref) === id); return c ? { id, name: c.name, padOnly: true } : null; }
    return stockList(DATA, live).flatMap((sec) => sec.items).find((it) => it.id === id) || null;
  };
  // A catering job or private event from the app's form, checked. was: the one it changes (one from the website keeps what they sent)
  const readJob = (was = null) => {
    const kind = was ? was.kind : a.kind === "event" ? "event" : "catering";
    const date = String(a.date || ""), time = String(a.time || ""), guests = Number(a.guests);
    const name = oneLine(clean(a.name, 100)), phone = oneLine(clean(a.phone, 40)), email = oneLine(clean(a.email, 200)).toLowerCase();
    const title = oneLine(clean(a.title, 80)) || (kind === "event" ? "Private event" : "Catering order");
    if (!isDate(date)) refuse("Choose the date.");
    if (date < today && date !== was?.event_date) refuse("That date has passed.");
    if (date > addDays(today, 730)) refuse("Choose a date within the next two years.");
    if (time && !HHMM.test(time)) refuse("Choose the time, or leave it empty.");
    if (!Number.isInteger(guests) || guests < 1 || guests > 2000) refuse("Enter how many guests.");
    if (!name) refuse("Enter the customer's name.");
    if (phone && !isPhone(phone)) refuse("That phone number looks too short.");
    if (email && !isEmail(email)) refuse("That email address doesn't look right.");
    if (!phone && !email) refuse("Enter a phone number (or an email address) to reach them.");
    const typed = String(a.total ?? "").trim();
    const total = typed ? Math.round(Number(typed) * 100) / 100 : null;
    if (total !== null && !(total >= 0 && total <= MAX_JOB)) refuse(`Enter the price in dollars, up to $${MAX_JOB.toLocaleString("en-US")}, or leave it empty.`);
    // The lines they sent say the new date, time and guests too: the kitchen cooks from them
    const now = { Event: title, Date: formatDate(date) + (time ? " at " + timeLabel(toMinutes(time)) : ""), "Preferred date": formatDate(date), Guests: String(guests), ...(time && { "Time of day": timeLabel(toMinutes(time)) }) };
    const details = {
      ...(was?.details || { by: who }), time,
      ...(was?.details.rows && { rows: was.details.rows.map(([k, v]) => [k, now[k] ?? v]) }),
      ...(was && { changed: who }),
      // A price they agreed on, not the website's estimate
      priced: total !== null && (!was || !!was.details.priced || total !== was.total),
    };
    return { kind, event_date: date, name, phone, email, guests, title, notes: clean(a.notes, 2000), total, details };
  };
  // A special from its editor, checked: { sp: what's saved, cost: tonight's price, fixed: the price is Clover's }
  const readSpecial = async () => {
    const name = oneLine(clean(a.name, 60));
    const desc = oneLine(clean(a.desc, SPECIAL_DESC));
    if (!name) refuse("Give the special a name.");
    // Priced by its item in Clover, like every dish (live.js); an item priced at the register
    // (a generic "Special") takes the price typed in the app
    const c = await cloverItem(env, String(a.ref || ""));
    if (!c || c.gone || c.kind !== "item") refuse("Choose the special's item in Clover: its price comes from there.");
    const fixed = c.priceType === "FIXED" && c.price > 0;
    let price = null;
    if (!fixed) {
      if (a.price == null || a.price === "") refuse(`${c.name} has no set price in Clover, so type the special's price.`);
      price = Math.round(Number(a.price) * 100) / 100;
      if (!(price >= 1 && price <= MAX_SPECIAL_PRICE)) refuse(`Type a price from $1 to $${MAX_SPECIAL_PRICE}.`);
    }
    return { sp: { name, desc, ref: c.ref, price, sides: a.sides === true, addOns: await knownAddOns(a.addOns) }, cost: fixed ? c.price / 100 : price, fixed };
  };
  // Only the add-ons that are on the menu
  const knownAddOns = async (ids) => {
    const known = new Set(addOnList(await menuEdits(env)).map((x) => x.id));
    return [...new Set((Array.isArray(ids) ? ids : []).map(String))].filter((id) => known.has(id));
  };
  // Saves the specials list; two specials can't have the same name
  const keepOnList = async (list, sp, opts) => {
    const kept = keepSpecial(list, sp, opts);
    if (kept.clash) refuse(`${kept.clash.name} is already on your specials list. Pick it there, or give this one another name.`);
    await setSetting(env, "specials", { list: kept.list });
    return kept.entry;
  };
  // Tonight's specials, and the ones planned for a later night. A special has one run at a time.
  const tonight = tonightSpecials(s, today), planned = plannedSpecials(s, today);
  const saveRuns = (now, later) => setSetting(env, "special", now.length || later.length ? { date: today, list: [...now, ...later] } : null);
  // A special's nights from the app: from tonight or a night to come, through its last day, up to
  // MAX_RUN_DAYS ahead. until: null when none came (keep the one it has, or just the first night)
  const readNights = () => {
    const last = addDays(today, MAX_RUN_DAYS);
    const day = (v, first, what) => {
      if (v == null || v === "") return null;
      if (!isDate(String(v)) || v < first || v > last) refuse(`Pick a ${what} from ${first > today ? shortDate(first) : "tonight"} to ${shortDate(last)}.`);
      return String(v);
    };
    const from = day(a.from, today, "first night") || today;
    return { from, until: day(a.until, from, "last day") };
  };
  // Room for one more on each of its nights (checked before anything is saved: id is the saved
  // special's, "" for a new one), and one that's running can't also be planned
  const roomFor = (id, { from, until }) => {
    const on = tonight.find((y) => y.saved === id);
    if (id && on && from > today) refuse(`${on.name} is running ${on.until > today ? `through ${shortDate(on.until)}` : "tonight"}. Give it a later last day, or plan it once it's done.`);
    const full = fullNight(tonight, planned, today, from, until || from, id);
    if (full) refuse(full === today ? `${MAX_TONIGHT} specials are running tonight already. Take one off first.` : `${MAX_TONIGHT} specials are set for ${shortDate(full)} already. Take one off first.`);
  };
  // "tonight", "through Sun, Dec 21", "on Fri, Dec 4" or "on Fri, Dec 4 through Sat, Dec 5"
  const runWords = (until, from = today) => (from > today ? `on ${shortDate(from)}${until > from ? ` through ${shortDate(until)}` : ""}` : until > today ? `through ${shortDate(until)}` : "tonight");
  // Runs a saved special from its first night (tonight or one to come) through its last (until; null:
  // the one it has, or the first night only), or brings one running or planned up to date with it.
  // Returns { fresh: new tonight, or newly planned; from; until }.
  const runSpecial = async (x, { from, until: wanted }) => {
    const had = [...tonight, ...planned].find((y) => y.saved === x.id);
    const until = wanted || (had && (had.from || today) === from ? had.until : from);
    const entry = { name: x.name, desc: x.desc, ref: x.ref, price: x.price, sides: x.sides, addOns: x.addOns, saved: x.id, from, until };
    const now = tonight.some((y) => y.saved === x.id) ? tonight.map((y) => (y.saved === x.id ? entry : y)) : from > today ? tonight : [...tonight, entry];
    const later = planned.filter((y) => y.saved !== x.id);
    await saveRuns(now, from > today ? [...later, entry] : later);
    // A special starts out available tonight (it may have sold out before it was taken off)
    const fresh = from > today ? !had : !tonight.some((y) => y.saved === x.id);
    if (fresh && from <= today) await clearSpecialSoldOut(env, s, today, [specialId(entry)]);
    return { fresh, from, until };
  };
  const ranWords = ({ fresh, from, until }, name, still) => (from > today ? `Planned ${name} ${runWords(until, from).replace(/^on /, "for ")}` : `${fresh ? "Running" : still} ${name} ${runWords(until)}`);
  const priceWords = (cost, fixed) => `${money(cost)}${fixed ? " from Clover" : ""}`;
  const setStock = async (dish, stock) => {
    const tonight = new Set(tonightSoldOut(s, today)), out = new Set(outOfStock(s));
    if (stock === "tonight") tonight.add(dish.id); else tonight.delete(dish.id);
    if (stock === "out") out.add(dish.id); else out.delete(dish.id);
    await setSetting(env, "soldOutTonight", { date: today, ids: [...tonight] });
    await setSetting(env, "outOfStock", { ids: [...out] });
  };

  switch (a.action) {
    case "stock": {
      // The owners: available, sold out tonight (back tomorrow morning) or out of stock (off the website until it's back)
      const dish = await dishFor(String(a.id));
      if (!dish) refuse("That dish isn't on the menu or the pickup page.");
      const stock = String(a.stock);
      if (!["in", "tonight", "out"].includes(stock)) refuse("Choose available, sold out tonight or out of stock.");
      if (stock === "out" && dish.special) refuse("Tonight's specials can only be sold out for tonight.");
      await setStock(dish, stock);
      return log(stock === "out" ? `Marked ${dish.name} out of stock: off the ${dish.padOnly ? "order pad" : "menu and pickup pages"} until it's back`
        : stock === "tonight" ? `Marked ${dish.name} sold out for tonight` : `Put ${dish.name} back on the menu`);
    }
    case "soldOut": // the app before "stock": sold out meant tonight
    case "soldOut.tonight": {
      // Back the next morning by itself. The kitchen can't bring back what the owners marked out of stock.
      const dish = await dishFor(String(a.id));
      if (!dish) refuse("That dish isn't on the pickup menu.");
      if (outOfStock(s).includes(dish.id)) refuse(`The owners marked ${dish.name} out of stock, so only they can put it back.`);
      await setStock(dish, a.value ? "tonight" : "in");
      return log(a.value ? `Marked ${dish.name} sold out for tonight` : `Put ${dish.name} back on the menu`);
    }
    case "soldOut.clear":
      await setSetting(env, "soldOutTonight", { date: today, ids: [] });
      return log("Put every dish sold out tonight back on the menu");
    case "nightlyEmail":
      await setSetting(env, "nightlyEmail", !!a.value);
      return log(a.value ? "Turned on the nightly sales email" : "Turned off the nightly sales email");
    case "nightlyEmail.send": {
      let r;
      try {
        r = await nightlyEmail(env, nowFor(env), { now: true });
      } catch (err) {
        console.error("Sending the sales email failed:", err.message);
        refuse("The email didn't go out. Try again in a few minutes.");
      }
      if (!r.sent) refuse(r.reason);
      return log("Sent today's sales email to the restaurant's inbox");
    }
    case "pause":
      await setSetting(env, "paused", a.value ? { date: today } : null);
      return log(a.value ? "Paused online orders for tonight" : "Turned online orders back on");
    case "busy": {
      const minutes = Number(a.minutes);
      if (![0, 45, 60].includes(minutes)) refuse("Choose normal, 45 or 60 minutes.");
      await setSetting(env, "busy", minutes ? { date: today, minutes } : null);
      return log(minutes ? `Set pickup times to at least ${minutes} minutes out tonight` : "Set pickup times back to normal");
    }
    case "special": {
      if (a.clear) {
        // Every special off tonight (what's planned for later stays)
        await saveRuns([], planned);
        await clearSpecialSoldOut(env, s, today);
        return log(tonight.length > 1 ? "Took all of tonight's specials off" : "Removed tonight's special");
      }
      // One of tonight's specials, kept on the specials list (saved: the one on the list it was opened
      // from). It comes with a house salad or soup (as entrées do), or not, and has the add-ons chosen.
      // It runs from tonight, or a night to come (from), through the last day chosen (none: the one it
      // has, or that night only).
      const { sp, cost, fixed } = await readSpecial();
      const nights = readNights();
      roomFor(String(a.saved || ""), nights);
      const ran = await runSpecial(await keepOnList(await savedSpecials(env, s), sp, { id: String(a.saved || ""), front: true }), nights);
      return log(`${ranWords(ran, sp.name, "Saved")}: ${priceWords(cost, fixed)}`);
    }
    case "special.off": {
      // One special off (id: the saved special's), tonight and any days left in its run, or the nights it was planned for; the others stay
      const id = String(a.id || ""), later = planned.find((y) => y.saved === id);
      if (later) {
        await saveRuns(tonight, planned.filter((y) => y !== later));
        return log(`Took ${later.name} off the plan (it was ${runWords(later.until, later.from)})`);
      }
      const x = tonight.find((y) => y.saved === id);
      if (!x) refuse("That special isn't running tonight.");
      await saveRuns(tonight.filter((y) => y !== x), planned);
      await clearSpecialSoldOut(env, s, today, [specialId(x)]);
      return log(x.until > today ? `Took ${x.name} off the specials (it was running through ${shortDate(x.until)})` : `Took ${x.name} off tonight's specials`);
    }
    case "special.until": {
      // A running special's last day (id: the saved special's): tonight only, or through a later day
      const x = tonight.find((y) => y.saved === String(a.id || ""));
      if (!x) refuse("That special isn't running tonight.");
      if (a.until == null || a.until === "") refuse("Pick the last day.");
      const { until } = readNights();
      roomFor(x.saved, { from: today, until });
      await saveRuns(tonight.map((y) => (y === x ? { ...y, until } : y)), planned);
      return log(`Running ${x.name} ${until > today ? `through ${shortDate(until)}` : "tonight only"}`);
    }
    case "special.pick": {
      // One tap on the specials list: that one runs tonight too (or from the night chosen, from, through until), just as it was saved
      const list = await savedSpecials(env, s);
      const x = list.find((y) => y.id === String(a.id || ""));
      if (!x) refuse("That special isn't on the list anymore.");
      const nights = readNights();
      roomFor(x.id, nights);
      const c = await cloverItem(env, x.ref);
      const cost = specialPrice(c, x.price);
      if (cost == null) {
        refuse(!c || c.gone || c.kind !== "item" ? `${x.name} doesn't have its item in Clover yet. Tap Edit and choose it.` : `${c.name} has no set price in Clover. Tap Edit and type ${x.name}'s price.`);
      }
      const fixed = c.priceType === "FIXED" && c.price > 0;
      const ran = await runSpecial(await keepOnList(list, { ...x, price: fixed ? null : x.price, addOns: await knownAddOns(x.addOns) }, { id: x.id, front: true }), nights);
      return log(`${ranWords(ran, x.name, "Still running")}: ${priceWords(cost, fixed)}`);
    }
    case "special.keep": {
      // A special saved or changed on the list without making it tonight's (unless it already is)
      const { sp } = await readSpecial();
      const list = await savedSpecials(env, s);
      const entry = await keepOnList(list, sp, { id: String(a.saved || "") });
      const had = list.some((y) => y.id === entry.id);
      const running = tonight.some((y) => y.saved === entry.id), later = planned.find((y) => y.saved === entry.id);
      if (running || later) await runSpecial(entry, { from: later?.from || today, until: later?.until || null });
      return log(`${had ? "Saved" : "Added"} ${sp.name} ${had ? "on" : "to"} the specials list${running ? ", and tonight's" : later ? `, and the one planned for ${shortDate(later.from)}` : ""}`);
    }
    case "special.forget": {
      const list = await savedSpecials(env, s);
      const x = list.find((y) => y.id === String(a.id || ""));
      if (!x) refuse("That special was already taken off the list.");
      await setSetting(env, "specials", { list: list.filter((y) => y.id !== x.id) });
      const later = planned.find((y) => y.saved === x.id);
      if (later) await saveRuns(tonight, planned.filter((y) => y !== later));
      return log(`Took ${x.name} off the specials list${later ? ` (and off the plan for ${shortDate(later.from)})` : ""}`);
    }
    case "print.save": {
      // How a menu or cards are printed, kept under a name; the same name again replaces it
      const name = oneLine(clean(a.name, 40));
      if (!name) refuse("Give it a name.");
      const list = keepPrint(savedPrints(s), name, a.setup);
      if (!list) refuse("That print setup couldn't be saved.");
      if (list.length > MAX_PRINTS) refuse(`You can keep ${MAX_PRINTS} print setups. Remove one first.`);
      await setSetting(env, "prints", list);
      return log(`Saved the print setup “${name}”`);
    }
    case "print.remove": {
      const list = savedPrints(s), x = list.find((y) => y.id === String(a.id || ""));
      if (!x) refuse("That print setup is already gone.");
      await setSetting(env, "prints", list.filter((y) => y !== x));
      return log(`Removed the print setup “${x.name}”`);
    }
    case "soup": {
      // Tonight's soup: one from the list, or a new one (kept on the list for next time)
      const name = oneLine(clean(a.name, 40)).replace(/~/g, " ").replace(/\s+/g, " ").trim();
      if (!name) refuse("Type the soup's name.");
      const { list } = soupsFrom(s, today);
      const same = list.find((x) => x.toLowerCase() === name.toLowerCase());
      const kept = same || name;
      const next = [kept, ...list.filter((x) => x !== same)].slice(0, MAX_SOUPS);
      await setSetting(env, "soups", { list: next, today: { date: today, name: kept } });
      return log(`Set tonight's soup: ${kept}`);
    }
    case "soup.clear": {
      const { list } = soupsFrom(s, today);
      await setSetting(env, "soups", { list, today: null });
      return log("Took tonight's soup off the pickup page");
    }
    case "soup.remove": {
      const name = String(a.name || "");
      const { list, tonight } = soupsFrom(s, today);
      if (!list.includes(name)) refuse("That soup isn't on the list.");
      const next = list.filter((x) => x !== name);
      await setSetting(env, "soups", { list: next, today: tonight ? s.soups.today : null });
      return log(`Took ${name} off the soup list`);
    }
    case "notice": {
      if (a.clear) { await setSetting(env, "notice", { text: "" }); return log("Removed the home page notice"); }
      const text = oneLine(clean(a.text, 90));
      const href = String(a.href || "");
      const until = String(a.until || "");
      if (!text) refuse("Write the notice, or remove it.");
      if (!NOTICE_LINKS.includes(href)) refuse("Choose where the notice links to.");
      if (until && (!isDate(until) || until < today)) refuse("The last day can't be in the past.");
      await setSetting(env, "notice", { text, href, until });
      return log(`Set the home page notice: "${text}"`);
    }
    case "closure.add": {
      const start = String(a.start || "");
      const end = String(a.end || "") || start;
      const type = a.type === "hours" ? "hours" : "closed";
      const note = oneLine(clean(a.note, 60));
      if (!isDate(start) || !isDate(end)) refuse("Choose a date.");
      if (start < today) refuse("The date can't be in the past.");
      if (end < start) refuse("The last day comes before the first.");
      if ((Date.parse(end) - Date.parse(start)) / 864e5 > 60) refuse("Add closures of up to 60 days at a time.");
      const c = { id: crypto.randomUUID().slice(0, 8), start, end: end === start ? "" : end, type, note };
      if (type === "hours") {
        if (!HHMM.test(a.open || "") || !HHMM.test(a.close || "") || a.open >= a.close) refuse("Choose an opening time before the closing time.");
        if (c.end) refuse("Special hours are for one day at a time.");
        c.open = a.open; c.close = a.close;
      }
      const list = (s.closures || []).filter((x) => (x.end || x.start) >= today);
      // One entry per day, so it's always clear which one counts (special hours inside a closed week, say)
      const clash = list.find((x) => x.start <= end && start <= (x.end || x.start));
      if (clash) refuse(`${clash.end ? `${shortDate(clash.start)} to ${shortDate(clash.end)} is` : `${shortDate(clash.start)} is`} already on the list${clash.type === "hours" ? " with special hours" : " as closed"}. Remove it first, then add the new one.`);
      await setSetting(env, "closures", [...list, c]);
      const when = c.end ? `${shortDate(start)} to ${shortDate(end)}` : shortDate(start);
      const done = await log(type === "hours" ? `Set special hours on ${when}: ${hoursText(c.open, c.close)}` : `Closed ${when}${note ? ` (${note})` : ""}`);
      // Reservations already booked then (or outside the new hours): the guests need to hear
      const d = await database(env);
      if (!d) return done;
      const { results: booked } = await d.prepare(
        "SELECT id, date, time, name FROM reservations WHERE date >= ?1 AND date <= ?2 AND status IN ('booked', 'requested') ORDER BY date, time"
      ).bind(start, end).all();
      const hit = type === "hours" ? booked.filter((r) => r.time < c.open || r.time >= c.close) : booked;
      if (!hit.length) return done;
      const names = hit.slice(0, 3).map((r) => `R-${1000 + r.id} (${r.name}, ${c.end ? shortDate(r.date) + " at " : ""}${timeLabel(toMinutes(r.time))})`).join(", ") + (hit.length > 3 ? ` and ${hit.length - 3} more` : "");
      return `${done}. ${hit.length === 1 ? "A reservation is" : `${hit.length} reservations are`} booked ${type === "hours" ? "outside those hours" : "then"}: ${names}. Change or cancel ${hit.length === 1 ? "it" : "them"} in the Reservations tab so the guests know.`;
    }
    case "pickupHours": {
      // When online orders are taken: the days, the first pickup, the last order
      const open = DATA.info.schedule.days;
      const days = [...new Set((Array.isArray(a.days) ? a.days : []).map(Number))].filter((n) => open.includes(n)).sort((x, y) => x - y);
      if (!days.length) refuse("Choose at least one day for online orders. To stop them for one night, use “Pause online orders tonight” on the Orders tab instead.");
      if (!HHMM.test(a.start || "") || !HHMM.test(a.until || "")) refuse("Choose the first pickup time and the time orders stop.");
      const lead = DATA.pickup.leadMinutes;
      const start = toMinutes(a.start), until = toMinutes(a.until);
      if (until + lead < start) refuse(`Orders have to be taken until at least ${timeLabel(start - lead)}, so there's time to make the first pickup.`);
      if (until + lead > 24 * 60 - 15) refuse("The last pickup has to be before midnight.");
      const ph = { days, start: a.start, until: a.until };
      await setSetting(env, "pickupHours", ph);
      return log(`Set online pickup hours: ${daysText(days)}, pickup from ${timeLabel(start)}, orders until ${timeLabel(until)} (last pickups ${timeLabel(until + lead)})`);
    }
    case "closure.remove": {
      const list = s.closures || [];
      const c = list.find((x) => x.id === a.id);
      if (!c) refuse("That closure was already removed.");
      await setSetting(env, "closures", list.filter((x) => x.id !== a.id));
      return log(`Removed ${c.type === "hours" ? "special hours" : "the closure"} on ${shortDate(c.start)}`);
    }
    case "blackout.add": {
      const date = String(a.date || "");
      if (!isDate(date) || date < today) refuse("Choose a date that hasn't passed.");
      await setSetting(env, "blackout", [...new Set([...(s.blackout || []).filter((d) => d >= today), date])].sort());
      return log(`Marked catering fully booked on ${shortDate(date)}`);
    }
    case "blackout.remove": {
      const list = s.blackout || [];
      if (!list.includes(a.date)) refuse("That date is already open for catering.");
      await setSetting(env, "blackout", list.filter((d) => d !== a.date));
      return log(`Opened ${shortDate(a.date)} for catering again`);
    }
    case "slotLimit": {
      const v = Number(a.value);
      if (![0, 2, 3, 4, 6].includes(v)) refuse("Choose a limit from the list.");
      await setSetting(env, "slotLimit", v);
      return log(v ? `Limited pickup orders to ${v} per 15 minutes` : "Removed the limit on pickup orders");
    }
    case "order.status": {
      const order = await getOrder(env, Number(a.id));
      if (!order) refuse("That order wasn't found.");
      if (role !== "owner" && order.status === "cancelled") throw new NotAllowed("Only the owners can bring back a cancelled order.");
      if (!["new", "ready", "picked_up", "cancelled"].includes(a.status)) refuse("Unknown order status.");
      if (order.refund_id && a.status !== "cancelled") refuse(`${order.number} was refunded, so it can't be brought back. If the customer still wants it, take the order by phone.`);
      // Cancelling a delivery order cancels the DoorDash delivery first (deliveries.js)
      let refunded = "";
      if (a.status === "cancelled" && order.status !== "cancelled" && order.delivery) refunded += await cancelOrderDelivery(env, order, nowFor(env));
      // Cancelling an order paid online refunds the card through Clover
      if (a.status === "cancelled" && order.status !== "cancelled" && order.payment_id && !order.refund_id) {
        const r = await refundPayment(env, { paymentId: order.payment_id, cloverOrderId: order.clover_order_id, key: `refund-${order.payment_id}` });
        const amount = money(order.paid ?? order.total);
        if (r.ok) {
          await setOrderFields(env, order.id, { refund_id: r.id || "refunded", refund_error: null });
          refunded += ` and refunded ${amount} to the customer's card`;
        } else {
          console.error(`Refund of ${order.number} failed:`, r.error);
          await setOrderFields(env, order.id, { refund_error: r.error.slice(0, 300) });
          refunded += `. The ${amount} refund didn't go through, so refund it on the Clover device (Transactions)`;
        }
      }
      // A gift card that paid for it: cancelling puts the amount back on the card; bringing it back takes it off again
      const cancelling = a.status === "cancelled" && order.status !== "cancelled";
      const restoring = a.status !== "cancelled" && order.status === "cancelled";
      if (order.gift && restoring) {
        const again = await takeFromCard(env, order.gift.code, Math.round(order.gift.gift * 100), { kind: "online", order_id: order.id, who, note: `${order.number} brought back` }, nowFor(env));
        if (!again.ok) refuse(`${order.number}'s gift card no longer has ${money(order.gift.gift)} on it, so the order can't be brought back. Take it by phone.`);
        refunded += ` and took ${money(order.gift.gift)} off gift card ${codeEnd(order.gift.code)} again`;
        if (cloverReady(env)) refunded += await restoreGiftInClover(env, order);
      }
      if (order.gift && cancelling) {
        await releaseGift(env, { ...order.gift, ref: order.number }, `${order.number} cancelled`, nowFor(env), who);
        refunded += ` and put ${money(order.gift.gift)} back on gift card ${codeEnd(order.gift.code)}`;
        if (cloverReady(env)) refunded += await removeGiftFromClover(env, order, nowFor(env));
      }
      await setOrderStatus(env, order.id, a.status);
      // A cancelled order gives its promo code back; bringing it back uses the code again
      if ((a.status === "cancelled") !== (order.status === "cancelled")) await promoForCancelled(env, order, a.status === "cancelled", nowFor(env));
      const words = { new: "back to new", ready: order.status === "new" ? "ready" : "back to ready", picked_up: "picked up", cancelled: "cancelled" };
      return log(`Marked ${order.number} ${words[a.status] || a.status}${refunded}`);
    }
    case "delivery": {
      // Delivery on the pickup page (deliveries.js): booked by hand needs nothing more, automatically
      // needs DoorDash's or Uber's keys
      const on = a.on === true;
      const mode = deliveryMode(env, s);
      if (on && !modeReady(env, mode)) refuse(`Save the ${courierFor(mode)} keys in Cloudflare first, or choose to book deliveries by hand.`);
      await setSetting(env, "delivery", { ...(s.delivery || {}), on, mode, at: new Date().toISOString(), who });
      return log(`${on ? "Turned on" : "Turned off"} delivery by ${courierFor(mode)} for online orders`);
    }
    case "delivery.mode": {
      // How deliveries are booked: by hand on DoorDash's website, or automatically with DoorDash or Uber (their keys)
      if (!MODES.includes(a.mode)) refuse("Choose how deliveries are booked.");
      if (a.mode === "api" && !doordashReady(env)) refuse("Booking automatically needs the DoorDash keys in Cloudflare (and DoorDash's approval).");
      if (a.mode === "uber" && !uberReady(env)) refuse("Booking with Uber needs the Uber Direct keys in Cloudflare.");
      await setSetting(env, "delivery", { ...(s.delivery || {}), mode: a.mode, at: new Date().toISOString(), who });
      return log(a.mode === "manual" ? "Deliveries are booked by hand on DoorDash's website" : `Deliveries are booked with ${courierFor(a.mode)} automatically`);
    }
    case "delivery.fees": {
      // Booked by hand: the customer's delivery fee by distance, and DoorDash's booking page
      const fees = readFees(a.fees, refuse);
      const link = readBookingLink(a.link, refuse);
      await setSetting(env, "delivery", { ...(s.delivery || {}), fees, link, at: new Date().toISOString(), who });
      return log(`Set delivery fees: ${fees.map((f) => `${money(f.fee)} up to ${f.upTo} mi`).join(", ")}`);
    }
    case "delivery.manual": {
      // Staff booked a delivery on DoorDash's website (what it cost, the tracking link), or DoorDash cancelled it
      const order = await getOrder(env, Number(a.id));
      if (!order?.delivery) refuse("That order isn't a delivery.");
      const { words } = await manualStep(env, order, a.step, { cost: a.cost, trackingUrl: a.trackingUrl, who }, refuse, nowFor(env), (o) => sendTrackingEmail(env, o));
      return log(words);
    }
    case "delivery.book": {
      // "Book anyway" (DoorDash's or Uber's price went up more than the restaurant covers by itself) or "Try again"
      const order = await getOrder(env, Number(a.id));
      if (!order?.delivery) refuse("That order isn't a delivery.");
      if (order.delivery.status === "booked") refuse(`${order.number}'s delivery is already booked.`);
      if (order.status === "cancelled") refuse(`${order.number} is cancelled.`);
      if (order.delivery.manual) refuse(`${order.number}'s delivery is booked by hand on DoorDash's website.`);
      const d = await bookDelivery(env, order, nowFor(env), { force: true, who });
      const by = order.delivery.courier === "uber" ? "Uber" : "DoorDash";
      if (d.status !== "booked") refuse(`${by} didn't book it: ${d.error || "try again in a moment"}. You can call the customer at ${order.phone}.`);
      return log(`Booked the ${by} delivery for ${order.number} (${money(d.bookedFee / 100)}${d.extra ? `, ${money(d.extra / 100)} more than quoted` : ""})`);
    }
    case "staffPin": {
      const pin = String(a.pin ?? "").trim();
      if (!env.OWNER_PIN) refuse("Set the owner PIN first (OWNER_PIN in Cloudflare), so the staff PIN only opens the kitchen view.");
      if (!/^\d{4,8}$/.test(pin)) refuse("The staff PIN is 4 to 8 numbers.");
      if (pin === String(env.OWNER_PIN)) refuse("Choose a staff PIN that's different from the owner PIN.");
      const salt = b64url(crypto.getRandomValues(new Uint8Array(16)));
      await vaultSet(env, "staffPin", { salt, hash: await sha256(salt + ":" + pin), at: new Date().toISOString() });
      return log("Changed the staff PIN (kitchen devices sign in again with the new one)");
    }
    case "request.add": {
      const r = readJob();
      await addRequest(env, { ...r, status: a.status === "new" ? "new" : "confirmed" });
      return log(`Added ${r.kind === "event" ? "a private event" : "catering"} for ${r.name}: ${shortDate(r.event_date)}${r.details.time ? ` at ${timeLabel(toMinutes(r.details.time))}` : ""}, ${r.guests} guests`);
    }
    case "request.edit": {
      const was = await getRequest(env, Number(a.id));
      if (!was) refuse("That request wasn't found.");
      const r = readJob(was);
      const time = (d) => (d.time ? timeLabel(toMinutes(d.time)) : "no set time");
      const changed = [
        r.event_date !== was.event_date && `now ${shortDate(r.event_date)}`,
        r.details.time !== (was.details.time || "") && time(r.details),
        r.guests !== was.guests && `${r.guests} guests`,
        r.total !== was.total && (r.total === null ? "no price" : money(r.total)),
        r.notes !== was.notes && "the notes",
        r.title !== was.title && `“${r.title}”`,
        (r.name !== was.name || r.phone !== was.phone || r.email !== was.email) && "how to reach them",
      ].filter(Boolean);
      if (!changed.length) return log(`Nothing to change on ${was.name}'s ${was.kind === "event" ? "event" : "catering"}`);
      await changeRequest(env, was.id, r);
      return log(`Changed ${r.name}'s ${r.kind === "event" ? "event" : "catering"} (${shortDate(was.event_date)}): ${changed.join(", ")}`);
    }
    case "request.status": {
      const r = await getRequest(env, Number(a.id));
      if (!r) refuse("That request wasn't found.");
      const words = { new: "back to new", confirmed: "confirmed", invoiced: "invoiced", paid: "paid", declined: "declined" };
      if (!words[a.status]) refuse("Unknown request status.");
      await setRequestStatus(env, r.id, a.status);
      // Declined: its unpaid payment links stop working
      let off = 0;
      if (a.status === "declined") {
        for (const l of (await payLinksByRequest(env)).get(r.id) || []) if (l.status === "open") { await setPayLinkFields(env, l.id, { status: "off" }); off++; }
      }
      return log(`Marked ${r.kind === "event" ? "the event inquiry" : "the catering request"} from ${r.name} (${shortDate(r.event_date)}) ${words[a.status]}${off ? ` and turned off its ${off === 1 ? "payment link" : off + " payment links"}` : ""}`);
    }
    case "request.payLink": {
      const r = await getRequest(env, Number(a.id));
      if (!r) refuse("That request wasn't found.");
      if (!cloverReady(env)) refuse("Save the Clover keys first, so the link can take a card.");
      if (r.status === "declined") refuse("That request is marked declined. Mark it back to new first.");
      if (a.kind !== "deposit" && a.kind !== "full") refuse("Choose a deposit or the full amount.");
      const amount = Math.round(Number(a.amount) * 100) / 100;
      if (!(amount >= 1 && amount <= MAX_LINK)) refuse(`Enter an amount from $1 to $${MAX_LINK.toLocaleString("en-US")}.`);
      const l = await makePayLink(env, who, r, { kind: a.kind, amount });
      return log(`Made a payment link for ${linkWords(l)} from ${r.name} (${r.kind === "event" ? "event" : "catering"}, ${shortDate(r.event_date)})`);
    }
    case "request.payLink.email":
    case "request.payLink.off": {
      const l = await getPayLink(env, String(a.link || ""));
      const r = l && (await getRequest(env, l.request_id));
      if (!l || !r) refuse("That payment link wasn't found.");
      if (l.status === "paid") refuse(a.action === "request.payLink.off" ? "That link was already paid. To give the money back, refund it on the Clover device." : "That link was already paid.");
      if (l.status !== "open") refuse("That link is turned off. Make a new one.");
      if (a.action === "request.payLink.off") {
        await setPayLinkFields(env, l.id, { status: "off" });
        return log(`Turned off the payment link for ${linkWords(l)} from ${r.name}`);
      }
      if (!r.email) refuse("This request has no email address. Copy the link and text it instead.");
      try {
        await emailPayLink(env, l, r);
      } catch (err) {
        console.error("Couldn't email a payment link:", err.message);
        refuse(`The email didn't go out (${err.message}). Copy the link and send it yourself.`);
      }
      return log(`Emailed the payment link for ${linkWords(l)} to ${r.name}`);
    }
    default: {
      // The Promos tab: the welcome and thank-you offers, promo emails, codes (promos.js)
      const words = await promoAction(env, who, a, today, refuse);
      if (words === null) refuse("Unknown change.");
      return log(words);
    }
  }
}

/** A special run tonight starts out available, and one taken off leaves nothing sold out behind (ids: those; none: every special) */
async function clearSpecialSoldOut(env, s, today, ids = null) {
  const gone = (id) => (ids ? ids.includes(id) : id === "special" || id.startsWith("special-"));
  await setSetting(env, "soldOutTonight", { date: today, ids: tonightSoldOut(s, today).filter((id) => !gone(id)) });
}

/* ---------- order history ---------- */

const cents = (n) => Math.round(Number(n || 0) * 100);

/**
 * Pickup orders between two dates (by pickup date), newest first, with totals
 * for each day and the whole range. Cancelled orders are listed but not counted.
 * q narrows it to a name, email, phone number or order number.
 */
async function history(env, url, today) {
  let from = url.searchParams.get("from") || addDays(today, -6);
  let to = url.searchParams.get("to") || today;
  if (!isDate(from) || !isDate(to)) refuse("Choose the dates to look at.");
  if (from > to) [from, to] = [to, from];
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > 400) refuse("Look at up to a year at a time.");
  const q = oneLine(clean(url.searchParams.get("q"), 60)).toLowerCase();
  const digits = q.replace(/\D/g, "");
  const { orders, more } = await ordersBetween(env, from, to);
  const matches = (o) => !q
    || o.name.toLowerCase().includes(q)
    || o.email.toLowerCase().includes(q)
    || o.number.toLowerCase() === q || o.number.slice(2) === q
    || (digits.length >= 4 && o.phone.replace(/\D/g, "").includes(digits));
  const list = orders.filter(matches);

  const blank = () => ({ orders: 0, subtotal: 0, discount: 0, tax: 0, tip: 0, total: 0 });
  const add = (t, o) => { t.orders++; t.subtotal += cents(o.subtotal); t.discount += cents(o.discount || 0); t.tax += cents(o.tax); t.tip += cents(o.tip); t.total += cents(o.total); };
  const asDollars = (t) => ({ ...t, subtotal: t.subtotal / 100, discount: t.discount / 100, tax: t.tax / 100, tip: t.tip / 100, total: t.total / 100 });
  const all = blank();
  const byDay = new Map();
  const dishes = new Map();
  let cancelled = 0, test = 0;
  for (const o of list) {
    if (o.status === "cancelled") { cancelled++; continue; }
    if (o.test) test++;
    add(all, o);
    if (!byDay.has(o.pickup_date)) byDay.set(o.pickup_date, { date: o.pickup_date, ...blank() });
    add(byDay.get(o.pickup_date), o);
    for (const l of o.items || []) {
      const d = dishes.get(l.name) || { name: l.name, qty: 0, amount: 0 };
      d.qty += Number(l.qty) || 0;
      d.amount += cents(l.amount);
      dishes.set(l.name, d);
    }
  }
  return {
    from, to, q,
    orders: list.map((o) => ({ ...o, ticket: ticketLines(o) })),
    more,
    days: [...byDay.values()].map(asDollars),
    totals: { ...asDollars(all), cancelled, test },
    // DoorDash delivery: what customers paid for it and what DoorDash cost (deliveries.js)
    delivery: deliveryTally(list.filter((o) => o.status !== "cancelled")),
    dishes: [...dishes.values()].sort((a, b) => b.qty - a.qty || b.amount - a.amount).slice(0, 10).map((d) => ({ ...d, amount: d.amount / 100 })),
  };
}

/* ---------- who changed what ---------- */

const LOG_PAGE = 40, LOG_LOOK = 600; // the lines sent at a time, and looked through for them

/**
 * The activity log, newest first: before (a line's id: the ones older than it), about one kind of
 * thing (changes.js; none: every change, without the sign-ins), by one person, with these words.
 * next: what to send as before for the ones before these (0: that's all); people: who's in it.
 */
async function changesScreen(env, params) {
  const kind = params.get("kind") || "", before = Math.max(0, Math.floor(Number(params.get("before"))) || 0);
  const rows = await logLines(env, { before, who: clean(params.get("who"), 80), q: oneLine(clean(params.get("q"), 60)), limit: LOG_LOOK });
  const wanted = rows.map((r) => ({ ...r, kind: changeKind(r.action) })).filter((r) => (kind ? r.kind === kind : r.kind !== "signin"));
  const list = wanted.slice(0, LOG_PAGE);
  return { list, next: wanted.length > LOG_PAGE ? list.at(-1).id : rows.length === LOG_LOOK ? rows.at(-1).id : 0, people: await logPeople(env) };
}

/* ---------- routes ---------- */

export async function handleKitchen(request, env, origin, path, ctx) {
  if (!env.KITCHEN_PIN || !hasDatabase(env)) return respond(503, { error: "The kitchen app isn't set up yet." }, origin);

  if (path === "/kitchen/login") {
    if (request.method !== "POST") return respond(405, { error: "Method not allowed" }, origin);
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if ((await recentFailedLogins(env, ip, LOCKOUT_MINUTES)) >= MAX_WRONG_PINS) {
      return respond(429, { error: "Too many wrong PINs. Wait 15 minutes and try again." }, origin);
    }
    const body = (await readJson(request, 2000)) || {};
    const name = oneLine(clean(body.name, 30));
    const pin = String(body.pin ?? "").trim();
    const unlock = body.unlock === true;
    // The owner PIN first, so it still opens everything if both PINs were set the same
    const role = isOwnerPin(env, pin) ? "owner" : await isStaffPin(env, pin) ? (env.OWNER_PIN ? "kitchen" : "owner") : "";
    if (!role || (unlock && role !== "owner")) {
      await recordFailedLogin(env, ip);
      return respond(401, { error: unlock ? "That isn't the owner PIN." : "That PIN isn't right." }, origin);
    }
    if (!name) return respond(400, { error: "Enter your name, so changes show who made them." }, origin);
    await clearFailedLogins(env, ip);
    await addLog(env, name, unlock ? "Unlocked the owner settings on the kitchen tablet" : role === "owner" ? "Signed in to the kitchen app (owner)" : "Signed in to the kitchen app (kitchen view)");
    const pass = await makePass(env, name, role, unlock ? UNLOCK_MINUTES : PASS_DAYS * 24 * 60);
    return respond(200, { ...pass, name, role }, origin);
  }

  const user = await checkPass(env, request);
  if (!user) return respond(401, { error: "Please sign in again." }, origin);
  const who = user.who;

  if (path === "/kitchen/state" && request.method === "GET") {
    // While the app is open: ask DoorDash about deliveries on their way, in case a notice didn't come. The
    // app waits a moment for the answer, so it shows now; a slow one finishes after and shows on the next refresh
    const checking = refreshDeliveries(env, nowFor(env));
    if (ctx?.waitUntil) ctx.waitUntil(checking);
    let timer;
    await Promise.race([checking, new Promise((r) => { timer = setTimeout(r, 1500); })]);
    clearTimeout(timer);
    return respond(200, await state(env, user), origin);
  }

  if (path === "/kitchen/clover" && request.method === "GET") {
    if (user.role !== "owner") return respond(403, { error: "Only the owners can see the Clover settings." }, origin);
    const out = { mode: env.PICKUP_MODE === "live" ? "live" : "test", ...(await checkClover(env, DATA.pickup.taxRate)) };
    // What Clover's last payment notice did (pickup-orders.js keeps it): proves the webhook is set up
    out.notice = (await getSettings(env)).cloverNotice || null;
    if (out.notice?.status === 401) {
      out.problems.push("Clover's last payment notice was signed with a different secret than the one saved in Cloudflare. In Clover's Hosted Checkout settings, press Generate for a new signing secret and Save, then save that same secret in Cloudflare as CLOVER_WEBHOOK_SECRET. Paid orders still come in meanwhile: the website finds them in Clover within a minute.");
    }
    return respond(200, out, origin);
  }

  // A test DoorDash or Uber delivery quote (doordash.js, uber.js): the owners only. Books nothing, costs nothing
  if ((path === "/kitchen/doordash/quote" || path === "/kitchen/uber/quote") && request.method === "POST") {
    const uber = path === "/kitchen/uber/quote";
    const by = uber ? "Uber" : "DoorDash";
    if (user.role !== "owner") return respond(403, { error: `Only the owners can try ${by}.` }, origin);
    if (!(uber ? uberReady(env) : doordashReady(env))) return respond(400, { error: `The ${by} keys aren't saved in Cloudflare yet.` }, origin);
    const body = await readJson(request, 2000);
    const address = oneLine(clean(body?.address, 300));
    const phone = usPhone(body?.phone) || usPhone(DATA.info.phone);
    const orderValue = Number(body?.orderValue);
    if (address.length < 8) return respond(400, { error: "Enter the full delivery address: street, city, state and ZIP." }, origin);
    if (!(orderValue > 0 && orderValue <= 1000)) return respond(400, { error: "Enter the order's value, between $1 and $1,000." }, origin);
    const quote = await (uber ? uberTestQuote : deliveryQuote)(env, { address, phone, orderValue }, nowFor(env));
    if (!quote.ok) return respond(400, { error: quote.error }, origin);
    return respond(200, quote, origin);
  }

  // The website menu and Clover's prices (menu.js): the owners only
  if (path === "/kitchen/menu") {
    if (user.role !== "owner") return respond(403, { error: "Only the owners can change the website menu." }, origin);
    if (request.method === "GET") return respond(200, await menuScreen(env), origin);
    if (request.method === "POST") {
      const body = await readJson(request, 4000);
      if (!body || typeof body.action !== "string") return respond(400, { error: "Invalid request." }, origin);
      let done;
      try {
        done = await menuChange(env, who, body, refuse);
      } catch (err) {
        if (err instanceof Refusal) return respond(400, { error: err.message }, origin);
        throw err;
      }
      return respond(200, { ...(await menuScreen(env)), done }, origin);
    }
  }

  if (path === "/kitchen/history" && request.method === "GET") {
    if (user.role !== "owner") return respond(403, { error: "Only the owners can see sales." }, origin);
    try {
      return respond(200, await history(env, new URL(request.url), tehachapiNow(nowFor(env)).date), origin);
    } catch (err) {
      if (err instanceof Refusal) return respond(400, { error: err.message }, origin);
      throw err;
    }
  }

  if (path === "/kitchen/insights" && request.method === "GET") {
    if (user.role !== "owner") return respond(403, { error: "Only the owners can see sales." }, origin);
    return respond(200, await insights(env, nowFor(env)), origin);
  }

  if (path === "/kitchen/sales" && request.method === "GET") {
    if (user.role !== "owner") return respond(403, { error: "Only the owners can see sales." }, origin);
    const url = new URL(request.url);
    const now = nowFor(env);
    const today = tehachapiNow(now).date;
    let from = url.searchParams.get("from") || addDays(today, -6), to = url.searchParams.get("to") || today;
    if (!isDate(from) || !isDate(to)) return respond(400, { error: "Choose the dates to look at." }, origin);
    if (from > to) [from, to] = [to, from];
    try {
      const day = url.searchParams.get("day");
      return respond(200, await salesReport(env, from, to, now, { refresh: url.searchParams.get("refresh") === "1", day: /^[0-6]$/.test(day || "") ? Number(day) : null }), origin);
    } catch (err) {
      if (err instanceof RangeError) return respond(400, { error: err.message }, origin);
      throw err;
    }
  }

  // One dish: the last half year, week by week (dish.js)
  if (path === "/kitchen/dish" && request.method === "GET") {
    if (user.role !== "owner") return respond(403, { error: "Only the owners can see sales." }, origin);
    const dish = await dishPage(env, oneLine(clean(new URL(request.url).searchParams.get("name"), 120)), nowFor(env));
    return dish ? respond(200, dish, origin) : respond(404, { error: "That dish isn't on the menu, and it hasn't sold." }, origin);
  }
  // The specials: how each one sold when it ran (dish.js)
  if (path === "/kitchen/specials" && request.method === "GET") {
    if (user.role !== "owner") return respond(403, { error: "Only the owners can see sales." }, origin);
    return respond(200, await specialsRecord(env, nowFor(env)), origin);
  }
  if (path === "/kitchen/log" && request.method === "GET") {
    if (user.role !== "owner") return respond(403, { error: "Only the owners can see who changed what." }, origin);
    return respond(200, await changesScreen(env, new URL(request.url).searchParams), origin);
  }

  // Reservations: both views (the kitchen answers the phone); the settings are the owners' (reservations.js)
  if (path === "/kitchen/reservations") {
    const now = nowFor(env);
    if (request.method === "GET") return respond(200, await reservationsScreen(env, user.role, new URL(request.url).searchParams.get("date") || "", now), origin);
    if (request.method === "POST") {
      const body = await readJson(request, 4000);
      if (!body || typeof body.action !== "string") return respond(400, { error: "Invalid request." }, origin);
      let done;
      try {
        done = await reservationAction(env, user, body, refuse, now);
      } catch (err) {
        if (err instanceof OverLimit) return respond(409, { error: err.message, over: err.over }, origin);
        if (err instanceof Refusal) return respond(400, { error: err.message }, origin);
        throw err;
      }
      const date = isDate(String(body.show || "")) ? body.show : isDate(String(body.date || "")) ? body.date : "";
      return respond(200, { ...(await reservationsScreen(env, user.role, date, now)), done }, origin);
    }
  }

  // The dining room: both views run it; its settings and layout are the owners' (tables.js)
  if (path === "/kitchen/tables") {
    const now = nowFor(env);
    if (request.method === "GET") {
      const tidying = tidyTickets(env, now);
      if (ctx?.waitUntil) ctx.waitUntil(tidying); else await tidying;
      return respond(200, await tablesScreen(env, user.role, now), origin);
    }
    if (request.method === "POST") {
      const body = await readJson(request, 40000); // an order for a big table, with its notes
      if (!body || typeof body.action !== "string") return respond(400, { error: "Invalid request." }, origin);
      let done;
      try {
        done = await tableAction(env, user, body, refuse, now);
      } catch (err) {
        if (err instanceof OverLimit) return respond(409, { error: err.message }, origin);
        if (err instanceof Refusal) return respond(400, { error: err.message }, origin);
        throw err;
      }
      return respond(200, { ...(await tablesScreen(env, user.role, now)), ...(typeof done === "string" ? { done } : done) }, origin);
    }
  }

  if (path === "/kitchen/tables/menu" && request.method === "GET") return respond(200, await tablesMenu(env, nowFor(env)), origin);

  // The timesheet: anyone clocks in and out with their own PIN; employees and hours are the owners' (timesheet.js)
  if (path === "/kitchen/timesheet") {
    const now = nowFor(env);
    if (request.method === "GET") return respond(200, await clockScreen(env, now), origin);
    if (request.method === "POST") {
      const body = await readJson(request, 1000);
      if (!body) return respond(400, { error: "Invalid request." }, origin);
      let done;
      try {
        done = await punch(env, user, body, refuse, now, request.headers.get("CF-Connecting-IP") || "unknown");
      } catch (err) {
        if (err instanceof Refusal) return respond(400, { error: err.message }, origin);
        throw err;
      }
      return respond(200, { ...(await clockScreen(env, now)), done }, origin);
    }
  }
  if (path === "/kitchen/timesheet/hours" && request.method === "POST") {
    const body = await readJson(request, 1000);
    if (!body) return respond(400, { error: "Invalid request." }, origin);
    try {
      return respond(200, await myHours(env, body, refuse, nowFor(env), request.headers.get("CF-Connecting-IP") || "unknown"), origin);
    } catch (err) {
      if (err instanceof Refusal) return respond(400, { error: err.message }, origin);
      throw err;
    }
  }
  if (path === "/kitchen/employees") {
    if (user.role !== "owner") return respond(403, { error: "Only the owners can see employees and their hours." }, origin);
    const now = nowFor(env);
    if (request.method === "GET") return respond(200, await employeesScreen(env, new URL(request.url).searchParams.get("period") || "", now), origin);
    if (request.method === "POST") {
      const body = await readJson(request, 2000);
      if (!body || typeof body.action !== "string") return respond(400, { error: "Invalid request." }, origin);
      let done;
      try {
        done = await employeeAction(env, user, body, refuse, now);
      } catch (err) {
        if (err instanceof Refusal) return respond(400, { error: err.message }, origin);
        throw err;
      }
      return respond(200, { ...(await employeesScreen(env, String(body.show || body.period || ""), now)), done }, origin);
    }
  }

  // Gift cards (giftcards.js): both views look up, use and sell; owners give, cash out, void and see them all
  if (path === "/kitchen/giftcards") {
    const now = nowFor(env);
    const url = new URL(request.url);
    const view = (o) => ({ date: String(o.date || ""), show: String(o.show || ""), kind: String(o.kind || ""), limit: Number(o.limit) || 0 });
    if (request.method === "GET") return respond(200, await giftCardsScreen(env, user.role, url.searchParams.get("q") || "", now, view(Object.fromEntries(url.searchParams))), origin);
    if (request.method === "POST") {
      const body = await readJson(request, 4000);
      if (!body || typeof body.action !== "string") return respond(400, { error: "Invalid request." }, origin);
      let r;
      try {
        r = await giftCardAction(env, user, body, refuse, now);
      } catch (err) {
        if (err instanceof Refusal) return respond(400, { error: err.message }, origin);
        throw err;
      }
      return respond(200, { ...(await giftCardsScreen(env, user.role, String(body.q || ""), now, view(body.view || {}))), ...r }, origin);
    }
  }

  // Customers, the email list and promo codes: the owners only
  const ownerReads = {
    "/kitchen/customers": (url, today) => customersData(env, url, today),
    "/kitchen/customer": async (url, today) => (await customerData(env, Number(url.searchParams.get("id")), today)) || refuse("That customer wasn't found."),
    "/kitchen/promos": (url, today) => promosData(env, url, today),
  };
  if (ownerReads[path] && request.method === "GET") {
    if (user.role !== "owner") return respond(403, { error: "Only the owners can see customers and promotions." }, origin);
    try {
      return respond(200, await ownerReads[path](new URL(request.url), tehachapiNow(nowFor(env)).date), origin);
    } catch (err) {
      if (err instanceof Refusal) return respond(400, { error: err.message }, origin);
      throw err;
    }
  }

  // Notifications on this phone
  if (path === "/kitchen/push/key" && request.method === "GET") return respond(200, { key: (await vapidKeys(env)).publicKey }, origin);
  if (path.startsWith("/kitchen/push/") && request.method === "POST") {
    const body = (await readJson(request, 4000)) || {};
    if (path === "/kitchen/push/subscribe") {
      const sub = readSubscription(body.subscription, env);
      if (!sub) return respond(400, { error: "This phone's browser can't get notifications from the kitchen app." }, origin);
      await addPushSub(env, sub, who);
      return respond(200, { ok: true }, origin);
    }
    const endpoint = String(body.endpoint || "");
    if (path === "/kitchen/push/unsubscribe") {
      if (endpoint) await removePushSub(env, endpoint);
      return respond(200, { ok: true }, origin);
    }
    if (path === "/kitchen/push/test") {
      const [status] = await notify(env, { title: "Notifications are on", body: `New orders, catering requests and reservations will show up here, ${who}.`, tag: "test" }, endpoint);
      if (!status) return respond(400, { error: "Turn notifications on first." }, origin);
      if (status >= 300) return respond(502, { error: "The phone's notification service didn't take it. Try turning notifications off and on again." }, origin);
      return respond(200, { ok: true }, origin);
    }
  }

  if (path === "/kitchen/action" && request.method === "POST") {
    const body = await readJson(request, 12000);
    if (!body || typeof body.action !== "string") return respond(400, { error: "Invalid request." }, origin);
    let done = "";
    try {
      done = (await apply(env, user, body, tehachapiNow(nowFor(env)).date)) || "";
    } catch (err) {
      if (err instanceof NotAllowed) return respond(403, { error: err.message }, origin);
      if (err instanceof Refusal) return respond(400, { error: err.message }, origin);
      throw err;
    }
    return respond(200, { ...(await state(env, user)), done }, origin);
  }
  return respond(404, { error: "Not found" }, origin);
}
