/*
 * One menu, Clover's prices (site/src/lib/menu-live.js and worker/src/menu.js):
 * laying the overlay over the menu, matching names, reading the Clover menu,
 * linking by name, prices from Clover reaching the pickup page and the
 * charge (every price comes from Clover: menu-data.js has none), the owners'
 * changes, the add-ons (switched on and off per dish, made from Clover
 * items), and the safety nets (an item gone from Clover, a short read, a
 * price that changed while someone was ordering, an overlay saved the old way).
 * Against a real (in-memory) database and a fake Clover.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { OVERLAY_VERSION, overlayFrom, syncMenu } from "../../../worker/src/menu.js";
import { builtInAddOns, menuPage, menuSlots, nameScore, suggest, withMenu } from "../../src/lib/menu-live.js";
import { pickupMenu, pickupTotals, stockList } from "../../src/lib/pickup.js";
import { PERFETTO as DATA } from "../../src/lib/menu-data.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";
import { CLOVER_PRICES } from "../clover-prices.mjs";

const dbTest = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });
const test = nodeTest;

const API = "https://clover.test";
const MID = "MERCHANT1";
const ORIGIN = "https://perfettotehachapi.com";

/* ---------- a fake Clover menu ---------- */
let clover;
let mails = []; // the emails sent
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const freshMenu = () => ({
  status: 200,
  items: [
    { id: "MARSALA", name: "Chicken Marsala", price: 2800, priceType: "FIXED", categories: { elements: [{ name: "Entrees" }] } },
    { id: "LASAGNA", name: "Bolognese Lasagna", price: 2600, priceType: "FIXED" },
    { id: "CACC", name: "Chicken Cacciatore", price: 2600, priceType: "FIXED" },
    { id: "FETT", name: "Fett Alfredo", price: 2400, priceType: "FIXED" },
    { id: "TIRA", name: "Tiramisu", price: 900, priceType: "FIXED" },
    { id: "CAESAR", name: "Caesar Salad", price: 1400, priceType: "FIXED" },
    { id: "GARLIC", name: "Garlic Bread", price: 600, priceType: "FIXED", categories: { elements: [{ name: "Appetizers" }] } },
    { id: "KIDS", name: "Kids Spaghetti", price: 1000, priceType: "FIXED" },
    { id: "PESTO", name: "Pesto Pasta", price: 2200, priceType: "FIXED" },
    { id: "WSAUCE", name: "White Sauce", price: 400, priceType: "FIXED", categories: { elements: [{ name: "Add On" }] } },
    { id: "OPEN", name: "Open Item", price: 0, priceType: "VARIABLE" },
    { id: "CHIANTI-G", name: "Da Vinci Chianti Glass", price: 1000, priceType: "FIXED" },
    { id: "OLD", name: "Old Dish", price: 1500, priceType: "FIXED", deleted: true },
  ],
  groups: [
    { id: "PROTEIN", name: "Add protein", modifiers: { elements: [{ id: "CHICKEN", name: "Chicken", price: 700 }, { id: "SHRIMP", name: "Shrimp", price: 800 }] } },
    { id: "EGG", name: "Eggplant extras", modifiers: { elements: [{ id: "PASTA", name: "Pasta", price: 500 }] } },
  ],
});
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(String(url));
  if (u.host === "api.resend.com") {
    mails.push(JSON.parse(opts.body));
    return json({ id: "x" });
  }
  if (u.origin !== API || opts.headers?.Authorization !== "Bearer api-token") return json({ message: "Unauthorized" }, 401);
  if (clover.status !== 200) return json({ message: "Forbidden" }, clover.status);
  const rest = u.pathname.slice(`/v3/merchants/${MID}`.length);
  const first = !Number(u.searchParams.get("offset"));
  if (rest === "/items") return json({ elements: first ? clover.items : [] });
  if (rest === "/modifier_groups") return json({ elements: first ? clover.groups : [] });
  return json({ message: "Unknown" }, 404);
};

let env;
beforeEach(() => {
  clover = freshMenu();
  mails = [];
  env = {
    DB: hasSqlite ? fakeD1({ prices: false }) : null, // nothing linked or priced until the Clover menu is read
    KITCHEN_PIN: "246810",
    OWNER_PIN: "975310",
    RESEND_API_KEY: "re_test",
    CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
    CATERING_TO_EMAIL: "owners@example.com",
    ALLOWED_ORIGINS: ORIGIN,
    PICKUP_MODE: "test",
    SITE_URL: ORIGIN,
    EMAILS_PER_DAY: "0",
    TEST_NOW: "2026-12-01T23:00:00Z", // Tuesday 3 PM in Tehachapi
    CLOVER_MERCHANT_ID: MID,
    CLOVER_API_TOKEN: "api-token",
    CLOVER_API_BASE: API,
  };
});

const call = async (method, path, body, token) => {
  const headers = { "Content-Type": "application/json", "CF-Connecting-IP": "1.2.3.4", Origin: ORIGIN };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return [r.status, await r.json()];
};
const login = async (pin = "975310") => (await call("POST", "/kitchen/login", { pin, name: "Mom" }))[1].token;
const menuAct = (token, body) => call("POST", "/kitchen/menu", body, token);
const status = async () => (await call("GET", "/status"))[1];
const order = (extra = {}) => ({
  items: [{ id: "chicken-marsala", qty: 1, side: "Soup", addOns: ["chicken"] }],
  pickupTime: "17:15", name: "Maria Lopez", phone: "(661) 555-0100", email: "maria@example.com",
  tip: { kind: "none" }, website: "", ...extra,
});
const dish = (data, id) => data.menu.flatMap((s) => s.items).find((it) => it.id === id);

/* ---------- laying the overlay over the menu ---------- */

const ENTREES_AND_PASTA = DATA.menu.filter((s) => s.id === "entrees" || s.id === "pasta").flatMap((s) => s.items.map((it) => it.id || it.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")));

test("every price comes from Clover: with no overlay nothing has one; the wording that carries prices follows them, once", () => {
  const bare = withMenu(DATA, null);
  assert.ok(bare.menu.every((s) => s.items.every((it) => it.price === null && !it.prices?.length)), "no price without Clover");
  assert.equal(bare.menu.find((s) => s.id === "entrees").subtitle, "Served with garlic bread and a house salad or soup");
  assert.doesNotMatch(dish(bare, "eggplant-parmesan").desc, /Add pasta/);
  const d = withMenu(DATA, CLOVER_PRICES);
  const entrees = d.menu.find((s) => s.id === "entrees");
  assert.equal(entrees.subtitle, "Served with garlic bread and a house salad or soup · Upgrade to a Caesar salad +$4 · Add chicken $6 or shrimp $8");
  assert.match(dish(d, "eggplant-parmesan").desc, /mozzarella\. Add pasta \+\$5\.$/);
  assert.equal(dish(d, "bolognese-lasagna").price, 26);
  assert.deepEqual(dish(d, "da-vinci-chianti").prices, [{ label: "Glass", price: 9 }, { label: "Bottle", price: 34 }]);
  assert.equal(dish(d, "tiramisu").price, null, "not priced in Clover yet");
  // Laying it again (the website does, over the built-in menu) doesn't add it twice
  const again = withMenu(d, CLOVER_PRICES);
  assert.equal(again.menu.find((s) => s.id === "entrees").subtitle, entrees.subtitle);
  assert.equal(dish(again, "eggplant-parmesan").desc, dish(d, "eggplant-parmesan").desc);
});

test("the overlay changes prices, words and sections, hides dishes and adds new ones; ids stay put", () => {
  const d = withMenu(DATA, {
    dishes: {
      "chicken-marsala": { price: 28, name: "Chicken Marsala (Tuscan)", desc: "New words." },
      "lamb-piccata": { hidden: true },
      "pesto-pasta": { section: "entrees", veg: false },
      "da-vinci-chianti": { prices: { Glass: 10 } },
    },
    addOns: [
      { id: "chicken", name: "Chicken", price: 7, dishes: ENTREES_AND_PASTA },
      { id: "pasta", name: "Pasta", price: 6, dishes: ["eggplant-parmesan"] },
      { id: "x-wsauce", name: "White Sauce", price: 4, dishes: ["carbonara", "c-garlic"] },
      { id: "x-nope", name: "No Price", dishes: ["carbonara"] },
    ],
    added: [{ id: "c-garlic", section: "appetizers", name: "Garlic Bread", desc: "", price: 6 }],
  });
  const m = dish(d, "chicken-marsala");
  assert.equal(m.price, 28);
  assert.equal(m.name, "Chicken Marsala (Tuscan)");
  assert.equal(m.desc, "New words.");
  assert.equal(dish(d, "lamb-piccata"), undefined);
  assert.ok(d.menu.find((s) => s.id === "entrees").items.some((it) => it.id === "pesto-pasta" && it.veg === false));
  assert.deepEqual(dish(d, "da-vinci-chianti").prices, [{ label: "Glass", price: 10 }], "the bottle has no Clover price, so none");
  assert.match(dish(d, "eggplant-parmesan").desc, /Add pasta \+\$6\.$/);
  assert.equal(d.menu.find((s) => s.id === "pasta").subtitle, "House-made pasta · Served with garlic bread and a house salad or soup · Add chicken $7", "shrimp isn't in the overlay (no Clover price), so it isn't offered");
  // An add-on only some of a section's dishes have goes with each of those dishes
  assert.match(dish(d, "carbonara").desc, /\. Add white sauce \+\$4\.$/);
  assert.deepEqual(dish(d, "carbonara").addOns, [{ id: "chicken", name: "Chicken", price: 7 }, { id: "x-wsauce", name: "White Sauce", price: 4 }], "one without a price is left out");
  assert.equal(dish(d, "c-garlic").price, 6);
  assert.deepEqual(dish(d, "c-garlic").addOns, [{ id: "x-wsauce", name: "White Sauce", price: 4 }], "a dish added from Clover can have add-ons too");
  assert.equal(dish(d, "c-garlic").desc, "Add white sauce +$4.");
  assert.deepEqual(d.addOns.map((a) => a.id), ["chicken", "pasta", "x-wsauce"]);
  // Bad entries in an overlay are left out rather than breaking the menu
  const safe = withMenu(DATA, { dishes: { "caesar-salad": { price: -3 } }, added: [{ id: "x", section: "nope", name: "X", price: 5 }, { id: "y", section: "salads", name: "Y" }] });
  assert.equal(dish(safe, "caesar-salad").price, null);
  assert.equal(dish(safe, "x"), undefined);
  assert.equal(dish(safe, "y"), undefined);
});

test("the pickup menu and the charge follow live.menu; a cart from before a rename still works", () => {
  const live = { date: "2026-12-01", soldOut: [], closures: [], menu: { dishes: { "chicken-marsala": { price: 28, name: "Marsala" } }, addOns: [{ id: "chicken", name: "Chicken", price: 7, dishes: ["chicken-marsala"] }] } };
  const it = pickupMenu(DATA, live).flatMap((s) => s.items).find((x) => x.id === "chicken-marsala");
  assert.equal(it.name, "Marsala");
  assert.equal(it.price, 28);
  assert.deepEqual(it.addOns.map((a) => [a.id, a.price]), [["chicken", 7]], "shrimp has no Clover price here");
  const t = pickupTotals(DATA, live, [{ id: "chicken-marsala", qty: 2, side: "Soup", addOns: ["chicken"] }], { kind: "none" });
  assert.deepEqual(t.problems, []);
  assert.equal(t.subtotal, 70); // (28 + 7) × 2
  // A dessert with a Clover price can be ordered; without one it can't
  const tira = { ...live, menu: { dishes: { tiramisu: { price: 9 } } } };
  assert.ok(pickupMenu(DATA, tira).flatMap((s) => s.items).some((x) => x.id === "tiramisu" && x.price === 9));
  assert.ok(!pickupMenu(DATA, live).flatMap((s) => s.items).some((x) => x.id === "tiramisu"));
});

test("each dish can be on the menu page, the pickup page, both or neither; out of stock is on neither, sold out tonight is marked on the pickup page only", () => {
  const priced = (id, more) => ({ ...CLOVER_PRICES.dishes[id], ...more });
  const overlay = {
    dishes: { ...CLOVER_PRICES.dishes, "caesar-salad": priced("caesar-salad", { offPickup: true }), "lamb-piccata": priced("lamb-piccata", { offMenu: true }), "pesto-pasta": priced("pesto-pasta", { hidden: true }), tiramisu: { price: 10 } },
    added: [
      { id: "c-choc", section: "desserts", name: "Chocolate Cake", desc: "", price: 9, offMenu: true },
      { id: "c-cheese", section: "desserts", name: "Cheese Cake", desc: "", price: 10 },
    ],
  };
  const ids = (sections) => sections.flatMap((s) => s.items.map((i) => i.id));
  const live = { date: "2026-12-01", soldOut: ["tiramisu"], outOfStock: ["c-cheese"], closures: [], menu: overlay };
  // The menu page
  const page = ids(menuPage(DATA, live));
  for (const id of ["caesar-salad", "tiramisu", "da-vinci-chianti"]) assert.ok(page.includes(id), id);
  for (const id of ["lamb-piccata", "pesto-pasta", "c-choc", "c-cheese"]) assert.ok(!page.includes(id), id);
  assert.equal(menuPage(DATA, live).flatMap((s) => s.items).find((i) => i.id === "tiramisu").soldOut, undefined, "sold out tonight isn't shown on the menu page");
  // The pickup page
  const pick = ids(pickupMenu(DATA, live));
  for (const id of ["lamb-piccata", "c-choc", "tiramisu"]) assert.ok(pick.includes(id), id);
  for (const id of ["caesar-salad", "pesto-pasta", "c-cheese", "da-vinci-chianti"]) assert.ok(!pick.includes(id), id);
  assert.equal(pickupMenu(DATA, live).flatMap((s) => s.items).find((i) => i.id === "tiramisu").soldOut, true);
  // Chocolate cake (pickup only) can be ordered; the out-of-stock cheesecake and the menu-only Caesar can't
  assert.deepEqual(pickupTotals(DATA, live, [{ id: "c-choc", qty: 1 }], null).problems, []);
  assert.match(pickupTotals(DATA, live, [{ id: "c-cheese", qty: 1 }], null).problems[0], /isn't on tonight's menu/);
  assert.match(pickupTotals(DATA, live, [{ id: "caesar-salad", qty: 1 }], null).problems[0], /isn't on tonight's menu/);
  // The Menu tab's stock list has every dish on either page, out of stock too, with where it shows
  const stock = new Map(stockList(DATA, live).flatMap((s) => s.items).map((i) => [i.id, i]));
  assert.ok(!stock.has("pesto-pasta"), "on neither page: not listed");
  assert.deepEqual([stock.get("caesar-salad").menu, stock.get("caesar-salad").pickup], [true, false]);
  assert.deepEqual([stock.get("c-choc").menu, stock.get("c-choc").pickup, stock.get("c-choc").price], [false, true, 9]);
  assert.deepEqual([stock.get("da-vinci-chianti").menu, stock.get("da-vinci-chianti").pickup, stock.get("da-vinci-chianti").price], [true, false, null]);
  assert.equal(stock.get("c-cheese").stock, "out");
  assert.equal(stock.get("tiramisu").stock, "tonight");
  assert.equal(stock.get("chicken-marsala").stock, "in");
  // A section with everything out of stock comes off the menu page
  const allOut = { ...live, outOfStock: withMenu(DATA, null).menu.find((s) => s.id === "desserts").items.map((i) => i.id).concat("c-cheese") };
  assert.ok(!menuPage(DATA, allOut).some((s) => s.id === "desserts"));
});

test("every price that can come from Clover has a slot", () => {
  const slots = menuSlots(DATA);
  const ids = new Set(slots.map((s) => s.slot));
  for (const id of ["chicken-marsala", "tiramisu", "da-vinci-chianti|Glass", "da-vinci-chianti|Bottle", "addon:pasta", "addon:chicken", "addon:shrimp", "imported-beer"]) assert.ok(ids.has(id), id);
  assert.equal(ids.size, slots.length, "no slot twice");
  assert.ok(!ids.has("da-vinci-chianti"), "a wine's prices are its glass and bottle");
});

test("matching names: register short forms and small words don't get in the way", () => {
  assert.ok(nameScore("Chicken a la Cacciatore", "Chicken Cacciatore") >= 0.8);
  assert.ok(nameScore("Fettuccine Alfredo", "Fett Alfredo") >= 0.9);
  assert.ok(nameScore("Spaghetti Meatball", "Spaghetti & Meatballs") >= 0.9);
  assert.ok(nameScore("Chicken Marsala", "Lamb Marsala") < 0.6);
  const clover = [
    { ref: "item:1", kind: "item", name: "Chicken Cacciatore", altName: "" },
    { ref: "item:2", kind: "item", name: "Chicken Marsala", altName: "" },
    { ref: "modifier:3", kind: "modifier", name: "Chicken", altName: "" },
  ];
  const slots = menuSlots(DATA);
  assert.equal(suggest(slots.find((s) => s.slot === "chicken-a-la-cacciatore"), clover)[0].ref, "item:1");
  assert.equal(suggest(slots.find((s) => s.slot === "addon:chicken"), clover)[0].ref, "modifier:3", "an add-on prefers a modifier");
});

/* ---------- the backend ---------- */

dbTest("reading the Clover menu links exact names by itself, and the website shows and charges Clover's prices", async () => {
  const r = await syncMenu(env);
  assert.equal(r.ok, true);
  assert.equal(r.items, 12, "deleted items are left out");
  assert.equal(r.modifiers, 3);
  const token = await login();
  const [code, screen] = await call("GET", "/kitchen/menu", null, token);
  assert.equal(code, 200);
  const link = (slot) => screen.slots.find((s) => s.slot === slot).link;
  assert.deepEqual(link("chicken-marsala"), { ref: "item:MARSALA", auto: true });
  assert.equal(link("bolognese-lasagna").ref, "item:LASAGNA");
  assert.equal(link("tiramisu").ref, "item:TIRA");
  assert.equal(link("da-vinci-chianti|Glass").ref, "item:CHIANTI-G");
  assert.equal(link("addon:chicken").ref, "modifier:CHICKEN");
  assert.equal(link("addon:pasta").ref, "modifier:PASTA");
  assert.equal(link("chicken-a-la-cacciatore"), null, "a near name waits for the owners");
  assert.equal(link("fettuccine-alfredo"), null);
  assert.equal(screen.on, undefined, "no switch: Clover's prices are always the ones");
  assert.ok(screen.slots.every((s) => !("price" in s)), "no website prices to show");

  const live = await status();
  assert.equal(live.menu.v, OVERLAY_VERSION);
  assert.equal(live.menu.dishes["chicken-marsala"].price, 28);
  assert.equal(live.menu.dishes.tiramisu.price, 9);
  assert.equal(live.menu.dishes["da-vinci-chianti"].prices.Glass, 10);
  assert.equal(live.menu.addOns.find((a) => a.id === "chicken").price, 7);
  assert.deepEqual(live.menu.addOns.find((a) => a.id === "pasta"), { id: "pasta", name: "Pasta", price: 5, dishes: ["eggplant-parmesan"] });
  // The order is charged Clover's prices: 28 + 7
  const [c2, placed] = await call("POST", "/pickup", order({ expectTotal: 37.89 }));
  assert.equal(c2, 200, JSON.stringify(placed));
  assert.equal(placed.subtotal, 35);
  // A price changed in Clover: after the next read the website follows
  clover.items.find((i) => i.id === "MARSALA").price = 2900;
  await syncMenu(env);
  assert.equal((await status()).menu.dishes["chicken-marsala"].price, 29);
  // The kitchen app's sold-out list shows the same price
  const [, st] = await call("GET", "/kitchen/state", null, token);
  assert.equal(st.menu.flatMap((s) => s.items).find((i) => i.id === "chicken-marsala").price, 29);
});

dbTest("a dish that isn't linked to Clover has no price, so it can't be ordered online", async () => {
  await syncMenu(env);
  const live = await status();
  assert.equal(live.menu.dishes["chicken-a-la-cacciatore"]?.price, undefined);
  assert.ok(!pickupMenu(DATA, live).flatMap((s) => s.items).some((x) => x.id === "chicken-a-la-cacciatore"));
  assert.ok(menuPage(DATA, live).flatMap((s) => s.items).some((x) => x.id === "chicken-a-la-cacciatore" && x.price === null), "still on the menu page, without a price");
  const [code, body] = await call("POST", "/pickup", order({ items: [{ id: "chicken-a-la-cacciatore", qty: 1, side: "Soup" }] }));
  assert.equal(code, 400);
  assert.match(body.error, /isn't on tonight's menu/);
});

dbTest("an overlay saved before every price came from Clover is worked out again on the next /status", async () => {
  await syncMenu(env);
  await env.DB.prepare("UPDATE settings SET value = ?1 WHERE key = 'menuOverlay'").bind(JSON.stringify({ dishes: {}, addOns: {}, added: [] })).run();
  const live = await status();
  assert.equal(live.menu.v, OVERLAY_VERSION);
  assert.equal(live.menu.dishes["chicken-marsala"].price, 28);
});

dbTest("a price that changed while someone was ordering: the order isn't charged a different total", async () => {
  const token = await login();
  await menuAct(token, { action: "sync" });
  // The page was loaded before the price changed in Clover ($27, and $6 chicken): 33 + tax
  const [code, body] = await call("POST", "/pickup", order({ expectTotal: 35.72 }));
  assert.equal(code, 409);
  assert.equal(body.menuChanged, true);
  assert.match(body.error, /your total is now \$37\.89/);
});

dbTest("a dish whose Clover item is gone is hidden; a short read from Clover changes nothing; an unreadable menu says why", async () => {
  const token = await login();
  await menuAct(token, { action: "sync" });
  clover.items = clover.items.filter((i) => i.id !== "MARSALA");
  await syncMenu(env);
  assert.equal((await status()).menu.dishes["chicken-marsala"].hidden, true);
  assert.ok(!pickupMenu(DATA, await status()).flatMap((s) => s.items).some((x) => x.id === "chicken-marsala"));
  const [, screen] = await call("GET", "/kitchen/menu", null, token);
  assert.equal(screen.clover.find((c) => c.ref === "item:MARSALA").gone, true);

  // Clover sends back only 2 items: nothing is marked gone
  const all = clover.items;
  clover.items = all.slice(0, 1);
  clover.groups = [];
  const r = await syncMenu(env);
  assert.equal(r.ok, false);
  assert.match(r.error, /far fewer/);
  assert.equal((await status()).menu.dishes.tiramisu.price, 9, "prices stay as they were");

  clover.status = 403;
  const r2 = await syncMenu(env);
  assert.match(r2.error, /Inventory \(read\)/);
  const [, s2] = await call("GET", "/kitchen/menu", null, token);
  assert.equal(s2.sync.ok, false);
  assert.ok(s2.sync.at, "the last good read is still shown");
});

dbTest("the owners link (never unlink), rename, hide, add from Clover and set items aside", async () => {
  const token = await login();
  await menuAct(token, { action: "sync" });

  let [code, s] = await menuAct(token, { action: "link", slot: "chicken-a-la-cacciatore", ref: "item:CACC" });
  assert.equal(code, 200);
  assert.equal(s.done, "Linked Chicken a la Cacciatore to Clover's Chicken Cacciatore ($26)");
  // Every price comes from Clover, so a price can be linked to another item but never unlinked
  const [cu, unlink] = await menuAct(token, { action: "link", slot: "bolognese-lasagna", ref: "" });
  assert.equal(cu, 400);
  assert.match(unlink.error, /Choose the Clover item/);
  [, s] = await menuAct(token, { action: "link", slot: "bolognese-lasagna", ref: "item:FETT" });
  await syncMenu(env);
  [, s] = await call("GET", "/kitchen/menu", null, token);
  assert.equal(s.slots.find((x) => x.slot === "bolognese-lasagna").link.ref, "item:FETT", "a link the owners chose stays when the menu is read again");

  [code, s] = await menuAct(token, { action: "edit", id: "caesar-salad", name: "Classic Caesar", desc: "Romaine, croutons, Parmesan.", section: "salads", veg: false, favorite: true });
  assert.equal(code, 200);
  assert.deepEqual(s.dishes.find((d) => d.id === "caesar-salad").edit, { name: "Classic Caesar", desc: "Romaine, croutons, Parmesan.", favorite: true }, "only what differs is kept");
  await menuAct(token, { action: "edit", id: "lamb-piccata", name: "Lamb Piccata", desc: "Chunks of lamb in a lemony garlic white wine sauce over pasta.", hidden: true });
  // Which pages: the menu page only, the pickup page only, neither (kept as hidden), both (nothing kept)
  [, s] = await menuAct(token, { action: "edit", id: "pesto-pasta", name: "Pesto Pasta", desc: DATA.menu.flatMap((x) => x.items).find((i) => i.name === "Pesto Pasta").desc, menu: true, pickup: false });
  assert.equal(s.done, "Pesto Pasta: on the menu page only");
  assert.deepEqual(s.dishes.find((d) => d.id === "pesto-pasta").edit, { offPickup: true });
  [, s] = await menuAct(token, { action: "edit", id: "pesto-pasta", name: "Pesto Pasta", desc: DATA.menu.flatMap((x) => x.items).find((i) => i.name === "Pesto Pasta").desc, menu: false, pickup: false });
  assert.deepEqual(s.dishes.find((d) => d.id === "pesto-pasta").edit, { hidden: true });
  [, s] = await menuAct(token, { action: "edit", id: "pesto-pasta", name: "Pesto Pasta", desc: DATA.menu.flatMap((x) => x.items).find((i) => i.name === "Pesto Pasta").desc, menu: false, pickup: true });
  assert.deepEqual(s.dishes.find((d) => d.id === "pesto-pasta").edit, { offMenu: true });

  [code, s] = await menuAct(token, { action: "add", ref: "item:GARLIC", section: "appetizers", name: "Garlic Bread", desc: "Toasted, with butter.", veg: true });
  assert.equal(code, 200);
  assert.equal(s.done, "Put Garlic Bread on the website menu ($6, from Clover)");
  const [c3, bad] = await menuAct(token, { action: "add", ref: "item:OPEN", section: "appetizers" });
  assert.equal(c3, 400);
  assert.match(bad.error, /doesn't have a set price/);
  [, s] = await menuAct(token, { action: "ignore", ref: "item:KIDS" });
  assert.deepEqual(s.ignored, ["item:KIDS"]);

  const live = await status();
  assert.equal(live.menu.dishes["caesar-salad"].name, "Classic Caesar");
  assert.equal(live.menu.dishes["lamb-piccata"].hidden, true);
  assert.equal(live.menu.dishes["chicken-a-la-cacciatore"].price, 26);
  assert.deepEqual(live.menu.added, [{ id: "c-garlic", section: "appetizers", name: "Garlic Bread", desc: "Toasted, with butter.", price: 6, veg: true, favorite: false }]);
  assert.equal(live.menu.dishes["pesto-pasta"].offMenu, true);
  assert.ok(pickupMenu(DATA, live).flatMap((x) => x.items).some((i) => i.id === "pesto-pasta"), "pickup only: on the pickup page");
  assert.ok(!menuPage(DATA, live).flatMap((x) => x.items).some((i) => i.id === "pesto-pasta"), "...and not on the menu page");
  // The new dish can be ordered for pickup
  const [c4, placed] = await call("POST", "/pickup", order({ items: [{ id: "c-garlic", qty: 2 }] }));
  assert.equal(c4, 200, JSON.stringify(placed));
  assert.equal(placed.subtotal, 12);

  // An added dish can be on the pickup page only (a cake that's here some weeks)
  [, s] = await menuAct(token, { action: "add", ref: "item:GARLIC", section: "appetizers", name: "Garlic Bread", desc: "Toasted, with butter.", veg: true, menu: false, pickup: true });
  assert.equal(s.done, "Garlic Bread: on the pickup page only");
  assert.equal(s.added[0].offMenu, true);
  assert.equal((await status()).menu.added[0].offMenu, true);

  [code, s] = await menuAct(token, { action: "remove", ref: "item:GARLIC" });
  assert.equal(code, 200);
  assert.deepEqual((await status()).menu.added, []);
});

dbTest("add-ons: switched on and off for each dish, made from Clover items, renamed, and offered and charged on the website", async () => {
  const token = await login();
  await menuAct(token, { action: "sync" });
  let [code, s] = await call("GET", "/kitchen/menu", null, token);
  // menu-data.js's add-ons, with its dishes until the owners choose
  const chicken = s.addOns.find((a) => a.id === "chicken");
  assert.equal(chicken.builtIn, true);
  assert.equal(chicken.slot, "addon:chicken");
  assert.ok(chicken.dishes.includes("carbonara") && chicken.dishes.includes("chicken-marsala") && !chicken.dishes.includes("caesar-salad"));
  assert.deepEqual(s.addOns.find((a) => a.id === "pasta").dishes, ["eggplant-parmesan"]);

  // White Sauce, an item in Clover's Add On category, made an add-on for Carbonara and the lasagna
  [code, s] = await menuAct(token, { action: "addAddon", ref: "item:WSAUCE", name: "White Sauce", dishes: ["carbonara", "bolognese-lasagna", "not-a-dish"] });
  assert.equal(code, 200, JSON.stringify(s));
  assert.equal(s.done, "Made White Sauce an add-on ($4, from Clover): with 2 dishes");
  assert.deepEqual(s.addOns.find((a) => a.ref === "item:WSAUCE"), { id: "x-wsauce", name: "White Sauce", dishes: ["carbonara", "bolognese-lasagna"], builtIn: false, ref: "item:WSAUCE" });
  let live = await status();
  assert.deepEqual(live.menu.addOns.find((a) => a.id === "x-wsauce"), { id: "x-wsauce", name: "White Sauce", price: 4, dishes: ["carbonara", "bolognese-lasagna"] });
  const pickupDish = (l, id) => pickupMenu(DATA, l).flatMap((x) => x.items).find((i) => i.id === id);
  assert.deepEqual(pickupDish(live, "bolognese-lasagna").addOns.map((a) => a.id), ["chicken", "shrimp", "x-wsauce"]);
  assert.match(menuPage(DATA, live).flatMap((x) => x.items).find((i) => i.id === "carbonara").desc, /Add white sauce \+\$4\.$/);
  let [c2, placed] = await call("POST", "/pickup", order({ items: [{ id: "bolognese-lasagna", qty: 1, side: "Soup", addOns: ["x-wsauce"] }] }));
  assert.equal(c2, 200, JSON.stringify(placed));
  assert.equal(placed.subtotal, 30, "26 + 4");
  const [c3, bad] = await menuAct(token, { action: "addAddon", ref: "item:OPEN", name: "Open", dishes: [] });
  assert.equal(c3, 400);
  assert.match(bad.error, /set price/);

  // From Chicken Marsala's editor: white sauce on, chicken off
  [code, s] = await menuAct(token, { action: "edit", id: "chicken-marsala", name: "Chicken Marsala", desc: dish(withMenu(DATA, null), "chicken-marsala").desc, addOns: ["shrimp", "x-wsauce"] });
  assert.equal(code, 200);
  assert.ok(!s.addOns.find((a) => a.id === "chicken").dishes.includes("chicken-marsala"));
  assert.ok(s.addOns.find((a) => a.id === "shrimp").dishes.includes("chicken-marsala"));
  assert.ok(s.addOns.find((a) => a.id === "x-wsauce").dishes.includes("chicken-marsala"));
  assert.equal(s.dishes.find((d) => d.id === "chicken-marsala").edit, null, "the add-ons are kept with the add-ons, not the dish");
  live = await status();
  assert.deepEqual(pickupDish(live, "chicken-marsala").addOns.map((a) => a.id), ["shrimp", "x-wsauce"]);
  [c2, placed] = await call("POST", "/pickup", order());
  assert.equal(c2, 400, "chicken isn't offered with it anymore");
  assert.match(placed.error, /isn't available/);
  // Not every entrée has chicken now, so it moves from the section's line to each dish that has it
  const page = withMenu(DATA, live.menu, "menu");
  assert.equal(page.menu.find((x) => x.id === "entrees").subtitle, "Served with garlic bread and a house salad or soup · Add shrimp $8");
  assert.match(dish(page, "chicken-parmesan").desc, /Add chicken \+\$7\.$/);
  assert.match(dish(page, "chicken-marsala").desc, /Add white sauce \+\$4\.$/);

  // From an add-on's editor: a new name, and its dishes
  [code, s] = await menuAct(token, { action: "addon", id: "chicken", name: "Grilled Chicken", dishes: ["chicken-parmesan"] });
  assert.equal(s.done, "Saved the Grilled Chicken add-on: with 1 dish");
  assert.deepEqual((await status()).menu.addOns.find((a) => a.id === "chicken"), { id: "chicken", name: "Grilled Chicken", price: 7, dishes: ["chicken-parmesan"] });
  [code, s] = await menuAct(token, { action: "addon", id: "shrimp", name: "Shrimp", dishes: [] });
  assert.equal(s.done, "Saved the Shrimp add-on: not offered with any dish");
  assert.ok(!(await status()).menu.addOns.some((a) => a.id === "shrimp"), "with no dishes it isn't offered anywhere");
  assert.equal((await menuAct(token, { action: "addon", id: "nope", name: "X", dishes: [] }))[0], 400);
  assert.equal((await menuAct(token, { action: "addon", id: "chicken", name: " ", dishes: [] }))[0], 400, "a name is needed");

  // A Clover item can switch between a dish and an add-on
  [code, s] = await menuAct(token, { action: "add", ref: "item:WSAUCE", section: "pasta", name: "White Sauce Pasta", desc: "", addOns: ["chicken"] });
  assert.equal(code, 200);
  assert.ok(!s.addOns.some((a) => a.ref === "item:WSAUCE"), "not an add-on anymore");
  assert.equal(s.added[0].ref, "item:WSAUCE");
  assert.ok(s.addOns.find((a) => a.id === "chicken").dishes.includes("c-wsauce"), "the new dish's add-ons");
  [code, s] = await menuAct(token, { action: "addAddon", ref: "item:WSAUCE", name: "White Sauce", dishes: ["c-wsauce", "bolognese-lasagna"] });
  assert.equal(code, 200);
  assert.deepEqual(s.added, [], "not a dish anymore");
  assert.deepEqual(s.addOns.find((a) => a.ref === "item:WSAUCE").dishes, ["bolognese-lasagna"]);

  [code, s] = await menuAct(token, { action: "removeAddon", id: "x-wsauce" });
  assert.equal(code, 200);
  assert.equal(s.done, "Took the White Sauce add-on off the website");
  assert.ok(!s.addOns.some((a) => a.ref === "item:WSAUCE"));
  assert.equal((await menuAct(token, { action: "removeAddon", id: "chicken" }))[0], 400, "menu-data.js's add-ons stay (they can go with no dishes)");
});

dbTest("Eggplant Parmesan's pasta, linked before it became an add-on like the others, keeps its link", async () => {
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS menu_links (slot TEXT PRIMARY KEY, ref TEXT NOT NULL, auto INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)").run();
  await env.DB.prepare("INSERT INTO menu_links (slot, ref, auto, updated_at) VALUES ('eggplant-parmesan+pasta', 'modifier:PASTA', 0, '2026-11-30T00:00:00Z')").run();
  const token = await login();
  const [, s] = await call("GET", "/kitchen/menu", null, token);
  assert.deepEqual(s.slots.find((x) => x.slot === "addon:pasta").link, { ref: "modifier:PASTA", auto: false });
  assert.ok(!s.slots.some((x) => x.slot.includes("+")));
  assert.deepEqual(builtInAddOns(DATA).find((a) => a.id === "pasta").dishes, ["eggplant-parmesan"]);
});

dbTest("only the owners can see or change the website menu", async () => {
  const kitchen = await login("246810");
  assert.equal((await call("GET", "/kitchen/menu", null, kitchen))[0], 403);
  assert.equal((await menuAct(kitchen, { action: "sync" }))[0], 403);
  // The old "Prices from Clover" switch is gone: Clover's prices are always the ones
  const owner = await login();
  const [code, body] = await menuAct(owner, { action: "switch", on: false });
  assert.equal(code, 400);
  assert.match(body.error, /Unknown change/);
});

test("the overlay leaves out prices Clover can't give: $0, set at the register, or not read yet", () => {
  const links = new Map([["chicken-marsala", { ref: "item:A" }], ["caesar-salad", { ref: "item:B" }], ["tiramisu", { ref: "item:NOT-READ" }]]);
  const clover = [
    { ref: "item:A", kind: "item", name: "Chicken Marsala", price: 0, priceType: "FIXED", gone: false },
    { ref: "item:B", kind: "item", name: "Caesar", price: 1500, priceType: "VARIABLE", gone: false },
  ];
  assert.deepEqual(overlayFrom({ links, clover, edits: new Map() }), { v: OVERLAY_VERSION, dishes: {}, addOns: [], added: [], dressings: { names: DATA.pickup.dressings.names, dishes: DATA.pickup.dressings.dishes }, upgrades: [] });
});

dbTest("salad dressings: the owners change the list and which salads come with a choice; the website follows", async () => {
  const token = await login();
  await menuAct(token, { action: "sync" });
  let [code, s] = await call("GET", "/kitchen/menu", null, token);
  // menu-data.js's until they change them
  assert.deepEqual(s.dressings, { list: DATA.pickup.dressings.names.map((name) => ({ name })), dishes: DATA.pickup.dressings.dishes, side: "House salad" });

  // A new one, one out for now (kept on the list), a blank left out, a dish that isn't on the menu left out
  [code, s] = await menuAct(token, { action: "dressings", list: [{ name: "Ranch" }, { name: "  Honey   mustard " }, { name: "Blue cheese", off: true }, { name: "" }, { name: "Oil~vinegar" }], dishes: ["house-salad", "caesar-salad", "not-a-dish"] });
  assert.equal(code, 200, JSON.stringify(s));
  assert.equal(s.done, "Saved the salad dressings: 3 offered, with 2 dishes and the house salad side");
  assert.deepEqual(s.dressings.list, [{ name: "Ranch" }, { name: "Honey mustard" }, { name: "Blue cheese", off: true }, { name: "Oil vinegar" }]);
  let live = await status();
  assert.deepEqual(live.menu.dressings, { names: ["Ranch", "Honey mustard", "Oil vinegar"], dishes: ["house-salad", "caesar-salad"] });
  const item = (l, id) => pickupMenu(DATA, l).flatMap((x) => x.items).find((i) => i.id === id);
  assert.deepEqual(item(live, "caesar-salad").dressings, ["Ranch", "Honey mustard", "Oil vinegar"]);
  assert.equal(dish(withMenu(DATA, live.menu), "spinach-salad").dressings, undefined, "(no price here, so not on the pickup page)");
  assert.equal(withMenu(DATA, live.menu, "menu").menu.find((x) => x.id === "salads").subtitle, undefined, "two of five salads: each says so instead");

  // Customers choose one of those, with the house salad and with the salads that come with a choice
  let [oc, ob] = await call("POST", "/pickup", order({ items: [{ id: "chicken-marsala", qty: 1, side: "House salad", dressing: "Blue cheese" }] }));
  assert.equal(oc, 400, "not offered now");
  assert.match(ob.error, /Please choose a dressing for the house salad with Chicken Marsala/);
  [oc, ob] = await call("POST", "/pickup", order({ items: [{ id: "chicken-marsala", qty: 1, side: "House salad", dressing: "Honey mustard" }, { id: "caesar-salad", qty: 1, dressing: "Ranch" }] }));
  assert.equal(oc, 200, JSON.stringify(ob));
  assert.ok(ob.ticket.includes("   Dressing: Honey mustard") && ob.ticket.includes("   Dressing: Ranch"));

  // From a salad's editor: on for the spinach salad, off for the Caesar
  const words = (id) => ({ name: dish(withMenu(DATA, null), id).name, desc: DATA.menu.flatMap((x) => x.items).find((it) => it.name === dish(withMenu(DATA, null), id).name).desc });
  [code, s] = await menuAct(token, { action: "edit", id: "spinach-salad", ...words("spinach-salad"), dressing: true });
  assert.equal(code, 200);
  [code, s] = await menuAct(token, { action: "edit", id: "caesar-salad", ...words("caesar-salad"), dressing: false });
  assert.deepEqual(s.dressings.dishes, ["house-salad", "spinach-salad"]);
  assert.equal(s.dishes.find((d) => d.id === "spinach-salad").edit, null, "kept with the dressings, not the dish");
  live = await status();
  assert.equal(item(live, "caesar-salad").dressings, undefined);

  // Every one off: nothing to choose
  [code, s] = await menuAct(token, { action: "dressings", list: [{ name: "Ranch", off: true }], dishes: ["caesar-salad"] });
  assert.equal(s.done, "Saved the salad dressings: none offered, with 1 dish and the house salad side");
  [oc, ob] = await call("POST", "/pickup", order({ items: [{ id: "chicken-marsala", qty: 1, side: "House salad" }, { id: "caesar-salad", qty: 1 }] }));
  assert.equal(oc, 200, JSON.stringify(ob));

  // Twice, or too many, is refused
  [code, s] = await menuAct(token, { action: "dressings", list: [{ name: "Ranch" }, { name: "ranch" }], dishes: [] });
  assert.equal(code, 400);
  assert.equal(s.error, "ranch is on the list twice.");
  [code, s] = await menuAct(token, { action: "dressings", list: Array.from({ length: 21 }, (_, i) => ({ name: "D" + i })), dishes: [] });
  assert.equal(code, 400);
  assert.match(s.error, /more than 20 dressings/);
  // Kitchen staff can't change them
  const [sc] = await menuAct(await login("246810"), { action: "dressings", list: [], dishes: [] });
  assert.equal(sc, 403);
});

dbTest("the Caesar salad upgrade: priced by Clover's Caesar Upgrade item, offered in place of the house salad, turned off and on in the Menu tab", async () => {
  clover.items.push({ id: "CUP", name: "Caesar Upgrade", price: 400, priceType: "FIXED", categories: { elements: [{ name: "Add On" }] } });
  const token = await login();
  // No price until Clover is read, so not offered
  assert.deepEqual((await status()).menu?.upgrades ?? [], []);
  await menuAct(token, { action: "sync" });
  let [code, s] = await call("GET", "/kitchen/menu", null, token);
  const slot = s.slots.find((x) => x.slot === "upgrade:caesar-salad");
  assert.deepEqual([slot.kind, slot.link], ["upgrade", { ref: "item:CUP", auto: true }], "linked to its Clover item by name");
  assert.deepEqual(s.upgrades, [{ id: "caesar-salad", name: "Caesar salad", instead: "House salad", slot: "upgrade:caesar-salad", off: false }]);
  let live = await status();
  assert.deepEqual(live.menu.upgrades, [{ id: "caesar-salad", price: 4 }]);
  const marsala = () => pickupMenu(DATA, live).flatMap((x) => x.items).find((i) => i.id === "chicken-marsala");
  assert.deepEqual([marsala().sides, marsala().sidePrices], [["House salad", "Caesar salad", "Soup"], { "Caesar salad": 4 }]);
  assert.equal(withMenu(DATA, live.menu).menu.find((x) => x.id === "entrees").subtitle, "Served with garlic bread and a house salad or soup · Upgrade to a Caesar salad +$4 · Add chicken $7 or shrimp $8");

  // Ordered: $4 more, no dressing to choose (it comes with Caesar dressing), and the kitchen sees it's the upgrade
  let [oc, ob] = await call("POST", "/pickup", order({ items: [{ id: "chicken-marsala", qty: 2, side: "Caesar salad" }] }));
  assert.equal(oc, 200, JSON.stringify(ob));
  assert.equal(ob.subtotal, 64, "(28 + 4) x 2");
  assert.ok(ob.ticket.includes("   Side: Caesar salad (upgrade)") && !ob.ticket.includes("Dressing"), ob.ticket);

  // Kitchen staff can't change it
  assert.equal((await menuAct(await login("246810"), { action: "upgrade", id: "caesar-salad", on: false }))[0], 403);
  // Turned off: the house salad or soup, as before
  [code, s] = await menuAct(token, { action: "upgrade", id: "caesar-salad", on: false });
  assert.equal(code, 200, JSON.stringify(s));
  assert.equal(s.done, "Stopped offering the Caesar salad upgrade");
  assert.equal(s.upgrades[0].off, true);
  live = await status();
  assert.deepEqual(live.menu.upgrades, []);
  assert.deepEqual([marsala().sides, marsala().sidePrices], [["House salad", "Soup"], undefined]);
  [oc, ob] = await call("POST", "/pickup", order({ items: [{ id: "chicken-marsala", qty: 1, side: "Caesar salad" }] }));
  assert.equal(oc, 400, "not offered now");
  assert.match(ob.error, /Please choose house salad or soup with Chicken Marsala/);
  // And back on
  [code, s] = await menuAct(token, { action: "upgrade", id: "caesar-salad", on: true });
  assert.equal(s.done, "Offering the Caesar salad upgrade in place of the house salad");
  assert.deepEqual((await status()).menu.upgrades, [{ id: "caesar-salad", price: 4 }]);
  assert.equal((await menuAct(token, { action: "upgrade", id: "nope", on: false }))[0], 400);

  // Gone from Clover: no price, so not offered
  clover.items = clover.items.filter((x) => x.id !== "CUP");
  await menuAct(token, { action: "sync" });
  assert.deepEqual((await status()).menu.upgrades, []);
});

dbTest("the limited menu: the owners choose its dishes, switch online pickup to it and back; orders follow", async () => {
  const token = await login();
  await menuAct(token, { action: "sync" });
  const base = (name) => DATA.menu.flatMap((x) => x.items).find((i) => i.name === name);
  // Nothing on it yet, so it can't be switched on
  let [code, s] = await menuAct(token, { action: "limitedMenu", on: true });
  assert.equal(code, 400);
  assert.match(s.error, /Choose the dishes first/);
  assert.deepEqual(s.limitedMenu ?? (await call("GET", "/kitchen/menu", null, token))[1].limitedMenu, { on: false, at: "", who: "", from: "", until: "" });
  // Chosen all at once (Fettuccine Alfredo has no price, so it can't be ordered online anyway)
  [code, s] = await menuAct(token, { action: "limited", ids: ["chicken-marsala", "tiramisu", "fettuccine-alfredo", "not-a-dish"] });
  assert.equal(code, 200);
  assert.equal(s.done, "Saved the limited menu: 3 dishes");
  assert.deepEqual(s.dishes.find((d) => d.id === "tiramisu").edit, { limited: true });
  // ...and in a dish's editor; a save that doesn't send it keeps it
  [, s] = await menuAct(token, { action: "edit", id: "pesto-pasta", name: "Pesto Pasta", desc: base("Pesto Pasta").desc, limited: true });
  assert.equal(s.dishes.find((d) => d.id === "pesto-pasta").edit.limited, true);
  [, s] = await menuAct(token, { action: "edit", id: "chicken-marsala", name: "Chicken Marsala", desc: "New words." });
  assert.deepEqual(s.dishes.find((d) => d.id === "chicken-marsala").edit, { desc: "New words.", limited: true });
  let live = await status();
  assert.equal(live.limited, false);
  assert.equal(live.menu.dishes.tiramisu.limited, true);
  assert.ok(pickupMenu(DATA, live).flatMap((x) => x.items).some((i) => i.id === "bolognese-lasagna"), "off: the whole menu online");

  // Switched on: only those dishes can be ordered online
  [code, s] = await menuAct(token, { action: "limitedMenu", on: true });
  assert.equal(code, 200);
  assert.equal(s.done, "Switched online pickup to the limited menu (3 dishes)");
  assert.deepEqual([s.limitedMenu.on, s.limitedMenu.who], [true, "Mom"]);
  live = await status();
  assert.equal(live.limited, true);
  assert.deepEqual(pickupMenu(DATA, live).flatMap((x) => x.items).map((i) => i.id).sort(), ["chicken-marsala", "pesto-pasta", "tiramisu"]);
  assert.ok(menuPage(DATA, live).flatMap((x) => x.items).some((i) => i.id === "bolognese-lasagna"), "the menu page still has every dish");
  const [c1] = await call("POST", "/pickup", order({ items: [{ id: "bolognese-lasagna", qty: 1, side: "Soup" }] }));
  assert.equal(c1, 400, "a dish that isn't on it can't be ordered");
  const [c2, b2] = await call("POST", "/pickup", order({ items: [{ id: "tiramisu", qty: 2 }] }));
  assert.equal(c2, 200, JSON.stringify(b2));
  assert.equal(b2.subtotal, 18);
  const [, st] = await call("GET", "/kitchen/state", null, token);
  assert.equal(st.live.limited, true, "the kitchen app says so");
  assert.equal((await menuAct(token, { action: "limited", ids: [] }))[0], 400, "it can't be emptied while it's on");

  // Back to the full menu
  [, s] = await menuAct(token, { action: "limitedMenu", on: false });
  assert.equal(s.done, "Switched online pickup back to the full menu");
  assert.equal(s.limitedMenu.on, false);
  assert.equal((await status()).limited, false);
  assert.equal((await menuAct(token, { action: "limitedMenu", on: false }))[0], 400, "already the full menu");
  // A dish taken off it loses the flag (and only that)
  [, s] = await menuAct(token, { action: "limited", ids: ["tiramisu"] });
  assert.equal(s.dishes.find((d) => d.id === "pesto-pasta").edit, null);
  assert.deepEqual(s.dishes.find((d) => d.id === "chicken-marsala").edit, { desc: "New words." });
  // A dish added from Clover can be on it too
  await menuAct(token, { action: "add", ref: "item:GARLIC", section: "appetizers", name: "Garlic Bread", desc: "" });
  [, s] = await menuAct(token, { action: "limited", ids: ["tiramisu", "c-garlic"] });
  assert.equal(s.added[0].limited, true);
  assert.equal((await status()).menu.added[0].limited, true);
  [, s] = await menuAct(token, { action: "add", ref: "item:GARLIC", section: "appetizers", name: "Garlic Bread", desc: "Toasted." });
  assert.equal(s.added[0].limited, true, "saving it again keeps it");
  [, s] = await menuAct(token, { action: "limited", ids: ["tiramisu"] });
  assert.equal(s.added[0].limited, undefined);
});

dbTest("the limited menu by the day: just tonight, planned for a day to come, or until it's switched back; the full menu comes back by itself", async () => {
  const token = await login();
  await menuAct(token, { action: "sync" });
  await menuAct(token, { action: "limited", ids: ["chicken-marsala", "tiramisu"] });
  const on = async () => (await status()).limited;
  const day = (iso) => { env.TEST_NOW = iso; };
  day("2026-12-19T01:00:00Z"); // Fri Dec 18, 5 PM
  // Just tonight
  let [code, s] = await menuAct(token, { action: "limitedMenu", on: true, until: "2026-12-18" });
  assert.equal(code, 200, JSON.stringify(s));
  assert.equal(s.done, "Switched online pickup to the limited menu for tonight (2 dishes)");
  assert.deepEqual([s.limitedMenu.on, s.limitedMenu.from, s.limitedMenu.until, s.limitedMenu.who], [true, "", "2026-12-18", "Mom"]);
  assert.equal(await on(), true);
  const since = s.limitedMenu.at;
  // Longer, without switching it off: when it was switched on stays
  day("2026-12-19T03:00:00Z");
  [, s] = await menuAct(token, { action: "limitedMenu", on: true, until: "2026-12-19" });
  assert.equal(s.done, "The limited menu is on through Sat, Dec 19");
  assert.equal(s.limitedMenu.at, since);
  day("2026-12-20T01:00:00Z");
  assert.equal(await on(), true, "still on, on its last day");
  // The next morning the full menu is back by itself
  day("2026-12-20T17:00:00Z");
  assert.equal(await on(), false);
  assert.equal((await call("GET", "/kitchen/menu", null, token))[1].limitedMenu.on, false);
  assert.equal((await menuAct(token, { action: "limitedMenu", on: false }))[0], 400, "nothing to switch back");

  // Planned for New Year's Eve: the full menu until then
  [code, s] = await menuAct(token, { action: "limitedMenu", on: true, from: "2026-12-31", until: "2026-12-31" });
  assert.equal(s.done, "Planned the limited menu for Thu, Dec 31 (2 dishes)");
  assert.deepEqual([s.limitedMenu.on, s.limitedMenu.from, s.limitedMenu.until], [false, "2026-12-31", "2026-12-31"]);
  assert.equal(await on(), false);
  [code, s] = await menuAct(token, { action: "limited", ids: [] });
  assert.equal(code, 400);
  assert.match(s.error, /planned for Thu, Dec 31/);
  day("2026-12-31T20:00:00Z");
  assert.equal(await on(), true);
  day("2027-01-02T01:00:00Z");
  assert.equal(await on(), false);
  // Taken off the plan
  await menuAct(token, { action: "limitedMenu", on: true, from: "2027-01-08", until: "2027-01-09" });
  [, s] = await menuAct(token, { action: "limitedMenu", on: false });
  assert.equal(s.done, "Took the limited menu off the plan (it was for Fri, Jan 8 through Sat, Jan 9)");
  // Days that make no sense
  for (const bad of [{ from: "2026-12-30" }, { until: "2026-12-30" }, { from: "2027-01-09", until: "2027-01-08" }, { from: "2027-06-01" }, { until: "soon" }]) {
    assert.equal((await menuAct(token, { action: "limitedMenu", on: true, ...bad }))[0], 400, JSON.stringify(bad));
  }
  assert.equal(await on(), false);
  // On tonight, then planned for later instead: the full menu is back until then, and it says so
  await menuAct(token, { action: "limitedMenu", on: true, until: "2027-01-01" });
  assert.equal(await on(), true);
  [, s] = await menuAct(token, { action: "limitedMenu", on: true, from: "2027-01-08", until: "2027-01-08" });
  assert.equal(s.done, "Planned the limited menu for Fri, Jan 8 (2 dishes), with the full menu until then");
  assert.equal(await on(), false);
  await menuAct(token, { action: "limitedMenu", on: false });
  // Until it's switched back
  await menuAct(token, { action: "limitedMenu", on: true });
  day("2027-03-01T20:00:00Z");
  assert.equal(await on(), true);
});

dbTest("gluten-free for a set price from Clover, sides on the pickup page, deleting a dish and putting it back, and a food allergy on the order", async () => {
  clover.items.push(
    { id: "GF", name: "Gluten Free", price: 400, priceType: "FIXED", categories: { elements: [{ name: "Add On" }] } },
    { id: "MARINARA", name: "Marinara", price: 300, priceType: "FIXED" },
    { id: "MEATBALLS", name: "Meat Balls (2)", price: 1000, priceType: "FIXED" },
  );
  await syncMenu(env);
  const token = await login();

  // Sides: priced by their own Clover items, ordered like any dish; one Clover item can price
  // both a side and an add-on (White Sauce: the Alfredo Sauce side and the Ravioli's add-on)
  let live = await status();
  const sides = pickupMenu(DATA, live).find((s) => s.id === "sides");
  assert.deepEqual(sides.items.map((x) => [x.name, x.price]), [["Marinara", 3], ["Alfredo Sauce", 4], ["Meatballs", 10]]);

  // Gluten-free: the dishes the owners choose, at the price of Clover's "Gluten Free"
  assert.equal(live.menu.glutenFree.price, 4);
  let [code, body] = await menuAct(token, { action: "glutenFree", ids: ["chicken-marsala", "nope"] });
  assert.equal(code, 200, JSON.stringify(body));
  assert.equal(body.done, "Saved the gluten-free dishes: 1 dish can be made gluten-free");
  live = await status();
  assert.equal(dish(withMenu(DATA, live.menu, "pickup"), "chicken-marsala").gf, true);
  assert.equal(dish(withMenu(DATA, live.menu, "pickup"), "bolognese-lasagna").gf, undefined);
  assert.equal(dish({ menu: pickupMenu(DATA, live) }, "chicken-marsala").glutenFree, 4);
  [code, body] = await call("POST", "/pickup", order({ items: [{ id: "chicken-marsala", qty: 2, side: "Soup", gf: true }, { id: "marinara", qty: 1 }] }));
  assert.equal(code, 200, JSON.stringify(body));
  assert.equal(body.subtotal, 67, "(28 + 4) x 2 + 3");
  // Only a dish that can be made gluten-free
  [code, body] = await call("POST", "/pickup", order({ items: [{ id: "bolognese-lasagna", qty: 1, side: "Soup", gf: true }] }));
  assert.equal(code, 400);
  assert.match(body.error, /can't be ordered gluten-free online/);

  // A food allergy: the box ticked needs what it is; it heads the kitchen's email and the customer's
  [code, body] = await call("POST", "/pickup", order({ hasAllergy: true, allergy: "  " }));
  assert.equal(code, 400);
  assert.match(body.error, /Tell us what the food allergy is/);
  mails = [];
  [code, body] = await call("POST", "/pickup", order({ hasAllergy: true, allergy: "Tree nuts (severe)" }));
  assert.equal(code, 200, JSON.stringify(body));
  const kitchen = mails.find((m) => /^TEST FOOD ALLERGY: Pickup order/.test(m.subject));
  assert.ok(kitchen, mails.map((m) => m.subject).join(" | "));
  assert.match(kitchen.html, /Food allergy:<\/strong> Tree nuts \(severe\)/);
  const customer = mails.find((m) => m.to?.[0] === "maria@example.com");
  assert.match(customer.text, /Food allergy: Tree nuts \(severe\)\. We've flagged your order/);
  const [, st] = await call("GET", "/kitchen/state", null, token);
  assert.equal(st.orders.find((o) => o.number === body.number)?.allergy, "Tree nuts (severe)");
  // Unticked, any words typed are dropped
  [code, body] = await call("POST", "/pickup", order({ hasAllergy: false, allergy: "Shellfish" }));
  assert.equal(code, 200);
  const [, st2] = await call("GET", "/kitchen/state", null, token);
  assert.equal(st2.orders.find((o) => o.number === body.number)?.allergy, "");

  // Deleting a dish: off the menu page and the pickup page, and back as it was
  [code, body] = await menuAct(token, { action: "delete", id: "tiramisu" });
  assert.equal(code, 200, JSON.stringify(body));
  assert.equal(body.done, "Deleted Tiramisu from the menu");
  live = await status();
  assert.ok(!menuPage(DATA, live).flatMap((s) => s.items).some((x) => x.id === "tiramisu"));
  assert.ok(!pickupMenu(DATA, live).flatMap((s) => s.items).some((x) => x.id === "tiramisu"));
  [code, body] = await call("POST", "/pickup", order({ items: [{ id: "tiramisu", qty: 1 }] }));
  assert.equal(code, 400);
  assert.equal((await menuAct(token, { action: "delete", id: "tiramisu" }))[0], 400, "already deleted");
  [code, body] = await menuAct(token, { action: "restore", id: "tiramisu" });
  assert.equal(body.done, "Put Tiramisu back on the menu");
  live = await status();
  assert.equal(dish({ menu: pickupMenu(DATA, live) }, "tiramisu").price, 9);
  assert.equal((await menuAct(token, { action: "restore", id: "tiramisu" }))[0], 400, "not deleted");
});
