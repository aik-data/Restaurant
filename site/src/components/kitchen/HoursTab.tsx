/*
 * Hours: holiday closures, vacations and special hours (the website's open /
 * closed line, holiday hours list and pickup times follow them), and days
 * catering is fully booked.
 */
import { useState, type FormEvent } from "react";
import { IconBrandGoogle, IconTrash } from "@tabler/icons-react";
import { addDays, timeLabel, toMinutes } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";
import type { State } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, Choice, fieldClass, Label, shortDate } from "./ui";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hours = (open: string, close: string) => `${timeLabel(toMinutes(open))} – ${timeLabel(toMinutes(close))}`;

function daysText(days: number[]) {
  const d = [...days].sort();
  const run = d.every((n, i) => i === 0 || n === d[i - 1] + 1);
  return run && d.length > 2 ? `${DAYS[d[0]]} – ${DAYS[d[d.length - 1]]}` : d.map((n) => DAYS[n]).join(", ");
}

export default function HoursTab({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const { schedule, live, today } = state;
  return (
    <div className="grid gap-4">
      <Card title="Regular hours">
        <p className="m-0 text-[1rem] text-ink">{daysText(schedule.days)}, {hours(schedule.open, schedule.close)}</p>
        <p className="mt-1 mb-0 text-[0.88rem] text-ink-soft">Online pickup times run until 30 minutes before closing.</p>
      </Card>

      <Card title="Holidays and special hours" hint="Closed days and different hours show on the website and stop online orders for those times.">
        {live.closures.length ? (
          <ul className="m-0 mb-5 list-none divide-y divide-ink/10 p-0">
            {live.closures.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="m-0 font-medium text-ink">{c.end ? `${shortDate(c.start)} – ${shortDate(c.end)}` : shortDate(c.start)}</p>
                  <p className="m-0 text-[0.9rem] text-ink-soft">
                    {c.type === "hours" && c.open && c.close ? <span className="font-medium text-gold-ink">Open {hours(c.open, c.close)}</span> : <span className="font-medium text-tomato">Closed</span>}
                    {c.note ? ` · ${c.note}` : ""}
                  </p>
                </div>
                <button type="button" disabled={busy} onClick={() => run({ action: "closure.remove", id: c.id })} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-ink-soft hover:bg-paper hover:text-tomato" aria-label={`Remove ${shortDate(c.start)}`}>
                  <IconTrash size={20} stroke={1.6} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-0 mb-5 text-ink-soft">No holidays or special hours coming up.</p>
        )}
        <AddClosure today={today} closures={live.closures} run={run} busy={busy} />
        <p className="mt-5 mb-0 flex gap-2.5 rounded-lg bg-paper px-3.5 py-3 text-[0.88rem] leading-snug text-ink">
          <IconBrandGoogle size={18} stroke={1.6} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>Also add holiday hours on your Google Business Profile, so Google Maps and Search show the same thing.</span>
        </p>
      </Card>

      <Blackout state={state} run={run} busy={busy} />
    </div>
  );
}

function AddClosure({ today, closures, run, busy }: { today: string; closures: State["live"]["closures"]; run: Run; busy: boolean }) {
  const blank = { type: "closed" as "closed" | "hours", start: "", end: "", open: "16:30", close: "20:00", note: "" };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState("");
  async function add(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!f.start) return setErr("Choose the date.");
    if (f.type === "closed" && f.end && f.end < f.start) return setErr("The last day comes before the first.");
    if (f.type === "hours" && f.open >= f.close) return setErr("Opening time has to be before closing time.");
    // One entry per day (the server checks too), so it's always clear which one counts
    const end = (f.type === "closed" && f.end) || f.start;
    const clash = closures.find((c) => c.start <= end && f.start <= (c.end || c.start));
    if (clash) return setErr(`${clash.end ? `${shortDate(clash.start)} to ${shortDate(clash.end)} is` : `${shortDate(clash.start)} is`} already on the list${clash.type === "hours" ? " with special hours" : " as closed"}. Remove it first, then add the new one.`);
    const ok = await run({ action: "closure.add", type: f.type, start: f.start, end: f.type === "closed" ? f.end : "", open: f.open, close: f.close, note: f.note });
    if (ok) setF(blank);
  }
  return (
    <form onSubmit={add} className="grid gap-4 rounded-lg border border-ink/12 p-4" noValidate>
      <p className="m-0 font-semibold text-ink">Add a day</p>
      <Choice label="Type" value={f.type} onChange={(type) => setF({ ...f, type })} options={[{ value: "closed", label: "Closed" }, { value: "hours", label: "Different hours" }]} />
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="c-start">{f.type === "closed" ? "First day" : "Date"}</Label>
          <input id="c-start" type="date" min={today} max={addDays(today, 365)} className={fieldClass} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />
        </div>
        {f.type === "closed" ? (
          <div>
            <Label htmlFor="c-end">Last day</Label>
            <input id="c-end" type="date" min={f.start || today} max={addDays(f.start || today, 60)} className={fieldClass} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} />
          </div>
        ) : <div />}
        {f.type === "hours" && (
          <>
            <div>
              <Label htmlFor="c-open">Open</Label>
              <input id="c-open" type="time" step={900} className={fieldClass} value={f.open} onChange={(e) => setF({ ...f, open: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="c-close">Close</Label>
              <input id="c-close" type="time" step={900} className={fieldClass} value={f.close} onChange={(e) => setF({ ...f, close: e.target.value })} />
            </div>
          </>
        )}
      </div>
      {f.type === "closed" && <p className="mt-[-8px] mb-0 text-[0.84rem] text-ink-soft">Leave “Last day” empty for a single day. Up to 60 days at a time.</p>}
      <div>
        <Label htmlFor="c-note">What for? (optional)</Label>
        <input id="c-note" className={fieldClass} maxLength={60} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder={f.type === "closed" ? "e.g. Christmas, Family vacation" : "e.g. Christmas Eve"} />
      </div>
      {err && <p role="alert" className="m-0 text-[0.92rem] text-tomato">{err}</p>}
      <Btn type="submit" kind="dark" disabled={busy}>{f.type === "closed" ? "Add closed day" : "Add special hours"}</Btn>
    </form>
  );
}

function Blackout({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const [date, setDate] = useState("");
  const list = state.live.blackout;
  return (
    <Card title="Catering: fully booked days" hint="The catering order form won't take orders for these dates. They drop off by themselves once they pass.">
      {list.length > 0 && (
        <ul className="m-0 mb-4 flex list-none flex-wrap gap-2 p-0">
          {list.map((d) => (
            <li key={d} className="inline-flex items-center gap-1 rounded-full bg-paper py-1 pr-1 pl-3.5 text-[0.95rem] text-ink">
              {shortDate(d)}
              <button type="button" disabled={busy} onClick={() => run({ action: "blackout.remove", date: d })} className="grid size-9 cursor-pointer place-items-center rounded-full text-ink-soft hover:text-tomato" aria-label={`Open ${shortDate(d)} for catering again`}>
                <IconTrash size={17} stroke={1.6} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex gap-2"
        onSubmit={async (e) => { e.preventDefault(); if (date && (await run({ action: "blackout.add", date }))) setDate(""); }}
      >
        <label htmlFor="b-date" className="sr-only">Fully booked date</label>
        <input id="b-date" type="date" min={state.today} className={cn(fieldClass, "flex-1")} value={date} onChange={(e) => setDate(e.target.value)} />
        <Btn type="submit" kind="dark" disabled={busy || !date}>Add</Btn>
      </form>
    </Card>
  );
}
