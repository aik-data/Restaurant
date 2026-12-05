/*
 * Online pickup orders and the Perfetto Kitchen app's backend, against a real
 * (in-memory) database. "Now" is fixed at Tuesday, December 1, 2026, 3 PM in
 * Tehachapi (TEST_NOW), and emails are recorded instead of sent.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { saveCloverItems } from "../../../worker/src/store.js";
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
  await act(token, { action: "special", name: "Osso Buco", ref: "item:OSSO" });
  let [, st] = await act(token, { action: "soldOut.tonight", id: "special", value: true });
  assert.ok(st.menu[0].items[0].soldOut);
  assert.equal((await act(token, { action: "stock", id: "special", stock: "out" }))[0], 400, "the special can only be sold out tonight");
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
  assert.equal(st.live.special.ref, "item:OSSO", "the kitchen app sees which Clover item it is");
  const sp = st.menu[0].items[0];
  assert.deepEqual([sp.name, sp.price, sp.sides, sp.sidePrices, sp.addOns], ["Osso Buco", 32, ["House salad", "Caesar salad", "Soup"], { "Caesar salad": 4 }, [{ id: "chicken", name: "Chicken", price: 6 }]]);
  assert.equal(sp.dressingWith, "House salad", "the house salad comes with a choice of dressing, as an entrée's does");
  assert.deepEqual((await status()).special, { name: "Osso Buco", desc: "Braised veal shank", price: 32, sides: true, addOns: ["chicken"] });
  assert.equal((await call("POST", "/pickup", order({ items: [{ id: "special", qty: 1 }] })))[0], 400, "a side has to be chosen");
  const [nc, nb] = await call("POST", "/pickup", order({ items: [{ id: "special", qty: 1, side: "House salad", addOns: ["chicken"] }] }));
  assert.equal(nc, 400, "the salad's dressing has to be chosen");
  assert.equal(nb.error, "Please choose a dressing for the house salad with Osso Buco.");
  const [oc, ob] = await call("POST", "/pickup", order({ items: [{ id: "special", qty: 1, side: "House salad", dressing: "Ranch", addOns: ["chicken"] }] }));
  assert.equal(oc, 200, JSON.stringify(ob));
  assert.equal(ob.subtotal, 38, "32 + 6");
  assert.ok(ob.ticket.includes("   Side: House salad") && ob.ticket.includes("   Dressing: Ranch") && ob.ticket.includes("   + Chicken"), "the ticket says what comes with it");
  const [uc, ub] = await call("POST", "/pickup", order({ items: [{ id: "special", qty: 1, side: "Caesar salad" }] }));
  assert.equal(uc, 200, JSON.stringify(ub));
  assert.equal(ub.subtotal, 36, "32 + the $4 Caesar salad upgrade");
  assert.ok(ub.ticket.includes("   Side: Caesar salad (upgrade)"));
  // A new price in Clover is the special's price
  await saveCloverItems(env, [cloverItem("OSSO", "Osso Buco", 3400), cloverItem("SALT", "Veal Saltimbocca", 3000), cloverItem("MKT", "Market Fish", 0, "VARIABLE")]);
  assert.equal((await status()).special.price, 34);
  // On its own: no side to choose, no add-ons
  [, st] = await act(token, { action: "special", name: "Osso Buco", ref: "item:OSSO" });
  assert.deepEqual([st.menu[0].items[0].sides, st.menu[0].items[0].addOns], [undefined, undefined]);
  // One saved before specials came from Clover has no price, so it isn't on the pickup page
  await env.DB.prepare("UPDATE settings SET value = ?1 WHERE key = 'special'").bind(JSON.stringify({ date: "2026-12-01", name: "Old Special", desc: "", price: 30 })).run();
  assert.equal((await status()).special.price, null);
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
    { action: "stock", id: "caesar-salad", stock: "out" },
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
  assert.deepEqual(st.soups, { list: ["Minestrone"], tonight: "Minestrone", photos: {} });
  assert.equal((await status()).soup, "Minestrone");
  [, st] = await act(staff, { action: "soup", name: "Italian Wedding" });
  // A repeat is the saved one (as first typed), back at the front of the list
  [, st] = await act(staff, { action: "soup", name: "minestrone" });
  assert.deepEqual(st.soups, { list: ["Minestrone", "Italian Wedding"], tonight: "Minestrone", photos: {} });
  assert.equal((await act(staff, { action: "soup", name: "   " }))[0], 400);

  // On the order and the kitchen ticket
  const [oc, ob] = await call("POST", "/pickup", order({ items: [{ id: "chicken-marsala", qty: 1, side: "Soup" }] }));
  assert.equal(oc, 200, JSON.stringify(ob));
  assert.ok(ob.ticket.includes("   Side: Soup (Minestrone)"), ob.ticket);

  // Off the list (tonight's stays); taken off tonight (the list stays)
  const owner = (await signIn(OWNER))[1].token;
  [, st] = await act(owner, { action: "soup.remove", name: "Italian Wedding" });
  assert.deepEqual(st.soups, { list: ["Minestrone"], tonight: "Minestrone", photos: {} });
  assert.equal((await act(owner, { action: "soup.remove", name: "Nope" }))[0], 400);
  [, st] = await act(staff, { action: "soup.clear" });
  assert.deepEqual(st.soups, { list: ["Minestrone"], tonight: "", photos: {} });
  assert.equal((await status()).soup, "");

  // Picked again each day: tomorrow it isn't set, and the list is kept
  await act(staff, { action: "soup", name: "Minestrone" });
  env.TEST_NOW = "2026-12-02T23:00:00Z";
  assert.equal((await status()).soup, "");
  [, st] = await call("GET", "/kitchen/state", null, staff);
  assert.deepEqual(st.soups, { list: ["Minestrone"], tonight: "", photos: {} });
});

test("soup photos: the kitchen or the owners add one to a soup on the list; the picture is served by its own address; a soup taken off the list loses it", async () => {
  env.OWNER_PIN = OWNER;
  const staff = (await signIn("246810"))[1].token;
  const owner = (await signIn(OWNER))[1].token;
  await act(staff, { action: "soup", name: "Italian Wedding" });
  await act(staff, { action: "soup", name: "Minestrone" });
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1]);
  const jpeg = "data:image/jpeg;base64," + bytes.toString("base64");
  const photo = (token, soup, p) => call("POST", "/kitchen/soup-photo", { soup, photo: p }, token);
  const picture = (q) => worker.fetch(new Request("https://w.example/soup-photo?" + q), env); // an <img>: no Origin, no sign-in

  let [code, body] = await photo(staff, " minestrone ", jpeg);
  assert.equal(code, 200, JSON.stringify(body));
  assert.equal(body.done, "Added a photo of Minestrone");
  let [, st] = await call("GET", "/kitchen/state", null, staff);
  const v1 = st.soups.photos.minestrone;
  assert.match(v1, /^[0-9a-z]+$/);
  assert.deepEqual(Object.keys(st.soups.photos), ["minestrone"]);

  let r = await picture("soup=Minestrone&v=" + v1);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Content-Type"), "image/jpeg");
  assert.equal(r.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
  assert.equal(r.headers.get("X-Content-Type-Options"), "nosniff");
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), bytes);
  assert.equal((await picture("soup=minestrone")).headers.get("Cache-Control"), "no-cache", "no version: always checked");
  assert.equal((await picture("soup=italian%20wedding&v=1")).status, 404);
  assert.equal((await picture("")).status, 404);
  assert.equal((await worker.fetch(new Request("https://w.example/soup-photo?soup=minestrone", { method: "POST" }), env)).status, 405);

  // A new photo (even the same moment): a new address, so the old copy isn't shown
  [, body] = await photo(owner, "Minestrone", jpeg);
  assert.equal(body.done, "Changed the photo of Minestrone");
  [, st] = await call("GET", "/kitchen/state", null, owner);
  assert.notEqual(st.soups.photos.minestrone, v1);

  // Only real photos, of soups on the list, and not too big
  const png = "data:image/png;base64," + Buffer.from("\x89PNG\r\n\x1a\n0000", "latin1").toString("base64");
  assert.equal((await photo(staff, "Italian Wedding", png))[0], 200, "a PNG is fine too");
  assert.match((await photo(staff, "Clam Chowder", jpeg))[1].error, /That soup isn't on the list/);
  assert.match((await photo(staff, "Minestrone", "data:text/html;base64,PGgxPmhpPC9oMT4="))[1].error, /didn't come through/);
  assert.match((await photo(staff, "Minestrone", "data:image/jpeg;base64," + Buffer.from("<svg>hi</svg>").toString("base64")))[1].error, /didn't come through/, "not what it says it is");
  assert.match((await photo(staff, "Minestrone", "https://example.com/soup.jpg"))[1].error, /didn't come through/);
  const big = Buffer.alloc(610_000, 7);
  big.set(bytes);
  assert.match((await photo(staff, "Minestrone", "data:image/jpeg;base64," + big.toString("base64")))[1].error, /too big/);
  const huge = Buffer.alloc(800_000, 7);
  huge.set(bytes);
  assert.match((await photo(staff, "Minestrone", "data:image/jpeg;base64," + huge.toString("base64")))[1].error, /too big/);
  assert.equal((await call("POST", "/kitchen/soup-photo", { soup: "Minestrone", photo: jpeg }))[0], 401, "signed-in devices only");

  // Taken off
  [code, body] = await photo(staff, "Minestrone", null);
  assert.equal(body.done, "Took the photo off Minestrone");
  assert.match((await photo(staff, "Minestrone", null))[1].error, /Minestrone has no photo/);
  assert.equal((await picture("soup=minestrone&v=" + v1)).status, 404);

  // A soup taken off the list loses its photo
  [, st] = await act(owner, { action: "soup.remove", name: "Italian Wedding" });
  assert.deepEqual(st.soups.photos, {});
  assert.equal((await picture("soup=italian%20wedding")).status, 404);
  // ...and in the owners' log, with who did it
  [, st] = await call("GET", "/kitchen/state", null, owner);
  const said = st.log.map((l) => `${l.who}: ${l.action}`);
  for (const w of ["Added a photo of Minestrone", "Changed the photo of Minestrone", "Took the photo off Minestrone"]) assert.ok(said.includes("Rosa: " + w), w);
});
