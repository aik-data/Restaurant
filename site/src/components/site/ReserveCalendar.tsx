import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { cn } from "@/lib/utils";

export type Closure = { start: string; end: string; note: string };

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const utc = (s: string) => new Date(s + "T12:00:00Z");
const fmt = (s: string, o: Intl.DateTimeFormatOptions) => utc(s).toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
export const longDay = (s: string) => fmt(s, { weekday: "long", month: "long", day: "numeric" });
const shortDay = (s: string) => fmt(s, { month: "short", day: "numeric" });

/** The months from `first` to `last` (YYYY-MM-DD) as [year, month (0-11)] */
function monthsBetween(first: string, last: string) {
  const out: [number, number][] = [];
  let y = Number(first.slice(0, 4)), m = Number(first.slice(5, 7)) - 1;
  const ly = Number(last.slice(0, 4)), lm = Number(last.slice(5, 7)) - 1;
  while (y < ly || (y === ly && m <= lm)) {
    out.push([y, m]);
    if (++m > 11) { m = 0; y++; }
  }
  return out;
}

/**
 * The Reserve page's "Choose a day": a month calendar like the big booking sites. Two months
 * side by side when there's room, one on a phone, with arrows. The days guests can book are
 * buttons; closed days and days past the booking window are greyed out, and holiday closures
 * in the window are said underneath.
 */
export default function ReserveCalendar({ dates, date, onPick, today, until, closures, days, cutoff }: {
  dates: string[]; date: string; onPick: (d: string) => void; today: string; until: string;
  closures: Closure[]; days: number; cutoff: string;
}) {
  const months = monthsBetween(today, until);
  const open = new Set(dates);
  const box = useRef<HTMLDivElement>(null);
  const [perView, setPerView] = useState(1);
  const [start, setStart] = useState(0);
  const last = Math.max(0, months.length - perView);

  // Two months when the calendar has room for them
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setPerView(el.clientWidth >= 560 ? 2 : 1);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the chosen day in view
  useEffect(() => {
    const i = months.findIndex(([y, m]) => date.startsWith(`${y}-${pad(m + 1)}`));
    setStart((s) => {
      const clamped = Math.min(s, last);
      if (i < 0 || (i >= clamped && i < clamped + perView)) return clamped;
      return Math.min(i, last);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, perView, last]);

  const shown = months.slice(start, start + perView);
  const arrow = "grid size-10 cursor-pointer place-items-center rounded-full border border-ink/15 bg-white text-ink transition-colors hover:border-ink disabled:cursor-default disabled:opacity-30 disabled:hover:border-ink/15";

  return (
    <div ref={box}>
      <div className="relative">
        <div className="absolute inset-x-0 top-0 flex justify-between">
          <button type="button" className={arrow} aria-label="Earlier month" disabled={start <= 0} onClick={() => setStart((s) => Math.max(0, s - 1))}>
            <IconChevronLeft size={18} stroke={1.8} />
          </button>
          <button type="button" className={arrow} aria-label="Later month" disabled={start >= last} onClick={() => setStart((s) => Math.min(last, s + 1))}>
            <IconChevronRight size={18} stroke={1.8} />
          </button>
        </div>
        <div className={cn("grid gap-8", perView === 2 && "grid-cols-2")}>
          {shown.map(([y, m]) => (
            <Month key={`${y}-${m}`} y={y} m={m} open={open} date={date} today={today} onPick={onPick} />
          ))}
        </div>
      </div>
      <div className="mt-4 space-y-1 text-[0.88rem] text-ink-soft">
        {closures.map((c) => (
          <p key={c.start} className="m-0">
            <strong className="font-semibold text-ink">{c.start === c.end ? shortDay(c.start) : `${shortDay(c.start)} – ${shortDay(c.end)}`}:</strong>{" "}
            {c.note || "Closed"}
          </p>
        ))}
        <p className="m-0 text-faint">
          Tables open up {days} days ahead. Tonight's tables can be booked online until {cutoffLabel(cutoff)}.
        </p>
      </div>
    </div>
  );
}

const cutoffLabel = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}${m ? ":" + pad(m) : ""} ${h < 12 ? "AM" : "PM"}`;
};

function Month({ y, m, open, date, today, onPick }: { y: number; m: number; open: Set<string>; date: string; today: string; onPick: (d: string) => void }) {
  const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
  const count = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const title = fmt(ymd(y, m, 1), { month: "long", year: "numeric" });
  return (
    <div className="min-w-0">
      <h3 className="m-0 flex h-10 items-center justify-center font-sans text-[1rem] font-semibold text-ink">{title}</h3>
      <div className="mt-3 grid grid-cols-7 gap-y-1 text-center" role="group" aria-label={title}>
        {WEEKDAYS.map((w) => (
          <span key={w} className="pb-1 text-[0.72rem] font-semibold tracking-[0.08em] text-faint uppercase">
            <abbr title={w} className="no-underline">{w.slice(0, 2)}</abbr>
          </span>
        ))}
        {Array.from({ length: first }, (_, i) => <span key={"b" + i} aria-hidden="true" />)}
        {Array.from({ length: count }, (_, i) => {
          const d = ymd(y, m, i + 1), on = d === date, isToday = d === today;
          const cell = "relative mx-auto grid aspect-square w-full max-w-11 place-items-center rounded-full text-[0.95rem] tabular-nums";
          const dot = isToday && <span aria-hidden="true" className={cn("absolute bottom-1 size-1 rounded-full", on ? "bg-cream" : "bg-gold-ink")} />;
          if (!open.has(d)) {
            return (
              <span key={d} className={cn(cell, "text-ink/30")} title={isToday ? "Today: not open for online booking" : undefined}>
                {i + 1}{dot}
              </span>
            );
          }
          return (
            <button
              key={d} type="button" aria-pressed={on} aria-label={longDay(d)} aria-current={isToday ? "date" : undefined} onClick={() => onPick(d)}
              className={cn(cell, "cursor-pointer border font-semibold transition-colors", on ? "border-ink bg-ink text-cream" : "border-ink/15 bg-white text-ink hover:border-ink")}
            >
              {i + 1}{dot}
            </button>
          );
        })}
      </div>
    </div>
  );
}
