/*
 * The menu as a map (What's selling, Menu map): every dish a tile, as big as what it sold, colored
 * by whether it sold more or fewer than the stretch before (teal up, tomato down, gray about the
 * same: checked for color blindness, and each tile says its change too). A computer groups the
 * tiles by menu section; a phone has room for the biggest ones. Tapping a tile opens the dish's page.
 * The shapes are lib/treemap.js; "Every dish" has the same numbers as a list.
 */
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { dollars } from "@/lib/insights.js";
import { treemap } from "@/lib/treemap.js";
import { useWidth } from "./insight-ui";

export type MapDish = { name: string; section: string; qty: number; amount: number; before: number; store: number; online: number; change: number | null };
type Box = { x: number; y: number; w: number; h: number };
type Tile = Box & { dish: MapDish };
type Head = Box & { title: string; value: number };
/** The smallest words on a tile, in rem */
const SMALL = 0.9;

/** Down a lot, down, about the same, up, up a lot: ink reads on all of them */
const TONES = [
  { upTo: -0.25, color: "#D4917F", label: "Down a lot" },
  { upTo: -0.08, color: "#EBCCC3", label: "Down" },
  { upTo: 0.08, color: "#E9E3DA", label: "About the same" },
  { upTo: 0.25, color: "#B8DED9", label: "Up" },
  { upTo: Infinity, color: "#66B9AF", label: "Up a lot" },
];
const toneOf = (change: number | null) => (change == null ? "#ffffff" : TONES.find((t) => change < t.upTo)!.color);
const pct = (change: number) => { const n = Math.round(Math.abs(change) * 100); return n === 0 ? "same" : `${change > 0 ? "▲" : "▼"} ${n}%`; };
const inWords = (d: MapDish) => d.change == null ? (d.before ? `${d.before} before` : "none before") : Math.round(d.change * 100) === 0 ? "the same as before" : `${d.change > 0 ? "up" : "down"} ${Math.round(Math.abs(d.change) * 100)}% from ${d.before}`;

/** How many lines a name takes in a tile this wide (letters are about half as wide as they're tall); Infinity: a word is too long */
function lines(text: string, width: number, size: number) {
  let n = 1, used = 0;
  for (const w of text.split(/\s+/)) {
    const long = w.length * size * 0.56;
    if (long > width) return Infinity;
    if (used && used + size * 0.28 + long > width) { n++; used = long; } else used += (used ? size * 0.28 : 0) + long;
  }
  return n;
}

export default function MenuMap({ dishes, by, onDish, onRest }: { dishes: MapDish[]; by: "qty" | "amount"; onDish: (name: string) => void; onRest: () => void }) {
  const [box, width] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState("");
  const rem = typeof window === "undefined" ? 17 : parseFloat(getComputedStyle(document.documentElement).fontSize) || 17;
  const grouped = width >= 760;
  const height = grouped ? Math.round(Math.max(34 * rem, Math.min(width * 0.74, 50 * rem))) : Math.round(Math.max(width * 2, 38 * rem));
  const { tiles, heads, left, most } = useMemo(() => layout(dishes, by, width, height, rem, grouped), [dishes, by, width, height, rem, grouped]);
  const shown = dishes.find((d) => d.name === at);
  return (
    <div>
      <ul aria-label="What the colors mean" className="m-0 mb-3 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-[0.92rem] text-ink-soft">
        {TONES.map((t) => <li key={t.label} className="inline-flex items-center gap-2"><span aria-hidden="true" className="size-4.5 rounded-[4px]" style={{ background: t.color }} />{t.label}</li>)}
        <li className="inline-flex items-center gap-2"><span aria-hidden="true" className="size-4.5 rounded-[4px] border border-dashed border-ink/45 bg-white" />Too few before to say</li>
      </ul>
      {/* The readout: the tile pointed at (a tap opens the dish) */}
      <p aria-hidden="true" className="m-0 mb-3 hidden min-h-12 items-center rounded-lg bg-paper px-3.5 py-2 text-[1rem] text-ink-soft room-md:flex">
        {shown ? <span><strong className="text-ink">{shown.name}</strong>: {shown.qty.toLocaleString("en-US")} sold, {dollars(shown.amount)}, {inWords(shown)}. {shown.store} in store, {shown.online} online.</span> : "The bigger the tile, the more it sold. Tap a dish for its own page."}
      </p>
      <div ref={box} role="group" aria-label={`The menu by ${by === "qty" ? "how many sold" : "money"}, the biggest first`} className="relative w-full" style={{ height }}>
        {heads.map((h) => (
          <p key={h.title} aria-hidden="true" className="absolute m-0 truncate px-1 text-[0.92rem] leading-tight font-semibold text-ink" style={{ left: h.x, top: h.y, width: h.w }}>
            {h.title} <span className="font-normal text-ink-soft tabular-nums">{by === "qty" ? h.value.toLocaleString("en-US") : dollars(h.value)}</span>
          </p>
        ))}
        {tiles.map((t) => {
          // Bigger tiles say it bigger, when the words still fit
          const d = t.dish, big = Math.max(SMALL, Math.min(1.55, t.w / 9 / rem, t.h / 4.2 / rem));
          const size = lines(d.name, t.w - 19, big * rem) * big * rem * 1.15 + big * rem * 1.4 + 19 > t.h ? SMALL : big;
          return (
            <button key={d.name} type="button" onClick={() => onDish(d.name)} onPointerEnter={() => setAt(d.name)} onPointerLeave={() => setAt("")} onFocus={() => setAt(d.name)} onBlur={() => setAt("")}
              className={cn("absolute flex cursor-pointer flex-col items-start overflow-hidden rounded-lg p-2 text-left text-ink transition-[left,top,width,height,background-color] duration-500 ease-out hover:brightness-[.96] focus-visible:z-10 focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-ink motion-reduce:transition-none", d.change == null && "border border-dashed border-ink/45")}
              style={{ left: t.x, top: t.y, width: Math.max(0, t.w - 3), height: Math.max(0, t.h - 3), background: toneOf(d.change) }}>
              <span className="leading-[1.13] font-semibold break-words" style={{ fontSize: `${size}rem` }}>{d.name}<span className="sr-only">: {by === "qty" ? `${d.qty} sold, ${dollars(d.amount)}` : `${dollars(d.amount)}, ${d.qty} sold`}, {inWords(d)}</span></span>
              <span aria-hidden="true" className="mt-0.5 flex flex-wrap gap-x-2 leading-tight tabular-nums" style={{ fontSize: `${Math.max(SMALL, size * 0.86)}rem` }}>
                <span>{by === "qty" ? d.qty.toLocaleString("en-US") : dollars(d.amount)}</span>
                {d.change != null && <span>{pct(d.change)}</span>}
              </span>
            </button>
          );
        })}
      </div>
      {left > 0 && <p className="m-0 mt-3 text-[1rem] leading-snug text-ink-soft">{left} more {by === "qty" ? `sold ${most.toLocaleString("en-US")} or fewer` : `made ${dollars(most)} or less`}, too small to draw. <button type="button" onClick={onRest} className="min-h-11 cursor-pointer font-semibold text-gold-ink underline underline-offset-3 hover:text-ink">See every dish</button></p>}
    </div>
  );
}

/** Where a dish that isn't in any section goes */
const OTHER = "Everything else";

/**
 * The tiles: every dish down to the smallest that still has room for its name and numbers, each as
 * big as its share. grouped: by menu section, the smallest sections sharing a block. left: the
 * dishes too small to draw, and most: what the biggest of them sold.
 */
function layout(dishes: MapDish[], by: "qty" | "amount", width: number, height: number, rem: number, grouped: boolean): { tiles: Tile[]; heads: Head[]; left: number; most: number } {
  const sorted = dishes.filter((d) => d[by] > 0).sort((a, b) => b[by] - a[by]);
  if (!width || !sorted.length) return { tiles: [], heads: [], left: 0, most: 0 };
  const size = SMALL * rem, head = 1.75 * rem;
  const fits = (t: Tile) => {
    const n = lines(t.dish.name, t.w - 19, size);
    return n <= 3 && t.w >= 4.7 * rem && t.h - 17 >= n * size * 1.13 + size * 1.2 * (t.w - 19 < 6.2 * size ? 2 : 1);
  };
  const fill = (list: MapDish[], b: Box): Tile[] => treemap(list.map((d) => d[by]), b.w, b.h).map((t: Box, i: number) => ({ x: b.x + t.x, y: b.y + t.y, w: t.w, h: t.h, dish: list[i] }));
  const draw = (list: MapDish[]): { tiles: Tile[]; heads: Head[] } => {
    if (!grouped) return { tiles: fill(list, { x: 0, y: 0, w: width, h: height }), heads: [] };
    const sections = new Map<string, MapDish[]>();
    for (const d of list) sections.set(d.section || OTHER, [...(sections.get(d.section || OTHER) ?? []), d]);
    const sum = (l: MapDish[]) => l.reduce((n, d) => n + d[by], 0);
    // A heading's number is the whole section, the dishes too small to draw included
    const whole = (of: string[]) => sum(sorted.filter((d) => of.includes(d.section || OTHER)));
    let groups = [...sections].map(([title, l]) => ({ of: [title], list: l, value: sum(l) })).sort((a, b) => b.value - a.value);
    for (;;) {
      const boxes: Box[] = treemap(groups.map((g) => g.value), width, height);
      if (groups.length <= 2 || boxes.every((b) => b.w >= 9 * rem && b.h >= head + 4.4 * rem)) {
        return {
          heads: groups.map((g, i) => ({ title: g.of.length > 2 ? `${g.of[0]}, ${g.of[1]} and more` : g.of[1] === OTHER ? `${g.of[0]} and more` : g.of.join(" and "), value: whole(g.of), x: boxes[i].x, y: boxes[i].y + 2, w: boxes[i].w - 6, h: head })),
          tiles: groups.flatMap((g, i) => fill(g.list, { x: boxes[i].x, y: boxes[i].y + head, w: boxes[i].w - 5, h: boxes[i].h - head - 5 })),
        };
      }
      const [a, b] = groups.slice(-2);
      groups = [...groups.slice(0, -2), { of: [...a.of, ...b.of], list: [...a.list, ...b.list].sort((p, q) => q[by] - p[by]), value: a.value + b.value }].sort((p, q) => q.value - p.value);
    }
  };
  for (let keep = sorted.length; ; keep--) {
    const out = draw(sorted.slice(0, keep));
    if (keep <= 3 || out.tiles.every(fits)) return { ...out, left: sorted.length - keep, most: sorted[keep]?.[by] ?? 0 };
  }
}
