/*
 * A page on the screen, as a PDF. The browser has already laid it out (paper.css, MenuPages, CardPages),
 * so this only reads where everything ended up, letter by letter, and draws the same thing in a file of
 * the exact paper size. Safari on an iPad makes a page it prints bigger or smaller as it sees fit, and
 * adds the web address; a PDF it leaves alone.
 *
 * It draws what the printed pages are made of: words, boxes with their borders, plain and shaded
 * backgrounds, and drawings (an <svg> with <path>s). ::before and ::after aren't printed.
 * data-turn: upside down, for the far side of a card that stands up.
 */
import { makePdf, type Color } from "@/lib/pdf.js";
import type { Fonts } from "./fonts";

type Pen = ReturnType<ReturnType<typeof makePdf>["page"]>;
type Box = { x: number; y: number; w: number; h: number };

const colors = new Map<string, Color>();
let pot: CanvasRenderingContext2D | null = null;
/** Any color the browser knows, as red, green, blue and how solid */
function colorOf(css: string): Color {
  const known = colors.get(css);
  if (known) return known;
  pot ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
  pot.clearRect(0, 0, 1, 1);
  pot.fillStyle = "#000";
  pot.fillStyle = css;
  pot.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = pot.getImageData(0, 0, 1, 1).data;
  const c: Color = [r / 255, g / 255, b / 255, a / 255];
  colors.set(css, c);
  return c;
}
const px = (s: string) => parseFloat(s) || 0;
const fontOf = (cs: CSSStyleDeclaration) => {
  const italic = cs.fontStyle !== "normal" ? "-italic" : "";
  if (cs.fontFamily.includes("PF Display")) return "display" + italic;
  if (cs.fontFamily.includes("PF Serif")) return "serif" + italic;
  return Number(cs.fontWeight) >= 600 ? "sans-bold" : "sans";
};

/** Where each letter of a word starts, from the word's own start, at size 1: the same word is only measured once */
const spread = new Map<string, number[]>();

export function pagesToPdf(pages: HTMLElement[], fonts: Fonts, about: { title: string; flip?: "long" | "short" | "" }): Uint8Array {
  const pdf = makePdf({ ...about, fonts });
  const range = document.createRange();
  for (const page of pages) {
    const from = page.getBoundingClientRect(), k = from.width / page.offsetWidth; // the preview is shown smaller
    const pen = pdf.page(page.offsetWidth, page.offsetHeight);
    draw(page, pen, 1, null);

    function draw(el: Element, pen: Pen, solid: number, turn: { x: number; y: number } | null) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return;
      const place = (r: DOMRect): Box => {
        const b = { x: (r.left - from.left) / k, y: (r.top - from.top) / k, w: r.width / k, h: r.height / k };
        return turn ? { ...b, x: 2 * turn.x - b.x - b.w, y: 2 * turn.y - b.y - b.h } : b;
      };
      const b = place(el.getBoundingClientRect());
      const alpha = solid * Number(cs.opacity);
      const ink = (css: string): Color => { const [r, g, bl, a] = colorOf(css); return [r, g, bl, a * alpha]; };
      if (el instanceof SVGSVGElement) return drawing(el, pen, b, ink);
      if (el instanceof HTMLElement && el.dataset.turn !== undefined && !turn) {
        turn = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
        pen.save();
        pen.turn(turn.x, turn.y);
        inside();
        pen.restore();
      } else inside();

      function inside() {
        const r = px(cs.borderTopLeftRadius);
        const back = ink(cs.backgroundColor);
        if (back[3] > 0) pen.fill(b.x, b.y, b.w, b.h, r, back);
        if (cs.backgroundImage.startsWith("linear-gradient")) shaded(cs.backgroundImage, r);
        borders(r);
        const clip = cs.overflowX !== "visible" && el !== page;
        if (clip) { pen.save(); pen.clip(b.x, b.y, b.w, b.h, r); }
        for (const n of el.childNodes) {
          if (n.nodeType === Node.TEXT_NODE) letters(n as Text);
          else if (n.nodeType === Node.ELEMENT_NODE) draw(n as Element, pen, alpha, turn);
        }
        if (clip) pen.restore();
      }

      function borders(r: number) {
        const sides = (["Top", "Right", "Bottom", "Left"] as const).map((s) => ({ s, w: cs[`border${s}Style`] === "none" ? 0 : px(cs[`border${s}Width`]), color: cs[`border${s}Color`], style: cs[`border${s}Style`] }));
        if (!sides.some((x) => x.w)) return;
        const dash = (w: number, style: string) => (style === "dashed" ? [w * 3.5, w * 3] : style === "dotted" ? [0, w * 2.2] : []);
        const [t] = sides;
        if (sides.every((x) => x.w === t.w && x.color === t.color && x.style === t.style)) return pen.outline(b.x + t.w / 2, b.y + t.w / 2, b.w - t.w, b.h - t.w, Math.max(0, r - t.w / 2), ink(t.color), t.w, dash(t.w, t.style));
        for (const { s, w, color, style } of sides) {
          if (!w || ink(color)[3] === 0) continue;
          const y = s === "Top" ? b.y + w / 2 : b.y + b.h - w / 2, x = s === "Left" ? b.x + w / 2 : b.x + b.w - w / 2, c = ink(color), round = style === "dotted";
          if (s === "Top" || s === "Bottom") pen.line(b.x + (round ? w / 2 : 0), y, b.x + b.w, y, c, w, dash(w, style), round);
          else pen.line(x, b.y, x, b.y + b.h, c, w, dash(w, style), round);
        }
      }

      /** "linear-gradient(135deg, rgb(43, 32, 24), rgb(20, 16, 12))" */
      function shaded(css: string, r: number) {
        const parts = css.slice(16, -1).split(/,(?![^(]*\))/).map((x) => x.trim());
        const turned = /^(-?[\d.]+)deg$/.exec(parts[0]);
        const stops = (turned ? parts.slice(1) : parts).map((x, i, all) => { const at = / ([\d.]+)%$/.exec(x); return { at: at ? Number(at[1]) / 100 : i / (all.length - 1), color: ink(x.replace(/ [\d.]+%$/, "")) }; });
        const a = ((turned ? Number(turned[1]) : 180) * Math.PI) / 180, half = (Math.abs(b.w * Math.sin(a)) + Math.abs(b.h * Math.cos(a))) / 2;
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = Math.sin(a) * half, dy = -Math.cos(a) * half;
        pen.shade([cx - dx, cy - dy, cx + dx, cy + dy], stops, b.x, b.y, b.w, b.h, r);
      }

      function letters(node: Text) {
        const text = node.data;
        if (!text.trim()) return;
        const font = fontOf(cs), size = px(cs.fontSize), color = ink(cs.color), caps = cs.textTransform === "uppercase", f = fonts[font];
        // The line the letters stand on: browsers give a font's height above it in whole pixels
        const above = Math.round(f.ascent * size);
        for (const m of text.matchAll(/\S+/g)) {
          const word = m[0], at = m.index;
          range.setStart(node, at);
          range.setEnd(node, at + word.length);
          const rects = range.getClientRects();
          if (!rects.length) continue;
          const shown = caps ? word.toUpperCase() : word;
          if (rects.length === 1 || [...rects].every((r) => Math.abs(r.top - rects[0].top) < 1)) {
            const p = place(rects[0]), key = `${font}|${cs.letterSpacing === "normal" ? 0 : (px(cs.letterSpacing) / size).toFixed(4)}|${word}`;
            let xs = spread.get(key);
            if (!xs) {
              xs = Array.from(word, () => 0);
              for (let i = 1; i < word.length; i++) { range.setStart(node, at + i); range.setEnd(node, at + i + 1); const c = place(range.getBoundingClientRect()); xs[i] = (c.x - p.x) / size; }
              spread.set(key, xs);
            }
            pen.text(font, size, color, shown, xs.map((x) => p.x + x * size), p.y + above);
          } else {
            // Broken over two lines (at a hyphen): letter by letter
            for (let i = 0; i < word.length; i++) { range.setStart(node, at + i); range.setEnd(node, at + i + 1); const c = place(range.getBoundingClientRect()); pen.text(font, size, color, shown[i], [c.x], c.y + above); }
          }
        }
      }
    }
  }
  return pdf.bytes();
}

function drawing(svg: SVGSVGElement, pen: Pen, b: Box, ink: (css: string) => Color) {
  const v = svg.viewBox.baseVal, k = Math.min(b.w / v.width, b.h / v.height);
  const x = b.x + (b.w - v.width * k) / 2 - v.x * k, y = b.y + (b.h - v.height * k) / 2 - v.y * k;
  for (const p of svg.querySelectorAll("path")) {
    const cs = getComputedStyle(p);
    pen.path(p.getAttribute("d") || "", x, y, k, { fill: cs.fill === "none" ? null : ink(cs.fill), stroke: cs.stroke === "none" ? null : ink(cs.stroke), width: px(cs.strokeWidth) });
  }
}
