/*
 * Codes to scan (QR codes) for printed menus and cards: a web address in, its black squares out.
 * The middle level of error correction (it still scans with about a seventh of it stained or worn),
 * and room for addresses of up to 122 letters.
 */

/** Each version from 1 to 7: error correction bytes in a block, then the bytes of words in each block */
const VERSIONS = [
  [10, [16]], [16, [28]], [26, [44]], [18, [32, 32]], [24, [43, 43]], [16, [27, 27, 27, 27]], [18, [31, 31, 31, 31]],
];
/** Where the small squares go */
const SPOTS = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38]];

// Arithmetic on bytes, as the codes' error correction has it
const EXP = new Array(512), LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = x & 128 ? (x << 1) ^ 0x11d : x << 1; }
const mul = (/** @type {number} */ a, /** @type {number} */ b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** @param {number[]} data @param {number} n */
function errorBytes(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) { const next = new Array(gen.length + 1).fill(0); gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); }); gen = next; }
  const rest = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rest[i]; if (f) gen.forEach((g, j) => { rest[i + j] ^= mul(g, f); }); }
  return rest.slice(data.length);
}

const MASKS = /** @type {((r: number, c: number) => boolean)[]} */ ([
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
]);

/** How hard a code is to read, by the standard's four rules (lower is better) @param {boolean[][]} g */
function trouble(g) {
  const n = g.length;
  let score = 0, dark = 0;
  const lines = [...g, ...g.map((_, c) => g.map((row) => row[c]))];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= n; i++) { if (i < n && line[i] === line[i - 1]) run++; else { if (run >= 5) score += run - 2; run = 1; } }
    const s = line.map((x) => (x ? "1" : "0")).join("");
    for (const look of ["10111010000", "00001011101"]) for (let i = s.indexOf(look); i >= 0; i = s.indexOf(look, i + 1)) score += 40;
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (g[r][c]) dark++;
    if (r && c && g[r][c] === g[r - 1][c] && g[r][c] === g[r][c - 1] && g[r][c] === g[r - 1][c - 1]) score += 3;
  }
  return score + 10 * Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5);
}

/** The code's squares, row by row: true is black @param {string} text @returns {boolean[][]} */
export function qrCode(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const v = VERSIONS.findIndex(([, blocks]) => /** @type {number[]} */ (blocks).reduce((a, b) => a + b, 0) >= bytes.length + 2);
  if (v < 0) throw new Error("That address is too long for a code to scan.");
  const [ec, blocks] = /** @type {[number, number[]]} */ (VERSIONS[v]), room = blocks.reduce((a, b) => a + b, 0), n = 21 + 4 * v;
  // The words: what kind they are, how many, then filler
  const bits = ["0100", bytes.length.toString(2).padStart(8, "0"), ...bytes.map((b) => b.toString(2).padStart(8, "0")), "0000"].join("").slice(0, room * 8);
  const data = (bits.padEnd(Math.ceil(bits.length / 8) * 8, "0").match(/.{8}/g) || []).map((b) => parseInt(b, 2));
  for (let i = 0; data.length < room; i++) data.push(i % 2 ? 17 : 236);
  let from = 0;
  const parts = blocks.map((size) => { const d = data.slice(from, (from += size)); return { d, e: errorBytes(d, ec) }; });
  const all = [];
  for (let i = 0; i < Math.max(...blocks); i++) for (const p of parts) if (i < p.d.length) all.push(p.d[i]);
  for (let i = 0; i < ec; i++) for (const p of parts) all.push(p.e[i]);

  const grid = Array.from({ length: n }, () => new Array(n).fill(false)), fixed = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (/** @type {number} */ r, /** @type {number} */ c, /** @type {boolean} */ on) => { if (r >= 0 && c >= 0 && r < n && c < n) { grid[r][c] = on; fixed[r][c] = true; } };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [R, C] of [[3, 3], [3, n - 4], [n - 4, 3]]) for (let r = -4; r <= 4; r++) for (let c = -4; c <= 4; c++) { const d = Math.max(Math.abs(r), Math.abs(c)); set(R + r, C + c, d !== 2 && d !== 4); }
  for (const R of SPOTS[v]) for (const C of SPOTS[v]) {
    if ((R === 6 && C === 6) || (R === 6 && C === n - 7) || (R === n - 7 && C === 6)) continue;
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(R + r, C + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  }
  const format = (/** @type {number} */ mask) => {
    let rem = mask; // the middle level is 00
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const f = ((mask << 10) | rem) ^ 0x5412, bit = (/** @type {number} */ i) => ((f >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(i, 8, bit(i));
    set(7, 8, bit(6)); set(8, 8, bit(7)); set(8, 7, bit(8));
    for (let i = 9; i < 15; i++) set(8, 14 - i, bit(i));
    for (let i = 0; i < 8; i++) set(8, n - 1 - i, bit(i));
    for (let i = 8; i < 15; i++) set(n - 15 + i, 8, bit(i));
    set(n - 8, 8, true);
  };
  format(0);
  if (v >= 6) {
    let rem = v + 1;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const f = ((v + 1) << 12) | rem;
    for (let i = 0; i < 18; i++) { const on = ((f >>> i) & 1) === 1, a = n - 11 + (i % 3), b = Math.floor(i / 3); set(b, a, on); set(a, b, on); }
  }
  // The bytes, up and down in columns of two from the right
  let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < n; k++) for (const c of [right, right - 1]) {
      const r = ((right + 1) & 2) === 0 ? n - 1 - k : k;
      if (!fixed[r][c]) { grid[r][c] = i < all.length * 8 && ((all[i >> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
    }
  }
  let best = grid, least = Infinity;
  MASKS.forEach((mask, m) => {
    format(m);
    const g = grid.map((row, r) => row.map((on, c) => (fixed[r][c] ? on : on !== mask(r, c)))), t = trouble(g);
    if (t < least) { least = t; best = g; }
  });
  return best;
}

/** The black squares as one drawing (an SVG path), one unit to a square, with the quiet edge a scanner needs. size: its width @param {string} text */
export function qrPath(text) {
  const g = qrCode(text), edge = 2;
  let d = "";
  g.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) { if (!row[c]) continue; let e = c; while (row[e]) e++; d += `M${c + edge} ${r + edge}h${e - c}v1h${c - e}z`; c = e; }
  });
  return { d, size: g.length + 2 * edge };
}
