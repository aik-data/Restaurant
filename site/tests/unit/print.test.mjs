/*
 * What the kitchen app prints (Menu > Print): the print setups (src/lib/print-paper.js), a long section
 * cut over the columns (print-plan.js), the PDF writer (pdf.js), the codes to scan (qr.js), and keeping
 * a setup under a name (worker/src/prints.js).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cardSheet, cleanSetup, CODES, codeAddress, dealCards, flipOf, inches, KINDS, menuSides, PAPERS, sheetOf } from "../../src/lib/print-paper.js";
import { planColumns, SECTION_GAP, splitBlocks } from "../../src/lib/print-plan.js";
import { makePdf, readFont } from "../../src/lib/pdf.js";
import { qrCode } from "../../src/lib/qr.js";
import { keepPrint, savedPrints } from "../../../worker/src/prints.js";

test("print setups: anything unknown goes back to how it starts, and a good one is left alone", () => {
  for (const kind of KINDS) {
    const start = cleanSetup(kind);
    assert.deepEqual(cleanSetup(kind, start), start);
    assert.deepEqual(cleanSetup(kind, { paper: "a4", look: 7, size: 900, pages: 3, skip: "x", card: null, qr: "https://bad.example", title: { a: 1 } }), { ...start, size: 100 });
  }
  assert.equal(cleanSetup("nothing").kind, "menu");
  assert.equal(cleanSetup("menu").paper, "tabloid", "the full menu starts on 11 × 17, front and back");
  assert.equal(cleanSetup("menu").pages, 2);
  assert.equal(cleanSetup("sign", { message: "x".repeat(5000) }).message.length, 600);
});

test("print paper: every size, tall, wide and folded, and how it turns over", () => {
  for (const p of PAPERS) {
    const tall = sheetOf(cleanSetup("menu", { paper: p.value })), wide = sheetOf(cleanSetup("menu", { paper: p.value, wide: true }));
    assert.deepEqual([tall.w, tall.h, wide.w, wide.h], [p.w, p.h, p.h, p.w]);
  }
  assert.equal(flipOf(cleanSetup("menu", { pages: 1 })), "");
  assert.equal(flipOf(cleanSetup("menu", { pages: 2 })), "long");
  const folded = cleanSetup("menu", { fold: true, wide: false, pages: 1 });
  assert.equal(flipOf(folded), "short");
  // 11 × 17 folded: four 8½ × 11 pages, the cover on the right of the outside, read inside first
  const { sides, flow } = menuSides(folded);
  assert.deepEqual(sides.map((s) => s.map((p) => [p.role, p.x, p.w, p.h])), [[["last", 0, 8.5, 11], ["cover", 8.5, 8.5, 11]], [["first", 0, 8.5, 11], ["mid", 8.5, 8.5, 11]]]);
  assert.deepEqual(flow.map((p) => p.role), ["first", "mid", "last"]);
});

test("print cards: the cards fill the whole sheet exactly, and share it out", () => {
  for (const { value: paper } of PAPERS) for (const card of ["quarter", "half", "tent", "full"]) {
    const s = cleanSetup("specials", { paper, card }), sheet = sheetOf(s), { cells } = cardSheet(s), all = cells.flat();
    assert.ok(Math.abs(all.reduce((t, c) => t + c.w * c.h, 0) - sheet.w * sheet.h) < 1e-9, `${paper} ${card}`);
    for (const c of all) assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= sheet.w + 1e-9 && c.y + c.h <= sheet.h + 1e-9);
    if (card === "tent") for (const c of cells) assert.deepEqual(c.map((x) => x.turn), [true, false], "the far side is upside down, so it reads right once it stands");
  }
  assert.deepEqual(dealCards(["a"], 4), [["a", "a", "a", "a"]]);
  assert.deepEqual(dealCards(["a", "b", "c"], 2), [["a", "b"], ["c", "a"]]);
  assert.deepEqual(dealCards([], 4), []);
  assert.deepEqual([4.25, 5.5, 11, 0.5].map(inches), ["4¼", "5½", "11", "½"]);
});

test("print plan: a long section is cut with no dish lost, and three columns a side keep the menu's order", () => {
  const blocks = [["a", 12], ["b", 30], ["c", 3]].map(([id, n]) => ({ id, items: Array.from({ length: n }, (_, i) => id + i) }));
  for (const columns of [2, 4, 6, 9, 16]) {
    const cut = splitBlocks(blocks, columns, () => 2);
    assert.deepEqual(cut.flatMap((b) => b.items), blocks.flatMap((b) => b.items), `${columns} columns`);
    assert.equal(new Set(cut.map((b) => b.id)).size, cut.length, "each part has an id of its own");
  }
  const cut = splitBlocks(blocks, 12, () => 2);
  const samples = Array.from({ length: 40 }, (_, i) => 5 + i / 2).map((fs) => ({ fs, avail: [900, 900, 900, 900], h: { note: 5 * fs, ...Object.fromEntries(cut.map((b) => [b.id, fs * (2 + 2 * b.items.length)])) } }));
  const t = performance.now(), plan = planColumns({ blocks: cut.map((b) => ({ id: b.id, items: b.items.length })), pages: 4, per: 3, samples, last: "c", extra: "note" });
  assert.ok(performance.now() - t < 1500, "quick, even with twelve columns");
  assert.deepEqual(plan.cols.flat().filter((x) => x !== "note"), cut.map((b) => b.id));
  plan.cols.forEach((c, i) => { const s = samples[plan.at[Math.floor(i / 3)]]; assert.ok(c.reduce((h, id) => h + s.h[id], 0) + SECTION_GAP * s.fs * Math.max(0, c.length - 1) <= 900, `column ${i + 1} fits`); });
});

const file = (name) => { const b = readFileSync(new URL(`../../src/assets/print-fonts/${name}.ttf`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };

test("the PDF: exact paper sizes, its fonts inside, both sides, and never resized by the printer", () => {
  const fonts = { sans: readFont(file("sans")), display: readFont(file("display-italic")) };
  for (const c of "Aé½ñ’–·") assert.ok(fonts.sans.map.has(c.codePointAt(0)), `the font has ${c}`);
  const pdf = makePdf({ title: "Perfetto menu, 11 × 17", fonts, flip: "long" });
  for (const [w, h] of [[1056, 1632], [816, 1056]]) {
    const pen = pdf.page(w, h);
    pen.text("sans", 20, [0, 0, 0, 1], "Tiramisù", Array.from("Tiramisù", (_, i) => 50 + i * 11), 80);
    pen.path("M0 0 C1 1 2 1 3 0 S5 -1 6 0 Z", 10, 10, 2, { fill: null, stroke: [1, 0, 0, 1], width: 1 });
  }
  const text = Buffer.from(pdf.bytes()).toString("latin1");
  assert.match(text, /^%PDF-1\.\d/);
  assert.match(text, /%%EOF\s*$/);
  assert.deepEqual([...text.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)].map((m) => m[1].trim()), ["0 0 792 1224", "0 0 612 792"]);
  assert.match(text, /\/PrintScaling\s*\/None/);
  assert.match(text, /\/Duplex\s*\/DuplexFlipLongEdge/);
  assert.match(text, /\/FontFile2/);
  // Every object is where the list at the end says it is, or a PDF reader can't open it
  const xref = Number(/startxref\s+(\d+)/.exec(text)[1]);
  assert.equal(text.slice(xref, xref + 4), "xref");
  const spots = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
  assert.ok(spots.length > 5);
  spots.forEach((at, i) => assert.ok(text.slice(at).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`));
});

test("codes to scan: the real website's addresses, with the three corners a phone looks for", () => {
  const corner = ["1111111", "1000001", "1011101", "1011101", "1011101", "1000001", "1111111"];
  for (const c of CODES.filter((x) => x.value)) {
    assert.match(codeAddress(c.value), /^https:\/\/perfettotehachapi\.com\/[a-z-]+$/);
    const q = qrCode(codeAddress(c.value)), n = q.length;
    assert.equal((n - 17) % 4, 0);
    for (const [y, x] of [[0, 0], [0, n - 7], [n - 7, 0]]) assert.deepEqual(corner.map((_, i) => Array.from({ length: 7 }, (_, j) => (q[y + i][x + j] ? 1 : 0)).join("")), corner);
  }
});

test("saved setups: under a name, cleaned up, the same name replaced; never a menu's words", () => {
  let list = keepPrint([], "Dining room", { kind: "menu", paper: "letter", junk: "<script>" });
  assert.equal(list[0].setup.paper, "letter");
  assert.equal("junk" in list[0].setup, false);
  const { id } = list[0];
  list = keepPrint(list, "Dessert cards", { kind: "table" });
  list = keepPrint(list, "dining ROOM", { kind: "menu", paper: "legal" });
  assert.deepEqual(list.map((p) => [p.name, p.setup.paper]), [["dining ROOM", "legal"], ["Dessert cards", "letter"]]);
  assert.equal(list[0].id, id);
  assert.equal(keepPrint(list, "Bad", { kind: "spaghetti" }), null);
  assert.equal(keepPrint(list, "Bad", null), null);
  assert.deepEqual(savedPrints({ prints: [{ id: "1", name: "x", setup: { kind: "gone" } }, null] }), []);
  assert.deepEqual(savedPrints({}), []);
});
