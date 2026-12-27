/*
 * The order pad's rules (src/lib/pad.js): what has to be picked for a dish, what a line from the app may
 * hold, who makes what, and the words the kitchen, the server and the check each get.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as P from "../../src/lib/pad.js";
import { PERFETTO as DATA } from "../../src/lib/menu-data.js";
import { slug } from "../../src/lib/menu-live.js";

const marsala = { id: "marsala", name: "Chicken Marsala", section: "entrees", sides: ["House salad", "Caesar salad", "Soup"], sidePrices: { "Caesar salad": 4 }, dressings: ["Ranch", "Italian"], dressingWith: "House salad", included: ["Garlic bread"], soup: "Minestrone", addOns: [{ id: "shrimp", name: "Shrimp", price: 8 }], glutenFree: 4, asks: [] };
const tea = { id: "tea", name: "Fresh Iced Tea", section: "drinks", asks: [] };
const wine = { id: "wine", name: "House Wine", section: "drinks", sizes: [{ label: "Glass", price: 8 }, { label: "Bottle", price: 28 }], asks: P.asksFor("House Wine") };
const caesar = { id: "caesar", name: "Caesar Salad", section: "salads", asks: [] };
const soup = { id: "soup", name: "Soup of the Day", section: "appetizers", soup: "Minestrone", asks: [] };
const line = (more) => ({ k: "a", qty: 1, guest: 0, ...more });

test("a drink is one tap; a dinner asks for its salad or soup, and a house salad for its dressing", () => {
  assert.equal(P.oneTap(tea), true);
  assert.deepEqual(P.missing(marsala, line()), ["salad or soup"]);
  assert.deepEqual(P.missing(marsala, line({ side: "House salad" })), ["dressing"]);
  assert.deepEqual(P.missing(marsala, line({ side: "House salad", dressing: "Ranch" })), []);
  assert.deepEqual(P.missing(marsala, line({ side: "Soup" })), []);
  assert.deepEqual(P.missing(marsala, line({ side: P.NO_SIDE })), []);
  assert.deepEqual(P.missing(wine, line()), ["glass or bottle", "which one"]);
});

test("the menu's dishes that come more than one way each have their questions", () => {
  const names = new Set(DATA.menu.flatMap((s) => s.items.map((i) => slug(i.name))));
  const asked = [...names].filter((n) => P.asksFor(n).length);
  assert.equal(asked.length, 7); // the rest are for dishes that are only in Clover
  for (const n of asked) for (const a of P.asksFor(n)) assert.ok(a.options.length > 1, n);
});

test("a line from the app is checked: only what the dish offers, sensible amounts, short notes", () => {
  const ok = { k: "a", side: "House salad", dressing: "Ranch", addOns: ["shrimp", "shrimp"], gf: true, note: "  no \n onions ", guest: 2, qty: 1 };
  assert.deepEqual(P.cleanLine(marsala, ok), { k: "a", id: "marsala", qty: 1, guest: 2, addOns: ["shrimp"], note: "no onions", gf: true, size: "", side: "House salad", dressing: "Ranch", picks: [] });
  for (const bad of [{ side: "Fries" }, { dressing: "Ketchup" }, { addOns: ["lobster"] }, { qty: 0 }, { qty: 21 }, { qty: "x" }, { guest: 13 }, { guest: -1 }]) assert.equal(P.cleanLine(marsala, { ...ok, ...bad }), null, JSON.stringify(bad));
  assert.equal(P.cleanLine(tea, { k: "a", gf: true }), null, "tea isn't made gluten-free");
  assert.equal(P.cleanLine(marsala, { ...ok, side: "Soup" }).dressing, "", "soup has no dressing");
  assert.equal(P.cleanLine(marsala, { ...ok, note: "x".repeat(300) }).note.length, P.MAX_WORDS);
  assert.equal(P.cleanLine(null, ok), null);
});

test("the kitchen reads how the dish is made; the check has the salad too", () => {
  const l = line({ side: "House salad", dressing: "Ranch", addOns: ["shrimp"], gf: true, note: "No onions" });
  assert.equal(P.cookWords(marsala, l), "GLUTEN-FREE · add shrimp · No onions");
  assert.equal(P.lineWords(marsala, l), "Gluten-free · House salad, Ranch · add shrimp · No onions");
  assert.equal(P.lineWords(marsala, line({ side: P.NO_SIDE })), "No salad or soup");
  assert.equal(P.lineWords(marsala, line({ side: "Soup" })), "Soup (Minestrone)");
  assert.equal(P.lineWords(wine, line({ size: "Glass", picks: ["Merlot"] })), "Glass · Merlot");
});

test("who makes what: the owners choose for salads, soup and desserts; drinks are always the server's", () => {
  assert.deepEqual(["entrees", "drinks", "salads", "desserts"].map((s) => P.makerOf("x", s)), ["kitchen", "server", "kitchen", "server"]);
  assert.equal(P.makerOf("Soup of the Day", "appetizers"), "server");
  const makes = P.makesFrom({ salads: "server", soup: "kitchen", desserts: "nobody" });
  assert.deepEqual(makes, { salads: "server", soup: "kitchen", desserts: "server" });
  assert.equal(P.makerOf("Caesar Salad", "salads", makes), "server");
});

test("the server's list: the same things together, bread by the dish, drinks first", () => {
  const at = (item, more, maker) => ({ item, line: line(more), maker });
  const list = P.serverList([
    at(marsala, { side: "House salad", dressing: "Ranch", guest: 1 }, "kitchen"), at(marsala, { side: "House salad", dressing: "Ranch", guest: 3 }, "kitchen"),
    at(marsala, { side: "Soup", guest: 2, gf: true }, "kitchen"), at(marsala, { side: P.NO_SIDE }, "kitchen"),
    at(soup, {}, "server"), at(caesar, {}, "kitchen"), at(tea, { qty: 2 }, "server"), at(wine, { size: "Glass", picks: ["Merlot"], guest: 2 }, "server"),
  ]);
  assert.deepEqual(list.map((x) => [x.group, x.qty, x.what, x.detail, x.guests.join()]), [
    ["Drinks", 2, "Fresh Iced Tea", "", ""], ["Drinks", 1, "House Wine", "Glass · Merlot", "2"],
    ["Salads and soup", 2, "House salad", "Ranch", "1,3"], ["Salads and soup", 1, "Soup", "Minestrone", "2"], ["Salads and soup", 1, "Soup of the Day", "Minestrone", ""],
    ["Garlic bread", 3, "Garlic bread", "None for the gluten-free dish", ""],
  ]);
  assert.equal(new Set(list.map((x) => x.k)).size, list.length);
  assert.deepEqual([P.guestWords([]), P.guestWords([2]), P.guestWords([1, 3, 4])], ["", "Guest 2", "Guests 1, 3 and 4"]);
});
