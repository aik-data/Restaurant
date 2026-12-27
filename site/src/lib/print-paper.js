/*
 * What the kitchen app's Print screen can print and on what paper (kitchen/paper): the choices of a print
 * setup, cleaned up, and where its pages, panels or cards go on the sheet, in inches. The words and prices
 * always come from the menu as it is right now; a setup only says how they look.
 */

/** Paper, standing up, in inches */
export const PAPERS = [
  { value: "letter", label: "8½ × 11", name: "Letter", w: 8.5, h: 11 },
  { value: "legal", label: "8½ × 14", name: "Legal", w: 8.5, h: 14 },
  { value: "tabloid", label: "11 × 17", name: "Tabloid", w: 11, h: 17 },
];
export const KINDS = ["menu", "limited", "drinks", "specials", "table", "sign"];
/** The kinds made of cards; the others are menus, in columns */
export const isCards = (/** @type {string} */ kind) => ["specials", "table", "sign"].includes(kind);

/** Where a code to scan can go, on the real website (also from the sandbox) */
export const CODES = [
  { value: "", label: "No code", says: "" },
  { value: "pickup", label: "Order pickup", says: "Scan to order pickup" },
  { value: "reserve", label: "Book a table", says: "Scan to book a table" },
  { value: "gift-cards", label: "Gift cards", says: "Scan for gift cards" },
  { value: "join", label: "Join our emails", says: "Scan to join our email list" },
];
export const codeAddress = (/** @type {string} */ code) => `https://perfettotehachapi.com/${code}`;

/**
 * A print setup. The first group is for all; then menus; then cards.
 * @typedef {{
 *   kind: string, paper: string, wide: boolean, look: string, ink: string, frame: string, size: number, qr: string,
 *   title: string, line: string, note: string, prices: boolean, desc: boolean, marks: boolean,
 *   pages: number, fold: boolean, columns: number, heading: string, edge: string, specials: boolean, terms: boolean, info: boolean, catering: boolean, skip: string[],
 *   card: string, each: boolean, cut: boolean, date: boolean, extras: boolean, soup: boolean, section: string, message: string,
 * }} Setup
 */

const BASE = {
  paper: "letter", wide: false, look: "classic", ink: "color", frame: "none", size: 100, qr: "",
  title: "", line: "Downtown Tehachapi", note: "", prices: true, desc: true, marks: true,
  pages: 1, fold: false, columns: 0, heading: "big", edge: "normal", specials: false, terms: true, info: true, catering: true, skip: /** @type {string[]} */ ([]),
  card: "quarter", each: false, cut: true, date: true, extras: true, soup: true, section: "desserts", message: "",
};
/** Each kind as it starts out. The full menu and the limited one print on 11 × 17, as they always have */
const START = /** @type {Record<string, Partial<Setup>>} */ ({
  menu: { paper: "tabloid", pages: 2 },
  limited: { paper: "tabloid", title: "Limited Menu", note: "Tonight we're serving a limited menu. Thank you for understanding!" },
  drinks: { catering: false },
  specials: { frame: "double" },
  table: { frame: "double" },
  sign: { frame: "double", card: "full" },
});

const pick = (/** @type {unknown} */ v, /** @type {readonly unknown[]} */ of, /** @type {any} */ or) => (of.includes(v) ? v : or);
const text = (/** @type {unknown} */ v, /** @type {number} */ max, /** @type {string} */ or) => (typeof v === "string" ? v.slice(0, max) : or);
export const SIZES = { min: 60, max: 100, step: 5 };

/** A setup with only choices that exist, whatever was saved: anything missing or unknown is as it starts out @param {string} kind @param {any} [raw] @returns {Setup} */
export function cleanSetup(kind, raw) {
  const k = KINDS.includes(kind) ? kind : "menu", d = /** @type {Setup} */ ({ ...BASE, ...START[k], kind: k }), s = raw && typeof raw === "object" ? raw : {};
  const flag = (/** @type {keyof Setup} */ x) => (typeof s[x] === "boolean" ? s[x] : d[x]);
  const out = /** @type {Setup} */ ({
    kind: k, paper: pick(s.paper, PAPERS.map((p) => p.value), d.paper), wide: flag("wide"),
    look: pick(s.look, ["classic", "modern", "trattoria"], d.look), ink: pick(s.ink, ["color", "black"], d.ink), frame: pick(s.frame, ["none", "line", "double"], d.frame),
    size: Number.isInteger(s.size) ? Math.min(SIZES.max, Math.max(SIZES.min, s.size)) : d.size, qr: pick(s.qr, CODES.map((c) => c.value), d.qr),
    title: text(s.title, 60, d.title), line: text(s.line, 80, d.line), note: text(s.note, 400, d.note),
    prices: flag("prices"), desc: flag("desc"), marks: flag("marks"),
    pages: pick(s.pages, [1, 2, 4], d.pages), fold: flag("fold"), columns: pick(s.columns, [0, 1, 2, 3, 4], d.columns), heading: pick(s.heading, ["big", "small", "none"], d.heading), edge: pick(s.edge, ["narrow", "normal", "wide"], d.edge),
    specials: flag("specials"), terms: flag("terms"), info: flag("info"), catering: flag("catering"),
    skip: Array.isArray(s.skip) ? s.skip.filter((/** @type {unknown} */ x) => typeof x === "string" && x.length <= 80).slice(0, 200) : d.skip,
    card: pick(s.card, ["full", "half", "quarter", "tent"], d.card), each: flag("each"), cut: flag("cut"), date: flag("date"), extras: flag("extras"), soup: flag("soup"),
    section: text(s.section, 40, d.section), message: text(s.message, 600, d.message),
  });
  // Folded in half: one sheet on its side, printed front and back
  if (out.fold) { out.wide = true; out.pages = 2; }
  return out;
}

/** The sheet as it prints, in inches: paper, and whether it's on its side @param {Setup} s */
export function sheetOf(s) {
  const p = PAPERS.find((x) => x.value === s.paper) ?? PAPERS[0];
  const wide = isCards(s.kind) ? cardGrid(s).wide : s.wide;
  return { w: wide ? p.h : p.w, h: wide ? p.w : p.h, wide, name: p.name, label: p.label };
}

/**
 * A menu's sides: each has panels side by side (two when the sheet folds in half). flow: the order the
 * panels are read in, which the menu's sections follow; the cover has only the name.
 * @param {Setup} s
 */
export function menuSides(s) {
  const { w, h } = sheetOf(s);
  if (s.fold) {
    const p = (/** @type {string} */ role, /** @type {number} */ x) => ({ role, x, w: w / 2, h });
    // Outside: the back on the left, the cover on the right. Inside: left, right
    const sides = [[p("last", 0), p("cover", w / 2)], [p("first", 0), p("mid", w / 2)]];
    return { sides, flow: [sides[1][0], sides[1][1], sides[0][0]], names: ["Outside (the cover is on the right)", "Inside"] };
  }
  const sides = Array.from({ length: s.pages }, (_, i) => [{ role: s.pages === 1 ? "only" : i === 0 ? "first" : i === s.pages - 1 ? "last" : "mid", x: 0, w, h }]);
  return { sides, flow: sides.map((x) => x[0]), names: s.pages === 1 ? [""] : s.pages === 2 ? ["Front", "Back"] : ["First sheet, front", "First sheet, back", "Second sheet, front", "Second sheet, back"] };
}

/** How the paper turns over for its other side: like a book page, or up and over when it's on its side */
export const flipOf = (/** @type {Setup} */ s) => (isCards(s.kind) || (s.pages < 2 && !s.fold) ? "" : sheetOf(s).wide ? "short" : "long");

/** Cards across and down for each size, on each paper. Every card is an exact part of the sheet, so one straight cut serves a whole row */
function cardGrid(/** @type {Setup} */ s) {
  const big = s.paper === "tabloid";
  if (s.card === "full") return { wide: s.wide, cols: 1, rows: 1 };
  if (s.card === "tent") return { wide: false, cols: 2, rows: 1 };
  if (s.card === "half") return big ? { wide: false, cols: 2, rows: 2 } : { wide: true, cols: 2, rows: 1 };
  return big ? { wide: true, cols: 4, rows: 2 } : { wide: false, cols: 2, rows: 2 };
}

/**
 * The cards on a sheet: cells to draw them in (turn: upside down, the far side of one that stands up),
 * and the lines to cut and fold along.
 * @param {Setup} s
 */
export function cardSheet(s) {
  const { w, h } = sheetOf(s), { cols, rows } = cardGrid(s), tent = s.card === "tent";
  const cw = w / cols, ch = h / rows;
  const spots = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) spots.push({ x: c * cw, y: r * ch });
  const lines = [];
  for (let c = 1; c < cols; c++) lines.push({ x1: c * cw, y1: 0, x2: c * cw, y2: h, fold: false });
  for (let r = 1; r < rows; r++) lines.push({ x1: 0, y1: r * ch, x2: w, y2: r * ch, fold: false });
  if (tent) lines.push({ x1: 0, y1: h / 2, x2: w, y2: h / 2, fold: true });
  const cells = spots.map(({ x, y }) => (tent ? [{ x, y, w: cw, h: ch / 2, turn: true }, { x, y: y + ch / 2, w: cw, h: ch / 2, turn: false }] : [{ x, y, w: cw, h: ch, turn: false }]));
  return { cells, lines, w: cw, h: tent ? ch / 2 : ch };
}

/** Which face goes on each card: they fill every card of the sheets it takes, starting over from the first @template T @param {T[]} faces @param {number} cards @returns {T[][]} */
export function dealCards(faces, cards) {
  if (!faces.length) return [];
  const sheets = Math.ceil(faces.length / cards);
  return Array.from({ length: sheets }, (_, i) => Array.from({ length: cards }, (_, j) => faces[(i * cards + j) % faces.length]));
}

const FRACTIONS = /** @type {Record<string, string>} */ ({ 0.25: "¼", 0.5: "½", 0.75: "¾" });
/** 4.25 → "4¼" */
export const inches = (/** @type {number} */ n) => { const whole = Math.floor(n), f = FRACTIONS[n - whole]; return f ? `${whole || ""}${f}` : String(Math.round(n * 100) / 100); };
