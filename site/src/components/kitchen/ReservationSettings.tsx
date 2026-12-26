/*
 * Settings, Reservations (the owners): set once and mostly left alone. Top to bottom, the way
 * they're decided: can guests book on the website; the usual limits, each as a question, saved
 * together; then the nights that are different (a big party in, staff out), in a list so none is
 * forgotten; and, folded away, how long each party holds its tables.
 * The rules are in lib/reservations.js; the backend (worker/src/reservations.js) checks every change.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { IconChevronDown } from "@tabler/icons-react";
import { fetchReservations, reservationsAct, SignedOut, type ReservationSettings as Settings, type ReservationsScreen } from "./api";
import { Btn, Card, Dialog, Label, Toggle, fieldClass, longDate, shortDate } from "./ui";
import { ask } from "./confirm";
import { Num, Rules, tablesWord } from "./ReservationsTab";
import { timeLabel, toHHMM, toMinutes } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";

type Limits = Pick<Settings, "tables" | "perStart" | "maxOnline" | "days" | "cutoff">;
const KEYS = ["tables", "perStart", "maxOnline", "days", "cutoff"] as const;
const limitsOf = (s: Settings): Limits => ({ tables: s.tables, perStart: s.perStart, maxOnline: s.maxOnline, days: s.days, cutoff: s.cutoff });
const AHEAD: [number, string][] = [[7, "1 week"], [14, "2 weeks"], [30, "30 days"], [60, "60 days"], [90, "90 days"]];
const CUTOFFS = Array.from({ length: 17 }, (_, i) => toHHMM(11 * 60 + i * 30)); // 11 AM to 7 PM

export default function ReservationSettings({ token, today, say, onSignedOut, onChanged }: { token: string; today: string; say: (kind: "ok" | "err", text: string) => void; onSignedOut: (why: string) => void; onChanged: () => void }) {
  const [s, setS] = useState<ReservationsScreen | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchReservations(token, today).then((r) => { if (alive) { setS(r); setError(""); } }).catch((e) => {
      if (!alive) return;
      if (e instanceof SignedOut) onSignedOut(e.message);
      else setError(e instanceof Error ? e.message : "Couldn't load the reservation settings.");
    });
    return () => { alive = false; };
  }, [token, today, onSignedOut]);

  const act = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const r = await reservationsAct(token, { show: today, ...body });
      setS(r);
      say("ok", r.done || "");
      onChanged();
      return true;
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut(e.message);
      else say("err", e instanceof Error ? e.message : "That didn't save. Try again.");
      return false;
    } finally { setBusy(false); }
  };
  const close = useCallback(() => setAdding(false), []);

  if (!s) return <p role={error ? "alert" : undefined} className="m-0 text-ink-soft">{error || "Loading…"}</p>;
  const nights = Object.entries(s.nights).filter(([d]) => d >= today).sort(([a], [b]) => a.localeCompare(b));
  const online = async (on: boolean) => {
    if (await ask(on
      ? { title: "Turn on online booking?", body: "Reserve links show on the website, and guests can book a table by themselves.", yes: "Yes, turn it on" }
      : { title: "Turn off online booking?", body: "The Reserve links come off the website. Tables already booked stay in the book, and you can still add phone calls.", yes: "Yes, turn it off" })) act({ action: "settings", on });
  };
  return (
    <>
      <Card title="Online booking">
        <Toggle label="Guests can book on the website" detail={s.settings.on ? "On. You're told about each one as it comes in." : "Off. The Reserve page says walk-ins are welcome."} on={s.settings.on} disabled={busy} onChange={online} />
        {!s.canOnline && <p className="m-0 mt-2 text-[0.95rem] text-tomato-ink">Email isn't set up, so guests won't get confirmations or reminders.</p>}
      </Card>

      <UsualLimits key={KEYS.map((k) => s.settings[k]).join()} s={s.settings} busy={busy} onSave={(change) => act({ action: "settings", ...change })} />

      <Card title="Nights that are different" hint={`A big party coming in, or short on staff? Give one night its own number of tables. Every other night has the usual ${s.settings.tables}.`}>
        {nights.length ? (
          <ul className="m-0 mb-4 list-none divide-y divide-ink/10 border-y border-ink/10 p-0">
            {nights.map(([d, n]) => (
              <li key={d} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <span className="text-[1.02rem] text-ink"><strong className="font-semibold">{d === today ? "Tonight" : shortDate(d)}</strong>: {n === 0 ? "no bookings" : tablesWord(n)}</span>
                <Btn kind="ghost" className="min-h-11 underline underline-offset-3" disabled={busy} onClick={() => act({ action: "night", date: d, tables: null })}>Back to the usual<span className="sr-only"> for {shortDate(d)}</span></Btn>
              </li>
            ))}
          </ul>
        ) : <p className="mt-0 mb-4 text-ink">None: every night has the usual {tablesWord(s.settings.tables)}.</p>}
        <Btn kind="light" onClick={() => setAdding(true)}>Change one night</Btn>
      </Card>

      <details className="group rounded-2xl border border-ink/10 bg-white shadow-[var(--k-shadow)]">
        <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-5 text-[1.05rem] font-semibold text-ink focus-visible:outline-3 focus-visible:outline-gold-ink room-md:px-6 [&::-webkit-details-marker]:hidden">
          How long does a party keep its tables? <IconChevronDown size={20} className="shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="[&>section]:border-0 [&>section]:pt-0 [&>section]:shadow-none"><Rules s={s} owner /></div>
      </details>

      {adding && <OneNight token={token} today={today} usual={s.settings.tables} busy={busy} onSignedOut={onSignedOut} onClose={close} onSave={async (date, tables) => { if (await act({ action: "night", date, tables })) setAdding(false); }} />}
    </>
  );
}

/** A limit as a question, what it means, and its answer on the right */
function Row({ q, id, why, children }: { q: string; id: string; why: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 py-4">
      <div className="min-w-0 flex-1 basis-64">
        <label htmlFor={id} className="block text-[1.04rem] leading-snug font-semibold text-ink">{q}</label>
        <p className="m-0 mt-0.5 text-[0.94rem] leading-snug text-ink-soft">{why}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function UsualLimits({ s, busy, onSave }: { s: Settings; busy: boolean; onSave: (change: Partial<Limits>) => Promise<boolean> }) {
  const [f, setF] = useState(limitsOf(s));
  const set = <K extends keyof Limits>(k: K) => (v: Limits[K]) => setF((x) => ({ ...x, [k]: v }));
  const changed = KEYS.filter((k) => f[k] !== s[k]);
  const save = () => onSave(Object.fromEntries(changed.map((k) => [k, f[k]])));
  const ahead = AHEAD.some(([n]) => n === f.days) ? AHEAD : [...AHEAD, [f.days, `${f.days} days`] as [number, string]].sort((a, b) => a[0] - b[0]);
  const cutoffs = CUTOFFS.includes(f.cutoff) ? CUTOFFS : [...CUTOFFS, f.cutoff].sort();
  const select = cn(fieldClass, "w-auto min-w-36");
  return (
    <Card title="The usual limits" hint="The same every night. They stop the dining room from overfilling; anyone adding a phone call can still go over, after a warning.">
      <div className="divide-y divide-ink/10 border-y border-ink/10">
        <Row id="rs-tables" q="How many tables can be reserved at once?" why={f.tables === 0 ? "None: no reservations at all." : "The rest are kept for walk-ins. A party of up to 4 takes one table, 5 to 8 takes two."}>
          <Num id="rs-tables" label="Tables at once" value={f.tables} min={0} max={30} onChange={set("tables")} />
        </Row>
        <Row id="rs-start" q="How many parties can arrive at the same time?" why="So the kitchen isn't hit all at once.">
          <Num id="rs-start" label="Parties arriving at the same time" value={f.perStart} min={1} max={30} onChange={set("perStart")} />
        </Row>
        <Row id="rs-online" q="What's the biggest party that can book by itself?" why="Anyone bigger sends a request, and you confirm or decline it.">
          <Num id="rs-online" label="Biggest party online" value={f.maxOnline} min={1} max={20} onChange={set("maxOnline")} />
        </Row>
        <Row id="rs-days" q="How far ahead can guests book?" why="On the website. You can add a phone call for any day.">
          <select id="rs-days" className={select} value={f.days} onChange={(e) => set("days")(Number(e.target.value))}>{ahead.map(([n, t]) => <option key={n} value={n}>{t}</option>)}</select>
        </Row>
        <Row id="rs-cutoff" q="When does booking for tonight close?" why="After this, the website only offers later days.">
          <select id="rs-cutoff" className={select} value={f.cutoff} onChange={(e) => set("cutoff")(e.target.value)}>{cutoffs.map((t) => <option key={t} value={t}>{timeLabel(toMinutes(t))}</option>)}</select>
        </Row>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        <Btn disabled={busy || !changed.length} onClick={save}>Save changes</Btn>
        {changed.length > 0 && <><Btn kind="ghost" onClick={() => setF(limitsOf(s))}>Undo</Btn><span role="status" className="text-[0.95rem] font-medium text-tomato-ink">Not saved yet</span></>}
      </div>
    </Card>
  );
}

/** One night's own number of tables, with what's already booked then */
function OneNight({ token, today, usual, busy, onSignedOut, onClose, onSave }: { token: string; today: string; usual: number; busy: boolean; onSignedOut: (why: string) => void; onClose: () => void; onSave: (date: string, tables: number) => void }) {
  const [date, setDate] = useState(today);
  const [tables, setTables] = useState(usual);
  const [night, setNight] = useState<ReservationsScreen | null>(null);
  const [error, setError] = useState("");
  const asked = useRef(0);
  useEffect(() => {
    const n = ++asked.current;
    setNight(null); setError("");
    if (!date || date < today) return;
    fetchReservations(token, date).then((r) => { if (n === asked.current) { setNight(r); setTables(r.limit); } }).catch((e) => {
      if (n !== asked.current) return;
      if (e instanceof SignedOut) onSignedOut(e.message);
      else setError("Couldn't look up that night. Choose it again.");
    });
  }, [token, date, today, onSignedOut]);
  const peak = night ? Math.max(0, ...night.timeline.map((t) => t.tables)) : 0;
  const submit = (e: FormEvent) => { e.preventDefault(); if (night) onSave(date, tables); };
  return (
    <Dialog title="Change one night" onClose={onClose}>
      <form onSubmit={submit} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-5">
        <div><Label htmlFor="rs-day">Which night?</Label><input id="rs-day" type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} className={fieldClass} /></div>
        <div>
          <Label htmlFor="rs-night">Tables that can be reserved</Label>
          <Num id="rs-night" label="Tables this night" value={tables} min={0} max={30} onChange={setTables} />
        </div>
        <p role="status" className="m-0 text-[0.98rem] text-ink">
          {error || (!night ? (date && date >= today ? "Looking up that night…" : "Choose tonight or a night ahead.") : <>
            <strong className="font-semibold">{date === today ? "Tonight" : longDate(date)}:</strong> {!night.hours ? "closed (the Hours tab)." : night.counts.parties ? `${night.counts.parties} ${night.counts.parties === 1 ? "party" : "parties"} booked, using up to ${tablesWord(peak)}.` : "nobody is booked yet."}
            {tables < peak ? " They keep their tables; no new ones fit then." : tables === 0 ? " 0 means no bookings that night." : ""}
          </>)}
        </p>
        <div className="flex flex-wrap gap-2.5">
          <Btn kind="light" className="flex-1" onClick={onClose}>Cancel</Btn>
          <Btn type="submit" className="flex-1" disabled={busy || !night || tables === night.limit}>Save this night</Btn>
        </div>
      </form>
    </Dialog>
  );
}
