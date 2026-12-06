/*
 * The kitchen app's Catering tab (catering orders and event inquiries saved
 * from the website), its History tab (past pickup orders with daily totals),
 * and the flags on orders whose emails didn't go out.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { PERFETTO as DATA } from "../../src/lib/menu-data.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });

let sent = [], failTo = null; // failTo: an address whose email "fails"
globalThis.fetch = async (_url, opts) => {
  const m = JSON.parse(opts.body);
  if (failTo && m.to.includes(failTo)) return new Response("nope", { status: 500 });
  sent.push(m);
  return new Response('{"id":"x"}', { status: 200 });
};

const ORIGIN = "https://perfettotehachapi.com";
let env;
beforeEach(() => {
  sent = []; failTo = null;
  env = {
    DB: hasSqlite ? fakeD1() : null, KITCHEN_PIN: "246810", RESEND_API_KEY: "re_test",
    CATERING_TO_EMAIL: "owners@example.com", CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
    ALLOWED_ORIGINS: ORIGIN, PICKUP_MODE: "test", TEST_NOW: "2026-12-01T23:00:00Z",
  };
});
let ipN = 0;
const call = async (method, path, body, token) => {
  const headers = { Origin: ORIGIN, "Content-Type": "application/json", "CF-Connecting-IP": `10.0.0.${++ipN % 250}` };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return [r.status, await r.json()];
};
const login = async () => (await call("POST", "/kitchen/login", { pin: "246810", name: "Mom" }))[1].token;
const state = async (token) => (await call("GET", "/kitchen/state", null, token))[1];
// A priced catering order (catering prices on); with them off it's a request with no total (catering-request.test.mjs)
DATA.cateringPrices = true;
const catering = (extra = {}) => ({ eventType: "Holiday party", date: "2026-12-19", guests: "20", fulfillment: "pickup", name: "Sam Reyes", phone: "661-555-0101", email: "sam@example.com", trays: [{ id: "t-tuscan", size: "half", qty: 1 }], extras: [], notes: "Office party", website: "", ...extra });
const event = (extra = {}) => ({ kind: "event", eventType: "Rehearsal dinner", date: "2027-01-16", guests: 40, timeOfDay: "Evening", name: "Ana Cruz", phone: "661-555-0102", email: "ana@example.com", notes: "Long table", website: "", ...extra });
const pickup = (extra = {}) => ({ items: [{ id: "caesar-salad", qty: 1 }], pickupTime: "asap", name: "Maria Lopez", phone: "(661) 555-0100", email: "maria@example.com", tip: { kind: "none" }, website: "", ...extra });

test("catering requests and event inquiries show in the kitchen app, and their status can be changed", async () => {
  assert.equal((await call("POST", "/", catering()))[0], 200);
  assert.equal((await call("POST", "/", event()))[0], 200);
  const token = await login();
  let st = await state(token);
  assert.equal(st.requests.length, 2);
  const [c, e] = st.requests; // by event date
  assert.equal(c.kind, "catering");
  assert.equal(c.title, "Holiday party");
  assert.equal(c.event_date, "2026-12-19");
  assert.equal(c.guests, 20);
  assert.match(c.quote, /^Q-\d{8}-[A-Z2-9]{4}$/);
  assert.ok(c.total > 0);
  assert.ok(c.details.lines.some((l) => /Tuscan/.test(l.label)), "the trays, as in the email");
  assert.ok(c.details.rows.some(([k]) => k === "Pickup / delivery"));
  assert.equal(c.notes, "Office party");
  assert.equal(c.status, "new");
  assert.equal(c.emailed, true);
  assert.equal(e.kind, "event");
  assert.equal(e.total, null);
  assert.ok(e.details.rows.some(([k, v]) => k === "Time of day" && v === "Evening"));

  let [code] = await call("POST", "/kitchen/action", { action: "request.status", id: c.id, status: "confirmed" }, token);
  assert.equal(code, 200);
  [code, st] = await call("POST", "/kitchen/action", { action: "request.status", id: e.id, status: "declined" }, token);
  assert.equal(st.requests.find((r) => r.id === c.id).status, "confirmed");
  assert.equal(st.requests.find((r) => r.id === e.id).status, "declined", "a finished one stays a while");
  assert.match(st.log[0].action, /Marked the event inquiry from Ana Cruz \(Sat, Jan 16\) declined/);
  assert.equal((await call("POST", "/kitchen/action", { action: "request.status", id: c.id, status: "lost" }, token))[0], 400);
  assert.equal((await call("POST", "/kitchen/action", { action: "request.status", id: 999, status: "paid" }, token))[0], 400);
  assert.equal(sent.length, 4, "changing a status emails no one");
});

test("a request whose email to the restaurant failed is still saved, flagged, and the customer is asked to call", async () => {
  failTo = "owners@example.com";
  const [code, body] = await call("POST", "/", catering());
  assert.equal(code, 502);
  assert.match(body.error, /Could not send/);
  const st = await state(await login());
  assert.equal(st.requests.length, 1);
  assert.equal(st.requests[0].emailed, false);
  assert.equal(st.requests[0].confirmation_sent, false);
});

test("pickup orders note whether their emails went out", async () => {
  await call("POST", "/pickup", pickup());
  failTo = "maria@example.com";
  await call("POST", "/pickup", pickup());
  failTo = "owners@example.com";
  await call("POST", "/pickup", pickup());
  const st = await state(await login());
  assert.deepEqual(st.orders.map((o) => [o.number, o.emailed, o.confirmation_sent]), [
    ["P-1001", true, true],
    ["P-1002", true, false],
    ["P-1003", false, true],
  ]);
});

test("history: orders by pickup date with daily totals; cancelled ones listed but not counted; search", async () => {
  const token = await login();
  const day = async (iso, n, extra = {}) => {
    env.TEST_NOW = iso;
    for (let i = 0; i < n; i++) await call("POST", "/pickup", pickup(extra));
  };
  await day("2026-11-24T23:00:00Z", 2); // Tue Nov 24
  await day("2026-11-27T23:00:00Z", 1, { name: "Tom Baker", phone: "661-555-0177", email: "tom@example.com", items: [{ id: "chicken-marsala", qty: 2, side: "Soup", addOns: ["chicken"] }] });
  await day("2026-12-01T23:00:00Z", 3); // Tue Dec 1
  const [, st] = await call("POST", "/kitchen/action", { action: "order.status", id: 6, status: "cancelled" }, token);
  assert.equal(st.orders.find((o) => o.id === 6).status, "cancelled");

  let [code, h] = await call("GET", "/kitchen/history?from=2026-11-20&to=2026-12-01", null, token);
  assert.equal(code, 200);
  assert.equal(h.orders.length, 6);
  assert.deepEqual(h.orders.map((o) => o.number), ["P-1006", "P-1005", "P-1004", "P-1003", "P-1002", "P-1001"], "newest first");
  assert.deepEqual(h.days.map((d) => [d.date, d.orders]), [["2026-12-01", 2], ["2026-11-27", 1], ["2026-11-24", 2]]);
  assert.equal(h.totals.orders, 5);
  assert.equal(h.totals.cancelled, 1);
  assert.equal(h.totals.test, 5);
  // $14 salad + 8.25% = $15.16 each; Tom: 2 x ($27 + $6) = $66 + $5.45 = $71.45
  assert.equal(h.totals.subtotal, 14 * 4 + 66);
  assert.equal(h.totals.total, Math.round((15.16 * 4 + 71.45) * 100) / 100);
  assert.equal(h.days[1].total, 71.45);
  assert.deepEqual(h.dishes[0], { name: "Caesar Salad", qty: 4, amount: 56 });
  assert.deepEqual(h.dishes[1], { name: "Chicken Marsala", qty: 2, amount: 66 });
  assert.ok(h.orders[0].ticket.length > 5, "each with its ticket");

  [, h] = await call("GET", "/kitchen/history?from=2026-11-20&to=2026-12-01&q=tom", null, token);
  assert.deepEqual(h.orders.map((o) => o.name), ["Tom Baker"]);
  [, h] = await call("GET", "/kitchen/history?from=2026-11-20&to=2026-12-01&q=5550177", null, token);
  assert.equal(h.orders.length, 1, "phone digits, however it was typed");
  [, h] = await call("GET", "/kitchen/history?from=2026-11-20&to=2026-12-01&q=P-1002", null, token);
  assert.deepEqual(h.orders.map((o) => o.number), ["P-1002"]);
  [, h] = await call("GET", "/kitchen/history?from=2026-12-01&to=2026-11-20", null, token);
  assert.equal(h.orders.length, 6, "dates the wrong way round are swapped");

  // Default: the last 7 days
  [, h] = await call("GET", "/kitchen/history", null, token);
  assert.equal(h.from, "2026-11-25");
  assert.equal(h.to, "2026-12-01");
  assert.equal(h.orders.length, 4);

  assert.equal((await call("GET", "/kitchen/history?from=2024-01-01&to=2026-12-01", null, token))[0], 400, "up to a year at a time");
  assert.equal((await call("GET", "/kitchen/history?from=2026-02-30&to=2026-12-01", null, token))[0], 400);
  assert.equal((await call("GET", "/kitchen/history"))[0], 401);
});
