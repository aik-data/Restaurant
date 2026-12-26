/*
 * The Reservations tab: a night's book. Day picker with the next two weeks, the evening as a board
 * of tables (EveningBoard.tsx: tap a time to add a booking, a party to change it), the list with
 * Seated / No-show / Change / Cancel, and the door list over the whole screen (DoorList.tsx). Past the
 * limits the server asks first ("Add anyway?"), and a booking added anyway is flagged. Turning
 * online booking on or off and setting the tables is under Settings (ReservationSettings.tsx).
 * What needs an answer or a look is in one place, beside the night on a computer and above it on a
 * phone: requests from big parties to confirm or decline, then (for the owners) each reservation that
 * came in since they last looked, until they tap Got it. Seen ones stay in the log, below.
 * The rules are in lib/reservations.js; the backend (worker/src/reservations.js) checks every change.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { IconAlertTriangle, IconChevronLeft, IconChevronRight, IconDoorEnter, IconLoader2, IconMail, IconPhone, IconPlus } from "@tabler/icons-react";
import { fetchReservations, reservationsAct, Refused, SignedOut, type LogEntry, type OverInfo, type Reservation, type ReservationsScreen, type State } from "./api";
import { Btn, Card, Dialog, Label, ShowMore, fieldClass, longDate, pointOut, shortDate, useSection, useWide, pairs } from "./ui";
import { ask } from "./confirm";
import { GuestBadges } from "./CustomerHistory";
import DoorList from "./DoorList";
import EveningBoard from "./EveningBoard";
import { addDays, timeLabel, toHHMM, toMinutes } from "@/lib/pickup.js";
import { fits, minutesText, seating } from "@/lib/reservations.js";
import { hoursOn } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";

type Say = (kind: "ok" | "err" | "new", text: string) => void;
type Props = {
  token: string; owner: boolean; today: string; schedule: State["schedule"]; live: State["live"];
  /** The night that's showing, and picking another (kept by KitchenApp, so Refresh stays on it) */
  date: string; setDate: (d: string) => void;
  say: Say; onSignedOut: (why?: string) => void; onChanged: () => void;
  /** The reservations new to the owners, from the app's state: when it changes, the log loads again */
  news?: string;
  /** Owners: opens Settings at the reservation settings */
  onSettings?: () => void;
};
type Ask = { body: Record<string, unknown>; message: string; over: OverInfo; verb: string };
type FormState = { mode: "add"; time?: string } | { mode: "edit"; r: Reservation };

const REFRESH_MS = 30_000;
const guests = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;
export const tablesWord = (n: number) => `${n} ${n === 1 ? "table" : "tables"}`;
const STATUS_LABEL: Record<Reservation["status"], string> = {
  booked: "Booked", requested: "Request", seated: "Seated", noshow: "No-show", cancelled: "Cancelled", declined: "Declined",
};
const dayName = (date: string, today: string) => (date === today ? "Tonight" : date === addDays(today, 1) ? "Tomorrow" : longDate(date));

export default function ReservationsTab({ token, owner, today, date, setDate, schedule, live, say, onSignedOut, onChanged, onSettings, news = "" }: Props) {
  // "add" (from Home) opens a new booking. How many tables and online booking are in Settings (ReservationSettings.tsx)
  const [part, setPart] = useSection("reservations", ["book", "add", "door"] as const, "book");
  const [screen, setScreen] = useState<ReservationsScreen | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const [over, setOver] = useState<Ask | null>(null);
  const [tapped, setTapped] = useState<number | null>(null); // the party open from the board
  const [cancelling, setCancelling] = useState<Reservation | null>(null);
  const beside = useWide(1280);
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

  /** Sends a change; past the limits it asks first. Returns true when saved. quiet: the screen shows it by itself */
  const act = useCallback(async (body: Record<string, unknown>, verb = "Add anyway", quiet = false): Promise<boolean> => {
    setBusy(true);
    try {
      const s = await reservationsAct(token, { show: date, ...body });
      asked.current++; // a refresh that started before this can't show the old book
      setScreen(s);
      setOver(null);
      if (!quiet) say("ok", s.done || "");
      onChanged();
      return true;
    } catch (err) {
      if (err instanceof SignedOut) { onSignedOut(err.message); return false; }
      if (err instanceof Refused && err.status === 409 && err.data.over) {
        setOver({ body, message: err.message, over: err.data.over as OverInfo, verb });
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
  // The door list is tonight's
  useEffect(() => { if (part === "door") setDate(today); }, [part, today, setDate]);
  const closeDoor = useCallback(() => setPart("book"), [setPart]);
  const shown = s?.list ?? [];
  const holding = shown.filter((r) => r.status === "booked" || r.status === "seated");
  // Booked before the night got special hours that leave them out
  const outside = s?.hours ? holding.filter((r) => r.status === "booked" && (r.time < s.hours!.open || r.time >= s.hours!.close)) : [];
  // What needs an answer or a look first, then the rest: beside the night when there's room, else above and below it
  const requests = screen?.requests ?? [], asks = new Set(requests.map((r) => r.id));
  const log = owner ? screen?.log : undefined;
  const fresh = log?.some((e) => !e.seen_at && !asks.has(e.id)) ?? false;
  const openNight = (d: string) => { setDate(d); window.requestAnimationFrame(() => dayRef.current?.scrollIntoView({ block: "start" })); };
  const logCard = log && <ReservationLog log={log} asks={asks} today={today} busy={busy} act={act} onOpen={openNight} />;
  const waiting = (requests.length > 0 || fresh) && <>
    {requests.length > 0 && <Requests list={requests} busy={busy} act={act} today={today} onOpen={openNight} />}
    {fresh && logCard}
  </>;
  const rest = <>
    {!fresh && logCard}
    {s && !owner && <Rules s={s} owner={owner} />}
  </>;
  const party = shown.find((r) => r.id === tapped);
  const edit = (r: Reservation) => { setTapped(null); setForm({ mode: "edit", r }); };
  const cancel = (r: Reservation) => { setTapped(null); setCancelling(r); };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 pb-6">
    <div ref={dayRef}><DayPicker date={date} today={today} week={screen?.week ?? []} onPick={setDate} /></div>
    {!beside && waiting && <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 has-[>:nth-child(2)]:room-md:grid-cols-2">{waiting}</div>}
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 room-xl:grid-cols-[minmax(0,1fr)_25rem] room-xl:items-start">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">

        {error && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-4 py-3 text-[0.92rem] text-tomato">{error}</p>}

        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-[12rem]">
              <h2 className="m-0 font-sans text-[1.2rem] font-semibold text-ink">{dayName(date, today)}</h2>
              <p className="m-0 mt-0.5 text-[0.92rem] text-ink-soft">
                {!s ? "Loading…" : s.hours
                  ? <>{holding.length ? `${holding.length} ${holding.length === 1 ? "reservation" : "reservations"} · ${guests(s.counts.guests)}` : "No reservations yet"} · up to {tablesWord(s.limit)} at once{s.night != null && " (this night)"}</>
                  : "Closed (the Hours tab)"}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 tight-md:w-full tight-md:*:flex-auto tight-md:*:px-3">
              {date === today && s?.hours && <Btn kind="light" onClick={() => setPart("door")}><IconDoorEnter size={20} stroke={1.7} aria-hidden="true" /> Door list</Btn>}
              <Btn kind="gold" onClick={() => setForm({ mode: "add" })} disabled={!s}><IconPlus size={18} stroke={2} /> Add reservation</Btn>
            </div>
          </div>
          {s && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
            <p className={cn("m-0 inline-flex items-center gap-2 rounded-full px-3 py-1 text-[0.84rem] font-medium", s.settings.on ? "bg-[#E6F0E1] text-[#2F5A26]" : "bg-paper-2 text-ink-soft")}>
              <span aria-hidden="true" className={cn("size-2 rounded-full", s.settings.on ? "bg-[#3E7A31]" : "bg-ink/30")} />
              {s.settings.on ? "Online booking is on" : "Online booking is off: phone only"}
            </p>
            {owner && <button type="button" onClick={onSettings} className="min-h-9 cursor-pointer bg-transparent p-0 text-[0.92rem] font-semibold text-gold-ink underline underline-offset-3 hover:text-ink">Change tables or booking</button>}
            </div>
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

        {s && s.timeline.length > 0 && <EveningBoard s={s} onAdd={(time) => setForm({ mode: "add", time })} onParty={(r) => setTapped(r.id)} />}

        {s && <Book list={shown} night={date <= today} busy={busy} act={act} onEdit={edit} onCancel={cancel} />}
      </div>

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{beside && waiting}{rest}</div>
    </div>

      {part === "door" && <DoorList s={s && s.date === today ? s : null} busy={busy} act={act} onClose={closeDoor} />}
      {party && !form && <PartyDialog r={party} today={today} busy={busy} act={act} onEdit={edit} onCancel={cancel} onClose={() => setTapped(null)} onAnswer={() => { setTapped(null); pointOut(`Requests to answer (${requests.length})`); }} />}
      {cancelling && <CancelDialog r={cancelling} busy={busy} act={act} onClose={() => setCancelling(null)} />}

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
      {over && <OverDialog ask={over} busy={busy} onCancel={() => setOver(null)} onGo={async () => { const ok = await act({ ...over.body, override: true }); if (ok) setForm(null); }} />}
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
 * asks: requests waiting for an answer have their own card, so they aren't also "new" here.
 */
function ReservationLog({ log, asks, today, busy, act, onOpen }: {
  log: LogEntry[]; asks: Set<number>; today: string; busy: boolean; act: Act; onOpen: (date: string) => void;
}) {
  const [all, setAll] = useState(false);
  const fresh = log.filter((e) => !e.seen_at && !asks.has(e.id));
  const earlier = log.filter((e) => e.seen_at);
  // While there are new ones, only those: the rest is a tap away, so the day's book stays close
  const FEW = fresh.length ? 0 : 4;
  const shown = all ? earlier : earlier.slice(0, FEW);
  return (
    <Card
      title={fresh.length ? `New reservations (${fresh.length})` : "Reservation log"}
      hint={fresh.length ? undefined : "Reservations as they come in (booked or cancelled on the website, or added in the app), newest first."}
      action={fresh.length > 1 ? (
        <Btn kind="light" className="min-h-11 shrink-0 px-3.5 text-[0.94rem]" disabled={busy} onClick={() => act({ action: "seen", ids: fresh.map((e) => e.id) })}>Got it, all</Btn>
      ) : undefined}
      className={cn(fresh.length > 0 && "border-l-4 border-l-gold-ink")}
    >
      {fresh.length > 0 && (
        <ShowMore items={fresh} first={3}>{(some) => (
          <ul className="m-0 -my-1 list-none divide-y divide-ink/10 p-0" aria-label="New reservations">
            {some.map((e) => {
              const off = e.came.kind === "cancelled";
              return (
                <li key={e.id} className="flex items-start gap-3 py-3.5">
                  <div className="min-w-0 flex-1">
                    <p className={cn("m-0 text-[1.05rem] font-semibold text-ink", off && "line-through decoration-1")}>{e.name} <span className="font-normal text-ink-soft">· {guests(e.party)}</span></p>
                    <p className="m-0 text-[1rem] text-ink">{nightOf(e, today)}{statusNote(e) && <span className="text-ink-soft"> · {statusNote(e)}</span>}</p>
                    <p className="m-0 mt-0.5 text-[0.92rem] text-ink-soft"><span className={off ? "font-semibold text-tomato-ink" : undefined}>{cameWords(e)}</span> · {cameAt(e.came.at, today)}{e.notes && <> · “{e.notes}”</>}</p>
                    {e.date >= today && <button type="button" onClick={() => onOpen(e.date)} className="mt-0.5 min-h-10 cursor-pointer text-[0.96rem] font-semibold text-gold-ink underline underline-offset-3 hover:text-ink">See the night<span className="sr-only"> ({nightOf(e, today)})</span></button>}
                  </div>
                  <Btn className="min-h-12 shrink-0 px-4" disabled={busy} onClick={() => act({ action: "seen", ids: [e.id] })}>Got it<span className="sr-only"> ({e.number}, {e.name})</span></Btn>
                </li>
              );
            })}
          </ul>
        )}</ShowMore>
      )}
      {fresh.length > 0 && shown.length > 0 && <h3 className="m-0 mt-5 mb-1 font-sans text-[0.96rem] font-semibold text-ink-soft">Earlier</h3>}
      {shown.length > 0 ? (
        <ul className="m-0 list-none divide-y divide-ink/8 p-0" aria-label="Reservations already seen">
          {shown.map((e) => (
            <li key={e.id} className="py-2.5">
              <p className="m-0 text-[0.98rem] text-ink">
                <span className={cn("font-medium", (e.status === "cancelled" || e.status === "declined") && "line-through decoration-1")}>{e.name}</span>
                <span className="text-ink-soft"> · {guests(e.party)} · </span>{nightOf(e, today)}
                {statusNote(e) && <span className="text-ink-soft"> · {statusNote(e)}</span>}
              </p>
              <p className="m-0 mt-0.5 text-[0.86rem] text-ink-soft">{cameWords(e)} {cameAt(e.came.at, today)} · {e.number} · seen by {e.seen_by || "the owners"}</p>
            </li>
          ))}
        </ul>
      ) : fresh.length === 0 && (
        <p className="m-0 text-[0.96rem] text-ink-soft">None in the last two weeks. New ones show here as they come in, with a note on the screen and a number on the Reservations tab.</p>
      )}
      {earlier.length > FEW && (
        <Btn kind="ghost" className="mt-1 min-h-11 px-0 text-[0.96rem] underline underline-offset-2" onClick={() => setAll((v) => !v)}>{all ? "Fewer" : fresh.length ? `Earlier reservations (${earlier.length})` : `All ${earlier.length} from the last two weeks`}</Btn>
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
    <div className="flex items-center gap-2 tight-sm:flex-wrap">
      <button type="button" onClick={() => onPick(addDays(date, -1))} disabled={date <= today} aria-label="The day before" className="grid size-12 shrink-0 cursor-pointer place-items-center rounded-xl border border-ink/15 bg-white text-ink hover:border-ink disabled:cursor-default disabled:opacity-35">
        <IconChevronLeft size={20} />
      </button>
      <div ref={strip} className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-1 tight-sm:order-first tight-sm:basis-full [scrollbar-width:none]" role="group" aria-label="Day">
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
      <input type="date" value={date} min={today} onChange={(e) => e.target.value && onPick(e.target.value)} aria-label="Pick a day" className="h-12 shrink-0 cursor-pointer rounded-xl border border-ink/15 bg-white px-[min(0.75rem,2.4vw)] text-[max(16px,min(1rem,5.2vw))] text-ink tight-sm:min-w-0 tight-sm:flex-1" />
    </div>
  );
}

/* ---------- requests from big parties ---------- */

function Requests({ list, busy, act, today, onOpen }: { list: Reservation[]; busy: boolean; act: Act; today: string; onOpen: (date: string) => void }) {
  const [declining, setDeclining] = useState<number | null>(null);
  const [note, setNote] = useState("");
  return (
    <Card title={`Requests to answer (${list.length})`} hint="Too big to book online by themselves. They're emailed your answer." className="border-l-4 border-l-tomato">
      <ul className="m-0 -my-1 list-none divide-y divide-ink/10 p-0">
        {list.map((r) => (
          <li key={r.id} className="py-3.5">
            <p className="m-0 text-[1.05rem] font-semibold text-ink">{r.name} · party of {r.party}</p>
            <p className="m-0 text-[1rem] text-ink">{dayName(r.date, today)}{r.date !== today && r.date !== addDays(today, 1) ? "" : `, ${shortDate(r.date)}`} at {r.label} <span className="text-ink-soft">· {r.number}</span></p>
            <GuestBadges g={r.guest} className="mt-1.5" />
            {r.notes && <p className="m-0 mt-1 text-[0.98rem]">“{r.notes}”</p>}
            <p className="m-0 mt-1 text-[0.94rem] text-ink-soft">Holds {tablesWord(r.tables)} for {minutesText(r.minutes)} once confirmed{r.phone && <> · <a href={`tel:${r.phone}`} className="text-ink underline underline-offset-2">{r.phone}</a></>}</p>
            {declining === r.id ? (
              <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-2">
                <Label htmlFor={`decline-${r.id}`}>A note to the guest (optional)</Label>
                <textarea id={`decline-${r.id}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. We're full at 6:30, but could seat you at 5:00. Call us!" className={cn(fieldClass, "h-auto py-2.5")} />
                <div className="flex flex-wrap gap-2">
                  <Btn kind="danger" disabled={busy} onClick={async () => { if ((await ask({ title: `Decline ${r.name}'s request?`, body: r.hasEmail ? <>They're emailed right away{note.trim() ? <>, with your note: “{note.trim()}”</> : ", with no note"}.</> : "There's no email for them, so call to let them know.", yes: "Yes, decline it", danger: true })) && (await act({ action: "decline", id: r.id, note }))) { setDeclining(null); setNote(""); } }}>Decline{r.hasEmail ? " and email them" : ""}</Btn>
                  <Btn kind="ghost" onClick={() => setDeclining(null)}>Back</Btn>
                </div>
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                <Btn disabled={busy} onClick={async () => { if (await ask({ title: `Confirm ${r.name}'s party of ${r.party}?`, body: `${dayName(r.date, today)} at ${r.label}. ${r.hasEmail ? "It holds their tables, and emails them that they're booked." : "It holds their tables. There's no email for them, so call to let them know."}`, yes: "Yes, confirm it" })) act({ action: "confirm", id: r.id }, "Confirm anyway"); }}>Confirm</Btn>
                <Btn kind="light" disabled={busy} onClick={() => { setDeclining(r.id); setNote(""); }}>Decline…</Btn>
                <Btn kind="ghost" onClick={() => onOpen(r.date)}>See the night<span className="sr-only"> ({shortDate(r.date)}, {r.name})</span></Btn>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------- the night's list ---------- */

type Act = (b: Record<string, unknown>, verb?: string, quiet?: boolean) => Promise<boolean>;

/** Who they are and how to reach them: the lines under a name, in the book and in a party's window */
function PartyLines({ r }: { r: Reservation }) {
  return (
    <>
      <p className="m-0 mt-1 text-[0.94rem] text-ink-soft">
        {tablesWord(r.tables)} · {r.number} · {r.source === "online" ? "online" : `added by ${r.created_by || "the app"}`}
        {r.phone && <> · <a href={`tel:${r.phone}`} className="inline-flex items-center gap-0.5 text-ink underline underline-offset-2"><IconPhone size={13} />{r.phone}</a></>}
        {r.email && <> · <a href={`mailto:${r.email}`} className="inline-flex items-center gap-0.5 break-all text-ink underline underline-offset-2"><IconMail size={13} />{r.email}</a></>}
      </p>
      {r.notes && <p className="m-0 mt-1 text-[0.98rem] text-ink">“{r.notes}”</p>}
      {r.over && <p className="m-0 mt-1.5 inline-flex items-center gap-1.5 rounded-md bg-tomato/10 px-2 py-1 text-[0.86rem] font-medium text-tomato-ink"><IconAlertTriangle size={14} /> Over the limit: {r.over}</p>}
      {r.hasEmail && r.confirmation_sent === false && <p className="m-0 mt-1.5 text-[0.86rem] text-tomato-ink">The confirmation email didn't go out.</p>}
    </>
  );
}

/** What can be done with a party. night: it's this night (or one gone by), so they can be seated or marked a no-show */
function PartyButtons({ r, night, busy, act, onEdit, onCancel, onDone }: { r: Reservation; night: boolean; busy: boolean; act: Act; onEdit: (r: Reservation) => void; onCancel: (r: Reservation) => void; onDone?: () => void }) {
  const set = async (status: string, verb?: string) => { if (await act({ action: "status", id: r.id, status }, verb)) onDone?.(); };
  return r.status === "booked" ? (
    <>
      {night && <Btn className="min-h-11 px-4" disabled={busy} onClick={() => set("seated")}>Seated</Btn>}
      {night && <Btn kind="light" className="min-h-11 px-4" disabled={busy} onClick={() => set("noshow")}>No-show</Btn>}
      <Btn kind="light" className="min-h-11 px-4" disabled={busy} onClick={() => onEdit(r)}>Change</Btn>
      <Btn kind="ghost" className="min-h-11" disabled={busy} onClick={() => onCancel(r)}>Cancel…</Btn>
    </>
  ) : (
    <Btn kind="light" className="min-h-11 px-4" disabled={busy} onClick={() => set("booked", "Book it anyway")}>{r.status === "seated" ? "Undo seated" : "Back to booked"}</Btn>
  );
}

function Book({ list, night, ...rest }: { list: Reservation[]; night: boolean; busy: boolean; act: Act; onEdit: (r: Reservation) => void; onCancel: (r: Reservation) => void }) {
  const rows = list.filter((r) => r.status !== "requested" && r.status !== "declined");
  if (!rows.length) return null;
  return (
    <Card title="The book">
      <ul className="@container m-0 -my-1 list-none divide-y divide-ink/10 p-0">
        {rows.map((r) => {
          const gone = r.status === "cancelled" || r.status === "noshow";
          return (
            <li key={r.id} className={cn("grid grid-cols-[3.9rem_minmax(0,1fr)] gap-x-3 gap-y-3 py-4 @lg:grid-cols-[3.9rem_minmax(0,1fr)_auto]", gone && "opacity-60")}>
              <div>
                <p className="m-0 text-[1.15rem] leading-tight font-semibold text-ink tabular-nums">{r.label.replace(/ [AP]M$/, "")}</p>
                <p className="m-0 mt-0.5 text-[0.88rem] text-ink-soft tabular-nums">to {r.endLabel.replace(/ [AP]M$/, "")}</p>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <p className={cn("m-0 text-[1.08rem] leading-snug font-semibold text-ink", gone && "line-through")}>{r.name} <span className="font-normal text-ink-soft">· {guests(r.party)}</span></p>
                  {r.status !== "booked" && <span className={cn("rounded-full px-2.5 py-0.5 text-[0.84rem] font-semibold", r.status === "seated" ? "bg-[#E6F0E1] text-[#2F5A26]" : "bg-tomato/10 text-tomato-ink")}>{STATUS_LABEL[r.status]}</span>}
                  <GuestBadges g={r.guest} />
                </div>
                <PartyLines r={r} />
              </div>
              <div className="col-span-full grid grid-cols-2 content-start gap-2 @lg:col-auto @lg:has-[>:only-child]:grid-cols-1"><PartyButtons r={r} night={night} {...rest} /></div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** A party tapped on the evening's board */
function PartyDialog({ r, today, onClose, onAnswer, ...rest }: { r: Reservation; today: string; busy: boolean; act: Act; onEdit: (r: Reservation) => void; onCancel: (r: Reservation) => void; onClose: () => void; onAnswer: () => void }) {
  const asked = r.status === "requested";
  return (
    <Dialog title={r.name} onClose={onClose}>
      <p className="m-0 text-[1.1rem] text-ink">{guests(r.party)}, {r.label} to {r.endLabel}{r.status !== "booked" && !asked && <strong> · {STATUS_LABEL[r.status]}</strong>}</p>
      <GuestBadges g={r.guest} className="mt-1.5" />
      <PartyLines r={r} />
      {asked && <p className="m-0 mt-3 rounded-lg bg-gold/20 px-3.5 py-2.5 text-[0.98rem] text-ink">They asked for this table on the website. It isn't held for them until you confirm it.</p>}
      <div className="mt-5 flex flex-wrap gap-2">
        {asked ? <Btn onClick={onAnswer}>Answer it</Btn> : <PartyButtons r={r} night={r.date <= today} {...rest} onDone={onClose} />}
      </div>
    </Dialog>
  );
}

function CancelDialog({ r, busy, act, onClose }: { r: Reservation; busy: boolean; act: Act; onClose: () => void }) {
  const [tell, setTell] = useState(true);
  return (
    <Dialog title={`Cancel ${r.name}'s reservation?`} onClose={onClose}>
      <p className="m-0 text-[1.05rem] text-ink">{guests(r.party)} at {r.label}. Their tables open up again.</p>
      {r.hasEmail && (
        <label className="mt-4 flex cursor-pointer items-center gap-3 text-[1rem] text-ink">
          <input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} className="size-6 accent-[var(--ink)]" /> Email them that it's cancelled
        </label>
      )}
      <div className="mt-6 flex flex-wrap gap-2.5">
        <Btn kind="light" className="flex-1" onClick={onClose}>Keep it</Btn>
        <Btn kind="danger" className="flex-1" disabled={busy} onClick={async () => { if (await act({ action: "status", id: r.id, status: "cancelled", tell })) onClose(); }}>Yes, cancel it</Btn>
      </div>
    </Dialog>
  );
}

/* ---------- adding or changing a reservation ---------- */

/** Party size: − n + */
export function Num({ id, value, min, max, onChange, label }: { id: string; value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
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
    date: r?.date ?? s.date, time: r?.time ?? (form.mode === "add" ? form.time : "") ?? "", party: r?.party ?? 2,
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

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.time) return setProblem("Choose the time.");
    if (!f.name.trim()) return setProblem("Enter the guest's name.");
    if (!f.phone.trim() && !f.email.trim() && !r?.hasEmail) return setProblem("Enter a phone number to reach them.");
    const body: Record<string, unknown> = { action: r ? "edit" : "add", ...(r ? { id: r.id } : {}), date: f.date, time: f.time, party: f.party, name: f.name, phone: f.phone, notes: f.notes };
    if (showEmail) body.email = f.email;
    body.confirm = r ? confirm && moved : confirm;
    if (body.confirm && s.canOnline && (f.email.trim() || r?.hasEmail) && !(await ask({
      title: r ? "Save it and email them?" : "Add it and email them?",
      body: <>{f.name.trim()}, {guests(f.party)}, {shortDate(f.date)} at {timeLabel(toMinutes(f.time))}. {r ? "The new time" : "A confirmation"} goes to {f.email.trim() ? <strong className="break-all">{f.email.trim()}</strong> : "their email address"}.</>,
      yes: r ? "Yes, save and email" : "Yes, add and email", no: "Go back",
    }))) return;
    onSave(body);
  }

  return (
    <Dialog title={r ? `Change ${r.number}` : "Add a reservation"} onClose={onClose}>
      <form onSubmit={submit} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className={pairs}>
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
        <div className="grid gap-3 room-sm:grid-cols-2">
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

export function Rules({ s, owner }: { s: ReservationsScreen; owner: boolean }) {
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
