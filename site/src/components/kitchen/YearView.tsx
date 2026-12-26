/*
 * Sales, The year: the last twelve months as a calendar, each night colored by how busy it was
 * (one color, light to dark). The records are on top; tapping a night opens its story.
 */
import { useState } from "react";
import { IconCalendarStar, IconFlame, IconTrophy, IconCalendarMonth, type Icon } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { dayName, dollars, MONTHS, records, yearCalendar } from "@/lib/insights.js";
import { Card, useWide } from "./ui";
import { SampleNote } from "./insight-ui";
import { useInsights } from "./useInsights";

type Cell = { date: string; sales: number; level: number; future: boolean } | null;
type Month = { month: string; name: string; sales: number; cells: Cell[] };
type Records = { best: { date: string; sales: number }; bestMonth: { month: string; sales: number } | null; streak: number; bestDay: { name: string; average: number } | null } | null;

/** Slow to busy: gold to deep brown, with ink that reads on each */
export const SHADES = ["", "bg-[#F6E9CC] text-ink", "bg-[#E9CA8D] text-ink", "bg-[#C99A45] text-ink", "bg-[#8A5F1E] text-white", "bg-[#4E3209] text-white"];

export default function YearView({ token, onSignedOut, onStory }: { token: string; onSignedOut: (why?: string) => void; onStory: (date: string) => void }) {
  const { data, failed } = useInsights(token, onSignedOut);
  const wide = useWide(640);
  const [all, setAll] = useState(false);
  if (!data) return <p className="m-0 px-1 text-ink-soft">{failed ? "Couldn't load the year just now. It tries again in a minute." : "Adding up the year…"}</p>;
  const r = records(data.days, data.today) as Records;
  const { months, cuts } = yearCalendar(data.days, data.today) as { months: Month[]; cuts: number[] };
  if (!r) return <Card title="The year"><p className="m-0 text-ink-soft">Nothing sold yet. Each night shows up here once it's over.</p></Card>;
  const shown = wide || all ? months : months.slice(0, 3);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {data.sample && <SampleNote />}
      <section aria-label="Records" className="grid grid-cols-2 gap-3 room-xl:grid-cols-4">
        <Record Icon={IconTrophy} label="Best night" big={dollars(r.best.sales)} text={dayName(r.best.date, data.today)} onClick={() => onStory(r.best.date)} />
        {r.bestMonth && <Record Icon={IconCalendarMonth} label="Best month" big={dollars(r.bestMonth.sales)} text={`${MONTHS[Number(r.bestMonth.month.slice(5)) - 1]} ${r.bestMonth.month.slice(0, 4)}`} />}
        {r.bestDay && <Record Icon={IconCalendarStar} label="Best day of the week" big={r.bestDay.name} text={`${dollars(r.bestDay.average)} on average`} />}
        <Record Icon={IconFlame} label="Good nights in a row" big={String(r.streak)} text={r.streak ? "each better than usual" : "Tonight could start one"} />
      </section>
      <Card title="Every night, by how busy it was" hint="Tap a night to see its story.">
        <ul aria-label="What the colors mean" className="m-0 mb-5 flex list-none flex-wrap gap-x-4 gap-y-2 p-0 text-[0.92rem] text-ink-soft">
          {SHADES.slice(1).map((s, i) => (
            <li key={s} className="inline-flex items-center gap-2"><span aria-hidden="true" className={cn("size-5 rounded-md", s)} />
              {i === 0 ? `Up to ${dollars(cuts[0])}` : i === 4 ? `Over ${dollars(cuts[3])}` : `to ${dollars(cuts[i])}`}</li>
          ))}
          <li className="inline-flex items-center gap-2"><span aria-hidden="true" className="size-5 rounded-md border border-ink/20" /> Closed</li>
        </ul>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-x-7 gap-y-7 room-sm:grid-cols-2 room-xl:grid-cols-3">
          {shown.map((m) => <MonthGrid key={m.month} m={m} today={data.today} onStory={onStory} />)}
        </div>
        {!wide && <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className="mt-5 min-h-12 w-full cursor-pointer rounded-xl border border-ink/20 bg-white text-[1rem] font-semibold text-ink">{all ? "Show fewer months" : "Show all 12 months"}</button>}
      </Card>
    </div>
  );
}

function MonthGrid({ m, today, onStory }: { m: Month; today: string; onStory: (date: string) => void }) {
  return (
    <section aria-label={m.name}>
      <h3 className="m-0 mb-2 flex items-baseline justify-between gap-3 font-sans text-[1.05rem] font-semibold text-ink">{m.name} <span className="font-normal text-ink-soft tabular-nums">{m.sales ? dollars(m.sales) : "–"}</span></h3>
      <div className="grid grid-cols-7 gap-1">
        {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <span key={i} aria-hidden="true" className="pb-0.5 text-center text-[0.84rem] text-ink-soft">{d}</span>)}
        {m.cells.map((c, i) => {
          if (!c) return <span key={i} />;
          const day = Number(c.date.slice(8)), base = "grid aspect-square w-full place-items-center rounded-md text-[0.9rem] tabular-nums";
          return c.level ? (
            <button key={i} type="button" onClick={() => onStory(c.date)} title={`${dayName(c.date, today)}: ${dollars(c.sales)}`} aria-label={`${dayName(c.date, today)}: ${dollars(c.sales)}`}
              className={cn(base, "cursor-pointer font-semibold transition-transform hover:scale-110 focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-ink motion-reduce:transition-none", SHADES[c.level], c.date === today && "ring-2 ring-tomato ring-offset-1")}>{day}</button>
          ) : <span key={i} aria-hidden="true" className={cn(base, "text-ink-soft", !c.future && "border border-ink/10", c.date === today && "ring-2 ring-tomato ring-offset-1")}>{day}</span>;
        })}
      </div>
    </section>
  );
}

function Record({ Icon, label, big, text, onClick }: { Icon: Icon; label: string; big: string; text: string; onClick?: () => void }) {
  const inside = <>
    <span className="flex items-center gap-2 text-[0.98rem] leading-tight font-semibold text-ink-soft"><Icon size={22} stroke={1.7} className="shrink-0 text-gold-ink" aria-hidden="true" /> {label}</span>
    <span className="mt-3 block text-[min(1.9rem,7.4vw)] leading-none font-semibold text-ink tabular-nums room-sm:text-[2rem]">{big}</span>
    <span className="mt-1.5 block text-[0.94rem] leading-snug text-ink-soft">{text}{onClick && <span className="mt-1 block font-semibold text-gold-ink">See its story</span>}</span>
  </>;
  const box = "rounded-2xl border border-ink/10 bg-white p-4 text-left shadow-[var(--k-shadow)] room-lg:p-5";
  return onClick ? <button type="button" onClick={onClick} className={cn(box, "cursor-pointer hover:border-ink/40 focus-visible:outline-3 focus-visible:outline-gold-ink")}>{inside}</button> : <div className={box}>{inside}</div>;
}
