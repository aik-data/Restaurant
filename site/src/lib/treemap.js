/*
 * The shapes of the menu map in the kitchen app (components/kitchen/MenuMap.tsx): a rectangle
 * split into tiles, each as big as its share, kept as close to square as they'll go (a
 * "squarified" treemap). Pure functions, tested in tests/unit/insights.test.mjs.
 */

/** The longest side over the shortest, at its worst, of a row of areas laid along a side */
const worst = (row, sum, side) => Math.max(...row.map((a) => Math.max((side * side * a) / (sum * sum), (sum * sum) / (side * side * a))));

/** values (largest first, all above 0) -> [{ x, y, w, h }] filling w × h, in the same order */
export function treemap(values, w, h) {
  const total = values.reduce((a, b) => a + b, 0), out = [];
  if (!(total > 0) || w <= 0 || h <= 0) return out;
  const areas = values.map((v) => (v / total) * w * h);
  let x = 0, y = 0, left = w, tall = h, i = 0;
  while (i < areas.length) {
    const side = Math.min(left, tall);
    let row = [areas[i]], sum = areas[i], next = i + 1;
    while (next < areas.length && worst([...row, areas[next]], sum + areas[next], side) <= worst(row, sum, side)) { sum += areas[next]; row.push(areas[next++]); }
    const deep = sum / side; // how far the row reaches into what's left
    let at = 0;
    for (const a of row) {
      const long = a / deep;
      out.push(left >= tall ? { x, y: y + at, w: deep, h: long } : { x: x + at, y, w: long, h: deep });
      at += long;
    }
    if (left >= tall) { x += deep; left -= deep; } else { y += deep; tall -= deep; }
    i = next;
  }
  return out;
}
