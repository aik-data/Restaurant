/*
 * A guest's history (worker/src/guests.js): their online orders, reservations and catering,
 * the KPIs on their card in Promos > Customers, and the badge on each reservation. Against a
 * real (in-memory) database. "Now" is Tuesday, December 1, 2026, 3 PM in Tehachapi.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { guestPhone, guestSummary } from "../../../worker/src/guests.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });

globalThis.fetch = async () => new Response('{"id":"x"}', { status: 200 });

const ORIGIN = "https://perfettotehachapi.com";
let env;
beforeEach(() => {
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
    TEST_NOW: "2026-12-01T23:00:00Z", // Tuesday 3 PM in Tehachapi
  };
});

const call = async (method, path, body, token) => {
  const headers = { Origin: ORIGIN, "Content-Type": "application/json", "CF-Connecting-IP": "1.2.3.4" };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return [r.status, await r.json()];
};
const login = async (pin = "975310", name = "Mom") => (await call("POST", "/kitchen/login", { pin, name }))[1].token;
const order = (extra = {}) => ({
  items: [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }], // $66
  pickupTime: "17:15", name: "Maria Lopez", phone: "(661) 555-0100", email: "Maria@Example.com",
  notes: "", tip: { kind: "percent", value: 18 }, website: "", ...extra,
});
let nextToken = 0;
/** A reservation as it would be saved (past ones can't be booked now, so they go straight in) */
const reservation = (r) => env.DB.prepare(
  "INSERT INTO reservations (date, time, party, tables, minutes, name, phone, email, notes, status, source, token, created_at, created_by) VALUES (?1, ?2, ?3, 1, 90, ?4, ?5, ?6, '', ?7, ?8, ?9, ?10, '')"
).bind(r.date, r.time || "18:00", r.party || 2, r.name, r.phone || "", r.email || "", r.status || "booked", r.source || "online", "t" + nextToken++, r.created_at || "2026-10-01T00:00:00Z").run();

/* ---------- the numbers, from a history ---------- */

const line = (id, name, qty) => ({ id, name, qty });
const o = (id, date, time, total, items, extra = {}) => ({ id, pickup_date: date, pickup_time: time, total, discount: 0, promo_code: null, status: "picked_up", test: 0, items: JSON.stringify(items), ...extra });
const res = (id, date, status, party = 2, extra = {}) => ({ id, date, time: "18:00", party, status, source: "online", created_at: "2026-09-01T00:00:00Z", ...extra });

test("a guest's numbers: orders, how often, their usual, favorites (not drinks), visits, no-shows, codes", () => {
  const h = {
    orders: [
      o(1, "2026-11-06", "18:00", 50, [line("bolognese-lasagna", "Bolognese Lasagna", 2), line("mia-dolcea-moscato-d-asti", "Mia Dolcea Moscato d'Asti", 3)]),
      o(2, "2026-11-13", "18:30", 30, [line("bolognese-lasagna", "Bolognese Lasagna", 1), line("caesar-salad", "Caesar Salad", 1)], { promo_code: "PFAAAABBBB", discount: 5 }),
      o(3, "2026-11-20", "18:15", 40, [line("caesar-salad", "Caesar Salad", 1)]),
      o(4, "2026-11-25", "17:00", 99, [line("tiramisu", "Tiramisu", 9)], { status: "cancelled" }),
    ],
    reservations: [
      res(10, "2026-12-04", "booked", 4),
      res(11, "2026-11-10", "seated", 4),
      res(12, "2026-11-12", "noshow", 2),
      res(13, "2026-11-14", "cancelled", 6),
      res(14, "2026-11-15", "declined", 10),
    ],
    catering: [{ id: 1, kind: "catering", event_date: "2026-10-30", guests: 30, title: "Birthday", status: "paid", created_at: "2026-10-01T00:00:00Z", paid: 450 }],
  };
  const { stats, tags, timeline } = guestSummary(h, "2026-12-01", { place: 1, of: 20 });
  assert.deepEqual(stats.orders, { count: 3, cancelled: 1, spent: 120, average: 40, first: "2026-11-06", last: "2026-11-20", daysSince: 11, every: "About every 7 days" });
  assert.deepEqual(stats.usual, { day: "Friday", time: "6:15 PM" }, "3 Fridays; the middle time");
  assert.deepEqual(stats.favorites.map((f) => [f.name, f.qty]), [["Bolognese Lasagna", 3], ["Caesar Salad", 2]], "no wine, no cancelled tiramisu");
  assert.deepEqual(stats.reservations, {
    count: 4, seated: 1, upcoming: 1, noshows: 1, cancelled: 1, party: 3.3, lastVisit: "2026-11-10",
    next: { date: "2026-12-04", time: "6:00 PM", party: 4, number: "R-1010" },
  }, "a declined request doesn't count; the average party leaves out the cancelled one");
  assert.deepEqual(stats.codes, { used: 1, saved: 5 });
  assert.deepEqual(stats.catering, { count: 1, paid: 450 });
  assert.deepEqual(tags.map((t) => t.label), ["Regular", "Top 10% by spend", "1 no-show", "Catering"]);
  // Newest first; the cancelled order is there, marked
  assert.deepEqual(timeline.slice(0, 3).map((e) => [e.date, e.kind, e.number, e.detail]), [
    ["2026-12-04", "reservation", "R-1010", "booked"],
    ["2026-11-25", "order", "P-1004", ""],
    ["2026-11-20", "order", "P-1003", ""],
  ]);
  assert.equal(timeline[1].text, "Online pickup order (cancelled)");
  assert.equal(timeline.find((e) => e.number === "P-1002").detail, "code −$5.00");
  assert.equal(timeline.at(-1).text, "Catering request, 30 guests");
  assert.equal(timeline.at(-1).detail, "Birthday · paid");
});

test("tags: new, not back in 60 days, orders only with a code", () => {
  const fresh = guestSummary({ orders: [o(1, "2026-11-28", "18:00", 30, [])], reservations: [], catering: [] }, "2026-12-01");
  assert.deepEqual(fresh.tags.map((t) => t.key), ["new"]);
  assert.equal(fresh.stats.orders.every, null, "one order: no how-often yet");
  assert.deepEqual(fresh.stats.usual, { day: null, time: null });

  const gone = guestSummary({
    orders: [o(1, "2026-08-01", "18:00", 30, [], { promo_code: "A", discount: 5 }), o(2, "2026-09-01", "18:00", 30, [], { promo_code: "B", discount: 5 })],
    reservations: [], catering: [],
  }, "2026-12-01");
  assert.deepEqual(gone.tags.map((t) => t.label), ["Not back in 60 days", "Orders only with a code"]);
  assert.equal(gone.stats.orders.every, null, "two orders are one gap, not a pattern yet");
  const monthly = guestSummary({ orders: ["2026-08-01", "2026-09-01", "2026-10-01"].map((d, i) => o(i + 1, d, "18:00", 30, [])), reservations: [], catering: [] }, "2026-12-01");
  assert.equal(monthly.stats.orders.every, "About every 4 weeks");

  // A reservation coming up: they're coming back
  const back = guestSummary({ orders: [o(1, "2026-08-01", "18:00", 30, [])], reservations: [res(1, "2026-12-05", "booked")], catering: [] }, "2026-12-01");
  assert.ok(!back.tags.some((t) => t.key === "lapsed"));
  // A top spender only once there are enough customers to say so
  assert.ok(!guestSummary({ orders: [o(1, "2026-11-28", "18:00", 30, [])], reservations: [], catering: [] }, "2026-12-01", { place: 1, of: 4 }).tags.some((t) => t.key === "top"));
});

test("the phone number that ties a guest's history together: not ours, not made up", () => {
  assert.equal(guestPhone("(661) 555-0100"), "6615550100");
  assert.equal(guestPhone("+1 661.555.0100"), "6615550100");
  assert.equal(guestPhone("(661) 822-1711"), "", "the restaurant's own number");
  assert.equal(guestPhone("000-000-0000"), "");
  assert.equal(guestPhone("555-0100"), "", "too short to be sure");
});

/* ---------- through the Worker ---------- */

test("a customer's card: their orders, reservations by email or phone, and catering; the list and Regulars", async () => {
  const [code, placed] = await call("POST", "/pickup", order());
  assert.equal(code, 200, placed.error);
  // Maria: two visits under her email, one booked by phone with no email (same number), a no-show
  await reservation({ date: "2026-10-09", name: "Maria Lopez", email: "maria@example.com", phone: "(661) 555-0100", status: "seated", party: 4 });
  await reservation({ date: "2026-10-23", name: "Maria Lopez", email: "maria@example.com", phone: "(661) 555-0100", status: "seated", party: 2 });
  await reservation({ date: "2026-11-06", name: "Maria", phone: "661.555.0100", status: "seated", source: "phone", party: 3 });
  await reservation({ date: "2026-11-13", name: "Maria", phone: "6615550100", status: "noshow", source: "phone" });
  await reservation({ date: "2026-12-02", name: "Maria Lopez", email: "maria@example.com", phone: "(661) 555-0100", time: "17:00", party: 4 });
  // Someone written down with the restaurant's number isn't Maria, nor anyone else
  await reservation({ date: "2026-11-20", name: "Walk-in party", phone: "(661) 822-1711", status: "seated" });
  // A catering request from her
  await env.DB.prepare("INSERT INTO requests (created_at, kind, event_date, name, phone, email, guests, title, status) VALUES ('2026-11-01T00:00:00Z', 'catering', '2026-11-21', 'Maria Lopez', '(661) 555-0100', 'maria@example.com', 25, 'Office lunch', 'confirmed')").run();
  // Someone who only dines in: three visits, no online orders
  await env.DB.prepare("INSERT INTO contacts (email, name, phone, created_at, source) VALUES ('gio@example.com', 'Gio Russo', '(661) 555-0177', '2026-10-01T00:00:00Z', 'reservation')").run();
  for (const date of ["2026-10-02", "2026-10-16", "2026-11-27"]) await reservation({ date, name: "Gio Russo", email: "gio@example.com", phone: "(661) 555-0177", status: "seated" });

  const owner = await login();
  const [, list] = await call("GET", "/kitchen/customers", null, owner);
  const maria = list.customers.find((c) => c.email === "maria@example.com");
  assert.equal(maria.orders, 1);
  assert.equal(maria.reservations, 3, "the list counts reservations under her email address");
  assert.equal(maria.visits, 2);
  const [, regulars] = await call("GET", "/kitchen/customers?filter=regulars", null, owner);
  assert.deepEqual(regulars.customers.map((c) => c.name), ["Gio Russo"], "three visits make a regular, like three orders");

  const [ok, card] = await call("GET", `/kitchen/customer?id=${maria.id}`, null, owner);
  assert.equal(ok, 200, card.error);
  assert.equal(card.stats.orders.count, 1);
  assert.equal(card.stats.orders.spent, 83.33); // $66 of food, tax and an 18% tip
  assert.equal(card.stats.orders.average, 83.33);
  assert.deepEqual(
    { seated: card.stats.reservations.seated, noshows: card.stats.reservations.noshows, upcoming: card.stats.reservations.upcoming, lastVisit: card.stats.reservations.lastVisit },
    { seated: 3, noshows: 1, upcoming: 1, lastVisit: "2026-11-06" },
    "her phone bookings count too",
  );
  assert.equal(card.stats.reservations.next.number, "R-1005");
  assert.deepEqual(card.stats.catering, { count: 1, paid: 0 });
  assert.equal(card.stats.codes.received, 0);
  assert.deepEqual(card.stats.favorites.map((f) => [f.name, f.qty]), [["Bolognese Lasagna", 2], ["Caesar Salad", 1]]);
  assert.deepEqual(card.tags.map((t) => t.key), ["regular", "noshow", "catering"]);
  assert.ok(!card.timeline.some((e) => e.number === "R-1006"), "the party with the restaurant's number isn't hers");
  assert.deepEqual(card.timeline.map((e) => e.kind), ["reservation", "order", "catering", "reservation", "reservation", "reservation", "reservation"]);
  assert.equal(card.timeline[2].detail, "Office lunch · confirmed");

  // Only the owners see it
  const staff = await login("246810", "Sam");
  assert.equal((await call("GET", `/kitchen/customer?id=${maria.id}`, null, staff))[0], 403);
});

test("the badge on each reservation: which visit, a regular, no-shows and online orders", async () => {
  assert.equal((await call("POST", "/pickup", order()))[0], 200);
  await reservation({ date: "2026-10-09", name: "Maria Lopez", email: "maria@example.com", phone: "(661) 555-0100", status: "seated" });
  await reservation({ date: "2026-10-23", name: "Maria", phone: "661-555-0100", status: "seated", source: "phone" });
  await reservation({ date: "2026-11-13", name: "Maria", phone: "661-555-0100", status: "noshow", source: "phone" });
  await reservation({ date: "2026-11-20", name: "Walk-in party", phone: "(661) 822-1711", status: "noshow" });
  // Wednesday: Maria (by phone only this time), someone new, and one written down with our number
  await reservation({ date: "2026-12-02", time: "17:00", name: "Maria", phone: "(661) 555-0100", source: "phone" });
  await reservation({ date: "2026-12-02", time: "18:00", name: "Ana Rossi", email: "ana@example.com", phone: "(661) 555-0101" });
  await reservation({ date: "2026-12-02", time: "19:00", name: "Party of Bo", phone: "(661) 822-1711", source: "phone" });
  // A big party asking for Saturday
  await reservation({ date: "2026-12-05", name: "Maria Lopez", email: "maria@example.com", phone: "(661) 555-0100", status: "requested", party: 12 });

  const staff = await login("246810", "Sam");
  const [code, night] = await call("GET", "/kitchen/reservations?date=2026-12-02", null, staff);
  assert.equal(code, 200, night.error);
  const badge = (name) => night.list.find((r) => r.name === name).guest;
  assert.deepEqual(badge("Maria"), { visit: 3, regular: true, noshows: 1, orders: 1 }, "two visits before: this is her third");
  assert.deepEqual(badge("Ana Rossi"), { visit: 1, regular: false, noshows: 0, orders: 0 });
  assert.deepEqual(badge("Party of Bo"), { visit: 1, regular: false, noshows: 0, orders: 0 }, "our own number ties nobody together");
  assert.deepEqual(night.requests[0].guest, { visit: 3, regular: true, noshows: 1, orders: 1 });
  assert.ok(!("email" in night.list[0]), "kitchen staff still don't see email addresses");
});
