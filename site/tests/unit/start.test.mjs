/*
 * What a new copy of the Worker does before its first answer (worker/src/store.js setUp). Cloudflare starts
 * copies often and stops a request that computes too long, so only the first one ever sets the database up.
 */
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { getSettings, setSetting } from "../../../worker/src/store.js";
import { withMenu } from "../../src/lib/menu-live.js";
import { PERFETTO as DATA } from "../../src/lib/menu-data.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });
/** The same database as a new copy of the Worker sees it, counting what's asked of it */
const copyOf = (DB) => { const c = { asked: 0, DB: { prepare: (q) => { c.asked++; return DB.prepare(q); }, batch: (l) => DB.batch(l) } }; return c; };

test("the database is set up once; after that a new copy asks one question", async () => {
  const DB = fakeD1(), first = copyOf(DB), second = copyOf(DB);
  await setSetting(first, "paused", true);
  assert.ok(first.asked > 50, "the first one makes the tables");
  assert.equal((await getSettings(second)).paused, true);
  assert.equal(second.asked, 2, "is it set up, and the settings");
});

test("a database set up by an older version is brought up to date", async () => {
  const DB = fakeD1();
  await getSettings(copyOf(DB));
  await DB.prepare("UPDATE table_seen SET data = 'older' WHERE key = 'schema'").run();
  await DB.prepare("DROP TABLE table_seats").run();
  await getSettings(copyOf(DB));
  assert.ok(await DB.prepare("SELECT COUNT(*) AS n FROM table_seats").first());
  const again = copyOf(DB);
  await getSettings(again);
  assert.equal(again.asked, 2);
});

test("a step that fails for another reason runs again next time", async () => {
  const DB = fakeD1();
  const shaky = { DB: { batch: (l) => DB.batch(l), prepare: (q) => (/ADD COLUMN allergy/.test(q) ? { run: async () => { throw new Error("Network connection lost."); } } : DB.prepare(q)) } };
  await getSettings(shaky);
  assert.equal(await DB.prepare("SELECT data FROM table_seen WHERE key = 'schema'").first(), null);
  await getSettings(copyOf(DB));
  await DB.prepare("SELECT allergy FROM orders").all();
});

test("the menu is laid out once while its prices are the same", async () => {
  const env = copyOf(fakeD1());
  await setSetting(env, "menuOverlay", { v: 1, dishes: { tiramisu: { price: 9 } } });
  const price = (o) => withMenu(DATA, o, "menu").menu.flatMap((s) => s.items).find((i) => i.id === "tiramisu").price;
  const a = (await getSettings(env)).menuOverlay, b = (await getSettings(env)).menuOverlay;
  assert.equal(withMenu(DATA, a, "menu"), withMenu(DATA, b, "menu"));
  assert.equal(price(b), 9);
  await setSetting(env, "menuOverlay", { v: 1, dishes: { tiramisu: { price: 10 } } });
  assert.equal(price((await getSettings(env)).menuOverlay), 10);
});
