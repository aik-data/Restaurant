/*
 * Online pickup orders and the Perfetto Kitchen app's backend, against a real
 * (in-memory) database. "Now" is fixed at Tuesday, December 1, 2026, 3 PM in
 * Tehachapi (TEST_NOW), and emails are recorded instead of sent.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

// Skipped (not failed) where Node is too old for its built-in SQLite
const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });

let sent = [];
globalThis.fetch = async (_url, opts) => {
  sent.push(JSON.parse(opts.body));
  return new Response('{"id":"x"}', { status: 200 });
};

const ORIGIN = "https://perfettotehachapi.com";
let env;
beforeEach(() => {
  sent = [];
  env = {
    DB: hasSqlite ? fakeD1() : null,
    KITCHEN_PIN: "246810",
    RESEND_API_KEY: "re_test",
    CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
    PICKUP_FROM_EMAIL: "Perfetto Pickup Orders <pickup@example.com>",
    ALLOWED_ORIGINS: ORIGIN,
    PICKUP_MODE: "test",
    TEST_NOW: "2026-12-01T23:00:00Z", // 3 PM in Tehachapi
  };
});

const call = async (method, path, body, token, ip = "1.2.3.4") => {
  const headers = { Origin: ORIGIN, "Content-Type": "application/json", "CF-Connecting-IP": ip };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return [r.status, await r.json()];
};
const status = async () => (await call("GET", "/status"))[1];
const login = async () => (await call("POST", "/kitchen/login", { pin: "246810", name: "Mom" }))[1].token;
const act = async (token, body) => call("POST", "/kitchen/action", body, token);
const order = (extra = {}) => ({
  items: [{ id: "bolognese-lasagna", qty: 2 }, { id: "caesar-salad", qty: 1 }],
  pickupTime: "17:15", name: "Maria Lopez", phone: "(661) 555-0100", email: "maria@example.com",
  notes: "No croutons", tip: { kind: "percent", value: 18 }, website: "", ...extra,
});

test("status starts from the defaults, with menu-data's home page notice", async () => {
  const s = await status();
  assert.equal(s.date, "2026-12-01");
  assert.deepEqual(s.soldOut, []);
  assert.equal(s.paused, false);
  assert.equal(s.pickupMode, "test");
  assert.equal(s.notice.text, "Now booking holiday parties and catering");
});

test("a pickup order is checked, saved, emailed, and shows in the kitchen app", async () => {
  const [code, body] = await call("POST", "/pickup", order());
  assert.equal(code, 200, JSON.stringify(body));
  assert.equal(body.number, "P-1001");
  assert.equal(body.pickupLabel, "5:15 PM");
  assert.equal(body.total, 83.33); // 66 + 5.45 tax + 11.88 tip
  assert.ok(body.ticket.some((l) => l.includes("P-1001")) && body.ticket.some((l) => l.includes("TEST")));
  assert.equal(sent.length, 2);
  assert.match(sent[0].subject, /^TEST Pickup order P-1001: 5:15 PM today, \$83\.33$/);
  assert.equal(sent[0].from, "Perfetto Pickup Orders <pickup@example.com>", "pickup emails have their own sender");
  assert.equal(sent[0].reply_to, "maria@example.com");
  assert.equal(sent[1].to[0], "maria@example.com");
  assert.match(sent[1].subject, /pickup order P-1001: ready at 5:15 PM/);
  assert.doesNotMatch(sent[1].html, /email you when/, "no promise of a ready email");

  const token = await login();
  const [, st] = await call("GET", "/kitchen/state", null, token);
  assert.equal(st.orders.length, 1);
  assert.equal(st.orders[0].number, "P-1001");
  assert.equal(st.orders[0].items[0].name, "Bolognese Lasagna");
  assert.deepEqual((await status()).counts, { "17:15": 1 });
});

test("pickup orders are refused for bad times, unknown dishes and missing details", async () => {
  assert.match((await call("POST", "/pickup", order({ pickupTime: "15:00" })))[1].error, /isn't available/);
  assert.match((await call("POST", "/pickup", order({ items: [{ id: "house-wine", qty: 1 }] })))[1].error, /isn't on tonight's menu/);
  assert.match((await call("POST", "/pickup", order({ items: [] })))[1].error, /at least one dish/);
  assert.match((await call("POST", "/pickup", order({ email: "nope" })))[1].error, /email/);
  const [code] = await call("POST", "/pickup", order({ website: "spam" }));
  assert.equal(code, 200);
  assert.equal(sent.length, 0, "spam trap: nothing sent");
});

test("kitchen sign-in: wrong PINs are counted and locked out; passes are checked", async () => {
  assert.equal((await call("POST", "/kitchen/login", { pin: "000000", name: "X" }))[0], 401);
  assert.equal((await call("POST", "/kitchen/login", { pin: "246810", name: "" }))[0], 400);
  for (let i = 0; i < 7; i++) await call("POST", "/kitchen/login", { pin: "1", name: "X" }, null, "9.9.9.9");
  assert.equal((await call("POST", "/kitchen/login", { pin: "2", name: "X" }, null, "9.9.9.9"))[0], 401, "the 8th wrong try");
  assert.equal((await call("POST", "/kitchen/login", { pin: "246810", name: "X" }, null, "9.9.9.9"))[0], 429, "locked out");
  const token = await login();
  assert.equal((await call("GET", "/kitchen/state", null, token))[0], 200);
  assert.equal((await call("GET", "/kitchen/state", null, token.slice(0, -2) + "xx"))[0], 401, "tampered pass");
  assert.equal((await call("GET", "/kitchen/state"))[0], 401, "no pass");
  env.KITCHEN_PIN = "135790";
  assert.equal((await call("GET", "/kitchen/state", null, token))[0], 401, "a new PIN signs phones out");
});

test("sold out, pause and busy mode change what can be ordered; pause and busy reset the next day, sold out stays", async () => {
  const token = await login();
  let [code, st] = await act(token, { action: "soldOut", id: "bolognese-lasagna", value: true });
  assert.equal(code, 200);
  assert.deepEqual(st.live.soldOut, ["bolognese-lasagna"]);
  assert.ok(st.menu.flatMap((s) => s.items).find((i) => i.id === "bolognese-lasagna").soldOut);
  assert.match((await call("POST", "/pickup", order()))[1].error, /sold out/);

  [, st] = await act(token, { action: "busy", minutes: 60 });
  assert.equal(st.slots.asap.time, "16:30", "3 PM + 60 minutes is still before opening");
  [, st] = await act(token, { action: "pause", value: true });
  assert.equal(st.slots.reason, "paused");
  assert.match((await call("POST", "/pickup", order()))[1].error, /paused/);
  assert.match(st.log[0].action, /Paused online orders/);
  assert.equal(st.log[0].who, "Mom");

  env.TEST_NOW = "2026-12-02T23:00:00Z"; // the next afternoon
  const s = await status();
  assert.deepEqual(s.soldOut, ["bolognese-lasagna"], "sold out stays until it's turned back on");
  assert.equal(s.soldOutDaily, false);
  assert.equal(s.paused, false);
  assert.equal(s.busyMinutes, 0);
  [, st] = await act(token, { action: "soldOut", id: "bolognese-lasagna", value: false });
  assert.deepEqual(st.live.soldOut, []);
  assert.match(st.log[0].action, /Put Bolognese Lasagna back on the menu/);
});

test("with \"bring sold-out dishes back each morning\" on, sold out resets the next day", async () => {
  const token = await login();
  await act(token, { action: "soldOut", id: "caesar-salad", value: true });
  let [code, st] = await act(token, { action: "soldOutDaily", value: true });
  assert.equal(code, 200);
  assert.equal(st.live.soldOutDaily, true);
  assert.deepEqual(st.live.soldOut, ["caesar-salad"], "switching keeps tonight's list");
  env.TEST_NOW = "2026-12-02T23:00:00Z";
  assert.deepEqual((await status()).soldOut, []);

  // and "put them all back" clears the list at once
  await act(token, { action: "soldOutDaily", value: false });
  await act(token, { action: "soldOut", id: "caesar-salad", value: true });
  await act(token, { action: "soldOut", id: "bolognese-lasagna", value: true });
  [, st] = await act(token, { action: "soldOut.clear" });
  assert.deepEqual(st.live.soldOut, []);
});

test("a new special starts out available, even if yesterday's sold out", async () => {
  const token = await login();
  await act(token, { action: "special", name: "Osso Buco", price: 32 });
  let [, st] = await act(token, { action: "soldOut", id: "special", value: true });
  assert.ok(st.menu[0].items[0].soldOut);
  env.TEST_NOW = "2026-12-02T23:00:00Z";
  [, st] = await act(token, { action: "special", name: "Veal Saltimbocca", price: 30 });
  assert.equal(st.menu[0].items[0].name, "Veal Saltimbocca");
  assert.equal(st.menu[0].items[0].soldOut, false);
});

test("tonight's special, the home page notice, holiday hours, catering blackout and the slot limit", async () => {
  const token = await login();
  let [code, st] = await act(token, { action: "special", name: "Osso Buco", desc: "Braised veal shank", price: 32 });
  assert.equal(code, 200);
  assert.equal(st.menu[0].items[0].name, "Osso Buco");
  assert.equal((await call("POST", "/pickup", order({ items: [{ id: "special", qty: 1 }] })))[0], 200);

  [, st] = await act(token, { action: "notice", text: "Closed Christmas Day", href: "#visit", until: "2026-12-26" });
  assert.deepEqual((await status()).notice, { text: "Closed Christmas Day", href: "#visit", until: "2026-12-26" });
  assert.equal((await act(token, { action: "notice", text: "x", href: "https://evil.example" }))[0], 400, "only the site's own pages");
  await act(token, { action: "notice", clear: true });
  assert.equal((await status()).notice, null);

  [code, st] = await act(token, { action: "closure.add", start: "2026-12-24", type: "hours", open: "16:30", close: "18:00", note: "Christmas Eve" });
  assert.equal(code, 200);
  [, st] = await act(token, { action: "closure.add", start: "2026-12-25", end: "2026-12-26", type: "closed" });
  assert.equal(st.live.closures.length, 2);
  assert.equal((await act(token, { action: "closure.add", start: "2026-11-01", type: "closed" }))[0], 400, "not in the past");
  [, st] = await act(token, { action: "closure.remove", id: st.live.closures[1].id });
  assert.equal(st.live.closures.length, 1);

  await act(token, { action: "blackout.add", date: "2026-12-19" });
  assert.deepEqual((await status()).blackout, ["2026-12-19"]);
  const catering = { eventType: "Holiday party", date: "2026-12-19", guests: "20", fulfillment: "pickup", name: "Sam", phone: "661-555-0101", email: "sam@example.com", trays: [{ id: "t-tuscan", size: "half", qty: 1 }], extras: [], website: "" };
  const [cc, cb] = await call("POST", "/", catering);
  assert.equal(cc, 400);
  assert.match(cb.error, /fully booked for catering on Saturday, December 19/);

  await act(token, { action: "slotLimit", value: 2 });
  assert.equal((await call("POST", "/pickup", order({ pickupTime: "18:00" })))[0], 200);
  assert.equal((await call("POST", "/pickup", order({ pickupTime: "18:00" })))[0], 200);
  assert.match((await call("POST", "/pickup", order({ pickupTime: "18:00" })))[1].error, /isn't available/, "the third order in a full slot");
});

test("Ready and Picked up are statuses for the kitchen; no email goes out", async () => {
  await call("POST", "/pickup", order());
  const token = await login();
  let [, st] = await call("GET", "/kitchen/state", null, token);
  sent = [];
  [, st] = await act(token, { action: "order.status", id: st.orders[0].id, status: "ready" });
  assert.equal(st.orders[0].status, "ready");
  assert.match(st.log[0].action, /^Marked P-1001 ready$/);
  [, st] = await act(token, { action: "order.status", id: st.orders[0].id, status: "picked_up" });
  assert.equal(st.orders[0].status, "picked_up");
  [, st] = await act(token, { action: "order.status", id: st.orders[0].id, status: "ready" });
  assert.match(st.log[0].action, /Marked P-1001 back to ready/);
  assert.equal(sent.length, 0);
});

test("as soon as possible: the time is worked out when the order arrives", async () => {
  env.TEST_NOW = "2026-12-02T01:07:00Z"; // Tuesday 5:07 PM
  const [code, body] = await call("POST", "/pickup", order({ pickupTime: "asap" }));
  assert.equal(code, 200, JSON.stringify(body));
  assert.equal(body.asap, true);
  assert.equal(body.pickupLabel, "5:40 PM");
  assert.ok(body.ticket[1].includes("ASAP ~5:40 PM"));
  assert.match(sent[0].subject, /Pickup order P-1001: ASAP, about 5:40 PM today/);
  assert.match(sent[1].subject, /ready around 5:40 PM/);
  const [, st] = await call("GET", "/kitchen/state", null, await login());
  assert.equal(st.orders[0].asap, true);
  assert.equal(st.orders[0].pickup_time, "17:40");
});

test("without a PIN the kitchen app reports it isn't set up", async () => {
  delete env.KITCHEN_PIN;
  const [code, body] = await call("POST", "/kitchen/login", { pin: "1", name: "x" });
  assert.equal(code, 503);
  assert.match(body.error, /isn't set up yet/);
});
