/*
 * What the kitchen app controls, as the website sees it (GET /status).
 * Day-only settings (pause, busy mode, tonight's special) count only on the
 * day they were set, so they reset themselves the next morning.
 * Sold-out dishes stay sold out until someone turns them back on, unless the
 * owners choose "bring sold-out dishes back each morning" (soldOutDaily).
 * Kitchen staff can only mark a dish "sold out tonight", which always comes
 * back the next morning (soldOutTonight).
 * Past closures and catering blackout dates drop off on their own.
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { tehachapiNow } from "../../site/src/lib/pickup.js";
import { getSettings, slotCounts } from "./store.js";

/** The home page notice: the kitchen app's once it has set one, else menu-data.js's */
function noticeFrom(settings, today) {
  const n = "notice" in settings ? settings.notice : DATA.notice;
  if (!n || !n.text || (n.until && n.until < today)) return null;
  return { text: n.text, href: n.href || "", until: n.until || "" };
}

/** The dishes the owners marked sold out: the saved list, or only today's when they come back each morning */
export function ownerSoldOut(settings, today) {
  const so = settings.soldOut;
  if (!so || !Array.isArray(so.ids)) return [];
  return settings.soldOutDaily && so.date !== today ? [] : so.ids;
}

/** The dishes the kitchen marked "sold out tonight": always back the next morning */
export function tonightSoldOut(settings, today) {
  const so = settings.soldOutTonight;
  return so && so.date === today && Array.isArray(so.ids) ? so.ids : [];
}

/** Every dish sold out right now */
export function currentSoldOut(settings, today) {
  return [...new Set([...ownerSoldOut(settings, today), ...tonightSoldOut(settings, today)])];
}

/** The thank-you offer after a first order (promos.js), as the owners set it in the kitchen app */
export const THANKS_DEFAULT = { on: true, amount: 5, min: 30, days: 14, hours: 24 };
export const thanksOffer = (settings) => ({ ...THANKS_DEFAULT, ...(settings.thanksOffer || {}) });

function thanksFor(s) {
  const o = thanksOffer(s);
  return o.on ? { amount: o.amount, min: o.min, days: o.days, hours: o.hours } : null;
}

export async function liveStatus(env, now = new Date()) {
  const today = tehachapiNow(now).date;
  const s = await getSettings(env);
  const forToday = (v) => v && v.date === today;
  return {
    date: today,
    soldOut: currentSoldOut(s, today),
    soldOutDaily: !!s.soldOutDaily,
    paused: !!forToday(s.paused),
    busyMinutes: forToday(s.busy) ? s.busy.minutes : 0,
    special: forToday(s.special) ? { name: s.special.name, desc: s.special.desc || "", price: s.special.price } : null,
    closures: (s.closures || []).filter((c) => (c.end || c.start) >= today).sort((a, b) => a.start.localeCompare(b.start)),
    blackout: (s.blackout || []).filter((d) => d >= today).sort(),
    notice: noticeFrom(s, today),
    slotLimit: s.slotLimit || 0,
    counts: await slotCounts(env, today),
    pickupMode: env.PICKUP_MODE === "live" ? "live" : "test",
    // The thank-you offer after a first order, so checkout can mention it
    thanks: thanksFor(s),
  };
}
