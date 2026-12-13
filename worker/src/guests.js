/**
 * A guest's history: their online pickup orders, reservations and catering requests,
 * and what they add up to (the owners' Customers tab, and the badge on each reservation).
 *
 * The same guest is the same email address, or the same phone number (its last 10 digits),
 * since a reservation taken over the phone often has no email address. The restaurant's own
 * number and made-up ones (0000000000) don't tie anyone together. In-store sales aren't here:
 * Clover doesn't tell us who paid.
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { addDays, timeLabel, toMinutes } from "../../site/src/lib/pickup.js";
import { slug } from "../../site/src/lib/menu-live.js";
import { kindOf } from "./sales.js";
import { database, phoneKey } from "./store.js";

/** A phone number's last 10 digits in SQL, as phoneKey() does it ("(661) 555-0102" -> "6615550102") */
const DIGITS = (col) => `substr(replace(replace(replace(replace(replace(replace(${col}, '(', ''), ')', ''), '-', ''), ' ', ''), '.', ''), '+', ''), -10)`;
const OWN = phoneKey(DATA.info.phone);

/** The phone number that can tie a guest's history together, or "" (none, ours, or made up) */
export function guestPhone(phone) {
  const k = phoneKey(phone);
  return k.length === 10 && k !== OWN && !/^(\d)\1{9}$/.test(k) ? k : "";
}

const RES_NUMBER = (id) => "R-" + (1000 + id);
const ORDER_NUMBER = (id) => "P-" + (1000 + id);
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekday = (ymd) => new Date(ymd + "T12:00:00Z").getUTCDay();
const daysBetween = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 86_400_000);
const round2 = (n) => Math.round(n * 100) / 100;
const testFilter = (env) => (env.PICKUP_MODE === "live" ? "AND test = 0" : "");

// Each dish's menu section, to leave drinks out of a guest's favorites
const SECTION = new Map(DATA.menu.flatMap((s) => s.items.map((it) => [it.id || slug(it.name), s.id])));
const isFood = (line) => kindOf(SECTION.get(String(line.id || "").split("|")[0]) || (String(line.id || "").startsWith("special") ? "specials" : ""), null, String(line.name || "")) === "food";

/** Everything one guest did, newest first: their orders, reservations and catering requests */
async function historyOf(env, email, phone) {
  const d = await database(env);
  const e = String(email || "").toLowerCase();
  const k = guestPhone(phone);
  const who = (emailCol, phoneCol) => `(lower(${emailCol}) = ?1 AND ?1 != '') OR (?2 != '' AND ${DIGITS(phoneCol)} = ?2)`;
  const [orders, reservations, catering] = await Promise.all([
    d.prepare(`SELECT id, created_at, pickup_date, pickup_time, items, total, discount, promo_code, status, test FROM orders WHERE (${who("email", "phone")}) ${testFilter(env)} ORDER BY pickup_date DESC, pickup_time DESC, id DESC LIMIT 500`).bind(e, k).all(),
    d.prepare(`SELECT id, date, time, party, status, source, created_at FROM reservations WHERE ${who("email", "phone")} ORDER BY date DESC, time DESC, id DESC LIMIT 500`).bind(e, k).all(),
    d.prepare(
      `SELECT r.id, r.kind, r.event_date, r.guests, r.title, r.status, r.created_at, COALESCE(p.paid, 0) AS paid FROM requests r
       LEFT JOIN (SELECT request_id, SUM(paid) AS paid FROM pay_links WHERE status = 'paid' GROUP BY request_id) p ON p.request_id = r.id
       WHERE ${who("r.email", "r.phone")} ORDER BY r.event_date DESC, r.id DESC LIMIT 200`
    ).bind(e, k).all(),
  ]);
  return { orders: orders.results, reservations: reservations.results, catering: catering.results };
}

/** "About every 9 days", "About every 3 weeks" */
function cadence(days) {
  if (days <= 1) return "About every day";
  if (days < 14) return `About every ${days} days`;
  if (days < 60) return `About every ${Math.round(days / 7)} weeks`;
  const m = Math.round(days / 30);
  return `About every ${m} months`;
}

/** The time most of a guest's orders are for, to the quarter hour: "6:15 PM" */
function usualTime(times) {
  const mins = times.map(toMinutes).sort((a, b) => a - b);
  const mid = mins[Math.floor((mins.length - 1) / 2)];
  return timeLabel(Math.round(mid / 15) * 15);
}

/**
 * One guest's KPIs and timeline. rank: where their online spend places them ({ place, of }, or null).
 * Orders count once they're placed and not cancelled; a reservation is a visit once they were seated.
 */
export function guestSummary(h, today, rank = null) {
  const kept = h.orders.filter((o) => o.status !== "cancelled");
  const spent = round2(kept.reduce((t, o) => t + Number(o.total || 0), 0));
  const dates = kept.map((o) => o.pickup_date).sort();
  const first = dates[0] || null, last = dates[dates.length - 1] || null;

  // Their favorite dishes: what they order most (food, not drinks), then in how many orders
  const dishes = new Map();
  for (const o of kept) {
    let lines = [];
    try { lines = JSON.parse(o.items); } catch { /* none */ }
    const seen = new Set();
    for (const l of Array.isArray(lines) ? lines : []) {
      if (!l || !isFood(l)) continue;
      const key = String(l.id || l.name);
      const x = dishes.get(key) || { name: String(l.name || ""), qty: 0, orders: 0 };
      x.qty += Number(l.qty) || 0;
      if (!seen.has(key)) { x.orders++; seen.add(key); }
      dishes.set(key, x);
    }
  }
  const favorites = [...dishes.values()].sort((a, b) => b.qty - a.qty || b.orders - a.orders || a.name.localeCompare(b.name)).slice(0, 3);

  // When they order: the weekday that holds at least half of their orders (2 or more), and the usual time
  let day = null;
  if (kept.length >= 2) {
    const n = [0, 0, 0, 0, 0, 0, 0];
    for (const o of kept) n[weekday(o.pickup_date)]++;
    const top = n.indexOf(Math.max(...n));
    if (n[top] >= 2 && n[top] * 2 >= kept.length) day = DAYS[top];
  }
  const time = kept.length >= 2 ? usualTime(kept.map((o) => o.pickup_time)) : null;

  // Reservations: declined requests never held a table, so they don't count
  const res = h.reservations.filter((r) => r.status !== "declined");
  const seated = res.filter((r) => r.status === "seated");
  const upcoming = res.filter((r) => (r.status === "booked" || r.status === "requested") && r.date >= today).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const noshows = res.filter((r) => r.status === "noshow").length;
  const cancelled = res.filter((r) => r.status === "cancelled").length;
  const sitting = res.filter((r) => r.status !== "cancelled");
  const party = sitting.length ? Math.round((sitting.reduce((t, r) => t + Number(r.party), 0) / sitting.length) * 10) / 10 : null;
  const lastVisit = seated.map((r) => r.date).sort().pop() || null;

  // Codes: what they saved on the orders they used one on
  const withCode = kept.filter((o) => o.promo_code);
  const saved = round2(withCode.reduce((t, o) => t + Number(o.discount || 0), 0));

  const cateringPaid = round2(h.catering.reduce((t, r) => t + Number(r.paid || 0), 0));

  // Tags: the short words at the top of their card
  const tags = [];
  const lastSeen = [last, lastVisit].filter(Boolean).sort().pop() || null;
  const firstSeen = [first, ...res.map((r) => String(r.created_at).slice(0, 10)), ...h.catering.map((r) => String(r.created_at).slice(0, 10))].filter(Boolean).sort()[0] || null;
  if (kept.length >= 3 || seated.length >= 3) tags.push({ key: "regular", label: "Regular", tone: "good" });
  else if (firstSeen && firstSeen >= addDays(today, -30) && kept.length + seated.length <= 1) tags.push({ key: "new", label: "New", tone: "plain" });
  if (rank && rank.of >= 10 && rank.place <= Math.max(1, Math.round(rank.of / 10))) tags.push({ key: "top", label: "Top 10% by spend", tone: "good" });
  if (lastSeen && lastSeen < addDays(today, -60) && !upcoming.length) tags.push({ key: "lapsed", label: "Not back in 60 days", tone: "warn" });
  if (noshows) tags.push({ key: "noshow", label: `${noshows} no-show${noshows === 1 ? "" : "s"}`, tone: "bad" });
  if (kept.length >= 2 && withCode.length === kept.length) tags.push({ key: "codes", label: "Orders only with a code", tone: "warn" });
  if (h.catering.length) tags.push({ key: "catering", label: "Catering", tone: "plain" });

  // Everything, newest first
  const timeline = [
    ...h.orders.map((o) => ({
      kind: "order", date: o.pickup_date, time: o.pickup_time, number: ORDER_NUMBER(o.id), status: o.status,
      text: `Online pickup order${o.status === "cancelled" ? " (cancelled)" : ""}`,
      detail: [o.promo_code ? `code −$${Number(o.discount || 0).toFixed(2)}` : "", o.test ? "test" : ""].filter(Boolean).join(" · "),
      amount: Number(o.total || 0),
    })),
    ...h.reservations.map((r) => ({
      kind: "reservation", date: r.date, time: r.time, number: RES_NUMBER(r.id), status: r.status,
      text: `Reservation, party of ${r.party}`,
      detail: { booked: r.date >= today ? "booked" : "booked (not marked seated)", requested: "request", seated: "seated", noshow: "no-show", cancelled: "cancelled", declined: "declined" }[r.status] || r.status,
      amount: null,
    })),
    ...h.catering.map((r) => ({
      kind: "catering", date: r.event_date, time: "", number: "", status: r.status,
      text: r.kind === "event" ? `Event inquiry${r.guests ? `, ${r.guests} guests` : ""}` : `Catering request${r.guests ? `, ${r.guests} guests` : ""}`,
      detail: [r.title, { new: "new", confirmed: "confirmed", invoiced: "invoiced", paid: "paid", declined: "declined" }[r.status] || r.status].filter(Boolean).join(" · "),
      amount: Number(r.paid || 0) || null,
    })),
  ].sort((a, b) => (b.date + (b.time || "99:99")).localeCompare(a.date + (a.time || "99:99"))).slice(0, 60);

  return {
    stats: {
      orders: {
        count: kept.length, cancelled: h.orders.length - kept.length, spent, average: kept.length ? round2(spent / kept.length) : 0,
        first, last, daysSince: last ? daysBetween(last, today) : null,
        // How often: once there are 3 orders, so it's a pattern and not one gap
        every: kept.length >= 3 ? cadence(Math.max(1, Math.round(daysBetween(first, last) / (kept.length - 1)))) : null,
      },
      favorites,
      usual: { day, time },
      reservations: {
        count: res.length, seated: seated.length, upcoming: upcoming.length, noshows, cancelled, party, lastVisit,
        next: upcoming[0] ? { date: upcoming[0].date, time: timeLabel(toMinutes(upcoming[0].time)), party: upcoming[0].party, number: RES_NUMBER(upcoming[0].id) } : null,
      },
      codes: { used: withCode.length, saved },
      catering: { count: h.catering.length, paid: cateringPaid },
      rank,
    },
    tags,
    timeline,
  };
}

/** Where this much online spend places a guest among everyone who ordered online: { place, of } */
async function spendRank(env, email) {
  const d = await database(env);
  const { results } = await d.prepare(`SELECT lower(email) AS e, SUM(total) AS s FROM orders WHERE status != 'cancelled' ${testFilter(env)} GROUP BY lower(email)`).all();
  const mine = results.find((r) => r.e === String(email || "").toLowerCase());
  return mine ? { place: results.filter((r) => Number(r.s) > Number(mine.s)).length + 1, of: results.length } : null;
}

/** One customer's history and KPIs (the owners' Customers tab) */
export async function guestHistory(env, contact, today) {
  const [h, rank] = await Promise.all([historyOf(env, contact.email, contact.phone), spendRank(env, contact.email)]);
  return guestSummary(h, today, rank);
}

/**
 * The badge on each reservation in the app: { visit, regular, noshows, orders }.
 * visit: which visit this is (seated before it, plus this one); noshows: their other no-shows;
 * orders: their online pickup orders. Read for a night's list at once.
 */
export async function reservationBadges(env, list) {
  const out = new Map();
  if (!list.length) return out;
  const d = await database(env);
  const emails = [...new Set(list.map((r) => String(r.email || "").toLowerCase()).filter(Boolean))];
  const phones = [...new Set(list.map((r) => guestPhone(r.phone)).filter(Boolean))];
  const match = (emailCol, phoneCol) => `lower(${emailCol}) IN (SELECT value FROM json_each(?1)) OR ${DIGITS(phoneCol)} IN (SELECT value FROM json_each(?2))`;
  const [past, orders] = await Promise.all([
    d.prepare(`SELECT id, date, status, lower(email) AS e, ${DIGITS("phone")} AS k FROM reservations WHERE status IN ('seated', 'noshow') AND (${match("email", "phone")})`).bind(JSON.stringify(emails), JSON.stringify(phones)).all(),
    d.prepare(`SELECT id, lower(email) AS e, ${DIGITS("phone")} AS k FROM orders WHERE status != 'cancelled' ${testFilter(env)} AND (${match("email", "phone")})`).bind(JSON.stringify(emails), JSON.stringify(phones)).all(),
  ]);
  for (const r of list) {
    const e = String(r.email || "").toLowerCase(), k = guestPhone(r.phone);
    const same = (x) => (e && x.e === e) || (k && x.k === k);
    const mine = past.results.filter((x) => x.id !== r.id && same(x));
    const before = mine.filter((x) => x.status === "seated" && x.date < r.date).length;
    const ordersN = orders.results.filter(same).length;
    out.set(r.id, {
      visit: before + 1,
      regular: before + 1 >= 3 || ordersN >= 3,
      noshows: mine.filter((x) => x.status === "noshow").length,
      orders: ordersN,
    });
  }
  return out;
}
