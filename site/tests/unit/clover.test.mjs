/*
 * Card payments through Clover (worker/src/clover.js and the live mode of
 * pickup-orders.js), against a real (in-memory) database and a fake Clover:
 * the payment page, Clover's payment notice, printing, refunds, unpaid
 * checkouts running out, and the owners' Clover check (in-store sales: sales.test.mjs).
 * "Now" starts at Tuesday, December 1, 2026, 3 PM in Tehachapi.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import worker from "../../../worker/src/index.js";
import { usedPayments } from "../../../worker/src/store.js";
import { checkoutLines, signatureOk, readNotice, startOfDay, findCheckoutPayment, _clearTaxCache } from "../../../worker/src/clover.js";
import { pickupTotals } from "../../src/lib/pickup.js";
import { PERFETTO as DATA } from "../../src/lib/menu-data.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";
import { PRICED } from "../clover-prices.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });

const API = "https://clover.test";
const ECOMM = "https://scl.clover.test";
const MID = "MERCHANT1";
const SECRET = "whsec-test-secret";

/* ---------- a fake Clover (and email service) ---------- */
let sent, calls, clover;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(String(url));
  const body = opts.body ? JSON.parse(opts.body) : null;
  if (u.host === "api.resend.com") { sent.push(body); return json({ id: "x" }); }
  // A fake DoorDash (delivery orders): a quote is $9.75; accepting one books it
  if (u.host === "doordash.test") {
    calls.push({ method: opts.method || "GET", path: u.pathname, body, host: "doordash" });
    if (u.pathname === "/drive/v2/quotes") return json({ external_delivery_id: body.external_delivery_id, fee: 975, delivery_status: "quote", dropoff_time_estimated: "2026-12-02T01:45:00Z" });
    const m = u.pathname.match(/^\/drive\/v2\/quotes\/(.+)\/accept$/);
    if (m) return json({ external_delivery_id: decodeURIComponent(m[1]), fee: 975, delivery_status: "created", tracking_url: "https://track.doordash.test/x", dropoff_time_estimated: "2026-12-02T01:45:00Z" });
    if (u.pathname.endsWith("/cancel")) return json({ external_delivery_id: "x", delivery_status: "cancelled" });
    return json({ message: "Not found" }, 404);
  }
  calls.push({ method: opts.method || "GET", path: u.pathname, search: u.search, body, headers: opts.headers || {} });
  const auth = opts.headers?.Authorization;
  if (u.origin === API && u.pathname === "/invoicingcheckoutservice/v1/checkouts") {
    if (auth !== "Bearer ecomm-key" || opts.headers["X-Clover-Merchant-Id"] !== MID) return json({ message: "Unauthorized" }, 401);
    if (clover.checkoutFails) return json({ error: { type: "api_error", message: "Service unavailable" } }, 503);
    const id = `sess-${++clover.sessions}`;
    clover.checkouts.push({ id, body });
    return json({ href: `https://checkout.clover.test/${id}`, checkoutSessionId: id, createdTime: 1, expirationTime: 2 });
  }
  if (u.origin === API && u.pathname.startsWith(`/v3/merchants/${MID}`)) {
    if (auth !== "Bearer api-token") return json({ message: "Unauthorized" }, 401);
    const rest = u.pathname.slice(`/v3/merchants/${MID}`.length);
    if (rest === "") return json({ id: MID, name: "Perfetto Italian Restaurant" });
    if (rest === "/tax_rates") return json({ elements: clover.taxRates });
    if (rest.startsWith("/payments/")) {
      const p = clover.payments[decodeURIComponent(rest.slice(10))];
      return p ? json(p) : json({ message: "Not found" }, 404);
    }
    if (rest === "/orders" && opts.method === "POST") return clover.orderFails ? json({ message: "Forbidden" }, 403) : json({ id: "FREEORDER1", ...body }); // an order with nothing to pay
    if (rest === "/orders" && opts.method !== "POST") return json({ elements: clover.orders.filter((o) => inWindow(u, o.createdTime)) }); // the orders Clover's payment page made
    if (rest === "/payments" || rest === "/refunds" || rest === "/items" || rest === "/modifier_groups") return json({ elements: [] }); // in-store sales and the menu: sales.test.mjs, menu.test.mjs
    if (rest.startsWith("/orders/")) return json({ id: rest.slice(8), ...body });
    if (rest.startsWith("/order_types")) return opts.method === "POST" ? json({ id: "OT1", ...body }) : json({ elements: [] });
    if (rest === "/print_event") return clover.printFails ? json({ message: "No order printer" }, 400) : json({ id: "PE1", state: "CREATED", orderRef: body.orderRef });
  }
  if (u.origin === ECOMM && u.pathname === "/v1/refunds") {
    if (auth !== "Bearer ecomm-key") return json({ error: { message: "Unauthorized" } }, 401);
    if (clover.refundFails) return json({ error: { type: "invalid_request_error", message: "Charge can't be refunded" } }, 400);
    return json({ id: "REF1", charge: body.charge, status: "succeeded" });
  }
  if (u.origin === ECOMM && u.pathname.endsWith("/returns")) {
    if (clover.refundFails) return json({ error: { message: "Order can't be returned" } }, 400);
    return json({ id: "RET1", status: "returned" });
  }
  return json({ message: "Unknown fake Clover address " + u.pathname }, 404);
};

/** An order's createdTime within the filter=createdTime>=… and createdTime<… asked for */
function inWindow(u, t) {
  for (const f of u.searchParams.getAll("filter")) {
    const m = /^createdTime(>=|<)(\d+)$/.exec(f);
    if (m && (m[1] === ">=" ? t < Number(m[2]) : t >= Number(m[2]))) return false;
  }
  return true;
}

const ORIGIN = "https://perfettotehachapi.com";
let env;
beforeEach(() => {
  _clearTaxCache();
  sent = [];
  calls = [];
  clover = {
    sessions: 0, checkouts: [], payments: {}, orders: [],
    taxRates: [{ id: "OTHER", name: "Liquor", rate: 1000000 }, { id: "TAX825", name: "Sales Tax", rate: 825000, isDefault: true }],
  };
  env = {
    DB: hasSqlite ? fakeD1() : null,
    KITCHEN_PIN: "246810",
    OWNER_PIN: "975310",
    RESEND_API_KEY: "re_test",
    CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
    CATERING_TO_EMAIL: "owners@example.com",
    ALLOWED_ORIGINS: ORIGIN,
    PICKUP_MODE: "live",
    SITE_URL: ORIGIN,
    EMAILS_PER_DAY: "0",
    TEST_NOW: "2026-12-01T23:00:00Z", // Tuesday 3 PM in Tehachapi
    CLOVER_MERCHANT_ID: MID,
    CLOVER_ECOMM_KEY: "ecomm-key",
    CLOVER_API_TOKEN: "api-token",
    CLOVER_WEBHOOK_SECRET: SECRET,
    CLOVER_API_BASE: API,
    CLOVER_ECOMM_BASE: ECOMM,
  };
});

const call = async (method, path, body, token, { ip = "1.2.3.4", origin = ORIGIN } = {}) => {
  const headers = { "Content-Type": "application/json", "CF-Connecting-IP": ip };
  if (origin) headers.Origin = origin;
  if (token) headers.Authorization = "Bearer " + token;
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return [r.status, await r.json()];
};
const login = async (pin = "975310") => (await call("POST", "/kitchen/login", { pin, name: "Mom" }))[1].token;
const act = (token, body) => call("POST", "/kitchen/action", body, token);
const order = (extra = {}) => ({
  items: [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }], // $66
  pickupTime: "17:15", name: "Maria Lopez", phone: "(661) 555-0100", email: "maria@example.com",
  notes: "No croutons", tip: { kind: "percent", value: 18 }, website: "", ...extra,
});
const cron = async () => {
  const waiting = [];
  await worker.scheduled({}, env, { waitUntil: (p) => waiting.push(p) });
  await Promise.all(waiting);
};

/** Clover's payment notice, signed as Clover signs it */
const sign = (raw, secret = SECRET, t = 1764630000) => `t=${t},v1=${crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
async function notice(fields, { secret = SECRET, header } = {}) {
  const raw = JSON.stringify({ createdTime: 1764630000000, message: "Approved for 8333", status: "APPROVED", type: "PAYMENT", merchantId: MID, ...fields });
  const headers = { "Content-Type": "application/json" };
  const sig = header ?? (secret ? sign(raw, secret) : "");
  if (sig) headers["Clover-Signature"] = sig;
  const r = await worker.fetch(new Request("https://w.example/clover/webhook", { method: "POST", headers, body: raw }), env);
  return [r.status, await r.text()];
}
/** The customer pays: Clover has the payment, then sends its notice */
async function pay(sessionId, paymentId = "PAY1", { amount, tip = 0, orderId = "CLOVERORDER1", result = "SUCCESS" } = {}) {
  const c = clover.checkouts.find((x) => x.id === sessionId);
  const total = c.body.shoppingCart.lineItems.reduce((n, l) => n + l.price * l.unitQty, 0);
  const tax = Math.round(c.body.shoppingCart.lineItems.filter((l) => l.taxRates).reduce((n, l) => n + l.price * l.unitQty, 0) * 0.0825);
  clover.payments[paymentId] = { id: paymentId, amount: amount ?? total + tax, tipAmount: tip, taxAmount: tax, result, order: { id: orderId } };
  return notice({ id: paymentId, data: sessionId });
}

/**
 * The customer pays, but Clover's notice never reaches the website: Clover has the payment,
 * and the order its payment page made of the website's dishes (a line per dish, quantity 1 each)
 */
function payQuietly(sessionId, paymentId = "PAY1", { orderId = "CLOVERORDER1", amount, after = 5000 } = {}) {
  const c = clover.checkouts.find((x) => x.id === sessionId);
  const lines = c.body.shoppingCart.lineItems;
  const total = lines.reduce((n, l) => n + l.price * l.unitQty, 0);
  const tax = Math.round(lines.filter((l) => l.taxRates).reduce((n, l) => n + l.price * l.unitQty, 0) * 0.0825);
  const at = Date.parse(env.TEST_NOW) + after;
  const payment = { id: paymentId, amount: amount ?? total + tax, tipAmount: 0, taxAmount: tax, result: "SUCCESS", createdTime: at };
  clover.payments[paymentId] = { ...payment, order: { id: orderId } };
  clover.orders.push({ id: orderId, createdTime: at, lineItems: { elements: lines.flatMap((l) => Array.from({ length: l.unitQty }, () => ({ name: l.name, price: l.price }))) }, payments: { elements: [payment] } });
}
const later = (seconds) => { env.TEST_NOW = new Date(Date.parse(env.TEST_NOW) + seconds * 1000).toISOString(); };
const everyMinute = async () => {
  const waiting = [];
  await worker.scheduled({ cron: "* * * * *" }, env, { waitUntil: (p) => waiting.push(p) });
  await Promise.all(waiting);
};

/* ---------- the pieces ---------- */

test("finding a checkout's payment among Clover's orders: same dishes, about the same amount, not rung up in the restaurant", () => {
  const checkout = { created_at: "2026-12-01T23:00:00.000Z", order: { items: [{ name: "Bolognese Lasagna", qty: 2 }, { name: "Caesar Salad", qty: 1 }], tip: 11.88, total: 83.33 } };
  const at = Date.parse(checkout.created_at);
  const line = (name, extra = {}) => ({ name, price: 100, ...extra });
  const order = (id, names, amount, t = at + 60e3, extra = {}) => ({ id, createdTime: t, lineItems: { elements: names.map((n) => line(n, extra)) }, payments: { elements: [{ id: "P-" + id, amount, tipAmount: 0, result: "SUCCESS", createdTime: t }] } });
  const ours = ["Bolognese Lasagna", "bolognese  lasagna", "Caesar Salad", "Tip"];
  // Found: the same dishes (any capitals and quantities), within 3 cents
  assert.equal(findCheckoutPayment(checkout, [order("A", ours, 8335)])?.id, "P-A");
  assert.equal(findCheckoutPayment(checkout, [order("A", ours, 8335)]).order.id, "A");
  // Not found: a dish more or less, more than 3 cents off, rung up from Clover's menu, made before the checkout, declined, already used
  assert.equal(findCheckoutPayment(checkout, [order("B", [...ours, "Garlic Bread"], 8333)]), null);
  assert.equal(findCheckoutPayment(checkout, [order("C", ["Bolognese Lasagna", "Tip"], 8333)]), null);
  assert.equal(findCheckoutPayment(checkout, [order("D", ours, 8340)]), null);
  assert.equal(findCheckoutPayment(checkout, [order("E", ours, 8333, at + 60e3, { item: { id: "I-LASAGNA" } })]), null);
  assert.equal(findCheckoutPayment(checkout, [order("F", ours, 8333, at - 10 * 60e3)]), null);
  const declined = order("G", ours, 8333);
  declined.payments.elements[0].result = "FAIL";
  assert.equal(findCheckoutPayment(checkout, [declined]), null);
  assert.equal(findCheckoutPayment(checkout, [order("H", ours, 8333)], new Set(["P-H"])), null);
  // Two that fit: the first one paid
  assert.equal(findCheckoutPayment(checkout, [order("J", ours, 8333, at + 120e3), order("K", ours, 8333, at + 30e3)]).id, "P-K");
  // No tip: no Tip line
  assert.equal(findCheckoutPayment({ ...checkout, order: { ...checkout.order, tip: 0, total: 71.45 } }, [order("L", ours.slice(0, 3), 7145)]).id, "P-L");
});

test("the payment page lists the dishes with Clover's tax rate, a promo shared out exactly, and the tip untaxed", () => {
  const live = { date: "2026-12-01", soldOut: [], closures: [], ...PRICED };
  const tax = { id: "TAX825", name: "Sales Tax", rate: 825000 };
  const t = pickupTotals(DATA, live, [{ id: "bolognese-lasagna", qty: 3, side: "Soup" }, { id: "caesar-salad", qty: 1 }], { kind: "amount", value: 7 }, { type: "dollars", value: 5, min: 0 });
  const lines = checkoutLines(t, tax);
  const food = lines.filter((l) => l.taxRates);
  assert.equal(food.reduce((n, l) => n + l.price * l.unitQty, 0), Math.round((t.subtotal - t.discount) * 100), "the food adds up to the discounted amount");
  assert.equal(food.reduce((n, l) => n + l.unitQty, 0), 4, "every dish is there");
  assert.ok(food.every((l) => l.taxRates[0].id === "TAX825" && l.taxRates[0].rate === 825000));
  assert.ok(food.every((l) => l.note.includes("promo price")));
  assert.match(food[0].note, /Soup/);
  assert.deepEqual(lines.at(-1), { name: "Tip", price: 700, unitQty: 1, note: "Thank you!" });

  const plain = checkoutLines(pickupTotals(DATA, live, [{ id: "caesar-salad", qty: 2 }], { kind: "none" }), tax);
  assert.equal(plain.length, 1, "no tip line without a tip, one line per dish");
  assert.equal(plain[0].unitQty, 2);
  assert.equal(plain[0].note, undefined);
});

test("Clover's signature: right secret, wrong secret, changed body", async () => {
  const raw = '{"type":"PAYMENT"}';
  assert.equal(await signatureOk(SECRET, sign(raw), raw), true);
  assert.equal(await signatureOk(SECRET, sign(raw, "other"), raw), false);
  assert.equal(await signatureOk(SECRET, sign(raw), raw + " "), false);
  assert.equal(await signatureOk(SECRET, "t=1", raw), false);
  assert.equal(await signatureOk("", sign(raw), raw), false);
  // A secret Clover means as base64 works too
  const b64 = Buffer.from("raw-secret-bytes!").toString("base64");
  const t = 1764630000;
  const v1 = crypto.createHmac("sha256", Buffer.from(b64, "base64")).update(`${t}.${raw}`).digest("hex");
  assert.equal(await signatureOk(b64, `t=${t},v1=${v1}`, raw), true);
  assert.deepEqual(readNotice({ Type: "payment", Status: "APPROVED", Id: "P1", Data: "S1", MerchantId: "M" }), { type: "PAYMENT", status: "APPROVED", paymentId: "P1", sessionId: "S1", merchantId: "M" });
});

test("midnight in Tehachapi, winter and summer", () => {
  assert.equal(new Date(startOfDay("2026-12-01")).toISOString(), "2026-12-01T08:00:00.000Z");
  assert.equal(new Date(startOfDay("2026-07-01")).toISOString(), "2026-07-01T07:00:00.000Z");
});

/* ---------- a paid order ---------- */

test("live: the customer pays on Clover's page; only Clover's notice makes the order, prints it and emails it", async () => {
  const [code, body] = await call("POST", "/pickup", order({ specials: true }));
  assert.equal(code, 200, JSON.stringify(body));
  assert.match(body.pay, /^https:\/\/checkout\.clover\.test\/sess-1$/);
  assert.equal(body.total, 83.33);
  const c = clover.checkouts[0].body;
  assert.equal(c.customer.firstName, "Maria");
  assert.equal(c.customer.lastName, "Lopez");
  assert.equal(c.customer.phoneNumber, "6615550100");
  assert.equal(c.redirectUrls.success, `${ORIGIN}/pickup?paid=${body.checkout}`);
  assert.equal(c.redirectUrls.cancel, `${ORIGIN}/pickup?unpaid=${body.checkout}`);
  assert.deepEqual(c.shoppingCart.lineItems.map((l) => [l.name, l.price, l.unitQty]), [["Bolognese Lasagna", 2600, 2], ["Caesar Salad", 1400, 1], ["Tip", 1188, 1]]);

  // Nothing reaches the kitchen or anyone's inbox until it's paid, but the pickup time is held
  assert.equal(sent.length, 0);
  const owner = await login();
  let [, st] = await call("GET", "/kitchen/state", null, owner);
  assert.equal(st.orders.length, 0);
  assert.equal(st.live.counts["17:15"], 1, "the pickup time is held while they pay");
  assert.deepEqual((await call("GET", `/pickup/checkout?id=${body.checkout}`))[1], { status: "waiting" });

  const [wc, wt] = await pay("sess-1");
  assert.equal(wc, 200, wt);
  [, st] = await call("GET", "/kitchen/state", null, owner);
  assert.equal(st.orders.length, 1);
  const o = st.orders[0];
  assert.equal(o.number, "P-1001");
  assert.equal(o.test, false);
  assert.equal(o.payment_id, "PAY1");
  assert.equal(o.paid, 83.33);
  assert.equal(o.clover_order_id, "CLOVERORDER1");
  assert.equal(o.printed, "sent");
  assert.ok(o.ticket.includes("PAID ONLINE"));
  assert.equal(st.live.counts["17:15"], 1, "the order holds the time now, not twice");

  // Named and printed in Clover
  const named = calls.find((x) => x.path === `/v3/merchants/${MID}/orders/CLOVERORDER1`);
  assert.equal(named.body.title, "P-1001 PICKUP 5:15 PM");
  assert.deepEqual(named.body.orderType, { id: "OT1" }, "labeled Online pickup in Clover");
  assert.match(named.body.note, /Maria Lopez · \(661\) 555-0100\nNotes: No croutons/);
  const printed = calls.find((x) => x.path === `/v3/merchants/${MID}/print_event`);
  assert.deepEqual(printed.body, { orderRef: { id: "CLOVERORDER1" } });

  // The two emails, as paid
  assert.equal(sent.length, 2);
  assert.match(sent[0].subject, /^Pickup order P-1001: 5:15 PM today, \$83\.33$/);
  assert.doesNotMatch(sent[0].subject + sent[1].subject, /TEST/);
  assert.match(sent[1].html, /Total paid/);

  // The page back from Clover shows the order
  const [, back] = await call("GET", `/pickup/checkout?id=${body.checkout}`);
  assert.equal(back.status, "paid");
  assert.equal(back.order.number, "P-1001");
  assert.equal(back.order.test, false);
  assert.equal(back.order.email, "maria@example.com");
  assert.equal(back.order.tipLabel, "Tip (18%)");

  // Clover sending the notice again changes nothing
  assert.equal((await pay("sess-1"))[0], 200);
  [, st] = await call("GET", "/kitchen/state", null, owner);
  assert.equal(st.orders.length, 1);
  assert.equal(sent.length, 2);

  // The customer list (they ticked the box) and the thank-you offer, as in test mode
  const [, people] = await call("GET", "/kitchen/customers", null, owner);
  assert.equal(people.customers[0].list, "subscribed");

  // Kitchen staff never see the money
  const kitchen = await login("246810");
  const [, ks] = await call("GET", "/kitchen/state", null, kitchen);
  assert.equal(ks.orders[0].paid, undefined);
  assert.equal(ks.orders[0].payment_id, undefined);
});

test("live: a notice with the wrong signature, a declined payment or a payment Clover doesn't have makes no order", async () => {
  const [, body] = await call("POST", "/pickup", order());
  clover.payments.PAY1 = { id: "PAY1", amount: 8333, result: "SUCCESS", order: { id: "O1" } };
  assert.equal((await notice({ id: "PAY1", data: "sess-1" }, { secret: "not-the-secret" }))[0], 401);
  assert.equal((await notice({ id: "PAY1", data: "sess-1" }, { header: "" }))[0], 401, "unsigned, once the secret is saved");
  assert.equal((await notice({ id: "PAY1", data: "sess-1", status: "DECLINED" }))[0], 200);
  assert.equal((await notice({ id: "PAY1", data: "sess-1", merchantId: "SOMEONEELSE" }))[0], 200);
  assert.equal((await notice({ id: "PAY1", data: "sess-unknown" }))[0], 200);
  clover.payments.PAY2 = { id: "PAY2", amount: 8333, result: "FAIL" };
  assert.equal((await notice({ id: "PAY2", data: "sess-1" }))[0], 200);
  assert.deepEqual((await call("GET", `/pickup/checkout?id=${body.checkout}`))[1], { status: "waiting" });
  assert.equal(sent.length, 0);

  // Before the secret is saved: the check with Clover is what counts
  delete env.CLOVER_WEBHOOK_SECRET;
  assert.equal((await notice({ id: "NOPE", data: "sess-1" }, { secret: "" }))[0], 400, "Clover has no such payment");
  assert.equal((await notice({ id: "PAY1", data: "sess-1" }, { secret: "" }))[0], 200);
  assert.equal((await call("GET", `/pickup/checkout?id=${body.checkout}`))[1].status, "paid");
});

test("live: the same payment can't pay for two orders", async () => {
  await call("POST", "/pickup", order());
  await call("POST", "/pickup", order({ pickupTime: "17:30", email: "tom@example.com", name: "Tom" }));
  await pay("sess-1", "PAY1");
  // Someone replays the first payment for the second checkout
  assert.equal((await notice({ id: "PAY1", data: "sess-2" }))[0], 200);
  const [, st] = await call("GET", "/kitchen/state", null, await login());
  assert.equal(st.orders.length, 1);
});

test("live: which of Clover's payments already have an order, on a night with a lot of them", async () => {
  assert.deepEqual([...await usedPayments(env, Array.from({ length: 150 }, (_, i) => `PAY${i}`))], []);
  assert.deepEqual([...await usedPayments(env, [])], []);
});

test("live: Clover's payment notice never comes: the page back from Clover finds the payment in Clover, and the order prints", async () => {
  const [, body] = await call("POST", "/pickup", order());
  // An in-store check rung up from Clover's menu for the same dishes and amount isn't it
  payQuietly("sess-1", "INSTORE", { orderId: "INSTORE-ORDER" });
  for (const li of clover.orders[0].lineItems.elements) li.item = { id: "I-" + li.name };
  delete clover.payments.INSTORE;
  payQuietly("sess-1", "PAY1", { orderId: "CLOVERORDER1", after: 8000 });

  // Just back from Clover's page: still waiting, and Clover isn't asked yet
  assert.deepEqual((await call("GET", `/pickup/checkout?id=${body.checkout}`))[1], { status: "waiting" });
  assert.equal(calls.filter((x) => x.path === `/v3/merchants/${MID}/orders` && x.method === "GET").length, 0);

  // A little later the page asks again, and the Worker finds the payment in Clover itself
  later(20);
  const [, back] = await call("GET", `/pickup/checkout?id=${body.checkout}`);
  assert.equal(back.status, "paid", JSON.stringify(back));
  assert.equal(back.order.number, "P-1001");
  const owner = await login();
  let [, st] = await call("GET", "/kitchen/state", null, owner);
  assert.equal(st.orders.length, 1);
  assert.equal(st.orders[0].payment_id, "PAY1");
  assert.equal(st.orders[0].clover_order_id, "CLOVERORDER1");
  assert.equal(st.orders[0].printed, "sent");
  assert.deepEqual(calls.find((x) => x.path === `/v3/merchants/${MID}/print_event`).body, { orderRef: { id: "CLOVERORDER1" } });
  assert.equal(sent.length, 2, "the two emails");

  // The page asking again, the every-minute check and a late notice change nothing
  later(10);
  assert.equal((await call("GET", `/pickup/checkout?id=${body.checkout}`))[1].status, "paid");
  await everyMinute();
  assert.equal((await notice({ id: "PAY1", data: "sess-1" }))[0], 200);
  [, st] = await call("GET", "/kitchen/state", null, owner);
  assert.equal(st.orders.length, 1);
  assert.equal(sent.length, 2);
  // The owners' Clover check shows what the late notice did
  const [, check] = await call("GET", "/kitchen/clover", null, owner);
  assert.equal(check.notice.status, 200);
  assert.equal(check.notice.result, "Already done");
});

test("live: with the page closed, the every-minute check finds paid orders; a notice with the wrong signature gets its order found at once", async () => {
  const [, a] = await call("POST", "/pickup", order());
  const [, b] = await call("POST", "/pickup", order({ pickupTime: "17:30", email: "tom@example.com", name: "Tom Reyes" }));
  payQuietly("sess-1", "PAY1", { orderId: "CO1" }); // Maria paid and closed the tab; Tom didn't pay
  const owner = await login();
  const [, none] = await call("GET", "/kitchen/clover", null, owner);
  assert.equal(none.notice, null, "Clover hasn't sent a notice yet");

  // Not looked for in its first minute (the notice usually comes in seconds)
  await everyMinute();
  let [, st] = await call("GET", "/kitchen/state", null, owner);
  assert.equal(st.orders.length, 0);
  later(90);
  await everyMinute();
  [, st] = await call("GET", "/kitchen/state", null, owner);
  assert.deepEqual(st.orders.map((o) => [o.name, o.payment_id, o.printed]), [["Maria Lopez", "PAY1", "sent"]]);
  assert.equal((await call("GET", `/pickup/checkout?id=${a.checkout}`))[1].status, "paid");
  assert.equal((await call("GET", `/pickup/checkout?id=${b.checkout}`))[1].status, "waiting");

  // Clover's notice signed with a secret that doesn't match: refused, but the payment is found in Clover
  const [, c] = await call("POST", "/pickup", order({ pickupTime: "17:45", email: "ann@example.com", name: "Ann Cho" }));
  const ann = clover.checkouts.at(-1).id; // (the owners' Clover check opened a payment page too)
  payQuietly(ann, "PAY3", { orderId: "CO3" });
  assert.equal((await notice({ id: "PAY3", data: ann }, { secret: "an-old-secret" }))[0], 401);
  assert.equal((await call("GET", `/pickup/checkout?id=${c.checkout}`))[1].status, "paid");
  const [, check] = await call("GET", "/kitchen/clover", null, owner);
  assert.equal(check.notice.status, 401);
  assert.ok(check.problems.some((p) => /different secret/.test(p)));

  // A payment found after the checkout ran out still makes the order (paid is paid)
  later(31 * 60);
  await cron();
  assert.equal((await call("GET", `/pickup/checkout?id=${b.checkout}`))[1].status, "unpaid");
  payQuietly("sess-2", "PAY2", { orderId: "CO2", after: -20 * 60e3 });
  await everyMinute();
  assert.equal((await call("GET", `/pickup/checkout?id=${b.checkout}`))[1].status, "paid");
  [, st] = await call("GET", "/kitchen/state", null, owner);
  assert.equal(st.orders.length, 3);

  // After two hours nobody's looking any more
  const asked = calls.length;
  later(2 * 3600);
  await everyMinute();
  assert.equal(calls.filter((x) => x.path === `/v3/merchants/${MID}/orders`).length, calls.slice(0, asked).filter((x) => x.path === `/v3/merchants/${MID}/orders`).length);
});

test("live: a cent or two off on Clover's tax is taken as charged; more than that is flagged for the owners", async () => {
  await call("POST", "/pickup", order());
  await pay("sess-1", "PAY1", { amount: 8334 - 1188 + 1188 });
  await call("POST", "/pickup", order({ pickupTime: "17:30", email: "tom@example.com", name: "Tom" }));
  await pay("sess-2", "PAY2", { amount: 5000 });
  const [, st] = await call("GET", "/kitchen/state", null, await login());
  const [a, b] = st.orders;
  assert.equal(a.total, 83.34);
  assert.equal(a.tax, 5.46);
  assert.equal(a.pay_note, null);
  assert.equal(b.total, 83.33, "the order as placed");
  assert.equal(b.paid, 50);
  assert.match(b.pay_note, /Clover charged \$50; the order came to \$83\.33/);
});

test("live: an order a promo code covers entirely skips the payment page, and is made in Clover and printed", async () => {
  await call("GET", "/status"); // makes the tables
  await env.DB.prepare("INSERT INTO contacts (email, name, created_at) VALUES ('maria@example.com', 'Maria Lopez', '2026-11-01T00:00:00Z')").run();
  await env.DB.prepare("INSERT INTO promo_codes (code, contact_id, email, kind, type, value, min_order, expires, created_at) VALUES ('PFAAAACCCC', 1, 'maria@example.com', 'gift', 'dollars', 100, 0, '2026-12-31', '2026-11-01T00:00:00Z')").run();
  const [code, body] = await call("POST", "/pickup", order({ promo: "PF-AAAA-CCCC", tip: { kind: "none" } }));
  assert.equal(code, 200, JSON.stringify(body));
  assert.equal(body.pay, undefined, "no payment page");
  assert.equal(clover.checkouts.length, 0);
  assert.equal(body.number, "P-1001");

  // Made in Clover: the dishes (a line a plate), the code as a discount, $0, labeled and named like a paid order; then printed
  const path = (p) => `/v3/merchants/${MID}${p}`;
  const made = calls.find((x) => x.path === path("/orders") && x.method === "POST");
  assert.equal(made.body.total, 0);
  assert.equal(made.body.title, "P-1001 PICKUP 5:15 PM");
  assert.deepEqual(made.body.orderType, { id: "OT1" });
  assert.match(made.body.note, /Online pickup 5:15 PM · Maria Lopez · \(661\) 555-0100 · NOTHING TO PAY\nNotes: No croutons/);
  const lines = calls.find((x) => x.path === path("/orders/FREEORDER1/bulk_line_items"));
  assert.deepEqual(lines.body.items.map((l) => [l.name, l.price, l.note]), [["Bolognese Lasagna", 2600, "Soup"], ["Bolognese Lasagna", 2600, "Soup"], ["Caesar Salad", 1400, undefined]]);
  const discount = calls.find((x) => x.path === path("/orders/FREEORDER1/discounts"));
  assert.deepEqual(discount.body, { name: "Promo PF-AAAA-CCCC", amount: -6600 });
  const total = calls.filter((x) => x.path === path("/orders/FREEORDER1")).at(-1);
  assert.deepEqual(total.body, { total: 0 });
  assert.deepEqual(calls.find((x) => x.path === path("/print_event")).body, { orderRef: { id: "FREEORDER1" } });

  // In the kitchen app (not a test order), with the code used, and both emails sent
  const [, st] = await call("GET", "/kitchen/state", null, await login());
  const o = st.orders[0];
  assert.deepEqual([o.test, o.total, o.discount, o.payment_id, o.clover_order_id, o.printed, o.pay_note], [false, 0, 66, null, "FREEORDER1", "sent", "Nothing to pay"]);
  assert.ok((await env.DB.prepare("SELECT used_at FROM promo_codes WHERE code = 'PFAAAACCCC'").first()).used_at);
  assert.equal(sent.length, 2);
});

test("live: a free order Clover won't take is still in, and the kitchen app says it didn't print", async () => {
  await call("GET", "/status"); // makes the tables
  await env.DB.prepare("INSERT INTO contacts (email, name, created_at) VALUES ('maria@example.com', 'Maria Lopez', '2026-11-01T00:00:00Z')").run();
  await env.DB.prepare("INSERT INTO promo_codes (code, contact_id, email, kind, type, value, min_order, expires, created_at) VALUES ('PFAAAADDDD', 1, 'maria@example.com', 'gift', 'dollars', 100, 0, '2026-12-31', '2026-11-01T00:00:00Z')").run();
  clover.orderFails = true;
  const [code] = await call("POST", "/pickup", order({ promo: "PFAAAADDDD", tip: { kind: "none" } }));
  assert.equal(code, 200);
  const [, st] = await call("GET", "/kitchen/state", null, await login());
  assert.match(st.orders[0].printed, /Clover 403/);
  assert.equal(st.orders[0].clover_order_id, null);
  assert.equal(sent.length, 2);
});

test("live: if it won't print, the order is still in and the kitchen app says so", async () => {
  clover.printFails = true;
  await call("POST", "/pickup", order());
  await pay("sess-1");
  const [, st] = await call("GET", "/kitchen/state", null, await login());
  assert.match(st.orders[0].printed, /Clover 400: No order printer/);
  assert.equal(sent.length, 2);
});

test("live: as soon as possible counts from when the payment came in", async () => {
  await call("POST", "/pickup", order({ pickupTime: "asap" }));
  env.TEST_NOW = "2026-12-02T00:50:00Z"; // 4:50 PM: paid 20 minutes after opening, well after they ordered
  await pay("sess-1");
  const [, st] = await call("GET", "/kitchen/state", null, await login());
  assert.equal(st.orders[0].asap, true);
  assert.ok(st.orders[0].pickup_time >= "17:05", st.orders[0].pickup_time);
});

/* ---------- unpaid ---------- */

test("live: coming back without paying frees the time and the promo code; an unpaid checkout runs out after half an hour", async () => {
  // A promo code for Maria
  await call("GET", "/status");
  await env.DB.prepare("INSERT INTO contacts (email, name, created_at) VALUES ('maria@example.com', 'Maria Lopez', '2026-11-01T00:00:00Z')").run();
  await env.DB.prepare("INSERT INTO promo_codes (code, contact_id, email, kind, type, value, min_order, expires, created_at) VALUES ('PFAAAABBBB', 1, 'maria@example.com', 'gift', 'dollars', 5, 0, '2026-12-31', '2026-11-01T00:00:00Z')").run();
  const used = async () => (await env.DB.prepare("SELECT used_at, order_id FROM promo_codes WHERE code = 'PFAAAABBBB'").first());

  const [, a] = await call("POST", "/pickup", order({ promo: "PF-AAAA-BBBB" }));
  assert.ok(a.pay);
  assert.ok((await used()).used_at, "held while they pay");
  assert.equal(clover.checkouts[0].body.shoppingCart.lineItems.filter((l) => l.taxRates).reduce((n, l) => n + l.price * l.unitQty, 0), 6100);
  // They came back from Clover's page without paying
  await call("POST", "/pickup/checkout/cancel", { id: a.checkout });
  assert.equal((await used()).used_at, null);
  assert.deepEqual((await call("GET", `/pickup/checkout?id=${a.checkout}`))[1], { status: "unpaid" });
  const [, s1] = await call("GET", "/status");
  assert.equal(s1.counts["17:15"], undefined);

  // They try again, then close the tab: the code is theirs to use again right away
  const [, b] = await call("POST", "/pickup", order({ promo: "PF-AAAA-BBBB" }));
  const [cc, c] = await call("POST", "/pickup", order({ promo: "PF-AAAA-BBBB" }));
  assert.equal(cc, 200, JSON.stringify(c));
  assert.deepEqual((await call("GET", `/pickup/checkout?id=${b.checkout}`))[1], { status: "unpaid" }, "the earlier try is replaced");

  // Half an hour later the schedule gives everything back
  env.TEST_NOW = "2026-12-01T23:31:00Z";
  await cron();
  assert.deepEqual((await call("GET", `/pickup/checkout?id=${c.checkout}`))[1], { status: "unpaid" });
  assert.equal((await used()).used_at, null);
  const [, s2] = await call("GET", "/status");
  assert.equal(s2.counts["17:15"], undefined);

  // ...but if Clover's notice comes in after all, the paid order is made, with its code
  await pay("sess-3");
  const [, back] = await call("GET", `/pickup/checkout?id=${c.checkout}`);
  assert.equal(back.status, "paid");
  assert.equal(back.order.discount, 5);
  assert.equal(back.order.promoCode, "PF-AAAA-BBBB");
  assert.equal((await used()).order_id, 1);
});

test("live: if Clover's page won't open, nothing is held and the customer is told to try again or call", async () => {
  clover.checkoutFails = true;
  const [code, body] = await call("POST", "/pickup", order());
  assert.equal(code, 502);
  assert.match(body.error, /couldn't open the payment page.*\(661\) 822-1711/);
  const [, s] = await call("GET", "/status");
  assert.equal(s.counts["17:15"], undefined);
});

test("live without the Clover keys: orders are refused, not taken unpaid", async () => {
  delete env.CLOVER_ECOMM_KEY;
  const [code, body] = await call("POST", "/pickup", order());
  assert.equal(code, 503);
  assert.match(body.error, /isn't connected yet/);
});

test("live: no 8.25% tax rate in Clover means no payment page (rather than charging no tax)", async () => {
  clover.taxRates = [{ id: "OTHER", name: "Liquor", rate: 1000000 }];
  const [code, body] = await call("POST", "/pickup", order());
  assert.equal(code, 502);
  assert.match(body.error, /couldn't open the payment page/);
  assert.equal(clover.checkouts.length, 0);
  const [, c] = await call("GET", "/kitchen/clover", null, await login());
  assert.ok(c.problems.some((p) => /Clover has no 8\.25% tax rate/.test(p)), JSON.stringify(c.problems));
});

/* ---------- refunds ---------- */

test("cancelling a paid order refunds the card; a refunded order can't be brought back", async () => {
  await call("POST", "/pickup", order());
  await pay("sess-1");
  const owner = await login();
  const [code, res] = await act(owner, { action: "order.status", id: 1, status: "cancelled" });
  assert.equal(code, 200, JSON.stringify(res));
  assert.match(res.done, /Marked P-1001 cancelled and refunded \$83\.33 to the customer's card/);
  const refund = calls.find((x) => x.path === "/v1/refunds");
  assert.deepEqual(refund.body, { charge: "PAY1" });
  assert.equal(refund.headers["Idempotency-Key"], "refund-PAY1");
  assert.equal(res.orders[0].refund_id, "REF1");
  const [back, b] = await act(owner, { action: "order.status", id: 1, status: "new" });
  assert.equal(back, 400);
  assert.match(b.error, /was refunded, so it can't be brought back/);
});

test("if the refund doesn't go through, the order is cancelled and the owners are told to refund it on the Clover device", async () => {
  clover.refundFails = true;
  await call("POST", "/pickup", order());
  await pay("sess-1");
  const owner = await login();
  const [, res] = await act(owner, { action: "order.status", id: 1, status: "cancelled" });
  assert.match(res.done, /The \$83\.33 refund didn't go through, so refund it on the Clover device/);
  assert.equal(res.orders[0].status, "cancelled");
  assert.match(res.orders[0].refund_error, /Charge can't be refunded/);
  assert.ok(calls.some((x) => x.path === "/v1/orders/CLOVERORDER1/returns"), "it tried the order too");
});

test("test orders are never refunded (nothing was charged)", async () => {
  env.PICKUP_MODE = "test";
  await call("POST", "/pickup", order());
  const [, res] = await act(await login(), { action: "order.status", id: 1, status: "cancelled" });
  assert.equal(res.done, "Marked P-1001 cancelled");
  assert.equal(calls.filter((x) => x.path.includes("refund")).length, 0);
});

/* ---------- the owners' check ---------- */

test("the owners can check the Clover connection without charging anyone; staff can't", async () => {
  const owner = await login();
  const [code, c] = await call("GET", "/kitchen/clover", null, owner);
  assert.equal(code, 200, JSON.stringify(c));
  assert.equal(c.mode, "live");
  assert.equal(c.merchant, "Perfetto Italian Restaurant");
  assert.equal(c.tax, "Sales Tax (8.25%)");
  assert.equal(c.payments, "ok");
  assert.deepEqual(c.problems, []);
  assert.equal(clover.checkouts.at(-1).body.shoppingCart.lineItems[0].price, 100);

  env.CLOVER_ECOMM_KEY = "wrong";
  delete env.CLOVER_WEBHOOK_SECRET;
  const [, bad] = await call("GET", "/kitchen/clover", null, owner);
  assert.equal(bad.payments, "");
  assert.ok(bad.problems.some((p) => /didn't accept the payment key/.test(p)));
  assert.ok(bad.problems.some((p) => /CLOVER_WEBHOOK_SECRET/.test(p)));

  const [staff] = await call("GET", "/kitchen/clover", null, await login("246810"));
  assert.equal(staff, 403);
});

/* ---------- delivery by DoorDash, paid on Clover's page ---------- */

const DOORDASH = {
  DOORDASH_DEVELOPER_ID: "1a2b3c4d-1111-2222-3333-444455556666", DOORDASH_KEY_ID: "9f8e7d6c-aaaa-bbbb-cccc-ddddeeeeffff",
  DOORDASH_SIGNING_SECRET: crypto.randomBytes(32).toString("base64url"), DOORDASH_API_BASE: "https://doordash.test",
};
const ADDRESS = "100 W Tehachapi Blvd, Tehachapi, CA 93561";
/** Delivery on, and a delivery order's fields with a fresh DoorDash price */
async function deliveryOrder(extra = {}) {
  Object.assign(env, DOORDASH);
  await act(await login(), { action: "delivery", on: true });
  const o = order(extra);
  const [qc, q] = await call("POST", "/pickup/delivery", { address: ADDRESS, items: o.items, tip: o.tip, pickupTime: o.pickupTime });
  assert.equal(qc, 200, JSON.stringify(q));
  return { ...o, fulfillment: "delivery", address: ADDRESS, instructions: "", deliveryQuote: q.quote };
}
const accepted = () => calls.filter((c) => c.host === "doordash" && c.path.endsWith("/accept")).length;

test("live delivery: Clover's page lists the delivery on its own, untaxed, with the Dasher's tip; DoorDash is booked only once it's paid", async () => {
  const [code, body] = await call("POST", "/pickup", await deliveryOrder());
  assert.equal(code, 200, JSON.stringify(body));
  assert.equal(body.total, 93.33, "$83.33 and $10 for delivery");
  const lines = clover.checkouts[0].body.shoppingCart.lineItems;
  assert.deepEqual(lines.slice(-2).map((l) => [l.name, l.price, l.unitQty, l.taxRates]), [["Delivery (DoorDash)", 1000, 1, undefined], ["Dasher tip", 1188, 1, undefined]]);
  assert.equal(accepted(), 0, "not booked before it's paid");

  const [wc, wt] = await pay("sess-1");
  assert.equal(wc, 200, wt);
  assert.equal(accepted(), 1, "booked once Clover says it's paid");
  const [, st] = await call("GET", "/kitchen/state", null, await login());
  const o = st.orders[0];
  assert.equal(o.payment_id, "PAY1");
  assert.equal(o.paid, 93.33);
  assert.equal(o.delivery.status, "booked");
  assert.equal(o.delivery.trackingUrl, "https://track.doordash.test/x");
  // A repeat of the notice books nothing twice
  await pay("sess-1");
  assert.equal(accepted(), 1);

  // Cancelled: the delivery first, then the whole amount back to the card
  const [cc, res] = await act(await login(), { action: "order.status", id: o.id, status: "cancelled" });
  assert.equal(cc, 200, JSON.stringify(res));
  assert.match(res.done, /^Marked P-\d+ cancelled, cancelled the DoorDash delivery and refunded \$93\.33 to the customer's card$/);
});

test("live delivery: a payment Clover's notice missed is still found (the delivery and Dasher tip lines count as the website's) and booked", async () => {
  await call("POST", "/pickup", await deliveryOrder());
  payQuietly("sess-1", "PAY1", { orderId: "CO1" });
  later(90);
  await everyMinute();
  const [, st] = await call("GET", "/kitchen/state", null, await login());
  assert.deepEqual(st.orders.map((o) => [o.payment_id, o.delivery?.status]), [["PAY1", "booked"]]);
  assert.equal(accepted(), 1);
});

test("live delivery with a free-delivery code: no delivery line on Clover's page, and DoorDash is still booked (the restaurant pays it)", async () => {
  const o = await deliveryOrder();
  const [gc, g] = await act(await login(), { action: "code.gift", email: "maria@example.com", offer: { type: "delivery", value: 0, min: 50, validDays: 30 } });
  assert.equal(gc, 200, JSON.stringify(g));
  const code = /PF-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(g.done)[0];
  const [pc, body] = await call("POST", "/pickup", { ...o, promo: code });
  assert.equal(pc, 200, JSON.stringify(body));
  assert.equal(body.total, 83.33, "the same as a pickup order");
  const names = clover.checkouts[0].body.shoppingCart.lineItems.map((l) => l.name);
  assert.ok(!names.some((n) => /Delivery/.test(n)), names.join(", "));
  assert.equal(names.at(-1), "Dasher tip");
  await pay("sess-1");
  const [, st] = await call("GET", "/kitchen/state", null, await login());
  assert.equal(st.orders[0].delivery.status, "booked");
  assert.equal(st.orders[0].delivery.free, true);
  assert.equal(st.orders[0].delivery.bookedFee, 975);
});
