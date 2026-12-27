/*
 * Online pickup orders: the pickup menu, which pickup times can be chosen,
 * and the totals. Shared by the website (pickup page, kitchen app, open/closed
 * line) and the email Worker, which checks every order again with this same
 * code, so the page and the server always agree.
 *
 * "live" is what the kitchen app controls, as the Worker's /status returns it:
 *   { date, soldOut: [ids], outOfStock: [ids], paused, busyMinutes, closures: [...], specials: [...],
 *     slotLimit, counts: { "17:15": 2 }, blackout: [dates], notice }
 *   menu: the owners' changes and Clover's prices (lib/menu-live.js)
 * Plain JavaScript (no TypeScript) because the Worker imports it too.
 */
import { slug, withMenu } from "./menu-live.js";

export { slug };

const TIME_ZONE = "America/Los_Angeles";

export const toMinutes = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
};
export const toHHMM = (min) => String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
/** 1095 -> "6:15 PM" */
export function timeLabel(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return (h % 12 || 12) + ":" + String(m).padStart(2, "0") + " " + (h < 12 ? "AM" : "PM");
}

const clock = new Intl.DateTimeFormat("en-US", { // made once: making one is slow
  timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23",
});
/** The date, weekday (0 = Sunday) and minutes past midnight in Tehachapi */
export function tehachapiNow(now = new Date()) {
  const parts = {};
  clock.formatToParts(now).forEach((p) => { parts[p.type] = p.value; });
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday),
    minutes: parseInt(parts.hour, 10) * 60 + parseInt(parts.minute, 10),
  };
}

/** "2026-12-24" + n days, as YYYY-MM-DD */
export function addDays(ymd, n) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const weekdayOf = (ymd) => new Date(ymd + "T12:00:00Z").getUTCDay();

/**
 * Opening hours on one date, or null when closed: a holiday closure or special
 * hours from the kitchen app first, then the extra closed dates in menu-data.js,
 * then the regular schedule.
 */
export function hoursOn(ymd, schedule, live) {
  const closure = (live?.closures || []).find((c) => c.start <= ymd && ymd <= (c.end || c.start));
  if (closure) return closure.type === "hours" ? { open: closure.open, close: closure.close, note: closure.note || "" } : null;
  if ((schedule.closed || []).includes(ymd)) return null;
  return schedule.days.includes(weekdayOf(ymd)) ? { open: schedule.open, close: schedule.close } : null;
}

/**
 * The schedule with the kitchen app's closures folded in, for the "Open now"
 * line (lib/status.ts): closed dates, plus special hours by date.
 */
export function liveSchedule(schedule, live) {
  const closed = [...(schedule.closed || [])];
  const hours = {};
  for (const c of live?.closures || []) {
    for (let d = c.start, i = 0; d <= (c.end || c.start) && i < 120; d = addDays(d, 1), i++) {
      if (c.type === "hours") hours[d] = { open: c.open, close: c.close };
      else closed.push(d);
    }
  }
  return { ...schedule, closed, hours };
}

/** The next date (after today) the restaurant opens, with its hours */
export function nextOpenDay(today, schedule, live) {
  for (let i = 1; i <= 60; i++) {
    const d = addDays(today, i);
    const h = hoursOn(d, schedule, live);
    if (h) return { date: d, ...h, inDays: i };
  }
  return null;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * When online orders are taken: { days: [2, 3, 4, 5, 6], start: "16:30", until: "19:30" }.
 * The owners' choice in the kitchen app's Hours tab (live.pickupHours) once they've made
 * one, else menu-data.js (pickup.hours). days: weekdays (0 = Sunday), only ones the
 * restaurant is open; start: the first pickup; until: the last order (the last pickups
 * are the prep time after it).
 */
export function pickupHours(data, live) {
  const cfg = data.pickup, schedule = data.info.schedule;
  const d = cfg.hours || {};
  const fallback = {
    days: (d.days || schedule.days).filter((n) => schedule.days.includes(n)),
    start: HHMM.test(d.start || "") ? d.start : schedule.open,
    until: HHMM.test(d.until || "") ? d.until : toHHMM(toMinutes(schedule.close) - 2 * cfg.leadMinutes),
  };
  const o = live?.pickupHours;
  if (!o || !Array.isArray(o.days) || !HHMM.test(o.start || "") || !HHMM.test(o.until || "")) return fallback;
  const days = [...new Set(o.days.map(Number))].filter((n) => schedule.days.includes(n)).sort((a, b) => a - b);
  return days.length ? { days, start: o.start, until: o.until } : fallback;
}

/** The kitchen app's special hours on a date ({ open, close }), or null */
const specialHoursOn = (ymd, live) => {
  const c = (live?.closures || []).find((x) => x.start <= ymd && ymd <= (x.end || x.start));
  return c && c.type === "hours" ? c : null;
};

/**
 * Online pickup on one date, in minutes after midnight: { open: first pickup, last: last
 * pickup }, or null when there's none (the restaurant is closed, or it isn't a pickup day).
 * A day with special hours follows them: pickups from opening, ending as long before
 * closing as on a regular night.
 */
export function pickupWindow(data, live, ymd) {
  const hours = hoursOn(ymd, data.info.schedule, live);
  if (!hours) return null;
  const ph = pickupHours(data, live);
  const lastRegular = toMinutes(ph.until) + data.pickup.leadMinutes;
  if (specialHoursOn(ymd, live)) {
    const gap = Math.max(0, toMinutes(data.info.schedule.close) - lastRegular);
    return { open: toMinutes(hours.open), last: toMinutes(hours.close) - gap };
  }
  if (!ph.days.includes(weekdayOf(ymd))) return null;
  return { open: toMinutes(ph.start), last: lastRegular };
}

/**
 * The sandbox takes orders at any hour, so it can be tried out whenever (live.anyTime, from
 * PICKUP_ANY_TIME in the sandbox's wrangler.toml; never on the live site): pickup every day,
 * from now until 11:45 PM, whatever the hours, closed days and special hours say.
 */
const ANY_TIME = { open: 0, last: 23 * 60 + 45 };
const windowNow = (data, live, ymd) => (live?.anyTime ? ANY_TIME : pickupWindow(data, live || {}, ymd));

/** The next date (after today) with online pickup: { date, open (minutes), last, inDays } */
export function nextPickupDay(today, data, live) {
  for (let i = 1; i <= 60; i++) {
    const d = addDays(today, i);
    const w = pickupWindow(data, live, d);
    if (w) return { date: d, ...w, inDays: i };
  }
  return null;
}

const dayName = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });
const dayAndDate = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
/**
 * When online ordering opens again after today. Orders are taken all day on a pickup day,
 * so it opens at midnight (12:00 AM) on the next one, for pickup from its first pickup time.
 * Returns null when there's none, else { tonight: true when that's tomorrow (it opens at
 * midnight tonight), day: "Wednesday", or "Friday, January 1" a week or more away, first: "4:30 PM" }
 */
export function reopening(today, data, live) {
  const n = nextPickupDay(today, data, live || {});
  if (!n) return null;
  return { tonight: n.inDays === 1, day: (n.inDays < 7 ? dayName : dayAndDate).format(new Date(n.date + "T12:00:00Z")), first: timeLabel(n.open) };
}

/** A dish that can be sold online: it has one price, and isn't alcohol */
const orderable = (it) => typeof it.price === "number" && !it.alcohol;

/**
 * The dishes that can be ordered for pickup, by menu section: everything with
 * a price except alcohol, unless the owners keep it off the pickup page or
 * it's out of stock (sold-out-tonight dishes stay listed, marked). While the
 * owners have the limited menu on (live.limited), only the dishes on it.
 * Tonight's specials from the kitchen app come first (those with a price),
 * each with its own id ("special-...").
 * A dish served with a side has `sides` (pick one: house salad or soup, and
 * a side to trade up to, priced in `sidePrices`: { "Caesar salad": 4 }), and
 * `addOns` lists the extras it can have ({ id: "chicken", name, price }).
 * A dish the kitchen can make gluten-free has `gf`, and `glutenFree` (what it
 * costs more that way, Clover's) once that can be ordered online.
 * `dressings` are the salad dressings to choose from: always, for a salad that
 * comes with a choice; for an entrée, only with the side in `dressingWith`
 * (the house salad). needsDressing() says whether a line needs one.
 * Tonight's soup (live.soup, set in the kitchen app) is `soup` on the soup of
 * the day dish (its description starts "Tonight: Minestrone.") and on every dish
 * with a soup side; the menu page never shows it.
 * A dish served with a side also has `included` (what it comes with at no
 * charge: garlic bread), and its section a `note` ("Comes with garlic bread and
 * a house salad or soup"); tonight's specials too, when they all come with a side.
 * Prices, add-ons and wording come from live.menu when there is one (Clover's
 * prices, the owners' changes), laid over menu-data.js by withMenu().
 * dineIn: for the servers' order pad (lib/pad.js) in place of the pickup page: every dish on either page,
 * wine by its sizes (sizes: [{ label, price }]) and the rest of the bar too, whatever the limited menu says.
 */
export function pickupMenu(data, live, { dineIn = false } = {}) {
  data = withMenu(data, live?.menu || null, dineIn ? undefined : "pickup");
  const soldOut = new Set(live?.soldOut || []);
  const out = new Set(live?.outOfStock || []);
  // The limited menu (on in the kitchen app): only the dishes the owners put on it
  const limited = !!live?.limited && !dineIn;
  const sells = dineIn ? (it) => typeof it.price === "number" || it.prices?.length > 0 : orderable;
  const served = data.pickup?.servedWith;
  // The sides, with each one to trade up to after the side it takes the place of (a Caesar for the house salad)
  const ups = data.upgrades || [];
  const withSides = (item) => {
    item.sides = (served?.sides || []).flatMap((x) => [x, ...ups.filter((u) => u.instead === x).map((u) => u.name)]);
    // What it comes with too, at no charge (garlic bread)
    if (served?.included?.length) item.included = [...served.included];
    const priced = ups.filter((u) => item.sides.includes(u.name));
    if (priced.length) item.sidePrices = Object.fromEntries(priced.map((u) => [u.name, u.price]));
  };
  // The house salad an entrée comes with comes with a dressing, chosen with it
  const dr = data.dressings;
  const sideDressing = (item) => {
    if (!item.dressings && dr?.names.length && item.sides?.includes(dr.side)) Object.assign(item, { dressings: [...dr.names], dressingWith: dr.side });
  };
  // What making a dish gluten-free costs (Clover's), or null when it isn't offered online yet
  const gfPrice = typeof data.glutenFree?.price === "number" ? data.glutenFree.price : null;
  // Tonight's soup, on the soup of the day and with the soup side
  const soup = typeof live?.soup === "string" ? live.soup.trim() : "";
  const withSoup = (item) => {
    if (!soup) return;
    if (isSoupDish(item.name)) Object.assign(item, { soup, desc: [`Tonight: ${soup}.`, item.desc].filter(Boolean).join(" ") });
    else if (item.sides?.some(isSoupSide)) item.soup = soup;
  };
  // Under the heading of a section served with a side: "Comes with garlic bread and a house salad or soup"
  const comesWith = comesWithText(data);
  const sections = data.menu
    .map((s) => {
      const servedWithSide = !!served && (served.sections || []).includes(s.id);
      return {
        id: s.id,
        title: s.title,
        ...(servedWithSide && served.sides?.length && comesWith ? { note: `Comes with ${comesWith}` } : {}),
        items: s.items
          .filter((it) => sells(it) && !out.has(it.id || slug(it.name)) && (!limited || it.limited))
          .map((it) => {
            const id = it.id || slug(it.name);
            const item = { id, name: it.name, desc: it.desc || "", price: it.price, veg: !!it.veg, soldOut: soldOut.has(id) };
            // Can be made gluten-free: marked, and orderable that way once the option has a price
            if (it.gf) {
              item.gf = true;
              if (gfPrice != null) item.glutenFree = gfPrice;
            }
            if (dineIn && it.prices?.length) item.sizes = it.prices.map((z) => ({ ...z }));
            if (it.dressings?.length) item.dressings = [...it.dressings];
            if (servedWithSide && served.sides?.length) withSides(item);
            sideDressing(item);
            withSoup(item);
            if (it.addOns?.length) item.addOns = it.addOns.map((a) => ({ id: a.id, name: a.name, price: a.price }));
            return item;
          }),
      };
    })
    .filter((s) => s.items.length);
  // Each special can come with a side and have add-ons, as the owners set it
  const specials = (Array.isArray(live?.specials) ? live.specials : live?.special ? [{ id: "special", ...live.special }] : [])
    .filter((sp) => sp && sp.name && typeof sp.price === "number")
    .map((sp) => {
      const id = String(sp.id || "special-" + slug(sp.name));
      const item = { id, name: sp.name, desc: sp.desc || "", price: sp.price, veg: false, soldOut: soldOut.has(id), special: true };
      if (sp.sides && served?.sides?.length) withSides(item);
      sideDressing(item);
      withSoup(item);
      const extras = data.addOns.filter((a) => (sp.addOns || []).includes(a.id));
      if (extras.length) item.addOns = extras;
      return item;
    });
  if (specials.length) {
    const special = { id: "special", title: specials.length > 1 ? "Tonight's specials" : "Tonight's special", items: specials };
    // Every special tonight comes with a side: said once, as for the entrées
    if (comesWith && specials.every((it) => it.sides?.length)) special.note = `Comes with ${comesWith}`;
    sections.unshift(special);
  }
  return sections;
}

/**
 * Every dish on the menu page or the pickup page (or both), by section, for
 * the kitchen app's Menu tab: where it shows, and whether it's in stock.
 *   { id, name, price (null: none online), veg, menu: on the menu page,
 *     pickup: on the pickup page, stock: "in" | "tonight" (sold out tonight) | "out" (out of stock) }
 * Out-of-stock dishes are listed with where they'd show, so they can be put back.
 */
export function stockList(data, live) {
  const overlay = live?.menu || null;
  const ids = (d, keep = () => true) => new Set(d.menu.flatMap((s) => s.items.filter(keep).map((it) => it.id)));
  const onMenu = ids(withMenu(data, overlay, "menu"));
  const onPickup = ids(withMenu(data, overlay, "pickup"), orderable);
  const tonight = new Set(live?.soldOut || []);
  const out = new Set(live?.outOfStock || []);
  return withMenu(data, overlay)
    .menu.map((s) => ({
      id: s.id,
      title: s.title,
      items: s.items
        .filter((it) => onMenu.has(it.id) || onPickup.has(it.id))
        .map((it) => ({
          id: it.id,
          name: it.name,
          price: typeof it.price === "number" ? it.price : null,
          veg: !!it.veg,
          menu: onMenu.has(it.id),
          pickup: onPickup.has(it.id),
          stock: out.has(it.id) ? "out" : tonight.has(it.id) ? "tonight" : "in",
        })),
    }))
    .filter((s) => s.items.length);
}

/** "house salad or soup", "a, b or c" */
const orList = (xs) => (xs.length > 1 ? xs.slice(0, -1).join(", ") + " or " + xs[xs.length - 1] : xs[0] || "");

/** Does this dish, with this side, need a salad dressing chosen? (a salad that comes with a choice, or an entrée with its house salad) */
export function needsDressing(it, side) {
  return !!it?.dressings?.length && (!it.dressingWith || side === it.dressingWith);
}

/**
 * One way of ordering a dish, as a cart key: "chicken-marsala", or with a
 * side and extras "chicken-marsala~Soup~chicken,shrimp", and a dressing
 * "chicken-marsala~House salad~~Ranch" or "house-salad~~~Ranch", made
 * gluten-free "chicken-marsala~Soup~~~gf". Two of the same dish the same way
 * are one line; the same dish another way is its own line.
 */
export function lineKey(id, side, addOns, dressing, gf = false) {
  const extras = [...new Set(addOns || [])].sort();
  if (!side && !extras.length && !dressing && !gf) return id;
  return `${id}~${side || ""}~${extras.join(",")}` + (dressing || gf ? `~${dressing || ""}` : "") + (gf ? "~gf" : "");
}
/** A cart key back to { id, side, addOns, dressing, gf } */
export function parseLineKey(key) {
  const [id, side = "", extras = "", dressing = "", gf = ""] = String(key).split("~");
  return { id, side, addOns: extras ? extras.split(",") : [], dressing, gf: gf === "gf" };
}

/** The soup of the day as a dish: "Soup Of The Day", "Soup du jour", or just a size of soup ("Small Soup", "Cup of soup") */
export const isSoupDish = (name) => /\bsoup (of the day|du jour)\b|^((small|large|cup|bowl)( of)? )?soup$/i.test(String(name || "").trim());
/** The soup side an entrée can come with ("Soup") */
export const isSoupSide = (side) => /^soup$/i.test(String(side || "").trim());

/** The side as the kitchen and the order say it: "Soup (Minestrone)" (tonight's), "Caesar salad (upgrade)" (one that costs more) */
export const sideText = (line) => {
  if (!line?.side) return "";
  if (line.soup && isSoupSide(line.side)) return `${line.side} (${line.soup})`;
  return line.side + (line.sidePrice > 0 ? " (upgrade)" : "");
};
/** The sides to choose from, in words: "house salad, Caesar salad or soup" (the ones that cost more as they're written) */
export const sidesWords = (it) => orList((it.sides || []).map((x) => (it.sidePrices?.[x] != null ? x : x.toLowerCase())));

/** "a, b and c" */
const andList = (xs) => (xs.length > 1 ? xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1] : xs[0] || "");

/**
 * What a dish served with a side comes with, in words: "garlic bread and a house salad or soup"
 * (pickup.servedWith: what's included, then the sides to choose from). "" when nothing is.
 */
export function comesWithText(data) {
  const served = data.pickup?.servedWith;
  if (!served?.sides?.length) return "";
  return andList([...(served.included || []).map((x) => x.toLowerCase()), "a " + orList(served.sides.map((x) => x.toLowerCase()))]);
}

const squash = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
/** Is this dish one of the things a dish served with a side already comes with ("Garlic Bread", ordered on its own)? */
export const isIncludedDish = (name, data) => (data.pickup?.servedWith?.included || []).some((x) => squash(x) && squash(name).includes(squash(x)));

/**
 * optionsText for the customer (their order on the pickup page, their email): what the dish
 * comes with at no charge first. "Garlic bread · House salad · Ranch dressing · add chicken"
 * The kitchen's ticket leaves that out (optionsText), since the line always adds it.
 */
export const customerOptionsText = (line) => [...(line?.included || []), optionsText(line)].filter(Boolean).join(" · ");

/** "Ranch dressing" ("Ranch dressing" as it is) */
export const dressingText = (name) => (/\bdressing$/i.test(name) ? name : `${name} dressing`);

/** What comes with a line, for the order summary, emails and the kitchen: "Gluten-free · House salad · Ranch dressing · add chicken, shrimp" ("" for a plain dish) */
export function optionsText(line) {
  const parts = [];
  // Garlic bread ordered on its own, on top of what comes with the entrées
  if (line?.extra) parts.push("Extra order");
  if (line?.gf) parts.push("Gluten-free");
  // The soup of the day: which soup it was
  if (line?.soup && !isSoupSide(line.side)) parts.push(line.soup);
  if (line?.side) parts.push(sideText(line));
  if (line?.dressing) parts.push(dressingText(line.dressing));
  const extras = (line?.addOns || []).map((a) => String(a.name || a).toLowerCase());
  if (extras.length) parts.push("add " + extras.join(", "));
  return parts.join(" · ");
}

/**
 * Which pickup times can be chosen right now.
 * Returns { date, open, reason, message, asap, slots: [{ time: "17:15", label, full }], readyText, busy }
 *   asap: "as soon as possible", { time: "17:40", label }: now plus the prep time,
 *         rounded up to 5 minutes (or opening time, or the first time with room)
 *   slots: the later times, every 15 minutes until the last pickup (pickupWindow)
 * reason: "" | "paused" | "closed" | "done" | "full"
 */
export function pickupSlots(data, live, now = new Date()) {
  live = live || {};
  const cfg = data.pickup;
  const schedule = data.info.schedule;
  const t = tehachapiNow(now);
  const base = { date: t.date, open: false, asap: null, slots: [], readyText: cfg.readyText, busy: false };
  // When it opens again: at midnight on the next pickup day (orders are taken all day), not at its first pickup
  const next = () => {
    const r = reopening(t.date, data, live);
    if (!r) return "";
    return r.tonight
      ? ` Online ordering opens again at midnight tonight, for pickup tomorrow from ${r.first}.`
      : ` Online ordering opens again ${r.day} at 12:00 AM, for pickup from ${r.first}.`;
  };

  const win = windowNow(data, live, t.date);
  if (!win) return { ...base, reason: "closed", message: (hoursOn(t.date, schedule, live) ? "There's no online ordering today." : "We're closed today.") + next() };
  if (live.paused) return { ...base, reason: "paused", message: "Online ordering is paused for tonight. Please call us to order." };

  const step = cfg.slotMinutes;
  const lead = Math.max(cfg.leadMinutes, live.busyMinutes || 0);
  const first = Math.max(win.open, Math.ceil((t.minutes + lead) / step) * step);
  const last = win.last;
  if (first > last) return { ...base, reason: "done", message: "Online ordering is closed for tonight." + next() };

  // Orders count toward the 15 minutes they fall in (an "as soon as possible" order at 5:40 counts for 5:45)
  const limit = live.slotLimit || 0;
  const counts = live.counts || {};
  const booked = (m) => Object.keys(counts).reduce((n, k) => { const x = toMinutes(k); return x > m - step && x <= m ? n + counts[k] : n; }, 0);
  const all = [];
  for (let m = first; m <= last; m += step) all.push({ time: toHHMM(m), label: timeLabel(m), full: limit > 0 && booked(m) >= limit });
  const free = all.find((s) => !s.full);
  if (!free) return { ...base, slots: all, reason: "full", message: "Tonight's pickup times are all taken. Please call us." };

  // As soon as possible: ready this many minutes from now, or at opening time
  const soonest = Math.max(win.open, Math.ceil((t.minutes + lead) / 5) * 5);
  const asapMin = free === all[0] ? Math.min(soonest, toMinutes(free.time)) : toMinutes(free.time);
  const asap = { time: toHHMM(asapMin), label: timeLabel(asapMin) };
  const busy = lead > cfg.leadMinutes;
  const readyText = busy ? `about ${lead} minutes (we're busy tonight)` : cfg.readyText;
  return { ...base, open: true, reason: "", message: "", asap, slots: all.filter((s) => toMinutes(s.time) > asapMin), grid: all, readyText, busy };
}

/** The driver parks, takes the bag, and walks it to the door: about this many minutes in all */
export const HANDOFF_MIN = 7;
/** Minutes of driving per mile in a straight line: the roads wind (about 1.35 miles of road), at about 35 mph */
export const MIN_PER_MILE = 2.3;
/** From ready to the door when how far isn't known yet (no address) */
export const TRAVEL_MIN = 20;

/** Minutes from the food being ready to it being at the door, for how far it is (straight-line miles; null: not known) */
export function travelMinutes(miles) {
  const m = Number(miles);
  return miles != null && Number.isFinite(m) && m >= 0 ? HANDOFF_MIN + Math.max(5, Math.round(m * MIN_PER_MILE)) : TRAVEL_MIN;
}

/**
 * The delivery times a customer can ask for: when it gets to them, every slotMinutes (as pickup
 * times are), from the soonest it can get there until the last pickup plus the trip. The kitchen's
 * ready time is worked back from it (the trip, travelMinutes, rounded down to 5 minutes), and
 * counts toward the pickup times' limit like any order. s: pickupSlots(...).
 * Returns { asap: { ready: "17:40", arrive: "18:00", label: "6:00 PM" }, times: [{ time: "18:15"
 * (arrival), ready: "17:55", label: "6:15 PM", full }] }, or { asap: null, times: [] } when closed.
 */
export function deliveryTimes(s, travel, step = 15) {
  if (!s?.open || !s.asap) return { asap: null, times: [] };
  const grid = s.grid || [];
  const soonest = toMinutes(s.asap.time);
  const last = grid.length ? toMinutes(grid[grid.length - 1].time) : soonest;
  const gridStep = grid.length > 1 ? toMinutes(grid[1].time) - toMinutes(grid[0].time) : step;
  // An order counts toward the pickup time it falls before (ready at 5:40 counts for 5:45)
  const full = (ready) => { const g = grid.find((x) => toMinutes(x.time) === Math.ceil(ready / gridStep) * gridStep); return g ? g.full : false; };
  const arriveAsap = Math.min(23 * 60 + 55, Math.ceil((soonest + travel) / 5) * 5);
  const asap = { ready: s.asap.time, arrive: toHHMM(arriveAsap), label: timeLabel(arriveAsap) };
  const times = [];
  for (let at = Math.floor(arriveAsap / step) * step + step; at - travel <= last + 4 && at <= 23 * 60 + 55; at += step) {
    const ready = Math.min(last, Math.floor((at - travel) / 5) * 5);
    if (ready < soonest) continue;
    times.push({ time: toHHMM(at), ready: toHHMM(ready), label: timeLabel(at), full: full(ready) });
  }
  return { asap, times };
}

/** The delivery time asked for ("asap" or "18:15", when it gets there) as { ready, arrive, asap }, or null if it can't be had */
export function deliveryTimeFor(s, travel, deliverAt) {
  const d = deliveryTimes(s, travel);
  if (!d.asap) return null;
  if (deliverAt === "asap") return { ready: d.asap.ready, arrive: d.asap.arrive, asap: true };
  const t = d.times.find((x) => x.time === deliverAt && !x.full);
  return t ? { ready: t.ready, arrive: t.time, asap: false } : null;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** [2, 3, 4, 5, 6] -> "Tuesday – Saturday"; [1, 3] -> "Monday, Wednesday" */
export function daysText(days) {
  const d = [...new Set(days)].sort((a, b) => a - b);
  const consecutive = d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  return consecutive ? `${DAY_NAMES[d[0]]} – ${DAY_NAMES[d[d.length - 1]]}` : d.map((x) => DAY_NAMES[x]).join(", ");
}

/**
 * The regular online ordering hours (pickupHours), for the pickup page and home page:
 * "Tuesday – Saturday · pickup 4:30 – 8:00 PM · order ahead any time that day, until 7:30 PM"
 */
export function orderingHours(data, live) {
  const ph = pickupHours(data, live);
  const from = toMinutes(ph.start), until = toMinutes(ph.until), last = until + data.pickup.leadMinutes;
  const fromText = from < 12 * 60 === last < 12 * 60 ? timeLabel(from).replace(/ [AP]M$/, "") : timeLabel(from);
  return `${daysText(ph.days)} · pickup ${fromText} – ${timeLabel(last)} · order ahead any time that day, until ${timeLabel(until)}`;
}

/**
 * Is online ordering open right now, in words, for the "Online ordering is
 * open" box on the pickup page and the home page. Same rules as pickupSlots
 * (orders are taken all day on open days, until the last pickup time can't
 * be met), so it never says open when the order form wouldn't take an order.
 * Returns { state: "open" | "closed", reason, title, detail, call }
 *   call: true when calling is the way to order tonight (paused, full)
 */
export function orderingStatus(data, live, now = new Date()) {
  const s = pickupSlots(data, live, now);
  const t = tehachapiNow(now);
  // Orders open again at midnight on the next pickup day
  const nextText = () => {
    const r = reopening(t.date, data, live);
    if (!r) return "";
    return r.tonight
      ? `Opens again at midnight tonight, for pickup tomorrow (${r.day}) from ${r.first}.`
      : `Opens again ${r.day} at 12:00 AM, for pickup from ${r.first}.`;
  };
  const closed = (reason, title, detail, call = false) => ({ state: "closed", reason, title, detail, call });
  if (s.reason === "closed") return closed("closed", "Online ordering is closed today", nextText() || "Please call us.");
  if (s.reason === "paused") return closed("paused", "Online ordering is paused tonight", "Please call us to order.", true);
  if (s.reason === "full") return closed("full", "Tonight's pickup times are all taken", "Please call us to order.", true);
  if (s.reason === "done") return closed("done", "Online ordering is closed for tonight", nextText() || "Please call us.");

  // Open: the last order is the last pickup time with room, minus tonight's prep time
  const cfg = data.pickup;
  const win = windowNow(data, live, t.date);
  const lead = Math.max(cfg.leadMinutes, live?.busyMinutes || 0);
  const free = s.slots.filter((x) => !x.full);
  const lastPickup = free.length ? toMinutes(free[free.length - 1].time) : toMinutes(s.asap.time);
  const orderBy = timeLabel(Math.max(t.minutes, lastPickup - lead));
  const opens = win.open;
  const detail = t.minutes < opens
    ? `Order ahead now for pickup from ${timeLabel(opens)} ${opens >= 16 * 60 ? "tonight" : "today"}. Taking orders until ${orderBy}.`
    : `Earliest pickup about ${s.asap.label}${s.busy ? " (we're busy tonight)" : ""}. Taking orders until ${orderBy}.${live?.anyTime ? " (Sandbox: open any time, for testing.)" : ""}`;
  return { state: "open", reason: "", title: "Online ordering is open", detail, call: false };
}

/**
 * Should the website lead with pickup right now? Yes while online ordering is
 * taking orders for tonight, from focusLeadMinutes before opening (so people
 * can order ahead) until the last pickup time can't be met. Otherwise (closed,
 * paused, too late, or earlier in the day) it leads with catering and private
 * parties. Needs only data.pickup and data.info.schedule.
 */
export function pickupFocus(data, live, now = new Date()) {
  if (!pickupSlots(data, live, now).open) return false;
  const t = tehachapiNow(now);
  const win = windowNow(data, live, t.date);
  return !!win && t.minutes >= win.open - (data.pickup.focusLeadMinutes ?? 60);
}

// Money is added up in whole cents, so tax rounds the way a register does ($5.445 -> $5.45)
const cents = (n) => Math.round(n * 100);
const dollars = (c) => c / 100;

/**
 * Totals for a cart. items: [{ id, qty, side?, addOns?: [ids], dressing?, gf?: true (made gluten-free) }];
 * tip: { kind: "percent" | "amount" | "none", value }.
 * Returns { lines: [{ key, id, name, price, qty, amount, side?, addOns?, gf?, gfPrice? }], subtotal, tax, tip, tipLabel, total, problems: [text] }
 * A line's price is the dish's price plus its extras (and gluten-free), each.
 */
/** "$5 off" or "15% off" */
export function promoLabel(promo) {
  if (promo.type === "delivery") return "Free delivery";
  return promo.type === "percent" ? `${promo.value}% off` : `$${Number.isInteger(promo.value) ? promo.value : promo.value.toFixed(2)} off`;
}

/** A percent-off code's most it takes off, in dollars (0: no limit) */
export const promoMax = (promo) => (promo?.type === "percent" && Number(promo.max) > 0 ? Number(promo.max) : 0);

/** "$5 off a pickup order of $30 or more", "25% off a pickup order (up to $50 off)" */
export function promoText(promo) {
  if (promo.type === "delivery") return "Free delivery" + (promo.min > 0 ? ` on an order of $${promo.min} or more` : " on a delivery order");
  const max = promoMax(promo);
  return promoLabel(promo) + (promo.min > 0 ? ` a pickup order of $${promo.min} or more` : " a pickup order") +
    (max ? ` (up to $${Number.isInteger(max) ? max : max.toFixed(2)} off)` : "");
}

/**
 * What the customer pays for delivery: DoorDash's fee rounded up to the next whole
 * dollar ($9.75 -> $10, $10.00 stays $10). feeCents: DoorDash's quote, in cents.
 */
export const deliveryCharge = (feeCents) => Math.ceil(Math.max(0, Number(feeCents) || 0) / 100);

/**
 * The totals. promo (optional), from a personal promo code the server checked:
 * { type: "dollars" | "percent" | "delivery", value, min, max? }, min being the food total it
 * needs and max the most a percent-off code takes off (0 or none: no limit). A "delivery" code
 * takes nothing off the food: it makes the delivery free (deliveryFree; the restaurant pays
 * DoorDash), and on a pickup order it does nothing (promoNeedsDelivery).
 * The discount comes off the food before tax (a restaurant's own discount lowers
 * the taxable amount); a tip by percent is worked out on the food before the discount.
 * Below the minimum there's no discount and promoShort says how much more to add.
 * delivery (optional): { fee, by? ("Uber": the tip is the driver's, not a Dasher's) } in dollars (deliveryCharge of a DoorDash quote, checked by
 * the server): added after tax (a delivery charge listed on its own isn't taxed), and the
 * tip is then the Dasher's (all of it goes to DoorDash for them).
 * @param {any} data
 * @param {any} live
 * @param {any} items
 * @param {any} tip
 * @param {{ type: string, value: number, min: number, max?: number } | null} [promo]
 * @param {{ fee: number, by?: string } | null} [delivery]
 */
export function pickupTotals(data, live, items, tip, promo = null, delivery = null) {
  const cfg = data.pickup;
  const menu = new Map(pickupMenu(data, live).flatMap((s) => s.items).map((it) => [it.id, it]));
  const problems = [];
  const list = Array.isArray(items) ? items : [];
  if (list.length > 100) return { lines: [], subtotal: 0, discount: 0, promoShort: 0, tax: 0, tip: 0, tipLabel: "No tip", deliveryFee: 0, deliveryFree: false, promoNeedsDelivery: false, total: 0, problems: ["That order is too big to place online. Please call us."] };
  // The same dish ordered the same way twice counts as one line; the per-dish limit counts every way of ordering it
  const wanted = new Map();
  const perDish = new Map();
  for (const raw of list) {
    const it = menu.get(String(raw?.id ?? ""));
    const qty = Number(raw?.qty);
    if (!it) { problems.push("One of the dishes in your order isn't on tonight's menu."); continue; }
    if (!Number.isInteger(qty) || qty < 1) { problems.push(`Please choose between 1 and ${cfg.maxQty} of ${it.name}.`); continue; }
    let side = "";
    if (it.sides) {
      side = String(raw?.side ?? "");
      if (!it.sides.includes(side)) { problems.push(`Please choose ${sidesWords(it)} with ${it.name}.`); continue; }
    }
    let dressing = "";
    if (needsDressing(it, side)) {
      dressing = String(raw?.dressing ?? "");
      if (!it.dressings.includes(dressing)) { problems.push(it.dressingWith ? `Please choose a dressing for the ${it.dressingWith.toLowerCase()} with ${it.name}.` : `Please choose a dressing for ${it.name}.`); continue; }
    }
    const ids = raw?.addOns == null ? [] : raw.addOns;
    const extras = Array.isArray(ids) && ids.length <= 10 ? [...new Set(ids.map(String))].map((id) => (it.addOns || []).find((a) => a.id === id)) : [undefined];
    if (extras.some((a) => !a)) { problems.push(`One of the extras you chose for ${it.name} isn't available. Please add it again.`); continue; }
    extras.sort((a, b) => (it.addOns.indexOf(a) - it.addOns.indexOf(b)));
    // Made gluten-free (only a dish that can be, once it has a price)
    const gf = raw?.gf === true;
    if (gf && typeof it.glutenFree !== "number") { problems.push(`Sorry, ${it.name} can't be ordered gluten-free online right now. Please add it again.`); continue; }
    const key = lineKey(it.id, side, extras.map((a) => a.id), dressing, gf);
    const had = wanted.get(key);
    wanted.set(key, { it, side, dressing, extras, gf, qty: (had?.qty || 0) + qty });
    perDish.set(it.id, (perDish.get(it.id) || 0) + qty);
  }
  const lines = [];
  const told = new Set();
  for (const [key, { it, side, dressing, extras, gf, qty }] of wanted) {
    if (perDish.get(it.id) > cfg.maxQty) {
      if (!told.has(it.id)) problems.push(`Please choose between 1 and ${cfg.maxQty} of ${it.name}.`);
      told.add(it.id);
      continue;
    }
    if (it.soldOut) {
      if (!told.has(it.id)) problems.push(`Sorry, ${it.name} is sold out right now. Please remove it.`);
      told.add(it.id);
      continue;
    }
    // A side traded up to costs more (the Caesar in place of the house salad)
    const sideCost = (side && it.sidePrices?.[side]) || 0;
    const gfCost = gf ? it.glutenFree : 0;
    const each = cents(it.price) + cents(sideCost) + cents(gfCost) + extras.reduce((n, a) => n + cents(a.price), 0);
    const line = { key, id: it.id, name: it.name, price: dollars(each), qty, amount: dollars(each * qty) };
    if (gf) Object.assign(line, { gf: true, gfPrice: gfCost });
    if (side) line.side = side;
    if (sideCost > 0) line.sidePrice = sideCost;
    if (dressing) line.dressing = dressing;
    // Which soup it was tonight (the soup of the day, or the soup side)
    if (it.soup && (isSoupDish(it.name) || isSoupSide(side))) line.soup = it.soup;
    if (extras.length) line.addOns = extras.map((a) => ({ id: a.id, name: a.name, price: a.price }));
    // What it comes with at no charge (garlic bread), for the customer; or, ordered on its own, an extra order of it
    if (it.included?.length) line.included = [...it.included];
    else if (isIncludedDish(it.name, data)) line.extra = true;
    lines.push(line);
  }
  const sub = lines.reduce((n, l) => n + cents(l.amount), 0);
  let off = 0, short = 0, free = false;
  const forDelivery = promo?.type === "delivery";
  if (promo && sub > 0) {
    if (forDelivery && !delivery) { /* a free-delivery code on a pickup order: nothing */ }
    else if (sub < cents(promo.min || 0)) short = cents(promo.min) - sub;
    else if (forDelivery) free = true;
    else if (promo.type === "percent") {
      const pct = Math.round((sub * Number(promo.value)) / 100);
      off = Math.min(sub, promoMax(promo) ? Math.min(pct, cents(promoMax(promo))) : pct);
    } else off = Math.min(sub, cents(promo.value));
  }
  const tax = Math.round(((sub - off) * Math.round(cfg.taxRate * 10000)) / 10000);
  let tipC = 0, tipLabel = "No tip";
  const tipWord = delivery ? (delivery.by === "Uber" ? "Driver tip" : "Dasher tip") : "Tip";
  if (tip?.kind === "percent" && cfg.tipPercents.includes(Number(tip.value))) {
    tipC = Math.round((sub * Number(tip.value)) / 100);
    tipLabel = `${tipWord} (${Number(tip.value)}%)`;
  } else if (tip?.kind === "amount") {
    const v = Number(tip.value);
    if (Number.isFinite(v) && v > 0) tipC = Math.min(cents(v), 50000);
    if (tipC > 0) tipLabel = tipWord;
  }
  const feeC = delivery && !free ? cents(Math.max(0, Number(delivery.fee) || 0)) : 0;
  return {
    lines, subtotal: dollars(sub), discount: dollars(off), promoShort: dollars(short), tax: dollars(tax), tip: dollars(tipC), tipLabel,
    deliveryFee: dollars(feeC), deliveryFree: free, promoNeedsDelivery: forDelivery && !delivery, total: dollars(sub - off + tax + tipC + feeC), problems,
  };
}
