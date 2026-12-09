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
import { bookDelivery, EXTRA_OK_CENTS } from "../../../worker/src/deliveries.js";
import { checkoutLines } from "../../../worker/src/clover.js";
import { getOrder } from "../../../worker/src/store.js";
import { deliveryCharge, pickupTotals } from "../../src/lib/pickup.js";
import { PERFETTO as DATA } from "../../src/lib/menu-data.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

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
  if (u.host === "api.resend.com") { sent.push(body); return json({ id: "x" }); }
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
    return json({ external_delivery_id: q.external_delivery_id, delivery_status: "created", fee: q.fee, tip: body?.tip || 0, tracking_url: `https://track.doordash.test/${q.external_delivery_id}`, dropoff_time_estimated: "2026-12-02T01:45:00Z" });
  }
  return json({ message: "Not found" }, 404);
};

beforeEach(() => {
  sent = [];
  dd = { calls: [], quotes: new Map(), fee: 975, refuse: false, acceptFails: false };
  env = {
    DB: hasSqlite ? fakeD1() : null,
    KITCHEN_PIN: "246810", OWNER_PIN: "975310",
    RESEND_API_KEY: "re_test",
    CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
    ALLOWED_ORIGINS: ORIGIN, PICKUP_MODE: "test", TEST_NOW: NOW, PHOTON_BASE: "https://photon.test",
    ...KEYS,
  };
});

const call = async (method, path, body, token) => {
  const headers = { Origin: ORIGIN, "Content-Type": "application/json", "CF-Connecting-IP": "1.2.3.4" };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return [r.status, await r.json()];
};
const login = async (pin = "975310") => (await call("POST", "/kitchen/login", { pin, name: "Mom" }))[1].token;
const turnOn = async () => call("POST", "/kitchen/action", { action: "delivery", on: true }, await login());
const ITEMS = [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }];
const ADDRESS = "100 W Tehachapi Blvd, Tehachapi, CA 93561";
const getQuote = (extra = {}) => call("POST", "/pickup/delivery", { address: ADDRESS, instructions: "Gate 12", items: ITEMS, tip: { kind: "percent", value: 15 }, pickupTime: "17:15", ...extra });
const order = (quote, extra = {}) => ({
  items: ITEMS, pickupTime: "17:15", name: "Maria Lopez", phone: "(661) 555-0100", email: "maria@example.com", notes: "", tip: { kind: "percent", value: 15 }, website: "",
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
  const live = { menu: null };
  const plain = pickupTotals(DATA, live, [], { kind: "percent", value: 15 });
  const withDelivery = pickupTotals(DATA, live, [], { kind: "percent", value: 15 }, null, { fee: 10 });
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
  assert.equal(q.dropoffLabel, "5:45 PM");
  const c = dd.calls.at(-1);
  assert.equal(c.body.pickup_address, "209 S Green St, Tehachapi, CA 93561");
  assert.equal(c.body.dropoff_address, ADDRESS);
  assert.equal(c.body.dropoff_instructions, "Gate 12");
  assert.ok(c.body.pickup_time, "a later pickup time goes to DoorDash");
  assert.equal(new Date(c.body.pickup_time).toISOString(), "2026-12-02T01:15:00.000Z"); // 5:15 PM in Tehachapi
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
  assert.match(toCustomer.subject, /delivery order .*arriving about 5:45 PM/);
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
