/*
 * The timesheet: the rules (site/src/lib/timesheet.js) and the Worker's routes
 * (worker/src/timesheet.js), against a real (in-memory) database. "Now" is
 * Tuesday, December 1, 2026, 3 PM in Tehachapi unless a test moves it.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { timesheetNotes } from "../../../worker/src/timesheet.js";
import {
  payPeriod, periodStart, isPeriodStart, durationText, decimalHours, localInstant, localTime, toMinute, periodReport, periodCsv,
  isPin, easyPin, makePin, dayLabel, csvName, rateCents, dollars, money, payFor,
} from "../../src/lib/timesheet.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

// Skipped (not failed) where Node is too old for its built-in SQLite; the rules' tests use nodeTest
const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });

let sent = [];
globalThis.fetch = async (_url, opts) => {
  sent.push(JSON.parse(opts.body));
  return new Response('{"id":"x"}', { status: 200 });
};

const ORIGIN = "https://perfettotehachapi.com";
const OWNER = "975310";
const STAFF = "246810";
let env;
beforeEach(() => {
  sent = [];
  env = {
    DB: hasSqlite ? fakeD1() : null,
    KITCHEN_PIN: STAFF,
    OWNER_PIN: OWNER,
    RESEND_API_KEY: "re_test",
    CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
    CATERING_TO_EMAIL: "owners@example.com",
    ALLOWED_ORIGINS: ORIGIN,
    PICKUP_MODE: "test",
    TEST_NOW: "2026-12-01T23:00:00Z", // Tuesday 3 PM in Tehachapi
  };
});

const call = async (method, path, body, token, ip = "1.2.3.4") => {
  const headers = { Origin: ORIGIN, "Content-Type": "application/json", "CF-Connecting-IP": ip };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return [r.status, await r.json()];
};
const login = async (pin = OWNER, name = "Mom") => (await call("POST", "/kitchen/login", { pin, name }))[1].token;
const emp = (token, body) => call("POST", "/kitchen/employees", body, token);
const ok = async (p) => {
  const [code, body] = await p;
  assert.equal(code, 200, body.error);
  return body;
};
const refused = async (p, pattern, status = 400) => {
  const [code, body] = await p;
  assert.equal(code, status, `expected ${status}, got ${code}: ${JSON.stringify(body).slice(0, 200)}`);
  if (pattern) assert.match(body.error, pattern);
  return body;
};
const clock = (token, kind, pin, ip) => call("POST", "/kitchen/timesheet", { kind, pin }, token, ip);
/** A moment in Tehachapi, plus some seconds */
const at = (date, hhmm, sec = 0) => new Date(Date.parse(localInstant(date, hhmm)) + sec * 1000).toISOString();
const setNow = (date, hhmm, sec = 0) => { env.TEST_NOW = at(date, hhmm, sec); };
const screen = async (token, period = "") => ok(call("GET", `/kitchen/employees?period=${period}`, null, token));
const person = (s, name) => s.report.people.find((p) => p.name === name);
async function team(owner) {
  await ok(emp(owner, { action: "employee.add", name: "Maria Lopez", pin: "4821" }));
  await ok(emp(owner, { action: "employee.add", name: "Luis", pin: "7351" }));
}

/* ---------- the rules ---------- */

nodeTest("pay periods run from the 1st to the 15th and from the 16th to the month's last day", () => {
  assert.deepEqual(payPeriod("2026-12-05"), { start: "2026-12-01", end: "2026-12-15", label: "Dec 1–15, 2026", long: "December 1–15, 2026", prev: "2026-11-16", next: "2026-12-16" });
  assert.deepEqual(payPeriod("2026-12-16"), { start: "2026-12-16", end: "2026-12-31", label: "Dec 16–31, 2026", long: "December 16–31, 2026", prev: "2026-12-01", next: "2027-01-01" });
  assert.equal(payPeriod("2026-12-15").end, "2026-12-15");
  assert.equal(payPeriod("2027-02-20").end, "2027-02-28");
  assert.equal(payPeriod("2028-02-20").end, "2028-02-29", "a leap year");
  assert.equal(payPeriod("2026-04-30").end, "2026-04-30");
  assert.equal(payPeriod("2027-01-03").prev, "2026-12-16", "back across the new year");
  assert.equal(periodStart("2026-12-31"), "2026-12-16");
  assert.ok(isPeriodStart("2026-12-01") && isPeriodStart("2026-12-16") && !isPeriodStart("2026-12-15"));
});

nodeTest("hours to the minute, and clock times in Tehachapi (daylight time too)", () => {
  assert.equal(durationText(452), "7 h 32 min");
  assert.equal(durationText(480), "8 h");
  assert.equal(durationText(45), "45 min");
  assert.equal(decimalHours(452), "7.53");
  assert.equal(decimalHours(313), "5.22");
  assert.equal(decimalHours(0), "0.00");
  assert.equal(toMinute("2026-12-02T00:02:59.999Z"), "2026-12-02T00:02:00.000Z", "the seconds are dropped");
  assert.equal(localInstant("2026-12-01", "16:02"), "2026-12-02T00:02:00.000Z", "standard time: UTC-8");
  assert.equal(localInstant("2026-07-01", "16:02"), "2026-07-01T23:02:00.000Z", "daylight time: UTC-7");
  assert.equal(localInstant("2026-11-01", "10:00"), "2026-11-01T18:00:00.000Z", "the morning daylight time ends");
  assert.deepEqual(localTime("2026-12-02T00:02:00.000Z"), { date: "2026-12-01", minutes: 962, hhmm: "16:02", label: "4:02 PM" });
  assert.equal(dayLabel("2026-12-03"), "Thu, Dec 3");
});

nodeTest("PINs are 4 numbers; made-up ones are free and not easy to guess", () => {
  assert.ok(isPin("0427") && !isPin("427") && !isPin("04270") && !isPin("04a7") && !isPin(""));
  assert.ok(easyPin("1111") && easyPin("1234") && easyPin("9876") && easyPin("0123"));
  assert.ok(!easyPin("4821") && !easyPin("1357") && !easyPin("1122"));
  const taken = ["4821", "7351"];
  for (let i = 0; i < 50; i++) {
    const pin = makePin(taken);
    assert.ok(isPin(pin) && !taken.includes(pin) && !easyPin(pin), pin);
  }
});

nodeTest("the report: each person's days, the day's hours, the running total and the period's", () => {
  const now = new Date(at("2026-12-04", "12:00"));
  const shifts = [
    { id: 1, employee_id: 1, date: "2026-12-01", in_at: at("2026-12-01", "16:02"), out_at: at("2026-12-01", "21:15"), source: "clock" },
    // A split shift: two on one day add up
    { id: 2, employee_id: 1, date: "2026-12-02", in_at: at("2026-12-02", "11:00"), out_at: at("2026-12-02", "14:00"), source: "clock" },
    { id: 3, employee_id: 1, date: "2026-12-02", in_at: at("2026-12-02", "16:30"), out_at: at("2026-12-02", "22:45"), source: "added", edited_at: "x", edited_by: "Mom" },
    // Past midnight: counts on the day it started
    { id: 4, employee_id: 2, date: "2026-12-02", in_at: at("2026-12-02", "18:00"), out_at: at("2026-12-03", "01:30"), source: "clock" },
    // Forgotten clock-out: not counted
    { id: 5, employee_id: 2, date: "2026-12-03", in_at: at("2026-12-03", "16:00"), out_at: null, source: "clock" },
    // On the clock now: not counted yet
    { id: 6, employee_id: 1, date: "2026-12-04", in_at: at("2026-12-04", "10:00"), out_at: null, source: "clock" },
  ];
  const r = periodReport(shifts, [{ id: 1, name: "Maria Lopez", active: true }, { id: 2, name: "Luis", active: true }, { id: 3, name: "Ana", active: true }, { id: 4, name: "Old", active: false }], now);
  assert.deepEqual(r.people.map((p) => p.name), ["Ana", "Luis", "Maria Lopez"], "everyone on the timesheet, by name (not former employees without hours)");
  const maria = r.people.find((p) => p.name === "Maria Lopez");
  assert.deepEqual(maria.days.map((d) => [d.date, d.minutes, d.running, d.long]), [["2026-12-01", 313, 313, false], ["2026-12-02", 555, 868, true], ["2026-12-04", 0, 868, false]]);
  assert.equal(maria.minutes, 868);
  assert.equal(maria.days[1].shifts[1].edited.by, "Mom");
  assert.equal(maria.days[2].shifts[0].state, "now");
  assert.equal(maria.days[2].shifts[0].soFar, 120);
  const luis = r.people.find((p) => p.name === "Luis");
  assert.equal(luis.days[0].shifts[0].nextDay, true);
  assert.equal(luis.days[0].minutes, 450);
  assert.equal(luis.days[1].shifts[0].state, "missing");
  assert.equal(luis.minutes, 450, "the forgotten clock-out isn't counted");
  assert.deepEqual(r.missing, [{ id: 5, employeeId: 2, name: "Luis", date: "2026-12-03", inLabel: "4:00 PM" }]);
  assert.equal(r.minutes, 868 + 450);
  assert.equal(r.shifts, 6);

  const csv = periodCsv(r).split("\r\n");
  assert.equal(csv[0], "Employee,Date,Clock in,Clock out,Hours,Note");
  assert.ok(csv.includes("Luis,2026-12-02,6:00 PM,1:30 AM (next day),7.50,"));
  assert.ok(csv.includes("Luis,2026-12-03,4:00 PM,,,No clock-out: not counted"));
  assert.ok(csv.includes("Maria Lopez,2026-12-02,4:30 PM,10:45 PM,6.25,Added by Mom"));
  assert.ok(csv.includes("Maria Lopez,Total,,,14.47,"));
  assert.ok(csv.includes("Everyone,Total,,,21.97,"));
  assert.ok(!csv.some((l) => l.startsWith("Ana,")), "nobody without hours");
  assert.equal(csvName(payPeriod("2026-12-04")), "perfetto-hours-2026-12-01-to-2026-12-15.csv");
});

nodeTest("the spreadsheet quotes what needs quoting and never starts a cell with a formula", () => {
  const shifts = [{ id: 1, employee_id: 1, date: "2026-12-01", in_at: at("2026-12-01", "16:00"), out_at: at("2026-12-01", "17:00"), source: "clock" }];
  const csv = periodCsv(periodReport(shifts, [{ id: 1, name: '=HYPERLINK("x"), Bob', active: true }], new Date(at("2026-12-02", "12:00"))));
  assert.match(csv, /^Employee,/);
  assert.ok(csv.includes(`"'=HYPERLINK(""x""), Bob",2026-12-01,4:00 PM,5:00 PM,1.00,`), csv);
});

nodeTest("hourly rates: typed in dollars, kept in cents; pay is the counted hours × the rate", () => {
  assert.equal(rateCents("18.5"), 1850);
  assert.equal(rateCents("$18.50"), 1850);
  assert.equal(rateCents(" 18 "), 1800);
  assert.equal(rateCents("500"), 50000);
  assert.equal(rateCents(""), null);
  assert.equal(rateCents(undefined), null);
  for (const bad of ["18,50", "abc", "0", "0.00", "500.01", "1000", "18.505", "-5", "18.5.0", "18."]) assert.ok(Number.isNaN(rateCents(bad)), bad);
  assert.equal(dollars(1850), "18.50");
  assert.equal(dollars(null), "");
  assert.equal(money(1800), "$18.00");
  assert.equal(money(739546), "$7,395.46");
  assert.equal(payFor(313, 1800), 9390);
  assert.equal(payFor(1, 1850), 31, "to the nearest cent (30.8¢)");

  const now = new Date(at("2026-12-04", "12:00"));
  const shifts = [
    { id: 1, employee_id: 1, date: "2026-12-01", in_at: at("2026-12-01", "16:02"), out_at: at("2026-12-01", "21:15"), source: "clock" }, // 313 min
    { id: 2, employee_id: 2, date: "2026-12-02", in_at: at("2026-12-02", "16:00"), out_at: at("2026-12-02", "20:30"), source: "clock" }, // 270 min
    { id: 3, employee_id: 1, date: "2026-12-04", in_at: at("2026-12-04", "10:00"), out_at: null, source: "clock" }, // on the clock: not paid yet
  ];
  const people = [{ id: 1, name: "Maria Lopez", active: true }, { id: 2, name: "Luis", active: true }, { id: 3, name: "Ana", active: true }];
  const r = periodReport(shifts, people, now, { 1: 1800, 3: 2000 });
  const pay = (name) => { const p = r.people.find((x) => x.name === name); return [p.rate, p.pay]; };
  assert.deepEqual(pay("Maria Lopez"), [1800, 9390]);
  assert.deepEqual(pay("Luis"), [null, null]);
  assert.deepEqual(pay("Ana"), [2000, 0], "a rate but no hours");
  assert.equal(r.pay, 9390);
  assert.equal(r.noRate, 1, "Luis worked, with no rate");

  const csv = periodCsv(r).split("\r\n");
  assert.equal(csv[0], "Employee,Date,Clock in,Clock out,Hours,Rate,Pay,Note");
  assert.ok(csv.includes("Maria Lopez,2026-12-01,4:02 PM,9:15 PM,5.22,18.00,,"));
  assert.ok(csv.includes("Maria Lopez,2026-12-04,10:00 AM,,,,,Still on the clock: not counted yet"));
  assert.ok(csv.includes("Maria Lopez,Total,,,5.22,18.00,93.90,"));
  assert.ok(csv.includes("Luis,2026-12-02,4:00 PM,8:30 PM,4.50,,,"));
  assert.ok(csv.includes("Luis,Total,,,4.50,,,No hourly rate"));
  assert.ok(csv.includes("Everyone,Total,,,9.72,,93.90,Pay leaves out the hours of anyone with no hourly rate"));
  // With no rates at all, the spreadsheet is as it was
  assert.equal(periodCsv(periodReport(shifts, people, now)).split("\r\n")[0], "Employee,Date,Clock in,Clock out,Hours,Note");
});

/* ---------- employees and PINs (the owners) ---------- */

test("the owners add employees with their own 4-digit PIN; kitchen staff can't see PINs", async () => {
  const owner = await login();
  const staff = await login(STAFF, "Luis");
  const s = await ok(emp(owner, { action: "employee.add", name: "Maria Lopez", pin: "4821" }));
  assert.equal(s.done, "Added Maria Lopez to the timesheet");
  assert.deepEqual(s.employees.map((e) => [e.name, e.pin, e.active]), [["Maria Lopez", "4821", true]]);
  await refused(emp(owner, { action: "employee.add", name: "Luis", pin: "482" }), /A PIN is 4 numbers/);
  await refused(emp(owner, { action: "employee.add", name: "Luis", pin: "48a1" }), /A PIN is 4 numbers/);
  await refused(emp(owner, { action: "employee.add", name: "Luis", pin: "4821" }), /Maria Lopez already has that PIN/);
  await refused(emp(owner, { action: "employee.add", name: "  ", pin: "7351" }), /Type the employee's name/);
  await refused(emp(owner, { action: "employee.add", name: "maria lopez", pin: "7351" }), /already an employee named maria lopez/);
  await ok(emp(owner, { action: "employee.add", name: "Luis", pin: "7351" }));
  const edited = await ok(emp(owner, { action: "employee.edit", id: s.employees[0].id, name: "Maria L.", pin: "5190" }));
  assert.equal(edited.done, "Renamed Maria Lopez to Maria L. and gave Maria L. a new PIN");
  await refused(emp(owner, { action: "employee.edit", id: s.employees[0].id, pin: "7351" }), /Luis already has that PIN/);

  // Kitchen staff: no PINs, no hours, no changes
  await refused(call("GET", "/kitchen/employees", null, staff), /Only the owners/, 403);
  await refused(emp(staff, { action: "employee.add", name: "Ana", pin: "2468" }), /Only the owners/, 403);
  const t = await ok(call("GET", "/kitchen/timesheet", null, staff));
  assert.equal(t.employees, 2);
  assert.deepEqual(t.onClock, []);
  assert.ok(!JSON.stringify(t).includes("7351"), "no PINs in the Timesheet tab");
  const state = await ok(call("GET", "/kitchen/state", null, staff));
  assert.equal(state.timesheet, undefined, "the owners' badge isn't in the kitchen view");
});

test("hourly rates: pay in the report and the accountant's email; a raise leaves earlier pay periods alone", async () => {
  const owner = await login();
  const staff = await login(STAFF);
  let s = await ok(emp(owner, { action: "employee.add", name: "Maria Lopez", pin: "4821", rate: "18" }));
  assert.equal(s.done, "Added Maria Lopez to the timesheet at $18.00 an hour");
  await ok(emp(owner, { action: "employee.add", name: "Luis", pin: "7351" })); // no rate
  for (const bad of ["18,50", "abc", "0", "501"]) {
    await refused(emp(owner, { action: "employee.add", name: "Ana", pin: "2468", rate: bad }), /Type the hourly rate in dollars, like 18\.50 \(up to \$500\)/);
  }
  const id = s.employees.find((e) => e.name === "Maria Lopez").id;
  const mine = (x) => x.employees.find((e) => e.id === id);
  assert.deepEqual([mine(s).rate, mine(s).rateEarlier], [1800, false]);
  assert.equal((await screen(owner)).employees.find((e) => e.name === "Luis").rate, null);

  // Changed in the same pay period: a correction, simply replaced
  s = await ok(emp(owner, { action: "employee.edit", id, rate: "18.50" }));
  assert.equal(s.done, "Changed Maria Lopez's hourly rate from $18.00 to $18.50");
  await refused(emp(owner, { action: "employee.edit", id, rate: "$18.50" }), /Nothing to change/);

  // Maria 4:02 to 9:15 PM (5 h 13 min), Luis 4:00 to 8:30 PM (no rate)
  setNow("2026-12-01", "16:02"); await ok(clock(staff, "in", "4821"));
  setNow("2026-12-01", "21:15"); await ok(clock(staff, "out", "4821"));
  setNow("2026-12-02", "16:00"); await ok(clock(staff, "in", "7351"));
  setNow("2026-12-02", "20:30"); await ok(clock(staff, "out", "7351"));
  s = await screen(owner, "2026-12-01");
  assert.deepEqual([person(s, "Maria Lopez").rate, person(s, "Maria Lopez").pay], [1850, 9651], "313 min × $18.50 = $96.508");
  assert.deepEqual([person(s, "Luis").rate, person(s, "Luis").pay], [null, null]);
  assert.deepEqual([s.report.pay, s.report.noRate], [9651, 1]);

  // The accountant's email: each rate and pay, the total, and who has no rate
  await ok(emp(owner, { action: "accountant", email: "books@example.com" }));
  sent = [];
  await ok(emp(owner, { action: "email", period: "2026-12-01" }));
  const m = sent[0];
  assert.match(m.html, /<th[^>]*>Rate<\/th><th[^>]*>Pay<\/th>/);
  assert.match(m.html, /Maria Lopez: 5\.22 hours <span[^>]*>\(5 h 13 min · \$18\.50 an hour · \$96\.51\)/);
  assert.match(m.text, /Maria Lopez: 5\.22 hours \(1 day\) × \$18\.50 = \$96\.51/);
  assert.match(m.text, /Luis: 4\.50 hours \(1 day\)\n/);
  assert.match(m.text, /Total: 9\.72 hours · \$96\.51 pay/);
  assert.match(m.text, /No hourly rate for Luis, so the pay total leaves out those hours\./);
  const csv = Buffer.from(m.attachments[0].content, "base64").toString("utf8");
  assert.ok(csv.startsWith("﻿Employee,Date,Clock in,Clock out,Hours,Rate,Pay,Note\r\n"));
  assert.ok(csv.includes("Maria Lopez,Total,,,5.22,18.50,96.51,"));

  // A new pay period: a raise from it on; Dec 1–15 keeps $18.50 (and its email stays right)
  setNow("2026-12-16", "10:00");
  assert.equal(mine(await screen(owner)).rateEarlier, true);
  await refused(emp(owner, { action: "employee.edit", id, rate: "20" }), /Choose which pay periods the new rate is for/);
  s = await ok(emp(owner, { action: "employee.edit", id, rate: "20", rateFor: "period" }));
  assert.equal(s.done, "Changed Maria Lopez's hourly rate from $18.50 to $20.00, starting with Dec 16–31, 2026");
  assert.deepEqual([mine(s).rate, mine(s).rateEarlier], [2000, false]);
  let dec = await screen(owner, "2026-12-01");
  assert.equal(person(dec, "Maria Lopez").pay, 9651, "the earlier pay period keeps its rate");
  assert.equal(dec.sent.changedSince, false);

  // Or for every pay period, when the old rate was wrong: the email sent before is out of date
  setNow("2027-01-02", "10:00");
  await refused(emp(owner, { action: "employee.edit", id, rate: "19", rateFor: "sideways" }), /Choose which pay periods/);
  s = await ok(emp(owner, { action: "employee.edit", id, rate: "19", rateFor: "all" }));
  assert.equal(s.done, "Changed Maria Lopez's hourly rate from $20.00 to $19.00, for every pay period");
  dec = await screen(owner, "2026-12-01");
  assert.equal(person(dec, "Maria Lopez").pay, 9912, "313 min × $19 = $99.117");
  assert.equal(dec.sent.changedSince, true);

  // Taking the rate away (set this pay period, so everywhere), along with a new name
  s = await ok(emp(owner, { action: "employee.edit", id, name: "Maria L.", rate: "" }));
  assert.equal(s.done, "Renamed Maria Lopez to Maria L. and removed Maria L.'s hourly rate");
  assert.equal(person(await screen(owner, "2026-12-01"), "Maria L.").pay, null);
  assert.equal(mine(s).rate, null);

  // Kitchen staff never see rates or change them
  const t = await ok(call("GET", "/kitchen/timesheet", null, staff));
  assert.ok(!/rate|pay/i.test(JSON.stringify(t)), JSON.stringify(t));
  await refused(emp(staff, { action: "employee.edit", id, rate: "30" }), /Only the owners/, 403);
});

/* ---------- clocking in and out ---------- */

test("clock in and out with a PIN, kept to the minute", async () => {
  const owner = await login();
  const staff = await login(STAFF, "Kitchen tablet");
  await team(owner);
  setNow("2026-12-01", "16:02", 45);
  const i = await ok(clock(staff, "in", "4821"));
  assert.deepEqual(i.done, { kind: "in", name: "Maria Lopez", label: "4:02 PM", note: "" });
  assert.deepEqual(i.onClock, [{ name: "Maria Lopez", since: "4:02 PM", minutes: 0 }]);
  await refused(clock(staff, "in", "4821"), /Maria, you're already clocked in \(since 4:02 PM\)/);
  await refused(clock(staff, "out", "7351"), /Luis, you aren't clocked in, so there's nothing to clock out/);
  await refused(clock(staff, "sideways", "4821"), /Choose Clock in or Clock out/);
  await refused(clock(staff, "in", "12"), /Enter your 4-digit PIN/);

  setNow("2026-12-01", "21:15", 10);
  const o = await ok(clock(staff, "out", "4821"));
  assert.deepEqual(o.done, { kind: "out", name: "Maria Lopez", label: "9:15 PM", from: "4:02 PM", minutes: 313, note: "" });
  assert.deepEqual(o.onClock, []);
  await refused(clock(staff, "out", "4821"), /Maria, you aren't clocked in/);

  // The owners' report: 4:02 to 9:15 is 5 h 13 min
  const s = await screen(owner, "2026-12-01");
  const maria = person(s, "Maria Lopez");
  assert.equal(maria.minutes, 313);
  assert.deepEqual(maria.days.map((d) => [d.date, d.minutes, d.running]), [["2026-12-01", 313, 313]]);
  assert.deepEqual([maria.days[0].shifts[0].inLabel, maria.days[0].shifts[0].outLabel, maria.days[0].shifts[0].state, maria.days[0].shifts[0].source], ["4:02 PM", "9:15 PM", "", "clock"]);
  assert.deepEqual(person(s, "Luis").days, [], "Luis is listed with no hours");
  assert.equal(s.period.label, "Dec 1–15, 2026");
  assert.equal(s.period.current, true);
  // The owners can clock in from their phones too
  setNow("2026-12-02", "16:00");
  await ok(clock(owner, "in", "7351"));
});

test("my hours: with their PIN, an employee sees their own shifts for this pay period and the last, and no pay", async () => {
  const owner = await login();
  const staff = await login(STAFF, "Kitchen tablet");
  await team(owner);
  const maria = (await screen(owner)).employees.find((e) => e.name === "Maria Lopez");
  await ok(emp(owner, { action: "employee.edit", id: maria.id, name: "Maria Lopez", pin: "4821", rate: "18.50" }));
  const hours = (pin, ip) => call("POST", "/kitchen/timesheet/hours", { pin }, staff, ip);

  // Last pay period (Nov 16–30): one shift, and one she forgot to clock out of
  setNow("2026-11-20", "16:00");
  await ok(clock(staff, "in", "4821"));
  setNow("2026-11-20", "21:00");
  await ok(clock(staff, "out", "4821"));
  setNow("2026-11-25", "16:00");
  await ok(clock(staff, "in", "4821"));
  // This one (Dec 1–15): a shift, and on the clock right now; Luis's hours aren't hers
  setNow("2026-12-01", "16:02");
  await ok(clock(staff, "in", "4821"));
  await ok(clock(staff, "in", "7351"));
  setNow("2026-12-01", "21:15");
  await ok(clock(staff, "out", "4821"));
  setNow("2026-12-02", "16:00");
  await ok(clock(staff, "in", "4821"));
  setNow("2026-12-02", "17:30");

  const h = await ok(hours("4821"));
  assert.equal(h.name, "Maria Lopez");
  const [now, before] = h.periods;
  assert.deepEqual([now.label, now.current, now.minutes, now.missing], ["Dec 1–15, 2026", true, 313, 0]);
  assert.deepEqual(now.days.map((d) => [d.date, d.minutes, d.shifts.map((x) => `${x.inLabel}–${x.outLabel || x.state}`)]), [
    ["2026-12-01", 313, ["4:02 PM–9:15 PM"]],
    ["2026-12-02", 0, ["4:00 PM–now"]],
  ]);
  assert.equal(now.days[1].shifts[0].soFar, 90, "on the clock for an hour and a half so far");
  assert.deepEqual([before.label, before.current, before.minutes, before.missing], ["Nov 16–30, 2026", false, 300, 1]);
  assert.deepEqual(before.days.map((d) => [d.date, d.shifts[0].state]), [["2026-11-20", ""], ["2026-11-25", "missing"]]);
  // No pay, rate or PIN in it: only hours
  const text = JSON.stringify(h);
  assert.doesNotMatch(text, /"(rate|pay|pin)"|18\.5|1850|4821/);
  // Luis sees only his
  const l = await ok(hours("7351"));
  assert.equal(l.name, "Luis");
  assert.deepEqual(l.periods[0].days.map((d) => d.date), ["2026-12-01"]);
  assert.deepEqual(l.periods[1].days, []);

  // A wrong PIN is refused, and counts toward the same limit as clocking in
  await refused(hours("12"), /Enter your 4-digit PIN/);
  for (let i = 0; i < 10; i++) await refused(hours("0000", "5.6.7.8"), /That PIN isn't right/);
  await refused(hours("4821", "5.6.7.8"), /Too many wrong PINs/);
  await refused(clock(staff, "out", "4821", "5.6.7.8"), /Too many wrong PINs/);
  // Removed employees can't look. On the clock, she can't be removed (her PIN would stop working): first she clocks out
  await refused(emp(owner, { action: "employee.remove", id: maria.id }),
    /^Maria Lopez is on the clock \(since 4:00 PM\)\. Have them clock out first, then remove them\.$/);
  await ok(clock(staff, "out", "4821"));
  await ok(emp(owner, { action: "employee.remove", id: maria.id }));
  await refused(hours("4821"), /That PIN isn't right/);
  // Signed-in devices only
  await refused(call("POST", "/kitchen/timesheet/hours", { pin: "7351" }), null, 401);
});

test("wrong PINs are counted: too many and that connection waits", async () => {
  const owner = await login();
  const staff = await login(STAFF);
  await team(owner);
  for (let i = 0; i < 10; i++) await refused(clock(staff, "in", "0000", "5.6.7.8"), /That PIN isn't right/);
  await refused(clock(staff, "in", "4821", "5.6.7.8"), /Too many wrong PINs/);
  // Another connection isn't held up
  await ok(clock(staff, "in", "4821", "9.9.9.9"));
});

test("a forgotten clock-out: flagged, not counted, the employee can still clock in, and the owners fix it", async () => {
  const owner = await login();
  const staff = await login(STAFF);
  await team(owner);
  setNow("2026-12-01", "16:00");
  await ok(clock(staff, "in", "4821"));
  // 10 PM that night: still on the clock (the nightly email says so)
  setNow("2026-12-01", "22:00");
  assert.deepEqual(await timesheetNotes(env, new Date(env.TEST_NOW)), ["Maria Lopez is still clocked in (since 4:00 PM)."]);
  // The next afternoon (more than 16 hours on): that shift is a forgotten clock-out
  setNow("2026-12-02", "16:30");
  await refused(clock(staff, "out", "4821"), /you aren't clocked in\. Your last clock-in \(Tue, Dec 1 at 4:00 PM\) has no clock-out/);
  const i = await ok(clock(staff, "in", "4821"));
  assert.match(i.done.note, /Your clock-in on Tue, Dec 1 at 4:00 PM has no clock-out/);
  assert.equal((await ok(call("GET", "/kitchen/state", null, owner))).timesheet.missing, 1, "the Employees tab's badge");
  assert.deepEqual(await timesheetNotes(env, new Date(env.TEST_NOW)), [
    "Maria Lopez didn't clock out on Tue, Dec 1 (clocked in at 4:00 PM): fix it in the kitchen app's Employees tab.",
    "Maria Lopez is still clocked in (since 4:30 PM).",
  ]);

  let s = await screen(owner);
  assert.equal(s.forgotten.length, 1);
  const old = person(s, "Maria Lopez").days[0].shifts[0];
  assert.equal(old.state, "missing");
  assert.equal(person(s, "Maria Lopez").minutes, 0, "not counted until it's fixed");
  assert.equal(s.employees.find((e) => e.name === "Maria Lopez").onClock.since, "4:30 PM");

  // The owners add the clock-out: 12:30 AM is past midnight, so the next day (8 h 30 min)
  s = await ok(emp(owner, { action: "shift.edit", id: old.id, date: "2026-12-01", in: "16:00", out: "00:30" }));
  assert.equal(s.done, "Changed Maria Lopez's shift on Tue, Dec 1 (4:00 PM – on the clock) to Tue, Dec 1, 4:00 PM – 12:30 AM");
  const fixed = person(s, "Maria Lopez").days[0];
  assert.deepEqual([fixed.minutes, fixed.long, fixed.shifts[0].nextDay, fixed.shifts[0].edited.by], [510, true, true, "Mom"]);
  assert.equal(s.forgotten.length, 0);
  assert.equal((await ok(call("GET", "/kitchen/state", null, owner))).timesheet.missing, 0);

  // Checks on the owners' changes (later that evening)
  setNow("2026-12-02", "18:30");
  await refused(emp(owner, { action: "shift.add", employeeId: fixed.shifts[0].employeeId, date: "2026-12-01", in: "20:00", out: "22:00" }), /That overlaps their shift on Tue, Dec 1 \(4:00 PM – 12:30 AM\)/);
  await refused(emp(owner, { action: "shift.add", employeeId: fixed.shifts[0].employeeId, date: "2026-12-02", in: "17:00", out: "18:00" }), /overlaps their shift on Wed, Dec 2 \(4:30 PM – on the clock\)/);
  await refused(emp(owner, { action: "shift.add", employeeId: fixed.shifts[0].employeeId, date: "2026-12-03", in: "10:00", out: "12:00" }), /can't be later than now/);
  await refused(emp(owner, { action: "shift.add", employeeId: fixed.shifts[0].employeeId, date: "2026-11-30", in: "10:00", out: "" }), /Enter the clock-out time/);
  await refused(emp(owner, { action: "shift.add", employeeId: fixed.shifts[0].employeeId, date: "2026-11-30", in: "10:00", out: "10:00" }), /can't be the same/);

  // Hours Luis worked without clocking in
  const luis = s.employees.find((e) => e.name === "Luis");
  s = await ok(emp(owner, { action: "shift.add", employeeId: luis.id, date: "2026-11-30", in: "16:00", out: "21:00" }));
  assert.equal(s.done, "Added Luis's shift on Mon, Nov 30 (4:00 PM – 9:00 PM)");
  const nov = await screen(owner, "2026-11-30");
  assert.equal(nov.period.label, "Nov 16–30, 2026");
  const added = person(nov, "Luis").days[0].shifts[0];
  assert.deepEqual([added.source, added.edited.by, added.minutes], ["added", "Mom", 300]);
  s = await ok(emp(owner, { action: "shift.remove", id: added.id, show: "2026-11-30" }));
  assert.equal(s.done, "Removed Luis's shift on Mon, Nov 30 (4:00 PM – 9:00 PM)");
  assert.deepEqual(person(s, "Luis").days, []);
  assert.equal(s.period.start, "2026-11-16", "the screen comes back on the pay period shown");
});

test("each pay period has its own hours, and a shift past midnight stays on the day it started", async () => {
  const owner = await login();
  await team(owner);
  setNow("2026-12-20", "12:00");
  const maria = (await screen(owner)).employees.find((e) => e.name === "Maria Lopez").id;
  await ok(emp(owner, { action: "shift.add", employeeId: maria, date: "2026-12-15", in: "23:00", out: "01:00" }));
  await ok(emp(owner, { action: "shift.add", employeeId: maria, date: "2026-12-16", in: "16:00", out: "20:00" }));
  await ok(emp(owner, { action: "shift.add", employeeId: maria, date: "2026-12-18", in: "16:00", out: "21:00" }));
  const first = await screen(owner, "2026-12-01");
  assert.deepEqual(person(first, "Maria Lopez").days.map((d) => [d.date, d.minutes, d.shifts[0].nextDay]), [["2026-12-15", 120, true]]);
  assert.equal(first.period.over, true);
  const second = await screen(owner);
  assert.equal(second.period.label, "Dec 16–31, 2026");
  assert.deepEqual([second.period.prev, second.period.next, second.period.current], ["2026-12-01", "2027-01-01", true]);
  assert.deepEqual(person(second, "Maria Lopez").days.map((d) => [d.date, d.minutes, d.running]), [["2026-12-16", 240, 240], ["2026-12-18", 300, 540]]);
  assert.equal(second.report.minutes, 540);
});

test("removing an employee keeps their hours and frees their PIN; bringing them back", async () => {
  const owner = await login();
  const staff = await login(STAFF);
  await team(owner);
  setNow("2026-12-01", "16:00");
  await ok(clock(staff, "in", "4821"));
  setNow("2026-12-01", "20:00");
  await ok(clock(staff, "out", "4821"));
  let s = await screen(owner);
  const maria = s.employees.find((e) => e.name === "Maria Lopez");
  const luis = s.employees.find((e) => e.name === "Luis");
  s = await ok(emp(owner, { action: "employee.remove", id: maria.id }));
  assert.equal(s.done, "Removed Maria Lopez from the timesheet (their hours are kept)");
  assert.equal(person(s, "Maria Lopez").minutes, 240, "her hours stay in the report");
  assert.equal(person(s, "Maria Lopez").active, false);
  await refused(clock(staff, "in", "4821"), /That PIN isn't right/);
  // Her PIN is free for someone else
  await ok(emp(owner, { action: "employee.edit", id: luis.id, pin: "4821" }));
  s = await ok(emp(owner, { action: "employee.restore", id: maria.id }));
  assert.match(s.done, /^Brought Maria Lopez back with a new PIN, \d{4} \(someone else has their old one\)$/);
  const back = s.employees.find((e) => e.name === "Maria Lopez");
  assert.ok(back.active && isPin(back.pin) && back.pin !== "4821");
});

/* ---------- emailing the accountant ---------- */

test("the owners email a pay period to their accountant, with a spreadsheet attached", async () => {
  const owner = await login();
  const staff = await login(STAFF);
  await team(owner);
  await refused(emp(owner, { action: "email", period: "2026-12-01" }), /Add your accountant's email first/);
  await refused(emp(owner, { action: "accountant", email: "not an email" }), /doesn't look right/);
  let s = await ok(emp(owner, { action: "accountant", email: "Books@Example.com" }));
  assert.equal(s.accountant, "books@example.com");
  await refused(emp(owner, { action: "email", period: "2026-12-01" }), /There are no hours to send for Dec 1–15, 2026/);
  await refused(emp(owner, { action: "email", period: "2027-01-01" }), /hasn't started yet/);

  setNow("2026-12-01", "16:02", 45);
  await ok(clock(staff, "in", "4821"));
  setNow("2026-12-01", "21:15");
  await ok(clock(staff, "out", "4821"));
  setNow("2026-12-02", "16:00");
  await ok(clock(staff, "in", "7351"));
  setNow("2026-12-02", "20:30");
  await ok(clock(staff, "out", "7351"));
  sent = [];
  s = await ok(emp(owner, { action: "email", period: "2026-12-01" }));
  assert.equal(s.done, "Emailed the Dec 1–15, 2026 hours to books@example.com");
  assert.equal(sent.length, 1);
  const m = sent[0];
  assert.equal(m.from, "Perfetto Timesheets <timesheets@example.com>");
  assert.deepEqual(m.to, ["books@example.com"]);
  assert.deepEqual(m.cc, ["owners@example.com"], "the restaurant keeps a copy");
  assert.deepEqual(m.reply_to, ["owners@example.com"]);
  assert.equal(m.subject, "Perfetto hours: Dec 1–15, 2026 (so far)");
  assert.match(m.text, /through Wednesday, December 2\. The pay period isn't over yet/);
  assert.match(m.html, /Maria Lopez: 5\.22 hours/);
  assert.match(m.text, /Luis: 4\.50 hours \(1 day\)/);
  assert.match(m.text, /Total: 9\.72 hours/);
  assert.equal(m.attachments[0].filename, "perfetto-hours-2026-12-01-to-2026-12-15.csv");
  const csv = Buffer.from(m.attachments[0].content, "base64").toString("utf8");
  assert.ok(csv.startsWith("﻿Employee,Date,Clock in,Clock out,Hours,Note\r\n"), "UTF-8 for spreadsheets");
  assert.ok(csv.includes("Maria Lopez,2026-12-01,4:02 PM,9:15 PM,5.22,"));
  assert.ok(csv.includes("Everyone,Total,,,9.72,"));

  // The screen says when it went, and when the owners changed hours after that
  assert.deepEqual([s.sent.to, s.sent.by, s.sent.changedSince], ["books@example.com", "Mom", false]);
  setNow("2026-12-02", "20:45");
  const shift = person(s, "Luis").days[0].shifts[0];
  s = await ok(emp(owner, { action: "shift.edit", id: shift.id, date: "2026-12-02", in: "16:00", out: "20:45" }));
  assert.equal(s.sent.changedSince, true);
  await refused(emp(staff, { action: "email", period: "2026-12-01" }), /Only the owners/, 403);
  // Once the pay period is over, the subject has no "so far"
  setNow("2026-12-16", "09:00");
  sent = [];
  await ok(emp(owner, { action: "email", period: "2026-12-01" }));
  assert.equal(sent[0].subject, "Perfetto hours: Dec 1–15, 2026");
  assert.match(sent[0].html, /\* Changed or added by the owners\./);
});
