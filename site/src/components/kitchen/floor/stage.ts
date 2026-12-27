/*
 * The dining room acted out on a canvas, from the 3D pictures (art.ts). It's told how the room is now
 * (show) and works out what to act: a new party walks in from the front door and takes their seats, a
 * party that moves walks over, one that has left walks out; tables slide together with their chairs; the
 * lamp over a table comes up when it's in use; a printed ticket tumbles through the air to the kitchen's
 * printer and the chef turns around; ready plates come up on the pass, steaming, and the server fetches
 * them and carries them to the table. Things further down the room are drawn over those behind them.
 * With motion turned off on the device (still), everything is simply where it belongs.
 */
import { LIFT, roomView, route, serving, walkIn, walkOver } from "@/lib/floor.js";
import type { FloorShape } from "../api";
import { GUESTS, type Art } from "./art";
import { LOOK, type StateName } from "./look";

export type Point = { x: number; y: number };
export type Seated = Point & { face: number; place: Point };
export type Top = Point & { w: number; h: number; round: boolean };
/** A table as it's drawn (lib/floor.js furniture), with how it's doing */
export type Stand = Point & {
  key: string; tables: string[]; shape: FloorShape; w: number; h: number; top: Top;
  tops: (Point & { id: string; turn: number })[]; chairs: (Point & { key: string; face: number })[]; guests: Seated[];
  state: StateName; /** how far through its time the food is, 0 to 1 */ part: number; /** which party it is, "" for none */ party: string; dishes: string[]; /** its lamp up whatever its state (arranging the tables) */ lit?: boolean;
};
const bright = (f: Stand) => !!f.lit || BRIGHT.includes(f.state);
export type Plates = { id: number; status: "new" | "ready" | "served"; tables: string[]; dishes: string[] };
type View = ReturnType<typeof roomView>;
type Way = ReturnType<typeof route>;
type Draw = { z: number; draw: () => void };

const PACE = 170, SERVER_PACE = 235; // how fast people walk, in the room's units a second
const STRIDE = 90; // how far one round of the eight walking pictures goes
const BRIGHT = ["seated", "print", "cooking", "late", "ready", "served"];

type Guest = { look: string; at: Point; face: number; seat: Seated | null; stand: string; way: Way | null; gone: number; wait: number; sat: number; pose: number; next: number; alpha: number };
type Spot = { x: number; y: number; face: number; vx: number; vy: number; to: Point };
type Paper = { from: Point; to: Point; t: number; spin: number };
type Errand = { id: number; stand: string; dishes: string[]; leg: "fetch" | "carry" | "back"; d: number; ways: Record<"fetch" | "carry" | "back", Way>; pause: number };
type Bit = { x: number; y: number; vx: number; vy: number; life: number; age: number; size: number; kind: "steam" | "spark" };

/** What's on the plate, from the dish's name */
export function dishFor(name: string): string {
  if (/salad|caesar|insalata|caprese|antipast/i.test(name)) return "salad";
  if (/tirami|cannoli|cake|cheesecake|gelato|spumoni|dessert/i.test(name)) return "tiramisu";
  if (/alfredo|carbonara|gnocchi|cream|vodka/i.test(name)) return "alfredo";
  if (/parm|chicken|veal|marsala|piccata|calamari|shrimp|salmon|steak|lasagna|eggplant|ravioli/i.test(name)) return "parm";
  return "pasta";
}
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);
const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 2;

export class Stage {
  private c: CanvasRenderingContext2D;
  private back = document.createElement("canvas"); // the room itself, drawn once at the screen's size
  private soft = { warm: blob("255,190,105"), steam: blob("255,255,255"), gold: blob("255,205,90"), blue: blob("120,175,255"), shade: blob("0,0,0") };
  private stands: Stand[] = [];
  private lamps = new Map<string, number>();
  private tops = new Map<string, Spot>();
  private chairs = new Map<string, Spot>();
  private guests = new Map<string, Guest>();
  private pass = new Map<number, { dishes: string[]; up: number }>(); // plates waiting on the pass, and how far they've come up
  private papers: Paper[] = [];
  private errands: Errand[] = [];
  private bits: Bit[] = [];
  private known: Map<number, Plates["status"]> | null = null;
  private door = 0; private printer = 0; private chef = { turn: 0 };
  private clock = 0; private last = 0; private raf = 0; private scale = 1; private odd = false; private dirty = true;
  private kitchen: { pass: Point; printer: Point; chef: Point; pot: Point; range: Point };

  constructor(private canvas: HTMLCanvasElement, private view: View, private art: Art, private still: boolean) {
    this.c = canvas.getContext("2d")!;
    const k = view.inKitchen;
    this.kitchen = { pass: k(850, 829), printer: k(794, 853), chef: k(890, 900), pot: k(928, 877), range: k(945, 890) };
    this.size();
    if (!still) this.raf = requestAnimationFrame(this.frame);
  }
  stop() { cancelAnimationFrame(this.raf); this.raf = 0; }

  /** Fits the canvas to its place on the screen */
  size() {
    const wide = this.canvas.clientWidth || 600, w = Math.round(Math.min(2000, wide * Math.min(3, Math.max(1, window.devicePixelRatio || 1)))), h = Math.round((w * this.view.h) / this.view.w);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.scale = w / this.view.w;
    this.back.width = w; this.back.height = h;
    const b = this.back.getContext("2d")!;
    b.drawImage(this.art.room, 0, 0, w, h);
    // Evening: the room is dimmer away from the lamps, so the tables in use stand out
    const g = b.createRadialGradient(w / 2, h * 0.46, h * 0.2, w / 2, h * 0.5, h * 0.8);
    g.addColorStop(0, "rgba(14,10,18,.16)"); g.addColorStop(1, "rgba(10,7,14,.5)");
    b.fillStyle = g; b.fillRect(0, 0, w, h);
    this.dirty = true;
    if (this.still) this.paint();
  }

  /** The room as it is now */
  show(stands: Stand[], plates: Plates[]) {
    const first = this.known === null, calm = this.still || first;
    this.stands = stands;
    // The same people under another name (an order saved first, then "Seated" tapped): nobody gets up
    const parties = new Set(stands.map((f) => f.party));
    for (const f of stands) if (f.party && ![...this.guests.keys()].some((id) => id.startsWith(`${f.party}-`))) {
      for (const [id, g] of [...this.guests]) if (!g.gone && f.tables.includes(g.stand) && !parties.has(id.slice(0, id.lastIndexOf("-")))) { this.guests.delete(id); this.guests.set(`${f.party}-${id.slice(id.lastIndexOf("-") + 1)}`, g); }
    }
    const tops = new Set<string>(), chairs = new Set<string>(), sitting = new Set<string>();
    const place = (map: Map<string, Spot>, id: string, p: Point, face: number) => {
      const was = map.get(id);
      if (!was || calm) map.set(id, { x: p.x, y: p.y, face, vx: 0, vy: 0, to: { x: p.x, y: p.y } });
      else { was.to = { x: p.x, y: p.y }; was.face = face; }
    };
    for (const f of stands) {
      for (const t of f.tops) { tops.add(t.id); place(this.tops, t.id, t, t.turn); if (!this.lamps.has(t.id) || calm) this.lamps.set(t.id, bright(f) ? 1 : 0); }
      for (const c of f.chairs) { chairs.add(c.key); place(this.chairs, c.key, c, c.face); }
      f.guests.forEach((g, i) => { const id = `${f.party}-${i}`; sitting.add(id); this.seat(id, g, f, i, calm); });
    }
    for (const id of this.tops.keys()) if (!tops.has(id)) this.tops.delete(id);
    for (const id of this.chairs.keys()) if (!chairs.has(id)) this.chairs.delete(id);
    // Those who've gone walk back out of the front door
    let n = 0;
    for (const [id, g] of this.guests) {
      if (sitting.has(id) || g.gone) continue;
      if (calm || !g.seat) { this.guests.delete(id); continue; }
      const table = this.tableAt(g.stand) ?? { x: g.at.x, y: g.at.y };
      g.way = route([...walkIn(g.seat, table, this.view)].reverse()); g.gone = 1; g.sat = 0; g.wait = n++ * 0.28;
    }
    this.food(plates, calm);
    this.dirty = true;
    if (this.still) this.paint();
  }
  private tableAt(id: string) { return this.stands.find((f) => f.tables.includes(id)); }

  private seat(id: string, seat: Seated, f: Stand, i: number, calm: boolean) {
    const was = this.guests.get(id), stand = f.tables[0];
    if (!was || was.gone) {
      const look = GUESTS[(i + Number(f.tables[0].replace(/\D/g, "") || 0) * 2) % GUESTS.length];
      const fresh: Guest = { look, at: { x: seat.x, y: seat.y }, face: seat.face, seat, stand, way: null, gone: 0, wait: 0, sat: 1, pose: 0, next: 2 + i * 0.7 + Math.random() * 4, alpha: 1 };
      if (!calm) {
        const p = walkIn(seat, f, this.view), side = (i % 2 ? 1 : -1) * 13;
        p[1].x += side; p[2].x += side; p[3].x += side;
        fresh.way = route(p); fresh.at = { x: p[0].x, y: p[0].y }; fresh.sat = 0; fresh.alpha = 0; fresh.wait = 0.25 + i * 0.42;
      }
      this.guests.set(id, fresh);
      return;
    }
    if (was.seat && !near(was.seat, seat)) {
      const from = this.tableAt(was.stand) ?? f;
      if (calm) { was.at = { x: seat.x, y: seat.y }; was.face = seat.face; was.way = null; was.sat = 1; }
      // Just shuffling over (tables pushed together), or off to another table
      else if (was.stand === stand || f.tables.includes(was.stand)) { was.way = route([{ ...was.at }, { x: seat.x, y: seat.y }]); was.sat = 0; was.wait = 0; }
      else { was.way = route([{ ...was.at }, ...walkOver(was.at, from, seat, f, this.view).slice(1)]); was.sat = 0; was.wait = i * 0.3; }
    }
    was.seat = seat; was.stand = stand;
  }

  /** The tickets: a new one flies to the printer, a ready one comes up on the pass, a served one goes out */
  private food(plates: Plates[], calm: boolean) {
    const was = this.known;
    this.known = new Map(plates.map((p) => [p.id, p.status]));
    for (const p of plates) {
      const before = was?.get(p.id), f = this.stands.find((s) => s.tables.some((t) => p.tables.includes(t)));
      if (p.status === "ready" && !this.pass.has(p.id)) { this.pass.set(p.id, { dishes: p.dishes.slice(0, 4), up: calm ? 1 : 0 }); if (!calm) this.chef.turn = 2.2; }
      if (calm) continue;
      if (was && before === undefined && p.status === "new") {
        const q = this.kitchen.printer;
        if (f) this.papers.push({ from: { x: f.top.x, y: f.top.y - LIFT }, to: { x: q.x, y: q.y - 46 }, t: 0, spin: Math.random() * 16 }); else this.arrive();
      }
      if (p.status === "served" && before && before !== "served" && f) {
        const to = serving(f, this.view);
        this.errands.push({ id: p.id, stand: f.tables[0], dishes: p.dishes, leg: "fetch", d: 0, pause: 0, ways: { fetch: route(to.fetch), carry: route(to.carry), back: route(to.back) } });
      }
    }
    // Plates stay on the pass until the server picks them up
    for (const id of this.pass.keys()) if (this.known.get(id) !== "ready" && !this.errands.some((e) => e.id === id && e.leg === "fetch")) this.pass.delete(id);
  }
  private arrive() { this.printer = 1.8; this.chef.turn = 1.7; }

  private frame = (at: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const busy = this.papers.length > 0 || this.errands.length > 0 || this.sliding() || [...this.guests.values()].some((g) => g.way);
    // Quietly between things: half as many pictures a second is plenty for candles and steam
    this.odd = !this.odd;
    if (!busy && !this.dirty && this.odd) return;
    const dt = Math.min(0.05, this.last ? (at - this.last) / 1000 : 0.016);
    this.last = at; this.clock += dt; this.dirty = false;
    this.step(dt);
    this.paint();
  };
  private sliding() { for (const m of [this.tops, this.chairs]) for (const s of m.values()) if (!near(s, s.to) || Math.abs(s.vx) + Math.abs(s.vy) > 3) return true; return false; }

  private step(dt: number) {
    for (const f of this.stands) for (const t of f.tops) {
      const on = bright(f) ? 1 : 0, was = this.lamps.get(t.id) ?? 0;
      this.lamps.set(t.id, was + (on - was) * Math.min(1, dt * 2.6));
    }
    for (const m of [this.tops, this.chairs]) for (const s of m.values()) for (const [p, v] of [["x", "vx"], ["y", "vy"]] as const) {
      s[v] += ((s.to[p] - s[p]) * 62 - s[v] * 12.5) * dt; s[p] += s[v] * dt;
    }
    let atDoor = false;
    for (const [id, g] of this.guests) {
      if (g.wait > 0) { g.wait -= dt; if (g.wait < 0.3 && !g.gone && g.alpha === 0) atDoor = true; continue; }
      if (g.way) {
        const w = g.way as Way & { d?: number };
        w.d = Math.min(w.length, (w.d ?? 0) + PACE * dt);
        const p = w.at(w.d);
        g.at = { x: p.x, y: p.y }; g.face = p.face;
        if (g.gone) g.alpha = Math.min(1, (w.length - w.d) / 40); else if (g.alpha < 1) g.alpha = Math.min(1, g.alpha + dt * 5);
        if (Math.hypot(p.x - this.view.at(525, 0).x, p.y - 50) < 95) atDoor = true;
        if (w.d >= w.length) { g.way = null; if (g.gone) { this.guests.delete(id); continue; } g.at = { x: g.seat!.x, y: g.seat!.y }; g.face = g.seat!.face; }
      } else {
        g.sat = Math.min(1, g.sat + dt * 4);
        if ((g.next -= dt) < 0) {
          const eating = this.tableAt(g.stand)?.state === "served";
          g.pose = g.pose ? 0 : eating && Math.random() < 0.7 ? 3 : Math.random() < 0.5 ? 1 : 2;
          g.next = g.pose === 0 ? (eating ? 0.8 + Math.random() * 1.6 : 1.5 + Math.random() * 5) : g.pose === 3 ? 0.7 : 1.2 + Math.random() * 2;
        }
      }
    }
    this.door += ((atDoor ? 1 : 0) - this.door) * Math.min(1, dt * 7);
    this.printer = Math.max(0, this.printer - dt); this.chef.turn = Math.max(0, this.chef.turn - dt);
    for (const p of this.pass.values()) p.up = Math.min(1, p.up + dt * 1.6);
    for (const p of this.papers) {
      p.t += dt / 1.55;
      const q = this.inAir(p);
      for (let i = 0; i < 2; i++) this.bits.push({ x: q.x + (Math.random() - 0.5) * 16, y: q.y + (Math.random() - 0.5) * 20, vx: (Math.random() - 0.5) * 26, vy: 12 + Math.random() * 26, life: 0.55 + Math.random() * 0.6, age: 0, size: 2 + Math.random() * 3.4, kind: "spark" });
      if (p.t >= 1) this.arrive();
    }
    this.papers = this.papers.filter((p) => p.t < 1);
    this.serve(dt);
    // Steam over the pot, the plates on the pass and food that's just been put down
    const puff = (x: number, y: number, rate: number, size: number) => { if (Math.random() < rate * dt) this.bits.push({ x: x + (Math.random() - 0.5) * 12, y, vx: (Math.random() - 0.5) * 7, vy: -16 - Math.random() * 12, life: 1.7 + Math.random(), age: 0, size, kind: "steam" }); };
    puff(this.kitchen.pot.x, this.kitchen.pot.y - 46, 6, 15);
    for (const [, spots] of this.onPass()) for (const p of spots) puff(p.x, p.y - 6, 2.6, 11);
    for (const f of this.stands) if (f.state === "served" && !this.coming(f)) for (const g of f.guests) puff(g.place.x, g.place.y - LIFT - 5, 0.8, 9);
    for (const b of this.bits) { b.age += dt; b.x += b.vx * dt; b.y += b.vy * dt; if (b.kind === "steam") b.vx += Math.sin(this.clock * 2 + b.y * 0.05) * 9 * dt; }
    this.bits = this.bits.filter((b) => b.age < b.life);
  }

  /** The server: one errand at a time, unless there's a second table to carry to */
  private serve(dt: number) {
    const e = this.errands[0];
    if (!e) return;
    if (e.pause > 0) { e.pause -= dt; if (e.pause <= 0) this.next(e); return; }
    // With more plates waiting, straight back to the pass for them
    if (e.leg === "back" && this.errands.length > 1 && e.d > 40) e.d += SERVER_PACE * 0.35 * dt;
    e.d += SERVER_PACE * dt;
    if (e.d >= e.ways[e.leg].length) { e.d = e.ways[e.leg].length; e.pause = e.leg === "back" ? 0.01 : 0.45; if (e.leg === "carry") this.sparkle(e.stand); }
  }
  private next(e: Errand) {
    if (e.leg === "back") { this.errands.shift(); return; }
    if (e.leg === "fetch") this.pass.delete(e.id);
    e.leg = e.leg === "fetch" ? "carry" : "back"; e.d = 0; e.pause = 0;
  }
  private sparkle(id: string) {
    const f = this.tableAt(id);
    if (f) for (const g of f.guests) for (let i = 0; i < 7; i++) { const a = Math.random() * 6.28; this.bits.push({ x: g.place.x, y: g.place.y - LIFT, vx: Math.cos(a) * 40, vy: Math.sin(a) * 26 - 12, life: 0.5 + Math.random() * 0.4, age: 0, size: 2 + Math.random() * 2.6, kind: "spark" }); }
  }
  /** Is the food for this table still on its way over? */
  private coming(f: Stand) { return this.errands.some((e) => f.tables.includes(e.stand) && e.leg !== "back"); }
  private onPass(): [{ dishes: string[]; up: number }, Point[]][] {
    let i = 0;
    return [...this.pass.values()].flatMap((p) => {
      const spots: Point[] = [];
      for (let k = 0; k < Math.min(p.dishes.length, 2) && i < 4; k++, i++) { const off = -24 + i * 27; spots.push({ x: this.kitchen.pass.x + off * 0.9, y: this.kitchen.pass.y - off * 0.434 - 39 }); }
      return spots.length ? [[p, spots] as [typeof p, Point[]]] : [];
    });
  }
  /** Where a ticket is in its flight: up off the table, over the room, down into the printer. up: how high */
  private inAir(p: Paper) {
    const t = ease(p.t), far = Math.hypot(p.to.x - p.from.x, p.to.y - p.from.y), up = Math.sin(Math.PI * Math.min(1, p.t * 1.02)) * (80 + far * 0.2);
    return { x: p.from.x + (p.to.x - p.from.x) * t, y: p.from.y + (p.to.y - p.from.y) * t - up, up };
  }

  /* ---------- drawing ---------- */
  private paint() {
    const { c, art } = this, k = this.kitchen, now = this.clock, flick = (n: number) => (this.still ? 1 : 0.86 + 0.09 * Math.sin(now * 9.1 + n * 2.3) + 0.05 * Math.sin(now * 23.7 + n));
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1; c.globalCompositeOperation = "source-over";
    c.drawImage(this.back, 0, 0);
    c.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    if (this.door > 0.02) { const [x, y, w, h] = art.doorway; c.globalAlpha = this.door; c.drawImage(art.open, x, y, w, h); c.globalAlpha = 1; this.glow("blue", x + w / 2, 110, 120, 0.22 * this.door); }

    // The pools of lamplight on the floor
    for (const f of this.stands) for (const t of f.tops) {
      const on = this.lamps.get(t.id) ?? 0, p = this.tops.get(t.id)!, side = f.shape === "table" ? 165 : 175;
      if (on > 0.02) this.glow("warm", p.x + (f.shape === "table" ? 0 : t.turn === 180 ? -30 : t.turn === 0 ? 30 : 0), p.y, side, 0.36 * on);
    }

    const all: Draw[] = [], put = (z: number, draw: () => void) => { all.push({ z, draw }); };
    /** A piece unlit, crossfaded to the same under its lamp */
    const lit = (name: string, x: number, y: number, on: number) => {
      if (on < 0.98) art.piece(c, name, x, y);
      if (on > 0.02) { c.globalAlpha = Math.min(1, on); art.piece(c, `${name}-lit`, x, y); c.globalAlpha = 1; }
    };
    for (const f of this.stands) {
      f.tops.forEach((t, i) => {
        const p = this.tops.get(t.id)!, on = this.lamps.get(t.id) ?? 0, name = `${f.shape}-${f.shape === "table" ? t.turn % 180 : t.turn}`;
        if (f.shape !== "table") { put(p.y - 98.6, () => lit(`${name}-base`, p.x, p.y, on)); put(p.y + 95, () => lit(`${name}-front`, p.x, p.y, on)); }
        put(p.y + i * 0.01, () => lit(`${name}-table`, p.x, p.y, on));
        if (f.shape !== "table" && on > 0.02) {
          const [dx, dy] = candleAt(f.shape, t.turn);
          put(p.y + 0.5, () => { this.glow("gold", p.x + dx, p.y + dy - 41, 34, 0.75 * on * flick(p.y)); });
        }
      });
      put(Math.max(...f.tops.map((t) => this.tops.get(t.id)!.y)) + 0.6, () => this.onTable(f)); // over every top, when tables are pushed together
      for (const q of f.chairs) {
        const s = this.chairs.get(q.key)!, on = this.lamps.get(f.tops[0].id) ?? 0, turn = Math.round(s.face / 90) * 90 % 360;
        put(s.y - 12, () => lit(`chair-${turn}-base`, s.x, s.y, on));
        if (turn === 0) put(s.y + 12, () => lit(`chair-${turn}-front`, s.x, s.y, on));
      }
    }
    for (const g of this.guests.values()) put(g.at.y, () => this.guest(g));
    const e = this.errands[0];
    if (e) {
      const w = e.ways[e.leg], p = w.at(e.d), full = e.leg === "carry" || (e.leg === "fetch" && e.pause > 0 && e.pause < 0.2), walk = e.pause > 0 ? 0 : Math.floor((e.d / STRIDE) * 8) % 8;
      put(p.y, () => { this.shade(p.x, p.y, 1); art.cell(c, full ? "server" : "server-free", this.facing(p.face) * 8 + walk, p.x, p.y); });
    }
    // The kitchen: the chef at the range, the flames, the plates on the pass
    put(k.chef.y, () => art.cell(c, "chef", this.chef.turn > 0 ? 7 : this.still ? 0 : Math.floor(now * 5.5) % 6, k.chef.x, k.chef.y));
    all.sort((a, b) => a.z - b.z).forEach((d) => d.draw());
    this.glow("blue", k.range.x - 17, k.range.y - 55, 24, 0.5 * flick(1)); this.glow("blue", k.range.x + 17, k.range.y - 28, 24, 0.5 * flick(4));
    for (const [p, spots] of this.onPass()) for (const [i, s] of spots.entries()) {
      const up = ease(p.up);
      this.glow("gold", s.x, s.y, 38, (0.42 + (this.still ? 0 : 0.2 * Math.sin(now * 4))) * up);
      c.globalAlpha = up; art.prop(c, p.dishes[i], s.x, s.y - (1 - up) * 26, 1.02); c.globalAlpha = 1;
    }
    if (this.printer > 0 || this.papers.some((p) => p.t > 0.85)) {
      this.glow("gold", k.printer.x, k.printer.y - 46, 42, 0.75 * Math.min(1, this.printer || 0.6));
      // The paper coming out of the printer
      const out = Math.min(1, (1.8 - this.printer) * 2.2), fade = Math.min(1, this.printer * 2);
      if (this.printer > 0) { c.globalAlpha = fade; c.fillStyle = "#FFFDF5"; c.save(); c.translate(k.printer.x, k.printer.y - 48); c.rotate(-0.45); c.fillRect(-7, -20 * out, 14, 20 * out); c.fillStyle = "#8a8178"; for (let i = 1; i < 5; i++) if (out > i / 5) c.fillRect(-5, -20 * out + i * 3.6, 6 + (i % 3) * 2, 1.2); c.restore(); c.globalAlpha = 1; }
    }
    for (const b of this.bits) {
      const t = b.age / b.life;
      if (b.kind === "steam") { const r = b.size * (0.6 + t * 1.5); c.globalAlpha = 0.17 * Math.sin(Math.PI * t); c.drawImage(this.soft.steam, b.x - r, b.y - r, r * 2, r * 2); }
      else this.glow("gold", b.x, b.y, b.size * 2 * (1 - t * 0.5), 0.95 * (1 - t));
    }
    c.globalAlpha = 1;
    for (const p of this.papers) {
      const q = this.inAir(p), high = Math.sin(Math.PI * p.t), size = 0.8 + high * 1.05 - (p.t > 0.86 ? (p.t - 0.86) * 4 : 0);
      this.shade(q.x + 10, q.y + q.up + 34, 1.1 - high * 0.35, 0.34);
      this.glow("warm", q.x, q.y, 78 * size, 0.5);
      if (size > 0.05) art.cell(c, "ticket", Math.floor(p.spin + p.t * 26) % 16, q.x, q.y, size);
    }
  }

  private guest(g: Guest) {
    const { c, art } = this, seated = g.sat > 0 && !g.way, d = (g.way as (Way & { d?: number }) | null)?.d ?? 0;
    if (g.alpha <= 0) return;
    if (!seated || g.sat < 1) {
      c.globalAlpha = g.alpha * (seated ? 1 - g.sat : 1);
      this.shade(g.at.x, g.at.y, 1, 0.42 * c.globalAlpha); art.cell(c, g.look, this.facing(g.face) * 8 + (g.way ? Math.floor((d / STRIDE) * 8) % 8 : 0), g.at.x, g.at.y);
    }
    if (seated) { c.globalAlpha = g.alpha * g.sat; art.cell(c, g.look, (8 + g.pose) * 8 + this.facing(g.face), g.at.x, g.at.y); }
    c.globalAlpha = 1;
  }

  /** What a table's state puts on it: its ring, and menus, glasses or plates at each guest's place */
  private onTable(f: Stand) {
    const { c, art } = this, moving = f.tops.some((t) => !near(this.tops.get(t.id)!, t));
    if (f.state !== "free" && !moving) this.ring(f);
    if (!BRIGHT.includes(f.state)) return;
    const late = f.state === "served" && this.coming(f), here = f.guests.filter((_, i) => { const g = this.guests.get(`${f.party}-${i}`); return g && !g.way; });
    here.forEach((g, i) => {
      const x = g.place.x, y = g.place.y - LIFT, side = g.face % 180 === 90 || (g.face % 90 !== 0 && f.top.round);
      if (f.state === "seated") { art.prop(c, side ? "menu-side" : "menu", x, y, 0.82); return; }
      if (f.state === "served" && !late) art.prop(c, f.dishes[i % Math.max(1, f.dishes.length)] ?? "pasta", x, y, 0.94);
      else art.prop(c, side ? "setting-side" : "setting", x, y, 0.95);
      const a = ((g.face + 62) * Math.PI) / 180, gx = x + Math.sin(a) * 19, gy = y - Math.cos(a) * 15;
      art.prop(c, i % 3 === 1 ? "water" : "wine", gx, gy, 0.95);
    });
  }

  /** The ring around a table that's doing something: lit in its color, and filling up while the food cooks */
  private ring(f: Stand) {
    const { c } = this, { x, w, h, round } = f.top, y = f.top.y - LIFT, color = LOOK[f.state].glow, busy = f.state === "print" || f.state === "ready" || f.state === "late";
    const beat = busy && !this.still ? 0.62 + 0.38 * Math.sin(this.clock * (f.state === "late" ? 5.4 : 3.6)) : 1, long = round ? Math.PI * w : 2 * (w + h) - 14;
    const trace = () => { c.beginPath(); if (round) c.arc(x, y, w / 2, -Math.PI / 2, Math.PI * 1.5); else { c.moveTo(x, y - h / 2); c.arcTo(x + w / 2, y - h / 2, x + w / 2, y + h / 2, 7); c.arcTo(x + w / 2, y + h / 2, x - w / 2, y + h / 2, 7); c.arcTo(x - w / 2, y + h / 2, x - w / 2, y - h / 2, 7); c.arcTo(x - w / 2, y - h / 2, x + w / 2, y - h / 2, 7); c.closePath(); } };
    c.save();
    c.strokeStyle = color; c.lineJoin = "round"; c.lineCap = "round";
    c.globalCompositeOperation = "lighter";
    for (const [wide, a] of [[20, 0.07], [13, 0.12], [8, 0.2]]) { c.lineWidth = wide; c.globalAlpha = a * (busy ? 0.5 + beat : 0.75); trace(); c.stroke(); }
    c.globalCompositeOperation = "source-over";
    c.lineWidth = 3.6; c.globalAlpha = f.state === "cooking" ? 0.32 : 0.95;
    if (f.state === "held") c.setLineDash([9, 8]);
    trace(); c.stroke();
    if (f.state === "cooking") { c.globalAlpha = 1; c.lineWidth = 4.6; c.setLineDash([Math.max(0.03, Math.min(1, f.part)) * long, long * 2]); trace(); c.stroke(); }
    c.restore();
  }

  private facing(face: number) { return ((Math.round(face / 45) % 8) + 8) % 8; }
  private glow(kind: keyof Stage["soft"], x: number, y: number, r: number, a: number) {
    if (a <= 0 || r <= 0) return;
    this.c.globalCompositeOperation = "lighter"; this.c.globalAlpha = Math.min(1, a);
    this.c.drawImage(this.soft[kind], x - r, y - r, r * 2, r * 2);
    this.c.globalCompositeOperation = "source-over"; this.c.globalAlpha = 1;
  }
  private shade(x: number, y: number, size: number, a = 0.42) { const was = this.c.globalAlpha; this.c.globalAlpha = a; this.c.drawImage(this.soft.shade, x - 27 * size, y - 13 * size, 58 * size, 30 * size); this.c.globalAlpha = was; }
}

/** Where a booth's candle stands, from its middle */
function candleAt(shape: FloorShape, turn: number): [number, number] {
  const x = shape === "booth" ? -72 : -12, a = (turn * Math.PI) / 180;
  return [Math.round(x * Math.cos(a)), Math.round(x * Math.sin(a))];
}
/** A soft round light, drawn once and used everywhere */
function blob(rgb: string) {
  const b = document.createElement("canvas"); b.width = b.height = 128;
  const c = b.getContext("2d")!, g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, `rgba(${rgb},1)`); g.addColorStop(0.3, `rgba(${rgb},.5)`); g.addColorStop(0.65, `rgba(${rgb},.12)`); g.addColorStop(1, `rgba(${rgb},0)`);
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  return b;
}
