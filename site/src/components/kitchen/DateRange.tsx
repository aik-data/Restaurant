/*
 * Choosing which dates a screen counts: the usual stretches as buttons, or any two dates.
 * Shared by Sales and What's selling, so they mean the same days in both.
 */
import { useMemo } from "react";
import { addDays } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";
import { fieldClass, Label, pairs } from "./ui";

export type Range = { from: string; to: string };
export type Stretch = "today" | "7" | "28" | "month" | "lastmonth" | "year";
/** What's chosen: one of the usual stretches (which moves on with the day), or two dates */
export type Picked = Stretch | Range;

function stretches(today: string): Record<Stretch, Range & { label: string }> {
  const [y, m] = today.split("-").map(Number);
  const first = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, "0")}-01`;
  const before = m === 1 ? [y - 1, 12] : [y, m - 1];
  return {
    today: { label: "Today", from: today, to: today },
    7: { label: "Last 7 days", from: addDays(today, -6), to: today },
    // Whole weeks of whole days: up to last night, so it's fair next to the four weeks before
    28: { label: "Last 4 weeks", from: addDays(today, -28), to: addDays(today, -1) },
    month: { label: "This month", from: first(y, m), to: today },
    lastmonth: { label: "Last month", from: first(before[0], before[1]), to: addDays(first(y, m), -1) },
    year: { label: "This year", from: `${y}-01-01`, to: today },
  };
}

/** The dates behind what's chosen (the same object until they change) */
export function useDates(picked: Picked, today: string): Range {
  const { from, to } = typeof picked === "string" ? stretches(today)[picked] : picked;
  return useMemo(() => ({ from, to }), [from, to]);
}

export function DateRange({ id, today, options, value, onChange }: { id: string; today: string; options: readonly Stretch[]; value: Picked; onChange: (p: Picked) => void }) {
  const all = stretches(today), own = typeof value !== "string";
  const dates = own ? value : all[value];
  const button = (on: boolean) => cn("min-h-12 cursor-pointer rounded-xl border border-ink/20 bg-white px-4 text-[1rem] font-semibold text-ink transition-colors focus-visible:outline-3 focus-visible:outline-gold-ink tight-sm:flex-1 tight-sm:px-2 tight-sm:whitespace-nowrap", on && "border-ink bg-ink text-cream");
  return (
    <div>
      <div role="radiogroup" aria-label="Dates" className="flex flex-wrap gap-2">
        {options.map((o) => <button key={o} type="button" role="radio" aria-checked={value === o} onClick={() => onChange(o)} className={button(value === o)}>{all[o].label}</button>)}
        <button type="button" role="radio" aria-checked={own} onClick={() => { if (!own) onChange({ from: dates.from, to: dates.to }); }} className={button(own)}>Pick dates</button>
      </div>
      {own && (
        <div className={cn(pairs, "mt-4 max-w-[30rem]")}>
          {(["from", "to"] as const).map((k) => (
            <div key={k}>
              <Label htmlFor={`${id}-${k}`}>{k === "from" ? "From" : "To"}</Label>
              <input id={`${id}-${k}`} type="date" max={today} className={fieldClass} value={value[k]} onChange={(e) => e.target.value && onChange({ ...value, [k]: e.target.value })} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
