/*
 * Sales, Busy times: each hour of each day of the week, by what it brings in on a usual night
 * (lib/insights.js busyTimes): one color, light to dark, with the amount written in every square.
 * Over the last 12 weeks, or the last 12 months.
 */
import { useState } from "react";
import { IconFlame, IconMoon } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { busyTimes, dollars, hourName, hourSpan } from "@/lib/insights.js";
import { PERFETTO } from "@/lib/menu-data.js";
import { addDays, toMinutes } from "@/lib/pickup.js";
import { SampleNote } from "./insight-ui";
import { Card, Choice } from "./ui";
import { useInsights } from "./useInsights";
import { SHADES } from "./YearView";

type Day = { day: number; name: string; nights: number; average: number; by: Record<number, number> };
type Busy = { nights: number; hours: number[]; days: Day[]; top: { name: string; hour: number; sales: number }; best: Day } | null;
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const OPEN = toMinutes(PERFETTO.info.schedule.open), CLOSE = toMinutes(PERFETTO.info.schedule.close);
/** An hour the doors are open all through: the first half hour and the last checks aren't "quiet" */
const wholeHour = (h: number) => h * 60 >= OPEN && (h + 1) * 60 <= CLOSE;
/** "4:30 PM" for the hour you open in the middle of, else "5 PM" */
const columnName = (h: number) => (OPEN % 60 && Math.floor(OPEN / 60) === h ? hourName(h).replace(" ", `:${String(OPEN % 60).padStart(2, "0")} `) : hourName(h));

export default function BusyTimes({ token, onSignedOut }: { token: string; onSignedOut: (why?: string) => void }) {
  const { data, failed } = useInsights(token, onSignedOut);
  const [span, setSpan] = useState<84 | 365>(84);
  if (!data) return <p className="m-0 px-1 text-ink-soft">{failed ? "Couldn't load your busy times just now. It tries again in a minute." : "Adding up every hour…"}</p>;
  const b = busyTimes(data.days, addDays(data.today, -span), addDays(data.today, -1)) as Busy;
  if (!b) return <Card title="When you're busy"><p className="m-0 text-ink-soft">Nothing sold yet. Once a few nights are in, each hour shows up here.</p></Card>;
  const days = WEEK.map((d) => b.days.find((x) => x.day === d)).filter((x): x is Day => !!x);
  const cells = days.flatMap((d) => b.hours.map((h) => ({ name: d.name, hour: h, sales: d.by[h] || 0 }))).filter((c) => c.sales > 0);
  const open = cells.filter((c) => wholeHour(c.hour));
  const slow = open.length ? open.reduce((x, y) => (y.sales < x.sales ? y : x)) : null;
  const level = (n: number) => Math.max(1, Math.min(5, Math.ceil((n / b.top.sales) * 5)));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {data.sample && <SampleNote />}
      <div className="grid gap-3 room-sm:grid-cols-2">
        <Fact Icon={IconFlame} tone="bg-gold/30 text-gold-ink" label="Your busiest hour" big={`${b.top.name}s, ${hourSpan(b.top.hour)}`} text={`About ${dollars(b.top.sales)} in that hour`} />
        {slow && <Fact Icon={IconMoon} tone="bg-paper-2 text-ink-soft" label="Your quietest hour" big={`${slow.name}s, ${hourSpan(slow.hour)}`} text={`About ${dollars(slow.sales)} in that hour`} />}
      </div>
      <Card title="When you're busy" hint="What each hour brings in on a usual night, in store and online. The darker, the busier.">
        <div className="mb-5 max-w-[26rem]"><Choice label="Over" options={[{ value: 84, label: "Last 12 weeks" }, { value: 365, label: "Last 12 months" }]} value={span} onChange={setSpan} /></div>
        <table className="w-full table-fixed border-separate border-spacing-[3px] text-center tabular-nums room-sm:border-spacing-1.5">
          <caption className="sr-only">Average sales by day of the week and hour, over {b.nights} nights</caption>
          <thead>
            <tr className="text-[min(0.92rem,3.3vw)] text-ink-soft">
              <td className="w-[15%] room-sm:w-32" />
              {b.hours.map((h) => <th key={h} scope="col" className="p-0 pb-1 align-bottom font-medium room-sm:whitespace-nowrap">{columnName(h)}</th>)}
              <th scope="col" className="w-[17%] p-0 pb-1 font-medium tight-sm:pl-1 room-sm:w-28">All night</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day}>
                <th scope="row" className="p-0 pr-1 text-left text-[min(1.02rem,3.7vw)] font-semibold text-ink"><span className="room-sm:hidden" aria-hidden="true">{d.name.slice(0, 3)}</span><span className="tight-sm:sr-only">{d.name}</span></th>
                {b.hours.map((h) => {
                  const n = d.by[h] || 0;
                  return <td key={h} className={cn("h-[min(3.3rem,13vw)] rounded-lg p-0 text-[min(1rem,3.2vw)] font-semibold", n ? SHADES[level(n)] : "border border-ink/10 font-normal text-ink-soft", b.top.name === d.name && b.top.hour === h && "ring-2 ring-tomato ring-offset-1")}>{n ? (n >= 1000 ? `$${(n / 1000).toFixed(1)}K` : dollars(n)) : "–"}</td>;
                })}
                <td className={cn("p-0 text-right text-[min(1.02rem,3.5vw)] text-ink room-sm:pr-2", d.day === b.best.day ? "font-bold" : "font-medium")}>{dollars(d.average)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="m-0 mt-4 text-[0.94rem] leading-snug text-ink-soft">Averages of the {b.nights} nights you were open. In store by when the check was paid, online by pickup time{b.hours.some((h) => h * 60 >= CLOSE) ? `, so what's paid after you close at ${hourName(Math.floor(CLOSE / 60))} is in its own column` : ""}.</p>
      </Card>
    </div>
  );
}

function Fact({ Icon, tone, label, big, text }: { Icon: typeof IconFlame; tone: string; label: string; big: string; text: string }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-ink/10 bg-white p-4 shadow-[var(--k-shadow)] room-lg:p-5">
      <span aria-hidden="true" className={cn("grid size-13 shrink-0 place-items-center rounded-xl", tone)}><Icon size={27} stroke={1.7} /></span>
      <div className="min-w-0">
        <p className="m-0 text-[0.98rem] leading-tight font-semibold text-ink-soft">{label}</p>
        <p className="m-0 mt-1 text-[1.45rem] leading-tight font-semibold text-ink">{big}</p>
        <p className="m-0 mt-0.5 text-[0.96rem] text-ink-soft">{text}</p>
      </div>
    </div>
  );
}
