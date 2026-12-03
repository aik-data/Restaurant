/*
 * What the kitchen app controls, as the website sees it (GET /status).
 * Day-only settings (pause, busy mode, tonight's special) count only on the
 * day they were set, so they reset themselves the next morning.
 * Sold-out dishes stay sold out until someone turns them back on, unless the
 * owners choose "bring sold-out dishes back each morning" (soldOutDaily).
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

/** The dishes sold out right now: the saved list, or only today's when they come back each morning */
export function currentSoldOut(settings, today) {
  const so = settings.soldOut;
  if (!so || !Array.isArray(so.ids)) return [];
  return settings.soldOutDaily && so.date !== today ? [] : so.ids;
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
  };
}
