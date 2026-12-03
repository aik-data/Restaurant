/*
 * A stand-in for Cloudflare D1 in tests, on Node's built-in SQLite, so the
 * Worker's real SQL runs against a real (in-memory) database.
 * Supports what worker/src/store.js uses: prepare().bind().all/first/run, batch.
 */
// node:sqlite needs Node 22.13 or newer; on older versions the database tests are skipped
let DatabaseSync = null;
try { ({ DatabaseSync } = await import("node:sqlite")); } catch { /* not available */ }
export const hasSqlite = !!DatabaseSync;

export function fakeD1() {
  const db = new DatabaseSync(":memory:");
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
