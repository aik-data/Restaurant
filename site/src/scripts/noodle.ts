/*
 * One strand of spaghetti that runs through the home page: out of the cook's hands, onto a fork, a heart
 * over the guests' words, a bow on the gift card, along the three catering steps, a glass of wine at the
 * private events, into the storefront's chimney and out of its front door, down the Tehachapi hills and once around the logo. It grows as you scroll.
 *
 * build() lays it through the page's own boxes (data-noodle="..."), so it fits any screen and follows the
 * page when the menu gets longer. It's drawn on two canvases that scroll with the page: one behind the
 * words and photos (.container-site sits above it, see global.css) and one in front, for the bow. Nothing
 * runs while nothing moves. With "reduce motion" the whole strand is simply there.
 */
import { houseSpots } from "./house";

type Box = { x: number; y: number; w: number; h: number };
/** x, y, layer (0 behind the words, 1 in front, 2 front of the nest, 3 back of the nest, 4 out of sight), softness 0-1 */
type Pt = [number, number, number?, number?];
type Part = { pts: Pt[]; v0: number; v1: number; name?: string };

const TAU = Math.PI * 2;
// "Slurp it back up": how long it takes, and where it slows down on the way to watch the pasta come undone (seconds)
const SLURP = 6;
const STOPS = [["logo", 0.5], ["glass", 0.5], ["envelope", 0.6], ["heart", 0.5], ["fork", 0.9]] as const;
const STEP = 6; // px between two nodes of the strand
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (x: number) => ((x = clamp(x)), x * x * (3 - 2 * x));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

// The strand in the site's golds: [width, offset towards the light, colour]
const LIGHT: [number, number, string][] = [[1.16, 0, "rgba(20,12,6,.34)"], [1, 0, "#99702F"], [0.82, 0.06, "#CDA45C"], [0.54, 0.13, "#E9CA8D"], [0.17, 0.215, "rgba(255,247,224,.85)"]];
const DARK: [number, number, string][] = [[1.16, 0, "rgba(20,12,6,.34)"], [1, 0, "#6E4E20"], [0.82, 0.06, "#957038"], [0.5, 0.13, "#AD884A"]];

// The nest on the fork: how wide and how high each turn sits
const nestAt = (t: number) => ({ rx: 0.075 + 0.235 * Math.sin(Math.PI * clamp(0.07 + t * 0.76)) ** 0.85, cy: mix(0.462, 0.735, t) });

export function initNoodle() {
  const layer = document.querySelector<HTMLElement>("[data-noodle-layer]");
  if (!layer) return;
  const [back, front] = Array.from(layer.querySelectorAll("canvas"));
  const B = back?.getContext("2d"), F = front?.getContext("2d");
  if (!back || !front || !B || !F) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const find = (k: string) => document.querySelector<HTMLElement>(`[data-noodle="${k}"]`);
  // offset* ignore the page's own entrance animations, which move things while they arrive
  const box = (el: HTMLElement): Box => {
    let x = 0, y = 0;
    for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) { x += e.offsetLeft; y += e.offsetTop; }
    return { x, y, w: el.offsetWidth, h: el.offsetHeight };
  };
  const names = ["start", "band", "fork", "forkSection", "menu", "reviews", "heart", "gift", "envelope", "catering", "steps", "stepsEnd", "events", "glass", "house", "visit", "hills", "logo"] as const;
  type Name = (typeof names)[number];

  let W = 0, VH = 0, DOC = 0, D = 1, w = 14, n = 0, small = false;
  let R = {} as Record<Name, Box>;
  let X = new Float32Array(), Y = X, NX = X, NY = X, VT = X, PX = X, PY = X, dis = X, vel = X;
  let Z = new Uint8Array();
  let seg: Record<string, [number, number]> = {};
  let chunks: [number, number, number][] = [];
  let L = 0; // how far it has grown, in nodes
  let top = 0, tall = 0; // the stretch of the page the canvases cover

  /* ---------- the pictures it draws ---------- */
  const forkPts = (r: Box): Pt[] => {
    const p: Pt[] = [], turns = 9 - 1.3 / TAU, N = 170;
    for (let i = 0; i <= N; i++) {
      const t = i / N, h = -0.4 - t * turns * TAU, { rx, cy } = nestAt(t), q = rx + 0.01 * Math.sin(h * 1.7 + 2) + 0.007 * Math.sin(h * 0.61);
      p.push([r.x + (0.5 + q * Math.cos(h)) * r.w, r.y + (cy + q * 0.235 * Math.sin(h) + 0.007 * Math.sin(h * 2.3)) * r.h, Math.sin(h) > -0.1 ? 2 : 3, 0]);
    }
    return p;
  };
  const heartPts = (r: Box): Pt[] => {
    const p: Pt[] = [];
    for (let i = 0; i <= 44; i++) {
      const a = Math.PI + (i / 44) * TAU; // from the tip, up the left side, round, and back to the tip
      const x = 16 * Math.sin(a) ** 3, y = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
      p.push([r.x + r.w * (0.5 + x / 34), r.y + r.h * (0.42 - y / 31), 0, 0.12]);
    }
    return p;
  };
  const bowPts = (r: Box): Pt[] => {
    const c = r.x + r.w / 2, y = r.y + r.h * 0.76, a = r.w * 0.25, b = r.h * 0.2;
    const at = (x: number, yy: number, s = 0.25): Pt => [c + x * a, y + yy * b, 1, s];
    return [
      [r.x + r.w * 0.03, y + b * 0.05, 1, 0.4], at(-1.1, 0.08), at(-0.25, 0.04),
      at(0.25, -0.18), at(0.75, -0.75), at(1.18, -0.72), at(1.22, -0.2), at(0.8, 0.12), at(0.2, 0.02),
      at(-0.2, -0.12), at(-0.75, -0.72), at(-1.18, -0.75), at(-1.24, -0.22), at(-0.82, 0.14), at(-0.2, 0.06),
      at(0.3, 0.1), at(1.1, 0.12), [r.x + r.w * 0.965, y + b * 0.08, 1, 0.4],
    ];
  };
  const glassPts = (r: Box): Pt[] => {
    const at = (x: number, y: number, s = 0.12): Pt => [r.x + (1 - x) * r.w, r.y + y * r.h, 0, s];
    const p = ([[1, 0.88], [0.87, 0.95], [0.7, 0.975], [0.43, 0.978], [0.285, 0.955], [0.39, 0.932], [0.474, 0.9], [0.482, 0.76], [0.464, 0.64], [0.33, 0.555], [0.215, 0.42], [0.205, 0.24]] as const).map(([x, y]) => at(x, y));
    for (let i = 0; i <= 30; i++) { const h = Math.PI * (1 + i / 10); p.push(at(0.5 + 0.238 * Math.cos(h), 0.085 + 0.043 * Math.sin(h) - (0.016 * i) / 30, 0)); }
    return p.concat(([[0.795, 0.24], [0.785, 0.42], [0.67, 0.555], [0.536, 0.64], [0.522, 0.76], [0.526, 0.89], [0.5, 1], [0.38, 1.08]] as const).map(([x, y]) => at(x, y)));
  };
  const ringPts = (r: Box): Pt[] => {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2, q = Math.max(r.w, r.h) * 0.545 + w * 0.5, p: Pt[] = [];
    for (let i = 0; i <= 52; i++) { const u = i / 52, a = -1.15 - u * (TAU + 0.1), k = q * (1 + 0.05 * (1 - u)); p.push([cx + k * Math.cos(a), cy + k * Math.sin(a), 0, 0]); }
    return p;
  };

  /* ---------- laying the strand ---------- */
  function even(q: { x: number[]; y: number[]; z: number[]; s: number[]; j: number[] }) {
    const s = [0], N = q.x.length, o = { x: [] as number[], y: [] as number[], z: [] as number[], s: [] as number[], j: [] as number[] };
    for (let i = 1; i < N; i++) s.push(s[i - 1] + Math.hypot(q.x[i] - q.x[i - 1], q.y[i] - q.y[i - 1]));
    for (let i = 0, k = 0, m = Math.floor(s[N - 1] / STEP); i < m; i++) {
      const d = i * STEP;
      while (k < N - 2 && s[k + 1] < d) k++;
      const f = clamp((d - s[k]) / (s[k + 1] - s[k] || 1));
      o.x.push(mix(q.x[k], q.x[k + 1], f)); o.y.push(mix(q.y[k], q.y[k + 1], f)); o.s.push(mix(q.s[k], q.s[k + 1], f));
      o.z.push(q.z[k]); o.j.push(q.j[k]);
    }
    return o;
  }

  function build(): boolean {
    W = document.documentElement.clientWidth; VH = window.innerHeight; DOC = document.documentElement.scrollHeight;
    small = W <= 900; w = clamp(W * 0.0125, 11, 18);
    for (const k of names) { const el = find(k); if (!el) return false; R[k] = box(el); }

    const gutter = Math.max(0, R.steps.x), edge = small && gutter < 40 ? w * 0.18 : clamp(gutter * 0.45, w * 0.55, 60) /* phones: half off the screen, clear of the words */, left = edge, right = W - edge;
    const parts: Part[] = [];
    let last: Pt = [0, 0];
    const run = (pts: Pt[], name?: string, v0?: number, v1?: number) => {
      const from = parts.length ? parts[parts.length - 1].v1 : pts[0][1];
      const all = parts.length && !name ? [last, ...pts] : pts;
      parts.push({ pts: all, v0: v0 ?? from, v1: v1 ?? Math.max(from, pts[pts.length - 1][1]), name });
      last = pts[pts.length - 1];
    };
    /** The way to a picture, then the picture itself, drawn while the page scrolls from v0 to v1 */
    const draw = (name: Name, way: Pt[], pts: Pt[], v0: number, v1: number) => {
      run([...way, pts[0]].map((p): Pt => [p[0], p[1], p[2] ?? 0, p[3] ?? 1]), undefined, undefined, v0);
      run(pts, name, v0, v1);
    };
    const at = (k: Name, x: number, y: number): Pt => [R[k].x + R[k].w * x, R[k].y + R[k].h * y];
    const end = (k: Name) => R[k].y + R[k].h;

    // Out of the photo of the cook's hands
    const sx = small ? R.start.x + R.start.w * 0.86 : R.start.x + R.start.w * 0.56;
    run([[sx, end("start") - 90, 0, 1], [sx, end("start") - 10, 0, 1], [sx + (small ? 8 : 26), end("start") + 60, 0, 1]]);
    draw("fork",
      small
        ? [[right, end("start") + 110], [right, R.band.y - 40], [W * 0.8, end("band") + 24], at("fork", 0.6, -0.16), at("fork", 0.86, 0.04), at("fork", 0.84, 0.32)]
        : [[W * 0.3, R.band.y - 34], [W * 0.46, R.band.y + R.band.h * 0.5], [W * 0.52, end("band") + 50], at("fork", 0.3, -0.12), at("fork", 0.66, -0.13), at("fork", 0.88, 0.06), at("fork", 0.82, 0.34)],
      forkPts(R.fork), R.fork.y + R.fork.h * 0.3, end("fork") + 20);
    // Off the plate, down beside the menu, into a heart over the guests' words
    draw("heart",
      [at("fork", 0.8, 0.775), at("fork", 0.955, 0.8), ...(small ? [[right, end("fork") - 6] as Pt] : [at("fork", 1.03, 0.92)]), [right, R.menu.y - 10], [right, mix(R.menu.y, end("menu"), 0.5)], [right, end("menu") - 60], [right - (small ? 10 : 40), R.reviews.y + 40], [mix(W / 2, right, 0.5), R.heart.y + R.heart.h * 0.93]],
      heartPts(R.heart), R.heart.y + R.heart.h * 0.5, end("heart") + VH * 0.12);
    // Tied around the envelope
    draw("envelope",
      [[mix(left, W / 2, 0.5), R.heart.y + R.heart.h * 0.93], [left + (small ? 8 : 30), end("heart") + 30], [left, mix(R.reviews.y, end("reviews"), 0.7)], [left, R.gift.y + 30], [left, R.envelope.y + R.envelope.h * 0.55]],
      bowPts(R.envelope), R.envelope.y + R.envelope.h * 0.62, end("envelope") + VH * 0.16);
    // Round the back of it, and down beside the catering
    const e = R.envelope;
    run([[e.x + e.w * 1.0, e.y + e.h * 0.82, 0, 0.3], [e.x + e.w * 0.9, e.y + e.h * 0.9, 0, 0.6], [e.x + e.w * 0.2, e.y + e.h * 0.9, 0, 0.6], [mix(e.x, left, 0.6), e.y + e.h * 0.96, 0, 1], [left, end("envelope") + 60, 0, 1], [left, R.catering.y + 60, 0, 1]]);
    if (small) run([[left, mix(R.catering.y, end("stepsEnd"), 0.5), 0, 1], [left, end("stepsEnd"), 0, 1]]);
    else {
      // Along the three steps, with a loop before each one
      const s = R.steps, y = s.y - w * 0.5, q = Math.min(30, W * 0.02), pts: Pt[] = [[left, y - 170, 0, 1], [left + 6, y - 50, 0, 1], [s.x + 10, y, 0, 0.8]];
      for (let i = 0; i < 3; i++) {
        const x = s.x + s.w * (i / 3 + 0.2);
        pts.push([x - q * 2.4, y, 0, 0.3]);
        for (let k = 0; k <= 12; k++) { const a = Math.PI / 2 - (k / 12) * TAU; pts.push([x + q * Math.cos(a) + (k / 12 - 0.5) * q * 0.8, y - q + q * Math.sin(a), 0, 0.1]); }
        pts.push([x + q * 2.4, y, 0, 0.3]);
      }
      pts.push([s.x + s.w - 20, y, 0, 0.8]);
      run(pts, undefined, undefined, y + VH * 0.22);
      run([[right, y + 60, 0, 1], [right, mix(s.y, end("stepsEnd"), 0.5), 0, 1], [right, end("stepsEnd") - 40, 0, 1]]);
    }
    // A glass of wine at the private events
    draw("glass",
      small
        ? [[left, R.events.y - 60], [left + 6, R.events.y + 20], [mix(left, R.glass.x, 0.4), R.glass.y + R.glass.h * 0.6]]
        : [[right, R.events.y - 60], [W * 0.86, R.events.y + 46], [mix(W * 0.5, R.glass.x, 0.8), R.events.y + 80], at("glass", -0.3, 0.45)],
      glassPts(R.glass), R.glass.y + R.glass.h * 0.3, end("glass") + 40);
    // Beside the address, down the hills and once around the logo
    const h = R.hills;
    const foot = Math.min(R.logo.y + R.logo.h * 1.1, DOC - VH * 0.3);
    // Into the storefront: down the chimney, out of the front door
    const { chimney: c, door: d, ih } = houseSpots(R.house.w, R.house.h), hy = R.house.y;
    run([[right, end("glass") + (small ? 50 : 60), 0, 1], ...(small ? [[right, hy + c.y * 0.62, 0, 1] as Pt] : []), [mix(c.x, right, small ? 0.62 : 0.45), hy + c.y - (small ? 74 : 120), 0, 1], [c.x + 10, hy + c.y - (small ? 56 : 92), 0, 0.8], [c.x, hy + c.y - 24, 0, 0.3], [c.x, hy + c.y + 4, 4, 0]]);
    run([[d.x, hy + d.y - 6, 0, 0], [d.x + ih * 0.01, hy + d.y + ih * 0.035, 0, 0.3], [d.x + ih * 0.14, hy + d.y + ih * 0.085, 0, 0.8], [mix(d.x, right, 0.7), hy + R.house.h - 54, 0, 1]]);
    draw("logo",
      [[right, R.visit.y + 24], [right, mix(R.visit.y, end("visit"), 0.6)], [right - 4, h.y + h.h * 0.3], [W * 0.84, h.y + h.h * 0.66], [W * 0.66, h.y + h.h * 0.74], [W * 0.46, h.y + h.h * 0.7], [Math.max(W * 0.3, R.logo.x + R.logo.w * 0.9), h.y + h.h * 0.86]],
      ringPts(R.logo), Math.min(R.logo.y - 20, foot - 120), foot);

    // A smooth curve through all points, softened like cooked pasta, then evenly spaced nodes
    const P: [number, number, number, number, number][] = [];
    parts.forEach((q, j) => q.pts.forEach((p) => {
      const o = P[P.length - 1];
      if (o && Math.hypot(o[0] - p[0], o[1] - p[1]) < 0.5) return;
      P.push([p[0], p[1], p[2] ?? 0, p[3] ?? 1, j]);
    }));
    const raw = { x: [] as number[], y: [] as number[], z: [] as number[], s: [] as number[], j: [] as number[] };
    for (let i = 0; i < P.length - 1; i++) {
      const p1 = P[i], p2 = P[i + 1], p0 = P[i - 1] || [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]], p3 = P[i + 2] || [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
      const d = (u: number[], v: number[]) => Math.max(1e-3, Math.hypot(u[0] - v[0], u[1] - v[1]) ** 0.5);
      const t1 = d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
      const m = Math.max(3, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 3));
      for (let k = 0; k < m; k++) {
        const t = k / m;
        const T = t1 + (t2 - t1) * t, a1 = T / t1, a2 = (T - t1) / (t2 - t1), a3 = (T - t2) / (t3 - t2), b1 = T / t2, b2 = (T - t1) / (t3 - t1);
        for (const [a, o] of [[0, raw.x], [1, raw.y]] as const) {
          const A2 = mix(p1[a], p2[a], a2);
          o.push(mix(mix(mix(p0[a], p1[a], a1), A2, b1), mix(A2, mix(p2[a], p3[a], a3), b2), a2));
        }
        raw.z.push(p1[2]); raw.s.push(mix(p1[3], p2[3], t)); raw.j.push(p2[4]);
      }
    }
    let q = even(raw);
    const soft = Float64Array.from(q.s, (v) => v * 0.5);
    const softened = (from: number[]) => {
      const c = Float64Array.from(from), last = c.length - 1;
      for (let k = 0; k < 90; k++) {
        let o = c[0], v = c[1];
        for (let i = 1; i < last; i++) { const next = c[i + 1]; c[i] = v + soft[i] * ((o + next) / 2 - v); o = v; v = next; }
      }
      return Array.from(c);
    };
    q.x = softened(q.x); q.y = softened(q.y);
    q = even(q);
    n = q.x.length;
    [X, Y, NX, NY, VT, PX, PY, dis, vel] = Array.from({ length: 9 }, () => new Float32Array(n));
    X.set(q.x); Y.set(q.y); PX.set(q.x); PY.set(q.y); Z = Uint8Array.from(q.z);
    for (let i = 0; i < n; i++) {
      const u = Math.max(0, i - 1), v = Math.min(n - 1, i + 1), l = Math.hypot(X[v] - X[u], Y[v] - Y[u]) || 1;
      NX[i] = -(Y[v] - Y[u]) / l; NY[i] = (X[v] - X[u]) / l;
    }
    seg = {};
    for (let i = 0; i < n; ) {
      let k = i;
      while (k < n && q.j[k] === q.j[i]) k++;
      const p = parts[q.j[i]];
      if (p.name) seg[p.name] = [i, k - 1];
      for (let m = i; m < k; m++) VT[m] = mix(p.v0, p.v1, (m - i) / Math.max(1, k - i));
      i = k;
    }
    for (let i = 1; i < n; i++) VT[i] = Math.max(VT[i], VT[i - 1]);
    chunks = [];
    for (let i = 0; i < n - 1; ) {
      let k = i + 1;
      while (k < n - 1 && Z[k] === Z[i] && k - i < (Z[i] > 1 ? 6 : 13)) k++;
      chunks.push([i, k, Z[i]]);
      i = k;
    }
    L = still ? n - 1 : goal();
    top = -1; // place the canvases again
    return true;
  }

  /** How far it should have grown at this scroll position */
  function goal() {
    const y = window.scrollY;
    if (y + VH >= DOC - 4) return n - 1;
    const want = y + VH * 0.74;
    let a = 0, b = n - 1;
    while (a < b) { const m = (a + b + 1) >> 1; if (VT[m] <= want) a = m; else b = m - 1; }
    return a;
  }
  const drawn = (k: string) => (seg[k] ? clamp((L - seg[k][0]) / (seg[k][1] - seg[k][0])) : 0);

  /* ---------- drawing ---------- */
  function line(c: CanvasRenderingContext2D, a: number, b: number, o: number, over: number) {
    c.beginPath();
    if (a > 0 && Z[a - 1] < 4) { c.moveTo(mix(PX[a], PX[a - 1], over) - o, mix(PY[a], PY[a - 1], over) - o * 1.15); c.lineTo(PX[a] - o, PY[a] - o * 1.15); }
    else c.moveTo(PX[a] - o, PY[a] - o * 1.15);
    for (let i = a + 1; i <= b; i++) c.lineTo(PX[i] - o, PY[i] - o * 1.15);
  }
  function strand(c: CanvasRenderingContext2D, a: number, b: number, look: typeof LIGHT) {
    look.forEach(([q, o, col], k) => { line(c, a, b, o * w, [0, 0.12, 0.45, 0.7, 0.95][k]); c.lineWidth = q * w; c.strokeStyle = col; c.stroke(); });
  }
  function oval(c: CanvasRenderingContext2D, x: number, y: number, a: number, b: number, col: string) { c.fillStyle = col; c.beginPath(); c.ellipse(x, y, a, b, 0, 0, TAU); c.fill(); }

  function plate(c: CanvasRenderingContext2D) {
    const r = R.fork, x = r.x + r.w / 2, y = r.y + r.h * 0.8;
    const e = (a: number, b: number, dy: number, col: string) => oval(c, x, y + dy * r.h, a * r.w, b * r.h, col);
    e(0.52, 0.125, 0.045, "rgba(0,0,0,.45)"); e(0.5, 0.112, 0.014, "#B9AB93"); e(0.5, 0.112, 0, "#F3EADC"); e(0.4, 0.08, 0.003, "#DDCFB9"); e(0.385, 0.074, 0.01, "#EDE3D4"); e(0.35, 0.062, 0.008, "#8F2F1C"); e(0.335, 0.056, 0.003, "#B8402A");
  }
  /** The outline of the nest so far: filled dark behind the strands, then shaded over them */
  function nest(c: CanvasRenderingContext2D, k: number, o: number, stops: [number, string][]) {
    const r = R.fork, g = c.createLinearGradient(r.x + r.w * 0.17, 0, r.x + r.w * 0.83, 0), z = nestAt(k);
    stops.forEach(([a, col]) => g.addColorStop(a, col));
    c.fillStyle = g; c.beginPath();
    for (let i = 1; i <= 20; i++) { const q = nestAt((i / 20) * k); c.lineTo(r.x + (0.5 - q.rx - o) * r.w, r.y + q.cy * r.h); }
    c.ellipse(r.x + r.w / 2, r.y + z.cy * r.h, (z.rx + o) * r.w, (z.rx + o) * 0.235 * r.h, 0, Math.PI, 0, true);
    for (let i = 20; i >= 1; i--) { const q = nestAt((i / 20) * k); c.lineTo(r.x + (0.5 + q.rx + o) * r.w, r.y + q.cy * r.h); }
    c.fill();
  }
  function fork(c: CanvasRenderingContext2D) {
    if (!seg.fork) return;
    const r = R.fork, q = clamp((L - seg.fork[0] + 90) / 150);
    if (q <= 0) return;
    const turn = 0.35 + drawn("fork") * 9 * Math.PI, S = mix(0.34, 1, Math.abs(Math.cos(turn))) * r.w, up = (1 - q) ** 3 * 0.3, cx = r.x + r.w / 2;
    const at = (y: number) => r.y + (y - up) * r.h;
    c.globalAlpha = Math.min(1, q * 5);
    for (const [dx, col] of [[r.w * 0.011, "#7D7261"], [0, "#EDE3D4"]] as const) {
      const x = (u: number) => cx + dx + u * S;
      c.fillStyle = col; c.beginPath();
      c.moveTo(x(-0.026), at(-0.075)); c.quadraticCurveTo(x(0), at(-0.105), x(0.026), at(-0.075));
      c.bezierCurveTo(x(0.022), at(0.02), x(0.013), at(0.07), x(0.013), at(0.125)); c.bezierCurveTo(x(0.013), at(0.185), x(0.07), at(0.165), x(0.072), at(0.235));
      for (const u of [0.072, 0.031, -0.0095, -0.05]) { // four tines, from the right
        c.lineTo(x(u), at(0.548)); c.quadraticCurveTo(x(u - 0.011), at(0.59), x(u - 0.022), at(0.548)); c.lineTo(x(u - 0.022), at(0.262));
        if (u > -0.05) c.quadraticCurveTo(x(u - 0.0315), at(0.245), x(u - 0.041), at(0.262));
      }
      c.lineTo(x(-0.072), at(0.235)); c.bezierCurveTo(x(-0.07), at(0.165), x(-0.013), at(0.185), x(-0.013), at(0.125)); c.bezierCurveTo(x(-0.013), at(0.07), x(-0.022), at(0.02), x(-0.026), at(-0.075));
      c.fill();
    }
    c.globalAlpha = 1;
  }
  function basil(c: CanvasRenderingContext2D) {
    const r = R.fork, k = ease((drawn("fork") - 0.93) / 0.07);
    if (k <= 0) return;
    for (const [x, y, s, a] of [[0.425, 0.462, 0.062, -0.42], [0.575, 0.47, 0.052, 0.62], [0.5, 0.492, 0.04, 2.7]]) {
      const q = s * r.w;
      c.save(); c.translate(r.x + x * r.w, r.y + y * r.h - (1 - k) * 40); c.rotate(a); c.scale(k, k);
      oval(c, 3, 6, q, q * 0.55, "rgba(20,10,2,.25)");
      c.fillStyle = "#4A7536"; c.beginPath(); c.moveTo(-q, 0); c.bezierCurveTo(-q * 0.4, -q * 0.85, q * 0.6, -q * 0.7, q * 1.1, 0); c.bezierCurveTo(q * 0.6, q * 0.7, -q * 0.4, q * 0.85, -q, 0); c.fill();
      c.fillStyle = "#648F4B"; c.beginPath(); c.moveTo(-q, 0); c.bezierCurveTo(-q * 0.4, -q * 0.85, q * 0.6, -q * 0.7, q * 1.1, 0); c.fill();
      c.restore();
    }
  }
  function wine(c: CanvasRenderingContext2D) {
    const k = ease((drawn("glass") - 0.62) / 0.38);
    if (k <= 0) return;
    const r = R.glass, at = (x: number, y: number): [number, number] => [r.x + x * r.w, r.y + y * r.h], y0 = mix(0.62, 0.32, k);
    const wall = [[0.045, 0.238], [0.24, 0.295], [0.42, 0.285], [0.555, 0.17], [0.64, 0.03]];
    const half = (y: number) => { for (let i = 0; i < 4; i++) if (y <= wall[i + 1][0]) return mix(wall[i][1], wall[i + 1][1], (y - wall[i][0]) / (wall[i + 1][0] - wall[i][0])); return 0.03; };
    c.globalAlpha = Math.min(0.94, k * 6); c.fillStyle = "#7E1F2B"; c.beginPath();
    for (let i = 0; i <= 12; i++) { const y = mix(y0, 0.64, i / 12); c.lineTo(...at(0.5 - half(y), y)); }
    for (let i = 12; i >= 0; i--) { const y = mix(y0, 0.64, i / 12); c.lineTo(...at(0.5 + half(y), y)); }
    c.fill();
    const m = at(0.5, y0); oval(c, m[0], m[1], half(y0) * r.w, 0.026 * r.h, "#A5333F"); c.globalAlpha = 1;
  }
  function shade(c: CanvasRenderingContext2D, seen: typeof chunks, on: (z: number) => boolean, N: number) {
    c.beginPath();
    for (const [a, b, z] of seen) { if (!on(z)) continue; c.moveTo(PX[a] + w * 0.3, PY[a] + w * 0.5); for (let i = a + 1; i <= Math.min(b, N); i++) c.lineTo(PX[i] + w * 0.3, PY[i] + w * 0.5); }
    c.lineWidth = w; c.strokeStyle = "rgba(24,14,6,.2)"; c.stroke();
  }
  function tip(c: CanvasRenderingContext2D, i: number) {
    if (i < 2) return;
    oval(c, PX[i], PY[i], w * 0.5, w * 0.5, "#99702F"); oval(c, PX[i] - w * 0.05, PY[i] - w * 0.06, w * 0.39, w * 0.39, "#EBD09A"); oval(c, PX[i], PY[i], w * 0.1, w * 0.1, "rgba(153,112,47,.5)");
  }

  /** The canvases cover the screen and some more, and only move when you've scrolled past that */
  function place() {
    const y = window.scrollY, extra = Math.round(VH * 0.45), high = Math.min(DOC, VH + extra * 2);
    if (top >= 0 && high === tall && y >= top + (top > 0 ? 40 : 0) && y + VH <= top + tall - (top + tall < DOC ? 40 : 0)) return;
    top = Math.round(clamp(y - extra, 0, DOC - high));
    const d = Math.min(window.devicePixelRatio || 1, small ? 2 : 1.5);
    if (high !== tall || back.width !== Math.round(W * d) || d !== D) {
      tall = high; D = d;
      for (const c of [back, front]) { c.width = Math.round(W * D); c.height = Math.round(tall * D); c.style.width = `${W}px`; c.style.height = `${tall}px`; }
    }
    for (const c of [back, front]) c.style.top = `${top}px`;
  }

  let frontUsed = false;
  function paint() {
    if (!B || !F) return;
    place();
    const N = Math.floor(L), lo = top - 40, hi = top + tall + 40;
    for (const c of [B, F]) { c.setTransform(D, 0, 0, D, 0, -top * D); c.lineJoin = "round"; c.lineCap = "butt"; }
    B.clearRect(0, top, W, tall);
    if (frontUsed) F.clearRect(0, top, W, tall);
    const seen = chunks.filter(([a, b]) => a < N && Math.max(Y[a], Y[b]) > lo && Math.min(Y[a], Y[b]) < hi);
    const cut = (b: number) => Math.min(b, N), f = R.fork, seeFork = f.y < hi && f.y + f.h * 1.1 > lo;
    if (seeFork) plate(B);
    if (R.glass.y < hi && R.glass.y + R.glass.h > lo) wine(B);
    shade(B, seen, (z) => z === 0, N); shade(F, seen, (z) => z === 1, N);
    for (const c of seen) if (c[2] === 3) strand(B, c[0], cut(c[1]), DARK);
    const k = drawn("fork");
    if (seeFork) { fork(B); if (k > 0.03) nest(B, k, 0, [[0, "#4A3112"], [0.42, "#8A6529"], [1, "#46300F"]]); }
    for (const c of seen) if (c[2] === 2) strand(B, c[0], cut(c[1]), LIGHT);
    if (seeFork && k > 0.06) nest(B, k, (w * 0.62) / f.w, [[0, "rgba(40,22,6,.7)"], [0.17, "rgba(40,22,6,.16)"], [0.32, "rgba(40,22,6,0)"], [0.62, "rgba(40,22,6,0)"], [0.82, "rgba(40,22,6,.24)"], [1, "rgba(40,22,6,.8)"]]);
    frontUsed = false;
    for (const c of seen) if (c[2] < 2) { strand(c[2] ? F : B, c[0], cut(c[1]), LIGHT); if (c[2]) frontUsed = true; }
    if (N > 1 && Z[N] < 4 && Y[N] > lo && Y[N] < hi && (N < n - 1 || !still)) { tip(Z[N] === 1 ? F : B, N); if (Z[N] === 1) frontUsed = true; }
    if (seeFork) basil(B);
  }

  /* ---------- it swings a little, and you can pluck it ---------- */
  function swing(): boolean {
    const lo = window.scrollY - 200, hi = window.scrollY + VH + 200, N = Math.min(n - 2, Math.ceil(L));
    let busy = false;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i <= N; i++) if (Y[i] > lo && Y[i] < hi) vel[i] = (vel[i] + (dis[i - 1] + dis[i + 1] - 2 * dis[i]) * 0.24 - dis[i] * (Z[i] ? 0.09 : 0.012)) * 0.972;
      for (let i = 1; i <= N; i++) if (Y[i] > lo && Y[i] < hi) { dis[i] += vel[i]; if (Math.abs(dis[i]) > 0.12 || Math.abs(vel[i]) > 0.05) busy = true; }
    }
    if (!busy) { dis.fill(0); vel.fill(0); }
    for (let i = 0; i < n; i++) { PX[i] = X[i] + NX[i] * dis[i]; PY[i] = Y[i] + NY[i] * dis[i]; }
    return busy;
  }
  let px = 0, py = 0, had = false;
  function pluck(x: number, y: number) {
    if (had && Math.hypot(x - px, y - py) < 260) {
      const lo = Math.min(y, py) - 20, hi = Math.max(y, py) + 20;
      for (let i = 3, hits = 0; i < Math.min(L - 4, n - 1) && hits < 3; i++) {
        if (Y[i] < lo || Y[i] > hi) continue;
        const ex = PX[i + 1] - PX[i], ey = PY[i + 1] - PY[i], mx = x - px, my = y - py, s = mx * ey - my * ex;
        if (Math.abs(s) < 1e-6) continue;
        const u = ((PX[i] - px) * ey - (PY[i] - py) * ex) / s, v = ((PX[i] - px) * my - (PY[i] - py) * mx) / s;
        if (u < 0 || u > 1 || v < 0 || v >= 1) continue;
        const m = mx * NX[i] + my * NY[i], amp = Math.sign(m) * clamp(Math.abs(m) * 0.16, 1.2, w * 0.34);
        for (let k = -10; k <= 10; k++) if (i + k > 0 && i + k < L - 2) vel[i + k] += amp * Math.exp(-((k / 4) ** 2));
        hits++; wake();
      }
    }
    px = x; py = y; had = true;
  }

  /* ---------- each frame, only while something moves ---------- */
  let ticking = false, before = 0, lastY = window.scrollY;
  let slurp: { t: number; ys: number[]; ls: number[] } | null = null;
  /** The way up, planned ahead: the page and the strand's end for every 1/60 second, evened out so nothing jolts */
  function plan(total: number) {
    const from = window.scrollY, ys: number[] = [], ls: number[] = [];
    const half = 6, pad = half * 3; // the evening out below, in frames
    // First where to go, then how long each stretch between the stops gets: longer ways take longer, and all of it fits the total
    const way: { y: number; l: number; seconds: number; far: number }[] = [];
    let y = from, l = L;
    const go = (toY: number, toL: number, seconds: number) => { way.push({ y: toY, l: toL, seconds, far: seconds ? 0 : Math.sqrt(y - toY + 200) }); y = toY; l = toL; };
    for (const [name, seconds] of STOPS) {
      const [a, b] = seg[name] ?? [0, 0]; // the stretch of the strand to pull out here, last node first
      if (b < 1 || a > L) continue;
      const rest = clamp(R[name].y + R[name].h / 2 - VH * 0.48, 0, y); // the page holds still here: a very slow drift would shiver
      if (b < l || rest < y) go(rest, Math.min(b, l), 0);
      go(rest, Math.max(0, Math.min(a, l)), seconds);
    }
    go(0, 0, 0);
    const sum = (k: "seconds" | "far") => way.reduce((t, s) => t + s[k], 0);
    const free = Math.max(total * 0.35, total - (pad * 2) / 60 - sum("seconds")), far = sum("far");
    y = from; l = L;
    for (const s of way) {
      const m = Math.max(1, Math.round((s.seconds || (free * s.far) / far) * 60));
      for (let i = 1; i <= m; i++) { ys.push(mix(y, s.y, i / m)); ls.push(mix(l, s.l, i / m)); }
      y = s.y; l = s.l;
    }
    // Three running averages make a soft curve of the straight lines; the ends are held so it starts and stops gently
    const even = (v: number[], first: number) => {
      let o = [...Array(pad).fill(first), ...v, ...Array(pad).fill(0)] as number[];
      for (let k = 0; k < 3; k++) {
        const c = o;
        let sum = first * half + c.slice(0, half + 1).reduce((p, x) => p + x, 0);
        o = c.map((_, i) => { const mean = sum / (half * 2 + 1); sum += (c[i + half + 1] ?? 0) - (c[i - half] ?? first); return mean; });
      }
      return o;
    };
    return { ys: even(ys, from), ls: even(ls, L) };
  }
  let slurpAt = 0;
  /** again: the page changed length on the way, so a new plan for the time that's left */
  const beginSlurp = (again = false) => {
    if (!again) slurpAt = performance.now();
    slurp = { t: 0, ...plan(Math.max(1.2, SLURP - (performance.now() - slurpAt) / 1000)) }; document.documentElement.classList.add("is-slurping"); wake();
  };
  const stopSlurp = () => { slurp = null; dis.fill(0); vel.fill(0); document.documentElement.classList.remove("is-slurping"); };
  function wake() { if (!ticking && n) { ticking = true; before = 0; requestAnimationFrame(frame); } }
  function frame(ms: number) {
    const gap = before ? (ms - before) / 1000 : 0.016, dt = Math.min(0.05, gap);
    before = ms;
    let moving = false;
    if (still) { paint(); ticking = false; return; }
    if (slurp) {
      // Page and strand both follow the plan. (Not the page after the strand: the strand turns and loops, so a page that
      // follows its end stops and leaps.)
      slurp.t += Math.min(0.1, gap);
      const at = Math.min(slurp.t * 60, slurp.ys.length - 1), i0 = Math.floor(at), i1 = Math.min(i0 + 1, slurp.ys.length - 1);
      const q = at / (slurp.ys.length - 1);
      window.scrollTo({ top: q >= 1 ? 0 : Math.max(0, mix(slurp.ys[i0], slurp.ys[i1], at - i0)), behavior: "instant" });
      L = Math.max(0, mix(slurp.ls[i0], slurp.ls[i1], at - i0));
      const k = Math.floor(clamp(L, 0, n - 1)), soft = Math.min(1, slurp.t * 2) * Math.min(1, (1 - q) * 8);
      for (let i = 0; i < 46 && k - i > 1; i++) dis[k - i] = w * 0.7 * soft * Math.sin(i * 0.3 - slurp.t * 15) * Math.exp(-i / 22);
      if (q >= 1) stopSlurp();
      moving = true;
    } else {
      const want = goal();
      // Jumped far down the page (a menu link): start growing just above the screen, not from the kitchen
      if (want - L > 900) L = want - 900;
      if (L - want > 1500) L = want + 1500;
      L += clamp((want - L) * (1 - Math.exp(-dt * 7)), -5400 * dt, 2100 * dt);
      if (Math.abs(want - L) < 0.4) L = want; else moving = true;
    }
    L = clamp(L, 0, n - 1);
    const dy = clamp(window.scrollY - lastY, -14, 14);
    lastY = window.scrollY;
    if (dy && !slurp) for (let i = 1; i < L; i++) if (!Z[i] && Y[i] > lastY - 100 && Y[i] < lastY + VH + 100) vel[i] -= dy * 0.006 * NY[i];
    if (swing()) moving = true;
    paint();
    if (moving) requestAnimationFrame(frame); else ticking = false;
  }

  let timer = 0, width = 0, height = 0;
  const start = () => {
    width = document.documentElement.clientWidth; height = document.documentElement.scrollHeight;
    const ok = build();
    layer.hidden = !ok;
    if (ok) { document.documentElement.classList.add("has-noodle"); if (slurp) beginSlurp(true); wake(); }
  };
  // Phones change the window's height while you scroll: only a new width or a longer page needs a new strand
  // (and not in the middle of scrolling, unless that goes on and on)
  let waiting = 0, scrolled = -1e9;
  const again = () => {
    window.clearTimeout(timer);
    waiting ||= performance.now();
    timer = window.setTimeout(() => {
      const now = performance.now();
      if (now - scrolled < 120 && now - waiting < 800) return again();
      waiting = 0;
      VH = window.innerHeight;
      if (document.documentElement.clientWidth !== width || Math.abs(document.documentElement.scrollHeight - height) > 2) start();
      else wake();
    }, 120);
  };
  window.addEventListener("resize", again);
  new ResizeObserver(again).observe(document.body);
  window.addEventListener("scroll", () => { scrolled = performance.now(); wake(); }, { passive: true });
  if (!still) {
    window.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") pluck(e.pageX, e.pageY); }, { passive: true });
    document.querySelector("[data-noodle-slurp]")?.addEventListener("click", () => { if (!slurp) beginSlurp(); });
    // Whoever scrolls or taps meanwhile takes over
    for (const k of ["wheel", "touchstart", "pointerdown", "keydown"]) window.addEventListener(k, () => { if (slurp) stopSlurp(); }, { passive: true });
  }
  start();
  document.fonts?.ready.then(start);
}
