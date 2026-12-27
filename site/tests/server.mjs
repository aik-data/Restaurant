/*
 * Test servers for the browser tests (started by playwright.config.ts):
 *   :8788  the test build (dist-test, forms send to the Worker below)
 *   :8789  a copy built with no email backend (dist-nomail, forms in preview mode)
 *   :8790  a copy built with catering prices on (dist-prices: the full price catering menu and order)
 *   :8787  the real email Worker (worker/src/index.js) with a fake email service
 *          and an in-memory database: emails are kept instead of sent.
 *          GET /__sent lists them (GET /__pushes the notifications), POST /__reset clears them and the database,
 *          POST /__cron {"at": ISO time} runs the Worker's 15-minute schedule (promo emails that are due;
 *          the Clover menu at the top of the hour, sales the other quarter hours),
 *          POST /__now {"now": ISO time} sets the Worker's clock (the browser
 *          tests set the page's clock to match). The kitchen app's staff PIN is 246810, the owner PIN 975310.
 *          POST /__mode {"mode": "live"} switches online ordering to live (Clover payments; /__reset goes back to test).
 *          GET /__uber lists what the Worker asked the fake Uber Direct.
 *          GET /__doordash lists what the Worker asked the fake DoorDash; POST /__doordash {"status": "picked_up",
 *          "dasher": "Sam"} moves every booked delivery along (the Worker's next check with DoorDash sees it).
 *          POST /__catering {"prices": true} switches the Worker's catering prices on (for the :8790 copy;
 *          /__reset goes back to menu-data.js's setting).
 *          A fake Clover answers the Worker's Clover requests, and its payment page is
 *          GET /__clover/pay/<session>: "Pay" sends the Worker Clover's signed payment
 *          notice and returns to the website; "Cancel" returns without paying.
 *          POST /__clover/checks {"checks": [{"id": "A", "title": "4", "lines": ["Chicken Marsala"], "minutes": 5}], "paid": ["A"]}
 *          saves checks as the Flex would (minutes ago; note and device too), and pays them (for the dining room).
 *          GET /__clover lists what the Worker asked Clover for (checkouts, prints, refunds).
 *          POST /__clover/menu {"price": {"Chicken Marsala": 2900}, "remove": ["Tiramisu"], "add": {"House Wine Glass": 800}} changes the fake Clover menu
 *          ("items": [...] in Clover's own shape replaces all of it).
 */
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../../worker/src/index.js";
import { PERFETTO } from "../src/lib/menu-data.js";
import { fakeD1 } from "./fake-d1.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
// Catering prices as menu-data.js has them (POST /__catering changes them for a test; /__reset puts them back)
const CATERING_PRICES = PERFETTO.cateringPrices;
const sent = [];
const pushes = [];

/* A fake Clover: payment pages, payments, the order printer, refunds and in-store sales */
const CLOVER_SECRET = "test-webhook-secret";
let clover;
/* The fake Clover menu: exact names, near names ("Chicken Cacciatore", "Fett Alfredo"), add-ons as
   modifiers, an item priced at the register, items that aren't on the website (two in an Add On
   category, to make add-ons from, and a special). Every website price comes from here once the
   menu is read; dishes with no item here have none */
const MENU = () => ({
  items: [
    { id: "I-MARSALA", name: "Chicken Marsala", price: 2800, priceType: "FIXED", categories: { elements: [{ name: "Entrees" }] } },
    { id: "I-LASAGNA", name: "Bolognese Lasagna", price: 2600, priceType: "FIXED", categories: { elements: [{ name: "Pasta" }] } },
    { id: "I-CACC", name: "Chicken Cacciatore", price: 2600, priceType: "FIXED", categories: { elements: [{ name: "Entrees" }] } },
    { id: "I-FETT", name: "Fett Alfredo", price: 2400, priceType: "FIXED", categories: { elements: [{ name: "Pasta" }] } },
    { id: "I-TIRA", name: "Tiramisu", price: 900, priceType: "FIXED", categories: { elements: [{ name: "Desserts" }] } },
    { id: "I-CAESAR", name: "Caesar Salad", price: 1400, priceType: "FIXED", categories: { elements: [{ name: "Salads" }] } },
    { id: "I-GARLIC", name: "Garlic Bread", price: 600, priceType: "FIXED", categories: { elements: [{ name: "Appetizers" }] } },
    { id: "I-KIDS", name: "Kids Spaghetti", price: 1000, priceType: "FIXED", categories: { elements: [{ name: "Kids" }] } },
    { id: "I-PESTO", name: "Pesto Pasta", price: 2200, priceType: "FIXED", categories: { elements: [{ name: "Pasta" }] } },
    { id: "I-OPEN", name: "Open Item", price: 0, priceType: "VARIABLE", categories: { elements: [] } },
    { id: "I-XCHEESE", name: "Extra Cheese", price: 400, priceType: "FIXED", categories: { elements: [{ name: "Add On" }] } },
    { id: "I-TRUFFLE", name: "Truffle Oil", price: 1000, priceType: "FIXED", categories: { elements: [{ name: "Add On" }] } },
    { id: "I-OSSO", name: "Osso Buco", price: 3200, priceType: "FIXED", categories: { elements: [{ name: "Specials" }] } },
    { id: "I-SPECIAL", name: "Special", price: 0, priceType: "VARIABLE", categories: { elements: [{ name: "Specials" }] } },
    { id: "I-CUPGRADE", name: "Caesar Upgrade", price: 400, priceType: "FIXED", categories: { elements: [{ name: "Add On" }] } },
  ],
  groups: [
    { id: "G-PROTEIN", name: "Add protein", modifiers: { elements: [{ id: "M-CHICKEN", name: "Chicken", price: 700 }, { id: "M-SHRIMP", name: "Shrimp", price: 800 }] } },
    { id: "G-EGGPLANT", name: "Eggplant extras", modifiers: { elements: [{ id: "M-PASTA", name: "Pasta", price: 500 }] } },
  ],
});
/* In-store sales at the restaurant: two checks on Tuesday Dec 1 (a card at lunch, cash before 3 p.m.,
   the test clock's time) and one the Tuesday before, for the comparison */
const at = (iso) => Date.parse(iso);
const CARD = { id: "T-CARD", labelKey: "com.clover.tender.credit_card", label: "Credit Card" };
const CASH = { id: "T-CASH", labelKey: "com.clover.tender.cash", label: "Cash" };
const line = (id, name, price) => ({ id: "L-" + Math.random().toString(36).slice(2, 8), name, price, ...(id ? { item: { id } } : {}) });
const STORE = () => ({
  payments: [
    { id: "STORE1", amount: 5413, taxAmount: 413, tipAmount: 800, result: "SUCCESS", createdTime: at("2026-12-01T20:30:00Z"), tender: CARD, order: { id: "SO-1" } },
    { id: "STORE2", amount: 2165, taxAmount: 165, tipAmount: 0, result: "SUCCESS", createdTime: at("2026-12-01T21:45:00Z"), tender: CASH, order: { id: "SO-2" } },
    { id: "STORE3", amount: 4330, taxAmount: 330, tipAmount: 600, result: "SUCCESS", createdTime: at("2026-11-25T03:00:00Z"), tender: CARD, order: { id: "SO-3" } },
  ],
  orders: [
    { id: "SO-1", createdTime: at("2026-12-01T19:50:00Z"), lineItems: { elements: [line("I-MARSALA", "Chicken Marsala", 2800), line("I-CAESAR", "Caesar Salad", 1400), line("I-GARLIC", "Garlic Bread", 600), line(null, "Soda", 200)] } },
    { id: "SO-2", createdTime: at("2026-12-01T21:20:00Z"), lineItems: { elements: [line("I-KIDS", "Kids Spaghetti", 1000), line("I-KIDS", "Kids Spaghetti", 1000)] } },
    { id: "SO-3", createdTime: at("2026-11-25T02:10:00Z"), lineItems: { elements: [line("I-MARSALA", "Chicken Marsala", 2800), line("I-TIRA", "Tiramisu", 900), line(null, "Coffee", 300)] } },
  ],
});
/** Clover's list filters: createdTime>=from and createdTime<to */
function created(u, list) {
  let from = -Infinity, to = Infinity;
  for (const f of u.searchParams.getAll("filter")) {
    const m = /^createdTime(>=|<)(\d+)$/.exec(f);
    if (m && m[1] === ">=") from = Number(m[2]);
    if (m && m[1] === "<") to = Number(m[2]);
  }
  return Number(u.searchParams.get("offset")) ? [] : list.filter((x) => x.createdTime >= from && x.createdTime < to);
}
const freshClover = () => ({ sessions: {}, n: 0, payments: {}, calls: [], menu: MENU(), store: STORE() });
clover = freshClover();
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
function fakeClover(u, opts) {
  const body = opts.body ? JSON.parse(opts.body) : null;
  clover.calls.push({ method: opts.method || "GET", path: u.pathname, body });
  const m = "/v3/merchants/TESTMERCHANT";
  if (u.pathname === "/invoicingcheckoutservice/v1/checkouts") {
    const id = `sess-${++clover.n}`;
    clover.sessions[id] = body;
    return json({ href: `http://localhost:8787/__clover/pay/${id}`, checkoutSessionId: id, createdTime: Date.now(), expirationTime: Date.now() + 9e5 });
  }
  if (u.pathname === m) return json({ id: "TESTMERCHANT", name: "Perfetto Italian Restaurant" });
  if (u.pathname === m + "/tax_rates") return json({ elements: [{ id: "TAX825", name: "Sales Tax", rate: 825000, isDefault: true }] });
  if (u.pathname.startsWith(m + "/payments/")) {
    const p = clover.payments[u.pathname.slice(m.length + 10)];
    return p ? json(p) : json({ message: "Not found" }, 404);
  }
  if (u.pathname === m + "/payments") return json({ elements: created(u, [...clover.store.payments, ...Object.values(clover.payments)]) });
  if (u.pathname === m + "/refunds") return json({ elements: [] });
  if (u.pathname === m + "/orders" && opts.method === "POST") return json({ id: `FREE-${++clover.n}`, ...body }); // an order with nothing to pay
  if (u.pathname === m + "/orders") return json({ elements: created(u, clover.store.orders) });
  if (u.pathname === m + "/items" && opts.method === "POST") return json({ id: "ITEM-GIFT", ...body }); // the Gift card item (giftcards.js)
  if (u.pathname === m + "/items") return json({ elements: Number(u.searchParams.get("offset")) ? [] : clover.menu.items });
  if (u.pathname === m + "/modifier_groups") return json({ elements: Number(u.searchParams.get("offset")) ? [] : clover.menu.groups });
  if (u.pathname.startsWith(m + "/print_event/")) return json({ message: "Not found" }, 404); // Clover forgets a print that's done
  // A table's check from the order pad: made in one go, read back, added to, its total saved (the $0 tickets are only answered)
  const sold = (l) => ({ id: `LI-${++clover.n}`, ...l, ...(l.item ? { taxRates: { elements: [{ id: "TAX825", name: "Sales Tax", rate: 825000 }] } } : {}) });
  if (u.pathname === m + "/atomic_order/orders") {
    const lines = body.orderCart.lineItems.map(sold);
    const o = { id: `PAD-${++clover.n}`, title: body.orderCart.title, note: body.orderCart.note || "", state: "open", createdTime: env.TEST_NOW ? Date.parse(env.TEST_NOW) : Date.now(), total: Math.round(lines.reduce((n, l) => n + l.price, 0) * 1.0825), lineItems: { elements: lines } };
    clover.store.orders.unshift(o);
    return json(o);
  }
  const [, id, more] = /\/orders\/([^/]+)(\/bulk_line_items)?$/.exec(u.pathname) || [], kept = clover.store.orders.find((o) => o.id === id);
  if (kept) {
    if (more) kept.lineItems.elements.push(...body.items.map(sold));
    else if (opts.method === "POST") Object.assign(kept, body);
    return json(kept);
  }
  if (u.pathname.startsWith(m + "/orders/")) return json({ id: u.pathname.slice(m.length + 8), ...body });
  // Gift cards (giftcards.js): Clover's own "External Gift Card" tender (as at the restaurant), and its payments recorded on orders
  if (u.pathname === m + "/tenders") return (opts.method || "GET") === "POST" ? json({ id: "TENDER-GIFT", ...body }) : json({ elements: [{ id: "TENDER-CASH", label: "Cash" }, { id: "TENDER-EXT", label: "External Gift Card" }] });
  if (u.pathname.startsWith(m + "/order_types")) return (opts.method || "GET") === "POST" ? json({ id: "OT-ONLINE", ...body }) : json({ elements: [{ id: "OT-DINE", label: "Dine In" }] });
  if (u.pathname === m + "/print_event") return json({ id: "PE1", state: "CREATED" });
  if (u.pathname === "/v1/refunds") return json({ id: "REF1", charge: body.charge, status: "succeeded" });
  return json({ message: "Unknown" }, 404);
}

/** The fake payment page's "Pay": Clover has the payment, sends its signed notice, and returns to the website */
async function cloverPays(id) {
  const c = clover.sessions[id];
  const items = c.shoppingCart.lineItems;
  const tax = Math.round(items.filter((l) => l.taxRates).reduce((n, l) => n + l.price * l.unitQty, 0) * 0.0825);
  const paymentId = `PAY${Object.keys(clover.payments).length + 1}`;
  clover.payments[paymentId] = { id: paymentId, amount: items.reduce((n, l) => n + l.price * l.unitQty, 0) + tax, taxAmount: tax, tipAmount: 0, result: "SUCCESS", order: { id: `ORDER-${paymentId}` }, createdTime: env.TEST_NOW ? Date.parse(env.TEST_NOW) : Date.now(), tender: CARD };
  const raw = JSON.stringify({ createdTime: Date.now(), message: "Approved", status: "APPROVED", type: "PAYMENT", id: paymentId, merchantId: "TESTMERCHANT", data: id });
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", CLOVER_SECRET).update(`${t}.${raw}`).digest("hex");
  const waiting = [];
  await worker.fetch(new Request("http://localhost:8787/clover/webhook", { method: "POST", headers: { "Content-Type": "application/json", "Clover-Signature": `t=${t},v1=${sig}` }, body: raw }), env, { waitUntil: (p) => waiting.push(p) });
  await Promise.all(waiting);
  return c.redirectUrls.success;
}

/*
 * A fake DoorDash (delivery orders, once the owners turn delivery on): every quote is $9.75,
 * accepting one books it, and POST /__doordash {"status", "dasher"} moves every booked delivery
 * along (GET /__doordash lists what the Worker asked). And a fake address search (Photon).
 */
const doordash = { calls: [], deliveries: new Map() };
function fakeDoorDash(u, opts) {
  const body = opts.body ? JSON.parse(opts.body) : null;
  doordash.calls.push({ method: opts.method || "GET", path: u.pathname, body });
  const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  const eta = (min) => new Date((env.TEST_NOW ? Date.parse(env.TEST_NOW) : Date.now()) + min * 60e3).toISOString();
  if (u.pathname === "/drive/v2/quotes") return reply({ external_delivery_id: body.external_delivery_id, fee: 975, currency: "USD", delivery_status: "quote", pickup_time_estimated: eta(120), dropoff_time_estimated: eta(150) });
  const accept = /^\/drive\/v2\/quotes\/(.+)\/accept$/.exec(u.pathname);
  if (accept) {
    const id = decodeURIComponent(accept[1]);
    doordash.deliveries.set(id, { status: "created", dasher: "" });
    return reply({ external_delivery_id: id, fee: 975, delivery_status: "created", tracking_url: `http://localhost:8787/__doordash/track/${id}`, dropoff_time_estimated: eta(150) });
  }
  const one = /^\/drive\/v2\/deliveries\/([^/]+)(\/cancel)?$/.exec(u.pathname);
  const d = one && doordash.deliveries.get(decodeURIComponent(one[1]));
  if (d && one[2]) { d.status = "cancelled"; return reply({ external_delivery_id: one[1], delivery_status: "cancelled" }); }
  if (d) return reply({ external_delivery_id: one[1], delivery_status: d.status, dasher_name: d.dasher || undefined, pickup_time_estimated: eta(90), dropoff_time_estimated: eta(120) });
  return reply({ message: "Not found" }, 404);
}
/*
 * A fake Uber Direct (once the owners choose Uber in Settings): a sign-in token, every quote $11.99,
 * booking with a quote makes a delivery (with $5 of a tip at most, as Uber's test account does; more once the
 * driver has the food); GET /__uber lists what the Worker asked it, POST /__uber {"status": "dropoff"} moves every delivery.
 */
const uber = { calls: [], deliveries: new Map(), quotes: 0 };
function fakeUber(u, opts) {
  const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  if (u.host === "auth.uber.test") return reply({ access_token: "uber-test-token", token_type: "Bearer", expires_in: 2592000 });
  const body = opts.body ? JSON.parse(opts.body) : null;
  uber.calls.push({ method: opts.method || "GET", path: u.pathname, body });
  const eta = (min) => new Date((env.TEST_NOW ? Date.parse(env.TEST_NOW) : Date.now()) + min * 60e3).toISOString();
  const path = u.pathname.replace(/^\/v1\/customers\/[^/]+/, "");
  if (path === "/delivery_quotes") return reply({ kind: "delivery_quote", id: `dqt_test${++uber.quotes}`, fee: 1199, dropoff_eta: eta(160) });
  if (path === "/deliveries") {
    if (body.tip > 500) return reply({ code: "invalid_params", kind: "error", message: "The parameters of your request were invalid.", metadata: { tip: "Tip exceeds max amount of 500." } }, 400);
    const id = `del_test${uber.deliveries.size + 1}`;
    uber.deliveries.set(id, { status: "pending" });
    return reply({ kind: "delivery", id, status: "pending", fee: 1199 + (body.tip || 0), tip: body.tip || 0, tracking_url: `http://localhost:8787/__uber/track/${id}`, dropoff_eta: eta(160) });
  }
  const one = /^\/deliveries\/([^/]+)(\/cancel)?$/.exec(path);
  const d = one && uber.deliveries.get(one[1]);
  if (d && one[2]) d.status = "canceled";
  else if (d && body) d.tip = body.tip_by_customer;
  if (d) return reply({ kind: "delivery", id: one[1], status: d.status, courier: null });
  return reply({ code: "not_found" }, 404);
}

// Downtown Tehachapi for any address that isn't on the website's own list (src/lib/addresses.js)
const photon = () => {
  const f = { geometry: { type: "Point", coordinates: [-118.4505, 35.1322] }, properties: { countrycode: "US", type: "house", housenumber: "100", street: "West Tehachapi Boulevard", city: "Tehachapi", state: "California", postcode: "93561" } };
  return new Response(JSON.stringify({ features: [f] }), { headers: { "Content-Type": "application/json" } });
};

// The Worker sends email (Resend) and notifications (push services) with fetch(); keep them instead
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(String(url));
  if (u.host === "clover.test" || u.host === "scl.clover.test") return fakeClover(u, opts);
  if (u.host === "doordash.test") return fakeDoorDash(u, opts);
  if (u.host === "uber.test" || u.host === "auth.uber.test") return fakeUber(u, opts);
  if (u.host === "photon.test") return photon();
  if (!String(url).startsWith("https://api.resend.com")) {
    pushes.push({ url: String(url), bytes: opts.body?.length || 0 });
    return new Response("", { status: 201 });
  }
  const body = JSON.parse(opts.body);
  // Promo emails go in batches (an array); everything else one at a time
  if (Array.isArray(body)) {
    sent.push(...body);
    return new Response(JSON.stringify({ data: body.map(() => ({ id: "test" })) }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  sent.push(body);
  return new Response('{"id":"test"}', { status: 200, headers: { "Content-Type": "application/json" } });
};
const env = {
  RESEND_API_KEY: "re_test",
  CATERING_TO_EMAIL: "owners@example.com",
  CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
  ALLOWED_ORIGINS: "http://localhost:8788, http://localhost:8790",
  DB: fakeD1(),
  KITCHEN_PIN: "246810",
  OWNER_PIN: "975310",
  PICKUP_MODE: "test",
  // The browser tests' stand-in for a phone's push service (kitchen.spec.ts): notifications to it are recorded at /__pushes
  PUSH_TEST_ORIGIN: "http://localhost:8787",
  // Links in emails point at the test site; no daily email limit (so promo emails don't wait out "dinner")
  SITE_URL: "http://localhost:8788",
  EMAILS_PER_DAY: "0",
  // Clover (used once /__mode switches to live): the fake Clover above
  CLOVER_MERCHANT_ID: "TESTMERCHANT",
  CLOVER_ECOMM_KEY: "test-ecomm-key",
  CLOVER_API_TOKEN: "test-api-token",
  CLOVER_WEBHOOK_SECRET: CLOVER_SECRET,
  CLOVER_API_BASE: "https://clover.test",
  CLOVER_ECOMM_BASE: "https://scl.clover.test",
  // DoorDash (delivery is offered once the owners turn it on in Settings): the fake DoorDash above
  DOORDASH_DEVELOPER_ID: "1a2b3c4d-1111-2222-3333-444455556666",
  DOORDASH_KEY_ID: "9f8e7d6c-aaaa-bbbb-cccc-ddddeeeeffff",
  DOORDASH_SIGNING_SECRET: "c2FuZGJveC1zaWduaW5nLXNlY3JldC1mb3ItdGVzdHMtb25seQ",
  DOORDASH_API_BASE: "https://doordash.test",
  // Uber Direct (the owners can choose it in Settings): the fake Uber above
  UBER_CUSTOMER_ID: "6b8a1f3e-0000-4000-8000-123456789abc",
  UBER_CLIENT_ID: "uber-test-client",
  UBER_CLIENT_SECRET: "uber-test-secret",
  UBER_API_BASE: "https://uber.test",
  UBER_AUTH_BASE: "https://auth.uber.test",
  PHOTON_BASE: "https://photon.test",
};

http
  .createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.url === "/__sent") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(sent));
    }
    if (req.url === "/__pushes") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(pushes));
    }
    if (req.url === "/__doordash") {
      if (req.method === "POST") {
        const { status: st, dasher = "" } = JSON.parse(body || "{}");
        for (const d of doordash.deliveries.values()) Object.assign(d, { status: st, dasher });
        res.writeHead(204);
        return res.end();
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(doordash.calls));
    }
    if (req.url === "/__uber") {
      if (req.method === "POST") {
        for (const d of uber.deliveries.values()) d.status = JSON.parse(body || "{}").status;
        res.writeHead(204);
        return res.end();
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(uber.calls));
    }
    if (req.url === "/__reset") {
      uber.calls.length = 0;
      uber.deliveries.clear();
      uber.quotes = 0;
      sent.length = 0;
      pushes.length = 0;
      doordash.calls.length = 0;
      doordash.deliveries.clear();
      env.DB = fakeD1();
      delete env.TEST_NOW;
      delete env.SAMPLE_SALES;
      env.PICKUP_MODE = "test";
      PERFETTO.cateringPrices = CATERING_PRICES;
      clover = freshClover();
      res.writeHead(204);
      return res.end();
    }
    if (req.url === "/__catering") {
      PERFETTO.cateringPrices = JSON.parse(body || "{}").prices === true;
      res.writeHead(204);
      return res.end();
    }
    if (req.url === "/__cron") {
      // { at }: the time the schedule runs (the top of the hour reads the Clover menu; other quarter hours, sales)
      const waiting = [];
      const at = JSON.parse(body || "{}").at;
      await worker.scheduled({ scheduledTime: at ? Date.parse(at) : Date.now() }, env, { waitUntil: (p) => waiting.push(p) });
      await Promise.all(waiting);
      res.writeHead(204);
      return res.end();
    }
    if (req.url === "/__mode") {
      env.PICKUP_MODE = JSON.parse(body || "{}").mode === "live" ? "live" : "test";
      res.writeHead(204);
      return res.end();
    }
    if (req.url === "/__clover/menu" && req.method === "POST") {
      const change = JSON.parse(body || "{}");
      if (change.items) clover.menu = { items: change.items, groups: [] }; // a whole menu in place of this one
      for (const it of clover.menu.items) if (change.price && it.name in change.price) it.price = change.price[it.name];
      clover.menu.items = clover.menu.items.filter((it) => !(change.remove || []).includes(it.name));
      for (const [name, price] of Object.entries(change.add || {})) clover.menu.items.push({ id: "I-" + name.toUpperCase().replace(/\W+/g, "-"), name, price, priceType: "FIXED", categories: { elements: [{ name: "Drinks" }] } });
      res.writeHead(204);
      return res.end();
    }
    if (req.url === "/__clover/checks" && req.method === "POST") {
      const { checks = [], paid = [] } = JSON.parse(body || "{}"), now = env.TEST_NOW ? Date.parse(env.TEST_NOW) : Date.now();
      for (const c of checks) clover.store.orders.unshift({ id: c.id, title: c.title || "", note: c.note || "", state: "open", total: 5000, createdTime: now - (c.minutes || 0) * 60e3, device: { id: c.device || "FLEX-1" }, lineItems: { elements: c.lines.map((l, i) => ({ ...line(null, l, 2500), id: `${c.id}-${i}` })) } });
      for (const o of clover.store.orders) if (paid.includes(o.id)) Object.assign(o, { paymentState: "PAID", state: "locked", payments: { elements: [{ id: `PAY-${o.id}`, amount: o.total, result: "SUCCESS", createdTime: now }] } });
      res.writeHead(204);
      return res.end();
    }
    if (req.url === "/__clover") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(clover));
    }
    // The fake Clover payment page
    const pay = /^\/__clover\/(pay|paid|cancel)\/(sess-\d+)$/.exec(req.url);
    if (pay && clover.sessions[pay[2]]) {
      const c = clover.sessions[pay[2]];
      if (pay[1] === "paid") { res.writeHead(303, { Location: await cloverPays(pay[2]) }); return res.end(); }
      if (pay[1] === "cancel") { res.writeHead(303, { Location: c.redirectUrls.cancel }); return res.end(); }
      const total = (c.shoppingCart.lineItems.reduce((n, l) => n + l.price * l.unitQty, 0) / 100).toFixed(2);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(`<!doctype html><html lang="en"><title>Fake Clover checkout</title><main><h1>Fake Clover checkout</h1>
        <ul>${c.shoppingCart.lineItems.map((l) => `<li>${l.unitQty} × ${l.name}: $${(l.price / 100).toFixed(2)}</li>`).join("")}</ul>
        <p>Before tax: $${total}</p>
        <form method="post" action="/__clover/paid/${pay[2]}"><button>Pay</button></form>
        <form method="post" action="/__clover/cancel/${pay[2]}"><button>Cancel</button></form></main></html>`);
    }
    if (req.url === "/__sample") {
      // { on }: the sandbox's made-up in-store sales (worker/src/sample.js), until the next reset
      if (JSON.parse(body || "{}").on) env.SAMPLE_SALES = "on"; else delete env.SAMPLE_SALES;
      res.writeHead(204);
      return res.end();
    }
    if (req.url === "/__now") {
      env.TEST_NOW = JSON.parse(body || "{}").now;
      res.writeHead(204);
      return res.end();
    }
    // The Worker's work after answering (ctx.waitUntil: the kitchen app's check with DoorDash, say) is
    // finished before the answer goes back, so a test sees it right away
    const waiting = [];
    const r = await worker.fetch(
      new Request("http://localhost:8787" + req.url, {
        method: req.method,
        headers: req.headers,
        body: ["GET", "HEAD", "OPTIONS"].includes(req.method) ? undefined : body,
      }),
      env,
      { waitUntil: (p) => waiting.push(p) }
    );
    await Promise.all(waiting);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer())); // as bytes, as sent
  })
  .listen(8787);

// The headers Cloudflare adds (public/_headers), so the tests catch anything the
// security policy would block. The page may also call the test Worker; HTTPS-only rules are left out.
const headerRules = [];
for (const line of fs.readFileSync(path.resolve(here, "../public/_headers"), "utf8").split("\n")) {
  if (!line.trim() || line.trim().startsWith("#")) continue;
  if (!/^\s/.test(line)) headerRules.push({ pattern: line.trim(), headers: {} });
  else {
    const i = line.indexOf(":");
    headerRules.at(-1).headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
}
function headersFor(pathname) {
  const out = {};
  for (const r of headerRules) {
    if (r.pattern.endsWith("*") ? pathname.startsWith(r.pattern.slice(0, -1)) : pathname === r.pattern) Object.assign(out, r.headers);
  }
  delete out["Strict-Transport-Security"];
  if (out["Content-Security-Policy"]) {
    out["Content-Security-Policy"] = out["Content-Security-Policy"].replace("connect-src 'self'", "connect-src 'self' http://localhost:8787").replace(/;\s*upgrade-insecure-requests/, "");
  }
  return out;
}

const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".jpg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2", ".xml": "application/xml", ".txt": "text/plain", ".webmanifest": "application/manifest+json" };
function site(root, port) {
  http
    .createServer((req, res) => {
      const u = new URL(req.url, "http://localhost");
      let rel = decodeURIComponent(u.pathname) || "/";
      if (rel.endsWith("/")) rel += "index.html";
      // "/order" serves order.html, as Cloudflare does
      if (!path.extname(rel) && fs.existsSync(path.join(root, rel + ".html"))) rel += ".html";
      const file = path.join(root, rel);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404, { ...headersFor(u.pathname), "Content-Type": "text/html; charset=utf-8" });
        return res.end(fs.existsSync(path.join(root, "404.html")) ? fs.readFileSync(path.join(root, "404.html")) : "not found");
      }
      res.writeHead(200, { ...headersFor(u.pathname), "Content-Type": types[path.extname(file)] || "application/octet-stream" });
      res.end(fs.readFileSync(file));
    })
    .listen(port, () => console.log(`serving ${path.basename(root)} on :${port}`));
}
site(path.resolve(here, "../dist-test"), 8788);
site(path.resolve(here, "../dist-nomail"), 8789);
site(path.resolve(here, "../dist-prices"), 8790);
