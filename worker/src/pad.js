/*
 * The order pad's side of Clover (GET /kitchen/tables/menu, and "order" in tables.js): what a server can
 * put on a table's check, each dish with the Clover item it's rung up as, and the check itself.
 * ------------------------------------------------------------
 * Everything on the check is a Clover item with Clover's price: the dish, and a line of its own for each
 * thing that costs more (chicken, the Caesar, gluten-free), the way it's rung up on the Flex. A new check is
 * made in one call that works out its tax and total (Clover's "atomic order"); adding to one afterwards
 * doesn't, so its new total is worked out here. Every line is marked printed, so the register doesn't print
 * it for the kitchen a second time when the check is paid.
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { GLUTEN_FREE_SLOT, normName, slug } from "../../site/src/lib/menu-live.js";
import { asksFor, cleanLine, cookWords, isDinner, lineWords, makerOf, makesFrom, MAX_LINES, quickNotes, sectionPlace } from "../../site/src/lib/pad.js";
import { isSoupDish, pickupMenu } from "../../site/src/lib/pickup.js";
import { addCheckLines, checkTotal, CloverError, createCheck, getCheck, paymentWentThrough, savedChecks, setCheck, taxRateFor } from "./clover.js";
import { liveStatus } from "./live.js";
import { addedId, addOnId } from "./menu.js";
import { specialId, tonightSpecials } from "./specials.js";
import { cloverItems, menuLinks } from "./store.js";
import { oneLine } from "./shared.js";
import { practicePlace } from "./practice.js";

export const MAX_UNITS = 100; // the most lines Clover takes in one call
const NOTE_MAX = 120; // a line's note in Clover
const usable = (c) => !!c && !c.gone && c.kind === "item" && c.priceType === "FIXED" && c.price > 0;
/** What an item that's only in Clover is called here */
export const cloverOnlyId = (ref) => `clover-${addedId(ref).slice(2)}`;
/** Where a Clover item that isn't on the website's menu goes on the pad, by its category in Clover */
export const placeOf = (category) => (/dessert/i.test(category) ? "desserts" : /drink|wine|beer|bar\b|corkage/i.test(category) ? "drinks" : /appeti/i.test(category) ? "appetizers" : /salad/i.test(category) ? "salads" : /add[- ]?on|side|extra/i.test(category) ? "sides" : "more");
/** Does it come with a salad or soup? By its category, or its price for the ones nobody put in one */
const isMain = (c) => /pasta|chicken|special|entr[eé]e/i.test(c.category) || (!c.category && c.price >= 2000);
const DINNERS = new Set(["special", "entrees", "pasta"]);

/**
 * What can be ordered, by section, and what each thing is in Clover:
 * { sections: [{ id, title, items }], byId: id -> item, refs: key -> Clover item, only, notes: the ones a tap away }
 * refs: "<dish>", "<dish>|Glass", "+<add-on>", "^<side to trade up to>", "gf". only: the ones that are just in Clover, not
 * on the website, with their stock (the Menu tab marks them sold out like any other).
 */
export async function padMenu(env, now, s) {
  const [live, links, clover] = await Promise.all([liveStatus(env, now, s), menuLinks(env), cloverItems(env)]);
  const byRef = new Map(clover.map((c) => [c.ref, c])), makes = makesFrom(s.floor?.makes), asks = (...names) => names.map((n) => asksFor(n, s.orderPad)).find((x) => x.length) || [];
  const at = (slot) => byRef.get(links.get(slot)?.ref);
  const added = new Map(clover.map((c) => [addedId(c.ref), c])), extra = new Map(clover.map((c) => [addOnId(c.ref), c]));
  const special = new Map(tonightSpecials(s, live.date).map((x) => [specialId(x), byRef.get(x.ref)]));
  const refs = new Map(), out = new Set(live.outOfStock || []);
  // Clover items that aren't dishes of their own here: the extras, and what's out of stock
  const used = new Set([...links].filter(([slot]) => slot.includes(":") || out.has(slot.split("|")[0])).map(([, l]) => l.ref));
  for (const [id, c] of added) if (out.has(id)) used.add(c.ref);
  const know = (key, c) => { if (c) { refs.set(key, c); used.add(c.ref); } return !!c; };
  const drop = (it) => { const { veg, limited, ...rest } = it; return rest; };

  const sections = pickupMenu(DATA, live, { dineIn: true }).map((sec) => ({
    id: sec.id, title: sec.title,
    items: sec.items.map((it) => {
      const item = { ...drop(it), section: sec.id, asks: asks(it.id, it.name) }; // by its id first: it may have a new name
      if (item.sizes) { item.sizes = item.sizes.filter((z) => know(`${it.id}|${z.label}`, at(`${it.id}|${z.label}`))); if (!item.sizes.length) return null; } else if (!know(it.id, special.get(it.id) || at(it.id) || added.get(it.id))) return null;
      item.addOns = (it.addOns || []).filter((a) => know(`+${a.id}`, at(`addon:${a.id}`) || extra.get(a.id)));
      for (const u of DATA.pickup.servedWith.upgrades) if (item.sidePrices?.[u.name] != null) know(`^${u.name}`, at(`upgrade:${u.id || slug(u.name)}`));
      return item;
    }).filter(Boolean),
  })).filter((sec) => sec.items.length);

  // Gluten-free, for any dinner: the website asks for less (only the dishes the owners marked), but here the server
  // can ask the kitchen. Its price is the item linked in the Menu tab, or Clover's own add-on for it
  const gf = at(GLUTEN_FREE_SLOT) || clover.find((c) => usable(c) && /gluten.?free/i.test(c.name) && /add/i.test(c.category));
  if (usable(gf)) know("gf", gf);
  for (const sec of sections) for (const it of sec.items) { delete it.glutenFree; if (usable(gf) && DINNERS.has(sec.id)) it.glutenFree = gf.price / 100; }

  // The rest of Clover's menu, so anything the restaurant sells can go on the check: cheesecake under
  // Desserts, espresso under Drinks, and dishes that aren't on the menu now under More
  const more = { id: "more", title: "More dishes", items: [] }, dinners = sections.filter((x) => DINNERS.has(x.id)).flatMap((x) => x.items), like = dinners.find((x) => x.sides);
  const dressings = sections.flatMap((x) => x.items).find((x) => x.name === "House Salad")?.dressings || like?.dressings, soup = String(live.soup || "").trim();
  const extras = [...new Map(dinners.flatMap((x) => x.addOns).map((a) => [a.id, a])).values()];
  const names = new Set(sections.flatMap((x) => x.items.map((i) => normName(i.name))));
  const sectionFor = (id) => {
    let sec = sections.find((x) => x.id === id);
    if (!sec) sections.push(sec = { id, title: DATA.menu.find((x) => x.id === id)?.title || "More", items: [] });
    return sec;
  };
  const only = [], sold = new Set(live.soldOut || []);
  for (const c of clover) {
    if (!usable(c) || c.hidden || used.has(c.ref) || names.has(normName(c.name)) || /gift card/i.test(c.name)) continue;
    const id = cloverOnlyId(c.ref), stock = out.has(id) ? "out" : sold.has(id) ? "tonight" : "in";
    only.push({ id, name: c.name, price: c.price / 100, stock });
    if (stock === "out") continue;
    const to = placeOf(c.category || c.name), sec = to === "more" ? more : sectionFor(to);
    const item = { id, name: c.name, desc: "", price: c.price / 100, soldOut: stock === "tonight", section: sec.id, asks: asks(c.name), addOns: [] };
    if (to === "more" && like && isMain(c)) {
      for (const k of ["sides", "sidePrices", "included", "dressings", "dressingWith", "soup", "glutenFree"]) if (like[k] != null) item[k] = like[k];
      item.addOns = extras;
    }
    if (isSoupDish(c.name) && soup) item.soup = soup;
    if (/^(small|side|house) salad$/i.test(c.name) && dressings) item.dressings = dressings;
    refs.set(id, c);
    sec.items.push(item);
  }
  if (more.items.length) sections.push(more);
  const byId = new Map();
  for (const sec of sections) for (const it of sec.items) { it.maker = makerOf(it.name, sec.id, makes); if (!it.sizes && !it.special) it.price = refs.get(it.id).price / 100; byId.set(it.id, it); }
  // In the order they're served; the drinks from tea and sodas to wine by the glass, then bottles
  const least = (it) => (it.sizes ? Math.min(...it.sizes.map((z) => z.price)) : it.price);
  sections.find((x) => x.id === "drinks")?.items.sort((a, b) => least(a) - least(b));
  sections.sort((a, b) => sectionPlace(a.id) - sectionPlace(b.id));
  return { sections, byId, refs, only, notes: quickNotes(s.orderPad) };
}

/** The lines the app sent, checked against the menu as it is now: [{ item, line, maker }]. refuse() for one that can't be ordered */
export function readLines(menu, raw, refuse) {
  if (!Array.isArray(raw) || !raw.length) refuse("There's nothing on the order yet.");
  if (raw.length > MAX_LINES) refuse("That's too much for one go. Send part of it, then add the rest.");
  return raw.map((r) => {
    const item = menu.byId.get(String(r?.id || ""));
    if (!item) refuse(`${oneLine(String(r?.name || "One of the dishes")).slice(0, 60)} isn't on the menu anymore. Take it off the order.`);
    if (item.soldOut) refuse(`${item.name} is sold out tonight. Take it off the order.`);
    return { item, line: cleanLine(item, r) || refuse(`${item.name} needs another look: tap it and pick its choices again.`), maker: item.maker };
  });
}

/** The check's lines in Clover, one for each plate and each thing that costs more: [{ of (which line), part, ref, name, price (cents), note }] */
export function unitsOf(menu, lines) {
  const out = [];
  const put = (of, key, price, note, part) => { const c = menu.refs.get(key); if (c) out.push({ of, part, ref: c.ref, name: c.name, price: price ?? c.price, note: note.slice(0, NOTE_MAX) }); };
  lines.forEach(({ item, line }, of) => {
    const note = lineWords(item, line), part = `for ${item.name}`;
    for (let i = 0; i < line.qty; i++) {
      put(of, line.size ? `${item.id}|${line.size}` : item.id, item.special ? Math.round(item.price * 100) : null, note, false);
      if (item.sidePrices?.[line.side] != null) put(of, `^${line.side}`, null, part, true);
      if (line.gf) put(of, "gf", null, part, true);
      for (const a of line.addOns) put(of, `+${a}`, null, part, true);
    }
  });
  return out;
}

/** The lines Clover made, matched to ours: which ids each line of the order has: [{ ids, part }] */
function matched(units, made, count) {
  const out = Array.from({ length: count }, () => ({ ids: [], part: [] })), left = [...made];
  const fits = [(l, u) => l.name === u.name && (l.note || "") === u.note, (l, u) => l.item?.id === u.ref.slice(5) && (l.note || "") === u.note, (l, u) => l.name === u.name];
  let rest = units;
  for (const fit of fits) {
    rest = rest.filter((u) => {
      const i = left.findIndex((l) => fit(l, u));
      if (i >= 0) out[u.of][u.part ? "part" : "ids"].push(String(left.splice(i, 1)[0].id));
      return i < 0;
    });
  }
  return { ids: out, whole: !rest.length };
}
const linesOf = (o) => (o?.lineItems?.elements || []).filter((l) => l?.id);

/**
 * Puts the lines on a check: a new one, or added to one that's open (order). known: the ids of lines that
 * were already there; tried: when an earlier try at this same order began, if its answer never came, so
 * what it did isn't done twice. Returns { order (as Clover has it), ids: [{ ids, part } for each line] }.
 */
export async function placeLines(env, { menu, lines, units = unitsOf(menu, lines), order, title, note, date, now, known, tried }) {
  const mine = (o, before = known) => matched(units, linesOf(o).filter((l) => !before.has(String(l.id))), lines.length);
  const went = (o) => (order ? o.id === order : !o.title || o.title === title) && mine(o).whole;
  const done = (o, before) => ({ order: o, ids: mine(o, before).ids });
  if (env.SAMPLE_SALES === "on") {
    const r = await practicePlace(env, date, now, { order, title, note, units, went: tried && went });
    return done(r.order, r.before && new Set(r.before));
  }
  if (tried) {
    const o = (order ? [await getCheck(env, order)] : await savedChecks(env, Date.parse(tried) - 60e3)).find((x) => x && went(x));
    if (o) return done(o);
  }
  // Something linked to a modifier in Clover has no item, so no tax of its own
  const tax = units.some((u) => !u.ref.startsWith("item:")) ? await taxRateFor(env, DATA.pickup.taxRate) : null;
  const items = units.map((u) => ({
    ...(u.ref.startsWith("item:") ? { item: { id: u.ref.slice(5) } } : { taxRates: [{ id: tax.id, name: tax.name, rate: tax.rate }] }),
    name: u.name, price: u.price, printed: true, ...(u.note ? { note: u.note } : {}),
  }));
  if (!order) return done(await createCheck(env, { title, note, items }), new Set());
  const was = await getCheck(env, order);
  if (!was) throw new CloverError("that check was closed or deleted");
  if ((was.payments?.elements || []).some(paymentWentThrough)) throw new CloverError("part of that check is already paid, so this has to be added on the Flex");
  await addCheckLines(env, order, items);
  const full = await getCheck(env, order);
  if (!full) throw new CloverError("the check can't be read back");
  const total = checkTotal(full), notes = note && !String(was.note || "").includes(note) ? { note: [was.note, note].filter(Boolean).join(" · ").slice(0, 500) } : {};
  // Its lines are on it either way: a total that didn't save is no reason to say the order didn't go
  await setCheck(env, order, { total, ...notes }).catch((err) => console.error("A check's new total wasn't saved:", err.message));
  return done({ ...full, ...notes, total }, new Set(linesOf(was).map((l) => String(l.id))));
}

/** What's kept about each line of an order that went: who makes it, what the kitchen reads, and whether it's their dinner */
export const kept = (lines, ids) =>
  lines.map(({ item, line, maker }, i) => ({ k: line.k, name: item.name, cook: cookWords(item, line), maker, dinner: isDinner(item.name, item.section), qty: line.qty, ...ids[i] }));
