/*
 * Employee timesheets (the kitchen app's Timesheet and Employees tabs).
 * ------------------------------------------------------------
 * The owners give each employee a 4-digit PIN in the Employees tab. On the kitchen
 * tablet's Timesheet tab (either view) an employee taps Clock in or Clock out and types
 * their PIN; the time is kept to the minute. The rules shared with the app (pay periods,
 * adding up, the spreadsheet) are in site/src/lib/timesheet.js.
 *   - Clocking in again is refused while the last shift is still open (up to
 *     MAX_OPEN_HOURS). Past that it's a forgotten clock-out: the employee can clock in,
 *     and the owners fix the old shift (it isn't counted until they do).
 *   - Clocking out without being clocked in is refused (the owners add the hours).
 *   - Wrong PINs are counted: MAX_WRONG_PINS in WRONG_PIN_MINUTES make that connection wait.
 * The owners (Employees tab): employees and their PINs (one PIN per current employee),
 * each pay period's hours, fixing shifts (add, change, remove: each is logged and marked
 * on the shift), and emailing a pay period to their accountant with a spreadsheet (CSV)
 * attached, copying the restaurant's inbox. Removing an employee keeps their hours and
 * frees their PIN.
 * Hourly rates: an employee's first rate counts for every pay period. A rate set earlier in
 * this pay period is simply replaced (a correction). A rate from an earlier pay period
 * changes either from this pay period on (a raise; the pay periods before keep the old
 * rate) or for every pay period (it was wrong): the owners choose.
 *
 *   GET  /kitchen/timesheet                 -> who's on the clock (both views)
 *   POST /kitchen/timesheet { kind, pin }   -> clock in ("in") or out ("out")
 *   POST /kitchen/timesheet/hours { pin }   -> an employee's own hours, this pay period and the last
 *   GET  /kitchen/employees?period          -> employees, PINs and a pay period's hours (owners)
 *   POST /kitchen/employees { action, ... } -> employee.add/edit/remove/restore, shift.add/edit/remove,
 *                                              accountant, email (owners)
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { addDays, tehachapiNow } from "../../site/src/lib/pickup.js";
import {
  MAX_OPEN_HOURS, MAX_RATE, csvName, dayLabel, decimalHours, durationText, isPin, localInstant, localTime, makePin,
  minutesBetween, money, payPeriod, periodCsv, periodReport, rateCents, shiftNote, toMinute,
} from "../../site/src/lib/timesheet.js";
import { addLog, database, getSettings, recentFailedLogins, recordFailedLogin, setSetting } from "./store.js";
import { clean, oneLine, escapeHtml, layout, sendEmail, senderFor, isEmail, isDate } from "./shared.js";

export const MAX_WRONG_PINS = 10;
export const WRONG_PIN_MINUTES = 10;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const OPEN_MS = MAX_OPEN_HOURS * 3600000;
const FOREVER = "9999-12-31T00:00:00.000Z";
const KEEP_SENT = 48; // pay periods whose "emailed" note is kept (two years)

const firstName = (name) => String(name).split(/\s+/)[0];
const inbox = (env) => String(env.CATERING_TO_EMAIL || "").split(",").map((s) => s.trim()).filter(Boolean);
const longDay = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

/* ---------- the database ---------- */

async function employeeList(env) {
  const d = await database(env);
  const { results } = await d.prepare("SELECT id, name, pin, active FROM employees ORDER BY name COLLATE NOCASE, id").all();
  return results.map((e) => ({ id: e.id, name: e.name, pin: e.pin, active: !!e.active }));
}

/** Each employee's hourly rates, by the pay period they count from: Map id -> [{ id, starts, cents, set_at }] */
async function rateChanges(env) {
  const d = await database(env);
  const { results } = await d.prepare("SELECT id, employee_id, starts, cents, set_at FROM employee_rates ORDER BY starts").all();
  const by = new Map();
  for (const r of results) {
    if (!by.has(r.employee_id)) by.set(r.employee_id, []);
    by.get(r.employee_id).push(r);
  }
  return by;
}

/** The rate in the pay period that starts on `start`: the last one that began by then ("" is every pay period) */
const rateIn = (changes = [], start) => changes.filter((c) => c.starts <= start).at(-1) || null;

/** { employee id: cents or null } in the pay period that starts on `start` */
const ratesIn = (changes, start) => Object.fromEntries([...changes].map(([id, list]) => [id, rateIn(list, start)?.cents ?? null]));

async function shiftsBetween(env, from, to) {
  const d = await database(env);
  const { results } = await d.prepare("SELECT * FROM shifts WHERE date >= ?1 AND date <= ?2 ORDER BY in_at").bind(from, to).all();
  return results;
}

/** Shifts with no clock-out yet: someone on the clock, or a forgotten clock-out */
async function openShifts(env) {
  const d = await database(env);
  const { results } = await d.prepare("SELECT s.*, e.name, e.active FROM shifts s JOIN employees e ON e.id = s.employee_id WHERE s.out_at IS NULL ORDER BY s.in_at DESC LIMIT 100").all();
  return results;
}

const isCurrent = (s, now) => Date.parse(toMinute(now)) - Date.parse(s.in_at) < OPEN_MS;

/** "4:02 PM", or "Tue, Dec 1 at 11:30 PM" when it wasn't today */
function sinceText(inAt, now) {
  const t = localTime(inAt);
  return t.date === tehachapiNow(now).date ? t.label : `${dayLabel(t.date)} at ${t.label}`;
}

/** Forgotten clock-outs, newest first: [{ id, employeeId, name, date, inLabel, period }] */
function forgotten(open, now) {
  return open.filter((s) => !isCurrent(s, now)).map((s) => ({
    id: s.id, employeeId: s.employee_id, name: s.name, date: s.date, inLabel: localTime(s.in_at).label, period: payPeriod(s.date).start,
  }));
}

/** Hours clocked and what they cost, by day: date -> { minutes, cents }. Someone on the clock counts up to now; a forgotten clock-out doesn't */
export async function laborByDay(env, from, to, now) {
  const [shifts, rates] = [await shiftsBetween(env, from, to), await rateChanges(env)];
  const out = new Map();
  for (const s of shifts) {
    if (!s.out_at && !isCurrent(s, now)) continue;
    const minutes = Math.max(0, minutesBetween(s.in_at, s.out_at || toMinute(now)));
    const day = out.get(s.date) || { minutes: 0, cents: 0 };
    day.minutes += minutes;
    day.cents += Math.round((minutes / 60) * (rateIn(rates.get(s.employee_id), payPeriod(s.date).start)?.cents || 0));
    out.set(s.date, day);
  }
  return out;
}

/** How many forgotten clock-outs there are (the Employees tab's badge) */
export async function missingClockOuts(env, now) {
  const d = await database(env);
  const r = await d.prepare("SELECT COUNT(*) AS n FROM shifts WHERE out_at IS NULL AND in_at <= ?1").bind(new Date(Date.parse(toMinute(now)) - OPEN_MS).toISOString()).first();
  return Number(r?.n || 0);
}

/* ---------- the Timesheet tab: clocking in and out ---------- */

/** Who's on the clock now, and whether there are employees at all */
export async function clockScreen(env, now) {
  const d = await database(env);
  const count = await d.prepare("SELECT COUNT(*) AS n FROM employees WHERE active = 1").first();
  const onClock = (await openShifts(env))
    .filter((s) => s.active && isCurrent(s, now))
    .sort((a, b) => a.in_at.localeCompare(b.in_at))
    .map((s) => ({ name: s.name, since: sinceText(s.in_at, now), minutes: Math.max(0, minutesBetween(s.in_at, toMinute(now))) }));
  return { now: now.toISOString(), today: tehachapiNow(now).date, employees: Number(count?.n || 0), onClock };
}

/** The current employee with this PIN: { id, name }. `connection` counts wrong PINs (the device's address). */
async function employeeByPin(env, rawPin, refuse, connection) {
  const key = "clock:" + connection;
  if ((await recentFailedLogins(env, key, WRONG_PIN_MINUTES)) >= MAX_WRONG_PINS) {
    refuse(`Too many wrong PINs. Wait ${WRONG_PIN_MINUTES} minutes and try again, or ask the owners for your PIN.`);
  }
  const pin = String(rawPin ?? "").trim();
  if (!isPin(pin)) refuse("Enter your 4-digit PIN.");
  const d = await database(env);
  const emp = await d.prepare("SELECT id, name FROM employees WHERE pin = ?1 AND active = 1").bind(pin).first();
  if (!emp) {
    await recordFailedLogin(env, key);
    refuse("That PIN isn't right. Try again, or ask the owners for yours.");
  }
  return emp;
}

/**
 * An employee clocks in or out with their PIN, on a device signed in as `who`.
 * -> { kind, name, label: "4:02 PM", from?: "4:02 PM", minutes?: 313, note }
 */
export async function punch(env, { who }, body, refuse, now, connection) {
  const kind = body.kind === "in" || body.kind === "out" ? body.kind : "";
  if (!kind) refuse("Choose Clock in or Clock out.");
  const emp = await employeeByPin(env, body.pin, refuse, connection);
  const d = await database(env);
  const at = toMinute(now);
  const local = localTime(at);
  const name = firstName(emp.name);
  const open = await d.prepare("SELECT * FROM shifts WHERE employee_id = ?1 AND out_at IS NULL ORDER BY in_at DESC LIMIT 1").bind(emp.id).first();
  const current = open && isCurrent(open, now) ? open : null;

  if (kind === "in") {
    if (current) refuse(`${name}, you're already clocked in (since ${sinceText(current.in_at, now)}). If you forgot to clock out earlier, clock out now and tell the owners the right time.`);
    // Only if no shift is open (two taps at once can't make two shifts)
    const r = await d.prepare(
      "INSERT INTO shifts (employee_id, date, in_at, source, clocked_by, created_at) SELECT ?1, ?2, ?3, 'clock', ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM shifts WHERE employee_id = ?1 AND out_at IS NULL AND in_at > ?6)"
    ).bind(emp.id, local.date, at, who, now.toISOString(), new Date(Date.parse(at) - OPEN_MS).toISOString()).run();
    if (!r.meta?.changes) refuse(`${name}, you're already clocked in.`);
    const note = open ? `Your clock-in on ${dayLabel(open.date)} at ${localTime(open.in_at).label} has no clock-out. Tell the owners when you left that day.` : "";
    return { kind, name: emp.name, label: local.label, note };
  }

  if (!current) {
    refuse(open
      ? `${name}, you aren't clocked in. Your last clock-in (${dayLabel(open.date)} at ${localTime(open.in_at).label}) has no clock-out: tell the owners when you left.`
      : `${name}, you aren't clocked in, so there's nothing to clock out. Tell the owners your hours so they can add them.`);
  }
  const r = await d.prepare("UPDATE shifts SET out_at = ?2 WHERE id = ?1 AND out_at IS NULL").bind(current.id, at).run();
  if (!r.meta?.changes) refuse(`${name}, you're already clocked out.`);
  return { kind, name: emp.name, label: local.label, from: sinceText(current.in_at, now), minutes: minutesBetween(current.in_at, at), note: "" };
}

/**
 * An employee looks up their own hours with their PIN (the Timesheet tab's My hours): this pay
 * period's and the one before, each day and shift as the owners see them (no pay).
 * -> { name, periods: [{ start, end, label, long, current, minutes, missing, days }] } (this one first)
 */
export async function myHours(env, body, refuse, now, connection) {
  const emp = await employeeByPin(env, body.pin, refuse, connection);
  const thisOne = payPeriod(tehachapiNow(now).date);
  const before = payPeriod(thisOne.prev);
  const d = await database(env);
  const { results } = await d.prepare("SELECT * FROM shifts WHERE employee_id = ?1 AND date >= ?2 AND date <= ?3 ORDER BY in_at")
    .bind(emp.id, before.start, thisOne.end).all();
  const periods = [thisOne, before].map((p) => {
    const r = periodReport(results.filter((s) => s.date >= p.start && s.date <= p.end), [{ id: emp.id, name: emp.name, active: true }], now);
    const me = r.people[0];
    return { start: p.start, end: p.end, label: p.label, long: p.long, current: p === thisOne, minutes: me.minutes, missing: r.missing.length, days: me.days };
  });
  return { name: emp.name, periods };
}

/* ---------- the Employees tab (the owners) ---------- */

/**
 * Employees, their PINs and hourly rates, and a pay period's hours and pay ("" for the one today is in).
 * Each employee's rate is this pay period's; rateEarlier: it was set in an earlier pay period (so
 * changing it asks whether the new one is for this pay period on, or every one).
 */
export async function employeesScreen(env, periodDay, now) {
  const today = tehachapiNow(now).date;
  const period = payPeriod(isDate(String(periodDay || "")) ? periodDay : today);
  const list = await employeeList(env);
  const open = await openShifts(env);
  const rates = await rateChanges(env);
  const report = periodReport(await shiftsBetween(env, period.start, period.end), list, now, ratesIn(rates, period.start));
  const thisPeriod = payPeriod(today).start;
  const began = localInstant(thisPeriod, "00:00");
  const t = (await getSettings(env)).timesheet || {};
  const sent = t.sent?.[period.start] || null;
  const changed = t.changed?.[period.start] || null;
  return {
    today,
    now: now.toISOString(),
    period: { ...period, current: today >= period.start && today <= period.end, over: period.end < today, future: period.start > today },
    employees: list.map((e) => {
      const s = open.find((x) => x.employee_id === e.id && isCurrent(x, now));
      const r = rateIn(rates.get(e.id), thisPeriod);
      return {
        ...e,
        rate: r?.cents ?? null,
        rateEarlier: !!r && r.set_at < began,
        onClock: s ? { since: sinceText(s.in_at, now), minutes: Math.max(0, minutesBetween(s.in_at, toMinute(now))) } : null,
      };
    }),
    report,
    // Forgotten clock-outs in any pay period
    forgotten: forgotten(open, now),
    accountant: t.accountant || "",
    emailReady: !!(env.RESEND_API_KEY && env.CATERING_FROM_EMAIL),
    // Emailed to the accountant, and changed by the owners since
    sent: sent ? { ...sent, changedSince: !!changed && changed > sent.at } : null,
  };
}

/** Base64 for an email attachment (in pieces, so a long spreadsheet fits) */
function base64(text) {
  const bytes = new TextEncoder().encode(text);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The accountant's email: { subject, html, text, csv } */
export function timesheetMessage(env, period, report, today) {
  const done = period.end < today;
  const people = report.people.filter((p) => p.days.length);
  const subject = `Perfetto hours: ${period.label}${done ? "" : " (so far)"}`;
  const file = csvName(period);
  const intro = `Here are the hours for ${DATA.info.name}'s employees for the pay period ${period.long}` +
    (done ? "." : `, through ${longDay(today)}. The pay period isn't over yet.`) +
    ` The same hours are attached as a spreadsheet (${file}).`;
  const times = (s) => {
    const end = s.state === "missing" ? "no clock-out" : s.state === "now" ? "still on the clock" : s.outLabel + (s.nextDay ? " (next day)" : "");
    return `${s.inLabel} – ${end}${s.edited ? "*" : ""}`;
  };
  const edited = people.some((p) => p.days.some((d) => d.shifts.some((s) => s.edited)));
  const notCounted = people.flatMap((p) => p.days.flatMap((d) => d.shifts.filter((s) => s.state).map((s) => `${p.name}, ${d.label}: ${shiftNote(s).toLowerCase()} (clocked in at ${s.inLabel})`)));
  // Pay, once anyone in it has an hourly rate
  const rated = people.some((p) => p.rate != null);
  const unrated = people.filter((p) => p.minutes && p.rate == null).map((p) => p.name);
  const payWords = (p) => (p.rate == null ? "" : ` · ${money(p.rate)} an hour · ${money(p.pay)}`);
  const payNotes = rated ? [
    "Pay is the hours × each person's hourly rate, before overtime and taxes.",
    ...(unrated.length ? [`No hourly rate for ${unrated.join(", ")}, so the pay total leaves out ${unrated.length === 1 ? "those hours" : "their hours"}.`] : []),
  ] : [];
  const cell = "padding:5px 14px 5px 0;border-bottom:1px solid #eee3d1;vertical-align:top;";
  const num = cell + "text-align:right;white-space:nowrap;";
  const head = "padding:0 14px 6px 0;font-size:12px;color:#6b5e57;text-align:left;font-weight:normal;";

  const summary = `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:15px;margin:0 0 24px;">
<tr><th style="${head}">Employee</th><th style="${head}text-align:right;">Days</th><th style="${head}text-align:right;">Hours</th>${rated ? `<th style="${head}text-align:right;">Rate</th><th style="${head}text-align:right;">Pay</th>` : ""}</tr>
${people.map((p) => `<tr><td style="${cell}">${escapeHtml(p.name)}</td><td style="${num}">${p.days.length}</td><td style="${num}">${decimalHours(p.minutes)}</td>${rated ? `<td style="${num}">${p.rate == null ? "—" : money(p.rate)}</td><td style="${num}">${p.pay == null ? "—" : money(p.pay)}</td>` : ""}</tr>`).join("")}
<tr><td style="${cell}font-weight:bold;">Total</td><td style="${num}"></td><td style="${num}font-weight:bold;">${decimalHours(report.minutes)}</td>${rated ? `<td style="${num}"></td><td style="${num}font-weight:bold;">${money(report.pay)}</td>` : ""}</tr>
</table>${payNotes.map((x) => `<p style="margin:-12px 0 20px;font-size:13px;color:#6b5e57;">${escapeHtml(x)}</p>`).join("")}`;
  const detail = people.map((p) => `<h2 style="font-family:Georgia,serif;font-weight:normal;font-size:18px;margin:24px 0 8px;">${escapeHtml(p.name)}: ${decimalHours(p.minutes)} hours <span style="font-size:14px;color:#6b5e57;">(${escapeHtml(durationText(p.minutes) + payWords(p))})</span></h2>
<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;margin:0 0 8px;width:100%;">
<tr><th style="${head}">Day</th><th style="${head}">Clocked in – out</th><th style="${head}text-align:right;">Hours</th><th style="${head}text-align:right;">Period so far</th></tr>
${p.days.map((d) => `<tr><td style="${cell}white-space:nowrap;">${escapeHtml(d.label)}</td><td style="${cell}">${d.shifts.map((s) => escapeHtml(times(s))).join("<br>")}</td><td style="${num}">${decimalHours(d.minutes)}</td><td style="${num}color:#6b5e57;">${decimalHours(d.running)}</td></tr>`).join("")}
</table>`).join("");
  const notes = [
    ...(notCounted.length ? [`<p style="margin:20px 0 6px;"><strong>Not counted</strong></p><ul style="margin:0 0 12px;padding-left:20px;">${notCounted.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>`] : []),
    ...(edited ? [`<p style="margin:12px 0 0;font-size:13px;color:#6b5e57;">* Changed or added by the owners.</p>`] : []),
  ].join("");
  const html = layout(subject, [
    `<p style="margin:0 0 16px;">${escapeHtml(intro)}</p>`,
    summary,
    detail,
    notes,
    `<p style="margin:20px 0 0;font-size:13px;color:#6b5e57;">Times are Pacific time, to the minute. A shift that runs past midnight counts on the day it started. Questions? Reply to this email.</p>`,
  ].join(""));
  const text = [
    subject, "", intro, "",
    ...people.map((p) => `${p.name}: ${decimalHours(p.minutes)} hours (${p.days.length} ${p.days.length === 1 ? "day" : "days"})${p.rate == null ? "" : ` × ${money(p.rate)} = ${money(p.pay)}`}`),
    `Total: ${decimalHours(report.minutes)} hours${rated ? ` · ${money(report.pay)} pay` : ""}`,
    ...payNotes,
    ...people.flatMap((p) => ["", `${p.name}: ${decimalHours(p.minutes)} hours${payWords(p)}`, ...p.days.map((d) => `  ${d.label}: ${d.shifts.map(times).join(", ")} = ${decimalHours(d.minutes)} (so far ${decimalHours(d.running)})`)]),
    ...(notCounted.length ? ["", "Not counted:", ...notCounted.map((x) => `- ${x}`)] : []),
    ...(edited ? ["", "* Changed or added by the owners."] : []),
    "", "Times are Pacific time, to the minute. A shift that runs past midnight counts on the day it started.",
  ].join("\n");
  // A byte-order mark first, so a spreadsheet opens names like "Papà" right
  return { subject, html, text, csv: "﻿" + periodCsv(report) };
}

/**
 * An owner's change in the Employees tab. Returns what happened, in words ("Added Maria Lopez").
 *   employee.add { name, pin, rate } · employee.edit { id, name, pin, rate, rateFor }
 *   employee.remove { id } · employee.restore { id }
 *     rate: the hourly rate in dollars ("18.50"; "" for none). rateFor, when changing a rate set in
 *     an earlier pay period: "period" (from this pay period on) or "all" (every pay period)
 *   shift.add { employeeId, date, in, out } · shift.edit { id, date, in, out } · shift.remove { id }
 *     in/out: "16:02" on that day in Tehachapi; an out before the in is the next day; out "" leaves it open
 *     (only for someone on the clock now)
 *   accountant { email } ("" to clear) · email { period }: the pay period to the accountant
 */
export async function employeeAction(env, { who }, a, refuse, now) {
  const d = await database(env);
  const today = tehachapiNow(now).date;
  const list = await employeeList(env);
  const log = async (text) => { await addLog(env, who, text); return text; };
  const find = (id) => list.find((e) => e.id === Math.floor(Number(id))) || refuse("That employee wasn't found.");
  const nameFrom = (v, skipId = 0) => {
    const name = oneLine(clean(v, 40)).trim();
    if (!name) refuse("Type the employee's name.");
    if (list.some((e) => e.active && e.id !== skipId && e.name.toLowerCase() === name.toLowerCase())) refuse(`There's already an employee named ${name}. Add a last name or an initial.`);
    return name;
  };
  const pinFrom = (v, skipId = 0) => {
    const pin = String(v ?? "").trim();
    if (!isPin(pin)) refuse("A PIN is 4 numbers, like 4821.");
    const taken = list.find((e) => e.active && e.id !== skipId && e.pin === pin);
    if (taken) refuse(`${taken.name} already has that PIN. Each employee needs their own.`);
    return pin;
  };
  const rateFrom = (v) => {
    const cents = rateCents(v);
    if (Number.isNaN(cents)) refuse(`Type the hourly rate in dollars, like 18.50 (up to $${MAX_RATE}).`);
    return cents;
  };
  // An hourly rate (cents, or null for none) from the pay period that starts on `starts` on ("" every one)
  const setRate = (employeeId, starts, cents) => d.prepare(
    "INSERT INTO employee_rates (employee_id, starts, cents, set_at, set_by) VALUES (?1, ?2, ?3, ?4, ?5) " +
    "ON CONFLICT (employee_id, starts) DO UPDATE SET cents = excluded.cents, set_at = excluded.set_at, set_by = excluded.set_by"
  ).bind(employeeId, starts, cents, now.toISOString(), who).run();
  const settings = async () => (await getSettings(env)).timesheet || {};
  // The owners changed hours in these pay periods (an email sent before is out of date)
  const changed = async (...dates) => {
    const t = await settings();
    const marks = { ...(t.changed || {}) };
    for (const day of dates) if (day) marks[payPeriod(day).start] = now.toISOString();
    await setSetting(env, "timesheet", { ...t, changed: Object.fromEntries(Object.entries(marks).sort().slice(-KEEP_SENT)) });
  };
  // A shift's times from the form: { date, inAt, outAt }, checked
  const shiftFrom = async (employeeId, skipId = 0) => {
    const date = String(a.date || "");
    if (!isDate(date)) refuse("Choose the day.");
    const inT = String(a.in || ""), outT = String(a.out || "");
    if (!HHMM.test(inT)) refuse("Enter the clock-in time.");
    if (outT && !HHMM.test(outT)) refuse("Enter the clock-out time.");
    if (outT === inT) refuse("The clock-out can't be the same as the clock-in.");
    const inAt = localInstant(date, inT);
    let outAt = outT ? localInstant(date, outT) : null;
    if (outAt && outAt <= inAt) outAt = localInstant(addDays(date, 1), outT); // past midnight
    const nowMs = now.getTime();
    if (Date.parse(inAt) > nowMs) refuse("The clock-in can't be later than now.");
    if (outAt && Date.parse(outAt) > nowMs) refuse("The clock-out can't be later than now.");
    if (!outAt && nowMs - Date.parse(inAt) >= OPEN_MS) refuse("Enter the clock-out time.");
    // Not over another of their shifts (one still open runs until now; a forgotten one only holds its start)
    const { results } = await d.prepare("SELECT * FROM shifts WHERE employee_id = ?1 AND id != ?2 AND in_at < ?3").bind(employeeId, skipId, outAt || FOREVER).all();
    for (const s of results) {
      const end = s.out_at || (isCurrent(s, now) ? FOREVER : new Date(Date.parse(s.in_at) + 60000).toISOString());
      if (end > inAt) {
        const v = localTime(s.in_at);
        refuse(`That overlaps their shift on ${dayLabel(s.date)} (${v.label} – ${s.out_at ? localTime(s.out_at).label : isCurrent(s, now) ? "on the clock" : "no clock-out"}).`);
      }
    }
    return { date, inAt, outAt };
  };
  const shiftWords = (name, date, inAt, outAt) => `${name}'s shift on ${dayLabel(date)} (${localTime(inAt).label} – ${outAt ? localTime(outAt).label : "on the clock"})`;
  const getShift = async (id) => (await d.prepare("SELECT * FROM shifts WHERE id = ?1").bind(Math.floor(Number(id)) || 0).first()) || refuse("That shift wasn't found.");

  switch (a.action) {
    case "employee.add": {
      const name = nameFrom(a.name);
      const pin = pinFrom(a.pin);
      const rate = rateFrom(a.rate);
      let r;
      try {
        r = await d.prepare("INSERT INTO employees (name, pin, active, created_at, created_by) VALUES (?1, ?2, 1, ?3, ?4)").bind(name, pin, now.toISOString(), who).run();
      } catch {
        refuse("That PIN was just given to someone else. Choose another.");
      }
      // Their first rate counts for every pay period
      if (rate != null) await setRate(r.meta.last_row_id, "", rate);
      return log(`Added ${name} to the timesheet${rate != null ? ` at ${money(rate)} an hour` : ""}`);
    }
    case "employee.edit": {
      const e = find(a.id);
      const name = "name" in a ? nameFrom(a.name, e.id) : e.name;
      const pin = "pin" in a ? (e.active ? pinFrom(a.pin, e.id) : String(a.pin ?? "").trim() || e.pin) : e.pin;
      if (!isPin(pin)) refuse("A PIN is 4 numbers, like 4821.");
      // The hourly rate: this pay period's, and the pay period a new one counts from ("" every one)
      const thisPeriod = payPeriod(today).start;
      const current = rateIn((await rateChanges(env)).get(e.id), thisPeriod);
      const old = current?.cents ?? null;
      const rate = "rate" in a ? rateFrom(a.rate) : old;
      let from = null, asked = false;
      if (rate !== old) {
        if (!current) from = ""; // their first rate
        else if (current.set_at >= localInstant(thisPeriod, "00:00")) from = current.starts; // set this pay period: replace it
        else {
          asked = true;
          if (a.rateFor === "period") from = thisPeriod;
          else if (a.rateFor === "all") from = "";
          else refuse("Choose which pay periods the new rate is for.");
        }
      }
      if (name === e.name && pin === e.pin && from === null) refuse("Nothing to change.");
      try {
        await d.prepare("UPDATE employees SET name = ?2, pin = ?3, updated_at = ?4 WHERE id = ?1").bind(e.id, name, pin, now.toISOString()).run();
      } catch {
        refuse("That PIN was just given to someone else. Choose another.");
      }
      if (from !== null) {
        // The new rate replaces any from then on; with none for every pay period, nothing is kept
        if (from) await d.prepare("DELETE FROM employee_rates WHERE employee_id = ?1 AND starts > ?2").bind(e.id, from).run();
        else await d.prepare("DELETE FROM employee_rates WHERE employee_id = ?1").bind(e.id).run();
        if (rate != null || from) await setRate(e.id, from, rate);
        // Their pay in those pay periods changed (an email sent before is out of date)
        const { results } = await d.prepare("SELECT DISTINCT date FROM shifts WHERE employee_id = ?1 AND date >= ?2").bind(e.id, from).all();
        if (results.length) await changed(...results.map((x) => x.date));
      }
      const rateWords = rate == null ? `removed ${name}'s hourly rate` : old == null ? `set ${name}'s hourly rate to ${money(rate)}` : `changed ${name}'s hourly rate from ${money(old)} to ${money(rate)}`;
      const words = [
        name !== e.name ? `renamed ${e.name} to ${name}` : "",
        pin !== e.pin ? `gave ${name} a new PIN` : "",
        from !== null ? rateWords + (asked ? (from ? `, starting with ${payPeriod(today).label}` : ", for every pay period") : "") : "",
      ].filter(Boolean).join(" and ");
      return log(words[0].toUpperCase() + words.slice(1));
    }
    case "employee.remove": {
      const e = find(a.id);
      if (!e.active) refuse(`${e.name} isn't on the timesheet.`);
      const on = (await openShifts(env)).find((x) => x.employee_id === e.id && isCurrent(x, now));
      if (on) refuse(`${e.name} is on the clock (since ${sinceText(on.in_at, now)}). Have them clock out first, then remove them.`);
      await d.prepare("UPDATE employees SET active = 0, updated_at = ?2 WHERE id = ?1").bind(e.id, now.toISOString()).run();
      return log(`Removed ${e.name} from the timesheet (their hours are kept)`);
    }
    case "employee.restore": {
      const e = find(a.id);
      if (e.active) refuse(`${e.name} is on the timesheet.`);
      if (list.some((x) => x.active && x.name.toLowerCase() === e.name.toLowerCase())) refuse(`There's already an employee named ${e.name}. Rename one of them first.`);
      const taken = list.filter((x) => x.active).map((x) => x.pin);
      const pin = taken.includes(e.pin) ? makePin(taken) : e.pin;
      await d.prepare("UPDATE employees SET active = 1, pin = ?2, updated_at = ?3 WHERE id = ?1").bind(e.id, pin, now.toISOString()).run();
      await log(`Brought ${e.name} back to the timesheet`);
      return pin === e.pin ? `Brought ${e.name} back with their PIN` : `Brought ${e.name} back with a new PIN, ${pin} (someone else has their old one)`;
    }
    case "shift.add": {
      const e = find(a.employeeId);
      const s = await shiftFrom(e.id);
      await d.prepare("INSERT INTO shifts (employee_id, date, in_at, out_at, source, clocked_by, created_at, edited_at, edited_by) VALUES (?1, ?2, ?3, ?4, 'added', '', ?5, ?5, ?6)")
        .bind(e.id, s.date, s.inAt, s.outAt, now.toISOString(), who).run();
      await changed(s.date);
      return log(`Added ${shiftWords(e.name, s.date, s.inAt, s.outAt)}`);
    }
    case "shift.edit": {
      const old = await getShift(a.id);
      const e = find(old.employee_id);
      const s = await shiftFrom(e.id, old.id);
      if (s.date === old.date && s.inAt === old.in_at && s.outAt === old.out_at) refuse("Nothing to change.");
      await d.prepare("UPDATE shifts SET date = ?2, in_at = ?3, out_at = ?4, edited_at = ?5, edited_by = ?6 WHERE id = ?1").bind(old.id, s.date, s.inAt, s.outAt, now.toISOString(), who).run();
      await changed(old.date, s.date);
      return log(`Changed ${shiftWords(e.name, old.date, old.in_at, old.out_at)} to ${dayLabel(s.date)}, ${localTime(s.inAt).label} – ${s.outAt ? localTime(s.outAt).label : "on the clock"}`);
    }
    case "shift.remove": {
      const old = await getShift(a.id);
      const e = find(old.employee_id);
      await d.prepare("DELETE FROM shifts WHERE id = ?1").bind(old.id).run();
      await changed(old.date);
      return log(`Removed ${shiftWords(e.name, old.date, old.in_at, old.out_at)}`);
    }
    case "accountant": {
      const email = clean(a.email, 120).toLowerCase();
      if (email && !isEmail(email)) refuse("That email address doesn't look right.");
      const t = await settings();
      await setSetting(env, "timesheet", { ...t, accountant: email });
      return log(email ? `Set the accountant's email to ${email}` : "Removed the accountant's email");
    }
    case "email": {
      const t = await settings();
      if (!t.accountant) refuse("Add your accountant's email first.");
      if (!env.RESEND_API_KEY || !env.CATERING_FROM_EMAIL) refuse("Email isn't set up yet.");
      const period = payPeriod(isDate(String(a.period || "")) ? a.period : today);
      if (period.start > today) refuse("That pay period hasn't started yet.");
      const report = periodReport(await shiftsBetween(env, period.start, period.end), list, now, ratesIn(await rateChanges(env), period.start));
      if (!report.shifts) refuse(`There are no hours to send for ${period.label}.`);
      const m = timesheetMessage(env, period, report, today);
      const copy = inbox(env).filter((x) => x.toLowerCase() !== t.accountant);
      try {
        await sendEmail(env.RESEND_API_KEY, {
          from: senderFor(env, "timesheet"),
          to: [t.accountant],
          ...(copy.length ? { cc: copy, reply_to: copy } : {}),
          subject: m.subject, html: m.html, text: m.text,
          attachments: [{ filename: csvName(period), content: base64(m.csv) }],
        });
      } catch (err) {
        console.error("Emailing the hours failed:", err.message);
        refuse("The email didn't go out. Try again in a few minutes.");
      }
      const fresh = await settings();
      const sent = Object.fromEntries(Object.entries({ ...(fresh.sent || {}), [period.start]: { at: now.toISOString(), to: t.accountant, by: who } }).sort().slice(-KEEP_SENT));
      await setSetting(env, "timesheet", { ...fresh, sent });
      return log(`Emailed the ${period.label} hours to ${t.accountant}`);
    }
    default:
      refuse("Unknown change.");
  }
}

/** For the owners' nightly email: anyone still on the clock, and forgotten clock-outs from the last week */
export async function timesheetNotes(env, now) {
  const weekAgo = addDays(tehachapiNow(now).date, -7);
  return (await openShifts(env)).filter((s) => s.date >= weekAgo).reverse().map((s) => (isCurrent(s, now)
    ? `${s.name} is still clocked in (since ${sinceText(s.in_at, now)}).`
    : `${s.name} didn't clock out on ${dayLabel(s.date)} (clocked in at ${localTime(s.in_at).label}): fix it in the kitchen app's Employees tab.`));
}

export const _internal = { base64 };
