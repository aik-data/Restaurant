/*
 * The dining room's backend (worker/src/tables.js) against a fake Clover: reading the checks saved on the
 * Flex, printing only what's picked as a $0 order of its own that's deleted after, two servers at once,
 * prints that fail or get stuck, seating, holding, moving and pushing tables together, and who may do what.
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { floorSettings, readCheck, tidyTickets } from "../../../worker/src/tables.js";
import { saveCloverItems, setMenuLink, setSetting } from "../../../worker/src/store.js";
import { checkTotal } from "../../../worker/src/clover.js";
import { DEFAULT_FLOOR } from "../../src/lib/floor.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });
const M = "/v3/merchants/M1", ORIGIN = "https://eatperfetto.com";
let clover, env, owner, staff, now, n;

const plate = (name, more = {}) => ({ id: `L${++n}`, name, price: 2000, ...more });
const order = (id, title, lines, more = {}) => ({ id, title, state: "open", total: 4000, createdTime: Date.parse(now) - 2 * 60e3, device: { id: "FLEX" }, lineItems: { elements: lines }, ...more });
const paid = (o) => { o.paymentState = "PAID"; o.payments = { elements: [{ id: `P${o.id}`, amount: o.total, result: "SUCCESS", createdTime: Date.parse(now) }] }; };
const wait = (min) => { now = new Date(Date.parse(now) + min * 60e3).toISOString(); env.TEST_NOW = now; };

/** A line as Clover keeps it: an item from its menu brings its tax with it */
const sold = (i) => ({ id: `L${++n}`, ...i, ...(i.item ? { taxRates: { elements: [{ id: "TAX", name: "Sales Tax", rate: 825000 }] } } : {}) });

globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url), method = opts.method || "GET", body = opts.body ? JSON.parse(opts.body) : null, path = u.pathname.replace(M, "");
  const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
  if (!u.href.startsWith("https://clover.test")) return json({});
  clover.calls.push(`${method} ${path}`);
  if (clover.fail?.(method, path)) return json({ message: "Clover is down" }, 500);
  const one = /^\/orders\/([^/]+)$/.exec(path), lines = /^\/orders\/([^/]+)\/bulk_line_items$/.exec(path), print = /^\/print_event\/(.+)$/.exec(path);
  if (path === "/orders" && method === "GET") return json({ elements: Number(u.searchParams.get("offset")) ? [] : clover.orders });
  if (path === "/orders") { const o = { id: `T${++n}`, createdTime: Date.parse(now), lineItems: { elements: [] }, ...body }; clover.orders.push(o); return json(o); }
  if (lines) { clover.orders.find((o) => o.id === lines[1]).lineItems.elements.push(...body.items.map(sold)); return json({}); }
  // A check made in one go: Clover fills in each item's tax and adds it up (its own total, to compare the Worker's with)
  if (path === "/atomic_order/orders") {
    const o = { id: `A${++n}`, createdTime: Date.parse(now), state: "open", title: body.orderCart.title, note: body.orderCart.note, lineItems: { elements: body.orderCart.lineItems.map(sold) } };
    o.total = Math.round(o.lineItems.elements.reduce((sum, l) => sum + l.price, 0) * 1.0825);
    clover.orders.push(o);
    if (clover.lost) { clover.lost = false; throw new TypeError("connection lost"); }
    return json(o);
  }
  if (one && method === "GET") { const o = clover.orders.find((x) => x.id === one[1]); return o ? json(o) : json({ message: "Not found" }, 404); }
  if (one && method === "POST") { const o = clover.orders.find((x) => x.id === one[1]); Object.assign(o, body); return json(o); }
  if (one && method === "DELETE") { clover.orders = clover.orders.filter((o) => o.id !== one[1]); return json({}); }
  if (path === "/print_event") { const e = { id: `E${++n}`, order: body.orderRef.id, state: "CREATED" }; clover.prints.push(e); return json(e); }
  if (print) { const e = clover.prints.find((x) => x.id === print[1]); return e?.state ? json(e) : json({ message: "Not found" }, 404); }
  return json({ elements: [] });
};

async function call(method, path, body, token) {
  const waiting = [];
  const res = await worker.fetch(new Request(`https://w.test${path}`, { method, headers: { Origin: ORIGIN, "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) }), env, { waitUntil: (p) => waiting.push(p) });
  await Promise.all(waiting);
  return [res.status, await res.json()];
}
const look = async (token = staff) => { wait(0.2); const [status, s] = await call("GET", "/kitchen/tables", null, token); assert.equal(status, 200, s.error); return s; };
const act = async (body, token = staff) => { const [status, s] = await call("POST", "/kitchen/tables", body, token); assert.equal(status, 200, s.error); return s; };
const refused = async (body, why, token = staff) => { const [status, s] = await call("POST", "/kitchen/tables", body, token); assert.ok(status >= 400, `it wasn't refused: ${s.done}`); assert.match(s.error, why); };
const seat = (s, table) => s.seats.find((x) => x.tables.includes(table));

beforeEach(async () => {
  if (!hasSqlite) return;
  n = 0; now = "2026-12-02T03:00:00.000Z";
  clover = { calls: [], prints: [], orders: [] };
  env = { DB: fakeD1(), KITCHEN_PIN: "246810", OWNER_PIN: "975310", ALLOWED_ORIGINS: ORIGIN, PICKUP_MODE: "test", CLOVER_API_TOKEN: "tok", CLOVER_MERCHANT_ID: "M1", CLOVER_API_BASE: "https://clover.test", CLOVER_ENV: "https://clover.test", TEST_NOW: now };
  owner = (await call("POST", "/kitchen/login", { pin: "975310", name: "Mom" }))[1].token;
  staff = (await call("POST", "/kitchen/login", { pin: "246810", name: "Sam" }))[1].token;
  await setSetting(env, "floor", { on: true });
});

test("off until the owners turn it on; the sandbox starts with it on; and it needs Clover", async () => {
  const on = (e, f) => floorSettings(e, { floor: f }).on;
  assert.equal(on(env, undefined), false);
  assert.equal(on({ SAMPLE_SALES: "on" }, undefined), true);
  assert.equal(on({}, { on: true }), false);
  await setSetting(env, "floor", null);
  const s = await look(owner);
  assert.deepEqual([s.on, s.checks.length, clover.calls.length], [false, 0, 0], "nothing is asked of Clover while it's off");
  await refused({ action: "seat", table: "4", party: 2 }, /turned off/);
  assert.equal((await act({ action: "settings", on: true }, owner)).settings.on, true);
});

test("the settings and the layout are the owners'", async () => {
  await refused({ action: "settings", on: false }, /Only the owners/);
  await refused({ action: "layout", reset: true }, /Only the owners/);
  await refused({ action: "settings", free: 7 }, /Choose the minutes/, owner);
  const s = await act({ action: "settings", free: 15, bare: false, way: "whole", flex: "FLEX" }, owner);
  assert.deepEqual([s.settings.free, s.settings.bare, s.settings.way, s.settings.flex], [15, false, "whole", "FLEX"]);
  const moved = DEFAULT_FLOOR.map((t) => (t.id === "4" ? { ...t, seats: 5 } : t));
  assert.equal((await act({ action: "layout", floor: moved }, owner)).floor.find((t) => t.id === "4").seats, 5);
  await refused({ action: "layout", floor: [...moved, moved[0]] }, /its own number/, owner);
  assert.equal((await act({ action: "layout", reset: true }, owner)).usual, true);
  assert.equal((await call("GET", "/kitchen/tables", null, "nonsense"))[0], 401);
});

test("a check saved on the Flex is on its table, with what's food, what's a drink and an allergy", async () => {
  clover.orders = [order("A", "Table 4", [plate("Chicken Parmesan", { modifications: { elements: [{ name: "Caesar" }] }, note: "peanut allergy" }), plate("Chicken Parmesan"), plate("Glass of Chianti")]), order("B", "", [plate("Tiramisu")]), order("C", "8+9", [plate("Lasagna")]), order("H", "2", [plate("Lasagna")], { state: undefined })];
  const s = await look(), a = s.checks.find((c) => c.id === "A");
  assert.deepEqual(a.tables, ["4"]);
  assert.deepEqual(a.lines.map((l) => [l.name, l.note, l.kind, l.ids.length]), [["Chicken Parmesan", "Caesar · peanut allergy", "food", 1], ["Chicken Parmesan", "", "food", 1], ["Glass of Chianti", "", "drink", 1]]);
  assert.match(a.allergy, /peanut/);
  assert.deepEqual(s.checks.find((c) => c.id === "B").tables, []);
  assert.deepEqual(s.checks.find((c) => c.id === "C").tables, ["8", "9"], "a check named 8+9 pushes them together");
  assert.ok(!s.checks.some((c) => c.id === "H"), "still being typed in on the Flex");
  assert.ok(!("total" in a) && !s.devices, "staff don't see money or devices");
  assert.equal((await look(owner)).checks.find((c) => c.id === "A").total, 40);
});

test("Clover is asked at most every few seconds, however many tablets are open", async () => {
  await look();
  const before = clover.calls.length;
  for (let i = 0; i < 5; i++) await call("GET", "/kitchen/tables", null, staff);
  assert.equal(clover.calls.length, before);
});

test("printing makes a $0 order with only what's picked, prints it, and leaves the check alone", async () => {
  const lines = [plate("Chicken Parmesan"), plate("Lasagna"), plate("Lasagna")];
  clover.orders = [order("A", "4", lines)];
  const before = JSON.stringify(clover.orders[0]);
  let s = await look();
  const [parm, las] = s.checks[0].lines;
  s = await act({ action: "print", order: "A", lines: [parm.ids[0], las.ids[0]], allergy: "nuts", note: "kids first" });
  const made = clover.orders.find((o) => o.id !== "A");
  assert.equal(made.total, 0);
  assert.match(made.title, /TABLE 4 · ALLERGY/);
  assert.match(made.note, /Table 4 · 7:00 PM · Sam · ALLERGY: nuts · kids first/);
  assert.deepEqual(made.lineItems.elements.map((l) => [l.name, l.price]), [["Chicken Parmesan", 0], ["Lasagna", 0]]);
  assert.match(made.lineItems.elements[0].note, /nuts/i);
  assert.ok(made.lineItems.elements.every((l) => /allergy/i.test(l.note)), "every dish says there's an allergy");
  assert.deepEqual(clover.prints.map((p) => p.order), [made.id]);
  assert.equal(JSON.stringify(clover.orders[0]), before);
  assert.equal(s.checks.length, 1, "the ticket's own order isn't a check");
  assert.deepEqual(s.checks[0].lines.map((l) => [l.printed, l.left.length]), [[1, 0], [1, 1]]);
  assert.deepEqual(s.tickets.map((t) => [t.name, t.added, t.items.length]), [["Table 4", false, 2]]);
  s = await act({ action: "print", order: "A", lines: las.ids.slice(1) });
  assert.equal(s.tickets[1].added, true);
  assert.match(clover.orders.at(-1).title, /^ADDED: TABLE 4/);
});

test("two servers printing the same thing: one ticket", async () => {
  clover.orders = [order("A", "4", [plate("Lasagna")])];
  const id = (await look()).checks[0].lines[0].ids;
  const all = await Promise.all([1, 2, 3].map(() => call("POST", "/kitchen/tables", { action: "print", order: "A", lines: id }, staff)));
  assert.equal(all.filter(([status]) => status === 200).length, 1);
  assert.equal(clover.prints.length, 1);
  await refused({ action: "print", order: "A", lines: id }, /just printed/);
  await refused({ action: "print", order: "A", lines: [] }, /at least one/);
  await refused({ action: "print", order: "GONE", lines: id }, /isn't open/);
});

test("a ticket that doesn't print isn't kept, and nothing is left behind in Clover", async () => {
  clover.orders = [order("A", "4", [plate("Lasagna")])];
  const id = (await look()).checks[0].lines[0].ids;
  clover.fail = (m, p) => p === "/print_event";
  await refused({ action: "print", order: "A", lines: id }, /didn't print/);
  clover.fail = null;
  const s = await look();
  assert.deepEqual([s.tickets.length, s.checks[0].lines[0].left.length, clover.orders.length], [0, 1, 1]);
});

test("a print that's stuck says so and can be printed again; the $0 orders are deleted afterwards", async () => {
  clover.orders = [order("A", "4", [plate("Lasagna")])];
  await act({ action: "print", order: "A", lines: (await look()).checks[0].lines[0].ids });
  wait(1); await tidyTickets(env, new Date(now));
  assert.equal((await look()).tickets[0].printed, "sent");
  wait(2); await tidyTickets(env, new Date(now));
  let s = await look();
  assert.equal(s.tickets[0].printed, "stuck");
  s = await act({ action: "reprint", ticket: s.tickets[0].id });
  assert.equal(clover.prints.length, 2);
  assert.equal(clover.orders.length, 2, "the first try's order is gone");
  clover.prints[1].state = ""; // Clover forgets a print that's done
  wait(1); await tidyTickets(env, new Date(now));
  assert.equal((await look()).tickets[0].printed, "printed");
  wait(12); await tidyTickets(env, new Date(now));
  assert.deepEqual(clover.orders.map((o) => o.id), ["A"]);
  assert.equal((await look()).checks.length, 1);
});

test("the whole check instead, when the owners choose that", async () => {
  await act({ action: "settings", way: "whole" }, owner);
  clover.orders = [order("A", "4", [plate("Lasagna"), plate("Iced Tea")])];
  await look();
  await act({ action: "print", order: "A", lines: [] });
  assert.deepEqual(clover.prints.map((p) => p.order), ["A"]);
  assert.equal(clover.orders.length, 1);
});

test("orders from the register already printed, once the Flex is known", async () => {
  clover.orders = [order("A", "4", [plate("Lasagna")]), order("B", "5", [plate("Lasagna")], { device: { id: "POS" } })];
  const s = await look(owner);
  assert.deepEqual(s.devices.map((d) => [d.id, d.checks, d.dish]), [["FLEX", 1, "Lasagna"], ["POS", 1, "Lasagna"]]);
  await act({ action: "settings", flex: "FLEX" }, owner);
  assert.deepEqual((await look()).checks.map((c) => c.register), [false, true]);
});

test("a check with no table: put on one, to go, or left out", async () => {
  clover.orders = [order("A", "", [plate("Lasagna")])];
  const id = (await look()).checks[0].lines[0].ids;
  await refused({ action: "print", order: "A", lines: id }, /which table/);
  await refused({ action: "assign", order: "A", table: "99" }, /isn't in the dining room/);
  assert.deepEqual((await act({ action: "assign", order: "A", table: "6" })).checks[0].tables, ["6"]);
  assert.deepEqual((await act({ action: "assign", order: "A", table: "togo" })).checks[0].tables, ["togo"]);
  assert.equal((await act({ action: "print", order: "A", lines: id })).tickets[0].name, "To go");
  assert.equal((await act({ action: "assign", order: "A", table: "hide" })).checks.length, 0);
});

test("from seated to paid, and free again: by itself after ten minutes, or as soon as someone says so", async () => {
  await act({ action: "seat", table: "4", party: 3 });
  await refused({ action: "seat", table: "4", party: 2 }, /already has guests/);
  await refused({ action: "seat", table: "5", party: 0 }, /How many/);
  wait(5);
  clover.orders = [order("A", "4", [plate("Lasagna")])];
  let s = await act({ action: "print", order: "A", lines: (await look()).checks[0].lines[0].ids });
  await refused({ action: "clear", table: "4" }, /open check/);
  // Paid minutes after it printed, with nobody saying the food was served
  wait(2); paid(clover.orders[0]);
  s = await look();
  assert.deepEqual([seat(s, "4").party, s.checks.length, s.tickets.length, s.paid.map((p) => p.spot)], [3, 0, 0, ["4"]]);
  assert.equal(Math.round((Date.parse(s.paid[0].free) - Date.parse(s.paid[0].at)) / 60e3), 10);
  wait(8);
  assert.equal((await look()).paid.length, 1);
  wait(2);
  s = await look();
  assert.deepEqual([seat(s, "4"), s.paid], [undefined, []]);
  // Again, and this time someone taps "Table is free"
  await act({ action: "seat", table: "4", party: 2 });
  wait(1); clover.orders.push(order("B", "4", [plate("Lasagna")])); paid(clover.orders.at(-1));
  assert.equal((await look()).paid.length, 1);
  s = await act({ action: "clear", table: "4" });
  assert.deepEqual([s.done, seat(s, "4"), s.paid], ["Table 4 is free", undefined, []]);
  assert.deepEqual((await look()).paid, [], "and it stays free");
});

test("a paid table: the next guests sit right down, or the same ones order something else", async () => {
  await act({ action: "seat", table: "4", party: 3 });
  wait(1); clover.orders = [order("A", "4", [plate("Lasagna")])]; paid(clover.orders[0]);
  assert.equal((await look()).paid.length, 1);
  clover.orders.push(order("B", "4", [plate("Tiramisu")]));
  let s = await look();
  assert.deepEqual([s.paid, s.checks.map((c) => c.id), seat(s, "4").party], [[], ["B"], 3], "one more check is open");
  wait(1); paid(clover.orders[1]);
  assert.equal((await look()).paid.length, 1);
  s = await act({ action: "seat", table: "4", party: 5 });
  assert.deepEqual([seat(s, "4").party, s.paid], [5, []]);
  await refused({ action: "seat", table: "4", party: 2 }, /already has guests/);
  // Split in two: it's paid once both are
  clover.orders.push(order("C", "4", [plate("Lasagna")]), order("D", "4", [plate("Lasagna")]));
  wait(1); paid(clover.orders[2]);
  assert.deepEqual((await look()).paid, []);
  wait(1); paid(clover.orders[3]);
  assert.equal((await look()).paid.length, 1);
  // Somebody else can move to it, or it can be pushed up to the next one
  await act({ action: "seat", table: "6", party: 2 });
  s = await act({ action: "move", table: "6", to: "4" });
  assert.deepEqual([seat(s, "4").party, seat(s, "6"), s.paid], [2, undefined, []]);
});

test("drinks or appetizers in and no entrées yet: the table says so, until they're in, or they're not having any", async () => {
  const next = async () => Object.fromEntries((await look()).checks.map((c) => [c.id, c.next]));
  const glass = (name = "Fresh Iced Tea") => plate(name);
  clover.orders = [
    order("DRINKS", "1", [glass(), glass("Glass of Chianti")]), order("APPS", "2", [plate("Goat Cheese Bruschetta"), plate("Caesar Salad"), plate("Garlic Bread"), plate("Cup of Soup")]), order("DINNER", "3", [glass(), plate("Chicken Marsala")]),
    order("SWEET", "4", [glass("Espresso"), plate("Tiramisu")]), order("NEW", "5", [plate("Some new dish")]), order("BAR", "6", [glass()]), order("FOOD", "6", [plate("Pesto Pasta")]), order("NONE", "", [glass()]), order("BIG", "8+9", [glass()]),
  ];
  assert.deepEqual(await next(), { DRINKS: true, APPS: true, DINNER: false, SWEET: false, NEW: false, BAR: false, FOOD: false, NONE: undefined, BIG: true });
  const s = await look();
  assert.ok(s.checks.every((c) => !("dinner" in c) && c.lines.every((l) => !("dinner" in l))), "only what the app needs");
  // The entrées go on the same check
  clover.orders[0].lineItems.elements.push(plate("Shrimp Scampi"));
  assert.equal((await next()).DRINKS, false);
  await refused({ action: "done", table: "1" }, /isn't waiting/);
  await act({ action: "done", table: "2" });
  assert.equal((await next()).APPS, false, "that's all they're having");
  assert.equal((await next()).BIG, true, "only that table");
  clover.orders[1].lineItems.elements.push(glass());
  assert.equal((await next()).APPS, false, "another drink doesn't ask again");
});

test("a drink after they've paid for dinner isn't waiting for entrées; the next guests' is", async () => {
  await act({ action: "seat", table: "4", party: 2 });
  wait(1); clover.orders = [order("A", "4", [plate("Lasagna")])];
  wait(1); paid(clover.orders[0]);
  wait(3); clover.orders.push(order("B", "4", [plate("Espresso")]));
  assert.equal((await look()).checks[0].next, false);
  clover.orders.pop();
  await look();
  await act({ action: "seat", table: "4", party: 3 });
  wait(3); clover.orders.push(order("C", "4", [plate("Fresh Iced Tea")]));
  assert.equal((await look()).checks[0].next, true);
});

test("the owners set how long a paid table says so", async () => {
  await act({ action: "settings", free: 5 }, owner);
  await act({ action: "seat", table: "4", party: 3 });
  wait(1); clover.orders = [order("A", "4", [plate("Lasagna")])]; paid(clover.orders[0]);
  assert.equal((await look()).paid.length, 1);
  wait(5);
  assert.equal((await look()).paid.length, 0);
});

test("the middle tables pushed together for a party of 8, and apart after", async () => {
  let s = await act({ action: "join", tables: ["10", "11"] });
  assert.deepEqual(s.joined, ["10+11"]);
  s = await act({ action: "seat", table: "10+11", party: 8 });
  assert.deepEqual([seat(s, "11").party, seat(s, "10").spot], [8, "10+11"]);
  await refused({ action: "split", table: "10" }, /still have guests/);
  await refused({ action: "join", tables: ["8", "10"] }, /next to each other/);
  await refused({ action: "join", tables: ["4", "5"] }, /next to each other/);
  await act({ action: "seat", table: "9", party: 2 });
  await refused({ action: "join", tables: ["9", "10"] }, /both have guests/);
  await act({ action: "clear", table: "10+11" });
  assert.deepEqual((await act({ action: "split", table: "11" })).joined, []);
});

test("moving a party takes their check and their food along", async () => {
  clover.orders = [order("A", "4", [plate("Lasagna")])];
  await act({ action: "seat", table: "4", party: 2 });
  await act({ action: "print", order: "A", lines: (await look()).checks[0].lines[0].ids });
  await act({ action: "seat", table: "5", party: 2 });
  await refused({ action: "move", table: "4", to: "5" }, /taken/);
  await refused({ action: "move", table: "7", to: "6" }, /nobody/);
  const s = await act({ action: "move", table: "4", to: "7" });
  assert.deepEqual([seat(s, "7").party, seat(s, "4"), s.checks[0].tables, s.tickets[0].name], [2, undefined, ["7"], "Table 7"]);
});

test("a check deleted in Clover takes its ticket with it; if Clover stops answering, the last tables stay up", async () => {
  clover.orders = [order("A", "4", [plate("Lasagna")])];
  await act({ action: "print", order: "A", lines: (await look()).checks[0].lines[0].ids });
  clover.fail = (m, p) => p === "/orders" && m === "GET";
  let s = await look();
  assert.deepEqual([s.checks.length, s.tickets.length], [1, 1]);
  assert.match(s.error, /isn't answering/);
  clover.fail = null; clover.orders = clover.orders.filter((o) => o.id !== "A");
  s = await look();
  assert.deepEqual([s.checks.length, s.tickets.length, s.error], [0, 0, ""]);
});

test("readCheck leaves out what isn't a check, and knows a paid one", () => {
  const kind = () => "food", lines = { elements: [{ id: "1", name: "Lasagna" }] }, o = { id: "A", state: "open", total: 1000, createdTime: 1, lineItems: lines };
  assert.equal(readCheck({ ...o, lineItems: { elements: [] } }, kind), null);
  assert.equal(readCheck({ ...o, lineItems: { elements: [{ id: "1", name: "Lasagna", refunded: true }] } }, kind), null);
  assert.equal(readCheck(o, kind).paid, false);
  assert.equal(readCheck({ ...o, payments: { elements: [{ amount: 400, result: "SUCCESS" }] } }, kind).paid, false, "part of it");
  assert.equal(readCheck({ ...o, payments: { elements: [{ amount: 400, result: "SUCCESS" }, { amount: 600, result: "SUCCESS" }] } }, kind).paid, true);
  assert.deepEqual(["ALLERGY: shellfish · Birthday", "peanut allergy", "Birthday"].map((note) => readCheck({ ...o, note }, kind).allergy), ["shellfish · Birthday", "peanut allergy", ""], "said once on the ticket");
  assert.equal(readCheck({ ...o, total: 0, state: "locked" }, kind).paid, true, "all of it on the house");
  assert.equal(readCheck({ ...o, state: "locked" }, kind).paid, false);
});

test("practice is only for the sandbox, where nothing asks Clover for anything", async () => {
  await refused({ action: "practice", what: "order" }, /only for the sandbox/);
  env = { ...env, SAMPLE_SALES: "on" };
  const before = clover.calls.length;
  let s = await look();
  const c = s.checks.find((x) => x.lines.some((l) => l.kind === "food" && l.left.length));
  s = await act({ action: "print", order: c.id, lines: c.lines.flatMap((l) => l.left) });
  assert.equal(s.tickets.at(-1).printed, "practice");
  await act({ action: "practice", what: "reset" });
  assert.equal(clover.calls.length, before);
});

/* ---------- the order pad ---------- */

const item = (id, name, price, category = "", more = {}) => ({ ref: `item:${id}`, kind: "item", name, altName: "", price, priceType: "FIXED", hidden: false, category, group: "", ...more });
const stock = async (also = []) => {
  await saveCloverItems(env, [
    item("MARS", "Chicken Marsala", 2800, "Chicken"), item("CAES", "Caesar Salad", 1400, "Salads"), item("TIRA", "Tiramisu", 900, "Desserts"), item("TEA", "Iced Tea", 400, "Drinks"), item("UP", "Caesar Upgrade", 400, "Add On"),
    item("SHR", "Shrimp Add", 800, "Add On"), item("CHEESE", "Cheesecake", 900, "Desserts"), item("GRAT", "Gratuity", 0, "", { priceType: "VARIABLE" }), item("GIFT", "Gift Card", 2500), item("GLASS", "House Wine Glass", 800, "Drinks"), ...also,
  ]);
  for (const [slot, id] of [["chicken-marsala", "MARS"], ["caesar-salad", "CAES"], ["tiramisu", "TIRA"], ["fresh-iced-tea", "TEA"], ["upgrade:caesar-salad", "UP"], ["addon:shrimp", "SHR"]]) await setMenuLink(env, slot, `item:${id}`);
};
const menuOf = async (token = staff) => { const [status, m] = await call("GET", "/kitchen/tables/menu", null, token); assert.equal(status, 200); return m.sections; };
const plateOf = (more = {}) => ({ k: "m1", id: "chicken-marsala", qty: 1, side: "House salad", dressing: "Ranch", addOns: [], note: "", ...more });
const teas = (more = {}) => ({ k: "t1", id: "fresh-iced-tea", qty: 2, ...more });
const send = (more = {}) => ({ action: "order", key: "order-aaaa", table: "4", party: 2, lines: [plateOf(), teas()], ...more });
const tickets = () => clover.orders.filter((o) => /TABLE/.test(o.title));
const tableChecks = () => clover.orders.filter((o) => /^Table/.test(o.title));

test("the pad's menu: what Clover has a price for, and the rest of Clover's items where they belong", async () => {
  await stock();
  const m = await menuOf(), all = m.flatMap((s) => s.items), names = all.map((i) => i.name);
  assert.deepEqual(m.map((x) => x.id).filter((x) => ["salads", "entrees", "drinks", "desserts"].includes(x)), ["salads", "entrees", "drinks", "desserts"], "in the order they're served");
  const marsala = all.find((i) => i.id === "chicken-marsala");
  assert.deepEqual([marsala.price, marsala.maker, marsala.sides[0], marsala.included[0]], [28, "kitchen", "House salad", "Garlic bread"]);
  assert.equal(m.find((s) => s.id === "desserts").items.some((i) => i.name === "Cheesecake"), true);
  assert.equal(names.some((x) => /Gratuity|Gift/.test(x)), false);
  assert.equal(names.includes("Lobster Ravioli"), false, "a dish with no item in Clover can't be rung up");
  assert.equal((await call("GET", "/kitchen/tables/menu", null, ""))[0], 401);
});

test("an order from the pad: the check in Clover, and only the food printed", async () => {
  await stock();
  const s = await act(send({ allergy: "shellfish", lines: [plateOf({ side: "Caesar salad", dressing: "", addOns: ["shrimp"], note: "No onions" }), plateOf({ k: "m2" }), teas()] }));
  const check = tableChecks()[0];
  assert.deepEqual([tableChecks().length, check.title, check.state, check.note], [1, "Table 4", "open", "ALLERGY: shellfish"]);
  assert.deepEqual(check.lineItems.elements.map((l) => [l.item.id, l.price, l.printed]), [["MARS", 2800, true], ["UP", 400, true], ["SHR", 800, true], ["MARS", 2800, true], ["TEA", 400, true], ["TEA", 400, true]]);
  assert.match(check.lineItems.elements[0].note, /^Caesar salad · .*No onions/);
  const [t] = tickets();
  assert.equal(tickets().length, 1);
  assert.deepEqual(t.lineItems.elements.map((l) => l.name), ["Chicken Marsala", "Chicken Marsala"]);
  assert.match(t.title, /ALLERGY/);
  assert.equal(JSON.stringify(t.lineItems).includes("Ranch"), false, "the kitchen doesn't make the salad");
  assert.deepEqual([seat(s, "4").party, s.checks[0].tables.join(), s.tickets.length, s.checks[0].pad], [2, "4", 1, true]);
  const kinds = Object.fromEntries((await look()).checks[0].lines.map((l) => [l.name, l.kind]));
  assert.deepEqual(kinds, { "Chicken Marsala": "food", "Caesar Upgrade": "part", "Shrimp Add": "part", "Iced Tea": "drink" });
});

test("the same order sent twice is one check and one ticket, even when Clover's answer was lost", async () => {
  await stock();
  await act(send());
  wait(1);
  assert.match((await act(send())).done, /already sent/);
  assert.deepEqual([tableChecks().length, tickets().length], [1, 1]);

  clover.lost = true; // Clover makes the check, and the answer never comes
  await refused(send({ key: "order-bbbb", table: "5" }), /didn't go to Clover/);
  assert.deepEqual([tableChecks().length, tickets().length], [2, 1]);
  wait(1);
  const s = await act(send({ key: "order-bbbb", table: "5", order: tableChecks()[1].id }));
  assert.deepEqual([tableChecks().length, tickets().length, s.checks.length], [2, 2, 2]);
});

test("two taps at once are one order", async () => {
  await stock();
  const all = await Promise.all([1, 2, 3].map(() => call("POST", "/kitchen/tables", send(), staff)));
  assert.equal(all.filter(([status]) => status === 200).length >= 1, true);
  assert.deepEqual([tableChecks().length, tickets().length], [1, 1]);
});

test("dessert goes on the same check, with its total worked out; not once it's partly paid", async () => {
  await stock();
  let s = await act(send());
  const id = tableChecks()[0].id;
  wait(30);
  await refused(send({ key: "order-cccc", lines: [{ k: "d", id: "clover-cheese", qty: 2 }] }), /already has an open check/);
  s = await act(send({ key: "order-dddd", order: id, lines: [{ k: "d", id: "clover-cheese", qty: 2 }] }));
  const check = tableChecks()[0];
  assert.deepEqual([tableChecks().length, check.lineItems.elements.length, check.total], [1, 5, Math.round((2800 + 800 + 1800) * 1.0825)]);
  assert.equal(tickets().length, 1, "desserts are the server's, so nothing more prints");
  assert.deepEqual(s.checks[0].lines.map((l) => [l.name, l.kind]), [["Chicken Marsala", "food"], ["Iced Tea", "drink"], ["Cheesecake", "server"]]);
  check.payments = { elements: [{ id: "P1", amount: 100, result: "SUCCESS", createdTime: Date.parse(now) }] };
  wait(1);
  await refused(send({ key: "order-eeee", order: id, lines: [teas()] }), /partly|part of that check is already paid/);
  assert.equal(tableChecks()[0].lineItems.elements.length, 5);
});

test("held dishes wait for a tap; adding food later prints only what was added", async () => {
  await stock();
  let s = await act(send({ lines: [{ k: "c", id: "caesar-salad", qty: 1 }, plateOf()], hold: ["m1"] }));
  assert.deepEqual(s.tickets[0].items.map((i) => i.name), ["Caesar Salad"]);
  wait(5);
  s = await look();
  const left = s.checks[0].lines.filter((l) => l.kind === "food" && l.left.length);
  assert.deepEqual(left.map((l) => l.name), ["Chicken Marsala"]);
  s = await act({ action: "print", order: s.checks[0].id, lines: left[0].left });
  assert.equal(s.tickets.at(-1).added, true);
  assert.equal(s.tickets.at(-1).items[0].note, "", "the salad isn't on the kitchen's ticket");
});

test("Clover down: nothing is half sent; a printer that fails keeps the check and says so", async () => {
  await stock();
  clover.fail = (m, p) => p === "/atomic_order/orders";
  await refused(send(), /didn't go to Clover.*Nothing was lost/);
  clover.fail = (m, p) => p === "/print_event";
  wait(0.1);
  const s = await act(send());
  assert.match(s.warn, /order is saved, but the kitchen's ticket didn't print/);
  assert.deepEqual([tableChecks().length, tickets().length, s.tickets.length, s.checks[0].lines.find((l) => l.kind === "food").left.length], [1, 0, 0, 1]);
  clover.fail = null;
});

test("what the pad won't send: nothing, a dish that's gone, choices that don't fit, too much", async () => {
  await stock();
  const no = (lines, why) => refused(send({ key: `bad-${Math.random().toString(36).slice(2, 10)}`, lines }), why);
  await no([], /nothing on the order/i);
  await no([{ k: "x", id: "unicorn", name: "Unicorn", qty: 1 }], /Unicorn isn't on the menu/);
  await no([plateOf({ dressing: "" })], /pick its choices again/);
  await no(Array.from({ length: 20 }, (_, i) => teas({ k: `t${i}`, qty: 20 })), /too much/);
  await refused(send({ key: "x" }), /can't be sent/);
  assert.equal(clover.calls.some((c) => c.includes("atomic")), false);
});

test("drinks from the pad, then the entrées, by what each dish is on the menu", async () => {
  await stock();
  let s = await act(send({ lines: [teas()] }));
  assert.deepEqual([s.checks[0].next, s.tickets.length], [true, 0]);
  s = await act(send({ key: "order-bbbb", order: s.checks[0].id, lines: [{ k: "c1", id: "caesar-salad", qty: 1 }] }));
  assert.equal(s.checks[0].next, true, "a salad to start");
  s = await act(send({ key: "order-cccc", order: s.checks[0].id, lines: [plateOf()] }));
  assert.deepEqual([s.checks.length, s.checks[0].next], [1, false]);
});

test("sold out reaches the pad: a dish on the website, one that's only in Clover, and back again", async () => {
  await stock();
  const set = async (id, value, token = owner) => { const [status, r] = await call("POST", "/kitchen/action", { action: "stock", id, stock: value }, token); assert.equal(status, 200, r.error); };
  const find = async (id) => (await menuOf()).flatMap((x) => x.items).find((i) => i.id === id);
  const first = (await look()).menu;
  await set("chicken-marsala", "tonight");
  const second = (await look()).menu;
  assert.notEqual(second, first, "an open pad is told to read its menu again");
  assert.equal((await look()).menu, second, "and only then");
  assert.equal((await find("chicken-marsala")).soldOut, true);
  await refused(send(), /Chicken Marsala is sold out tonight/);
  await set("chicken-marsala", "in");
  assert.equal((await find("chicken-marsala")).soldOut, false);

  const only = async () => (await call("GET", "/kitchen/tables/menu", null, owner))[1].only.find((x) => x.id === "clover-cheese").stock;
  assert.equal(await only(), "in");
  await set("clover-cheese", "tonight");
  assert.deepEqual([await only(), (await find("clover-cheese")).soldOut], ["tonight", true]);
  await refused(send({ lines: [{ k: "d", id: "clover-cheese", qty: 1 }] }), /Cheesecake is sold out tonight/);
  assert.deepEqual((await look()).soldOut, ["Cheesecake"], "beside the map too, by name");
  await set("clover-cheese", "out");
  assert.deepEqual([await only(), await find("clover-cheese")], ["out", undefined]);
  assert.equal((await call("POST", "/kitchen/action", { action: "stock", id: "clover-nothing", stock: "out" }, owner))[0], 400);
});

test("the lists servers pick from: the owners change them, an open pad hears of it, and what's not offered can't be ordered", async () => {
  await stock([item("BEER", "Beer", 800, "Beer & Wine")]);
  const menu = async () => (await call("GET", "/kitchen/tables/menu", null, staff))[1], change = (list, items, token = owner) => call("POST", "/kitchen/menu", { action: "pad", list, items }, token);
  const beer = async () => (await menu()).sections.flatMap((x) => x.items).find((i) => i.name === "Beer");
  assert.deepEqual((await beer()).asks, [{ ask: "Which beer", options: ["Ambrata Amber", "Peroni", "Blonda Lager", "Hefeweizen"] }]);
  assert.equal((await menu()).notes[0], "No onions");
  const first = (await look()).menu;

  let [code, s] = await change("beer", [{ name: " Moretti " }, { name: "Peroni", off: true }, { name: "" }]);
  assert.equal(code, 200, s.error);
  assert.equal(s.done, "Order pad, beers: Moretti (not offered now: Peroni)");
  assert.deepEqual(s.pad.choices.beer, [{ name: "Moretti" }, { name: "Peroni", off: true }]);
  assert.equal(s.pad.choices.soda.length, 6, "the others stay as they were");
  assert.notEqual((await look()).menu, first, "an open pad is told to read its menu again");
  const id = (await beer()).id;
  await refused(send({ lines: [{ k: "b", id, qty: 1, picks: ["Peroni"] }] }), /Beer needs another look/);
  await act(send({ lines: [{ k: "b", id, qty: 1, picks: ["Moretti"] }] }));
  assert.deepEqual(tableChecks()[0].lineItems.elements.map((l) => [l.item.id, l.note]), [["BEER", "Moretti"]], "the one they picked is on the check");

  [code, s] = await change("notes", [{ name: "No cheese" }]);
  assert.equal(s.done, "Order pad, quick notes: No cheese");
  assert.deepEqual((await menu()).notes, ["No cheese"]);
  assert.deepEqual(s.pad.choices.beer.length, 2, "kept");
  for (const [list, items, why] of [["notes", [{ name: "No salt, no oil" }], /Leave out the comma/], ["beer", [{ name: "A" }, { name: "a" }], /on the list twice/], ["beer", Array.from({ length: 21 }, (_, i) => ({ name: `B${i}` })), /more than 20 choices/], ["beer", "x", /didn't save/], ["tea", [], /isn't one of/], ["constructor", [], /isn't one of/]]) {
    [code, s] = await change(list, items);
    assert.equal(code, 400, list);
    assert.match(s.error, why);
  }
  assert.notEqual((await change("beer", [], staff))[0], 200, "owners only");
});

test("the ticket and the check read appetizers, entrées, drinks, whatever was tapped first", async () => {
  await stock();
  await act(send({ lines: [teas({ qty: 1 }), plateOf(), { k: "c", id: "caesar-salad", qty: 1 }] }));
  assert.deepEqual(tableChecks()[0].lineItems.elements.map((l) => l.item.id), ["CAES", "MARS", "TEA"]);
  assert.deepEqual(tickets()[0].lineItems.elements.map((l) => l.name), ["Caesar Salad", "Chicken Marsala"]);
});

test("the owners say if the salads print; staff can't", async () => {
  await stock();
  await refused({ action: "settings", makes: { salads: "server" } }, /owners/);
  await act({ action: "settings", makes: { salads: "server" } }, owner);
  const s = await act(send({ lines: [{ k: "c", id: "caesar-salad", qty: 1 }] }));
  assert.deepEqual([s.tickets.length, s.checks[0].lines[0].kind, s.settings.makes.salads], [0, "server", "server"]);
});

test("a check's total, as Clover adds it up", () => {
  const T = (id, rate) => ({ id, rate }), of = (amount, ...taxes) => ({ price: amount, taxRates: { elements: taxes } });
  const o = (lines, more = {}) => ({ lineItems: { elements: lines }, ...more });
  assert.equal(checkTotal(o([of(1000, T("A", 825000)), of(500)])), 1583);
  assert.equal(checkTotal(o([of(1000, T("A", 825000))], { taxRemoved: true })), 1000);
  assert.equal(checkTotal(o([of(1000, T("A", 1000000))], { discounts: { elements: [{ percentage: 10 }] } })), 990);
  assert.equal(checkTotal(o([of(1000, T("A", 1000000))], { serviceCharge: { percentageDecimal: 180000 } })), 1280);
  assert.equal(checkTotal(o([{ ...of(1000), refunded: true }, of(300), { ...of(200), modifications: { elements: [{ amount: 50 }] } }])), 550);
  // Clover's own example: 10% and 5% on the same two dishes
  assert.equal(checkTotal(o([of(1105, T("A", 1000000), T("B", 500000)), of(765, T("A", 1000000), T("B", 500000))])), 1870 + 187 + 94);
});
