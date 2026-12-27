/*
 * Pretend checks for the sandbox's dining room (SAMPLE_SALES = "on" in wrangler.toml, [env.staging.vars] only).
 * ------------------------------------------------------------
 * The sandbox's Clover key reads the menu, not the restaurant's checks, and it prints nothing. So its
 * dining room opens on a made-up evening, and buttons marked "Practice" stand in for the Flex: an
 * order saved for a table, dessert added to one, a check paid. The checks are kept in the shape
 * Clover sends them, so everything after that is the same as on the real restaurant's.
 */
import { spotsOf, tablesFrom, tablesKey } from "../../site/src/lib/floor.js";
import { CloverError } from "./clover.js";
import { database } from "./store.js";
import { sampleSales } from "./sample.js";

export const practicing = (env) => sampleSales(env);

const STALE_MS = 3 * 3600e3; // an evening nobody has touched for this long starts over
const TAX = 0.0825;

// What the pretend guests order: names from the menu, with what the servers type under them
const DISHES = {
  parm: ["Chicken Parmesan", 28], meatball: ["Spaghetti Meatball", 23], marsala: ["Chicken Marsala", 28], lasagna: ["Bolognese Lasagna", 26], ravioli: ["Lobster Ravioli", 29],
  scampi: ["Shrimp Scampi", 29], alfredo: ["Fettuccine Alfredo", 24], eggplant: ["Eggplant Parmesan", 25], veal: ["Veal Scallopini with Lemon", 32], pesto: ["Pesto Pasta", 22], caesar: ["Caesar Salad", 14],
  bruschetta: ["Goat Cheese Bruschetta", 13], sticks: ["Mozzarella Sticks", 11], tiramisu: ["Tiramisu", 9], cannoli: ["Homemade Cannoli", 9], tea: ["Fresh Iced Tea", 4], soda: ["Soda", 4], chianti: ["Da Vinci Chianti", 10], lemonade: ["Fresh Squeezed Lemonade", 5],
};
let n = 0;
const id = () => `PR${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
/** "parm:salad with ranch" -> a line as Clover has it */
function line(text) {
  const [key, ...note] = text.split(":");
  const [name, price] = DISHES[key];
  return { id: id(), name, price: price * 100, ...(note.length ? { note: note.join(":") } : {}) };
}
const total = (lines) => Math.round(lines.reduce((sum, l) => sum + l.price, 0) * (1 + TAX));
function check(title, at, dishes, note = "") {
  const lines = dishes.map(line);
  return { id: id(), title, note, device: { id: "PRACTICE-FLEX" }, state: "open", createdTime: at, modifiedTime: at, total: total(lines), lineItems: { elements: lines }, payments: { elements: [] } };
}

const ORDERS = [
  ["parm:House salad, ranch, NO ONIONS", "meatball:House salad, ranch", "tea", "tea"],
  ["lasagna:House salad, Italian", "scampi:Soup", "bruschetta", "chianti"],
  ["marsala:House salad, blue cheese", "alfredo:Soup, add chicken", "soda", "lemonade"],
  ["veal:House salad, ranch", "ravioli:House salad, Italian", "sticks", "chianti", "chianti"],
  ["eggplant:House salad, no tomatoes", "pesto:Soup", "tea"],
];

function pay(o, at) {
  o.payments.elements.push({ id: id(), amount: o.total, createdTime: at, result: "SUCCESS" });
  o.paymentState = "PAID";
}

/** The evening it opens on: tables at every stage, by minutes ago */
async function opening(env, date, now) {
  const ago = (min) => now.getTime() - min * 60e3, iso = (min) => new Date(ago(min)).toISOString();
  const d = await database(env);
  const orders = [], rows = [];
  const add = (spot, min, dishes, ticket, note) => {
    const o = check(spot, ago(min), dishes, note);
    orders.push(o);
    if (ticket) {
      const food = o.lineItems.elements.filter((l) => !["Fresh Iced Tea", "Soda", "Da Vinci Chianti", "Fresh Squeezed Lemonade"].includes(l.name));
      rows.push(d.prepare("INSERT INTO table_tickets (date, order_id, spot, at, who, lines, items, allergy, note, added, status, status_at, printed) VALUES (?1, ?2, ?3, ?4, 'Practice', ?5, ?6, ?7, '', 0, 'new', ?4, 'practice')")
        .bind(date, o.id, spot, iso(ticket.min), JSON.stringify(food.map((l) => l.id)), JSON.stringify(food.map((l) => ({ name: l.name, qty: 1, note: l.note || "" }))), ticket.allergy || ""));
    }
  };
  const seat = (spot, kind, party, name, time, min) => rows.push(d.prepare("INSERT INTO table_seats (date, spot, kind, reservation_id, name, party, time, at, who) VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, 'Practice')").bind(date, spot, kind, name, party, time, iso(min)));
  add("4", 2, ORDERS[0], null);
  seat("4", "seated", 2, "", "", 9);
  add("5", 26, ["marsala:House salad, ranch", "lasagna:Soup", "caesar", "parm:House salad, Italian", "tea", "soda"], { min: 23 });
  seat("5", "seated", 5, "", "", 34);
  add("2", 9, ORDERS[1], { min: 7 });
  seat("2", "seated", 3, "", "", 15);
  add("8+9", 14, ["parm:Soup", "meatball:House salad, ranch", "veal:House salad, blue cheese", "ravioli:House salad, Italian", "alfredo:Soup", "scampi:House salad, ranch", "sticks", "tea", "tea", "lemonade"], { min: 12, allergy: "shellfish" }, "Allergy: shellfish");
  seat("8+9", "seated", 7, "Garcia", "", 22);
  add("1", 21, ORDERS[2], { min: 18 });
  seat("1", "seated", 4, "", "", 28);
  add("10", 4, ["tea", "tea", "chianti", "lemonade"], null); // drinks only: their entrées are next
  seat("10", "seated", 4, "", "", 8);
  seat("11", "seated", 3, "", "", 6); // nobody has taken their order yet
  add("6", 48, ORDERS[4], { min: 45 });
  pay(orders.at(-1), ago(2));
  seat("6", "seated", 2, "", "", 55);
  seat("3", "held", 4, "Lopez", held(now), 90);
  await d.batch([
    d.prepare("DELETE FROM table_tickets WHERE date = ?1").bind(date), d.prepare("DELETE FROM table_seats WHERE date = ?1").bind(date), d.prepare("DELETE FROM table_checks WHERE date = ?1").bind(date),
    d.prepare("DELETE FROM table_sends WHERE date = ?1").bind(date),
    d.prepare("DELETE FROM settings WHERE key IN ('tableJoins', 'tableDone')"), ...rows,
  ]);
  await save(env, date, orders, now);
  return orders;
}
/** The next quarter hour at least ten minutes off, in Tehachapi, as "19:15" */
function held(now) {
  const t = new Date(Math.ceil((now.getTime() + 10 * 60e3) / 9e5) * 9e5);
  return new Intl.DateTimeFormat("en-GB", { timeZone: "America/Los_Angeles", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);
}

async function save(env, date, orders, now) {
  const d = await database(env);
  await d.prepare("INSERT INTO table_seen (key, at, data) VALUES ('practice', ?1, ?2) ON CONFLICT(key) DO UPDATE SET at = excluded.at, data = excluded.data").bind(now.toISOString(), JSON.stringify({ date, orders })).run();
}
async function load(env, date, now) {
  const d = await database(env);
  const r = await d.prepare("SELECT at, data FROM table_seen WHERE key = 'practice'").first();
  let v = null;
  try { v = r && JSON.parse(r.data); } catch { /* starts over */ }
  return v?.date === date && now.getTime() - Date.parse(r.at) < STALE_MS ? v.orders : null;
}

export async function practiceChecks(env, date, now) {
  return (await load(env, date, now)) || opening(env, date, now);
}

/** An order from the tablet's order pad on a pretend check: a new one, or added to one. went(order): it went the first time. before: the lines already on it */
export async function practicePlace(env, date, now, { order, title, note, units, went }) {
  const orders = await practiceChecks(env, date, now);
  const gone = went && orders.find(went);
  if (gone) return { order: gone };
  const lines = units.map((u) => ({ id: id(), name: u.name, price: u.price, note: u.note, printed: true, ...(u.ref.startsWith("item:") ? { item: { id: u.ref.slice(5) } } : {}) }));
  let o = order && orders.find((x) => x.id === order);
  if (order && (!o || o.paymentState === "PAID")) throw new CloverError("that practice check is closed");
  if (!o) { o = { ...check(title, now.getTime(), [], note), device: { id: "PRACTICE-TABLET" } }; orders.push(o); }
  else if (note && !o.note.includes(note)) o.note = [o.note, note].filter(Boolean).join(" · ");
  const before = o.lineItems.elements.map((l) => l.id);
  o.lineItems.elements.push(...lines);
  o.total = total(o.lineItems.elements);
  o.modifiedTime = now.getTime();
  await save(env, date, orders, now);
  return { order: o, before };
}

/** What the Flex would do: { what: "order", table } | { what: "dessert" | "pay", order } | { what: "reset" }. Returns it in words */
export async function practiceAction(env, a, refuse, now, { date, spots, floor }) {
  if (a.what === "reset") { await opening(env, date, now); return "Practice: started the evening over"; }
  const orders = await practiceChecks(env, date, now);
  if (a.what === "order") {
    const table = String(a.table || "");
    // No table: a check whose name doesn't say, to try "Which table?"
    const x = table && (spotsOf(floor, spots).find((y) => y.tables.includes(tablesFrom(table)[0])) || refuse("That table isn't in the dining room."));
    orders.push(check(x ? tablesKey(x.tables) : "", now.getTime(), ORDERS[orders.length % ORDERS.length]));
    await save(env, date, orders, now);
    return x ? `Practice: the Flex saved an order for table ${tablesKey(x.tables)}` : "Practice: the Flex saved an order with no table";
  }
  const o = orders.find((y) => y.id === a.order) || refuse("That practice check is gone.");
  if (a.what === "dessert") {
    o.lineItems.elements.push(line("tiramisu"), line("cannoli"));
    o.total = total(o.lineItems.elements);
  } else if (a.what === "pay") pay(o, now.getTime()); else refuse("Unknown change.");
  o.modifiedTime = now.getTime();
  await save(env, date, orders, now);
  return a.what === "pay" ? "Practice: they paid on the Flex" : "Practice: they added dessert on the Flex";
}
