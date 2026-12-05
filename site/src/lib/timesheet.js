/*
 * Employee timesheets: the rules shared by the Worker (worker/src/timesheet.js) and the
 * kitchen app (the Timesheet and Employees tabs), so the app, the email and the
 * spreadsheet always add up the same.
 *   - Each employee clocks in and out with their own 4-digit PIN.
 *   - Times are kept to the minute (a clock time's seconds are dropped).
 *   - Pay periods: the 1st to the 15th, and the 16th to the last day of the month.
 *   - A shift's hours count on the day it started (a shift past midnight stays on its first day).
 *   - A shift still open after MAX_OPEN_HOURS is a forgotten clock-out: it isn't counted
 *     until the owners add the clock-out.
 * Plain JavaScript (no TypeScript) because the Worker imports it too.
 */
import { addDays, tehachapiNow, timeLabel, toHHMM, toMinutes } from "./pickup.js";

export const PIN_LENGTH = 4;
/** "0427" yes; "427", "04270" and "04a7" no */
export const isPin = (s) => /^\d{4}$/.test(String(s ?? ""));
/** 1111, 1234, 9876: easy to guess, so a made-up PIN is never one of them */
export function easyPin(pin) {
  const d = String(pin).split("").map(Number);
  const step = d[1] - d[0];
  return Math.abs(step) <= 1 && d.every((x, i) => i === 0 || x - d[i - 1] === step);
}

/** A random PIN nobody in `taken` has (and not an easy one) */
export function makePin(taken = []) {
  const used = new Set(taken);
  const buf = new Uint32Array(1);
  for (let i = 0; i < 500; i++) {
    crypto.getRandomValues(buf);
    const pin = String(buf[0] % 10000).padStart(4, "0");
    if (!used.has(pin) && !easyPin(pin)) return pin;
  }
  for (let n = 0; n < 10000; n++) {
    const pin = String(n).padStart(4, "0");
    if (!used.has(pin)) return pin;
  }
  return "";
}

/** After this long, a shift with no clock-out is a forgotten one (not someone still at work) */
export const MAX_OPEN_HOURS = 16;
/** The longest shift the owners can enter */
export const MAX_SHIFT_HOURS = 24;
/** Days with more hours than this are marked (California counts hours past 8 in a day as overtime) */
export const LONG_DAY_MINUTES = 8 * 60;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const parts = (ymd) => ymd.split("-").map(Number);

/** The first day of the pay period a day is in: "2026-12-05" -> "2026-12-01", "2026-12-20" -> "2026-12-16" */
export function periodStart(ymd) {
  const [y, m, d] = parts(ymd);
  return `${y}-${String(m).padStart(2, "0")}-${d <= 15 ? "01" : "16"}`;
}

/** Is this the first day of a pay period (the 1st or the 16th)? */
export const isPeriodStart = (ymd) => /^\d{4}-\d{2}-(01|16)$/.test(String(ymd ?? ""));

/**
 * The pay period a day is in: { start, end, label: "Dec 1–15, 2026", long: "December 1–15, 2026",
 * prev, next } (prev and next: the first days of the periods before and after)
 */
export function payPeriod(ymd) {
  const start = periodStart(ymd);
  const [y, m, d] = parts(start);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = `${start.slice(0, 8)}${d === 1 ? "15" : String(last)}`;
  const span = `${d}–${d === 1 ? 15 : last}, ${y}`;
  return {
    start, end,
    label: `${MONTHS[m - 1].slice(0, 3)} ${span}`,
    long: `${MONTHS[m - 1]} ${span}`,
    prev: periodStart(addDays(start, -1)),
    next: addDays(end, 1),
  };
}

/** 452 -> "7 h 32 min", 480 -> "8 h", 45 -> "45 min" */
export function durationText(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
}

/** 452 -> "7.53": hours as payroll counts them */
export const decimalHours = (min) => (Math.round((min / 60) * 100) / 100).toFixed(2);

/** "2026-12-03" -> "Thu, Dec 3" */
export const dayLabel = (ymd) => {
  const [y, m, d] = parts(ymd);
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${MONTHS[m - 1].slice(0, 3)} ${d}`;
};

/** A moment to the minute, its seconds dropped: "2026-12-02T00:02:00.000Z" */
export const toMinute = (moment) => new Date(Math.floor(new Date(moment).getTime() / 60000) * 60000).toISOString();

/** Where a moment falls in Tehachapi: { date: "2026-12-01", minutes: 962, hhmm: "16:02", label: "4:02 PM" } */
export function localTime(iso) {
  const t = tehachapiNow(new Date(iso));
  return { date: t.date, minutes: t.minutes, hhmm: toHHMM(t.minutes), label: timeLabel(t.minutes) };
}

/** A day and a clock time in Tehachapi, as a moment: ("2026-12-01", "16:02") -> "2026-12-02T00:02:00.000Z" */
export function localInstant(ymd, hhmm) {
  const [y, m, d] = parts(ymd);
  const want = Date.UTC(y, m - 1, d) + toMinutes(hhmm) * 60000; // the clock time, read as if it were UTC
  let guess = want + 8 * 3600000; // Pacific standard time; daylight time is an hour less
  for (let i = 0; i < 3; i++) {
    const t = tehachapiNow(new Date(guess));
    const [ty, tm, td] = parts(t.date);
    const got = Date.UTC(ty, tm - 1, td) + t.minutes * 60000;
    if (got === want) break;
    guess += want - got;
  }
  return new Date(guess).toISOString();
}

/** Minutes between two moments */
export const minutesBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 60000);

/**
 * A shift as the app and the report show it.
 * state: "" (clocked out: counted), "now" (on the clock), "missing" (no clock-out after MAX_OPEN_HOURS: not counted)
 * soFar: minutes on the clock so far (state "now")
 */
export function shiftView(s, now = new Date()) {
  const start = localTime(s.in_at);
  const end = s.out_at ? localTime(s.out_at) : null;
  const open = !s.out_at;
  const since = minutesBetween(s.in_at, new Date(now).toISOString());
  const state = open ? (since < MAX_OPEN_HOURS * 60 ? "now" : "missing") : "";
  return {
    id: s.id, employeeId: s.employee_id, date: s.date,
    in: start.hhmm, inLabel: start.label,
    out: end ? end.hhmm : "", outLabel: end ? end.label : "",
    nextDay: !!end && end.date !== s.date,
    minutes: open ? 0 : minutesBetween(s.in_at, s.out_at),
    soFar: state === "now" ? Math.max(0, since) : 0,
    state,
    source: s.source === "added" ? "added" : "clock",
    edited: s.edited_by ? { by: s.edited_by, at: s.edited_at } : null,
  };
}

const byName = (a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.id - b.id;

/**
 * A pay period's hours, per person: every current employee (with or without hours) and anyone
 * else with a shift in it.
 *   shifts: rows from the database ({ id, employee_id, date, in_at, out_at, source, edited_at, edited_by })
 *   employees: [{ id, name, active }]
 * -> { minutes, shifts, missing: [{ id, employeeId, name, date, inLabel }],
 *      people: [{ id, name, active, minutes, days: [{ date, label, minutes, running, long, shifts }] }] }
 * running: the person's hours in the period through that day.
 */
export function periodReport(shifts, employees, now = new Date()) {
  const people = new Map();
  const person = (id) => {
    if (!people.has(id)) {
      const e = employees.find((x) => x.id === id);
      people.set(id, { id, name: e ? e.name : "Former employee", active: !!e?.active, minutes: 0, days: [] });
    }
    return people.get(id);
  };
  for (const e of employees) if (e.active) person(e.id);
  const missing = [];
  let total = 0, count = 0;
  const sorted = [...shifts].sort((a, b) => a.in_at.localeCompare(b.in_at));
  for (const s of sorted) {
    const p = person(s.employee_id);
    const v = shiftView(s, now);
    count++;
    let day = p.days.find((d) => d.date === s.date);
    if (!day) {
      day = { date: s.date, label: dayLabel(s.date), minutes: 0, running: 0, long: false, shifts: [] };
      p.days.push(day);
    }
    day.shifts.push(v);
    day.minutes += v.minutes;
    if (v.state === "missing") missing.push({ id: v.id, employeeId: p.id, name: p.name, date: s.date, inLabel: v.inLabel });
  }
  for (const p of people.values()) {
    p.days.sort((a, b) => a.date.localeCompare(b.date));
    for (const d of p.days) {
      p.minutes += d.minutes;
      d.running = p.minutes;
      d.long = d.minutes > LONG_DAY_MINUTES;
    }
    total += p.minutes;
  }
  return { minutes: total, shifts: count, missing, people: [...people.values()].sort(byName) };
}

/** What the spreadsheet and the email say about a shift ("" for a plain clocked shift) */
export function shiftNote(s) {
  if (s.state === "missing") return "No clock-out: not counted";
  if (s.state === "now") return "Still on the clock: not counted yet";
  if (s.edited) return `${s.source === "added" ? "Added" : "Changed"} by ${s.edited.by}`;
  return "";
}

// A cell, quoted when it needs to be, and never read as a formula by a spreadsheet
function csvCell(value) {
  let s = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The pay period as a spreadsheet (CSV): a row per shift, then each person's total, then everyone's */
export function periodCsv(report) {
  const rows = [["Employee", "Date", "Clock in", "Clock out", "Hours", "Note"]];
  for (const p of report.people) {
    if (!p.days.length) continue;
    for (const d of p.days) {
      for (const s of d.shifts) {
        const out = s.state ? "" : s.outLabel + (s.nextDay ? " (next day)" : "");
        rows.push([p.name, d.date, s.inLabel, out, s.state ? "" : decimalHours(s.minutes), shiftNote(s)]);
      }
    }
    rows.push([p.name, "Total", "", "", decimalHours(p.minutes), ""]);
  }
  rows.push(["Everyone", "Total", "", "", decimalHours(report.minutes), ""]);
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** The spreadsheet's file name: "perfetto-hours-2026-12-01-to-2026-12-15.csv" */
export const csvName = (period) => `perfetto-hours-${period.start}-to-${period.end}.csv`;
