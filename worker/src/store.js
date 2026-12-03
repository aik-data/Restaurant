/*
 * The kitchen database: Cloudflare D1 (SQLite), bound to this Worker as
 * env.DB in wrangler.toml. It holds:
 *   settings        what the kitchen app controls (sold out, pause, notice...)
 *   orders          online pickup orders
 *   log             who changed what in the kitchen app, and when
 *   login_attempts  wrong PINs, to slow down guessing
 *   sends           orders and requests sent from each connection, for the hourly limits
 * Tables are created on first use, so a new database needs no setup.
 * Without env.DB (local tests of catering emails), reads return defaults.
 */

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, pickup_date TEXT NOT NULL, pickup_time TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL, items TEXT NOT NULL, subtotal REAL NOT NULL, tax REAL NOT NULL, tip REAL NOT NULL, total REAL NOT NULL, notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new', test INTEGER NOT NULL DEFAULT 0, checkout_id TEXT, asap INTEGER NOT NULL DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS orders_by_pickup ON orders (pickup_date, pickup_time)",
  "CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS login_attempts (ip TEXT NOT NULL, at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS sends (kind TEXT NOT NULL, who TEXT NOT NULL, at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS sends_by_who ON sends (kind, who, at)",
];

// Columns added after the first version: each runs once and fails harmlessly once it's there
const ADDED_COLUMNS = ["ALTER TABLE orders ADD COLUMN asap INTEGER NOT NULL DEFAULT 0"];

const ready = new WeakMap(); // one schema check per database per Worker instance

async function setUp(DB) {
  await DB.batch(SCHEMA.map((q) => DB.prepare(q)));
  for (const q of ADDED_COLUMNS) {
    try { await DB.prepare(q).run(); } catch { /* already added */ }
  }
}

async function db(env) {
  if (!env.DB) return null;
  if (!ready.has(env.DB)) {
    ready.set(env.DB, setUp(env.DB).catch((err) => { ready.delete(env.DB); throw err; }));
  }
  await ready.get(env.DB);
  return env.DB;
}

export const hasDatabase = (env) => !!env.DB;
const nowIso = () => new Date().toISOString();

/** Every setting, as { key: value } with the JSON already parsed */
export async function getSettings(env) {
  const d = await db(env);
  if (!d) return {};
  const { results } = await d.prepare("SELECT key, value FROM settings").all();
  const out = {};
  for (const r of results) { try { out[r.key] = JSON.parse(r.value); } catch { /* ignore a bad row */ } }
  return out;
}

export async function setSetting(env, key, value) {
  const d = await db(env);
  await d.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(key, JSON.stringify(value), nowIso()).run();
}

export async function addLog(env, who, action) {
  const d = await db(env);
  await d.prepare("INSERT INTO log (at, who, action) VALUES (?1, ?2, ?3)").bind(nowIso(), who, action).run();
}

export async function recentLog(env, limit = 30) {
  const d = await db(env);
  if (!d) return [];
  const { results } = await d.prepare("SELECT at, who, action FROM log ORDER BY id DESC LIMIT ?1").bind(limit).all();
  return results;
}

const orderNumber = (id) => "P-" + (1000 + id);

function readOrderRow(r) {
  let items = [];
  try { items = JSON.parse(r.items); } catch { /* keep empty */ }
  return { ...r, number: orderNumber(r.id), items, test: !!r.test, asap: !!r.asap };
}

/** Saves a pickup order; returns it with its id and number ("P-1047") */
export async function insertOrder(env, o) {
  const d = await db(env);
  const res = await d.prepare(
    "INSERT INTO orders (created_at, pickup_date, pickup_time, name, phone, email, items, subtotal, tax, tip, total, notes, status, test, asap) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'new', ?13, ?14)"
  ).bind(nowIso(), o.pickup_date, o.pickup_time, o.name, o.phone, o.email, JSON.stringify(o.items), o.subtotal, o.tax, o.tip, o.total, o.notes || "", o.test ? 1 : 0, o.asap ? 1 : 0).run();
  const id = Number(res.meta.last_row_id);
  return { ...o, id, number: orderNumber(id), status: "new" };
}

/** A day's pickup orders, earliest pickup first */
export async function ordersOn(env, date) {
  const d = await db(env);
  if (!d) return [];
  const { results } = await d.prepare("SELECT * FROM orders WHERE pickup_date = ?1 ORDER BY pickup_time, id").bind(date).all();
  return results.map(readOrderRow);
}

export async function getOrder(env, id) {
  const d = await db(env);
  const r = await d.prepare("SELECT * FROM orders WHERE id = ?1").bind(id).first();
  return r ? readOrderRow(r) : null;
}

export async function setOrderStatus(env, id, status) {
  const d = await db(env);
  await d.prepare("UPDATE orders SET status = ?1 WHERE id = ?2").bind(status, id).run();
}

/** How many orders are already due at each pickup time on a date, { "17:15": 2 } */
export async function slotCounts(env, date) {
  const d = await db(env);
  if (!d) return {};
  const { results } = await d.prepare("SELECT pickup_time AS t, COUNT(*) AS n FROM orders WHERE pickup_date = ?1 AND status != 'cancelled' GROUP BY pickup_time").bind(date).all();
  return Object.fromEntries(results.map((r) => [r.t, Number(r.n)]));
}

/* ---------- wrong-PIN tracking ---------- */

export async function recentFailedLogins(env, ip, minutes) {
  const d = await db(env);
  const since = new Date(Date.now() - minutes * 60000).toISOString();
  const r = await d.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ?1 AND at > ?2").bind(ip, since).first();
  return Number(r?.n || 0);
}

export async function recordFailedLogin(env, ip) {
  const d = await db(env);
  const dayAgo = new Date(Date.now() - 864e5).toISOString();
  await d.batch([
    d.prepare("INSERT INTO login_attempts (ip, at) VALUES (?1, ?2)").bind(ip, nowIso()),
    d.prepare("DELETE FROM login_attempts WHERE at < ?1").bind(dayAgo),
  ]);
}

export async function clearFailedLogins(env, ip) {
  const d = await db(env);
  await d.prepare("DELETE FROM login_attempts WHERE ip = ?1").bind(ip).run();
}

/* ---------- orders and requests per connection ---------- */

/** How many orders (kind "pickup") or catering/event requests (kind "request") this connection sent lately */
export async function recentSends(env, kind, who, minutes) {
  const d = await db(env);
  if (!d) return 0;
  const since = new Date(Date.now() - minutes * 60000).toISOString();
  const r = await d.prepare("SELECT COUNT(*) AS n FROM sends WHERE kind = ?1 AND who = ?2 AND at > ?3").bind(kind, who, since).first();
  return Number(r?.n || 0);
}

/** Counts one order or request. Never fails: by now the order is saved or the emails are sent. */
export async function recordSend(env, kind, who) {
  try {
    const d = await db(env);
    if (!d) return;
    const dayAgo = new Date(Date.now() - 864e5).toISOString();
    await d.batch([
      d.prepare("INSERT INTO sends (kind, who, at) VALUES (?1, ?2, ?3)").bind(kind, who, nowIso()),
      d.prepare("DELETE FROM sends WHERE at < ?1").bind(dayAgo),
    ]);
  } catch (err) {
    console.error("Couldn't count a send:", err.message);
  }
}
