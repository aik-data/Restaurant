/*
 * The Timesheet tab, on the kitchen tablet (the kitchen view only): Clock in and Clock out. An
 * employee taps one and types their own 4-digit PIN on the keypad (or a keyboard); the time is
 * kept to the minute. My hours: with their PIN, an employee sees their own shifts in this pay
 * period and the last one (the screen closes by itself, so the next person doesn't see it).
 * Below: who's on the clock now. The owners give out the PINs, see the hours and fix mistakes
 * in the Employees tab. The backend (worker/src/timesheet.js) checks every PIN.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { IconBackspace, IconCalendarTime, IconCircleCheck, IconLoader2, IconLogin2, IconLogout2, IconX } from "@tabler/icons-react";
import { clockPunch, fetchClock, fetchMyHours, SignedOut, type ClockScreen, type MyHours, type Punch } from "./api";
import { Btn, Card, holdPage, longDate } from "./ui";
import { tehachapiNow, timeLabel } from "@/lib/pickup.js";
import { decimalHours, durationText, PIN_LENGTH } from "@/lib/timesheet.js";
import { cn } from "@/lib/utils";

const REFRESH_MS = 30_000;
/** How long My hours stays open without a tap */
const HOURS_OPEN_MS = 60_000;
type Kind = "in" | "out" | "hours";
type Props = { token: string; onSignedOut: (why?: string) => void };

export default function TimesheetTab({ token, onSignedOut }: Props) {
  const [s, setS] = useState<ClockScreen | null>(null);
  const [err, setErr] = useState("");
  const [pad, setPad] = useState<Kind | null>(null);
  const [clock, setClock] = useState(() => tehachapiNow(new Date()));

  const load = useCallback(async () => {
    try {
      setS(await fetchClock(token));
      setErr("");
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut(e.message);
      else setErr(e instanceof Error ? e.message : "Couldn't load the timesheet.");
    }
  }, [token, onSignedOut]);

  useEffect(() => {
    load();
    const id = window.setInterval(() => { if (document.visibilityState === "visible") load(); }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [load]);

  // The clock on the screen (Tehachapi time)
  useEffect(() => {
    const id = window.setInterval(() => setClock(tehachapiNow(new Date())), 5_000);
    return () => window.clearInterval(id);
  }, []);

  const closePad = useCallback(() => setPad(null), []);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {err && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato-ink">{err}</p>}
      {s && s.employees === 0 ? (
        <Card title="Nobody is on the timesheet yet">
          <p className="m-0 text-[0.95rem] text-ink-soft">
            The owners add each employee and their own 4-digit PIN in the owner view's Employees tab. Then you clock in and out here.
          </p>
        </Card>
      ) : (
        <Card>
          <div className="text-center">
            <p className="m-0 font-display text-[3.4rem] leading-none text-ink tabular-nums">{timeLabel(clock.minutes)}</p>
            <p className="m-0 mt-2 text-[0.95rem] text-ink-soft">{longDate(clock.date)}</p>
          </div>
          <div className="mt-6 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setPad("in")}
              className="flex h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl bg-gold text-[1.35rem] font-semibold text-[#1A120B] transition-colors hover:bg-gold-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              <IconLogin2 size={34} stroke={1.6} aria-hidden="true" /> Clock in
            </button>
            <button
              type="button"
              onClick={() => setPad("out")}
              className="flex h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl bg-ink text-[1.35rem] font-semibold text-cream transition-colors hover:bg-ink/90 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-gold"
            >
              <IconLogout2 size={34} stroke={1.6} aria-hidden="true" /> Clock out
            </button>
          </div>
          <button
            type="button"
            onClick={() => setPad("hours")}
            className="mt-3 flex min-h-14 w-full cursor-pointer items-center justify-center gap-2.5 rounded-2xl border border-ink/15 bg-white text-[1.1rem] font-semibold text-ink transition-colors hover:border-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            <IconCalendarTime size={24} stroke={1.6} aria-hidden="true" /> My hours
          </button>
          <p className="m-0 mt-4 text-center text-[0.9rem] text-ink-soft">Tap one, then type your own 4-digit PIN.</p>
        </Card>
      )}

      <Card title="On the clock now">
        {!s ? (
          <p className="m-0 text-ink-soft">{err ? "—" : "Loading…"}</p>
        ) : s.onClock.length ? (
          <ul className="m-0 list-none p-0">
            {s.onClock.map((p) => (
              <li key={p.name + p.since} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-ink/8 py-2.5 first:border-t-0 first:pt-0">
                <span className="min-w-0 font-medium break-words text-ink">{p.name}</span>
                <span className="shrink-0 text-[0.9rem] text-ink-soft tabular-nums">since {p.since} · {durationText(p.minutes)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-ink-soft">Nobody is clocked in right now.</p>
        )}
      </Card>

      {pad && <PinPad kind={pad} token={token} onClose={closePad} onDone={setS} onSignedOut={onSignedOut} />}
    </div>
  );
}

/**
 * The PIN keypad: four digits and it goes; then who was clocked in or out, and when, or (My hours)
 * the employee's own shifts
 */
function PinPad({ kind, token, onClose, onDone, onSignedOut }: { kind: Kind; token: string; onClose: () => void; onDone: (s: ClockScreen) => void; onSignedOut: (why?: string) => void }) {
  const [pin, setPin] = useState("");
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState("");
  const [punched, setPunched] = useState<Punch | null>(null);
  const [hours, setHours] = useState<MyHours | null>(null);
  // A tap or a scroll on My hours keeps it open a while longer
  const [touched, setTouched] = useState(0);
  const done = !!punched || !!hours;
  const box = useRef<HTMLDivElement>(null);
  const doneBtn = useRef<HTMLButtonElement>(null);
  const title = kind === "in" ? "Clock in" : kind === "out" ? "Clock out" : "My hours";

  const send = useCallback(async (p: string) => {
    setSending(true);
    setErr("");
    try {
      if (kind === "hours") setHours(await fetchMyHours(token, p));
      else {
        const s = await clockPunch(token, kind, p);
        onDone(s);
        setPunched(s.done ?? { kind, name: "", label: "", note: "" });
      }
    } catch (e) {
      if (e instanceof SignedOut) { onClose(); onSignedOut(e.message); return; }
      setErr(e instanceof Error ? e.message : "That didn't go through. Try again.");
      setPin("");
    } finally {
      setSending(false);
    }
  }, [token, kind, onDone, onClose, onSignedOut]);

  // Four digits: check them
  useEffect(() => {
    if (pin.length === PIN_LENGTH && !sending && !done) send(pin);
  }, [pin]); // eslint-disable-line react-hooks/exhaustive-deps

  const press = useCallback((k: string) => {
    if (sending || done) return;
    if (k !== "back" && k !== "clear") setErr("");
    setPin((p) => (k === "back" ? p.slice(0, -1) : k === "clear" ? "" : p.length >= PIN_LENGTH ? p : p + k));
  }, [sending, done]);

  // A keyboard works too (a computer, or a tablet with one)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onClose();
      if (done) { if (e.key === "Enter") onClose(); return; }
      if (/^\d$/.test(e.key)) { e.preventDefault(); press(e.key); }
      else if (e.key === "Backspace") { e.preventDefault(); press("back"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press, done, onClose]);

  useEffect(() => { box.current?.focus(); }, []);
  useEffect(holdPage, []);
  useEffect(() => { if (done) doneBtn.current?.focus({ preventScroll: true }); }, [done]);
  // Done: back to the buttons after a few seconds (longer with a note to read, or hours to look over)
  useEffect(() => {
    if (!done) return;
    const id = window.setTimeout(onClose, hours ? HOURS_OPEN_MS : punched?.note ? 15_000 : 5_000);
    return () => window.clearTimeout(id);
  }, [done, hours, punched, touched, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-y-auto overscroll-contain bg-ink/55 px-4 py-6 backdrop-blur-[2px] room-lg:pl-60"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} onScroll={() => setTouched((n) => n + 1)}
    >
      <div
        ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="pin-title"
        onPointerDown={() => setTouched((n) => n + 1)}
        className={cn("w-full rounded-2xl bg-white p-6 shadow-[0_30px_60px_-30px_rgb(0_0_0/.6)] outline-none", hours ? "max-w-[560px]" : "max-w-[380px]")}
      >
        {hours ? (
          <HoursView hours={hours} doneBtn={doneBtn} onClose={onClose} />
        ) : punched ? (
          <div className="grid justify-items-center gap-1.5 text-center">
            <IconCircleCheck size={64} stroke={1.5} className="text-veg" aria-hidden="true" />
            <h2 id="pin-title" className="m-0 font-sans text-[1.3rem] font-semibold text-ink">{punched.kind === "in" ? "Clocked in" : "Clocked out"}</h2>
            <p className="m-0 text-[1.5rem] leading-tight font-semibold text-ink">{punched.name}</p>
            <p className="m-0 text-[1.1rem] text-ink-soft tabular-nums">
              {punched.kind === "in" ? punched.label : `${punched.from} – ${punched.label} · ${durationText(punched.minutes ?? 0)}`}
            </p>
            {punched.note && <p className="m-0 mt-3 rounded-lg bg-gold/18 px-3.5 py-2.5 text-left text-[0.92rem] text-ink">{punched.note}</p>}
            <Btn ref={doneBtn} kind="dark" onClick={onClose} className="mt-4 w-full">Done</Btn>
          </div>
        ) : (
          <>
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <h2 id="pin-title" className="m-0 font-sans text-[1.3rem] font-semibold text-ink">{title}</h2>
                <p className="m-0 mt-0.5 text-[0.92rem] text-ink-soft">Type your 4-digit PIN.</p>
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className="-mt-1 -mr-2 grid size-10 cursor-pointer place-items-center rounded-full text-ink-soft hover:bg-paper-2"><IconX size={20} /></button>
            </div>
            <div aria-hidden="true" className="flex justify-center gap-4">
              {Array.from({ length: PIN_LENGTH }, (_, i) => (
                <span key={i} className={cn("size-4 rounded-full border-2 border-ink transition-colors", i < pin.length && "bg-ink")} />
              ))}
            </div>
            <p className="m-0 mt-2 mb-3 min-h-6 text-center text-[0.9rem] text-ink-soft" aria-live="polite">
              {sending ? <><IconLoader2 size={16} className="mr-1 inline animate-spin align-[-3px]" aria-hidden="true" />Checking…</> : <span className="sr-only">{pin.length} of {PIN_LENGTH} numbers typed</span>}
            </p>
            {err && <p role="alert" className="m-0 mb-4 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato-ink">{err}</p>}
            <div className="grid grid-cols-3 gap-2.5">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => <Key key={d} onClick={() => press(d)} disabled={sending}>{d}</Key>)}
              <Key onClick={() => press("clear")} disabled={sending} small>Clear</Key>
              <Key onClick={() => press("0")} disabled={sending}>0</Key>
              <Key onClick={() => press("back")} disabled={sending} label="Delete"><IconBackspace size={26} stroke={1.6} aria-hidden="true" /></Key>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** An employee's own hours: this pay period so far, then the one before, every day and shift */
function HoursView({ hours, doneBtn, onClose }: { hours: MyHours; doneBtn: Ref<HTMLButtonElement>; onClose: () => void }) {
  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 id="pin-title" className="m-0 font-sans text-[1.3rem] font-semibold text-ink">{hours.name}'s hours</h2>
          <p className="m-0 mt-0.5 text-[0.9rem] text-ink-soft">This closes by itself after a minute.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="-mt-1 -mr-2 grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-ink-soft hover:bg-paper-2"><IconX size={20} /></button>
      </div>
      {hours.periods.map((p) => (
        <section key={p.start} aria-labelledby={`mine-${p.start}`} className="border-t border-ink/10 py-3.5">
          <div className="flex items-start justify-between gap-3">
            <h3 id={`mine-${p.start}`} className="m-0 font-sans text-[1rem] leading-snug font-semibold text-ink">
              {p.current ? "This pay period" : "Last pay period"}
              <span className="block text-[0.9rem] font-normal text-ink-soft">{p.label}{p.current ? ", so far" : ""}</span>
            </h3>
            <p className="m-0 shrink-0 text-right leading-tight">
              <span className="text-[1.15rem] font-semibold text-ink tabular-nums">{decimalHours(p.minutes)} h</span>
              <span className="block text-[0.8rem] text-ink-soft">{durationText(p.minutes)}</span>
            </p>
          </div>
          {p.days.length ? (
            <ul className="m-0 mt-2 list-none p-0">
              {p.days.map((d) => (
                <li key={d.date} className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-start gap-x-2.5 border-t border-ink/8 py-2 text-[0.95rem] first:border-t-0">
                  <span className="font-medium text-ink">{d.label}</span>
                  <span className="grid gap-0.5 tabular-nums">
                    {d.shifts.map((sh) => (
                      <span key={sh.id} className={cn("text-ink", sh.state === "missing" && "text-tomato-ink", sh.state === "now" && "text-veg")}>
                        {sh.inLabel} – {sh.state === "missing" ? "no clock-out" : sh.state === "now" ? "on the clock" : sh.outLabel + (sh.nextDay ? " (next day)" : "")}
                        {sh.edited && <span className="block text-[0.8rem] text-ink-soft">{sh.source === "added" ? "Added" : "Changed"} by {sh.edited.by}</span>}
                      </span>
                    ))}
                  </span>
                  <span className="text-right font-semibold text-ink tabular-nums">{decimalHours(d.minutes)} h</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 mt-1 text-[0.92rem] text-ink-soft">No shifts.</p>
          )}
          {p.missing > 0 && (
            <p className="m-0 mt-2 rounded-lg bg-tomato/10 px-3 py-2 text-[0.9rem] text-tomato-ink">
              {p.missing === 1 ? "A shift has" : `${p.missing} shifts have`} no clock-out, so {p.missing === 1 ? "it isn't" : "they aren't"} counted. Tell the owners when you left.
            </p>
          )}
        </section>
      ))}
      <Btn ref={doneBtn} kind="dark" onClick={onClose} className="mt-2 w-full">Done</Btn>
    </div>
  );
}

function Key({ children, onClick, disabled, small, label }: { children: ReactNode; onClick: () => void; disabled?: boolean; small?: boolean; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={cn(
        "grid h-16 cursor-pointer place-items-center rounded-2xl border border-ink/12 bg-paper font-semibold text-ink tabular-nums transition-colors select-none hover:bg-paper-2 active:bg-ink active:text-cream disabled:cursor-wait disabled:opacity-60",
        small ? "text-[0.95rem]" : "text-[1.6rem]"
      )}
    >
      {children}
    </button>
  );
}
