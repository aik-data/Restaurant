/* Home: the next seven days, each with what a night like it usually brings, who's booked, and any catering. */
import { IconCalendarUser, IconTruckDelivery } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { DAYS, dollars, weekAhead, weekdayOf } from "@/lib/insights.js";
import { hoursOn } from "@/lib/pickup.js";
import type { Insights, ReservationsScreen, State } from "./api";
import { Card, shortDate } from "./ui";

type Day = { date: string; open: boolean; sales: number | null; low: number | null; high: number | null };

export default function WeekAhead({ data, week, state, onDay }: { data: Insights; week: ReservationsScreen["week"]; state: State; onDay: () => void }) {
  const days = weekAhead(data.days, data.today, (d: string) => !!hoursOn(d, state.schedule, state.live)) as Day[];
  const max = Math.max(...days.map((d) => d.sales ?? 0), 1);
  const total = days.reduce((n, d) => n + (d.sales ?? 0), 0);
  const events = (date: string) => state.requests.filter((r) => r.event_date === date && r.status !== "declined").length;
  const near = (n: number) => dollars(Math.round(n / 50) * 50);
  return (
    <Card title="The week ahead" hint={total ? `About ${dollars(Math.round(total / 100) * 100)}, going by the last couple of months.` : "Once there are a few weeks of sales, this guesses how busy each night will be."}
      action={<button type="button" onClick={onDay} className="-mt-2 min-h-11 shrink-0 cursor-pointer rounded-lg px-1 font-semibold text-gold-ink hover:text-ink">Reservations</button>}>
      <ol className="m-0 -my-1 list-none divide-y divide-ink/10 p-0">
        {days.map((d) => {
          const w = week.find((x) => x.date === d.date), jobs = events(d.date);
          return (
            <li key={d.date} className="grid grid-cols-[min(6.2rem,28vw)_minmax(0,1fr)] items-center gap-x-3 py-2.5 sm:grid-cols-[8.5rem_minmax(0,1fr)]">
              <span className={cn("leading-tight font-semibold", d.open ? "text-ink" : "text-ink-soft")}>{DAYS[weekdayOf(d.date)]}<span className="block text-[0.9rem] font-normal text-ink-soft">{shortDate(d.date).split(", ")[1]}</span></span>
              <span className="min-w-0">
                {!d.open ? <span className="text-ink-soft">Closed</span> : d.sales != null && (
                  <span className="flex items-center gap-2 sm:gap-3">
                    <span aria-hidden="true" className="h-5 min-w-0 flex-1"><span className={cn("k-grow block h-full rounded-r-[4px]", d.sales === max ? "bg-gold" : "bg-[#D3C7B8]")} style={{ width: `${(d.sales / max) * 100}%` }} /></span>
                    <span className="w-14 shrink-0 sm:w-16 text-right font-semibold text-ink tabular-nums">{near(d.sales)}</span>
                  </span>
                )}
                {(!!w?.parties || jobs > 0) && (
                  <span className="mt-1 flex flex-wrap gap-x-4 text-[0.94rem] text-ink-soft">
                    {!!w?.parties && <span className="inline-flex items-center gap-1.5"><IconCalendarUser size={17} stroke={1.7} className="text-gold-ink" aria-hidden="true" /> {w.guests} guests booked</span>}
                    {jobs > 0 && <span className="inline-flex items-center gap-1.5"><IconTruckDelivery size={17} stroke={1.7} className="text-gold-ink" aria-hidden="true" /> {jobs} catering</span>}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
