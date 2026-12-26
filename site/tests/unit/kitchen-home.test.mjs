import test from "node:test";
import assert from "node:assert/strict";
import { boardTime, prepList, comingUp, greeting, needsYou, nextCatering } from "../../src/lib/kitchen-home.js";
import { findTasks, TASKS } from "../../src/lib/kitchen-tasks.js";

const order = (x = {}) => ({ id: 1, number: "P-1001", name: "Maria", status: "new", pickup_time: "17:15", ...x });
const state = (x = {}) => ({
  orders: [], requests: [], live: { paused: false }, slots: { open: true }, soups: { tonight: "Minestrone" },
  timesheet: { missing: 0 }, reservations: { requests: 0, unseen: [], unseenCount: 0 }, ...x,
});
const ids = (s) => needsYou(s).map((n) => n.id);

test("greeting follows the clock", () => {
  assert.equal(greeting(8 * 60), "Good morning");
  assert.equal(greeting(12 * 60), "Good afternoon");
  assert.equal(greeting(17 * 60), "Good evening");
});

test("nothing waiting: nothing needs the owners", () => assert.deepEqual(needsYou(state()), []));

test("the pressing things come first, and each has its button", () => {
  const list = needsYou(state({
    orders: [
      order(), order({ id: 2, number: "P-1002", name: "Greg", pickup_time: "17:00", printed: "sent" }),
      order({ id: 3, status: "cancelled", refund_error: "declined" }), order({ id: 4, delivery: { status: "to_book" } }), order({ id: 5, printed: "failed" }),
    ],
    live: { paused: true }, soups: { tonight: null }, timesheet: { missing: 2 },
    requests: [{ id: 9, status: "new", kind: "event", name: "Ana", guests: 40, event_date: "2027-01-16" }, { id: 10, status: "done", kind: "event", name: "Old", guests: 4, event_date: "2027-01-16" }],
    reservations: { requests: 1, unseen: [{ id: 1, text: "New reservation R-1: Al" }, { id: 2, text: "Reservation request R-2: Rosa" }], unseenCount: 2 },
  }));
  assert.deepEqual(list.map((n) => n.id), ["delivery-4", "refund-3", "print-5", "paused", "orders", "request-9", "big-parties", "clock-outs", "new-reservations", "soup"]);
  assert.match(list.find((n) => n.id === "orders").detail, /^Next: Greg at 5:00 PM/);
  assert.equal(list.find((n) => n.id === "new-reservations").title, "1 new reservation"); // the request is its own line
  for (const n of list) assert.ok(n.button && n.title && n.detail && (n.go || n.action), n.id);
});

test("the soup isn't asked for when there's no ordering tonight", () => assert.deepEqual(ids(state({ soups: { tonight: null }, slots: { open: false } })), []));
test("a delivery that's cancelled or handed over needs no driver", () => {
  for (const status of ["cancelled", "picked_up"]) assert.deepEqual(ids(state({ orders: [order({ status, delivery: { status: "to_book" } })] })), []);
});

test("coming up: orders and tables together, by time", () => {
  const list = comingUp(state({ orders: [order({ status: "ready" }), order({ id: 2, name: "Late", pickup_time: "16:30" }), order({ id: 3, status: "picked_up" })] }),
    [{ id: 1, status: "booked", time: "17:00", label: "5:00 PM", name: "Dana", party: 2 }, { id: 2, status: "seated", time: "16:30", label: "4:30 PM", name: "In", party: 2 }], 16 * 60 + 45);
  assert.deepEqual(list.map((x) => x.name), ["Late", "Dana", "Maria"]);
  assert.deepEqual(list.map((x) => x.late), [true, false, false]);
});

test("the next catering job: the soonest still to come, and how many after it", () => {
  const job = (id, event_date, status = "confirmed") => ({ id, event_date, status });
  const next = nextCatering({ today: "2026-12-16", requests: [job(1, "2026-12-30"), job(2, "2026-12-01"), job(3, "2026-12-18", "declined"), job(4, "2026-12-19", "new"), job(5, "2026-12-19")] });
  assert.deepEqual([next.request.id, next.more], [4, 2]);
  assert.equal(nextCatering({ today: "2026-12-16", requests: [job(2, "2026-12-01")] }), null);
});

test("find anything: people's own words", () => {
  const first = (q) => findTasks(q)[0]?.do;
  assert.equal(first("holiday"), "Close for a holiday or vacation");
  assert.equal(first("how much money did we make"), undefined); // every word has to mean something here
  assert.equal(first("money"), "See sales");
  assert.equal(first("change the price of a dish"), "Change a dish: name, description or price");
  assert.equal(first("ran out"), "Mark a dish sold out tonight");
  assert.equal(first("payroll"), "See employees' hours and pay");
  assert.equal(first("specials"), "Set tonight's specials");
  assert.equal(first("friday special"), "Plan a special for another night");
  assert.equal(first("door"), "Check guests in at the door");
  assert.equal(first("limited menu"), "Switch to the limited menu");
  assert.equal(first("what sells best"), undefined); // a question: the answer comes instead
  assert.equal(first("wifi"), undefined);
  assert.equal(findTasks("").length, TASKS.length);
  assert.equal(new Set(TASKS.map((t) => t.do)).size, TASKS.length);
});

test("the kitchen board: the time left in words and color, and how much of each dish to make", () => {
  const o = (pickup_time, status = "new", items = []) => ({ pickup_time, status, items });
  assert.deepEqual(boardTime(o("18:00"), 17 * 60 + 20), { tone: "calm", text: "in 40 min" });
  assert.deepEqual(boardTime(o("18:00"), 17 * 60 + 50), { tone: "soon", text: "in 10 min" });
  assert.deepEqual(boardTime(o("18:00"), 18 * 60), { tone: "soon", text: "due now" });
  assert.deepEqual(boardTime(o("18:00"), 18 * 60 + 5), { tone: "late", text: "5 min late" });
  assert.deepEqual(boardTime(o("19:15"), 17 * 60), { tone: "calm", text: "in 2 hr 15 min" });
  assert.deepEqual(prepList([o("18:00", "new", [{ name: "Lasagna", qty: 2 }, { name: "Caesar Salad", qty: 1 }]), o("18:15", "new", [{ name: "Lasagna", qty: 1 }]), o("17:00", "ready", [{ name: "Tiramisu", qty: 4 }])]),
    [{ name: "Lasagna", qty: 3 }, { name: "Caesar Salad", qty: 1 }]);
});
