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
  items: [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }],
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

test("a name with accents stays as typed in the app and the change log", async () => {
  const token = (await call("POST", "/kitchen/login", { pin: "246810", name: "Papà" }))[1].token;
  const [, st] = await act(token, { action: "pause", value: true });
  assert.equal(st.who, "Papà");
  assert.equal(st.log[0].who, "Papà");
});

test("holidays: one entry per day, real dates only", async () => {
  const token = await login();
  assert.equal((await act(token, { action: "closure.add", type: "closed", start: "2026-12-24", end: "2026-12-26", note: "Christmas" }))[0], 200);
  const [code, body] = await act(token, { action: "closure.add", type: "hours", start: "2026-12-25", open: "12:00", close: "15:00" });
  assert.equal(code, 400, "special hours inside a closed stretch would never count");
  assert.match(body.error, /Thu, Dec 24 to Sat, Dec 26 is already on the list as closed\. Remove it first/);
  assert.equal((await act(token, { action: "closure.add", type: "closed", start: "2026-12-20", end: "2026-12-24" }))[0], 400, "overlapping the first day");
  assert.equal((await act(token, { action: "closure.add", type: "closed", start: "2026-12-27" }))[0], 200, "the day after is fine");
  assert.equal((await act(token, { action: "closure.add", type: "closed", start: "2027-02-30" }))[0], 400, "no February 30");
  assert.equal((await act(token, { action: "closure.add", type: "closed", start: "2026-13-45" }))[0], 400);
  assert.equal((await act(token, { action: "blackout.add", date: "2027-02-30" }))[0], 400);
  assert.equal((await act(token, { action: "notice", text: "Hi", href: "", until: "2027-02-30" }))[0], 400);
  assert.equal((await act(token, { action: "blackout.remove", date: "2027-01-05" }))[0], 400, "not on the list");
  assert.equal((await status()).closures.length, 2);
});

test("one connection can place 10 pickup orders an hour; then it's asked to call", async () => {
  for (let i = 0; i < 10; i++) assert.equal((await call("POST", "/pickup", order(), null, "5.5.5.5"))[0], 200, `order ${i + 1}`);
  const [code, body] = await call("POST", "/pickup", order(), null, "5.5.5.5");
  assert.equal(code, 429);
  assert.match(body.error, /call us at \(661\) 822-1711/);
  assert.equal(sent.length, 20, "no emails for the refused order");
  assert.equal((await call("POST", "/pickup", order(), null, "6.6.6.6"))[0], 200, "others can still order");
  // an IPv6 phone counts by its network, whichever address it uses
  for (let i = 0; i < 10; i++) await call("POST", "/pickup", order(), null, `2600:1700:abcd:12::${i + 1}`);
  assert.equal((await call("POST", "/pickup", order(), null, "2600:1700:abcd:0012:ffff::9"))[0], 429);
  // refused orders (bad details) don't count
  for (let i = 0; i < 12; i++) await call("POST", "/pickup", order({ email: "nope" }), null, "7.7.7.7");
  assert.equal((await call("POST", "/pickup", order(), null, "7.7.7.7"))[0], 200);
});

test("one connection can send 6 catering or event requests an hour", async () => {
  const future = new Date(Date.now() + 9 * 864e5).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const ev = { kind: "event", eventType: "Birthday", date: future, guests: 30, name: "Lee", phone: "6615550102", email: "lee@example.com", website: "" };
  for (let i = 0; i < 6; i++) assert.equal((await call("POST", "/", ev, null, "4.4.4.4"))[0], 200, `request ${i + 1}`);
  const [code, body] = await call("POST", "/", ev, null, "4.4.4.4");
  assert.equal(code, 429);
  assert.match(body.error, /call us at \(661\) 822-1711/);
  assert.equal((await call("POST", "/", ev, null, "3.3.3.3"))[0], 200);
});

test("without a PIN the kitchen app reports it isn't set up", async () => {
  delete env.KITCHEN_PIN;
  const [code, body] = await call("POST", "/kitchen/login", { pin: "1", name: "x" });
  assert.equal(code, 503);
  assert.match(body.error, /isn't set up yet/);
});

/* ---------- two PINs: the kitchen view and the owners' ---------- */

const OWNER = "975310";
const signIn = async (pin, extra = {}, ip) => call("POST", "/kitchen/login", { pin, name: "Rosa", ...extra }, null, ip);

test("until the owner PIN is set, the staff PIN opens everything (as before)", async () => {
  const [, p] = await signIn("246810");
  assert.equal(p.role, "owner");
  const [, st] = await call("GET", "/kitchen/state", null, p.token);
  assert.equal(st.ownerPin, false, "the owners' settings say the staff aren't kept out yet");
  assert.match((await act(p.token, { action: "staffPin", pin: "1111" }))[1].error, /Set the owner PIN first/);
});

test("with an owner PIN: the staff PIN opens the kitchen view, the owner PIN everything", async () => {
  env.OWNER_PIN = OWNER;
  const [, k] = await signIn("246810");
  const [, o] = await signIn(OWNER);
  assert.equal(k.role, "kitchen");
  assert.equal(o.role, "owner");
  assert.ok(k.expires - Date.now() > 179 * 864e5, "the kitchen tablet stays signed in");
  // Both PINs set the same: the owner PIN wins
  env.KITCHEN_PIN = OWNER;
  assert.equal((await signIn(OWNER))[1].role, "owner");
  env.KITCHEN_PIN = "246810";
  // A kitchen pass can't be turned into an owner pass by editing it
  const [payload, sig] = k.token.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), r: "owner" })).toString("base64url") + "." + sig;
  assert.equal((await call("GET", "/kitchen/state", null, forged))[0], 401);
});

test("the kitchen view: orders without prices or email, upcoming catering without money, no change log", async () => {
  env.OWNER_PIN = OWNER;
  await call("POST", "/pickup", order());
  await call("POST", "/", { eventType: "Holiday party", date: "2026-12-19", guests: "20", fulfillment: "pickup", name: "Sam Reyes", phone: "661-555-0101", email: "sam@example.com", trays: [{ id: "t-tuscan", size: "half", qty: 1 }], extras: [], website: "" }, null, "5.5.5.5");
  await call("POST", "/", { kind: "event", eventType: "Birthday", date: "2026-12-20", guests: "30", name: "Lee Park", phone: "661-555-0102", email: "lee@example.com", budget: "$2,000", website: "" }, null, "6.6.6.6");
  const [, k] = await signIn("246810");
  const [, st] = await call("GET", "/kitchen/state", null, k.token);
  assert.equal(st.role, "kitchen");
  const o = st.orders[0];
  for (const key of ["subtotal", "tax", "tip", "total", "email"]) assert.ok(!(key in o), `no ${key} on a kitchen order`);
  assert.ok(!("price" in o.items[0]) && !("amount" in o.items[0]));
  assert.equal(o.items[0].side, "Soup");
  assert.ok(o.ticket.includes("PAID ONLINE") || o.ticket.includes("TEST ORDER: NOT CHARGED"));
  assert.ok(!o.ticket.some((l) => /\$|TOTAL|Subtotal|Tip/.test(l)), "no money on the kitchen ticket");
  assert.ok(o.ticket.some((l) => l.includes("Bolognese Lasagna")));
  assert.deepEqual(st.log, []);
  const json = JSON.stringify(st.requests);
  assert.equal(st.requests.length, 2, "the catering order and the event inquiry");
  assert.doesNotMatch(json, /sam@example\.com|"total"|"quote"|"amount"|Budget|\$2,000/, "no money, quotes, budgets or email addresses");
  assert.match(json, /Tuscan/i, "what to make is there");
  // The owners see it all
  const [, o2] = await signIn(OWNER);
  const [, full] = await call("GET", "/kitchen/state", null, o2.token);
  assert.equal(full.orders[0].total, 83.33);
  assert.ok(full.orders[0].ticket.some((l) => l.includes("TOTAL")));
  assert.equal(full.ownerPin, true);
  assert.match(JSON.stringify(full.requests), /Budget/);
  assert.ok(full.log.length > 0);
});

test("kitchen staff can mark ready and picked up, pause, set busy mode and mark sold out tonight; nothing else", async () => {
  env.OWNER_PIN = OWNER;
  await call("POST", "/pickup", order());
  const [, k] = await signIn("246810");
  let [, st] = await call("GET", "/kitchen/state", null, k.token);
  const id = st.orders[0].id;
  assert.equal((await act(k.token, { action: "order.status", id, status: "ready" }))[0], 200);
  assert.equal((await act(k.token, { action: "order.status", id, status: "picked_up" }))[0], 200);
  assert.equal((await act(k.token, { action: "pause", value: true }))[0], 200);
  assert.equal((await act(k.token, { action: "pause", value: false }))[0], 200);
  assert.equal((await act(k.token, { action: "busy", minutes: 45 }))[0], 200);
  let code, body;
  [code, body] = await act(k.token, { action: "order.status", id, status: "cancelled" });
  assert.equal(code, 403);
  assert.match(body.error, /Only the owners can cancel/);
  for (const a of [
    { action: "soldOut", id: "caesar-salad", value: true },
    { action: "soldOut.clear" },
    { action: "special", name: "Osso Buco", price: 32 },
    { action: "notice", text: "Hi", href: "" },
    { action: "closure.add", start: "2026-12-24", type: "closed" },
    { action: "blackout.add", date: "2026-12-24" },
    { action: "slotLimit", value: 2 },
    { action: "staffPin", pin: "1234" },
    { action: "request.status", id: 1, status: "confirmed" },
  ]) {
    [code, body] = await act(k.token, a);
    assert.equal(code, 403, a.action);
    assert.match(body.error, /Only the owners/);
  }
  assert.equal((await call("GET", "/kitchen/history", null, k.token))[0], 403, "no sales");
  // A cancelled order stays cancelled for the kitchen
  const [, o] = await signIn(OWNER);
  await act(o.token, { action: "order.status", id, status: "cancelled" });
  assert.equal((await act(k.token, { action: "order.status", id, status: "ready" }))[0], 403);
  assert.equal((await call("GET", "/kitchen/history", null, o.token))[0], 200);
});

test("sold out tonight: back the next morning; the kitchen can't bring back what the owners took off", async () => {
  env.OWNER_PIN = OWNER;
  const [, k] = await signIn("246810");
  const [, o] = await signIn(OWNER);
  let [code, st] = await act(k.token, { action: "soldOut.tonight", id: "caesar-salad", value: true });
  assert.equal(code, 200);
  assert.deepEqual(st.soldOutTonight, ["caesar-salad"]);
  assert.ok((await status()).soldOut.includes("caesar-salad"));
  // A mistake: the kitchen puts it back
  [, st] = await act(k.token, { action: "soldOut.tonight", id: "caesar-salad", value: false });
  assert.ok(!(await status()).soldOut.includes("caesar-salad"));
  // The owners take a dish off (it stays off: "bring back each morning" is off)
  await act(o.token, { action: "soldOut", id: "bolognese-lasagna", value: true });
  [code, st] = await act(k.token, { action: "soldOut.tonight", id: "bolognese-lasagna", value: false });
  assert.equal(code, 400);
  assert.match(st.error, /only they can put it back/);
  // Tonight's comes back tomorrow; the owners' stays
  await act(k.token, { action: "soldOut.tonight", id: "caesar-salad", value: true });
  env.TEST_NOW = "2026-12-02T18:00:00Z";
  assert.deepEqual((await status()).soldOut, ["bolognese-lasagna"]);
  // The owners putting a dish back clears the kitchen's mark too
  env.TEST_NOW = "2026-12-01T23:00:00Z";
  await act(o.token, { action: "soldOut", id: "caesar-salad", value: false });
  assert.ok(!(await status()).soldOut.includes("caesar-salad"));
});

test("unlocking the owner view on the kitchen tablet: owner PIN only, for an hour", async () => {
  env.OWNER_PIN = OWNER;
  let [code, body] = await signIn("246810", { unlock: true });
  assert.equal(code, 401);
  assert.match(body.error, /isn't the owner PIN/);
  [code, body] = await signIn(OWNER, { unlock: true });
  assert.equal(code, 200);
  assert.equal(body.role, "owner");
  assert.ok(body.expires - Date.now() <= 60 * 60_000 && body.expires - Date.now() > 59 * 60_000);
  const [, st] = await call("GET", "/kitchen/state", null, body.token);
  assert.match(st.log.find((l) => /Unlocked/.test(l.action)).action, /Unlocked the owner settings/);
});

test("the owners change the staff PIN: the old one stops working and kitchen devices sign in again", async () => {
  env.OWNER_PIN = OWNER;
  const [, k] = await signIn("246810");
  const [, o] = await signIn(OWNER);
  assert.match((await act(o.token, { action: "staffPin", pin: "12" }))[1].error, /4 to 8 numbers/);
  assert.match((await act(o.token, { action: "staffPin", pin: OWNER }))[1].error, /different from the owner PIN/);
  const [code, st] = await act(o.token, { action: "staffPin", pin: "4321" });
  assert.equal(code, 200);
  assert.equal(st.staffPinChanged, true);
  assert.match(st.log[0].action, /Changed the staff PIN/);
  assert.equal((await call("GET", "/kitchen/state", null, k.token))[0], 401, "kitchen devices signed out");
  assert.equal((await call("GET", "/kitchen/state", null, o.token))[0], 200, "the owners stay signed in");
  assert.equal((await signIn("246810"))[0], 401, "the old staff PIN");
  assert.equal((await signIn("4321"))[1].role, "kitchen");
});
