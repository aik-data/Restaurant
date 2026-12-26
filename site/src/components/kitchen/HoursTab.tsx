/*
 * Hours: when online pickup orders are taken (days, first pickup, last order),
 * holiday closures, vacations and special hours (the website's open / closed line,
 * holiday hours list and pickup times follow them). Days catering is fully booked
 * are on the Catering tab.
 */
import { useEffect, useState, type FormEvent } from "react";
import { IconBrandGoogle, IconTrash } from "@tabler/icons-react";
import { addDays, timeLabel, toMinutes } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";
import type { State } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, Choice, fieldClass, Label, shortDate, pairs } from "./ui";
import { ask } from "./confirm";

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
    <div className="grid gap-4 room-xl:grid-cols-[minmax(300px,1fr)_minmax(0,2fr)] room-xl:items-start">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Card title="Regular hours">
          <p className="m-0 text-[1rem] text-ink">{daysText(schedule.days)}, {hours(schedule.open, schedule.close)}</p>
        </Card>
        <PickupHours state={state} run={run} busy={busy} />
      </div>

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
        <p className="mt-5 mb-0 flex gap-2.5 rounded-lg bg-paper px-3.5 py-3 text-[0.9rem] leading-snug text-ink">
          <IconBrandGoogle size={18} stroke={1.6} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>Also add holiday hours on your Google Business Profile, so Google Maps and Search show the same thing.</span>
        </p>
      </Card>

    </div>
  );
}

/** Times every 15 minutes from 11 AM to 11:45 PM, for the pickup hours */
const TIMES = Array.from({ length: 52 }, (_, i) => 11 * 60 + i * 15);
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** When online pickup orders are taken: the days, the first pickup and the last order */
function PickupHours({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const { schedule, pickup } = state;
  const saved = pickup.hours;
  const [f, setF] = useState(saved);
  const [err, setErr] = useState("");
  // Saved elsewhere (another device): show what counts now
  useEffect(() => setF(saved), [saved.days.join(","), saved.start, saved.until]); // eslint-disable-line react-hooks/exhaustive-deps
  const lead = pickup.leadMinutes;
  const last = toMinutes(f.until) + lead;
  const changed = f.days.join(",") !== saved.days.join(",") || f.start !== saved.start || f.until !== saved.until;
  const toggle = (d: number) => setF({ ...f, days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d].sort((a, b) => a - b) });
  async function save(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!f.days.length) return setErr("Choose at least one day. To stop online orders for one night, use “Pause online orders tonight” on the Orders tab instead.");
    if (last < toMinutes(f.start)) return setErr(`Take orders until at least ${timeLabel(toMinutes(f.start) - lead)}, so there's time to make the first pickup.`);
    await run({ action: "pickupHours", days: f.days, start: f.start, until: f.until });
  }
  const options = (sel: string) => {
    const list = TIMES.includes(toMinutes(sel)) ? TIMES : [...TIMES, toMinutes(sel)].sort((a, b) => a - b);
    return list.map((m) => <option key={m} value={hhmm(m)}>{timeLabel(m)}</option>);
  };
  return (
    <Card title="Online pickup orders" hint="When customers can order online. Orders can be placed any time on these days, for pickup that evening.">
      <form onSubmit={save} className="grid grid-cols-[minmax(0,1fr)] gap-4" noValidate>
        <fieldset className="m-0 border-0 p-0">
          <legend className="mb-2 text-[0.92rem] font-medium text-ink">Days</legend>
          <div className="flex flex-wrap gap-2">
            {schedule.days.map((d) => (
              <label key={d} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 text-[0.95rem] focus-within:ring-2 focus-within:ring-gold focus-within:ring-offset-2", f.days.includes(d) ? "border-ink bg-ink text-cream" : "border-ink/20 text-ink")}>
                <input type="checkbox" className="sr-only" checked={f.days.includes(d)} onChange={() => toggle(d)} />
                {DAYS[d].slice(0, 3)}
              </label>
            ))}
          </div>
        </fieldset>
        <div className={pairs}>
          <div>
            <Label htmlFor="ph-start">First pickup</Label>
            <select id="ph-start" className={fieldClass} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })}>{options(f.start)}</select>
          </div>
          <div>
            <Label htmlFor="ph-until">Take orders until</Label>
            <select id="ph-until" className={fieldClass} value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })}>{options(f.until)}</select>
          </div>
        </div>
        <p className="m-0 text-[0.9rem] leading-snug text-ink-soft" data-testid="pickup-hours-summary">
          Pickup from {timeLabel(toMinutes(f.start))}. The last orders are ready about {timeLabel(last)} ({lead} minutes to make them; longer when you set a busy night).
          {last > toMinutes(schedule.close) ? <strong className="font-semibold text-tomato"> That's after closing at {timeLabel(toMinutes(schedule.close))}.</strong> : null}
        </p>
        {err && <p role="alert" className="m-0 text-[0.92rem] text-tomato">{err}</p>}
        <Btn type="submit" kind="dark" disabled={busy || !changed}>Save pickup hours</Btn>
      </form>
    </Card>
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
    if (f.type === "closed" && !(await ask({
      title: f.end && f.end !== f.start ? `Close ${shortDate(f.start)} to ${shortDate(f.end)}?` : `Close on ${shortDate(f.start)}?`,
      body: "The website says closed, and nobody can order or book online. You can take it off the list later.", yes: "Yes, close",
    }))) return;
    const ok = await run({ action: "closure.add", type: f.type, start: f.start, end: f.type === "closed" ? f.end : "", open: f.open, close: f.close, note: f.note });
    if (ok) setF(blank);
  }
  return (
    <form onSubmit={add} className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-lg border border-ink/12 p-4" noValidate>
      <p className="m-0 font-semibold text-ink">Add a day</p>
      <Choice label="Type" value={f.type} onChange={(type) => setF({ ...f, type })} options={[{ value: "closed", label: "Closed" }, { value: "hours", label: "Different hours" }]} />
      <div className={pairs}>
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
