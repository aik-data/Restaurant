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

/** Where each letter of a word starts, and then where the word ends, at size 1: from the font itself, as Safari only says to the nearest whole pixel */
const spread = new Map<string, number[]>();
let rule: CanvasRenderingContext2D | null = null;
const FACE: Record<string, string> = { display: '400 200px "PF Display"', "display-italic": 'italic 400 200px "PF Display"', serif: '400 200px "PF Serif"', "serif-italic": 'italic 400 200px "PF Serif"', sans: '400 200px "PF Sans"', "sans-bold": '700 200px "PF Sans"' };
function lettersOf(font: string, word: string) {
  const key = font + "|" + word;
  let xs = spread.get(key);
  if (!xs) {
    rule ??= document.createElement("canvas").getContext("2d")!;
    rule.font = FACE[font];
    const wide = (x: string) => rule!.measureText(x).width / 200;
    // A letter starts where the word up to it ends, less its own width: that way it's pulled in toward the one before (the e in "Te")
    xs = [...Array.from({ length: word.length }, (_, i) => (i ? wide(word.slice(0, i + 1)) - wide(word[i]) : 0)), wide(word)];
    spread.set(key, xs);
  }
  return xs;
}

export function pagesToPdf(pages: HTMLElement[], fonts: Fonts, about: { title: string; flip?: "long" | "short" | "" }): Uint8Array {
  const pdf = makePdf({ ...about, fonts });
  const range = document.createRange();
  for (const page of pages) {
    // Safari gives places to the nearest pixel, and the preview is small: a pixel there is three or four on paper.
    // So each page is read at four times its size, and is as it was before anything shows on the screen
    const was = page.style.transform;
    page.style.transform = "scale(4)";
    const from = page.getBoundingClientRect(), k = from.width / page.offsetWidth;
    const pen = pdf.page(page.offsetWidth, page.offsetHeight);
    try { draw(page, pen, 1, null); } finally { page.style.transform = was; }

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
        const gap = px(cs.letterSpacing), space = lettersOf(font, " ")[1] * size + gap;
        // Where some letters are. At the start of a line, Safari also gives the end of the line before, with no width.
        // In a small preview a comma by itself can have none either: then the last one given is where it is
        const box = (i: number, to: number) => {
          range.setStart(node, i);
          range.setEnd(node, to);
          const all = [...range.getClientRects()], wide = all.filter((r) => r.width > 0);
          return wide.length ? wide : all.slice(-1);
        };
        // Too long for its box: cut short with dots, as on the screen
        if (cs.textOverflow === "ellipsis" && cs.overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1) {
          const [all] = box(0, text.length);
          if (!all) return;
          const start = place(all), long = (x: string) => lettersOf(font, x).at(-1)! * size + x.length * gap;
          if (start.x >= b.x + b.w - 1) return; // all of it is past the end
          let kept = text.trim();
          const whole = start.x + start.w <= b.x + b.w + 0.5; // a piece ahead of the one that's cut ("For ")
          while (!whole && kept && start.x + long(kept.trimEnd() + "…") > b.x + b.w) kept = kept.slice(0, -1);
          if (!whole) kept = kept.trimEnd() + "…";
          pen.text(font, size, color, kept, lettersOf(font, kept).slice(0, -1).map((v, i) => start.x + v * size + i * gap), start.y + above);
          return;
        }
        // The words, line by line (one broken at a hyphen is on two)
        const lines: { top: number; words: { at: number; text: string }[] }[] = [];
        const add = (top: number, at: number, word: string) => {
          const line = lines.at(-1);
          if (line && Math.abs(line.top - top) < 1) line.words.push({ at, text: word });
          else lines.push({ top, words: [{ at, text: word }] });
        };
        for (const m of text.matchAll(/\S+/g)) {
          const word = m[0], at = m.index, rects = box(at, at + word.length);
          if (!rects.length) continue;
          if (rects.every((r) => Math.abs(r.top - rects[0].top) < 1)) { add(rects[0].top, at, word); continue; }
          let from = 0, top = box(at, at + 1)[0]?.top ?? rects[0].top;
          for (let i = 1; i <= word.length; i++) {
            const now = i < word.length ? box(at + i, at + i + 1)[0]?.top ?? top : NaN;
            if (Math.abs(now - top) < 1) continue;
            add(top, at + from, word.slice(from, i));
            from = i;
            top = now;
          }
        }
        // Something else right before or after it on its line (a phone number in the middle of a sentence)
        const beside = (n: Node | null) => !!n && !(n instanceof HTMLBRElement);
        for (const [i, { words }] of lines.entries()) {
          const last = words[words.length - 1], a = box(words[0].at, words[0].at + words[0].text.length)[0], z = box(last.at, last.at + last.text.length).at(-1)!;
          const p = place(new DOMRect(Math.min(a.left, z.left), a.top, Math.max(a.right, z.right) - Math.min(a.left, z.left), a.height)); // turned over, it runs from right to left
          const set = words.map((w) => { const shown = caps ? w.text.toUpperCase() : w.text; return { ...w, shown, xs: lettersOf(font, shown).map((x, i) => x * size + i * gap) }; });
          // Each word after the one before, and the line as long as it is on the screen. A browser that rounds its
          // letters to whole pixels can be further off, in small print: that's left over at the end, not squeezed out of the gaps
          let end = 0;
          const starts = set.map((w, i) => { const x = i ? end + space : 0; end = x + w.xs[w.xs.length - 1]; return x; });
          const off = end > 0 ? p.w / end : 1, even = off < 1.2, fit = Math.min(1.015, Math.max(0.985, off));
          // What's left over goes to the outer end of a centered line, not where another piece of it follows
          const near = Number(i === lines.length - 1 && beside(node.nextSibling)) - Number(i === 0 && beside(node.previousSibling));
          const from = p.x + (p.w - end * fit) * (cs.textAlign === "center" ? 0.5 + near / 2 : cs.textAlign === "right" || cs.textAlign === "end" ? 1 : 0);
          set.forEach((w, i) => {
            const x = even ? from + starts[i] * fit : place(box(w.at, w.at + w.text.length)[0]).x;
            pen.text(font, size, color, w.shown, w.xs.slice(0, -1).map((v) => x + v * (even ? fit : 1)), p.y + above);
          });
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
