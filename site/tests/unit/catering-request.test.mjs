/*
 * Catering while prices are off (cateringPrices: false in menu-data.js, the default until the
 * owners confirm prices): a catering order is a simple request. The emails have no prices or
 * quote PDF, priced picks sent anyway are ignored, and the kitchen app gets it with no total.
 * The full price menu is covered in worker.test.mjs (with prices switched on).
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { PERFETTO as DATA } from "../../src/lib/menu-data.js";
import { requestDishes } from "../../src/lib/estimate.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });

let sent = [];
globalThis.fetch = async (_url, opts) => {
  sent.push(JSON.parse(opts.body));
  return new Response('{"id":"x"}', { status: 200 });
};
const ORIGIN = "https://perfettotehachapi.com";
let env;
beforeEach(() => {
  sent = [];
  env = {
    DB: hasSqlite ? fakeD1() : null, KITCHEN_PIN: "246810", RESEND_API_KEY: "re_test",
    CATERING_TO_EMAIL: "owners@example.com", CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
    ALLOWED_ORIGINS: ORIGIN, PICKUP_MODE: "test", TEST_NOW: "2026-12-01T23:00:00Z",
  };
});
let ipN = 0;
const call = async (method, path, body, token) => {
  const headers = { Origin: ORIGIN, "Content-Type": "application/json", "CF-Connecting-IP": `10.1.0.${++ipN % 250}` };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return [r.status, await r.json()];
};
const request = (extra = {}) => ({
  eventType: "Holiday party", date: "2026-12-19", time: "18:00", guests: "30", fulfillment: "delivery", address: "100 Main St",
  dishes: ["Bolognese Lasagna", "Chicken Marsala", "Caesar Salad"], name: "Sam Reyes", phone: "661-555-0101", email: "sam@example.com",
  notes: "Office party, about $20 a head", website: "", ...extra,
});
const money = /\$\d/;

nodeTest("catering prices are off on the website until the owners confirm them", () => {
  assert.equal(DATA.cateringPrices, false);
});

nodeTest("the request form's dishes: the tray dishes by group, then starters and desserts, with no prices", () => {
  const groups = requestDishes(DATA);
  assert.deepEqual(groups.map((g) => g.group), ["Pasta & Lasagna", "Entrées", "Salads", "Starters & desserts"]);
  assert.ok(groups[0].items.includes("Bolognese Lasagna"));
  assert.ok(groups[3].items.includes("Tiramisu"), "no serving note in the name");
  assert.ok(!JSON.stringify(groups).match(money));
});

test("a request emails the restaurant and the guest with the dishes, and no prices or quote", async () => {
  const [code, body] = await call("POST", "/", request());
  assert.equal(code, 200);
  assert.equal(body.ok, true);
  assert.equal(sent.length, 2);
  const [owners, guest] = sent;
  assert.match(owners.subject, /^New catering request: Holiday party, Sat, Dec 19, 30 guests \(Q-\d{8}-[A-Z2-9]{4}\)$/);
  for (const m of sent) {
    assert.equal(m.attachments, undefined, "no quote PDF");
    for (const part of [m.html, m.text]) {
      assert.ok(part.includes("Bolognese Lasagna") && part.includes("Chicken Marsala") && part.includes("Caesar Salad"));
      assert.ok(!/Estimated total|Estimate|quote/i.test(part), "no estimate or quote wording");
      assert.ok(!part.replace("about $20 a head", "").match(money), "no prices (the guest's own notes aside)");
    }
  }
  assert.ok(owners.text.includes("Delivery to 100 Main St"));
  assert.ok(owners.text.includes("menu and price"));
  assert.equal(guest.to[0], "sam@example.com");
  assert.ok(guest.text.includes("plan your menu and give you a price"));
  assert.ok(!guest.text.includes("deposit"));
});

test("priced picks sent anyway are ignored, and only dishes from our list are kept", async () => {
  const [code] = await call("POST", "/", request({
    packageId: "dinner", picks: { pasta: ["Tuscan Pasta"] }, trays: [{ id: "t-tuscan", size: "full", qty: 3 }],
    extras: [{ id: "x-cannoli", qty: 2 }], chafers: true, dishes: ["Chicken Marsala", "Free lobster", "Chicken Marsala"],
  }));
  assert.equal(code, 200);
  const owners = sent[0];
  assert.ok(!owners.text.replace("about $20 a head", "").match(money), "no prices (the guest's own notes aside)");
  assert.ok(!owners.text.includes("Tuscan") && !owners.text.includes("Cannoli") && !owners.text.includes("Chafing"));
  assert.ok(!owners.text.includes("Free lobster"));
  assert.equal(owners.text.match(/Chicken Marsala/g).length, 1);
});

test("no dishes and no notes is fine: the restaurant calls to plan the menu", async () => {
  const [code] = await call("POST", "/", request({ dishes: [], notes: "" }));
  assert.equal(code, 200);
  assert.ok(sent[0].text.includes("None picked. See notes."));
});

test("the event details are still checked", async () => {
  assert.match((await call("POST", "/", request({ eventType: "" })))[1].error, /event type/);
  assert.match((await call("POST", "/", request({ date: "2020-01-01" })))[1].error, /future/);
  assert.match((await call("POST", "/", request({ guests: "" })))[1].error, /number of guests/);
  assert.match((await call("POST", "/", request({ address: "" })))[1].error, /delivery address/);
  assert.match((await call("POST", "/", request({ email: "nope" })))[1].error, /valid email/);
  assert.equal(sent.length, 0);
});

test("the kitchen app gets the request with its dishes and no total", async () => {
  await call("POST", "/", request());
  const token = (await call("POST", "/kitchen/login", { pin: "246810", name: "Mom" }))[1].token;
  const st = (await call("GET", "/kitchen/state", null, token))[1];
  const [c] = st.requests;
  assert.equal(c.kind, "catering");
  assert.equal(c.total, null);
  assert.match(c.quote, /^Q-\d{8}-/);
  assert.deepEqual(c.details.lines, []);
  assert.ok(c.details.rows.some(([k, v]) => k === "Dishes they'd like" && v === "Bolognese Lasagna, Chicken Marsala, Caesar Salad"));
  // Kitchen staff (once there's an owner PIN) see the dishes too
  env.OWNER_PIN = "975310";
  const staff = (await call("POST", "/kitchen/login", { pin: "246810", name: "Luis" }))[1].token;
  const k = (await call("GET", "/kitchen/state", null, staff))[1];
  assert.equal(k.role, "kitchen");
  assert.ok(k.requests[0].details.rows.some(([key, v]) => key === "Dishes they'd like" && v.includes("Chicken Marsala")));
});
