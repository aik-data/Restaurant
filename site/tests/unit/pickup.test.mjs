/*
 * Online pickup orders (src/lib/pickup.js): the pickup menu, which times can
 * be chosen, and the totals. December 2026 is Pacific Standard Time (UTC-8).
 * Run with: npm run test:unit
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PERFETTO as D } from "../../src/lib/menu-data.js";
import { PRICED } from "../clover-prices.mjs";
import { pickupMenu, pickupSlots, deliveryTimes, deliveryTimeFor, travelMinutes, pickupTotals, liveSchedule, hoursOn, slug, optionsText, customerOptionsText, comesWithText, isIncludedDish, lineKey, parseLineKey, pickupFocus, orderingStatus, orderingHours, pickupHours, daysText, needsDressing, dressingText, sideText, sidesWords, isSoupDish } from "../../src/lib/pickup.js";
import { withMenu } from "../../src/lib/menu-live.js";
import { CLOVER_PRICES } from "../clover-prices.mjs";

const at = (local) => new Date(local + "-08:00");
const times = (r) => r.slots.map((s) => s.time);

test("pickup menu: priced dishes only, no alcohol, tonight's special first", () => {
  const menu = pickupMenu(D, { ...PRICED, special: { name: "Osso Buco", desc: "Braised veal shank", price: 32 } });
  const items = menu.flatMap((s) => s.items);
  assert.equal(menu[0].id, "special");
  assert.equal(items[0].name, "Osso Buco");
  assert.ok(items.some((i) => i.name === "Bolognese Lasagna" && i.price === 26));
  assert.ok(!items.some((i) => /Chianti|Imported Beer|House Wine|Prosecco/.test(i.name)), "no alcohol");
  assert.ok(!items.some((i) => i.name === "Tiramisu"), "no unpriced dishes");
  // Every price comes from Clover (live.menu): with none, only tonight's special can be ordered
  assert.deepEqual(pickupMenu(D, { special: { name: "Osso Buco", price: 32 } }).flatMap((s) => s.items).map((i) => i.name), ["Osso Buco"]);
  assert.match(pickupTotals(D, {}, [{ id: "caesar-salad", qty: 1 }], null).problems[0], /isn't on tonight's menu/);
  assert.ok(items.some((i) => i.name === "Fresh Cinnamon Iced Tea"), "soft drinks stay");
  assert.equal(slug("Chicken a la Cacciatore"), "chicken-a-la-cacciatore");
});

test("pickup times: as soon as possible, then 4:30 to 8:00 every 15 minutes, at least 30 minutes out (orders until 7:30)", () => {
  let r = pickupSlots(D, {}, at("2026-12-01T15:00")); // Tuesday afternoon, before opening
  assert.equal(r.open, true);
  assert.deepEqual(r.asap, { time: "16:30", label: "4:30 PM" }, "as soon as possible = opening time");
  assert.equal(times(r)[0], "16:45", "later times start after the as-soon-as-possible time");
  assert.equal(times(r).at(-1), "20:00");
  assert.equal(r.slots.length, 14);
  r = pickupSlots(D, {}, at("2026-12-01T17:07"));
  assert.equal(r.asap.time, "17:40", "now + 30 minutes, rounded up to 5");
  assert.equal(times(r)[0], "17:45");
  r = pickupSlots(D, {}, at("2026-12-01T18:01"));
  assert.equal(r.asap.time, "18:35");
  assert.equal(times(r)[0], "18:45");
  r = pickupSlots(D, {}, at("2026-12-01T19:30"));
  assert.deepEqual([r.open, r.asap.time, r.slots.length], [true, "20:00", 0], "7:30 is the last order, for 8:00");
  r = pickupSlots(D, {}, at("2026-12-01T19:31"));
  assert.equal(r.reason, "done");
  assert.equal(r.message, "Online ordering is closed for tonight. Online ordering opens again at midnight tonight, for pickup tomorrow from 4:30 PM.");
});

test("closed days, pause, busy mode, special hours and full slots", () => {
  let r = pickupSlots(D, {}, at("2026-12-06T15:00")); // Sunday
  assert.equal(r.reason, "closed");
  assert.equal(r.message, "We're closed today. Online ordering opens again Tuesday at 12:00 AM, for pickup from 4:30 PM.");
  // Monday night: it opens at midnight, and from 12:00 AM Tuesday orders are taken for that evening
  r = pickupSlots(D, {}, at("2026-12-07T23:59"));
  assert.equal(r.message, "We're closed today. Online ordering opens again at midnight tonight, for pickup tomorrow from 4:30 PM.");
  r = pickupSlots(D, {}, at("2026-12-08T00:00"));
  assert.deepEqual([r.open, r.reason, r.asap.time, times(r).at(-1)], [true, "", "16:30", "20:00"], "open from midnight the day it reopens");
  assert.equal(orderingStatus(D, {}, at("2026-12-08T00:00")).detail, "Order ahead now for pickup from 4:30 PM tonight. Taking orders until 7:30 PM.");
  r = pickupSlots(D, { paused: true }, at("2026-12-01T15:00"));
  assert.equal(r.reason, "paused");
  r = pickupSlots(D, { busyMinutes: 60 }, at("2026-12-01T17:00"));
  assert.equal(r.asap.time, "18:00");
  assert.equal(times(r)[0], "18:15");
  assert.equal(r.busy, true);
  assert.match(r.readyText, /60 minutes/);
  const xmas = { closures: [{ id: "a", start: "2026-12-24", type: "hours", open: "16:30", close: "18:00" }, { id: "b", start: "2026-12-25", end: "2026-12-26", type: "closed" }] };
  r = pickupSlots(D, xmas, at("2026-12-24T15:00"));
  assert.equal(times(r).at(-1), "18:00", "special hours: pickups until closing, as on a regular night");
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

test("the sandbox takes orders at any hour, any day (live.anyTime); the live site never does", () => {
  const any = { anyTime: true };
  // Sunday 6 AM, a closed day: open, as soon as possible in 30 minutes, pickups until 11:45 PM
  let r = pickupSlots(D, any, at("2026-12-06T06:00"));
  assert.deepEqual([r.open, r.reason, r.asap.time, times(r)[0], times(r).at(-1)], [true, "", "06:30", "06:45", "23:45"]);
  assert.match(orderingStatus(D, any, at("2026-12-06T06:00")).detail, /^Earliest pickup about 6:30 AM\. Taking orders until 11:15 PM\. \(Sandbox: open any time, for testing\.\)$/);
  assert.equal(pickupFocus(D, any, at("2026-12-06T06:00")), true);
  // A closed holiday and late on a regular night: still open
  r = pickupSlots(D, { ...any, closures: [{ id: "c", start: "2026-12-25", type: "closed" }] }, at("2026-12-25T21:00"));
  assert.deepEqual([r.open, r.asap.time], [true, "21:30"]);
  // Pause and busy mode still work, so they can be tried out too
  assert.equal(pickupSlots(D, { ...any, paused: true }, at("2026-12-06T06:00")).reason, "paused");
  assert.equal(pickupSlots(D, { ...any, busyMinutes: 60 }, at("2026-12-06T06:00")).asap.time, "07:00");
  // Too late for the last pickup (orders never run past midnight)
  assert.equal(pickupSlots(D, any, at("2026-12-06T23:30")).reason, "done");
  // Without it: closed
  assert.equal(pickupSlots(D, {}, at("2026-12-06T06:00")).reason, "closed");
});

test("closures fold into the schedule for the open/closed line", () => {
  const s = liveSchedule(D.info.schedule, { closures: [{ start: "2026-12-24", type: "hours", open: "16:30", close: "18:00" }, { start: "2026-12-25", end: "2026-12-27", type: "closed" }] });
  assert.deepEqual(s.hours["2026-12-24"], { open: "16:30", close: "18:00" });
  assert.ok(["2026-12-25", "2026-12-26", "2026-12-27"].every((d) => s.closed.includes(d)));
  assert.equal(hoursOn("2026-12-07", D.info.schedule, { closures: [{ start: "2026-12-07", type: "hours", open: "12:00", close: "15:00" }] }).open, "12:00", "special hours can open a Monday");
});

test("totals: subtotal, 8.25% tax in whole cents, tip, sold-out dishes refused", () => {
  const r = pickupTotals(D, PRICED, [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }], { kind: "percent", value: 18 });
  assert.deepEqual(r.problems, []);
  assert.equal(r.subtotal, 66);
  assert.equal(r.tax, 5.45);
  assert.equal(r.tip, 11.88);
  assert.equal(r.total, 83.33);
  assert.equal(pickupTotals(D, PRICED, [{ id: "bolognese-lasagna", qty: 1, side: "Soup" }], { kind: "amount", value: 5 }).total, 33.15);
  assert.equal(pickupTotals(D, PRICED, [{ id: "bolognese-lasagna", qty: 1, side: "Soup" }], { kind: "percent", value: 99 }).tip, 0, "only the offered tip percents");
  const sold = pickupTotals(D, { ...PRICED, soldOut: ["bolognese-lasagna"] }, [{ id: "bolognese-lasagna", qty: 1, side: "Soup" }], null);
  assert.match(sold.problems[0], /sold out/);
  assert.match(pickupTotals(D, PRICED, [{ id: "house-wine", qty: 1 }], null).problems[0], /isn't on tonight's menu/);
  assert.match(pickupTotals(D, PRICED, [{ id: "caesar-salad", qty: 0 }], null).problems[0], /between 1 and 20/);
});

test("totals: the same dish listed twice counts as one line, so the 20-per-dish limit holds", () => {
  const twice = pickupTotals(D, PRICED, [{ id: "caesar-salad", qty: 2 }, { id: "caesar-salad", qty: 3 }], null);
  assert.deepEqual(twice.problems, []);
  assert.deepEqual(twice.lines.map((l) => [l.id, l.qty]), [["caesar-salad", 5]]);
  assert.match(pickupTotals(D, PRICED, [{ id: "bolognese-lasagna", qty: 20, side: "Soup" }, { id: "bolognese-lasagna", qty: 20, side: "Soup" }], null).problems[0], /between 1 and 20 of Bolognese Lasagna/);
  const many = Array.from({ length: 60 }, () => ({ id: "caesar-salad", qty: 1 }));
  assert.match(pickupTotals(D, PRICED, many, null).problems[0], /between 1 and 20/);
  assert.match(pickupTotals(D, PRICED, Array.from({ length: 101 }, () => ({ id: "caesar-salad", qty: 1 })), null).problems[0], /too big/);
});

test("totals: a tip that rounds to nothing says No tip", () => {
  const r = pickupTotals(D, PRICED, [{ id: "caesar-salad", qty: 1 }], { kind: "amount", value: 0.001 });
  assert.equal(r.tip, 0);
  assert.equal(r.tipLabel, "No tip");
  assert.equal(pickupTotals(D, PRICED, [{ id: "caesar-salad", qty: 1 }], { kind: "amount", value: 1e9 }).tip, 500, "capped at $500");
});

test("entrées and pasta: salad or soup is required, chicken and shrimp add to the price", () => {
  const dish = pickupMenu(D, PRICED).flatMap((s) => s.items).find((i) => i.id === "chicken-marsala");
  assert.deepEqual(dish.sides, ["House salad", "Caesar salad", "Soup"]);
  assert.deepEqual(dish.addOns.map((a) => [a.id, a.price]), [["chicken", 6], ["shrimp", 8]]);
  assert.equal(pickupMenu(D, PRICED).flatMap((s) => s.items).find((i) => i.id === "caesar-salad").sides, undefined, "salads don't come with a side");
  assert.deepEqual(pickupMenu(D, PRICED).flatMap((s) => s.items).find((i) => i.id === "eggplant-parmesan").addOns.map((a) => a.id), ["chicken", "shrimp", "pasta"], "a dish's own extras come after the section's");

  assert.match(pickupTotals(D, PRICED, [{ id: "chicken-marsala", qty: 1 }], null).problems[0], /Please choose house salad, Caesar salad or soup with Chicken Marsala/);
  assert.match(pickupTotals(D, PRICED, [{ id: "chicken-marsala", qty: 1, side: "Fries" }], null).problems[0], /house salad, Caesar salad or soup/);
  assert.match(pickupTotals(D, PRICED, [{ id: "chicken-marsala", qty: 1, side: "Soup", addOns: ["lobster"] }], null).problems[0], /extras you chose for Chicken Marsala/);
  assert.match(pickupTotals(D, PRICED, [{ id: "chicken-marsala", qty: 1, side: "Soup", addOns: "chicken" }], null).problems[0], /extras/);
  assert.match(pickupTotals(D, PRICED, [{ id: "chicken-marsala", qty: 1, side: "Soup", addOns: ["pasta"] }], null).problems[0], /extras/, "pasta is only for the eggplant");

  const r = pickupTotals(D, PRICED, [
    { id: "chicken-marsala", qty: 2, side: "Soup", addOns: ["shrimp", "chicken", "shrimp"] },
    { id: "chicken-marsala", qty: 1, side: "House salad", dressing: "Ranch" },
    { id: "chicken-marsala", qty: 1, side: "Soup", addOns: ["chicken", "shrimp"] },
    { id: "caesar-salad", qty: 1, side: "Soup", addOns: [] },
  ], { kind: "none" });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.lines.map((l) => [l.key, l.qty, l.price, l.amount]), [
    ["chicken-marsala~Soup~chicken,shrimp", 3, 41, 123],
    ["chicken-marsala~House salad~~Ranch", 1, 27, 27],
    ["caesar-salad", 1, 14, 14],
  ]);
  assert.equal(r.lines[0].side, "Soup");
  assert.deepEqual(r.lines[0].addOns.map((a) => a.name), ["Chicken", "Shrimp"], "in menu order, each once");
  assert.equal(r.lines[2].side, undefined, "a side sent with a salad is ignored");
  assert.equal(r.subtotal, 164);
  assert.equal(optionsText(r.lines[0]), "Soup · add chicken, shrimp");
  assert.equal(optionsText(r.lines[2]), "");
  assert.equal(optionsText({ name: "Old order line" }), "", "orders from before options still read fine");

  const over = pickupTotals(D, PRICED, [{ id: "chicken-marsala", qty: 15, side: "Soup" }, { id: "chicken-marsala", qty: 6, side: "House salad", dressing: "Caesar" }], null);
  assert.deepEqual(over.problems, ["Please choose between 1 and 20 of Chicken Marsala."], "the 20 limit counts every way of ordering a dish, said once");
  const sold = pickupTotals(D, { ...PRICED, soldOut: ["chicken-marsala"] }, [{ id: "chicken-marsala", qty: 1, side: "Soup" }, { id: "chicken-marsala", qty: 1, side: "House salad", dressing: "Ranch" }], null);
  assert.equal(sold.problems.length, 1);
});

test("cart keys: one line per way of ordering a dish", () => {
  assert.equal(lineKey("caesar-salad"), "caesar-salad");
  assert.equal(lineKey("chicken-marsala", "Soup", ["shrimp", "chicken"]), "chicken-marsala~Soup~chicken,shrimp");
  assert.deepEqual(parseLineKey("chicken-marsala~Soup~chicken,shrimp"), { id: "chicken-marsala", side: "Soup", addOns: ["chicken", "shrimp"], dressing: "", gf: false });
  assert.deepEqual(parseLineKey("chicken-marsala~House salad~"), { id: "chicken-marsala", side: "House salad", addOns: [], dressing: "", gf: false }, "a cart saved before dressings still reads");
  assert.deepEqual(parseLineKey("caesar-salad"), { id: "caesar-salad", side: "", addOns: [], dressing: "", gf: false });
  // With a dressing: the house salad's, or a salad's own
  assert.equal(lineKey("chicken-marsala", "House salad", ["chicken"], "Blue cheese"), "chicken-marsala~House salad~chicken~Blue cheese");
  assert.equal(lineKey("house-salad", "", [], "Ranch"), "house-salad~~~Ranch");
  assert.deepEqual(parseLineKey("house-salad~~~Ranch"), { id: "house-salad", side: "", addOns: [], dressing: "Ranch", gf: false });
  assert.deepEqual(parseLineKey(lineKey("chicken-marsala", "House salad", [], "Oil, vinegar")), { id: "chicken-marsala", side: "House salad", addOns: [], dressing: "Oil, vinegar", gf: false });
  // Made gluten-free
  assert.equal(lineKey("chicken-marsala", "Soup", [], "", true), "chicken-marsala~Soup~~~gf");
  assert.deepEqual(parseLineKey(lineKey("chicken-marsala", "House salad", ["chicken"], "Ranch", true)), { id: "chicken-marsala", side: "House salad", addOns: ["chicken"], dressing: "Ranch", gf: true });
});

test("salad dressings: chosen with the house salad an entrée comes with, and with the salads that come with a choice", () => {
  const item = (live, id) => pickupMenu(D, live).flatMap((s) => s.items).find((i) => i.id === id);
  const all = ["Sweet Italian", "Ranch", "Balsamic vinegar", "Caesar", "Blue cheese"];
  // menu-data.js's: the house salad side, and every salad but the Caesar (it's tossed in Caesar dressing)
  const marsala = item(PRICED, "chicken-marsala");
  assert.deepEqual([marsala.dressings, marsala.dressingWith], [all, "House salad"]);
  assert.deepEqual([item(PRICED, "house-salad").dressings, item(PRICED, "house-salad").dressingWith], [all, undefined]);
  assert.equal(item(PRICED, "caesar-salad").dressings, undefined);
  assert.equal(item(PRICED, "tiramisu"), undefined, "no price, not on the pickup page");
  assert.equal(needsDressing(marsala, "House salad"), true);
  assert.equal(needsDressing(marsala, "Soup"), false);
  assert.equal(needsDressing(item(PRICED, "house-salad"), ""), true);

  // Required, and only the ones offered
  assert.deepEqual(pickupTotals(D, PRICED, [{ id: "chicken-marsala", qty: 1, side: "House salad" }], null).problems, ["Please choose a dressing for the house salad with Chicken Marsala."]);
  assert.deepEqual(pickupTotals(D, PRICED, [{ id: "chicken-marsala", qty: 1, side: "House salad", dressing: "Thousand Island" }], null).problems, ["Please choose a dressing for the house salad with Chicken Marsala."]);
  assert.deepEqual(pickupTotals(D, PRICED, [{ id: "house-salad", qty: 1 }], null).problems, ["Please choose a dressing for House Salad."]);
  const r = pickupTotals(D, PRICED, [
    { id: "chicken-marsala", qty: 1, side: "House salad", dressing: "Blue cheese", addOns: ["chicken"] },
    { id: "chicken-marsala", qty: 1, side: "Soup", dressing: "Ranch" },
    { id: "house-salad", qty: 2, dressing: "Ranch" },
    { id: "caesar-salad", qty: 1, dressing: "Ranch" },
  ], null);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.lines.map((l) => [l.key, l.dressing]), [
    ["chicken-marsala~House salad~chicken~Blue cheese", "Blue cheese"],
    ["chicken-marsala~Soup~", undefined],
    ["house-salad~~~Ranch", "Ranch"],
    ["caesar-salad", undefined],
  ], "a dressing is kept only where one is chosen");
  assert.equal(r.subtotal, 27 + 6 + 27 + 28 + 14);
  assert.equal(optionsText(r.lines[0]), "House salad · Blue cheese dressing · add chicken");
  assert.equal(optionsText(r.lines[2]), "Ranch dressing");
  assert.equal(dressingText("Honey mustard dressing"), "Honey mustard dressing");

  // The owners' list and salads (the overlay): the Caesar comes with a choice now, the house salad doesn't
  const mine = { menu: { ...CLOVER_PRICES, dressings: { names: ["Ranch", "Honey mustard"], dishes: ["caesar-salad"] } } };
  assert.deepEqual(item(mine, "caesar-salad").dressings, ["Ranch", "Honey mustard"]);
  assert.equal(item(mine, "house-salad").dressings, undefined);
  assert.deepEqual(item(mine, "chicken-marsala").dressings, ["Ranch", "Honey mustard"]);
  assert.match(pickupTotals(D, mine, [{ id: "chicken-marsala", qty: 1, side: "House salad", dressing: "Blue cheese" }], null).problems[0], /choose a dressing/);
  // None offered: nothing to choose, anywhere
  const none = { menu: { ...CLOVER_PRICES, dressings: { names: [], dishes: ["house-salad"] } } };
  assert.equal(item(none, "chicken-marsala").dressings, undefined);
  assert.equal(item(none, "house-salad").dressings, undefined);
  assert.deepEqual(pickupTotals(D, none, [{ id: "chicken-marsala", qty: 1, side: "House salad" }, { id: "house-salad", qty: 1 }], null).problems, []);

  // The menu says so: under Salads while most of them come with a choice, else after the dish
  const salads = (live) => withMenu(D, live?.menu || null, "menu").menu.find((s) => s.id === "salads");
  assert.equal(salads(null).subtitle, "Dressings: Sweet Italian, Ranch, Balsamic vinegar, Caesar or Blue cheese", "the static page too");
  assert.equal(salads(PRICED).subtitle, "Dressings: Sweet Italian, Ranch, Balsamic vinegar, Caesar or Blue cheese");
  assert.equal(salads(mine).subtitle, undefined);
  assert.match(salads(mine).items.find((i) => i.id === "caesar-salad").desc, /Parmesan\. Choice of dressing\.$/);
  assert.equal(salads(none).subtitle, undefined);
});

test("the home page leads with pickup while online ordering is open, from an hour before opening", () => {
  const focus = (local, live = {}) => pickupFocus(D, live, at(local));
  assert.equal(focus("2026-12-01T10:00"), false, "Tuesday morning: catering and private parties");
  assert.equal(focus("2026-12-01T15:29"), false);
  assert.equal(focus("2026-12-01T15:30"), true, "an hour before opening");
  assert.equal(focus("2026-12-01T18:30"), true);
  assert.equal(focus("2026-12-01T19:30"), true, "8:00 is still possible");
  assert.equal(focus("2026-12-01T19:31"), false, "too late for the last pickup");
  assert.equal(focus("2026-12-07T17:00"), false, "Monday: closed");
  assert.equal(focus("2026-12-01T17:00", { paused: true }), false, "paused in the kitchen app");
  assert.equal(focus("2026-12-24T17:00", { closures: [{ start: "2026-12-24", type: "closed" }] }), false, "a holiday");
  assert.equal(focus("2026-12-24T11:30", { closures: [{ start: "2026-12-24", type: "hours", open: "12:00", close: "15:00" }] }), true, "special hours count");
  assert.equal(pickupFocus({ pickup: D.pickup, info: { schedule: D.info.schedule } }, null, at("2026-12-01T17:00")), true, "works with just the schedule and pickup settings");
});

test("online ordering open or closed, in words: when it opens and the last time to order", () => {
  const st = (local, live = {}) => orderingStatus(D, live, at(local));
  assert.equal(orderingHours(D), "Tuesday – Saturday · pickup 4:30 – 8:00 PM · order ahead any time that day, until 7:30 PM");
  assert.equal(daysText([2, 3, 4, 5, 6]), "Tuesday – Saturday");
  assert.equal(daysText([1, 3]), "Monday, Wednesday");

  let s = st("2026-12-01T10:00");
  assert.equal(s.state, "open", "Tuesday morning: order ahead");
  assert.equal(s.title, "Online ordering is open");
  assert.equal(s.detail, "Order ahead now for pickup from 4:30 PM tonight. Taking orders until 7:30 PM.");
  s = st("2026-12-01T17:30");
  assert.equal(s.detail, "Earliest pickup about 6:00 PM. Taking orders until 7:30 PM.");
  assert.equal(st("2026-12-01T19:30").state, "open", "7:30 is the last minute");
  s = st("2026-12-01T17:30", { busyMinutes: 45 });
  assert.equal(s.detail, "Earliest pickup about 6:15 PM (we're busy tonight). Taking orders until 7:15 PM.", "busy mode moves the last order earlier");
  s = st("2026-12-01T17:30", { slotLimit: 1, counts: { "19:45": 1, "20:00": 1 } });
  assert.equal(s.detail, "Earliest pickup about 6:00 PM. Taking orders until 7:00 PM.", "the last times are full");

  s = st("2026-12-01T19:31");
  assert.deepEqual([s.state, s.reason, s.title, s.detail], ["closed", "done", "Online ordering is closed for tonight", "Opens again at midnight tonight, for pickup tomorrow (Wednesday) from 4:30 PM."]);
  s = st("2026-12-05T21:00");
  assert.equal(s.detail, "Opens again Tuesday at 12:00 AM, for pickup from 4:30 PM.", "Saturday night");
  s = st("2026-12-06T12:00");
  assert.deepEqual([s.title, s.detail], ["Online ordering is closed today", "Opens again Tuesday at 12:00 AM, for pickup from 4:30 PM."]);
  s = st("2026-12-07T18:00");
  assert.equal(s.detail, "Opens again at midnight tonight, for pickup tomorrow (Tuesday) from 4:30 PM.", "Monday, the day before it reopens");
  s = st("2026-12-01T17:30", { paused: true });
  assert.deepEqual([s.state, s.title, s.call], ["closed", "Online ordering is paused tonight", true]);
  s = st("2026-12-01T17:30", { slotLimit: 1, counts: { "18:00": 1, "18:15": 1, "18:30": 1, "18:45": 1, "19:00": 1, "19:15": 1, "19:30": 1, "19:45": 1, "20:00": 1 } });
  assert.deepEqual([s.state, s.title, s.call], ["closed", "Tonight's pickup times are all taken", true]);
  s = st("2026-12-05T21:00", { closures: [{ start: "2026-12-08", end: "2026-12-31", type: "closed" }] });
  assert.equal(s.detail, "Opens again Friday, January 1 at 12:00 AM, for pickup from 4:30 PM.", "a long holiday gives the date");
  s = st("2026-12-24T11:00", { closures: [{ start: "2026-12-24", type: "hours", open: "12:00", close: "15:00" }] });
  assert.equal(s.detail, "Order ahead now for pickup from 12:00 PM today. Taking orders until 2:30 PM.", "special hours");
});

test("the owners' pickup hours (the kitchen app's Hours tab): days, first pickup, last order", () => {
  const mine = { pickupHours: { days: [3, 4, 5, 6], start: "17:00", until: "19:00" } }; // Wednesday – Saturday, 5:00, orders until 7:00
  assert.deepEqual(pickupHours(D, {}), { days: [2, 3, 4, 5, 6], start: "16:30", until: "19:30" }, "menu-data.js until they choose");
  assert.deepEqual(pickupHours(D, mine), mine.pickupHours);
  assert.equal(orderingHours(D, mine), "Wednesday – Saturday · pickup 5:00 – 7:30 PM · order ahead any time that day, until 7:00 PM");
  // Wednesday: pickups 5:00 to 7:30
  let r = pickupSlots(D, mine, at("2026-12-02T15:00"));
  assert.deepEqual([r.asap.time, times(r).at(-1)], ["17:00", "19:30"]);
  assert.equal(pickupSlots(D, mine, at("2026-12-02T19:01")).reason, "done");
  assert.equal(orderingStatus(D, mine, at("2026-12-02T10:00")).detail, "Order ahead now for pickup from 5:00 PM tonight. Taking orders until 7:00 PM.");
  // Tuesday: the restaurant is open but there's no online ordering
  r = pickupSlots(D, mine, at("2026-12-01T15:00"));
  assert.equal(r.reason, "closed");
  assert.equal(r.message, "There's no online ordering today. Online ordering opens again at midnight tonight, for pickup tomorrow from 5:00 PM.");
  assert.equal(orderingStatus(D, mine, at("2026-12-01T15:00")).detail, "Opens again at midnight tonight, for pickup tomorrow (Wednesday) from 5:00 PM.");
  assert.equal(pickupFocus(D, mine, at("2026-12-01T17:00")), false);
  assert.equal(pickupFocus(D, mine, at("2026-12-02T16:00")), true, "an hour before the first pickup");
  // Special hours still open pickup that day, ending as long before closing as a regular night (30 minutes here)
  r = pickupSlots(D, { ...mine, closures: [{ id: "a", start: "2026-12-01", type: "hours", open: "12:00", close: "15:00" }] }, at("2026-12-01T11:00"));
  assert.deepEqual([r.asap.time, times(r).at(-1)], ["12:00", "14:30"]);
  // Days the restaurant isn't open, or nonsense, don't count
  assert.deepEqual(pickupHours(D, { pickupHours: { days: [0, 1, 2], start: "16:30", until: "19:30" } }).days, [2]);
  assert.deepEqual(pickupHours(D, { pickupHours: { days: [0], start: "16:30", until: "19:30" } }), pickupHours(D, {}));
  assert.deepEqual(pickupHours(D, { pickupHours: { days: [2], start: "4:30", until: "19:30" } }), pickupHours(D, {}));
});

test("the Caesar salad upgrade: in place of the house salad for $4 more, with its own dressing", () => {
  const items = (live) => pickupMenu(D, live).flatMap((s) => s.items);
  const marsala = items(PRICED).find((i) => i.id === "chicken-marsala");
  assert.deepEqual([marsala.sides, marsala.sidePrices], [["House salad", "Caesar salad", "Soup"], { "Caesar salad": 4 }]);
  assert.equal(sidesWords(marsala), "house salad, Caesar salad or soup");
  assert.equal(items(PRICED).find((i) => i.id === "fettuccine-alfredo").sidePrices["Caesar salad"], 4, "pasta too");
  assert.equal(items(PRICED).find((i) => i.id === "caesar-salad").sidePrices, undefined, "not the salads");
  assert.equal(needsDressing(marsala, "Caesar salad"), false, "it comes with Caesar dressing");
  assert.equal(needsDressing(marsala, "House salad"), true);

  const r = pickupTotals(D, PRICED, [
    { id: "chicken-marsala", qty: 2, side: "Caesar salad", addOns: ["chicken"] },
    { id: "chicken-marsala", qty: 1, side: "House salad", dressing: "Ranch" },
  ], null);
  assert.deepEqual(r.problems, []);
  assert.equal(r.subtotal, 2 * (27 + 4 + 6) + 27);
  assert.deepEqual([r.lines[0].price, r.lines[0].sidePrice, r.lines[0].dressing], [37, 4, undefined]);
  assert.equal(r.lines[1].sidePrice, undefined, "the house salad costs nothing more");
  assert.equal(optionsText(r.lines[0]), "Caesar salad (upgrade) · add chicken");
  assert.equal(optionsText(r.lines[1]), "House salad · Ranch dressing");
  assert.equal(sideText({ side: "Soup" }), "Soup");
  assert.equal(pickupTotals(D, PRICED, [{ id: "chicken-marsala", qty: 1, side: "Caesar salad", dressing: "Ranch" }], null).lines[0].dressing, undefined, "a dressing sent with it is dropped");

  // No price from Clover (or turned off in the Menu tab): not offered
  const off = { menu: { ...PRICED.menu, upgrades: [] } };
  assert.deepEqual(items(off).find((i) => i.id === "chicken-marsala").sides, ["House salad", "Soup"]);
  assert.match(pickupTotals(D, off, [{ id: "chicken-marsala", qty: 1, side: "Caesar salad" }], null).problems[0], /Please choose house salad or soup with Chicken Marsala/);
  // Said under the sections that come with a side
  const sub = (id) => withMenu(D, PRICED.menu).menu.find((s) => s.id === id).subtitle;
  assert.match(sub("entrees"), /Served with garlic bread and a house salad or soup · Upgrade to a Caesar salad \+\$4/);
  assert.match(sub("pasta"), /Upgrade to a Caesar salad \+\$4/);
  assert.doesNotMatch(sub("salads") || "", /Upgrade/);
  assert.doesNotMatch(withMenu(D, off.menu).menu.find((s) => s.id === "entrees").subtitle, /Upgrade/);
});

test("tonight's soup: on the soup of the day and with the soup side, and on the order; just soup when it isn't set", () => {
  const menu = { ...PRICED.menu, added: [{ id: "c-soup", section: "appetizers", name: "Soup Of The Day", desc: "", price: 9 }] };
  const live = { menu, soup: "Minestrone" };
  const items = pickupMenu(D, live).flatMap((s) => s.items);
  const soup = items.find((i) => i.id === "c-soup");
  assert.deepEqual([soup.desc, soup.soup], ["Tonight: Minestrone.", "Minestrone"]);
  assert.equal(items.find((i) => i.id === "chicken-marsala").soup, "Minestrone");
  assert.equal(items.find((i) => i.id === "caesar-salad").soup, undefined);

  const r = pickupTotals(D, live, [
    { id: "c-soup", qty: 1 },
    { id: "chicken-marsala", qty: 1, side: "Soup" },
    { id: "chicken-marsala", qty: 1, side: "House salad", dressing: "Ranch" },
  ], null);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.lines.map((l) => l.soup), ["Minestrone", "Minestrone", undefined]);
  assert.deepEqual(r.lines.map(optionsText), ["Minestrone", "Soup (Minestrone)", "House salad · Ranch dressing"]);

  // Not set tonight: just soup
  const plain = pickupMenu(D, { menu }).flatMap((s) => s.items);
  assert.deepEqual([plain.find((i) => i.id === "c-soup").desc, plain.find((i) => i.id === "c-soup").soup, plain.find((i) => i.id === "chicken-marsala").soup], ["", undefined, undefined]);
  assert.equal(optionsText(pickupTotals(D, { menu }, [{ id: "chicken-marsala", qty: 1, side: "Soup" }], null).lines[0]), "Soup");

  // Which dishes are the soup of the day
  assert.ok(["Soup Of The Day", "Soup du jour", "Small Soup", "Cup of soup", "Soup"].every(isSoupDish));
  assert.ok(!["French Onion Soup", "Soup and salad", "Caesar Salad"].some(isSoupDish));
});

test("delivery times: the customer picks when it arrives; the kitchen's ready time is worked back from the drive", () => {
  assert.equal(travelMinutes(0.1), 12, "handoff plus at least 5 minutes on the road");
  assert.equal(travelMinutes(10), 30);
  assert.equal(travelMinutes(null), 20, "no distance: a typical town drive");
  const s = pickupSlots(D, {}, at("2026-12-01T15:00"));
  const d = deliveryTimes(s, 17);
  assert.deepEqual(d.asap, { ready: "16:30", arrive: "16:50", label: "4:50 PM" });
  assert.equal(d.times[0].time, "17:00");
  assert.equal(d.times[0].ready, "16:40");
  assert.equal(d.times.at(-1).time, "20:15", "the last one still ready by closing");
  assert.ok(d.times.every((t) => t.time.endsWith(":00") || t.time.endsWith(":15") || t.time.endsWith(":30") || t.time.endsWith(":45")));
  assert.deepEqual(deliveryTimeFor(s, 17, "18:00"), { ready: "17:40", arrive: "18:00", asap: false });
  assert.deepEqual(deliveryTimeFor(s, 17, "asap"), { ready: "16:30", arrive: "16:50", asap: true });
  assert.equal(deliveryTimeFor(s, 17, "18:05"), null, "not one we offer");
  assert.equal(deliveryTimeFor(s, 17, "16:45"), null, "too soon");
  // A full kitchen time makes the arrival that needs it full too
  const busy = pickupSlots(D, { slotLimit: 1, counts: { "17:45": 1 } }, at("2026-12-01T15:00"));
  assert.deepEqual(deliveryTimes(busy, 17).times.filter((t) => t.full).map((t) => t.time), ["18:00"]);
  assert.equal(deliveryTimeFor(busy, 17, "18:00"), null);
  // Closed: nothing to pick
  assert.deepEqual(deliveryTimes(pickupSlots(D, {}, at("2026-12-01T21:00")), 17), { asap: null, times: [] });
});

test("garlic bread: one with every entrée, pasta and special served with a side; said to the customer, left off the kitchen's words; an extra order of it is marked", () => {
  assert.equal(comesWithText(D), "garlic bread and a house salad or soup");
  // Said once under the heading of each section served with a side, and on each dish
  const menu = pickupMenu(D, PRICED);
  for (const id of ["entrees", "pasta"]) {
    const s = menu.find((x) => x.id === id);
    assert.equal(s.note, "Comes with garlic bread and a house salad or soup", id);
    assert.ok(s.items.every((it) => it.included?.[0] === "Garlic bread"), id);
  }
  assert.equal(menu.find((x) => x.id === "appetizers").note, undefined);
  assert.ok(menu.find((x) => x.id === "appetizers").items.every((it) => !it.included));
  // Tonight's specials: when they all come with a side, said once; otherwise on the ones that do
  const one = pickupMenu(D, { ...PRICED, specials: [{ id: "special-osso", name: "Osso Buco", price: 32, sides: true }] });
  assert.equal(one[0].note, "Comes with garlic bread and a house salad or soup");
  assert.deepEqual(one[0].items[0].included, ["Garlic bread"]);
  const mixed = pickupMenu(D, { ...PRICED, specials: [{ id: "special-osso", name: "Osso Buco", price: 32, sides: true }, { id: "special-cake", name: "Lemon Cake", price: 9 }] });
  assert.equal(mixed[0].note, undefined);
  assert.deepEqual(mixed[0].items.map((it) => it.included || null), [["Garlic bread"], null]);

  // The customer's order says it; the kitchen's words (ticket, kitchen app, Clover) don't
  const live = { ...PRICED, menu: { ...PRICED.menu, added: [{ id: "c-garlic", section: "appetizers", name: "Garlic Bread", desc: "", price: 4 }] } };
  const t = pickupTotals(D, live, [{ id: "chicken-marsala", qty: 2, side: "House salad", dressing: "Ranch" }, { id: "c-garlic", qty: 1 }, { id: "caesar-salad", qty: 1 }], null);
  assert.deepEqual(t.problems, []);
  const [marsala, bread, caesar] = t.lines;
  assert.deepEqual(marsala.included, ["Garlic bread"]);
  assert.equal(customerOptionsText(marsala), "Garlic bread · House salad · Ranch dressing");
  assert.equal(optionsText(marsala), "House salad · Ranch dressing");
  assert.equal(marsala.amount, 54, "it costs nothing more");
  // Garlic bread ordered on its own: an extra order, paid
  assert.equal(bread.extra, true);
  assert.equal(bread.included, undefined);
  assert.equal(optionsText(bread), "Extra order");
  assert.equal(customerOptionsText(bread), "Extra order");
  assert.equal(bread.amount, 4);
  assert.equal(caesar.extra, undefined);
  assert.equal(customerOptionsText(caesar), "", "a salad on its own comes with nothing more");
  assert.ok(isIncludedDish("Garlic Bread", D) && isIncludedDish("Extra garlic bread", D) && !isIncludedDish("Garlic Shrimp", D));
});
