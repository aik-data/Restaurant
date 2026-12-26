/*
 * The Reservations tab: a night's book. Day picker with the next two weeks, requests from
 * big parties to confirm or decline, a timeline of the tables each party holds (and how many
 * are in use against the night's limit), the list with Seated / No-show / Cancel, and adding
 * or changing a reservation from a phone call. Past the limits the server asks first
 * ("Add anyway?"), and a booking added anyway is flagged. The owners also turn online
 * booking on or off and set the tables: the usual number, and any one night's.
 * The owners also get the reservation log: each reservation that came in (booked or cancelled
 * online, or added by the kitchen) is new until they tap Got it. New ones are at the top of the
 * tab; once they're seen, the log moves to the side (on a phone, below the night).
 * The rules are in lib/reservations.js; the backend (worker/src/reservations.js) checks every change.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { IconAlertTriangle, IconChevronLeft, IconChevronRight, IconLoader2, IconMail, IconPhone, IconPlus } from "@tabler/icons-react";
import { fetchReservations, reservationsAct, Refused, SignedOut, type LogEntry, type OverInfo, type Reservation, type ReservationsScreen, type State } from "./api";
import { Btn, Card, Dialog, Label, SubTabs, Toggle, fieldClass, longDate, shortDate, useSection } from "./ui";
import { GuestBadges } from "./CustomerHistory";
import { addDays, timeLabel, toHHMM, toMinutes } from "@/lib/pickup.js";
import { fits, minutesText, seating } from "@/lib/reservations.js";
import { hoursOn } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";

type Say = (kind: "ok" | "err" | "new", text: string) => void;
type Props = {
  token: string; owner: boolean; today: string; schedule: State["schedule"]; live: State["live"];
  say: Say; onSignedOut: (why?: string) => void; onChanged: () => void;
  /** The reservations new to the owners, from the app's state: when it changes, the log loads again */
  news?: string;
};
type Ask = { body: Record<string, unknown>; message: string; over: OverInfo; verb: string };
type FormState = { mode: "add" } | { mode: "edit"; r: Reservation };

const REFRESH_MS = 30_000;
const guests = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;
const tablesWord = (n: number) => `${n} ${n === 1 ? "table" : "tables"}`;
const STATUS_LABEL: Record<Reservation["status"], string> = {
  booked: "Booked", requested: "Request", seated: "Seated", noshow: "No-show", cancelled: "Cancelled", declined: "Declined",
};
const dayName = (date: string, today: string) => (date === today ? "Tonight" : date === addDays(today, 1) ? "Tomorrow" : longDate(date));

export default function ReservationsTab({ token, owner, today, schedule, live, say, onSignedOut, onChanged, news = "" }: Props) {
  const [date, setDate] = useState(today);
  // The owners' tables and online booking have a section of their own; "add" (from Home) opens a new booking
  const [part, setPart] = useSection("reservations", ["book", "settings", "add"] as const, "book");
  const section = owner && part === "settings" ? "settings" : "book";
  const [screen, setScreen] = useState<ReservationsScreen | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const asked = useRef(0);
  const dayRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async (d: string) => {
    const n = ++asked.current;
    try {
      const s = await fetchReservations(token, d);
      if (n !== asked.current) return;
      setScreen(s);
      setError("");
    } catch (err) {
      if (err instanceof SignedOut) return onSignedOut(err.message);
      if (n === asked.current) setError(err instanceof Error ? err.message : "Couldn't load the reservations.");
    }
  }, [token, onSignedOut]);

  useEffect(() => {
    load(date);
    const id = window.setInterval(() => { if (document.visibilityState === "visible") load(date); }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [date, load]);

  // A reservation came in (the app's state saw it first): the log shows it now
  const firstNews = useRef(true);
  useEffect(() => {
    if (firstNews.current) { firstNews.current = false; return; }
    if (owner) load(date);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [news]);

  /** Sends a change; past the limits it asks first. Returns true when saved. */
  const act = useCallback(async (body: Record<string, unknown>, verb = "Add anyway"): Promise<boolean> => {
    setBusy(true);
    try {
      const s = await reservationsAct(token, { show: date, ...body });
      asked.current++; // a refresh that started before this can't show the old book
      setScreen(s);
      setAsk(null);
      say("ok", s.done || "");
      onChanged();
      return true;
    } catch (err) {
      if (err instanceof SignedOut) { onSignedOut(err.message); return false; }
      if (err instanceof Refused && err.status === 409 && err.data.over) {
        setAsk({ body, message: err.message, over: err.data.over as OverInfo, verb });
        return false;
      }
      say("err", err instanceof Error ? err.message : "That didn't save. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }, [token, date, say, onChanged, onSignedOut]);

  const s = screen && screen.date === date ? screen : null;
  useEffect(() => {
    if (part !== "add" || !s) return;
    setForm({ mode: "add" });
    setPart("book");
  }, [part, s, setPart]);
  const shown = s?.list ?? [];
  const holding = shown.filter((r) => r.status === "booked" || r.status === "seated");
  // Booked before the night got special hours that leave them out
  const outside = s?.hours ? holding.filter((r) => r.status === "booked" && (r.time < s.hours!.open || r.time >= s.hours!.close)) : [];
  // The owners' reservation log: at the top while some are new, otherwise at the side
  const log = owner ? screen?.log : undefined;
  const fresh = log?.some((e) => !e.seen_at) ?? false;
  const logCard = log && (
    <ReservationLog log={log} today={today} busy={busy} act={act}
      onOpen={(d) => { setDate(d); window.requestAnimationFrame(() => dayRef.current?.scrollIntoView({ block: "start" })); }} />
  );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 pb-6">
      {owner && <SubTabs label="Reservations" value={section} onChange={setPart} options={[{ value: "book", label: "The book" }, { value: "settings", label: "Tables & booking" }]} />}
      {section === "settings" ? (
        <>
          <DayPicker date={date} today={today} week={screen?.week ?? []} onPick={setDate} />
          {error && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-4 py-3 text-tomato-ink">{error}</p>}
          {s ? (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2 lg:items-start">
              <OwnerSettings s={s} busy={busy} act={act} date={date} today={today} />
              <Rules s={s} owner={owner} />
            </div>
          ) : <p className="m-0 text-ink-soft">Loading…</p>}
        </>
      ) : (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4", (!owner || !fresh) && "xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start")}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        {fresh && logCard}

        <div ref={dayRef}><DayPicker date={date} today={today} week={screen?.week ?? []} onPick={setDate} /></div>

        {error && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-4 py-3 text-[0.92rem] text-tomato">{error}</p>}

        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="m-0 font-sans text-[1.2rem] font-semibold text-ink">{dayName(date, today)}</h2>
              <p className="m-0 mt-0.5 text-[0.92rem] text-ink-soft">
                {!s ? "Loading…" : s.hours
                  ? <>{holding.length ? `${holding.length} ${holding.length === 1 ? "reservation" : "reservations"} · ${guests(s.counts.guests)}` : "No reservations yet"} · up to {tablesWord(s.limit)} at once{s.night != null && " (this night)"}</>
                  : "Closed (the Hours tab)"}
              </p>
            </div>
            <Btn kind="gold" onClick={() => setForm({ mode: "add" })} disabled={!s}><IconPlus size={18} stroke={2} /> Add reservation</Btn>
          </div>
          {s && (
            <p className={cn("m-0 mt-3 inline-flex items-center gap-2 rounded-full px-3 py-1 text-[0.84rem] font-medium", s.settings.on ? "bg-[#E6F0E1] text-[#2F5A26]" : "bg-paper-2 text-ink-soft")}>
              <span aria-hidden="true" className={cn("size-2 rounded-full", s.settings.on ? "bg-[#3E7A31]" : "bg-ink/30")} />
              {s.settings.on ? "Online booking is on" : "Online booking is off: phone only"}
            </p>
          )}
          {s && !s.hours && holding.length > 0 && (
            <p role="alert" className="m-0 mt-3 flex items-start gap-2 rounded-lg bg-tomato/10 px-3.5 py-2.5 text-[0.9rem] text-ink">
              <IconAlertTriangle size={18} className="mt-0.5 shrink-0 text-tomato" />
              <span>We're closed this night (the Hours tab), but {holding.length === 1 ? "1 reservation is" : `${holding.length} reservations are`} still booked. Cancel {holding.length === 1 ? "it" : "each one"} below (they're emailed that it's cancelled), or change the hours.</span>
            </p>
          )}
          {s && s.hours && outside.length > 0 && (
            <p role="alert" className="m-0 mt-3 flex items-start gap-2 rounded-lg bg-tomato/10 px-3.5 py-2.5 text-[0.9rem] text-ink">
              <IconAlertTriangle size={18} className="mt-0.5 shrink-0 text-tomato" />
              <span>{outside.map((r) => `${r.name} (${r.label})`).join(", ")} {outside.length === 1 ? "is" : "are"} booked outside this night's hours ({timeLabel(toMinutes(s.hours.open))} to {timeLabel(toMinutes(s.hours.close))}). Change or cancel {outside.length === 1 ? "it" : "them"} so the guests know.</span>
            </p>
          )}
          {s && s.counts.over > 0 && (
            <p className="m-0 mt-3 flex items-start gap-2 rounded-lg bg-tomato/10 px-3.5 py-2.5 text-[0.9rem] text-ink">
              <IconAlertTriangle size={18} className="mt-0.5 shrink-0 text-tomato" /> {s.counts.over === 1 ? "1 reservation was" : `${s.counts.over} reservations were`} added over the limit. They're flagged below.
            </p>
          )}
        </Card>

        {s && s.requests.length > 0 && <Requests list={s.requests} busy={busy} act={act} today={today} />}

        {s && s.timeline.length > 0 && <Timeline s={s} today={today} />}

        {s && <Book list={shown} night={date <= today} busy={busy} act={act} onEdit={(r) => setForm({ mode: "edit", r })} />}
      </div>

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        {!fresh && logCard}
        {s && !owner && <Rules s={s} owner={owner} />}
      </div>
    </div>
      )}

      {form && s && (
        <ReservationForm
          form={form} s={s} owner={owner} busy={busy} schedule={schedule} live={live} today={today}
          onClose={() => setForm(null)}
          onSave={async (body) => {
            // Shown on the day it's for
            if (typeof body.date === "string" && body.date !== date) setDate(body.date);
            const ok = await act({ ...body, show: body.date }, form.mode === "add" ? "Add anyway" : "Save anyway");
            if (ok) setForm(null);
          }}
        />
      )}
      {ask && <OverDialog ask={ask} busy={busy} onCancel={() => setAsk(null)} onGo={async () => { const ok = await act({ ...ask.body, override: true }); if (ok) setForm(null); }} />}
    </div>
  );
}

/* ---------- the owners' reservation log ---------- */

const cameWords = (e: LogEntry) =>
  e.came.kind === "cancelled" ? "Cancelled online" : e.came.kind === "added" ? `Added by ${e.came.by || "the kitchen"}`
    : e.status === "requested" || e.status === "declined" ? "Online request" : "Booked online";
/** What's happened since it came in ("" while it's as it came in) */
const statusNote = (e: LogEntry) => (e.status === "booked" || e.status === "requested" || e.came.kind === "cancelled" ? "" : STATUS_LABEL[e.status]);

/** When it came in, in Tehachapi: "Today 3:14 PM", "Yesterday 9:43 PM", "Thu, Dec 3, 9:43 PM" */
function cameAt(iso: string, today: string) {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });
  return day === today ? `Today ${time}` : day === addDays(today, -1) ? `Yesterday ${time}` : `${shortDate(day)}, ${time}`;
}

/** The night it's for: "Tonight at 6:00 PM", "Tomorrow at 6:00 PM", "Tue, Dec 8 at 6:00 PM" */
const nightOf = (r: Reservation, today: string) => `${r.date === today ? "Tonight" : r.date === addDays(today, 1) ? "Tomorrow" : shortDate(r.date)} at ${r.label}`;

/**
 * Reservations as they came in: the new ones (with Got it, and a way to the night), then the
 * ones already seen, with who saw them. A guest cancelling online comes in again, as cancelled.
 */
function ReservationLog({ log, today, busy, act, onOpen }: {
  log: LogEntry[]; today: string; busy: boolean; act: (b: Record<string, unknown>) => Promise<boolean>; onOpen: (date: string) => void;
}) {
  const [all, setAll] = useState(false);
  const fresh = log.filter((e) => !e.seen_at);
  const earlier = log.filter((e) => e.seen_at);
  // While there are new ones, only those: the rest is a tap away, so the day's book stays close
  const FEW = fresh.length ? 0 : 4;
  const shown = all ? earlier : earlier.slice(0, FEW);
  return (
    <Card
      title={fresh.length ? `New reservations (${fresh.length})` : "Reservation log"}
      hint={fresh.length
        ? "Booked or cancelled on the website, or added by the kitchen, since you last looked. Tap Got it once you've seen one."
        : "Reservations as they come in (booked or cancelled on the website, or added in the app), newest first."}
      action={fresh.length > 1 ? (
        <Btn kind="light" className="min-h-10 shrink-0 px-3.5 text-[0.9rem]" disabled={busy} onClick={() => act({ action: "seen", ids: fresh.map((e) => e.id) })}>Got it, all</Btn>
      ) : undefined}
      className={cn(fresh.length > 0 && "border-l-4 border-gold-ink")}
    >
      {fresh.length > 0 && (
        <ul className="m-0 grid list-none gap-3 p-0" aria-label="New reservations">
          {fresh.map((e) => (
            <li key={e.id} className="rounded-lg border border-gold-ink/25 bg-gold/10 p-3.5">
              <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.84rem] text-ink-soft">
                <span className={cn("rounded-full px-2.5 py-0.5 text-[0.8rem] font-semibold", e.came.kind === "cancelled" ? "bg-tomato text-white" : "bg-ink text-cream")}>{cameWords(e)}</span>
                <span>{cameAt(e.came.at, today)}</span>
              </p>
              <p className={cn("m-0 mt-2 font-semibold text-ink", e.came.kind === "cancelled" && "line-through decoration-1")}>{e.name} <span className="font-normal text-ink-soft">· {guests(e.party)}</span></p>
              <p className="m-0 text-[0.95rem] text-ink">
                {nightOf(e, today)} <span className="text-ink-soft">· {e.number}{statusNote(e) && <> · {statusNote(e)}</>}</span>
              </p>
              {(e.phone || e.notes) && (
                <p className="m-0 mt-0.5 text-[0.9rem] text-ink-soft">
                  {e.phone && <a href={`tel:${e.phone}`} className="inline-flex items-center gap-0.5 text-ink underline underline-offset-2"><IconPhone size={13} />{e.phone}</a>}
                  {e.phone && e.notes && " · "}{e.notes && <>“{e.notes}”</>}
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <Btn className="min-h-10 px-4" disabled={busy} onClick={() => act({ action: "seen", ids: [e.id] })}>
                  Got it<span className="sr-only"> ({e.number}, {e.name})</span>
                </Btn>
                {e.date >= today && (
                  <Btn kind="light" className="min-h-10 px-4" onClick={() => onOpen(e.date)}>
                    See the night<span className="sr-only"> ({nightOf(e, today)})</span>
                  </Btn>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {fresh.length > 0 && shown.length > 0 && <h3 className="m-0 mt-5 mb-1 font-sans text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">Earlier</h3>}
      {shown.length > 0 ? (
        <ul className="m-0 list-none divide-y divide-ink/8 p-0" aria-label="Reservations already seen">
          {shown.map((e) => (
            <li key={e.id} className="py-2.5">
              <p className="m-0 text-[0.94rem] text-ink">
                <span className={cn("font-medium", (e.status === "cancelled" || e.status === "declined") && "line-through decoration-1")}>{e.name}</span>
                <span className="text-ink-soft"> · {guests(e.party)} · </span>{nightOf(e, today)}
                {statusNote(e) && <span className="text-ink-soft"> · {statusNote(e)}</span>}
              </p>
              <p className="m-0 mt-0.5 text-[0.8rem] text-ink-soft">{cameWords(e)} {cameAt(e.came.at, today)} · {e.number} · seen by {e.seen_by || "the owners"}</p>
            </li>
          ))}
        </ul>
      ) : fresh.length === 0 && (
        <p className="m-0 text-[0.92rem] text-ink-soft">None in the last two weeks. New ones show here as they come in, with a note on the screen and a number on the Reservations tab.</p>
      )}
      {earlier.length > FEW && (
        <Btn kind="ghost" className="mt-1 min-h-11 px-0 text-[0.94rem] underline underline-offset-2" onClick={() => setAll((v) => !v)}>{all ? "Fewer" : fresh.length ? `Earlier reservations (${earlier.length})` : `All ${earlier.length} from the last two weeks`}</Btn>
      )}
    </Card>
  );
}

/* ---------- the day picker ---------- */

function DayPicker({ date, today, week, onPick }: { date: string; today: string; week: ReservationsScreen["week"]; onPick: (d: string) => void }) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>("[aria-pressed=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [date]);
  return (
    <div className="flex items-center gap-2 max-sm:flex-wrap">
      <button type="button" onClick={() => onPick(addDays(date, -1))} disabled={date <= today} aria-label="The day before" className="grid size-12 shrink-0 cursor-pointer place-items-center rounded-xl border border-ink/15 bg-white text-ink hover:border-ink disabled:cursor-default disabled:opacity-35">
        <IconChevronLeft size={20} />
      </button>
      <div ref={strip} className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-1 max-sm:order-first max-sm:basis-full [scrollbar-width:none]" role="group" aria-label="Day">
        {week.map((d) => {
          const on = d.date === date;
          const p = new Date(d.date + "T12:00:00Z");
          return (
            <button
              key={d.date} type="button" aria-pressed={on} onClick={() => onPick(d.date)}
              className={cn(
                "relative flex min-w-[3.6rem] shrink-0 cursor-pointer flex-col items-center rounded-xl border border-ink/12 bg-white px-2 py-1.5 leading-tight text-ink",
                on && "border-ink bg-ink text-cream", d.closed && !on && "border-dashed border-ink/25 bg-transparent text-ink-soft"
              )}
            >
              {/* Read out as "Wednesday, December 2: Wed 2 3 res, 1 request" (the visible text stays in the name) */}
              <span className="sr-only">{longDate(d.date)}: </span>
              <span className={cn("text-[0.8rem] font-semibold tracking-[0.1em] uppercase", on ? "text-cream/70" : "text-ink-soft")}>{d.date === today ? "Today" : p.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}</span>
              <span className="text-[1.05rem] font-semibold tabular-nums">{p.getUTCDate()}</span>
              {d.closed && d.parties > 0 ? (
                // Closed, with reservations still booked: they need a call or a cancel
                <span className={cn("text-[0.8rem] font-semibold tabular-nums", on ? "text-cream" : "text-tomato-ink")}><span className="sr-only">closed, but </span>{d.parties} res<span className="sr-only"> still booked</span></span>
              ) : (
                <span className={cn("text-[0.8rem] tabular-nums", on ? "text-cream/80" : "text-ink-soft")}>{d.closed ? "closed" : d.parties ? `${d.parties} res` : "·"}</span>
              )}
              {d.requests > 0 && <><span className="sr-only">, {d.requests === 1 ? "1 request" : `${d.requests} requests`}</span><span aria-hidden="true" className="absolute top-1 right-1 size-2 rounded-full bg-tomato" /></>}
            </button>
          );
        })}
      </div>
      <button type="button" onClick={() => onPick(addDays(date, 1))} aria-label="The day after" className="grid size-12 shrink-0 cursor-pointer place-items-center rounded-xl border border-ink/15 bg-white text-ink hover:border-ink">
        <IconChevronRight size={20} />
      </button>
      <input type="date" value={date} min={today} onChange={(e) => e.target.value && onPick(e.target.value)} aria-label="Pick a day" className="h-12 shrink-0 cursor-pointer rounded-xl border border-ink/15 bg-white px-3 text-[max(16px,1rem)] text-ink max-sm:min-w-0 max-sm:flex-1" />
    </div>
  );
}

/* ---------- requests from big parties ---------- */

function Requests({ list, busy, act, today }: { list: Reservation[]; busy: boolean; act: (b: Record<string, unknown>, verb?: string) => Promise<boolean>; today: string }) {
  const [declining, setDeclining] = useState<number | null>(null);
  const [note, setNote] = useState("");
  return (
    <Card title={`Requests to answer (${list.length})`} hint="Parties bigger than guests can book online. Confirm one to hold its tables, or decline it. The guest is emailed either way." className="border-l-4 border-tomato">
      <ul className="m-0 grid list-none gap-3 p-0">
        {list.map((r) => (
          <li key={r.id} className="rounded-lg border border-ink/10 p-3.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="m-0 font-semibold text-ink">{r.name} · party of {r.party}</p>
              <p className="m-0 text-[0.9rem] text-ink-soft">{dayName(r.date, today)}{r.date !== today && r.date !== addDays(today, 1) ? "" : `, ${shortDate(r.date)}`} at {r.label} · {r.number}</p>
            </div>
            <GuestBadges g={r.guest} className="mt-1.5" />
            <p className="m-0 mt-1 text-[0.9rem] text-ink-soft">Holds {tablesWord(r.tables)} for {minutesText(r.minutes)} once confirmed{r.phone && <> · <a href={`tel:${r.phone}`} className="text-ink underline underline-offset-2">{r.phone}</a></>}</p>
            {r.notes && <p className="m-0 mt-1 text-[0.92rem]">“{r.notes}”</p>}
            {declining === r.id ? (
              <div className="mt-3 grid gap-2">
                <Label htmlFor={`decline-${r.id}`}>A note to the guest (optional)</Label>
                <textarea id={`decline-${r.id}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. We're full at 6:30, but could seat you at 5:00. Call us!" className={cn(fieldClass, "h-auto py-2.5")} />
                <div className="flex flex-wrap gap-2">
                  <Btn kind="danger" disabled={busy} onClick={async () => { if (await act({ action: "decline", id: r.id, note })) { setDeclining(null); setNote(""); } }}>Decline{r.hasEmail ? " and email them" : ""}</Btn>
                  <Btn kind="ghost" onClick={() => setDeclining(null)}>Back</Btn>
                </div>
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                <Btn disabled={busy} onClick={() => act({ action: "confirm", id: r.id }, "Confirm anyway")}>Confirm</Btn>
                <Btn kind="light" disabled={busy} onClick={() => { setDeclining(r.id); setNote(""); }}>Decline…</Btn>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------- the timeline ---------- */

/** Each party as a bar across the evening (the tables it holds, for its seated time), and the tables in use every 15 minutes */
function Timeline({ s, today }: { s: ReservationsScreen; today: string }) {
  const first = toMinutes(s.timeline[0].time);
  const last = toMinutes(s.timeline[s.timeline.length - 1].time) + 15;
  const span = last - first;
  const at = (m: number) => `${((m - first) / span) * 100}%`;
  const rows = s.list.filter((r) => r.status === "booked" || r.status === "seated");
  const peak = Math.max(s.limit, ...s.timeline.map((t) => t.tables), 1);
  const hours: number[] = [];
  for (let h = Math.ceil(first / 60) * 60; h < last; h += 60) hours.push(h);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (s.date !== today) { setNow(null); return; }
    const tick = () => {
      const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date());
      const m = Number(p.find((x) => x.type === "hour")?.value) * 60 + Number(p.find((x) => x.type === "minute")?.value);
      setNow(m >= first && m <= last ? m : null);
    };
    tick();
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, [s.date, today, first, last]);
  const H = 56; // the tables-in-use strip's height, px

  return (
    <Card title="Tables through the evening" hint={<>Each bar is a party holding its tables for its seated time. The strip on top counts the tables in use; the dashed line is the limit ({tablesWord(s.limit)}).</>}>
      {/* Scrolls sideways on a phone, so it can take focus for the arrow keys */}
      <div className="-mx-1 overflow-x-auto rounded-md px-1 pb-1 focus-visible:outline-2 focus-visible:outline-gold-ink" tabIndex={0} role="group" aria-label="Timeline">
        <div className="relative min-w-[560px]">
          {/* Tables in use, every 15 minutes */}
          <div className="relative" style={{ height: H + 18 }} aria-label="Tables in use" role="img">
            <div aria-hidden="true" className="absolute inset-x-0 border-t-2 border-dashed border-tomato/60" style={{ bottom: 18 + (s.limit / peak) * H }}>
              <span className="absolute -top-[18px] right-0 bg-white pl-1 text-[0.8rem] font-semibold text-tomato">limit {s.limit}</span>
            </div>
            {s.timeline.map((t) => {
              const m = toMinutes(t.time);
              const over = t.tables > s.limit, full = t.tables === s.limit && t.tables > 0;
              return (
                <div key={t.time} className="absolute bottom-[18px] flex flex-col items-center justify-end" style={{ left: at(m), width: `calc(${(15 / span) * 100}% - 2px)`, height: H }} title={`${t.label}: ${tablesWord(t.tables)} in use`}>
                  {t.tables > 0 && <span className={cn("text-[0.8rem] leading-none font-semibold tabular-nums", over ? "text-tomato" : "text-ink-soft")}>{t.tables}</span>}
                  <span className={cn("mt-0.5 w-full rounded-t-[3px]", over ? "bg-tomato" : full ? "bg-gold-ink" : "bg-ink/25")} style={{ height: (t.tables / peak) * (H - 12) }} />
                </div>
              );
            })}
            <div className="absolute inset-x-0 bottom-0 h-[18px] border-t border-ink/15">
              {hours.map((h) => (
                <span key={h} className="absolute top-0.5 -translate-x-1/2 text-[0.8rem] text-ink-soft tabular-nums" style={{ left: at(h) }}>{timeLabel(h).replace(":00", "")}</span>
              ))}
            </div>
          </div>
          {/* The parties */}
          <div className="relative mt-2" style={{ minHeight: 28 }}>
            {hours.map((h) => <span key={h} aria-hidden="true" className="absolute inset-y-0 border-l border-ink/8" style={{ left: at(h) }} />)}
            {s.hours && (
              <span aria-hidden="true" className="absolute inset-y-0 border-l-2 border-ink/25" style={{ left: at(toMinutes(s.hours.close)) }} title="Closing" />
            )}
            {now != null && <span aria-hidden="true" className="absolute inset-y-0 z-10 border-l-2 border-gold-ink" style={{ left: at(now) }} />}
            <ul className="relative m-0 grid list-none gap-1.5 p-0 py-1">
              {rows.length ? rows.map((r) => {
                const start = toMinutes(r.time);
                return (
                  <li key={r.id} className="relative h-8">
                    <span
                      className={cn(
                        "absolute inset-y-0 flex items-center gap-1.5 overflow-hidden rounded-md px-2 text-[0.8rem] whitespace-nowrap",
                        r.status === "seated" ? "bg-[#3E7A31] text-white" : "bg-ink text-cream",
                        r.over && "ring-2 ring-tomato ring-offset-1"
                      )}
                      style={{ left: at(start), width: `calc(${(r.minutes / span) * 100}% - 2px)` }}
                      title={`${r.label}–${r.endLabel} · ${r.name} · ${guests(r.party)} · ${tablesWord(r.tables)}${r.over ? ` · over the limit (${r.over})` : ""}`}
                    >
                      <span className="font-semibold tabular-nums">{r.label.replace(/ [AP]M$/, "")}</span>
                      <span className="truncate">{r.name}</span>
                      <span className="opacity-80">· {r.party}</span>
                      <span className="ml-auto flex gap-0.5 pl-1" aria-hidden="true">
                        {Array.from({ length: r.tables }, (_, i) => <span key={i} className="size-2 rounded-[2px] bg-current opacity-70" />)}
                      </span>
                    </span>
                  </li>
                );
              }) : <li className="py-1 text-[0.9rem] text-ink-soft">No tables held yet.</li>}
            </ul>
          </div>
        </div>
      </div>
      <p className="m-0 mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.8rem] text-ink-soft">
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-ink" /> Booked</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-[#3E7A31]" /> Seated</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-ink ring-2 ring-tomato ring-offset-1" /> Over the limit</span>
        <span className="inline-flex items-center gap-1.5"><span className="flex gap-0.5"><span className="size-2 rounded-[2px] bg-ink/60" /><span className="size-2 rounded-[2px] bg-ink/60" /></span> Tables held</span>
      </p>
    </Card>
  );
}

/* ---------- the night's list ---------- */

/** night: it's this night (or one gone by), so parties can be seated or marked no-shows */
function Book({ list, night, busy, act, onEdit }: { list: Reservation[]; night: boolean; busy: boolean; act: (b: Record<string, unknown>, verb?: string) => Promise<boolean>; onEdit: (r: Reservation) => void }) {
  const [cancelling, setCancelling] = useState<number | null>(null);
  const [tell, setTell] = useState(true);
  const rows = list.filter((r) => r.status !== "requested" && r.status !== "declined");
  if (!rows.length) return null;
  return (
    <Card title="The book">
      <ul className="m-0 list-none divide-y divide-ink/8 p-0">
        {rows.map((r) => {
          const gone = r.status === "cancelled" || r.status === "noshow";
          return (
            <li key={r.id} className={cn("grid grid-cols-[4.2rem_minmax(0,1fr)] gap-x-3 py-3.5", gone && "opacity-55")}>
              <div>
                <p className="m-0 text-[1.05rem] font-semibold text-ink tabular-nums">{r.label.replace(/ [AP]M$/, "")}</p>
                <p className="m-0 text-[0.8rem] text-ink-soft tabular-nums">to {r.endLabel.replace(/ [AP]M$/, "")}</p>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className={cn("m-0 font-semibold text-ink", gone && "line-through")}>{r.name} <span className="font-normal text-ink-soft">· {guests(r.party)}</span></p>
                  <span className={cn("rounded-full px-2.5 py-0.5 text-[0.8rem] font-semibold",
                    r.status === "seated" ? "bg-[#E6F0E1] text-[#2F5A26]" : r.status === "booked" ? "bg-paper-2 text-ink" : "bg-tomato/10 text-tomato")}>{STATUS_LABEL[r.status]}</span>
                </div>
                <GuestBadges g={r.guest} className="mt-1" />
                <p className="m-0 mt-0.5 text-[0.9rem] text-ink-soft">
                  {tablesWord(r.tables)} · {r.number} · {r.source === "online" ? "online" : `added by ${r.created_by || "the app"}`}
                  {r.phone && <> · <a href={`tel:${r.phone}`} className="inline-flex items-center gap-0.5 text-ink underline underline-offset-2"><IconPhone size={13} />{r.phone}</a></>}
                  {r.email && <> · <a href={`mailto:${r.email}`} className="inline-flex items-center gap-0.5 text-ink underline underline-offset-2"><IconMail size={13} />{r.email}</a></>}
                </p>
                {r.notes && <p className="m-0 mt-1 text-[0.92rem] text-ink">“{r.notes}”</p>}
                {r.over && <p className="m-0 mt-1.5 inline-flex items-center gap-1.5 rounded-md bg-tomato/10 px-2 py-1 text-[0.8rem] font-medium text-tomato"><IconAlertTriangle size={14} /> Over the limit: {r.over}</p>}
                {r.hasEmail && r.confirmation_sent === false && <p className="m-0 mt-1.5 text-[0.8rem] text-tomato">The confirmation email didn't go out.</p>}
                {cancelling === r.id ? (
                  <div className="mt-2.5 rounded-lg bg-paper p-3">
                    <p className="m-0 mb-2 text-[0.92rem]">Cancel {r.name}'s reservation?</p>
                    {r.hasEmail && (
                      <label className="mb-2.5 flex items-center gap-2 text-[0.9rem] text-ink-soft">
                        <input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} className="size-[18px] accent-[var(--ink)]" /> Email them that it's cancelled
                      </label>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Btn kind="danger" disabled={busy} onClick={async () => { if (await act({ action: "status", id: r.id, status: "cancelled", tell })) setCancelling(null); }}>Yes, cancel it</Btn>
                      <Btn kind="ghost" onClick={() => setCancelling(null)}>Keep it</Btn>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {r.status === "booked" && <>
                      {night && <>
                        <Btn className="min-h-10 px-4" disabled={busy} onClick={() => act({ action: "status", id: r.id, status: "seated" })}>Seated</Btn>
                        <Btn kind="light" className="min-h-10 px-4" disabled={busy} onClick={() => act({ action: "status", id: r.id, status: "noshow" })}>No-show</Btn>
                      </>}
                      <Btn kind="light" className="min-h-10 px-4" disabled={busy} onClick={() => onEdit(r)}>Change</Btn>
                      <Btn kind="ghost" className="min-h-10" disabled={busy} onClick={() => { setCancelling(r.id); setTell(true); }}>Cancel…</Btn>
                    </>}
                    {r.status !== "booked" && (
                      <Btn kind="light" className="min-h-10 px-4" disabled={busy} onClick={() => act({ action: "status", id: r.id, status: "booked" }, "Book it anyway")}>
                        {r.status === "seated" ? "Undo seated" : "Back to booked"}
                      </Btn>
                    )}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/* ---------- adding or changing a reservation ---------- */

/** Party size: − n + */
function Num({ id, value, min, max, onChange, label }: { id: string; value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  const btn = "grid size-11 cursor-pointer place-items-center rounded-full border border-ink/20 bg-white text-[1.3rem] text-ink hover:border-ink disabled:cursor-default disabled:opacity-35";
  return (
    <div className="flex items-center gap-2">
      <button type="button" className={btn} onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label={`Fewer: ${label}`}>−</button>
      <input id={id} type="number" inputMode="numeric" min={min} max={max} value={value} aria-label={label}
        onChange={(e) => { const n = parseInt(e.target.value, 10); if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n))); }}
        className="h-11 w-16 [appearance:textfield] rounded-lg border border-ink/20 text-center text-[1.05rem] font-semibold tabular-nums [&::-webkit-inner-spin-button]:appearance-none" />
      <button type="button" className={btn} onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label={`More: ${label}`}>+</button>
    </div>
  );
}

function ReservationForm({ form, s, owner, busy, schedule, live, today, onClose, onSave }: {
  form: FormState; s: ReservationsScreen; owner: boolean; busy: boolean; schedule: State["schedule"]; live: State["live"]; today: string;
  onClose: () => void; onSave: (body: Record<string, unknown>) => void;
}) {
  const r = form.mode === "edit" ? form.r : null;
  const [f, setF] = useState({
    date: r?.date ?? s.date, time: r?.time ?? "", party: r?.party ?? 2,
    name: r?.name ?? "", phone: r?.phone ?? "", email: r?.email ?? "", notes: r?.notes ?? "",
  });
  const [confirm, setConfirm] = useState(true);
  const [problem, setProblem] = useState("");
  // Times for the kitchen: every 15 minutes from opening to 15 minutes before closing, that day's hours
  const times = useMemo(() => {
    const h = hoursOn(f.date, schedule, live);
    if (!h) return [];
    const out: string[] = [];
    for (let m = toMinutes(h.open); m <= toMinutes(h.close) - 15; m += 15) out.push(toHHMM(m));
    if (f.time && !out.includes(f.time)) out.push(f.time);
    return out.sort();
  }, [f.date, f.time, schedule, live]);
  const seat = seating(f.party);
  // On the day shown, it can be checked against the book right here (the server checks again)
  const check = f.time && f.date === s.date ? fits(s.list, f.time, f.party, s.limit, s.settings.perStart, r?.id ?? null) : null;
  const set = (k: keyof typeof f) => (v: string | number) => { setF((x) => ({ ...x, [k]: v })); setProblem(""); };
  const moved = !r || f.date !== r.date || f.time !== r.time || f.party !== r.party;
  const showEmail = owner || !r;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.time) return setProblem("Choose the time.");
    if (!f.name.trim()) return setProblem("Enter the guest's name.");
    if (!f.phone.trim() && !f.email.trim() && !r?.hasEmail) return setProblem("Enter a phone number to reach them.");
    const body: Record<string, unknown> = { action: r ? "edit" : "add", ...(r ? { id: r.id } : {}), date: f.date, time: f.time, party: f.party, name: f.name, phone: f.phone, notes: f.notes };
    if (showEmail) body.email = f.email;
    body.confirm = r ? confirm && moved : confirm;
    onSave(body);
  }

  return (
    <Dialog title={r ? `Change ${r.number}` : "Add a reservation"} onClose={onClose}>
      <form onSubmit={submit} noValidate className="grid gap-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="rf-date">Day</Label>
            <input id="rf-date" type="date" min={today} value={f.date} onChange={(e) => set("date")(e.target.value)} className={fieldClass} />
          </div>
          <div>
            <Label htmlFor="rf-time">Time</Label>
            <select id="rf-time" value={f.time} onChange={(e) => set("time")(e.target.value)} className={fieldClass} disabled={!times.length}>
              <option value="">{times.length ? "Choose…" : "Closed that day"}</option>
              {times.map((t) => <option key={t} value={t}>{timeLabel(toMinutes(t))}</option>)}
            </select>
          </div>
        </div>
        <div>
          <Label htmlFor="rf-party">Guests</Label>
          <Num id="rf-party" label="Guests" value={f.party} min={1} max={20} onChange={(n) => set("party")(n)} />
          <p className="m-0 mt-2 text-[0.9rem] text-ink-soft">
            Holds {tablesWord(seat.tables)} for {minutesText(seat.minutes)}{f.time && <>, {timeLabel(toMinutes(f.time))} to {timeLabel(toMinutes(f.time) + seat.minutes)}</>}.
          </p>
          {check && (check.ok
            ? <p className="m-0 mt-1 text-[0.9rem] text-[#2F5A26]">Fits: {check.peak} of {s.limit} tables at the busiest.</p>
            : <p className="m-0 mt-1 flex items-start gap-1.5 text-[0.9rem] text-tomato"><IconAlertTriangle size={16} className="mt-0.5 shrink-0" />
                {check.tablesOver ? `Over the limit: ${check.peak} of ${s.limit} tables from ${timeLabel(check.from!)} to ${timeLabel(check.to!)}.` : `${check.starting} parties already start at ${timeLabel(toMinutes(f.time))}.`} You can still add it; it'll be flagged.
              </p>)}
        </div>
        <div className="grid grid-cols-2 gap-3 max-[460px]:grid-cols-1">
          <div>
            <Label htmlFor="rf-name">Name</Label>
            <input id="rf-name" value={f.name} onChange={(e) => set("name")(e.target.value)} autoComplete="off" className={fieldClass} />
          </div>
          <div>
            <Label htmlFor="rf-phone">Phone</Label>
            <input id="rf-phone" type="tel" value={f.phone} onChange={(e) => set("phone")(e.target.value)} autoComplete="off" className={fieldClass} />
          </div>
        </div>
        {showEmail ? (
          <div>
            <Label htmlFor="rf-email" extra="optional">Email</Label>
            <input id="rf-email" type="email" value={f.email} onChange={(e) => set("email")(e.target.value)} autoComplete="off" className={fieldClass} />
          </div>
        ) : r?.hasEmail ? <p className="m-0 text-[0.9rem] text-ink-soft">Their email address is on file.</p> : null}
        <div>
          <Label htmlFor="rf-notes" extra="optional">Notes</Label>
          <input id="rf-notes" value={f.notes} onChange={(e) => set("notes")(e.target.value)} placeholder="Birthday, high chair, patio…" className={fieldClass} />
        </div>
        {(f.email.trim() || r?.hasEmail) && s.canOnline && (!r || moved) && (
          <label className="flex items-center gap-2.5 text-[0.92rem] text-ink-soft">
            <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} className="size-[18px] accent-[var(--ink)]" />
            {r ? "Email them the new time" : "Email them a confirmation (with a link to cancel)"}
          </label>
        )}
        {problem && <p role="alert" className="m-0 text-[0.9rem] text-tomato">{problem}</p>}
        <div className="flex flex-wrap gap-2">
          <Btn type="submit" kind="gold" disabled={busy}>{busy && <IconLoader2 className="animate-spin" size={18} />}{r ? "Save changes" : "Add reservation"}</Btn>
          <Btn kind="ghost" onClick={onClose}>Cancel</Btn>
        </div>
      </form>
    </Dialog>
  );
}

/** Past the limits: say how far, and let them go ahead (flagged) */
function OverDialog({ ask, busy, onCancel, onGo }: { ask: Ask; busy: boolean; onCancel: () => void; onGo: () => void }) {
  return (
    <Dialog title="Over the limit" onClose={onCancel}>
      <p className="m-0 mb-2 flex items-start gap-2 text-[0.98rem] text-ink"><IconAlertTriangle size={20} className="mt-0.5 shrink-0 text-tomato" /> {ask.message}</p>
      <p className="m-0 mb-5 text-[0.9rem] text-ink-soft">You can still go ahead: it'll be flagged in the book ({ask.over.text}), so everyone can see it's over.</p>
      <div className="flex flex-wrap gap-2">
        <Btn kind="danger" disabled={busy} onClick={onGo}>{busy && <IconLoader2 className="animate-spin" size={18} />}{ask.verb}</Btn>
        <Btn kind="light" onClick={onCancel}>Pick another time</Btn>
      </div>
    </Dialog>
  );
}

/* ---------- the owners' settings ---------- */

function OwnerSettings({ s, busy, act, date, today }: { s: ReservationsScreen; busy: boolean; act: (b: Record<string, unknown>) => Promise<boolean>; date: string; today: string }) {
  const [draft, setDraft] = useState({ tables: s.settings.tables, perStart: s.settings.perStart, maxOnline: s.settings.maxOnline });
  const [night, setNight] = useState(s.limit);
  useEffect(() => { setDraft({ tables: s.settings.tables, perStart: s.settings.perStart, maxOnline: s.settings.maxOnline }); }, [s.settings.tables, s.settings.perStart, s.settings.maxOnline]);
  useEffect(() => { setNight(s.limit); }, [s.limit, date]);
  const changed = draft.tables !== s.settings.tables || draft.perStart !== s.settings.perStart || draft.maxOnline !== s.settings.maxOnline;
  return (
    <>
      <Card title={`${dayName(date, today)}: tables for reservations`} hint={s.night != null ? `This night has its own number. Usually ${tablesWord(s.settings.tables)}.` : `The usual ${tablesWord(s.settings.tables)}. Change it for this night only (a big party in, staff out).`}>
        <div className="flex flex-wrap items-center gap-3">
          <Num id="rs-night" label="Tables this night" value={night} min={0} max={30} onChange={setNight} />
          <Btn disabled={busy || night === s.limit} onClick={() => act({ action: "night", date, tables: night })}>Save for this night</Btn>
          {s.night != null && <Btn kind="ghost" disabled={busy} onClick={() => act({ action: "night", date, tables: null })}>Back to {s.settings.tables}</Btn>}
        </div>
        {night === 0 && <p className="m-0 mt-2 text-[0.9rem] text-ink-soft">0 tables: no more bookings that night (online or added here without going over).</p>}
      </Card>
      <Card title="Online booking" className="lg:row-span-2">
        <Toggle
          label="Guests can book on the website"
          detail={`Up to ${s.settings.days} days ahead; tonight until ${timeLabel(toMinutes(s.settings.cutoff))}. Off: no Reserve links on the website, and the Reserve page says walk-ins are welcome.`}
          on={s.settings.on} disabled={busy}
          onChange={(v) => act({ action: "settings", on: v })}
        />
        {!s.canOnline && <p className="m-0 mt-2 text-[0.9rem] text-tomato">Email isn't set up, so guests won't get confirmations or reminders.</p>}
        <div className="mt-4 grid gap-4 border-t border-ink/8 pt-4">
          <div>
            <Label htmlFor="rs-tables">Tables at once (usual)</Label>
            <Num id="rs-tables" label="Tables at once" value={draft.tables} min={0} max={30} onChange={(n) => setDraft((d) => ({ ...d, tables: n }))} />
          </div>
          <div>
            <Label htmlFor="rs-start">Parties starting at the same time</Label>
            <Num id="rs-start" label="Parties starting at the same time" value={draft.perStart} min={1} max={30} onChange={(n) => setDraft((d) => ({ ...d, perStart: n }))} />
          </div>
          <div>
            <Label htmlFor="rs-online">Biggest party online</Label>
            <Num id="rs-online" label="Biggest party online" value={draft.maxOnline} min={1} max={20} onChange={(n) => setDraft((d) => ({ ...d, maxOnline: n }))} />
            <p className="m-0 mt-1.5 text-[0.84rem] text-ink-soft">Bigger parties send a request you confirm or decline.</p>
          </div>
          {changed && (
            <div className="flex flex-wrap gap-2">
              <Btn disabled={busy} onClick={() => act({ action: "settings", ...draft })}>Save</Btn>
              <Btn kind="ghost" onClick={() => setDraft({ tables: s.settings.tables, perStart: s.settings.perStart, maxOnline: s.settings.maxOnline })}>Undo</Btn>
            </div>
          )}
        </div>
      </Card>
    </>
  );
}

function Rules({ s, owner }: { s: ReservationsScreen; owner: boolean }) {
  return (
    <Card title="How long each party holds its tables" hint="Tables come back when the time is up.">
      <table className="w-full border-collapse text-[0.92rem]">
        <thead><tr className="text-left text-[0.8rem] tracking-[0.08em] text-ink-soft uppercase"><th className="pb-1.5 font-semibold">Party</th><th className="pb-1.5 font-semibold">Tables</th><th className="pb-1.5 font-semibold">Seated time</th></tr></thead>
        <tbody>
          {s.rules.filter((x) => x.party % 2 === 0).map((x) => (
            <tr key={x.party} className="border-t border-ink/8"><td className="py-1.5">{x.party - 1}–{x.party}</td><td className="py-1.5 tabular-nums">{x.tables}</td><td className="py-1.5">{x.text}</td></tr>
          ))}
        </tbody>
      </table>
      {!owner && <p className="m-0 mt-3 text-[0.84rem] text-ink-soft">Up to {tablesWord(s.settings.tables)} at once, {s.settings.perStart} parties starting at the same time. The owners set these.</p>}
    </Card>
  );
}
