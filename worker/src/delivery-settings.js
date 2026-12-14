/*
 * How delivery works, from the owners' settings (kitchen app → Settings → Delivery by DoorDash).
 * ------------------------------------------------------------
 *   mode "manual": staff book each delivery themselves on DoorDash's website (Drive On-Demand,
 *     which needs no API approval). The customer's price comes from the owners' fees by
 *     distance: straight-line miles from the restaurant, the way DoorDash's booking page
 *     measures them. Addresses past the last fee aren't delivered to.
 *   mode "api": booked automatically through DoorDash Drive's API (doordash.js, deliveries.js),
 *     only where its keys are saved (the sandbox for now). Its price is DoorDash's quote.
 *   mode "uber": booked automatically through Uber Direct's API (uber.js, deliveries.js), only
 *     where its keys are saved. Its price is Uber's quote.
 * settings.delivery: { on, mode, fees: [{ upTo (miles), fee (dollars) }], link (DoorDash's booking
 *   page), at, who }. A delivery order keeps how it was booked (delivery.manual), so changing
 *   the mode later doesn't change orders already placed.
 */
import { doordashReady } from "./doordash.js";
import { uberReady } from "./uber.js";

/** The restaurant, 209 S Green St, Tehachapi: where distances are measured from */
export const RESTAURANT = { lat: 35.1309, lon: -118.4497 };
/** Until the owners set their own: what DoorDash charged for Tehachapi deliveries, rounded up a little */
export const DEFAULT_FEES = [{ upTo: 3, fee: 8 }, { upTo: 5, fee: 10 }, { upTo: 7.5, fee: 12 }];
/** DoorDash's page for booking a delivery by hand (the owners can save their store's own link) */
export const DOORDASH_BOOKING = "https://www.doordash.com/merchant/orders#request-delivery";
/** A Dasher gets to the restaurant about this long after it's booked, so staff book this far ahead */
export const BOOK_AHEAD_MIN = 25;
/** Delivered about this long after the food's ready, when how far isn't known */
export const DRIVE_MIN = 20;
/** The driver parks, takes the bag, and walks it to the door: about this many minutes in all */
export const HANDOFF_MIN = 7;
/** Minutes of driving per mile in a straight line: the roads wind (about 1.35 miles of road), at about 35 mph */
export const MIN_PER_MILE = 2.3;
/** The customer is told a window this long, from the estimate rounded down to 5 minutes */
export const WINDOW_MIN = 15;

/**
 * When a delivery should get there (ISO): the food's ready (readyAt, a Date), then the handoff and
 * the drive for the distance in a straight line (miles; unknown: DRIVE_MIN in all). The couriers'
 * own guesses before a driver takes it run long (Uber said 11:52 for one its tracking page put
 * at 11:27), so this is ours; once a driver has it, theirs replaces it (deliveries.js).
 */
export function dropoffEstimate(readyAt, miles) {
  const m = Number(miles);
  const minutes = miles != null && Number.isFinite(m) && m >= 0 ? HANDOFF_MIN + Math.max(5, Math.round(m * MIN_PER_MILE)) : DRIVE_MIN;
  const at = new Date(readyAt.getTime() + minutes * 60e3);
  at.setUTCSeconds(0, 0);
  return at.toISOString();
}

/** The ways deliveries can be booked */
export const MODES = ["manual", "api", "uber"];

/** This way of booking can be used here: by hand always, DoorDash's or Uber's API with its keys */
export const modeReady = (env, mode) => mode === "manual" || (mode === "api" && doordashReady(env)) || (mode === "uber" && uberReady(env));

/**
 * "manual", "api" (DoorDash) or "uber". Before the owners choose: the API where its keys are saved, otherwise by
 * hand. (Delivery turned on before there was a choice was the API: it stays that, and is off
 * without the keys rather than quietly becoming by hand.)
 */
export function deliveryMode(env, settings) {
  const m = settings?.delivery?.mode;
  if (MODES.includes(m)) return m;
  return doordashReady(env) || settings?.delivery?.on === true ? "api" : "manual";
}

/** Delivery is offered on the pickup page: the owners turned it on, and it can be booked the way they chose */
export const deliveryOn = (env, settings) => settings?.delivery?.on === true && modeReady(env, deliveryMode(env, settings));

/** Who brings deliveries booked this way: "Uber", or "DoorDash" (by hand, or its API) */
export const courierFor = (mode) => (mode === "uber" ? "Uber" : "DoorDash");

/** The owners' fees by distance, nearest first */
export function deliveryFees(settings) {
  const f = settings?.delivery?.fees;
  return Array.isArray(f) && f.length ? f : DEFAULT_FEES;
}

/** The farthest it delivers, in miles */
export const deliveryReach = (fees) => fees[fees.length - 1].upTo;

/** The fee for an address this many miles away, or null when it's too far */
export function feeFor(fees, miles) {
  for (const r of fees) if (miles <= r.upTo + 1e-9) return r.fee;
  return null;
}

/** DoorDash's booking page, the owners' own if they saved it */
export const bookingLink = (settings) => settings?.delivery?.link || DOORDASH_BOOKING;

/** Straight-line miles between two points */
export function milesBetween(a, b) {
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "2.7 mi" (to a tenth) */
export const milesText = (m) => `${(Math.round(m * 10) / 10).toFixed(1).replace(/\.0$/, "")} mi`;

/**
 * The owners' fees as the app sends them ([{ upTo, fee }]), checked: 1 to 5 distances, each
 * farther than the last, up to 25 miles, fees $0 to $50. refuse(message) throws.
 */
export function readFees(list, refuse) {
  if (!Array.isArray(list) || list.length < 1 || list.length > 5) refuse("Set 1 to 5 delivery distances.");
  const out = [];
  for (const r of list) {
    const upTo = Math.round(Number(r?.upTo) * 10) / 10;
    const fee = Math.round(Number(r?.fee) * 100) / 100;
    if (!(upTo >= 0.5 && upTo <= 25)) refuse("Each distance is 0.5 to 25 miles.");
    if (!(fee >= 0 && fee <= 50)) refuse("Each delivery fee is $0 to $50.");
    if (out.length && upTo <= out[out.length - 1].upTo) refuse("Each distance should be farther than the one before it.");
    out.push({ upTo, fee });
  }
  return out;
}

/** The owners' DoorDash booking link, checked: a doordash.com page, or "" for the usual one */
export function readBookingLink(text, refuse) {
  const s = String(text || "").trim();
  if (!s) return "";
  let u;
  try { u = new URL(s); } catch { refuse("Paste the whole link to DoorDash's booking page (starting https://)."); }
  if (u.protocol !== "https:" || !/(^|\.)doordash\.com$/i.test(u.hostname)) refuse("That isn't a DoorDash link. Paste the address of DoorDash's booking page.");
  return u.toString().slice(0, 300);
}
