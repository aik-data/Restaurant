/*
 * What the sales charts share (SalesOverview, Selling, DishPage): their colors, how money and dates
 * read, and two charts made of plain HTML. In store is blue, Online amber, Catering plum (checked
 * for color blindness); a chart of one series shows its busiest bar dark and the rest light. Every
 * chart has its numbers in a table under "See the numbers".
 */
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { cash } from "@/lib/format";
import { shortDate } from "./ui";

export const STORE = "#1f6fa8";
export const ONLINE = "#c77a14";
export const CATERING = "#a8327a";
const MUTED = "#d9cfc3";
export const STRONG = "#1C1612";

/** $1,240 (no cents once it's over $100, for tiles and axes) */
export const usd = (n: number) => (Math.abs(n) >= 100 ? "$" + Math.round(n).toLocaleString("en-US") : cash(n));
/** $1.2K on an axis */
export const axisUsd = (n: number) => (n >= 10000 ? "$" + Math.round(n / 1000) + "K" : n >= 1000 ? "$" + (n / 1000).toFixed(n % 1000 ? 1 : 0) + "K" : "$" + n);
export const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const monthDay = (ymd: string, year = false) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });

/** "Tue, Nov 24", "Nov 18–24", "Oct 27 – Nov 6", "Jan 1 – Dec 1, 2025" */
export function rangeText(from: string, to: string, today: string) {
  if (from === to) return shortDate(from) + (from.slice(0, 4) !== today.slice(0, 4) ? ", " + from.slice(0, 4) : "");
  const yearNote = to.slice(0, 4) !== today.slice(0, 4) ? ", " + to.slice(0, 4) : "";
  if (from.slice(0, 7) === to.slice(0, 7)) return `${monthDay(from)}–${Number(to.slice(8))}${yearNote}`;
  return `${monthDay(from)} – ${monthDay(to)}${yearNote}`;
}

/** A color and what it stands for; line: for a readout, a dash in place of a square */
export function Key({ color, children, line }: { color: string; children: ReactNode; line?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={line ? "h-[3px] w-3 rounded-full" : "size-2.5 rounded-[3px]"} style={{ background: color }} />
      {children}
    </span>
  );
}

/** A chart's numbers as a table, a tap away */
export function Numbers({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="mt-3 text-ink">
      <summary className="min-h-9 cursor-pointer py-1 text-[0.9rem] text-ink-soft underline underline-offset-2">{summary}</summary>
      <div className="mt-1 max-h-80 overflow-y-auto">{children}</div>
    </details>
  );
}

/** A round top for the axis, and 3 or 4 steps up to it (whole: only whole numbers) */
function ticks(max: number, whole = false) {
  if (max <= 0) return { top: whole ? 4 : 100, steps: whole ? [0, 2, 4] : [0, 50, 100] };
  const raw = max / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(whole ? 1 : 0, [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw && (!whole || Number.isInteger(s))) || Math.ceil(raw));
  const top = Math.ceil(max / step) * step;
  const steps = [];
  for (let v = 0; v <= top + step / 2; v += step) steps.push(Math.round(v));
  return { top, steps };
}

/** values: one for each part, the bottom one first; label: under the chart; long: in the readout, with note after it */
export type StackItem = { key: string; label: string; long: string; values: number[]; note?: string; extra?: string };

/**
 * Columns with their parts stacked, over time. The one picked (the latest at first) is read out
 * above: point at another, tap it, or use the arrow keys. beside: the parts stand side by side,
 * for two amounts that don't add up to one.
 */
export function Stacked({ title, unit, items, parts, format, axis, whole, beside }: {
  title: string; unit: string; items: StackItem[]; parts: { name: string; color: string }[]; format: (n: number) => string; axis: (n: number) => string; whole?: boolean; beside?: boolean;
}) {
  const [pick, setPick] = useState<number | null>(null);
  const sel = pick !== null && pick < items.length ? pick : items.length - 1;
  const all = (x: StackItem) => x.values.reduce((a, b) => a + b, 0);
  const { top, steps } = ticks(Math.max(...(beside ? items.flatMap((x) => x.values) : items.map(all)), 0), whole);
  const b = items[sel];
  if (!b) return null;
  const labelAt = new Set([0, Math.floor((items.length - 1) / 2), items.length - 1]);
  const move = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); setPick(Math.max(0, sel - 1)); }
    if (e.key === "ArrowRight") { e.preventDefault(); setPick(Math.min(items.length - 1, sel + 1)); }
  };
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-[0.9rem] text-ink-soft">
        {parts.map((p) => <Key key={p.name} color={p.color}>{p.name}</Key>)}
      </div>
      {/* The readout: the one picked (the latest at first) */}
      <div aria-live="polite" className="mb-3 min-h-[3.2rem] rounded-lg bg-paper px-3.5 py-2">
        <p className="m-0 text-[0.9rem] text-ink-soft">{b.long}{b.note ? ` · ${b.note}` : ""}</p>
        <p className="m-0 flex flex-wrap items-baseline gap-x-4 text-[0.92rem] text-ink">
          {!beside && <strong className="text-[1.15rem] font-semibold">{format(all(b))}</strong>}
          {parts.map((p, i) => <Key key={p.name} color={p.color} line>{p.name} {format(b.values[i])}</Key>)}
          {b.extra && <span className="text-ink-soft">{b.extra}</span>}
        </p>
      </div>
      <div
        role="group"
        tabIndex={0}
        aria-label={`${title}: use the arrow keys to move between ${unit}s`}
        onKeyDown={move}
        className="relative h-44 rounded-md pl-11 outline-none focus-visible:ring-4 focus-visible:ring-gold/40"
      >
        {steps.map((v) => (
          <div key={v} aria-hidden="true" className="absolute right-0 left-11 border-t border-[#ece5da]" style={{ bottom: `${(v / top) * 100}%` }}>
            <span className="absolute top-0 -left-11 w-10 -translate-y-1/2 pr-1.5 text-right text-[0.8rem] text-ink-soft tabular-nums">{axis(v)}</span>
          </div>
        ))}
        <div className="absolute inset-y-0 right-0 left-11 flex items-stretch">
          {items.map((x, i) => (
            <div
              key={x.key}
              aria-hidden="true"
              onPointerEnter={(e) => e.pointerType === "mouse" && setPick(i)}
              onPointerDown={() => setPick(i)}
              className={cn("flex min-w-0 flex-1 cursor-pointer flex-col justify-end px-[1px]", i === sel && "bg-ink/[.05]")}
            >
              {beside ? (
                <div className="mx-auto flex h-full w-full max-w-9 items-end justify-center gap-[2px]">
                  {x.values.map((v, k) => <div key={k} className="min-w-0 max-w-4 flex-1 rounded-t-[4px]" style={{ height: `${(v / top) * 100}%`, background: parts[k].color }} />)}
                </div>
              ) : (
                <div className="mx-auto flex w-full max-w-6 flex-col justify-end" style={{ height: `${(all(x) / top) * 100}%` }}>
                  {/* The top part first, down the column, with a gap between two */}
                  {x.values.map((v, k) => ({ v, k })).filter((y) => y.v > 0).reverse().map((y, n, list) => (
                    <div key={y.k} className={n === 0 ? "rounded-t-[4px]" : ""} style={{ flexGrow: y.v, flexBasis: 0, background: parts[y.k].color, marginBottom: n < list.length - 1 ? 2 : 0 }} />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <div aria-hidden="true" className="relative mt-1.5 ml-11 h-4 text-[0.8rem] text-ink-soft">
        {items.map((x, i) => labelAt.has(i) && (
          <span key={x.key} className={cn("absolute top-0 whitespace-nowrap", i === 0 ? "left-0" : i === items.length - 1 ? "right-0" : "-translate-x-1/2")} style={i > 0 && i < items.length - 1 ? { left: `${((i + 0.5) / items.length) * 100}%` } : undefined}>{x.label}</span>
        ))}
      </div>
    </>
  );
}

export type Col = { key: string; label: string; long: string; value: number };

/** One series of columns: the biggest dark, the rest light; tap one to read it. format: a value in the table */
export function Columns({ title, items, note, format = cash }: { title: string; items: Col[]; note: (c: Col) => string; format?: (n: number) => string }) {
  const max = Math.max(...items.map((x) => x.value), 0);
  const top = items.findIndex((x) => x.value === max && max > 0);
  const [pick, setPick] = useState<number | null>(null);
  const sel = pick ?? top;
  return (
    <div>
      <p className="m-0 text-[0.9rem] font-medium text-ink">{title}</p>
      <p aria-live="polite" className="m-0 min-h-5 text-[0.84rem] text-ink-soft">{sel >= 0 ? note(items[sel]) : "No sales yet"}</p>
      <div role="group" aria-label={title} className="mt-2 flex h-24 items-stretch">
        {items.map((x, i) => (
          <button
            key={x.key}
            type="button"
            aria-label={note(x)}
            aria-pressed={i === sel}
            onClick={() => setPick(i)}
            onPointerEnter={(e) => e.pointerType === "mouse" && setPick(i)}
            className={cn("flex min-w-0 flex-1 cursor-pointer flex-col justify-end rounded-[3px] px-[1px] outline-none focus-visible:ring-2 focus-visible:ring-gold", i === sel && "bg-ink/[.05]")}
          >
            <span className="mx-auto block w-full max-w-6 rounded-t-[4px]" style={{ height: `${max ? Math.max((x.value / max) * 100, x.value ? 3 : 0) : 0}%`, background: i === top ? STRONG : MUTED }} />
          </button>
        ))}
      </div>
      <div aria-hidden="true" className="mt-1 flex text-[0.8rem] text-ink-soft">
        {items.map((x, i) => (
          <span key={x.key} className="min-w-0 flex-1 overflow-visible text-center whitespace-nowrap">{items.length <= 8 || i % 2 === 0 ? x.label : ""}</span>
        ))}
      </div>
      <Numbers summary={`See the numbers: ${title.toLowerCase()}`}>
        <table className="w-full text-[0.9rem]">
          <tbody>{items.map((x) => <tr key={x.key} className="border-t border-ink/10 first:border-t-0"><td className="py-1">{x.long}</td><td className="py-1 text-right tabular-nums">{format(x.value)}</td></tr>)}</tbody>
        </table>
      </Numbers>
    </div>
  );
}
