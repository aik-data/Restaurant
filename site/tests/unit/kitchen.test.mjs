/*
 * Online pickup orders and the Perfetto Kitchen app's backend, against a real
 * (in-memory) database. "Now" is fixed at Tuesday, December 1, 2026, 3 PM in
 * Tehachapi (TEST_NOW), and emails are recorded instead of sent.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { PERFETTO as DATA } from "../../src/lib/menu-data.js";
import { saveCloverItems } from "../../../worker/src/store.js";
import { CHANGE_KINDS, changeKind } from "../../src/lib/changes.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";
import { CLOVER_PRICES } from "../clover-prices.mjs";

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
// Tonight's special is priced by its item in Clover
const cloverItem = (id, name, cents, priceType = "FIXED") => ({ ref: "item:" + id, kind: "item", name, altName: "", price: cents, priceType, hidden: false, category: "Specials", group: "" });
const specials = () => saveCloverItems(env, [cloverItem("OSSO", "Osso Buco", 3200), cloverItem("SALT", "Veal Saltimbocca", 3000), cloverItem("MKT", "Market Fish", 0, "VARIABLE")]);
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

test("the sandbox takes pickup orders at any hour (PICKUP_ANY_TIME); never on the live site", async () => {
  env.TEST_NOW = "2026-12-06T14:00:00Z"; // Sunday 6 AM: closed
  assert.equal((await status()).anyTime, false);
  assert.match((await call("POST", "/pickup", order({ pickupTime: "asap" })))[1].error, /closed/i);
  env.PICKUP_ANY_TIME = "on";
  assert.equal((await status()).anyTime, true);
  const [code, body] = await call("POST", "/pickup", order({ pickupTime: "asap" }));
  assert.equal(code, 200, JSON.stringify(body));
  assert.equal(body.pickupLabel, "6:30 AM");
  env.PICKUP_MODE = "live";
  assert.equal((await status()).anyTime, false, "never with real payments");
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

test("sold out tonight, pause and busy mode change what can be ordered, and all reset the next day", async () => {
  const token = await login();
  let [code, st] = await act(token, { action: "stock", id: "bolognese-lasagna", stock: "tonight" });
  assert.equal(code, 200);
  assert.equal(st.done, "Marked Bolognese Lasagna sold out for tonight");
  assert.deepEqual(st.live.soldOut, ["bolognese-lasagna"]);
  assert.ok(st.menu.flatMap((s) => s.items).find((i) => i.id === "bolognese-lasagna").soldOut);
  assert.equal(st.stock.flatMap((s) => s.items).find((i) => i.id === "bolognese-lasagna").stock, "tonight");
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
  assert.deepEqual(s.soldOut, [], "sold out tonight is back the next day");
  assert.deepEqual(s.outOfStock, []);
  assert.equal(s.paused, false);
  assert.equal(s.busyMinutes, 0);
});

test("a new special starts out available, even if yesterday's sold out", async () => {
  const token = await login();
  await specials();
  let [, st] = await act(token, { action: "special", name: "Osso Buco", ref: "item:OSSO" });
  const id = st.menu[0].items[0].id;
  assert.match(id, /^special-/, "each special has its own id");
  [, st] = await act(token, { action: "soldOut.tonight", id, value: true });
  assert.ok(st.menu[0].items[0].soldOut);
  assert.equal((await act(token, { action: "stock", id, stock: "out" }))[0], 400, "the special can only be sold out tonight");
  env.TEST_NOW = "2026-12-02T23:00:00Z";
  [, st] = await act(token, { action: "special", name: "Veal Saltimbocca", ref: "item:SALT" });
  assert.equal(st.menu[0].items[0].name, "Veal Saltimbocca");
  assert.equal(st.menu[0].items[0].soldOut, false);
});

test("tonight's special, the home page notice, holiday hours, catering blackout and the slot limit", async () => {
  const token = await login();
  await specials();
  // Its price comes from Clover: an item with a set price has to be chosen
  let [code, st] = await act(token, { action: "special", name: "Osso Buco", price: 32 });
  assert.equal(code, 400);
  assert.match(st.error, /item in Clover/);
  [code, st] = await act(token, { action: "special", name: "Market Fish", ref: "item:MKT" });
  assert.equal(code, 400);
  assert.match(st.error, /no set price in Clover/);
  // Like an entrée: a house salad or soup, and add-ons
  [code, st] = await act(token, { action: "special", name: "Osso Buco", desc: "Braised veal shank", ref: "item:OSSO", sides: true, addOns: ["chicken", "nope"] });
  assert.equal(code, 200);
  assert.equal(st.live.specials[0].ref, "item:OSSO", "the kitchen app sees which Clover item it is");
  const sp = st.menu[0].items[0];
  assert.deepEqual([sp.name, sp.price, sp.sides, sp.sidePrices, sp.addOns], ["Osso Buco", 32, ["House salad", "Caesar salad", "Soup"], { "Caesar salad": 4 }, [{ id: "chicken", name: "Chicken", price: 6 }]]);
  assert.equal(sp.dressingWith, "House salad", "the house salad comes with a choice of dressing, as an entrée's does");
  assert.deepEqual((await status()).specials, [{ id: sp.id, name: "Osso Buco", desc: "Braised veal shank", price: 32, sides: true, addOns: ["chicken"] }]);
  assert.equal((await call("POST", "/pickup", order({ items: [{ id: sp.id, qty: 1 }] })))[0], 400, "a side has to be chosen");
  const [nc, nb] = await call("POST", "/pickup", order({ items: [{ id: sp.id, qty: 1, side: "House salad", addOns: ["chicken"] }] }));
  assert.equal(nc, 400, "the salad's dressing has to be chosen");
  assert.equal(nb.error, "Please choose a dressing for the house salad with Osso Buco.");
  const [oc, ob] = await call("POST", "/pickup", order({ items: [{ id: sp.id, qty: 1, side: "House salad", dressing: "Ranch", addOns: ["chicken"] }] }));
  assert.equal(oc, 200, JSON.stringify(ob));
  assert.equal(ob.subtotal, 38, "32 + 6");
  assert.ok(ob.ticket.includes("   Side: House salad") && ob.ticket.includes("   Dressing: Ranch") && ob.ticket.includes("   + Chicken"), "the ticket says what comes with it");
  const [uc, ub] = await call("POST", "/pickup", order({ items: [{ id: sp.id, qty: 1, side: "Caesar salad" }] }));
  assert.equal(uc, 200, JSON.stringify(ub));
  assert.equal(ub.subtotal, 36, "32 + the $4 Caesar salad upgrade");
  assert.ok(ub.ticket.includes("   Side: Caesar salad (upgrade)"));
  // A new price in Clover is the special's price
  await saveCloverItems(env, [cloverItem("OSSO", "Osso Buco", 3400), cloverItem("SALT", "Veal Saltimbocca", 3000), cloverItem("MKT", "Market Fish", 0, "VARIABLE")]);
  assert.equal((await status()).specials[0].price, 34);
  // On its own: no side to choose, no add-ons
  [, st] = await act(token, { action: "special", name: "Osso Buco", ref: "item:OSSO" });
  assert.deepEqual([st.menu[0].items[0].sides, st.menu[0].items[0].addOns], [undefined, undefined]);
  // One saved before specials came from Clover has no price, so it isn't on the pickup page
  await env.DB.prepare("UPDATE settings SET value = ?1 WHERE key = 'special'").bind(JSON.stringify({ date: "2026-12-01", name: "Old Special", desc: "", price: 30 })).run();
  assert.equal((await status()).specials[0].price, null);
  assert.ok(!(await act(token, { action: "pause", value: false }))[1].menu.some((x) => x.id === "special"));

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

test("online pickup hours: the owners set the days, the first pickup and the last order; the website and the order form follow", async () => {
  env.OWNER_PIN = OWNER;
  const [, o] = await signIn(OWNER);
  const [, k] = await signIn("246810");
  let [, st] = await call("GET", "/kitchen/state", null, o.token);
  assert.deepEqual(st.pickup.hours, { days: [2, 3, 4, 5, 6], start: "16:30", until: "19:30" }, "orders until 7:30 to start with");
  assert.equal(st.slots.slots.at(-1).time, "20:00");
  assert.equal((await status()).pickupHours, null);

  // The kitchen view can't change them
  assert.equal((await act(k.token, { action: "pickupHours", days: [2], start: "16:30", until: "19:00" }))[0], 403);
  // Nonsense is refused: no days, a closed day only, orders stopping before there's time for the first pickup
  assert.match((await act(o.token, { action: "pickupHours", days: [], start: "16:30", until: "19:30" }))[1].error, /at least one day/);
  assert.match((await act(o.token, { action: "pickupHours", days: [0, 1], start: "16:30", until: "19:30" }))[1].error, /at least one day/);
  assert.match((await act(o.token, { action: "pickupHours", days: [2], start: "17:00", until: "16:00" }))[1].error, /until at least 4:30 PM/);
  assert.match((await act(o.token, { action: "pickupHours", days: [2], start: "4:30", until: "19:30" }))[1].error, /first pickup time/);

  // Wednesday to Saturday, pickup from 5:00, orders until 7:00 (a Monday in the list is dropped: the restaurant's closed)
  const [code, after] = await act(o.token, { action: "pickupHours", days: [1, 3, 4, 5, 6], start: "17:00", until: "19:00" });
  assert.equal(code, 200, JSON.stringify(after));
  assert.equal(after.done, "Set online pickup hours: Wednesday – Saturday, pickup from 5:00 PM, orders until 7:00 PM (last pickups 7:30 PM)");
  assert.deepEqual(after.pickup.hours, { days: [3, 4, 5, 6], start: "17:00", until: "19:00" });
  assert.deepEqual((await status()).pickupHours, { days: [3, 4, 5, 6], start: "17:00", until: "19:00" });
  // It's Tuesday: no online orders today
  assert.equal(after.slots.reason, "closed");
  const [refused, why] = await call("POST", "/pickup", order());
  assert.equal(refused, 400);
  assert.match(why.error, /no online ordering today/i);
  // Wednesday afternoon: pickups from 5:00 to 7:30
  env.TEST_NOW = "2026-12-02T23:00:00Z";
  [, st] = await call("GET", "/kitchen/state", null, o.token);
  assert.deepEqual([st.slots.asap.time, st.slots.slots.at(-1).time], ["17:00", "19:30"]);
  assert.equal((await call("POST", "/pickup", order({ pickupTime: "17:30" })))[0], 200);
  assert.equal((await call("POST", "/pickup", order({ pickupTime: "20:00", email: "tom@example.com" })))[0], 400, "after the last pickup");
});

test("the kitchen view: orders without prices or email, upcoming catering without money, no change log", async () => {
  env.OWNER_PIN = OWNER;
  await call("POST", "/pickup", order());
  // A priced catering order (catering prices on), to check the kitchen sees what to make but no money
  DATA.cateringPrices = true;
  try {
    await call("POST", "/", { eventType: "Holiday party", date: "2026-12-19", guests: "20", fulfillment: "pickup", name: "Sam Reyes", phone: "661-555-0101", email: "sam@example.com", trays: [{ id: "t-tuscan", size: "half", qty: 1 }], extras: [], website: "" }, null, "5.5.5.5");
  } finally {
    DATA.cateringPrices = false;
  }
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

test("catering from a phone call: the owners add a job, change it (the kitchen sees the new date and guests), and nobody is emailed", async () => {
  env.OWNER_PIN = OWNER;
  const [, o] = await signIn(OWNER), [, k] = await signIn("246810");
  const job = { action: "request.add", kind: "catering", date: "2026-12-19", time: "17:30", guests: 24, title: "Office lunch", name: "Pat Hill", phone: "661-555-0133", email: "", total: "640", notes: "Two trays of lasagna" };
  let [code, st] = await act(o.token, job);
  assert.equal(code, 200);
  assert.equal(st.done, "Added catering for Pat Hill: Sat, Dec 19 at 5:30 PM, 24 guests");
  const pat = st.requests.find((r) => r.name === "Pat Hill");
  assert.deepEqual([pat.status, pat.total, pat.details.by, pat.details.priced, pat.emailed, pat.confirmation_sent], ["confirmed", 640, "Rosa", true, true, true]);
  // Not sure yet: it waits with the new ones. A private event, with no price
  [, st] = await act(o.token, { action: "request.add", kind: "event", status: "new", date: "2027-01-16", guests: "40", name: "Ana Cruz", email: "ANA@example.com" });
  const ana = st.requests.find((r) => r.name === "Ana Cruz");
  assert.deepEqual([ana.status, ana.title, ana.total, ana.email, ana.details.time], ["new", "Private event", null, "ana@example.com", ""]);

  // What it needs
  for (const [bad, words] of [
    [{ date: "" }, /Choose the date/], [{ date: "2026-11-30" }, /passed/], [{ date: "2029-01-01" }, /two years/], [{ time: "noon" }, /time/], [{ guests: "a few" }, /how many guests/], [{ guests: 0 }, /how many guests/],
    [{ name: " " }, /name/], [{ phone: "" }, /reach them/], [{ phone: "12" }, /too short/], [{ email: "pat" }, /email address/], [{ total: "lots" }, /price/], [{ total: "-5" }, /price/],
  ]) {
    [code, st] = await act(o.token, { ...job, ...bad });
    assert.equal(code, 400, JSON.stringify(bad));
    assert.match(st.error, words);
  }

  // One from the website, moved a day with more guests at an agreed price: the lines they sent say so too
  await call("POST", "/", { eventType: "Holiday party", date: "2026-12-19", time: "17:00", guests: "20", fulfillment: "pickup", name: "Sam Reyes", phone: "661-555-0101", email: "sam@example.com", dishes: ["Tuscan Pasta"], website: "" }, null, "5.5.5.5");
  const mail = sent.length;
  assert.ok(sent.every((m) => /Sam Reyes|request/i.test(m.subject)), "only the website's request is emailed");
  [, st] = await call("GET", "/kitchen/state", null, o.token);
  const sam = st.requests.find((r) => r.name === "Sam Reyes");
  assert.equal(sam.details.time, "17:00");
  const edit = { action: "request.edit", id: sam.id, date: "2026-12-20", time: "18:00", guests: 30, title: sam.title, name: sam.name, phone: sam.phone, email: sam.email, total: "720.50", notes: "" };
  [, st] = await act(o.token, edit);
  assert.equal(st.done, "Changed Sam Reyes's catering (Sat, Dec 19): now Sun, Dec 20, 6:00 PM, 30 guests, $720.50");
  const [, kitchen] = await call("GET", "/kitchen/state", null, k.token);
  const seen = kitchen.requests.find((r) => r.name === "Sam Reyes");
  assert.deepEqual([seen.event_date, seen.guests, seen.details.time], ["2026-12-20", 30, "18:00"]);
  const rows = Object.fromEntries(seen.details.rows);
  assert.deepEqual([rows.Date, rows.Guests, rows["Dishes they'd like"]], ["Sunday, December 20, 2026 at 6:00 PM", "30", "Tuscan Pasta"]);
  assert.doesNotMatch(JSON.stringify(kitchen.requests), /720|640|total|priced/, "the kitchen sees no prices");
  assert.match((await act(o.token, edit))[1].done, /Nothing to change/);
  assert.equal((await act(o.token, { ...edit, id: 99 }))[0], 400);
  // Its own past date can stay, so the price or notes of one that's over can still be fixed
  env.TEST_NOW = "2026-12-22T20:00:00Z";
  assert.equal((await act(o.token, { ...edit, total: "750" }))[0], 200);
  assert.equal((await act(o.token, { ...edit, date: "2026-12-21" }))[0], 400);
  assert.equal(sent.length, mail, "nobody is emailed");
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
    { action: "stock", id: "caesar-salad", stock: "out" },
    { action: "soldOut.clear" },
    { action: "special", name: "Osso Buco", price: 32 },
    { action: "special.pick", id: "d-pasta-perfetto" },
    { action: "special.keep", name: "Osso Buco", ref: "item:OSSO" },
    { action: "special.forget", id: "d-pasta-perfetto" },
    { action: "special.until", id: "d-pasta-perfetto", until: "2026-12-04" },
    { action: "notice", text: "Hi", href: "" },
    { action: "closure.add", start: "2026-12-24", type: "closed" },
    { action: "blackout.add", date: "2026-12-24" },
    { action: "slotLimit", value: 2 },
    { action: "staffPin", pin: "1234" },
    { action: "print.save", name: "Dining room", setup: { kind: "menu" } },
    { action: "print.remove", id: "x" },
    { action: "request.status", id: 1, status: "confirmed" },
    { action: "request.add", date: "2026-12-19", guests: 20, name: "Sam", phone: "661-555-0101" },
    { action: "request.edit", id: 1, date: "2026-12-19", guests: 20, name: "Sam", phone: "661-555-0101" },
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

test("print setups: kept for every device by the owners, 20 at most, and only the owners see them", async () => {
  env.OWNER_PIN = OWNER;
  const [, o] = await signIn(OWNER);
  const [, k] = await signIn("246810");
  let [code, st] = await act(o.token, { action: "print.save", name: "  Dining room  ", setup: { kind: "menu", paper: "legal", nonsense: 1 } });
  assert.equal(code, 200);
  assert.equal(st.prints.length, 1);
  assert.equal(st.prints[0].name, "Dining room");
  assert.equal(st.prints[0].setup.paper, "legal");
  assert.equal(st.log[0].action, "Saved the print setup “Dining room”");
  assert.equal(changeKind(st.log[0].action), "menu");
  assert.equal((await call("GET", "/kitchen/state", null, k.token))[1].prints, undefined);
  assert.equal((await act(o.token, { action: "print.save", name: " ", setup: { kind: "menu" } }))[0], 400);
  assert.equal((await act(o.token, { action: "print.save", name: "x", setup: { kind: "pizza" } }))[0], 400);
  for (let i = 1; i < 20; i++) assert.equal((await act(o.token, { action: "print.save", name: `Setup ${i}`, setup: { kind: "sign" } }))[0], 200);
  [code, st] = await act(o.token, { action: "print.save", name: "One more", setup: { kind: "sign" } });
  assert.equal(code, 400);
  assert.match(st.error, /20 print setups/);
  const [, now] = await call("GET", "/kitchen/state", null, o.token);
  [code, st] = await act(o.token, { action: "print.remove", id: now.prints.find((p) => p.name === "Dining room").id });
  assert.equal(st.prints.length, 19);
  assert.equal(st.log[0].action, "Removed the print setup “Dining room”");
});

test("out of stock: off the pickup page and the menu page until it's back; the kitchen can't bring it back", async () => {
  env.OWNER_PIN = OWNER;
  const [, o] = await signIn(OWNER);
  const [, k] = await signIn("246810");
  let [code, st] = await act(o.token, { action: "stock", id: "bolognese-lasagna", stock: "out" });
  assert.equal(code, 200);
  assert.match(st.done, /Marked Bolognese Lasagna out of stock/);
  assert.deepEqual(st.live.outOfStock, ["bolognese-lasagna"]);
  assert.deepEqual(st.live.soldOut, []);
  assert.ok(!st.menu.flatMap((s) => s.items).some((i) => i.id === "bolognese-lasagna"), "not on the pickup menu");
  const row = st.stock.flatMap((s) => s.items).find((i) => i.id === "bolognese-lasagna");
  assert.deepEqual([row.stock, row.menu, row.pickup], ["out", true, true], "still listed in the Menu tab, to put back");
  assert.match((await call("POST", "/pickup", order()))[1].error, /isn't on tonight's menu/);
  // The kitchen can't mark it or put it back
  [code, st] = await act(k.token, { action: "soldOut.tonight", id: "bolognese-lasagna", value: false });
  assert.equal(code, 400);
  assert.match(st.error, /out of stock, so only they can put it back/);
  assert.equal((await act(k.token, { action: "stock", id: "bolognese-lasagna", stock: "in" }))[0], 403);
  // It stays out of stock the next day
  env.TEST_NOW = "2026-12-02T23:00:00Z";
  assert.deepEqual((await status()).outOfStock, ["bolognese-lasagna"]);
  // Sold out tonight and out of stock are one or the other
  [, st] = await act(o.token, { action: "stock", id: "bolognese-lasagna", stock: "tonight" });
  assert.deepEqual([st.live.soldOut, st.live.outOfStock], [["bolognese-lasagna"], []]);
  [, st] = await act(o.token, { action: "stock", id: "bolognese-lasagna", stock: "in" });
  assert.deepEqual([st.live.soldOut, st.live.outOfStock], [[], []]);
  assert.equal(st.done, "Put Bolognese Lasagna back on the menu");
  // A dish only on the menu page (no price online) can be out of stock too; nonsense is refused
  [code, st] = await act(o.token, { action: "stock", id: "tiramisu", stock: "out" });
  assert.equal(code, 200);
  assert.deepEqual(st.live.outOfStock, ["tiramisu"]);
  assert.equal((await act(o.token, { action: "stock", id: "tiramisu", stock: "gone" }))[0], 400);
  assert.equal((await act(o.token, { action: "stock", id: "no-such-dish", stock: "out" }))[0], 400);
  // "Put tonight's back" leaves out of stock alone
  await act(o.token, { action: "stock", id: "caesar-salad", stock: "tonight" });
  [, st] = await act(o.token, { action: "soldOut.clear" });
  assert.deepEqual([st.live.soldOut, st.live.outOfStock], [[], ["tiramisu"]]);
});

test("sold out tonight from the kitchen: back the next morning, and either side can put it back", async () => {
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
  // The owners' "sold out tonight" is the same list, so the kitchen can put it back when more is made
  await act(o.token, { action: "stock", id: "bolognese-lasagna", stock: "tonight" });
  [code, st] = await act(k.token, { action: "soldOut.tonight", id: "bolognese-lasagna", value: false });
  assert.equal(code, 200);
  // Tonight's comes back tomorrow
  await act(k.token, { action: "soldOut.tonight", id: "caesar-salad", value: true });
  env.TEST_NOW = "2026-12-02T18:00:00Z";
  assert.deepEqual((await status()).soldOut, []);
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

test("tonight's soup: the kitchen or the owners pick it from the soups made before, or type a new one; the pickup page shows it, the next day it's gone", async () => {
  env.OWNER_PIN = OWNER;
  const staff = (await signIn("246810"))[1].token;
  let [code, st] = await act(staff, { action: "soup", name: "  Minestrone " });
  assert.equal(code, 200, JSON.stringify(st));
  assert.equal(st.done, "Set tonight's soup: Minestrone");
  assert.deepEqual(st.soups, { list: ["Minestrone"], tonight: "Minestrone" });
  assert.equal((await status()).soup, "Minestrone");
  [, st] = await act(staff, { action: "soup", name: "Italian Wedding" });
  // A repeat is the saved one (as first typed), back at the front of the list
  [, st] = await act(staff, { action: "soup", name: "minestrone" });
  assert.deepEqual(st.soups, { list: ["Minestrone", "Italian Wedding"], tonight: "Minestrone" });
  assert.equal((await act(staff, { action: "soup", name: "   " }))[0], 400);

  // On the order and the kitchen ticket
  const [oc, ob] = await call("POST", "/pickup", order({ items: [{ id: "chicken-marsala", qty: 1, side: "Soup" }] }));
  assert.equal(oc, 200, JSON.stringify(ob));
  assert.ok(ob.ticket.includes("   Side: Soup (Minestrone)"), ob.ticket);

  // Off the list (tonight's stays); taken off tonight (the list stays)
  const owner = (await signIn(OWNER))[1].token;
  [, st] = await act(owner, { action: "soup.remove", name: "Italian Wedding" });
  assert.deepEqual(st.soups, { list: ["Minestrone"], tonight: "Minestrone" });
  assert.equal((await act(owner, { action: "soup.remove", name: "Nope" }))[0], 400);
  [, st] = await act(staff, { action: "soup.clear" });
  assert.deepEqual(st.soups, { list: ["Minestrone"], tonight: "" });
  assert.equal((await status()).soup, "");

  // Picked again each day: tomorrow it isn't set, and the list is kept
  await act(staff, { action: "soup", name: "Minestrone" });
  env.TEST_NOW = "2026-12-02T23:00:00Z";
  assert.equal((await status()).soup, "");
  [, st] = await call("GET", "/kitchen/state", null, staff);
  assert.deepEqual(st.soups, { list: ["Minestrone"], tonight: "" });
});

test("saved specials: each special is kept with all it comes with, one tap runs it again, and the generic Special takes a typed price", async () => {
  const token = await login();
  await saveCloverItems(env, [cloverItem("PP", "Pasta Perfetto", 2400), cloverItem("GS", "Grill Salmon", 2900), cloverItem("SPECIAL", "Special", 0, "VARIABLE"), cloverItem("OSSO", "Osso Buco", 3200)]);
  // The list starts with menu-data.js's specials, each with the Clover item that has its name (or its Clover name)
  let [code, st] = await act(token, { action: "pause", value: false });
  assert.equal(st.specials.length, 11);
  assert.deepEqual(st.specials.slice(0, 3).map((x) => x.name), ["Pasta Perfetto", "Eggplant Pomodoro Pasta", "Tuscan Pasta"]);
  const salmon = st.specials.find((x) => x.name === "Grilled Salmon");
  assert.deepEqual([salmon.ref, salmon.cost, salmon.item, salmon.sides, salmon.addOns], ["item:GS", 29, { name: "Grill Salmon", price: 29 }, true, ["chicken", "shrimp"]]);
  assert.deepEqual([st.specials.find((x) => x.name === "Tuscan Pasta").item, st.specials.find((x) => x.name === "Tuscan Pasta").cost], [null, null], "no Clover item yet");

  // One tap: tonight's special, just as it was saved
  [code, st] = await act(token, { action: "special.pick", id: salmon.id });
  assert.equal(code, 200, JSON.stringify(st));
  assert.equal(st.done, "Running Grilled Salmon tonight: $29 from Clover");
  const sal = st.live.specials[0];
  assert.deepEqual([sal.name, sal.price, sal.saved, sal.typed], ["Grilled Salmon", 29, salmon.id, null]);
  assert.equal(st.menu[0].items[0].name, "Grilled Salmon");
  assert.deepEqual(st.menu[0].items[0].sides, ["House salad", "Caesar salad", "Soup"]);
  assert.equal(st.specials[0].id, salmon.id, "the one run last comes first");
  [code, st] = await act(token, { action: "special.pick", id: "d-tuscan-pasta" });
  assert.equal(code, 400);
  assert.match(st.error, /Tuscan Pasta doesn't have its item in Clover yet/);
  assert.equal((await act(token, { action: "special.pick", id: "nope" }))[0], 400);

  // A new special on the generic Special (no set price in Clover) takes the price typed for it
  [code, st] = await act(token, { action: "special", name: "Lobster Ravioli", ref: "item:SPECIAL" });
  assert.equal(code, 400);
  assert.match(st.error, /Special has no set price in Clover, so type the special's price/);
  [code, st] = await act(token, { action: "special", name: "Lobster Ravioli", ref: "item:SPECIAL", price: 0.5 });
  assert.equal(code, 400);
  assert.match(st.error, /from \$1 to \$500/);
  [code, st] = await act(token, { action: "special", name: "Lobster Ravioli", desc: "In a saffron cream sauce", ref: "item:SPECIAL", price: "27.5", sides: false, addOns: ["shrimp", "nope"] });
  assert.equal(code, 200, JSON.stringify(st));
  assert.equal(st.done, "Running Lobster Ravioli tonight: $27.50");
  // Several specials run in one night
  assert.deepEqual(st.live.specials.map((x) => x.name), ["Grilled Salmon", "Lobster Ravioli"]);
  assert.deepEqual([st.menu[0].title, st.menu[0].items.map((x) => x.name)], ["Tonight's specials", ["Grilled Salmon", "Lobster Ravioli"]]);
  const lobsterLive = st.live.specials[1];
  const { id: _lid, ...lobsterSeen } = (await status()).specials.find((x) => x.name === "Lobster Ravioli");
  assert.deepEqual(lobsterSeen, { name: "Lobster Ravioli", desc: "In a saffron cream sauce", price: 27.5, sides: false, addOns: ["shrimp"] });
  assert.equal(lobsterLive.typed, 27.5);
  const lobster = st.specials[0];
  assert.deepEqual([lobster.name, lobster.price, lobster.cost, lobster.addOns, st.specials.length], ["Lobster Ravioli", 27.5, 27.5, ["shrimp"], 12]);
  const [oc, ob] = await call("POST", "/pickup", order({ items: [{ id: lobsterLive.id, qty: 2 }] }));
  assert.equal(oc, 200, JSON.stringify(ob));
  assert.equal(ob.subtotal, 55, "ordered online at the typed price");
  // One taken off tonight; the other keeps running
  [code, st] = await act(token, { action: "special.off", id: salmon.id });
  assert.equal(st.done, "Took Grilled Salmon off tonight's specials");
  assert.deepEqual(st.live.specials.map((x) => x.name), ["Lobster Ravioli"]);
  assert.equal((await act(token, { action: "special.off", id: salmon.id }))[0], 400);

  // Changed on the list without running it: tonight's stays, and so does its place on the list
  [code, st] = await act(token, { action: "special.keep", saved: salmon.id, name: "Grilled Salmon", desc: "With a lemon caper sauce", ref: "item:GS", sides: true, addOns: [] });
  assert.equal(code, 200, JSON.stringify(st));
  assert.equal(st.done, "Saved Grilled Salmon on the specials list");
  assert.deepEqual(st.live.specials.map((x) => x.name), ["Lobster Ravioli"]);
  assert.deepEqual([st.specials[1].id, st.specials[1].desc, st.specials[1].addOns], [salmon.id, "With a lemon caper sauce", []]);
  // Tonight's special changed on the list changes tonight's too
  [, st] = await act(token, { action: "special.keep", saved: lobster.id, name: "Lobster Ravioli", desc: "In a saffron cream sauce", ref: "item:SPECIAL", price: 29, sides: false, addOns: [] });
  assert.equal(st.done, "Saved Lobster Ravioli on the specials list, and tonight's");
  assert.equal((await status()).specials[0].price, 29);
  // Two specials can't have the same name
  [code, st] = await act(token, { action: "special.keep", saved: lobster.id, name: "grilled salmon", ref: "item:SPECIAL", price: 29 });
  assert.equal(code, 400);
  assert.match(st.error, /Grilled Salmon is already on your specials list/);
  // Saved for later: first on the list, tonight's stays
  [, st] = await act(token, { action: "special.keep", name: "Osso Buco", ref: "item:OSSO", price: 20, sides: true, addOns: ["chicken"] });
  assert.equal(st.done, "Added Osso Buco to the specials list");
  assert.deepEqual([st.specials[0].name, st.specials[0].price, st.specials[0].cost], ["Osso Buco", null, 32], "an item with a set price in Clover: Clover's price, not the one typed");
  assert.deepEqual(st.live.specials.map((x) => x.name), ["Lobster Ravioli"]);
  // Taken off the list
  [code, st] = await act(token, { action: "special.forget", id: salmon.id });
  assert.equal(code, 200);
  assert.equal(st.done, "Took Grilled Salmon off the specials list");
  assert.ok(!st.specials.some((x) => x.id === salmon.id));
  assert.equal((await act(token, { action: "special.forget", id: salmon.id }))[0], 400);

  // The next day, one tap brings Lobster Ravioli back as it was saved
  env.TEST_NOW = "2026-12-02T23:00:00Z";
  assert.deepEqual((await status()).specials, []);
  [, st] = await act(token, { action: "special.pick", id: lobster.id });
  const back = st.live.specials[0];
  assert.deepEqual([back.name, back.price, back.sides, back.desc], ["Lobster Ravioli", 29, false, "In a saffron cream sauce"]);
  // Once the generic Special has a set price in Clover, that's the price
  await saveCloverItems(env, [cloverItem("PP", "Pasta Perfetto", 2400), cloverItem("GS", "Grill Salmon", 2900), cloverItem("SPECIAL", "Special", 2500), cloverItem("OSSO", "Osso Buco", 3200)]);
  assert.equal((await status()).specials[0].price, 25);
});

test("at most 6 specials a night: the 7th waits until one comes off", async () => {
  const token = await login();
  const names = ["Osso Buco", "Veal Saltimbocca", "Lobster Bisque", "Short Rib", "Duck Ragu", "Seafood Risotto", "Gnocchi"];
  await saveCloverItems(env, names.map((n, i) => cloverItem("S" + i, n, 2500 + i * 100)));
  for (let i = 0; i < 6; i++) {
    const [code, st] = await act(token, { action: "special", name: names[i], ref: "item:S" + i });
    assert.equal(code, 200, JSON.stringify(st));
  }
  let [code, st] = await act(token, { action: "special", name: names[6], ref: "item:S6" });
  assert.equal(code, 400);
  assert.match(st.error, /6 specials are running tonight already\. Take one off first\./);
  [, st] = await act(token, { action: "pause", value: false });
  assert.equal(st.live.specials.length, 6);
  [code, st] = await act(token, { action: "special.off", id: st.live.specials[0].saved });
  assert.equal(code, 200, JSON.stringify(st));
  [code, st] = await act(token, { action: "special", name: names[6], ref: "item:S6" });
  assert.equal(code, 200, JSON.stringify(st));
  assert.deepEqual((await status()).specials.map((x) => x.name), [...names.slice(1, 6), "Gnocchi"]);
});

test("a special planned for a later night: nobody sees it before then, and it starts by itself", async () => {
  const token = await login();
  await specials();
  let [code, st] = await act(token, { action: "special", name: "Osso Buco", desc: "Braised veal shank", ref: "item:OSSO", from: "2026-12-04", until: "2026-12-05" });
  assert.equal(code, 200, JSON.stringify(st));
  assert.equal(st.done, "Planned Osso Buco for Fri, Dec 4 through Sat, Dec 5: $32 from Clover");
  const osso = st.specials[0].id;
  assert.deepEqual(st.planned, [{ saved: osso, name: "Osso Buco", from: "2026-12-04", until: "2026-12-05" }]);
  assert.deepEqual([st.live.specials, (await status()).specials], [[], []], "not tonight, and the website doesn't hear about it");
  // Another tonight leaves it planned; a change on the list goes to the planned one too
  [, st] = await act(token, { action: "special", name: "Veal Saltimbocca", ref: "item:SALT" });
  const veal = st.live.specials[0].saved;
  [, st] = await act(token, { action: "special.keep", saved: osso, name: "Osso Buco", desc: "With saffron risotto", ref: "item:OSSO" });
  assert.equal(st.done, "Saved Osso Buco on the specials list, and the one planned for Fri, Dec 4");
  // One that's running can't be planned as well; nights are from tonight to 60 days ahead, the last after the first
  [code, st] = await act(token, { action: "special.pick", id: veal, from: "2026-12-04" });
  assert.equal(code, 400);
  assert.equal(st.error, "Veal Saltimbocca is running tonight. Give it a later last day, or plan it once it's done.");
  for (const [from, until, why] of [["2026-11-30", "", /first night from tonight/], ["2027-02-01", "", /first night/], ["2026-12-05", "2026-12-04", /last day from Sat, Dec 5/]]) {
    [code, st] = await act(token, { action: "special.pick", id: osso, from, until });
    assert.equal(code, 400, from);
    assert.match(st.error, why);
  }
  // Moved to another night, then off the plan, then planned again
  [, st] = await act(token, { action: "special.pick", id: osso, from: "2026-12-03" });
  assert.equal(st.done, "Planned Osso Buco for Thu, Dec 3: $32 from Clover");
  [, st] = await act(token, { action: "special.off", id: osso });
  assert.equal(st.done, "Took Osso Buco off the plan (it was on Thu, Dec 3)");
  assert.deepEqual([st.planned, st.live.specials.length], [[], 1]);
  await act(token, { action: "special.pick", id: osso, from: "2026-12-04", until: "2026-12-05" });
  await act(token, { action: "special", clear: true });

  // Friday: it's on, as last saved. Sunday: it's off
  env.TEST_NOW = "2026-12-04T23:00:00Z";
  assert.deepEqual((await status()).specials.map((x) => [x.name, x.desc, x.price]), [["Osso Buco", "With saffron risotto", 32]]);
  [, st] = await act(await login(), { action: "special.until", id: osso, until: "2026-12-04" });
  assert.deepEqual([st.planned, st.live.specials[0].until], [[], "2026-12-04"]);
  env.TEST_NOW = "2026-12-05T23:00:00Z";
  assert.deepEqual((await status()).specials, []);
  // Planned for tomorrow, then wanted tonight; taken off the list, its plan goes too
  [, st] = await act(await login(), { action: "special.pick", id: osso, from: "2026-12-06" });
  [, st] = await act(await login(), { action: "special.pick", id: osso });
  assert.equal(st.done, "Running Osso Buco tonight: $32 from Clover");
  assert.deepEqual([st.planned, st.live.specials.length], [[], 1]);
  await act(await login(), { action: "special.pick", id: veal, from: "2026-12-08" });
  [, st] = await act(await login(), { action: "special.forget", id: veal });
  assert.equal(st.done, "Took Veal Saltimbocca off the specials list (and off the plan for Tue, Dec 8)");
  assert.deepEqual(st.planned, []);
});

test("a night takes at most 6 specials, planned ones too", async () => {
  const token = await login();
  await saveCloverItems(env, Array.from({ length: 7 }, (_, i) => cloverItem("S" + i, "Special " + i, 2500)));
  for (let i = 0; i < 6; i++) assert.equal((await act(token, { action: "special", name: "Dish " + i, ref: "item:S" + i, from: i < 3 ? "2026-12-04" : "2026-12-01", until: "2026-12-05" }))[0], 200);
  const one = (nights) => act(token, { action: "special", name: "Dish 6", ref: "item:S6", ...nights });
  assert.match((await one({ until: "2026-12-04" }))[1].error, /^6 specials are set for Fri, Dec 4 already\./);
  assert.equal((await one({ until: "2026-12-03" }))[0], 200, "through Thursday, before it's full");
});

test("who changed what: about one thing, by one person, with some words, all the way back a page at a time; sign-ins only when asked for", async () => {
  env.OWNER_PIN = OWNER;
  const [, { token }] = await signIn(OWNER);
  const log = (query = "") => call("GET", "/kitchen/log" + query, null, token);
  for (let i = 0; i < 50; i++) await act(token, { action: "pause", value: i % 2 === 0 });
  await act(token, { action: "notice", text: "Closed 100% of Monday" });
  await env.DB.prepare("INSERT INTO log (at, who, action) VALUES ('2026-12-01T01:00:00Z', 'Clover', 'Deposit of $200 paid by Sam Reyes for their catering (Sat, Dec 12)')").run();
  const [code, first] = await log();
  assert.equal(code, 200, JSON.stringify(first));
  assert.deepEqual([first.list.length, first.list[0].kind, first.list[1].kind, first.list[2].kind], [40, "catering", "settings", "orders"]);
  const [, rest] = await log("?before=" + first.next);
  assert.deepEqual([rest.list.length, rest.next], [12, 0], "the first sign-in isn't a change");
  assert.ok(rest.list.every((x) => x.id < first.next));
  assert.deepEqual([first.people.length, first.people[0]], [2, "Clover"], "the latest first");
  assert.deepEqual((await log("?kind=signin"))[1].list.map((x) => x.action), ["Signed in to the kitchen app (owner)"]);
  assert.deepEqual((await log("?who=Clover"))[1].list.map((x) => x.kind), ["catering"]);
  assert.equal((await log("?q=" + encodeURIComponent("100%")))[1].list.length, 1, "a % in the words is just a %");
  assert.equal((await log("?q=sam"))[1].list.length, 1);
  assert.equal((await log("?q=" + encodeURIComponent("DEPOSIT of $200 paid by Sam Reyes for their catering (Sat")))[1].list.length, 1, "a long search, in any letters");
  assert.equal((await call("GET", "/kitchen/log", null, (await signIn("246810"))[1].token))[0], 403);
});

test("what each line of the activity log is about", () => {
  const lines = {
    menu: ["Marked Bolognese Lasagna sold out for tonight", "Put Tiramisu back on the menu", "Marked Caesar Salad out of stock: off the menu and pickup pages until it's back", "Running Osso Buco tonight: $32 from Clover",
      "Planned Osso Buco for Fri, Dec 4: $32 from Clover", "Saved Osso Buco through Fri, Dec 4: $30 from Clover", "Took Osso Buco off the plan (it was on Fri, Dec 4)", "Took Osso Buco off tonight's specials", "Set tonight's soup: Minestrone",
      "Switched online pickup to the limited menu (2 dishes)", "Refreshed the menu from Clover (15 items)", "Linked Chicken Marsala to Clover's Chix Marsala ($24)", "Saved the Shrimp add-on: 4 dishes", "Saved the salad dressings: 5 offered, with 2 dishes and the house salad side", "Saved the print setup “Dining room”"],
    orders: ["Marked P-1001 ready", "Marked P-1001 cancelled and refunded $83.33", "Paused online orders for tonight", "Set pickup times to at least 45 minutes out tonight", "Limited pickup orders to 4 per 15 minutes", "Turned on delivery by DoorDash for online orders",
      "Booked P-1002's delivery on DoorDash ($7.50)", "Booked the Uber delivery for P-1002 ($7.50)", "Changed P-1002's DoorDash delivery ($8)", "Set delivery fees: $6 up to 3 mi", "Deliveries are booked by hand on DoorDash's website"],
    reservations: ["Added reservation R-1001: Maria Lopez, 4 guests, Fri, Dec 4 at 6:00 PM", "Confirmed Maria's request for 10 guests (R-1002, Fri, Dec 4 at 6:00 PM). No email: call them", "Turned on online reservations", "Allowed 3 parties to start at the same time",
      "Let guests book up to 8 online", "Set Fri, Dec 4 to 6 tables for reservations", "Maria Lopez cancelled reservation R-1001 (Fri, Dec 4 at 6:00 PM, 4 guests) online"],
    catering: ["Added catering for Sam Reyes: Sat, Dec 19, 25 guests", "Added a private event for Sam Reyes: Sat, Dec 19, 25 guests", "Changed Sam Reyes's event (Sat, Dec 19): now 30 guests", "Marked the catering request from Sam Reyes (Sat, Dec 19) confirmed",
      "Marked the event inquiry from Sam Reyes (Sat, Dec 19) declined", "Marked catering fully booked on Sat, Dec 19", "Opened Sat, Dec 19 for catering again", "Made a payment link for the $200 deposit from Sam Reyes (catering, Sat, Dec 19)", "Deposit of $200 paid by Sam Reyes for their catering (Sat, Dec 19)"],
    gifts: ["Sold a $50 gift card at the counter (…4KQ7) to Maria", "Took $20 off gift card (…4KQ7) for Check 12; $30 left", "TEST Gift card $50 bought online by Ana (…4KQ7)", "Turned off the gift card bonus", 'Added a "Gift card" item to Clover (non-revenue, price entered at the register)', "Emailed gift card (…4KQ7) to maria@example.com"],
    emails: ['Sent "Lasagna night" to 40 people', 'Sent a test of "Lasagna night" to the restaurant\'s inbox', 'Scheduled "Gift cards for the holidays" for Friday, December 4 at 10 AM, to 40 people', "Made promo code PF12-34 for Maria: $5 off, good through December 20 (given in person)", "Turned off the welcome code for joining the email list",
      "Set the thank-you offer: $5 off, good for 14 days, sent 24 hours after a first order"],
    hours: ["Closed Thu, Dec 24 to Fri, Dec 25 (Christmas)", "Set special hours on Thu, Dec 31: 4:30 PM to 9:00 PM", "Removed the closure on Thu, Dec 24", "Set online pickup hours: Tue – Sat, pickup from 4:30 PM, orders until 8:00 PM (last pickups 8:30 PM)"],
    staff: ["Added Luis to the timesheet at $20 an hour", "Changed Luis's hourly rate from $20 to $21, starting with Dec 1 – 15", "Added Luis's shift on Tue, Dec 1 (4:00 PM – 9:00 PM)", "Gave Luis a new PIN", "Emailed the Nov 16 – 30 hours to books@example.com", "Set the accountant's email to books@example.com"],
    settings: ['Set the home page notice: "Catering and gift cards for the holidays"', "Turned off the nightly sales email", "Sent today's sales email to the restaurant's inbox", "Changed the staff PIN (kitchen devices sign in again with the new one)", 'Added a "Perfetto card" tender to Clover'],
    tables: ["Turned on the dining room", "Set food to show late after 30 minutes, set kitchen tickets to print the whole check", "Set a check named with just a number not to be a table", "Turned off notifications when a table's food is ready",
      "Said which Clover device is the Flex in the dining room", "Set checks from every Clover device to be printed from the dining room", "Changed the table layout (12 tables)", "Put the table layout back to the usual one",
      "Held Table 4 for Maria, 4 at 6:00 PM", "Printed Tables 8 + 9 (added): 2 dishes, with an allergy", "Printed To go: 1 dish", "Printed Table 4's ticket again"],
    signin: ["Signed in to the kitchen app (owner)", "Signed in to the kitchen app (kitchen view)", "Unlocked the owner settings on the kitchen tablet"],
  };
  for (const [kind, all] of Object.entries(lines)) for (const line of all) assert.equal(changeKind(line), kind, line);
  assert.deepEqual(Object.keys(lines).sort(), CHANGE_KINDS.map((k) => k.value).sort());
});

test("a special can run several days: tonight through its last day, then it comes off by itself; the website never sees the last day", async () => {
  const token = await login();
  await specials();
  // Tonight only, unless a later last day is chosen
  let [code, st] = await act(token, { action: "special", name: "Osso Buco", ref: "item:OSSO" });
  assert.equal(code, 200, JSON.stringify(st));
  assert.equal(st.done, "Running Osso Buco tonight: $32 from Clover");
  assert.equal(st.live.specials[0].until, "2026-12-01");
  [code, st] = await act(token, { action: "special", name: "Veal Saltimbocca", ref: "item:SALT", until: "2026-12-04" });
  assert.equal(code, 200, JSON.stringify(st));
  assert.equal(st.done, "Running Veal Saltimbocca through Fri, Dec 4: $30 from Clover");
  const veal = st.live.specials.find((x) => x.name === "Veal Saltimbocca");
  assert.equal(veal.until, "2026-12-04");
  // The website sees tonight's specials, never their last day
  let seen = (await status()).specials;
  assert.deepEqual(seen.map((x) => x.name), ["Osso Buco", "Veal Saltimbocca"]);
  assert.ok(seen.every((x) => !("until" in x)));

  // A last day from tonight to 60 days ahead
  for (const until of ["2026-11-30", "2027-02-30", "soon", "2027-01-31"]) {
    [code, st] = await act(token, { action: "special", saved: veal.saved, name: "Veal Saltimbocca", ref: "item:SALT", until });
    assert.equal(code, 400, until);
    assert.match(st.error, /Pick a last day from tonight to Sat, Jan 30\./);
  }
  [code, st] = await act(token, { action: "special.until", id: veal.saved, until: "2027-01-30" });
  assert.equal(code, 200, JSON.stringify(st));
  assert.equal(st.done, "Running Veal Saltimbocca through Sat, Jan 30");
  [, st] = await act(token, { action: "special.until", id: veal.saved, until: "2026-12-01" });
  assert.equal(st.done, "Running Veal Saltimbocca tonight only");
  [, st] = await act(token, { action: "special.until", id: veal.saved, until: "2026-12-04" });
  assert.equal(st.done, "Running Veal Saltimbocca through Fri, Dec 4");
  assert.equal((await act(token, { action: "special.until", id: veal.saved }))[0], 400, "a last day is needed");
  assert.equal((await act(token, { action: "special.until", id: "nope", until: "2026-12-04" }))[0], 400, "only a running special");

  // Saved again from the editor without a last day (an older app), changed on the list, or tapped
  // on the list again: it keeps its last day
  [, st] = await act(token, { action: "special", saved: veal.saved, name: "Veal Saltimbocca", desc: "With prosciutto and sage", ref: "item:SALT" });
  assert.equal(st.done, "Saved Veal Saltimbocca through Fri, Dec 4: $30 from Clover");
  [, st] = await act(token, { action: "special.keep", saved: veal.saved, name: "Veal Saltimbocca", desc: "With prosciutto and sage", ref: "item:SALT" });
  assert.equal(st.done, "Saved Veal Saltimbocca on the specials list, and tonight's");
  [, st] = await act(token, { action: "special.pick", id: veal.saved });
  assert.equal(st.done, "Still running Veal Saltimbocca through Fri, Dec 4: $30 from Clover");
  assert.deepEqual(st.live.specials.map((x) => [x.name, x.until, x.desc]), [["Osso Buco", "2026-12-01", ""], ["Veal Saltimbocca", "2026-12-04", "With prosciutto and sage"]]);

  // Sold out is for tonight only: the next day it's back, still running, and Osso Buco (tonight only) is off
  [, st] = await act(token, { action: "soldOut.tonight", id: veal.id, value: true });
  assert.ok(st.menu[0].items.find((x) => x.id === veal.id).soldOut);
  env.TEST_NOW = "2026-12-02T23:00:00Z";
  [, st] = await act(token, { action: "pause", value: false });
  assert.deepEqual(st.live.specials.map((x) => [x.name, x.until]), [["Veal Saltimbocca", "2026-12-04"]]);
  assert.deepEqual(st.menu[0].items.map((x) => [x.name, x.soldOut]), [["Veal Saltimbocca", false]]);
  // Another special tonight leaves its run as it is
  [, st] = await act(token, { action: "special", name: "Osso Buco", ref: "item:OSSO" });
  assert.deepEqual(st.live.specials.map((x) => [x.name, x.until]), [["Veal Saltimbocca", "2026-12-04"], ["Osso Buco", "2026-12-02"]]);

  // Its last day, then the morning after it's off by itself
  env.TEST_NOW = "2026-12-04T23:00:00Z";
  assert.deepEqual((await status()).specials.map((x) => x.name), ["Veal Saltimbocca"]);
  env.TEST_NOW = "2026-12-05T18:00:00Z";
  assert.deepEqual((await status()).specials, []);
  [, st] = await act(token, { action: "pause", value: false });
  assert.deepEqual(st.live.specials, []);

  // Take it off ends the whole run, not just tonight
  [, st] = await act(token, { action: "special.pick", id: veal.saved });
  assert.equal(st.done, "Running Veal Saltimbocca tonight: $30 from Clover", "a tap from the list runs it tonight only");
  [, st] = await act(token, { action: "special.until", id: veal.saved, until: "2026-12-07" });
  [code, st] = await act(token, { action: "special.off", id: veal.saved });
  assert.equal(code, 200, JSON.stringify(st));
  assert.equal(st.done, "Took Veal Saltimbocca off the specials (it was running through Mon, Dec 7)");
  env.TEST_NOW = "2026-12-06T18:00:00Z";
  assert.deepEqual((await status()).specials, []);
});

test("garlic bread: the customer's copy says it comes with each entrée; the kitchen ticket leaves it off; an extra paid order is marked on the ticket and in the app", async () => {
  // The owners added Garlic Bread from Clover, on the pickup page
  await env.DB.prepare("UPDATE settings SET value = ?1 WHERE key = 'menuOverlay'")
    .bind(JSON.stringify({ ...CLOVER_PRICES, added: [{ id: "c-garlic", section: "appetizers", name: "Garlic Bread", desc: "", price: 4 }] })).run();
  const [code, body] = await call("POST", "/pickup", order({ items: [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "c-garlic", qty: 1 }] }));
  assert.equal(code, 200, JSON.stringify(body));
  // The kitchen ticket: the lasagna without garlic bread, the extra order marked
  const ticket = body.ticket.join("\n");
  assert.match(ticket, /2  Bolognese Lasagna[^\n]*\n   Side: Soup\n/);
  assert.match(ticket, /1  Garlic Bread[^\n]*\n   EXTRA ORDER \(paid\)\n/);
  assert.equal((ticket.match(/garlic bread/gi) || []).length, 1, "only the paid one is on the ticket");
  // The restaurant's email is the ticket's words; the customer's says what comes with each dish
  const [toUs, toThem] = sent;
  assert.doesNotMatch(toUs.text, /Garlic bread ·/);
  assert.match(toUs.html, /Garlic Bread<br><span[^>]*>Extra order</);
  assert.match(toThem.text, /2 x Bolognese Lasagna \(Garlic bread · Soup\): \$52\n/);
  assert.match(toThem.text, /1 x Garlic Bread \(Extra order\): \$4\n/);
  assert.match(toThem.html, /Garlic bread · Soup/);
  // The kitchen app's order: the extra order marked, nothing added to the lasagna
  const token = await login();
  const [, st] = await call("GET", "/kitchen/state", null, token);
  const [lasagna, bread] = st.orders[0].items;
  assert.equal(bread.extra, true);
  assert.deepEqual(lasagna.included, ["Garlic bread"]);
});
