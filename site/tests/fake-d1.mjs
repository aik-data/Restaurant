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

/**
 * prices: start with the menu's prices as read from Clover (clover-prices.mjs),
 * saved as the Worker saves them; false for a restaurant that hasn't read Clover yet.
 */
export function fakeD1({ prices = true } = {}) {
  const db = new DatabaseSync(":memory:");
  if (prices) {
    db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)");
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('menuOverlay', ?, ?)").run(JSON.stringify(CLOVER_PRICES), new Date().toISOString());
  }
  const statement = (sql, args = []) => ({
    bind: (...values) => statement(sql, values),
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
