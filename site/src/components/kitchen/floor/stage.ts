/*
 * The dining room drawn on a canvas, from the 3D pictures (art.ts): the room, the tables and chairs, whoever is
 * sitting at them, what's on the tables, and a ring in the color of how each one is doing. It's a still picture on
 * purpose, so nothing pulls at the eye during service: it's drawn again only when something about a table changes, and
 * whatever changed is simply where it belongs. Things further down the room are drawn over those behind them.
 */
import { LIFT, roomView } from "@/lib/floor.js";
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
  state: StateName; /** what they ordered, a picture for each plate */ dishes: string[]; /** its lamp up whatever its state (arranging the tables) */ lit?: boolean;
};
const BRIGHT = ["seated", "print", "next", "sent", "paid"]; // someone is there: the lamp over it is up
const SENT = ["next", "sent"]; // what the kitchen made is on the table
type View = ReturnType<typeof roomView>;

/** What's on the plate, from the dish's name */
export function dishFor(name: string): string {
  if (/salad|caesar|insalata|caprese|antipast/i.test(name)) return "salad";
  if (/tirami|cannoli|cake|cheesecake|gelato|spumoni|dessert/i.test(name)) return "tiramisu";
  if (/alfredo|carbonara|gnocchi|cream|vodka/i.test(name)) return "alfredo";
  if (/parm|chicken|veal|marsala|piccata|calamari|shrimp|salmon|steak|lasagna|eggplant|ravioli/i.test(name)) return "parm";
  return "pasta";
}

export class Stage {
  private c: CanvasRenderingContext2D;
  private back = document.createElement("canvas"); // the room itself, drawn once at the screen's size
  private soft = { warm: blob("255,190,105"), gold: blob("255,205,90"), blue: blob("120,175,255") };
  private stands: Stand[] = [];
  private shown = "";
  private scale = 1;

  constructor(private canvas: HTMLCanvasElement, private view: View, private art: Art) {
    this.c = canvas.getContext("2d")!;
    this.size();
  }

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
    this.paint();
  }

  /** The room as it is now: drawn again only if that's different */
  show(stands: Stand[]) {
    const now = JSON.stringify(stands);
    if (now === this.shown) return;
    this.shown = now; this.stands = stands;
    this.paint();
  }

  /* ---------- drawing ---------- */
  private paint() {
    const { c, art } = this, chef = this.view.inKitchen(890, 900), range = this.view.inKitchen(945, 890);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1; c.globalCompositeOperation = "source-over";
    c.drawImage(this.back, 0, 0);
    c.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    const lit = (f: Stand) => !!f.lit || BRIGHT.includes(f.state);

    // The pools of lamplight on the floor
    for (const f of this.stands) if (lit(f)) for (const t of f.tops) this.glow("warm", t.x + (f.shape === "table" ? 0 : t.turn === 180 ? -30 : t.turn === 0 ? 30 : 0), t.y, f.shape === "table" ? 165 : 175, 0.36);

    const all: { z: number; draw: () => void }[] = [], put = (z: number, draw: () => void) => { all.push({ z, draw }); };
    for (const f of this.stands) {
      const on = lit(f), piece = (name: string, x: number, y: number) => art.piece(c, on ? `${name}-lit` : name, x, y);
      f.tops.forEach((t, i) => {
        const name = `${f.shape}-${f.shape === "table" ? t.turn % 180 : t.turn}`;
        if (f.shape !== "table") { put(t.y - 98.6, () => piece(`${name}-base`, t.x, t.y)); put(t.y + 95, () => piece(`${name}-front`, t.x, t.y)); }
        put(t.y + i * 0.01, () => piece(`${name}-table`, t.x, t.y));
        if (f.shape !== "table" && on) { const [dx, dy] = candleAt(f.shape, t.turn); put(t.y + 0.5, () => this.glow("gold", t.x + dx, t.y + dy - 41, 34, 0.65)); }
      });
      put(Math.max(...f.tops.map((t) => t.y)) + 0.6, () => this.onTable(f)); // over every top, when tables are pushed together
      for (const q of f.chairs) {
        const turn = (Math.round(q.face / 90) * 90) % 360;
        put(q.y - 12, () => piece(`chair-${turn}-base`, q.x, q.y));
        if (turn === 0) put(q.y + 12, () => piece(`chair-${turn}-front`, q.x, q.y));
      }
      // The same faces at the same table each time
      f.guests.forEach((g, i) => put(g.y, () => art.cell(c, GUESTS[(i + Number(f.tables[0].replace(/\D/g, "") || 0) * 2) % GUESTS.length], ((Math.round(g.face / 45) % 8) + 8) % 8, g.x, g.y)));
    }
    put(chef.y, () => art.cell(c, "chef", 0, chef.x, chef.y));
    all.sort((a, b) => a.z - b.z).forEach((d) => d.draw());
    this.glow("blue", range.x - 17, range.y - 55, 24, 0.45); this.glow("blue", range.x + 17, range.y - 28, 24, 0.45);
  }

  /** What a table's state puts on it: its ring, and menus, plates or only the glasses at each guest's place */
  private onTable(f: Stand) {
    const { c, art } = this, eating = SENT.includes(f.state) && f.dishes.length > 0;
    if (f.state !== "free") this.ring(f);
    if (!BRIGHT.includes(f.state)) return;
    f.guests.forEach((g, i) => {
      const x = g.place.x, y = g.place.y - LIFT, side = g.face % 180 === 90 || (g.face % 90 !== 0 && f.top.round);
      if (f.state === "seated") { art.prop(c, side ? "menu-side" : "menu", x, y, 0.82); return; }
      if (eating) art.prop(c, f.dishes[i % f.dishes.length], x, y, 0.94);
      else if (f.state !== "paid") art.prop(c, side ? "setting-side" : "setting", x, y, 0.95);
      const a = ((g.face + 62) * Math.PI) / 180, gx = x + Math.sin(a) * 19, gy = y - Math.cos(a) * 15;
      art.prop(c, i % 3 === 1 ? "water" : "wine", gx, gy, 0.95);
    });
  }

  /** The ring around a table that's doing something, lit in its color: brightest when there's an order to print */
  private ring(f: Stand) {
    const { c } = this, { x, w, h, round } = f.top, y = f.top.y - LIFT;
    const trace = () => { c.beginPath(); if (round) c.arc(x, y, w / 2, 0, Math.PI * 2); else { c.moveTo(x, y - h / 2); c.arcTo(x + w / 2, y - h / 2, x + w / 2, y + h / 2, 7); c.arcTo(x + w / 2, y + h / 2, x - w / 2, y + h / 2, 7); c.arcTo(x - w / 2, y + h / 2, x - w / 2, y - h / 2, 7); c.arcTo(x - w / 2, y - h / 2, x + w / 2, y - h / 2, 7); c.closePath(); } };
    c.save();
    c.strokeStyle = LOOK[f.state].glow; c.lineJoin = "round"; c.lineCap = "round";
    c.globalCompositeOperation = "lighter";
    for (const [wide, a] of [[20, 0.07], [13, 0.12], [8, 0.2]]) { c.lineWidth = wide; c.globalAlpha = a * (f.state === "print" ? 1.5 : 0.75); trace(); c.stroke(); }
    c.globalCompositeOperation = "source-over";
    c.lineWidth = 3.6; c.globalAlpha = 0.95;
    if (f.state === "held") c.setLineDash([9, 8]);
    trace(); c.stroke();
    c.restore();
  }

  private glow(kind: keyof Stage["soft"], x: number, y: number, r: number, a: number) {
    this.c.globalCompositeOperation = "lighter"; this.c.globalAlpha = a;
    this.c.drawImage(this.soft[kind], x - r, y - r, r * 2, r * 2);
    this.c.globalCompositeOperation = "source-over"; this.c.globalAlpha = 1;
  }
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
