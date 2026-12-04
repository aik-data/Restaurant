/*
 * One menu for the website and Clover: Clover runs the prices, the website
 * runs how the menu looks.
 *
 * menu-data.js has the menu as the website shows it. In the kitchen app's
 * Menu tab, the owners link each dish (each wine's glass and bottle price,
 * and each add-on) to its item in Clover, once. With "Prices from Clover" on,
 * a linked price is whatever Clover says. The Menu tab also changes the words
 * (name, description, section, vegetarian and favorite tags), hides dishes,
 * and adds dishes that are in Clover but not on the website yet.
 *
 * The backend (worker/src/menu.js) boils all of that down to an "overlay" and
 * sends it with the live settings (GET /status, as live.menu). withMenu() lays
 * it over menu-data.js the same way on the website and on the server, so the
 * price on the page is the price charged.
 *
 *   overlay = {
 *     dishes: { "<dish id>": { price?, prices?: { Glass: 9 }, addOns?: { pasta: 5 },
 *                             name?, desc?, section?, veg?, favorite?, hidden? } },
 *     addOns: { chicken: 6, shrimp: 8 },   // the extras entrées and pastas can have
 *     added: [{ id, section, name, desc, price, veg, favorite }],
 *   }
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
const baseOf = (data) => data.base || { menu: data.menu, servedWith: data.pickup?.servedWith };

/**
 * The menu with the overlay laid over it (or none: then only the wording that
 * carries prices is filled in, "Add chicken $6 or shrimp $8").
 * Returns the data with `menu` and `pickup.servedWith` replaced; `base` keeps
 * the original, so laying a newer overlay over the result starts from scratch.
 */
export function withMenu(data, overlay) {
  const base = baseOf(data);
  const o = overlay && typeof overlay === "object" ? overlay : {};
  const edits = o.dishes || {};
  const served = base.servedWith && {
    ...base.servedWith,
    addOns: (base.servedWith.addOns || []).map((a) => (num(o.addOns?.[slug(a.name)]) ? { ...a, price: o.addOns[slug(a.name)] } : a)),
  };
  const sections = base.menu.map((s) => ({ ...s, items: [] }));
  const byId = new Map(sections.map((s) => [s.id, s]));
  for (const s of base.menu) {
    for (const it of s.items) {
      const id = it.id || slug(it.name);
      const e = edits[id] || {};
      if (e.hidden) continue;
      const item = { ...it, id };
      if (typeof e.name === "string" && e.name.trim()) item.name = e.name.trim();
      if (typeof e.desc === "string") item.desc = e.desc;
      if (typeof e.veg === "boolean") item.veg = e.veg;
      if (typeof e.favorite === "boolean") item.favorite = e.favorite;
      if (num(e.price)) item.price = e.price;
      if (e.prices && it.prices) item.prices = it.prices.map((p) => (num(e.prices[p.label]) ? { ...p, price: e.prices[p.label] } : p));
      if (it.pickupAddOns) item.pickupAddOns = it.pickupAddOns.map((a) => (num(e.addOns?.[slug(a.name)]) ? { ...a, price: e.addOns[slug(a.name)] } : a));
      (byId.get(e.section) || byId.get(s.id)).items.push(item);
    }
  }
  for (const a of Array.isArray(o.added) ? o.added : []) {
    const sec = byId.get(a?.section);
    if (!sec || !a.id || !a.name || !num(a.price)) continue;
    sec.items.push({ id: String(a.id), name: String(a.name), desc: String(a.desc || ""), price: a.price, ...(a.veg ? { veg: true } : {}), ...(a.favorite ? { favorite: true } : {}) });
  }
  // The wording that carries prices follows them
  const withSides = new Set(served?.sections || []);
  for (const s of sections) {
    if (withSides.has(s.id) && served.addOns?.length) {
      const t = "Add " + orList(served.addOns.map((a) => `${a.name.toLowerCase()} ${priceText(a.price)}`));
      s.subtitle = s.subtitle ? `${s.subtitle} · ${t}` : t;
    }
    for (const it of s.items) {
      if (it.pickupAddOns?.length) it.desc = [it.desc, ...it.pickupAddOns.map((a) => `Add ${a.name.toLowerCase()} +${priceText(a.price)}.`)].filter(Boolean).join(" ");
    }
  }
  return { ...data, base, menu: sections, ...(data.pickup ? { pickup: { ...data.pickup, servedWith: served } } : {}) };
}

/**
 * Every price on the menu that can come from Clover, as the Menu tab lists them:
 *   slot: "chicken-marsala" (a dish), "da-vinci-chianti|Glass" (one of a wine's prices),
 *         "eggplant-parmesan+pasta" (one dish's extra), "addon:chicken" (the entrée and pasta extras)
 *   names: what it might be called in Clover, for matching
 */
export function menuSlots(data) {
  const base = baseOf(data);
  const out = [];
  for (const s of base.menu) {
    for (const it of s.items) {
      const id = it.id || slug(it.name);
      const common = { dish: id, section: s.id, dishName: it.name, alcohol: !!it.alcohol };
      if (it.prices?.length) {
        for (const p of it.prices) out.push({ ...common, slot: `${id}|${p.label}`, kind: "size", label: `${it.name}, ${p.label.toLowerCase()}`, names: [`${it.name} ${p.label}`, `${p.label} ${it.name}`], price: p.price });
      } else {
        out.push({ ...common, slot: id, kind: "dish", label: it.name, names: [it.name], price: it.price });
      }
      for (const a of it.pickupAddOns || []) {
        out.push({ ...common, slot: `${id}+${slug(a.name)}`, kind: "dishAddOn", label: `${it.name}: add ${a.name.toLowerCase()}`, names: [a.name, `add ${a.name}`, `${it.name} ${a.name}`], price: a.price });
      }
    }
  }
  for (const a of base.servedWith?.addOns || []) {
    out.push({ dish: "", section: "", dishName: "", alcohol: false, slot: `addon:${slug(a.name)}`, kind: "addOn", label: `Add ${a.name.toLowerCase()} (entrées and pasta)`, names: [a.name, `add ${a.name}`], price: a.price });
  }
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
    const fits = (slot.kind === "addOn" || slot.kind === "dishAddOn") === (c.kind === "modifier");
    if (!fits) score -= 0.05;
    if (score >= 0.5) scored.push({ ref: c.ref, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, n);
}
