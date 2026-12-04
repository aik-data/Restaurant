/*
 * One menu: Clover runs the prices, the website runs how the menu looks.
 * (site/src/lib/menu-live.js explains the idea and lays the result over the menu.)
 *
 * Every hour, and when the owners tap "Refresh from Clover", the menu
 * in Clover is copied into clover_items. Each website price (a dish, a wine's
 * glass or bottle price, an add-on) can be linked to a Clover item or
 * modifier in menu_links: by the owners in the kitchen app's Menu tab, or by
 * itself when the names are exactly the same. The owners' other changes are
 * in menu_edits:
 *   "<dish id>"     { name, desc, section, veg, favorite, hidden | offMenu | offPickup }: only what differs from menu-data.js
 *   "new:<ref>"     a dish added from Clover: { section, name, desc, veg, favorite, hidden, offMenu?, offPickup? }
 * hidden: on neither page; offMenu: on the pickup page only; offPickup: on the menu page only.
 *   "ignore:<ref>"  a Clover item that isn't for the website (an open item, a server's button)
 * Each time any of it changes, the overlay is worked out again and saved as
 * the "menuOverlay" setting, which GET /status sends to the website (live.menu).
 *
 * Prices only come from Clover while the owners have "Prices from Clover" on
 * (the "menuFromClover" setting). Then a linked dish whose Clover item is gone
 * is hidden from the website, and flagged in the Menu tab. A Clover price
 * that's $0 or set at the register (variable) is never used.
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { bareName, menuSlots, slug } from "../../site/src/lib/menu-live.js";
import { cloverMenu } from "./clover.js";
import { addLog, cloverItems, getSettings, menuEdits, menuLinks, saveCloverItems, setMenuEdit, setMenuLink, setSetting } from "./store.js";
import { clean, money } from "./shared.js";

const SLOTS = menuSlots(DATA);
const SLOT_BY_ID = new Map(SLOTS.map((s) => [s.slot, s]));
const DISHES = DATA.menu.flatMap((s) => s.items.map((it) => ({ ...it, id: it.id || slug(it.name), section: s.id })));
const DISH_BY_ID = new Map(DISHES.map((d) => [d.id, d]));
const SECTIONS = DATA.menu.map((s) => ({ id: s.id, title: s.title }));
const SECTION_IDS = new Set(SECTIONS.map((s) => s.id));

/** A dish added from Clover gets an id from its Clover id, so carts and sold-out lists keep working */
export const addedId = (ref) => "c-" + slug(String(ref).split(":")[1] || ref);
const usable = (c) => !!c && !c.gone && c.priceType === "FIXED" && c.price > 0;
const cloverReadable = (env) => !!(env.CLOVER_MERCHANT_ID && env.CLOVER_API_TOKEN);

/**
 * The overlay the website lays over menu-data.js (lib/menu-live.js withMenu).
 * links: slot -> { ref }; clover: rows; edits: key -> change; on: prices from Clover.
 */
export function overlayFrom({ links, clover, edits, on }) {
  const byRef = new Map(clover.map((c) => [c.ref, c]));
  const dishes = {}, addOns = {}, added = [];
  const dish = (id) => (dishes[id] ||= {});
  for (const [key, e] of edits) {
    if (key.includes(":") || !DISH_BY_ID.has(key)) continue;
    const d = {};
    for (const f of ["name", "desc", "section"]) if (typeof e[f] === "string") d[f] = e[f];
    for (const f of ["veg", "favorite", "hidden", "offMenu", "offPickup"]) if (typeof e[f] === "boolean") d[f] = e[f];
    if (Object.keys(d).length) Object.assign(dish(key), d);
  }
  if (on) {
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
      else if (s.kind === "dishAddOn") (dish(s.dish).addOns ||= {})[s.slot.split("+")[1]] = p;
      else if (s.kind === "addOn") addOns[s.slot.slice("addon:".length)] = p;
    }
  }
  for (const [key, e] of edits) {
    if (!key.startsWith("new:") || e.hidden) continue;
    const c = byRef.get(key.slice(4));
    if (!usable(c) || !SECTION_IDS.has(e.section)) continue;
    added.push({ id: addedId(c.ref), section: e.section, name: e.name || c.name, desc: e.desc || "", price: c.price / 100, veg: !!e.veg, favorite: !!e.favorite, ...pageFlags(e) });
  }
  return { dishes, addOns, added };
}

/** Works the overlay out again and saves it for GET /status */
export async function saveOverlay(env) {
  const [links, clover, edits, s] = await Promise.all([menuLinks(env), cloverItems(env), menuEdits(env), getSettings(env)]);
  const overlay = overlayFrom({ links, clover, edits, on: !!s.menuFromClover?.on });
  await setSetting(env, "menuOverlay", overlay);
  return overlay;
}

/**
 * Links each website price that isn't linked yet to the one Clover item with
 * exactly its name (add-ons look for a Clover modifier first). Never one the
 * owners unlinked on purpose, and never when two Clover items have the name.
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
  let n = 0;
  for (const s of SLOTS) {
    if (links.has(s.slot)) continue;
    const same = [...new Set(s.names.flatMap((name) => byName.get(bareName(name)) || []))];
    const addOn = s.kind === "addOn" || s.kind === "dishAddOn";
    const mods = same.filter((c) => c.kind === "modifier"), items = same.filter((c) => c.kind === "item");
    const pick = addOn ? (mods.length === 1 ? mods[0] : !mods.length && items.length === 1 ? items[0] : null) : items.length === 1 ? items[0] : null;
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

/* ---------- the Menu tab ---------- */

/** Everything the Menu tab shows */
export async function menuScreen(env) {
  const [links, clover, edits, s] = await Promise.all([menuLinks(env), cloverItems(env), menuEdits(env), getSettings(env)]);
  return {
    ready: cloverReadable(env),
    on: !!s.menuFromClover?.on,
    sync: s.cloverMenuSync || null,
    sections: SECTIONS,
    dishes: DISHES.map((d) => ({ id: d.id, section: d.section, name: d.name, desc: d.desc || "", veg: !!d.veg, favorite: !!d.favorite, alcohol: !!d.alcohol, edit: edits.get(d.id) || null })),
    slots: SLOTS.map((x) => ({ slot: x.slot, kind: x.kind, dish: x.dish, label: x.label, names: x.names, price: x.price, link: links.get(x.slot) || null })),
    added: [...edits].filter(([k]) => k.startsWith("new:")).map(([k, e]) => ({ ref: k.slice(4), id: addedId(k.slice(4)), ...e })),
    ignored: [...edits.keys()].filter((k) => k.startsWith("ignore:")).map((k) => k.slice(7)),
    clover,
  };
}

const TEXT = { name: 80, desc: 300 };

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

/**
 * A change from the Menu tab. Returns the words for the kitchen log
 * ("Linked Chicken Marsala to Clover's Chicken Marsala ($27)"); refuse() throws.
 */
export async function menuChange(env, who, a, refuse) {
  const clover = await cloverItems(env);
  const byRef = new Map(clover.map((c) => [c.ref, c]));
  const s = await getSettings(env);
  let words;
  switch (a.action) {
    case "sync": {
      const r = await syncMenu(env);
      if (!r.ok) refuse(r.error);
      words = `Refreshed the menu from Clover (${r.items} item${r.items === 1 ? "" : "s"})`;
      break;
    }
    case "switch": {
      const on = a.on === true;
      if (on && !s.cloverMenuSync?.at) refuse("Read the menu from Clover first: tap Refresh from Clover.");
      await setSetting(env, "menuFromClover", { on, at: new Date().toISOString(), who });
      words = on ? "Turned on prices from Clover: the website now charges Clover's prices for linked dishes" : "Turned off prices from Clover: the website charges its own prices again";
      break;
    }
    case "link": {
      const slot = SLOT_BY_ID.get(String(a.slot));
      if (!slot) refuse("That price isn't on the website menu.");
      const ref = String(a.ref || "");
      if (ref) {
        const c = byRef.get(ref);
        if (!c || c.gone) refuse("That item isn't on the Clover menu anymore. Tap Refresh from Clover.");
        await setMenuLink(env, slot.slot, ref, false);
        words = `Linked ${slot.label} to Clover's ${c.name}${c.priceType === "FIXED" ? ` (${money(c.price / 100)})` : ""}`;
      } else {
        await setMenuLink(env, slot.slot, "", false);
        words = `Unlinked ${slot.label} from Clover: the website price is used`;
      }
      break;
    }
    case "edit": {
      const d = DISH_BY_ID.get(String(a.id));
      if (!d) refuse("That dish isn't on the website menu.");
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
      const pages = pagesFrom(a);
      Object.assign(e, pages);
      await setMenuEdit(env, d.id, Object.keys(e).length ? e : null);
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
      await setMenuEdit(env, "new:" + ref, { section, name, desc: clean(a.desc, TEXT.desc), veg: a.veg === true, favorite: a.favorite === true, hidden: !!pages.hidden, ...pageFlags(pages) });
      await setMenuEdit(env, "ignore:" + ref, null);
      words = pagesWords(name, pages) || `Put ${name} on the website menu (${money(c.price / 100)}, from Clover)`;
      break;
    }
    case "remove": {
      const ref = String(a.ref || "");
      const had = (await menuEdits(env)).get("new:" + ref);
      if (!had) refuse("That dish isn't on the website menu.");
      await setMenuEdit(env, "new:" + ref, null);
      words = `Took ${had.name || byRef.get(ref)?.name || "a dish"} off the website menu`;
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
