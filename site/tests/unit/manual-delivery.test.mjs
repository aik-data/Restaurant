/*
 * Delivery booked by hand on DoorDash's website (DoorDash Drive On-Demand, no API approval
 * needed; worker/src/delivery-settings.js and deliveries.js), against an in-memory database and
 * a fake address search (Photon): the owners' fees by distance, too far for delivery (and asking
 * to be told when we deliver there), the order waiting in the kitchen app "to book" with
 * everything DoorDash's page asks for, staff marking it booked (what DoorDash charged, the
 * tracking link emailed to the customer), DoorDash cancelling, cancelling the order, free-delivery
 * codes, and Sales.
 * "Now" is Tuesday, December 1, 2026, 3 PM in Tehachapi.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import worker from "../../../worker/src/index.js";
import { deliveryTally, refreshDeliveries } from "../../../worker/src/deliveries.js";
import { DEFAULT_FEES, feeFor, milesBetween, readFees, RESTAURANT } from "../../../worker/src/delivery-settings.js";
import { getOrder } from "../../../worker/src/store.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });

const ORIGIN = "https://perfettotehachapi.com";
const NOW = "2026-12-01T23:00:00Z"; // 3 PM in Tehachapi
const KEYS = {
  DOORDASH_DEVELOPER_ID: "1a2b3c4d-1111-2222-3333-444455556666", DOORDASH_KEY_ID: "9f8e7d6c-aaaa-bbbb-cccc-ddddeeeeffff",
  DOORDASH_SIGNING_SECRET: crypto.randomBytes(32).toString("base64url"), DOORDASH_API_BASE: "https://doordash.test",
};

/* Addresses the fake Photon knows: [lat, lon, housenumber known] */
const PLACES = {
  "100 W Tehachapi Blvd, Tehachapi, CA 93561": [35.1322, -118.4505, true], // downtown: about 0.1 mi
  "20020 Sears Dr, Tehachapi, CA 93561": [35.142, -118.495, true], // Golden Hills: about 2.7 mi
  "900 Oak St, Tehachapi, CA 93561": [35.1309, -118.379, true], // about 4 mi
  "Highline Rd, Tehachapi, CA 93561": [35.1309, -118.5735, false], // a street, no house: about 7 mi
  "27821 Stallion Springs Dr, Tehachapi, CA 93561": [35.0935, -118.625, true], // Stallion Springs: about 10.3 mi
};
const NEAR = "100 W Tehachapi Blvd, Tehachapi, CA 93561";
const STALLION = "27821 Stallion Springs Dr, Tehachapi, CA 93561";

let sent, photon, ddCalls, env;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(String(url));
  const body = opts.body ? JSON.parse(opts.body) : null;
  if (u.host === "api.resend.com") { sent.push(...[body].flat()); return json(Array.isArray(body) ? { data: body.map(() => ({ id: "x" })) } : { id: "x" }); }
  if (u.host === "doordash.test") { ddCalls.push(u.pathname); return json({ message: "Not found" }, 404); }
  if (u.host === "photon.test") {
    photon.push(u.searchParams.get("q"));
    if (photon.down) return json({ message: "busy" }, 503);
    const p = PLACES[u.searchParams.get("q")];
    if (!p) return json({ features: [] });
    const [street] = u.searchParams.get("q").split(",");
    const m = /^(\d+)\s+(.+)$/.exec(street);
    return json({ features: [{ geometry: { type: "Point", coordinates: [p[1], p[0]] }, properties: { countrycode: "US", type: p[2] ? "house" : "street", ...(p[2] ? { housenumber: m[1], street: m[2] } : { name: street, street }), city: "Tehachapi", state: "California", postcode: "93561" } }] });
  }
  return json({ id: "x" });
};

beforeEach(() => {
  sent = [];
  photon = [];
  ddCalls = [];
  env = {
    DB: hasSqlite ? fakeD1() : null,
    KITCHEN_PIN: "246810", OWNER_PIN: "975310",
    RESEND_API_KEY: "re_test",
    CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
    ALLOWED_ORIGINS: ORIGIN, PICKUP_MODE: "test", TEST_NOW: NOW, PHOTON_BASE: "https://photon.test",
  };
});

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
const login = async (pin = "975310") => (await call("POST", "/kitchen/login", { pin, name: pin === "975310" ? "Mom" : "Luis" }))[1].token;
const act = async (a, pin) => call("POST", "/kitchen/action", a, await login(pin));
const turnOn = async () => {
  const [st, r] = await act({ action: "delivery", on: true });
  assert.equal(st, 200, JSON.stringify(r));
};
const ITEMS = [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }];
const getQuote = (address = NEAR, extra = {}) => call("POST", "/pickup/delivery", { address, instructions: "Gate 12", items: ITEMS, tip: { kind: "percent", value: 15 }, pickupTime: "17:15", ...extra });
const order = (quote, extra = {}) => ({
  items: ITEMS, pickupTime: "17:15", name: "Maria Lopez", phone: "(661) 555-0100", email: "maria@example.com", notes: "", tip: { kind: "percent", value: 15 }, website: "",
  fulfillment: "delivery", address: NEAR, instructions: "Gate 12", deliveryQuote: quote, ...extra,
});
/** A delivery order placed and in the kitchen app, to be booked by hand */
async function placed(extra = {}) {
  const [, q] = await getQuote(extra.address || NEAR);
  const [st, r] = await call("POST", "/pickup", order(q.quote, extra));
  assert.equal(st, 200, JSON.stringify(r));
  return getOrder(env, Number(r.number.slice(2)) - 1000);
}

/* ---------- distances and fees ---------- */

nodeTest("distances are straight-line miles from the restaurant, and the fee is the first distance it's within", () => {
  assert.ok(Math.abs(milesBetween(RESTAURANT, { lat: 35.142, lon: -118.495 }) - 2.7) < 0.15, "Golden Hills, as DoorDash measured it");
  assert.ok(Math.abs(milesBetween(RESTAURANT, { lat: 35.0935, lon: -118.625 }) - 10.3) < 0.3, "Stallion Springs");
  assert.equal(feeFor(DEFAULT_FEES, 0.1), 8);
  assert.equal(feeFor(DEFAULT_FEES, 3), 8);
  assert.equal(feeFor(DEFAULT_FEES, 3.1), 10);
  assert.equal(feeFor(DEFAULT_FEES, 7.5), 12);
  assert.equal(feeFor(DEFAULT_FEES, 7.6), null, "too far");
});

nodeTest("the owners' fees are checked: 1 to 5 distances, each farther, up to 25 miles, $0 to $50", () => {
  const refuse = (m) => { throw new Error(m); };
  assert.deepEqual(readFees([{ upTo: "3", fee: "7.99" }, { upTo: 6.04, fee: 11 }], refuse), [{ upTo: 3, fee: 7.99 }, { upTo: 6, fee: 11 }]);
  assert.throws(() => readFees([], refuse), /1 to 5/);
  assert.throws(() => readFees(Array.from({ length: 6 }, (_, i) => ({ upTo: i + 1, fee: 8 })), refuse), /1 to 5/);
  assert.throws(() => readFees([{ upTo: 5, fee: 8 }, { upTo: 3, fee: 10 }], refuse), /farther/);
  assert.throws(() => readFees([{ upTo: 30, fee: 8 }], refuse), /25 miles/);
  assert.throws(() => readFees([{ upTo: 5, fee: 60 }], refuse), /\$50/);
});

/* ---------- the owners' settings ---------- */

test("without the DoorDash keys, delivery is booked by hand: the owners turn it on and set the fees", async () => {
  let [, s] = await call("GET", "/status");
  assert.equal(s.delivery, false);
  await turnOn();
  [, s] = await call("GET", "/status");
  assert.equal(s.delivery, true);
  let [, state] = await call("GET", "/kitchen/state", null, await login());
  assert.equal(state.deliveryOn, true);
  assert.equal(state.deliveryMode, "manual");
  assert.deepEqual(state.deliveryFees, DEFAULT_FEES);
  assert.equal(state.deliveryLink, "https://www.doordash.com/merchant/orders#request-delivery");

  // Booking automatically needs the keys (and DoorDash's approval)
  let [st, r] = await act({ action: "delivery.mode", mode: "api" });
  assert.equal(st, 400);
  assert.match(r.error, /DoorDash keys/);

  // New fees and the store's own booking page
  [st, r] = await act({ action: "delivery.fees", fees: [{ upTo: 3, fee: 7.99 }, { upTo: 8, fee: 11 }], link: "https://www.doordash.com/merchant/orders?store_id=123#request-delivery" });
  assert.equal(st, 200, JSON.stringify(r));
  assert.equal(r.done, "Set delivery fees: $7.99 up to 3 mi, $11 up to 8 mi");
  [, state] = await call("GET", "/kitchen/state", null, await login());
  assert.deepEqual(state.deliveryFees, [{ upTo: 3, fee: 7.99 }, { upTo: 8, fee: 11 }]);
  assert.equal(state.deliveryLink, "https://www.doordash.com/merchant/orders?store_id=123#request-delivery");
  [st, r] = await act({ action: "delivery.fees", fees: [{ upTo: 3, fee: 8 }], link: "https://evil.example/doordash" });
  assert.equal(st, 400);
  assert.match(r.error, /isn't a DoorDash link/);

  // Kitchen staff see the booking page but can't change any of it
  const [, staff] = await call("GET", "/kitchen/state", null, await login("246810"));
  assert.equal(staff.deliveryLink, "https://www.doordash.com/merchant/orders?store_id=123#request-delivery");
  assert.equal(staff.deliveryFees, undefined);
  assert.equal(staff.deliveryWishes, undefined);
  for (const a of [{ action: "delivery.fees", fees: [{ upTo: 5, fee: 1 }] }, { action: "delivery.mode", mode: "manual" }, { action: "delivery", on: false }]) {
    assert.equal((await act(a, "246810"))[0], 403);
  }
});

test("with the DoorDash keys, the owners choose: by hand, or automatically", async () => {
  Object.assign(env, KEYS);
  await turnOn();
  let [, state] = await call("GET", "/kitchen/state", null, await login());
  assert.equal(state.deliveryMode, "api");
  const [st, r] = await act({ action: "delivery.mode", mode: "manual" });
  assert.equal(st, 200, JSON.stringify(r));
  [, state] = await call("GET", "/kitchen/state", null, await login());
  assert.equal(state.deliveryMode, "manual");
  // Booked by hand from now on: the price is the owners' fee, and DoorDash's API isn't asked
  const [qs, q] = await getQuote();
  assert.equal(qs, 200, JSON.stringify(q));
  assert.match(q.quote, /^PF-M-/);
  assert.equal(q.fee, 8);
  assert.deepEqual(ddCalls, []);
});

/* ---------- the pickup page's price ---------- */

test("the price is the owners' fee for how far the address is; too far, or not found, says so", async () => {
  await turnOn();
  const fee = async (address) => (await getQuote(address))[1];
  let q = await fee(NEAR);
  assert.equal(q.fee, 8);
  assert.equal(q.dropoffLabel, "5:25–5:40 PM", "ready at 5:15, then the handoff and a few minutes' drive: a 15-minute window");
  assert.equal((await fee("20020 Sears Dr, Tehachapi, CA 93561")).fee, 8);
  assert.equal((await fee("900 Oak St, Tehachapi, CA 93561")).fee, 10);
  assert.equal((await fee("Highline Rd, Tehachapi, CA 93561")).fee, 12, "a street Photon knows without the house still works");

  let [st, r] = await getQuote(STALLION);
  assert.equal(st, 400);
  assert.equal(r.tooFar, true);
  assert.equal(r.reach, 7.5);
  assert.ok(r.miles > 10 && r.miles < 11);
  assert.equal(r.field, "address");
  assert.match(r.error, /^Sorry, that's too far for delivery: we deliver up to 7\.5 miles from the restaurant, and that address is about 10\.\d miles away\. Please choose pickup\.$/);

  [st, r] = await getQuote("1 Nowhere Rd, Tehachapi, CA 93561");
  assert.equal(st, 400);
  assert.equal(r.tooFar, undefined);
  assert.match(r.error, /couldn't find that address/);

  photon.down = true;
  [st, r] = await getQuote(NEAR);
  assert.equal(st, 400);
  assert.match(r.error, /couldn't check the delivery distance just now/);
});

test("someone too far can ask to be told when we deliver there: the owners see how many, and where", async () => {
  await turnOn();
  let [st, r] = await call("POST", "/pickup/delivery-wish", { email: "Ann@Example.com ", address: STALLION });
  assert.equal(st, 200, JSON.stringify(r));
  await call("POST", "/pickup/delivery-wish", { email: "bob@example.com", address: "Highline Rd, Tehachapi, CA 93561" });
  await call("POST", "/pickup/delivery-wish", { email: "ann@example.com", address: STALLION }); // again: still one for Ann
  [st, r] = await call("POST", "/pickup/delivery-wish", { email: "not an email", address: STALLION });
  assert.equal(st, 400);
  let [, state] = await call("GET", "/kitchen/state", null, await login());
  assert.equal(state.deliveryWishes.length, 2);
  assert.equal(state.deliveryWishes[0].email, "ann@example.com");
  assert.equal(state.deliveryWishes[0].address, STALLION);
  assert.ok(state.deliveryWishes[0].miles > 10);
  // The owners clear the list (they've emailed them, say)
  [st] = await act({ action: "delivery.wishes.clear" });
  assert.equal(st, 200);
  [, state] = await call("GET", "/kitchen/state", null, await login());
  assert.deepEqual(state.deliveryWishes, []);
});

/* ---------- the order, and booking it by hand ---------- */

test("a delivery order waits in the kitchen app to be booked, with when to book it by and what DoorDash's page asks for", async () => {
  await turnOn();
  const o = await placed();
  assert.equal(o.delivery.manual, true);
  assert.equal(o.delivery.status, "to_book");
  assert.equal(o.delivery.charge, 8);
  assert.ok(Math.abs(o.delivery.miles - 0.1) < 0.1);
  assert.equal(o.delivery.bookBy, "2026-12-02T00:50:00.000Z", "4:50 PM: 25 minutes before it's ready at 5:15");
  assert.equal(o.total, Math.round((o.subtotal + o.tax + o.tip + 8) * 100) / 100);

  // The emails: the restaurant's says to book it, the customer's when it arrives
  const toRestaurant = sent.find((m) => /^TEST Delivery order/.test(m.subject));
  assert.ok(toRestaurant.html.includes("Book the DoorDash delivery by 4:50 PM"), toRestaurant.html);
  const toCustomer = sent.find((m) => m.to[0] === "maria@example.com");
  assert.match(toCustomer.subject, /arriving 5:25–5:40 PM/);

  // Kitchen staff see everything to copy into DoorDash's page, money only where DoorDash asks for it
  const [, staff] = await call("GET", "/kitchen/state", null, await login("246810"));
  const k = staff.orders.find((x) => x.id === o.id);
  assert.equal(k.subtotal, undefined);
  assert.equal(k.name, "Maria Lopez");
  assert.equal(k.phone, "(661) 555-0100");
  assert.equal(k.delivery.manual, true);
  assert.equal(k.delivery.booked, false);
  assert.equal(k.delivery.address, NEAR);
  assert.equal(k.delivery.instructions, "Gate 12");
  assert.equal(k.delivery.orderValue, 66);
  assert.equal(k.delivery.dasherTip, o.tip);
  assert.equal(k.delivery.bookBy, "2026-12-02T00:50:00.000Z");

  // "As soon as possible": 25 minutes before the first time it can be ready (4:30 today)
  const asap = await placed({ pickupTime: "asap" });
  assert.equal(asap.pickup_time, "16:30");
  assert.equal(asap.delivery.bookBy, "2026-12-02T00:05:00.000Z");
});

test("staff mark it booked with what DoorDash charged; the tracking link is emailed to the customer", async () => {
  await turnOn();
  const o = await placed();
  sent = [];
  const step = (extra) => act({ action: "delivery.manual", id: o.id, step: "booked", ...extra }, "246810");
  let [st, r] = await step({ cost: "" });
  assert.equal(st, 400);
  assert.match(r.error, /what DoorDash charged/);
  [st, r] = await step({ cost: "7.99", trackingUrl: "not a link" });
  assert.equal(st, 400);
  assert.match(r.error, /tracking link/);

  [st, r] = await step({ cost: "7.99", trackingUrl: "https://www.doordash.com/drive/track/abc123" });
  assert.equal(st, 200, JSON.stringify(r));
  assert.equal(r.done, `Booked ${o.number}'s delivery on DoorDash ($7.99), and emailed the customer the tracking link`);
  let d = (await getOrder(env, o.id)).delivery;
  assert.equal(d.status, "booked");
  assert.equal(d.bookedFee, 799);
  assert.equal(d.bookedBy, "Luis");
  assert.equal(d.trackingUrl, "https://www.doordash.com/drive/track/abc123");
  const mail = sent.find((m) => m.to[0] === "maria@example.com");
  assert.equal(mail.subject, `TEST: Track your Perfetto delivery ${o.number}`);
  assert.ok(mail.html.includes("https://www.doordash.com/drive/track/abc123"));
  assert.match(mail.text, /should arrive 5:25–5:40 PM/);

  // Correcting the price: no second email
  sent = [];
  [st, r] = await step({ cost: 8.49 });
  assert.equal(st, 200);
  assert.equal(r.done, `Changed ${o.number}'s DoorDash delivery ($8.49)`);
  assert.equal(sent.length, 0);
  d = (await getOrder(env, o.id)).delivery;
  assert.equal(d.bookedFee, 849);
  assert.equal(d.trackingUrl, "https://www.doordash.com/drive/track/abc123", "the link stays");

  // The kitchen sees it booked; the Dasher taking it is the order's usual "picked up"
  const [, staff] = await call("GET", "/kitchen/state", null, await login("246810"));
  const k = staff.orders.find((x) => x.id === o.id);
  assert.equal(k.delivery.booked, true);
  assert.equal(k.delivery.orderValue, undefined, "nothing more to copy once it's booked");
  assert.equal(k.delivery.trackingUrl, "https://www.doordash.com/drive/track/abc123");
  [st] = await act({ action: "order.status", id: o.id, status: "picked_up" }, "246810");
  assert.equal(st, 200);

  // The website never asks DoorDash's API about a delivery booked by hand
  Object.assign(env, KEYS);
  assert.equal(await refreshDeliveries(env, new Date(Date.parse(NOW) + 30 * 60e3)), 0);
  assert.deepEqual(ddCalls, []);
});

test("DoorDash cancelled it: back to book again; cancelling the order says to cancel on DoorDash too", async () => {
  await turnOn();
  const o = await placed();
  let [st, r] = await act({ action: "delivery.manual", id: o.id, step: "cancelled" }, "246810");
  assert.equal(st, 400, "not booked yet");
  await act({ action: "delivery.manual", id: o.id, step: "booked", cost: 7.99 }, "246810");
  [st, r] = await act({ action: "delivery.manual", id: o.id, step: "cancelled" }, "246810");
  assert.equal(st, 200, JSON.stringify(r));
  let d = (await getOrder(env, o.id)).delivery;
  assert.equal(d.status, "to_book");
  assert.equal(d.error, "DoorDash cancelled it");
  assert.equal(d.bookedFee, null);
  assert.equal(d.bookBy, NOW.replace("Z", ".000Z"), "book it again now");
  // Booked again, then the order's cancelled: only DoorDash's website can cancel the delivery
  await act({ action: "delivery.manual", id: o.id, step: "booked", cost: 7.99 }, "246810");
  [st, r] = await act({ action: "order.status", id: o.id, status: "cancelled" });
  assert.equal(st, 200);
  assert.equal(r.done, `Marked ${o.number} cancelled. It was booked on DoorDash's website, so cancel the delivery there too`);
  d = (await getOrder(env, o.id)).delivery;
  assert.equal(d.status, "cancelled");
  [st, r] = await act({ action: "delivery.manual", id: o.id, step: "booked", cost: 7.99 }, "246810");
  assert.equal(st, 400);
  assert.match(r.error, /is cancelled/);

  // Not booked yet when it's cancelled: nothing to cancel on DoorDash
  const o2 = await placed();
  [st, r] = await act({ action: "order.status", id: o2.id, status: "cancelled" });
  assert.equal(r.done, `Marked ${o2.number} cancelled`);
  // And "Book anyway" (the automatic booking) is refused for one booked by hand
  const o3 = await placed();
  [st, r] = await act({ action: "delivery.book", id: o3.id });
  assert.equal(st, 400);
  assert.match(r.error, /booked by hand/);
});

test("a price from before the owners switched to booking automatically is asked again", async () => {
  Object.assign(env, KEYS);
  await turnOn();
  await act({ action: "delivery.mode", mode: "manual" });
  const [, q] = await getQuote();
  await act({ action: "delivery.mode", mode: "api" });
  // The fake DoorDash here doesn't quote, so the order is turned back rather than going through at the old price
  const [st, r] = await call("POST", "/pickup", order(q.quote));
  assert.equal(st, 400, JSON.stringify(r));
  assert.ok(ddCalls.includes("/drive/v2/quotes"), "DoorDash was asked");
});

/* ---------- free-delivery codes and Sales ---------- */

test("a free-delivery code works booked by hand too, and Sales shows what DoorDash cost", async () => {
  await turnOn();
  const [cs, cr] = await act({ action: "code.gift", email: "maria@example.com", name: "Maria Lopez", offer: { type: "delivery", value: 0, min: 50, validDays: 30 } });
  assert.equal(cs, 200, JSON.stringify(cr));
  const code = /PF-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(cr.done)[0];
  const free = await placed({ promo: code });
  assert.equal(free.delivery.free, true);
  assert.equal(free.delivery.charge, 0);
  assert.equal(free.delivery.quoteCharge, 8);
  const paid = await placed();
  await act({ action: "delivery.manual", id: free.id, step: "booked", cost: 7.99 }, "246810");
  await act({ action: "delivery.manual", id: paid.id, step: "booked", cost: 7.99 }, "246810");
  const [, hist] = await call("GET", "/kitchen/history?from=2026-12-01&to=2026-12-01&q=", null, await login());
  assert.deepEqual(hist.delivery, { orders: 2, free: 1, charged: 8, cost: 15.98, covered: 7.98 });
  assert.deepEqual(deliveryTally([await getOrder(env, paid.id)]), { orders: 1, free: 0, charged: 8, cost: 7.99, covered: -0.01 });
});
