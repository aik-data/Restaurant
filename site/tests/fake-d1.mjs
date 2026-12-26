/*
 * A stand-in for Cloudflare D1 in tests, on Node's built-in SQLite, so the
 * Worker's real SQL runs against a real (in-memory) database.
 * Supports what worker/src/store.js uses: prepare().bind().all/first/run, batch.
 */
// node:sqlite needs Node 22.13 or newer; on older versions the database tests are skipped
let DatabaseSync = null;
try { ({ DatabaseSync } = await import("node:sqlite")); } catch { /* not available */ }
export const hasSqlite = !!DatabaseSync;

import { CLOVER_PRICES } from "./clover-prices.mjs";

// What D1 refuses and SQLite here would let through (developers.cloudflare.com/d1/platform/limits), so
// a query that would only fail on Cloudflare fails in the tests too
const MAX_LIKE_BYTES = 50, MAX_BOUND = 100;
const likes = new Map(); // pattern -> what it matches
/** SQLite's LIKE: % any characters, _ one, letters A to Z in either case; the character before one of them (escape) makes it plain */
function like(pattern, text, escape) {
  if (pattern == null || text == null) return null;
  const p = String(pattern), key = (escape ?? "") + "\n" + p;
  if (Buffer.byteLength(p) > MAX_LIKE_BYTES) throw new Error(`LIKE or GLOB pattern too complex (D1 takes ${MAX_LIKE_BYTES} bytes): ${p}`);
  if (!likes.has(key)) {
    let re = "";
    for (let i = 0; i < p.length; i++) {
      if (escape && p[i] === escape) re += (p[++i] ?? "").replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
      else re += p[i] === "%" ? "[^]*" : p[i] === "_" ? "[^]" : p[i].replace(/[\\^$.*+?()[\]{}|]/g, "\\$&").replace(/[a-z]/i, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
    }
    likes.set(key, new RegExp(`^${re}$`));
  }
  return likes.get(key).test(String(text)) ? 1 : 0;
}

/**
 * prices: start with the menu's prices as read from Clover (clover-prices.mjs),
 * saved as the Worker saves them; false for a restaurant that hasn't read Clover yet.
 */
export function fakeD1({ prices = true } = {}) {
  const db = new DatabaseSync(":memory:");
  db.function("like", { deterministic: true }, (pattern, text) => like(pattern, text));
  db.function("like", { deterministic: true }, (pattern, text, escape) => like(pattern, text, escape));
  if (prices) {
    db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)");
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('menuOverlay', ?, ?)").run(JSON.stringify(CLOVER_PRICES), new Date().toISOString());
  }
  const statement = (sql, args = []) => ({
    bind: (...values) => {
      if (values.length > MAX_BOUND) throw new Error(`too many SQL variables (D1 takes ${MAX_BOUND}): ${values.length}`);
      return statement(sql, values);
    },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => {
      const r = db.prepare(sql).run(...args);
      return { meta: { last_row_id: Number(r.lastInsertRowid), changes: r.changes } };
    },
  });
  return {
    prepare: (sql) => statement(sql),
    batch: async (statements) => {
      const out = [];
      for (const s of statements) out.push(await s.run());
      return out;
    },
  };
}
