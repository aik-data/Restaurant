/*
 * The Timesheet tab, on the kitchen tablet (both views): Clock in and Clock out. An employee
 * taps one and types their own 4-digit PIN on the keypad (or a keyboard); the time is kept
 * to the minute. Below: who's on the clock now. The owners give out the PINs, see the hours
 * and fix mistakes in the Employees tab. The backend (worker/src/timesheet.js) checks every PIN.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { IconBackspace, IconCircleCheck, IconLoader2, IconLogin2, IconLogout2, IconX } from "@tabler/icons-react";
import { clockPunch, fetchClock, SignedOut, type ClockScreen, type Punch } from "./api";
import { Btn, Card, longDate } from "./ui";
import { tehachapiNow, timeLabel } from "@/lib/pickup.js";
import { durationText, PIN_LENGTH } from "@/lib/timesheet.js";
import { cn } from "@/lib/utils";

const REFRESH_MS = 30_000;
type Props = { token: string; owner: boolean; onSignedOut: (why?: string) => void; onEmployees?: () => void };

export default function TimesheetTab({ token, owner, onSignedOut, onEmployees }: Props) {
  const [s, setS] = useState<ClockScreen | null>(null);
  const [err, setErr] = useState("");
  const [pad, setPad] = useState<"in" | "out" | null>(null);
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
            {owner ? "Add each employee and give them their own 4-digit PIN in the Employees tab. Then they clock in and out here." : "The owners add each employee and their own 4-digit PIN in the kitchen app's Employees tab. Then you clock in and out here."}
          </p>
          {owner && onEmployees && <Btn kind="gold" className="mt-4" onClick={onEmployees}>Add employees</Btn>}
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
          <p className="m-0 mt-4 text-center text-[0.9rem] text-ink-soft">Tap one, then type your own 4-digit PIN.</p>
        </Card>
      )}

      <Card title="On the clock now">
        {!s ? (
          <p className="m-0 text-ink-soft">{err ? "—" : "Loading…"}</p>
        ) : s.onClock.length ? (
          <ul className="m-0 list-none p-0">
            {s.onClock.map((p) => (
              <li key={p.name + p.since} className="flex items-baseline justify-between gap-3 border-t border-ink/8 py-2.5 first:border-t-0 first:pt-0">
                <span className="min-w-0 truncate font-medium text-ink">{p.name}</span>
                <span className="shrink-0 text-[0.9rem] text-ink-soft tabular-nums">since {p.since} · {durationText(p.minutes)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-ink-soft">Nobody is clocked in right now.</p>
        )}
      </Card>
      {owner && s && s.employees > 0 && <p className="m-0 text-center text-[0.88rem] text-ink-soft">Hours, PINs and fixes are in the Employees tab.</p>}

      {pad && <PinPad kind={pad} token={token} onClose={closePad} onDone={setS} onSignedOut={onSignedOut} />}
    </div>
  );
}

/** The PIN keypad: four digits and it goes; then who was clocked in or out, and when */
function PinPad({ kind, token, onClose, onDone, onSignedOut }: { kind: "in" | "out"; token: string; onClose: () => void; onDone: (s: ClockScreen) => void; onSignedOut: (why?: string) => void }) {
  const [pin, setPin] = useState("");
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<Punch | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const doneBtn = useRef<HTMLButtonElement>(null);
  const title = kind === "in" ? "Clock in" : "Clock out";

  const send = useCallback(async (p: string) => {
    setSending(true);
    setErr("");
    try {
      const s = await clockPunch(token, kind, p);
      onDone(s);
      setDone(s.done ?? { kind, name: "", label: "", note: "" });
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
  // Done: back to the two buttons after a few seconds (longer when there's a note to read)
  useEffect(() => {
    if (!done) return;
    doneBtn.current?.focus();
    const id = window.setTimeout(onClose, done.note ? 15_000 : 5_000);
    return () => window.clearTimeout(id);
  }, [done, onClose]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink/55 px-4 py-6 backdrop-blur-[2px] lg:pl-60" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="pin-title" className="w-full max-w-[380px] rounded-2xl bg-white p-6 shadow-[0_30px_60px_-30px_rgb(0_0_0/.6)] outline-none">
        {done ? (
          <div className="grid justify-items-center gap-1.5 text-center">
            <IconCircleCheck size={64} stroke={1.5} className="text-veg" aria-hidden="true" />
            <h2 id="pin-title" className="m-0 font-sans text-[1.3rem] font-semibold text-ink">{done.kind === "in" ? "Clocked in" : "Clocked out"}</h2>
            <p className="m-0 text-[1.5rem] leading-tight font-semibold text-ink">{done.name}</p>
            <p className="m-0 text-[1.1rem] text-ink-soft tabular-nums">
              {done.kind === "in" ? done.label : `${done.from} – ${done.label} · ${durationText(done.minutes ?? 0)}`}
            </p>
            {done.note && <p className="m-0 mt-3 rounded-lg bg-gold/18 px-3.5 py-2.5 text-left text-[0.92rem] text-ink">{done.note}</p>}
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
