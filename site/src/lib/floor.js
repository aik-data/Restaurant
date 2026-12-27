/*
 * The dining room, for the kitchen app's table map (components/kitchen/floor) and the order system
 * (worker/src/tables.js): where every table is, which table a Clover check belongs to, what's on it
 * in words the kitchen reads, and how a table is doing. Plain functions, tested on their own
 * (tests/unit/floor.test.mjs).
 *
 * The room is ROOM.w by ROOM.h, seen from above with the front door at the top, as the owners drew
 * it: booths down both walls (two of them horseshoes on the left, one on the right by the kitchen),
 * four tables down the middle, the kitchen in the corner at the bottom right.
 */
import { toMinutes } from "./pickup.js";
import { minutesText } from "./reservations.js";

export const ROOM = { w: 1000, h: 940 };

/**
 * What a table can be, and how much room it takes. booth: two red benches with the table between;
 * horseshoe: a round table inside a curved booth; table: a square one with chairs, the only kind
 * that can be pushed together with the next one.
 */
export const SHAPES = {
  booth: { label: "Booth", w: 200, h: 195, seats: 4 },
  horseshoe: { label: "Round booth", w: 200, h: 195, seats: 6 },
  table: { label: "Table", w: 200, h: 136, seats: 4 },
};
export const MAX_SEATS = 12, MAX_TABLES = 30, MAX_JOIN = 4;

/**
 * turn: which way it faces (0: its wall is on the left; 180: on the right). The booths run down each wall
 * back to back, each one starting where the last one ends (a booth is 195 deep).
 */
export const DEFAULT_FLOOR = [
  { id: "4", shape: "booth", x: 114, y: 155, turn: 0, seats: 4 },
  { id: "5", shape: "horseshoe", x: 114, y: 350, turn: 0, seats: 6 },
  { id: "6", shape: "booth", x: 114, y: 545, turn: 0, seats: 4 },
  { id: "7", shape: "horseshoe", x: 114, y: 740, turn: 0, seats: 6 },
  { id: "8", shape: "table", x: 520, y: 225, turn: 0, seats: 4 },
  { id: "9", shape: "table", x: 520, y: 400, turn: 0, seats: 4 },
  { id: "10", shape: "table", x: 520, y: 575, turn: 0, seats: 4 },
  { id: "11", shape: "table", x: 520, y: 750, turn: 0, seats: 4 },
  { id: "3", shape: "booth", x: 886, y: 155, turn: 180, seats: 4 },
  { id: "2", shape: "booth", x: 886, y: 350, turn: 180, seats: 4 },
  { id: "1", shape: "horseshoe", x: 886, y: 545, turn: 180, seats: 6 },
];

const TURNS = [0, 90, 180, 270];
/** "Table 4 still has", "Tables 8 + 9 still have" */
export const has = (tables) => (tables.length > 1 ? "have" : "has");
const inside = (v, max) => Math.min(max - 40, Math.max(40, Math.round(Number(v) || 0)));

/** A layout from the app or the settings, checked: null when it can't be used */
export function cleanFloor(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_TABLES) return null;
  const out = [], ids = new Set();
  for (const t of raw) {
    const id = String(t?.id ?? "").trim().toUpperCase();
    if (!/^[A-Z0-9]{1,4}$/.test(id) || ids.has(id) || !SHAPES[t.shape]) return null;
    ids.add(id);
    const seats = Math.round(Number(t.seats));
    out.push({ id, shape: t.shape, x: inside(t.x, ROOM.w), y: inside(t.y, ROOM.h), turn: TURNS.includes(Number(t.turn)) ? Number(t.turn) : 0, seats: seats >= 1 && seats <= MAX_SEATS ? seats : SHAPES[t.shape].seats });
  }
  return out;
}

/* ---------- arranging it ---------- */

const footprint = (t) => { const z = SHAPES[t.shape], side = t.turn % 180 === 90; return { w: side ? z.h : z.w, h: side ? z.w : z.h }; };
/**
 * Where a table being dragged to x, y comes to rest: a booth against the wall behind it and right up
 * to the next booth, with no gap; a middle table in line with the others. Otherwise where it's put.
 */
export function snap(floor, table, x, y, pull = 26) {
  const me = footprint(table), booth = table.shape !== "table", others = floor.filter((t) => t.id !== table.id && (t.shape !== "table") === booth);
  const wall = 14, xs = [], ys = [];
  if (booth) {
    if (table.turn === 0) xs.push(wall + 100);
    if (table.turn === 180) xs.push(ROOM.w - wall - 100);
    if (table.turn === 90) ys.push(56 + 100);
  }
  for (const o of others) {
    const it = footprint(o), beside = Math.abs(o.x - x) < (me.w + it.w) / 2 + pull, level = Math.abs(o.y - y) < (me.h + it.h) / 2 + pull;
    if (beside) xs.push(o.x);
    if (level) ys.push(o.y);
    if (booth && beside) ys.push(o.y - (me.h + it.h) / 2, o.y + (me.h + it.h) / 2);
    if (booth && level) xs.push(o.x - (me.w + it.w) / 2, o.x + (me.w + it.w) / 2);
  }
  const to = (v, list) => { const best = list.sort((a, b) => Math.abs(a - v) - Math.abs(b - v))[0]; return best !== undefined && Math.abs(best - v) <= pull ? best : v; };
  return { x: inside(to(x, xs), ROOM.w), y: inside(to(y, ys), ROOM.h) };
}
/** The tables standing on top of each other, by number: [["4", "5"]] */
export function overlaps(floor) {
  const out = [];
  floor.forEach((a, i) => floor.slice(i + 1).forEach((b) => {
    const p = footprint(a), q = footprint(b);
    if (Math.abs(a.x - b.x) < (p.w + q.w) / 2 - 12 && Math.abs(a.y - b.y) < (p.h + q.h) / 2 - 12) out.push([a.id, b.id]);
  }));
  return out;
}

/* ---------- which table ---------- */

/** Tables as they're kept and shown: ["8", "9"] <-> "8+9" */
export const tablesKey = (tables) => tables.join("+");
export const tablesFrom = (key) => String(key || "").split("+").filter(Boolean);
/** "Table 4", "Tables 8 + 9" or "To go" */
export const tableName = (tables) => (!tables.length ? "" : tables[0] === "togo" ? "To go" : `Table${tables.length > 1 ? "s" : ""} ${tables.join(" + ")}`);

/**
 * The tables a check's name in Clover says: "Table 4", "T4", "tbl 8 & 9", "8+9", or just "4" (bare:
 * whether a number by itself is a table; off for a restaurant whose Clover numbers its orders).
 * Only tables that exist; anything else in the name ("Smith 4") isn't a table. [] for none.
 */
export function tablesInName(text, ids, bare = true) {
  const m = /^\s*(tables?|tbls?|t|#)?[\s.#:-]*([a-z]?\d{1,3}(?:\s*(?:\+|&|,|\/|-|and)\s*[a-z]?\d{1,3})*)\s*$/i.exec(String(text || ""));
  if (!m || (!m[1] && !bare)) return [];
  const known = new Set(ids);
  const found = m[2].split(/\+|&|,|\/|-|and/i).map((x) => x.trim().toUpperCase().replace(/^0+(?=\d)/, ""));
  return found.every((x) => known.has(x)) ? [...new Set(found)].slice(0, MAX_JOIN) : [];
}

/** Can these tables be pushed together? Square ones only, each beside the next (nothing in between) */
export function canJoin(floor, ids) {
  const list = ids.map((id) => floor.find((t) => t.id === id));
  if (list.length < 2 || list.length > MAX_JOIN || list.some((t) => !t || t.shape !== "table")) return false;
  const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= 240;
  const seen = new Set([list[0]]);
  for (let grew = true; grew;) {
    grew = false;
    for (const t of list) if (!seen.has(t) && [...seen].some((s) => near(s, t))) { seen.add(t); grew = true; }
  }
  return seen.size === list.length;
}
/** The tables next to this one that could be pushed up to it */
export const joinable = (floor, tables) => floor.filter((t) => !tables.includes(t.id) && tables.length < MAX_JOIN && canJoin(floor, [...tables, t.id])).map((t) => t.id);

/**
 * The room as it's set up now: each table on its own, or a few pushed together as one. groups are
 * lists of table ids (from the owners' taps, or a check named "8+9"). One that overlaps another
 * grows it. Returns [{ key, tables, seats, x, y }] in the room's order.
 */
export function spotsOf(floor, groups = []) {
  const merged = [];
  for (const g of groups) {
    const ids = g.filter((id) => floor.some((t) => t.id === id));
    if (ids.length < 2) continue;
    const touching = merged.filter((m) => m.some((id) => ids.includes(id)));
    const all = [...new Set([...touching.flat(), ...ids])];
    for (const t of touching) merged.splice(merged.indexOf(t), 1);
    merged.push(all);
  }
  const out = [], used = new Set();
  for (const t of floor) {
    if (used.has(t.id)) continue;
    const g = merged.find((m) => m.includes(t.id)) || [t.id];
    const list = floor.filter((f) => g.includes(f.id));
    list.forEach((f) => used.add(f.id));
    const mean = (k) => Math.round(list.reduce((n, f) => n + f[k], 0) / list.length);
    out.push({ key: tablesKey(list.map((f) => f.id)), tables: list.map((f) => f.id), seats: list.reduce((n, f) => n + f.seats, 0), x: mean("x"), y: mean("y") });
  }
  return out;
}

/* ---------- how a table is doing ---------- */

/** What each state is called on the map and what it means (the key under the map) */
export const STATES = {
  free: { word: "Free" }, held: { word: "Reserved" }, seated: { word: "Seated" }, print: { word: "Print" }, next: { word: "Entrées next" }, sent: { word: "Ordered" }, paid: { word: "Paid" },
};
export const minutesSince = (iso, now) => Math.max(0, Math.floor((now - Date.parse(iso)) / 60e3));
/** How long ago, in words: "just now", "12 min", "1 hr 5 min" */
export const howLong = (iso, now) => minutesText(minutesSince(iso, now)) || "just now";

/**
 * Food on the check that hasn't gone to the kitchen (drinks and add-ons by themselves don't wait on
 * anyone; neither does a check rung up on the register, which prints its own)
 */
export const toPrint = (check) => (check.paid || check.register ? 0 : check.lines.filter((l) => l.kind === "food").reduce((n, l) => n + l.ids.length - l.printed, 0));

/**
 * How a table is doing, the most pressing first: an order to print, drinks or appetizers in but no entrées yet, one that's all in, paid, seated, reserved or free.
 * Nobody says when food is ready or served, so the room doesn't either.
 * @param {{ seat?: any, checks?: any[], paid?: any }} spot
 */
export function spotState({ seat, checks = [], paid }) {
  if (checks.some((c) => toPrint(c) > 0)) return "print";
  if (checks.some((c) => !c.paid)) return checks.some((c) => c.next) ? "next" : "sent";
  return paid ? "paid" : seat?.kind === "seated" ? "seated" : seat?.kind === "held" ? "held" : "free";
}

/** The words under a table's number: short enough for a phone */
/** What to do next, the most pressing first: a ticket that didn't come out, then an order to print, entrées to take, new guests' order, a reservation that's due, online orders, and tables that paid */
const FIRST = ["stuck", "print", "next", "order", "seat", "online", "paid"], SOON_MIN = 30, DUE_MIN = 15;
const online = (orders) => orders.filter((o) => o.status === "new" || o.status === "ready");
const isSoon = (o, minutes) => o.status === "ready" || toMinutes(o.pickup_time) - minutes <= SOON_MIN;
/**
 * @param {{ tables: any[], tickets: any[], orders: any[], minutes: number }} now minutes: the time in Tehachapi, since midnight
 * @returns {{ key: string, kind: string, at: string, table?: any, check?: any, ticket?: any, order?: any }[]}
 */
export function needsDoing({ tables, tickets, orders, minutes }) {
  const out = tickets.filter((t) => t.printed === "stuck").map((ticket) => ({ key: `ticket${ticket.id}`, kind: "stuck", at: ticket.at, ticket }));
  for (const table of tables) {
    const open = table.checks.filter((c) => !c.paid).sort((a, b) => a.at.localeCompare(b.at)), add = (kind, at, more = {}) => out.push({ key: `${kind}${table.key}${more.check?.id ?? ""}`, kind, at, table, ...more });
    if (table.state === "print") for (const check of open) { if (toPrint(check) > 0) add("print", check.at, { check }); }
    else if (table.state === "next") add("next", open[0].at, { check: open[0] });
    else if (table.state === "seated") add("order", table.seat.at);
    else if (table.state === "held" && table.seat.time && toMinutes(table.seat.time) - minutes <= DUE_MIN) add("seat", table.seat.time);
    else if (table.state === "paid") add("paid", table.paid.at);
  }
  for (const order of online(orders)) if (isSoon(order, minutes)) out.push({ key: `online${order.id}`, kind: "online", at: order.pickup_time, order });
  return out.sort((a, b) => FIRST.indexOf(a.kind) - FIRST.indexOf(b.kind) || a.at.localeCompare(b.at));
}
/** Who's on the way tonight, by time: reservations (with the table held for them) and online orders for later */
export function comingIn({ s, orders, minutes }) {
  const guests = (n) => `${n} ${n === 1 ? "guest" : "guests"}`;
  return [
    ...s.bookings.map((b) => ({ key: `b${b.id}`, time: b.time, name: b.name, what: guests(b.party), where: b.spot ? tableName(tablesFrom(b.spot)) : "No table yet" })),
    ...s.seats.filter((x) => x.kind === "held" && !x.reservation && x.time).map((x) => ({ key: `s${x.spot}`, time: x.time, name: x.name, what: guests(x.party), where: tableName(x.tables) })),
    ...online(orders).filter((o) => !isSoon(o, minutes)).map((o) => ({ key: `o${o.id}`, time: o.pickup_time, name: o.name, what: "online order", where: o.delivery ? "Delivery" : "Pickup" })),
  ].sort((a, b) => a.time.localeCompare(b.time));
}

export const spotWords = (state, spot) => (state === "held" ? spot.seat.label || "Reserved" : STATES[state].word);

/* ---------- drawing it (components/kitchen/floor/stage.ts) ---------- */

/** A 4-top's tabletop, and so how far apart two are once they're pushed together */
export const TOP = 92;
/** How far up the screen a tabletop is drawn from the spot on the floor under it: the room is seen from a little in front */
export const LIFT = 33;
/** Where guests come in, just inside the door */
export const DOOR = { x: 525, y: 40 };

/**
 * The room as it's drawn: as the owners set it up, or for a phone with the aisles closed up, so the
 * tables are bigger. at(x, y) moves a spot in the room to where it's drawn; inKitchen does for the corner by the right wall.
 */
export function roomView(tall) {
  if (!tall) return { tall: false, w: ROOM.w, h: ROOM.h, aisles: [317, 703], at: (x, y) => ({ x, y }), inKitchen: (x, y) => ({ x, y }) };
  const w = 769, side = 216, less = ROOM.w - w, k = (w - side * 2) / (ROOM.w - side * 2);
  const across = (x) => (x <= side ? x : x >= ROOM.w - side ? x - less : side + (x - side) * k);
  return { tall: true, w, h: ROOM.h, aisles: [256, 526], at: (x, y) => ({ x: Math.round(across(x)), y }), inKitchen: (x, y) => ({ x: x - less, y }) };
}

const evenly = (n, step, max) => { const gap = n > 1 ? Math.min(step, max / (n - 1)) : 0; return Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * gap); };
const turned = ({ x, y, face = 0 }, deg) => {
  const a = (deg * Math.PI) / 180, c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a));
  return { x: x * c - y * s, y: x * s + y * c, face: (face + deg) % 360 };
};

/** Where n guests sit in a booth, before it's turned: { x, y, face (degrees; 0 faces up) } */
function boothSeats(shape, n) {
  if (shape === "booth") {
    const top = Math.ceil(n / 2), bench = (k) => evenly(k, 74, 130).map((x) => x - 6);
    return [...bench(top).map((x) => ({ x, y: -62, face: 180 })), ...bench(n - top).map((x) => ({ x, y: 62, face: 0 }))];
  }
  // Along the horseshoe: in from the end of one arm, around the back, out to the other
  const r = 62, arm = 52, whole = arm * 2 + Math.PI * r;
  return Array.from({ length: n }, (_, i) => {
    const d = whole * ((i + 0.5) / n);
    if (d < arm) return { x: arm - d, y: -r, face: 180 };
    if (d > whole - arm) return { x: d - (whole - arm), y: r, face: 0 };
    const a = (d - arm) / r;
    return { x: -r * Math.sin(a), y: -r * Math.cos(a), face: (180 - (a * 180) / Math.PI + 360) % 360 };
  });
}

/** A tabletop's middle from its table's own, and its size: { x, y, w, h, round } (n: how many are pushed together) */
export function tabletop(shape, turn, n = 1) {
  if (shape === "table") return turn % 180 ? { x: 0, y: 0, w: TOP * n, h: 106, round: false } : { x: 0, y: 0, w: 106, h: TOP * n, round: false };
  const at = turned({ x: shape === "booth" ? -5 : 20, y: 0 }, turn), side = turn % 180 === 90;
  if (shape === "horseshoe") return { x: at.x, y: at.y, w: 92, h: 92, round: true };
  return { x: at.x, y: at.y, w: side ? 86 : 162, h: side ? 162 : 86, round: false };
}
/** Where a guest's plate goes: straight ahead of them, just onto the table (top: tabletop, around the table's middle) */
function placeFor(seat, mid, top, inset = 18) {
  const a = (seat.face * Math.PI) / 180, dx = Math.sin(a), dy = -Math.cos(a);
  for (let d = 16; d < 90; d += 2) {
    const x = seat.x + dx * d, y = seat.y + dy * d, u = x - mid.x - top.x, v = y - mid.y - top.y;
    if (top.round ? Math.hypot(u, v) <= top.w / 2 - inset : Math.abs(u) <= top.w / 2 - inset && Math.abs(v) <= top.h / 2 - inset) return { x: Math.round(x), y: Math.round(y) };
  }
  return { x: mid.x + top.x, y: mid.y + top.y };
}

/**
 * The room's furniture where it stands now. For each spot (spotsOf): its tables, those pushed together
 * drawn end to end around their middle; its chairs (tables only); where a party of that size sits, each
 * with the place their plate goes; and its tabletop. party(key): how many guests are there, 0 for none.
 * Everything in the view's own coordinates.
 * @param {any[]} floor @param {any[]} spots @param {any} view @param {(key: string) => number} party
 */
export function furniture(floor, spots, view, party) {
  return spots.map((spot) => {
    const list = spot.tables.map((id) => floor.find((t) => t.id === id)), n = party(spot.key), one = list[0], mid = view.at(spot.x, spot.y);
    const near = (p) => ({ x: Math.round(mid.x + p.x), y: Math.round(mid.y + p.y), face: Math.round(p.face) });
    const laid = (top, seats) => ({ top: { ...top, x: mid.x + top.x, y: mid.y + top.y }, guests: seats.map((g) => ({ ...g, place: placeFor(g, mid, top) })) });
    if (one.shape !== "table") {
      const size = SHAPES[one.shape], side = one.turn % 180 === 90;
      return {
        ...spot, shape: one.shape, x: mid.x, y: mid.y, w: side ? size.h : size.w, h: side ? size.w : size.h,
        tops: [{ id: one.id, ...mid, turn: one.turn }], chairs: [], ...laid(tabletop(one.shape, one.turn), boothSeats(one.shape, n).map((p) => near(turned(p, one.turn)))),
      };
    }
    // Side by side across the room, the row runs that way; otherwise front to back, as the chairs stand
    const spread = (k) => Math.max(...list.map((t) => t[k])) - Math.min(...list.map((t) => t[k]));
    const across = list.length > 1 ? spread("x") > spread("y") : one.turn % 180 === 90;
    const row = [...list].sort((a, b) => (across ? a.x - b.x : a.y - b.y)), long = TOP * row.length, deg = across ? 90 : 0;
    const turn = (p) => near(across ? { x: p.y, y: p.x, face: (p.face + (p.face % 180 ? 90 : 0) + 180) % 360 } : p);
    const count = row.length > 1 && n ? Math.max(n + (n % 2), row.length * 2 + 2) : Math.max(spot.seats, n);
    const seat = (total) => {
      const left = Math.ceil(total / 2);
      const down = (k, x, face) => evenly(k, row.length > 1 ? long / Math.max(k, 1) : 48, long - 40).map((y) => ({ x, y, face }));
      return [...down(left, -80, 90), ...down(total - left, 80, 270)];
    };
    const places = seat(count);
    // Each table keeps its own chairs, so they move with it
    const order = places.map((p, i) => ({ p, i })).sort((a, b) => a.p.y - b.p.y || a.p.x - b.p.x);
    const each = Math.ceil(count / row.length);
    // Guests take the chairs from the middle out
    const taken = new Set([...order].sort((a, b) => Math.abs(a.p.y) - Math.abs(b.p.y) || a.i - b.i).slice(0, n).map((o) => o.i));
    return {
      ...spot, shape: "table", x: mid.x, y: mid.y, w: across ? long + 24 : 200, h: across ? 200 : long + (row.length > 1 ? 24 : 44),
      tops: row.map((t, i) => ({ id: t.id, ...near({ x: across ? (i - (row.length - 1) / 2) * TOP : 0, y: across ? 0 : (i - (row.length - 1) / 2) * TOP, face: 0 }), turn: deg })),
      chairs: order.map((o, i) => ({ key: `${row[Math.min(row.length - 1, Math.floor(i / each))].id}-${i % each}`, ...turn(o.p) })),
      ...laid(tabletop("table", deg, row.length), order.filter((o) => taken.has(o.i)).map((o) => turn(o.p))),
    };
  });
}

/* ---------- walking around it ---------- */

const CROSS = [146, 862]; // where there's room to cross from one aisle to the other: by the door, and by the kitchen
/** The aisle to reach a seat from: the one beside its booth, or on the chair's own side of a middle table */
const aisleOf = (p, table, view) => {
  const [left, right] = view.aisles;
  return table.x < left ? left : table.x > right ? right : p.x < table.x ? left : right;
};
/** The way from the door to a seat, down the aisle beside it: points to walk through */
export function walkIn(seat, table, view) {
  const door = view.at(DOOR.x, DOOR.y), aisle = aisleOf(seat, table, view);
  return [door, { x: door.x, y: CROSS[0] }, { x: aisle, y: CROSS[0] }, { x: aisle, y: seat.y }, { x: seat.x, y: seat.y }];
}
/** From one table to another, by the aisles */
export function walkOver(from, table, seat, to, view) {
  const a = aisleOf(from, table, view), b = aisleOf(seat, to, view), y = (from.y + seat.y) / 2 < view.h / 2 ? CROSS[0] : CROSS[1];
  return [{ x: from.x, y: from.y }, { x: a, y: from.y }, ...(a === b ? [] : [{ x: a, y }, { x: b, y }]), { x: b, y: seat.y }, { x: seat.x, y: seat.y }];
}
/** A walk along points with its corners rounded off: how long it is, and at(d): where that far along, and which way it's heading (degrees; 0 is up) */
export function route(points, round = 34) {
  const p = points.filter((q, i) => !i || Math.hypot(q.x - points[i - 1].x, q.y - points[i - 1].y) > 1), line = [p[0]];
  for (let i = 1; i < p.length - 1; i++) {
    const cut = (to) => { const d = Math.hypot(to.x - p[i].x, to.y - p[i].y), k = Math.min(round, d / 2) / d; return { x: p[i].x + (to.x - p[i].x) * k, y: p[i].y + (to.y - p[i].y) * k }; };
    const a = cut(p[i - 1]), b = cut(p[i + 1]);
    for (let t = 0; t <= 6; t++) { const v = t / 6, u = 1 - v; line.push({ x: u * u * a.x + 2 * u * v * p[i].x + v * v * b.x, y: u * u * a.y + 2 * u * v * p[i].y + v * v * b.y }); }
  }
  if (p.length > 1) line.push(p[p.length - 1]);
  const far = [0];
  for (let i = 1; i < line.length; i++) far.push(far[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y));
  const length = far[far.length - 1];
  const at = (d) => {
    if (line.length < 2) return { x: line[0].x, y: line[0].y, face: 180 };
    let i = 1;
    while (i < line.length - 1 && far[i] < d) i++;
    const a = line[i - 1], b = line[i], k = Math.min(1, Math.max(0, (d - far[i - 1]) / (far[i] - far[i - 1] || 1)));
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, face: ((Math.atan2(b.x - a.x, a.y - b.y) * 180) / Math.PI + 360) % 360 };
  };
  return { length, at };
}
