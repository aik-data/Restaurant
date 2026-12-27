/*
 * The dining room's rules (src/lib/floor.js): the layout and changing it, which table a check's name
 * says, pushing tables together, how a table is doing, and where everything and everyone is drawn.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as F from "../../src/lib/floor.js";

const byId = (id, floor = F.DEFAULT_FLOOR) => floor.find((t) => t.id === id);
const NOW = Date.parse("2026-12-02T03:00:00Z"), ago = (min) => new Date(NOW - min * 60e3).toISOString();
const line = (kind, n, printed = 0) => ({ name: "x", kind, ids: Array.from({ length: n }, (_, i) => `${kind}${i}`), printed });

test("the usual layout is the one the owners drew: 11 tables, booths down both walls, four tables between", () => {
  assert.equal(F.DEFAULT_FLOOR.length, 11);
  const down = (x) => F.DEFAULT_FLOOR.filter((t) => t.x === x).sort((a, b) => a.y - b.y).map((t) => t.id);
  assert.deepEqual(down(114), ["4", "5", "6", "7"]);
  assert.deepEqual(down(520), ["8", "9", "10", "11"]);
  assert.deepEqual(down(886), ["3", "2", "1"]);
  assert.deepEqual(F.DEFAULT_FLOOR.filter((t) => t.shape === "horseshoe").map((t) => t.id).sort(), ["1", "5", "7"]);
  assert.deepEqual(F.cleanFloor(F.DEFAULT_FLOOR), F.DEFAULT_FLOOR);
  assert.deepEqual(F.overlaps(F.DEFAULT_FLOOR), []);
});

test("the booths touch: each one starts exactly where the last one ends", () => {
  for (const wall of [["4", "5", "6", "7"], ["3", "2", "1"]]) for (let i = 1; i < wall.length; i++) {
    const a = byId(wall[i - 1]), b = byId(wall[i]);
    assert.equal(b.y - a.y, (F.SHAPES[a.shape].h + F.SHAPES[b.shape].h) / 2, `${a.id} and ${b.id}`);
  }
});

test("a layout from the app is checked", () => {
  const t = { id: " a1 ", shape: "table", x: -50, y: 5000, turn: 45, seats: 99 };
  assert.deepEqual(F.cleanFloor([t]), [{ id: "A1", shape: "table", x: 40, y: 900, turn: 0, seats: 4 }]);
  for (const bad of [null, [], "x", [{ ...t, id: "" }], [{ ...t, id: "TOOLONG" }], [{ ...t, shape: "sofa" }], [t, { ...t, id: "A1" }], Array.from({ length: 31 }, (_, i) => ({ ...t, id: String(i) }))]) assert.equal(F.cleanFloor(bad), null);
});

test("a dragged booth comes to rest on its wall, right up to the next one; a table lines up with the others", () => {
  const f = F.DEFAULT_FLOOR.filter((t) => t.id !== "5");
  assert.deepEqual(F.snap(f, byId("5"), 131, 340), { x: 114, y: 350 }, "against booth 4 with no gap");
  assert.deepEqual(F.snap(f, byId("5"), 400, 350), { x: 400, y: 350 }, "off the wall: only level with the gap");
  assert.deepEqual(F.snap(F.DEFAULT_FLOOR, byId("9"), 533, 470), { x: 520, y: 470 });
  assert.deepEqual(F.snap(F.DEFAULT_FLOOR, byId("9"), -80, 2000), { x: 40, y: 900 }, "never out of the room");
  assert.deepEqual(F.overlaps(F.DEFAULT_FLOOR.map((t) => (t.id === "5" ? { ...t, y: 200 } : t))), [["4", "5"]]);
});

test("the table a check's name says", () => {
  const ids = F.DEFAULT_FLOOR.map((t) => t.id), at = (s, bare) => F.tablesInName(s, ids, bare);
  for (const s of ["4", "Table 4", "table4", "T4", "tbl. 4", "#4", " 04 "]) assert.deepEqual(at(s), ["4"], s);
  for (const s of ["8+9", "Tables 8 & 9", "8 and 9", "T8/9", "8, 9"]) assert.deepEqual(at(s), ["8", "9"], s);
  for (const s of ["", "Smith", "Smith 4", "4 guests", "12", "Table 40", null]) assert.deepEqual(at(s), [], String(s));
  assert.deepEqual(at("4", false), []);
  assert.deepEqual(at("Table 4", false), ["4"]);
});

test("only square tables next to each other are pushed together", () => {
  const f = F.DEFAULT_FLOOR;
  assert.ok(F.canJoin(f, ["8", "9"]) && F.canJoin(f, ["9", "8", "10"]) && F.canJoin(f, ["8", "9", "10", "11"]));
  for (const no of [["8"], ["8", "10"], ["4", "5"], ["8", "4"], ["8", "99"]]) assert.ok(!F.canJoin(f, no), no.join());
  assert.deepEqual(F.joinable(f, ["9"]), ["8", "10"]);
  const spots = F.spotsOf(f, [["9", "8"]]), both = spots.find((s) => s.tables.length > 1);
  assert.equal(spots.length, 10);
  assert.deepEqual([both.key, both.seats], ["8+9", 8]);
  assert.deepEqual(F.spotsOf(f, [["8", "9"], ["9", "10"]]).find((s) => s.tables.length > 1).tables, ["8", "9", "10"], "one that overlaps another grows it");
  assert.deepEqual(F.spotsOf(f, [["8", "gone"]]).length, 11);
});

test("how a table is doing, the most pressing first: nobody marks food ready or served", () => {
  const seat = { kind: "seated", at: ago(30) }, check = { at: ago(5), paid: false, lines: [line("food", 2), line("drink", 2)] }, done = { ...check, lines: [line("food", 2, 2)] };
  const paid = { at: ago(1), free: ago(-9) };
  assert.equal(F.spotState({}), "free");
  assert.equal(F.spotState({ seat: { kind: "held", at: ago(1) } }), "held");
  assert.equal(F.spotState({ seat }), "seated");
  assert.equal(F.spotState({ seat, checks: [check] }), "print");
  assert.equal(F.spotState({ seat, checks: [done] }), "sent");
  assert.equal(F.spotState({ seat, checks: [done, check] }), "print");
  assert.equal(F.spotState({ checks: [{ ...check, register: true }] }), "sent", "the register prints its own");
  assert.equal(F.spotState({ seat, paid }), "paid");
  assert.equal(F.spotState({ seat, checks: [done], paid }), "sent", "they ordered something else");
  const drinks = { ...check, lines: [line("drink", 2)], next: true };
  assert.equal(F.spotState({ seat, checks: [drinks] }), "next", "drinks in, entrées to come");
  assert.equal(F.spotState({ seat, checks: [{ ...check, next: true }] }), "print", "their appetizer goes to the kitchen first");
  assert.equal(F.toPrint(check), 2, "drinks wait on nobody");
  assert.equal(F.toPrint({ ...check, register: true }), 0);
  assert.deepEqual(["print", "sent", "paid"].map((s) => F.spotWords(s, {})), ["Print", "Ordered", "Paid"]);
  assert.equal(F.spotWords("held", { seat: { label: "Lopez 7:00" } }), "Lopez 7:00");
});

test("what needs doing, the most pressing first, and who's coming in", () => {
  const check = (id, more = {}) => ({ id, at: ago(5), paid: false, lines: [line("food", 2)], ...more }), t = (key, state, more = {}) => ({ key, tables: [key], state, checks: [], seat: null, paid: null, ...more });
  const tables = [
    t("1", "paid", { paid: { at: ago(2) } }), t("2", "seated", { seat: { kind: "seated", at: ago(3) } }), t("3", "held", { seat: { kind: "held", time: "19:15" } }), t("7", "held", { seat: { kind: "held", time: "20:30" } }),
    t("4", "print", { checks: [check("B"), check("A", { at: ago(9) }), check("P", { lines: [line("food", 1, 1)] })] }), t("5", "next", { checks: [check("C", { lines: [line("drink", 1)], next: true })] }), t("6", "sent", { checks: [check("D")] }), t("8", "free"),
  ];
  const orders = [{ id: 1, status: "new", pickup_time: "19:20", name: "Maria" }, { id: 2, status: "new", pickup_time: "20:30", name: "Sam" }, { id: 3, status: "ready", pickup_time: "20:45", name: "Lee" }, { id: 4, status: "picked_up", pickup_time: "19:00", name: "Gone" }];
  const list = F.needsDoing({ tables, tickets: [{ id: 9, at: ago(1), printed: "stuck" }, { id: 8, at: ago(1), printed: "printed" }], orders, minutes: 19 * 60 + 5 });
  assert.deepEqual(list.map((x) => [x.kind, x.check?.id ?? x.table?.key ?? x.order?.name ?? x.ticket.id]), [["stuck", 9], ["print", "A"], ["print", "B"], ["next", "C"], ["order", "2"], ["seat", "3"], ["online", "Maria"], ["online", "Lee"], ["paid", "1"]]);
  assert.equal(new Set(list.map((x) => x.key)).size, list.length);
  const s = { bookings: [{ id: 1, name: "Rivera", party: 2, time: "20:15", spot: "" }, { id: 2, name: "Cruz", party: 1, time: "19:30", spot: "8+9" }], seats: [{ kind: "held", spot: "3", tables: ["3"], reservation: null, name: "Lopez", party: 4, time: "19:15" }, { kind: "held", spot: "8+9", tables: ["8", "9"], reservation: 2, name: "Cruz", party: 1, time: "19:30" }] };
  assert.deepEqual(F.comingIn({ s, orders, minutes: 19 * 60 + 5 }).map((x) => [x.time, x.name, x.what, x.where]), [["19:15", "Lopez", "4 guests", "Table 3"], ["19:30", "Cruz", "1 guest", "Tables 8 + 9"], ["20:15", "Rivera", "2 guests", "No table yet"], ["20:30", "Sam", "online order", "Pickup"]]);
});

test("how long guests have been seated, in words", () => {
  assert.deepEqual([0.5, 1, 12, 60, 65].map((m) => F.howLong(ago(m), NOW)), ["just now", "1 min", "12 min", "1 hr", "1 hr 5 min"]);
  assert.equal(F.howLong(ago(-3), NOW), "just now", "a clock that's off");
});

test("names for tables", () => {
  assert.equal(F.tableName(["4"]), "Table 4");
  assert.equal(F.tableName(["8", "9"]), "Tables 8 + 9");
  assert.equal(F.tableName(["togo"]), "To go");
  assert.deepEqual(F.tablesFrom(F.tablesKey(["8", "9"])), ["8", "9"]);
});

for (const tall of [false, true]) {
  const view = F.roomView(tall), name = tall ? "phone" : "tablet";
  const draw = (groups, party, floor = F.DEFAULT_FLOOR) => F.furniture(floor, F.spotsOf(floor, groups), view, party);
  const inside = (p, f) => { const u = Math.abs(p.x - f.top.x), v = Math.abs(p.y - f.top.y); return f.top.round ? Math.hypot(u, v) <= f.top.w / 2 : u <= f.top.w / 2 && v <= f.top.h / 2; };

  test(`${name}: everyone has a seat of their own off the table, and a place for their plate on it, for 1 to 12`, () => {
    for (let n = 1; n <= 12; n++) for (const f of draw([], () => n)) {
      const most = f.shape === "horseshoe" ? 8 : f.shape === "booth" ? 6 : 6;
      assert.equal(f.guests.length, n, `${f.key} for ${n}`);
      for (const g of f.guests) assert.ok(!inside(g, f) && inside(g.place, f), `${f.key} for ${n}`);
      if (n <= most) f.guests.forEach((a, i) => f.guests.slice(i + 1).forEach((b) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 22, `${f.key} for ${n}: ${Math.hypot(a.x - b.x, a.y - b.y)}`)));
    }
  });
  test(`${name}: tables pushed together touch, with a chair for each guest, and nothing is drawn outside the room`, () => {
    for (const n of [0, 5, 6, 8]) {
      const f = draw([["10", "11"]], (k) => (k === "10+11" ? n : 0)).find((x) => x.key === "10+11");
      assert.equal(Math.abs(f.tops[0].y - f.tops[1].y), F.TOP);
      assert.ok(f.chairs.length >= (n || 8));
      assert.equal(new Set(f.chairs.map((c) => c.key)).size, f.chairs.length);
      for (const g of f.guests) assert.ok(f.chairs.some((c) => c.x === g.x && c.y === g.y && c.face === g.face));
    }
    for (const f of draw([], () => 4)) assert.ok(f.x - f.w / 2 >= 0 && f.x + f.w / 2 <= view.w && f.y - f.h / 2 >= 50 && f.y + f.h / 2 <= view.h, f.key);
  });
  test(`${name}: no table is on top of another, and the aisles are clear`, () => {
    const all = draw([], () => 0);
    all.forEach((a, i) => all.slice(i + 1).forEach((b) => assert.ok(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 - 1 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2 - 1, `${a.key} ${b.key}`)));
    for (const x of view.aisles) for (const f of all) assert.ok(Math.abs(f.x - x) >= f.w / 2 + 15, `${f.key} is in the way at ${x}`);
  });
  test(`${name}: guests walk by the aisles, from the door to the right place`, () => {
    for (const f of draw([], () => 4)) {
      for (const g of f.guests) {
        const way = F.route(F.walkIn(g, f, view)), end = way.at(way.length), start = way.at(0);
        assert.deepEqual([start.x, start.y], [view.at(F.DOOR.x, F.DOOR.y).x, F.DOOR.y]);
        assert.ok(Math.hypot(end.x - g.x, end.y - g.y) < 1);
      }
    }
    const [a, b] = ["4", "2"].map((k) => draw([], () => 2).find((f) => f.key === k)), way = F.walkOver(a.guests[0], a, b.guests[0], b, view);
    assert.ok(way.some((p) => p.x === view.aisles[0]) && way.some((p) => p.x === view.aisles[1]));
  });
}

test("a walk's corners are rounded and it goes at an even pace, facing where it's headed", () => {
  const r = F.route([{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 }]);
  assert.ok(r.length > 150 && r.length < 200);
  assert.equal(Math.round(r.at(10).face), 180, "down the screen");
  assert.equal(Math.round(r.at(r.length - 5).face), 90, "to the right");
  for (let d = 0; d < r.length - 5; d += 5) { const a = r.at(d), b = r.at(d + 5); assert.ok(Math.hypot(a.x - b.x, a.y - b.y) <= 5.01); }
  assert.equal(F.route([{ x: 5, y: 5 }, { x: 5, y: 5 }]).length, 0);
  assert.equal(F.route([{ x: 5, y: 5 }]).at(3).x, 5);
});
