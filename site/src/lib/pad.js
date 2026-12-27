/*
 * The order pad: a server takes a table's order on the tablet (components/kitchen/floor/OrderPad.tsx), and
 * the order system saves it as a check in Clover and prints the kitchen's part (worker/src/pad.js).
 * Here are the rules both use: what to ask about a dish, who makes what, and the words each of them reads.
 * Plain functions, tested on their own (tests/unit/pad.test.mjs).
 *
 * A line of the order: { k (its own id), id (the dish), size, side, dressing, addOns: [ids], gf, picks: [one
 * answer for each of the dish's asks], note, qty }. The order is the whole table's, not guest by guest.
 */
import { slug } from "./menu-live.js";
import { isSoupDish, isSoupSide } from "./pickup.js";

/** What a dish or a drink comes in, from its words on the menu: the server picks one of each */
const SODAS = [["Which one", ["Coke", "Diet Coke", "Dr. Pepper", "Sprite", "Root Beer", "Orange Soda"]]], BEERS = [["Which one", ["Ambrata Amber", "Peroni", "Blonda Lager", "Hefeweizen"]]];
const ASKS = {
  "ravioli": [["Filling", ["Meat", "Four-cheese"]], ["Sauce", ["Marinara", "Meat sauce"]]],
  "rigatoni": [["Sauce", ["Marinara", "Meat sauce"]]],
  "melanzane-a-barchetta": [["Filling", ["Vegetables", "Meat"]]],
  "italian-chicken-gumbo": [["Over", ["Rice", "Pasta"]]],
  "beef-bourguignon": [["Over", ["Pasta", "Rice"]]],
  "chicken-cordon-bleu": [["With", ["Pasta", "Vegetables"]]],
  "soda": SODAS, "can-soda": SODAS,
  "house-wine": [["Which one", ["Merlot", "Cabernet", "Chardonnay", "White Zinfandel"]]],
  "imported-beer": BEERS, "beer": BEERS,
};
export const asksFor = (name) => (ASKS[slug(name)] || []).map(([ask, options]) => ({ ask, options }));

/** Notes a tap away */
export const QUICK_NOTES = ["No onions", "No garlic", "No mushrooms", "Sauce on the side", "Extra sauce", "Split it"];

/** Who makes what (only the kitchen's part prints), until the owners say otherwise in Settings. Drinks, side salads and garlic bread are always the server's */
const ALWAYS_SERVER = /^((small|side) salad|garlic bread)$/i;
export const MAKES = { salads: "kitchen", soup: "server", desserts: "server" };
export const makesFrom = (raw) => Object.fromEntries(Object.entries(MAKES).map(([k, v]) => [k, raw?.[k] === "kitchen" || raw?.[k] === "server" ? raw[k] : v]));
export function makerOf(name, section, makes = MAKES) {
  if (section === "drinks" || ALWAYS_SERVER.test(name)) return "server";
  if (isSoupDish(name)) return makes.soup;
  return section === "salads" ? makes.salads : section === "desserts" ? makes.desserts : "kitchen";
}

export const NO_SIDE = "none"; // they don't want the salad or soup
export const MAX_LINES = 60, MAX_EACH = 20, MAX_WORDS = 80;

/** The order things are in everywhere, from the pad's menu to the kitchen's ticket and the check: appetizers, entrées, drinks, desserts */
export const COURSES = ["Appetizers", "Entrées", "Drinks", "Desserts"];
const PADDED = ["appetizers", "salads", "special", "entrees", "pasta", "sides", "more", "drinks", "desserts"];
export const sectionPlace = (id) => (PADDED.indexOf(id) + 1 || PADDED.indexOf("more") + 1);
export const courseOf = (section) => (section === "appetizers" || section === "salads" ? 0 : section === "drinks" ? 2 : section === "desserts" ? 3 : 1);
export const inCourses = (rows) => [...rows].sort((a, b) => courseOf(a.item.section) - courseOf(b.item.section));
/** What goes out before the entrées do: what's made now when the rest is held */
export const isStarter = (section) => courseOf(section) === 0;

/**
 * Is their dinner in? Not while there's only drinks, appetizers, salads, soup or sides on the check: then the table's
 * entrées are next (lib/floor.js). Dessert counts, for guests who came for that.
 */
export const isDinner = (name, section) => !["appetizers", "salads", "sides", "drinks"].includes(section) && !ALWAYS_SERVER.test(String(name).trim()) && !isSoupDish(name);

/** Does this dish, this way, need a dressing chosen? */
const dressed = (item, side) => !!item.dressings?.length && (!item.dressingWith || side === item.dressingWith);

/** What still has to be picked for a line, in words: ["salad or soup", "dressing"]; [] when it's ready */
export function missing(item, line) {
  const out = [];
  if (item.sizes?.length && !item.sizes.some((z) => z.label === line.size)) out.push(item.sizes.map((z) => z.label.toLowerCase()).join(" or "));
  item.asks?.forEach((a, i) => { if (!a.options.includes(line.picks?.[i])) out.push(a.ask.toLowerCase()); });
  if (item.sides?.length && line.side !== NO_SIDE && !item.sides.includes(line.side)) out.push("salad or soup");
  if (dressed(item, line.side) && !item.dressings.includes(line.dressing)) out.push("dressing");
  return out;
}
/** A dish with nothing that has to be picked goes on the order with one tap */
export const oneTap = (item) => !missing(item, {}).length;

const text = (v) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_WORDS);
/** A line from the app, checked against the menu: null when it can't be ordered that way */
export function cleanLine(item, raw) {
  if (!item || !raw || missing(item, raw).length) return null;
  const qty = Math.floor(Number(raw.qty ?? 1));
  if (!(qty >= 1 && qty <= MAX_EACH)) return null;
  const addOns = [...new Set((Array.isArray(raw.addOns) ? raw.addOns : []).map(String))];
  if (addOns.some((id) => !item.addOns?.some((a) => a.id === id)) || (raw.gf && item.glutenFree == null)) return null;
  return {
    k: text(raw.k).slice(0, 24), id: item.id, qty, addOns, note: text(raw.note), gf: !!raw.gf,
    size: item.sizes?.length ? raw.size : "", side: item.sides?.length ? raw.side : "",
    dressing: dressed(item, raw.side) ? raw.dressing : "", picks: item.asks?.length ? item.asks.map((_, i) => raw.picks[i]) : [],
  };
}

const joined = (parts) => parts.filter(Boolean).join(" · ");
const extras = (item, line) => { const names = (item.addOns || []).filter((a) => line.addOns?.includes(a.id)).map((a) => a.name.toLowerCase()); return names.length ? `add ${names.join(", ")}` : ""; };
/** "House salad, Ranch", "Soup (Minestrone)", or "" for none */
export function sideWords(item, line) {
  if (!item.sides?.length || !line.side || line.side === NO_SIDE) return "";
  if (isSoupSide(line.side)) return item.soup ? `Soup (${item.soup})` : "Soup";
  return [line.side, line.dressing].filter(Boolean).join(", ");
}
const ownDressing = (item, line) => (line.dressing && !item.sides?.length ? line.dressing : "");
/** What the one who makes the dish reads under it: how it's made, not the salad that comes with it */
export const cookWords = (item, line) => joined([line.size, ...(line.picks || []), line.gf && "GLUTEN-FREE", ownDressing(item, line), extras(item, line), line.note]);
/** All of it, for the order on the screen and the check in Clover */
export const lineWords = (item, line) => joined([
  line.size, ...(line.picks || []), line.gf && "Gluten-free", item.sides?.length && line.side === NO_SIDE ? "No salad or soup" : sideWords(item, line), ownDressing(item, line), extras(item, line), line.note,
]);
