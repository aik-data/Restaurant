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
 *                   order, campaigns), sent a few at a time by the Worker's schedule, and the
 *                   list emails sent right away (links to confirm, welcome codes)
 *   checkouts       online orders waiting for the customer to pay on Clover's payment page
 *                   (live mode): one becomes an order only once Clover confirms the payment
 *   clover_items    the items and modifiers on the restaurant's Clover menu, copied every
 *                   15 minutes (menu.js); gone_at is set once one isn't in Clover anymore
 *   menu_links      which Clover item or modifier each website price comes from (menu.js)
 *   menu_edits      the owners' changes to the website menu from the kitchen app's Menu tab
 *   clover_days     the restaurant's in-store sales in Clover, added up one day at a time
 *                   for the Sales tab (sales.js), so a long stretch is read from Clover once
 *   pay_links       catering payment links the owners made from the Catering tab (paylinks.js),
 *                   and pay_link_sessions, the Clover payment pages opened from them
 *   reservations    tables booked online or added in the kitchen app (reservations.js)
 *   employees       the people on the timesheet and their 4-digit clock-in PINs (timesheet.js)
 *   employee_rates  each employee's hourly rate, and the pay period it counts from
 *   shifts          each clock-in and clock-out (or a shift the owners added)
 *   gift_cards      gift cards (giftcards.js): bought online, sold at the counter or given by the
 *                   owners; the balance in cents. gift_card_uses is every change to a balance
 *                   (bought, spent online or dining in, undone, cashed out), and gift_card_buys
 *                   the cards being paid for on Clover's payment page (the code is made only
 *                   once Clover confirms the payment)
 *   table_seats     tonight's dining room (tables.js): guests seated at a table, or one held for a reservation
 *   table_checks    which table the staff said a Clover check is for (when its name doesn't say)
 *   table_tickets   what was printed for the kitchen from a check, and whether it's ready and served
 *   table_seen      the open checks as last read from Clover (so many screens open ask Clover once),
 *                   and the sandbox's pretend ones (practice.js)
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
  // status: 'open' (on Clover's payment page), 'paying' (a payment notice is being handled),
  // 'paid' (order_id is the order), 'cancelled' (the customer came back without paying),
  // 'replaced' (they started again), 'expired' (not paid in time), 'failed' (Clover's page didn't open).
  // order: what the order will be (the fields insertOrder takes, the tip's label, the specials box)
  "CREATE TABLE IF NOT EXISTS checkouts (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, pickup_date TEXT NOT NULL, pickup_time TEXT NOT NULL, email TEXT NOT NULL, total REAL NOT NULL, promo_code TEXT, session_id TEXT, status TEXT NOT NULL DEFAULT 'open', order_json TEXT NOT NULL, order_id INTEGER, payment_id TEXT, note TEXT NOT NULL DEFAULT '')",
  "CREATE INDEX IF NOT EXISTS checkouts_by_session ON checkouts (session_id)",
  "CREATE INDEX IF NOT EXISTS checkouts_open ON checkouts (status, pickup_date)",
  // ref: "item:<Clover id>" or "modifier:<Clover id>"; price in cents; price_type FIXED, VARIABLE or PER_UNIT
  "CREATE TABLE IF NOT EXISTS clover_items (ref TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, alt_name TEXT NOT NULL DEFAULT '', price INTEGER NOT NULL DEFAULT 0, price_type TEXT NOT NULL DEFAULT 'FIXED', hidden INTEGER NOT NULL DEFAULT 0, category TEXT NOT NULL DEFAULT '', grp TEXT NOT NULL DEFAULT '', seen_at TEXT NOT NULL, gone_at TEXT)",
  // slot: a website price (lib/menu-live.js menuSlots); ref "" (left from before every price came from Clover) counts as not linked; auto: linked by name
  "CREATE TABLE IF NOT EXISTS menu_links (slot TEXT PRIMARY KEY, ref TEXT NOT NULL, auto INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)",
  // key: a dish id, "new:<ref>" (a dish added from Clover), "addon:<id>" / "newaddon:<ref>" (an add-on) or "ignore:<ref>" (a Clover item that isn't for the website)
  "CREATE TABLE IF NOT EXISTS menu_edits (key TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL)",
  // date: a day in Tehachapi; data: that day's in-store totals (sales.js); done: read after the day was over
  "CREATE TABLE IF NOT EXISTS clover_days (date TEXT PRIMARY KEY, data TEXT NOT NULL, read_at TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0)",
  // id: the link's random code; kind: deposit or full; status: open, paid or off; paid_date: the day in Tehachapi
  "CREATE TABLE IF NOT EXISTS pay_links (id TEXT PRIMARY KEY, request_id INTEGER NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', payment_id TEXT, clover_order_id TEXT, paid REAL, paid_at TEXT, paid_date TEXT, emailed_at TEXT)",
  "CREATE INDEX IF NOT EXISTS pay_links_by_request ON pay_links (request_id)",
  "CREATE TABLE IF NOT EXISTS pay_link_sessions (session_id TEXT PRIMARY KEY, link_id TEXT NOT NULL, href TEXT NOT NULL, created_at TEXT NOT NULL)",
  // Reservations (reservations.js). status: 'booked' | 'requested' (a big party asking, until it's
  // confirmed) | 'seated' | 'noshow' | 'cancelled' | 'declined'; source: 'online' | 'phone' (added in
  // the kitchen app); tables and minutes: what the party holds (lib/reservations.js seating); over:
  // how it went past the limits when the kitchen app added it anyway ('' if it didn't); token: the
  // guest's link to see or cancel it
  "CREATE TABLE IF NOT EXISTS reservations (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, time TEXT NOT NULL, party INTEGER NOT NULL, tables INTEGER NOT NULL, minutes INTEGER NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'booked', source TEXT NOT NULL DEFAULT 'online', over TEXT NOT NULL DEFAULT '', token TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL DEFAULT '', status_at TEXT, status_by TEXT NOT NULL DEFAULT '', reminded_at TEXT, emailed INTEGER, confirmation_sent INTEGER)",
  "CREATE INDEX IF NOT EXISTS reservations_by_date ON reservations (date, time)",
  // The timesheet (timesheet.js). employees: pin is the 4-digit clock-in PIN, one per current
  // employee; active 0 once the owners remove someone (their hours are kept)
  "CREATE TABLE IF NOT EXISTS employees (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, pin TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, created_by TEXT NOT NULL DEFAULT '', updated_at TEXT)",
  "CREATE UNIQUE INDEX IF NOT EXISTS employees_one_pin ON employees (pin) WHERE active = 1",
  // shifts: date is the day in Tehachapi the shift started (its hours count on it); in_at and out_at
  // are to the minute (out_at null while on the clock); source 'clock' (the Timesheet tab, clocked_by
  // the device's sign-in name) or 'added' (by the owners); edited_at/by: the owners' last change
  "CREATE TABLE IF NOT EXISTS shifts (id INTEGER PRIMARY KEY AUTOINCREMENT, employee_id INTEGER NOT NULL, date TEXT NOT NULL, in_at TEXT NOT NULL, out_at TEXT, source TEXT NOT NULL DEFAULT 'clock', clocked_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, edited_at TEXT, edited_by TEXT)",
  "CREATE INDEX IF NOT EXISTS shifts_by_date ON shifts (date)",
  "CREATE INDEX IF NOT EXISTS shifts_by_employee ON shifts (employee_id, out_at)",
  // employee_rates: an employee's hourly rate in cents (null: none) from the pay period that starts
  // on `starts` on, '' for every pay period (their first rate); set_at/by: who set it, and when
  "CREATE TABLE IF NOT EXISTS employee_rates (id INTEGER PRIMARY KEY AUTOINCREMENT, employee_id INTEGER NOT NULL, starts TEXT NOT NULL, cents INTEGER, set_at TEXT NOT NULL, set_by TEXT NOT NULL DEFAULT '')",
  "CREATE UNIQUE INDEX IF NOT EXISTS employee_rates_one ON employee_rates (employee_id, starts)",
  // DoorDash delivery quotes shown on the pickup page (deliveries.js): id is our external_delivery_id
  // (it books that delivery), fee DoorDash's in cents, charge what the customer pays in dollars;
  // the order carries the quote it used, so the page can't change the price
  "CREATE TABLE IF NOT EXISTS gift_cards (code TEXT PRIMARY KEY, created_at TEXT NOT NULL, amount INTEGER NOT NULL, balance INTEGER NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', buyer_name TEXT NOT NULL DEFAULT '', buyer_email TEXT NOT NULL DEFAULT '', buyer_phone TEXT NOT NULL DEFAULT '', to_name TEXT NOT NULL DEFAULT '', to_email TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '', send_on TEXT NOT NULL DEFAULT '', sent_at TEXT, receipt_at TEXT, send_error TEXT, buy_id TEXT, payment_id TEXT, clover_order_id TEXT, created_by TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', test INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS gift_card_uses (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, at TEXT NOT NULL, date TEXT NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL, tip INTEGER NOT NULL DEFAULT 0, order_id INTEGER, ref TEXT NOT NULL DEFAULT '', who TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', undone_at TEXT, undone_by TEXT)",
  "CREATE INDEX IF NOT EXISTS gift_card_uses_by_code ON gift_card_uses (code)",
  "CREATE INDEX IF NOT EXISTS gift_card_uses_by_date ON gift_card_uses (date)",
  "CREATE TABLE IF NOT EXISTS gift_card_buys (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, amount INTEGER NOT NULL, data TEXT NOT NULL, session_id TEXT, href TEXT, status TEXT NOT NULL DEFAULT 'open', code TEXT, payment_id TEXT, checked_at TEXT)",
  "CREATE INDEX IF NOT EXISTS gift_card_buys_by_session ON gift_card_buys (session_id)",
  "CREATE TABLE IF NOT EXISTS delivery_quotes (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, address TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT '', pickup_time TEXT NOT NULL, order_value REAL NOT NULL, fee INTEGER NOT NULL, charge REAL NOT NULL, dropoff_at TEXT, used_at TEXT)",
  "CREATE TABLE IF NOT EXISTS table_seats (date TEXT NOT NULL, spot TEXT NOT NULL, kind TEXT NOT NULL, reservation_id INTEGER, name TEXT NOT NULL DEFAULT '', party INTEGER NOT NULL DEFAULT 0, time TEXT NOT NULL DEFAULT '', at TEXT NOT NULL, who TEXT NOT NULL, PRIMARY KEY (date, spot))",
  "CREATE TABLE IF NOT EXISTS table_checks (order_id TEXT PRIMARY KEY, date TEXT NOT NULL, spot TEXT NOT NULL, at TEXT NOT NULL, who TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS table_tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, order_id TEXT NOT NULL, spot TEXT NOT NULL, at TEXT NOT NULL, who TEXT NOT NULL, lines TEXT NOT NULL, items TEXT NOT NULL, allergy TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', added INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'new', status_at TEXT NOT NULL, printed TEXT NOT NULL, clover_id TEXT, event_id TEXT)",
  "CREATE INDEX IF NOT EXISTS table_tickets_date ON table_tickets (date, order_id)",
  // Orders taken on the tablet (pad.js): key is the tablet's own for that order, so sending it twice does nothing;
  // lines: what's kept about each dish; todo: what the server makes, and done: what of it is out (both JSON)
  "CREATE TABLE IF NOT EXISTS table_sends (key TEXT PRIMARY KEY, date TEXT NOT NULL, order_id TEXT NOT NULL DEFAULT '', spot TEXT NOT NULL, at TEXT NOT NULL, who TEXT NOT NULL, status TEXT NOT NULL, lines TEXT NOT NULL DEFAULT '[]', todo TEXT NOT NULL DEFAULT '[]', done TEXT NOT NULL DEFAULT '[]')",
  "CREATE INDEX IF NOT EXISTS table_sends_date ON table_sends (date)",
  "CREATE TABLE IF NOT EXISTS table_seen (key TEXT PRIMARY KEY, at TEXT NOT NULL, data TEXT NOT NULL)",
];

// Columns added after the first version: each runs once and fails harmlessly once it's there
const ADDED_COLUMNS = [
  "ALTER TABLE orders ADD COLUMN asap INTEGER NOT NULL DEFAULT 0",
  // A delivery order's DoorDash delivery (deliveries.js), as JSON; null for pickup
  "ALTER TABLE orders ADD COLUMN delivery TEXT",
  // Did the order email reach the restaurant's inbox, and the confirmation the customer? (empty for orders from before)
  "ALTER TABLE orders ADD COLUMN emailed INTEGER",
  "ALTER TABLE orders ADD COLUMN confirmation_sent INTEGER",
  // A personal promo code used on the order, and what it took off the food
  "ALTER TABLE orders ADD COLUMN promo_code TEXT",
  "ALTER TABLE orders ADD COLUMN discount REAL NOT NULL DEFAULT 0",
  // The phone number's last 10 digits, to tell a first order from a returning customer's
  "ALTER TABLE orders ADD COLUMN phone_key TEXT",
  // Paid online through Clover (live mode): the payment, what it came to, Clover's order,
  // whether it printed, and the refund if the order was cancelled
  "ALTER TABLE orders ADD COLUMN payment_id TEXT",
  "ALTER TABLE orders ADD COLUMN paid REAL",
  "ALTER TABLE orders ADD COLUMN clover_order_id TEXT",
  "ALTER TABLE orders ADD COLUMN printed TEXT",
  "ALTER TABLE orders ADD COLUMN refund_id TEXT",
  "ALTER TABLE orders ADD COLUMN refund_error TEXT",
  "ALTER TABLE orders ADD COLUMN pay_note TEXT",
  // A food allergy the customer told us about (Dec 2026)
  "ALTER TABLE orders ADD COLUMN allergy TEXT NOT NULL DEFAULT ''",
  // When the Worker last asked Clover whether a waiting checkout was paid (its payment notice didn't come)
  "ALTER TABLE checkouts ADD COLUMN checked_at TEXT",
  // The most a percent-off code takes off, in dollars (0: no limit)
  "ALTER TABLE promo_codes ADD COLUMN max_off REAL NOT NULL DEFAULT 0",
  // The owners' reservation log (reservations.js): when an owner saw a reservation that came in,
  // and who (null: new to them; a guest cancelling online makes it new again)
  "ALTER TABLE reservations ADD COLUMN seen_at TEXT",
  "ALTER TABLE reservations ADD COLUMN seen_by TEXT NOT NULL DEFAULT ''",
  // One welcome code per email address, ever (promos.js), even if the link to confirm is tapped twice at once
  "CREATE UNIQUE INDEX IF NOT EXISTS promo_codes_one_welcome ON promo_codes (email) WHERE kind = 'welcome'",
  // A delivery price from the owners' fees (booked by hand, delivery-settings.js): how far the address is
  "ALTER TABLE delivery_quotes ADD COLUMN miles REAL",
  // When the customer asked for it to get there ("asap", or "18:30"; deliveries.js)
  "ALTER TABLE delivery_quotes ADD COLUMN deliver_at TEXT",
  // A gift card that paid for some or all of the order (giftcards.js), as JSON: { code, gift, food, tax, pay, covers, ... }
  "ALTER TABLE orders ADD COLUMN gift TEXT",
  // A gift card bought online and refunded to the buyer's card (giftcards.js "refund")
  "ALTER TABLE gift_cards ADD COLUMN refund_id TEXT",
  "ALTER TABLE gift_cards ADD COLUMN refunded INTEGER",
  // A bonus card's dates (giftcards.js): the first and last day it works ('' for none). Cards that were paid for never have them
  "ALTER TABLE gift_cards ADD COLUMN valid_from TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE gift_cards ADD COLUMN valid_through TEXT NOT NULL DEFAULT ''",
  // A bonus from an offer for the email list: which run of the offer, so each subscriber gets one ('' for an offer to everyone)
  "ALTER TABLE gift_cards ADD COLUMN offer_run TEXT NOT NULL DEFAULT ''",
  "CREATE UNIQUE INDEX IF NOT EXISTS gift_cards_one_bonus ON gift_cards (offer_run, lower(buyer_email)) WHERE source = 'bonus' AND status = 'active' AND offer_run != ''",
];

// Prices that moved to another slot (lib/menu-live.js menuSlots): [from, to]. Each moves
// once; if the new slot is linked already, the old link is left alone (and unused).
const MOVED_LINKS = [
  // Eggplant Parmesan's pasta became an add-on like chicken and shrimp (Dec 2026)
  ["eggplant-parmesan+pasta", "addon:pasta"],
];

/** "(661) 555-0100" and "+1 661 555 0100" -> "6615550100" */
export const phoneKey = (phone) => String(phone || "").replace(/\D/g, "").slice(-10);

const ready = new WeakSet(); // databases this Worker instance has checked the schema of

// What the steps above come to: kept in the database once they've all run, so the next new Worker
// instance asks one question in place of running all of them (Cloudflare starts instances often, and
// allows each request very little computing time)
const STAMP = (() => {
  let h = 5381;
  for (const q of [...SCHEMA, ...ADDED_COLUMNS, ...MOVED_LINKS.flat()]) for (let i = 0; i < q.length; i++) h = ((h * 33) ^ q.charCodeAt(i)) >>> 0;
  return h.toString(36);
})();

async function setUp(DB) {
  try {
    if ((await DB.prepare("SELECT data FROM table_seen WHERE key = 'schema'").first())?.data === STAMP) return;
  } catch { /* a new database: it has no tables yet */ }
  await DB.batch(SCHEMA.map((q) => DB.prepare(q)));
  let all = true;
  for (const q of ADDED_COLUMNS) {
    try { await DB.prepare(q).run(); } catch (err) { if (!/duplicate column/i.test(err?.message || "")) all = false; /* else already added */ }
  }
  for (const [from, to] of MOVED_LINKS) {
    await DB.prepare("UPDATE OR IGNORE menu_links SET slot = ?2 WHERE slot = ?1").bind(from, to).run();
  }
  // A step that failed some other way runs again next time
  if (all) await DB.prepare("INSERT INTO table_seen (key, at, data) VALUES ('schema', ?1, ?2) ON CONFLICT(key) DO UPDATE SET at = excluded.at, data = excluded.data").bind(new Date().toISOString(), STAMP).run();
}

async function db(env) {
  if (!env.DB) return null;
  // Checked in the request that needs it, never by waiting on another request's check: if that
  // request ended first, its check can't finish, and every request after it would fail. Two
  // requests at once both check, which is harmless (every step can run twice).
  if (!ready.has(env.DB)) {
    await setUp(env.DB);
    ready.add(env.DB);
  }
  return env.DB;
}

export const hasDatabase = (env) => !!env.DB;
const nowIso = () => new Date().toISOString();

let overlayRead = { raw: "", value: null }; // the menu's prices, as last read: the same object while they're the same (lib/menu-live.js withMenu)

/** Every setting, as { key: value } with the JSON already parsed */
export async function getSettings(env) {
  const d = await db(env);
  if (!d) return {};
  const { results } = await d.prepare("SELECT key, value FROM settings").all();
  const out = {};
  for (const r of results) {
    if (r.key === "menuOverlay" && r.value === overlayRead.raw) { out[r.key] = overlayRead.value; continue; }
    try { out[r.key] = JSON.parse(r.value); } catch { continue; /* ignore a bad row */ }
    if (r.key === "menuOverlay") overlayRead = { raw: r.value, value: out[r.key] };
  }
  return out;
}

export async function setSetting(env, key, value) {
  const d = await db(env);
  await d.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(key, JSON.stringify(value), nowIso()).run();
}

/* ---------- the menu in Clover, and the owners' links and changes (menu.js) ---------- */

const itemRow = (r) => ({
  ref: r.ref, kind: r.kind, name: r.name, altName: r.alt_name, price: r.price, priceType: r.price_type,
  hidden: !!r.hidden, category: r.category, group: r.grp, gone: !!r.gone_at,
});

/** Every Clover item and modifier seen, gone ones included */
export async function cloverItems(env) {
  const d = await db(env);
  if (!d) return [];
  const { results } = await d.prepare("SELECT * FROM clover_items ORDER BY kind, name").all();
  return results.map(itemRow);
}

/**
 * Saves the list just read from Clover: writes only what changed, and marks
 * what isn't there anymore as gone (an item that comes back is un-gone).
 * Returns { added, changed, gone } counts.
 */
export async function saveCloverItems(env, list, now = new Date()) {
  const d = await db(env);
  const at = now.toISOString();
  const old = new Map((await cloverItems(env)).map((r) => [r.ref, r]));
  const seen = new Set();
  const writes = [];
  let added = 0, changed = 0, gone = 0;
  for (const c of list) {
    if (seen.has(c.ref)) continue;
    seen.add(c.ref);
    const o = old.get(c.ref);
    const same = o && !o.gone && o.name === c.name && o.altName === c.altName && o.price === c.price && o.priceType === c.priceType && o.hidden === c.hidden && o.category === c.category && o.group === c.group && o.kind === c.kind;
    if (same) continue;
    if (o) changed++; else added++;
    writes.push(d.prepare(
      "INSERT INTO clover_items (ref, kind, name, alt_name, price, price_type, hidden, category, grp, seen_at, gone_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL) " +
      "ON CONFLICT(ref) DO UPDATE SET kind = excluded.kind, name = excluded.name, alt_name = excluded.alt_name, price = excluded.price, price_type = excluded.price_type, hidden = excluded.hidden, category = excluded.category, grp = excluded.grp, seen_at = excluded.seen_at, gone_at = NULL",
    ).bind(c.ref, c.kind, c.name, c.altName, c.price, c.priceType, c.hidden ? 1 : 0, c.category, c.group, at));
  }
  for (const o of old.values()) {
    if (!o.gone && !seen.has(o.ref)) { gone++; writes.push(d.prepare("UPDATE clover_items SET gone_at = ?2 WHERE ref = ?1").bind(o.ref, at)); }
  }
  for (let i = 0; i < writes.length; i += 50) await d.batch(writes.slice(i, i + 50));
  return { added, changed, gone };
}

/** One Clover item or modifier (gone or not), or null */
export async function cloverItem(env, ref) {
  const d = await db(env);
  if (!d || !ref) return null;
  const r = await d.prepare("SELECT * FROM clover_items WHERE ref = ?1").bind(String(ref)).first();
  return r ? itemRow(r) : null;
}

/** slot -> { ref, auto } */
export async function menuLinks(env) {
  const d = await db(env);
  if (!d) return new Map();
  const { results } = await d.prepare("SELECT slot, ref, auto FROM menu_links").all();
  return new Map(results.map((r) => [r.slot, { ref: r.ref, auto: !!r.auto }]));
}

export async function setMenuLink(env, slot, ref, auto = false) {
  const d = await db(env);
  await d.prepare("INSERT INTO menu_links (slot, ref, auto, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(slot) DO UPDATE SET ref = excluded.ref, auto = excluded.auto, updated_at = excluded.updated_at")
    .bind(slot, ref, auto ? 1 : 0, nowIso()).run();
}

/** key -> the change, parsed */
export async function menuEdits(env) {
  const d = await db(env);
  if (!d) return new Map();
  const { results } = await d.prepare("SELECT key, data FROM menu_edits").all();
  const out = new Map();
  for (const r of results) { try { out.set(r.key, JSON.parse(r.data)); } catch { /* ignore a bad row */ } }
  return out;
}

/** Saves a change, or removes it (data null) */
export async function setMenuEdit(env, key, data) {
  const d = await db(env);
  if (data == null) await d.prepare("DELETE FROM menu_edits WHERE key = ?1").bind(key).run();
  else await d.prepare("INSERT INTO menu_edits (key, data, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at").bind(key, JSON.stringify(data), nowIso()).run();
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

/**
 * The activity log, newest first: before this line (its id; 0: from the top), by one person ("": anyone),
 * with these words in it. (A search is instr, not LIKE: D1 refuses a LIKE pattern over 50 bytes.)
 */
export async function logLines(env, { before = 0, who = "", q = "", limit }) {
  const d = await db(env);
  const { results } = await d.prepare(`SELECT id, at, who, action FROM log
    WHERE (?1 = 0 OR id < ?1) AND (?2 = '' OR who = ?2) AND (?3 = '' OR instr(lower(action), lower(?3)) OR instr(lower(who), lower(?3)))
    ORDER BY id DESC LIMIT ?4`).bind(before, who, q, limit).all();
  return results;
}
/** Everyone in the activity log, the latest first */
export async function logPeople(env) {
  const d = await db(env);
  const { results } = await d.prepare("SELECT who, MAX(id) AS last FROM log GROUP BY who ORDER BY last DESC LIMIT 30").all();
  return results.map((r) => r.who);
}

export const orderNumber = (id) => "P-" + (1000 + id);

function readOrderRow(r) {
  let items = [];
  try { items = JSON.parse(r.items); } catch { /* keep empty */ }
  let delivery = null, gift = null;
  try { delivery = r.delivery ? JSON.parse(r.delivery) : null; } catch { /* keep none */ }
  try { gift = r.gift ? JSON.parse(r.gift) : null; } catch { /* keep none */ }
  const flag = (v) => (v == null ? null : !!v);
  const { phone_key: _k, ...row } = r;
  return {
    ...row, number: orderNumber(r.id), items, test: !!r.test, asap: !!r.asap, discount: Number(r.discount) || 0, promo_code: r.promo_code || null, allergy: r.allergy || "",
    emailed: flag(r.emailed), confirmation_sent: flag(r.confirmation_sent),
    payment_id: r.payment_id || null, paid: r.paid == null ? null : Number(r.paid), clover_order_id: r.clover_order_id || null,
    printed: r.printed || null, refund_id: r.refund_id || null, refund_error: r.refund_error || null, pay_note: r.pay_note || null,
    delivery, gift,
  };
}

/** Saves a pickup order; returns it with its id and number ("P-1047") */
export async function insertOrder(env, o) {
  const d = await db(env);
  const res = await d.prepare(
    "INSERT INTO orders (created_at, pickup_date, pickup_time, name, phone, email, items, subtotal, tax, tip, total, notes, status, test, asap, promo_code, discount, phone_key, checkout_id, payment_id, paid, clover_order_id, pay_note, allergy, delivery, gift) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'new', ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25)"
  ).bind(nowIso(), o.pickup_date, o.pickup_time, o.name, o.phone, o.email, JSON.stringify(o.items), o.subtotal, o.tax, o.tip, o.total, o.notes || "", o.test ? 1 : 0, o.asap ? 1 : 0, o.promo_code || null, o.discount || 0, phoneKey(o.phone),
    o.checkout_id || null, o.payment_id || null, o.paid ?? null, o.clover_order_id || null, o.pay_note || null, o.allergy || "", o.delivery ? JSON.stringify(o.delivery) : null, o.gift ? JSON.stringify(o.gift) : null).run();
  const id = Number(res.meta.last_row_id);
  return {
    ...o, allergy: o.allergy || "", discount: o.discount || 0, promo_code: o.promo_code || null, id, number: orderNumber(id), status: "new",
    payment_id: o.payment_id || null, paid: o.paid ?? null, clover_order_id: o.clover_order_id || null, printed: null, refund_id: null, refund_error: null, pay_note: o.pay_note || null,
    delivery: o.delivery || null, gift: o.gift || null,
  };
}

// Order columns that change after the order is saved (Clover's part: printing, refunds; DoorDash's delivery)
const ORDER_FIELDS = new Set(["clover_order_id", "printed", "refund_id", "refund_error", "pay_note", "delivery", "gift"]);

/** Notes Clover's part of an order. Never fails: the order is saved either way. */
export async function setOrderFields(env, id, fields) {
  const keys = Object.keys(fields).filter((k) => ORDER_FIELDS.has(k));
  if (!keys.length) return;
  try {
    const d = await db(env);
    const value = (k) => ((k === "delivery" || k === "gift") && fields[k] ? JSON.stringify(fields[k]) : fields[k] ?? null);
    await d.prepare(`UPDATE orders SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(", ")} WHERE id = ?1`).bind(id, ...keys.map(value)).run();
  } catch (err) {
    console.error("Couldn't note the order's Clover details:", err.message);
  }
}

/**
 * The website's own payments and Clover orders from..to (pickup orders by pickup date,
 * catering payment links by the day they were paid), to leave them out of in-store sales
 */
export async function websiteCloverIds(env, from, to) {
  const d = await db(env);
  const [a, b] = await Promise.all([
    d.prepare("SELECT payment_id, clover_order_id, gift FROM orders WHERE (payment_id IS NOT NULL OR clover_order_id IS NOT NULL OR gift IS NOT NULL) AND pickup_date >= ?1 AND pickup_date <= ?2").bind(from, to).all(),
    d.prepare("SELECT payment_id, clover_order_id FROM pay_links WHERE status = 'paid' AND paid_date >= ?1 AND paid_date <= ?2").bind(from, to).all(),
  ]);
  const rows = [...a.results, ...b.results];
  // A gift card's part of an online order is recorded on its own Clover order (pickup-orders.js recordGiftInClover)
  const giftOrders = a.results.map((r) => { try { return JSON.parse(r.gift || "null")?.clover_order_id; } catch { return null; } });
  return { payments: new Set(rows.map((r) => r.payment_id).filter(Boolean)), orders: new Set([...rows.map((r) => r.clover_order_id), ...giftOrders].filter(Boolean)) };
}

/** What the Sales tab needs of each online order that counts (not cancelled, not a test order) */
export async function onlineSalesRows(env, from, to) {
  const d = await db(env);
  const { results } = await d.prepare("SELECT pickup_date, pickup_time, items, subtotal, discount, tax, tip, total, delivery FROM orders WHERE pickup_date >= ?1 AND pickup_date <= ?2 AND status != 'cancelled' AND test = 0").bind(from, to).all();
  return results.map((r) => {
    let items = [], delivery = null;
    try { items = JSON.parse(r.items); } catch { /* keep empty */ }
    try { delivery = r.delivery ? JSON.parse(r.delivery) : null; } catch { /* keep none */ }
    return { ...r, items, delivery, discount: Number(r.discount) || 0 };
  });
}

/* ---------- catering payment links (paylinks.js) ---------- */

const linkRow = (r) => r && ({ ...r, amount: Number(r.amount), paid: r.paid == null ? null : Number(r.paid) });

export async function insertPayLink(env, l) {
  const d = await db(env);
  await d.prepare("INSERT INTO pay_links (id, request_id, kind, amount, created_at, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(l.id, l.request_id, l.kind, l.amount, nowIso(), l.created_by).run();
  return getPayLink(env, l.id);
}

export async function getPayLink(env, id) {
  const d = await db(env);
  return linkRow(await d.prepare("SELECT * FROM pay_links WHERE id = ?1").bind(String(id)).first());
}

/** request id -> its links, oldest first */
export async function payLinksByRequest(env) {
  const d = await db(env);
  const { results } = await d.prepare("SELECT * FROM pay_links ORDER BY created_at, rowid").all();
  const out = new Map();
  for (const r of results) out.set(r.request_id, [...(out.get(r.request_id) || []), linkRow(r)]);
  return out;
}

/** A Clover payment page opened from a link in the last 10 minutes, to send the customer back to */
export async function recentLinkSession(env, linkId, now = new Date()) {
  const d = await db(env);
  return d.prepare("SELECT * FROM pay_link_sessions WHERE link_id = ?1 AND created_at >= ?2 ORDER BY created_at DESC LIMIT 1").bind(linkId, new Date(now.getTime() - 10 * 60e3).toISOString()).first();
}

export async function addLinkSession(env, sessionId, linkId, href, now = new Date()) {
  const d = await db(env);
  await d.prepare("INSERT OR REPLACE INTO pay_link_sessions (session_id, link_id, href, created_at) VALUES (?1, ?2, ?3, ?4)").bind(sessionId, linkId, href, now.toISOString()).run();
}

export async function payLinkBySession(env, sessionId) {
  const d = await db(env);
  return linkRow(await d.prepare("SELECT l.* FROM pay_link_sessions s JOIN pay_links l ON l.id = s.link_id WHERE s.session_id = ?1").bind(String(sessionId)).first());
}

/** Marks a link paid, once: false if it already was */
export async function markPayLinkPaid(env, id, f) {
  const d = await db(env);
  const r = await d.prepare("UPDATE pay_links SET status = 'paid', payment_id = ?2, clover_order_id = ?3, paid = ?4, paid_at = ?5, paid_date = ?6 WHERE id = ?1 AND status != 'paid'")
    .bind(id, f.payment_id, f.clover_order_id || null, f.paid, f.paid_at, f.paid_date).run();
  return (r.meta?.changes ?? 0) > 0;
}

export async function setPayLinkFields(env, id, fields) {
  const d = await db(env);
  const keys = Object.keys(fields).filter((k) => ["status", "emailed_at"].includes(k));
  if (!keys.length) return;
  await d.prepare(`UPDATE pay_links SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(", ")} WHERE id = ?1`).bind(id, ...keys.map((k) => fields[k])).run();
}

/** Links paid from..to (days in Tehachapi), for the Sales tab */
export async function paidPayLinks(env, from, to) {
  const d = await db(env);
  const { results } = await d.prepare("SELECT * FROM pay_links WHERE status = 'paid' AND paid_date >= ?1 AND paid_date <= ?2").bind(from, to).all();
  return results.map(linkRow);
}

/* ---------- in-store sales from Clover, a day at a time (sales.js) ---------- */

/** date -> { data, readAt, done } for the days from..to that have been read */
export async function cloverDays(env, from, to) {
  const d = await db(env);
  const { results } = await d.prepare("SELECT date, data, read_at, done FROM clover_days WHERE date >= ?1 AND date <= ?2").bind(from, to).all();
  const out = new Map();
  for (const r of results) { try { out.set(r.date, { data: JSON.parse(r.data), readAt: r.read_at, done: !!r.done }); } catch { /* read it again */ } }
  return out;
}

/** When each day was read from Clover, and whether it's final, without the numbers: date -> { readAt, done } */
export async function cloverDayStatus(env, from, to) {
  const d = await db(env);
  const { results } = await d.prepare("SELECT date, read_at, done FROM clover_days WHERE date >= ?1 AND date <= ?2").bind(from, to).all();
  return new Map(results.map((r) => [r.date, { readAt: r.read_at, done: !!r.done }]));
}

/** Marks days (from..to) to be read from Clover again, keeping their numbers until they are */
export async function rereadCloverDays(env, from, to) {
  const d = await db(env);
  await d.prepare("UPDATE clover_days SET done = 0, read_at = '1970-01-01T00:00:00.000Z' WHERE date >= ?1 AND date <= ?2").bind(from, to).run();
}

/** Saves days read from Clover: [{ date, data, done }] */
export async function saveCloverDays(env, days, now = new Date()) {
  const d = await db(env);
  const at = now.toISOString();
  const writes = days.map((x) => d.prepare("INSERT INTO clover_days (date, data, read_at, done) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(date) DO UPDATE SET data = excluded.data, read_at = excluded.read_at, done = excluded.done")
    .bind(x.date, JSON.stringify(x.data), at, x.done ? 1 : 0));
  for (let i = 0; i < writes.length; i += 50) await d.batch(writes.slice(i, i + 50));
}

/* ---------- orders waiting for payment (live mode) ---------- */

// An unpaid checkout holds its pickup time this long; Clover's payment page itself lasts 15 minutes
export const HOLD_MINUTES = 30;

function readCheckout(r) {
  if (!r) return null;
  let order = {};
  try { order = JSON.parse(r.order_json); } catch { /* keep empty */ }
  const { order_json: _o, ...row } = r;
  return { ...row, total: Number(r.total), order };
}

/** Saves an order that's waiting for payment; id is a long random key (it's also in the link back from Clover) */
export async function insertCheckout(env, c, now) {
  const d = await db(env);
  await d.prepare("INSERT INTO checkouts (id, created_at, pickup_date, pickup_time, email, total, promo_code, status, order_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'open', ?8)")
    .bind(c.id, now.toISOString(), c.order.pickup_date, c.order.pickup_time, c.order.email.toLowerCase(), c.order.total, c.order.promo_code || null, JSON.stringify(c.order)).run();
}

export async function getCheckout(env, id) {
  const d = await db(env);
  return readCheckout(await d.prepare("SELECT * FROM checkouts WHERE id = ?1").bind(String(id)).first());
}

export async function checkoutBySession(env, sessionId) {
  const d = await db(env);
  return readCheckout(await d.prepare("SELECT * FROM checkouts WHERE session_id = ?1").bind(String(sessionId)).first());
}

export async function setCheckoutSession(env, id, sessionId) {
  const d = await db(env);
  await d.prepare("UPDATE checkouts SET session_id = ?2 WHERE id = ?1").bind(id, sessionId).run();
}

/**
 * Moves a checkout from one status to another, only if it's still in one of `from`;
 * true if this call did it (so two payment notices can't both make the order).
 */
export async function moveCheckout(env, id, from, to, extra = {}) {
  const d = await db(env);
  const marks = from.map((_, i) => `?${i + 6}`).join(", ");
  const r = await d.prepare(`UPDATE checkouts SET status = ?2, order_id = COALESCE(?3, order_id), payment_id = COALESCE(?4, payment_id), note = COALESCE(?5, note) WHERE id = ?1 AND status IN (${marks})`)
    .bind(id, to, extra.order_id ?? null, extra.payment_id ?? null, extra.note ?? null, ...from).run();
  return Number(r.meta?.changes) === 1;
}

/** Open checkouts holding this promo code (the customer started again before paying) */
export async function checkoutsHolding(env, code) {
  const d = await db(env);
  const { results } = await d.prepare("SELECT * FROM checkouts WHERE promo_code = ?1 AND status = 'open'").bind(code).all();
  return results.map(readCheckout);
}

/** Open checkouts older than the hold, which are given up on; returns them */
export async function staleCheckouts(env, now) {
  const d = await db(env);
  const before = new Date(now.getTime() - HOLD_MINUTES * 60000).toISOString();
  const { results } = await d.prepare("SELECT * FROM checkouts WHERE status = 'open' AND created_at < ?1 LIMIT 200").bind(before).all();
  return results.map(readCheckout);
}

// How long the Worker keeps looking in Clover for a checkout's payment when its notice doesn't come
export const FIND_HOURS = 2;

/**
 * Checkouts that may have been paid without Clover's payment notice reaching the website:
 * on Clover's payment page (or given up on) at least a minute ago, in the last FIND_HOURS.
 */
export async function checkoutsToFind(env, now) {
  const d = await db(env);
  const since = new Date(now.getTime() - FIND_HOURS * 3600e3).toISOString();
  const before = new Date(now.getTime() - 60e3).toISOString();
  const { results } = await d.prepare("SELECT * FROM checkouts WHERE status IN ('open', 'expired') AND session_id IS NOT NULL AND created_at >= ?1 AND created_at < ?2 ORDER BY created_at LIMIT 50").bind(since, before).all();
  return results.map(readCheckout);
}

/** Claims a look in Clover for one checkout, at most one every `gapMs`; true if this call got it */
export async function claimCheck(env, id, now, gapMs) {
  const d = await db(env);
  const r = await d.prepare("UPDATE checkouts SET checked_at = ?2 WHERE id = ?1 AND (checked_at IS NULL OR checked_at < ?3)")
    .bind(id, now.toISOString(), new Date(now.getTime() - gapMs).toISOString()).run();
  return Number(r.meta?.changes) === 1;
}

/** Payment ids that already paid for an order */
export async function usedPayments(env, ids) {
  const list = [...new Set(ids)].filter(Boolean);
  if (!list.length) return new Set();
  const d = await db(env);
  // One list, not a parameter each: D1 takes 100 at most, and a busy night has more payments than that
  const { results } = await d.prepare("SELECT payment_id FROM orders WHERE payment_id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(list)).all();
  return new Set(results.map((r) => r.payment_id));
}

/** A day's pickup orders, earliest pickup first */
export async function ordersOn(env, date) {
  const d = await db(env);
  if (!d) return [];
  const { results } = await d.prepare("SELECT * FROM orders WHERE pickup_date = ?1 ORDER BY pickup_time, id").bind(date).all();
  return results.map(readOrderRow);
}

/** The order a DoorDash delivery is for (by our id for it, external_delivery_id), from the last few days */
export async function orderByDelivery(env, deliveryId, since) {
  const d = await db(env);
  const r = await d.prepare("SELECT * FROM orders WHERE created_at >= ?2 AND delivery IS NOT NULL AND json_extract(delivery, '$.id') = ?1 ORDER BY id DESC LIMIT 1").bind(String(deliveryId), since).first();
  return r ? readOrderRow(r) : null;
}

/** Booked deliveries since `since` that may still be on their way (deliveries.js keeps them up to date) */
export async function openDeliveries(env, since) {
  const d = await db(env);
  const { results } = await d.prepare(
    "SELECT * FROM orders WHERE created_at >= ?1 AND delivery IS NOT NULL AND status != 'cancelled' AND json_extract(delivery, '$.status') = 'booked' AND COALESCE(json_extract(delivery, '$.manual'), 0) = 0 AND (COALESCE(json_extract(delivery, '$.ddStatus'), '') NOT IN ('delivered', 'returned', 'cancelled') OR (json_extract(delivery, '$.ddStatus') = 'delivered' AND json_extract(delivery, '$.tip.due') = 1)) ORDER BY id"
  ).bind(since).all();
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

/**
 * How many orders are already due at each pickup time on a date, { "17:15": 2 }, counting
 * orders still on Clover's payment page (for HOLD_MINUTES), so a time can't fill up twice
 */
export async function slotCounts(env, date, now = new Date()) {
  const d = await db(env);
  if (!d) return {};
  const since = new Date(now.getTime() - HOLD_MINUTES * 60000).toISOString();
  const { results } = await d.prepare(
    "SELECT t, SUM(n) AS n FROM (SELECT pickup_time AS t, COUNT(*) AS n FROM orders WHERE pickup_date = ?1 AND status != 'cancelled' GROUP BY pickup_time UNION ALL SELECT pickup_time AS t, COUNT(*) AS n FROM checkouts WHERE pickup_date = ?1 AND status IN ('open', 'paying') AND created_at >= ?2 GROUP BY pickup_time) GROUP BY t"
  ).bind(date, since).all();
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

/** A job the owners add themselves (a phone call). There's no email behind this one, so a failure shows. */
export async function addRequest(env, r) {
  const d = await db(env);
  await d.prepare(
    "INSERT INTO requests (created_at, kind, event_date, name, phone, email, guests, title, details, notes, total, status) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)"
  ).bind(nowIso(), r.kind, r.event_date, r.name, r.phone, r.email, r.guests, r.title, JSON.stringify(r.details), r.notes, r.total, r.status).run();
}

export async function changeRequest(env, id, r) {
  const d = await db(env);
  await d.prepare("UPDATE requests SET event_date = ?2, name = ?3, phone = ?4, email = ?5, guests = ?6, title = ?7, details = ?8, notes = ?9, total = ?10 WHERE id = ?1")
    .bind(id, r.event_date, r.name, r.phone, r.email, r.guests, r.title, JSON.stringify(r.details), r.notes, r.total).run();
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

/* ---------- DoorDash delivery quotes (deliveries.js) ---------- */

export async function saveQuote(env, q) {
  const d = await db(env);
  await d.prepare("INSERT INTO delivery_quotes (id, created_at, address, instructions, pickup_time, order_value, fee, charge, dropoff_at, miles, deliver_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)")
    .bind(q.id, q.created_at, q.address, q.instructions || "", q.pickup_time, q.order_value, q.fee, q.charge, q.dropoff_at || null, q.miles ?? null, q.deliver_at || null).run();
}

export async function getQuote(env, id) {
  const d = await db(env);
  return (await d.prepare("SELECT * FROM delivery_quotes WHERE id = ?1").bind(String(id || "")).first()) || null;
}

/** Marks a quote used by an order; false if another order already used it */
export async function useQuote(env, id, at) {
  const d = await db(env);
  const r = await d.prepare("UPDATE delivery_quotes SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL").bind(id, at).run();
  return (r.meta?.changes ?? 0) > 0;
}

/** Quotes older than a day are of no more use */
export async function dropOldQuotes(env, before) {
  const d = await db(env);
  await d.prepare("DELETE FROM delivery_quotes WHERE created_at < ?1").bind(before).run();
}
