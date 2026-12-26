/*
 * The printed menu's layout (kitchen/paper/MenuPages.tsx): which sections go in which
 * column, and how big the type is on each side of the paper.
 *
 * A menu prints on one or more pages (or the panels of a folded sheet), each
 * with the same number of columns. Each section stays whole in one column, in
 * menu order down the column; one too long for its share of the columns is cut
 * in two first (splitBlocks). The plan picked is the one with the biggest type that
 * leaves the least empty paper at the foot of the columns, keeping the menu's
 * order where it can (moving a section ahead of another costs about as much
 * as a pixel of type size). A column still short gets the catering note.
 * Whatever room is left in a column is then shared out between its dishes
 * (up to MAX_SPREAD times the usual space), so the columns reach the bottom.
 */

export const SECTION_GAP = 1.7; // em above each section after the first in a column
export const DISH_GAP = 0.85; // em above each dish
export const MAX_SPREAD = 2.4; // the most the space between dishes may grow, to fill a column
export const PAGE_SPREAD = 1.1; // one side's type may be up to this much bigger than the other's

/**
 * blocks:  [{ id, items }] in menu order (items: how many dishes or drinks it lists)
 * pages:   how many pages, with `per` columns each (2 unless it says)
 * samples: [{ fs, avail: [px of column height per side], h: { [id]: px } }],
 *          measured at each type size, smallest first
 * last:    the id that ends the last column (the drinks), or null
 * extra:   a note that may go at the foot of one column, only if it fills
 *          empty paper better than spreading the dishes out (the catering note)
 * Returns { cols: [ids per column, front's left first], at: [samples index per side], value: how good it is }
 * @param {{ blocks: { id: string, items: number }[], pages: number, samples: { fs: number, avail: number[], h: Record<string, number> }[], last?: string | null, extra?: string | null, per?: number }} plan
 * @returns {{ cols: string[][], at: number[], value: number }}
 */
export function planColumns({ blocks, pages, samples, last = null, extra = null, per = 2 }) {
  const C = pages * per;
  const n = blocks.length;
  if (!n || !samples.length) return { cols: Array.from({ length: C }, () => []), at: Array(pages).fill(0), value: -Infinity };
  const lastAt = last ? blocks.findIndex((b) => b.id === last) : -1;
  const mayEmpty = n < C;
  const all = extra ? [...blocks, { id: extra, items: 0 }] : blocks;
  /** @type {{ value: number, cols: string[][], at: number[] } | null} */
  let best = null;
  const where = new Array(all.length).fill(-1);

  /** @param {number[]} ids @param {number} k */
  const heightOf = (ids, k) => {
    if (!ids.length) return 0;
    const s = samples[k];
    let h = SECTION_GAP * s.fs * (ids.length - 1);
    for (const i of ids) h += s.h[all[i].id] || 0;
    return h;
  };
  /** @param {number[][]} cols @param {number} p @param {number} k */
  const fitsAt = (cols, p, k) => cols.slice(per * p, per * p + per).every((c) => heightOf(c, k) <= samples[k].avail[p]);
  // The biggest size where all of the side's columns fit (bigger type never takes less room)
  /** @param {number[][]} cols @param {number} p */
  const biggest = (cols, p) => {
    if (!fitsAt(cols, p, 0)) return -1;
    let lo = 0, hi = samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (fitsAt(cols, p, mid)) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  const score = () => {
    /** @type {number[][]} */
    const cols = Array.from({ length: C }, () => []);
    for (let i = 0; i < all.length; i++) if (where[i] >= 0) cols[where[i]].push(i);
    if (!mayEmpty && cols.some((c) => !c.some((i) => i < n))) return;
    // Reading order: down the front's left column, its right, then the back's
    const order = cols.flat().filter((i) => i < n);
    let moved = 0;
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (order[a] > order[b]) moved++;
    const most = Array.from({ length: pages }, (_, p) => biggest(cols, p));
    const tooBig = most.some((k) => k < 0);
    const at = most.map((k) => Math.max(0, k));
    const base = Math.min(...at.map((k) => samples[k].fs));
    for (let p = 0; p < pages; p++) while (at[p] > 0 && samples[at[p]].fs > base * PAGE_SPREAD) at[p]--;
    // How far each column's dishes must spread out to reach the foot of the page,
    // and the empty paper left if even MAX_SPREAD isn't enough
    let left = 0, airy = 0, uneven = 0;
    for (let p = 0; p < pages; p++) {
      const s = samples[at[p]], room = s.avail[p];
      const spread = Array.from({ length: per }, (_, j) => per * p + j).map((c) => {
        const h = heightOf(cols[c], at[p]);
        const items = cols[c].reduce((t, i) => t + (all[i].items || 0), 0);
        const gaps = s.fs * (DISH_GAP * items + SECTION_GAP * Math.max(0, cols[c].length - 1));
        const need = gaps > 0 ? 1 + Math.max(0, room - h) / gaps : room > h ? Infinity : 1;
        if (room > 0) left += Math.max(0, room - h - (MAX_SPREAD - 1) * gaps) / room;
        return Math.min(need, MAX_SPREAD);
      });
      airy += spread.reduce((t, x) => t + Math.max(0, x - 1.5), 0);
      uneven += Math.max(...spread) - Math.min(...spread);
    }
    // With fewer sections than columns, the empty ones belong at the end, never a blank page with more after it
    const blank = Array.from({ length: pages }, (_, p) => cols.slice(per * p, per * p + per).every((c) => !c.some((i) => i < n))), end = blank.lastIndexOf(false);
    const holes = blank.filter((b, p) => b && p < end).length;
    const value = base - 100 * holes - 10 * left - airy - uneven - moved - (extra && where[n] >= 0 ? 0.3 : 0) - (tooBig ? 1000 : 0);
    if (!best || value > best.value) best = { value, cols: cols.map((c) => c.map((i) => all[i].id)), at };
  };

  // Every way to put the sections in the columns: the first section starts the
  // front, the drinks end the last column (when there's enough to fill them all), and the note (if used) ends a column
  /** @param {number} i */
  const place = (i) => {
    if (i === all.length) return score();
    const options = i === 0 ? [0] : i === lastAt && !mayEmpty ? [C - 1] : i === n ? [-1, ...Array.from({ length: C }, (_, c) => c)] : Array.from({ length: C }, (_, c) => c);
    for (const c of options) {
      where[i] = c;
      place(i + 1);
    }
  };
  /** The sections in the menu's own order, cut where the columns come out most even with type of size k; false: they don't fit @param {number} k */
  const even = (k) => {
    // cost[c][i]: the least empty paper with the first i sections in the first c columns
    const cost = Array.from({ length: C + 1 }, () => new Array(n + 1).fill(Infinity)), from = cost.map(() => new Array(n + 1).fill(-1));
    cost[0][0] = 0;
    for (let c = 1; c <= C; c++) {
      const room = samples[k].avail[Math.floor((c - 1) / per)];
      for (let i = 0; i <= n; i++) {
        for (let j = i; j >= 0; j--) {
          if (j === i && !mayEmpty) continue;
          const h = heightOf(Array.from({ length: i - j }, (_, x) => j + x), k);
          if (h > room) break;
          const v = cost[c - 1][j] + ((room - h) / room) ** 2 + (j === i ? (C - c) * 0.2 : 0); // an empty one costs less near the end
          if (v < cost[c][i]) { cost[c][i] = v; from[c][i] = j; }
        }
      }
    }
    if (cost[C][n] === Infinity) return false;
    for (let c = C, i = n; c > 0; c--) { const j = from[c][i]; for (let x = j; x < i; x++) where[x] = c - 1; i = j; }
    return true;
  };

  if (C ** Math.max(0, n - (lastAt > 0 ? 2 : 1)) <= 5000) place(0);
  else {
    // Too many ways to try them all (three columns or more a side): the menu's own order, at the biggest sizes that fit
    for (let k = samples.length - 1, tried = 0; k >= 0 && tried < 5; k--) {
      if (!even(k)) continue;
      tried++;
      place(n);
    }
  }
  return best ?? { cols: [blocks.map((b) => b.id), ...Array.from({ length: C - 1 }, () => [])], at: Array(pages).fill(0), value: -Infinity };
}

/**
 * The sections, with the longest cut in two (more: the second part, with an id of its own: "entrees~1") while one is longer than its share
 * of the columns, or while there are fewer sections than columns. size: roughly how tall each dish is.
 * @template {{ id: string, items: any[], more?: boolean }} B
 * @param {B[]} blocks @param {number} columns @param {(item: B["items"][number]) => number} size
 * @returns {B[]}
 */
export function splitBlocks(blocks, columns, size) {
  const out = [...blocks], tall = (/** @type {B} */ b) => 2 + b.items.reduce((t, x) => t + size(x), 0);
  const share = out.reduce((t, b) => t + tall(b), 0) / columns;
  for (let tries = 0; tries < 12; tries++) {
    const i = out.reduce((best, b, j) => (b.items.length > 3 && (best < 0 || tall(b) > tall(out[best])) ? j : best), -1);
    if (i < 0 || (tall(out[i]) <= share * 1.05 && out.length >= columns)) break;
    const b = out[i], half = tall(b) / 2;
    let at = 0, sum = 2;
    while (at < b.items.length - 2 && (at < 2 || sum + size(b.items[at]) <= half + 1)) sum += size(b.items[at++]);
    out.splice(i, 1, { ...b, items: b.items.slice(0, at) }, { ...b, id: `${b.id.split("~")[0]}~${tries + 1}`, items: b.items.slice(at), more: true });
  }
  return out;
}
