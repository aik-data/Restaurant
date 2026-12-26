/*
 * The Sales tab: the whole restaurant, in store and online.
 * ------------------------------------------------------------
 * In store: what Clover took at the restaurant: payments (and whether by card or
 * cash), refunds, and the dishes on each paid check. It's read from Clover a few
 * days at a time and added up into one row a day (clover_days, store.js), so a
 * long stretch is only read once. A day is read again until it has been read after
 * it was over (3 a.m. the next morning, once late tips are in); today is read again
 * when it's more than 2 minutes old. The website's own payments are left out of
 * in store: they're the online orders.
 * Online: the pickup orders in the database (not cancelled, not test orders).
 * Catering: catering payment links paid through the website (paylinks.js), on the day
 * they were paid; left out of in store too. They count in sales and what came in, not in
 * checks, the average check, or the busiest days and hours.
 *
 * GET /kitchen/sales?from&to (kitchen.js) answers with what has been read so far
 * and `pending`, the days still to read from Clover; the app asks again until it's 0.
 * &refresh=1 (the owners pressed Refresh) reads the days shown again. &day=6 counts one day
 * of the week only (0 Sunday to 6 Saturday), in both stretches.
 * Dishes: everything that sold, with how many sold (and for how much) in the earlier stretch, each
 * marked food, drink or add-on; and the menu's dishes that didn't sell at all (`unsold`).
 * One dish's own page, week by week, is dish.js.
 * The Worker's schedule reads ahead too (older days, a week at a time), so the tab is
 * usually ready at once.
 *
 * Money is added up in cents and sent in dollars.
 *   sales   food and drink before tax and tips (in store: what Clover took less tax;
 *           online: the food less any promo discount)
 *   taken   sales + tax + tips - refunds: what came in
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { normName, slug, withMenu } from "../../site/src/lib/menu-live.js";
import { addDays, toMinutes } from "../../site/src/lib/pickup.js";
import { storeWindow, startOfDay } from "./clover.js";
import { outOfStock } from "./live.js";
import { deliveryTally } from "./deliveries.js";
import { cloverDayStatus, cloverDays, cloverItems, getSettings, menuLinks, rereadCloverDays, onlineSalesRows, paidPayLinks, saveCloverDays, setSetting, websiteCloverIds } from "./store.js";
import { TIME_ZONE, isDate } from "./shared.js";
import { giftOutstanding, giftTotals } from "./giftcards.js";
import { sampleDays, sampleOrders, sampleSales } from "./sample.js";

const MAX_DAYS = 400; // the longest stretch the tab shows at once
const READ_AHEAD_DAYS = 400; // how far back the schedule fills in
const CHUNK_DAYS = 7; // the most days read from Clover in one go
const TODAY_FRESH_MS = 2 * 60e3;
const LATE_TIPS_MS = 3 * 3600e3; // a day is final once read after 3 a.m. the next morning
const REFRESH_DAYS = 31; // the most days a Refresh reads again

const cents = (n) => Math.round(Number(n || 0) * 100);
const dollars = (c) => Math.round(c) / 100;

/* ---------- dates ---------- */

const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });

/** A timestamp's day and hour in Tehachapi */
export function localDay(ms) {
  const p = Object.fromEntries(parts.formatToParts(ms).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
}

const daysFrom = (from, to) => {
  const out = [];
  for (let d = from; d <= to && out.length <= MAX_DAYS * 2 + 2; d = addDays(d, 1)) out.push(d);
  return out;
};
const lastOfMonth = (ymd) => addDays(addDays(ymd.slice(0, 8) + "01", 32).slice(0, 8) + "01", -1);
const weekday = (ymd) => new Date(ymd + "T12:00:00Z").getUTCDay();

/**
 * The stretch to compare with:
 *   a month so far (or a whole month)  -> the same days of the month before (or all of it);
 *                                         just the 1st is a single day, below
 *   this year so far (past January)    -> the same days a year earlier
 *   anything else                      -> as many days just before, moved by whole weeks
 *                                         so the weekdays line up (today -> the same day last week)
 */
export function compareRange(from, to) {
  const len = daysFrom(from, to).length;
  const day = Number(from.slice(8));
  if (from.slice(5) === "01-01" && to.slice(0, 7) > from.slice(0, 7)) {
    const back = (d) => {
      const y = String(Number(d.slice(0, 4)) - 1) + d.slice(4);
      return isDate(y) ? y : addDays(y.slice(0, 8) + "28", 0);
    };
    return { from: back(from), to: back(to) };
  }
  if (day === 1 && len > 1 && from.slice(0, 7) === to.slice(0, 7)) {
    const first = addDays(from, -1).slice(0, 8) + "01";
    const last = lastOfMonth(first);
    if (to === lastOfMonth(to)) return { from: first, to: last };
    const end = first.slice(0, 8) + to.slice(8);
    return { from: first, to: end > last || !isDate(end) ? last : end };
  }
  const shift = Math.ceil(len / 7) * 7;
  return { from: addDays(from, -shift), to: addDays(to, -shift) };
}

/* ---------- adding up a stretch of Clover ---------- */

/** "Card", "Cash", "Gift card", or Clover's own name for it */
export function tenderName(t) {
  const key = String(t?.labelKey || "").toLowerCase();
  const label = String(t?.label || "").trim();
  if (/gift/.test(key) || /gift/i.test(label)) return "Gift card";
  if (/\.cash$/.test(key) || /^cash$/i.test(label)) return "Cash";
  if (/credit|debit|card/.test(key) || /credit|debit|card/i.test(label)) return "Card";
  return label.slice(0, 40) || "Other";
}

const blankDay = () => ({ v: 1, payments: 0, checks: 0, sales: 0, tax: 0, tips: 0, refunds: 0, tenders: {}, hours: {}, dishes: {}, giftSold: [0, 0] });
/** A gift card sold (the "Gift card" item at the register, or one bought on the website): money in, but not a sale until it's spent */
const GIFT_LINE = /\bgift\s*cards?\b/i;

/**
 * Clover's payments, refunds and orders for a stretch, added up by day in Tehachapi.
 * website: { payments, orders } (Sets of ids) to leave out. Returns date -> day.
 */
export function addUp({ payments, refunds, orders }, website, dates) {
  const days = new Map(dates.map((d) => [d, blankDay()]));
  const dayOf = (ms) => days.get(localDay(Number(ms) || 0).date);
  const checkDate = new Map(); // a paid check's order id -> the day it was paid
  // Orders that are only gift cards sold: their payments are gift cards sold, not sales
  const giftOrders = new Set((orders || []).filter((o) => {
    const lines = (o.lineItems?.elements || []).filter((li) => !li.refunded && !li.exchanged);
    return lines.length > 0 && lines.every((li) => GIFT_LINE.test(String(li.name || "")));
  }).map((o) => o.id));
  const fromWebsite = (p) => website.payments.has(p?.id) || (p?.order?.id && website.orders.has(p.order.id));
  for (const p of payments || []) {
    if (fromWebsite(p) || String(p.result || "SUCCESS").toUpperCase() !== "SUCCESS") continue;
    const at = localDay(Number(p.createdTime) || 0);
    const d = days.get(at.date);
    if (!d) continue;
    const amount = Number(p.amount) || 0, tax = Number(p.taxAmount) || 0, tip = Number(p.tipAmount) || 0;
    if (p.order?.id && giftOrders.has(p.order.id)) {
      const g = (d.giftSold ||= [0, 0]);
      g[0]++;
      g[1] += amount + tip;
      continue;
    }
    d.payments++;
    d.sales += amount - tax;
    d.tax += tax;
    d.tips += tip;
    const t = tenderName(p.tender);
    const tt = (d.tenders[t] ||= [0, 0]);
    tt[0]++;
    tt[1] += amount + tip;
    const h = (d.hours[at.hour] ||= [0, 0]);
    h[1] += amount - tax;
    // A check paid in two payments (split between cards) counts once
    const check = p.order?.id || "payment:" + p.id;
    if (!checkDate.has(check)) {
      checkDate.set(check, at.date);
      d.checks++;
      h[0]++;
    }
  }
  for (const r of refunds || []) {
    if (fromWebsite(r.payment)) continue;
    const d = dayOf(r.createdTime);
    if (d) d.refunds += (Number(r.amount) || 0) + (Number(r.tipAmount) || 0);
  }
  for (const o of orders || []) {
    if (website.orders.has(o.id) || !checkDate.has(o.id)) continue; // only paid checks
    const d = days.get(checkDate.get(o.id));
    for (const li of o.lineItems?.elements || []) {
      if (li.refunded || li.exchanged || li.isRevenue === false) continue;
      const name = String(li.name || "").trim();
      if (!name) continue;
      const key = li.item?.id ? "item:" + li.item.id : "name:" + normName(name);
      const price = Number(li.price) || 0;
      const dish = (d.dishes[key] ||= [name.slice(0, 80), 0, 0]);
      dish[1]++;
      dish[2] += li.unitQty ? Math.round((price * li.unitQty) / 1000) : price;
    }
  }
  return days;
}

/* ---------- reading days from Clover ---------- */

const cloverOn = (env) => !!(env.CLOVER_MERCHANT_ID && env.CLOVER_API_TOKEN);
/** Are there in-store sales to show: from Clover, or the sandbox's made-up ones (sample.js)? */
export const salesOn = (env) => cloverOn(env) || sampleSales(env);
/** The online orders that count; in the sandbox, some made-up ones with them */
export const onlineRows = async (env, from, to, now) => [...await onlineSalesRows(env, from, to), ...(sampleSales(env) ? sampleOrders(from, to, now) : [])];
const storeDays = (env, from, to, now) => (sampleSales(env) ? sampleDays(from, to, now) : cloverDays(env, from, to));
const finalAt = (date) => startOfDay(addDays(date, 1)) + LATE_TIPS_MS;
const MAX_FAILS = 4; // reads that may fail in one go while narrowing down a day Clover can't send

/** Of these days, the ones to read from Clover (again) */
function toRead(dates, have, nowMs, today) {
  return dates.filter((d) => {
    if (d > today) return false;
    const row = have.get(d);
    if (!row) return true;
    if (row.done) return false;
    if (d === today) return nowMs - Date.parse(row.readAt) > TODAY_FRESH_MS;
    return true; // read before the day was over
  });
}

/** Runs of consecutive days, at most `size` long, newest run first (each run oldest day first) */
function chunks(dates, size) {
  const out = [];
  for (const d of [...dates].sort().reverse()) {
    const run = out.at(-1);
    if (run && run.length < size && addDays(run[0], -1) === d) run.unshift(d);
    else out.push([d]);
  }
  return out;
}

/**
 * Reads a run of days and saves them. Splits it, newer half first, if Clover had more
 * than one read can hold, or if reading or adding it up failed: a day that can't be
 * read doesn't hold up the days around it.
 */
async function readChunk(env, dates, nowMs, budget) {
  if (dates.length > budget.days) return false;
  const halves = async () => {
    const half = Math.ceil(dates.length / 2);
    return (await readChunk(env, dates.slice(half), nowMs, budget)) && readChunk(env, dates.slice(0, half), nowMs, budget);
  };
  const website = await websiteCloverIds(env, addDays(dates[0], -1), addDays(dates.at(-1), 1));
  let w = null, days = null;
  try {
    w = await storeWindow(env, startOfDay(dates[0]), startOfDay(addDays(dates.at(-1), 1)));
    if (!w.partial || dates.length === 1) days = addUp(w, website, dates);
  } catch (err) {
    // Not when Clover is busy ("Too Many Requests" twice) or won't let the app read: asking more won't help
    if (dates.length === 1 || err.status === 401 || err.status === 403 || err.status === 429 || ++budget.fails > MAX_FAILS) throw Object.assign(err, { days: dates });
    return halves();
  }
  if (!days) return halves();
  await saveCloverDays(env, dates.map((d) => ({ date: d, data: { ...days.get(d), ...(w.partial ? { partial: true } : {}) }, done: w.partial || nowMs >= finalAt(d) })), new Date(nowMs));
  budget.days -= dates.length;
  budget.saved += dates.length;
  return true;
}

/**
 * Reads up to `size` of the days that need it, newest first. Returns { pending (days still
 * to read), error }. Reading a week takes a few milliseconds of computing time, and a
 * request or a run of the schedule only gets about 10 on Cloudflare's free plan: so a week
 * at a time, and the Sales tab asks again until everything's read.
 */
export async function readDays(env, dates, now, { size = CHUNK_DAYS } = {}) {
  if (!cloverOn(env) || sampleSales(env) || !dates.length) return { pending: 0, error: "" };
  const nowMs = now.getTime();
  const today = localDay(nowMs).date;
  const sorted = [...dates].sort();
  const need = toRead(sorted, await cloverDayStatus(env, sorted[0], sorted.at(-1)), nowMs, today);
  const most = Math.min(CHUNK_DAYS, Math.max(1, Math.floor(size) || CHUNK_DAYS));
  const budget = { days: most, fails: 0, saved: 0 };
  try {
    for (const run of chunks(need, most)) {
      if (!(await readChunk(env, run, nowMs, budget))) break;
    }
  } catch (err) {
    const days = err.days ? ` (${err.days[0]}${err.days.length > 1 ? " to " + err.days.at(-1) : ""})` : "";
    console.error(`Couldn't read sales from Clover${days}:`, err.message);
    const error = err.status === 401 || err.status === 403
      ? "Clover didn't let the app read in-store sales. In Clover, give the website's API token Payments (read) and Orders (read)."
      : "Clover's in-store sales couldn't be read just now.";
    // Kept for a look later: what Clover said, and for which days
    await setSetting(env, "salesReadError", { at: new Date(nowMs).toISOString(), days: err.days || null, error: String(err.message || err).slice(0, 300) }).catch(() => {});
    return { pending: need.length - budget.saved, error };
  }
  return { pending: need.length - budget.saved, error: "" };
}

/**
 * The Worker's schedule: days not read yet within the last 400, newest first, a week at a
 * time (today is read when the Sales tab or the nightly email asks for it).
 * A run that Cloudflare stopped part way (out of computing time) still says it's reading:
 * after one, half as many days at a time, then a day more after each run that finishes.
 * The Sales tab reads as many at a time.
 */
export async function readAhead(env, now = new Date()) {
  const today = localDay(now.getTime()).date;
  const at = now.toISOString();
  const last = (await getSettings(env)).salesReadAhead || {};
  const was = Math.min(CHUNK_DAYS, Math.max(1, Math.floor(last.size) || CHUNK_DAYS));
  const size = last.reading ? Math.max(1, Math.floor(was / 2)) : Math.min(CHUNK_DAYS, was + 1);
  await setSetting(env, "salesReadAhead", { at, size, reading: true });
  const r = await readDays(env, daysFrom(addDays(today, -READ_AHEAD_DAYS), addDays(today, -1)), now, { size });
  await setSetting(env, "salesReadAhead", { at, size, pending: r.pending, error: r.error });
  return r;
}

/* ---------- the report ---------- */

/**
 * Which website dish a Clover item is, by the Menu tab's links: Clover ref -> dish id.
 * With each dish's menu section and each Clover item's category, to tell drinks and add-ons from food.
 */
export async function dishNames(env, s) {
  const menu = withMenu(DATA, s.menuOverlay || null);
  const name = new Map(), section = new Map();
  for (const sec of menu.menu) for (const it of sec.items) { name.set(it.id, it.name); section.set(it.id, { id: sec.id, title: sec.title }); }
  const items = (await cloverItems(env)).filter((i) => i.kind === "item");
  const category = new Map(items.map((i) => [i.ref, i.category]));
  // Clover's items on the register now (for what didn't sell)
  const clover = items.filter((i) => !i.hidden && !i.gone);
  const byRef = new Map();
  const links = await menuLinks(env);
  for (const [slot, l] of links) {
    if (!l.ref || slot.startsWith("addon:")) continue;
    const id = slot.split("|")[0];
    if (name.has(id) && !byRef.has(l.ref)) byRef.set(l.ref, id);
  }
  // A Clover item not linked yet, with exactly a dish's name, counts with that dish
  const byName = new Map();
  for (const [id, n] of name) if (!byName.has(normName(n))) byName.set(normName(n), id);
  const unlinked = new Set([...links.entries()].filter(([, l]) => l.ref === "").map(([slot]) => slot));
  return { name, section, category, clover, items, menu, out: new Set(outOfStock(s)), byRef, byName: (n) => { const id = byName.get(normName(n)); return id && !unlinked.has(id) ? id : null; } };
}

// Drinks and add-ons, told apart from food by the menu section, else Clover's category, else the name
const DRINK = /\b(drinks?|wines?|beers?|beverages?|sodas?|pops?|coke|sprite|pepsi|tea|coffee|espresso|cappuccino|latte|lemonade|juice|water|cocktails?|mimosas?|sangria|corkage|moscato|merlot|cabernet|chardonnay|pinot|ros[eé]|chianti|prosecco|bordeaux|riesling|zinfandel)\b/i;
const ADD_ON = /\badd[- ]?ons?\b/i;
export function kindOf(section, category, name) {
  if (section) return section === "drinks" ? "drink" : "food";
  if (category) return DRINK.test(category) ? "drink" : ADD_ON.test(category) ? "addon" : "food";
  return DRINK.test(name) ? "drink" : /^(add|extra)\b/i.test(name) ? "addon" : "food";
}

/**
 * What sold, dish by dish (in store and online): key -> { name, section, kind, store, online, amount }.
 * A Clover item linked in the Menu tab (or with exactly a dish's name) counts with the website dish.
 */
function tallyDishes(dates, store, online, names) {
  const dishes = new Map();
  const dish = (key, name, section, category) => {
    if (!dishes.has(key)) dishes.set(key, { name, section: section?.title || String(category || "").split(",")[0].trim(), kind: kindOf(section?.id, category, name), store: 0, online: 0, amount: 0 });
    return dishes.get(key);
  };
  const days = new Set(dates);
  for (const d of dates) {
    const s = store.get(d)?.data;
    if (!s) continue;
    for (const [key, [name, qty, c]] of Object.entries(s.dishes || {})) {
      const ref = key.startsWith("item:") ? key : "";
      const id = (ref && names.byRef.get(ref)) || names.byName(name);
      const x = id ? dish("dish:" + id, names.name.get(id), names.section.get(id)) : dish("clover:" + (ref || "name:" + normName(name)), name, null, ref ? names.category.get(ref) : "");
      x.store += qty; x.amount += c;
    }
  }
  for (const o of online) {
    if (!days.has(o.pickup_date)) continue;
    for (const l of o.items || []) {
      const id = names.name.has(l.id) ? l.id : names.byName(l.name || "");
      const x = id ? dish("dish:" + id, names.name.get(id), names.section.get(id)) : dish("online:" + slug(l.name || ""), String(l.name || ""));
      x.online += Number(l.qty) || 0; x.amount += cents(l.amount);
    }
  }
  return dishes;
}

/**
 * Every dish that sold (most first), with how many sold in the stretch it's compared with;
 * and what didn't sell at all: the website menu's dishes (out of stock ones left out), Clover's
 * other items on the register, and anything else that sold in the earlier stretch but not since.
 */
function dishReport(now, before, names) {
  const qty = (x) => (x ? x.store + x.online : 0);
  const sold = [...now.entries()].filter(([, x]) => qty(x) > 0)
    .sort(([, a], [, b]) => qty(b) - qty(a) || b.amount - a.amount)
    .slice(0, 300)
    .map(([key, x]) => ({ ...x, amount: dollars(x.amount), before: qty(before.get(key)), beforeAmount: dollars(before.get(key)?.amount || 0), ...(key.startsWith("dish:") ? { id: key.slice(5) } : {}) }));
  const unsold = new Map();
  for (const [id, name] of names.name) {
    const key = "dish:" + id;
    if (qty(now.get(key)) || names.out.has(id)) continue;
    const sec = names.section.get(id);
    unsold.set(key, { name, section: sec.title, kind: kindOf(sec.id, "", name), before: qty(before.get(key)), beforeAmount: dollars(before.get(key)?.amount || 0), site: true });
  }
  for (const it of names.clover) {
    const key = "clover:" + it.ref;
    if (names.byRef.has(it.ref) || names.byName(it.name) || qty(now.get(key))) continue; // counts with a website dish, or sold
    unsold.set(key, { name: it.name, section: it.category.split(",")[0].trim(), kind: kindOf("", it.category, it.name), before: qty(before.get(key)), beforeAmount: dollars(before.get(key)?.amount || 0) });
  }
  for (const [key, x] of before) {
    // Website dishes and Clover items are above (ones taken off since are left out); this is the rest, e.g. an open-priced item
    if (key.startsWith("dish:") || key.startsWith("clover:item:") || !qty(x) || qty(now.get(key))) continue;
    unsold.set(key, { name: x.name, section: x.section, kind: x.kind, before: qty(x), beforeAmount: dollars(x.amount) });
  }
  return { dishes: sold, unsold: [...unsold.values()].sort((a, b) => b.before - a.before || a.name.localeCompare(b.name)) };
}

const blankSum = () => ({ storeSales: 0, storeChecks: 0, storeTax: 0, storeTips: 0, refunds: 0, onlineSales: 0, onlineOrders: 0, onlineTax: 0, onlineTips: 0, discounts: 0, deliveryCharged: 0, cateringSales: 0, cateringPayments: 0, giftSold: 0, giftSoldCount: 0, delivery: null });

function finish(t) {
  const sales = t.storeSales + t.onlineSales + t.cateringSales;
  const checks = t.storeChecks + t.onlineOrders;
  const tax = t.storeTax + t.onlineTax, tips = t.storeTips + t.onlineTips;
  return {
    sales: dollars(sales), checks, average: checks ? dollars((t.storeSales + t.onlineSales) / checks) : 0,
    tax: dollars(tax), tips: dollars(tips), refunds: dollars(t.refunds), taken: dollars(sales + tax + tips + t.deliveryCharged - t.refunds + (t.giftSold || 0)),
    store: { sales: dollars(t.storeSales), checks: t.storeChecks, tax: dollars(t.storeTax), tips: dollars(t.storeTips), refunds: dollars(t.refunds) },
    online: { sales: dollars(t.onlineSales), orders: t.onlineOrders, tax: dollars(t.onlineTax), tips: dollars(t.onlineTips), discounts: dollars(t.discounts) },
    catering: { sales: dollars(t.cateringSales), payments: t.cateringPayments },
    // Gift cards sold in Clover (at the register or on the website): money in, counted as sales when spent
    giftCards: { sold: dollars(t.giftSold || 0), count: t.giftSoldCount || 0 },
    // DoorDash delivery on online orders: what customers paid for it (in taken) and what DoorDash cost
    delivery: t.delivery || deliveryTally([]),
  };
}

/** Adds up a stretch: the totals, and (when `detail`) each day, hour, weekday and tender */
function summarize(dates, store, online, catering, detail) {
  const t = blankSum();
  const byDay = new Map(dates.map((d) => [d, { date: d, store: 0, online: 0, catering: 0, checks: 0, read: store.has(d) }]));
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, store: 0, online: 0 }));
  const tenders = new Map();
  let partial = 0;
  for (const d of dates) {
    const s = store.get(d)?.data;
    if (!s) continue;
    if (s.partial) partial++;
    t.storeSales += s.sales; t.storeChecks += s.checks; t.storeTax += s.tax; t.storeTips += s.tips; t.refunds += s.refunds;
    t.giftSold += s.giftSold?.[1] || 0; t.giftSoldCount += s.giftSold?.[0] || 0;
    const day = byDay.get(d);
    day.store += s.sales; day.checks += s.checks;
    if (!detail) continue;
    for (const [h, [, c]] of Object.entries(s.hours || {})) hours[Number(h)].store += c;
    for (const [n, [count, c]] of Object.entries(s.tenders || {})) {
      const x = tenders.get(n) || { name: n, count: 0, amount: 0 };
      x.count += count; x.amount += c;
      tenders.set(n, x);
    }
  }
  const web = { name: "Online (card)", count: 0, amount: 0 };
  for (const o of online) {
    const day = byDay.get(o.pickup_date);
    if (!day) continue;
    const food = cents(o.subtotal) - cents(o.discount);
    t.onlineSales += food; t.onlineOrders++; t.onlineTax += cents(o.tax); t.onlineTips += cents(o.tip); t.discounts += cents(o.discount);
    if (o.delivery) t.deliveryCharged += cents(o.delivery.charge || 0);
    day.online += food; day.checks++;
    if (!detail) continue;
    web.count++; web.amount += cents(o.total);
    const h = Math.floor(toMinutes(o.pickup_time) / 60);
    if (hours[h]) hours[h].online += food;
  }
  const paidLinks = { name: "Catering (card)", count: 0, amount: 0 };
  for (const l of catering) {
    const day = byDay.get(l.paid_date);
    if (!day) continue;
    t.cateringSales += cents(l.paid); t.cateringPayments++;
    day.catering += cents(l.paid);
    paidLinks.count++; paidLinks.amount += cents(l.paid);
  }
  t.delivery = deliveryTally(online.filter((o) => byDay.has(o.pickup_date)));
  const out = { total: finish(t), partialDays: partial };
  if (!detail) return out;
  if (web.count) tenders.set(web.name, web);
  if (paidLinks.count) tenders.set(paidLinks.name, paidLinks);
  const wd = Array.from({ length: 7 }, (_, i) => ({ day: i, sales: 0, days: 0 }));
  for (const day of byDay.values()) {
    const w = wd[weekday(day.date)];
    w.sales += day.store + day.online; w.days++;
  }
  return {
    ...out,
    days: [...byDay.values()].map((d) => ({ date: d.date, store: dollars(d.store), online: dollars(d.online), catering: dollars(d.catering), checks: d.checks, read: d.read })),
    hours: hours.filter((h) => h.store || h.online).map((h) => ({ hour: h.hour, store: dollars(h.store), online: dollars(h.online) })),
    weekdays: wd.map((w) => ({ day: w.day, average: w.days ? dollars(w.sales / w.days) : 0, days: w.days })),
    tenders: [...tenders.values()].sort((a, b) => b.amount - a.amount).map((x) => ({ ...x, amount: dollars(x.amount) })),
  };
}

/**
 * The Sales tab for from..to (both included, not past today), next to the stretch it's compared with.
 * Reads what it can from Clover first (see readDays). day: one day of the week only (0 to 6).
 */
export async function salesReport(env, from, to, now, { refresh = false, day = null } = {}) {
  const today = localDay(now.getTime()).date;
  if (to > today) to = today;
  if (from > to) from = to;
  if (daysFrom(from, to).length > MAX_DAYS) throw new RangeError("Look at up to a year at a time.");
  const cmp = compareRange(from, to);
  const only = (list) => (day == null ? list : list.filter((d) => weekday(d) === day));
  const dates = only(daysFrom(from, to)), before = only(daysFrom(cmp.from, cmp.to));
  const s = await getSettings(env);
  // Refresh: the days shown (the latest month of them) are marked to read from Clover again;
  // their numbers stay on screen until they're read (the app asks again until nothing's pending)
  if (refresh && dates.length && cloverOn(env) && !sampleSales(env)) await rereadCloverDays(env, dates.slice(-REFRESH_DAYS)[0], to);
  const read = await readDays(env, [...dates, ...before], now, { size: s.salesReadAhead?.size });
  const [store, storeBefore, online, onlineBefore, catering, cateringBefore, names, giftsNow, giftsBefore, giftsLeft] = await Promise.all([
    storeDays(env, from, to, now), storeDays(env, cmp.from, cmp.to, now),
    onlineRows(env, from, to, now), onlineRows(env, cmp.from, cmp.to, now),
    paidPayLinks(env, from, to), paidPayLinks(env, cmp.from, cmp.to), dishNames(env, s),
    giftTotals(env, from, to), giftTotals(env, cmp.from, cmp.to), giftOutstanding(env),
  ]);
  const nowSum = summarize(dates, store, online, catering, true);
  const beforeSum = summarize(before, storeBefore, onlineBefore, cateringBefore, false);
  const items = dishReport(tallyDishes(dates, store, online, names), tallyDishes(before, storeBefore, onlineBefore, names), names);
  const reads = dates.map((d) => store.get(d)?.readAt).filter(Boolean).sort();
  return {
    from, to, today,
    compare: cmp,
    clover: salesOn(env),
    sample: sampleSales(env), // made up, for the sandbox
    pending: read.pending,
    error: read.error,
    unread: salesOn(env) ? dates.filter((d) => !store.has(d)).length : 0,
    now: nowSum.total, before: beforeSum.total,
    partialDays: nowSum.partialDays,
    days: nowSum.days, hours: nowSum.hours, weekdays: nowSum.weekdays, tenders: nowSum.tenders,
    dishes: items.dishes, unsold: items.unsold,
    // Gift cards: sold, used, given and refunded in this stretch (and the one compared), and what's on cards now
    gifts: { now: giftsNow, before: giftsBefore, outstanding: giftsLeft },
    // When in-store sales were last read from Clover (the latest day shown)
    cloverAt: reads.at(-1) || null,
  };
}
