/*
 * One menu: Clover runs the prices, the website runs how the menu looks.
 * (site/src/lib/menu-live.js explains the idea and lays the result over the menu.)
 *
 * Every hour, and when the owners tap "Refresh from Clover", the menu
 * in Clover is copied into clover_items. Each price on the menu (a dish, a
 * wine's glass or bottle, an add-on in menu-data.js, a side to trade up to like
 * the Caesar in place of the house salad) is linked to a Clover item or
 * modifier in menu_links: by the owners in the kitchen app's Menu tab, or by
 * itself when the names are exactly the same. The owners' other changes are
 * in menu_edits:
 *   "<dish id>"       { name, desc, section, veg, favorite, hidden | offMenu | offPickup, limited, gf, deleted }: only what differs from menu-data.js
 *   "new:<ref>"       a dish added from Clover: { section, name, desc, veg, favorite, hidden, offMenu?, offPickup?, limited?, gf?, deleted? }
 * hidden: on neither page; offMenu: on the pickup page only; offPickup: on the menu page only.
 * gf: can be made gluten-free (marked GF on the menu, and orderable that way online for the
 * price of its Clover item, slot "option:gluten-free"). deleted: the owners deleted it: on no
 * page and not in the Menu tab's list, kept (with its other changes) so it can be put back.
 * limited: on the limited menu, which the owners switch on for the pickup page when the
 * kitchen can only make some dishes, and print. The "limitedMenu" setting: { on: true, at, who,
 * from?, until? } (from: the first day, when it's planned for later; until: the last day, through
 * closing, after which the full menu is back by itself; none: on until the owners switch back).
 *   "addon:<id>"      an add-on in menu-data.js: { name?, dishes? } (dishes: the dish ids it goes with,
 *                     once the owners chose; until then menu-data.js's)
 *   "newaddon:<ref>"  an add-on made from a Clover item (White Sauce): { name, dishes }; its price is the item's
 *   "upgrade:<id>"    a side to trade up to, turned off: { off: true } (offered while it has a price, until then)
 *   "dressings:list"  the salad dressings: { list: [{ name, off? }], dishes: [the dish ids that come with a
 *                     choice of one] } (until the owners change them, menu-data.js's); off: not offered now
 *   "ignore:<ref>"    a Clover item that isn't for the website (an open item, a server's button)
 * Each time any of it changes, the overlay is worked out again and saved as
 * the "menuOverlay" setting, which GET /status sends to the website (live.menu).
 *
 * Every price comes from Clover; menu-data.js has none. A price that isn't
 * linked yet, or whose Clover item has no set price ($0 or set at the
 * register), isn't on the website: the dish shows without one and can't be
 * ordered online. A linked dish whose Clover item is gone is hidden from the
 * website. The Menu tab flags all three.
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { bareName, builtInAddOns, builtInDressings, builtInGlutenFree, builtInUpgrades, GLUTEN_FREE_SLOT, menuSlots, SIDES, slug } from "../../site/src/lib/menu-live.js";
import { CHOICES, MAX_CHOICE, MAX_LIST, MAX_QUICK_NOTE, padLists } from "../../site/src/lib/pad.js";
import { addDays, pickupMenu, tehachapiNow } from "../../site/src/lib/pickup.js";
import { cloverMenu } from "./clover.js";
import { addLog, cloverItems, getSettings, hasDatabase, menuEdits, menuLinks, saveCloverItems, setMenuEdit, setMenuLink, setSetting } from "./store.js";
import { clean, isDate, money, nowFor, oneLine } from "./shared.js";

const SLOTS = menuSlots(DATA);
const SLOT_BY_ID = new Map(SLOTS.map((s) => [s.slot, s]));
const DISHES = DATA.menu.flatMap((s) => s.items.map((it) => ({ ...it, id: it.id || slug(it.name), section: s.id })));
const DISH_BY_ID = new Map(DISHES.map((d) => [d.id, d]));
const SECTIONS = DATA.menu.map((s) => ({ id: s.id, title: s.title }));
const SECTION_IDS = new Set(SECTIONS.map((s) => s.id));

const ADDONS = builtInAddOns(DATA);
const DRESSINGS = builtInDressings(DATA);
const UPGRADES = builtInUpgrades(DATA);
const GLUTEN_FREE = builtInGlutenFree(DATA);
const DRESSINGS_KEY = "dressings:list";
const MAX_DRESSINGS = 20;

/** A dish added from Clover gets an id from its Clover id, so carts and sold-out lists keep working */
export const addedId = (ref) => "c-" + slug(String(ref).split(":")[1] || ref);
/** And so does an add-on made from a Clover item */
export const addOnId = (ref) => "x-" + slug(String(ref).split(":")[1] || ref);
const usable = (c) => !!c && !c.gone && c.priceType === "FIXED" && c.price > 0;
const cloverReadable = (env) => !!(env.CLOVER_MERCHANT_ID && env.CLOVER_API_TOKEN);

/** How the overlay is worked out; a saved one from an older way is worked out again (menuOverlay) */
export const OVERLAY_VERSION = 7; // 7: gluten-free, deleted dishes; 6: the limited menu; 5: sides to trade up to (the Caesar); 4: salad dressings; 3: add-ons as a list, each with its dishes; 2: every price from Clover; 1 (unnumbered): only with "Prices from Clover" on

/**
 * Every add-on: the ones in menu-data.js (priced by their link, slot "addon:<id>")
 * and the ones the owners made from Clover items (priced by that item, ref), each
 * with the dishes it goes with. menu-data.js's first, then the others by name.
 *   [{ id, name, dishes: [dish ids], builtIn, slot? , ref?, baseName? }]
 */
export function addOnList(edits) {
  const builtIn = ADDONS.map((a) => {
    const e = edits.get("addon:" + a.id) || {};
    const name = typeof e.name === "string" && e.name.trim() ? e.name.trim() : a.name;
    return { id: a.id, name, baseName: a.name, dishes: Array.isArray(e.dishes) ? e.dishes.map(String) : a.dishes, builtIn: true, slot: "addon:" + a.id };
  });
  const made = [...edits]
    .filter(([k]) => k.startsWith("newaddon:"))
    .map(([k, e]) => ({ id: addOnId(k.slice(9)), name: String(e.name || ""), dishes: Array.isArray(e.dishes) ? e.dishes.map(String) : [], builtIn: false, ref: k.slice(9) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...builtIn, ...made];
}

/**
 * The salad dressings: { list: [{ name, off? }], dishes: [dish ids], side }, the owners'
 * once they've changed them, else menu-data.js's. side: the side that comes with one ("House salad").
 */
export function dressingList(edits) {
  const e = edits.get(DRESSINGS_KEY);
  const list = Array.isArray(e?.list) ? e.list.map((x) => ({ name: String(x.name || ""), ...(x.off ? { off: true } : {}) })).filter((x) => x.name) : DRESSINGS.names.map((name) => ({ name }));
  return { list, dishes: Array.isArray(e?.dishes) ? e.dishes.map(String) : DRESSINGS.dishes, side: DRESSINGS.side };
}

/** Every dish id an add-on can go with: menu-data.js's and the ones added from Clover */
const dishIdsOf = (edits) => new Set([...DISH_BY_ID.keys(), ...[...edits.keys()].filter((k) => k.startsWith("new:")).map((k) => addedId(k.slice(4)))]);

/**
 * The overlay the website lays over menu-data.js (lib/menu-live.js withMenu).
 * links: slot -> { ref }; clover: rows; edits: key -> change.
 */
export function overlayFrom({ links, clover, edits }) {
  const byRef = new Map(clover.map((c) => [c.ref, c]));
  const dishes = {}, added = [], addOnPrice = new Map(), upgradePrice = new Map();
  let gfPrice;
  const dish = (id) => (dishes[id] ||= {});
  for (const [key, e] of edits) {
    if (key.includes(":") || !DISH_BY_ID.has(key)) continue;
    // Deleted: on no page (its other changes are kept for when it's put back)
    if (e.deleted) { dish(key).hidden = true; continue; }
    const d = {};
    for (const f of ["name", "desc", "section"]) if (typeof e[f] === "string") d[f] = e[f];
    for (const f of ["veg", "favorite", "hidden", "offMenu", "offPickup", "limited", "gf"]) if (typeof e[f] === "boolean") d[f] = e[f];
    if (Object.keys(d).length) Object.assign(dish(key), d);
  }
  for (const s of SLOTS) {
    const ref = links.get(s.slot)?.ref;
    if (!ref) continue;
    const c = byRef.get(ref);
    if (!c) continue; // not read from Clover yet
    if (c.gone && s.kind === "dish") { dish(s.dish).hidden = true; continue; }
    if (!usable(c)) continue;
    const p = c.price / 100;
    if (s.kind === "dish") dish(s.dish).price = p;
    else if (s.kind === "size") (dish(s.dish).prices ||= {})[s.slot.split("|")[1]] = p;
    else if (s.kind === "addOn") addOnPrice.set(s.slot, p);
    else if (s.kind === "upgrade") upgradePrice.set(s.slot, p);
    else if (s.kind === "glutenFree") gfPrice = p;
  }
  for (const [key, e] of edits) {
    if (!key.startsWith("new:") || e.hidden || e.deleted) continue;
    const c = byRef.get(key.slice(4));
    if (!usable(c) || !SECTION_IDS.has(e.section)) continue;
    added.push({ id: addedId(c.ref), section: e.section, name: e.name || c.name, desc: e.desc || "", price: c.price / 100, veg: !!e.veg, favorite: !!e.favorite, ...pageFlags(e), ...(e.limited ? { limited: true } : {}), ...(e.gf ? { gf: true } : {}) });
  }
  // Each add-on with a price and at least one dish
  const known = dishIdsOf(edits);
  const addOns = [];
  for (const a of addOnList(edits)) {
    const c = a.ref ? byRef.get(a.ref) : null;
    const price = a.builtIn ? addOnPrice.get(a.slot) : usable(c) ? c.price / 100 : undefined;
    const list = [...new Set(a.dishes)].filter((id) => known.has(id));
    if (price === undefined || !a.name || !list.length) continue;
    addOns.push({ id: a.id, name: a.name, price, dishes: list });
  }
  // The dressings offered, and the dishes that come with a choice of one
  const dr = dressingList(edits);
  const dressings = { names: dr.list.filter((x) => !x.off).map((x) => x.name), dishes: [...new Set(dr.dishes)].filter((id) => known.has(id)) };
  // The sides to trade up to that have a price and aren't turned off
  const upgrades = UPGRADES.filter((u) => upgradePrice.has("upgrade:" + u.id) && !edits.get("upgrade:" + u.id)?.off).map((u) => ({ id: u.id, price: upgradePrice.get("upgrade:" + u.id) }));
  return { v: OVERLAY_VERSION, dishes, addOns, added, dressings, upgrades, ...(gfPrice !== undefined ? { glutenFree: { price: gfPrice } } : {}) };
}

/** The saved overlay (settings: getSettings), worked out again first if it's from an older version; null with no database */
export async function menuOverlay(env, settings) {
  if (!hasDatabase(env)) return null;
  return settings.menuOverlay?.v === OVERLAY_VERSION ? settings.menuOverlay : saveOverlay(env);
}

/** Works the overlay out again and saves it for GET /status */
export async function saveOverlay(env) {
  const [links, clover, edits] = await Promise.all([menuLinks(env), cloverItems(env), menuEdits(env)]);
  const overlay = overlayFrom({ links, clover, edits });
  await setSetting(env, "menuOverlay", overlay);
  return overlay;
}

/**
 * Links each price that isn't linked yet to the one Clover item with exactly
 * its name (add-ons look for a Clover modifier first; a wine's bottle may be
 * called just the wine's name). Never when two Clover items have the name.
 */
export async function autoLink(env, clover) {
  const links = await menuLinks(env);
  // Clover's items by name, worked out once (comparing every price with every item
  // takes more computing time than a run of the schedule has)
  const byName = new Map();
  for (const c of clover) {
    if (c.gone) continue;
    for (const name of new Set([c.name, c.altName].filter(Boolean).map(bareName))) {
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push(c);
    }
  }
  // A Clover item the owners already put on the menu themselves (added from Clover) isn't
  // a dish's here too: it would be on the page twice
  const added = new Set([...(await menuEdits(env))].filter(([k, e]) => k.startsWith("new:") && !e.deleted).map(([k]) => k.slice(4)));
  let n = 0;
  for (const s of SLOTS) {
    if (links.get(s.slot)?.ref) continue;
    const same = [...new Set(s.names.flatMap((name) => byName.get(bareName(name)) || []))].filter((c) => !(s.kind === "dish" || s.kind === "size") || !added.has(c.ref));
    const addOn = s.kind === "addOn" || s.kind === "upgrade" || s.kind === "glutenFree"; // a modifier, or an item of its own ("Caesar Upgrade", "Gluten Free")
    const mods = same.filter((c) => c.kind === "modifier"), items = same.filter((c) => c.kind === "item");
    // A side with no Clover item of its name takes the add-on's modifier ("Meatballs" on the pasta)
    const pick = addOn ? (mods.length === 1 ? mods[0] : !mods.length && items.length === 1 ? items[0] : null)
      : items.length === 1 ? items[0] : s.section === SIDES && !items.length && mods.length === 1 ? mods[0] : null;
    if (pick) { await setMenuLink(env, s.slot, pick.ref, true); n++; }
  }
  return n;
}

/**
 * Copies the Clover menu (every hour, and from the Menu tab), links what
 * matches by name, and saves the overlay. If Clover sends back far fewer items
 * than last time, nothing changes: better old prices than a menu with holes.
 */
export async function syncMenu(env, now = new Date()) {
  if (!cloverReadable(env)) return { ok: false, error: "The Clover merchant ID and API token aren't saved in Cloudflare." };
  const at = now.toISOString();
  const fail = async (error) => {
    const s = await getSettings(env);
    await setSetting(env, "cloverMenuSync", { ...(s.cloverMenuSync || {}), ok: false, error, tried: at });
    return { ok: false, error };
  };
  let list;
  try {
    list = await cloverMenu(env);
  } catch (err) {
    return fail(err.status === 401 || err.status === 403
      ? "Clover didn't let the website read the menu. In Clover, give the website's API token Inventory (read)."
      : `Couldn't read the menu from Clover: ${err.message}`);
  }
  const before = (await cloverItems(env)).filter((c) => !c.gone).length;
  if (before >= 10 && list.length < before / 2) {
    return fail(`Clover sent back ${list.length} items, far fewer than the ${before} it had, so nothing was changed. If items were really removed in Clover, tap Refresh again in a few minutes.`);
  }
  const changes = await saveCloverItems(env, list, now);
  const linked = await autoLink(env, await cloverItems(env));
  await saveOverlay(env);
  const sync = { ok: true, error: "", at, tried: at, items: list.filter((c) => c.kind === "item").length, modifiers: list.filter((c) => c.kind === "modifier").length };
  await setSetting(env, "cloverMenuSync", sync);
  return { ...sync, ...changes, linked };
}

/** How far ahead the limited menu can be planned, in days */
const MAX_LIMITED_DAYS = 60;
/** The limited menu: on today, or planned (on: false, from: its first day); null when it's neither, or its last day has passed */
export function limitedFrom(settings, today) {
  const l = settings.limitedMenu;
  if (!l?.on || (l.until && l.until < today)) return null;
  return { on: !(l.from > today), at: l.at || "", who: l.who || "", from: l.from || "", until: l.until || "" };
}
const dayWords = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** How many dishes on the limited menu can be ordered for pickup (with a price, on the pickup page) */
const limitedCount = (overlay) => pickupMenu(DATA, { menu: overlay, limited: true }).reduce((n, sec) => n + sec.items.length, 0);

/* ---------- the Menu tab ---------- */

/** Everything the Menu tab shows */
export async function menuScreen(env) {
  const [links, clover, edits, s] = await Promise.all([menuLinks(env), cloverItems(env), menuEdits(env), getSettings(env)]);
  return {
    ready: cloverReadable(env),
    sync: s.cloverMenuSync || null,
    sections: SECTIONS,
    dishes: DISHES.map((d) => ({ id: d.id, section: d.section, name: d.name, desc: d.desc || "", veg: !!d.veg, favorite: !!d.favorite, alcohol: !!d.alcohol, limited: !!d.limited, gf: !!d.gf, edit: edits.get(d.id) || null })),
    slots: SLOTS.map((x) => ({ slot: x.slot, kind: x.kind, dish: x.dish, label: x.label, names: x.names, link: links.get(x.slot)?.ref ? links.get(x.slot) : null })),
    added: [...edits].filter(([k]) => k.startsWith("new:")).map(([k, e]) => ({ ref: k.slice(4), id: addedId(k.slice(4)), ...e })),
    addOns: addOnList(edits).map(({ baseName: _b, ...a }) => a),
    dressings: dressingList(edits),
    pad: padLists(s.orderPad), // what servers pick from on the order pad
    upgrades: UPGRADES.map((u) => ({ id: u.id, name: u.name, instead: u.instead, slot: "upgrade:" + u.id, off: !!edits.get("upgrade:" + u.id)?.off })),
    // Gluten-free: what it's called and its price's slot (the dishes that can be are each dish's gf)
    glutenFree: GLUTEN_FREE ? { name: GLUTEN_FREE.name, slot: GLUTEN_FREE_SLOT } : null,
    ignored: [...edits.keys()].filter((k) => k.startsWith("ignore:")).map((k) => k.slice(7)),
    // The limited menu: on (the pickup page has only the dishes on it) since when and who switched it, or
    // planned (from: its first day); until: its last day ("": until the owners switch back)
    limitedMenu: limitedFrom(s, tehachapiNow(nowFor(env)).date) || { on: false, at: "", who: "", from: "", until: "" },
    clover,
  };
}

const TEXT = { name: 80, desc: 300, addOn: 40, dressing: 30 };

/** Only the flags that are set: { offMenu: true } and/or { offPickup: true } */
const pageFlags = (e) => ({ ...(e.offMenu ? { offMenu: true } : {}), ...(e.offPickup ? { offPickup: true } : {}) });

/**
 * Which pages a dish shows on, from the Menu tab: { menu, pickup } (each true
 * unless switched off; the app before these two sent hidden for neither).
 * Neither page is kept as hidden, as before.
 */
function pagesFrom(a) {
  const menu = a.menu !== false && a.hidden !== true, pickup = a.pickup !== false && a.hidden !== true;
  if (!menu && !pickup) return { hidden: true };
  return pageFlags({ offMenu: !menu, offPickup: !pickup });
}
const pagesWords = (name, p) => p.hidden ? `Took ${name} off the website menu`
  : p.offMenu ? `${name}: on the pickup page only`
  : p.offPickup ? `${name}: on the menu page only` : "";

/** A list the owners wrote (dressings, beers, notes), in order: [{ name, off? }], each once */
function nameList(sent, max, what, longest, refuse) {
  if (!Array.isArray(sent)) refuse("That didn't save. Try again.");
  if (sent.length > max) refuse(`That's more than ${max} ${what}. Take some off the list.`);
  const list = [], seen = new Set();
  for (const x of sent) {
    // "~" separates the parts of a cart line (lib/pickup.js lineKey)
    const name = oneLine(clean(String(x?.name ?? "").replace(/~/g, " "), longest)).trim();
    if (!name) continue;
    if (seen.has(name.toLowerCase())) refuse(`${name} is on the list twice.`);
    seen.add(name.toLowerCase());
    list.push({ name, ...(x?.off === true ? { off: true } : {}) });
  }
  return list;
}

/** The dish ids sent for an add-on, without any that aren't on the menu */
const dishList = (ids, edits) => {
  const known = dishIdsOf(edits);
  return [...new Set((Array.isArray(ids) ? ids : []).map(String))].filter((id) => known.has(id)).slice(0, 300);
};
const dishCount = (n) => (n ? `with ${n} dish${n === 1 ? "" : "es"}` : "not offered with any dish");

/** Saves an add-on's name and dishes (only the name if it differs from menu-data.js's) */
async function saveAddOn(env, edits, a, name, dishes) {
  if (a.builtIn) await setMenuEdit(env, "addon:" + a.id, { ...(name !== a.baseName ? { name } : {}), dishes });
  else await setMenuEdit(env, "newaddon:" + a.ref, { ...(edits.get("newaddon:" + a.ref) || {}), name, dishes });
}

/** The add-ons a dish has, from its editor: each add-on in ids gets the dish, the others lose it */
async function setDishAddOns(env, edits, dishId, ids) {
  const want = new Set(ids.map(String));
  for (const a of addOnList(edits)) {
    if (a.dishes.includes(dishId) === want.has(a.id)) continue;
    await saveAddOn(env, edits, a, a.name, want.has(a.id) ? [...a.dishes, dishId] : a.dishes.filter((d) => d !== dishId));
  }
}

/**
 * A yes-or-no flag ("limited", "gf") on many dishes at once: the dishes in want get it,
 * every other dish loses it (menu-data.js's dishes keep only what differs from it)
 */
async function setFlagFor(env, edits, flag, want) {
  for (const d of DISHES) {
    const e = { ...(edits.get(d.id) || {}) };
    const on = want.has(d.id);
    if (on === (e[flag] ?? !!d[flag])) continue;
    if (on === !!d[flag]) delete e[flag]; else e[flag] = on;
    await setMenuEdit(env, d.id, Object.keys(e).length ? e : null);
  }
  for (const [k, e] of edits) {
    if (!k.startsWith("new:") || !!e[flag] === want.has(addedId(k.slice(4)))) continue;
    const { [flag]: _f, ...rest } = e;
    await setMenuEdit(env, k, want.has(addedId(k.slice(4))) ? { ...rest, [flag]: true } : rest);
  }
}

/** Whether a dish comes with a choice of dressing, from its editor */
async function setDishDressing(env, edits, dishId, on) {
  const d = dressingList(edits);
  if (d.dishes.includes(dishId) === on) return;
  await setMenuEdit(env, DRESSINGS_KEY, { list: d.list, dishes: on ? [...d.dishes, dishId] : d.dishes.filter((x) => x !== dishId) });
}

/**
 * A change from the Menu tab. Returns the words for the kitchen log
 * ("Linked Chicken Marsala to Clover's Chicken Marsala ($27)"); refuse() throws.
 */
export async function menuChange(env, who, a, refuse) {
  const [clover, edits] = await Promise.all([cloverItems(env), menuEdits(env)]);
  const byRef = new Map(clover.map((c) => [c.ref, c]));
  let words;
  switch (a.action) {
    case "sync": {
      const r = await syncMenu(env);
      if (!r.ok) refuse(r.error);
      words = `Refreshed the menu from Clover (${r.items} item${r.items === 1 ? "" : "s"})`;
      break;
    }
    case "link": {
      const slot = SLOT_BY_ID.get(String(a.slot));
      if (!slot) refuse("That price isn't on the website menu.");
      // Every price comes from Clover, so a price is only ever linked to another Clover item, never unlinked
      const ref = String(a.ref || "");
      if (!ref) refuse("Choose the Clover item this price comes from.");
      const c = byRef.get(ref);
      if (!c || c.gone) refuse("That item isn't on the Clover menu anymore. Tap Refresh from Clover.");
      await setMenuLink(env, slot.slot, ref, false);
      words = `Linked ${slot.label} to Clover's ${c.name}${c.priceType === "FIXED" ? ` (${money(c.price / 100)})` : ""}`;
      break;
    }
    case "edit": {
      const d = DISH_BY_ID.get(String(a.id));
      if (!d) refuse("That dish isn't on the website menu.");
      if (edits.get(d.id)?.deleted) refuse("That dish was deleted. Put it back first (Deleted dishes, under the menu).");
      const name = clean(a.name, TEXT.name), desc = clean(a.desc, TEXT.desc), section = String(a.section || d.section);
      if (!name) refuse("Give the dish a name.");
      if (!SECTION_IDS.has(section)) refuse("Choose a section of the menu.");
      // Only what differs from menu-data.js is kept, so a later change there still shows
      const e = {};
      if (name !== d.name) e.name = name;
      if (desc !== (d.desc || "")) e.desc = desc;
      if (section !== d.section) e.section = section;
      if (typeof a.veg === "boolean" && a.veg !== !!d.veg) e.veg = a.veg;
      if (typeof a.favorite === "boolean" && a.favorite !== !!d.favorite) e.favorite = a.favorite;
      // On the limited menu: as sent, else as it was
      const limited = typeof a.limited === "boolean" ? a.limited : edits.get(d.id)?.limited ?? !!d.limited;
      if (limited !== !!d.limited) e.limited = limited;
      // Can be made gluten-free: as sent, else as it was
      const gf = typeof a.gf === "boolean" ? a.gf : edits.get(d.id)?.gf ?? !!d.gf;
      if (gf !== !!d.gf) e.gf = gf;
      const pages = pagesFrom(a);
      Object.assign(e, pages);
      await setMenuEdit(env, d.id, Object.keys(e).length ? e : null);
      if (Array.isArray(a.addOns)) await setDishAddOns(env, edits, d.id, a.addOns);
      if (typeof a.dressing === "boolean") await setDishDressing(env, edits, d.id, a.dressing);
      words = pagesWords(name, pages) || `Saved ${name} on the website menu`;
      break;
    }
    case "add": {
      const ref = String(a.ref || "");
      const c = byRef.get(ref);
      if (!c || c.gone || c.kind !== "item") refuse("That item isn't on the Clover menu anymore. Tap Refresh from Clover.");
      if (!usable(c)) refuse(`Clover doesn't have a set price for ${c.name}, so it can't go on the website. Give it a price in Clover first.`);
      const section = String(a.section || "");
      if (!SECTION_IDS.has(section)) refuse("Choose a section of the menu.");
      const name = clean(a.name, TEXT.name) || c.name;
      const pages = pagesFrom(a);
      const limited = typeof a.limited === "boolean" ? a.limited : !!edits.get("new:" + ref)?.limited;
      const gf = typeof a.gf === "boolean" ? a.gf : !!edits.get("new:" + ref)?.gf;
      await setMenuEdit(env, "new:" + ref, { section, name, desc: clean(a.desc, TEXT.desc), veg: a.veg === true, favorite: a.favorite === true, hidden: !!pages.hidden, ...pageFlags(pages), ...(limited ? { limited: true } : {}), ...(gf ? { gf: true } : {}) });
      await setMenuEdit(env, "ignore:" + ref, null);
      // An add-on made from this item is a dish now
      await setMenuEdit(env, "newaddon:" + ref, null);
      edits.delete("newaddon:" + ref);
      if (Array.isArray(a.addOns)) await setDishAddOns(env, edits, addedId(ref), a.addOns);
      if (typeof a.dressing === "boolean") await setDishDressing(env, edits, addedId(ref), a.dressing);
      words = pagesWords(name, pages) || `Put ${name} on the website menu (${money(c.price / 100)}, from Clover)`;
      break;
    }
    case "remove": {
      const ref = String(a.ref || "");
      const had = edits.get("new:" + ref);
      if (!had) refuse("That dish isn't on the website menu.");
      await setMenuEdit(env, "new:" + ref, null);
      words = `Took ${had.name || byRef.get(ref)?.name || "a dish"} off the website menu`;
      break;
    }
    case "addon": {
      const x = addOnList(edits).find((o) => o.id === String(a.id || ""));
      if (!x) refuse("That add-on isn't on the website anymore.");
      const name = clean(a.name, TEXT.addOn);
      if (!name) refuse("Give the add-on a name.");
      const dishes = dishList(a.dishes, edits);
      await saveAddOn(env, edits, x, name, dishes);
      words = `Saved the ${name} add-on: ${dishCount(dishes.length)}`;
      break;
    }
    case "addAddon": {
      const ref = String(a.ref || "");
      const c = byRef.get(ref);
      if (!c || c.gone) refuse("That item isn't on the Clover menu anymore. Tap Refresh from Clover.");
      if (!usable(c)) refuse(`Clover doesn't have a set price for ${c.name}, so it can't be an add-on yet. Give it a price in Clover first.`);
      const name = clean(a.name, TEXT.addOn) || c.name.slice(0, TEXT.addOn);
      edits.delete("new:" + ref); // not a dish anymore, so not a dish it can go with
      const dishes = dishList(a.dishes, edits);
      await setMenuEdit(env, "newaddon:" + ref, { name, dishes });
      // A dish added from this item is an add-on now
      await setMenuEdit(env, "new:" + ref, null);
      await setMenuEdit(env, "ignore:" + ref, null);
      words = `Made ${name} an add-on (${money(c.price / 100)}, from Clover): ${dishCount(dishes.length)}`;
      break;
    }
    case "removeAddon": {
      const x = addOnList(edits).find((o) => o.id === String(a.id || "") && !o.builtIn);
      if (!x) refuse("That add-on isn't on the website anymore.");
      await setMenuEdit(env, "newaddon:" + x.ref, null);
      words = `Took the ${x.name} add-on off the website`;
      break;
    }
    case "upgrade": {
      // A side to trade up to, offered or not (its price comes from its Clover item, linked like any price)
      const u = UPGRADES.find((x) => x.id === String(a.id || ""));
      if (!u) refuse("That isn't on the website menu.");
      await setMenuEdit(env, "upgrade:" + u.id, a.on === false ? { off: true } : null);
      words = a.on === false ? `Stopped offering the ${u.name} upgrade` : `Offering the ${u.name} upgrade in place of the ${u.instead.toLowerCase()}`;
      break;
    }
    case "dressings": {
      // The whole list, in order (each offered or not), and the dishes that come with a choice of one
      const list = nameList(a.list, MAX_DRESSINGS, "dressings", TEXT.dressing, refuse);
      const dishes = dishList(a.dishes, edits);
      await setMenuEdit(env, DRESSINGS_KEY, { list, dishes });
      const on = list.filter((x) => !x.off).length;
      words = `Saved the salad dressings: ${on ? `${on} offered` : "none offered"}, ${dishes.length ? `with ${dishes.length} dish${dishes.length === 1 ? "" : "es"}` : "with no dishes"} and the house salad side`;
      break;
    }
    case "pad": {
      // One of the order pad's lists (lib/pad.js), whole and in order: the notes a tap away, or what a drink or a dish comes in
      const notes = a.list === "notes", c = CHOICES.find((x) => x.id === a.list);
      if (!notes && !c) refuse("That isn't one of the order pad's lists.");
      const list = nameList(a.items, MAX_LIST, notes ? "notes" : "choices", notes ? MAX_QUICK_NOTE : MAX_CHOICE, refuse);
      // A line's notes are kept with commas between them (floor/Choices.tsx)
      if (notes && list.some((x) => x.name.includes(","))) refuse("Leave out the comma: add each note by itself.");
      const { orderPad = {} } = await getSettings(env);
      await setSetting(env, "orderPad", notes ? { ...orderPad, notes: list } : { ...orderPad, choices: { ...orderPad.choices, [c.id]: list } });
      const on = list.filter((x) => !x.off).map((x) => x.name), off = list.filter((x) => x.off).map((x) => x.name);
      words = `Order pad, ${notes ? "quick notes" : c.title.toLowerCase()}: ${on.join(", ") || "none"}${off.length ? ` (not offered now: ${off.join(", ")})` : ""}`;
      break;
    }
    case "limited": {
      // The dishes on the limited menu, all at once (ids: every dish that's on it)
      const want = new Set(dishList(a.ids, edits));
      const s = await getSettings(env);
      const set = limitedFrom(s, tehachapiNow(nowFor(env)).date);
      if (set && !want.size) refuse(set.on ? "The limited menu is on, so keep at least one dish on it, or switch back to the full menu first." : `The limited menu is planned for ${dayWords(set.from)}, so keep at least one dish on it, or take it off the plan first.`);
      await setFlagFor(env, edits, "limited", want);
      words = want.size ? `Saved the limited menu: ${want.size} dish${want.size === 1 ? "" : "es"}` : "Emptied the limited menu";
      break;
    }
    case "glutenFree": {
      // The dishes that can be made gluten-free, all at once (ids: every one that can)
      if (!GLUTEN_FREE) refuse("Gluten-free isn't set up on the website menu.");
      const want = new Set(dishList(a.ids, edits));
      await setFlagFor(env, edits, "gf", want);
      words = want.size ? `Saved the gluten-free dishes: ${want.size} dish${want.size === 1 ? "" : "es"} can be made gluten-free` : "No dish is marked gluten-free now";
      break;
    }
    case "delete": {
      // Gone from the menu page, the pickup page and the Menu tab's list; kept so it can be put back
      if (a.ref) {
        const ref = String(a.ref);
        const e = edits.get("new:" + ref);
        if (!e || e.deleted) refuse("That dish isn't on the menu anymore.");
        await setMenuEdit(env, "new:" + ref, { ...e, deleted: true });
        words = `Deleted ${e.name || byRef.get(ref)?.name || "a dish"} from the menu`;
      } else {
        const d = DISH_BY_ID.get(String(a.id));
        const e = d ? edits.get(d.id) || {} : null;
        if (!d || e.deleted) refuse("That dish isn't on the menu anymore.");
        await setMenuEdit(env, d.id, { ...e, deleted: true });
        words = `Deleted ${e.name || d.name} from the menu`;
      }
      break;
    }
    case "restore": {
      // A deleted dish back on the menu, as it was before it was deleted
      const key = a.ref ? "new:" + String(a.ref) : String(a.id || "");
      const e = edits.get(key);
      if (!e?.deleted || (!a.ref && !DISH_BY_ID.has(key))) refuse("That dish isn't deleted.");
      const { deleted: _d, ...rest } = e;
      await setMenuEdit(env, key, a.ref || Object.keys(rest).length ? rest : null);
      words = `Put ${e.name || (a.ref ? byRef.get(String(a.ref))?.name : DISH_BY_ID.get(key)?.name) || "a dish"} back on the menu`;
      break;
    }
    case "limitedMenu": {
      // The pickup page with only the dishes on the limited menu (and tonight's specials): from tonight or a
      // day to come (from), through its last day (until; none: until switched back)
      const now = nowFor(env), today = tehachapiNow(now).date, last = addDays(today, MAX_LIMITED_DAYS);
      const was = limitedFrom(await getSettings(env), today);
      if (a.on === true) {
        const n = limitedCount(await saveOverlay(env));
        if (!n) refuse("No dish that can be ordered online is on the limited menu yet. Choose the dishes first.");
        const day = (v, first, what) => {
          if (v == null || v === "") return "";
          if (!isDate(String(v)) || v < first || v > last) refuse(`Pick a ${what} from ${first > today ? dayWords(first) : "today"} to ${dayWords(last)}.`);
          return String(v);
        };
        const from = day(a.from, today, "first day") || today, until = day(a.until, from, "last day"), later = from > today;
        await setSetting(env, "limitedMenu", { on: true, ...(later ? { from } : {}), ...(until ? { until } : {}), ...(was?.on && !later ? { at: was.at, who: was.who } : { at: now.toISOString(), who }) });
        const days = until > from ? ` through ${dayWords(until)}` : "";
        words = later ? `Planned the limited menu for ${dayWords(from)}${days || (until ? "" : " on")} (${n} dish${n === 1 ? "" : "es"})${was?.on ? ", with the full menu until then" : ""}`
          : was?.on ? `The limited menu is on ${days ? days.trim() : until ? "for tonight only" : "until you switch back"}`
          : `Switched online pickup to the limited menu${days || (until ? " for tonight" : "")} (${n} dish${n === 1 ? "" : "es"})`;
      } else {
        if (!was) refuse("Online pickup already has the full menu.");
        await setSetting(env, "limitedMenu", null);
        words = was.on ? "Switched online pickup back to the full menu" : `Took the limited menu off the plan (it was for ${dayWords(was.from)}${was.until > was.from ? ` through ${dayWords(was.until)}` : ""})`;
      }
      break;
    }
    case "ignore": {
      const ref = String(a.ref || "");
      const c = byRef.get(ref);
      if (!c) refuse("That item isn't on the Clover menu.");
      await setMenuEdit(env, "ignore:" + ref, a.on === false ? null : { at: new Date().toISOString() });
      words = a.on === false ? `Showing ${c.name} under "In Clover, not on the website" again` : `Marked ${c.name} as not for the website`;
      break;
    }
    default:
      refuse("Unknown change.");
  }
  if (a.action !== "sync") await saveOverlay(env);
  await addLog(env, who, words);
  return words;
}
