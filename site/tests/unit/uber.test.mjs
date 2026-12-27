/*
 * Delivery by Uber Direct (worker/src/uber.js, deliveries.js), against an in-memory database
 * and a fake Uber: the sign-in token (kept, and asked again when Uber says no), addresses as
 * Uber wants them, the owners choosing Uber, the pickup page's price (Uber's fee rounded up),
 * too far and no drivers in words for the customer, the order booked with Uber (the quote, the
 * tip, the dishes, the sandbox's pretend courier), a quote that ran out, Uber's signed notices,
 * the status check, cancelling, the payment page's lines, and the owners' test quote.
 * "Now" is Tuesday, December 1, 2026, 3 PM in Tehachapi.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import worker from "../../../worker/src/index.js";
import { refreshDeliveries, windowText } from "../../../worker/src/deliveries.js";
import { dropoffEstimate } from "../../../worker/src/delivery-settings.js";
import { forgetUberToken, uberAddress, uberStatus } from "../../../worker/src/uber.js";
import { checkoutLines } from "../../../worker/src/clover.js";
import { getOrder } from "../../../worker/src/store.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });

const KEYS = {
  UBER_CUSTOMER_ID: "6b8a1f3e-0000-4000-8000-123456789abc", UBER_CLIENT_ID: "uber-client-id", UBER_CLIENT_SECRET: "uber-client-secret",
  UBER_API_BASE: "https://uber.test", UBER_AUTH_BASE: "https://auth.uber.test",
};
const SECRET = "uber-webhook-signing-key";
const ORIGIN = "https://perfettotehachapi.com";
const NOW = "2026-12-01T23:00:00Z"; // 3 PM in Tehachapi
const BASE = `/v1/customers/${KEYS.UBER_CUSTOMER_ID}`;

/* ---------- a fake Uber (and email service, and Photon for distances) ---------- */
let sent, ub, env;
/** Uber's no to a tip over the most it takes (its own words, from the sandbox) */
const tipProblem = (tip, most = ub.tipMax) => (tip > most ? json({ code: "invalid_params", message: "The parameters of your request were invalid.", kind: "error", metadata: { tip: `Tip exceeds max amount of ${most}.` } }, 400) : null);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(String(url));
  if (u.host === "api.resend.com") { const body = JSON.parse(opts.body); sent.push(...[body].flat()); return json({ id: "x" }); }
  if (u.host === "photon.test") {
    const [lon, lat] = [-118.4505, 35.1322];
    return json({ features: [{ geometry: { type: "Point", coordinates: [lon, lat] }, properties: { countrycode: "US", housenumber: "1", street: "Street", city: "Tehachapi", state: "California", postcode: "93561" } }] });
  }
  if (u.host === "auth.uber.test") {
    const form = new URLSearchParams(opts.body);
    ub.tokens.push(Object.fromEntries(form));
    if (form.get("client_secret") !== KEYS.UBER_CLIENT_SECRET) return json({ error: "invalid_client" }, 401);
    return json({ access_token: "tok" + ub.tokens.length, token_type: "Bearer", expires_in: 2592000, scope: "eats.deliveries" });
  }
  if (u.host !== "uber.test") return json({ id: "x" });
  const body = opts.body ? JSON.parse(opts.body) : null;
  const method = opts.method || "GET";
  ub.calls.push({ method, path: u.pathname, body, auth: opts.headers?.Authorization });
  if (opts.headers?.Authorization !== `Bearer ${ub.goodToken()}`) return json({ code: "unauthorized", message: "Invalid OAuth 2.0 credentials provided." }, 401);
  if (!u.pathname.startsWith(BASE)) return json({ code: "customer_not_found", message: "Customer does not exist.", kind: "error" }, 404);
  const path = u.pathname.slice(BASE.length);
  if (path === "/delivery_quotes" && method === "POST") {
    if (ub.refuse) return json({ code: ub.refuse, message: "No.", kind: "error" }, ub.refuse === "couriers_busy" ? 503 : 400);
    const id = "dqt_" + (ub.quotes.size + 1) + "AbC-x";
    ub.quotes.set(id, { ...body, fee: ub.fee });
    return json({ kind: "delivery_quote", id, created: NOW, expires: "2026-12-01T23:15:00Z", fee: ub.fee, currency_type: "USD", dropoff_eta: "2026-12-02T01:42:00Z", duration: 27, pickup_duration: 10 });
  }
  if (path === "/deliveries" && method === "POST") {
    const q = ub.quotes.get(body.quote_id);
    if (!q || ub.expired || ub.stale.has(body.quote_id)) return json({ code: "expired_quote", message: "The price quote specified has expired.", kind: "error" }, 400);
    const tooMuch = tipProblem(body.tip);
    if (tooMuch) return tooMuch;
    const id = "del_" + (ub.deliveries.size + 1) + "Zx";
    ub.deliveries.set(id, { status: "pending", courier: null, tip: body.tip || 0 });
    return json({ kind: "delivery", id, quote_id: body.quote_id, status: "pending", fee: q.fee + (body.tip || 0), tip: body.tip || 0, currency: "usd", tracking_url: `https://www.ubereats.com/orders/${id}`, dropoff_eta: "2026-12-02T01:42:00Z", pickup_eta: "2026-12-02T01:12:00Z", uuid: "UUID" + id, live_mode: ub.live });
  }
  const one = path.match(/^\/deliveries\/([^/]+)(\/cancel)?$/);
  if (one) {
    const d = ub.deliveries.get(decodeURIComponent(one[1]));
    if (!d) return json({ code: "delivery_not_found", message: "Not found" }, 404);
    if (one[2]) {
      if (method !== "POST") return json({ code: "method" }, 405);
      d.status = "canceled";
    } else if (method === "POST") {
      // Changing it: the tip only once the driver is on the way to the customer, and only up
      if (ub.tipDown) return json({ code: "service_unavailable", message: "Try later.", kind: "error" }, 503);
      const no = !["dropoff", "delivered"].includes(d.status) || body.tip_by_customer < d.tip;
      if (no) return json({ code: "invalid_params", message: "The parameters of your request were invalid.", kind: "error" }, 400);
      const tooMuch = tipProblem(body.tip_by_customer, ub.tipMaxLater);
      if (tooMuch) return tooMuch;
      d.tip = body.tip_by_customer;
    }
    return json({ kind: "delivery", id: one[1], status: d.status, courier: d.courier, courier_imminent: false, tracking_url: `https://www.ubereats.com/orders/${one[1]}`, dropoff_eta: "2026-12-02T01:40:00Z", pickup_eta: "2026-12-02T01:11:00Z", fee: 1199 + d.tip, tip: d.tip });
  }
  return json({ code: "not_found" }, 404);
};

beforeEach(() => {
  sent = [];
  forgetUberToken();
  ub = { calls: [], tokens: [], quotes: new Map(), deliveries: new Map(), fee: 1199, refuse: "", expired: false, stale: new Set(), live: false, tipMax: 1e9, tipMaxLater: 1e9, tipDown: false, goodToken: () => "tok" + ub.tokens.length };
  env = {
    DB: hasSqlite ? fakeD1() : null,
    KITCHEN_PIN: "246810", OWNER_PIN: "975310",
    RESEND_API_KEY: "re_test",
    CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
    ALLOWED_ORIGINS: ORIGIN, PICKUP_MODE: "test", TEST_NOW: NOW, PHOTON_BASE: "https://photon.test",
    UBER_TEST_COURIER: "auto",
    ...KEYS,
  };
});

const ctx = () => {
  const work = [];
  return { waitUntil: (p) => work.push(p), done: () => Promise.all(work) };
};
const call = async (method, path, body, token, headers = {}) => {
  const h = { Origin: ORIGIN, "Content-Type": "application/json", "CF-Connecting-IP": "1.2.3.4", ...headers };
  if (token) h.Authorization = "Bearer " + token;
  const c = ctx();
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers: h, body: body ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined }), env, c);
  await c.done();
  const text = await r.text();
  try { return [r.status, JSON.parse(text)]; } catch { return [r.status, text]; }
};
const login = async (pin = "975310") => (await call("POST", "/kitchen/login", { pin, name: "Mom" }))[1].token;
const act = async (action) => call("POST", "/kitchen/action", action, await login());
const useUber = async () => { await act({ action: "delivery.mode", mode: "uber" }); return act({ action: "delivery", on: true }); };
const ITEMS = [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }];
const ADDRESS = "100 W Tehachapi Blvd, Tehachapi, CA 93561";
const getQuote = (extra = {}) => call("POST", "/pickup/delivery", { address: ADDRESS, instructions: "Gate 12", items: ITEMS, tip: { kind: "percent", value: 15 }, deliverAt: "17:30", ...extra });
const order = (quote, extra = {}) => ({
  items: ITEMS, deliverAt: "17:30", name: "Maria Lopez", phone: "(661) 555-0100", email: "maria@example.com", notes: "", tip: { kind: "percent", value: 15 }, website: "",
  fulfillment: "delivery", address: ADDRESS, instructions: "Gate 12", deliveryQuote: quote, ...extra,
});
const later = (minutes) => new Date(Date.parse(NOW) + minutes * 60e3);
const sign = (raw, key = SECRET) => crypto.createHmac("sha256", key).update(raw).digest("hex");
const notice = async (body, key = SECRET, header = "x-uber-signature") => {
  const raw = JSON.stringify(body);
  return call("POST", "/uber/webhook", raw, null, { [header]: sign(raw, key) });
};
async function placed() {
  await useUber();
  const [, q] = await getQuote();
  const [st, done] = await call("POST", "/pickup", order(q.quote));
  assert.equal(st, 200, JSON.stringify(done));
  return { q, done, o: await getOrder(env, Number(done.number.slice(2)) - 1000) };
}

/* ---------- addresses and statuses ---------- */

nodeTest("addresses go to Uber as JSON with the street, city, state and ZIP", () => {
  const a = (t) => JSON.parse(uberAddress(t));
  assert.deepEqual(a("100 West Tehachapi Boulevard, Tehachapi, CA 93561"), { street_address: ["100 West Tehachapi Boulevard"], city: "Tehachapi", state: "CA", zip_code: "93561", country: "US" });
  assert.deepEqual(a("209 S Green St, Tehachapi, CA 93561"), { street_address: ["209 S Green St"], city: "Tehachapi", state: "CA", zip_code: "93561", country: "US" });
  assert.deepEqual(a("20020 Sears Dr, Apt 4, Tehachapi, CA, 93561, USA"), { street_address: ["20020 Sears Dr", "Apt 4"], city: "Tehachapi", state: "CA", zip_code: "93561", country: "US" });
  assert.deepEqual(a("27821 Stallion Springs Dr, Tehachapi CA 93561"), { street_address: ["27821 Stallion Springs Dr"], city: "Tehachapi", state: "CA", zip_code: "93561", country: "US" });
  assert.deepEqual(a("1 Main St, Tehachapi, California 93561"), { street_address: ["1 Main St"], city: "Tehachapi", state: "CA", zip_code: "93561", country: "US" });
  assert.deepEqual(a("8000 Cal City Blvd, California City, CA 93505"), { street_address: ["8000 Cal City Blvd"], city: "California City", state: "CA", zip_code: "93505", country: "US" });
  assert.deepEqual(a("123 Main St"), { street_address: ["123 Main St"], city: "Tehachapi", state: "CA", zip_code: "93561", country: "US" });
  assert.deepEqual(a("456 Oak Ave, Bakersfield, CA 93301-1234"), { street_address: ["456 Oak Ave"], city: "Bakersfield", state: "CA", zip_code: "93301", country: "US" });
});

nodeTest("Uber's delivery statuses in DoorDash's words (what the kitchen app follows)", () => {
  assert.equal(uberStatus({ status: "pending" }), "created");
  assert.equal(uberStatus({ status: "pending", courier: { name: "Sam K." } }), "confirmed");
  assert.equal(uberStatus({ status: "pickup" }), "enroute_to_pickup");
  assert.equal(uberStatus({ status: "pickup", courier_imminent: true }), "arrived_at_pickup");
  assert.equal(uberStatus({ status: "pickup_complete" }), "picked_up");
  assert.equal(uberStatus({ status: "dropoff" }), "enroute_to_dropoff");
  assert.equal(uberStatus({ status: "dropoff", courier_imminent: true }), "arrived_at_dropoff");
  assert.equal(uberStatus({ status: "delivered" }), "delivered");
  assert.equal(uberStatus({ status: "canceled" }), "cancelled");
  assert.equal(uberStatus({ status: "returned" }), "returned");
});

nodeTest("when a delivery gets there: ready, the handoff, the drive for the distance; told as a 15-minute window", () => {
  const ready = new Date("2026-12-02T07:05:00Z"); // 11:05 PM in Tehachapi
  assert.equal(dropoffEstimate(ready, 4.5), "2026-12-02T07:22:00.000Z", "7 minutes' handoff, 10 minutes' drive");
  assert.equal(dropoffEstimate(ready, 0.3), "2026-12-02T07:17:00.000Z", "at least 5 minutes' drive");
  assert.equal(dropoffEstimate(ready, 10.6), "2026-12-02T07:36:00.000Z", "Stallion Springs: about 24 minutes' drive");
  assert.equal(dropoffEstimate(ready, null), "2026-12-02T07:25:00.000Z", "how far isn't known: 20 minutes");
  assert.equal(windowText("2026-12-02T07:22:00Z"), "11:20–11:35 PM");
  assert.equal(windowText("2026-12-01T19:50:00Z"), "11:50 AM–12:05 PM");
  assert.equal(windowText(""), "");
});

nodeTest("Clover's payment page names Uber, and the tip is the driver's", () => {
  const tax = { id: "T", name: "Sales tax", rate: 825000 };
  const lines = checkoutLines({ items: [{ name: "Lasagna", qty: 1, amount: 26 }], subtotal: 26, discount: 0, tip: 3.9, delivery: { charge: 12, courier: "uber" } }, tax);
  const del = lines.find((l) => l.name === "Delivery (Uber)");
  assert.equal(del.price, 1200);
  assert.equal(del.taxRates, undefined);
  assert.ok(lines.find((l) => l.name === "Driver tip"));
});

/* ---------- the owners' choice ---------- */

test("owners choose Uber only once its keys are saved; the pickup page then says Uber", async () => {
  const keys = { ...KEYS };
  for (const k of ["UBER_CUSTOMER_ID", "UBER_CLIENT_ID", "UBER_CLIENT_SECRET"]) delete env[k];
  let [st, r] = await act({ action: "delivery.mode", mode: "uber" });
  assert.equal(st, 400);
  assert.match(r.error, /Uber Direct keys/);
  let [, owner] = await call("GET", "/kitchen/state", null, await login());
  assert.equal(owner.uber, false);
  assert.equal(owner.uberWebhook, null);

  Object.assign(env, keys);
  [st, r] = await act({ action: "delivery.mode", mode: "uber" });
  assert.equal(st, 200, JSON.stringify(r));
  assert.match(r.done, /Deliveries are booked with Uber automatically/);
  [, r] = await act({ action: "delivery", on: true });
  assert.match(r.done, /Turned on delivery by Uber/);
  [, owner] = await call("GET", "/kitchen/state", null, await login());
  assert.equal(owner.uber, true);
  assert.equal(owner.deliveryMode, "uber");
  assert.equal(owner.deliveryCourier, "Uber");
  assert.deepEqual(owner.uberWebhook, { url: "https://perfettotehachapi.com/api/uber/webhook", signed: false });
  const [, s] = await call("GET", "/status");
  assert.equal(s.delivery, true);
  assert.equal(s.deliveryBy, "Uber");

  // The keys gone again: no delivery, rather than quietly something else
  for (const k of ["UBER_CUSTOMER_ID", "UBER_CLIENT_ID", "UBER_CLIENT_SECRET"]) delete env[k];
  const [, s2] = await call("GET", "/status");
  assert.equal(s2.delivery, false);
  [st, r] = await act({ action: "delivery", on: true });
  assert.equal(st, 400);
  assert.match(r.error, /Uber keys/);
});

/* ---------- the price ---------- */

test("a delivery price: Uber is asked from the restaurant to the address, with one sign-in kept for later", async () => {
  await useUber();
  const [st, q] = await getQuote();
  assert.equal(st, 200, JSON.stringify(q));
  assert.equal(q.fee, 12); // $11.99, rounded up
  assert.match(q.quote, /^PF-U-dqt_1AbC-x$/);
  assert.equal(q.dropoffLabel, "around 5:30 PM", "when they asked for it, not Uber's guess (5:42)");
  assert.equal(q.readyTime, "17:15", "the kitchen's: 5:30 less the handoff and a short drive");
  assert.equal(q.travel, 12);
  const c = ub.calls.at(-1);
  assert.equal(c.path, `${BASE}/delivery_quotes`);
  assert.deepEqual(JSON.parse(c.body.pickup_address), { street_address: ["209 S Green St"], city: "Tehachapi", state: "CA", zip_code: "93561", country: "US" });
  assert.equal(JSON.parse(c.body.dropoff_address).street_address[0], "100 W Tehachapi Blvd");
  assert.equal(c.body.pickup_phone_number, "+16618221711");
  assert.equal(c.body.manifest_total_value, 6600);
  assert.equal(c.body.pickup_ready_dt, "2026-12-02T01:15:00.000Z"); // 5:15 PM in Tehachapi

  // The sign-in: client credentials for deliveries, asked once
  assert.equal(ub.tokens.length, 1);
  assert.deepEqual(ub.tokens[0], { client_id: "uber-client-id", client_secret: "uber-client-secret", grant_type: "client_credentials", scope: "eats.deliveries" });
  await getQuote();
  assert.equal(ub.tokens.length, 1, "the token is kept");

  // Uber stops taking it (a new one was made elsewhere): asked again, once
  ub.goodToken = () => "tok2";
  const [st2] = await getQuote();
  assert.equal(st2, 200);
  assert.equal(ub.tokens.length, 2);
});

test("too far for Uber: a friendly no with how far; no drivers and bad keys in words too", async () => {
  await useUber();
  ub.refuse = "address_undeliverable";
  let [st, r] = await getQuote({ address: "27821 Stallion Springs Dr, Tehachapi, CA 93561" });
  assert.equal(st, 400);
  assert.equal(r.tooFar, true);
  assert.equal(r.miles, 10.5);
  assert.equal(r.error, "Sorry, Uber can't deliver to that address (it's about 10.5 miles from the restaurant). Please choose pickup.");

  ub.refuse = "couriers_busy";
  [, r] = await getQuote();
  assert.equal(r.error, "No Uber drivers are free near us right now. Please try again in a few minutes, or choose pickup.");
  assert.equal(r.tooFar, undefined);
  ub.refuse = "unknown_location";
  [, r] = await getQuote();
  assert.match(r.error, /couldn't find that address/);

  // Wrong keys: the customer gets the plain words, the owners' test quote says which key
  ub.refuse = "";
  forgetUberToken();
  env.UBER_CLIENT_SECRET = "wrong";
  [, r] = await getQuote();
  assert.match(r.error, /couldn't get a delivery price/);
  [st, r] = await call("POST", "/kitchen/uber/quote", { address: ADDRESS, orderValue: 40 }, await login());
  assert.equal(st, 400);
  assert.match(r.error, /Uber didn't accept the keys.*UBER_CLIENT_SECRET/);
});

/* ---------- the order ---------- */

test("a delivery order is booked with Uber right away in test mode: the quote, the tip, the dishes, the pretend courier", async () => {
  const { q, done, o } = await placed();
  assert.equal(done.delivery.charge, 12);
  assert.equal(done.delivery.booked, true);
  assert.equal(done.delivery.trackingUrl, "https://www.ubereats.com/orders/del_1Zx");
  assert.match(done.tipLabel, /^Driver tip \(15%\)/);
  const book = ub.calls.find((c) => c.path === `${BASE}/deliveries`);
  assert.equal(book.body.quote_id, q.quote.slice(5));
  assert.equal(book.body.tip, Math.round(done.tip * 100));
  assert.equal(book.body.dropoff_name, "Maria Lopez");
  assert.equal(book.body.dropoff_phone_number, "+16615550100");
  assert.equal(book.body.dropoff_notes, "Gate 12");
  assert.equal(book.body.external_id, done.number);
  assert.equal(book.body.idempotency_key, `${done.number}-1a`);
  assert.deepEqual(book.body.manifest_items, [{ name: "Bolognese Lasagna", quantity: 2, size: "small" }, { name: "Caesar Salad", quantity: 1, size: "small" }]);
  assert.deepEqual(book.body.test_specifications, { robo_courier_specification: { mode: "auto" } });

  // Kept: Uber's delivery id, what Uber charged without the tip, and that it's Uber's
  assert.equal(o.delivery.courier, "uber");
  assert.equal(o.delivery.id, "del_1Zx");
  assert.equal(o.delivery.bookedFee, 1199);
  assert.equal(o.delivery.extra, 0);

  // The ticket, the emails and the kitchen app say Uber
  assert.match(done.ticket[0], /^UBER DELIVERY/);
  assert.ok(done.ticket.some((l) => /^Driver tip/.test(l)));
  const toCustomer = sent.find((m) => m.to[0] === "maria@example.com");
  assert.ok(toCustomer.html.includes("an Uber driver brings it to you"));
  assert.ok(toCustomer.html.includes("Delivery (Uber)"));
  const toKitchen = sent.find((m) => m.subject.includes("Delivery order"));
  assert.ok(toKitchen.html.includes("Uber delivery: ready"));
  const [, staff] = await call("GET", "/kitchen/state", null, await login("246810"));
  const k = staff.orders.find((x) => x.number === done.number);
  assert.equal(k.delivery.courier, "uber");
  assert.equal(k.delivery.bookedFee, undefined);

  // Not in the sandbox: no pretend courier
  delete env.UBER_TEST_COURIER;
  const [, q2] = await getQuote();
  await call("POST", "/pickup", order(q2.quote));
  assert.equal(ub.calls.filter((c) => c.path === `${BASE}/deliveries`).at(-1).body.test_specifications, undefined);
});

test("a tip over what Uber takes at booking: booked with the most it takes, the rest added once the driver leaves with the food", async () => {
  ub.tipMax = 500;
  const { done, o } = await placed();
  const want = Math.round(done.tip * 100);
  assert.ok(want > 500, "the test order tips more than that");
  const books = () => ub.calls.filter((c) => c.method === "POST" && c.path === `${BASE}/deliveries`).map((c) => c.body);
  assert.deepEqual(books().map((b) => b.tip), [want, 500]);
  assert.equal(new Set(books().map((b) => b.idempotency_key)).size, 2, "a new try, not a repeat of the one Uber turned down");
  assert.equal(o.delivery.status, "booked");
  assert.equal(o.delivery.bookedFee, 1199, "the fee without the tip");
  assert.deepEqual(o.delivery.tip, { want, sent: 500, due: true, tries: 0, error: null });
  // The owners see how much is still to come; staff don't
  const seen = async (pin) => (await call("GET", "/kitchen/state", null, await login(pin)))[1].orders.find((x) => x.number === done.number).delivery.tip;
  assert.equal((await seen("975310")).sent, 500);
  assert.equal(await seen("246810"), undefined);

  // Not while the driver is still coming here: Uber would say no
  const raised = () => ub.calls.filter((c) => c.body && "tip_by_customer" in c.body).map((c) => c.body.tip_by_customer);
  ub.deliveries.get(o.delivery.id).status = "pickup";
  await refreshDeliveries(env, later(3));
  assert.deepEqual(raised(), []);
  // On the way to the customer: all of it, once
  ub.deliveries.get(o.delivery.id).status = "dropoff";
  await refreshDeliveries(env, later(6));
  await refreshDeliveries(env, later(9));
  assert.deepEqual(raised(), [want]);
  assert.equal(ub.deliveries.get(o.delivery.id).tip, want);
  assert.deepEqual((await getOrder(env, o.id)).delivery.tip, { want, sent: want, due: false, tries: 1, error: null });
});

test("the rest of a tip: tried again when Uber doesn't answer, even once it's delivered; what Uber won't take is told", async () => {
  ub.tipMax = 500;
  const { done, o } = await placed();
  const want = Math.round(done.tip * 100);
  ub.deliveries.get(o.delivery.id).status = "delivered";
  ub.tipDown = true;
  await refreshDeliveries(env, later(3));
  let t = (await getOrder(env, o.id)).delivery.tip;
  assert.equal(t.sent, 500);
  assert.equal(t.due, true);
  ub.tipDown = false;
  ub.tipMaxLater = 600;
  await refreshDeliveries(env, later(6));
  t = (await getOrder(env, o.id)).delivery.tip;
  assert.equal(t.sent, 600, "as much as Uber takes");
  assert.equal(t.due, false);
  assert.match(t.error, /Tip exceeds max amount of 600/);
  assert.equal(t.want, want);
  assert.equal(await refreshDeliveries(env, later(9)), 0, "nothing more to ask");
});

test("a quote Uber no longer holds: asked again, a little more is covered, more waits for the owners' Book anyway", async () => {
  await useUber();
  const [, q] = await getQuote();
  ub.expired = true;
  let [st, done] = await call("POST", "/pickup", order(q.quote));
  assert.equal(st, 200);
  let o = await getOrder(env, Number(done.number.slice(2)) - 1000);
  assert.equal(o.delivery.status, "failed");
  assert.match(o.delivery.error, /expired/);

  // Paid after Uber let the quote go: asked again, and up to $2 more is the restaurant's
  ub.expired = false;
  const [, q2] = await getQuote();
  ub.stale.add(q2.quote.slice(5));
  ub.fee = 1350;
  [st, done] = await call("POST", "/pickup", order(q2.quote));
  assert.equal(st, 200, JSON.stringify(done));
  o = await getOrder(env, Number(done.number.slice(2)) - 1000);
  assert.equal(o.delivery.status, "booked");
  assert.equal(o.delivery.extra, 151);
  assert.equal(o.delivery.bookedFee, 1350);

  // An old quote when the order comes in: Uber is asked again first, and a new price goes back to the customer
  ub.fee = 1199;
  const [, q4] = await getQuote();
  env.TEST_NOW = later(13).toISOString();
  ub.fee = 1350;
  let changed;
  [st, changed] = await call("POST", "/pickup", order(q4.quote));
  assert.equal(st, 409);
  assert.equal(changed.quote.fee, 14);
  env.TEST_NOW = NOW;

  // $5 more: waits for the owners, who book it anyway
  ub.fee = 1199;
  const [, q3] = await getQuote();
  ub.stale.add(q3.quote.slice(5));
  ub.fee = 1700;
  [, done] = await call("POST", "/pickup", order(q3.quote, { name: "Ana Ruiz", email: "ana@example.com", phone: "(661) 555-0111" }));
  o = await getOrder(env, Number(done.number.slice(2)) - 1000);
  assert.equal(o.delivery.status, "needs_ok");
  const [st2, r] = await act({ action: "delivery.book", id: o.id });
  assert.equal(st2, 200, JSON.stringify(r));
  assert.match(r.done, /Booked the Uber delivery for P-1003 \(\$17, \$5\.01 more than quoted\)/);
});

/* ---------- after it's booked ---------- */

test("Uber's signed notices move the delivery along; a wrong signature, or no signing key saved, is refused", async () => {
  const { o } = await placed();
  const id = o.delivery.id;
  const status = (s, data = {}) => ({ kind: "event.delivery_status", id: "evt_1", delivery_id: id, status: s, created: NOW, live_mode: false, data: { id, status: s, complete: false, courier_imminent: false, ...data } });

  // Not set up yet: Uber is told to wait
  let [st] = await notice(status("pickup"));
  assert.equal(st, 503);
  env.UBER_WEBHOOK_SECRET = SECRET;
  [st] = await notice(status("pickup"), "not the key");
  assert.equal(st, 401);
  [st] = await call("POST", "/uber/webhook", JSON.stringify(status("pickup")), null, {});
  assert.equal(st, 401);

  // When it gets there is ours (5:30, as they asked), not Uber's 5:42, until a driver has it
  const ours = (await getOrder(env, o.id)).delivery.dropoffAt;
  assert.equal(ours, "2026-12-02T01:30:00.000Z", "5:30, when they asked for it");
  [st] = await notice(status("pending", { dropoff_eta: "2026-12-02T02:30:00Z" }));
  assert.equal(st, 200);
  assert.equal((await getOrder(env, o.id)).delivery.dropoffAt, ours);

  // A driver on the way: the driver's estimate from now on
  [st] = await notice(status("pickup", { courier: { name: "Sam K.", phone_number: "+15555550100", vehicle_type: "car" }, pickup_eta: "2026-12-02T01:10:00Z", dropoff_eta: "2026-12-02T01:31:00Z" }));
  assert.equal(st, 200);
  let d = (await getOrder(env, o.id)).delivery;
  assert.equal(d.dropoffAt, "2026-12-02T01:31:00Z");
  assert.equal(d.ddStatus, "enroute_to_pickup");
  assert.equal(d.dasher, "Sam K.");
  assert.equal(d.pickupAt, "2026-12-02T01:10:00Z");

  // The older header name works too; the driver has the food: the order is picked up
  [st] = await notice(status("pickup_complete"), SECRET, "x-postmates-signature");
  assert.equal(st, 200);
  const after = await getOrder(env, o.id);
  assert.equal(after.delivery.ddStatus, "picked_up");
  assert.equal(after.status, "picked_up");

  // A late notice never takes it back; courier updates and other deliveries are thanked and forgotten
  await notice(status("pickup"));
  d = (await getOrder(env, o.id)).delivery;
  assert.equal(d.ddStatus, "picked_up");
  let r;
  [st, r] = await notice({ kind: "event.courier_update", delivery_id: id, data: { courier: { name: "Sam K." } } });
  assert.equal(st, 200);
  [st, r] = await notice({ ...status("delivered"), delivery_id: "del_someone_else" });
  assert.equal(r, "Not ours");
  [st, r] = await notice({ kind: "event.refund_request", delivery_id: id });
  assert.equal(r, "Nothing to do");

  // Uber cancels one: the owners are told, and it waits to be booked again
  const [, q] = await getQuote();
  const [, done2] = await call("POST", "/pickup", order(q.quote, { name: "Ana Ruiz", email: "ana@example.com" }));
  const o2 = await getOrder(env, Number(done2.number.slice(2)) - 1000);
  await notice({ kind: "event.delivery_status", delivery_id: o2.delivery.id, status: "canceled", data: { id: o2.delivery.id, status: "canceled", undeliverable_reason: "no_couriers" } });
  const d2 = (await getOrder(env, o2.id)).delivery;
  assert.equal(d2.status, "failed");
  assert.equal(d2.error, "Uber cancelled the delivery (no couriers)");
});

test("DoorDash's notices leave Uber's deliveries alone", async () => {
  env.DOORDASH_WEBHOOK_SECRET = "pfdd_key";
  Object.assign(env, { DOORDASH_DEVELOPER_ID: "1a2b3c4d-1111-2222-3333-444455556666", DOORDASH_KEY_ID: "9f8e7d6c-aaaa-bbbb-cccc-ddddeeeeffff", DOORDASH_SIGNING_SECRET: crypto.randomBytes(32).toString("base64url") });
  const { o } = await placed();
  const [st, r] = await call("POST", "/doordash/webhook", { event_name: "DASHER_PICKED_UP", external_delivery_id: o.delivery.id }, null, { Authorization: "pfdd_key" });
  assert.equal(st, 200);
  assert.equal(r, "Not ours");
  assert.equal((await getOrder(env, o.id)).delivery.ddStatus, "created");
});

test("without a notice, the website asks Uber how it's going (every couple of minutes)", async () => {
  const { o } = await placed();
  ub.deliveries.get(o.delivery.id).status = "dropoff";
  ub.deliveries.get(o.delivery.id).courier = { name: "Sam K." };
  assert.equal(await refreshDeliveries(env, later(1)), 0, "not yet: it was just booked");
  assert.equal(await refreshDeliveries(env, later(3)), 1);
  const after = await getOrder(env, o.id);
  assert.equal(after.delivery.ddStatus, "enroute_to_dropoff");
  assert.equal(after.delivery.dasher, "Sam K.");
  assert.equal(after.status, "picked_up");
  assert.ok(ub.calls.some((c) => c.method === "GET" && c.path === `${BASE}/deliveries/${o.delivery.id}`));
});

test("cancelling the order cancels the Uber delivery", async () => {
  const { o } = await placed();
  const [st, r] = await act({ action: "order.status", id: o.id, status: "cancelled" });
  assert.equal(st, 200, JSON.stringify(r));
  assert.match(r.done, /cancelled the Uber delivery/);
  assert.ok(ub.calls.some((c) => c.method === "POST" && c.path === `${BASE}/deliveries/${o.delivery.id}/cancel`));
  const after = await getOrder(env, o.id);
  assert.equal(after.delivery.status, "cancelled");
  assert.equal(after.delivery.ddStatus, "cancelled");
});

test("the owners' test quote asks Uber and books nothing; staff can't", async () => {
  const [st, r] = await call("POST", "/kitchen/uber/quote", { address: ADDRESS, orderValue: 40 }, await login());
  assert.equal(st, 200, JSON.stringify(r));
  assert.equal(r.fee, 11.99);
  assert.match(r.id, /^dqt_/);
  assert.equal(r.dropoffAt, "2026-12-02T01:42:00Z");
  assert.ok(!ub.calls.some((c) => c.path.endsWith("/deliveries")));
  const [st2] = await call("POST", "/kitchen/uber/quote", { address: ADDRESS, orderValue: 40 }, await login("246810"));
  assert.equal(st2, 403);
});

test("Uber's live keys in the sandbox: a test order's booking is called off at once, never a real driver", async () => {
  await useUber();
  ub.live = true;
  const [, q] = await getQuote();
  const [st, done] = await call("POST", "/pickup", order(q.quote));
  assert.equal(st, 200);
  const o = await getOrder(env, Number(done.number.slice(2)) - 1000);
  assert.equal(o.delivery.status, "failed");
  assert.match(o.delivery.error, /Uber's live keys/);
  assert.equal(ub.calls.filter((c) => c.method === "POST" && c.path === `${BASE}/deliveries`).length, 1, "not tried again");
  assert.ok(ub.calls.some((c) => c.path === `${BASE}/deliveries/del_1Zx/cancel`));
  assert.equal(ub.deliveries.get("del_1Zx").status, "canceled");
});
