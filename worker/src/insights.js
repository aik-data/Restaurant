/*
 * What the owners' smart screens are built on: every night's sales for the last 400 days, in one small
 * answer (GET /kitchen/insights, owners only). The app works out the rest itself (site/src/lib/insights.js):
 * how tonight compares with a usual one, the week ahead, the year, and the answers to typed questions.
 *
 * Each day: store and online sales (food and drink before tax and tips, as on the Sales tab), catering
 * payments, checks, tips, sales by hour, and wages (hours clocked x each person's rate). In dollars.
 * Days with nothing at all are left out.
 */
import { addDays, toMinutes } from "../../site/src/lib/pickup.js";
import { localDay, readDays, salesOn } from "./sales.js";
import { sampleDays, sampleSales } from "./sample.js";
import { database, getSettings, onlineSalesRows, paidPayLinks } from "./store.js";
import { laborByDay } from "./timesheet.js";

const DAYS = 400;
const dollars = (c) => Math.round(c) / 100;
const cents = (n) => Math.round(Number(n || 0) * 100);

/** Each day's in-store totals and hours, without its dishes (they're most of the size) */
async function storeDays(env, from, to, now) {
  if (sampleSales(env)) return new Map([...sampleDays(from, to, now, false)].map(([d, x]) => [d, x.data]));
  const db = await database(env);
  const { results } = await db.prepare(`SELECT date, json_extract(data, '$.sales') AS sales, json_extract(data, '$.checks') AS checks,
    json_extract(data, '$.tips') AS tips, json_extract(data, '$.hours') AS hours FROM clover_days WHERE date >= ?1 AND date <= ?2`).bind(from, to).all();
  return new Map(results.map((r) => [r.date, { sales: r.sales || 0, checks: r.checks || 0, tips: r.tips || 0, hours: JSON.parse(r.hours || "{}") }]));
}

export async function insights(env, now) {
  const today = localDay(now.getTime()).date;
  const from = addDays(today, -DAYS);
  const s = await getSettings(env);
  // Tonight's checks so far (the older days are read by the schedule and the Sales tab)
  const read = await readDays(env, [today], now, { size: s.salesReadAhead?.size });
  const [store, online, catering, labor] = await Promise.all([
    storeDays(env, from, today, now), onlineSalesRows(env, from, today), paidPayLinks(env, from, today), laborByDay(env, from, today, now),
  ]);
  const days = new Map();
  const day = (d) => {
    if (!days.has(d)) days.set(d, { date: d, store: 0, online: 0, catering: 0, checks: 0, tips: 0, hours: {}, labor: 0, minutes: 0 });
    return days.get(d);
  };
  const hour = (x, h, c) => { x.hours[h] = (x.hours[h] || 0) + c; };
  for (const [d, x] of store) {
    if (!x.sales && !x.checks) continue;
    const y = day(d);
    y.store += x.sales; y.checks += x.checks; y.tips += x.tips;
    for (const [h, [, c]] of Object.entries(x.hours)) hour(y, h, c);
    if (x.labor) { y.labor += x.labor.cents; y.minutes += x.labor.minutes; }
  }
  for (const o of online) {
    const y = day(o.pickup_date), food = cents(o.subtotal) - cents(o.discount);
    y.online += food; y.checks++; y.tips += cents(o.tip);
    hour(y, Math.floor(toMinutes(o.pickup_time) / 60), food);
  }
  for (const l of catering) day(l.paid_date).catering += cents(l.paid);
  if (!sampleSales(env)) for (const [d, x] of labor) { const y = days.get(d); if (y) { y.labor += x.cents; y.minutes += x.minutes; } }
  return {
    today, at: now.toISOString(),
    clover: salesOn(env), sample: sampleSales(env), error: read.error,
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({
      ...d, store: dollars(d.store), online: dollars(d.online), catering: dollars(d.catering), tips: dollars(d.tips), labor: dollars(d.labor),
      hours: Object.fromEntries(Object.entries(d.hours).map(([h, c]) => [h, dollars(c)])),
    })),
  };
}
