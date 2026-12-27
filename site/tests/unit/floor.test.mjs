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

test("how a table is doing, the most pressing first", () => {
  const seat = { kind: "seated", at: ago(30) }, check = { at: ago(5), paid: false, lines: [line("food", 2), line("drink", 2)] }, done = { ...check, lines: [line("food", 2, 2)] };
  const t = (status, min) => ({ status, at: ago(min), status_at: ago(min) });
  const is = (spot, wait) => { const s = F.spotState(spot, NOW, wait); return [s.state, s.minutes]; };
  assert.deepEqual(is({}), ["free", 0]);
  assert.deepEqual(is({ seat: { kind: "held", at: ago(1) } }), ["held", 0]);
  assert.deepEqual(is({ seat }), ["seated", 30]);
  assert.deepEqual(is({ seat, checks: [check] }), ["print", 5]);
  assert.deepEqual(is({ seat, checks: [done], tickets: [t("new", 12)] }), ["cooking", 12]);
  assert.deepEqual(is({ seat, checks: [done], tickets: [t("new", 12)] }, 10), ["late", 12]);
  assert.deepEqual(is({ seat, checks: [check], tickets: [t("new", 25)] }), ["late", 25], "late food comes before a second order");
  assert.deepEqual(is({ checks: [check], tickets: [t("new", 25), t("ready", 2)] }), ["ready", 2]);
  assert.deepEqual(is({ checks: [done], tickets: [t("served", 4)] }), ["served", 4]);
  assert.deepEqual(is({ checks: [{ ...check, paid: true }] }), ["free", 0]);
  assert.equal(F.toPrint(check), 2, "drinks wait on nobody");
  assert.equal(F.toPrint({ ...check, register: true }), 0);
  assert.equal(F.spotWords({ state: "late", minutes: 25 }, {}), "25 min");
  assert.equal(F.spotWords({ state: "held" }, { seat: { label: "Lopez 7:00" } }), "Lopez 7:00");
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
  test(`${name}: guests and the server walk by the aisles, from the door and the kitchen to the right place`, () => {
    for (const f of draw([], () => 4)) {
      for (const g of f.guests) {
        const way = F.route(F.walkIn(g, f, view)), end = way.at(way.length), start = way.at(0);
        assert.deepEqual([start.x, start.y], [view.at(F.DOOR.x, F.DOOR.y).x, F.DOOR.y]);
        assert.ok(Math.hypot(end.x - g.x, end.y - g.y) < 1);
      }
      const go = F.serving(f, view), to = go.carry.at(-1);
      assert.ok(Math.abs(to.x - f.x) >= f.w / 2 - 1 && Math.abs(to.x - f.x) <= f.w / 2 + 30 && Math.abs(to.y - f.y) < 20, `the server stops beside ${f.key}`);
      assert.deepEqual(go.fetch.at(-1), go.carry[0]);
      assert.deepEqual(go.carry.at(-1), go.back[0]);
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

test("the kitchen's line: tables by when their food is due, online orders by their pickup time", () => {
  const list = F.kitchenLine([{ id: 1, status: "new", at: "b" }, { id: 2, status: "ready", at: "a" }, { id: 3, status: "new", at: "a" }], [{ id: 9, status: "new", pickup_time: "18:10" }, { id: 8, status: "ready", pickup_time: "17:00" }],
    { wait: 20, clock: (at) => (at === "a" ? 1060 : 1080), toMinutes: (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) });
  assert.deepEqual(list.map((x) => x.key), ["t3", "o9", "t1"]);
});
