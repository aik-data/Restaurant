/*
 * The Employees tab (the owners): each pay period's hours (the 1st to the 15th, the 16th to
 * the month's last day) per person, with every day they worked, the day's hours and the
 * running total, and their pay (hours × their hourly rate); forgotten clock-outs to fix;
 * adding, changing or removing a shift; the employees, their 4-digit PINs and hourly rates;
 * and emailing the pay period to the accountant (a spreadsheet attached; the same one
 * downloads here). The rules are in lib/timesheet.js; the backend (worker/src/timesheet.js)
 * checks every change.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { IconAlertTriangle, IconChevronLeft, IconChevronRight, IconDownload, IconEye, IconEyeOff, IconLoader2, IconMailForward, IconPencil, IconPlus, IconUserPlus } from "@tabler/icons-react";
import { employeesAct, fetchEmployees, SignedOut, type Employee, type EmployeesScreen, type ReportPerson, type ShiftView } from "./api";
import { Btn, Card, Dialog, Label, fieldClass, shortDate, pairs } from "./ui";
import { toMinutes } from "@/lib/pickup.js";
import { MAX_RATE, csvName, decimalHours, dollars, durationText, isPin, makePin, money, payPeriod, periodCsv, rateCents } from "@/lib/timesheet.js";
import { cn } from "@/lib/utils";

const REFRESH_MS = 60_000;
type Say = (kind: "ok" | "err" | "new", text: string) => void;
type Props = { token: string; say: Say; onSignedOut: (why?: string) => void; onChanged: () => void };
type ShiftForm = { mode: "add"; employeeId: number; date: string } | { mode: "edit"; shift: ShiftView; name: string };
// rate: opened from "Add an hourly rate", so the rate is where the typing goes
type PersonForm = { mode: "add" } | { mode: "edit"; e: Employee; rate?: boolean };
/** A change: true once saved; a refusal comes back as an Error with the server's words */
type Act = (body: Record<string, unknown>) => Promise<boolean>;

const firstName = (name: string) => name.split(/\s+/)[0];
const errText = (e: unknown) => (e instanceof Error ? e.message : "That didn't save. Try again.");
const sentAt = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function EmployeesTab({ token, say, onSignedOut, onChanged }: Props) {
  const [period, setPeriod] = useState("");
  const [s, setS] = useState<EmployeesScreen | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [shiftForm, setShiftForm] = useState<ShiftForm | null>(null);
  const [personForm, setPersonForm] = useState<PersonForm | null>(null);
  const [sending, setSending] = useState(false);
  // A forgotten clock-out to open once its pay period is showing
  const [fix, setFix] = useState<number | null>(null);

  const load = useCallback(async (p: string) => {
    try {
      setS(await fetchEmployees(token, p));
      setErr("");
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut(e.message);
      else setErr(errText(e));
    }
  }, [token, onSignedOut]);

  useEffect(() => {
    load(period);
    const id = window.setInterval(() => { if (document.visibilityState === "visible") load(period); }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [load, period]);

  useEffect(() => {
    if (fix == null || !s) return;
    for (const p of s.report.people) for (const d of p.days) for (const sh of d.shifts) {
      if (sh.id === fix) { setFix(null); setShiftForm({ mode: "edit", shift: sh, name: p.name }); return; }
    }
  }, [fix, s]);

  const act: Act = useCallback(async (body) => {
    setBusy(true);
    try {
      const r = await employeesAct(token, { show: s?.period.start ?? period, ...body });
      setS(r);
      say("ok", r.done || "");
      onChanged();
      return true;
    } catch (e) {
      if (e instanceof SignedOut) { onSignedOut(e.message); return false; }
      throw e;
    } finally {
      setBusy(false);
    }
  }, [token, s, period, say, onChanged, onSignedOut]);
  // For buttons without a box to show the refusal in
  const tryAct = useCallback(async (body: Record<string, unknown>) => {
    try { return await act(body); } catch (e) { say("err", errText(e)); return false; }
  }, [act, say]);

  if (!s) return <p className="mt-16 text-center text-ink-soft">{err || "Loading the employees…"}</p>;
  const active = s.employees.filter((e) => e.active);
  const former = s.employees.filter((e) => !e.active);
  const worked = s.report.people.filter((p) => p.days.length);
  const idle = s.report.people.filter((p) => !p.days.length);
  const addDay = s.period.end < s.today ? s.period.end : s.today;
  const addShift = (employeeId: number) => setShiftForm({ mode: "add", employeeId, date: s.period.start <= s.today ? addDay : s.today });
  const people = (
    <People list={active} former={former} busy={busy} onAdd={() => setPersonForm({ mode: "add" })} onEdit={(e) => setPersonForm({ mode: "edit", e })} onRestore={(e) => tryAct({ action: "employee.restore", id: e.id })} />
  );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 room-xl:grid-cols-[minmax(0,1fr)_380px] room-xl:items-start">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {err && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato-ink">{err}</p>}
        {/* No one yet: start with the employees */}
        {!active.length && !former.length && people}
        <PeriodCard s={s} onPick={setPeriod} />
        {s.forgotten.length > 0 && (
          <section className="rounded-xl border border-tomato/30 bg-white p-5" aria-labelledby="forgot-title">
            <h2 id="forgot-title" className="m-0 flex items-center gap-2 font-sans text-[1.06rem] font-semibold text-tomato">
              <IconAlertTriangle size={20} stroke={1.75} aria-hidden="true" /> Forgotten clock-outs
            </h2>
            <p className="m-0 mt-1 mb-2 text-[0.9rem] text-ink-soft">Not counted until you add the time they left.</p>
            <ul className="m-0 list-none p-0">
              {s.forgotten.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-3 border-t border-ink/8 py-2.5 first:border-t-0">
                  <span className="min-w-0 text-[0.95rem] text-ink"><strong className="font-semibold">{f.name}</strong> clocked in {shortDate(f.date)} at {f.inLabel} and didn't clock out.</span>
                  <Btn kind="light" className="shrink-0" onClick={() => { setFix(f.id); if (f.period !== s.period.start) setPeriod(f.period); }}>
                    Fix<span className="sr-only"> {f.name}'s shift on {shortDate(f.date)}</span>
                  </Btn>
                </li>
              ))}
            </ul>
          </section>
        )}
        <Card
          title="Hours"
          action={active.length ? <Btn kind="light" className="-mt-1.5 shrink-0" onClick={() => addShift(active[0].id)}><IconPlus size={18} aria-hidden="true" /> Add a shift</Btn> : undefined}
          hint={<>Every day each person worked: the day's hours and the pay period so far. Tap a shift to change it.</>}
        >
          {worked.length ? worked.map((p) => {
            // Someone on the timesheet with no rate at all: a shortcut to give them one
            const e = active.find((x) => x.id === p.id && x.rate == null);
            return <PersonHours key={p.id} p={p} onEdit={(sh) => setShiftForm({ mode: "edit", shift: sh, name: p.name })} onAdd={() => addShift(p.id)} onRate={e ? () => setPersonForm({ mode: "edit", e, rate: true }) : undefined} />;
          }) : (
            <p className="m-0 text-ink-soft">{s.period.future ? "This pay period hasn't started." : "No hours in this pay period yet."}</p>
          )}
          {worked.length > 0 && idle.length > 0 && <p className="m-0 mt-4 border-t border-ink/10 pt-3 text-[0.9rem] text-ink-soft">No hours: {idle.map((p) => p.name).join(", ")}</p>}
        </Card>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Accountant s={s} busy={busy} act={act} onSend={() => setSending(true)} />
        {(active.length > 0 || former.length > 0) && people}
      </div>

      {shiftForm && <ShiftDialog form={shiftForm} people={active} today={s.today} busy={busy} act={act} onClose={() => setShiftForm(null)} />}
      {personForm && <PersonDialog form={personForm} list={s.employees} today={s.today} busy={busy} act={act} onClose={() => setPersonForm(null)} />}
      {sending && <SendDialog s={s} busy={busy} act={act} onClose={() => setSending(false)} />}
    </div>
  );
}

/* ---------- the pay period ---------- */

function PeriodCard({ s, onPick }: { s: EmployeesScreen; onPick: (p: string) => void }) {
  const p = s.period, r = s.report;
  const worked = r.people.filter((x) => x.days.length).length;
  const rated = r.people.some((x) => x.rate != null);
  const paySub = !rated ? "no hourly rates yet" : r.noRate ? `${r.noRate} ${r.noRate === 1 ? "person" : "people"} with no rate` : "hours × rate";
  const arrow = "grid size-11 shrink-0 cursor-pointer place-items-center rounded-full border border-ink/15 bg-white text-ink hover:border-ink disabled:cursor-default disabled:opacity-35";
  return (
    <Card>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => onPick(p.prev)} aria-label="The pay period before" className={arrow}><IconChevronLeft size={20} aria-hidden="true" /></button>
        <div className="min-w-0 flex-1 text-center">
          <p className="m-0 text-[0.8rem] font-semibold tracking-[0.12em] text-gold-ink uppercase">Pay period</p>
          <h2 className="m-0 font-display text-[1.7rem] leading-tight font-normal text-ink">{p.label}</h2>
          <p className="m-0 text-[0.9rem] text-ink-soft">{p.current ? "This pay period, so far" : p.over ? "Over" : "Hasn't started"}</p>
        </div>
        <button type="button" onClick={() => onPick(p.next)} disabled={p.next > s.today} aria-label="The pay period after" className={arrow}><IconChevronRight size={20} aria-hidden="true" /></button>
      </div>
      {!p.current && (
        <p className="m-0 mt-2 text-center">
          <button type="button" onClick={() => onPick("")} className="cursor-pointer text-[0.9rem] font-medium text-gold-ink underline underline-offset-2">Back to this pay period</button>
        </p>
      )}
      <dl className="m-0 mt-4 grid grid-cols-2 gap-2.5 room-sm:grid-cols-4">
        <Stat label="Hours" value={decimalHours(r.minutes)} sub={durationText(r.minutes)} />
        <Stat label="Pay" value={rated ? money(r.pay) : "—"} sub={paySub} />
        <Stat label="People" value={String(worked)} sub={`worked · ${r.shifts} ${r.shifts === 1 ? "shift" : "shifts"}`} />
        <Stat label="No clock-out" value={String(r.missing.length)} warn={r.missing.length > 0} />
      </dl>
    </Card>
  );
}

function Stat({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <div className={cn("rounded-xl bg-paper px-3.5 py-3", warn && "bg-tomato/10")}>
      <dt className={cn("text-[0.8rem] font-semibold tracking-[0.1em] text-ink-soft uppercase", warn && "text-tomato-ink")}>{label}</dt>
      {/* A long amount ("$12,345.67") a size smaller, so it fits a phone's half-width tile */}
      <dd className={cn("m-0 leading-tight font-semibold text-ink tabular-nums", value.length > 8 ? "text-[1.22rem]" : "text-[1.5rem]", warn && "text-tomato-ink")}>{value}</dd>
      {sub && <dd className="m-0 text-[0.8rem] text-ink-soft">{sub}</dd>}
    </div>
  );
}

/* ---------- each person's hours ---------- */

function PersonHours({ p, onEdit, onAdd, onRate }: { p: ReportPerson; onEdit: (sh: ShiftView) => void; onAdd: () => void; onRate?: () => void }) {
  return (
    <section className="border-t border-ink/10 pt-4 pb-3 first:border-t-0 first:pt-0" aria-labelledby={`hours-${p.id}`}>
      <div className="mb-1 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`hours-${p.id}`} className="m-0 font-sans text-[1.05rem] leading-snug font-semibold text-ink">
            {p.name}
            {!p.active && <span className="ml-2 text-[0.8rem] font-normal text-ink-soft">former employee</span>}
          </h3>
          {p.rate != null ? (
            <p className="m-0 text-[0.84rem] text-ink-soft tabular-nums">{money(p.rate)} an hour</p>
          ) : onRate ? (
            <button type="button" onClick={onRate} className="inline-flex min-h-8 cursor-pointer items-center text-[0.84rem] font-medium text-gold-ink hover:underline">
              Add an hourly rate<span className="sr-only"> for {p.name}</span>
            </button>
          ) : (
            <p className="m-0 text-[0.84rem] text-ink-soft">No hourly rate</p>
          )}
        </div>
        <p className="m-0 shrink-0 text-right leading-tight">
          <span className="text-[1.15rem] font-semibold text-ink tabular-nums">{decimalHours(p.minutes)} h</span>
          <span className="block text-[0.8rem] text-ink-soft">{durationText(p.minutes)}</span>
          {p.pay != null && <span className="mt-0.5 block font-semibold text-ink tabular-nums"><span className="sr-only">Pay: </span>{money(p.pay)}</span>}
        </p>
      </div>
      <ul className="m-0 list-none p-0">
        {p.days.map((d) => (
          // Phones: the date, then its shifts under it; wider screens: date, shifts and hours side by side
          <li key={d.date} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2.5 border-t border-ink/8 py-2 text-[0.95rem] room-sm:grid-cols-[6rem_minmax(0,1fr)_auto]">
            <span className="pt-1.5 font-medium text-ink">{d.label}</span>
            <span className="col-start-1 row-start-2 -ml-2 grid gap-1 room-sm:col-start-2 room-sm:row-start-1 room-sm:ml-0">
              {d.shifts.map((sh) => <ShiftLine key={sh.id} sh={sh} name={p.name} day={d.label} onEdit={() => onEdit(sh)} />)}
            </span>
            <span className="col-start-2 row-span-2 row-start-1 pt-1.5 text-right leading-tight tabular-nums room-sm:col-start-3 room-sm:row-span-1">
              <span className="block font-semibold text-ink">{decimalHours(d.minutes)} h</span>
              <span className="block text-[0.8rem] text-ink-soft">{decimalHours(d.running)} so far</span>
              {d.long && <span className="mt-1 inline-block rounded bg-gold/25 px-1.5 text-[0.8rem] font-semibold text-ink">over 8 h</span>}
            </span>
          </li>
        ))}
      </ul>
      {p.active && (
        <button type="button" onClick={onAdd} className="mt-1 inline-flex min-h-9 cursor-pointer items-center gap-1 text-[0.9rem] font-medium text-gold-ink hover:underline">
          <IconPlus size={15} aria-hidden="true" /> Add a shift for {firstName(p.name)}
        </button>
      )}
    </section>
  );
}

function ShiftLine({ sh, name, day, onEdit }: { sh: ShiftView; name: string; day: string; onEdit: () => void }) {
  const end = sh.state === "missing" ? "no clock-out" : sh.state === "now" ? "on the clock" : sh.outLabel + (sh.nextDay ? " (next day)" : "");
  return (
    <button
      type="button"
      onClick={onEdit}
      className={cn(
        "flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-left text-ink hover:bg-paper",
        sh.state === "missing" && "bg-tomato/8 text-tomato-ink hover:bg-tomato/12",
        sh.state === "now" && "text-veg"
      )}
    >
      <span className="sr-only">Change {name}'s shift on {day}: </span>
      <span className="min-w-0 flex-1 tabular-nums">
        {sh.inLabel} – {end}
        {sh.state === "now" && <span className="text-ink-soft"> · {durationText(sh.soFar)} so far</span>}
        {sh.edited && <span className="block text-[0.8rem] text-ink-soft">{sh.source === "added" ? "Added" : "Changed"} by {sh.edited.by}</span>}
      </span>
      <IconPencil size={16} stroke={1.6} aria-hidden="true" className="shrink-0 opacity-60" />
    </button>
  );
}

/* ---------- the accountant ---------- */

function Accountant({ s, busy, act, onSend }: { s: EmployeesScreen; busy: boolean; act: Act; onSend: () => void }) {
  const [editing, setEditing] = useState(!s.accountant);
  const [email, setEmail] = useState(s.accountant);
  const [err, setErr] = useState("");
  useEffect(() => { setEmail(s.accountant); setEditing(!s.accountant); }, [s.accountant]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setErr("");
    try { if (await act({ action: "accountant", email: email.trim() })) setEditing(false); } catch (x) { setErr(errText(x)); }
  }
  function download() {
    const blob = new Blob(["﻿" + periodCsv(s.report)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = csvName(s.period);
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  return (
    <Card title="Your accountant" hint="Email them the pay period's hours, with a spreadsheet attached. A copy goes to the restaurant's inbox.">
      {editing ? (
        <form onSubmit={save} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-3">
          <div>
            <Label htmlFor="acct-email">Accountant's email</Label>
            <input id="acct-email" type="email" inputMode="email" autoComplete="off" className={fieldClass} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" maxLength={120} />
          </div>
          {err && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato-ink">{err}</p>}
          <div className="flex gap-2">
            <Btn type="submit" kind="dark" disabled={busy}>Save</Btn>
            {s.accountant && <Btn kind="light" onClick={() => { setEditing(false); setEmail(s.accountant); setErr(""); }}>Cancel</Btn>}
          </div>
        </form>
      ) : (
        <p className="m-0 flex items-center justify-between gap-3">
          <span className="min-w-0 truncate font-medium text-ink">{s.accountant}</span>
          <Btn kind="ghost" className="shrink-0" onClick={() => setEditing(true)}>Change<span className="sr-only"> the accountant's email</span></Btn>
        </p>
      )}
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-2">
        <Btn kind="gold" className="disabled:cursor-not-allowed" disabled={!s.accountant || !s.report.shifts || !s.emailReady || busy} onClick={onSend}>
          <IconMailForward size={18} aria-hidden="true" /> Email {s.period.label} to them
        </Btn>
        <Btn kind="light" className="disabled:cursor-not-allowed" disabled={!s.report.shifts} onClick={download}>
          <IconDownload size={18} aria-hidden="true" /> Download the spreadsheet
        </Btn>
      </div>
      {s.sent && (
        <p className="m-0 mt-3 text-[0.9rem] text-ink-soft">
          Emailed to {s.sent.to} on {sentAt(s.sent.at)} by {s.sent.by}.
          {s.sent.changedSince && <strong className="mt-1 block font-semibold text-tomato">Hours or pay changed since then: send it again.</strong>}
        </p>
      )}
      {!s.emailReady && <p className="m-0 mt-3 text-[0.9rem] text-ink-soft">Email isn't set up yet, so it can't be sent from here. The spreadsheet still downloads.</p>}
    </Card>
  );
}

function SendDialog({ s, busy, act, onClose }: { s: EmployeesScreen; busy: boolean; act: Act; onClose: () => void }) {
  const [err, setErr] = useState("");
  const r = s.report;
  const people = r.people.filter((p) => p.days.length).length;
  const onClock = r.people.reduce((n, p) => n + p.days.reduce((m, d) => m + d.shifts.filter((x) => x.state === "now").length, 0), 0);
  const rated = r.people.some((p) => p.days.length && p.rate != null);
  const unrated = r.people.filter((p) => p.minutes && p.rate == null).map((p) => p.name);
  async function go() {
    setErr("");
    try { if (await act({ action: "email", period: s.period.start })) onClose(); } catch (x) { setErr(errText(x)); }
  }
  const warn = (text: ReactNode) => <p className="m-0 flex gap-2 rounded-lg bg-gold/18 px-3.5 py-2.5 text-[0.92rem] text-ink"><IconAlertTriangle size={18} stroke={1.75} className="mt-0.5 shrink-0 text-gold-ink" aria-hidden="true" /><span>{text}</span></p>;
  return (
    <Dialog title="Email the hours" onClose={onClose}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <p className="m-0 text-[0.98rem] text-ink">
          Send the hours for <strong className="font-semibold">{s.period.long}</strong> ({decimalHours(r.minutes)} h{rated ? `, ${money(r.pay)} pay` : ""}, {people} {people === 1 ? "person" : "people"}) to <strong className="font-semibold break-all">{s.accountant}</strong>? A copy goes to the restaurant's inbox.
        </p>
        {!s.period.over && warn(<>This pay period isn't over yet, so the email says these are the hours so far.</>)}
        {rated && unrated.length > 0 && warn(<>No hourly rate for {unrated.join(", ")}, so the pay total leaves out {unrated.length === 1 ? "those hours" : "their hours"}.</>)}
        {r.missing.length > 0 && warn(<>{r.missing.length === 1 ? "1 shift has" : `${r.missing.length} shifts have`} no clock-out and won't be counted. Fix {r.missing.length === 1 ? "it" : "them"} first if you can.</>)}
        {onClock > 0 && warn(<>{onClock === 1 ? "1 person is" : `${onClock} people are`} still on the clock: not counted yet.</>)}
        {s.sent && <p className="m-0 text-[0.9rem] text-ink-soft">You emailed this pay period on {sentAt(s.sent.at)}.</p>}
        {err && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato-ink">{err}</p>}
        <div className="mt-1 flex gap-2">
          <Btn kind="light" onClick={onClose} className="flex-1">Cancel</Btn>
          <Btn kind="gold" onClick={go} disabled={busy} className="flex-1">{busy ? <><IconLoader2 className="animate-spin" size={18} aria-hidden="true" /> Sending…</> : "Send"}</Btn>
        </div>
      </div>
    </Dialog>
  );
}

/* ---------- the employees and their PINs ---------- */

function People({ list, former, busy, onAdd, onEdit, onRestore }: { list: Employee[]; former: Employee[]; busy: boolean; onAdd: () => void; onEdit: (e: Employee) => void; onRestore: (e: Employee) => void }) {
  const [shown, setShown] = useState<number[]>([]);
  const toggle = (id: number) => setShown((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  return (
    <Card
      title="Employees"
      action={<Btn kind="light" className="-mt-1.5 shrink-0" onClick={onAdd}><IconUserPlus size={18} aria-hidden="true" /> Add<span className="sr-only"> an employee</span></Btn>}
      hint={"Each employee clocks in and out with their own 4\u2011digit PIN, on the kitchen tablet's Timesheet tab."}
    >
      {list.length ? (
        <ul className="m-0 list-none p-0">
          {list.map((e) => {
            const show = shown.includes(e.id);
            return (
              <li key={e.id} className="flex flex-wrap items-center justify-end gap-2 border-t border-ink/8 py-2.5 first:border-t-0 first:pt-0">
                <div className="min-w-0 flex-[1_1_9rem]">
                  <p className="m-0 font-medium break-words text-ink">{e.name}</p>
                  <p className="m-0 text-[0.84rem] text-ink-soft">
                    PIN <span className="font-semibold text-ink tabular-nums">{show ? e.pin : "••••"}</span>
                    {" · "}{e.rate == null ? "no hourly rate" : <span className="tabular-nums">{money(e.rate)} an hour</span>}
                    {e.onClock && <span className="text-veg"> · on the clock since {e.onClock.since}</span>}
                  </p>
                </div>
                <button type="button" onClick={() => toggle(e.id)} aria-pressed={show} aria-label={`Show ${e.name}'s PIN`} className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-ink-soft hover:bg-paper-2">
                  {show ? <IconEyeOff size={19} stroke={1.6} aria-hidden="true" /> : <IconEye size={19} stroke={1.6} aria-hidden="true" />}
                </button>
                <Btn kind="light" className="shrink-0 px-4" onClick={() => onEdit(e)} disabled={busy}>Change<span className="sr-only"> {e.name}</span></Btn>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="m-0 text-ink-soft">No employees yet. Add each one with their own PIN, and they can clock in and out.</p>
      )}
      {former.length > 0 && (
        <details className="mt-3 border-t border-ink/10 pt-3">
          <summary className="cursor-pointer text-[0.9rem] font-medium text-ink-soft">Former employees ({former.length})</summary>
          <ul className="m-0 mt-2 list-none p-0">
            {former.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0 break-words text-ink">{e.name}</span>
                <Btn kind="ghost" className="shrink-0" disabled={busy} onClick={() => onRestore(e)}>Bring back<span className="sr-only"> {e.name}</span></Btn>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

function PersonDialog({ form, list, today, busy, act, onClose }: { form: PersonForm; list: Employee[]; today: string; busy: boolean; act: Act; onClose: () => void }) {
  const e = form.mode === "edit" ? form.e : null;
  const [name, setName] = useState(e?.name ?? "");
  const [pin, setPin] = useState(e?.pin ?? "");
  const [rate, setRate] = useState(dollars(e?.rate ?? null));
  const [rateFor, setRateFor] = useState<"period" | "all">("period");
  const [err, setErr] = useState("");
  const [removing, setRemoving] = useState(false);
  const taken = list.filter((x) => x.active && x.id !== e?.id).map((x) => x.pin);
  const cents = rateCents(rate);
  // A rate from an earlier pay period: is the new one a raise (this pay period on) or a fix (every one)?
  const ask = !!e?.rateEarlier && !Number.isNaN(cents) && cents !== e.rate;
  const now = payPeriod(today);
  const before = e?.rate == null ? "stay without a rate" : `keep ${money(e.rate)}`;

  async function save(ev: FormEvent) {
    ev.preventDefault();
    setErr("");
    if (!name.trim()) return setErr("Type the employee's name.");
    if (!isPin(pin)) return setErr("A PIN is 4 numbers, like 4821.");
    if (Number.isNaN(cents)) return setErr(`Type the hourly rate in dollars, like 18.50 (up to $${MAX_RATE}).`);
    const fields = { name: name.trim(), pin, rate: rate.trim() };
    try {
      if (await act(e ? { action: "employee.edit", id: e.id, ...fields, ...(ask ? { rateFor } : {}) } : { action: "employee.add", ...fields })) onClose();
    } catch (x) { setErr(errText(x)); }
  }
  async function remove() {
    if (!e) return;
    setErr("");
    try { if (await act({ action: "employee.remove", id: e.id })) onClose(); } catch (x) { setErr(errText(x)); }
  }

  return (
    <Dialog title={e ? `Change ${e.name}` : "Add an employee"} onClose={onClose}>
      <form onSubmit={save} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div>
          <Label htmlFor="emp-name">Name</Label>
          <input id="emp-name" className={fieldClass} value={name} onChange={(x) => setName(x.target.value)} maxLength={40} autoComplete="off" placeholder="e.g. Maria Lopez" autoFocus={!e} />
        </div>
        <div>
          <Label htmlFor="emp-pin">4-digit PIN</Label>
          <div className="flex gap-2">
            <input
              id="emp-pin" className={cn(fieldClass, "w-36 text-center text-[1.2rem] tracking-[0.35em] tabular-nums")} inputMode="numeric" autoComplete="off" maxLength={4}
              value={pin} onChange={(x) => setPin(x.target.value.replace(/\D/g, "").slice(0, 4))} aria-describedby="emp-pin-hint"
            />
            <Btn kind="light" onClick={() => setPin(makePin(taken))}>Make one up</Btn>
          </div>
          <p id="emp-pin-hint" className="m-0 mt-1.5 text-[0.9rem] text-ink-soft">They type it to clock in and out. Each employee has their own.</p>
        </div>
        <div>
          <Label htmlFor="emp-rate">Hourly rate</Label>
          <div className="relative w-36">
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3.5 grid place-items-center text-[1.05rem] text-ink-soft">$</span>
            <input
              id="emp-rate" className={cn(fieldClass, "pl-7 tabular-nums")} inputMode="decimal" autoComplete="off" maxLength={6} placeholder="18.50"
              value={rate} onChange={(x) => setRate(x.target.value.replace(/[^\d.]/g, "").slice(0, 6))} aria-describedby="emp-rate-hint"
              autoFocus={form.mode === "edit" && !!form.rate}
            />
          </div>
          <p id="emp-rate-hint" className="m-0 mt-1.5 text-[0.9rem] text-ink-soft">In dollars. Their hours × this rate show as pay in the report and in your accountant's email. Leave it empty for none.</p>
        </div>
        {ask && (
          <fieldset className="m-0 grid grid-cols-[minmax(0,1fr)] gap-2.5 rounded-lg border border-ink/15 px-3.5 pt-2 pb-3.5">
            <legend className="px-1 text-[0.92rem] font-semibold text-ink">{cents == null ? "Take the rate away for" : `Use ${money(cents)} for`}</legend>
            <label className="flex cursor-pointer items-start gap-2.5">
              <input type="radio" name="rate-for" value="period" checked={rateFor === "period"} onChange={() => setRateFor("period")} className="mt-1 size-[1.05rem] shrink-0 accent-[var(--ink)]" />
              <span className="text-[0.95rem] text-ink">
                Hours from {shortDate(now.start)} on
                <span className="block text-[0.9rem] text-ink-soft">This pay period ({now.label}) and after. Earlier pay periods {before}.</span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5">
              <input type="radio" name="rate-for" value="all" checked={rateFor === "all"} onChange={() => setRateFor("all")} className="mt-1 size-[1.05rem] shrink-0 accent-[var(--ink)]" />
              <span className="text-[0.95rem] text-ink">
                Every pay period
                <span className="block text-[0.9rem] text-ink-soft">Earlier ones too. Choose this to fix a rate that was wrong.</span>
              </span>
            </label>
          </fieldset>
        )}
        {err && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato-ink">{err}</p>}
        <div className="flex flex-wrap gap-2">
          <Btn type="submit" kind="dark" disabled={busy}>{e ? "Save" : "Add employee"}</Btn>
          <Btn kind="light" onClick={onClose}>Cancel</Btn>
        </div>
        {e && (removing ? (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-lg bg-tomato/8 p-3.5">
            <p className="m-0 text-[0.92rem] text-ink">Remove {e.name} from the timesheet? Their PIN stops working; their hours stay in the reports.</p>
            <div className="flex gap-2">
              <Btn kind="danger" disabled={busy} onClick={remove}>Yes, remove</Btn>
              <Btn kind="ghost" onClick={() => setRemoving(false)}>Keep</Btn>
            </div>
          </div>
        ) : (
          <Btn kind="ghost" className="justify-self-start px-0 text-tomato hover:text-tomato" onClick={() => setRemoving(true)}>Remove from the timesheet…</Btn>
        ))}
      </form>
    </Dialog>
  );
}

/* ---------- adding or changing a shift ---------- */

function ShiftDialog({ form, people, today, busy, act, onClose }: { form: ShiftForm; people: Employee[]; today: string; busy: boolean; act: Act; onClose: () => void }) {
  const sh = form.mode === "edit" ? form.shift : null;
  const [employeeId, setEmployeeId] = useState(form.mode === "add" ? form.employeeId : form.shift.employeeId);
  const [date, setDate] = useState(form.mode === "add" ? form.date : form.shift.date);
  const [inT, setIn] = useState(sh?.in ?? "");
  const [outT, setOut] = useState(sh?.out ?? "");
  const [err, setErr] = useState("");
  const [removing, setRemoving] = useState(false);
  const minutes = inT && outT && outT !== inT ? (toMinutes(outT) - toMinutes(inT) + 1440) % 1440 : null;
  const nextDay = !!inT && !!outT && outT < inT;

  async function save(ev: FormEvent) {
    ev.preventDefault();
    setErr("");
    if (!date) return setErr("Choose the day.");
    if (!inT) return setErr("Enter the clock-in time.");
    try {
      if (await act(sh ? { action: "shift.edit", id: sh.id, date, in: inT, out: outT } : { action: "shift.add", employeeId, date, in: inT, out: outT })) onClose();
    } catch (x) { setErr(errText(x)); }
  }
  async function remove() {
    if (!sh) return;
    setErr("");
    try { if (await act({ action: "shift.remove", id: sh.id })) onClose(); } catch (x) { setErr(errText(x)); }
  }

  return (
    <Dialog title={form.mode === "edit" ? `${form.name}'s shift` : "Add a shift"} onClose={onClose}>
      <form onSubmit={save} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {form.mode === "add" && (
          <div>
            <Label htmlFor="sh-who">Employee</Label>
            <select id="sh-who" className={fieldClass} value={employeeId} onChange={(e) => setEmployeeId(Number(e.target.value))}>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        )}
        {sh?.state === "missing" && <p className="m-0 rounded-lg bg-tomato/10 px-3.5 py-2.5 text-[0.92rem] text-tomato-ink">No clock-out: add the time they left.</p>}
        <div>
          <Label htmlFor="sh-date">Day</Label>
          <input id="sh-date" type="date" className={fieldClass} max={today} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className={pairs}>
          <div>
            <Label htmlFor="sh-in">Clocked in</Label>
            <input id="sh-in" type="time" className={fieldClass} value={inT} onChange={(e) => setIn(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="sh-out">Clocked out</Label>
            <input id="sh-out" type="time" className={fieldClass} value={outT} onChange={(e) => setOut(e.target.value)} />
          </div>
        </div>
        <p className="m-0 -mt-1 text-[0.9rem] text-ink-soft" aria-live="polite">
          {minutes != null ? `${durationText(minutes)} (${decimalHours(minutes)} h)${nextDay ? ", ending the next day" : ""}` : "Leave the clock-out empty only if they're still working."}
        </p>
        {err && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato-ink">{err}</p>}
        <div className="flex flex-wrap gap-2">
          <Btn type="submit" kind="dark" disabled={busy}>{sh ? "Save" : "Add shift"}</Btn>
          <Btn kind="light" onClick={onClose}>Cancel</Btn>
        </div>
        {sh && (removing ? (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-lg bg-tomato/8 p-3.5">
            <p className="m-0 text-[0.92rem] text-ink">Remove this shift? Its hours come off the report.</p>
            <div className="flex gap-2">
              <Btn kind="danger" disabled={busy} onClick={remove}>Yes, remove it</Btn>
              <Btn kind="ghost" onClick={() => setRemoving(false)}>Keep</Btn>
            </div>
          </div>
        ) : (
          <Btn kind="ghost" className="justify-self-start px-0 text-tomato hover:text-tomato" onClick={() => setRemoving(true)}>Remove this shift…</Btn>
        ))}
      </form>
    </Dialog>
  );
}
