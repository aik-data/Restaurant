/*
 * The kitchen database: Cloudflare D1 (SQLite), bound to this Worker as
 * env.DB in wrangler.toml. It holds:
 *   settings        what the kitchen app controls (sold out, pause, notice...)
 *   orders          online pickup orders
 *   log             who changed what in the kitchen app, and when
 *   login_attempts  wrong PINs, to slow down guessing
 *   sends           orders and requests sent from each connection, for the hourly limits
 *   requests        catering orders and private event inquiries, for the kitchen app's Catering tab
 *   push_subs       phones that get a notification for each new order or request
 *   vault           keys the Worker makes for itself (the push notification key, the key that
 *                   signs unsubscribe links) and the staff PIN once the owners change it in
 *                   the app (salted hash); never sent out
 *   contacts        one row per email address that ordered pickup or joined the email list,
 *                   and whether it's on the list (see promos.js)
 *   promo_codes     personal promo codes: each belongs to one email address and works once
 *   campaigns       promo emails the owners sent from the kitchen app
 *   outbox          promo emails waiting to go out (thank-you offers a day after a first
 *                   order, campaigns), sent a few at a time by the Worker's schedule
 * Tables are created on first use, so a new database needs no setup.
 * Orders and requests are kept (the kitchen app's History and Catering tabs
 * read them); nothing deletes them automatically.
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
  "CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, kind TEXT NOT NULL, event_date TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL, guests INTEGER NOT NULL DEFAULT 0, title TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '{}', notes TEXT NOT NULL DEFAULT '', total REAL, quote TEXT, status TEXT NOT NULL DEFAULT 'new', status_at TEXT, emailed INTEGER NOT NULL DEFAULT 1, confirmation_sent INTEGER NOT NULL DEFAULT 1)",
  "CREATE INDEX IF NOT EXISTS requests_by_date ON requests (event_date)",
  "CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, who TEXT NOT NULL, created_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS vault (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  // list: 'none' (a customer, not on the list), 'pending' (signed up, hasn't confirmed), 'subscribed', 'unsubscribed'
  "CREATE TABLE IF NOT EXISTS contacts (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'order', list TEXT NOT NULL DEFAULT 'none', list_at TEXT)",
  // kind: 'thanks' (after a first order), 'email' (a campaign), 'gift' (made by the owners for one customer)
  "CREATE TABLE IF NOT EXISTS promo_codes (code TEXT PRIMARY KEY, contact_id INTEGER NOT NULL, email TEXT NOT NULL, kind TEXT NOT NULL, campaign_id INTEGER, type TEXT NOT NULL, value REAL NOT NULL, min_order REAL NOT NULL DEFAULT 0, days TEXT NOT NULL DEFAULT '', expires TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', used_at TEXT, order_id INTEGER, void_at TEXT, test INTEGER NOT NULL DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS promo_codes_by_email ON promo_codes (email)",
  "CREATE INDEX IF NOT EXISTS promo_codes_by_campaign ON promo_codes (campaign_id)",
  "CREATE TABLE IF NOT EXISTS campaigns (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, created_by TEXT NOT NULL, subject TEXT NOT NULL, message TEXT NOT NULL, offer TEXT NOT NULL DEFAULT '', audience TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'sending', total INTEGER NOT NULL DEFAULT 0)",
  // kind: 'thanks' | 'campaign' | 'gift' | 'confirm' (sign-up confirmation) | 'test'; status: 'queued' | 'sent' | 'failed' | 'skipped'
  "CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, contact_id INTEGER NOT NULL DEFAULT 0, campaign_id INTEGER, order_id INTEGER, code TEXT, send_after TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', tries INTEGER NOT NULL DEFAULT 0, sent_at TEXT, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS outbox_queue ON outbox (status, send_after)",
  "CREATE INDEX IF NOT EXISTS outbox_by_campaign ON outbox (campaign_id)",
  // One thank-you offer per first order, however many times it's queued
  "CREATE UNIQUE INDEX IF NOT EXISTS outbox_one_thanks ON outbox (order_id) WHERE kind = 'thanks'",
];

// Columns added after the first version: each runs once and fails harmlessly once it's there
const ADDED_COLUMNS = [
  "ALTER TABLE orders ADD COLUMN asap INTEGER NOT NULL DEFAULT 0",
  // Did the order email reach the restaurant's inbox, and the confirmation the customer? (empty for orders from before)
  "ALTER TABLE orders ADD COLUMN emailed INTEGER",
  "ALTER TABLE orders ADD COLUMN confirmation_sent INTEGER",
  // A personal promo code used on the order, and what it took off the food
  "ALTER TABLE orders ADD COLUMN promo_code TEXT",
  "ALTER TABLE orders ADD COLUMN discount REAL NOT NULL DEFAULT 0",
  // The phone number's last 10 digits, to tell a first order from a returning customer's
  "ALTER TABLE orders ADD COLUMN phone_key TEXT",
];

/** "(661) 555-0100" and "+1 661 555 0100" -> "6615550100" */
export const phoneKey = (phone) => String(phone || "").replace(/\D/g, "").slice(-10);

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
  const flag = (v) => (v == null ? null : !!v);
  const { phone_key: _k, ...row } = r;
  return { ...row, number: orderNumber(r.id), items, test: !!r.test, asap: !!r.asap, discount: Number(r.discount) || 0, promo_code: r.promo_code || null, emailed: flag(r.emailed), confirmation_sent: flag(r.confirmation_sent) };
}

/** Saves a pickup order; returns it with its id and number ("P-1047") */
export async function insertOrder(env, o) {
  const d = await db(env);
  const res = await d.prepare(
    "INSERT INTO orders (created_at, pickup_date, pickup_time, name, phone, email, items, subtotal, tax, tip, total, notes, status, test, asap, promo_code, discount, phone_key) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'new', ?13, ?14, ?15, ?16, ?17)"
  ).bind(nowIso(), o.pickup_date, o.pickup_time, o.name, o.phone, o.email, JSON.stringify(o.items), o.subtotal, o.tax, o.tip, o.total, o.notes || "", o.test ? 1 : 0, o.asap ? 1 : 0, o.promo_code || null, o.discount || 0, phoneKey(o.phone)).run();
  const id = Number(res.meta.last_row_id);
  return { ...o, discount: o.discount || 0, promo_code: o.promo_code || null, id, number: orderNumber(id), status: "new" };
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

/** Notes whether the order's two emails went out. Never fails: the order is saved either way. */
export async function setOrderEmails(env, id, emailed, confirmationSent) {
  try {
    const d = await db(env);
    await d.prepare("UPDATE orders SET emailed = ?1, confirmation_sent = ?2 WHERE id = ?3").bind(emailed ? 1 : 0, confirmationSent ? 1 : 0, id).run();
  } catch (err) {
    console.error("Couldn't note the order's emails:", err.message);
  }
}

/**
 * Pickup orders with pickup dates from..to (YYYY-MM-DD, both included), newest first,
 * for the History tab. At most `limit`; `more` says there were more.
 */
export async function ordersBetween(env, from, to, limit = 3000) {
  const d = await db(env);
  const { results } = await d.prepare("SELECT * FROM orders WHERE pickup_date >= ?1 AND pickup_date <= ?2 ORDER BY pickup_date DESC, pickup_time DESC, id DESC LIMIT ?3")
    .bind(from, to, limit + 1).all();
  return { orders: results.slice(0, limit).map(readOrderRow), more: results.length > limit };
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

/* ---------- catering orders and event inquiries ---------- */

function readRequestRow(r) {
  let details = {};
  try { details = JSON.parse(r.details); } catch { /* keep empty */ }
  return { ...r, details, emailed: !!r.emailed, confirmation_sent: !!r.confirmation_sent };
}

/** Saves a catering order (kind "catering") or event inquiry (kind "event"). Never fails: the emails are what count. */
export async function insertRequest(env, r) {
  try {
    const d = await db(env);
    if (!d) return null;
    const res = await d.prepare(
      "INSERT INTO requests (created_at, kind, event_date, name, phone, email, guests, title, details, notes, total, quote, status, emailed, confirmation_sent) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'new', ?13, ?14)"
    ).bind(nowIso(), r.kind, r.event_date, r.name, r.phone, r.email, r.guests || 0, r.title || "", JSON.stringify(r.details || {}), r.notes || "", r.total ?? null, r.quote || null, r.emailed ? 1 : 0, r.confirmation_sent ? 1 : 0).run();
    return Number(res.meta.last_row_id);
  } catch (err) {
    console.error("Couldn't save the request for the kitchen app:", err.message);
    return null;
  }
}

/**
 * Requests for the Catering tab: every one still open (new, confirmed, invoiced),
 * and finished ones (paid, declined) changed or sent in the last `days` days.
 */
export async function listRequests(env, days = 45, limit = 200) {
  const d = await db(env);
  if (!d) return [];
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const { results } = await d.prepare(
    "SELECT * FROM requests WHERE status IN ('new', 'confirmed', 'invoiced') OR COALESCE(status_at, created_at) > ?1 ORDER BY event_date, id LIMIT ?2"
  ).bind(since, limit).all();
  return results.map(readRequestRow);
}

export async function getRequest(env, id) {
  const d = await db(env);
  const r = await d.prepare("SELECT * FROM requests WHERE id = ?1").bind(id).first();
  return r ? readRequestRow(r) : null;
}

export async function setRequestStatus(env, id, status) {
  const d = await db(env);
  await d.prepare("UPDATE requests SET status = ?1, status_at = ?2 WHERE id = ?3").bind(status, nowIso(), id).run();
}

/* ---------- notifications ---------- */

export { db as database };

export async function vaultGet(env, key) {
  const d = await db(env);
  const r = await d.prepare("SELECT value FROM vault WHERE key = ?1").bind(key).first();
  return r ? JSON.parse(r.value) : null;
}

export async function vaultSet(env, key, value) {
  const d = await db(env);
  await d.prepare("INSERT INTO vault (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, JSON.stringify(value)).run();
}

/** Stores a value unless one is already there, and returns whichever is stored (so two at once agree) */
export async function vaultPutOnce(env, key, value) {
  const d = await db(env);
  await d.prepare("INSERT INTO vault (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO NOTHING").bind(key, JSON.stringify(value)).run();
  return vaultGet(env, key);
}

export async function pushSubs(env) {
  const d = await db(env);
  if (!d) return [];
  const { results } = await d.prepare("SELECT endpoint, p256dh, auth, who FROM push_subs").all();
  return results;
}

export async function addPushSub(env, sub, who) {
  const d = await db(env);
  await d.prepare("INSERT INTO push_subs (endpoint, p256dh, auth, who, created_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, who = excluded.who")
    .bind(sub.endpoint, sub.p256dh, sub.auth, who, nowIso()).run();
}

export async function removePushSub(env, endpoint) {
  const d = await db(env);
  await d.prepare("DELETE FROM push_subs WHERE endpoint = ?1").bind(endpoint).run();
}
