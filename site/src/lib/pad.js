/*
 * The order pad: a server takes a table's order on the tablet (components/kitchen/floor/OrderPad.tsx), and
 * the order system saves it as a check in Clover and prints the kitchen's part (worker/src/pad.js).
 * Here are the rules both use: what to ask about a dish, who makes what, and the words each of them reads.
 * Plain functions, tested on their own (tests/unit/pad.test.mjs).
 *
 * A line of the order: { k (its own id), id (the dish), size, side, dressing, addOns: [ids], gf, picks: [one
 * answer for each of the dish's asks], note, guest (0: for the table), qty }.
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

/** Who makes what, until the owners say otherwise in Settings. Drinks, side salads and garlic bread are always the server's */
const ALWAYS_SERVER = /^((small|side) salad|garlic bread)$/i;
export const MAKES = { salads: "kitchen", soup: "server", desserts: "server" };
export const makesFrom = (raw) => Object.fromEntries(Object.entries(MAKES).map(([k, v]) => [k, raw?.[k] === "kitchen" || raw?.[k] === "server" ? raw[k] : v]));
export function makerOf(name, section, makes = MAKES) {
  if (section === "drinks" || ALWAYS_SERVER.test(name)) return "server";
  if (isSoupDish(name)) return makes.soup;
  return section === "salads" ? makes.salads : section === "desserts" ? makes.desserts : "kitchen";
}

export const NO_SIDE = "none"; // they don't want the salad or soup
export const MAX_LINES = 60, MAX_EACH = 20, MAX_WORDS = 80, MAX_GUESTS = 12;

/** What goes out before the dinners do: first on the kitchen's ticket, and what's made now when the rest is held */
export const isStarter = (section) => section === "appetizers" || section === "salads";
export const startersFirst = (rows) => [...rows].sort((a, b) => Number(isStarter(b.item.section)) - Number(isStarter(a.item.section)));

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
  const qty = Math.floor(Number(raw.qty ?? 1)), guest = Math.floor(Number(raw.guest) || 0);
  if (!(qty >= 1 && qty <= MAX_EACH) || !(guest >= 0 && guest <= MAX_GUESTS)) return null;
  const addOns = [...new Set((Array.isArray(raw.addOns) ? raw.addOns : []).map(String))];
  if (addOns.some((id) => !item.addOns?.some((a) => a.id === id)) || (raw.gf && item.glutenFree == null)) return null;
  return {
    k: text(raw.k).slice(0, 24), id: item.id, qty, guest, addOns, note: text(raw.note), gf: !!raw.gf,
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

export const GROUPS = ["Drinks", "Salads and soup", "Garlic bread", "Desserts", "Also"];
/**
 * What the server makes for an order: [{ k, group, what, detail, qty, guests: [numbers] }], the same things
 * together. lines: [{ item, line, maker }]. Garlic bread is one for each dish that comes with it, except the
 * gluten-free ones.
 */
export function serverList(lines) {
  const out = new Map();
  const put = (group, what, detail, line) => {
    const key = JSON.stringify([group, what, detail]);
    if (!out.has(key)) out.set(key, { k: `${GROUPS.indexOf(group)}-${out.size}`, group, what, detail, qty: 0, guests: [] });
    const e = out.get(key);
    e.qty += line.qty;
    if (line.guest && !e.guests.includes(line.guest)) e.guests.push(line.guest);
  };
  let without = 0;
  for (const { item, line, maker } of lines) {
    if (maker === "server") {
      const group = /^garlic bread$/i.test(item.name) ? "Garlic bread" : item.section === "drinks" ? "Drinks" : item.section === "desserts" ? "Desserts" : item.section === "salads" || isSoupDish(item.name) ? "Salads and soup" : "Also";
      put(group, item.name, joined([cookWords(item, line), isSoupDish(item.name) && item.soup]), line);
    }
    if (sideWords(item, line)) put("Salads and soup", isSoupSide(line.side) ? "Soup" : line.side, isSoupSide(line.side) ? item.soup || "" : line.dressing || "", line);
    if (item.included?.length) { if (line.gf) without += line.qty; else for (const x of item.included) put("Garlic bread", x, "", { ...line, guest: 0 }); }
  }
  const list = [...out.values()].sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group));
  for (const e of list) e.guests.sort((a, b) => a - b);
  const bread = list.find((e) => e.group === "Garlic bread");
  if (bread && without) bread.detail = `None for the gluten-free ${without === 1 ? "dish" : "dishes"}`;
  return list;
}
/** "Guest 2", "Guests 1 and 3", or "" for the whole table */
export const guestWords = (guests) => (!guests?.length ? "" : guests.length === 1 ? `Guest ${guests[0]}` : `Guests ${guests.slice(0, -1).join(", ")} and ${guests.at(-1)}`);
