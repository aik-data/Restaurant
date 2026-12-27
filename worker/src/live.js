/*
 * What the kitchen app controls, as the website sees it (GET /status).
 * Day-only settings (pause, busy mode, tonight's soup) count only on the day they
 * were set, so they reset themselves the next morning. Tonight's specials run through
 * the last day the owners gave each (tonight only, unless they chose a later day);
 * the website isn't told that day.
 * Tonight's soup is the pickup page's (on the soup of the day and the soup side),
 * picked in the kitchen app from the soups saved there (soupsFrom()).
 * Each of tonight's specials is priced by its Clover item, like a dish (or by the price
 * typed for it, for an item priced at the register), and can come with a house
 * salad or soup and have add-ons. The specials saved to pick from are specials.js's.
 * The limited menu, on the days the owners have it on, narrows the pickup page to
 * the dishes on it.
 * What's in stock (set in the kitchen app's Menu tab):
 *   soldOutTonight  dishes sold out for the rest of tonight, marked by the
 *                   kitchen or the owners: marked sold out on the pickup page (the
 *                   menu page shows them as usual), back by themselves the next morning
 *   outOfStock      dishes the owners marked out of stock: off the menu and
 *                   pickup pages until they set them back to available
 * Past closures and catering blackout dates drop off on their own.
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { tehachapiNow } from "../../site/src/lib/pickup.js";
import { reservationSettings } from "../../site/src/lib/reservations.js";
import { limitedFrom, menuOverlay } from "./menu.js";
import { specialId, specialPrice, tonightSpecials } from "./specials.js";
import { cloverItem, getSettings, slotCounts } from "./store.js";
import { courierFor, deliveryMode, deliveryOn } from "./delivery-settings.js";

/** The home page notice: the kitchen app's once it has set one, else menu-data.js's */
function noticeFrom(settings, today) {
  const n = "notice" in settings ? settings.notice : DATA.notice;
  if (!n || !n.text || (n.until && n.until < today)) return null;
  return { text: n.text, href: n.href || "", until: n.until || "" };
}

/** The dishes sold out tonight: always back the next morning */
export function tonightSoldOut(settings, today) {
  const so = settings.soldOutTonight;
  return so && so.date === today && Array.isArray(so.ids) ? so.ids : [];
}

/** The dishes the owners marked out of stock: off the website until they're back */
export function outOfStock(settings) {
  const o = settings.outOfStock;
  return o && Array.isArray(o.ids) ? o.ids : [];
}

/**
 * The soups the kitchen has made (newest first, so a repeat is a tap away) and
 * tonight's: { list: ["Minestrone", ...], tonight: "Minestrone" | "" }
 */
export function soupsFrom(settings, today) {
  const s = settings.soups || {};
  return { list: Array.isArray(s.list) ? s.list.map(String) : [], tonight: s.today?.date === today ? String(s.today.name || "") : "" };
}

/** The thank-you offer after a first order (promos.js), as the owners set it in the kitchen app */
export const THANKS_DEFAULT = { on: true, amount: 5, min: 30, days: 14, hours: 24 };
export const thanksOffer = (settings) => ({ ...THANKS_DEFAULT, ...(settings.thanksOffer || {}) });

/** The welcome code for joining the email list (promos.js): $5 off a first online order of $30 or more, good for 30 days */
export const WELCOME_DEFAULT = { on: true, amount: 5, min: 30, days: 30 };
export const welcomeOffer = (settings) => ({ ...WELCOME_DEFAULT, ...(settings.welcomeOffer || {}) });

/**
 * One of tonight's specials as the website sees it: { id, name, desc, price, sides, addOns }.
 * id: "special-..." (the pickup page's, and for sold out tonight).
 * price: its Clover item's, or the price typed in the kitchen app when that item's price
 * is set at the register (a generic "Special"; specials.js), or null (none: it can't be
 * ordered online), as for a dish.
 * sides: comes with a house salad or soup; addOns: the add-ons it can have (ids).
 */
async function specialFor(env, sp) {
  const c = sp.ref ? await cloverItem(env, sp.ref) : null;
  const price = specialPrice(c, sp.price);
  return { id: specialId(sp), name: sp.name, desc: sp.desc || "", price, sides: !!sp.sides, addOns: Array.isArray(sp.addOns) ? sp.addOns.map(String) : [] };
}

/** The welcome code as the website's sign-up forms describe it: { amount, min, days }, or null when it's off */
export function welcomeFor(settings) {
  const w = welcomeOffer(settings);
  return w.on ? { amount: w.amount, min: w.min, days: w.days } : null;
}

/** s: the settings, when they've just been read */
export async function liveStatus(env, now = new Date(), s = null) {
  const today = tehachapiNow(now).date;
  s ||= await getSettings(env);
  const forToday = (v) => v && v.date === today;
  return {
    date: today,
    soldOut: tonightSoldOut(s, today),
    outOfStock: outOfStock(s),
    paused: !!forToday(s.paused),
    busyMinutes: forToday(s.busy) ? s.busy.minutes : 0,
    // Tonight's specials (several can run in one night), in the order the owners put them on
    specials: await Promise.all(tonightSpecials(s, today).map((sp) => specialFor(env, sp))),
    soup: soupsFrom(s, today).tonight,
    closures: (s.closures || []).filter((c) => (c.end || c.start) >= today).sort((a, b) => a.start.localeCompare(b.start)),
    // When online orders are taken (days, first pickup, last order), once the owners set it in the
    // Hours tab; lib/pickup.js pickupHours falls back to menu-data.js
    pickupHours: s.pickupHours || null,
    blackout: (s.blackout || []).filter((d) => d >= today).sort(),
    notice: noticeFrom(s, today),
    slotLimit: s.slotLimit || 0,
    counts: await slotCounts(env, today, now),
    pickupMode: env.PICKUP_MODE === "live" ? "live" : "test",
    // The sandbox takes pickup orders at any hour, for testing (lib/pickup.js; never set on the live site)
    anyTime: env.PICKUP_ANY_TIME === "on" && env.PICKUP_MODE !== "live",
    // Delivery is offered on the pickup page (deliveries.js, delivery-settings.js): the owners turned it
    // on (booked by hand, or automatically where DoorDash's or Uber's keys are saved), and who brings it
    delivery: deliveryOn(env, s),
    deliveryBy: courierFor(deliveryMode(env, s)),
    // Online reservations are on (the owners turn them on in the kitchen app; reservations.js)
    reservations: reservationSettings(s.reservations).on,
    // The welcome code for joining the email list, for the sign-up forms to mention (null: turned off)
    welcome: welcomeFor(s),
    // The limited menu is on: the pickup page has only the dishes on it (and tonight's specials;
    // the owners switch it in the kitchen app's Menu tab, menu.js)
    limited: !!limitedFrom(s, today)?.on,
    // Clover's prices and the owners' menu changes, laid over menu-data.js by lib/menu-live.js (menu.js)
    menu: await menuOverlay(env, s),
  };
}
