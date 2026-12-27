/*
 * The dining room in the kitchen app (/kitchen/tables): every table, the Clover checks saved for
 * them, and the kitchen's tickets.
 * ------------------------------------------------------------
 * How a table goes:
 *   1. A server saves the order on the Clover Flex, named with the table's number. It shows here
 *      within seconds: Clover's open checks are read while a screen is open, at most every
 *      READ_EVERY_MS however many screens there are.
 *   2. On the tablet (or a phone) they tap the table, pick what the kitchen makes now, and print.
 *      Clover prints whole orders only, so the dishes picked go into a $0 order of their own, which
 *      prints on the register in the kitchen and is deleted a few minutes later. The check itself is
 *      never changed: taking payment, splitting and voiding stay on the Flex.
 *   3. Nobody marks anything ready or served: the paper is what the kitchen works from.
 *   4. Once the check is paid in Clover (the Flex or the register) the table says Paid, and it's free
 *      again when somebody taps "Table is free", or by itself after a while (the owners set how long).
 * Or the server takes the order right here, on the order pad ("order" below, with pad.js): it's saved to
 * Clover as the table's check, and only the kitchen's part prints: drinks, side salads, soup and bread are
 * on the check, not on the ticket (table_sends keeps which is which).
 * Which table a check is for comes from its name in Clover (lib/floor.js tablesInName), or from the
 * staff, who can put it on any table, call it to go, or leave it out.
 * Off until the owners turn it on (Settings, Dining room). In the sandbox the checks are pretend
 * ones (practice.js) and nothing prints.
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { normName } from "../../site/src/lib/menu-live.js";
import { tehachapiNow, timeLabel, toMinutes } from "../../site/src/lib/pickup.js";
import { canJoin, cleanFloor, DEFAULT_FLOOR, has, MAX_JOIN, spotsOf, tableName, tablesFrom, tablesInName, tablesKey } from "../../site/src/lib/floor.js";
import { addLog, cloverItems, database, getSettings, setSetting, websiteCloverIds } from "./store.js";
import { CloverError, deleteOrder, lineNote, makeTicket, paymentWentThrough, printOrder, printState, savedChecks, startOfDay } from "./clover.js";
import { kindOf } from "./sales.js";
import { tonightSoldOut } from "./live.js";
import { reservationAction, reservationsOn } from "./reservations.js";
import { clean, oneLine } from "./shared.js";
import { practiceAction, practiceChecks, practicing } from "./practice.js";
import { cloverOnlyId, kept as keptOf, MAX_UNITS, padMenu, placeLines, placeOf, readLines, unitsOf } from "./pad.js";
import { inCourses, isDinner, MAKES, makesFrom } from "../../site/src/lib/pad.js";

const READ_EVERY_MS = 6000;
const TIDY_AFTER_MIN = 10; // a ticket's own order in Clover is deleted this long after it printed
export const FREES = [5, 10, 15, 20, 30]; // minutes a table can say it's paid before it's free again by itself
const MAX_NOTE = 80;
const STILL_SENDING_MS = 20e3; // an order sent this recently may still be on its way to Clover

/** The owners' settings for it, with the defaults filled in */
export function floorSettings(env, s) {
  const f = s.floor && typeof s.floor === "object" ? s.floor : {};
  const ready = practicing(env) || !!(env.CLOVER_API_TOKEN && env.CLOVER_MERCHANT_ID);
  return {
    // The sandbox starts with it on; the real restaurant starts with it off
    on: ready && (practicing(env) ? f.on !== false : f.on === true), ready, practice: practicing(env),
    free: FREES.includes(f.free) ? f.free : 10,
    bare: f.bare !== false, // a check named just "4" is table 4
    way: f.way === "whole" ? "whole" : "picked",
    makes: makesFrom(f.makes), // who makes the full salads, the soup and the desserts
    flex: typeof f.flex === "string" ? f.flex : "", // the Flex's id in Clover; "" while they haven't said, and every check counts as the Flex's
  };
}
const layoutOf = (s) => cleanFloor(s.floorPlan) || DEFAULT_FLOOR;
/** Tonight's checks somebody said "No entrées" for: just drinks or an appetizer, and that's all they're having */
const doneOf = (s, date) => (s.tableDone?.date === date && Array.isArray(s.tableDone.orders) ? s.tableDone.orders.map(String) : []);
const joinsOf = (s, date, floor) => (s.tableJoins?.date === date && Array.isArray(s.tableJoins.groups) ? s.tableJoins.groups.filter((g) => Array.isArray(g) && canJoin(floor, g)) : []);

/* ---------- Clover's checks ---------- */

/** For a line on a check, food, drink or add-on, and is it their dinner: by the menu, else the item's category in Clover, else its name */
async function kinds(env) {
  if (kept?.db !== env.DB || Date.now() - kept.at > 60e3) {
    const items = await cloverItems(env);
    kept = { db: env.DB, at: Date.now(), items, category: new Map(items.map((i) => [i.ref, i.category])) };
  }
  const { category } = kept;
  return (name, itemId) => {
    const section = SECTION.get(normName(name)), cat = category.get(`item:${itemId}`) || "", kind = kindOf(section, cat, name);
    return { kind, dinner: kind === "food" && isDinner(name, section || placeOf(cat || name)) };
  };
}
let kept = null; // Clover's items, looked up once a minute
/** What's sold out tonight that's only in Clover, by name: the app knows the website's dishes itself (State.stock) */
function goneTonight(s, date) {
  const ids = tonightSoldOut(s, date).filter((id) => id.startsWith("clover-"));
  return ids.length ? (kept?.items || []).filter((i) => ids.includes(cloverOnlyId(i.ref))).map((i) => i.name) : [];
}
const SECTION = new Map(DATA.menu.flatMap((sec) => sec.items.map((it) => [normName(it.name), sec.id])));

const iso = (ms) => new Date(Number(ms) || 0).toISOString();
const text = (v, max) => oneLine(clean(v, max));
const saysAllergy = (t) => /allerg|celiac|coeliac/i.test(t);

/** One Clover order as the dining room needs it, or null when it isn't a check (no dishes, or taken back) */
export function readCheck(o, kind) {
  const lines = (o.lineItems?.elements || []).filter((li) => li?.id && !li.refunded && !li.exchanged && String(li.name || "").trim());
  if (!o?.id || !lines.length) return null;
  const paid = (o.payments?.elements || []).filter(paymentWentThrough);
  const total = Number(o.total) || 0;
  const state = String(o.paymentState || "").toUpperCase();
  // (one that came to nothing, all of it on the house, is closed without a payment: Clover locks it)
  const isPaid = state === "PAID" || (total === 0 && String(o.state || "").toLowerCase() === "locked") || (paid.length > 0 && paid.reduce((n, p) => n + (Number(p.amount) || 0), 0) >= total);
  // Hidden orders (no state) are still being typed in on a Clover device
  if (!isPaid && !String(o.state || "")) return null;
  const note = text(o.note, 200);
  const out = new Map();
  for (const li of lines) {
    const mods = (li.modifications?.elements || []).map((m) => text(m.name, 40)).filter(Boolean).join(", ");
    const l = { name: text(li.name, 80), note: [mods, text(li.note, 120)].filter(Boolean).join(" · "), ...kind(String(li.name), li.item?.id) };
    const key = JSON.stringify([l.name, l.note]);
    if (!out.has(key)) out.set(key, { ...l, ids: [] });
    out.get(key).ids.push(String(li.id));
  }
  return {
    id: String(o.id), device: String(o.device?.id || ""), title: text(o.title, 60), note, at: iso(o.createdTime), total: total / 100, paid: isPaid,
    paidAt: isPaid ? iso(Math.max(0, ...paid.map((p) => Number(p.createdTime) || 0)) || o.modifiedTime || o.createdTime) : null,
    lines: [...out.values()], allergy: [note, ...lines.map((li) => text(li.note, 120))].find(saysAllergy)?.replace(/^allerg(y|ies)\s*[:-]\s*/i, "") || "", // the ticket says "ALLERGY:" itself
  };
}

async function seen(env, key) {
  const d = await database(env);
  const r = await d.prepare("SELECT at, data FROM table_seen WHERE key = ?1").bind(key).first();
  try { return r && { at: r.at, ...JSON.parse(r.data) }; } catch { return null; }
}
async function keep(env, key, at, data) {
  const d = await database(env);
  await d.prepare("INSERT INTO table_seen (key, at, data) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET at = excluded.at, data = excluded.data").bind(key, at, JSON.stringify(data)).run();
}

/** Tonight's checks: { checks, at, error }. If Clover can't be reached, the last ones read (error says so) */
async function readChecks(env, date, now, fresh) {
  const kind = await kinds(env);
  if (practicing(env)) return { checks: (await practiceChecks(env, date, now)).map((o) => readCheck(o, kind)).filter(Boolean), at: now.toISOString(), error: "" };
  const had = await seen(env, "checks");
  const mine = had?.date === date ? had : null;
  if (mine && !fresh && now.getTime() - Date.parse(mine.at) < READ_EVERY_MS) return { checks: mine.checks, at: mine.at, error: mine.error || "" };
  try {
    const website = (await websiteCloverIds(env, date, date)).orders;
    const checks = (await savedChecks(env, startOfDay(date))).filter((o) => !website.has(o.id)).map((o) => readCheck(o, kind)).filter(Boolean);
    await keep(env, "checks", now.toISOString(), { date, checks });
    return { checks, at: now.toISOString(), error: "" };
  } catch (err) {
    console.error("Couldn't read the open checks from Clover:", err.message);
    const error = mine ? `Clover isn't answering. These are the tables as of ${timeLabel(tehachapiNow(new Date(mine.at)).minutes)}.` : "Clover isn't answering, so the tables can't be shown yet. Print from the register for now.";
    return { checks: mine?.checks || [], at: mine?.at || "", error };
  }
}

/** A check just made or changed here goes in with the ones last read, so it's on the screen without asking Clover again */
async function alsoKeep(env, date, order) {
  const had = await seen(env, "checks"), c = readCheck({ state: "open", ...order }, await kinds(env));
  if (had?.date === date && c) await keep(env, "checks", had.at, { date, checks: [c, ...had.checks.filter((x) => x.id !== c.id)] });
}

/* ---------- the kitchen's tickets ---------- */

const ticketRow = (r) => {
  let lines = [], items = [];
  try { lines = JSON.parse(r.lines); items = JSON.parse(r.items); } catch { /* keep empty */ }
  return { ...r, lines, items, added: !!r.added };
};
async function ticketsOn(env, date) {
  const d = await database(env);
  return (await d.prepare("SELECT * FROM table_tickets WHERE date = ?1 ORDER BY id").bind(date).all()).results.map(ticketRow);
}
const setTicket = async (env, id, fields) => {
  const d = await database(env);
  const keys = Object.keys(fields); // the names are this file's own, never the app's
  await d.prepare(`UPDATE table_tickets SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(", ")} WHERE id = ?1`).bind(id, ...Object.values(fields)).run();
};

/** Orders taken on the order pad tonight, with what was kept about them (pad.js) */
async function sendsOn(env, date) {
  const d = await database(env);
  return (await d.prepare("SELECT key, order_id, lines FROM table_sends WHERE date = ?1 AND status = 'sent' ORDER BY at").bind(date).all()).results.map((r) => {
    try { return { ...r, lines: JSON.parse(r.lines) }; } catch { return { ...r, lines: [] }; }
  });
}

/** Clover orders made just to print a ticket: never checks (kitchen.js leaves them out of "busy" too) */
export async function ticketOrders(env, date) {
  const d = await database(env);
  const { results } = await d.prepare("SELECT clover_id FROM table_tickets WHERE date = ?1 AND clover_id IS NOT NULL").bind(date).all();
  return new Set(results.map((r) => r.clover_id.replace(/^-/, "")));
}

/**
 * Follows up on tickets sent to the printer: notes one that didn't print, and deletes the $0 orders
 * made for them. A few at a time; while a screen is open, and every minute (index.js). Never throws.
 */
export async function tidyTickets(env, now = new Date()) {
  try {
    if (practicing(env) || !env.CLOVER_API_TOKEN) return;
    const d = await database(env);
    if (!d) return;
    const ago = (min) => new Date(now.getTime() - min * 60e3).toISOString();
    const { results: sent } = await d.prepare("SELECT id, at, event_id FROM table_tickets WHERE event_id IS NOT NULL AND at <= ?1 AND at >= ?2 ORDER BY id DESC LIMIT 4").bind(ago(0.4), ago(60)).all();
    for (const t of sent) {
      const s = await printState(env, t.event_id);
      if (s === "PRINTED") await setTicket(env, t.id, { event_id: null, printed: "printed" });
      else if (s === "FAILED" || t.at <= ago(2)) await setTicket(env, t.id, { printed: "stuck", ...(s === "FAILED" ? { event_id: null } : {}) });
    }
    const { results: old } = await d.prepare("SELECT id, clover_id, printed FROM table_tickets WHERE clover_id IS NOT NULL AND clover_id NOT LIKE '-%' AND at <= ?1 AND at >= ?2 AND (event_id IS NULL OR at <= ?3) ORDER BY id LIMIT 4").bind(ago(TIDY_AFTER_MIN), ago(3 * 24 * 60), ago(70)).all();
    for (const t of old) {
      try { await deleteOrder(env, t.clover_id); } catch (err) { if (err.status !== 404) throw err; }
      await setTicket(env, t.id, { clover_id: `-${t.clover_id}`, event_id: null }); // done with
    }
  } catch (err) {
    console.error("Following up on kitchen tickets failed:", err.message);
  }
}

/* ---------- what the app shows ---------- */

const shortTime = (hhmm) => timeLabel(toMinutes(hhmm)).replace(/ [AP]M$/, "");
/** "Lopez 7:00": a table held for someone, as short as it goes */
const heldFor = (name, time) => [String(name || "").trim().split(/\s+/).at(-1)?.slice(0, 9), time && shortTime(time)].filter(Boolean).join(" ") || "Reserved";

/** Everything behind the screen, put together. fresh: ask Clover now, whenever it was last asked */
async function look(env, now, fresh = false) {
  const s = await getSettings(env);
  const date = tehachapiNow(now).date;
  const settings = floorSettings(env, s), floor = layoutOf(s);
  if (!settings.on) return { s, date, settings, floor, on: false, checks: [], tickets: [], spots: spotsOf(floor), seats: [], paid: [], bookings: [], groups: [], sends: [], error: "", at: "" };
  const d = await database(env);
  const read = await readChecks(env, date, now, fresh);
  const [tickets, { results: seatRows }, { results: put }, booked, sends] = await Promise.all([
    ticketsOn(env, date),
    d.prepare("SELECT * FROM table_seats WHERE date = ?1").bind(date).all(),
    d.prepare("SELECT order_id, spot FROM table_checks WHERE date = ?1").bind(date).all(),
    reservationsOn(env, date),
    sendsOn(env, date),
  ]);
  // What the pad kept about each line in Clover: who makes it, what the kitchen reads, and what's only part of a dish
  const about = new Map(sends.flatMap((x) => x.lines.flatMap((l) => [...(l.ids || []).map((id) => [id, l]), ...(l.part || []).map((id) => [id, { ...l, extra: true }])])));
  const padded = new Set(sends.map((x) => x.order_id));
  const ids = floor.map((t) => t.id), where = new Map(put.map((r) => [r.order_id, r.spot]));
  const ours = new Set(tickets.map((t) => t.clover_id).filter(Boolean));
  const checks = read.checks.filter((c) => !ours.has(c.id) && !ours.has(`-${c.id}`)).map((c) => {
    const set = where.get(c.id);
    const named = [c.title, c.note].map((t) => tablesInName(t, ids, settings.bare)).find((t) => t.length) || [];
    const tables = set === undefined ? named : tablesFrom(set).filter((t) => t === "togo" || t === "hide" || ids.includes(t));
    const printed = new Set(tickets.filter((t) => t.order_id === c.id).flatMap((t) => t.lines));
    // Rung up on the register in the kitchen, which prints its own ticket
    const pad = padded.has(c.id), register = !pad && !!settings.flex && !!c.device && c.device !== settings.flex;
    const know = (l) => { const m = about.get(l.ids[0]); return m ? { kind: m.extra ? "part" : m.maker === "kitchen" ? "food" : l.kind === "drink" ? "drink" : "server", cook: m.cook, dinner: !m.extra && (m.dinner ?? l.dinner) } : {}; };
    const lines = c.lines.map((l) => ({ ...l, ...know(l), printed: l.ids.filter((x) => printed.has(x)).length, left: l.ids.filter((x) => !printed.has(x)) }));
    return { ...c, pad, register, tables, dinner: lines.some((l) => l.dinner), lines: lines.map(({ dinner: _dinner, ...l }) => l) };
  });
  // Pushed together by hand, or a check named "8+9"
  const groups = [...joinsOf(s, date, floor), ...checks.filter((c) => !c.paid && c.tables.length > 1 && canJoin(floor, c.tables)).map((c) => c.tables)];
  const spots = spotsOf(floor, groups);
  const spotFor = (t) => spots.find((x) => x.tables.includes(t));
  // On a table that's pushed up to another, it's on both (a check named for tables far apart goes on the first)
  for (const c of checks) if (c.tables.length && !["togo", "hide"].includes(c.tables[0])) c.tables = spotFor(c.tables[0]).tables;
  const byCheck = new Map(checks.map((c) => [c.id, c]));
  const known = !read.error; // Clover answered, so a check that isn't there anymore was deleted
  const live = tickets.map((t) => {
    const c = byCheck.get(t.order_id);
    const was = tablesFrom(t.spot), tables = c?.tables.length && c.tables[0] !== "hide" ? c.tables : was[0] === "togo" ? was : spotFor(was[0])?.tables || was;
    return { ...t, tables, name: tableName(tables), gone: c ? c.paid : known };
  }).filter((t) => !t.gone);
  const booking = new Map(booked.map((r) => [r.id, r]));
  // When everything on a table was paid ("" while something's open, or nothing was)
  const paidAt = (spot) => { const theirs = checks.filter((c) => c.tables.some((t) => spot.tables.includes(t))); return theirs.every((c) => c.paid) ? theirs.map((c) => c.paidAt).sort().at(-1) || "" : ""; };
  const freeAt = (at) => new Date(Date.parse(at) + settings.free * 60e3).toISOString();
  const seats = [];
  for (const r of seatRows) {
    const spot = spotFor(tablesFrom(r.spot)[0]);
    const res = r.reservation_id ? booking.get(r.reservation_id) : null;
    if (!spot || (r.reservation_id && (!res || !["booked", "seated"].includes(res.status)))) continue;
    // Marked seated on the Reservations tab instead: seated here too
    const kind = r.kind === "held" && res?.status === "seated" ? "seated" : r.kind;
    const at = r.kind === "held" && kind === "seated" ? res.status_at || r.at : r.at;
    // They paid a while ago, and nothing else is open there: the table is free again
    const done = kind === "seated" ? paidAt(spot) : "";
    if (done >= at && freeAt(done) <= now.toISOString()) continue;
    seats.push({ spot: spot.key, tables: tablesFrom(r.spot), kind, at, name: res?.name || r.name, party: res?.party || r.party, time: res?.time || r.time, reservation: r.reservation_id || null, label: kind === "held" ? heldFor(res?.name || r.name, res?.time || r.time) : "" });
  }
  // Drinks or appetizers are in and their entrées aren't, on this check or another of theirs (one that party already paid counts too)
  const done = new Set(doneOf(s, date));
  for (const c of checks) if (!c.paid && c.tables.length && !["togo", "hide"].includes(c.tables[0])) {
    const seat = seats.find((x) => x.kind === "seated" && x.tables.some((t) => c.tables.includes(t)));
    c.next = !checks.some((x) => x.tables.some((t) => c.tables.includes(t)) && (x.paid ? x.dinner && (seat ? x.paidAt >= seat.at : freeAt(x.paidAt) > c.at) : x.dinner || done.has(x.id)));
  }
  // Paid, and not free yet: nobody has said so, and nobody else has sat down since
  const paid = spots.flatMap((x) => {
    const at = paidAt(x), seat = seats.find((y) => y.spot === x.key);
    return at && freeAt(at) > now.toISOString() && (!seat || (seat.kind === "seated" && seat.at <= at)) ? [{ spot: x.key, tables: x.tables, at, free: freeAt(at) }] : [];
  });
  const onTable = new Map(seats.filter((x) => x.reservation).map((x) => [x.reservation, x.spot]));
  const bookings = booked.filter((r) => r.status === "booked").map((r) => ({ id: r.id, name: r.name, party: r.party, time: r.time, label: timeLabel(toMinutes(r.time)), notes: r.notes || "", spot: onTable.get(r.id) || "" }));
  return { s, date, settings, floor, on: true, checks, tickets: live, spots, spotFor, seats, paid, bookings, groups, sends, error: read.error, at: read.at };
}

/** GET /kitchen/tables/menu: what the order pad offers (pad.js). only: what's just in Clover, for the owners' Menu tab */
export async function tablesMenu(env, now) {
  const s = await getSettings(env);
  if (!floorSettings(env, s).on) return { sections: [], only: [], notes: [] };
  const { sections, only, notes } = await padMenu(env, now, s);
  return { sections, only, notes };
}
/** Changes when the pad's menu does (sold out, out of stock, the soup, specials, a dish, who makes what, the lists to pick from), so an open pad reads it again */
const hash = (v) => { let h = 5381; for (const c of JSON.stringify(v) || "") h = (h * 33 + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };
const overlays = new WeakMap(); // the website's menu is big, and it's the same object until it changes (getSettings)
function menuStamp(s) {
  const o = s.menuOverlay;
  if (o && !overlays.has(o)) overlays.set(o, hash(o));
  return hash([s.soldOutTonight, s.outOfStock, s.soups?.today, s.specials, s.special, s.floor?.makes, s.orderPad, o && overlays.get(o)]);
}

/** GET /kitchen/tables: the dining room as the app draws it. Staff see no totals, as on every other screen */
export async function tablesScreen(env, role, now, fresh = false) {
  const r = await look(env, now, fresh);
  const { settings } = r;
  return {
    on: r.on, settings, floor: r.floor, usual: !r.s.floorPlan, now: now.toISOString(), at: r.at, error: r.error,
    joined: r.spots.filter((x) => x.tables.length > 1).map((x) => x.key),
    seats: r.seats, paid: r.paid, bookings: r.bookings, menu: r.on ? menuStamp(r.s) : "", soldOut: r.on ? goneTonight(r.s, r.date) : [],
    checks: r.checks.filter((c) => c.tables[0] !== "hide" && !c.paid)
      .map(({ total, note, device, dinner, ...c }) => ({ ...c, note: note.slice(0, 120), ...(role === "owner" ? { total } : {}) })),
    tickets: r.tickets.map(({ id, order_id, at, who, tables, name, items, allergy, note, added, printed }) => ({ id, order: order_id, at, who, tables, name, items, allergy, note, added, printed })),
    // For the owners to say which one is the Flex: the devices tonight's checks came from, each with its last one
    ...(role === "owner" ? { devices: devicesOf(r.checks) } : {}),
  };
}

function devicesOf(checks) {
  const by = new Map();
  for (const c of [...checks].sort((a, b) => a.at.localeCompare(b.at))) if (c.device) by.set(c.device, { id: c.device, checks: (by.get(c.device)?.checks || 0) + 1, at: c.at, title: c.title, dish: c.lines[0]?.name || "" });
  return [...by.values()];
}

/* ---------- printing ---------- */

/** The plates on a ticket, one by one as Clover prints them, an allergy first on every one */
export const plates = (items, allergy) => items.flatMap((l) => Array.from({ length: l.qty }, () => l)).map((l, i) => ({ name: l.name, note: lineNote([l.note], allergy, i === 0) }));

/** The same dish made the same way is one line on the ticket */
function together(items) {
  const out = new Map();
  for (const i of items) {
    const k = JSON.stringify([i.name, i.note]), had = out.get(k);
    if (had) { had.qty += i.qty; had.ids.push(...i.ids); } else out.set(k, { ...i, ids: [...i.ids] });
  }
  return [...out.values()];
}

async function sendToPrinter(env, { settings, check, title, items, allergy, note, added, who, now }) {
  if (settings.practice) return { printed: "practice", clover_id: null, event_id: null };
  try {
    if (settings.way === "whole") {
      const e = await printOrder(env, check.id);
      return { printed: "sent", clover_id: null, event_id: e?.id || null };
    }
    const id = await makeTicket(env, {
      title: `${added ? "ADDED: " : ""}${title.toUpperCase()}${allergy ? " · ALLERGY" : ""}`,
      note: [title, timeLabel(tehachapiNow(now).minutes), who, allergy && `ALLERGY: ${allergy}`, note].filter(Boolean).join(" · "),
      items: plates(items, allergy),
    });
    try {
      const e = await printOrder(env, id);
      return { printed: "sent", clover_id: id, event_id: e?.id || null };
    } catch (err) {
      await deleteOrder(env, id).catch(() => {});
      throw err;
    }
  } catch (err) {
    console.error("A kitchen ticket didn't go to the printer:", err.message);
    return { error: err instanceof CloverError ? err.message : "Clover couldn't be reached" };
  }
}

/* ---------- changes ---------- */

/**
 * POST /kitchen/tables: a change from the dining room. Both views run the room; the settings, the
 * layout and turning it on are the owners'. Returns what it did, in words; printing, holding a table and
 * the owners' changes also go in the activity log (seating would fill it every night).
 */
export async function tableAction(env, user, a, refuse, now) {
  const { who, role } = user;
  const log = async (words) => { await addLog(env, who, words); return words; };
  const owner = () => role === "owner" || refuse("Only the owners can change that.");
  const d = await database(env);
  const s = await getSettings(env), settings = floorSettings(env, s);

  if (a.action === "settings") {
    owner();
    const f = { ...(s.floor || {}) }, words = [];
    if ("on" in a) {
      if (a.on && !settings.ready) refuse("Clover isn't connected, so the tables can't be read. Check it under Settings, Payments.");
      f.on = a.on === true; words.push(f.on ? "turned on the dining room" : "turned off the dining room");
    }
    if ("free" in a) {
      if (!FREES.includes(a.free)) refuse("Choose the minutes from the list.");
      f.free = a.free; words.push(`set a paid table to be free again after ${a.free} minutes`);
    }
    if ("bare" in a) { f.bare = a.bare === true; words.push(f.bare ? "set a check named with just a number to be that table" : "set a check named with just a number not to be a table"); }
    if ("way" in a) { f.way = a.way === "whole" ? "whole" : "picked"; words.push(f.way === "whole" ? "set kitchen tickets to print the whole check" : "set kitchen tickets to print only what's picked"); }
    if (a.makes && typeof a.makes === "object") {
      const [what, who] = Object.entries(a.makes)[0] || [];
      if (!(what in MAKES) || !["kitchen", "server"].includes(who)) refuse("Choose the kitchen or the server.");
      f.makes = { ...makesFrom(f.makes), [what]: who };
      words.push(`set ${{ salads: "full salads", soup: "soup", desserts: "desserts" }[what]} ${who === "kitchen" ? "to print" : "not to print"} in the kitchen`);
    }
    if ("flex" in a) {
      f.flex = text(a.flex, 40);
      words.push(f.flex ? "said which Clover device is the Flex in the dining room" : "set checks from every Clover device to be printed from the dining room");
    }
    if (!words.length) refuse("Nothing to change.");
    delete f.wait; delete f.push; // from when food was marked ready and served
    await setSetting(env, "floor", f);
    return log(words.join(", ").replace(/^./, (c) => c.toUpperCase()));
  }
  if (a.action === "layout") {
    owner();
    if (a.reset === true) { await setSetting(env, "floorPlan", null); return log("Put the table layout back to the usual one"); }
    const floor = cleanFloor(a.floor);
    if (!floor) refuse("That layout can't be saved: every table needs its own number.");
    await setSetting(env, "floorPlan", floor);
    return log(`Changed the table layout (${floor.length} tables)`);
  }
  if (!settings.on) refuse("The dining room is turned off. An owner can turn it on in Settings.");
  if (a.action === "practice") {
    if (!settings.practice) refuse("Practice checks are only for the sandbox.");
    const { date, floor, groups } = await look(env, now);
    return practiceAction(env, a, refuse, now, { date, floor, spots: groups });
  }

  // Printing asks Clover again first, so what's printed is what's on the check right now
  const r = await look(env, now, ["print", "clear", "order"].includes(a.action));
  const spot = (key) => r.spotFor(tablesFrom(key)[0]) || refuse("That table isn't in the dining room.");
  const check = () => r.checks.find((c) => c.id === String(a.order || "")) || refuse(r.error || "That check isn't open in Clover anymore.");
  const seatAt = (x) => r.seats.find((y) => y.spot === x.key);
  const busy = (x) => r.checks.some((c) => !c.paid && c.tables.some((t) => x.tables.includes(t)));
  const isPaid = (x) => r.paid.some((y) => y.spot === x.key), taken = (x) => busy(x) || (seatAt(x)?.kind === "seated" && !isPaid(x));
  const unseat = (x) => d.batch(x.tables.map((t) => d.prepare("DELETE FROM table_seats WHERE date = ?1 AND (spot = ?2 OR spot LIKE ?3 OR spot LIKE ?4 OR spot LIKE ?5)").bind(r.date, t, `${t}+%`, `%+${t}`, `%+${t}+%`)));
  const saveSeat = async (x, v) => {
    await unseat(x);
    await d.prepare("INSERT INTO table_seats (date, spot, kind, reservation_id, name, party, time, at, who) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
      .bind(r.date, x.key, v.kind, v.reservation || null, v.name || "", v.party || 0, v.time || "", v.at || now.toISOString(), who).run();
  };
  /** The table is free: whoever sat there is gone, and what they paid doesn't count for it anymore */
  const free = async (x) => { if (isPaid(x)) for (const c of r.checks) if (c.paid && c.tables.some((t) => x.tables.includes(t))) await place(c.id, "hide"); await unseat(x); };
  const joins = () => joinsOf(s, r.date, r.floor);
  const place = (order, key) => d.prepare("INSERT INTO table_checks (order_id, date, spot, at, who) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(order_id) DO UPDATE SET spot = excluded.spot, at = excluded.at, who = excluded.who").bind(order, r.date, key, now.toISOString(), who).run();

  /** Prints a ticket for a check: { title, added, n }, or { error } (again: someone else printed first) */
  const ticket = async (c, dishes, allergy, note) => {
    const before = (await ticketsOn(env, r.date)).filter((t) => t.order_id === c.id).length;
    const x = c.tables[0] === "togo" ? null : r.spotFor(c.tables[0]);
    const title = x ? tableName(x.tables) : "To go", added = before > 0;
    const items = dishes.map(({ ids: _ids, ...i }) => i), lines = dishes.flatMap((i) => i.ids);
    // Written down first, and only if nobody else printed from this check in between, so two taps are one ticket
    const ins = await d.prepare(
      "INSERT INTO table_tickets (date, order_id, spot, at, who, lines, items, allergy, note, added, status, status_at, printed) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'new', ?4, 'sending' WHERE (SELECT COUNT(*) FROM table_tickets WHERE order_id = ?2) = ?11"
    ).bind(r.date, c.id, x ? x.key : "togo", now.toISOString(), who, JSON.stringify(lines), JSON.stringify(items), allergy, note, added ? 1 : 0, before).run();
    if (!ins.meta.changes) return { again: true, error: "That was just printed on another screen. Take another look." };
    const id = Number(ins.meta.last_row_id);
    // A check from the pad is marked printed already, so it always goes as a ticket of its own
    const sent = await sendToPrinter(env, { settings: c.pad ? { ...settings, way: "picked" } : settings, check: c, title, items, allergy, note, added, who, now });
    if (sent.error) {
      await d.prepare("DELETE FROM table_tickets WHERE id = ?1").bind(id).run();
      return { error: sent.error };
    }
    await setTicket(env, id, sent);
    return { title, added, n: lines.length };
  };

  switch (a.action) {
    case "seat": {
      const x = spot(a.table), held = isPaid(x) ? undefined : seatAt(x); // the ones who paid have left
      if (held?.kind === "seated") refuse(`${tableName(x.tables)} already ${has(x.tables)} guests.`);
      const id = Math.floor(Number(a.reservation)) || (held?.reservation && a.party == null ? held.reservation : 0);
      const b = id ? r.bookings.find((y) => y.id === id) : null;
      if (id && !b) refuse("That reservation was already seated or cancelled.");
      const party = b ? b.party : Math.floor(Number(a.party ?? held?.party));
      if (!(party >= 1 && party <= 30)) refuse("How many guests?");
      if (b) await reservationAction(env, user, { action: "status", id: b.id, status: "seated" }, refuse, now);
      // The reservation's old table, if it was held somewhere else
      if (b?.spot && b.spot !== x.key) await unseat(r.spots.find((y) => y.key === b.spot));
      if (isPaid(x)) await free(x);
      await saveSeat(x, { kind: "seated", party, name: b?.name || (a.party == null ? held?.name : "") || "", time: b?.time, reservation: b?.id });
      return (`Seated ${b ? `${b.name}, ` : ""}${party} at ${tableName(x.tables)}`);
    }
    case "hold": {
      const x = spot(a.table), b = r.bookings.find((y) => y.id === Math.floor(Number(a.reservation))) || refuse("That reservation was already seated or cancelled.");
      if (seatAt(x)) refuse(`${tableName(x.tables)} ${x.tables.length > 1 ? "are" : "is"} ${seatAt(x).kind === "held" ? "already held for someone" : "taken"}.`);
      if (b.spot) await unseat(r.spots.find((y) => y.key === b.spot));
      await saveSeat(x, { kind: "held", reservation: b.id, name: b.name, party: b.party, time: b.time });
      return log(`Held ${tableName(x.tables)} for ${b.name}, ${b.party} at ${b.label}`);
    }
    case "clear": {
      const x = spot(a.table);
      if (busy(x)) refuse(`${tableName(x.tables)} still ${has(x.tables)} an open check. Close it on the Flex first, or move it.`);
      await free(x);
      return (`${tableName(x.tables)} ${x.tables.length > 1 ? "are" : "is"} free`);
    }
    case "done": {
      // Drinks or an appetizer, and that's all: the table doesn't ask for its entrées
      const x = spot(a.table), theirs = r.checks.filter((c) => c.next && c.tables.some((t) => x.tables.includes(t)));
      if (!theirs.length) refuse(`${tableName(x.tables)} isn't waiting to order entrées.`);
      await setSetting(env, "tableDone", { date: r.date, orders: [...new Set([...doneOf(s, r.date), ...theirs.map((c) => c.id)])] });
      return `${tableName(x.tables)}: no entrées`;
    }
    case "move": {
      const from = spot(a.table), to = spot(a.to);
      if (from.key === to.key) refuse("They're already at that table.");
      if (busy(to) || (seatAt(to) && !isPaid(to))) refuse(`${tableName(to.tables)} ${to.tables.length > 1 ? "are" : "is"} taken.`);
      const seat = seatAt(from);
      const theirs = r.checks.filter((c) => c.tables.some((t) => from.tables.includes(t)) && (!c.paid || (seat && c.paidAt >= seat.at)));
      if (!seat && !theirs.length) refuse("There's nobody at that table to move.");
      if (isPaid(to)) await free(to);
      for (const c of theirs) await place(c.id, to.key);
      if (seat) { await unseat(from); await saveSeat(to, seat); }
      return (`Moved ${tableName(from.tables)} to ${tableName(to.tables)}`);
    }
    case "assign": {
      // Which table a check is for: a table, "togo", or "hide" (a check that isn't for the kitchen)
      const c = check(), to = String(a.table || "");
      if (to === "togo" || to === "hide") {
        await place(c.id, to);
        return (to === "togo" ? `Marked a check to go (${c.lines.length} dishes)` : "Left a check out of the dining room");
      }
      const x = spot(to);
      await place(c.id, x.key);
      return (`Put a check on ${tableName(x.tables)}`);
    }
    case "join": {
      const want = [...new Set((Array.isArray(a.tables) ? a.tables : []).map(String))].flatMap((t) => r.spotFor(t)?.tables || []);
      const all = [...new Set(want)];
      if (!canJoin(r.floor, all)) refuse(all.length > MAX_JOIN ? `Up to ${MAX_JOIN} tables can be pushed together.` : "Only tables next to each other can be pushed together.");
      const guests = r.spots.filter((x) => x.tables.some((t) => all.includes(t)) && taken(x));
      if (guests.length > 1) refuse("Those tables both have guests.");
      for (const x of r.spots) if (isPaid(x) && x.tables.some((t) => all.includes(t))) await free(x);
      const groups = [...joins().filter((g) => !g.some((t) => all.includes(t))), all];
      const x = spotsOf(r.floor, [all]).find((y) => y.tables.includes(all[0]));
      await setSetting(env, "tableJoins", { date: r.date, groups });
      return (`Pushed tables ${x.tables.join(" and ")} together (${x.seats} seats)`);
    }
    case "split": {
      const x = spot(a.table);
      if (x.tables.length < 2) refuse("That table is on its own already.");
      if (taken(x)) refuse(`${tableName(x.tables)} still ${has(x.tables)} guests.`);
      await free(x);
      await setSetting(env, "tableJoins", { date: r.date, groups: joins().filter((g) => !g.some((t) => x.tables.includes(t))) });
      return (`Moved tables ${x.tables.join(" and ")} apart`);
    }
    case "print": {
      const c = check();
      if (!c.tables.length) refuse("Say which table it's for first.");
      const want = new Set((Array.isArray(a.lines) ? a.lines : []).map(String));
      const picked = c.lines.map((l) => ({ ...l, ids: l.ids.filter((x) => (settings.way === "whole" && !c.pad ? l.left.includes(x) : want.has(x))) })).filter((l) => l.ids.length);
      if (!picked.length) refuse("Pick at least one dish to print.");
      if (picked.some((l) => l.ids.some((x) => !l.left.includes(x)))) refuse("Some of that was just printed on another screen. Take another look.");
      const allergy = text(a.allergy, MAX_NOTE), t = await ticket(c, picked.map((l) => ({ name: l.name, qty: l.ids.length, note: l.cook ?? l.note, ids: l.ids })), allergy, text(a.note, MAX_NOTE));
      if (t.error) refuse(t.again ? t.error : `The ticket didn't print (${t.error}). Try again, or print it from the register.`);
      return log(`Printed ${t.title}${t.added ? " (added)" : ""}: ${t.n} ${t.n === 1 ? "dish" : "dishes"}${allergy ? ", with an allergy" : ""}`);
    }
    case "order": {
      const key = String(a.key || ""), x = spot(a.table), title = tableName(x.tables);
      if (!/^[\w-]{8,40}$/.test(key)) refuse("That order can't be sent. Open the table and try again.");
      const had = await d.prepare("SELECT status, at, order_id, lines FROM table_sends WHERE key = ?1").bind(key).first();
      if (had?.status === "sent") return `${title}'s order was already sent`;
      const last = had?.status.startsWith("sending ") ? Date.parse(had.status.slice(8)) : 0;
      if (now.getTime() - last < STILL_SENDING_MS) refuse("That order is still on its way to Clover. Try again in a few seconds.");
      const onto = a.order ? check() : null, busyWith = r.checks.find((c) => !c.paid && c.tables.some((t) => x.tables.includes(t)));
      if (onto && (onto.paid || !onto.tables.some((t) => x.tables.includes(t)))) refuse(onto.paid ? "That check is already paid. Send this as a new one." : "That check moved to another table.");
      if (!onto && busyWith && !had) refuse(`${title} already ${has(x.tables)} an open check. This will be added to it: tap Send again.`);
      if (r.error && !settings.practice) refuse("Clover isn't answering, so the order can't be saved. Try again in a moment, or use the Flex.");
      const menu = await padMenu(env, now, s), lines = inCourses(readLines(menu, a.lines, refuse)), units = unitsOf(menu, lines);
      if (units.length > MAX_UNITS) refuse("That's too much for one go. Send part of it, then add the rest.");
      const allergy = text(a.allergy, MAX_NOTE), note = text(a.note, MAX_NOTE), party = Math.floor(Number(a.party)) || 0;
      if (party < 0 || party > 30) refuse("How many guests?");
      // Written down before Clover is asked, with the lines that were already there: sent again (a second tap, a
      // lost connection), the same key finds what the first try did
      const status = `sending ${now.toISOString()}`;
      const before = had ? JSON.parse(had.lines) : [...(onto ? onto.lines.flatMap((l) => l.ids) : []), ...r.sends.flatMap((y) => y.lines.flatMap((l) => [...l.ids, ...l.part]))];
      const claim = had
        ? await d.prepare("UPDATE table_sends SET status = ?2 WHERE key = ?1 AND status = ?3").bind(key, status, had.status).run()
        : await d.prepare("INSERT INTO table_sends (key, date, order_id, spot, at, who, status, lines) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT(key) DO NOTHING").bind(key, r.date, onto?.id || "", x.key, now.toISOString(), who, status, JSON.stringify(before)).run();
      if (!claim.meta.changes) refuse("That order is still on its way to Clover. Try again in a few seconds.");
      let placed;
      try {
        placed = await placeLines(env, { menu, lines, units, order: onto?.id || "", title, note: [allergy && `ALLERGY: ${allergy}`, note].filter(Boolean).join(" · "), date: r.date, now, known: new Set(before), tried: had?.at });
      } catch (err) {
        console.error("An order from the pad didn't go to Clover:", err.message);
        await d.prepare("UPDATE table_sends SET status = 'failed' WHERE key = ?1").bind(key).run();
        refuse(`The order didn't go to Clover (${err instanceof CloverError ? err.message : "it couldn't be reached"}). Nothing was lost: try again, or use the Flex.`);
      }
      const id = placed.order.id, went = keptOf(lines, placed.ids), seat = seatAt(x);
      await d.batch([
        d.prepare("UPDATE table_sends SET status = 'sent', order_id = ?2, lines = ?3 WHERE key = ?1").bind(key, id, JSON.stringify(went)),
        d.prepare("INSERT INTO table_checks (order_id, date, spot, at, who) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(order_id) DO UPDATE SET spot = excluded.spot").bind(id, r.date, x.key, now.toISOString(), who),
      ]);
      if (!settings.practice) await alsoKeep(env, r.date, placed.order);
      if (seat?.kind !== "seated" && party) {
        if (seat?.reservation) await reservationAction(env, user, { action: "status", id: seat.reservation, status: "seated" }, refuse, now);
        await saveSeat(x, { kind: "seated", party, name: seat?.name, time: seat?.time, reservation: seat?.reservation });
      }
      const hold = new Set((Array.isArray(a.hold) ? a.hold : []).map(String));
      const cook = went.filter((l) => l.maker === "kitchen" && !hold.has(l.k) && l.ids.length), held = went.some((l) => l.maker === "kitchen" && hold.has(l.k));
      const c = { id, pad: true, tables: x.tables };
      const t = cook.length ? await ticket(c, together(cook.map((l) => ({ name: l.name, qty: l.ids.length, note: l.cook, ids: l.ids }))), allergy, note) : null;
      await addLog(env, who, `Sent ${title}'s order to Clover${onto ? " (added)" : ""}${t && !t.error ? `: ${t.n} for the kitchen` : ""}${allergy ? ", with an allergy" : ""}${t?.error ? ", but the kitchen's ticket didn't print" : ""}`);
      if (t?.error) return { done: "", warn: `The order is saved, but the kitchen's ticket didn't print (${t.error}). Tap Print on ${title} to send it again.` };
      return `${title}'s order is sent${held ? ". What you're holding prints when you say so" : ""}`;
    }
    case "reprint": {
      const t = r.tickets.find((y) => y.id === Number(a.ticket)) || refuse("That ticket is done.");
      const pad = r.sends.some((y) => y.order_id === t.order_id);
      const sent = await sendToPrinter(env, { settings: pad ? { ...settings, way: "picked" } : settings, check: { id: t.order_id }, title: `${t.name} (again)`, items: t.items, allergy: t.allergy, note: t.note, added: t.added, who, now });
      if (sent.error) refuse(`The ticket didn't print (${sent.error}). Try again, or print it from the register.`);
      // The first one's $0 order is done with: only the newest is followed
      if (t.clover_id && !t.clover_id.startsWith("-")) await deleteOrder(env, t.clover_id).catch(() => {});
      await setTicket(env, t.id, sent);
      return log(`Printed ${t.name}'s ticket again`);
    }
    default:
      return refuse("Unknown change.");
  }
}
