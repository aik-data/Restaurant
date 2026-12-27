/*
 * The specials the owners keep, like the soups: each one with everything that
 * makes it up, so running it again is one tap in the kitchen app (Menu tab,
 * Tonight's specials). Several can run on one night.
 *   settings.specials = { list: [{ id, name, desc, ref, price, sides, addOns }] }
 *   settings.special  = { date, list: [{ name, desc, ref, price, sides, addOns, saved, from, until }] }
 *     the ones running, and the ones planned for a later night (saved: the id of the one
 *     on the list it is; from: its first night; none: the night it was set, date; until:
 *     the last day it runs, YYYY-MM-DD, through closing; none: its first night.
 *     Before several could run it was one special: { date, name, ... })
 *   A special starts tonight or on a night to come and runs through its last day (up to
 *   MAX_RUN_DAYS ahead); the website sees tonight's specials only, never the last day or
 *   what's planned.
 * The one last run first. Until the owners change the list it's menu-data.js's
 * (DATA.specials), each with the Clover item that has its name.
 *   ref:    its item in Clover
 *   price:  null = Clover's price; a number = the price typed in the app, for a
 *           Clover item whose price is set at the register (a generic
 *           "Special"). Once the item has a set price in Clover, that's the price.
 *   sides:  comes with a house salad or soup (the customer picks one online)
 *   addOns: the add-ons it can have (ids, worker/src/menu.js addOnList)
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { bareName, slug } from "../../site/src/lib/menu-live.js";
import { addDays } from "../../site/src/lib/pickup.js";
import { cloverItems } from "./store.js";

export const MAX_SPECIALS = 60;
/** The specials that can run on one night */
export const MAX_TONIGHT = 6;
/** How far ahead a special's last day can be, in days after tonight */
export const MAX_RUN_DAYS = 60;

/** Every special running or planned, as saved: the ones whose last day hasn't passed (from: the first night; until: the last) */
function runs(settings, today) {
  const v = settings.special;
  if (!v || typeof v.date !== "string" || v.date > today) return [];
  const list = Array.isArray(v.list) ? v.list : v.name ? [v] : [];
  return list
    .filter((x) => x && x.name)
    .map((x) => {
      const from = typeof x.from === "string" && x.from > v.date ? x.from : v.date;
      return {
        name: String(x.name), desc: String(x.desc || ""), ref: String(x.ref || ""),
        price: typeof x.price === "number" && x.price > 0 ? x.price : null,
        sides: !!x.sides, addOns: Array.isArray(x.addOns) ? x.addOns.map(String) : [], saved: String(x.saved || ""),
        from, until: typeof x.until === "string" && x.until > from ? x.until : from,
      };
    })
    .filter((x) => x.until >= today);
}
/** Tonight's specials (until: the last day each runs) */
export const tonightSpecials = (settings, today) => runs(settings, today).filter((x) => x.from <= today).map(({ from, ...x }) => x);
/** The specials planned for a later night, the soonest first */
export const plannedSpecials = (settings, today) => runs(settings, today).filter((x) => x.from > today).sort((a, b) => a.from.localeCompare(b.from));

/** The first night from..until that already has as many specials as can run (not counting the special with this id), or "" */
export function fullNight(tonight, planned, today, from, until, id) {
  const all = [...tonight.map((x) => ({ ...x, from: today })), ...planned].filter((x) => !id || x.saved !== id);
  for (let d = from; d <= until; d = addDays(d, 1)) if (all.filter((x) => x.from <= d && x.until >= d).length >= MAX_TONIGHT) return d;
  return "";
}

/** A special's id on the pickup page and for sold out: "special-s-ab12cd" (no "~" or ",": cart keys use them) */
export const specialId = (x) => "special-" + (x.saved || slug(x.name)).replace(/[~,]/g, "");

const DEFAULTS = (DATA.specials || []).map((d) => ({
  id: "d-" + slug(d.name),
  name: d.name,
  desc: d.desc || "",
  names: [d.name, ...(d.clover || [])],
  sides: d.sides !== false,
  addOns: (d.addOns || ["chicken", "shrimp"]).map(String),
}));

const tidy = (x) => ({
  id: String(x.id || ""),
  name: String(x.name || ""),
  desc: String(x.desc || ""),
  ref: String(x.ref || ""),
  price: typeof x.price === "number" && x.price > 0 ? x.price : null,
  sides: x.sides === true,
  addOns: Array.isArray(x.addOns) ? x.addOns.map(String) : [],
});

/** The one Clover item with one of these names (as menu.js autoLink matches them), or "" */
function refFor(clover, names) {
  const want = new Set(names.map(bareName));
  const hits = clover.filter((c) => c.kind === "item" && !c.gone && (want.has(bareName(c.name)) || (!!c.altName && want.has(bareName(c.altName)))));
  return hits.length === 1 ? hits[0].ref : "";
}

/**
 * The specials to pick from: the owners' list, else menu-data.js's (clover: Clover's
 * items, if already read). One without a Clover item yet gets the one with its name
 * (or, for menu-data.js's, its name in Clover), once Clover has it.
 */
export async function savedSpecials(env, settings, clover) {
  const own = Array.isArray(settings.specials?.list);
  const list = own
    ? settings.specials.list.map(tidy).filter((x) => x.id && x.name)
    : DEFAULTS.map((d) => ({ id: d.id, name: d.name, desc: d.desc, ref: "", price: null, sides: d.sides, addOns: d.addOns }));
  if (list.every((x) => x.ref)) return list;
  const items = clover || (await cloverItems(env));
  return list.map((x) => (x.ref ? x : { ...x, ref: refFor(items, DEFAULTS.find((d) => d.id === x.id)?.names || [x.name]) }));
}

/**
 * The list as the owners see it: each special with its Clover item
 * (item: { name, price: Clover's set price or null } or null when it has none or
 * it's gone) and what it would cost tonight (cost: null when it can't be run as is).
 */
export async function specialsScreen(env, settings) {
  const clover = await cloverItems(env);
  const byRef = new Map(clover.map((c) => [c.ref, c]));
  return (await savedSpecials(env, settings, clover)).map((x) => {
    const c = byRef.get(x.ref);
    const item = c && !c.gone ? { name: c.name, price: c.priceType === "FIXED" && c.price > 0 ? c.price / 100 : null } : null;
    return { ...x, item, cost: specialPrice(c, x.price) };
  });
}

/**
 * A special's price: its Clover item's when that has a set price, else the price
 * typed in the app (for an item priced at the register); null when there's neither.
 */
export function specialPrice(c, typed) {
  if (!c || c.gone) return null;
  if (c.priceType === "FIXED" && c.price > 0) return c.price / 100;
  return typeof typed === "number" && typed > 0 ? typed : null;
}

const newId = (list) => {
  let id;
  do id = "s-" + Math.random().toString(36).slice(2, 8); while (list.some((x) => x.id === id));
  return id;
};

/**
 * The list with a special saved in it: the one with this id, else the one with
 * its name, else a new one. front: it moves to the top (it's tonight's); otherwise
 * it stays where it was. Returns { entry, list }, or { clash } when another
 * special on the list already has its name.
 */
export function keepSpecial(list, sp, { id = "", front = false } = {}) {
  let i = id ? list.findIndex((x) => x.id === id) : -1;
  const same = list.findIndex((x) => x.name.toLowerCase() === sp.name.toLowerCase());
  if (i >= 0 && same >= 0 && same !== i) return { clash: list[same] };
  if (i < 0) i = same;
  const entry = { id: i >= 0 ? list[i].id : newId(list), ...sp };
  const rest = list.filter((_, k) => k !== i);
  const next = front || i < 0 ? [entry, ...rest] : [...rest.slice(0, i), entry, ...rest.slice(i)];
  return { entry, list: next.slice(0, MAX_SPECIALS) };
}
