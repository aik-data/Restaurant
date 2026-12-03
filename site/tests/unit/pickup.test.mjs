/*
 * Online pickup orders (src/lib/pickup.js): the pickup menu, which times can
 * be chosen, and the totals. December 2026 is Pacific Standard Time (UTC-8).
 * Run with: npm run test:unit
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PERFETTO as D } from "../../src/lib/menu-data.js";
import { pickupMenu, pickupSlots, pickupTotals, liveSchedule, hoursOn, slug } from "../../src/lib/pickup.js";

const at = (local) => new Date(local + "-08:00");
const times = (r) => r.slots.map((s) => s.time);

test("pickup menu: priced dishes only, no alcohol, tonight's special first", () => {
  const menu = pickupMenu(D, { special: { name: "Osso Buco", desc: "Braised veal shank", price: 32 } });
  const items = menu.flatMap((s) => s.items);
  assert.equal(menu[0].id, "special");
  assert.equal(items[0].name, "Osso Buco");
  assert.ok(items.some((i) => i.name === "Bolognese Lasagna" && i.price === 26));
  assert.ok(!items.some((i) => /Chianti|Imported Beer|House Wine|Prosecco/.test(i.name)), "no alcohol");
  assert.ok(!items.some((i) => i.name === "Tiramisu"), "no unpriced dishes");
  assert.ok(items.some((i) => i.name === "Fresh Cinnamon Iced Tea"), "soft drinks stay");
  assert.equal(slug("Chicken a la Cacciatore"), "chicken-a-la-cacciatore");
});

test("pickup times: as soon as possible, then 4:30 to 7:30 every 15 minutes, at least 30 minutes out", () => {
  let r = pickupSlots(D, {}, at("2026-12-01T15:00")); // Tuesday afternoon, before opening
  assert.equal(r.open, true);
  assert.deepEqual(r.asap, { time: "16:30", label: "4:30 PM" }, "as soon as possible = opening time");
  assert.equal(times(r)[0], "16:45", "later times start after the as-soon-as-possible time");
  assert.equal(times(r).at(-1), "19:30");
  assert.equal(r.slots.length, 12);
  r = pickupSlots(D, {}, at("2026-12-01T17:07"));
  assert.equal(r.asap.time, "17:40", "now + 30 minutes, rounded up to 5");
  assert.equal(times(r)[0], "17:45");
  r = pickupSlots(D, {}, at("2026-12-01T18:01"));
  assert.equal(r.asap.time, "18:35");
  assert.equal(times(r)[0], "18:45");
  r = pickupSlots(D, {}, at("2026-12-01T19:10"));
  assert.equal(r.reason, "done");
  assert.match(r.message, /opens again tomorrow at 4:30 PM/);
});

test("closed days, pause, busy mode, special hours and full slots", () => {
  let r = pickupSlots(D, {}, at("2026-12-06T15:00")); // Sunday
  assert.equal(r.reason, "closed");
  assert.match(r.message, /Tuesday at 4:30 PM/);
  r = pickupSlots(D, { paused: true }, at("2026-12-01T15:00"));
  assert.equal(r.reason, "paused");
  r = pickupSlots(D, { busyMinutes: 60 }, at("2026-12-01T17:00"));
  assert.equal(r.asap.time, "18:00");
  assert.equal(times(r)[0], "18:15");
  assert.equal(r.busy, true);
  assert.match(r.readyText, /60 minutes/);
  const xmas = { closures: [{ id: "a", start: "2026-12-24", type: "hours", open: "16:30", close: "18:00" }, { id: "b", start: "2026-12-25", end: "2026-12-26", type: "closed" }] };
  r = pickupSlots(D, xmas, at("2026-12-24T15:00"));
  assert.equal(times(r).at(-1), "17:30");
  r = pickupSlots(D, xmas, at("2026-12-26T15:00"));
  assert.equal(r.reason, "closed");
  assert.match(r.message, /Tuesday/);
  // 4:30 is full, so "as soon as possible" moves to 4:45, the first time with room
  r = pickupSlots(D, { slotLimit: 2, counts: { "16:30": 2, "16:45": 1 } }, at("2026-12-01T15:00"));
  assert.equal(r.asap.time, "16:45");
  assert.equal(times(r)[0], "17:00");
  // an as-soon-as-possible order at 5:40 counts toward 5:45
  r = pickupSlots(D, { slotLimit: 2, counts: { "17:40": 1, "17:45": 1 } }, at("2026-12-01T15:00"));
  assert.equal(r.slots.find((s) => s.time === "17:45").full, true);
  assert.equal(r.slots.find((s) => s.time === "18:00").full, false);
});

test("closures fold into the schedule for the open/closed line", () => {
  const s = liveSchedule(D.info.schedule, { closures: [{ start: "2026-12-24", type: "hours", open: "16:30", close: "18:00" }, { start: "2026-12-25", end: "2026-12-27", type: "closed" }] });
  assert.deepEqual(s.hours["2026-12-24"], { open: "16:30", close: "18:00" });
  assert.ok(["2026-12-25", "2026-12-26", "2026-12-27"].every((d) => s.closed.includes(d)));
  assert.equal(hoursOn("2026-12-07", D.info.schedule, { closures: [{ start: "2026-12-07", type: "hours", open: "12:00", close: "15:00" }] }).open, "12:00", "special hours can open a Monday");
});

test("totals: subtotal, 8.25% tax in whole cents, tip, sold-out dishes refused", () => {
  const r = pickupTotals(D, {}, [{ id: "bolognese-lasagna", qty: 2 }, { id: "caesar-salad", qty: 1 }], { kind: "percent", value: 18 });
  assert.deepEqual(r.problems, []);
  assert.equal(r.subtotal, 66);
  assert.equal(r.tax, 5.45);
  assert.equal(r.tip, 11.88);
  assert.equal(r.total, 83.33);
  assert.equal(pickupTotals(D, {}, [{ id: "bolognese-lasagna", qty: 1 }], { kind: "amount", value: 5 }).total, 33.15);
  assert.equal(pickupTotals(D, {}, [{ id: "bolognese-lasagna", qty: 1 }], { kind: "percent", value: 99 }).tip, 0, "only the offered tip percents");
  const sold = pickupTotals(D, { soldOut: ["bolognese-lasagna"] }, [{ id: "bolognese-lasagna", qty: 1 }], null);
  assert.match(sold.problems[0], /sold out/);
  assert.match(pickupTotals(D, {}, [{ id: "house-wine", qty: 1 }], null).problems[0], /isn't on tonight's menu/);
  assert.match(pickupTotals(D, {}, [{ id: "caesar-salad", qty: 0 }], null).problems[0], /between 1 and 20/);
});

test("totals: the same dish listed twice counts as one line, so the 20-per-dish limit holds", () => {
  const twice = pickupTotals(D, {}, [{ id: "caesar-salad", qty: 2 }, { id: "caesar-salad", qty: 3 }], null);
  assert.deepEqual(twice.problems, []);
  assert.deepEqual(twice.lines.map((l) => [l.id, l.qty]), [["caesar-salad", 5]]);
  assert.match(pickupTotals(D, {}, [{ id: "bolognese-lasagna", qty: 20 }, { id: "bolognese-lasagna", qty: 20 }], null).problems[0], /between 1 and 20 of Bolognese Lasagna/);
  const many = Array.from({ length: 60 }, () => ({ id: "caesar-salad", qty: 1 }));
  assert.match(pickupTotals(D, {}, many, null).problems[0], /between 1 and 20/);
  assert.match(pickupTotals(D, {}, Array.from({ length: 101 }, () => ({ id: "caesar-salad", qty: 1 })), null).problems[0], /too big/);
});

test("totals: a tip that rounds to nothing says No tip", () => {
  const r = pickupTotals(D, {}, [{ id: "caesar-salad", qty: 1 }], { kind: "amount", value: 0.001 });
  assert.equal(r.tip, 0);
  assert.equal(r.tipLabel, "No tip");
  assert.equal(pickupTotals(D, {}, [{ id: "caesar-salad", qty: 1 }], { kind: "amount", value: 1e9 }).tip, 500, "capped at $500");
});
