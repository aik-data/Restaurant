/*
 * The printed menu's layout (src/lib/print-plan.js): which sections go in
 * which column, front and back, and the type size on each side.
 * Run with: npm run test:unit
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { planColumns, SECTION_GAP, PAGE_SPREAD } from "../../src/lib/print-plan.js";

// Section heights measured at 15px on the real printed menu (December 2026), scaled with the type
const AT15 = { appetizers: 697, salads: 487, entrees: 984, pasta: 1004, sides: 378, desserts: 241, drinks: 886, catering: 140 };
const ITEMS = { appetizers: 10, salads: 6, entrees: 12, pasta: 12, sides: 6, desserts: 4, drinks: 18 };
const BLOCKS = Object.keys(ITEMS).map((id) => ({ id, items: ITEMS[id] }));
const samples = (heights, avail) => Array.from({ length: 41 }, (_, i) => 10 + i * 0.25).map((fs) => ({ fs, avail: avail.map((a) => Math.round(a - (fs - 15) * 16)), h: Object.fromEntries(Object.entries(heights).map(([k, v]) => [k, Math.round((v * fs) / 15)])) }));
const heightOf = (ids, s) => ids.reduce((t, id) => t + s.h[id], 0) + SECTION_GAP * s.fs * Math.max(0, ids.length - 1);

test("print plan: the full menu front and back, every section once, in columns that fit", () => {
  const S = samples(AT15, [1306, 1285]);
  const plan = planColumns({ blocks: BLOCKS, pages: 2, samples: S, last: "drinks", extra: "catering" });
  assert.equal(plan.cols.length, 4);
  assert.equal(plan.at.length, 2);
  // Every section exactly once; the appetizers start the front, the drinks end the back
  assert.deepEqual(plan.cols.flat().filter((id) => id !== "catering").sort(), Object.keys(ITEMS).sort());
  assert.equal(plan.cols[0][0], "appetizers");
  assert.equal(plan.cols[3].filter((id) => id !== "catering").at(-1), "drinks");
  assert.ok(plan.cols.every((c) => c.some((id) => id !== "catering")), "no column without a section");
  // In menu order down each column
  const order = Object.keys(ITEMS);
  for (const c of plan.cols) {
    const ids = c.filter((id) => id !== "catering").map((id) => order.indexOf(id));
    assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
  }
  // Both columns of each side fit at its type size, and the sides' sizes are close
  plan.at.forEach((k, p) => {
    const s = S[k];
    assert.ok(heightOf(plan.cols[2 * p], s) <= s.avail[p] && heightOf(plan.cols[2 * p + 1], s) <= s.avail[p], `side ${p + 1} fits`);
  });
  const [f, b] = plan.at.map((k) => S[k].fs);
  assert.ok(Math.max(f, b) <= Math.min(f, b) * PAGE_SPREAD + 1e-9);
  // Bigger type than all of it on one side would allow (about 9.5px)
  assert.ok(Math.min(f, b) >= 14, `type ${f}px / ${b}px`);
});

test("print plan: the catering note only when a column would end short", () => {
  // Four sections that fill four columns evenly: no note
  const even = { a: 1200, b: 1200, c: 1180, d: 1180, catering: 140 };
  const blocks = ["a", "b", "c", "d"].map((id) => ({ id, items: 10 }));
  const plan = planColumns({ blocks, pages: 2, samples: samples(even, [1306, 1285]), last: null, extra: "catering" });
  assert.deepEqual(plan.cols, [["a"], ["b"], ["c"], ["d"]]);
  // One short section: the note goes at the foot of its column
  const short = { ...even, b: 700 };
  const plan2 = planColumns({ blocks, pages: 2, samples: samples(short, [1306, 1285]), last: null, extra: "catering" });
  assert.deepEqual(plan2.cols, [["a"], ["b", "catering"], ["c"], ["d"]]);
});

test("print plan: the limited menu on one side, two columns", () => {
  const heights = { appetizers: 300, entrees: 700, pasta: 650, desserts: 150, catering: 140 };
  const blocks = Object.keys(heights).filter((id) => id !== "catering").map((id) => ({ id, items: 4 }));
  const S = samples(heights, [1100]);
  const plan = planColumns({ blocks, pages: 1, samples: S, last: null, extra: "catering" });
  assert.equal(plan.cols.length, 2);
  assert.equal(plan.cols[0][0], "appetizers");
  assert.deepEqual(plan.cols.flat().filter((id) => id !== "catering").sort(), ["appetizers", "desserts", "entrees", "pasta"]);
  const s = S[plan.at[0]];
  assert.ok(plan.cols.every((c) => heightOf(c, s) <= s.avail[0]));
  // Nothing to place: empty columns, no crash
  assert.deepEqual(planColumns({ blocks: [], pages: 1, samples: S }).cols, [[], []]);
});
