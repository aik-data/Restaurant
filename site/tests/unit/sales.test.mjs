/*
 * The Sales tab (worker/src/sales.js): the whole restaurant's sales, in store
 * (a fake Clover) and online (pickup orders paid through the fake Clover), the
 * stretch it's compared with, days kept so Clover is read once, and reading a
 * long stretch a few days at a time. Also catering payment links (paylinks.js):
 * made from the Catering tab, paid through the fake Clover, counted as catering.
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import worker from "../../../worker/src/index.js";
import { _clearTaxCache, startOfDay } from "../../../worker/src/clover.js";
import { addUp, compareRange, kindOf, localDay, tenderName } from "../../../worker/src/sales.js";
import { needsALook } from "../../../worker/src/nightly.js";
import { getSettings, insertRequest, saveCloverDays, saveCloverItems, setMenuLink, setSetting } from "../../../worker/src/store.js";
import { addDays } from "../../src/lib/pickup.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });

const API = "https://clover.test";
const ECOMM = "https://scl.clover.test";
const MID = "MERCHANT1";
const SECRET = "whsec-test-secret";
const at = (iso) => Date.parse(iso);
const CARD = { labelKey: "com.clover.tender.credit_card", label: "Credit Card" };
const CASH = { labelKey: "com.clover.tender.cash", label: "Cash" };

/* ---------- the pieces ---------- */

test("the stretch to compare with: a week before, last month, last year, weekdays lined up", () => {
  assert.deepEqual(compareRange("2026-12-01", "2026-12-01"), { from: "2026-11-24", to: "2026-11-24" }, "today: the same weekday last week");
  assert.deepEqual(compareRange("2026-11-25", "2026-12-01"), { from: "2026-11-18", to: "2026-11-24" }, "7 days: the 7 before");
  assert.deepEqual(compareRange("2026-12-01", "2026-12-04"), { from: "2026-11-01", to: "2026-11-04" }, "this month so far: the same days last month");
  assert.deepEqual(compareRange("2026-11-01", "2026-11-30"), { from: "2026-10-01", to: "2026-10-31" }, "a whole month: the whole month before");
  assert.deepEqual(compareRange("2026-03-01", "2026-03-31"), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(compareRange("2026-03-01", "2026-03-30"), { from: "2026-02-01", to: "2026-02-28" }, "a day past the end of a short month stops at its end");
  assert.deepEqual(compareRange("2026-01-01", "2026-12-01"), { from: "2025-01-01", to: "2025-12-01" }, "this year so far: the same days last year");
  assert.deepEqual(compareRange("2028-01-01", "2028-02-29"), { from: "2027-01-01", to: "2027-02-28" }, "leap day");
  assert.deepEqual(compareRange("2026-11-10", "2026-11-20"), { from: "2026-10-27", to: "2026-11-06" }, "11 days: moved 2 weeks back");
});

test("card, cash and gift cards are told apart; other ways keep Clover's name", () => {
  assert.equal(tenderName(CARD), "Card");
  assert.equal(tenderName({ labelKey: "com.clover.tender.debit_card", label: "Debit Card" }), "Card");
  assert.equal(tenderName(CASH), "Cash");
  assert.equal(tenderName({ labelKey: "com.clover.tender.external_gift_card", label: "Gift Card" }), "Gift card");
  assert.equal(tenderName({ labelKey: "com.clover.tender.check", label: "Check" }), "Check");
  assert.equal(tenderName(undefined), "Other");
});

test("days and hours are Tehachapi's", () => {
  assert.deepEqual(localDay(at("2026-12-02T07:59:00Z")), { date: "2026-12-01", hour: 23 });
  assert.deepEqual(localDay(at("2026-12-02T08:00:00Z")), { date: "2026-12-02", hour: 0 });
});

test("adding up Clover: the website's payments, failed ones and refunded dishes are left out; a split check counts once", () => {
  const days = addUp({
    payments: [
      { id: "A", amount: 1083, taxAmount: 83, tipAmount: 200, result: "SUCCESS", createdTime: at("2026-12-01T19:10:00Z"), tender: CARD, order: { id: "O1" } },
      { id: "B", amount: 1000, taxAmount: 0, tipAmount: 0, result: "SUCCESS", createdTime: at("2026-12-01T19:12:00Z"), tender: CASH, order: { id: "O1" } },
      { id: "WEB", amount: 5000, taxAmount: 400, tipAmount: 0, result: "SUCCESS", createdTime: at("2026-12-01T20:00:00Z"), tender: CARD, order: { id: "WO" } },
      { id: "WEB2", amount: 5000, taxAmount: 400, tipAmount: 0, result: "SUCCESS", createdTime: at("2026-12-01T20:00:00Z"), tender: CARD, order: { id: "WO2" } },
      { id: "F", amount: 9999, taxAmount: 0, tipAmount: 0, result: "FAIL", createdTime: at("2026-12-01T20:00:00Z"), tender: CARD },
      { id: "LATE", amount: 500, taxAmount: 0, tipAmount: 0, result: "SUCCESS", createdTime: at("2026-12-02T09:00:00Z"), tender: CASH },
    ],
    refunds: [
      { id: "R", amount: 300, tipAmount: 0, createdTime: at("2026-12-01T22:00:00Z"), payment: { id: "A" } },
      { id: "RW", amount: 5000, createdTime: at("2026-12-01T22:00:00Z"), payment: { id: "WEB" } },
    ],
    orders: [
      { id: "O1", lineItems: { elements: [{ name: "Chicken Marsala", price: 1500, item: { id: "I1" } }, { name: "Chicken Marsala", price: 1500, item: { id: "I1" } }, { name: "Wine", price: 900, refunded: true }, { name: "Gift card", price: 2500, isRevenue: false }, { name: "Bread to go", price: 400, unitQty: 1500 }] } },
      { id: "WO", lineItems: { elements: [{ name: "Lasagna", price: 2000, item: { id: "I2" } }] } },
      { id: "OPEN", lineItems: { elements: [{ name: "Tiramisu", price: 900, item: { id: "I3" } }] } }, // not paid
    ],
  }, { payments: new Set(["WEB"]), orders: new Set(["WO2"]) }, ["2026-12-01"]);
  const d = days.get("2026-12-01");
  assert.equal(d.payments, 2);
  assert.equal(d.checks, 1, "two payments on one check");
  assert.equal(d.sales, 2000);
  assert.equal(d.tax, 83);
  assert.equal(d.tips, 200);
  assert.equal(d.refunds, 300, "the website's refund isn't in store");
  assert.deepEqual(d.tenders, { Card: [1, 1283], Cash: [1, 1000] });
  assert.deepEqual(d.hours, { 11: [1, 2000] });
  assert.deepEqual(d.dishes, { "item:I1": ["Chicken Marsala", 2, 3000], "name:bread to go": ["Bread to go", 1, 600] });
  assert.equal(days.size, 1, "a payment on another day is left for that day");
});

/* ---------- the Sales tab, through the Worker ---------- */

let calls, clover, env, sent;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
function created(u, list) {
  let from = -Infinity, to = Infinity;
  for (const f of u.searchParams.getAll("filter")) {
    const m = /^createdTime(>=|<)(\d+)$/.exec(f);
    if (m?.[1] === ">=") from = Number(m[2]);
    if (m?.[1] === "<") to = Number(m[2]);
  }
  return Number(u.searchParams.get("offset")) ? [] : list.filter((x) => x.createdTime >= from && x.createdTime < to);
}
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(String(url));
  const body = opts.body ? JSON.parse(opts.body) : null;
  if (u.host === "api.resend.com") { sent.push(body); return json({ id: "x" }); }
  calls.push({ method: opts.method || "GET", path: u.pathname, search: decodeURIComponent(u.search), body });
  const auth = opts.headers?.Authorization;
  if (u.origin === API && u.pathname === "/invoicingcheckoutservice/v1/checkouts") {
    const id = `sess-${++clover.sessions}`;
    clover.checkouts.push({ id, body });
    return json({ href: `https://checkout.clover.test/${id}`, checkoutSessionId: id, createdTime: 1, expirationTime: 2 });
  }
  if (u.origin === API && u.pathname.startsWith(`/v3/merchants/${MID}`)) {
    if (auth !== "Bearer api-token") return json({ message: "Unauthorized" }, 401);
    const rest = u.pathname.slice(`/v3/merchants/${MID}`.length);
    const failed = clover.fail?.(u, rest);
    if (failed) return failed;
    if (rest === "/tax_rates") return json({ elements: [{ id: "TAX825", name: "Sales Tax", rate: 825000, isDefault: true }] });
    if (rest.startsWith("/payments/")) return json(clover.payments[decodeURIComponent(rest.slice(10))]);
    if (rest === "/payments") return json({ elements: created(u, [...clover.store.payments, ...Object.values(clover.payments)]) });
    if (rest === "/refunds") return json({ elements: created(u, clover.store.refunds) });
    if (rest === "/orders") return json({ elements: created(u, clover.store.orders) });
    if (rest.startsWith("/orders/")) return json({ id: rest.slice(8), ...body });
    if (rest.startsWith("/order_types")) {
      if (opts.method !== "POST") return json({ elements: clover.orderTypes });
      clover.orderTypes.push({ id: "OT-NEW", ...body });
      return json({ id: "OT-NEW", ...body });
    }
    if (rest === "/print_event") return json({ id: "PE1" });
    if (rest === "/items" || rest === "/modifier_groups") return json({ elements: [] });
  }
  return json({ message: "Unknown fake Clover address " + u.pathname }, 404);
};

const STORE = () => ({
  payments: [
    { id: "S1", amount: 5413, taxAmount: 413, tipAmount: 800, result: "SUCCESS", createdTime: at("2026-12-01T20:30:00Z"), tender: CARD, order: { id: "O1" } },
    { id: "S2", amount: 2165, taxAmount: 165, tipAmount: 0, result: "SUCCESS", createdTime: at("2026-12-01T21:45:00Z"), tender: CASH, order: { id: "O2" } },
    { id: "S2b", amount: 1000, taxAmount: 0, tipAmount: 0, result: "SUCCESS", createdTime: at("2026-12-01T21:46:00Z"), tender: CARD, order: { id: "O2" } },
    { id: "S3", amount: 4330, taxAmount: 330, tipAmount: 600, result: "SUCCESS", createdTime: at("2026-11-25T03:00:00Z"), tender: CARD, order: { id: "O3" } },
  ],
  refunds: [{ id: "R1", amount: 500, tipAmount: 0, createdTime: at("2026-12-01T22:00:00Z"), payment: { id: "S1" } }],
  orders: [
    { id: "O1", createdTime: at("2026-12-01T19:50:00Z"), lineItems: { elements: [{ name: "Chicken Marsala", price: 2800, item: { id: "I-MARSALA" } }, { name: "Caesar Salad", price: 1400, item: { id: "I-CAESAR" } }, { name: "Garlic Bread", price: 600, item: { id: "I-GARLIC" } }, { name: "Soda", price: 200 }] } },
    { id: "O2", createdTime: at("2026-12-01T21:20:00Z"), lineItems: { elements: [{ name: "Lasagna", price: 2000, item: { id: "I-LASAGNA" } }, { name: "Kids Spaghetti", price: 1000, item: { id: "I-KIDS" } }, { name: "Soda", price: 200, refunded: true }] } },
    { id: "O3", createdTime: at("2026-11-25T02:10:00Z"), lineItems: { elements: [{ name: "Chicken Marsala", price: 2800, item: { id: "I-MARSALA" } }, { name: "Tiramisu", price: 900, item: { id: "I-TIRA" } }] } },
    // The website's own order in Clover: left out
    { id: "CLOVERORDER1", createdTime: at("2026-12-01T22:30:00Z"), lineItems: { elements: [{ name: "Bolognese Lasagna", price: 2400, item: { id: "I-LASAGNA" } }] } },
  ],
});

beforeEach(() => {
  _clearTaxCache();
  calls = [];
  sent = [];
  clover = { sessions: 0, checkouts: [], payments: {}, store: STORE(), orderTypes: [{ id: "OT-DINE", label: "Dine In" }] };
  env = {
    DB: hasSqlite ? fakeD1() : null,
    KITCHEN_PIN: "246810", OWNER_PIN: "975310",
    RESEND_API_KEY: "re_test", CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>", CATERING_TO_EMAIL: "owners@example.com",
    ALLOWED_ORIGINS: "https://perfettotehachapi.com", PICKUP_MODE: "live", SITE_URL: "https://perfettotehachapi.com", EMAILS_PER_DAY: "0",
    TEST_NOW: "2026-12-01T23:00:00Z", // Tuesday 3 PM in Tehachapi
    CLOVER_MERCHANT_ID: MID, CLOVER_ECOMM_KEY: "ecomm-key", CLOVER_API_TOKEN: "api-token", CLOVER_WEBHOOK_SECRET: SECRET,
    CLOVER_API_BASE: API, CLOVER_ECOMM_BASE: ECOMM,
  };
});

const call = async (method, path, body, token) => {
  const headers = { "Content-Type": "application/json", "CF-Connecting-IP": "1.2.3.4", Origin: "https://perfettotehachapi.com" };
  if (token) headers.Authorization = "Bearer " + token;
  const waiting = [];
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil: (p) => waiting.push(p) });
  await Promise.all(waiting);
  return [r.status, await r.json()];
};
const login = async (pin = "975310") => (await call("POST", "/kitchen/login", { pin, name: "Mom" }))[1].token;
const sales = (token, from, to) => call("GET", `/kitchen/sales?from=${from}&to=${to}`, null, token);

/** An online order of $66 in food (2 lasagnas, a Caesar salad), paid through the fake Clover */
async function onlineOrder() {
  const [code, res] = await call("POST", "/pickup", {
    items: [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }],
    pickupTime: "17:15", name: "Maria Lopez", phone: "(661) 555-0100", email: "maria@example.com", notes: "", tip: { kind: "percent", value: 18 }, website: "",
  });
  assert.equal(code, 200, JSON.stringify(res));
  const c = clover.checkouts.at(-1);
  const lines = c.body.shoppingCart.lineItems;
  const tax = Math.round(lines.filter((l) => l.taxRates).reduce((n, l) => n + l.price * l.unitQty, 0) * 0.0825);
  clover.payments.PAY1 = { id: "PAY1", amount: lines.reduce((n, l) => n + l.price * l.unitQty, 0) + tax, tipAmount: 0, taxAmount: tax, result: "SUCCESS", order: { id: "CLOVERORDER1" }, createdTime: at("2026-12-01T22:30:00Z"), tender: CARD };
  const raw = JSON.stringify({ createdTime: 1, message: "Approved", status: "APPROVED", type: "PAYMENT", merchantId: MID, id: "PAY1", data: c.id });
  const t = 1764630000;
  const sig = `t=${t},v1=${crypto.createHmac("sha256", SECRET).update(`${t}.${raw}`).digest("hex")}`;
  const waiting = [];
  const r = await worker.fetch(new Request("https://w.example/clover/webhook", { method: "POST", headers: { "Content-Type": "application/json", "Clover-Signature": sig }, body: raw }), env, { waitUntil: (p) => waiting.push(p) });
  await Promise.all(waiting);
  assert.equal(r.status, 200);
}

test("the whole restaurant: in store and online together, next to the same day last week", async () => {
  await onlineOrder();
  await setMenuLink(env, "caesar-salad", "item:I-CAESAR");
  await setMenuLink(env, "bolognese-lasagna", "item:I-LASAGNA");
  // Clover's register: an item not on the website (and not sold), a hidden one, and ones that sold
  const item = (ref, name, category, hidden = false) => ({ ref, kind: "item", name, altName: "", price: 500, priceType: "FIXED", hidden, category, group: "" });
  await saveCloverItems(env, [item("item:I-SMALLSOUP", "Small Soup", "Appetizers"), item("item:I-OLD", "Valentine Pre-Fix", "", true), item("item:I-GARLIC", "Garlic Bread", "Appetizers"), item("item:I-WINE", "House Wine Glass", "Add On, Perfectto Wines")]);
  const owner = await login();
  calls = [];
  const [code, r] = await sales(owner, "2026-12-01", "2026-12-01");
  assert.equal(code, 200, JSON.stringify(r));
  assert.deepEqual(r.compare, { from: "2026-11-24", to: "2026-11-24" });
  assert.equal(r.pending, 0);
  assert.equal(r.error, "");
  assert.deepEqual(r.now, {
    sales: 146, checks: 3, average: 48.67, tax: 11.23, tips: 19.88, refunds: 5, taken: 172.11,
    store: { sales: 80, checks: 2, tax: 5.78, tips: 8, refunds: 5 },
    online: { sales: 66, orders: 1, tax: 5.45, tips: 11.88, discounts: 0 },
    catering: { sales: 0, payments: 0 },
    giftCards: { sold: 0, count: 0 },
    delivery: { orders: 0, free: 0, charged: 0, cost: 0, covered: 0 },
  });
  assert.equal(r.before.sales, 40);
  assert.equal(r.before.checks, 1);
  assert.deepEqual(r.days, [{ date: "2026-12-01", store: 80, online: 66, catering: 0, checks: 3, read: true }]);
  assert.deepEqual(r.hours, [{ hour: 12, store: 50, online: 0 }, { hour: 13, store: 30, online: 0 }, { hour: 17, store: 0, online: 66 }]);
  assert.deepEqual(r.weekdays[2], { day: 2, average: 146, days: 1 });
  assert.deepEqual(r.tenders, [
    { name: "Online (card)", count: 1, amount: 83.33 },
    { name: "Card", count: 2, amount: 72.13 },
    { name: "Cash", count: 1, amount: 21.65 },
  ]);
  // Linked Clover items count with the website's dishes; the rest keep Clover's name
  const dish = (name) => r.dishes.find((d) => d.name === name);
  // Each with its menu section (or Clover's category), food or a drink, and how many sold the week before
  assert.deepEqual(dish("Bolognese Lasagna"), { name: "Bolognese Lasagna", section: "Pasta", kind: "food", store: 1, online: 2, amount: 72, before: 0, beforeAmount: 0, id: "bolognese-lasagna" });
  assert.deepEqual(dish("Caesar Salad"), { name: "Caesar Salad", section: "Salads", kind: "food", store: 1, online: 1, amount: 28, before: 0, beforeAmount: 0, id: "caesar-salad" });
  assert.deepEqual(dish("Garlic Bread"), { name: "Garlic Bread", section: "Appetizers", kind: "food", store: 1, online: 0, amount: 6, before: 0, beforeAmount: 0 }, "Clover's category");
  assert.deepEqual([dish("Chicken Marsala").before, dish("Chicken Marsala").beforeAmount], [1, 28], "Clover's Chicken Marsala has the dish's name");
  assert.equal(dish("Soda").kind, "drink");
  assert.equal(r.dishes[0].name, "Bolognese Lasagna");
  assert.ok(!r.dishes.some((d) => d.name === "Tiramisu"), "last week's dishes aren't this week's");
  // On the menu, and nobody ordered it
  const tiramisu = r.unsold.find((d) => d.name === "Tiramisu");
  assert.deepEqual(tiramisu, { name: "Tiramisu", section: "Desserts", kind: "food", before: 1, beforeAmount: 9, site: true });
  assert.ok(!r.unsold.some((d) => d.name === "Bolognese Lasagna"));
  assert.ok(r.unsold.some((d) => d.kind === "drink" && d.section === "Drinks"), "the wines are marked drinks");
  assert.deepEqual(r.unsold.find((d) => d.name === "Small Soup"), { name: "Small Soup", section: "Appetizers", kind: "food", before: 0, beforeAmount: 0 }, "on Clover's register, not the website");
  assert.equal(r.unsold.find((d) => d.name === "House Wine Glass").kind, "drink");
  assert.ok(!r.unsold.some((d) => d.name === "Valentine Pre-Fix"), "hidden in Clover");
  assert.ok(!r.unsold.some((d) => d.name === "Garlic Bread"), "it sold");
  assert.equal(r.unsold[0].name, "Tiramisu", "what sold before comes first");
  assert.match(r.cloverAt, /^2026-12-01T/);

  // Read from midnight to midnight in Tehachapi, and each day only once
  const first = calls.filter((c) => c.path.endsWith("/payments"));
  assert.equal(first.length, 2, "today and the same day last week");
  assert.ok(first.some((c) => /createdTime>=1796112000000&filter=createdTime<1796198400000&expand=tender/.test(c.search)));
  calls = [];
  await sales(owner, "2026-12-01", "2026-12-01");
  assert.equal(calls.length, 0, "today was just read, and last week is done");
  env.TEST_NOW = "2026-12-01T23:03:00Z";
  await sales(owner, "2026-12-01", "2026-12-01");
  assert.equal(calls.filter((c) => c.path.endsWith("/payments")).length, 1, "today is read again after a couple of minutes");

  // Refresh: the days shown are read again (a finished day too), once; not the week before
  calls = [];
  await sales(owner, "2026-11-30", "2026-11-30");
  calls = [];
  await sales(owner, "2026-11-30", "2026-11-30");
  assert.equal(calls.length, 0, "Monday is done");
  const [rc, refreshed] = await call("GET", "/kitchen/sales?from=2026-11-30&to=2026-11-30&refresh=1", null, owner);
  assert.equal(rc, 200, JSON.stringify(refreshed));
  assert.equal(refreshed.pending, 0);
  assert.equal(refreshed.now.store.checks, 0, "the numbers as Clover has them now");
  const again = calls.filter((c) => c.path.endsWith("/payments"));
  assert.equal(again.length, 1, "only Monday, not the Monday before");
  assert.ok(again.some((c) => c.search.includes(`createdTime>=${startOfDay("2026-11-30")}`)));
  calls = [];
  await sales(owner, "2026-11-30", "2026-11-30");
  assert.equal(calls.length, 0, "read again once, then kept");
});

test("one night of the week only: both stretches are added up from those nights", async () => {
  await onlineOrder(); // Tuesday, December 1
  const owner = await login();
  const only = async (day) => (await call("GET", `/kitchen/sales?from=2026-11-25&to=2026-12-01${day}`, null, owner))[1];
  const [week, tuesdays, fridays] = [await only(""), await only("&day=2"), await only("&day=5")];
  assert.equal(week.days.length, 7);
  assert.deepEqual(tuesdays.days.map((d) => d.date), ["2026-12-01"]);
  assert.equal(tuesdays.now.online.orders, 1);
  assert.equal(tuesdays.before.sales, 40, "the Tuesday before");
  assert.deepEqual([fridays.now.online.orders, fridays.now.sales], [0, 0]);
  for (const bad of ["&day=7", "&day=x", "&day="]) assert.equal((await only(bad)).days.length, 7, bad);
});

test("a dish's own page: its weeks, its nights, its best night, and what's ordered with it", async () => {
  await onlineOrder();
  await setMenuLink(env, "bolognese-lasagna", "item:I-LASAGNA");
  await saveCloverItems(env, [{ ref: "item:I-LASAGNA", kind: "item", name: "Lasagna Bolog", altName: "", price: 2600, priceType: "FIXED", hidden: false, category: "Pasta", group: "" }]);
  const day = (dishes, checks = 5) => ({ v: 1, payments: checks, checks, sales: 1, tax: 0, tips: 0, refunds: 0, tenders: {}, hours: {}, dishes, giftSold: [0, 0] });
  await saveCloverDays(env, [
    { date: "2026-11-28", done: true, data: day({ "item:I-LASAGNA": ["Lasagna Bolog", 7, 18200], "item:I-HALIBUT": ["Halibut Special", 30, 9000] }) },
    { date: "2026-11-21", done: true, data: day({ "name:bolognese lasagna": ["Bolognese Lasagna", 3, 7800] }) },
    { date: "2026-11-14", done: true, data: day({ "item:I-HALIBUT": ["Halibut Special", 4, 1200] }) },
    { date: "2026-10-31", done: true, data: day({ "item:I-LASAGNA": ["Lasagna Bolog", 4, 10400] }) },
  ]);
  const owner = await login();
  const page = (name, token = owner) => call("GET", "/kitchen/dish?" + new URLSearchParams({ name }), null, token);
  const [code, r] = await page("Bolognese Lasagna");
  assert.equal(code, 200, JSON.stringify(r));
  assert.deepEqual([r.id, r.section, r.kind, r.sample], ["bolognese-lasagna", "Pasta", "food", false]);
  assert.equal(r.weeks.length, 26);
  // Linked Clover items and ones with its name count; the online order's two are this week's
  assert.deepEqual(r.weeks.slice(-2).map((w) => [w.from, w.store, w.online, w.amount]), [["2026-11-23", 7, 0, 182], ["2026-11-30", 0, 2, 52]]);
  assert.deepEqual(r.best, { date: "2026-11-28", qty: 7 });
  assert.deepEqual(r.nights[6], { day: 6, nights: 4, sold: 14 }, "a Saturday it didn't sell counts too");
  assert.deepEqual([r.late.qty, r.late.before], [10, 4], "the last four weeks, today not in them, next to the four before");
  assert.equal(r.with, null, "one online order isn't enough to say what goes with it");
  // Something sold in store only, under Clover's name (and since deleted from Clover)
  const [, halibut] = await page("Halibut Special");
  assert.deepEqual([halibut.id, halibut.kind, halibut.best, halibut.nights[6]], [null, "food", { date: "2026-11-28", qty: 30 }, { day: 6, nights: 3, sold: 34 }]);
  assert.equal((await page("Unicorn"))[0], 404);
  assert.equal((await page("Bolognese Lasagna", await login("246810")))[0], 403, "owners only");
});

test("how each special sold when it ran: by its own Clover item or its name in store, and online; tonight isn't in it yet", async () => {
  const owner = await login();
  await saveCloverItems(env, [
    { ref: "item:I-OSSO", kind: "item", name: "Osso", altName: "", price: 3200, priceType: "FIXED", hidden: false, category: "Specials", group: "" },
    { ref: "item:I-SPECIAL", kind: "item", name: "Special", altName: "", price: 0, priceType: "VARIABLE", hidden: false, category: "Specials", group: "" },
  ]);
  const keep = async (body) => { const [code, st] = await call("POST", "/kitchen/action", { action: "special.keep", ...body }, owner); assert.equal(code, 200, JSON.stringify(st)); return st.specials[0].id; };
  const osso = await keep({ name: "Osso Buco", ref: "item:I-OSSO" }), duck = await keep({ name: "Duck Ragu", ref: "item:I-SPECIAL", price: 27 });
  const day = (dishes) => ({ v: 1, payments: 5, checks: 5, sales: 1, tax: 0, tips: 0, refunds: 0, tenders: {}, hours: {}, dishes, giftSold: [0, 0] });
  await saveCloverDays(env, [
    { date: "2026-11-28", done: true, data: day({ "item:I-OSSO": ["Osso", 9, 28800], "item:I-SPECIAL": ["Special", 4, 10800], "item:I-LASAGNA": ["Lasagna", 30, 60000] }) },
    { date: "2026-11-14", done: true, data: day({ "item:I-OSSO": ["Osso", 12, 38400], "name:duck ragu": ["Duck Ragu", 3, 8100] }) },
    { date: "2026-12-01", done: false, data: day({ "item:I-OSSO": ["Osso", 2, 6400] }) }, // tonight
  ]);
  const [code, r] = await call("GET", "/kitchen/specials", null, owner);
  assert.equal(code, 200, JSON.stringify(r));
  assert.deepEqual(r, { sample: false, list: [
    { id: duck, nights: 1, sold: 3, last: { date: "2026-11-14", qty: 3 }, best: { date: "2026-11-14", qty: 3 } },
    { id: osso, nights: 2, sold: 21, last: { date: "2026-11-28", qty: 9 }, best: { date: "2026-11-14", qty: 12 } },
  ] }, "the generic Special could be any of them, so it isn't counted");
  assert.equal((await call("GET", "/kitchen/specials", null, await login("246810")))[0], 403, "owners only");
});

test("drinks and add-ons are told apart from food by the menu section, Clover's category, or the name", () => {
  assert.equal(kindOf("drinks", "", "Campuget Rosé"), "drink");
  assert.equal(kindOf("pasta", "Drinks", "Lasagna"), "food", "the menu section comes first");
  assert.equal(kindOf("", "Drinks", "Iced Tea"), "drink");
  assert.equal(kindOf("", "Perfectto Wines", "Bordeaux"), "drink");
  assert.equal(kindOf("", "Add On, Perfectto Wines", "House Wine Glass"), "drink");
  assert.equal(kindOf("", "Add On", "Add Chicken"), "addon");
  assert.equal(kindOf("", "Chicken, Specials", "Spinach Artichoke"), "food");
  assert.equal(kindOf("", "", "Corkage Fee"), "drink");
  assert.equal(kindOf("", "", "Add Shrimp"), "addon");
  assert.equal(kindOf("", "", "Watercress Salad"), "food");
  assert.equal(kindOf("", "", "Steak"), "food");
});

test("a long stretch is read a week at a time, newest first, then kept", async () => {
  const owner = await login();
  const [, a] = await sales(owner, "2026-01-01", "2026-12-01");
  assert.ok(a.pending > 600, `still to read: ${a.pending}`);
  assert.equal(calls.filter((c) => c.path.startsWith("/v3/")).length, 3, "one week per visit: payments, refunds and checks");
  assert.equal(a.days.at(-1).read, true, "this week first");
  assert.equal(a.days.at(-7).read, true);
  assert.equal(a.days.at(-8).read, false);
  assert.equal(a.days[0].read, false);
  let r = a, rounds = 0;
  while (r.pending > 0 && rounds++ < 120) [, r] = await sales(owner, "2026-01-01", "2026-12-01");
  assert.equal(r.pending, 0);
  assert.equal(r.unread, 0);
  assert.equal(r.now.store.sales, 120, "Nov 24 and Dec 1");
  assert.deepEqual(r.compare, { from: "2025-01-01", to: "2025-12-01" });
  assert.equal(r.days.length, 335);
  calls = [];
  await sales(owner, "2026-01-01", "2026-11-30");
  assert.equal(calls.length, 0, "nothing to read again");
});

const cronAt = async (iso) => {
  const waiting = [];
  await worker.scheduled({ scheduledTime: Date.parse(iso) }, env, { waitUntil: (p) => waiting.push(p) });
  await Promise.all(waiting);
};
const salesReads = () => calls.filter((c) => c.path.endsWith("/payments")).map((c) => c.search);
const reads = (search, from, to) => search.includes(`createdTime>=${startOfDay(from)}`) && search.includes(`createdTime<${startOfDay(addDays(to, 1))}`);

test("the schedule takes turns: the Clover menu at the top of the hour, older sales a week at a time the other quarter hours", async () => {
  await cronAt("2026-12-01T23:00:00Z");
  assert.ok(calls.some((c) => c.path.endsWith("/items")), "the menu");
  assert.deepEqual(salesReads(), [], "not sales");
  calls = [];
  await cronAt("2026-12-01T23:15:00Z");
  await cronAt("2026-12-01T23:30:00Z");
  assert.ok(!calls.some((c) => c.path.endsWith("/items")), "not the menu");
  const [first, second, ...more] = salesReads();
  assert.ok(reads(first, "2026-11-24", "2026-11-30"), `the week before today: ${first}`);
  assert.ok(reads(second, "2026-11-17", "2026-11-23"), `then the week before that: ${second}`);
  assert.deepEqual(more, []);
  const s = await getSettings(env);
  assert.equal(s.salesReadAhead.error, "");
  assert.equal(s.salesReadAhead.reading, undefined, "finished");
  assert.equal(s.salesReadAhead.pending, 400 - 14);

  // The Sales tab then only reads today
  const owner = await login();
  calls = [];
  const [, r] = await sales(owner, "2026-11-25", "2026-12-01");
  assert.equal(salesReads().length, 1);
  assert.ok(reads(salesReads()[0], "2026-12-01", "2026-12-01"), "today");
  assert.equal(r.pending, 0);
  assert.equal(r.now.store.sales, 80);

  // At 10 p.m. the nightly email goes out instead
  env.TEST_NOW = "2026-12-02T06:15:00Z";
  calls = [];
  await cronAt("2026-12-02T06:15:00Z");
  assert.equal(sent.filter((m) => /in sales$/.test(m.subject)).length, 1);
  assert.ok(!calls.some((c) => c.path.endsWith("/items")));
  assert.ok(salesReads().every((x) => reads(x, "2026-12-01", "2026-12-01")), "only the day for the email");
});

test("after a run Cloudflare stopped part way, the schedule reads fewer days at a time, then more again; so does the Sales tab", async () => {
  await setSetting(env, "salesReadAhead", { at: "2026-12-01T22:45:00.000Z", size: 7, reading: true }); // stopped reading a week
  await cronAt("2026-12-01T23:15:00Z");
  assert.ok(reads(salesReads()[0], "2026-11-28", "2026-11-30"), "three days");
  assert.equal((await getSettings(env)).salesReadAhead.size, 3);
  calls = [];
  await cronAt("2026-12-01T23:30:00Z");
  assert.ok(reads(salesReads()[0], "2026-11-24", "2026-11-27"), "four days");
  const s = (await getSettings(env)).salesReadAhead;
  assert.equal(s.size, 4);
  assert.equal(s.pending, 400 - 7);
  const owner = await login();
  calls = [];
  const [, r] = await sales(owner, "2026-11-01", "2026-11-23");
  assert.ok(reads(salesReads()[0], "2026-11-20", "2026-11-23"), "four days");
  assert.equal(salesReads().length, 1);
  assert.ok(r.pending > 0);
});

test("Clover's \"too many requests\" is waited out; a stretch Clover can't send is narrowed down to the day, and the days after it still read", async () => {
  // Clover turns the first read of checks away once, then answers
  let tooMany = 1;
  clover.fail = (u, rest) => (rest === "/orders" && tooMany-- > 0 ? new Response("{}", { status: 429, headers: { "Retry-After": "0" } }) : null);
  const owner = await login();
  const [, a] = await sales(owner, "2026-12-01", "2026-12-01");
  assert.equal(a.error, "");
  assert.equal(a.now.store.sales, 80);
  assert.equal(calls.filter((c) => c.path.endsWith("/orders")).length, 3, "turned away, asked again a second later, and last week's");
  // Busy twice in a row: the app says so, and asks no more this time
  clover.fail = (u, rest) => (rest === "/orders" ? new Response("{}", { status: 429 }) : null);
  env.TEST_NOW = "2026-12-01T23:03:00Z"; // today is read again
  calls = [];
  const [, busy] = await sales(owner, "2026-12-01", "2026-12-01");
  assert.equal(busy.error, "Clover's in-store sales couldn't be read just now.");
  assert.equal(calls.filter((c) => c.path.endsWith("/orders")).length, 2);

  // Clover can't send anything that includes Nov 20
  const bad = startOfDay("2026-11-20");
  clover.fail = (u) => {
    const f = u.searchParams.getAll("filter").map((x) => Number(/\d+$/.exec(x)[0]));
    return f[0] <= bad && bad < f[1] ? new Response(JSON.stringify({ message: "Internal error" }), { status: 500 }) : null;
  };
  let r, rounds = 0;
  do [, r] = await sales(owner, "2026-11-18", "2026-11-24"); while (!r.error && r.pending > 0 && rounds++ < 20);
  assert.equal(r.error, "Clover's in-store sales couldn't be read just now.");
  const read = Object.fromEntries(r.days.map((d) => [d.date, d.read]));
  assert.deepEqual(read, { "2026-11-18": false, "2026-11-19": false, "2026-11-20": false, "2026-11-21": true, "2026-11-22": true, "2026-11-23": true, "2026-11-24": true });
  assert.equal(r.now.store.sales, 40, "Nov 24's check");
  const s = await getSettings(env);
  assert.deepEqual(s.salesReadError.days, ["2026-11-20"]);
  assert.match(s.salesReadError.error, /Clover 500: Internal error/);
  // Once Clover can send it, the rest is read
  clover.fail = null;
  rounds = 0;
  do [, r] = await sales(owner, "2026-11-18", "2026-11-24"); while (r.pending > 0 && rounds++ < 20);
  assert.equal(r.error, "");
  assert.ok(r.days.every((d) => d.read));
});

test("without Clover, or when Clover refuses, the online numbers still show", async () => {
  await onlineOrder();
  const owner = await login();
  env.CLOVER_API_TOKEN = "wrong";
  const [code, r] = await sales(owner, "2026-12-01", "2026-12-01");
  assert.equal(code, 200);
  assert.match(r.error, /Clover didn't let the app read in-store sales/);
  assert.equal(r.unread, 1);
  assert.equal(r.now.online.sales, 66);
  assert.equal(r.now.store.sales, 0);
  delete env.CLOVER_API_TOKEN;
  const [, none] = await sales(owner, "2026-12-01", "2026-12-01");
  assert.equal(none.clover, false);
  assert.equal(none.error, "");
  assert.equal(none.unread, 0);
});

test("only the owners see sales, a year at a time, never past today", async () => {
  const staff = await login("246810");
  const [code] = await sales(staff, "2026-12-01", "2026-12-01");
  assert.equal(code, 403);
  const owner = await login();
  const [long, l] = await sales(owner, "2025-01-01", "2026-12-01");
  assert.equal(long, 400);
  assert.match(l.error, /up to a year/);
  const [, future] = await sales(owner, "2026-11-30", "2026-12-25");
  assert.equal(future.to, "2026-12-01");
  const [bad] = await sales(owner, "yesterday", "2026-12-01");
  assert.equal(bad, 400);
});

/* ---------- the nightly sales email (worker/src/nightly.js) ---------- */

const cron = async () => {
  const waiting = [];
  await worker.scheduled({}, env, { waitUntil: (p) => waiting.push(p) });
  await Promise.all(waiting);
};
const nightly = () => sent.filter((m) => /in sales$/.test(m.subject));

test("at 10 p.m. the owners get the day's sales by email, once", async () => {
  await onlineOrder();
  await setMenuLink(env, "bolognese-lasagna", "item:I-LASAGNA");
  await cron();
  assert.equal(nightly().length, 0, "not at 3 p.m.");
  env.TEST_NOW = "2026-12-02T06:05:00Z"; // 10:05 p.m.
  await cron();
  const [m] = nightly();
  assert.ok(m, "sent");
  assert.equal(m.subject, "Tuesday, December 1: $146 in sales");
  assert.deepEqual(m.to, ["owners@example.com"]);
  assert.equal(m.from, "Perfetto Kitchen <kitchen@example.com>");
  assert.match(m.text, /Sales: \$146\.00 \(\+265% vs Tue, Nov 24\)/);
  assert.match(m.text, /In store: \$80\.00 · 2 checks/);
  assert.match(m.text, /Online: \$66\.00 · 1 order/);
  assert.match(m.text, /Refunds: −\$5\.00/);
  assert.match(m.text, /How it was paid: Online \(card\) \$83\.33, Card \$72\.13, Cash \$21\.65/);
  assert.match(m.text, /Most ordered: Bolognese Lasagna: 3, /);
  assert.match(m.text, /Busiest hour: 5 p\.m\. \(\$66\.00\)/);
  assert.match(m.text, /Most ordered: Bolognese Lasagna: 3, Caesar Salad: 2, /, "Clover's Caesar Salad has the dish's name, so it counts with it");
  assert.doesNotMatch(m.text, /Needs a look/, "it printed, and the emails went out");
  assert.match(m.html, /kitchen#history/);
  env.TEST_NOW = "2026-12-02T06:20:00Z";
  await cron();
  assert.equal(nightly().length, 1, "only once a day");
});

test("no email on a day with no sales, or when the owners turn it off; they can send today's right away", async () => {
  env.TEST_NOW = "2026-12-03T06:05:00Z"; // Wednesday 10:05 p.m.: no sales
  await cron();
  assert.equal(nightly().length, 0);
  const owner = await login();
  const [, off] = await call("POST", "/kitchen/action", { action: "nightlyEmail", value: false }, owner);
  assert.equal(off.done, "Turned off the nightly sales email");
  assert.deepEqual(off.nightly, { on: false, ready: true, sent: null });
  env.TEST_NOW = "2026-12-02T06:05:00Z";
  await cron();
  assert.equal(nightly().length, 0, "off");
  const [, now] = await call("POST", "/kitchen/action", { action: "nightlyEmail.send" }, owner);
  assert.equal(now.done, "Sent today's sales email to the restaurant's inbox");
  assert.equal(nightly().length, 1);
  const staff = await login("246810");
  const [code] = await call("POST", "/kitchen/action", { action: "nightlyEmail.send" }, staff);
  assert.equal(code, 403);
});

test("what needs a look: orders that didn't print, refunds that failed, emails that didn't arrive", () => {
  const o = (extra) => ({ number: "P-1001", name: "Ann", pickup_time: "17:15", status: "picked_up", payment_id: "PAY1", printed: "sent", emailed: true, ...extra });
  assert.deepEqual(needsALook([o({})]), []);
  assert.deepEqual(needsALook([o({ printed: "No order printer" })]), ["P-1001 (Ann, 5:15 PM) didn't print on the order printer."]);
  assert.deepEqual(needsALook([o({ status: "cancelled", refund_error: "Clover 400" })]), ["P-1001 (Ann, 5:15 PM) was cancelled but the refund didn't go through: refund it on the Clover device."]);
  assert.deepEqual(needsALook([o({ status: "cancelled", printed: "No order printer" })]), [], "a cancelled order doesn't need printing");
  assert.deepEqual(needsALook([o({ emailed: false })]), ["P-1001 (Ann, 5:15 PM): the order email didn't reach the restaurant's inbox."]);
});

/* ---------- online orders labeled in Clover, and a busy restaurant ---------- */

test("online orders get Clover's \"Online pickup\" order type, made once if the restaurant has none", async () => {
  await onlineOrder();
  const made = calls.filter((c) => c.method === "POST" && c.path.endsWith("/order_types"));
  assert.equal(made.length, 1);
  assert.equal(made[0].body.label, "Online pickup");
  const named = calls.find((c) => c.path.endsWith("/orders/CLOVERORDER1"));
  assert.deepEqual(named.body.orderType, { id: "OT-NEW" });
  calls = [];
  clover.checkouts = [];
  delete clover.payments.PAY1;
  await onlineOrder();
  assert.equal(calls.filter((c) => c.path.endsWith("/order_types")).length, 0, "kept from the first time");
});

test("a type the restaurant already has, like \"Online Order\", is used as it is", async () => {
  clover.orderTypes.push({ id: "OT-WEB", label: "Online Order" });
  await onlineOrder();
  assert.equal(calls.filter((c) => c.method === "POST" && c.path.endsWith("/order_types")).length, 0);
  assert.deepEqual(calls.find((c) => c.path.endsWith("/orders/CLOVERORDER1")).body.orderType, { id: "OT-WEB" });
});

test("when Clover is busy, the kitchen app suggests more time for online orders", async () => {
  const staff = await login("246810");
  const state = async () => (await call("GET", "/kitchen/state", null, staff))[1];
  let s = await state();
  assert.equal(s.slots.open, true, "online orders are open on Tuesday afternoon");
  assert.equal(s.rush, null, "a quiet afternoon");
  // 12 checks in the last half hour (and the website's own order, which doesn't count)
  env.TEST_NOW = "2026-12-01T23:04:00Z";
  for (let i = 0; i < 12; i++) clover.store.orders.push({ id: "R" + i, createdTime: at("2026-12-01T22:50:00Z") + i * 60e3, lineItems: { elements: [] } });
  s = await state();
  assert.deepEqual(s.rush, { checks: 12, minutes: 30 });
  calls = [];
  await state();
  assert.equal(calls.filter((c) => c.path.endsWith("/orders")).length, 0, "Clover is asked every few minutes, not on every refresh");
  const [, after] = await call("POST", "/kitchen/action", { action: "busy", minutes: 45 }, staff);
  assert.equal(after.rush, null, "busy mode is on");
});

/* ---------- catering payment links (paylinks.js) ---------- */

/** Clover's signed payment notice for a payment page */
async function notice(sessionId, paymentId) {
  const raw = JSON.stringify({ createdTime: 1, message: "Approved", status: "APPROVED", type: "PAYMENT", merchantId: MID, id: paymentId, data: sessionId });
  const t = 1764630000;
  const sig = `t=${t},v1=${crypto.createHmac("sha256", SECRET).update(`${t}.${raw}`).digest("hex")}`;
  const waiting = [];
  const r = await worker.fetch(new Request("https://w.example/clover/webhook", { method: "POST", headers: { "Content-Type": "application/json", "Clover-Signature": sig }, body: raw }), env, { waitUntil: (p) => waiting.push(p) });
  await Promise.all(waiting);
  return [r.status, await r.text()];
}
const cateringRequest = () => insertRequest(env, {
  kind: "catering", event_date: "2026-12-12", name: "Dana Whitfield", phone: "(661) 555-0142", email: "dana@example.com",
  guests: 40, title: "Office holiday lunch", total: 1240, quote: "Q-1001", emailed: true, confirmation_sent: true,
});
const act = (token, body) => call("POST", "/kitchen/action", body, token);
const linkCode = (url) => new URL(url).searchParams.get("l");

test("a catering deposit link: made by an owner, paid on Clover's page, marks the request, counts as catering", async () => {
  const id = await cateringRequest();
  const owner = await login();
  const [code, st] = await act(owner, { action: "request.payLink", id, kind: "deposit", amount: 300 });
  assert.equal(code, 200, JSON.stringify(st));
  assert.match(st.done, /Made a payment link for a \$300\.00 deposit from Dana Whitfield/);
  assert.equal(st.cloverPay, true);
  const [link] = st.requests.find((r) => r.id === id).links;
  assert.equal(link.status, "open");
  assert.match(link.url, /^https:\/\/perfettotehachapi\.com\/pay\?l=[A-Za-z0-9_-]{24}$/);
  const l = linkCode(link.url);

  // The customer's page: what it's for, no last name, phone or email
  const [g, page] = await call("GET", `/pay/link?l=${l}`);
  assert.equal(g, 200);
  assert.deepEqual(page, { status: "open", kind: "deposit", amount: 300, paidAt: null, what: "catering", title: "Office holiday lunch", date: "2026-12-12", name: "Dana" });

  // Pay: a Clover payment page with one untaxed line; the same page again within a few minutes
  const [p1, go] = await call("POST", "/pay/link", { l });
  assert.equal(p1, 200, JSON.stringify(go));
  assert.equal(clover.checkouts.length, 1);
  const c = clover.checkouts[0];
  assert.deepEqual(c.body.shoppingCart.lineItems, [{ name: "Deposit: catering on Sat, Dec 12", price: 30000, unitQty: 1, note: "Office holiday lunch" }]);
  assert.equal(c.body.customer.email, "dana@example.com");
  assert.equal(c.body.redirectUrls.success, link.url + "&paid=1");
  assert.equal(go.url, `https://checkout.clover.test/${c.id}`);
  const [, again] = await call("POST", "/pay/link", { l });
  assert.equal(again.url, go.url);
  assert.equal(clover.checkouts.length, 1, "no second payment page");

  // Clover's notice: the link is paid, a new request is confirmed, the owners are told
  clover.payments.LINKPAY = { id: "LINKPAY", amount: 30000, tipAmount: 0, taxAmount: 0, result: "SUCCESS", order: { id: "LINKORDER" }, createdTime: at("2026-12-01T22:40:00Z"), tender: CARD };
  clover.store.orders.push({ id: "LINKORDER", createdTime: at("2026-12-01T22:40:00Z"), lineItems: { elements: [{ name: "Deposit: catering on Sat, Dec 12", price: 30000 }] } });
  assert.deepEqual(await notice(c.id, "LINKPAY"), [200, "OK"]);
  assert.deepEqual(await notice(c.id, "LINKPAY"), [200, "Already done"], "the same notice twice");
  const [, after] = await call("GET", "/kitchen/state", null, owner);
  const r = after.requests.find((x) => x.id === id);
  assert.equal(r.status, "confirmed");
  assert.equal(r.links[0].status, "paid");
  assert.equal(r.links[0].paid, 300);
  assert.match(after.log[0].action, /Deposit of \$300 paid by Dana Whitfield for their catering \(Sat, Dec 12\)/);
  const [, paidPage] = await call("GET", `/pay/link?l=${l}`);
  assert.equal(paidPage.status, "paid");
  const [p2, twice] = await call("POST", "/pay/link", { l });
  assert.equal(p2, 409);
  assert.match(twice.error, /already paid/);

  // Sales: catering, not in store; in sales and taken in, not in checks or the average check
  const [, s] = await sales(owner, "2026-12-01", "2026-12-01");
  assert.deepEqual(s.now.catering, { sales: 300, payments: 1 });
  assert.equal(s.now.store.sales, 80, "the link's payment isn't an in-store sale");
  assert.equal(s.now.sales, 380);
  assert.equal(s.now.checks, 2);
  assert.equal(s.now.average, 40);
  assert.equal(s.now.taken, 380 + 5.78 + 8 - 5);
  assert.deepEqual(s.days[0], { date: "2026-12-01", store: 80, online: 0, catering: 300, checks: 2, read: true });
  assert.deepEqual(s.tenders.find((t) => t.name === "Catering (card)"), { name: "Catering (card)", count: 1, amount: 300 });
  assert.ok(!s.hours.some((h) => h.store + h.online >= 300), "not in the busiest hours");
});

test("the full amount marks a request paid; links can be emailed and turned off; only owners make them", async () => {
  const id = await cateringRequest();
  const owner = await login();
  const staff = await login("246810");
  const [no] = await act(staff, { action: "request.payLink", id, kind: "full", amount: 1240 });
  assert.equal(no, 403);
  const [, staffState] = await call("GET", "/kitchen/state", null, staff);
  assert.ok(!("links" in staffState.requests[0]), "the kitchen view has no payment links");

  for (const [amount, why] of [[0, /from \$1/], [20001, /from \$1/], ["abc", /from \$1/]]) {
    const [bad, e] = await act(owner, { action: "request.payLink", id, kind: "full", amount });
    assert.equal(bad, 400);
    assert.match(e.error, why);
  }
  const [k, e] = await act(owner, { action: "request.payLink", id, kind: "tip", amount: 10 });
  assert.equal(k, 400);
  assert.match(e.error, /deposit or the full amount/);

  // Emailed from the catering address; replies go to the restaurant
  let [, st] = await act(owner, { action: "request.payLink", id, kind: "full", amount: 1240 });
  const full = st.requests[0].links[0];
  [, st] = await act(owner, { action: "request.payLink.email", link: full.id });
  assert.match(st.done, /Emailed the payment link for the full \$1,240\.00 to Dana Whitfield/);
  const mail = sent.at(-1);
  assert.deepEqual(mail.to, ["dana@example.com"]);
  assert.equal(mail.reply_to, "owners@example.com");
  assert.match(mail.from, /^Perfetto Catering </);
  assert.equal(mail.subject, "Payment for your catering on Saturday, December 12");
  assert.ok(mail.html.includes(full.url) && mail.text.includes(full.url));
  assert.ok(st.requests[0].links[0].emailed_at);

  // Paid in full: the request is paid
  await call("POST", "/pay/link", { l: full.id });
  clover.payments.FULLPAY = { id: "FULLPAY", amount: 124000, tipAmount: 0, taxAmount: 0, result: "SUCCESS", order: { id: "FULLORDER" } };
  assert.deepEqual(await notice(clover.checkouts.at(-1).id, "FULLPAY"), [200, "OK"]);
  [, st] = await call("GET", "/kitchen/state", null, owner);
  assert.equal(st.requests[0].status, "paid");
  const [off1, o1] = await act(owner, { action: "request.payLink.off", link: full.id });
  assert.equal(off1, 400);
  assert.match(o1.error, /already paid/);

  // A link turned off can't be paid
  [, st] = await act(owner, { action: "request.payLink", id, kind: "deposit", amount: 100 });
  const dep = st.requests[0].links[1];
  [, st] = await act(owner, { action: "request.payLink.off", link: dep.id });
  assert.equal(st.requests[0].links[1].status, "off");
  const [gone, g] = await call("POST", "/pay/link", { l: dep.id });
  assert.equal(gone, 410);
  assert.match(g.error, /turned off/);
  const [, offPage] = await call("GET", `/pay/link?l=${dep.id}`);
  assert.equal(offPage.status, "off");

  // A made-up code
  const [nf] = await call("GET", "/pay/link?l=AAAAAAAAAAAAAAAAAAAAAAAA");
  assert.equal(nf, 404);
  const [short] = await call("GET", "/pay/link?l=abc");
  assert.equal(short, 404);
});

test("payment links need the Clover keys; a payment that didn't go through leaves the link open", async () => {
  const id = await cateringRequest();
  const owner = await login();
  const keys = env.CLOVER_ECOMM_KEY;
  delete env.CLOVER_ECOMM_KEY;
  const [nk, e] = await act(owner, { action: "request.payLink", id, kind: "deposit", amount: 200 });
  assert.equal(nk, 400);
  assert.match(e.error, /Clover keys/);
  env.CLOVER_ECOMM_KEY = keys;
  const [, st] = await act(owner, { action: "request.payLink", id, kind: "deposit", amount: 200 });
  const l = st.requests[0].links[0];
  await call("POST", "/pay/link", { l: l.id });
  clover.payments.DECLINED = { id: "DECLINED", amount: 20000, result: "FAIL" };
  assert.deepEqual(await notice(clover.checkouts.at(-1).id, "DECLINED"), [200, "Payment didn't go through"]);
  const [, page] = await call("GET", `/pay/link?l=${l.id}`);
  assert.equal(page.status, "open");
  const [, after] = await call("GET", "/kitchen/state", null, owner);
  assert.equal(after.requests[0].status, "new");
  // Declining the request turns off its unpaid links
  const [, d] = await act(owner, { action: "request.status", id, status: "declined" });
  assert.match(d.done, /declined and turned off its payment link$/);
  const [, offPage] = await call("GET", `/pay/link?l=${l.id}`);
  assert.equal(offPage.status, "off");
});
