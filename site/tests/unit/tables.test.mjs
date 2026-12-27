/*
 * The dining room's backend (worker/src/tables.js) against a fake Clover: reading the checks saved on the
 * Flex, printing only what's picked as a $0 order of its own that's deleted after, two servers at once,
 * prints that fail or get stuck, seating, holding, moving and pushing tables together, and who may do what.
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { floorSettings, readCheck, tidyTickets } from "../../../worker/src/tables.js";
import { setSetting } from "../../../worker/src/store.js";
import { DEFAULT_FLOOR } from "../../src/lib/floor.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });
const M = "/v3/merchants/M1", ORIGIN = "https://eatperfetto.com";
let clover, env, owner, staff, now, n;

const plate = (name, more = {}) => ({ id: `L${++n}`, name, price: 2000, ...more });
const order = (id, title, lines, more = {}) => ({ id, title, state: "open", total: 4000, createdTime: Date.parse(now) - 2 * 60e3, device: { id: "FLEX" }, lineItems: { elements: lines }, ...more });
const paid = (o) => { o.paymentState = "PAID"; o.payments = { elements: [{ id: `P${o.id}`, amount: o.total, result: "SUCCESS", createdTime: Date.parse(now) }] }; };
const wait = (min) => { now = new Date(Date.parse(now) + min * 60e3).toISOString(); env.TEST_NOW = now; };

globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url), method = opts.method || "GET", body = opts.body ? JSON.parse(opts.body) : null, path = u.pathname.replace(M, "");
  const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
  if (!u.href.startsWith("https://clover.test")) return json({});
  clover.calls.push(`${method} ${path}`);
  if (clover.fail?.(method, path)) return json({ message: "Clover is down" }, 500);
  const one = /^\/orders\/([^/]+)$/.exec(path), lines = /^\/orders\/([^/]+)\/bulk_line_items$/.exec(path), print = /^\/print_event\/(.+)$/.exec(path);
  if (path === "/orders" && method === "GET") return json({ elements: Number(u.searchParams.get("offset")) ? [] : clover.orders });
  if (path === "/orders") { const o = { id: `T${++n}`, createdTime: Date.parse(now), lineItems: { elements: [] }, ...body }; clover.orders.push(o); return json(o); }
  if (lines) { clover.orders.find((o) => o.id === lines[1]).lineItems.elements.push(...body.items.map((i) => ({ id: `L${++n}`, ...i }))); return json({}); }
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
  await refused({ action: "settings", wait: 7 }, /Choose the minutes/, owner);
  const s = await act({ action: "settings", wait: 30, bare: false, push: true, way: "whole", flex: "FLEX" }, owner);
  assert.deepEqual([s.settings.wait, s.settings.bare, s.settings.push, s.settings.way, s.settings.flex], [30, false, true, "whole", "FLEX"]);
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
  assert.deepEqual(s.tickets.map((t) => [t.name, t.status, t.added, t.items.length]), [["Table 4", "new", false, 2]]);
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

test("from seated to paid: the table frees itself", async () => {
  await act({ action: "seat", table: "4", party: 3 });
  await refused({ action: "seat", table: "4", party: 2 }, /already has guests/);
  await refused({ action: "seat", table: "5", party: 0 }, /How many/);
  wait(5);
  clover.orders = [order("A", "4", [plate("Lasagna")])];
  let s = await act({ action: "print", order: "A", lines: (await look()).checks[0].lines[0].ids });
  await refused({ action: "clear", table: "4" }, /open check/);
  s = await act({ action: "ticket", ticket: s.tickets[0].id, status: "ready" });
  assert.equal(s.tickets[0].status, "ready");
  s = await act({ action: "ticket", ticket: s.tickets[0].id, status: "served" });
  assert.equal(seat(s, "4").party, 3);
  wait(20); paid(clover.orders[0]);
  s = await look();
  assert.deepEqual([seat(s, "4"), s.tickets.length, s.paid.map((p) => p.tables)], [undefined, 0, [["4"]]]);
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
