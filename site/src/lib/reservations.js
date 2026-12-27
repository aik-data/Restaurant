/*
 * Reservations: the rules, shared by the website's Reserve page and the Worker
 * (worker/src/reservations.js), so both always agree on what's open.
 * ------------------------------------------------------------
 * No table map: each party holds tables for its seated time, like bars on a
 * timeline, and gives them back when that time is up:
 *   1–2 guests: 1 table for 1 hour 15 minutes     3–4: 1 table for 1 hour 30 minutes
 *   5–6: 2 tables for 1 hour 45 minutes          7–8: 2 tables for 2 hours
 *   (bigger parties: a table more per 4 guests, 15 minutes more per 2, at most 3 hours)
 * The owners set how many tables reservations may hold at once (4 to start), and
 * can change it for any one night. A time is open for a party when, all through its
 * seated time, the tables held stay within that, and fewer than `perStart` parties
 * start at that same time (so they don't all arrive at once).
 *
 * Times: every 15 minutes from opening until 30 minutes before closing (4:30 to
 * 7:30 PM), on days the restaurant is open (holiday closures and special hours from
 * the kitchen app's Hours tab count). Online: up to `maxOnline` guests (bigger
 * parties send a request the restaurant confirms), from today until `cutoff`
 * (3 PM) to `days` (30) days out. The kitchen app can add any reservation, even
 * past the limits (it's flagged).
 */
import { addDays, hoursOn, tehachapiNow, timeLabel, toHHMM, toMinutes } from "./pickup.js";

export const RESERVATION_DEFAULTS = { on: false, tables: 4, perStart: 2, maxOnline: 6, days: 30, cutoff: "15:00" };
export const STEP = 15; // minutes between reservation times
export const LAST_BEFORE_CLOSE = 30; // the last reservation is this long before closing
export const MAX_PARTY = 20; // the biggest party anyone can book or ask for
export const MAX_TABLES = 30; // the most tables the owners can set
/** Reservations in these states hold their tables (a request doesn't until it's confirmed) */
export const HOLDING = ["booked", "seated"];

const whole = (v, min, max, fallback) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};

/** The owners' settings (settings.reservations), with the defaults filled in: nights = { date: tables } */
export function reservationSettings(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const d = RESERVATION_DEFAULTS;
  const nights = {};
  for (const [date, t] of Object.entries(r.nights || {})) {
    const n = whole(t, 0, MAX_TABLES, null);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && n != null) nights[date] = n;
  }
  return {
    on: r.on === true,
    tables: whole(r.tables, 0, MAX_TABLES, d.tables),
    perStart: whole(r.perStart, 1, MAX_TABLES, d.perStart),
    maxOnline: whole(r.maxOnline, 1, MAX_PARTY, d.maxOnline),
    days: whole(r.days, 1, 90, d.days),
    cutoff: /^([01]\d|2[0-3]):[0-5]\d$/.test(r.cutoff || "") ? r.cutoff : d.cutoff,
    nights,
  };
}

/** How many tables a party takes, and for how long: 2 -> { tables: 1, minutes: 75 }, 6 -> { tables: 2, minutes: 105 } */
export function seating(party) {
  const p = Math.max(1, Math.floor(Number(party)) || 1);
  return { tables: Math.ceil(p / 4), minutes: Math.min(180, 60 + 15 * Math.ceil(p / 2)) };
}

/** "1 hr 15 min" */
export function minutesText(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return [h ? `${h} hr` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}

/** The tables reservations may hold at once on a date (that night's number if the owners set one) */
export const tablesOn = (settings, date) => (settings.nights[date] ?? settings.tables);

/** The reservation times on a date, in minutes past midnight ([] when closed) */
export function timesOn(date, schedule, live) {
  const hours = hoursOn(date, schedule, live);
  if (!hours) return [];
  const out = [];
  for (let m = toMinutes(hours.open); m <= toMinutes(hours.close) - LAST_BEFORE_CLOSE; m += STEP) out.push(m);
  return out;
}

const holds = (r) => HOLDING.includes(r.status);
const startOf = (r) => toMinutes(r.time);

/** Tables held at a minute by these reservations ({ time, tables, minutes, status }) */
export function heldAt(list, minute) {
  let n = 0;
  for (const r of list) if (holds(r) && startOf(r) <= minute && minute < startOf(r) + r.minutes) n += r.tables;
  return n;
}

/**
 * Would a party at `time` fit? Checks every 15 minutes of its seated time against the tables
 * limit, and the parties already starting then. Returns { ok, tables, minutes, peak (tables held
 * at the busiest moment, with this party), starting (parties already starting then),
 * tablesOver, startsOver, from, to (the stretch over the limit, in minutes) }.
 * skipId: a reservation to leave out (the one being moved).
 * @param {{ id?: number, time: string, tables: number, minutes: number, status: string }[]} list
 * @param {string} time
 * @param {number} party
 * @param {number} limit
 * @param {number} perStart
 * @param {number | null} [skipId]
 */
export function fits(list, time, party, limit, perStart, skipId = null) {
  const others = skipId == null ? list : list.filter((r) => r.id !== skipId);
  const { tables, minutes } = seating(party);
  const start = toMinutes(time);
  let peak = 0, from = null, to = null;
  for (let m = start; m < start + minutes; m += STEP) {
    const held = heldAt(others, m) + tables;
    if (held > peak) peak = held;
    if (held > limit) { if (from == null) from = m; to = m + STEP; }
  }
  const starting = others.filter((r) => holds(r) && r.time === toHHMM(start)).length;
  const tablesOver = peak > limit, startsOver = starting >= perStart;
  return { ok: !tablesOver && !startsOver, tables, minutes, peak, starting, tablesOver, startsOver, from, to };
}

/** Tables held through the evening, every 15 minutes from `first` to `last` (minutes): [{ time, label, tables }] */
export function timeline(list, first, last) {
  const out = [];
  for (let m = first; m < last; m += STEP) out.push({ time: toHHMM(m), label: timeLabel(m), tables: heldAt(list, m) });
  return out;
}

/**
 * Where each party goes on the evening's board: a row for every table reservations may hold, and each
 * party on as many rows as it holds tables, for its seated time (rows next to each other when it can).
 * There's no table map, so a row isn't one table in the room. A party past the limit (the one added
 * over it, when there is one) is on an extra row under it; a request for the night (it holds nothing
 * yet) goes where it would fit.
 * Returns { rows, parties: [{ r, rows: [0, 1] }] }.
 */
export function boardRows(list, limit) {
  const busy = [], end = (r) => startOf(r) + r.minutes;
  const free = (i, r) => !(busy[i] || []).some((x) => startOf(x) < end(r) && startOf(r) < end(x));
  const byStart = (a, b) => startOf(a) - startOf(b) || b.tables - a.tables || a.id - b.id;
  const parties = [...list.filter(holds).sort((a, b) => !!a.over - !!b.over || byStart(a, b)), ...list.filter((r) => r.status === "requested").sort(byStart)].map((r) => {
    let rows = [];
    for (let i = 0; i + r.tables <= limit && !rows.length; i++) {
      const together = Array.from({ length: r.tables }, (_, k) => i + k);
      if (together.every((k) => free(k, r))) rows = together;
    }
    if (!rows.length) for (let i = 0; rows.length < r.tables; i++) if (free(i, r)) rows.push(i);
    for (const i of rows) (busy[i] ||= []).push(r);
    return { r, rows };
  });
  return { rows: Math.max(limit, busy.length), parties };
}

/** Can guests book this date online now? "" if so, or why not */
export function closedReason(date, settings, schedule, live, now = new Date()) {
  const t = tehachapiNow(now);
  if (!settings.on) return "off";
  if (date < t.date || date > addDays(t.date, settings.days)) return "range";
  if (!hoursOn(date, schedule, live)) return "closed";
  if (date === t.date && t.minutes >= toMinutes(settings.cutoff)) return "cutoff";
  return "";
}

/** The dates guests can book online, today (until the cutoff) to `days` out, open days only: ["2026-12-01", ...] */
export function bookingDates(settings, schedule, live, now = new Date()) {
  const t = tehachapiNow(now);
  const out = [];
  for (let i = 0; i <= settings.days; i++) {
    const d = addDays(t.date, i);
    if (!closedReason(d, settings, schedule, live, now)) out.push(d);
  }
  return out;
}

/**
 * The Reserve page's times for a party on a date: [{ time, label, open }]. A party bigger than
 * `maxOnline` asks for a time instead, so every time shows as open to ask for.
 */
export function openTimes(list, date, party, settings, schedule, live, now = new Date()) {
  if (closedReason(date, settings, schedule, live, now)) return [];
  const t = tehachapiNow(now);
  const limit = tablesOn(settings, date);
  const asking = party > settings.maxOnline;
  return timesOn(date, schedule, live)
    .filter((m) => date !== t.date || m > t.minutes)
    .map((m) => ({ time: toHHMM(m), label: timeLabel(m), open: asking || fits(list, toHHMM(m), party, limit, settings.perStart).ok }));
}
