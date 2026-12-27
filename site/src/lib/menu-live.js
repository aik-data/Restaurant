/*
 * One menu for the website and Clover: Clover runs the prices, the website
 * runs how the menu looks.
 *
 * menu-data.js has the menu as the website shows it, without prices. In the
 * kitchen app's Menu tab, the owners link each dish (each wine's glass and
 * bottle, and each add-on) to its item in Clover, once, and the price is
 * whatever Clover says. A price that isn't linked (or whose Clover item has
 * no set price) isn't there: the dish shows without a price and can't be
 * ordered online, and an add-on isn't offered. The Menu tab also changes the words
 * (name, description, section, vegetarian and favorite tags), chooses which
 * page each dish shows on (the menu page, the pickup page, both or neither),
 * adds dishes that are in Clover but not on the website yet, and runs the
 * add-ons (which dishes each one goes with, and more add-ons made from Clover
 * items: White Sauce, Meat Ball...) and the salad dressings (free, so not in
 * Clover: the list, and which salads come with a choice of one).
 *
 * The backend (worker/src/menu.js) boils all of that down to an "overlay" and
 * sends it with the live settings (GET /status, as live.menu). withMenu() lays
 * it over menu-data.js the same way on the website and on the server, so the
 * price on the page is the price charged. Without it (before the live
 * settings load, or with no backend), there are no prices.
 *
 *   overlay = {
 *     v: 7,
 *     dishes: { "<dish id>": { price?, prices?: { Glass: 9 },
 *                             name?, desc?, section?, veg?, favorite?,
 *                             hidden?, offMenu?, offPickup?, limited?, gf? } },
 *     addOns: [{ id: "chicken", name: "Chicken", price: 6, dishes: ["chicken-marsala", ...] }],
 *     added: [{ id, section, name, desc, price, veg, favorite, offMenu?, offPickup?, limited?, gf? }],
 *     dressings: { names: ["Ranch", ...], dishes: ["house-salad", ...] },
 *     upgrades: [{ id: "caesar-salad", price: 4 }],
 *     glutenFree: { price: 4 },
 *   }
 * gf: can be made gluten-free (marked GF on the menu; ordered that way online for
 * glutenFree.price, Clover's, once it has one). A dish the owners deleted is
 * hidden (worker/src/menu.js keeps it so it can be put back).
 * addOns: only the ones with a price, in the order customers see them.
 * dressings: the ones offered, in order, and the salads that come with a
 * choice of one (the house salad an entrée comes with always does).
 * upgrades: the sides customers can trade up to that have a price and are
 * offered (the Caesar in place of the house salad, menu-data.js servedWith).
 * hidden: on neither page; offMenu: not on the menu page (pickup only);
 * offPickup: not on the pickup page (menu page only). limited: on the limited
 * menu (the pickup page while the owners have it on, lib/pickup.js; the printed
 * Limited Menu).
 *
 * What's in stock is separate (set in the kitchen app's Menu tab, live.js):
 * live.soldOut dishes are marked sold out on the pickup page (the menu page shows them as usual), and
 * live.outOfStock dishes are on neither page until they're back.
 *
 * Plain JavaScript (no TypeScript) because the Worker imports it too.
 */

/** "Bolognese Lasagna" -> "bolognese-lasagna": a dish's id in carts, sold-out lists and links */
export function slug(name) {
  return String(name)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** $6, $6.50 */
export const priceText = (n) => "$" + (Number.isInteger(n) ? String(n) : n.toFixed(2));
const orList = (xs) => (xs.length > 1 ? xs.slice(0, -1).join(", ") + " or " + xs[xs.length - 1] : xs[0] || "");
const num = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** The menu as menu-data.js has it, before any overlay (data may already have one laid over it) */
const baseOf = (data) => data.base || { menu: data.menu, addOns: data.pickup?.addOns, dressings: data.pickup?.dressings, servedWith: data.pickup?.servedWith, glutenFree: data.pickup?.glutenFree };

/** The gluten-free option in menu-data.js: { name: "Gluten-free", names: [its Clover names] }, or null */
export function builtInGlutenFree(data) {
  const g = baseOf(data).glutenFree;
  return g ? { name: String(g.name || "Gluten-free"), names: (g.names || []).map(String) } : null;
}
/** The gluten-free price's slot (linked to its Clover item like any price) */
export const GLUTEN_FREE_SLOT = "option:gluten-free";

/**
 * The sides to trade up to in menu-data.js, each in place of another side:
 * [{ id: "caesar-salad", name: "Caesar salad", instead: "House salad", names: [its Clover names] }]
 */
export function builtInUpgrades(data) {
  return (baseOf(data).servedWith?.upgrades || []).map((u) => ({ id: u.id || slug(u.name), name: u.name, instead: u.instead, names: u.names || [] }));
}

/**
 * The salad dressings in menu-data.js, until the owners change them in the Menu tab:
 * { names, side: the side that comes with one ("House salad"), dishes: the salads that do }
 */
export function builtInDressings(data) {
  const d = baseOf(data).dressings || {};
  return { names: (d.names || []).map(String), side: String(d.side || ""), dishes: (d.dishes || []).map(String) };
}

/**
 * The add-ons in menu-data.js, each with the dishes it goes with until the
 * owners choose in the Menu tab: [{ id: "chicken", name: "Chicken", dishes: [dish ids] }]
 */
export function builtInAddOns(data) {
  const base = baseOf(data);
  return (base.addOns || []).map((a) => ({
    id: a.id || slug(a.name),
    name: a.name,
    dishes: base.menu.flatMap((s) => s.items.map((it) => it.id || slug(it.name)).filter((id) => (a.sections || []).includes(s.id) || (a.dishes || []).includes(id))),
  }));
}

/** Is a dish (its overlay entry, or an added dish) left off this page? */
const offPage = (e, page) => !!e.hidden || (page === "menu" && !!e.offMenu) || (page === "pickup" && !!e.offPickup);

/**
 * The menu with the overlay laid over it: Clover's prices (none without an
 * overlay), the owners' words and pages, each dish's add-ons
 * (addOns: [{ id, name, price }]), and the wording that carries their prices:
 * an add-on every dish in a section has goes under the section's title
 * ("Add chicken $6 or shrimp $8"), the rest after the dish's description
 * ("Add white sauce +$4."). A salad that comes with a choice of dressing has
 * the dressings (dressings: ["Ranch", ...]); a section where most dishes do
 * says "Dressings: Sweet Italian, Ranch or Caesar" under its title, and a
 * dish elsewhere says "Choice of dressing.". A side to trade up to that has a
 * price is said under the sections served with a side ("Upgrade to a Caesar
 * salad +$4").
 * page: "menu" or "pickup" leaves out the dishes the owners keep off that page;
 * without it, every dish that's on either page is there. keep: only the dishes
 * it says yes to (in stock, on the limited menu...), so the wording that goes
 * under a section's title counts only the dishes shown in it.
 * Returns the data with `menu` replaced, `addOns` (every add-on with a
 * price), `dressings` ({ names, side }: the dressings offered, and the side
 * that comes with one), `upgrades` (the sides to trade up to that are
 * offered: [{ id, name, instead, price }]) and `glutenFree` ({ name, price }:
 * price null until Clover has one; null with no gluten-free option); `base` keeps the original, so
 * laying a newer overlay over the result starts from scratch.
 */
export function withMenu(data, overlay, page, keep = null) {
  if (keep || !overlay || typeof overlay !== "object") return layOver(data, overlay, page, keep);
  // Laid over once for each page while the overlay is the same one (never changed by who asks)
  let kept = laid.get(overlay);
  if (kept?.data !== data) laid.set(overlay, (kept = { data, pages: new Map() }));
  if (!kept.pages.has(page)) kept.pages.set(page, layOver(data, overlay, page, null));
  return kept.pages.get(page);
}
const laid = new WeakMap();

function layOver(data, overlay, page, keep) {
  const base = baseOf(data);
  const o = overlay && typeof overlay === "object" ? overlay : {};
  const edits = o.dishes || {};
  // Each add-on with its Clover price (the overlay has only those) and the dishes it goes with
  const addOns = (Array.isArray(o.addOns) ? o.addOns : [])
    .filter((a) => a && a.id && a.name && num(a.price) && Array.isArray(a.dishes))
    .map((a) => ({ id: String(a.id), name: String(a.name), price: a.price, dishes: new Set(a.dishes.map(String)) }));
  const addOnsOf = (id) => addOns.filter((a) => a.dishes.has(id)).map(({ id, name, price }) => ({ id, name, price }));
  // The salad dressings: the owners' (the overlay has the ones offered), else menu-data.js's
  const plain = builtInDressings(data);
  const od = o.dressings && Array.isArray(o.dressings.names) && Array.isArray(o.dressings.dishes) ? o.dressings : null;
  const dressings = { names: (od ? od.names : plain.names).map(String).filter(Boolean), side: plain.side };
  const dressed = new Set((od ? od.dishes : plain.dishes).map(String));
  const dressingsOf = (id) => (dressings.names.length && dressed.has(id) ? { dressings: [...dressings.names] } : {});
  // The sides to trade up to, with their Clover prices (the overlay has only the ones offered)
  const upPrices = new Map((Array.isArray(o.upgrades) ? o.upgrades : []).filter((u) => u && num(u.price)).map((u) => [String(u.id), u.price]));
  const upgrades = builtInUpgrades(data).filter((u) => upPrices.has(u.id)).map(({ id, name, instead }) => ({ id, name, instead, price: upPrices.get(id) }));
  // Gluten-free: the dishes that can be made that way are marked gf; its price is Clover's (none: not offered online)
  const gfBase = builtInGlutenFree(data);
  const glutenFree = gfBase ? { name: gfBase.name, price: num(o.glutenFree?.price) && o.glutenFree.price > 0 ? o.glutenFree.price : null } : null;
  const servedHere = new Set(base.servedWith?.sections || []);
  const sections = base.menu.map((s) => ({ ...s, items: [] }));
  const byId = new Map(sections.map((s) => [s.id, s]));
  for (const s of base.menu) {
    for (const it of s.items) {
      const id = it.id || slug(it.name);
      const e = edits[id] || {};
      if (offPage(e, page) || (!page && e.offMenu && e.offPickup)) continue;
      const item = { ...it, id };
      if (typeof e.name === "string" && e.name.trim()) item.name = e.name.trim();
      if (typeof e.desc === "string") item.desc = e.desc;
      if (typeof e.veg === "boolean") item.veg = e.veg;
      if (typeof e.favorite === "boolean") item.favorite = e.favorite;
      if (typeof e.limited === "boolean") item.limited = e.limited;
      if (typeof e.gf === "boolean") item.gf = e.gf;
      if (!item.gf) delete item.gf;
      // Prices only from Clover: null (no price) when the overlay has none
      item.price = num(e.price) ? e.price : null;
      if (it.sizes) item.prices = it.sizes.filter((l) => num(e.prices?.[l])).map((l) => ({ label: l, price: e.prices[l] }));
      const extras = addOnsOf(id);
      if (extras.length) item.addOns = extras;
      Object.assign(item, dressingsOf(id));
      (byId.get(e.section) || byId.get(s.id)).items.push(item);
    }
  }
  for (const a of Array.isArray(o.added) ? o.added : []) {
    const sec = byId.get(a?.section);
    if (!sec || !a.id || !a.name || !num(a.price) || offPage(a, page) || (!page && a.offMenu && a.offPickup)) continue;
    const extras = addOnsOf(String(a.id));
    sec.items.push({ id: String(a.id), name: String(a.name), desc: String(a.desc || ""), price: a.price, ...(a.veg ? { veg: true } : {}), ...(a.favorite ? { favorite: true } : {}), ...(a.limited ? { limited: true } : {}), ...(a.gf ? { gf: true } : {}), ...(extras.length ? { addOns: extras } : {}), ...dressingsOf(String(a.id)) });
  }
  if (keep) for (const s of sections) s.items = s.items.filter(keep);
  // The wording that carries the add-ons' prices follows them, and the dressings' follows the list
  const has = (it, a) => !!it.addOns?.some((x) => x.id === a.id);
  for (const s of sections) {
    if (upgrades.length && servedHere.has(s.id)) s.subtitle = [s.subtitle, ...upgrades.map((u) => `Upgrade to a ${u.name} +${priceText(u.price)}`)].filter(Boolean).join(" · ");
    const dressedHere = s.items.filter((it) => it.dressings).length * 2 > s.items.length;
    if (dressedHere) s.subtitle = [s.subtitle, `Dressings: ${orList(dressings.names)}`].filter(Boolean).join(" · ");
    for (const it of s.items) if (it.dressings && !dressedHere) it.desc = [it.desc, "Choice of dressing."].filter(Boolean).join(" ");
    const common = s.items.length > 1 ? addOns.filter((a) => s.items.every((it) => has(it, a))) : [];
    if (common.length) {
      const t = "Add " + orList(common.map((a) => `${a.name.toLowerCase()} ${priceText(a.price)}`));
      s.subtitle = s.subtitle ? `${s.subtitle} · ${t}` : t;
    }
    for (const it of s.items) {
      const own = (it.addOns || []).filter((x) => !common.some((a) => a.id === x.id));
      if (own.length) it.desc = [it.desc, `Add ${orList(own.map((a) => `${a.name.toLowerCase()} +${priceText(a.price)}`))}.`].filter(Boolean).join(" ");
    }
  }
  return { ...data, base, menu: sections, addOns: addOns.map(({ id, name, price }) => ({ id, name, price })), dressings, upgrades, glutenFree };
}

/**
 * The menu page as it is right now: the dishes the owners show on it, without
 * the ones out of stock. A section with nothing left in it is left out.
 * Dishes sold out tonight stay on it as usual (only the pickup page marks
 * them): someone browsing the menu should still come in.
 */
export function menuPage(data, live) {
  const out = new Set(live?.outOfStock || []);
  return withMenu(data, live?.menu || null, "menu", (it) => !out.has(it.id)).menu.filter((s) => s.items.length);
}

/**
 * The limited menu as it prints: the dishes on it that are on either page and
 * in stock, by section (a section with none of them is left out).
 */
export function limitedPage(data, live) {
  const out = new Set(live?.outOfStock || []);
  return withMenu(data, live?.menu || null, undefined, (it) => !!it.limited && !out.has(it.id)).menu.filter((s) => s.items.length);
}

/**
 * Every price on the menu, each from its Clover item, as the Menu tab lists them:
 *   slot: "chicken-marsala" (a dish), "da-vinci-chianti|Glass" (one of a wine's sizes),
 *         "addon:chicken" (an add-on in menu-data.js; the ones the owners make from a
 *         Clover item take that item's price, worker/src/menu.js), "upgrade:caesar-salad"
 *         (a side to trade up to, in place of the house salad)
 *   names: what it might be called in Clover, for matching (a wine's bottle
 *          may be called just the wine's name)
 */
/** The menu section of sides: their prices may come from an add-on's Clover modifier */
export const SIDES = "sides";

export function menuSlots(data) {
  const base = baseOf(data);
  const out = [];
  for (const s of base.menu) {
    for (const it of s.items) {
      const id = it.id || slug(it.name);
      const common = { dish: id, section: s.id, dishName: it.name, alcohol: !!it.alcohol };
      if (it.sizes?.length) {
        for (const l of it.sizes) {
          const names = [`${it.name} ${l}`, `${l} ${it.name}`, ...(l === "Bottle" ? [it.name] : [])];
          out.push({ ...common, slot: `${id}|${l}`, kind: "size", label: `${it.name}, ${l.toLowerCase()}`, names });
        }
      } else {
        // A side may be called "Side Marinara" or "Marinara Side" in Clover
        const side = s.id === SIDES ? [it.name, ...(it.clover || [])].flatMap((n) => [`Side ${n}`, `${n} Side`, `Side of ${n}`]) : [];
        out.push({ ...common, slot: id, kind: "dish", label: it.name, names: [it.name, ...(it.clover || []), ...side] });
      }
    }
  }
  for (const a of builtInAddOns(data)) {
    out.push({ dish: "", section: "", dishName: "", alcohol: false, slot: `addon:${a.id}`, kind: "addOn", label: `Add ${a.name.toLowerCase()}`, names: [a.name, `add ${a.name}`] });
  }
  for (const u of builtInUpgrades(data)) {
    out.push({ dish: "", section: "", dishName: "", alcohol: false, slot: `upgrade:${u.id}`, kind: "upgrade", label: `${u.name} upgrade`, names: [...u.names, `${u.name} upgrade`] });
  }
  const gf = builtInGlutenFree(data);
  if (gf) out.push({ dish: "", section: "", dishName: "", alcohol: false, slot: GLUTEN_FREE_SLOT, kind: "glutenFree", label: `${gf.name} upcharge`, names: [...gf.names, gf.name] });
  return out;
}

/* ---------- matching names ---------- */

/** "Chicken a la Cacciatore!" -> "chicken a la cacciatore"; "Spaghetti & Meatballs" -> "spaghetti and meatballs" */
export function normName(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const STOP = new Set(["a", "an", "the", "and", "of", "with", "w", "la", "al", "alla", "di", "add"]);
const words = (s) => normName(s).split(" ").filter((w) => w && !STOP.has(w)).map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w));
// "parm" is "parmesan", "fett" is "fettuccine": a word of 4 letters or more that starts the other counts
const sameWord = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

/** How alike two names are, 0 to 1 (shared words, allowing for short forms on a register) */
export function nameScore(a, b) {
  const x = words(a), y = words(b);
  if (!x.length || !y.length) return 0;
  const used = new Set();
  let shared = 0;
  for (const w of x) {
    const j = y.findIndex((v, i) => !used.has(i) && sameWord(w, v));
    if (j >= 0) { used.add(j); shared++; }
  }
  return (2 * shared) / (x.length + y.length);
}

/** A name as sameName() compares it: "Add Chicken!" -> "chicken" */
export const bareName = (s) => normName(s).replace(/^add /, "");

/** Exactly the same name, ignoring case, punctuation, accents and a leading "Add" */
export function sameName(slot, name) {
  const n = bareName(name);
  return slot.names.some((s) => bareName(s) === n);
}

/**
 * The Clover items most like a slot, best first: [{ ref, score }].
 * Add-ons look at Clover's modifiers first, dishes at Clover's items.
 */
export function suggest(slot, clover, n = 3) {
  const scored = [];
  for (const c of clover) {
    if (c.gone) continue;
    let score = Math.max(...slot.names.map((s) => Math.max(nameScore(s, c.name), c.altName ? nameScore(s, c.altName) : 0)));
    if (sameName(slot, c.name) || (c.altName && sameName(slot, c.altName))) score = 1;
    // (an upgrade can be either: a modifier on the dish, or an item of its own like "Caesar Upgrade")
    // (and a side either: its own item, or the add-on's modifier, priced the same)
    const fits = slot.kind === "upgrade" || slot.kind === "glutenFree" || slot.section === SIDES || (slot.kind === "addOn") === (c.kind === "modifier");
    if (!fits) score -= 0.05;
    if (score >= 0.5) scored.push({ ref: c.ref, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, n);
}
