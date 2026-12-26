/*
 * The catering calendar: a month at a time, with every catering job and private event on its day (colored
 * by where it stands) and the days that are fully booked. Tapping a day shows what's on it, adds a job
 * then, or marks it fully booked, which takes it off the website's catering form.
 */
import { useEffect, useState } from "react";
import { IconChevronLeft, IconChevronRight, IconPlus } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import type { Request, State } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, longDate, shortDate, Toggle } from "./ui";

export const STATUS: Record<Request["status"], { label: string; cls: string }> = {
  new: { label: "New", cls: "bg-tomato text-white" },
  confirmed: { label: "Confirmed", cls: "bg-gold text-[#1A120B]" },
  invoiced: { label: "Invoiced", cls: "bg-[#E7DCC8] text-ink" },
  paid: { label: "Paid", cls: "bg-[#DCEBDD] text-[#22592F]" },
  declined: { label: "Declined", cls: "bg-ink/10 text-ink-soft" },
};
const BACK = 2, AHEAD = 18; // months
const HATCH = "bg-[repeating-linear-gradient(-45deg,rgb(28_22_18/.1)_0_5px,transparent_5px_11px)]";
const addMonths = (ym: string, n: number) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const monthName = (ym: string) => new Date(ym + "-01T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const jobs = (n: number) => `${n} ${n === 1 ? "job" : "jobs"}`;

export default function CateringCalendar({ state, run, busy, day, onDay, onJob, onAdd }: {
  state: State; run: Run; busy: boolean; day: string; onDay: (d: string) => void; onJob: (r: Request) => void; onAdd: (d: string) => void;
}) {
  const [month, setMonth] = useState(day.slice(0, 7));
  useEffect(() => setMonth(day.slice(0, 7)), [day]);
  const today = state.today, now = today.slice(0, 7), blackout = state.live.blackout;
  const on = (d: string) => state.requests.filter((r) => r.event_date === d && r.status !== "declined");
  const [y, m] = month.split("-").map(Number);
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days = Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const mine = on(day), full = blackout.includes(day), past = day < today;
  const arrow = "grid size-12 cursor-pointer place-items-center rounded-xl border border-ink/20 bg-white text-ink hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink disabled:cursor-default disabled:opacity-35";
  return (
    <Card title="Catering calendar" action={
      <div className="-my-1 flex items-center gap-2">
        <button type="button" aria-label={`The month before (${monthName(addMonths(month, -1))})`} disabled={month <= addMonths(now, -BACK)} onClick={() => setMonth(addMonths(month, -1))} className={arrow}><IconChevronLeft size={20} aria-hidden="true" /></button>
        <button type="button" aria-label={`The next month (${monthName(addMonths(month, 1))})`} disabled={month >= addMonths(now, AHEAD)} onClick={() => setMonth(addMonths(month, 1))} className={arrow}><IconChevronRight size={20} aria-hidden="true" /></button>
      </div>
    }>
      <p aria-live="polite" className="m-0 mb-3 font-display text-[1.7rem] leading-none text-ink">{monthName(month)}</p>
      <div role="group" aria-label={monthName(month)} className="grid grid-cols-7 gap-[min(0.25rem,1vw)] room-md:gap-1.5">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <p key={d} aria-hidden="true" className="m-0 pb-1 text-center text-[min(0.88rem,3.8vw)] font-semibold text-ink-soft">{d}</p>)}
        {Array.from({ length: lead }, (_, i) => <span key={i} />)}
        {days.map((d) => {
          const list = on(d), booked = blackout.includes(d);
          return (
            <button key={d} type="button" aria-pressed={d === day} onClick={() => onDay(d)}
              aria-label={`${longDate(d)}${list.length ? `: ${list.map((r) => `${r.title} for ${r.name}, ${STATUS[r.status].label.toLowerCase()}`).join("; ")}` : ""}${booked ? (list.length ? "; " : ": ") + "fully booked" : ""}`}
              className={cn("relative flex min-h-14 min-w-0 cursor-pointer flex-col rounded-lg border border-ink/12 bg-white p-[min(0.25rem,1vw)] text-left hover:border-ink/45 focus-visible:outline-3 focus-visible:outline-gold-ink room-md:min-h-[5.2rem] room-md:p-1.5",
                d < today && "bg-paper/60 text-ink-soft", booked && HATCH, d === day && "border-ink ring-2 ring-ink")}>
              <span className={cn("grid size-[min(1.7rem,7.2vw)] place-items-center rounded-full text-[min(0.95rem,4.2vw)] font-semibold tabular-nums", d === today && "bg-ink text-cream")}>{Number(d.slice(8))}</span>
              {/* A computer has room for the names; a phone gets a dot for each */}
              {list.slice(0, 2).map((r) => <span key={r.id} className={cn("mt-1 rounded-[5px] px-1.5 py-0.5 text-[0.8rem] leading-[1.15] font-semibold break-words tight-md:hidden", list.length > 1 ? "truncate" : "line-clamp-2", STATUS[r.status].cls)}>{r.name}</span>)}
              {list.length > 2 && <span className="mt-0.5 px-1 text-[0.8rem] text-ink-soft tight-md:hidden">+{list.length - 2} more</span>}
              {list.length > 0 && <span className="mt-auto flex gap-1 px-1 pb-0.5 room-md:hidden">{list.slice(0, 4).map((r) => <span key={r.id} className={cn("size-2.5 rounded-full ring-1 ring-ink/25", STATUS[r.status].cls)} />)}</span>}
              {booked && <span className="mt-auto px-0.5 text-[min(0.8rem,3vw)] leading-tight font-semibold text-ink">Full</span>}
            </button>
          );
        })}
      </div>
      <p className="m-0 mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[0.92rem] text-ink-soft">
        {(["new", "confirmed", "invoiced", "paid"] as const).map((s) => <span key={s} className="inline-flex items-center gap-1.5"><span className={cn("size-3.5 rounded-[4px]", STATUS[s].cls)} /> {STATUS[s].label}</span>)}
        <span className="inline-flex items-center gap-1.5"><span className={cn("size-3.5 rounded-[4px] border border-ink/30", HATCH)} /> Fully booked</span>
      </p>

      <section aria-label={longDate(day)} className="mt-4 rounded-xl bg-paper p-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h3 className="m-0 font-sans text-[1.1rem] font-semibold text-ink">{longDate(day)}{day === today && ", today"}</h3>
          {!past && <Btn kind="light" className="min-h-11 px-4" onClick={() => onAdd(day)}><IconPlus size={18} aria-hidden="true" /> Add a job this day</Btn>}
        </div>
        {mine.length ? (
          <ul className="m-0 mt-2 grid grid-cols-[minmax(0,1fr)] list-none gap-2 p-0">
            {mine.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onJob(r)} className="flex min-h-13 w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-ink/12 bg-white px-4 py-2.5 text-left hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink">
                  <span className="min-w-0"><span className="block text-[1.02rem] leading-snug font-semibold text-ink">{r.title} for {r.name}</span><span className="block text-[0.94rem] text-ink-soft">{r.guests} guests</span></span>
                  <span className={cn("shrink-0 rounded-full px-3 py-1 text-[0.84rem] font-semibold", STATUS[r.status].cls)}>{STATUS[r.status].label}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="m-0 mt-1 text-[1rem] text-ink-soft">No catering or events{past ? "" : " yet"}.</p>}
        {!past && <div className="mt-2 border-t border-ink/10 pt-1"><Toggle label="Fully booked" detail="The website doesn't take catering orders for this day." tone="tomato" on={full} disabled={busy} onChange={(v) => run({ action: v ? "blackout.add" : "blackout.remove", date: day })} /></div>}
      </section>

      {blackout.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 text-[0.96rem]">
          <span className="text-ink-soft">Fully booked:</span>
          {blackout.map((d) => <button key={d} type="button" onClick={() => onDay(d)} aria-label={`${longDate(d)} is fully booked (${jobs(on(d).length)}): see it`} className="min-h-10 cursor-pointer rounded-full bg-paper-2 px-3.5 font-semibold text-ink hover:bg-gold/30 focus-visible:outline-3 focus-visible:outline-gold-ink">{shortDate(d)}</button>)}
        </div>
      )}
    </Card>
  );
}
