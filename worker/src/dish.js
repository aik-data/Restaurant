/*
 * One dish's own page in the kitchen app (GET /kitchen/dish?name=..., owners only): how many sold in
 * each of the last 26 weeks, in store and online; what each night of the week sells; and what online
 * customers order with it. The dish is a website one, or a Clover item sold under its own name.
 * What counts as it is the same as in "What's selling" (sales.js tallyDishes): Clover items linked to
 * it, or with exactly its name.
 *
 * Only this dish is read out of each saved day (by the database), so half a year is quick.
 * Counts are plates sold; money in dollars.
 *
 * And how each of the owners' specials did the nights it ran (GET /kitchen/specials), to help choose tonight's.
 */
import { bareName, slug, normName } from "../../site/src/lib/menu-live.js";
import { addDays } from "../../site/src/lib/pickup.js";
import { dishNames, kindOf, localDay, onlineRows, salesOn } from "./sales.js";
import { sampleDays, sampleSales } from "./sample.js";
import { specialsScreen } from "./specials.js";
import { database, getSettings } from "./store.js";

const WEEKS = 26;
const WITH_ORDERS = 3; // online orders with the dish before saying what goes with it
const dollars = (c) => Math.round(c) / 100;
const cents = (n) => Math.round(Number(n || 0) * 100);
const weekday = (ymd) => new Date(ymd + "T12:00:00Z").getUTCDay();

/**
 * What sold in store each day, only the lines wanted: { days: date -> anything sold that day, lines: [{ date, key, qty, cents }] }.
 * want(key, name): is that line of a saved day (sales.js: key -> [name, qty, cents]) one of them?
 */
async function inStore(env, want, from, to, now) {
  if (sampleSales(env)) {
    const all = [...sampleDays(from, to, now)];
    return {
      days: new Map(all.map(([d, { data }]) => [d, data.checks > 0])),
      lines: all.flatMap(([date, { data }]) => Object.entries(data.dishes).filter(([key, [name]]) => want(key, name)).map(([key, [, qty, cents]]) => ({ date, key, qty, cents }))),
    };
  }
  const db = await database(env);
  const [days, lines] = [
    await db.prepare("SELECT date, json_extract(data, '$.checks') AS checks FROM clover_days WHERE date >= ?1 AND date <= ?2").bind(from, to).all(),
    await db.prepare("SELECT DISTINCT j.key AS key, json_extract(j.value, '$[0]') AS name FROM clover_days, json_each(clover_days.data, '$.dishes') AS j WHERE clover_days.date >= ?1 AND clover_days.date <= ?2").bind(from, to).all(),
  ];
  const out = { days: new Map(days.results.map((r) => [r.date, r.checks > 0])), lines: [] };
  const keys = [...new Set(lines.results.filter((l) => want(l.key, String(l.name || ""))).map((l) => l.key))].slice(0, 90);
  if (!keys.length) return out;
  const { results } = await db.prepare(`SELECT clover_days.date AS date, j.key AS key, json_extract(j.value, '$[1]') AS qty, json_extract(j.value, '$[2]') AS cents
    FROM clover_days, json_each(clover_days.data, '$.dishes') AS j
    WHERE clover_days.date >= ?1 AND clover_days.date <= ?2 AND j.key IN (${keys.map((_, i) => "?" + (i + 3)).join(", ")})`).bind(from, to, ...keys).all();
  out.lines = results.map((r) => ({ date: r.date, key: r.key, qty: Number(r.qty) || 0, cents: Number(r.cents) || 0 }));
  return out;
}

export async function dishPage(env, name, now) {
  if (!name) return null;
  const names = await dishNames(env, await getSettings(env));
  const today = localDay(now.getTime()).date;
  const monday = addDays(today, -((weekday(today) + 6) % 7)), from = addDays(monday, -(WEEKS - 1) * 7);
  const id = [...names.name].find(([, n]) => n === name)?.[0] ?? names.byName(name);
  /** A line sold in store: the website dish it counts with, or one under Clover's own name */
  const inClover = (ref, n) => { const dish = names.byRef.get(ref) || names.byName(n); return id ? dish === id : !dish && normName(n) === normName(name); };
  const isIt = (l) => (id ? (names.name.has(l.id) ? l.id : names.byName(l.name || "")) === id : slug(l.name || "") === slug(name));
  const mine = names.items.filter((it) => inClover(it.ref, it.name));
  const [store, orders] = await Promise.all([inStore(env, inClover, from, today, now), onlineRows(env, from, today, now)]);

  const days = new Map();
  const day = (d) => { if (!days.has(d)) days.set(d, { store: 0, online: 0, cents: 0, open: false }); return days.get(d); };
  for (const [d, open] of store.days) day(d).open ||= open;
  for (const l of store.lines) { const y = day(l.date); y.store += l.qty; y.cents += l.cents; }
  const beside = new Map();
  let withIt = 0;
  for (const o of orders) {
    const y = day(o.pickup_date), lines = (o.items || []).filter(isIt);
    y.open = true;
    if (!lines.length) continue;
    for (const l of lines) { y.online += Number(l.qty) || 0; y.cents += cents(l.amount); }
    withIt++;
    for (const n of new Set(o.items.filter((l) => !isIt(l)).map((l) => String(l.name || "")))) if (n) beside.set(n, (beside.get(n) || 0) + 1);
  }

  const weeks = Array.from({ length: WEEKS }, (_, i) => { const start = addDays(from, i * 7); return { from: start, to: addDays(start, 6), store: 0, online: 0, amount: 0 }; });
  const nights = Array.from({ length: 7 }, (_, i) => ({ day: i, nights: 0, sold: 0 }));
  const late = { from: addDays(today, -28), to: addDays(today, -1), qty: 0, amount: 0, before: 0, beforeAmount: 0 }; // four whole weeks, next to the four before
  let first = "", best = null, all = 0;
  for (const [d, x] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
    const qty = x.store + x.online, w = weeks[Math.floor((Date.parse(d) - Date.parse(from)) / 6048e5)];
    if (w) { w.store += x.store; w.online += x.online; w.amount += x.cents; }
    if (qty) { first ||= d; all += qty; if (!best || qty > best.qty) best = { date: d, qty }; }
    // A night counts from the first one it sold on, so a new dish isn't spread over months it wasn't there
    if (first && x.open && d < today) { nights[weekday(d)].nights++; nights[weekday(d)].sold += qty; }
    if (d >= late.from && d <= late.to) { late.qty += qty; late.amount += x.cents; }
    else if (d >= addDays(late.from, -28) && d < late.from) { late.before += qty; late.beforeAmount += x.cents; }
  }
  const item = id ? names.menu.menu.flatMap((s) => s.items).find((it) => it.id === id) : null;
  if (!item && !mine.length && !all) return null;
  const section = id ? names.section.get(id) : null, category = mine[0]?.category || "";
  return {
    name: item?.name || name, id: id || null, today,
    section: section?.title || category.split(",")[0].trim(), kind: kindOf(section?.id, category, name),
    price: item?.price ?? (mine[0]?.price > 0 ? mine[0].price / 100 : null), desc: item?.desc || "", favorite: !!item?.favorite, veg: !!item?.veg, gf: !!item?.gf,
    clover: salesOn(env), sample: sampleSales(env),
    weeks: weeks.map((w) => ({ ...w, amount: dollars(w.amount) })), nights,
    late: { ...late, amount: dollars(late.amount), beforeAmount: dollars(late.beforeAmount) },
    first, best,
    with: withIt >= WITH_ORDERS ? { orders: withIt, list: [...beside].map(([n, k]) => ({ name: n, orders: k })).filter((x) => x.orders > 1).sort((a, b) => b.orders - a.orders).slice(0, 4) } : null,
  };
}

/**
 * How each saved special sold over the last 26 weeks, before tonight: { sample, list: [{ id, nights,
 * sold, last: { date, qty }, best: { date, qty } }] }, for the ones that sold. In store a special is
 * told by its own Clover item, or by its name; one that shares an item or has it priced at the
 * register (a generic "Special") can't be told from the others there, so only its online orders count.
 */
export async function specialsRecord(env, now) {
  const list = await specialsScreen(env, await getSettings(env));
  const own = (x) => !!x.item?.price && list.filter((y) => y.ref === x.ref).length === 1;
  const byRef = new Map(list.filter(own).map((x) => [x.ref, x.id])), byName = new Map(list.map((x) => [bareName(x.name), x.id]));
  const whose = new Map(); // a line's key -> the special it is
  const want = (key, name) => { const id = byRef.get(key) ?? byName.get(bareName(name)); if (id) whose.set(key, id); return !!id; };
  const today = localDay(now.getTime()).date, from = addDays(today, -WEEKS * 7), to = addDays(today, -1);
  const [store, orders] = await Promise.all([inStore(env, want, from, to, now), onlineRows(env, from, to, now)]);
  const nights = new Map(list.map((x) => [x.id, new Map()]));
  const add = (id, date, qty) => { const n = nights.get(id); if (n && qty > 0) n.set(date, (n.get(date) || 0) + qty); };
  for (const l of store.lines) add(whose.get(l.key), l.date, l.qty);
  for (const o of orders) for (const l of o.items || []) add(/^special-/.test(l.id || "") ? l.id.slice(8) : byName.get(bareName(l.name || "")), o.pickup_date, Number(l.qty) || 0);
  const out = [];
  for (const [id, n] of nights) {
    if (!n.size) continue;
    const days = [...n].map(([date, qty]) => ({ date, qty })).sort((a, b) => a.date.localeCompare(b.date));
    out.push({ id, nights: days.length, sold: days.reduce((a, x) => a + x.qty, 0), last: days.at(-1), best: days.reduce((a, x) => (x.qty > a.qty ? x : a)) });
  }
  return { sample: sampleSales(env), list: out };
}
