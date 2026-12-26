/*
 * Made-up sales for the sandbox (SAMPLE_SALES = "on" in wrangler.toml, [env.staging.vars] only).
 * ------------------------------------------------------------
 * The sandbox's Clover key reads the menu, not payments, so it has no in-store sales, and its online
 * orders are tests, which don't count. These stand in for both, in the shapes sales.js reads (a saved
 * day from Clover, and an online order), so every screen built on sales can be tried.
 * They're worked out from the date each time (the same day always gives the same numbers) and never
 * saved, and every answer built on them says `sample: true`, so the app can say so on the screen.
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { normName } from "../../site/src/lib/menu-live.js";
import { addDays, tehachapiNow } from "../../site/src/lib/pickup.js";

export const sampleSales = (env) => env.SAMPLE_SALES === "on";

/** The same number from 0 to 1 for the same words, every time (seed and stir: its two halves, for doing a lot of them quickly) */
function seed(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h;
}
function stir(h) {
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const chance = (text) => stir(seed(text));

const NIGHT = { 2: 1450, 3: 1600, 4: 1950, 5: 3250, 6: 3700 }; // a usual night's sales, by weekday
const HOURS = { 16: 0.08, 17: 0.25, 18: 0.34, 19: 0.25, 20: 0.08 };
const weekday = (ymd) => new Date(ymd + "T12:00:00Z").getUTCDay();
const SHUT = new Set(["01-01", "07-04", "12-24", "12-25"]);

// How often each dish sells next to the others, and whether it's catching on (+) or going quiet (-)
const DISHES = DATA.menu.filter((s) => !["add-ons", "dressings"].includes(s.id)).flatMap((s) => s.items.map((it) => ({
  name: it.name, key: "name:" + normName(it.name), seed: seed(it.name),
  cents: Math.round((s.id === "drinks" ? 5 + chance("p" + it.name) * 6 : s.id === "desserts" ? 9 : /app|salad|side/.test(s.id) ? 9 + chance("p" + it.name) * 6 : 19 + chance("p" + it.name) * 11)) * 100,
  weight: 0.25 + chance("w" + it.name) ** 3 * 5,
  drift: chance("d" + it.name) > 0.86 ? 1.1 : chance("d" + it.name) < 0.12 ? -0.65 : 0,
})));

// The owners' specials: one runs each weekend (Friday and Saturday), and another some Saturdays, so each comes around every few weeks
const SPECIALS = (DATA.specials || []).map((s) => ({ name: s.name, key: "name:" + normName(s.name), cents: Math.round(23 + chance("p" + s.name) * 9) * 100, pull: 0.7 + chance("w" + s.name) * 0.9 }));
const specialsOn = (date) => {
  const week = Math.floor(Date.parse(date) / 6048e5), day = weekday(date);
  if (!SPECIALS.length || day < 5) return [];
  return [SPECIALS[(week * 4) % SPECIALS.length], ...(day === 6 && week % 2 ? [SPECIALS[(week * 4 + 7) % SPECIALS.length]] : [])];
};

// What online orders are made of: no drinks. A dish comes up as often as it sells (one of 512 places each)
const WEB = (() => {
  const list = DATA.menu.filter((s) => s.id !== "drinks").flatMap((s) => s.items.map((it) => ({ it, d: DISHES.find((x) => x.name === it.name) }))).filter((x) => x.d);
  const all = list.reduce((n, x) => n + x.d.weight, 0);
  let sum = 0;
  const ends = list.map((x) => (sum += x.d.weight / all) * 512);
  return Array.from({ length: 512 }, (_, i) => list[Math.max(0, ends.findIndex((e) => i < e))]);
})();

/** Made-up online orders, like store.js onlineSalesRows: a few a night, one to three dishes each, up to this moment tonight */
export function sampleOrders(from, to, now) {
  const t = tehachapiNow(now), out = [];
  for (let d = from; d <= to && d <= t.date; d = addDays(d, 1)) {
    const base = NIGHT[weekday(d)];
    if (!base || SHUT.has(d.slice(5))) continue;
    const day = seed(d + " online"), r = (n) => stir(day ^ Math.imul(n + 1, 2654435761));
    for (let i = 0, count = Math.round((base / 480) * (0.6 + r(0) * 0.9)); i < count; i++) {
      const minute = 16 * 60 + 30 + Math.floor(r(i * 9 + 1) * 16) * 15;
      if (d === t.date && minute > t.minutes) continue;
      const items = new Map();
      for (let k = 0, plates = 1 + Math.floor(r(i * 9 + 2) * 3); k < plates; k++) {
        const x = WEB[Math.floor(r(i * 9 + 3 + k) * 512)], qty = r(i * 9 + 6 + k) > 0.8 ? 2 : 1;
        if (!items.has(x)) items.set(x, { id: x.it.id, name: x.it.name, qty, amount: (qty * x.d.cents) / 100 });
      }
      const subtotal = [...items.values()].reduce((n, l) => n + l.amount, 0), tax = Math.round(subtotal * 8.25) / 100, tip = Math.round(subtotal * 12) / 100;
      out.push({
        pickup_date: d, pickup_time: `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, "0")}`, items: [...items.values()],
        subtotal, discount: 0, tax, tip, total: Math.round((subtotal + tax + tip) * 100) / 100, delivery: null,
      });
    }
  }
  return out;
}

/** One night's in-store totals, in cents, like sales.js blankDay; share: how much of it has happened (0 to 1 for each hour) */
function sampleDay(date, today, done, withDishes) {
  const base = NIGHT[weekday(date)];
  if (!base || SHUT.has(date.slice(5))) return null;
  const r = (k) => chance(date + k);
  const month = Number(date.slice(5, 7));
  const season = [0.9, 1.02, 0.97, 0.98, 1.06, 1.03, 0.97, 0.95, 0.98, 1.02, 1.05, 1.14][month - 1];
  const daysAgo = (Date.parse(today) - Date.parse(date)) / 864e5;
  const whole = base * season * (1 - daysAgo * 0.0003) * (0.84 + r("a") * 0.2 + r("b") * 0.12) * (r("big") > 0.96 ? 1.32 : 1);
  const hours = {};
  let sales = 0, checks = 0;
  for (const [h, part] of Object.entries(HOURS)) {
    const c = Math.round(whole * part * (0.85 + r("h" + h) * 0.3) * done(Number(h)) * 100);
    if (!c) continue;
    const n = Math.max(1, Math.round(c / (5600 + r("c" + h) * 1600)));
    hours[h] = [n, c];
    sales += c; checks += n;
  }
  const dishes = {};
  const recent = Math.max(0, 1 - daysAgo / 28); // 1 today, 0 four weeks ago and before
  if (withDishes) {
    const day = seed(date);
    const weights = DISHES.map((d) => d.weight * (1 + d.drift * recent) * (0.55 + stir(day ^ d.seed) * 0.9));
    const pot = weights.reduce((a, b) => a + b, 0);
    DISHES.forEach((d, i) => {
      const qty = Math.round((sales / 1750) * (weights[i] / pot));
      if (qty > 0) dishes[d.key] = [d.name, qty, qty * d.cents];
    });
    for (const s of specialsOn(date)) {
      const qty = Math.round((sales / 36000) * s.pull * (0.75 + stir(day ^ seed(s.name)) * 0.6));
      if (qty > 0) dishes[s.key] = [s.name, qty, qty * s.cents];
    }
  }
  const tax = Math.round(sales * 0.0825), tips = Math.round(sales * (0.165 + r("t") * 0.05));
  const cash = Math.round((sales + tax + tips) * (0.1 + r("k") * 0.08)), cashChecks = Math.round(checks * 0.14);
  return {
    v: 1, payments: checks, checks, sales, tax, tips, refunds: 0, hours, dishes, giftSold: [0, 0],
    tenders: { Card: [checks - cashChecks, sales + tax + tips - cash], Cash: [cashChecks, cash] },
  };
}

/** date -> { data, readAt, done }, like store.js cloverDays, up to this moment tonight; withDishes: false leaves what sold out (a year of it is a lot to work out) */
export function sampleDays(from, to, now, withDishes = true) {
  const t = tehachapiNow(now);
  const out = new Map();
  for (let d = from; d <= to && d <= t.date; d = addDays(d, 1)) {
    const done = d < t.date ? () => 1 : (h) => Math.min(1, Math.max(0, (t.minutes - Math.max(h * 60, 16 * 60 + 30)) / (h === 16 ? 30 : 60)));
    const data = sampleDay(d, t.date, done, withDishes);
    out.set(d, { data: data || { v: 1, payments: 0, checks: 0, sales: 0, tax: 0, tips: 0, refunds: 0, hours: {}, dishes: {}, giftSold: [0, 0], tenders: {} }, readAt: now.toISOString(), done: d < t.date });
  }
  return out;
}
