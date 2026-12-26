/*
 * The kitchen app's insights: what's worked out from every night's sales (src/lib/insights.js:
 * tonight against a usual night, the week ahead, the year, the menu, a night's story, typed
 * questions), the backend's /kitchen/insights, and the sandbox's made-up sales.
 */
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../../../worker/src/index.js";
import { sampleDays } from "../../../worker/src/sample.js";
import { database, saveCloverDays } from "../../../worker/src/store.js";
import { addDays } from "../../src/lib/pickup.js";
import { answer, findDish, menuCoach, nightStory, readDates, records, tonight, understand, usualNight, wages, weekAhead, weekdayOf, yearCalendar } from "../../src/lib/insights.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

const test = nodeTest;
const dbTest = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });

const TODAY = "2026-12-16"; // a Wednesday
const HOURS = { open: "16:30", close: "20:00" };
const openOn = (d) => [2, 3, 4, 5, 6].includes(weekdayOf(d));
/** Six months of nights: $1,000 on Tuesdays up to $3,000 on Saturdays, a quarter of it each hour from 5 */
function nights(until = addDays(TODAY, -1)) {
  const out = [];
  for (let d = "2026-06-16"; d <= until; d = addDays(d, 1)) {
    if (!openOn(d)) continue;
    const n = (weekdayOf(d) - 2) * 500 + 1000;
    out.push({ date: d, store: n, online: 0, catering: 0, checks: n / 50, tips: n / 5, hours: { 17: n / 4, 18: n / 2, 19: n / 4 }, labor: n / 4, minutes: 600 });
  }
  return out;
}
const night = (date, store, hours, more = {}) => ({ date, store, online: 0, catering: 0, checks: 10, tips: 50, hours, labor: 0, minutes: 0, ...more });
const data = (days = nights()) => ({ today: TODAY, days });
const ask = (q, days, extra = {}, dishes = ["Lasagna", "Veggie Lasagna", "Rigatoni", "Chicken Marsala"]) => {
  const plan = understand(q, TODAY, dishes);
  return plan && answer(plan, data(days), extra, openOn);
};

test("a usual night: the same weekday's last eight, and nothing with fewer than three", () => {
  const u = usualNight(nights(), "2026-12-19");
  assert.deepEqual([u.nights, u.sales, u.low, u.high], [8, 3000, 3000, 3000]);
  assert.equal(usualNight(nights("2026-06-24"), "2026-06-27"), null);
});

test("tonight against a usual Wednesday: ahead, behind, on track, before opening, after, closed", () => {
  const at = (sales, hours, minute, open = HOURS) => tonight(data([...nights(), night(TODAY, sales, hours)]), minute, open);
  // By 6 PM a usual $1,500 Wednesday has made $375
  const ahead = at(600, { 17: 600 }, 18 * 60);
  assert.equal(ahead.phase, "open");
  assert.equal(ahead.headline, "$225 ahead of a usual Wednesday");
  assert.ok(ahead.finish > 1500 && ahead.finish < 2400, `heading for ${ahead.finish}`);
  assert.equal(ahead.line.find((p) => p.minute === 18 * 60).usual, 375);
  assert.equal(ahead.line.find((p) => p.minute === 18 * 60).sales, 600);
  assert.equal(ahead.line.find((p) => p.minute === 19 * 60).sales, null, "nothing drawn past now");
  assert.equal(at(200, { 17: 200 }, 18 * 60).headline, "$175 behind a usual Wednesday");
  assert.equal(at(380, { 17: 380 }, 18 * 60).headline, "Right on track for a Wednesday");
  assert.equal(tonight(data(), 12 * 60, HOURS).headline, "A usual Wednesday brings in about $1,500");
  assert.equal(at(1800, { 17: 800, 18: 1000 }, 22 * 60).headline, "$300 better than a usual Wednesday");
  assert.equal(tonight(data(), 18 * 60, null).phase, "closed");
  assert.equal(tonight(data([night(TODAY, 90, { 17: 90 })]), 18 * 60, HOURS).usual, null, "a new restaurant has nothing to compare with");
});

test("the week ahead leaves out closed days", () => {
  const w = weekAhead(nights(), TODAY, openOn);
  assert.deepEqual(w.map((d) => d.sales), [2000, 2500, 3000, null, null, 1000, 1500]);
  assert.deepEqual(w.filter((d) => !d.open).map((d) => d.date), ["2026-12-20", "2026-12-21"]);
});

test("records and the year's calendar", () => {
  const days = [...nights(), night(TODAY, 9999, { 18: 9999 })];
  days.find((d) => d.date === "2026-10-10").store = 5000;
  days.at(-2).store = 1200; // last night beat a usual Tuesday
  const r = records(days, TODAY);
  assert.deepEqual(r.best, { date: "2026-10-10", sales: 5000 }, "tonight isn't over, so it doesn't count");
  assert.equal(r.bestMonth.month, "2026-10");
  assert.equal(r.bestDay.name, "Saturday");
  assert.equal(r.streak, 1);
  const { months } = yearCalendar(days, TODAY);
  assert.equal(months.length, 12);
  assert.equal(months[0].name, "December 2026");
  const dec = months[0].cells;
  assert.equal(dec.indexOf(dec.find((c) => c?.date === "2026-12-01")), 2, "December 1 is under Tuesday");
  assert.equal(dec.filter(Boolean).length, 31);
  assert.equal(dec.find((c) => c?.date === "2026-12-14").level, 0, "closed on Mondays");
  assert.ok(dec.find((c) => c?.date === "2026-12-12").level > dec.find((c) => c?.date === "2026-12-08").level);
  assert.equal(records([], TODAY), null);
});

test("the menu: a slow month doesn't make every dish slip; Clover's odds and ends aren't called dishes to drop", () => {
  const d = (name, store, before, kind = "food") => ({ name, store, online: 0, amount: store * 20, before, kind });
  const c = menuCoach({
    dishes: [d("Lasagna", 50, 100), d("Rigatoni", 45, 40), d("Salmon", 5, 60), d("Coke", 90, 90, "drink"), d("Osso Buco", 1, 3)],
    unsold: [{ name: "Veal", kind: "food", before: 2, site: true }, { name: "Open Item", kind: "food", before: 0 }],
  });
  assert.equal(c.stars[0].name, "Lasagna");
  assert.ok(!c.falling.some((x) => x.name === "Lasagna"), "down half like everything else");
  assert.deepEqual(c.rising.map((x) => x.name), ["Rigatoni"]);
  assert.deepEqual(c.falling.map((x) => x.name), ["Salmon"]);
  assert.deepEqual(c.quiet.map((x) => x.name), ["Veal", "Osso Buco"]);
});

test("wages: cents of every dollar, only from nights with hours", () => {
  const w = wages([night("2026-12-01", 1000, {}, { labor: 300, minutes: 600 }), night("2026-12-02", 5000, {})]);
  assert.deepEqual([w.share, w.sales, w.nights], [0.3, 1000, 1]);
  assert.equal(wages([night("2026-12-02", 5000, {})]), null);
});

test("a night's story, a card at a time", () => {
  const cards = nightStory(data(), "2026-12-12", { dishes: [{ name: "Lasagna", store: 9, online: 2, kind: "food" }] }, { parties: 1, guests: 4 });
  assert.deepEqual(cards.map((c) => c.id), ["sales", "dish", "hour", "guests", "team"]);
  assert.equal(cards[0].text, "About what a usual Saturday brings in.");
  assert.equal(cards[1].text, "11 orders.");
  assert.equal(cards[2].big, "6 to 7 PM");
  assert.equal(cards[3].note, "1 reservation, 4 guests.");
  assert.deepEqual(nightStory(data(), "2026-12-14", null, null), [], "closed: no story");
});

test("dates in people's own words", () => {
  const on = (q) => { const r = readDates(q, TODAY); return r && [r.from, r.to]; };
  assert.deepEqual(on("last night"), ["2026-12-15", "2026-12-15"]);
  assert.deepEqual(on("last Saturday"), ["2026-12-12", "2026-12-12"]);
  assert.deepEqual(on("this saturday"), ["2026-12-19", "2026-12-19"]);
  assert.deepEqual(on("last wednesday"), ["2026-12-09", "2026-12-09"], "not today");
  assert.deepEqual(on("this week"), ["2026-12-14", TODAY]);
  assert.deepEqual(on("last week"), ["2026-12-07", "2026-12-13"]);
  assert.deepEqual(on("in November"), ["2026-11-01", "2026-11-30"]);
  assert.deepEqual(on("december 25"), ["2025-12-25", "2025-12-25"], "a date still to come is last year's, when asking how it went");
  assert.deepEqual(on("12/5"), ["2026-12-05", "2026-12-05"]);
  assert.deepEqual(on("february 2026"), ["2026-02-01", "2026-02-28"]);
  assert.deepEqual(on("last 7 days"), ["2026-12-10", TODAY]);
  assert.equal(readDates("saturdays in november", TODAY).only, 6);
  assert.equal(on("the soup"), null);
  assert.equal(on("2/31"), null);
});

test("questions get a straight answer", () => {
  assert.equal(ask("How did we do last Saturday?").say, "You made $3,000 on Saturday, December 12.");
  assert.match(ask("how did we do last week").detail, /about the same as the week before \(\$10,000\)/);
  assert.equal(ask("How was Monday?").say, "We were closed on Monday, December 14.");
  assert.equal(ask("tips last month").say, "$8,000 in tips last month.");
  assert.match(ask("compare november and october").say, /in November/);
  assert.match(ask("this month vs last month").detail, /the same days of November/, "a month part way through is compared with the same days");
  assert.equal(ask("what's our busiest hour?").say, "6 to 7 PM is the busiest in the last 4 weeks.");
  assert.equal(ask("average saturday").say, "$3,000 on an average Saturday.");
  assert.equal(ask("How busy will this Saturday be?").say, "Expect about $3,000 on Saturday, December 19.");
  assert.match(ask("will we be busy on monday").say, /closed/);
  assert.match(ask("how did we do in march").say, /further back/);
  assert.match(ask("best night").say, /^(Saturday).*\$3,000\.$/);
  const sales = { dishes: [{ name: "Lasagna", store: 30, online: 4, amount: 680, before: 20, kind: "food" }, { name: "Veggie Lasagna", store: 6, online: 0, amount: 120, before: 0, kind: "food" }] };
  assert.equal(ask("how many lasagnas in november?", undefined, { sales }).say, "40 lasagna in November.");
  assert.equal(ask("What sells best?", undefined, { sales }).say, "Lasagna is the favorite in the last 4 weeks.");
  assert.equal(ask("who's coming tonight?", undefined, { reservations: { list: [{ status: "booked", party: 4, label: "6:00 PM", name: "Tom" }, { status: "cancelled", party: 2 }] } }).say, "1 reservation tonight, 4 guests.");
  assert.equal(ask("who's working", undefined, { clock: { onClock: [{ name: "Luis", since: "3 PM" }] } }).say, "1 person is working now.");
});

test("things to do aren't taken for questions", () => {
  for (const q of ["soup", "add a reservation", "close for a holiday", "gift card bonus", "pause online orders", "print menu", "lasagna", "sales", ""]) assert.equal(understand(q, TODAY, ["Lasagna"]), null, q);
  assert.deepEqual(findDish("how many chicken marsalas", ["Chicken Marsala", "Chicken Parmesan"]).names, ["Chicken Marsala"]);
  assert.equal(findDish("how many", ["Lasagna"]), null);
});

/* ---------- the backend ---------- */

const env = (more = {}) => ({ DB: fakeD1(), KITCHEN_PIN: "246810", OWNER_PIN: "975310", ALLOWED_ORIGINS: "http://localhost:8788", PICKUP_MODE: "test", TEST_NOW: "2026-12-17T02:20:00Z", ...more });
async function call(e, path, pin) {
  const headers = { "Content-Type": "application/json", Origin: "http://localhost:8788" };
  const ctx = { waitUntil: () => {} };
  const { token } = await (await worker.fetch(new Request("http://x/kitchen/login", { method: "POST", headers, body: JSON.stringify({ pin, name: "Ana" }) }), e, ctx)).json();
  const r = await worker.fetch(new Request("http://x" + path, { headers: { ...headers, Authorization: `Bearer ${token}` } }), e, ctx);
  return { status: r.status, body: await r.json() };
}

dbTest("/kitchen/insights: owners only; Clover's days, online orders and wages by day", async () => {
  const e = env();
  const d = await database(e);
  await saveCloverDays(e, [{ date: "2026-12-12", done: true, data: { v: 1, sales: 200000, checks: 40, tips: 30000, hours: { 18: [40, 200000] }, dishes: {}, tenders: {} } }]);
  await d.prepare("INSERT INTO employees (id, name, pin, created_at) VALUES (1, 'Luis', '1234', '2026-01-01')").run();
  await d.prepare("INSERT INTO employee_rates (employee_id, starts, cents, set_at, set_by) VALUES (1, '', 2000, '2026-01-01', 'Ana')").run();
  await d.prepare("INSERT INTO shifts (employee_id, date, in_at, out_at, source, created_at) VALUES (1, '2026-12-12', '2026-12-13T00:00:00.000Z', '2026-12-13T05:00:00.000Z', 'clock', '2026-12-13')").run();
  assert.equal((await call(e, "/kitchen/insights", "246810")).status, 403);
  const { body } = await call(e, "/kitchen/insights", "975310");
  assert.equal(body.sample, false);
  assert.deepEqual(body.days, [{ date: "2026-12-12", store: 2000, online: 0, catering: 0, checks: 40, tips: 300, hours: { 18: 2000 }, labor: 100, minutes: 300 }]);
});

dbTest("the sandbox's sales are made up, say so, stay the same, and are never saved", async () => {
  const e = env({ SAMPLE_SALES: "on" });
  const { body } = await call(e, "/kitchen/insights", "975310");
  assert.equal(body.sample, true);
  assert.ok(body.days.length > 180);
  assert.ok(body.days.every((x) => openOn(x.date)));
  const sat = body.days.find((x) => x.date === "2026-12-12");
  const report = (await call(e, "/kitchen/sales?from=2026-12-12&to=2026-12-12", "975310")).body;
  assert.equal(report.sample, true);
  assert.equal(report.now.sales, sat.store, "every screen has the same numbers");
  assert.ok(report.dishes.length > 10);
  assert.equal((await (await database(e)).prepare("SELECT COUNT(*) AS n FROM clover_days").first()).n, 0);
  const early = sampleDays(TODAY, TODAY, new Date("2026-12-17T00:00:00Z")).get(TODAY).data;
  assert.equal(early.sales, 0, "nothing before opening");
});

test("only the sandbox has made-up sales", () => {
  const toml = fs.readFileSync(new URL("../../../worker/wrangler.toml", import.meta.url), "utf8");
  const [live, sandbox] = toml.split("[env.staging");
  assert.ok(!live.includes("SAMPLE_SALES"));
  assert.match(toml.slice(toml.indexOf("[env.staging")), /^SAMPLE_SALES = "on"$/m);
  assert.ok(sandbox !== undefined);
});
