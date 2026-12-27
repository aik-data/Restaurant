/*
 * Customers, the email list and personal promo codes (worker/src/promos.js),
 * against a real (in-memory) database. "Now" starts at Tuesday, December 1,
 * 2026, 3 PM in Tehachapi; emails are recorded instead of sent.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { normalizeCode, prettyCode, tehachapiIso, emailBudget, nextClosedSend } from "../../../worker/src/promos.js";
import { pickupTotals, promoText } from "../../src/lib/pickup.js";
import { PERFETTO as DATA } from "../../src/lib/menu-data.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";
import { PRICED } from "../clover-prices.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });

let sent = [];
let failNext = 0;
globalThis.fetch = async (url, opts) => {
  if (failNext) { failNext--; return new Response('{"name":"daily_quota_exceeded"}', { status: 429 }); }
  const body = JSON.parse(opts.body);
  if (String(url).endsWith("/emails/batch")) {
    for (const m of body) sent.push({ ...m, batch: true, idempotency: opts.headers["Idempotency-Key"] });
    return new Response(JSON.stringify({ data: body.map(() => ({ id: "x" })) }), { status: 200 });
  }
  sent.push(body);
  return new Response('{"id":"x"}', { status: 200 });
};

const ORIGIN = "https://perfettotehachapi.com";
let env;
beforeEach(() => {
  sent = [];
  failNext = 0;
  env = {
    DB: hasSqlite ? fakeD1() : null,
    KITCHEN_PIN: "246810",
    OWNER_PIN: "975310",
    RESEND_API_KEY: "re_test",
    CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
    CATERING_TO_EMAIL: "owners@example.com",
    ALLOWED_ORIGINS: ORIGIN,
    PICKUP_MODE: "test",
    SITE_URL: ORIGIN,
    EMAILS_PER_DAY: "0",
    TEST_NOW: "2026-12-01T23:00:00Z", // Tuesday 3 PM in Tehachapi
  };
});

const call = async (method, path, body, token, { ip = "1.2.3.4", origin = ORIGIN, raw } = {}) => {
  const headers = { "Content-Type": raw ? "application/x-www-form-urlencoded" : "application/json", "CF-Connecting-IP": ip };
  if (origin) headers.Origin = origin;
  if (token) headers.Authorization = "Bearer " + token;
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: raw ?? (body ? JSON.stringify(body) : undefined) }), env);
  return [r.status, await r.json()];
};
const login = async (pin = "975310") => (await call("POST", "/kitchen/login", { pin, name: "Mom" }))[1].token;
const act = (token, body) => call("POST", "/kitchen/action", body, token);
const order = (extra = {}) => ({
  items: [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }], // $66
  pickupTime: "17:15", name: "Maria Lopez", phone: "(661) 555-0100", email: "Maria@Example.com",
  notes: "", tip: { kind: "percent", value: 18 }, website: "", ...extra,
});
const at = (iso) => { env.TEST_NOW = iso; };
// The Worker's 15-minute schedule, waiting for what it hands to waitUntil
const cron = async () => {
  const waiting = [];
  await worker.scheduled({}, env, { waitUntil: (p) => waiting.push(p) });
  await Promise.all(waiting);
};
const codeIn = (msg) => /PF-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(msg.text)?.[0];

test("codes are typed loosely and shown with dashes", () => {
  assert.equal(normalizeCode(" pf-7k3m q9xa "), "PF7K3MQ9XA");
  assert.equal(prettyCode("PF7K3MQ9XA"), "PF-7K3M-Q9XA");
});

test("10 AM in Tehachapi, winter and summer", () => {
  assert.equal(tehachapiIso("2026-12-06", "10:00"), "2026-12-06T18:00:00.000Z");
  assert.equal(tehachapiIso("2026-07-06", "10:00"), "2026-07-06T17:00:00.000Z");
});

test("promo emails go out the next closed day at 10 AM, or right away on a closed day that's under way", async () => {
  const tue = await nextClosedSend(env, new Date("2026-12-01T23:00:00Z")); // Tuesday 3 PM
  assert.deepEqual(tue, { at: "2026-12-06T18:00:00.000Z", day: "2026-12-06", text: "Sunday, December 6, 10 AM" });
  const sunEarly = await nextClosedSend(env, new Date("2026-12-06T15:00:00Z")); // Sunday 7 AM
  assert.equal(sunEarly.at, "2026-12-06T18:00:00.000Z");
  const sunNoon = await nextClosedSend(env, new Date("2026-12-06T20:00:00Z")); // Sunday noon
  assert.deepEqual(sunNoon, { at: "2026-12-06T20:00:00.000Z", day: "2026-12-06", text: "Today (we're closed)" });
  const sunEvening = await nextClosedSend(env, new Date("2026-12-07T03:00:00Z")); // Sunday 7 PM: Monday morning
  assert.equal(sunEvening.text, "Monday, December 7, 10 AM");
});

test("a promo comes off the food before tax; the tip is on the food before the discount", () => {
  const live = { date: "2026-12-01", soldOut: [], closures: [], ...PRICED };
  const items = order().items;
  const tip = { kind: "percent", value: 18 };
  const t = pickupTotals(DATA, live, items, tip, { type: "dollars", value: 5, min: 30 });
  assert.equal(t.subtotal, 66);
  assert.equal(t.discount, 5);
  assert.equal(t.tax, 5.03); // 8.25% of $61
  assert.equal(t.tip, 11.88); // 18% of $66
  assert.equal(t.total, 77.91);
  const pct = pickupTotals(DATA, live, items, tip, { type: "percent", value: 15, min: 0 });
  assert.equal(pct.discount, 9.9);
  // A percent-off code can have a most it takes off: 50% of $66 is $33, held to $20
  const capped = pickupTotals(DATA, live, items, tip, { type: "percent", value: 50, min: 0, max: 20 });
  assert.equal(capped.discount, 20);
  assert.equal(capped.tax, 3.8); // 8.25% of $46
  assert.equal(pickupTotals(DATA, live, items, tip, { type: "percent", value: 15, min: 0, max: 20 }).discount, 9.9, "under the most: the full 15%");
  assert.equal(pickupTotals(DATA, live, items, tip, { type: "percent", value: 50, min: 0, max: 0 }).discount, 33, "0: no limit");
  assert.equal(pickupTotals(DATA, live, items, tip, { type: "dollars", value: 30, min: 0, max: 20 }).discount, 30, "only percent codes have a most");
  assert.equal(promoText({ type: "percent", value: 25, min: 30, max: 50 }), "25% off a pickup order of $30 or more (up to $50 off)");
  assert.equal(promoText({ type: "percent", value: 25, min: 0, max: 0 }), "25% off a pickup order");
  const small = pickupTotals(DATA, live, [{ id: "caesar-salad", qty: 1 }], tip, { type: "dollars", value: 5, min: 30 });
  assert.equal(small.discount, 0);
  assert.ok(small.promoShort > 0, "says how much more to add");
});

test("a first order queues the thank-you offer; a day later it goes out with a personal code, good for 14 days", async () => {
  const [c, body] = await call("POST", "/pickup", order());
  assert.equal(c, 200, JSON.stringify(body));
  assert.deepEqual(body.thanks, { amount: 5, min: 30, days: 14, hours: 24 });
  const [, st] = await call("GET", "/status");
  assert.equal(st.thanks, undefined, "the website doesn't advertise it");
  assert.equal(sent.length, 2, "only the two order emails right away");

  at("2026-12-02T22:00:00Z"); // 23 hours later: not yet
  await cron();
  assert.equal(sent.length, 2);

  at("2026-12-02T23:05:00Z"); // a day later, Wednesday 3:05 PM
  await cron();
  assert.equal(sent.length, 3);
  const m = sent[2];
  assert.equal(m.to[0], "maria@example.com");
  assert.equal(m.from, "Perfetto <specials@example.com>");
  assert.match(m.subject, /^TEST: Thanks, Maria! Here's \$5 off your next pickup order$/);
  assert.match(m.text, /\$5 off a pickup order of \$30 or more/);
  assert.match(m.text, /Good through Wednesday, December 16/);
  assert.match(m.headers["List-Unsubscribe"], /^<https:\/\/perfettotehachapi\.com\/api\/list\/unsubscribe\?c=\d+&t=[\w-]+>$/);
  assert.equal(m.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.match(m.html, /Join our email list/, "not on the list: invited to join");
  const code = codeIn(m);
  assert.ok(code, "a personal code");
  assert.match(m.html, new RegExp(`/pickup\\?code=${code}`));

  await cron();
  assert.equal(sent.length, 3, "sent once");
});

test("a returning customer (same phone, new email) doesn't get another thank-you", async () => {
  await call("POST", "/pickup", order());
  const [, second] = await call("POST", "/pickup", order({ email: "other@example.com", pickupTime: "17:30" }));
  assert.equal(second.thanks, null);
  const [, third] = await call("POST", "/pickup", order({ phone: "661 555 0199", email: "maria@example.com", pickupTime: "17:45" }));
  assert.equal(third.thanks, null, "same email, new phone");
});

test("the code works once, only with its email address, and a cancelled order gives it back", async () => {
  await call("POST", "/pickup", order());
  at("2026-12-02T23:05:00Z");
  await cron();
  const code = codeIn(sent.at(-1));

  at("2026-12-03T23:00:00Z"); // Thursday
  const [wrong, w] = await call("POST", "/pickup/promo", { code, email: "someone@else.com", items: order().items });
  assert.equal(wrong, 400);
  assert.match(w.error, /only with the email address it was sent to/);
  const [, small] = await call("POST", "/pickup/promo", { code: code.toLowerCase(), email: "maria@example.com", items: [{ id: "caesar-salad", qty: 1 }] });
  assert.ok(small.short > 0 && small.discount === 0);
  const [okc, ok] = await call("POST", "/pickup/promo", { code, email: "maria@example.com", items: order().items, tip: { kind: "percent", value: 18 } });
  assert.equal(okc, 200);
  assert.equal(ok.discount, 5);
  assert.equal(ok.promo.expiresText, "Wednesday, December 16");

  const [tooSmall, ts] = await call("POST", "/pickup", order({ promo: code, items: [{ id: "caesar-salad", qty: 1 }] }));
  assert.equal(tooSmall, 400);
  assert.match(ts.error, /orders of \$30 or more/);

  const [placed, p] = await call("POST", "/pickup", order({ promo: code }));
  assert.equal(placed, 200, JSON.stringify(p));
  assert.equal(p.discount, 5);
  assert.equal(p.total, 77.91);
  assert.equal(p.promoCode, code);
  assert.ok(p.ticket.some((l) => l.startsWith("Promo " + code) && l.endsWith("-$5")));
  assert.match(sent.at(-1).html, /Promo code PF-/, "the confirmation shows the discount");

  const [again, a] = await call("POST", "/pickup", order({ promo: code, pickupTime: "18:00" }));
  assert.equal(again, 400);
  assert.match(a.error, /already been used/);

  // The owners cancel the order: the code works again
  const owner = await login();
  const [, st] = await call("GET", "/kitchen/state", null, owner);
  const used = st.orders.find((o) => o.promo_code);
  assert.equal(used.discount, 5);
  await act(owner, { action: "order.status", id: used.id, status: "cancelled" });
  const [back] = await call("POST", "/pickup/promo", { code, email: "maria@example.com", items: order().items });
  assert.equal(back, 200);

  // ...and it expires after its last day
  at("2026-12-18T00:30:00Z"); // Thursday Dec 17, 4:30 PM
  const [late, l] = await call("POST", "/pickup/promo", { code, email: "maria@example.com", items: order().items });
  assert.equal(late, 400);
  assert.match(l.error, /expired on Wednesday, December 16/);
});

test("the kitchen view never sees discounts or codes", async () => {
  await call("POST", "/pickup", order());
  const staff = await login("246810");
  const [, st] = await call("GET", "/kitchen/state", null, staff);
  assert.equal(st.orders[0].discount, undefined);
  assert.equal(st.orders[0].promo_code, undefined);
  for (const path of ["/kitchen/promos", "/kitchen/customers", "/kitchen/customer?id=1"]) {
    const [c] = await call("GET", path, null, staff);
    assert.equal(c, 403, path);
  }
  const [c] = await act(staff, { action: "campaign.send", subject: "Hi", message: "Hello", audience: "all" });
  assert.equal(c, 403);
});

test("one-click unsubscribe works without a website, and stops the queued offer", async () => {
  await call("POST", "/pickup", order());
  at("2026-12-02T23:05:00Z");
  await cron();
  const link = /<([^>]+)>/.exec(sent.at(-1).headers["List-Unsubscribe"])[1];
  const path = new URL(link).pathname.replace(/^\/api/, "") + new URL(link).search;

  const [bad] = await call("POST", path.replace(/t=[\w-]+/, "t=nope"), null, null, { origin: "", raw: "List-Unsubscribe=One-Click" });
  assert.equal(bad, 400);
  const [okc, ok] = await call("POST", path, null, null, { origin: "", raw: "List-Unsubscribe=One-Click" });
  assert.equal(okc, 200);
  assert.equal(ok.ok, true);

  // Another first order from someone else, cancelled before the offer goes out
  at("2026-12-03T23:00:00Z");
  await call("POST", "/pickup", order({ name: "Tom Baker", email: "tom@example.com", phone: "6615550111" }));
  const owner = await login();
  const [, st] = await call("GET", "/kitchen/state", null, owner);
  await act(owner, { action: "order.status", id: st.orders[0].id, status: "cancelled" });
  // Maria orders again after unsubscribing: no offer
  const [, again] = await call("POST", "/pickup", order({ pickupTime: "17:30" }));
  assert.equal(again.thanks, null);
  const before = sent.length;
  at("2026-12-05T00:00:00Z");
  await cron();
  assert.equal(sent.length, before, "nothing for a cancelled order or an unsubscribed customer");
  const [, people] = await call("GET", "/kitchen/customers", null, owner);
  assert.equal(people.customers.find((c) => c.email === "maria@example.com").list, "unsubscribed");
});

test("joining the list takes a confirmed email; the checkout box puts a customer on it", async () => {
  const [c1] = await call("POST", "/list/join", { email: "Ann@Example.com", name: "Ann" });
  assert.equal(c1, 200);
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /Confirm your email/);
  const link = new URL(/https:\/\/\S+\/email\?a=confirm[^\s"]+/.exec(sent[0].text)[0]);
  const c = link.searchParams.get("c"), t = link.searchParams.get("t");

  const [badc] = await call("POST", "/list/confirm", { c, t: t.slice(0, -1) + (t.endsWith("x") ? "y" : "x") }); // one character off
  assert.equal(badc, 400);
  const [okc, ok] = await call("POST", "/list/confirm", { c, t });
  assert.equal(okc, 200);
  assert.equal(ok.name, "Ann");
  assert.equal(sent.length, 2, "and the welcome code");
  await call("POST", "/list/join", { email: "ann@example.com" });
  assert.equal(sent.length, 2, "already on the list: no more emails");

  await call("POST", "/pickup", order({ specials: true }));
  const owner = await login();
  const [, people] = await call("GET", "/kitchen/customers", null, owner);
  assert.equal(people.counts.subscribed, 2);
  assert.equal(people.counts.customers, 1);
  const maria = people.customers.find((p) => p.email === "maria@example.com");
  assert.equal(maria.orders, 1);
  assert.equal(maria.spent, 83.33);
});

/** Joins the list with the form and taps the link in the email: [status, body] of the confirm */
async function joinAndConfirm(email, name = "") {
  const [, joined] = await call("POST", "/list/join", { email, name });
  const link = new URL(/https:\/\/\S+\/email\?a=confirm[^\s"]+/.exec(sent.findLast((m) => m.to[0] === email.toLowerCase()).text)[0]);
  const [code, body] = await call("POST", "/list/confirm", { c: link.searchParams.get("c"), t: link.searchParams.get("t") });
  return { joined, code, body, link };
}

test("confirming the email list sends a welcome code for a first online order: $5 off $30 or more, good for 30 days", async () => {
  const [, st] = await call("GET", "/status");
  assert.deepEqual(st.welcome, { amount: 5, min: 30, days: 30 }, "the website can say so");
  const { joined, code: cc, body: ok, link } = await joinAndConfirm("Ann@Example.com", "Ann");
  assert.deepEqual(joined.welcome, { amount: 5, min: 30, days: 30 });
  assert.equal(cc, 200);
  assert.match(ok.welcome.code, /^PF-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(ok.welcome.text, "$5 off a pickup order of $30 or more");
  assert.equal(ok.welcome.expiresText, "Thursday, December 31");

  assert.equal(sent.length, 2, "the link to confirm, then the welcome code right away");
  const m = sent[1];
  assert.equal(m.to[0], "ann@example.com");
  assert.equal(m.from, "Perfetto <specials@example.com>");
  assert.equal(m.subject, "Welcome to Perfetto, Ann! Here's $5 off your first order");
  assert.equal(codeIn(m), ok.welcome.code, "the same code as on the page");
  assert.match(m.text, /\$5 off a pickup order of \$30 or more\.\nGood through Thursday, December 31/);
  assert.match(m.text, /works on your first online pickup order, placed with this email address \(ann@example\.com\)/);
  assert.match(m.html, new RegExp(`/pickup\\?code=${ok.welcome.code}`));
  assert.match(m.headers["List-Unsubscribe"], /^<https:\/\/perfettotehachapi\.com\/api\/list\/unsubscribe\?c=\d+&t=[\w-]+>$/);

  // Tapping the link again: the same code, no second email
  const [, again] = await call("POST", "/list/confirm", { c: link.searchParams.get("c"), t: link.searchParams.get("t") });
  assert.equal(again.welcome.code, ok.welcome.code);
  assert.equal(sent.length, 2);

  // It works on Ann's first order, once
  const code = ok.welcome.code;
  const ann = { name: "Ann Smith", email: "ann@example.com", phone: "(661) 555-0123" };
  const [small, sm] = await call("POST", "/pickup", order({ ...ann, promo: code, items: [{ id: "caesar-salad", qty: 1 }] }));
  assert.equal(small, 400);
  assert.match(sm.error, /orders of \$30 or more/);
  const [placed, p] = await call("POST", "/pickup", order({ ...ann, promo: code }));
  assert.equal(placed, 200, JSON.stringify(p));
  assert.equal(p.discount, 5);

  // The owners see it was used, and on which order
  const owner = await login();
  await act(owner, { action: "code.gift", email: "bob@example.com", offer: { type: "dollars", value: 10, min: 0, validDays: 30 } });
  const [, made] = await act(owner, { action: "code.gift", email: "cy@example.com", offer: { type: "dollars", value: 10, min: 0, validDays: 30 } });
  await act(owner, { action: "code.void", code: /PF-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(made.done)[0] });
  const promos = async (q = "") => (await call("GET", "/kitchen/promos" + q, null, owner))[1];
  const all = await promos();
  assert.deepEqual(all.welcome, { on: true, amount: 5, min: 30, days: 30 });
  assert.equal(all.welcomes.sent, 1);
  assert.equal(all.welcomes.used, 1);
  assert.equal(all.welcomes.revenue, p.total);
  assert.deepEqual(all.codeCounts, { all: 3, unused: 1, used: 1, expired: 1 });
  assert.deepEqual(all.codeFilter, { status: "all", from: "all" });
  const used = await promos("?status=used");
  assert.deepEqual(used.codes.map((c) => c.code), [code]);
  const u = used.codes[0];
  assert.equal(u.kind, "welcome");
  assert.equal(u.order, p.number);
  assert.equal(u.orderTotal, p.total);
  assert.equal(u.discount, 5);
  assert.equal(u.orderDate, "2026-12-01");
  assert.deepEqual((await promos("?status=unused")).codes.map((c) => c.email), ["bob@example.com"]);
  assert.deepEqual((await promos("?status=expired")).codes.map((c) => c.email), ["cy@example.com"], "cancelled counts as no longer good");
  const welcome = await promos("?from=welcome");
  assert.deepEqual(welcome.codes.map((c) => c.code), [code]);
  assert.deepEqual(welcome.codeCounts, { all: 1, unused: 0, used: 1, expired: 0 });
  assert.equal((await promos("?from=gift&status=used")).codes.length, 0);
  assert.equal((await promos("?q=bob&status=unused")).codes.length, 1);
  assert.equal((await promos("?q=" + encodeURIComponent("the.reyes.family.of.bear.valley.springs@some-long-mail-name.example.com"))).codes.length, 0, "a long address is looked for too");
  assert.equal((await promos("?q=" + encodeURIComponent("é"))).codes.length, 0);
  const [, cust] = await call("GET", "/kitchen/customers?q=ann", null, owner);
  const [, one] = await call("GET", `/kitchen/customer?id=${cust.customers[0].id}`, null, owner);
  assert.equal(one.codes[0].orderTotal, p.total, "and in the customer's own codes");
});

test("no welcome code after an online order: it's for a first order, one per email address", async () => {
  // Maria ordered before she joined: no welcome code, just the link to confirm
  await call("POST", "/pickup", order());
  sent = [];
  const maria = await joinAndConfirm("maria@example.com");
  assert.equal(maria.body.welcome, null);
  assert.equal(sent.length, 1);

  // Tom got one, then ordered without it: it doesn't work after that
  const tom = await joinAndConfirm("tom@example.com", "Tom");
  const code = tom.body.welcome.code;
  const t = { name: "Tom", email: "tom@example.com", phone: "6615550111", pickupTime: "17:30" };
  const [, first] = await call("POST", "/pickup", order(t));
  const [late, l] = await call("POST", "/pickup/promo", { code, email: "tom@example.com", items: order().items });
  assert.equal(late, 400);
  assert.match(l.error, /for a first online order/);
  const [refused, r] = await call("POST", "/pickup", order({ ...t, promo: code, pickupTime: "18:00" }));
  assert.equal(refused, 400);
  assert.match(r.error, /for a first online order/);
  // ...unless that order was cancelled
  const owner = await login();
  await act(owner, { action: "order.status", id: first.number.replace("P-", "") - 1000, status: "cancelled" });
  const [back] = await call("POST", "/pickup/promo", { code, email: "tom@example.com", items: order().items });
  assert.equal(back, 200);

  // Unsubscribing and joining again doesn't make a second one
  await act(owner, { action: "contact.unsubscribe", id: Number(tom.link.searchParams.get("c")) });
  at("2026-12-01T23:15:00Z"); // a new link to confirm goes out after 10 minutes
  const again = await joinAndConfirm("tom@example.com");
  assert.equal(again.body.welcome.code, code, "the same code");
  const [, promos] = await call("GET", "/kitchen/promos?from=welcome", null, owner);
  assert.equal(promos.codes.length, 1);
});

test("joining the list two or three times: one welcome code, ever; a new email address with the same phone gets no first-order discount", async () => {
  const first = await joinAndConfirm("lee@example.com", "Lee");
  const code = first.body.welcome.code;
  // Joining again, now and later, and tapping a new link: no second code, no second welcome email
  for (const t of ["2026-12-01T23:05:00Z", "2026-12-01T23:20:00Z", "2026-12-01T23:50:00Z"]) {
    at(t);
    const [ok, j] = await call("POST", "/list/join", { email: "LEE@example.com", name: "Lee" });
    assert.equal(ok, 200);
    assert.ok(j.ok);
  }
  assert.equal(sent.filter((m) => /Welcome to Perfetto/.test(m.subject)).length, 1, "one welcome email");
  assert.equal(sent.filter((m) => /Confirm your email/.test(m.subject)).length, 1, "already on the list: no new link either");
  const owner = await login();
  const [, promos] = await call("GET", "/kitchen/promos?from=welcome", null, owner);
  assert.deepEqual(promos.codes.map((c) => c.code), [code]);

  // Lee orders with that code, then joins with another email address: a code comes, but it
  // won't work for Lee's phone number (the welcome code is for a first order)
  const lee = { name: "Lee", email: "lee@example.com", phone: "(661) 555-0177" };
  const [placed, pl] = await call("POST", "/pickup", order({ ...lee, promo: code }));
  assert.equal(placed, 200, JSON.stringify(pl));
  const other = await joinAndConfirm("lee.two@example.com", "Lee");
  const code2 = other.body.welcome.code;
  const lee2 = { ...lee, email: "lee.two@example.com", phone: "661-555-0177", pickupTime: "18:00" };
  const [no, n] = await call("POST", "/pickup/promo", { code: code2, email: lee2.email, phone: lee2.phone, items: order().items });
  assert.equal(no, 400);
  assert.match(n.error, /for a first online order, and you've ordered with us before/);
  const [refused, r] = await call("POST", "/pickup", order({ ...lee2, promo: code2 }));
  assert.equal(refused, 400);
  assert.match(r.error, /for a first online order/);
  const [fresh, fr] = await call("POST", "/pickup/promo", { code: code2, email: lee2.email, phone: "(661) 555-0999", items: order().items });
  assert.equal(fresh, 200, JSON.stringify(fr) +  "someone new with that email address could still use it");
});

test("the owners change the welcome code or turn it off; one that didn't send goes out later", async () => {
  const owner = await login();
  const [bad, b] = await act(owner, { action: "welcome.set", on: true, amount: 0, min: 30, days: 30 });
  assert.equal(bad, 400);
  assert.match(b.error, /welcome discount is \$1 to \$50/);
  const [setc, set] = await act(owner, { action: "welcome.set", on: true, amount: 10, min: 40, days: 14 });
  assert.equal(setc, 200, JSON.stringify(set));
  assert.match(set.done, /\$10 off a pickup order of \$40 or more on a first online order, good for 14 days/);
  assert.deepEqual((await call("GET", "/status"))[1].welcome, { amount: 10, min: 40, days: 14 });

  // The email service is down for a moment: the page still shows the code, and the email waits for the schedule
  await call("POST", "/list/join", { email: "ann@example.com", name: "Ann" });
  const link = new URL(/https:\/\/\S+\/email\?a=confirm[^\s"]+/.exec(sent[0].text)[0]);
  failNext = 1;
  const [, ok] = await call("POST", "/list/confirm", { c: link.searchParams.get("c"), t: link.searchParams.get("t") });
  assert.equal(ok.welcome.text, "$10 off a pickup order of $40 or more");
  assert.equal(ok.welcome.expiresText, "Tuesday, December 15");
  assert.equal(sent.length, 1);
  await cron();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].subject, "Welcome to Perfetto, Ann! Here's $10 off your first order");
  assert.equal(codeIn(sent[1]), ok.welcome.code);
  await cron();
  assert.equal(sent.length, 2, "sent once");

  // Turned off: the website stops offering it, and nobody new gets one
  await act(owner, { action: "welcome.set", on: false, amount: 10, min: 40, days: 14 });
  assert.equal((await call("GET", "/status"))[1].welcome, null);
  const sam = await joinAndConfirm("sam@example.com");
  assert.equal(sam.joined.welcome, null);
  assert.equal(sam.body.welcome, null);
  const [, promos] = await call("GET", "/kitchen/promos", null, owner);
  assert.equal(promos.welcome.on, false);
  assert.equal(promos.welcomes.sent, 1);
});

test("a promo email goes out the next closed day, each person with their own code", async () => {
  await call("POST", "/list/join", { email: "ann@example.com", name: "Ann" });
  const link = new URL(/https:\/\/\S+\/email\?a=confirm[^\s"]+/.exec(sent[0].text)[0]);
  await call("POST", "/list/confirm", { c: link.searchParams.get("c"), t: link.searchParams.get("t") });
  await call("POST", "/pickup", order({ specials: true }));
  await call("POST", "/pickup", order({ name: "Tom", email: "tom@example.com", phone: "6615550111", pickupTime: "17:30" })); // not on the list
  sent = [];

  const owner = await login();
  const [, p0] = await call("GET", "/kitchen/promos", null, owner);
  assert.equal(p0.audiences.all.count, 2);
  assert.equal(p0.audiences.customers.count, 1);
  assert.equal(p0.audiences.never.count, 1);
  assert.equal(p0.nextClosed.text, "Sunday, December 6, 10 AM");

  const offer = { type: "dollars", value: 5, min: 25, validDays: 10, days: [2, 3] };
  const [tc, tst] = await act(owner, { action: "campaign.test", subject: "Soup's on", message: "Our minestrone is back.\n\nSee you soon!", offer });
  assert.equal(tc, 200, JSON.stringify(tst));
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["owners@example.com"]);
  assert.match(sent[0].subject, /^TEST: Soup's on$/);
  assert.match(sent[0].text, /PF-TEST-0000/);

  const [sc, s] = await act(owner, { action: "campaign.send", subject: "Soup's on", message: "Our minestrone is back.\n\nSee you soon!", audience: "all", offer });
  assert.equal(sc, 200, JSON.stringify(s));
  assert.match(s.done, /Scheduled "Soup's on" for Sunday, December 6 at 10 AM, to 2 people, each with their own code/);
  await cron();
  assert.equal(sent.length, 1, "not before Sunday");

  at("2026-12-06T18:00:00Z"); // Sunday 10 AM
  await cron();
  const out = sent.slice(1).filter((m) => m.subject === "Soup's on"); // the thank-you offers from Tuesday's orders go too
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((m) => m.to[0]).sort(), ["ann@example.com", "maria@example.com"]);
  const codes = out.map(codeIn);
  assert.notEqual(codes[0], codes[1], "a code per person");
  assert.match(out[0].text, /or more, on Tuesdays and Wednesdays\./);
  assert.match(out[0].html, /Good on Tuesdays and Wednesdays/);
  assert.match(out[0].text, /Good through Wednesday, December 16/);
  assert.match(out[0].html, /Our minestrone is back\.<\/p><p[^>]*>See you soon!/);

  // Ann's code doesn't work for Maria, and only on Tuesdays and Wednesdays
  const anns = codes[out.findIndex((m) => m.to[0] === "ann@example.com")];
  const [x, xb] = await call("POST", "/pickup/promo", { code: anns, email: "maria@example.com", items: order().items });
  assert.equal(x, 400, JSON.stringify(xb));
  at("2026-12-10T23:00:00Z"); // Thursday
  const [y, yb] = await call("POST", "/pickup/promo", { code: anns, email: "ann@example.com", items: order().items });
  assert.equal(y, 400);
  assert.match(yb.error, /Tuesdays and Wednesdays/);

  const [, p1] = await call("GET", "/kitchen/promos", null, owner);
  const camp = p1.campaigns[0];
  assert.equal(camp.status, "sent");
  assert.equal(camp.sent, 2);
  assert.equal(p1.codes.filter((c) => c.kind === "email").length, 2);
});

test("'right now' sends at once; a stopped email sends no more", async () => {
  await call("POST", "/pickup", order({ specials: true }));
  sent = [];
  const owner = await login();
  const [, s] = await act(owner, { action: "campaign.send", subject: "Tonight", message: "Fresh gnocchi.", audience: "all", when: "now" });
  assert.match(s.done, /^Sent "Tonight" to 1 person$/);
  assert.equal(sent.length, 1);
  assert.equal(codeIn(sent[0]), undefined, "no offer, no code");

  await call("POST", "/pickup", order({ name: "Tom", email: "tom@example.com", phone: "6615550111", pickupTime: "17:30", specials: true }));
  const [, s2] = await act(owner, { action: "campaign.send", subject: "Sunday", message: "Hi", audience: "all" });
  assert.match(s2.done, /Scheduled/);
  const [, p] = await call("GET", "/kitchen/promos", null, owner);
  const [stc, st] = await act(owner, { action: "campaign.stop", id: p.campaigns[0].id });
  assert.equal(stc, 200, JSON.stringify(st));
  assert.match(st.done, /Stopped "Sunday" \(2 not sent\)/);
  at("2026-12-06T18:00:00Z");
  const before = sent.length;
  await cron();
  assert.ok(!sent.slice(before).some((m) => m.subject === "Sunday"), "nothing from the stopped email");
});

test("the owners can make a code for one customer, cancel codes (not extend them), and change the offer", async () => {
  await call("POST", "/pickup", order());
  const owner = await login();
  const [, people] = await call("GET", "/kitchen/customers", null, owner);
  const maria = people.customers[0];
  sent = [];
  const [gc, g] = await act(owner, { action: "code.gift", contactId: maria.id, offer: { type: "dollars", value: 10, min: 0, validDays: 30 }, note: "Sorry about the wait on Friday.", send: true });
  assert.equal(gc, 200, JSON.stringify(g));
  assert.match(g.done, /Made promo code PF-\w{4}-\w{4} for Maria Lopez: \$10 off a pickup order, good through Thursday, December 31 \(emailed\)/);
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /^Maria, here's \$10 off your next pickup order$/);
  assert.match(sent[0].text, /Sorry about the wait on Friday\./);
  const code = codeIn(sent[0]);

  // A code ends on its date: there's no way to give it more time
  const [xc, ex] = await act(owner, { action: "code.extend", code, days: 7 });
  assert.equal(xc, 400);
  assert.match(ex.error, /Unknown change/);
  const [, v] = await act(owner, { action: "code.void", code });
  assert.match(v.done, /Cancelled promo code/);
  const [vc, vb] = await call("POST", "/pickup/promo", { code, email: "maria@example.com", items: order().items });
  assert.equal(vc, 400);
  assert.match(vb.error, /cancelled/);

  // 25% off, at most $10: on a $66 order that's $10, not $16.50, at the checkout box and on the order
  const [pc, p] = await act(owner, { action: "code.gift", contactId: maria.id, offer: { type: "percent", value: 25, min: 0, max: 10, validDays: 30 }, send: false });
  assert.equal(pc, 200, JSON.stringify(p));
  assert.match(p.done, /: 25% off a pickup order \(up to \$10 off\), good through/);
  const pct = /PF-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(p.done)[0];
  const [cc, checked] = await call("POST", "/pickup/promo", { code: pct, email: "maria@example.com", items: order().items });
  assert.equal(cc, 200, JSON.stringify(checked));
  assert.equal(checked.discount, 10);
  assert.equal(checked.promo.max, 10);
  assert.equal(checked.promo.text, "25% off a pickup order (up to $10 off)");
  const [oc, placed] = await call("POST", "/pickup", order({ promo: pct, pickupTime: "17:45" }));
  assert.equal(oc, 200, JSON.stringify(placed));
  assert.equal(placed.discount, 10);
  const [, mine] = await call("GET", `/kitchen/customer?id=${maria.id}`, null, owner);
  assert.equal(mine.codes.find((x) => x.code === pct).max, 10);
  // The most off is $1 to $500, or none
  const [badMax, badMaxBody] = await act(owner, { action: "code.gift", contactId: maria.id, offer: { type: "percent", value: 25, min: 0, max: 0.5, validDays: 30 } });
  assert.equal(badMax, 400);
  assert.match(badMaxBody.error, /most off is \$1 to \$500/);

  const [bad] = await act(owner, { action: "offer.set", on: true, amount: 0, min: 30, days: 14, hours: 24 });
  assert.equal(bad, 400);
  const [, off] = await act(owner, { action: "offer.set", on: false, amount: 5, min: 30, days: 14, hours: 24 });
  assert.match(off.done, /Turned off the thank-you offer/);
  const [, next] = await call("POST", "/pickup", order({ name: "Tom", email: "tom@example.com", phone: "6615550111", pickupTime: "17:30" }));
  assert.equal(next.thanks, null);
});

test("the owners can make a code for any email they type in; 'Not ordered yet' is the sign-ups with no order", async () => {
  await call("POST", "/pickup", order()); // Maria orders (not on the list)
  const [jc] = await call("POST", "/list/join", { email: "sam@example.com", name: "Sam" }); // Sam signs up, hasn't ordered
  assert.equal(jc, 200);
  const owner = await login();
  sent = [];

  // Someone who called: not a customer yet
  const [gc, g] = await act(owner, { action: "code.gift", email: " Pat@Example.com ", name: "Pat Kim", offer: { type: "dollars", value: 15, min: 0, validDays: 30 }, note: "Sorry about Friday.", send: true });
  assert.equal(gc, 200, JSON.stringify(g));
  assert.match(g.done, /Made promo code PF-\w{4}-\w{4} for Pat Kim: \$15 off a pickup order, good through .* \(emailed\)/);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["pat@example.com"]);
  const code = codeIn(sent[0]);
  const [okc, ok] = await call("POST", "/pickup/promo", { code, email: "pat@example.com", items: order().items });
  assert.equal(okc, 200, JSON.stringify(ok));
  assert.equal(ok.discount, 15);

  const [, all] = await call("GET", "/kitchen/customers", null, owner);
  const pat = all.customers.find((c) => c.email === "pat@example.com");
  assert.equal(pat.name, "Pat Kim");
  assert.equal(pat.list, "none", "not put on the email list");
  assert.equal(pat.source, "owners");

  // Someone already here keeps their record (and name); someone who unsubscribed isn't emailed
  const maria = all.customers.find((c) => c.email === "maria@example.com");
  await act(owner, { action: "contact.unsubscribe", id: maria.id });
  sent = [];
  const [, m] = await act(owner, { action: "code.gift", email: "maria@example.com", name: "Someone Else", offer: { type: "dollars", value: 5, min: 0, validDays: 30 }, send: true });
  assert.match(m.done, /for Maria Lopez: .*\(not emailed, they unsubscribed: read it to them\)/);
  assert.equal(sent.length, 0);
  const [, again] = await call("GET", "/kitchen/customers", null, owner);
  assert.equal(again.customers.length, all.customers.length, "no second record for Maria");

  const [bc, bad] = await act(owner, { action: "code.gift", email: "not-an-email", offer: { type: "dollars", value: 5, min: 0, validDays: 30 } });
  assert.equal(bc, 400);
  assert.match(bad.error, /Type their email address/);

  const [, none] = await call("GET", "/kitchen/customers?filter=notordered", null, owner);
  assert.deepEqual(none.customers.map((c) => c.email), ["sam@example.com"]);
  assert.equal(none.counts.notOrdered, 1);
});

test("on a plan with a daily limit, promo emails wait out the dinner rush and leave room for orders", async () => {
  env.EMAILS_PER_DAY = "100";
  at("2026-12-02T02:00:00Z"); // Tuesday 6 PM: ordering is open
  let b = await emailBudget(env, new Date(env.TEST_NOW));
  assert.equal(b.hold, "dinner");
  at("2026-12-01T20:00:00Z"); // Tuesday noon
  b = await emailBudget(env, new Date(env.TEST_NOW));
  assert.equal(b.left, 85, "100 less the 15 kept for orders");

  // A queued thank-you due during dinner waits until after it
  await call("POST", "/pickup", order());
  sent = [];
  at("2026-12-03T00:00:00Z"); // Wednesday 4 PM, just inside the half hour before opening
  await cron();
  assert.equal(sent.length, 0);
  at("2026-12-03T04:35:00Z"); // 8:35 PM, after closing
  await cron();
  assert.equal(sent.length, 1);

  // Over the limit (the email service says so): it waits for the next run
  env.EMAILS_PER_DAY = "0";
  await call("POST", "/list/join", { email: "ann@example.com" });
  const link = new URL(/https:\/\/\S+\/email\?a=confirm[^\s"]+/.exec(sent.at(-1).text)[0]);
  await call("POST", "/list/confirm", { c: link.searchParams.get("c"), t: link.searchParams.get("t") });
  const owner = await login();
  failNext = 1;
  const [, s] = await act(owner, { action: "campaign.send", subject: "Hi", message: "Hello", audience: "all", when: "now" });
  assert.match(s.done, /0 sent so far/);
  const before = sent.length;
  await cron();
  assert.equal(sent.length, before + 1, "sent on the next run");
});

test("the sandbox sends right now, even during dinner service: it has no schedule to send later", async () => {
  Object.assign(env, { EMAILS_PER_DAY: "20", PICKUP_MODE: "test", TEST_NOW: "2026-12-02T02:00:00Z" }); // Tuesday 6 PM
  const budget = () => emailBudget(env, new Date(env.TEST_NOW));
  assert.equal((await budget()).hold, "dinner");
  env.PICKUP_ANY_TIME = "on";
  assert.equal((await budget()).left, 20);
  env.PICKUP_MODE = "live";
  assert.equal((await budget()).hold, "dinner", "never on the real site");
});
