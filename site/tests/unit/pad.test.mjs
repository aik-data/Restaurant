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
const line = (more) => ({ k: "a", qty: 1, ...more });

test("a drink is one tap; a dinner asks for its salad or soup, and a house salad for its dressing", () => {
  assert.equal(P.oneTap(tea), true);
  assert.deepEqual(P.missing(marsala, line()), ["salad or soup"]);
  assert.deepEqual(P.missing(marsala, line({ side: "House salad" })), ["dressing"]);
  assert.deepEqual(P.missing(marsala, line({ side: "House salad", dressing: "Ranch" })), []);
  assert.deepEqual(P.missing(marsala, line({ side: "Soup" })), []);
  assert.deepEqual(P.missing(marsala, line({ side: P.NO_SIDE })), []);
  assert.deepEqual(P.missing(wine, line()), ["glass or bottle", "wine"]);
});

test("the menu's dishes that come more than one way each have their questions", () => {
  const names = new Set(DATA.menu.flatMap((s) => s.items.map((i) => slug(i.name))));
  const asked = [...names].filter((n) => P.asksFor(n).length);
  assert.equal(asked.length, 7); // the rest are for dishes that are only in Clover
  for (const n of asked) for (const a of P.asksFor(n)) assert.ok(a.options.length > 1, n);
});

test("the owners' lists: the usual ones until they change them, what's not offered now left out, and nothing asked with an empty one", () => {
  const usual = P.padLists(undefined);
  assert.deepEqual(Object.keys(usual.choices), P.CHOICES.map((c) => c.id));
  assert.deepEqual(P.asksFor("Imported Beer"), P.asksFor("Beer"), "on the website, or only in Clover");
  assert.deepEqual(P.asksFor("Chicken Marsala"), []);
  const saved = { notes: [{ name: "No cheese" }, { name: "Well done", off: true }], choices: { beer: [{ name: "Peroni", off: true }, { name: "Moretti" }], soda: [], "ravioli-filling": [] } };
  assert.deepEqual(P.quickNotes(saved), ["No cheese"]);
  assert.deepEqual(P.asksFor("imported-beer", saved), [{ ask: "Which beer", options: ["Moretti"] }]);
  assert.deepEqual(P.asksFor("Can Soda", saved), []);
  assert.deepEqual(P.asksFor("Ravioli", saved).map((a) => a.ask), ["Sauce"]);
  assert.deepEqual(P.asksFor("House Wine", saved), P.asksFor("House Wine"));
  assert.deepEqual(P.padLists({ notes: "x", choices: { beer: [null, { name: "" }, { name: "Peroni", junk: 1 }] } }).choices.beer, [{ name: "Peroni" }]);
  assert.deepEqual(P.missing({ asks: P.asksFor("Italian Chicken Gumbo") }, line()), ["rice or pasta"]);
});

test("a line from the app is checked: only what the dish offers, sensible amounts, short notes", () => {
  const ok = { k: "a", side: "House salad", dressing: "Ranch", addOns: ["shrimp", "shrimp"], gf: true, note: "  no \n onions ", guest: 2 /* from an older app */, qty: 1 };
  assert.deepEqual(P.cleanLine(marsala, ok), { k: "a", id: "marsala", qty: 1, addOns: ["shrimp"], note: "no onions", gf: true, size: "", side: "House salad", dressing: "Ranch", picks: [] });
  for (const bad of [{ side: "Fries" }, { dressing: "Ketchup" }, { addOns: ["lobster"] }, { qty: 0 }, { qty: 21 }, { qty: "x" }]) assert.equal(P.cleanLine(marsala, { ...ok, ...bad }), null, JSON.stringify(bad));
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

test("the order goes appetizers, entrées, drinks, desserts, whatever was tapped first", () => {
  const row = (name, section) => ({ item: { name, section } });
  const rows = [row("Tiramisu", "desserts"), row("Tea", "drinks"), row("Lasagna", "pasta"), row("Special", "special"), row("Caesar Salad", "salads"), row("Cola", "drinks"), row("Bruschetta", "appetizers")];
  assert.deepEqual(P.inCourses(rows).map((r) => r.item.name), ["Caesar Salad", "Bruschetta", "Lasagna", "Special", "Tea", "Cola", "Tiramisu"]);
  assert.deepEqual(["drinks", "more", "salads", "something new", "desserts", "appetizers", "entrees"].sort((a, b) => P.sectionPlace(a) - P.sectionPlace(b)), ["appetizers", "salads", "entrees", "more", "something new", "drinks", "desserts"]);
  assert.deepEqual(["appetizers", "salads", "entrees", "drinks"].map(P.isStarter), [true, true, false, false]);
});
