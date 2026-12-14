/*
 * Delivery by DoorDash for online orders (worker/src/deliveries.js), against an in-memory
 * database and a fake DoorDash: the owners' switch, the pickup page's price (DoorDash's fee
 * rounded up to the dollar, kept by the server), the order with its delivery (untaxed, the
 * tip the driver's), booking it (the quote while it's good; asked again after that, up to $2
 * more covered by the restaurant, more waiting for the owners' "Book anyway"), the ticket,
 * the emails and what kitchen staff see.
 * "Now" is Tuesday, December 1, 2026, 3 PM in Tehachapi.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import worker from "../../../worker/src/index.js";
import { bookDelivery, deliveryTally, EXTRA_OK_CENTS, refreshDeliveries } from "../../../worker/src/deliveries.js";
import { webhookKey } from "../../../worker/src/doordash.js";
import { checkoutLines } from "../../../worker/src/clover.js";
import { getOrder } from "../../../worker/src/store.js";
import { deliveryCharge, pickupTotals, promoLabel, promoText } from "../../src/lib/pickup.js";
import { PERFETTO as DATA } from "../../src/lib/menu-data.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";
import { PRICED } from "../clover-prices.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });

const KEYS = {
  DOORDASH_DEVELOPER_ID: "1a2b3c4d-1111-2222-3333-444455556666", DOORDASH_KEY_ID: "9f8e7d6c-aaaa-bbbb-cccc-ddddeeeeffff",
  DOORDASH_SIGNING_SECRET: crypto.randomBytes(32).toString("base64url"), DOORDASH_API_BASE: "https://doordash.test",
};
const ORIGIN = "https://perfettotehachapi.com";
const NOW = "2026-12-01T23:00:00Z"; // 3 PM in Tehachapi

/* ---------- a fake DoorDash (and email service) ---------- */
let sent, dd, env;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(String(url));
  const body = opts.body ? JSON.parse(opts.body) : null;
  if (u.host === "api.resend.com") { sent.push(...[body].flat()); return json(Array.isArray(body) ? { data: body.map(() => ({ id: "x" })) } : { id: "x" }); }
  if (u.host === "photon.test") return json({ features: [] });
  if (u.host !== "doordash.test") return json({ id: "x" });
  dd.calls.push({ method: opts.method || "GET", path: u.pathname, body });
  if (u.pathname === "/drive/v2/quotes") {
    if (dd.refuse) return json({ code: "validation_error", message: "Validation Failed", field_errors: [{ field: "dropoff_address", error: "Address not serviceable" }] }, 400);
    dd.quotes.set(body.external_delivery_id, { ...body, fee: dd.fee });
    return json({ external_delivery_id: body.external_delivery_id, currency: "USD", delivery_status: "quote", fee: dd.fee, pickup_time_estimated: "2026-12-02T01:20:00Z", dropoff_time_estimated: "2026-12-02T01:45:00Z" });
  }
  const accept = u.pathname.match(/^\/drive\/v2\/quotes\/(.+)\/accept$/);
  if (accept) {
    const q = dd.quotes.get(decodeURIComponent(accept[1]));
    if (!q || dd.acceptFails) return json({ code: "quote_expired", message: "The quote has expired" }, 400);
    dd.status.set(q.external_delivery_id, "created");
    return json({ external_delivery_id: q.external_delivery_id, delivery_status: "created", fee: q.fee, tip: body?.tip || 0, tracking_url: `https://track.doordash.test/${q.external_delivery_id}`, dropoff_time_estimated: "2026-12-02T01:45:00Z" });
  }
  const one = u.pathname.match(/^\/drive\/v2\/deliveries\/([^/]+)(\/cancel)?$/);
  if (one) {
    const id = decodeURIComponent(one[1]);
    if (!dd.status.has(id)) return json({ message: "Not found" }, 404);
    if (one[2]) {
      if (opts.method !== "PUT") return json({ message: "Method not allowed" }, 405);
      if (dd.cancelFails) return json({ code: "unprocessable_entity", message: "Delivery cannot be cancelled after the Dasher has picked up" }, 400);
      dd.status.set(id, "cancelled");
      return json({ external_delivery_id: id, delivery_status: "cancelled" });
    }
    return json({ external_delivery_id: id, delivery_status: dd.status.get(id), dasher_name: dd.dasher || undefined, pickup_time_estimated: "2026-12-02T01:12:00Z", dropoff_time_estimated: "2026-12-02T01:40:00Z", tracking_url: `https://track.doordash.test/${id}` });
  }
  return json({ message: "Not found" }, 404);
};

beforeEach(() => {
  sent = [];
  dd = { calls: [], quotes: new Map(), status: new Map(), fee: 975, refuse: false, acceptFails: false, cancelFails: false, dasher: "" };
  env = {
    DB: hasSqlite ? fakeD1() : null,
    KITCHEN_PIN: "246810", OWNER_PIN: "975310",
    RESEND_API_KEY: "re_test",
    CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
    ALLOWED_ORIGINS: ORIGIN, PICKUP_MODE: "test", TEST_NOW: NOW, PHOTON_BASE: "https://photon.test",
    ...KEYS,
  };
});

/** The Worker's background work (ctx.waitUntil), finished before a test looks */
const ctx = () => {
  const work = [];
  return { waitUntil: (p) => work.push(p), done: () => Promise.all(work) };
};
const call = async (method, path, body, token) => {
  const headers = { Origin: ORIGIN, "Content-Type": "application/json", "CF-Connecting-IP": "1.2.3.4" };
  if (token) headers.Authorization = "Bearer " + token;
  const c = ctx();
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env, c);
  await c.done();
  return [r.status, await r.json()];
};
const login = async (pin = "975310") => (await call("POST", "/kitchen/login", { pin, name: "Mom" }))[1].token;
const turnOn = async () => call("POST", "/kitchen/action", { action: "delivery", on: true }, await login());
const ITEMS = [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }];
const ADDRESS = "100 W Tehachapi Blvd, Tehachapi, CA 93561";
const getQuote = (extra = {}) => call("POST", "/pickup/delivery", { address: ADDRESS, instructions: "Gate 12", items: ITEMS, tip: { kind: "percent", value: 15 }, deliverAt: "17:30", ...extra });
const order = (quote, extra = {}) => ({
  items: ITEMS, deliverAt: "17:30", name: "Maria Lopez", phone: "(661) 555-0100", email: "maria@example.com", notes: "", tip: { kind: "percent", value: 15 }, website: "",
  fulfillment: "delivery", address: ADDRESS, instructions: "Gate 12", deliveryQuote: quote, ...extra,
});
const later = (minutes) => new Date(Date.parse(NOW) + minutes * 60e3);

/* ---------- the price ---------- */

nodeTest("the customer pays DoorDash's fee rounded up to the next dollar", () => {
  assert.equal(deliveryCharge(975), 10);
  assert.equal(deliveryCharge(1000), 10);
  assert.equal(deliveryCharge(1001), 11);
  assert.equal(deliveryCharge(0), 0);
});

nodeTest("delivery is added after tax, and the tip is the driver's", () => {
  const live = PRICED;
  const plain = pickupTotals(DATA, live, ITEMS, { kind: "percent", value: 15 });
  const withDelivery = pickupTotals(DATA, live, ITEMS, { kind: "percent", value: 15 }, null, { fee: 10 });
  assert.equal(plain.subtotal, 66);
  assert.equal(withDelivery.tip, plain.tip, "the tip is on the food, not the delivery");
  assert.equal(withDelivery.deliveryFee, 10);
  assert.equal(withDelivery.tax, plain.tax);
  assert.equal(withDelivery.total, plain.total + 10);
  assert.equal(withDelivery.tipLabel, "Dasher tip (15%)");
  assert.equal(plain.tipLabel, "Tip (15%)");
});

nodeTest("Clover's payment page lists delivery on its own, untaxed, and the driver's tip", () => {
  const tax = { id: "T", name: "Sales tax", rate: 825000 };
  const lines = checkoutLines({ items: [{ name: "Lasagna", qty: 1, amount: 26 }], subtotal: 26, discount: 0, tip: 3.9, delivery: { charge: 10 } }, tax);
  const del = lines.find((l) => l.name === "Delivery (DoorDash)");
  assert.equal(del.price, 1000);
  assert.equal(del.taxRates, undefined);
  assert.ok(lines.find((l) => l.name === "Dasher tip"));
});

/* ---------- the owners' switch ---------- */

test("delivery is off until the owners turn it on, and only with the DoorDash keys", async () => {
  let [, s] = await call("GET", "/status");
  assert.equal(s.delivery, false);
  let [st, r] = await getQuote();
  assert.equal(st, 400);
  assert.match(r.error, /isn't available/);

  await turnOn();
  [, s] = await call("GET", "/status");
  assert.equal(s.delivery, true);

  for (const k of Object.keys(KEYS)) delete env[k];
  [, s] = await call("GET", "/status");
  assert.equal(s.delivery, false);
  [st, r] = await call("POST", "/kitchen/action", { action: "delivery", on: true }, await login());
  assert.equal(st, 400);
  assert.match(r.error, /DoorDash keys/);
});

test("kitchen staff can't turn delivery on", async () => {
  const [st] = await call("POST", "/kitchen/action", { action: "delivery", on: true }, await login("246810"));
  assert.equal(st, 403);
});

/* ---------- the pickup page's price ---------- */

test("a delivery price: DoorDash is asked from the restaurant to the address, and the fee is rounded up", async () => {
  await turnOn();
  const [st, q] = await getQuote();
  assert.equal(st, 200);
  assert.equal(q.fee, 10);
  assert.match(q.quote, /^PF-Q-/);
  assert.equal(q.dropoffLabel, "around 5:30 PM", "when they asked for it");
  assert.equal(q.readyTime, "17:10", "the kitchen's: 5:30 less 20 minutes (how far isn't known here)");
  const c = dd.calls.at(-1);
  assert.equal(c.body.pickup_address, "209 S Green St, Tehachapi, CA 93561");
  assert.equal(c.body.dropoff_address, ADDRESS);
  assert.equal(c.body.dropoff_instructions, "Gate 12");
  assert.ok(c.body.pickup_time, "a later pickup time goes to DoorDash");
  assert.equal(new Date(c.body.pickup_time).toISOString(), "2026-12-02T01:10:00.000Z"); // 5:10 PM in Tehachapi
});

test("an address DoorDash can't deliver to says so, in words for the customer", async () => {
  await turnOn();
  dd.refuse = true;
  const [st, r] = await getQuote();
  assert.equal(st, 400);
  assert.equal(r.error, "DoorDash can't deliver to that address. Please check it, or choose pickup.");
  const [st2, r2] = await getQuote({ address: "Main St" });
  assert.equal(st2, 400);
  assert.match(r2.error, /street number/);
});

/* ---------- the order ---------- */

test("a delivery order: the quote's price, booked with DoorDash right away in test mode, tip to the driver", async () => {
  await turnOn();
  const [, q] = await getQuote();
  const [st, done] = await call("POST", "/pickup", order(q.quote));
  assert.equal(st, 200, JSON.stringify(done));
  assert.equal(done.delivery.charge, 10);
  assert.equal(done.delivery.booked, true);
  assert.equal(done.delivery.trackingUrl, `https://track.doordash.test/${q.quote}`);
  assert.equal(Math.round((done.subtotal - (done.discount || 0) + done.tax + done.tip + 10) * 100), Math.round(done.total * 100));
  assert.match(done.tipLabel, /^Dasher tip/);

  // The quote was accepted, with the tip in cents and the customer's phone
  const acc = dd.calls.find((c) => c.path.endsWith("/accept"));
  assert.equal(acc.body.tip, Math.round(done.tip * 100));
  assert.equal(acc.body.dropoff_phone_number, "+16615550100");

  // The ticket and the emails say it's a delivery, and where to
  assert.match(done.ticket[0], /^DOORDASH DELIVERY/);
  assert.ok(done.ticket.some((l) => l.includes("Deliver to:")));
  assert.ok(done.ticket.some((l) => l.startsWith("Delivery")));
  const toKitchen = sent.find((m) => m.subject.includes("Delivery order"));
  assert.ok(toKitchen, "the restaurant's email says delivery");
  const toCustomer = sent.find((m) => m.to[0] === "maria@example.com");
  assert.match(toCustomer.subject, /delivery order .*arriving around 5:30 PM/);
  assert.ok(toCustomer.html.includes("Track your delivery"));

  // The kitchen app: the owners see the money, kitchen staff only where it goes and how it's doing
  const [, owner] = await call("GET", "/kitchen/state", null, await login());
  const o = owner.orders.find((x) => x.number === done.number);
  assert.equal(o.delivery.status, "booked");
  assert.equal(o.delivery.charge, 10);
  const [, staff] = await call("GET", "/kitchen/state", null, await login("246810"));
  const k = staff.orders.find((x) => x.number === done.number);
  assert.equal(k.delivery.address, ADDRESS);
  assert.equal(k.delivery.charge, undefined);
  assert.equal(k.delivery.fee, undefined);
});

test("an order can't change the delivery price: it's the quote's, and the quote must be for this address", async () => {
  await turnOn();
  const [, q] = await getQuote();
  let [st, r] = await call("POST", "/pickup", order(q.quote, { address: "200 Other St, Tehachapi, CA 93561" }));
  assert.equal(st, 400);
  assert.match(r.error, /delivery price again/);
  [st, r] = await call("POST", "/pickup", order("PF-Q-MADEUP"));
  assert.equal(st, 400);
});

test("an old quote is asked again: the same price goes ahead, a new price comes back to the customer first", async () => {
  await turnOn();
  const [, q] = await getQuote();
  env.TEST_NOW = later(4.5).toISOString();
  // Same price: the order goes ahead on the new quote
  let [st, done] = await call("POST", "/pickup", order(q.quote));
  assert.equal(st, 200, JSON.stringify(done));
  assert.equal(done.delivery.charge, 10);

  // A new price: not placed; the page gets the new quote to show
  env.TEST_NOW = NOW;
  const [, q2] = await getQuote();
  env.TEST_NOW = later(4.5).toISOString();
  dd.fee = 1150;
  let r;
  [st, r] = await call("POST", "/pickup", order(q2.quote));
  assert.equal(st, 409);
  assert.equal(r.deliveryChanged, true);
  assert.equal(r.quote.fee, 12);
  assert.match(r.error, /now \$12 \(it was \$10\)/);
});

/* ---------- booking after payment ---------- */

async function placedOrder() {
  await turnOn();
  const [, q] = await getQuote();
  dd.acceptFails = true; // leave it unbooked, as if it were waiting for payment
  const [, done] = await call("POST", "/pickup", order(q.quote));
  dd.acceptFails = false;
  const o = await getOrder(env, Number(done.number.slice(2)) - 1000);
  return o;
}

test("booked after the quote ran out: up to $2 more is covered by the restaurant", async () => {
  const o = await placedOrder();
  assert.equal(o.delivery.status, "failed"); // the quote was refused above, then asked again and refused
  o.delivery.status = "quoted";
  dd.fee = 975 + 150;
  const d = await bookDelivery(env, o, later(10));
  assert.equal(d.status, "booked");
  assert.equal(d.extra, 150);
  assert.equal(d.bookedFee, 1125);
  assert.ok(EXTRA_OK_CENTS >= 150);
});

test("more than $2 over waits for the owners, then Book anyway books it", async () => {
  const o = await placedOrder();
  o.delivery.status = "quoted";
  dd.fee = 975 + 300;
  const d = await bookDelivery(env, o, later(10));
  assert.equal(d.status, "needs_ok");
  assert.equal(d.pending.fee, 1275);
  assert.ok(!dd.calls.some((c) => c.path.endsWith(`/${d.pending.id}/accept`)), "not booked by itself");

  // Kitchen staff can't; the owners can
  let [st] = await call("POST", "/kitchen/action", { action: "delivery.book", id: o.id }, await login("246810"));
  assert.equal(st, 403);
  let r;
  [st, r] = await call("POST", "/kitchen/action", { action: "delivery.book", id: o.id }, await login());
  assert.equal(st, 200, JSON.stringify(r));
  const after = await getOrder(env, o.id);
  assert.equal(after.delivery.status, "booked");
  assert.equal(after.delivery.extra, 300);
  assert.equal(after.delivery.bookedBy, "Mom");
});

test("a booking that fails waits in the kitchen app, and Book with DoorDash tries again", async () => {
  const o = await placedOrder();
  assert.equal(o.delivery.status, "failed");
  assert.match(o.delivery.error, /expired/);
  const [st] = await call("POST", "/kitchen/action", { action: "delivery.book", id: o.id }, await login());
  assert.equal(st, 200);
  assert.equal((await getOrder(env, o.id)).delivery.status, "booked");
});

/* ---------- after it's booked: DoorDash's notices, asking DoorDash, cancelling ---------- */

/** A delivery order placed and booked with DoorDash (test mode books it right away) */
async function bookedOrder(extra = {}) {
  await turnOn();
  const [, q] = await getQuote();
  const [st, done] = await call("POST", "/pickup", order(q.quote, extra));
  assert.equal(st, 200, JSON.stringify(done));
  const o = await getOrder(env, Number(done.number.slice(2)) - 1000);
  assert.equal(o.delivery.status, "booked");
  return o;
}
const fresh = async (o) => getOrder(env, o.id);
/** A notice from DoorDash, as its servers send it (no website, the key in Authorization) */
async function notice(body, auth) {
  const headers = { "Content-Type": "application/json" };
  if (auth !== undefined) headers.Authorization = auth;
  const r = await worker.fetch(new Request("https://w.example/doordash/webhook", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }), env, ctx());
  return [r.status, await r.text()];
}
const ownerState = async () => (await call("GET", "/kitchen/state", null, await login()))[1];
const ddGets = () => dd.calls.filter((c) => c.method === "GET" && c.path.startsWith("/drive/v2/deliveries/")).length;

test("DoorDash's notices: only with the key from Settings, and the order follows the driver", async () => {
  const o = await bookedOrder();
  const id = o.delivery.id;
  // The owners see where DoorDash should send them, and the key; kitchen staff don't
  const s = await ownerState();
  assert.equal(s.doordashWebhook.url, "https://perfettotehachapi.com/api/doordash/webhook");
  assert.match(s.doordashWebhook.key, /^pfdd_[\w-]{32}$/);
  const [, staff] = await call("GET", "/kitchen/state", null, await login("246810"));
  assert.equal(staff.doordashWebhook, undefined);
  const key = s.doordashWebhook.key;

  // No key, or the wrong one: turned away, nothing changes
  assert.equal((await notice({ event_name: "DASHER_PICKED_UP", external_delivery_id: id }))[0], 401);
  assert.equal((await notice({ event_name: "DASHER_PICKED_UP", external_delivery_id: id }, "pfdd_wrong"))[0], 401);
  assert.equal((await notice({ event_name: "DASHER_PICKED_UP", external_delivery_id: id }, "Bearer " + key.slice(0, -1)))[0], 401);
  assert.equal((await fresh(o)).status, "new");

  // A driver took it: their name and when they'll be at the restaurant, for the kitchen too
  let [st, text] = await notice({ event_name: "DASHER_CONFIRMED", external_delivery_id: id, dasher_name: "Sam", pickup_time_estimated: "2026-12-02T01:12:00Z" }, key);
  assert.equal(st, 200, text);
  let d = (await fresh(o)).delivery;
  assert.equal(d.ddStatus, "confirmed");
  assert.equal(d.dasher, "Sam");
  const [, staff2] = await call("GET", "/kitchen/state", null, await login("246810"));
  const k = staff2.orders.find((x) => x.id === o.id).delivery;
  assert.equal(k.dasher, "Sam");
  assert.equal(k.pickupAt, "2026-12-02T01:12:00Z");

  // The driver has the food ("Bearer " in front of the key works too): the order is picked up
  [st] = await notice({ event_name: "DASHER_PICKED_UP", external_delivery_id: id }, "Bearer " + key);
  assert.equal(st, 200);
  assert.equal((await fresh(o)).status, "picked_up");
  assert.equal((await fresh(o)).delivery.ddStatus, "picked_up");

  // Standard Basic authentication (base64 of "name:key") works too, but not with a wrong key
  const b64 = (t) => Buffer.from(t).toString("base64");
  assert.equal((await notice({ event_name: "DASHER_ENROUTE_TO_DROPOFF", external_delivery_id: id }, "Basic " + b64("perfetto:" + key)))[0], 200);
  assert.equal((await fresh(o)).delivery.ddStatus, "enroute_to_dropoff");
  assert.equal((await notice({ event_name: "DASHER_ENROUTE_TO_DROPOFF", external_delivery_id: id }, "Basic " + b64("perfetto:pfdd_wrong")))[0], 401);
  assert.equal((await notice({ event_name: "DASHER_ENROUTE_TO_DROPOFF", external_delivery_id: id }, "Basic " + b64(key.slice(1))))[0], 401);

  // A notice that comes late never takes it back
  await notice({ event_name: "DASHER_CONFIRMED", external_delivery_id: id }, key);
  assert.equal((await fresh(o)).delivery.ddStatus, "enroute_to_dropoff");
  await notice({ event_name: "DASHER_DROPPED_OFF", external_delivery_id: id }, key);
  assert.equal((await fresh(o)).delivery.ddStatus, "delivered");
  await notice({ event_name: "DELIVERY_CANCELLED", external_delivery_id: id }, key);
  d = (await fresh(o)).delivery;
  assert.equal(d.ddStatus, "delivered", "a delivered order stays delivered");
  assert.equal(d.status, "booked");

  // Someone else's delivery, or no delivery at all: thanked, so DoorDash doesn't keep sending it
  assert.deepEqual(await notice({ event_name: "DASHER_CONFIRMED", external_delivery_id: "PF-NOT-OURS" }, key), [200, "Not ours"]);
  assert.deepEqual(await notice({ event_name: "DASHER_CONFIRMED" }, key), [200, "No delivery"]);
  assert.equal((await notice("not json", key))[0], 400);

  // Where the DoorDash keys aren't saved (the real website for now), nothing here answers
  for (const name of Object.keys(KEYS)) delete env[name];
  assert.equal((await notice({ event_name: "DASHER_CONFIRMED", external_delivery_id: id }, key))[0], 503);
});

test("the webhook key comes from the signing secret: a new secret makes a new key, and DOORDASH_WEBHOOK_SECRET is used if it's saved", async () => {
  const k1 = await webhookKey(env);
  assert.equal(await webhookKey(env), k1, "the same every time");
  assert.equal(await webhookKey({ ...env, DOORDASH_SIGNING_SECRET: crypto.randomBytes(32).toString("base64url") }) === k1, false);
  assert.equal(await webhookKey({ ...env, DOORDASH_WEBHOOK_SECRET: " my-own-key " }), "my-own-key");
  assert.equal(await webhookKey({}), "");
  // DoorDash's notices then need that key
  env.DOORDASH_WEBHOOK_SECRET = "my-own-key";
  const o = await bookedOrder();
  assert.equal((await notice({ event_name: "DASHER_CONFIRMED", external_delivery_id: o.delivery.id }, k1))[0], 401);
  assert.equal((await notice({ event_name: "DASHER_CONFIRMED", external_delivery_id: o.delivery.id }, "my-own-key"))[0], 200);
});

test("DoorDash cancelled the delivery: it waits for the owners again, and Book with DoorDash books a new one", async () => {
  const o = await bookedOrder();
  const key = (await ownerState()).doordashWebhook.key;
  await notice({ event_name: "DELIVERY_CANCELLED", external_delivery_id: o.delivery.id, cancellation_reason: "dasher_not_available" }, key);
  const d = (await fresh(o)).delivery;
  assert.equal(d.status, "failed");
  assert.equal(d.ddStatus, "cancelled");
  assert.equal(d.error, "DoorDash cancelled the delivery (dasher not available)");
  assert.equal((await fresh(o)).status, "new", "the order itself is still on");

  const [st, r] = await call("POST", "/kitchen/action", { action: "delivery.book", id: o.id }, await login());
  assert.equal(st, 200, JSON.stringify(r));
  const again = (await fresh(o)).delivery;
  assert.equal(again.status, "booked");
  assert.notEqual(again.id, o.delivery.id, "a new delivery, with a new id");
  assert.equal(again.ddStatus, "created");
  assert.equal(again.error, null);
  // The old delivery's notices no longer touch the order
  assert.deepEqual(await notice({ event_name: "DELIVERY_RETURNED", external_delivery_id: o.delivery.id }, key), [200, "Not ours"]);
  assert.equal((await fresh(o)).delivery.ddStatus, "created");
});

test("while the kitchen app is open (and every minute on the schedule), the website asks DoorDash itself, every couple of minutes at most", async () => {
  const o = await bookedOrder();
  const id = o.delivery.id;
  dd.status.set(id, "enroute_to_pickup");
  dd.dasher = "Ana";
  // Just booked: not yet
  env.TEST_NOW = later(1).toISOString();
  await ownerState();
  assert.equal(ddGets(), 0);
  // A couple of minutes on: asked once, and the order shows it
  env.TEST_NOW = later(3).toISOString();
  await ownerState();
  assert.equal(ddGets(), 1);
  let d = (await fresh(o)).delivery;
  assert.equal(d.ddStatus, "enroute_to_pickup");
  assert.equal(d.dasher, "Ana");
  assert.equal(d.pickupAt, "2026-12-02T01:12:00Z");
  // Many phones refreshing at once don't ask again
  await ownerState();
  await call("GET", "/kitchen/state", null, await login("246810"));
  assert.equal(ddGets(), 1);

  // The every-minute schedule asks too (the real website, where the kitchen app may be closed)
  dd.status.set(id, "picked_up");
  env.TEST_NOW = later(6).toISOString();
  const c = ctx();
  await worker.scheduled({ cron: "* * * * *", scheduledTime: Date.parse(env.TEST_NOW) }, env, c);
  await c.done();
  assert.equal(ddGets(), 2);
  assert.equal((await fresh(o)).status, "picked_up");

  // Delivered: nothing more to ask about
  dd.status.set(id, "delivered");
  env.TEST_NOW = later(9).toISOString();
  await ownerState();
  assert.equal((await fresh(o)).delivery.ddStatus, "delivered");
  env.TEST_NOW = later(15).toISOString();
  await ownerState();
  assert.equal(ddGets(), 3);

  // DoorDash not answering just waits for the next time
  const o2 = await bookedOrder({ deliverAt: "18:00" });
  dd.status.delete(o2.delivery.id);
  env.TEST_NOW = later(20).toISOString();
  assert.equal(await refreshDeliveries(env, later(20)), 1);
  assert.equal((await fresh(o2)).delivery.status, "booked");
  assert.equal(await refreshDeliveries(env, later(21)), 0, "not again for a couple of minutes");
});

test("cancelling a delivery order cancels the DoorDash delivery first, and it can be booked again if the order comes back", async () => {
  const o = await bookedOrder();
  let [st, r] = await call("POST", "/kitchen/action", { action: "order.status", id: o.id, status: "cancelled" }, await login("246810"));
  assert.equal(st, 403, "kitchen staff can't cancel");
  assert.equal(dd.calls.filter((c) => c.method === "PUT").length, 0);

  [st, r] = await call("POST", "/kitchen/action", { action: "order.status", id: o.id, status: "cancelled" }, await login());
  assert.equal(st, 200, JSON.stringify(r));
  assert.match(r.done, /^Marked P-\d+ cancelled, cancelled the DoorDash delivery$/);
  const put = dd.calls.find((c) => c.method === "PUT");
  assert.equal(put.path, `/drive/v2/deliveries/${o.delivery.id}/cancel`);
  let d = (await fresh(o)).delivery;
  assert.equal(d.status, "cancelled");
  assert.equal(d.ddStatus, "cancelled");
  // Cancelling again doesn't ask DoorDash again
  await call("POST", "/kitchen/action", { action: "order.status", id: o.id, status: "cancelled" }, await login());
  assert.equal(dd.calls.filter((c) => c.method === "PUT").length, 1);

  // Brought back (a test order: nothing was refunded): Book with DoorDash books a new delivery
  [st, r] = await call("POST", "/kitchen/action", { action: "order.status", id: o.id, status: "new" }, await login());
  assert.equal(st, 200, JSON.stringify(r));
  [st, r] = await call("POST", "/kitchen/action", { action: "delivery.book", id: o.id }, await login());
  assert.equal(st, 200, JSON.stringify(r));
  d = (await fresh(o)).delivery;
  assert.equal(d.status, "booked");
  assert.notEqual(d.id, o.delivery.id);
  assert.equal(d.cancelledAt, null);
});

test("once a driver is on it, cancelling says DoorDash may still charge; one DoorDash won't cancel is still cancelled here, with what to do", async () => {
  const o = await bookedOrder();
  const key = (await ownerState()).doordashWebhook.key;
  await notice({ event_name: "DASHER_CONFIRMED", external_delivery_id: o.delivery.id, dasher_name: "Sam" }, key);
  let [, r] = await call("POST", "/kitchen/action", { action: "order.status", id: o.id, status: "cancelled" }, await login());
  assert.match(r.done, /a Dasher was already on it, so DoorDash may still charge for it/);

  const o2 = await bookedOrder({ deliverAt: "18:00" });
  await notice({ event_name: "DASHER_PICKED_UP", external_delivery_id: o2.delivery.id }, key);
  dd.cancelFails = true;
  let st;
  [st, r] = await call("POST", "/kitchen/action", { action: "order.status", id: o2.id, status: "cancelled" }, await login());
  assert.equal(st, 200, JSON.stringify(r));
  assert.match(r.done, /DoorDash didn't cancel the delivery \(Delivery cannot be cancelled after the Dasher has picked up\): call DoorDash support/);
  const after = await fresh(o2);
  assert.equal(after.status, "cancelled");
  assert.equal(after.delivery.status, "booked");
  assert.match(after.delivery.cancelError, /cannot be cancelled/);
  // The owners' card says so too
  const [, staff] = await call("GET", "/kitchen/state", null, await login("246810"));
  assert.match(staff.orders.find((x) => x.id === o2.id).delivery.cancelError, /cannot be cancelled/);
});

test("a delivered order cancelled later (a refund) doesn't ask DoorDash, and one not booked yet just won't be", async () => {
  const o = await bookedOrder();
  const key = (await ownerState()).doordashWebhook.key;
  await notice({ event_name: "DASHER_DROPPED_OFF", external_delivery_id: o.delivery.id }, key);
  const [, r] = await call("POST", "/kitchen/action", { action: "order.status", id: o.id, status: "cancelled" }, await login());
  assert.match(r.done, /^Marked P-\d+ cancelled$/);
  assert.equal(dd.calls.filter((c) => c.method === "PUT").length, 0);

  // Waiting for the owners' OK on a higher price: cancelled with the order, never booked
  const [, q] = await getQuote({ deliverAt: "18:00" });
  dd.acceptFails = true;
  const [, done] = await call("POST", "/pickup", order(q.quote, { deliverAt: "18:00" }));
  dd.acceptFails = false;
  const waiting = await getOrder(env, Number(done.number.slice(2)) - 1000);
  waiting.delivery.status = "quoted";
  dd.fee = 975 + 500;
  assert.equal((await bookDelivery(env, waiting, later(10))).status, "needs_ok");
  await call("POST", "/kitchen/action", { action: "order.status", id: waiting.id, status: "cancelled" }, await login());
  assert.equal(dd.calls.filter((c) => c.method === "PUT").length, 0);
  const d = (await fresh(waiting)).delivery;
  assert.equal(d.status, "cancelled");
  assert.equal(d.pending, null);
  assert.ok(!dd.calls.some((c) => c.path.endsWith(`/${waiting.delivery.pending?.id}/accept`)));
});

/* ---------- free delivery: a promo code ---------- */

nodeTest("a free-delivery code takes nothing off the food: the delivery is free at its minimum, and on a pickup order it does nothing", () => {
  const live = PRICED;
  const items = [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }]; // $66
  const code = { type: "delivery", value: 0, min: 50 };
  const tip = { kind: "percent", value: 15 };
  const paid = pickupTotals(DATA, live, items, tip, null, { fee: 10 });
  const free = pickupTotals(DATA, live, items, tip, code, { fee: 10 });
  assert.equal(free.subtotal, 66);
  assert.equal(free.discount, 0);
  assert.equal(free.tax, paid.tax, "the tax is on the food, as before");
  assert.equal(free.deliveryFree, true);
  assert.equal(free.deliveryFee, 0);
  assert.equal(free.total, Math.round((paid.total - 10) * 100) / 100);
  assert.equal(free.tipLabel, "Dasher tip (15%)");
  // Below the minimum: how much more to add, and the delivery isn't free
  const short = pickupTotals(DATA, live, items, tip, { ...code, min: 80 }, { fee: 10 });
  assert.equal(short.promoShort, 14);
  assert.equal(short.deliveryFree, false);
  assert.equal(short.deliveryFee, 10);
  // On a pickup order: nothing off, and the page asks for delivery
  const pickup = pickupTotals(DATA, live, items, tip, code);
  assert.equal(pickup.discount, 0);
  assert.equal(pickup.promoShort, 0);
  assert.equal(pickup.promoNeedsDelivery, true);
  assert.equal(pickup.total, pickupTotals(DATA, live, items, tip).total);
  assert.equal(free.promoNeedsDelivery, false);
});

nodeTest("a free-delivery code in words, and Clover's payment page without a delivery line when it's free", () => {
  assert.equal(promoLabel({ type: "delivery", value: 0, min: 50 }), "Free delivery");
  assert.equal(promoText({ type: "delivery", value: 0, min: 50 }), "Free delivery on an order of $50 or more");
  assert.equal(promoText({ type: "delivery", value: 0, min: 0 }), "Free delivery on a delivery order");
  const tax = { id: "T", name: "Sales tax", rate: 825000 };
  const lines = checkoutLines({ items: [{ name: "Lasagna", qty: 1, amount: 26 }], subtotal: 26, discount: 0, tip: 3.9, delivery: { charge: 0, free: true } }, tax);
  assert.equal(lines.find((l) => /Delivery/.test(l.name)), undefined);
  assert.ok(lines.find((l) => l.name === "Dasher tip"));
});

/** The owners make Maria a free-delivery code (min $50); returns the code */
async function freeCode(min = 50, send = false) {
  const [st, r] = await call("POST", "/kitchen/action", { action: "code.gift", email: "maria@example.com", name: "Maria Lopez", offer: { type: "delivery", value: 0, min, validDays: 30 }, send }, await login());
  assert.equal(st, 200, JSON.stringify(r));
  return /PF-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(r.done)[0];
}

test("a free-delivery code: only while delivery is on, only on a delivery order of its minimum, and the restaurant pays DoorDash", async () => {
  // Not while delivery is off
  const [st0, r0] = await call("POST", "/kitchen/action", { action: "code.gift", email: "maria@example.com", offer: { type: "delivery", value: 0, min: 50, validDays: 30 } }, await login());
  assert.equal(st0, 400);
  assert.match(r0.error, /once delivery is on/);
  await turnOn();
  sent = [];
  const code = await freeCode(50, true);
  // The email says it's for delivery
  const mail = sent.find((m) => m.to[0] === "maria@example.com");
  assert.equal(mail.subject, "Maria, here's free delivery on your next order");
  assert.match(mail.text, /Free delivery on an order of \$50 or more/);
  assert.match(mail.text, /on a delivery order placed online/);
  assert.ok(mail.html.includes("Order delivery"));

  // Apply at checkout: the code is good, nothing off the food
  const [cs, checked] = await call("POST", "/pickup/promo", { code, email: "maria@example.com", items: ITEMS, tip: { kind: "percent", value: 15 } });
  assert.equal(cs, 200, JSON.stringify(checked));
  assert.equal(checked.promo.type, "delivery");
  assert.equal(checked.promo.text, "Free delivery on an order of $50 or more");
  assert.equal(checked.discount, 0);

  // A pickup order with it: choose delivery first
  const pickupOrder = { ...order(null), fulfillment: "pickup", pickupTime: "17:15", address: "", instructions: "", deliveryQuote: undefined, promo: code };
  let [st, r] = await call("POST", "/pickup", pickupOrder);
  assert.equal(st, 400);
  assert.equal(r.error, "That code is for free delivery. Choose delivery to use it, or remove the code.");
  assert.equal(r.promo, true);

  // Under $50: add more first
  const small = [{ id: "caesar-salad", qty: 1 }];
  const [, qs] = await getQuote({ items: small });
  [st, r] = await call("POST", "/pickup", order(qs.quote, { items: small, promo: code }));
  assert.equal(st, 400);
  assert.equal(r.error, "Free delivery is for orders of $50 or more. Add $36 more, or remove the code.");

  // $66: delivery's free to the customer; DoorDash is still booked, at its price
  const [, q] = await getQuote();
  [st, r] = await call("POST", "/pickup", order(q.quote, { promo: code }));
  assert.equal(st, 200, JSON.stringify(r));
  assert.equal(r.delivery.free, true);
  assert.equal(r.delivery.charge, 0);
  assert.equal(r.discount, 0);
  assert.equal(Math.round((r.subtotal + r.tax + r.tip) * 100), Math.round(r.total * 100), "nothing for delivery in the total");
  assert.ok(dd.calls.some((c) => c.path === `/drive/v2/quotes/${q.quote}/accept`), "booked with DoorDash");
  const o = await getOrder(env, Number(r.number.slice(2)) - 1000);
  assert.equal(o.delivery.quoteCharge, 10);
  assert.equal(o.delivery.bookedFee, 975);
  assert.equal(o.promo_code, code.replace(/-/g, ""));
  // The ticket and the customer's email say free
  assert.ok(r.ticket.some((l) => /^Delivery \(promo PF-/.test(l) && l.endsWith("FREE")), r.ticket.join("\n"));
  const toCustomer = sent.find((m) => m.to[0] === "maria@example.com" && /delivery order/.test(m.subject));
  assert.match(toCustomer.text, /Delivery: FREE \(code PF-/);
  assert.ok(toCustomer.html.includes("free with code"));

  // Used once
  const [us, used] = await call("POST", "/pickup/promo", { code, email: "maria@example.com", items: ITEMS });
  assert.equal(us, 400);
  assert.match(used.error, /already been used/);

  // History: what delivery brought in and what it cost (the free one is the restaurant's)
  const [, hist] = await call("GET", "/kitchen/history?from=2026-12-01&to=2026-12-01&q=", null, await login());
  assert.deepEqual(hist.delivery, { orders: 1, free: 1, charged: 0, cost: 9.75, covered: 9.75 });

  // A cancelled order gives the code back
  await call("POST", "/kitchen/action", { action: "order.status", id: o.id, status: "cancelled" }, await login());
  assert.equal((await call("POST", "/pickup/promo", { code, email: "maria@example.com", items: ITEMS }))[0], 200);
});

test("free delivery: a new DoorDash price needn't go back to the customer, it's free to them either way", async () => {
  await turnOn();
  const code = await freeCode();
  const [, q] = await getQuote();
  env.TEST_NOW = later(4.5).toISOString();
  dd.fee = 1150;
  const [st, r] = await call("POST", "/pickup", order(q.quote, { promo: code }));
  assert.equal(st, 200, JSON.stringify(r));
  assert.equal(r.delivery.free, true);
  const o = await getOrder(env, Number(r.number.slice(2)) - 1000);
  assert.equal(o.delivery.bookedFee, 1150);
  assert.equal(o.delivery.quoteCharge, 12);
});

test("delivery turned off: a free-delivery code says so instead of looking usable", async () => {
  await turnOn();
  const code = await freeCode();
  await call("POST", "/kitchen/action", { action: "delivery", on: false }, await login());
  const [st, r] = await call("POST", "/pickup/promo", { code, email: "maria@example.com", items: ITEMS });
  assert.equal(st, 400);
  assert.match(r.error, /free delivery, and we aren't delivering right now/);
});

nodeTest("what delivery cost and brought in: what customers paid, DoorDash's fees for the booked ones, and the difference", () => {
  const t = deliveryTally([
    { delivery: { charge: 10, status: "booked", bookedFee: 975 } }, // rounded up: 25 cents over
    { delivery: { charge: 0, free: true, status: "booked", bookedFee: 1150 } }, // free with a code
    { delivery: { charge: 10, status: "booked", bookedFee: 1125 } }, // went up $1.50 before booking
    { delivery: { charge: 10, status: "failed" } }, // never booked: no DoorDash fee
    { subtotal: 20 }, // a pickup order
  ]);
  assert.deepEqual(t, { orders: 4, free: 1, charged: 30, cost: 32.5, covered: 2.5 });
  assert.deepEqual(deliveryTally([]), { orders: 0, free: 0, charged: 0, cost: 0, covered: 0 });
});

test("the order is marked picked up once, when the driver takes the food: an owner's Undo stays undone", async () => {
  const o = await bookedOrder();
  const key = (await ownerState()).doordashWebhook.key;
  await notice({ event_name: "DASHER_PICKED_UP", external_delivery_id: o.delivery.id }, key);
  assert.equal((await fresh(o)).status, "picked_up");
  // Undo (tapped by mistake, say): later news from DoorDash, and its own checks, leave it alone
  await call("POST", "/kitchen/action", { action: "order.status", id: o.id, status: "ready" }, await login());
  await notice({ event_name: "DASHER_ENROUTE_TO_DROPOFF", external_delivery_id: o.delivery.id }, key);
  dd.status.set(o.delivery.id, "enroute_to_dropoff");
  env.TEST_NOW = later(5).toISOString();
  await ownerState();
  assert.equal((await fresh(o)).status, "ready");
  assert.equal((await fresh(o)).delivery.ddStatus, "enroute_to_dropoff");
});
