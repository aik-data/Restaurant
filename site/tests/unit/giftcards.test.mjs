/*
 * Gift cards (worker/src/giftcards.js, site/src/lib/giftcards.js), against a real (in-memory)
 * database and a fake Clover: buying one (test mode and Clover's payment page), the emails and
 * the scheduled send, the balance check, paying for an online order with one (all of it, the
 * food, or part), and the kitchen app's Gift cards tab.
 * "Now" starts at Tuesday, December 1, 2026, 3 PM in Tehachapi.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import worker from "../../../worker/src/index.js";
import { _clearTaxCache, checkoutLines } from "../../../worker/src/clover.js";
import { giftNightNotes } from "../../../worker/src/giftcards.js";
import { bonusFor, codeEnd, giftSplit, normalizeCode, outsideDates } from "../../src/lib/giftcards.js";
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
  calls.push({ method: opts.method || "GET", path: u.pathname, search: u.search, body });
  if (u.origin === API && u.pathname === "/invoicingcheckoutservice/v1/checkouts") {
    const id = `sess-${++clover.sessions}`;
    clover.checkouts.push({ id, body });
    return json({ href: `https://checkout.clover.test/${id}`, checkoutSessionId: id });
  }
  if (u.origin === API && u.pathname.startsWith(`/v3/merchants/${MID}`)) {
    const rest = u.pathname.slice(`/v3/merchants/${MID}`.length);
    if (rest === "/tax_rates") return json({ elements: [{ id: "TAX825", name: "Sales Tax", rate: 825000, isDefault: true }] });
    if (rest.startsWith("/payments/")) {
      const p = clover.payments[decodeURIComponent(rest.slice(10))];
      return p ? json(p) : json({ message: "Not found" }, 404);
    }
    if (rest === "/items" && opts.method === "POST") { const it = { id: "ITEM-GIFT", ...body }; clover.items.push(it); return json(it); }
    if (rest === "/items") return json({ elements: clover.items });
    if (rest.startsWith("/items/") && opts.method === "POST") { const it = clover.items.find((i) => i.id === decodeURIComponent(rest.slice(7))); Object.assign(it, body); return json(it); }
    if (rest === "/tenders") {
      if (opts.method === "POST") { clover.tenders.push({ id: "TENDER-GIFT", ...body }); return json({ id: "TENDER-GIFT", ...body }); }
      return json({ elements: clover.tenders });
    }
    if (rest === "/orders" && opts.method === "POST") { const id = `MADE${++clover.made}`; return json({ id, ...body }); }
    if (rest === "/orders") return json({ elements: clover.orders.filter((o) => inWindow(u, o.createdTime)) });
    const pay = rest.match(/^\/orders\/([^/]+)\/payments$/);
    if (pay) { clover.records.push({ order: decodeURIComponent(pay[1]), ...body }); return json({ id: "REC" + clover.records.length, ...body }); }
    if (rest.startsWith("/orders/") && opts.method === "DELETE") {
      if (clover.noDelete) return json({ message: "Order has payments" }, 400);
      clover.deleted.push(decodeURIComponent(rest.slice(8)));
      return new Response("", { status: 200 });
    }
    if (rest.startsWith("/orders/")) return json({ id: rest.slice(8), ...body });
    if (rest.startsWith("/order_types")) return opts.method === "POST" ? json({ id: "OT1", ...body }) : json({ elements: [] });
    if (rest === "/print_event") { clover.printed.push(body.orderRef.id); return json({ id: "PE1" }); }
  }
  if (u.origin === ECOMM && u.pathname === "/v1/refunds") {
    clover.refunds.push(body);
    if (clover.noRefund) return json({ error: { message: "Charge has already been refunded" } }, 400);
    return json({ id: "REF" + clover.refunds.length, charge: body.charge, status: "succeeded" });
  }
  return json({ message: "Unknown fake address " + u.pathname }, 404);
};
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
  clover = { sessions: 0, made: 0, checkouts: [], payments: {}, orders: [], items: [], tenders: [{ id: "CASH", label: "Cash" }], records: [], printed: [], deleted: [], noDelete: false, refunds: [], noRefund: false };
  env = {
    DB: hasSqlite ? fakeD1() : null,
    KITCHEN_PIN: "246810", OWNER_PIN: "975310",
    RESEND_API_KEY: "re_test",
    CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
    CATERING_TO_EMAIL: "owners@example.com",
    ALLOWED_ORIGINS: ORIGIN,
    PICKUP_MODE: "live",
    SITE_URL: ORIGIN,
    EMAILS_PER_DAY: "0",
    TEST_NOW: "2026-12-01T23:00:00Z", // Tuesday 3 PM in Tehachapi
    CLOVER_MERCHANT_ID: MID, CLOVER_ECOMM_KEY: "ecomm-key", CLOVER_API_TOKEN: "api-token", CLOVER_WEBHOOK_SECRET: SECRET,
    CLOVER_API_BASE: API, CLOVER_ECOMM_BASE: ECOMM,
  };
});

const call = async (method, path, body, token, { ip = "1.2.3.4" } = {}) => {
  const headers = { "Content-Type": "application/json", "CF-Connecting-IP": ip, Origin: ORIGIN };
  if (token) headers.Authorization = "Bearer " + token;
  const waiting = [];
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil: (p) => waiting.push(p) });
  const out = [r.status, await r.json()];
  await Promise.all(waiting);
  return out;
};
const login = async (pin = "975310") => (await call("POST", "/kitchen/login", { pin, name: pin === "975310" ? "Mom" : "Sam" }))[1].token;
const gifts = (token, body) => call("POST", "/kitchen/giftcards", body, token);
const later = (seconds) => { env.TEST_NOW = new Date(Date.parse(env.TEST_NOW) + seconds * 1000).toISOString(); };
const cron = async () => {
  const waiting = [];
  await worker.scheduled({}, env, { waitUntil: (p) => waiting.push(p) });
  await Promise.all(waiting);
};
const sign = (raw, t = 1764630000) => `t=${t},v1=${crypto.createHmac("sha256", SECRET).update(`${t}.${raw}`).digest("hex")}`;
async function notice(fields) {
  const raw = JSON.stringify({ createdTime: 1764630000000, status: "APPROVED", type: "PAYMENT", merchantId: MID, ...fields });
  const r = await worker.fetch(new Request("https://w.example/clover/webhook", { method: "POST", headers: { "Content-Type": "application/json", "Clover-Signature": sign(raw) }, body: raw }), env, { waitUntil: () => {} });
  return [r.status, await r.text()];
}
/** The customer pays what Clover's page asked: its lines, and the tax on the taxed ones */
function charge(sessionId) {
  const lines = clover.checkouts.find((x) => x.id === sessionId).body.shoppingCart.lineItems;
  const tax = Math.round(lines.filter((l) => l.taxRates).reduce((n, l) => n + l.price * l.unitQty, 0) * 0.0825);
  return { total: lines.reduce((n, l) => n + l.price * l.unitQty, 0) + tax, tax, lines };
}
async function pay(sessionId, paymentId = "PAY1", orderId = "CLOVERORDER1") {
  const { total, tax } = charge(sessionId);
  clover.payments[paymentId] = { id: paymentId, amount: total, tipAmount: 0, taxAmount: tax, result: "SUCCESS", order: { id: orderId } };
  return notice({ id: paymentId, data: sessionId });
}
const order = (extra = {}) => ({
  items: [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }], // $66, tax $5.45, 18% tip $11.88: $83.33
  pickupTime: "17:15", name: "Maria Lopez", phone: "(661) 555-0100", email: "maria@example.com",
  notes: "", tip: { kind: "percent", value: 18 }, website: "", ...extra,
});
/** A card sold at the counter by the owners, with this much on it; returns its code */
async function counterCard(amount) {
  const [code, body] = await gifts(await login(), { action: "sell", amount, name: "Ana Ruiz" });
  assert.equal(code, 200, JSON.stringify(body));
  return body.card.code;
}
const balance = async (code) => (await call("POST", "/giftcards/balance", { code }))[1].balance;

/* ---------- the shared rules ---------- */

test("gift card codes: any case, with or without dashes and PF; never mistakable letters", () => {
  assert.equal(normalizeCode("pf-7kq9-m2xd-w4ht"), "PF-7KQ9-M2XD-W4HT");
  assert.equal(normalizeCode(" 7KQ9 M2XD W4HT "), "PF-7KQ9-M2XD-W4HT");
  assert.equal(normalizeCode("PF7KQ9M2XDW4HT"), "PF-7KQ9-M2XD-W4HT");
  assert.equal(normalizeCode("PF-7KQ9-M2XD"), "", "a promo code's length isn't a gift card");
  assert.equal(normalizeCode("PF-0KQ9-M2XD-W4HT"), "", "no zero");
  assert.equal(normalizeCode("PF-IKQ9-M2XD-W4HT"), "", "no I");
  assert.equal(codeEnd("PF-7KQ9-M2XD-W4HT"), "PF-…-W4HT");
});

test("what a gift card pays: everything, the food and tax, or part of the food with its tax", () => {
  const live = { date: "2026-12-01", soldOut: [], closures: [], ...PRICED };
  const t = pickupTotals(DATA, live, order().items, order().tip); // $66 + $5.45 + $11.88
  assert.equal(t.total, 83.33);
  assert.deepEqual(giftSplit(t, 100, 0.0825), { gift: 83.33, food: 66, tax: 5.45, pay: 0, covers: "all" });
  assert.deepEqual(giftSplit(t, 75, 0.0825), { gift: 71.45, food: 66, tax: 5.45, pay: 11.88, covers: "food" });
  const part = giftSplit(t, 25, 0.0825);
  assert.equal(part.covers, "part");
  assert.ok(part.gift <= 25 && part.gift > 24.9, "uses nearly all of it, never more");
  assert.equal(Math.round(part.food * 100) + Math.round(part.food * 100 * 0.0825), Math.round(part.gift * 100), "food plus its tax");
  assert.equal(Math.round((part.gift + part.pay) * 100), 8333);
  assert.equal(giftSplit(t, 0, 0.0825), null);
  // On Clover's page the dishes cost what's left of the food after the card
  const lines = checkoutLines(t, { id: "TAX825", name: "Sales Tax", rate: 825000 }, { gift: part.food });
  const food = lines.filter((l) => l.taxRates).reduce((n, l) => n + l.price * l.unitQty, 0);
  assert.equal(food, 6600 - Math.round(part.food * 100));
  assert.ok(lines.every((l) => l.price > 0));
});

/* ---------- buying one ---------- */

test("test mode: buying a card for someone makes it at once, emails them the card and the buyer a copy", async () => {
  env.PICKUP_MODE = "test";
  const [code, body] = await call("POST", "/giftcards/buy", {
    amount: 50, name: "Ana Ruiz", email: "ana@example.com", forSomeone: true, toName: "Luis Ruiz", toEmail: "luis@example.com", message: "Happy birthday!",
  });
  assert.equal(code, 200, JSON.stringify(body));
  assert.equal(body.test, true);
  assert.deepEqual({ ...body.done }, { bonus: 0, amount: 50, toName: "Luis Ruiz", toEmail: "luis@example.com", email: "ana@example.com", sendOn: "", sent: true, test: true });
  assert.equal(body.done.code, undefined, "the page never shows the code");
  assert.equal(sent.length, 2);
  const [toThem, copy] = sent;
  assert.deepEqual(toThem.to, ["luis@example.com"]);
  assert.match(toThem.subject, /^TEST: Ana sent you a Perfetto gift card$/);
  assert.match(toThem.from, /Gift Cards <giftcards@example\.com>/);
  assert.match(toThem.html, /\/email\/gift-card\.gif/);
  assert.match(toThem.html, /\$50/);
  assert.match(toThem.html, /Happy birthday!/);
  assert.match(toThem.html, /gift-cards#balance/);
  const cardCode = /PF-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(toThem.text)[0];
  assert.deepEqual(copy.to, ["ana@example.com"]);
  assert.match(copy.subject, /gift card for Luis Ruiz is on its way/);
  assert.ok(copy.text.includes(cardCode));
  // The balance check: the balance and nothing else
  const [c2, b2] = await call("POST", "/giftcards/balance", { code: cardCode.toLowerCase() });
  assert.equal(c2, 200);
  assert.deepEqual(b2, { balance: 50 });
  assert.equal((await call("POST", "/giftcards/balance", { code: "PF-2222-3333-4444" }))[0], 404);
  assert.equal((await call("POST", "/giftcards/balance", { code: "nope" }))[0], 400);
});

test("a card for a day ahead: the buyer's copy now, the card itself on the day", async () => {
  env.PICKUP_MODE = "test";
  const [code, body] = await call("POST", "/giftcards/buy", { amount: 100, name: "Ana Ruiz", email: "ana@example.com", forSomeone: true, toName: "Luis", toEmail: "luis@example.com", sendOn: "2026-12-24" });
  assert.equal(code, 200, JSON.stringify(body));
  assert.equal(body.done.sent, false);
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /arrives Thursday, December 24/);
  await cron();
  assert.equal(sent.length, 1, "not before the day");
  env.TEST_NOW = "2026-12-24T16:00:00Z";
  await cron();
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[1].to, ["luis@example.com"]);
  // ...and the buyer hears it went out
  assert.deepEqual(sent[2].to, ["ana@example.com"]);
  assert.equal(sent[2].subject, "Your gift card for Luis was delivered");
  assert.match(sent[2].text, /\$100 Perfetto gift card for Luis was emailed to luis@example\.com today/);
  await cron();
  assert.equal(sent.length, 3, "once");
});

test("the buyer joins the email list only if they tick the box; twice is the same as once, and no welcome code is sent", async () => {
  env.PICKUP_MODE = "test";
  const contact = (email) => env.DB.prepare("SELECT * FROM contacts WHERE email = ?1").bind(email).first();
  const buy = (extra) => call("POST", "/giftcards/buy", { amount: 25, name: "Ana Ruiz", email: "Ana@Example.com", forSomeone: false, ...extra });
  assert.equal((await buy({}))[0], 200);
  const a = await contact("ana@example.com");
  assert.equal(a.name, "Ana Ruiz", "a customer");
  assert.notEqual(a.list, "subscribed", "not on the email list without the box");
  sent = [];
  assert.equal((await buy({ specials: true }))[0], 200);
  assert.equal((await contact("ana@example.com")).list, "subscribed");
  assert.equal((await buy({ specials: true }))[0], 200);
  assert.equal((await contact("ana@example.com")).list, "subscribed");
  const rows = await env.DB.prepare("SELECT COUNT(*) AS n FROM contacts WHERE email = ?1").bind("ana@example.com").first();
  assert.equal(Number(rows.n), 1, "one contact, however often");
  assert.ok(sent.every((m) => !/Welcome to Perfetto|promo code|% off|\$\d+ off/i.test(m.subject)), "only the gift card emails: " + sent.map((m) => m.subject).join(" | "));
  const codes = await env.DB.prepare("SELECT COUNT(*) AS n FROM promo_codes").first();
  assert.equal(Number(codes.n), 0, "no promo codes made");
});

/** Buys a card live on (fake) Clover's page: its code */
async function liveCard(amount, payment, extra = {}) {
  const [, body] = await call("POST", "/giftcards/buy", { amount, name: "Ana Ruiz", email: "ana@example.com", ...extra });
  clover.payments[payment] = { id: payment, amount: amount * 100, tipAmount: 0, result: "SUCCESS", order: { id: "CO-" + payment } };
  await notice({ id: payment, data: `sess-${clover.sessions}` });
  return /PF-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(sent.findLast((m) => m.to[0] === "ana@example.com" && /gift card/.test(m.subject)).text)[0];
}

test("void and refund: what's left on a card bought online goes back to the buyer's card through Clover", async () => {
  const owner = await login();
  const staff = await login("246810");
  // Bought for $50; $20 used dining in: $30 back, as part of Clover's $50 charge
  const code = await liveCard(50, "PAYR");
  await gifts(staff, { action: "use", code, amount: 20, tip: 0 });
  const [, look] = await gifts(owner, { action: "lookup", code });
  assert.equal(look.card.refundable, true);
  assert.equal((await gifts(staff, { action: "lookup", code }))[1].card.refundable, undefined, "staff don't see it");
  assert.match((await gifts(staff, { action: "refund", code, note: "Asked", amount: 30 }))[1].error, /Only the owners/);
  assert.match((await gifts(owner, { action: "refund", code, amount: 30 }))[1].error, /Say why/);
  assert.match((await gifts(owner, { action: "refund", code, note: "Asked", amount: 50 }))[1].error, /balance changed to \$30 just now/, "the balance they saw");
  // Clover says no: the card stays as it was
  clover.noRefund = true;
  const [no, n] = await gifts(owner, { action: "refund", code, note: "Asked", amount: 30 });
  assert.equal(no, 400);
  assert.match(n.error, /Clover didn't refund it .*The card is still good, with \$30 on it/);
  assert.equal(await balance(code), 30);
  clover.noRefund = false;
  const [ok, r] = await gifts(owner, { action: "refund", code, note: "Customer asked", amount: 30 });
  assert.equal(ok, 200, JSON.stringify(r));
  assert.deepEqual(clover.refunds.at(-1), { charge: "PAYR", amount: 3000 }, "part of the charge");
  assert.match(r.done, /^Refunded \$30 to Ana Ruiz's card for gift card PF-…-\w{4} and voided it: Customer asked/);
  assert.equal(r.card.status, "void");
  assert.equal(r.card.balance, 0);
  assert.equal(r.card.refunded, 30);
  assert.equal(r.card.refundable, false);
  assert.equal(r.card.uses[0].label, "Refunded to their card");
  assert.equal(await balance(code), undefined, "the code stops working");
  assert.match((await gifts(owner, { action: "refund", code, note: "Again", amount: 0 }))[1].error, /refunded already/);
  const [, voided] = await call("GET", "/kitchen/giftcards?kind=void", null, owner);
  assert.deepEqual(voided.activity.map((u) => u.kind), ["refunded"], "under Voided / refunded");

  // A whole card: all of the charge (no amount)
  const whole = await liveCard(25, "PAYW");
  await gifts(owner, { action: "refund", code: whole, note: "Bought twice", amount: 25 });
  assert.deepEqual(clover.refunds.at(-1), { charge: "PAYW" });

  // A card sold at the counter: refunded on the Clover device instead
  const [, sold] = await gifts(owner, { action: "sell", amount: 25, name: "Jo" });
  assert.equal(sold.card.refundable, false);
  assert.match((await gifts(owner, { action: "refund", code: sold.card.code, note: "x", amount: 25 }))[1].error, /Only a card bought on the website/);
});

test("void and refund: its bonus card goes too; a test card refunds without Clover", async () => {
  env.PICKUP_MODE = "test";
  const owner = await login();
  await gifts(owner, { action: "bonus", on: true, spend: 100, bonus: 20, until: "" });
  const [, bought] = await call("POST", "/giftcards/buy", { amount: 100, name: "Ana Ruiz", email: "ana@example.com" });
  assert.equal(bought.done.bonus, 20);
  const code = /PF-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(sent.find((m) => /Your Perfetto gift card$/.test(m.subject)).text)[0];
  const bonusCode = /PF-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(sent.find((m) => /bonus card/.test(m.subject)).text)[0];
  const [ok, r] = await gifts(owner, { action: "refund", code, note: "Changed their mind", amount: 100 });
  assert.equal(ok, 200, JSON.stringify(r));
  assert.match(r.done, /^TEST: Refunded \$100 .*and voided its \$20 bonus card PF-…-\w{4} \(\$20 left\)/);
  assert.match(r.done, /Test card: nothing went to Clover/);
  assert.equal(clover.refunds.length, 0);
  assert.equal(await balance(bonusCode), undefined, "the bonus card stops working too");
});

test("the Sales tab's gift cards: sold, used dining in and online, given, refunded, and what's still on cards", async () => {
  env.PICKUP_MODE = "test";
  const owner = await login();
  const [, a] = await call("POST", "/giftcards/buy", { amount: 50, name: "Ana Ruiz", email: "ana@example.com" });
  assert.ok(a.done);
  const code = /PF-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(sent.find((m) => /Your Perfetto gift card$/.test(m.subject)).text)[0];
  await gifts(owner, { action: "use", code, amount: 12, tip: 3 });
  await gifts(owner, { action: "comp", amount: 20, note: "Raffle", toName: "Lee" });
  const [, sold] = await gifts(owner, { action: "sell", amount: 25, name: "Jo" });
  await gifts(owner, { action: "refund", code: sold.card.code, note: "x", amount: 25 }).catch(() => {});
  const [c, r] = await call("GET", "/kitchen/sales?from=2026-12-01&to=2026-12-01", undefined, owner);
  assert.equal(c, 200, JSON.stringify(r).slice(0, 300));
  assert.deepEqual(r.gifts.now, { sold: 75, soldCount: 2, used: 15, usedDineIn: 15, usedOnline: 0, given: 20, refunded: 0 });
  assert.deepEqual(r.gifts.before, { sold: 0, soldCount: 0, used: 0, usedDineIn: 0, usedOnline: 0, given: 0, refunded: 0 });
  assert.deepEqual(r.gifts.outstanding, { cards: 3, balance: 80 });
});

test("buying: checks the amount, the emails and the day; and limits each connection", async () => {
  env.PICKUP_MODE = "test";
  const base = { amount: 50, name: "Ana", email: "ana@example.com" };
  assert.equal((await call("POST", "/giftcards/buy", { ...base, amount: 5 }))[1].field, "amount");
  assert.equal((await call("POST", "/giftcards/buy", { ...base, amount: 25.5 }))[1].field, "amount");
  assert.equal((await call("POST", "/giftcards/buy", { ...base, amount: 501 }))[1].field, "amount");
  assert.equal((await call("POST", "/giftcards/buy", { ...base, email: "nope" }))[1].field, "email");
  assert.equal((await call("POST", "/giftcards/buy", { ...base, forSomeone: true, toName: "Luis", toEmail: "bad" }))[1].field, "toEmail");
  assert.equal((await call("POST", "/giftcards/buy", { ...base, forSomeone: true, toName: "Luis", toEmail: "l@example.com", sendOn: "2026-11-30" }))[1].field, "sendOn");
  for (let i = 0; i < 6; i++) assert.equal((await call("POST", "/giftcards/buy", base, null, { ip: "9.9.9.9" }))[0], 200);
  assert.equal((await call("POST", "/giftcards/buy", base, null, { ip: "9.9.9.9" }))[0], 429);
});

test("balance checks are limited per connection", async () => {
  for (let i = 0; i < 20; i++) assert.equal((await call("POST", "/giftcards/balance", { code: "PF-2222-3333-4444" }, null, { ip: "5.5.5.5" }))[0], 404);
  assert.equal((await call("POST", "/giftcards/balance", { code: "PF-2222-3333-4444" }, null, { ip: "5.5.5.5" }))[0], 429);
});

test("live: the buyer pays on Clover's page; the card is made only once Clover confirms it", async () => {
  clover.items = [{ id: "ITEM-GIFT", name: "Gift Card", isRevenue: false }];
  const [code, body] = await call("POST", "/giftcards/buy", { amount: 75, name: "Ana Ruiz", email: "ana@example.com", phone: "661 555 0101" });
  assert.equal(code, 200, JSON.stringify(body));
  assert.match(body.pay, /checkout\.clover\.test\/sess-1/);
  const line = clover.checkouts[0].body.shoppingCart.lineItems;
  assert.deepEqual(line.map((l) => [l.name, l.price, l.unitQty, l.itemRefUuid, !!l.taxRates]), [["Perfetto gift card $75", 7500, 1, "ITEM-GIFT", false]]);
  assert.equal(clover.checkouts[0].body.redirectUrls.success, `${ORIGIN}/gift-cards?bought=${body.id}`);
  assert.deepEqual((await call("GET", `/giftcards/buy?id=${body.id}`))[1], { status: "waiting", amount: 75 });
  assert.equal(sent.length, 0);

  clover.payments.PAYG = { id: "PAYG", amount: 7500, tipAmount: 0, result: "SUCCESS", order: { id: "CO-G" } };
  assert.deepEqual(await notice({ id: "PAYG", data: "sess-1" }), [200, "OK"]);
  assert.deepEqual(await notice({ id: "PAYG", data: "sess-1" }), [200, "Already done"]);
  const [, done] = await call("GET", `/giftcards/buy?id=${body.id}`);
  assert.equal(done.status, "paid");
  assert.equal(done.done.amount, 75);
  assert.equal(done.done.test, false);
  assert.equal(sent.length, 1, "one email: the card is the buyer's own");
  assert.match(sent[0].subject, /^Your Perfetto gift card$/);
  const cardCode = /PF-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(sent[0].text)[0];
  assert.equal(await balance(cardCode), 75);
});

test("live: Clover's notice doesn't come, so the page back from Clover finds the payment itself", async () => {
  const [, body] = await call("POST", "/giftcards/buy", { amount: 25, name: "Ana", email: "ana@example.com" });
  const at = Date.parse(env.TEST_NOW) + 5000;
  const payment = { id: "PAYQ", amount: 2500, tipAmount: 0, result: "SUCCESS", createdTime: at };
  clover.orders.push({ id: "COQ", createdTime: at, lineItems: { elements: [{ name: "Perfetto gift card $25", price: 2500 }] }, payments: { elements: [payment] } });
  assert.equal((await call("GET", `/giftcards/buy?id=${body.id}`))[1].status, "waiting", "not looked for at once");
  later(15);
  const [, r] = await call("GET", `/giftcards/buy?id=${body.id}`);
  assert.equal(r.status, "paid");
  assert.equal(sent.length, 1);
});

/* ---------- paying for an online order with one ---------- */

test("live: a gift card that covers the whole order: no card payment; made, paid with the Gift card tender, and printed in Clover", async () => {
  const code = await counterCard(100);
  sent = [];
  const [status, body] = await call("POST", "/pickup", order({ giftCode: code.toLowerCase(), expectGift: 83.33 }));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.number, "P-1001");
  assert.deepEqual(body.gift, { end: codeEnd(code), amount: 83.33, pay: 0, covers: "all", left: 16.67 });
  assert.equal(clover.checkouts.length, 0, "no payment page");
  assert.equal(await balance(code), 16.67);
  assert.ok(body.ticket.includes("PAID BY GIFT CARD"));
  // In Clover: the order with its dishes, the Gift card tender made, the payment recorded with the tip, printed
  assert.equal(clover.tenders.at(-1).label, "Gift card");
  assert.deepEqual(clover.records.map((r) => [r.order, r.tender.id, r.amount, r.tipAmount]), [["MADE1", "TENDER-GIFT", 7145, 1188]]);
  assert.deepEqual(clover.printed, ["MADE1"]);
  const confirmation = sent.find((m) => m.to[0] === "maria@example.com");
  assert.match(confirmation.html, /Gift card PF-…-/);
  // Cancelling it puts the amount back on the card
  const token = await login();
  const [, after] = await call("POST", "/kitchen/action", { action: "order.status", id: 1, status: "cancelled" }, token);
  assert.match(after.done, /put \$83\.33 back on gift card/);
  assert.match(after.done, /took its Gift card payment out of Clover/);
  assert.equal(await balance(code), 100);
  assert.deepEqual(clover.deleted, ["MADE1"], "the order made for it is deleted in Clover, payment and all");
  // Brought back: it comes off again, and goes back into Clover (made and printed again)
  const [, back] = await call("POST", "/kitchen/action", { action: "order.status", id: 1, status: "new" }, token);
  assert.match(back.done, /its Gift card payment is back in Clover/);
  assert.equal(await balance(code), 16.67);
  assert.deepEqual(clover.records.map((r) => r.order), ["MADE1", "MADE2"]);
  assert.deepEqual(clover.printed, ["MADE1", "MADE2"]);
});

test("live: Clover won't delete a cancelled order's gift card payment: the owners see it to void by hand", async () => {
  const code = await counterCard(100);
  await call("POST", "/pickup", order({ giftCode: code, expectGift: 83.33 }));
  clover.noDelete = true;
  const owner = await login();
  const [, after] = await call("POST", "/kitchen/action", { action: "order.status", id: 1, status: "cancelled" }, owner);
  assert.match(after.done, /Clover wouldn't remove its \$83\.33 Gift card payment: void it on Clover/);
  assert.equal(await balance(code), 100, "the card gets its money back all the same");
  const [, screen] = await call("GET", "/kitchen/giftcards", undefined, owner);
  assert.deepEqual(screen.needsVoid.map((n) => [n.number, n.amount, n.end]), [["P-1001", 83.33, codeEnd(code)]]);
  const staff = await login("246810");
  assert.equal((await gifts(staff, { action: "cloverVoided", id: 1 }))[0], 400, "owners only");
  const [ok, done] = await gifts(owner, { action: "cloverVoided", id: 1 });
  assert.equal(ok, 200);
  assert.match(done.done, /Voided P-1001's \$83\.33 Gift card payment on Clover/);
  assert.deepEqual(done.needsVoid, []);
});

test("live: a gift card pays part: the rest on Clover's page; once paid, the card's part is recorded on its own Clover order", async () => {
  const code = await counterCard(25);
  const t = pickupTotals(DATA, { date: "2026-12-01", soldOut: [], closures: [], ...PRICED }, order().items, order().tip);
  const split = giftSplit(t, 25, 0.0825);
  const [status, body] = await call("POST", "/pickup", order({ giftCode: code, expectGift: split.gift }));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.charge, split.pay);
  assert.equal(await balance(code), Math.round((25 - split.gift) * 100) / 100, "held while they pay");
  const { total } = charge("sess-1");
  assert.ok(Math.abs(total - Math.round(split.pay * 100)) <= 1, `Clover asks ${total}, the page said ${split.pay}`);
  // A second try at the same order gives back the first one's hold before taking it again
  const [s2, b2] = await call("POST", "/pickup", order({ giftCode: code, expectGift: split.gift }));
  assert.equal(s2, 200, JSON.stringify(b2));
  assert.equal(await balance(code), Math.round((25 - split.gift) * 100) / 100);

  assert.deepEqual(await pay("sess-2", "PAY2", "HOSTED2"), [200, "OK"]);
  await new Promise((r) => setTimeout(r, 20));
  const [, done] = await call("GET", `/pickup/checkout?id=${b2.checkout}`);
  assert.equal(done.status, "paid");
  assert.equal(done.order.gift.amount, split.gift);
  assert.ok(Math.abs(done.order.total - 83.33) <= 0.011, "within a cent (Clover rounds the tax on what it charged)");
  // Clover: the payment page's order printed; the gift card's part on an order of its own
  assert.ok(clover.printed.includes("HOSTED2"));
  const rec = clover.records.at(-1);
  assert.equal(rec.tender.id, "TENDER-GIFT");
  assert.equal(rec.amount, Math.round(split.gift * 100));
  assert.notEqual(rec.order, "HOSTED2");
});

test("live: leaving Clover's page without paying gives the gift card's amount back", async () => {
  const code = await counterCard(30);
  const t = pickupTotals(DATA, { date: "2026-12-01", soldOut: [], closures: [], ...PRICED }, order().items, order().tip);
  const [, body] = await call("POST", "/pickup", order({ giftCode: code, expectGift: giftSplit(t, 30, 0.0825).gift }));
  assert.ok(body.pay);
  assert.ok((await balance(code)) < 1);
  await call("POST", "/pickup/checkout/cancel", { id: body.checkout });
  assert.equal(await balance(code), 30);
});

test("the gift card's balance changed since the page showed it: the order stops and says so", async () => {
  const code = await counterCard(40);
  const [status, body] = await call("POST", "/pickup", order({ giftCode: code, expectGift: 83.33 }));
  assert.equal(status, 409);
  assert.equal(body.giftChanged, true);
  assert.equal(body.balance, 40);
  assert.equal((await call("POST", "/pickup", order({ giftCode: "PF-2222-3333-4444" })))[1].gift, true);
});

test("test mode: a gift card pays for a test order straight away", async () => {
  env.PICKUP_MODE = "test";
  const code = await counterCard(50);
  const [status, body] = await call("POST", "/pickup", order({ giftCode: code }));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.gift.covers, "part");
  assert.ok((await balance(code)) < 0.1);
  assert.equal(clover.records.length, 0, "nothing in Clover in test mode");
});

/* ---------- the kitchen app ---------- */

test("kitchen: look up a card, take a check and tip off it, undo it the same night", async () => {
  const code = await counterCard(60);
  const staff = await login("246810");
  const [, look] = await gifts(staff, { action: "lookup", code: code.replace(/-/g, " ") });
  assert.equal(look.card.balance, 60);
  assert.equal(look.card.buyer_email, undefined, "staff don't see who bought it");
  const [, used] = await gifts(staff, { action: "use", code, amount: 42.5, tip: 8, note: "Table 4" });
  assert.match(used.done, /Took \$50\.50 off gift card PF-…-.{4} \(\$8 tip\) for Table 4; \$9\.50 left/);
  assert.equal(used.card.balance, 9.5);
  assert.equal(used.totals.dineIn, 42.5);
  assert.equal(used.totals.dineInTips, 8);
  const [over, why] = await gifts(staff, { action: "use", code, amount: 20 });
  assert.equal(over, 400);
  assert.match(why.error, /only has \$9\.50/);
  const use = used.tonight.find((u) => u.kind === "dine-in");
  const [, undone] = await gifts(staff, { action: "undo", id: use.id });
  assert.equal(undone.card.balance, 60);
  assert.equal((await gifts(staff, { action: "undo", id: use.id }))[0], 400, "once");
  // The next night it can't be undone from the kitchen
  await gifts(staff, { action: "use", code, amount: 10 });
  env.TEST_NOW = "2026-12-02T23:00:00Z";
  const [, next] = await gifts(staff, { action: "lookup", code });
  assert.equal(next.card.uses.length, 0, "staff see tonight's uses only");
});

test("kitchen: only the owners sell, give, cash out (under $10) and void cards", async () => {
  const staff = await login("246810");
  assert.equal((await gifts(staff, { action: "sell", amount: 25 }))[0], 400, "staff can't make cards");
  const owner = await login();
  assert.match((await gifts(owner, { action: "sell", amount: 25 }))[1].error, /customer's name/, "a sale needs the customer's name");
  const [sold, s] = await gifts(owner, { action: "sell", amount: 25, name: "Guest", email: "guest@example.com" });
  assert.equal(sold, 200, JSON.stringify(s));
  assert.equal(s.card.source, "counter");
  assert.equal(sent.at(-1).to[0], "guest@example.com");
  assert.equal((await gifts(staff, { action: "comp", amount: 25, note: "Sorry" }))[0], 400);
  assert.equal((await gifts(staff, { action: "cashOut", code: s.card.code }))[0], 400);
  assert.equal((await gifts(owner, { action: "comp", amount: 25, toName: "Jo" }))[0], 400, "a comp says why");
  assert.match((await gifts(owner, { action: "comp", amount: 25, note: "Sorry" }))[1].error, /their name/, "and who it's for");
  const [, comp] = await gifts(owner, { action: "comp", amount: 20, note: "Long wait Friday", toName: "Jo" });
  assert.equal(comp.card.source, "comp");
  assert.equal((await gifts(owner, { action: "cashOut", code: comp.card.code }))[0], 400, "not $10 or more");
  await gifts(owner, { action: "use", code: comp.card.code, amount: 15 });
  const [, cashed] = await gifts(owner, { action: "cashOut", code: comp.card.code });
  assert.equal(cashed.card.balance, 0);
  assert.equal(cashed.totals.cashOut, 5);
  const [, voided] = await gifts(owner, { action: "void", code: s.card.code, note: "Refunded on Clover" });
  assert.equal(voided.card.status, "void");
  assert.equal((await call("POST", "/giftcards/balance", { code: s.card.code }))[0], 404);
  // The cards list leaves out used-up and voided cards unless asked
  const [, screen] = await call("GET", "/kitchen/giftcards?q=", null, owner);
  assert.equal(screen.cards.length, 0);
  assert.equal(screen.show, "open");
  assert.deepEqual(screen.groups, { open: { cards: 0, balance: 0 }, unused: { cards: 0, balance: 0 }, mail: { cards: 0, balance: 0 }, spent: { cards: 2, balance: 0 } });
  assert.deepEqual(screen.outstanding, { cards: 0, balance: 0 });
  const [, spent] = await call("GET", "/kitchen/giftcards?show=spent", null, owner);
  assert.equal(spent.cards.length, 2);
  assert.ok(spent.cards.find((x) => x.source === "comp").last_used, "when it was last spent from");
  // All activity: every card's history, newest first, by kind
  assert.deepEqual(screen.activity.map((u) => u.kind), ["void", "cash-out", "dine-in", "comp", "bought"]);
  const [, voids] = await call("GET", "/kitchen/giftcards?kind=void", null, owner);
  assert.deepEqual(voids.activity.map((u) => u.note), ["Refunded on Clover"]);
  // An earlier day (owners): nothing then, and nothing to undo
  const [, before] = await call("GET", "/kitchen/giftcards?date=2026-11-30", null, owner);
  assert.equal(before.day, "2026-11-30");
  assert.deepEqual(before.tonight, []);
  assert.equal((await call("GET", "/kitchen/giftcards?date=2026-11-30", null, staff))[1].day, before.today, "staff see today");
  const [, staffScreen] = await call("GET", "/kitchen/giftcards", null, staff);
  assert.equal(staffScreen.cards, undefined);
  assert.equal(staffScreen.months, undefined);
});

test("kitchen: the owners' cards in groups, the last 12 months, and how the bonus offer did", async () => {
  env.PICKUP_MODE = "test";
  const owner = await login();
  await gifts(owner, { action: "bonus", on: true, spend: 50, bonus: 10 });
  const [, a] = await gifts(owner, { action: "sell", amount: 100, name: "Ana Ruiz" });
  await gifts(owner, { action: "comp", amount: 25, toName: "Bill", note: "Long wait" });
  await call("POST", "/giftcards/buy", { amount: 50, name: "Ana Ruiz", email: "ana@example.com", forSomeone: true, toName: "Lee", toEmail: "lee@example.com", sendOn: "2026-12-24", expectBonus: 10 });
  const [, tip] = await gifts(owner, { action: "use", code: a.card.code, amount: 30, tip: 6 });
  const [, undone] = await gifts(owner, { action: "use", code: a.card.code, amount: 10 });
  await gifts(owner, { action: "undo", id: undone.tonight.find((u) => u.kind === "dine-in" && u.amount === -10).id });
  await gifts(owner, { action: "use", code: a.bonusCard.code, amount: 5 });
  const at = async (show) => (await call("GET", `/kitchen/giftcards?show=${show}`, null, owner))[1];
  const s = await at("open");
  // On cards: 64 of Ana's 100, 15 of her 20 bonus, Bill's 25, Lee's 50 and the 10 bonus with it
  assert.deepEqual(s.groups, { open: { cards: 5, balance: 164 }, unused: { cards: 3, balance: 85 }, mail: { cards: 1, balance: 50 }, spent: { cards: 0, balance: 0 } });
  assert.deepEqual((await at("mail")).cards.map((c) => c.to_name), ["Lee"]);
  assert.deepEqual((await at("unused")).cards.map((c) => c.amount).sort((x, y) => x - y), [10, 25, 50]);
  assert.equal((await at("nonsense")).show, "open");
  // Found by a name, the end of a code, or a long email address pasted in
  const long = "the.reyes.family.of.bear.valley.springs@some-long-mail-name.example.com";
  await call("POST", "/giftcards/buy", { amount: 50, name: "Sam Reyes", email: long, forSomeone: false });
  const find = async (q) => (await call("GET", "/kitchen/giftcards?q=" + encodeURIComponent(q), null, owner))[1].cards.map((c) => c.buyer_name || c.to_name);
  assert.deepEqual(await find(long), ["Sam Reyes", "Sam Reyes"], "the card, and the bonus card with it");
  assert.deepEqual(await find("BILL"), ["Bill"]);
  assert.ok((await find(a.card.code.slice(-4))).includes("Ana Ruiz"));
  assert.deepEqual(await find("ñ"), [], "nothing to go by isn't every card");
  await env.DB.prepare("DELETE FROM gift_cards WHERE buyer_email = ?1").bind(long).run();
  assert.equal(s.months.length, 12);
  assert.equal(s.months[0].month, "2026-01");
  assert.deepEqual(s.months.at(-1), { month: "2026-12", sold: 150, used: 41 }, "sold, without what's given; used with the tip, without what was undone");
  assert.deepEqual(s.bonusResults, { since: "2026-12-01", cards: 2, given: 30, used: 5, sold: 2, soldAmount: 150 });
  assert.equal(tip.card.balance, 64);
  // Once the bonus is reset there's nothing to count
  await gifts(owner, { action: "bonus.reset" });
  assert.equal((await at("open")).bonusResults, null);
});

test("live: the owners opening Gift cards sets up Clover's Gift card item: made non-revenue, or an existing one switched to non-revenue", async () => {
  const owner = await login();
  const staff = await login("246810");
  assert.equal((await call("GET", "/kitchen/giftcards", undefined, staff))[0], 200);
  assert.equal(clover.items.length, 0, "staff opening it changes nothing in Clover");
  assert.equal(clover.tenders.length, 1);
  assert.equal((await call("GET", "/kitchen/giftcards", undefined, owner))[0], 200);
  assert.equal(clover.items.length, 1);
  // ...and the Gift card tender, for staff to close a check paid with a card from day one
  assert.deepEqual(clover.tenders.map((t) => t.label), ["Cash", "Gift card"]);
  const logged = await env.DB.prepare("SELECT action FROM log WHERE action LIKE '%tender%'").first();
  assert.equal(logged.action, 'Added a "Gift card" tender to Clover, for closing checks paid with a Perfetto gift card');
  assert.deepEqual({ ...clover.items[0], id: undefined }, { id: undefined, name: "Gift card", price: 0, priceType: "VARIABLE", isRevenue: false, defaultTaxRates: false, hidden: false });
  await call("GET", "/kitchen/giftcards", undefined, owner);
  assert.equal(clover.items.length, 1, "made once, then kept");
  assert.equal(clover.tenders.length, 2);
  // A card bought online goes on Clover's page as that item
  const [code, b] = await call("POST", "/giftcards/buy", { amount: 25, name: "Ana Ruiz", email: "ana@example.com" });
  assert.equal(code, 200, JSON.stringify(b));
  assert.equal(clover.checkouts.at(-1).body.shoppingCart.lineItems[0].itemRefUuid, "ITEM-GIFT");
});

test("live: a Gift card item the owners made that counts as revenue is switched to non-revenue", async () => {
  clover.items = [{ id: "MINE", name: "Gift Card", price: 0, priceType: "VARIABLE", isRevenue: true }];
  const owner = await login();
  await call("GET", "/kitchen/giftcards", undefined, owner);
  assert.equal(clover.items.length, 1);
  assert.equal(clover.items[0].isRevenue, false);
});

test("the owners' bonus offer: buy $100, get a $20 bonus card (on the page, online and at the counter)", async () => {
  env.PICKUP_MODE = "test";
  const owner = await login();
  const staff = await login("246810");
  assert.equal((await call("GET", "/giftcards/offer"))[1].bonus, null, "off to start");
  assert.equal((await gifts(staff, { action: "bonus", on: true, spend: 100, bonus: 20 }))[0], 400, "owners only");
  assert.match((await gifts(owner, { action: "bonus", on: true, spend: 100, bonus: 100 }))[1].error, /less than the card/);
  assert.match((await gifts(owner, { action: "bonus", on: true, spend: 10, bonus: 5 }))[1].error, /at least \$25/);
  const [on, set] = await gifts(owner, { action: "bonus", on: true, spend: 100, bonus: 20, until: "2026-12-31" });
  assert.equal(on, 200, JSON.stringify(set));
  assert.match(set.done, /a \$20 bonus for every \$100, until Thursday, December 31/);
  assert.deepEqual((await call("GET", "/giftcards/offer"))[1].bonus, { spend: 100, bonus: 20, until: "2026-12-31", from: "", through: "", list: false });
  // Under $100: no bonus
  const [, small] = await call("POST", "/giftcards/buy", { amount: 50, name: "Ana Ruiz", email: "ana@example.com" });
  assert.equal(small.done.bonus, 0);
  // $100 for someone else: their card, the buyer's copy, and a bonus card for the buyer
  sent = [];
  const [, big] = await call("POST", "/giftcards/buy", { amount: 100, name: "Ana Ruiz", email: "ana@example.com", forSomeone: true, toName: "Luis", toEmail: "luis@example.com" });
  assert.equal(big.done.bonus, 20);
  const bonusMail = sent.find((m) => /bonus card/.test(m.subject));
  assert.equal(bonusMail.subject, "TEST: Your $20 Perfetto bonus card");
  assert.deepEqual(bonusMail.to, ["ana@example.com"]);
  const bonusCode = /PF-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(bonusMail.text)[0];
  assert.equal(await balance(bonusCode), 20);
  // At the counter too: the bonus card's code comes back for staff to hand over
  const [, sold] = await gifts(owner, { action: "sell", amount: 100, name: "Sam" });
  assert.equal(sold.bonusCard.amount, 20);
  assert.match(sold.done, /with a \$20 bonus card/);
  assert.deepEqual(sold.bonus, { on: true, spend: 100, bonus: 20, until: "2026-12-31", from: "", through: "", audience: "all", run: sold.bonus.run, by: "Mom", at: sold.bonus.at }, "the offer still shows");
  // ...not on cards the owners give
  const [, comp] = await gifts(owner, { action: "comp", amount: 100, note: "Raffle prize", toName: "Lee" });
  assert.equal(comp.bonusCard, undefined);
  // Past its last day it's over
  env.TEST_NOW = "2027-01-01T20:00:00Z";
  assert.equal((await call("GET", "/giftcards/offer"))[1].bonus, null);
  assert.equal((await call("POST", "/giftcards/buy", { amount: 100, name: "Ana Ruiz", email: "ana@example.com" }))[1].done.bonus, 0);
  // Turned off
  env.TEST_NOW = "2026-12-20T20:00:00Z";
  await gifts(owner, { action: "bonus", on: false });
  assert.equal((await call("GET", "/giftcards/offer"))[1].bonus, null);
});

test("the bonus is for every $X, as the owners set it", () => {
  const at = (spend, bonus, amount) => bonusFor({ on: true, spend, bonus, until: "2026-12-24" }, amount, "2026-12-24");
  assert.deepEqual([25, 49, 50, 99, 100, 120, 150, 500].map((n) => at(50, 10, n)), [0, 0, 10, 10, 20, 20, 30, 100]);
  assert.deepEqual([50, 100, 200].map((n) => at(100, 10, n)), [0, 10, 20]);
  assert.deepEqual([50, 100].map((n) => at(50, 5, n)), [5, 10]);
  assert.equal(bonusFor({ on: true, spend: 50, bonus: 10, until: "2026-12-24" }, 100, "2026-12-25"), 0, "the day after the last day");
  assert.equal(outsideDates("2027-01-01", "2027-01-31", "2026-12-31"), "This bonus card can be used starting January 1, 2027.");
  assert.equal(outsideDates("2027-01-01", "2027-01-31", "2027-01-01") + outsideDates("2027-01-01", "2027-01-31", "2027-01-31"), "");
  assert.equal(outsideDates("2027-01-01", "2027-01-31", "2027-02-01"), "This bonus card expired on January 31, 2027.");
});

const JANUARY = { action: "bonus", on: true, spend: 50, bonus: 10, until: "2026-12-24", from: "2027-01-01", through: "2027-01-31" };
const codeOf = (m) => /PF-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(m.text)[0];
const subscribe = (email, list = "subscribed") => env.DB.prepare("INSERT INTO contacts (email, name, phone, created_at, source, list) VALUES (?1, 'Ana', '', '2026-11-01', 'signup', ?2)").bind(email, list).run();

test("a bonus card with dates: capitals in the email, refused before and after, not cashed out; the card paid for never expires", async () => {
  env.PICKUP_MODE = "test";
  const owner = await login();
  const bad = async (change) => (await gifts(owner, { ...JANUARY, ...change }))[1].error;
  assert.match(await bad({ through: "2026-12-31", from: "2027-01-01" }), /before its first day/);
  assert.match(await bad({ from: "", through: "2026-12-20" }), /expire before the offer ends/);
  assert.match(await bad({ until: "" }), /last day of the offer too/);
  const [, set] = await gifts(owner, JANUARY);
  assert.match(set.done, /a \$10 bonus for every \$50, until Thursday, December 24; the bonus card works January 1, 2027 to January 31, 2027/);
  sent = [];
  const [, bought] = await call("POST", "/giftcards/buy", { amount: 100, name: "Ana Ruiz", email: "ana@example.com", expectBonus: 20 });
  assert.equal(bought.done.bonus, 20);
  assert.equal(bought.done.bonusGood, "January 1, 2027 to January 31, 2027");
  const mail = sent.find((m) => /bonus card/.test(m.subject)), paidMail = sent.find((m) => /Your Perfetto gift card$/.test(m.subject));
  assert.match(mail.text, /GOOD STARTING JANUARY 1, 2027\nEXPIRES JANUARY 31, 2027/);
  assert.match(mail.html, /font-size:18px[^>]*>EXPIRES JANUARY 31, 2027</);
  assert.doesNotMatch(mail.text + mail.html, /No expiration date/);
  assert.match(paidMail.text, /No expiration date and no fees/);
  assert.doesNotMatch(paidMail.text, /EXPIRES/);
  const code = codeOf(mail), paid = codeOf(paidMail);
  const check = async (k) => (await call("POST", "/giftcards/balance", { code: k }))[1];
  assert.match((await check(code)).closed, /starting January 1/);
  assert.deepEqual(await check(paid), { balance: 100 });
  assert.match((await gifts(owner, { action: "use", code, amount: 5 }))[1].error, /starting January 1/);
  assert.equal((await gifts(owner, { action: "use", code: paid, amount: 5 }))[0], 200);
  env.TEST_NOW = "2027-01-31T23:00:00Z"; // the last day, in Tehachapi
  assert.equal((await check(code)).closed, "");
  const [, used] = await gifts(owner, { action: "use", code, amount: 15 });
  assert.equal(used.card.balance, 5);
  assert.equal(used.card.cashOut, false);
  assert.match((await gifts(owner, { action: "cashOut", code }))[1].error, /can't be cashed out/);
  const before = used.outstanding.balance;
  env.TEST_NOW = "2027-02-01T23:00:00Z";
  assert.match((await gifts(owner, { action: "use", code, amount: 1 }))[1].error, /expired on January 31, 2027/);
  const [, after] = await gifts(owner, { action: "lookup", code: paid });
  assert.equal(after.outstanding.balance, before - 5, "an expired bonus isn't owed");
  assert.equal(after.card.closed, "");
});

test("a bonus card outside its dates can't pay for an online order", async () => {
  env.PICKUP_MODE = "test";
  await gifts(await login(), JANUARY);
  await call("POST", "/giftcards/buy", { amount: 500, name: "Ana Ruiz", email: "ana@example.com" });
  const giftCode = codeOf(sent.find((m) => /bonus card/.test(m.subject)));
  const place = () => call("POST", "/pickup", order({ giftCode }));
  const [no, early] = await place();
  assert.equal(no, 400, JSON.stringify(early));
  assert.match(early.error, /starting January 1, 2027/);
  env.TEST_NOW = "2027-01-05T23:00:00Z"; // Tuesday, January 5, 3 PM
  const [ok, placed] = await place();
  assert.equal(ok, 200, JSON.stringify(placed));
  env.TEST_NOW = "2027-02-02T23:00:00Z"; // Tuesday, February 2
  assert.match((await place())[1].error, /expired on January 31/);
});

test("a bonus for the email list only: a subscriber's address, with the email's link or not, one each, not at the counter", async () => {
  env.PICKUP_MODE = "test";
  const owner = await login();
  await subscribe("ana@example.com"); await subscribe("bo@example.com"); await subscribe("left@example.com", "unsubscribed");
  await gifts(owner, { ...JANUARY, audience: "list" });
  assert.equal((await call("GET", "/giftcards/offer"))[1].bonus, null, "nobody else sees it");
  assert.equal((await call("GET", "/giftcards/offer?for=list"))[1].bonus.list, true);
  const buy = (email, more = { offer: "list" }) => call("POST", "/giftcards/buy", { amount: 100, name: "Ana Ruiz", email, ...more }, null, { ip: email + JSON.stringify(more) });
  // Without the link the page doesn't mention it (it expects none): a subscriber still gets it, a stranger just buys the card
  await subscribe("cy@example.com");
  assert.equal((await buy("cy@example.com", { offer: "", expectBonus: 0 }))[1].done.bonus, 20);
  assert.equal((await buy("cy@example.com", { offer: "", expectBonus: 0, again: 1 }))[1].done.bonus, 0, "one each");
  assert.equal((await buy("other@example.com", { offer: "", expectBonus: 0 }))[1].done.bonus, 0);
  for (const email of ["stranger@example.com", "left@example.com"]) {
    const [status, r] = await buy(email);
    assert.equal(status, 409);
    assert.equal(r.noBonus, true);
    assert.match(r.error, /isn't on it/);
  }
  assert.equal((await buy("stranger@example.com", { expectBonus: 0 }))[1].done.bonus, 0, "they can still buy the card");
  assert.equal((await buy("Ana@Example.com"))[1].done.bonus, 20);
  assert.match((await buy("ana@example.com"))[1].error, /one per person/);
  // Off and on again before its last day: still the same offer
  await gifts(owner, { action: "bonus", on: false });
  await gifts(owner, { ...JANUARY, bonus: 5, audience: "list" });
  assert.match((await buy("ana@example.com", { offer: "list", expectBonus: 10 }))[1].error, /one per person/);
  assert.equal((await buy("bo@example.com"))[1].done.bonus, 10);
  assert.equal((await gifts(owner, { action: "sell", amount: 100, name: "Sam", email: "ana@example.com" }))[1].bonusCard, undefined);
  // Over: back to plain gift cards, even with the link
  env.TEST_NOW = "2026-12-25T20:00:00Z";
  assert.equal((await call("GET", "/giftcards/offer?for=list"))[1].bonus, null);
  const [gone, r] = await buy("bo@example.com", { offer: "list", expectBonus: 10 });
  assert.equal(gone, 409);
  assert.equal(r.bonusChanged, true);
  assert.equal((await buy("bo@example.com", { offer: "list", expectBonus: 0 }))[1].done.bonus, 0);
});

test("live: the bonus promised before paying is kept if the offer ends meanwhile, and two payments at once earn a subscriber one", async () => {
  const owner = await login();
  await subscribe("ana@example.com");
  await gifts(owner, { ...JANUARY, audience: "list" });
  env.TEST_NOW = "2026-12-25T07:50:00Z"; // December 24, 11:50 PM
  const start = async () => {
    const [s, b] = await call("POST", "/giftcards/buy", { amount: 50, name: "Ana Ruiz", email: "ana@example.com", offer: "list", expectBonus: 10 });
    assert.equal(s, 200, JSON.stringify(b));
    return `sess-${clover.sessions}`;
  };
  const one = await start(), two = await start();
  env.TEST_NOW = "2026-12-25T08:05:00Z"; // after midnight
  sent = [];
  clover.payments.P1 = { id: "P1", result: "SUCCESS", amount: 5000, order: { id: "O1" } };
  clover.payments.P2 = { id: "P2", result: "SUCCESS", amount: 5000, order: { id: "O2" } };
  assert.equal((await notice({ data: one, id: "P1" }))[0], 200);
  assert.equal((await notice({ data: two, id: "P2" }))[0], 200);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(sent.filter((m) => /bonus card/.test(m.subject)).length, 1);
  assert.equal(sent.filter((m) => /Your Perfetto gift card$/.test(m.subject)).length, 2, "both cards paid for are made");
});

test("the promo email with the gift card bonus: its button, dates and who it's for; not after the offer ends", async () => {
  env.PICKUP_MODE = "test";
  const owner = await login();
  await subscribe("ana@example.com");
  const act = (body) => call("POST", "/kitchen/action", { subject: "Holiday gift cards", message: "Last-minute gift?", audience: "all", offer: { type: "giftcard" }, ...body }, owner);
  assert.match((await act({ action: "campaign.send", when: "now" }))[1].error, /Turn on the bonus offer first/);
  env.TEST_NOW = "2026-12-22T17:00:00Z"; // Tuesday 9 AM
  await gifts(owner, { ...JANUARY, audience: "list" });
  assert.match((await act({ action: "campaign.send" }))[1].error, /ends Thursday, December 24, before this email would go out/);
  sent = [];
  const [t, tested] = await act({ action: "campaign.test" });
  assert.equal(t, 200, JSON.stringify(tested));
  const [ok, r] = await act({ action: "campaign.send", when: "now" });
  assert.equal(ok, 200, JSON.stringify(r));
  const mail = sent.flat().find((m) => m.to[0] === "ana@example.com");
  assert.match(mail.text, /Get a \$10 bonus for every \$50 in gift cards you buy\.\nBuy by Thursday, December 24\./);
  assert.match(mail.text, /can be used January 1, 2027 to January 31, 2027/);
  assert.match(mail.text, /use this email address \(ana@example\.com\)/);
  assert.match(mail.html, /href="https:\/\/perfettotehachapi\.com\/gift-cards\?offer=list"[^>]*>Buy a gift card/);
  assert.doesNotMatch(mail.html, /Your code|Order pickup/);
  assert.match(sent[0].subject, /^TEST: Holiday/);
  assert.match(sent[0].text, /bonus for every \$50/);
  // Waiting for room in the day's emails when the offer ends: it isn't sent
  env.EMAILS_PER_DAY = "1";
  await act({ action: "campaign.send", when: "now", subject: "Reminder" });
  env.EMAILS_PER_DAY = "0";
  env.TEST_NOW = "2026-12-25T18:00:00Z";
  sent = [];
  await cron();
  assert.equal(sent.flat().filter((m) => m.subject === "Reminder").length, 0);
});

test("the nightly email's gift card check: what doesn't match Clover", async () => {
  const code = await counterCard(100);
  const staff = await login("246810");
  await gifts(staff, { action: "use", code, amount: 40, tip: 8 });
  const today = "2026-12-01";
  const report = (tender, sold) => ({ clover: true, tenders: tender == null ? [] : [{ name: "Gift card", count: 1, amount: tender }], now: { giftCards: { sold, count: 1 } } });
  const matched = await giftNightNotes(env, today, report(48, 100));
  assert.equal(matched.line, "$100 sold · $48 used dining in");
  assert.deepEqual(matched.issues, []);
  const off = await giftNightNotes(env, today, report(60, 0));
  assert.equal(off.issues.length, 2);
  assert.match(off.issues[0], /checks closed on Clover with .+ come to \$60, but only \$48 was taken off cards/);
  assert.match(off.issues[1], /\$100 of cards were made, but only \$0 was paid for gift cards on Clover/);
  // Without Clover's numbers, nothing to compare
  assert.deepEqual((await giftNightNotes(env, today, { clover: false })).issues, []);
});

test("Sales: gift cards sold on Clover are money in, not sales (sales come when they're spent)", async () => {
  const { addUp } = await import("../../../worker/src/sales.js");
  const at = Date.parse("2026-12-01T20:00:00Z");
  const days = addUp({
    payments: [
      { id: "P1", amount: 10000, tipAmount: 0, createdTime: at, tender: { label: "Credit Card" }, order: { id: "O1" } },
      { id: "P2", amount: 2165, taxAmount: 165, tipAmount: 300, createdTime: at, tender: { label: "Gift card" }, order: { id: "O2" } },
    ],
    refunds: [],
    orders: [
      { id: "O1", lineItems: { elements: [{ name: "Gift card", price: 10000 }] } },
      { id: "O2", lineItems: { elements: [{ name: "Lasagna", price: 2000 }] } },
    ],
  }, { payments: new Set(), orders: new Set() }, ["2026-12-01"]);
  const d = days.get("2026-12-01");
  assert.deepEqual(d.giftSold, [1, 10000]);
  assert.equal(d.sales, 2000, "only the dinner paid by gift card is a sale");
  assert.equal(d.checks, 1);
  assert.deepEqual(d.tenders["Gift card"], [1, 2465]);
});

test("resetting the bonus: back to no offer; its waiting emails don't go out; while it's on and people were emailed, only when sure", async () => {
  env.PICKUP_MODE = "test";
  const owner = await login(), staff = await login("246810", "Luis");
  const iso = "2026-12-01T21:00:00.000Z";
  const mail = async (status, type = "giftcard", at = null) => {
    const r = await env.DB.prepare("INSERT INTO campaigns (created_at, created_by, subject, message, offer, audience, status, total) VALUES (?1, 'Mom', 'Gifts', 'Hi', ?2, 'all', 'sending', 1)")
      .bind(at || new Date(Date.parse(env.TEST_NOW) + 1000).toISOString(), JSON.stringify({ type, value: 10 })).run();
    await env.DB.prepare("INSERT INTO outbox (kind, contact_id, campaign_id, send_after, status, sent_at, created_at) VALUES ('campaign', 1, ?1, ?2, ?3, ?4, ?2)").bind(r.meta.last_row_id, iso, status, status === "sent" ? iso : null).run();
  };
  assert.match((await gifts(owner, { action: "bonus.reset" }))[1].error, /already reset/);
  await gifts(owner, JANUARY);
  assert.equal((await gifts(staff, { action: "bonus.reset" }))[0], 400, "owners only");
  // An email about an older run, a coupon email, and one that only waits: no need to be sure
  await mail("sent", "giftcard", "2026-01-05T00:00:00.000Z");
  await mail("sent", "dollars");
  await mail("queued");
  let [, out] = await gifts(owner, { action: "bonus.reset" });
  assert.match(out.done, /Reset the gift card bonus offer \(it was \$10 for every \$50, and still on\)\. 1 email about it won't go out/);
  assert.equal(out.bonusSetting, null);
  assert.equal(out.bonus, null);
  assert.equal((await call("GET", "/giftcards/offer?for=list"))[1].bonus, null);
  const { results } = await env.DB.prepare("SELECT o.status, c.status AS camp FROM outbox o JOIN campaigns c ON c.id = o.campaign_id WHERE o.kind = 'campaign' ORDER BY o.id").all();
  assert.deepEqual(results.map((r) => [r.status, r.camp].join()), ["sent,sending", "sent,sending", "skipped,stopped"]);
  // One that people were emailed about
  env.TEST_NOW = new Date(Date.parse(env.TEST_NOW) + 60_000).toISOString();
  await gifts(owner, JANUARY);
  await mail("sent");
  assert.match((await gifts(owner, { action: "bonus.reset" }))[1].error, /has gone to 1 person/);
  [, out] = await gifts(owner, { action: "bonus.reset", sure: true });
  assert.equal(out.bonusSetting, null);
  // Over: no need to be sure
  env.TEST_NOW = new Date(Date.parse(env.TEST_NOW) + 60_000).toISOString();
  await gifts(owner, JANUARY);
  await mail("sent");
  env.TEST_NOW = "2026-12-26T21:00:00Z";
  assert.equal((await gifts(owner, { action: "bonus.reset" }))[0], 200);
});
