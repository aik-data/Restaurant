/*
 * Reservations: the rules (site/src/lib/reservations.js) and the Worker's routes
 * (worker/src/reservations.js), against a real (in-memory) database. "Now" is
 * Tuesday, December 1, 2026, 3 PM in Tehachapi unless a test moves it.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { remindReservations, tomorrowReservations } from "../../../worker/src/reservations.js";
import { nightlyMessage } from "../../../worker/src/nightly.js";
import {
  boardRows, seating, minutesText, timesOn, fits, heldAt, timeline, reservationSettings, closedReason, bookingDates, openTimes, tablesOn,
} from "../../src/lib/reservations.js";
import { toMinutes } from "../../src/lib/pickup.js";
import { PERFETTO as DATA } from "../../src/lib/menu-data.js";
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
const login = async (pin = STAFF, name = "Mom") => (await call("POST", "/kitchen/login", { pin, name }))[1].token;
const act = (token, body) => call("POST", "/kitchen/reservations", body, token);
const turnOn = async (token, extra = {}) => {
  const [code, body] = await act(token, { action: "settings", on: true, ...extra });
  assert.equal(code, 200, body.error);
  return body;
};
const guest = (extra = {}) => ({ date: "2026-12-02", time: "17:00", party: 2, name: "Ana Rossi", phone: "(661) 555-0101", email: "ana@example.com", notes: "", website: "", ...extra });
const book = (extra, ip) => call("POST", "/reservations", guest(extra), null, ip);
const times = async (date, party) => (await call("GET", `/reservations/times?date=${date}&party=${party}`))[1];
const timeOpen = (t, time) => t.times.find((x) => x.time === time)?.open;

/* ---------- the rules ---------- */

const R = (time, party, status = "booked", id = Math.random()) => ({ id, time, status, ...seating(party) });
const ON = reservationSettings({ on: true });
const schedule = DATA.info.schedule;

nodeTest("each party holds tables for its seated time", () => {
  assert.deepEqual(seating(2), { tables: 1, minutes: 75 });
  assert.deepEqual(seating(4), { tables: 1, minutes: 90 });
  assert.deepEqual(seating(6), { tables: 2, minutes: 105 });
  assert.deepEqual(seating(8), { tables: 2, minutes: 120 });
  assert.deepEqual(seating(1), seating(2));
  assert.deepEqual(seating(3), seating(4));
  assert.deepEqual(seating(5), seating(6));
  assert.deepEqual(seating(7), seating(8));
  assert.deepEqual(seating(10), { tables: 3, minutes: 135 });
  assert.equal(seating(20).minutes, 180, "at most 3 hours");
  assert.equal(minutesText(75), "1 hr 15 min");
  assert.equal(minutesText(120), "2 hr");
});

nodeTest("settings: defaults, checked values and per-night tables", () => {
  assert.deepEqual(reservationSettings(undefined), { on: false, tables: 4, perStart: 2, maxOnline: 6, days: 30, cutoff: "15:00", nights: {} });
  const s = reservationSettings({ on: true, tables: "5", perStart: 0, maxOnline: 99, nights: { "2026-12-24": 6, "2026-12-25": -1, nope: 3 } });
  assert.equal(s.tables, 5);
  assert.equal(s.perStart, 2, "out of range falls back");
  assert.equal(s.maxOnline, 6);
  assert.deepEqual(s.nights, { "2026-12-24": 6 });
  assert.equal(tablesOn(s, "2026-12-24"), 6);
  assert.equal(tablesOn(s, "2026-12-23"), 5);
});

nodeTest("times run every 15 minutes from opening to 30 minutes before closing, on open days", () => {
  const t = timesOn("2026-12-01", schedule, {});
  assert.equal(t.length, 13);
  assert.equal(t[0], 16 * 60 + 30);
  assert.equal(t.at(-1), 19 * 60 + 30);
  assert.deepEqual(timesOn("2026-12-06", schedule, {}), [], "closed Sunday");
  assert.deepEqual(timesOn("2026-12-02", schedule, { closures: [{ start: "2026-12-02", type: "closed" }] }), [], "a holiday closure");
  assert.equal(timesOn("2026-12-02", schedule, { closures: [{ start: "2026-12-02", type: "hours", open: "17:00", close: "19:00" }] }).length, 7, "special hours");
});

nodeTest("tables are given back when the seated time is up", () => {
  const list = [R("17:00", 2), R("17:00", 6)];
  assert.equal(heldAt(list, 17 * 60), 3);
  assert.equal(heldAt(list, 18 * 60 + 10), 3);
  assert.equal(heldAt(list, 18 * 60 + 15), 2, "the 2-top's 1 hr 15 min is up");
  assert.equal(heldAt(list, 18 * 60 + 45), 0, "the 6-top's 1 hr 45 min is up");
  assert.equal(heldAt([R("17:00", 4, "cancelled"), R("17:00", 4, "requested")], 17 * 60), 0, "cancelled and requests hold nothing");
  const line = timeline(list, 16 * 60 + 30, 19 * 60);
  assert.deepEqual(line.slice(0, 3).map((x) => x.tables), [0, 0, 3]);
});

nodeTest("the evening's board: a row for each table, parties on tables next to each other, one past the limit under them", () => {
  const list = [R("17:00", 2), R("17:30", 6), R("18:15", 2), R("18:30", 4), R("17:15", 2, "cancelled")].map((r, id) => ({ ...r, id }));
  const at = (b) => b.parties.map((p) => [p.r.id, p.rows]);
  const b = boardRows(list, 4);
  assert.equal(b.rows, 4);
  // The 6-top on two tables together; the 6:15 on the table the 5:00 gave back; cancelled isn't on it
  assert.deepEqual(at(b), [[0, [0]], [1, [1, 2]], [2, [0]], [3, [3]]]);
  // Added over the limit: that one is on the row under the limit, whoever comes after it
  const over = boardRows([...list, { ...R("17:45", 2), id: 9, over: "5 of 4 tables" }], 4);
  assert.equal(over.rows, 5);
  assert.deepEqual(at(over).at(-1), [9, [4]]);
  // A request for the night is where it would fit, after everyone who has a table
  assert.deepEqual(at(boardRows([{ ...R("19:30", 9, "requested"), id: 7 }, ...list], 4)).at(-1), [7, [0, 1, 2]]);
  // No tables for reservations that night, but one is booked: it still shows
  assert.deepEqual([boardRows(list.slice(0, 1), 0).rows, boardRows([], 0).rows], [1, 0]);
  // Nobody's ever on a table someone else has
  for (const { r, rows } of over.parties) for (const o of over.parties) if (o.r !== r && o.rows.some((i) => rows.includes(i)))
    assert.ok(toMinutes(o.r.time) >= toMinutes(r.time) + r.minutes || toMinutes(r.time) >= toMinutes(o.r.time) + o.r.minutes, `${r.time} and ${o.r.time}`);
});

nodeTest("a time fits while the tables stay within the limit and few parties start then", () => {
  const list = [R("17:00", 2), R("17:00", 2), R("17:15", 2), R("17:15", 2)]; // 4 tables from 5:15 to 6:15
  const f = fits(list, "17:30", 2, 4, 2);
  assert.equal(f.ok, false);
  assert.equal(f.tablesOver, true);
  assert.equal(f.peak, 5);
  assert.deepEqual([f.from, f.to], [17 * 60 + 30, 18 * 60 + 15], "over from 5:30 until the first two give their tables back");
  assert.equal(fits(list, "18:15", 2, 4, 2).ok, true, "free again at 6:15");
  assert.equal(fits(list, "17:30", 2, 5, 2).ok, true, "a fifth table fits it");
  const third = fits(list, "17:00", 2, 10, 2);
  assert.equal(third.ok, false);
  assert.equal(third.startsOver, true, "a third party starting at 5:00");
  assert.equal(fits(list, "17:00", 2, 10, 3).ok, true);
  assert.equal(fits([R("16:30", 8)], "17:00", 6, 4, 2).ok, true, "2 + 2 tables");
  assert.equal(fits([R("16:30", 8)], "17:00", 8, 3, 2).ok, false, "2 + 2 is over 3");
});

nodeTest("booking dates: today until 3 PM, up to 30 days out, open days only", () => {
  const noon = new Date("2026-12-01T20:00:00Z"), three = new Date("2026-12-01T23:00:00Z");
  assert.equal(closedReason("2026-12-01", reservationSettings({}), schedule, {}, noon), "off");
  assert.equal(closedReason("2026-12-01", ON, schedule, {}, noon), "");
  assert.equal(closedReason("2026-12-01", ON, schedule, {}, three), "cutoff");
  assert.equal(closedReason("2026-12-06", ON, schedule, {}, noon), "closed");
  assert.equal(closedReason("2026-12-31", ON, schedule, {}, noon), "");
  assert.equal(closedReason("2027-01-01", ON, schedule, {}, noon), "range");
  const dates = bookingDates(ON, schedule, {}, three);
  assert.equal(dates[0], "2026-12-02");
  assert.equal(dates.at(-1), "2026-12-31");
  assert.ok(!dates.includes("2026-12-06") && !dates.includes("2026-12-07"), "no Sundays or Mondays");
  // Today: only times still ahead
  const at5 = new Date("2026-12-02T01:00:00Z"); // 5 PM, but past the cutoff
  assert.deepEqual(openTimes([], "2026-12-01", 2, ON, schedule, {}, at5), []);
  const late = reservationSettings({ on: true, cutoff: "23:00" });
  assert.equal(openTimes([], "2026-12-01", 2, late, schedule, {}, at5)[0].time, "17:15");
  // Bigger than online booking allows: every time can be asked for
  const full = [R("17:00", 8), R("17:00", 8)];
  assert.equal(openTimes(full, "2026-12-02", 2, ON, schedule, {}, three).find((x) => x.time === "17:00").open, false);
  assert.equal(openTimes(full, "2026-12-02", 10, ON, schedule, {}, three).find((x) => x.time === "17:00").open, true);
});

/* ---------- the website ---------- */

test("reservations start turned off", async () => {
  assert.equal((await call("GET", "/status"))[1].reservations, false);
  assert.deepEqual(await times("2026-12-02", 2), { on: false, phone: DATA.info.phone });
  const [code, body] = await book();
  assert.equal(code, 400);
  assert.match(body.error, /aren't taking reservations online/);
});

test("a guest books a table: emails, a link to cancel, and the time fills up", async () => {
  const token = await login();
  await turnOn(token);
  assert.equal((await call("GET", "/status"))[1].reservations, true);
  const t = await times("2026-12-02", 2);
  assert.equal(t.on, true);
  assert.equal(t.dates[0], "2026-12-02", "today is past the 3 PM cutoff");
  assert.equal(t.times.length, 13);
  assert.ok(t.times.every((x) => x.open));

  const [code, r] = await book({ specials: true });
  assert.equal(code, 200, r.error);
  assert.equal(r.number, "R-1001");
  assert.equal(r.status, "booked");
  assert.equal(r.timeLabel, "5:00 PM");
  assert.match(r.manage, /^\/reservation\?r=1&t=[\w-]{20,}$/);
  const [toUs, toGuest] = sent;
  assert.deepEqual(toUs.to, ["owners@example.com"]);
  assert.equal(toUs.from, "Perfetto Reservations <reservations@example.com>");
  assert.match(toUs.subject, /^Reservation R-1001: Wed, Dec 2 at 5:00 PM, 2 guests \(Ana Rossi\)/);
  assert.deepEqual(toUs.reply_to, ["ana@example.com"]);
  assert.deepEqual(toGuest.to, ["ana@example.com"]);
  assert.match(toGuest.subject, /Your table at Perfetto: Wed, Dec 2 at 5:00 PM, 2 guests/);
  assert.ok(toGuest.html.includes("https://perfettotehachapi.com" + r.manage.replace(/&/g, "&amp;")), "the cancel link");

  // A second party can start at 5:00; then 5:00 is full (2 starting at once)
  assert.equal((await book({ name: "Bo", email: "bo@example.com" }))[0], 200);
  assert.equal(timeOpen(await times("2026-12-02", 2), "17:00"), false);
  const [taken, why] = await book({ name: "Cy", email: "cy@example.com" });
  assert.equal(taken, 409);
  assert.equal(why.taken, true);

  // The same guest can't book twice the same night
  const [again, dup] = await book({ time: "18:00" });
  assert.equal(again, 400);
  assert.match(dup.error, /already have a reservation that night at 5:00 PM/);

  // The guest's customer record, on the email list
  const [, people] = await call("GET", "/kitchen/customers?q=ana", null, token);
  assert.equal(people.customers.length, 1);
  assert.equal(people.customers[0].source, "reservation");
  assert.equal(people.customers[0].list, "subscribed");
});

test("the tables limit: 4 tables at once, released as parties finish", async () => {
  const token = await login();
  await turnOn(token);
  for (const [time, n] of [["17:00", 1], ["17:00", 2], ["17:15", 3], ["17:15", 4]]) {
    const [code, body] = await book({ time, name: "Guest " + n, email: `g${n}@example.com` });
    assert.equal(code, 200, body.error);
  }
  const t = await times("2026-12-02", 2);
  assert.equal(timeOpen(t, "17:30"), false);
  assert.equal(timeOpen(t, "18:00"), false);
  assert.equal(timeOpen(t, "18:15"), true, "the 5:00 tables are back at 6:15");
  assert.equal(timeOpen(t, "16:30"), false, "4:30 runs into 5:15");

  // The owners give tonight 6 tables
  const owner = await login();
  const [code, screen] = await act(owner, { action: "night", date: "2026-12-02", tables: 6, show: "2026-12-02" });
  assert.equal(code, 200, screen.error);
  assert.equal(screen.limit, 6);
  assert.equal(screen.night, 6);
  assert.match(screen.done, /Set Wed, Dec 2 to 6 tables for reservations/);
  assert.equal(timeOpen(await times("2026-12-02", 2), "17:30"), true);
  assert.equal((await act(owner, { action: "night", date: "2026-12-02", tables: null }))[1].limit, 4);
});

test("a party bigger than online booking allows sends a request", async () => {
  const token = await login();
  await turnOn(token);
  const [code, r] = await book({ party: 10 });
  assert.equal(code, 200, r.error);
  assert.equal(r.status, "requested");
  assert.match(sent[0].subject, /^Reservation request R-1001: party of 10, Wed, Dec 2 at 5:00 PM/);
  assert.match(sent[1].subject, /We got your reservation request: party of 10/);
  // A request holds no tables until it's confirmed
  assert.equal(timeOpen(await times("2026-12-02", 8), "17:00"), true);
  const [, screen] = await call("GET", "/kitchen/reservations?date=2026-12-02", null, token);
  assert.equal(screen.requests.length, 1);
  assert.equal(screen.counts.parties, 0);
  assert.equal((await call("GET", "/kitchen/state", null, token))[1].reservations.requests, 1);

  // Confirming: 3 tables fits in 4; the guest is emailed
  sent = [];
  const [ok, after] = await act(token, { action: "confirm", id: 1, show: "2026-12-02" });
  assert.equal(ok, 200, after.error);
  assert.equal(after.list[0].status, "booked");
  assert.match(sent[0].subject, /^Confirmed: your table at Perfetto/);
  assert.match(after.done, /Confirmed Ana Rossi's request for 10 guests/);
  assert.equal((await act(token, { action: "confirm", id: 1 }))[0], 400, "already answered");

  // A second big request doesn't fit next to it: confirming asks first
  await book({ party: 8, name: "Dee", email: "dee@example.com", time: "17:15" });
  const [over, refused] = await act(token, { action: "confirm", id: 2 });
  assert.equal(over, 409);
  assert.equal(refused.over.peak, 5);
  assert.equal(refused.over.limit, 4);
  sent = [];
  const [declined, d] = await act(token, { action: "decline", id: 2, note: "We're full that night, sorry!", show: "2026-12-02" });
  assert.equal(declined, 200, d.error);
  assert.match(sent[0].subject, /About your reservation request/);
  assert.ok(sent[0].text.includes("We're full that night, sorry!"));
});

test("the guest's link shows and cancels the reservation", async () => {
  const token = await login();
  await turnOn(token);
  const [, r] = await book();
  const t = new URLSearchParams(r.manage.split("?")[1]).get("t");
  assert.equal((await call("GET", `/reservations/manage?r=1&t=wrong${t.slice(5)}`))[0], 404);
  const [code, seen] = await call("GET", `/reservations/manage?r=1&t=${t}`);
  assert.equal(code, 200);
  assert.equal(seen.canCancel, true);
  assert.equal(seen.dateLabel, "Wednesday, December 2");
  sent = [];
  const [ok, cancelled] = await call("POST", "/reservations/cancel", { r: 1, t });
  assert.equal(ok, 200, cancelled.error);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.canCancel, false);
  assert.match(sent.find((m) => m.to[0] === "owners@example.com").subject, /^Cancelled: reservation R-1001/);
  assert.match(sent.find((m) => m.to[0] === "ana@example.com").subject, /^Cancelled: your reservation/);
  // Once it has started, it can't be cancelled online
  const [, r2] = await book({ name: "Bo", email: "bo@example.com" });
  env.TEST_NOW = "2026-12-03T01:05:00Z"; // Wed 5:05 PM
  const t2 = new URLSearchParams(r2.manage.split("?")[1]).get("t");
  assert.equal((await call("POST", "/reservations/cancel", { r: 2, t: t2 }))[0], 400);
});

test("online booking checks the date, the cutoff and the details", async () => {
  const token = await login();
  await turnOn(token);
  assert.match((await book({ date: "2026-12-01", time: "18:00" }))[1].error, /close at 3 PM/);
  assert.match((await book({ date: "2026-12-06" }))[1].error, /closed that day/);
  assert.match((await book({ date: "2027-01-05" }))[1].error, /choose a date from the calendar/);
  assert.match((await book({ time: "17:10" }))[1].error, /one of the times shown/);
  assert.match((await book({ time: "20:00" }))[1].error, /one of the times shown/);
  assert.match((await book({ email: "nope" }))[1].error, /valid email/);
  assert.match((await book({ party: 21 }))[1].error, /bigger than 20/);
  assert.deepEqual((await book({ website: "spam" }))[1], { ok: true });
  // Before 3 PM, tonight can be booked
  env.TEST_NOW = "2026-12-01T20:00:00Z";
  assert.equal((await book({ date: "2026-12-01", time: "18:00" }))[0], 200);
});

test("the kitchen app adds a phone booking, and asks before going over the limit", async () => {
  env.OWNER_PIN = OWNER;
  const owner = await login(OWNER, "Dad");
  const staff = await login(STAFF, "Luca");
  // Staff can add (phone calls), even with online booking off, and see no email addresses
  const add = (extra) => act(staff, { action: "add", date: "2026-12-02", time: "18:00", party: 8, name: "Rossi", phone: "661-555-0110", email: "rossi@example.com", show: "2026-12-02", ...extra });
  const [code, screen] = await add();
  assert.equal(code, 200, screen.error);
  assert.match(screen.done, /Added reservation R-1001: Rossi, 8 guests, Wed, Dec 2 at 6:00 PM, and emailed them/);
  assert.equal(screen.list[0].source, "phone");
  assert.equal(screen.list[0].email, undefined);
  assert.equal(screen.list[0].hasEmail, true);
  assert.equal(screen.list[0].token, undefined);
  assert.equal(screen.list[0].endLabel, "8:00 PM");
  assert.deepEqual(screen.timeline.find((x) => x.time === "18:00").tables, 2);
  assert.match(sent[0].subject, /Your table at Perfetto/);

  // 2 + 2 tables fills the 4; a third 8-top asks first
  assert.equal((await add({ name: "Bianchi", email: "", time: "18:30" }))[0], 200);
  const [over, why] = await add({ name: "Verdi", email: "", time: "19:00" });
  assert.equal(over, 409);
  assert.match(why.error, /needs 6 tables from 7:00 PM to 8:00 PM, and the limit that night is 4/);
  assert.equal(why.over.text, "6 of 4 tables 7:00–8:00 PM");
  const [forced, flagged] = await add({ name: "Verdi", email: "", time: "19:00", override: true });
  assert.equal(forced, 200, flagged.error);
  assert.equal(flagged.list.find((r) => r.name === "Verdi").over, "6 of 4 tables 7:00–8:00 PM");
  assert.match(flagged.done, /over the limit: 6 of 4 tables/);
  assert.equal(flagged.counts.over, 1);

  // The owners see email addresses; staff can't change the settings
  const [, mine] = await call("GET", "/kitchen/reservations?date=2026-12-02", null, owner);
  assert.equal(mine.list[0].email, "rossi@example.com");
  const [no, refused] = await act(staff, { action: "settings", on: true });
  assert.equal(no, 400);
  assert.match(refused.error, /Only the owners/);
  assert.equal((await act(staff, { action: "night", date: "2026-12-02", tables: 6 }))[0], 400);
  const [yes, s] = await act(owner, { action: "settings", on: true, tables: 5, perStart: 3, maxOnline: 8 });
  assert.equal(yes, 200, s.error);
  assert.deepEqual([s.settings.on, s.settings.tables, s.settings.perStart, s.settings.maxOnline], [true, 5, 3, 8]);
  assert.match(s.done, /Turned on online reservations, set reservations to 5 tables at once/);
});

test("seated, no-show and cancel; back from cancelled is checked again", async () => {
  const token = await login();
  const add = (extra) => act(token, { action: "add", date: "2026-12-02", time: "18:00", party: 8, name: "Rossi", phone: "661-555-0110", show: "2026-12-02", ...extra });
  await add();
  await add({ name: "Bianchi", time: "18:15" });
  sent = [];
  let [code, s] = await act(token, { action: "status", id: 1, status: "cancelled", tell: true, show: "2026-12-02" });
  assert.equal(code, 200, s.error);
  assert.equal(sent.length, 0, "no email address: nothing to send");
  await add({ name: "Verdi", time: "18:30" });
  // Rossi back: 6 tables now, so it asks first
  [code, s] = await act(token, { action: "status", id: 1, status: "booked" });
  assert.equal(code, 409);
  [code, s] = await act(token, { action: "status", id: 1, status: "booked", override: true, show: "2026-12-02" });
  assert.equal(code, 200, s.error);
  assert.ok(s.list.find((r) => r.id === 1).over);
  // Seated or a no-show only once the night comes (it's Tuesday; they're booked Wednesday)
  [code, s] = await act(token, { action: "status", id: 2, status: "seated" });
  assert.equal(code, 400);
  assert.equal(s.error, "It isn't Wed, Dec 2 yet. Mark them seated or a no-show that night.");
  assert.equal((await act(token, { action: "status", id: 3, status: "noshow" }))[0], 400);
  env.TEST_NOW = "2026-12-03T02:00:00Z"; // Wednesday 6 PM
  [code, s] = await act(token, { action: "status", id: 2, status: "seated", show: "2026-12-02" });
  assert.equal(s.counts.seated, 1);
  [code, s] = await act(token, { action: "status", id: 3, status: "noshow", show: "2026-12-02" });
  assert.equal(s.counts.noshow, 1);
  assert.equal(s.timeline.find((x) => x.time === "18:30").tables, 4, "a no-show gives its tables back");
  // Change one: moved to 5:00 PM, checked where it goes
  [code, s] = await act(token, { action: "edit", id: 2, time: "17:00", show: "2026-12-02" });
  assert.equal(code, 200, s.error);
  assert.equal(s.list.find((r) => r.id === 2).time, "17:00");
});

test("closing a night, or special hours, with reservations booked: the owners are told who", async () => {
  env.OWNER_PIN = OWNER;
  const owner = await login(OWNER);
  const add = (extra) => act(owner, { action: "add", date: "2026-12-02", time: "18:00", party: 2, name: "Rossi", phone: "661-555-0110", ...extra });
  await add();
  await add({ name: "Bianchi", time: "19:30" });
  await add({ name: "Verdi", date: "2026-12-04", time: "17:00" });
  const close = async (body) => {
    const [code, s] = await call("POST", "/kitchen/action", body, owner);
    assert.equal(code, 200, s.error);
    return s.done;
  };
  // Special hours that leave Bianchi out (Rossi at 6 is inside)
  assert.equal(await close({ action: "closure.add", start: "2026-12-02", type: "hours", open: "16:00", close: "19:00" }),
    "Set special hours on Wed, Dec 2: 4:00 PM to 7:00 PM. A reservation is booked outside those hours: R-1002 (Bianchi, 7:30 PM). Change or cancel it in the Reservations tab so the guests know.");
  // Closed for days: who's booked, with the day
  assert.equal(await close({ action: "closure.add", start: "2026-12-03", end: "2026-12-05", type: "closed", note: "Family" }),
    "Closed Thu, Dec 3 to Sat, Dec 5 (Family). A reservation is booked then: R-1003 (Verdi, Fri, Dec 4 at 5:00 PM). Change or cancel it in the Reservations tab so the guests know.");
  // Nobody booked: just the change
  assert.equal(await close({ action: "closure.add", start: "2026-12-24", type: "closed" }), "Closed Thu, Dec 24");
  // The log keeps the change itself
  const [, st] = await call("GET", "/kitchen/state", null, owner);
  assert.ok(st.log.some((l) => l.action === "Closed Thu, Dec 3 to Sat, Dec 5 (Family)"));
  // The day strip and the night: closed, with the bookings still there
  const [, s] = await call("GET", "/kitchen/reservations?date=2026-12-04", null, owner);
  assert.deepEqual(s.week.filter((d) => d.closed && d.parties).map((d) => d.date), ["2026-12-04"]);
  assert.equal(s.hours, null);
  assert.equal(s.list.length, 1);
});

test("the owners' reservation log: each one that comes in is new to them until they say Got it", async () => {
  env.OWNER_PIN = OWNER;
  const owner = await login(OWNER);
  const staff = await login(STAFF, "Luis");
  await turnOn(owner);
  const summary = async (token) => (await call("GET", "/kitchen/state", null, token))[1].reservations;
  const log = async () => (await call("GET", "/kitchen/reservations?date=2026-12-02", null, owner))[1].log;

  // Booked online, a big party's request, added by the kitchen, added by an owner
  const [, ana] = await book();
  env.TEST_NOW = "2026-12-01T23:05:00Z";
  await book({ party: 10, name: "Dee", email: "dee@example.com", time: "18:00" });
  env.TEST_NOW = "2026-12-01T23:10:00Z";
  assert.equal((await act(staff, { action: "add", date: "2026-12-03", time: "18:00", party: 4, name: "Bo", phone: "661-555-0102" }))[0], 200);
  env.TEST_NOW = "2026-12-01T23:15:00Z";
  assert.equal((await act(owner, { action: "add", date: "2026-12-03", time: "19:00", party: 2, name: "Cy", phone: "661-555-0103" }))[0], 200);

  // New to the owners, newest first (an owner's own isn't); the badge counts the request once
  let s = await summary(owner);
  assert.deepEqual(s.unseen.map((n) => n.text), [
    "Luis added reservation R-1003: Bo, 4 guests, Thu, Dec 3 at 6:00 PM",
    "Reservation request R-1002: party of 10, Wed, Dec 2 at 6:00 PM (Dee)",
    "New reservation R-1001: Ana Rossi, 2 guests, Wed, Dec 2 at 5:00 PM",
  ]);
  assert.deepEqual(s.unseen.map((n) => n.kind), ["added", "online", "online"]);
  assert.equal(s.unseen[0].at, "2026-12-01T23:10:00.000Z");
  assert.deepEqual([s.unseenCount, s.badge, s.requests], [3, 3, 1]);
  // Not in the kitchen view
  const k = await summary(staff);
  assert.deepEqual([k.unseen, k.unseenCount, k.badge, k.requests], [undefined, undefined, undefined, 1]);
  assert.equal((await call("GET", "/kitchen/reservations?date=2026-12-02", null, staff))[1].log, undefined);
  let [code, body] = await act(staff, { action: "seen", ids: [1] });
  assert.equal(code, 400);
  assert.match(body.error, /Only the owners/);

  // The log: the new ones first, then the rest, each with how it came in and who saw it
  let l = await log();
  assert.deepEqual(l.map((e) => [e.number, e.came.kind, e.came.by, e.seen_at ? e.seen_by : "new"]), [
    ["R-1003", "added", "Luis", "new"], ["R-1002", "online", "", "new"], ["R-1001", "online", "", "new"], ["R-1004", "added", "Mom", "Mom"],
  ]);
  assert.equal(l[1].status, "requested");
  assert.equal(l[2].email, "ana@example.com");
  assert.ok(l.every((e) => !("token" in e)), "never the guest's link");

  // Got it: one; confirming a request counts too; then the rest shown
  [code, body] = await act(owner, { action: "seen", ids: [3], show: "2026-12-02" });
  assert.equal(code, 200, body.error);
  assert.equal(body.done, "Marked reservation R-1003 (Bo) as seen");
  assert.deepEqual(body.log.filter((e) => !e.seen_at).map((e) => e.number), ["R-1002", "R-1001"]);
  assert.equal((await act(owner, { action: "confirm", id: 2 }))[0], 200);
  s = await summary(owner);
  assert.deepEqual([s.unseen.map((n) => n.number), s.badge], [["R-1001"], 1]);
  [, body] = await act(owner, { action: "seen", ids: [1, 3] });
  assert.equal(body.done, "Marked reservation R-1001 (Ana Rossi) as seen");
  assert.equal((await act(owner, { action: "seen", ids: [1] }))[1].done, "Already marked as seen");
  assert.equal((await act(owner, { action: "seen", ids: [] }))[0], 400);
  s = await summary(owner);
  assert.deepEqual([s.unseen, s.unseenCount, s.badge], [[], 0, 0]);
  // ...and none of it in the change log
  const [, st] = await call("GET", "/kitchen/state", null, owner);
  assert.ok(!st.log.some((x) => /as seen/.test(x.action)));

  // A guest cancelling online comes in too: new again, as cancelled
  env.TEST_NOW = "2026-12-02T01:00:00Z";
  const t = new URLSearchParams(ana.manage.split("?")[1]).get("t");
  assert.equal((await call("POST", "/reservations/cancel", { r: 1, t }))[0], 200);
  s = await summary(owner);
  assert.deepEqual(s.unseen.map((n) => [n.kind, n.text]), [["cancelled", "Cancelled online: reservation R-1001 (Ana Rossi, 2 guests, Wed, Dec 2 at 5:00 PM)"]]);
  l = await log();
  assert.deepEqual([l[0].number, l[0].came.kind, l[0].came.at, l[0].status, l[0].seen_at], ["R-1001", "cancelled", "2026-12-02T01:00:00.000Z", "cancelled", null]);

  // Two weeks on, the ones seen drop off the log; a new one stays
  env.TEST_NOW = "2026-12-16T23:00:00Z";
  assert.deepEqual((await log()).map((e) => e.number), ["R-1001"]);
});

test("the morning reminder, and tomorrow's count in the nightly email", async () => {
  const token = await login();
  await turnOn(token);
  await book(); // Wed 5:00 PM, booked Tuesday
  await book({ name: "Bo", email: "bo@example.com", time: "18:00" });
  env.TEST_NOW = "2026-12-02T16:00:00Z"; // Wed 8 AM: too early
  sent = [];
  assert.equal(await remindReservations(env, new Date(env.TEST_NOW)), 0);
  env.TEST_NOW = "2026-12-02T18:15:00Z"; // Wed 10:15 AM
  await book({ name: "Cy", email: "cy@example.com", time: "19:00" }); // booked today: no reminder
  sent = [];
  assert.equal(await remindReservations(env, new Date(env.TEST_NOW)), 2);
  assert.equal(sent.length, 2);
  assert.match(sent[0].subject, /^See you tonight at 5:00 PM/);
  assert.equal(await remindReservations(env, new Date(env.TEST_NOW)), 0, "once only");

  assert.deepEqual(await tomorrowReservations(env, "2026-12-01"), { parties: 3, guests: 6, requests: 0 });
  const report = { now: { sales: 100, store: { sales: 0, checks: 0 }, online: { sales: 100, orders: 2 }, checks: 2, average: 50, tips: 0, tax: 0, refunds: 0, taken: 100 }, before: {}, compare: { from: "2026-11-24" }, hours: [], tenders: [], dishes: [], clover: false, from: "2026-12-01" };
  const m = nightlyMessage(env, report, [], { parties: 3, guests: 6, requests: 1 });
  assert.match(m.text, /Tomorrow: 3 reservations, 6 guests · 1 request to answer/);
  assert.doesNotMatch(nightlyMessage(env, report, [], { parties: 0, guests: 0, requests: 0 }).text, /Tomorrow/);
});

test("too many bookings from one connection in an hour are refused", async () => {
  const token = await login();
  await turnOn(token, { tables: 30, perStart: 30 });
  for (let i = 0; i < 6; i++) assert.equal((await book({ name: "G" + i, email: `g${i}@example.com` }, "9.9.9.9"))[0], 200);
  const [code, body] = await book({ name: "G7", email: "g7@example.com" }, "9.9.9.9");
  assert.equal(code, 429);
  assert.match(body.error, /several reservations/);
});

test("the owners set how far ahead guests book, and when booking for tonight closes", async () => {
  env.OWNER_PIN = OWNER;
  const owner = await login(OWNER);
  await turnOn(owner);
  assert.match((await act(owner, { action: "settings", days: 91 }))[1].error, /1 to 90/);
  assert.match((await act(owner, { action: "settings", cutoff: "late" }))[1].error, /when booking for tonight closes/);
  const [, s] = await act(owner, { action: "settings", days: 7, cutoff: "13:30" });
  assert.equal(s.done, "Let guests book up to 7 days ahead, let guests book tonight until 1:30 PM");
  assert.equal(s.settings.tables, 4, "the rest stay as they were");
  assert.match((await book({ date: "2026-12-01", time: "18:00" }))[1].error, /close at 1:30 PM/);
  assert.match((await book({ date: "2026-12-12", time: "18:00" }))[1].error, /from the calendar/);
});
