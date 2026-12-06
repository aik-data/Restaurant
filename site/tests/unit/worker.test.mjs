/*
 * The email Worker (worker/src/index.js): who may send, what's checked, how
 * orders are priced on the server, and what the emails say. The real email
 * service is swapped for a fake that records messages.
 * Run with: npm run test:unit
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { PERFETTO as DATA } from "../../src/lib/menu-data.js";

// These tests are for the full price menu (packages, an estimate and a PDF quote), so catering prices
// are switched on here; catering-request.test.mjs covers the simple request while they're off.
DATA.cateringPrices = true;

let sent = [];
let failFor = null; // "restaurant" | "customer" | null
globalThis.fetch = async (url, opts) => {
  const body = JSON.parse(opts.body);
  const isCustomer = body.to[0] !== "owners@example.com";
  if ((failFor === "restaurant" && !isCustomer) || (failFor === "customer" && isCustomer)) return new Response('{"message":"nope"}', { status: 500 });
  sent.push({ url, auth: opts.headers.Authorization, ...body });
  return new Response('{"id":"x"}', { status: 200 });
};

const env = {
  RESEND_API_KEY: "re_test",
  CATERING_TO_EMAIL: "owners@example.com",
  CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
  ALLOWED_ORIGINS: "https://perfettotehachapi.com, http://localhost:8788",
};
const ORIGIN = "https://perfettotehachapi.com";
const future = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
const post = (body, origin = ORIGIN, e = env) =>
  worker.fetch(new Request("https://w.example/", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) }), e);
const json = async (r) => [r.status, await r.json()];

beforeEach(() => {
  sent = [];
  failFor = null;
});

const good = {
  eventType: "Office lunch / meeting", date: future, time: "11:30", guests: "25", packageId: "dinner",
  picks: { pasta: ["Bolognese Lasagna"], entree: ["Chicken Marsala"], salad: ["Caesar Salad"] },
  trays: [], extras: [{ id: "x-cannoli", qty: "2" }], fulfillment: "delivery", address: "123 Tehachapi Blvd",
  chafers: true, name: "Maria <script>alert(1)</script> Lopez", phone: "(661) 555-0100", email: "maria@example.com",
  notes: "3 vegetarians & 1 nut allergy", website: "",
};

test("only the website may send", async () => {
  let r = await worker.fetch(new Request("https://w.example/", { method: "OPTIONS", headers: { Origin: ORIGIN } }), env);
  assert.equal(r.status, 204);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  r = await worker.fetch(new Request("https://w.example/", { method: "OPTIONS", headers: { Origin: "https://evil.example" } }), env);
  assert.equal(r.status, 403);
  r = await post(good, "https://evil.example");
  assert.equal(r.status, 403);
  assert.equal(sent.length, 0);
  r = await worker.fetch(new Request("https://w.example/", { method: "GET", headers: { Origin: ORIGIN } }), env);
  assert.equal(r.status, 405);
});

test("a valid order emails the restaurant and the customer", async () => {
  const [status, body] = await json(await post(good));
  assert.equal(status, 200);
  assert.deepEqual(body, { ok: true, confirmationSent: true });
  assert.equal(sent.length, 2);
  const [owners, customer] = sent;
  assert.equal(owners.to[0], "owners@example.com");
  assert.equal(owners.reply_to, "maria@example.com");
  assert.equal(customer.to[0], "maria@example.com");
  assert.equal(customer.reply_to[0], "owners@example.com");
  assert.equal(owners.auth, "Bearer re_test");
  // 25 × $32 = 800; cannoli 2 × $36 = 72; chafers 2 per hot dish × 2 dishes × $10 = 40; delivery 25
  assert.ok(owners.text.includes("Estimated total: $937"));
  assert.ok(owners.html.includes("$937"));
  assert.ok(!owners.html.includes("<script>") && owners.html.includes("&lt;script&gt;"), "names are escaped");
  assert.match(owners.subject, /New catering request: Office lunch \/ meeting, \w{3}, \w{3} \d+, 25 guests/);
  assert.ok(owners.html.includes("at 11:30 AM"));
  assert.ok(owners.text.includes("Entrée: Chicken Marsala") && owners.text.includes("Pasta or lasagna: Bolognese Lasagna"));
});

test("both order emails carry the quote as a PDF", async () => {
  await post(good);
  const [owners, customer] = sent;
  const number = owners.subject.match(/\((Q-\d{8}-[A-Z2-9]{4})\)$/)?.[1];
  assert.ok(number, "the subject ends with the quote number");
  for (const m of [owners, customer]) {
    assert.equal(m.attachments.length, 1);
    assert.equal(m.attachments[0].filename, `Perfetto-quote-${number}.pdf`);
    const pdf = Buffer.from(m.attachments[0].content, "base64").toString("latin1");
    assert.ok(pdf.startsWith("%PDF-1.4") && pdf.trimEnd().endsWith("%%EOF"), "a whole PDF file");
    // every object starts where the cross-reference table says it does
    const xrefAt = Number(pdf.match(/startxref\n(\d+)/)[1]);
    assert.ok(pdf.startsWith("xref", xrefAt));
    const offsets = [...pdf.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map((x) => Number(x[1]));
    offsets.forEach((o, i) => assert.ok(pdf.startsWith(`${i + 1} 0 obj`, o), `object ${i + 1}`));
    assert.ok(pdf.includes("($937)"), "the total is printed");
    assert.ok(pdf.includes(`(${number})`), "the quote number is printed");
  }
  assert.ok(customer.html.includes(number) && customer.text.includes(number));
});

test("bad orders are refused with a reason", async () => {
  const cases = [
    [{ ...good, picks: { pasta: ["Bolognese Lasagna"], entree: [], salad: ["Caesar Salad"] } }, /choose 1 entrée/],
    [{ ...good, picks: { ...good.picks, entree: ["Lobster Thermidor"] } }, /./],
    [{ ...good, date: "2020-01-01" }, /future/],
    [{ ...good, email: "nope" }, /email/],
    [{ ...good, address: "" }, /address/],
    [{ ...good, packageId: "free-food" }, /./],
    [{ ...good, guests: "1e2" }, /guests/],
    [{ ...good, guests: 2.5 }, /guests/],
  ];
  for (const [order, reason] of cases) {
    const [status, body] = await json(await post(order));
    assert.equal(status, 400, JSON.stringify(order).slice(0, 80));
    assert.match(body.error, reason);
  }
  const r = await worker.fetch(new Request("https://w.example/", { method: "POST", headers: { Origin: ORIGIN }, body: "{not json" }), env);
  assert.equal(r.status, 400);
  assert.equal(sent.length, 0);
});

test("dates that don't exist are refused (Feb 30 isn't quietly turned into March 2)", async () => {
  const y = new Date().getFullYear() + 1;
  const [code, body] = await json(await post({ ...good, date: `${y}-02-30` }));
  assert.equal(code, 400);
  assert.match(body.error, /event date/);
  const [c2] = await json(await post({ kind: "event", eventType: "Birthday", date: `${y}-02-31`, guests: 20, name: "Lee", phone: "6615550102", email: "lee@example.com" }));
  assert.equal(c2, 400);
  assert.equal(sent.length, 0);
});

test("spam trap: pretends to succeed, sends nothing", async () => {
  const [status, body] = await json(await post({ ...good, website: "http://spam.example" }));
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(sent.length, 0);
});

test("with no inbox setting, orders go to the address in menu-data.js", async () => {
  const { CATERING_TO_EMAIL, ...rest } = env;
  const [status] = await json(await post(good, ORIGIN, rest));
  assert.equal(status, 200);
  assert.deepEqual(sent[0].to, ["eatperfetto@gmail.com"]);
  assert.deepEqual(sent[1].reply_to, ["eatperfetto@gmail.com"]);
});

test("missing settings and email failures", async () => {
  let r = await post(good, ORIGIN, { ALLOWED_ORIGINS: env.ALLOWED_ORIGINS });
  assert.equal(r.status, 500);
  assert.equal(sent.length, 0);
  failFor = "restaurant";
  r = await post(good);
  assert.equal(r.status, 502);
  failFor = "customer";
  const [status, body] = await json(await post(good));
  assert.equal(status, 200);
  assert.equal(body.confirmationSent, false);
  assert.equal(sent.length, 1);
});

const base = { eventType: "Office lunch / meeting", date: future, guests: "20", fulfillment: "pickup", name: "Sam Lee", phone: "661-555-0101", email: "sam@example.com", trays: [], extras: [] };

test("Classic Dinner with a second entrée", async () => {
  const order = { ...base, packageId: "dinner", picks: { pasta: ["Tuscan Pasta"], entree: ["Chicken Marsala"], salad: ["Spinach Salad"], entree2: ["Eggplant Parmesan"] }, upgrades: { entree2: true } };
  assert.equal((await post(order)).status, 200);
  assert.ok(sent[0].text.includes("Add a second entrée × 20 guests: $140"));
  assert.ok(sent[0].text.includes("Estimated total: $780"));
  assert.ok(sent[0].text.includes("Second entrée: Eggplant Parmesan"));
  let [status, body] = await json(await post({ ...order, picks: { ...order.picks, entree2: ["Chicken Marsala"] } }));
  assert.equal(status, 400);
  assert.match(body.error, /different/);
  [status, body] = await json(await post({ ...order, picks: { ...order.picks, entree2: [] } }));
  assert.equal(status, 400);
  sent = [];
  assert.equal((await post({ ...order, upgrades: { entree2: false } })).status, 200);
  assert.ok(sent[0].text.includes("Estimated total: $640"));
});

test("Office Lunch, boxed lunches and drinks are priced", async () => {
  await post({ ...base, packageId: "lunch", guests: "12", picks: { pasta: ["Tuscan Pasta"], salad: ["Caesar Salad"], entree2: ["Chicken Parmesan"] }, upgrades: { entree2: true } });
  assert.ok(sent[0].text.includes("Estimated total: $336")); // 12 × 21 + 12 × 7

  const boxed = { ...base, packageId: "boxed", guests: "10", boxes: { "Chicken Parmesan with Pasta": 6, "Veggie Lasagna": 4 } };
  sent = [];
  assert.equal((await post(boxed)).status, 200);
  assert.ok(sent[0].text.includes("Estimated total: $180"));
  assert.ok(sent[0].text.includes("Boxes: 6 Chicken Parmesan with Pasta, 4 Veggie Lasagna"));
  assert.match((await json(await post({ ...boxed, boxes: { "Veggie Lasagna": 4 } })))[1].error, /choose 10 boxes/);
  assert.match((await json(await post({ ...boxed, guests: "5", boxes: { "Veggie Lasagna": 5 } })))[1].error, /choose 8 boxes/);
  sent = [];
  await post({ ...boxed, chafers: true });
  assert.ok(!sent[0].text.includes("Chafing"), "no chafing dishes for boxed lunches");

  sent = [];
  assert.equal((await post({ ...base, extras: [{ id: "d-tea", qty: 2 }, { id: "d-soda", qty: 3 }], notes: "Coke and Sprite" })).status, 200);
  assert.ok(sent[0].text.includes("Fresh Cinnamon Iced Tea × 2 gal: $40"));
  assert.ok(sent[0].text.includes("Estimated total: $46"));
});

test("private event inquiries", async () => {
  const ev = { kind: "event", eventType: "Rehearsal dinner", guests: "35", date: future, altDate: "", timeOfDay: "Evening", style: "Family-style platters", budget: "$40 – $60", name: "Ana <b>Ruiz</b>", phone: "(661) 555-0199", email: "ana@example.com", notes: "Toast at 7pm", website: "" };
  const [status, body] = await json(await post(ev));
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].reply_to, "ana@example.com");
  assert.match(sent[0].subject, /New private event inquiry: Rehearsal dinner, \w{3}, \w{3} \d+, 35 guests/);
  assert.equal(sent[1].to[0], "ana@example.com");
  // From "Perfetto Events", not catering, on the catering sender's domain
  assert.equal(sent[0].from, "Perfetto Events <events@example.com>");
  assert.equal(sent[1].from, "Perfetto Events <events@example.com>");
  assert.match(sent[1].subject, /^Your event inquiry for \w+day, \w+ \d+$/);
  // A plain letter, not a newsletter design (Gmail's Promotions tab)
  assert.doesNotMatch(sent[1].html, /background:#7a1f1f|<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background/);
  assert.equal(sent[0].attachments, undefined, "event inquiries have no quote PDF");
  assert.ok(sent[0].html.includes("Family-style platters") && !sent[0].html.includes("<b>Ruiz"));
  assert.match((await json(await post({ ...ev, date: "2020-02-02" })))[1].error, /future/);
  assert.match((await json(await post({ ...ev, guests: "0" })))[1].error, /guests/);
  assert.equal((await post({ ...ev, guests: "1e2" })).status, 400);
  sent = [];
  await post({ ...ev, website: "spam" });
  assert.equal(sent.length, 0);
});
