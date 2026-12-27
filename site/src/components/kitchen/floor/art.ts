/* The room's pictures (made in 3D: site/art/floor) and where each one is in its sheet (art.json) */
import where from "./art.json";

const files = import.meta.glob<string>("@/assets/floor/*.webp", { eager: true, query: "?url", import: "default" });
const url = (name: string) => files[Object.keys(files).find((f) => f.endsWith(`/${name}.webp`))!];

export type Sheet = { px: number; w: number; h: number; cols: number; x: number; y: number; names?: string[] };
const cells = where as unknown as Record<string, Sheet>;
const parts = where.pieces.at as unknown as Record<string, number[]>;
export const GUESTS = ["g1", "g2", "g3", "g4", "g5", "g6"];
const SHEETS = [...GUESTS, "server", "server-free", "chef", "props", "ticket"];

/** The pictures, once they're all here. Kept, so opening the room again is instant */
const loads = new Map<string, Promise<HTMLImageElement>>();
const load = (name: string) => {
  let p = loads.get(name);
  if (!p) {
    p = new Promise((yes, no) => { const i = new Image(); i.decoding = "async"; i.onload = () => yes(i); i.onerror = () => { loads.delete(name); no(new Error(`${name} didn't load`)); }; i.src = url(name); });
    loads.set(name, p);
  }
  return p;
};

export class Art {
  private constructor(private img: Record<string, HTMLImageElement>, readonly room: HTMLImageElement, readonly open: HTMLImageElement, readonly doorway: number[]) {}
  static async load(tall: boolean) {
    const name = tall ? "tall" : "room";
    const all = await Promise.all([name, `${name}-open`, "pieces", ...SHEETS].map(load));
    return new Art(Object.fromEntries(["pieces", ...SHEETS].map((n, i) => [n, all[i + 2]])), all[0], all[1], tall ? where["tall-open"] : where["room-open"]);
  }
  /** A piece of furniture ("booth-0-base") with its middle at x, y */
  piece(c: CanvasRenderingContext2D, name: string, x: number, y: number) {
    const p = parts[name], px = where.pieces.px;
    if (p) c.drawImage(this.img.pieces, p[0], p[1], p[2], p[3], x + p[4], y + p[5], p[2] / px, p[3] / px);
  }
  /** One picture from a sheet, with its own middle (or its feet) at x, y */
  cell(c: CanvasRenderingContext2D, sheet: string, i: number, x: number, y: number, size = 1) {
    const s = cells[sheet];
    c.drawImage(this.img[sheet], (i % s.cols) * s.w, Math.floor(i / s.cols) * s.h, s.w, s.h, x + s.x * size, y + s.y * size, (s.w / s.px) * size, (s.h / s.px) * size);
  }
  prop(c: CanvasRenderingContext2D, name: string, x: number, y: number, size = 1) { this.cell(c, "props", cells.props.names!.indexOf(name), x, y, size); }
}
