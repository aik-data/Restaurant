import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { MotionConfig, motion } from "motion/react";
import { IconArrowRight, IconCalendarEvent, IconCheck, IconLoader2 } from "@tabler/icons-react";
import { D } from "@/lib/data";
import { backendUrl } from "@/lib/endpoint";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { asset, cn } from "@/lib/utils";
import { Field, FormMessage, Section, Stepper, SummaryCard, fieldInvalid, inputClass, scrollUnderHeader } from "./form-kit";

/** What the Worker says about a date (worker/src/reservations.js) */
type Times = {
  on: boolean; phone: string; dates?: string[]; date?: string; party?: number;
  times?: { time: string; label: string; open: boolean }[]; maxOnline?: number; maxParty?: number;
};
type Done = { number: string; status: "booked" | "requested"; dateLabel: string; timeLabel: string; party: number; manage: string; confirmationSent: boolean; email: string };
type Msg = { kind: "ok" | "err"; body: React.ReactNode } | null;

// Name, phone and email from the last pickup order or reservation on this device
const ME_KEY = "perfetto-pickup-me";
function loadMe() {
  try {
    const m = JSON.parse(localStorage.getItem(ME_KEY) || "null");
    return m && typeof m.name === "string" ? { name: String(m.name), phone: String(m.phone || ""), email: String(m.email || "") } : null;
  } catch { return null; }
}
function saveMe(m: { name: string; phone: string; email: string }) {
  try { localStorage.setItem(ME_KEY, JSON.stringify(m)); } catch { /* private mode */ }
}

const dayParts = (ymd: string) => {
  const d = new Date(ymd + "T12:00:00Z");
  const f = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
  return { weekday: f({ weekday: "short" }), day: f({ day: "numeric" }), month: f({ month: "short" }), long: f({ weekday: "long", month: "long", day: "numeric" }) };
};
const guests = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;
const PARTIES = [1, 2, 3, 4, 5, 6];
const SHOWN_DATES = 12;

const chip = "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-ink/15 bg-white px-4 text-[0.95rem] font-medium text-ink transition-colors hover:border-ink disabled:cursor-default disabled:border-ink/10 disabled:bg-transparent disabled:text-faint disabled:line-through disabled:hover:border-ink/10";
const chipOn = "border-ink bg-ink text-cream hover:border-ink";

/**
 * The Reserve page: party size, a date (today until 3 PM, up to 30 days out), a time that
 * still has room, and the guest's details. The Worker works out which times are open
 * (lib/reservations.js) and checks every booking again. Parties bigger than online booking
 * allows send a request the restaurant confirms. Off until the owners turn it on.
 */
export default function Reserve() {
  const [info, setInfo] = useState<Times | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [party, setParty] = useState(2);
  const [big, setBig] = useState(false);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [allDates, setAllDates] = useState(false);
  const [f, setF] = useState({ name: "", phone: "", email: "", notes: "", website: "" });
  const [specials, setSpecials] = useState(false);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<Msg>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const asked = useRef(0);

  useEffect(() => {
    const me = loadMe();
    if (me) setF((x) => ({ ...x, ...me }));
  }, []);

  // The open times for the date and party size (and the dates, the first time)
  async function load(d: string, p: number) {
    const url = backendUrl(`reservations/times?date=${encodeURIComponent(d)}&party=${p}`);
    if (!url) { setFailed(true); return; }
    const n = ++asked.current;
    setLoading(true);
    try {
      const res = await fetch(url, { cache: "no-store", headers: { Accept: "application/json" } });
      const body = (await res.json()) as Times;
      if (n !== asked.current) return;
      if (!res.ok) throw new Error("times");
      setInfo(body);
      setFailed(false);
      if (body.on && body.date) {
        setDate(body.date);
        // Keep the chosen time while it's still open
        setTime((t) => (body.times?.some((x) => x.time === t && x.open) ? t : ""));
      }
    } catch {
      if (n === asked.current) setFailed(true);
    } finally {
      if (n === asked.current) setLoading(false);
    }
  }
  useEffect(() => {
    const t = window.setTimeout(() => load(date, party), date ? 150 : 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, party]);

  const asking = !!info?.maxOnline && party > info.maxOnline;
  const chosen = info?.times?.find((x) => x.time === time);
  const dates = info?.dates || [];
  const shownDates = allDates ? dates : dates.slice(0, SHOWN_DATES);
  const set = (k: keyof typeof f) => (v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    if (invalid.has(k)) setInvalid((s) => { const n = new Set(s); n.delete(k); return n; });
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!time) { setMsg({ kind: "err", body: "Choose a time first." }); return; }
    const bad = new Set(["name", "phone", "email"].filter((k) => fieldInvalid(k, f[k as keyof typeof f])));
    setInvalid(bad);
    if (bad.size) {
      setMsg({ kind: "err", body: "Please fill in your name, phone and email." });
      document.getElementById(`r-${[...bad][0]}`)?.focus();
      return;
    }
    const url = backendUrl("reservations");
    if (!url) return;
    setSending(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ date, time, party, ...f, specials }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.ok) {
        saveMe({ name: f.name.trim(), phone: f.phone.trim(), email: f.email.trim() });
        setDone({ ...body, email: f.email.trim() });
      } else if (body.error) {
        setMsg({ kind: "err", body: body.error });
        if (body.taken) { setTime(""); load(date, party); }
      } else throw new Error("send");
    } catch {
      setMsg({ kind: "err", body: <>Sorry, we couldn't make your reservation just now. Please call us at <a href={D.info.phoneHref}>{D.info.phone}</a>.</> });
    } finally {
      setSending(false);
    }
  }

  if (done) return <Confirmation done={done} onAgain={() => { setDone(null); setTime(""); setF((x) => ({ ...x, notes: "" })); load(date, party); }} />;

  // Off, or no backend: call us
  if (failed || (info && !info.on)) {
    return (
      <div role="status" className="mx-auto max-w-[620px]">
        <h2 className="mb-3 text-[clamp(2rem,4vw,2.6rem)]">{failed ? "Reservations are by phone" : "Reservations are by phone for now"}</h2>
        <p className="mt-0 mb-6 text-[1.08rem] text-ink-soft">
          {failed ? "We couldn't load our open tables just now." : "We aren't taking reservations online right now."} Call us and we'll find you a table.
        </p>
        <div className="flex flex-wrap gap-3">
          <a href={D.info.phoneHref} className="inline-flex min-h-11 items-center rounded-full bg-ink px-6 text-cream no-underline">Call {D.info.phone}</a>
          <a href={asset("") + "#visit"} className="inline-flex min-h-11 items-center rounded-full border border-ink/25 px-5 text-ink no-underline hover:border-ink">Hours and directions</a>
        </div>
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <form onSubmit={submit} noValidate className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-[clamp(2.5rem,5vw,4.5rem)] max-[1060px]:grid-cols-1">
        <div className="min-w-0">
          <Section n={1} title="How many guests?">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Party size">
              {PARTIES.map((p) => (
                <button key={p} type="button" aria-pressed={!big && party === p} onClick={() => { setBig(false); setParty(p); }} className={cn(chip, "min-w-12", !big && party === p && chipOn)}>
                  {p}
                </button>
              ))}
              <button type="button" aria-pressed={big} onClick={() => { setBig(true); setParty((p) => Math.max(p, 7)); }} className={cn(chip, big && chipOn)}>
                7 or more
              </button>
            </div>
            {big && (
              <div className="mt-4 flex flex-wrap items-center gap-4">
                <Stepper label="Guests" value={party} min={7} max={info?.maxParty || 20} onChange={setParty} />
                <span className="text-[0.95rem] text-ink-soft">guests</span>
              </div>
            )}
            {asking && (
              <p className="mt-4 mb-0 max-w-[560px] rounded-md border border-gold-ink/30 bg-white px-4 py-3 text-[0.95rem] text-ink-soft">
                For a party of {party} we check the dining room first, so this sends a <strong className="text-ink">request</strong>: we'll email or call you to confirm.
                {party >= (info?.maxParty || 20) && <> Bigger than {info?.maxParty || 20}? Call us at <a className="whitespace-nowrap underline underline-offset-2" href={D.info.phoneHref}>{D.info.phone}</a>, or see <a className="underline underline-offset-2" href={asset("events")}>private events</a>.</>}
              </p>
            )}
          </Section>

          <Section n={2} title="Choose a day">
            {!info ? (
              <p role="status" className="m-0 text-[0.95rem] text-ink-soft">Checking our open tables…</p>
            ) : dates.length ? (
              <>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Date">
                  {shownDates.map((d) => {
                    const p = dayParts(d), on = d === date;
                    return (
                      <button key={d} type="button" aria-pressed={on} aria-label={p.long} onClick={() => setDate(d)} className={cn(chip, "h-auto min-w-[4.6rem] flex-col gap-0 rounded-xl px-3 py-2 leading-tight", on && chipOn)}>
                        <span className={cn("text-[0.72rem] font-semibold tracking-[0.12em] uppercase", on ? "text-cream/70" : "text-faint")}>{p.weekday}</span>
                        <span className="text-[1.1rem] tabular-nums">{p.day}</span>
                        <span className={cn("text-[0.75rem]", on ? "text-cream/70" : "text-ink-soft")}>{p.month}</span>
                      </button>
                    );
                  })}
                </div>
                {dates.length > SHOWN_DATES && (
                  <button type="button" onClick={() => setAllDates((v) => !v)} className="mt-4 border-0 bg-transparent p-0 text-[0.95rem] text-ink underline underline-offset-2 hover:text-gold-ink">
                    {allDates ? "Fewer dates" : `More dates (up to ${dayParts(dates.at(-1)!).long})`}
                  </button>
                )}
                <p className="mt-3 mb-0 text-[0.88rem] text-faint">Tonight's tables can be booked online until 3 PM. After that, call us.</p>
              </>
            ) : (
              <p className="m-0 text-[0.95rem] text-ink-soft">No days are open for online booking right now. Please call us at <a className="underline underline-offset-2" href={D.info.phoneHref}>{D.info.phone}</a>.</p>
            )}
          </Section>

          <Section n={3} title="Choose a time">
            {date && info?.times ? (
              <>
                <p className="mt-0 mb-3 text-[0.95rem] text-ink-soft">{dayParts(date).long}, {guests(party)}{loading && <IconLoader2 className="ml-2 inline animate-spin align-[-3px] text-faint" size={16} />}</p>
                {info.times.length ? (
                  <div className={cn("grid grid-cols-[repeat(auto-fill,minmax(6.2rem,1fr))] gap-2 transition-opacity", loading && "opacity-60")} role="group" aria-label="Time">
                    {info.times.map((t) => (
                      <button key={t.time} type="button" disabled={!t.open} aria-pressed={time === t.time} onClick={() => { setTime(t.time); setMsg(null); }} className={cn(chip, "px-2 tabular-nums", time === t.time && chipOn)}>
                        {t.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="m-0 text-[0.95rem] text-ink-soft">No times left that day. Try another day, or call us.</p>
                )}
                {info.times.length > 0 && !info.times.some((t) => t.open) && (
                  <p className="mt-3 mb-0 text-[0.95rem] text-ink-soft">We're fully booked online for a party of {party} that day. Try another day, or call us at <a className="whitespace-nowrap underline underline-offset-2" href={D.info.phoneHref}>{D.info.phone}</a>.</p>
                )}
              </>
            ) : (
              <p className="m-0 text-[0.95rem] text-ink-soft">{info ? "Choose a day first." : "…"}</p>
            )}
          </Section>

          <Section n={4} title="Your details">
            <div className="grid grid-cols-2 gap-x-5 gap-y-4 max-[560px]:grid-cols-1">
              <Field id="r-name" label="Name" invalid={invalid.has("name")}>
                <Input id="r-name" type="text" autoComplete="name" value={f.name} onChange={(e) => set("name")(e.target.value)} aria-invalid={invalid.has("name") || undefined} className={inputClass} />
              </Field>
              <Field id="r-phone" label="Phone" invalid={invalid.has("phone")}>
                <Input id="r-phone" type="tel" autoComplete="tel" value={f.phone} onChange={(e) => set("phone")(e.target.value)} aria-invalid={invalid.has("phone") || undefined} className={inputClass} />
              </Field>
              <Field id="r-email" label="Email" invalid={invalid.has("email")} className="col-span-full">
                <Input id="r-email" type="email" autoComplete="email" value={f.email} onChange={(e) => set("email")(e.target.value)} aria-invalid={invalid.has("email") || undefined} className={inputClass} />
              </Field>
              <Field id="r-notes" label="Anything we should know?" optional className="col-span-full">
                <Textarea id="r-notes" rows={2} maxLength={300} value={f.notes} onChange={(e) => set("notes")(e.target.value)} placeholder="e.g. a birthday, a high chair, an allergy" className={cn(inputClass, "min-h-20 py-3")} />
              </Field>
              <label className="col-span-full -mt-1 flex cursor-pointer items-start gap-3 text-[0.92rem] leading-snug text-ink-soft">
                <input type="checkbox" checked={specials} onChange={(e) => setSpecials(e.target.checked)} className="mt-0.5 size-[18px] shrink-0 accent-[var(--ink)]" />
                <span>Email me Perfetto specials and seasonal dishes (unsubscribe anytime)</span>
              </label>
              {/* Spam trap: people don't see it, bots fill it in */}
              <input type="text" name="website" tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => set("website")(e.target.value)} className="absolute left-[-9999px] h-px w-px opacity-0" aria-hidden="true" />
            </div>
          </Section>
        </div>

        <SummaryCard title={asking ? "Your request" : "Your table"}>
          <dl className="m-0 mb-5 grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-[0.95rem]">
            <dt className="text-muted-foreground">Party</dt><dd className="m-0 text-cream">{guests(party)}</dd>
            <dt className="text-muted-foreground">Day</dt><dd className="m-0 text-cream">{date ? dayParts(date).long : "—"}</dd>
            <dt className="text-muted-foreground">Time</dt><dd className="m-0 text-cream">{chosen ? chosen.label : "Choose a time"}</dd>
          </dl>
          <div className="mb-4"><FormMessage msg={msg} /></div>
          <Button type="submit" className="w-full" disabled={sending || !dates.length}>
            {sending ? (<><IconLoader2 className="animate-spin" size={18} /> One moment…</>)
              : (<>{asking ? "Send request" : "Reserve"} <IconArrowRight size={18} stroke={1.5} /></>)}
          </Button>
          <p className="mt-3 mb-0 text-[0.8rem] text-faint">
            {asking ? "We'll confirm by email or phone. " : "You'll get an email with a link to change or cancel. "}
            Prefer to call? <a className="whitespace-nowrap text-cream underline underline-offset-2" href={D.info.phoneHref}>{D.info.phone}</a>
          </p>
        </SummaryCard>
      </form>
    </MotionConfig>
  );
}

function Confirmation({ done, onAgain }: { done: Done; onAgain: () => void }) {
  const top = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (top.current) scrollUnderHeader(top.current, 24);
    heading.current?.focus({ preventScroll: true });
  }, []);
  const request = done.status === "requested";
  return (
    <motion.div ref={top} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="mx-auto max-w-[620px]" role="status">
      <p className="mb-2 flex items-center gap-2 text-[0.85rem] font-semibold tracking-[0.14em] text-gold-ink uppercase">
        {request ? <IconCalendarEvent size={18} stroke={2} /> : <IconCheck size={18} stroke={2.5} />} {request ? "Request sent" : "Reservation confirmed"} · {done.number}
      </p>
      <h2 ref={heading} tabIndex={-1} className="mb-3 text-[clamp(2.2rem,4vw,3rem)] outline-none">
        {request ? "We got your request." : "You're booked."}
      </h2>
      <p className="mt-0 mb-6 text-[1.1rem] text-ink-soft">
        {request
          ? <>A table for <strong className="font-semibold text-ink">{done.party}</strong> on <strong className="font-semibold text-ink">{done.dateLabel} at {done.timeLabel}</strong>. For a party this size we check the dining room first: we'll email or call you soon to confirm.</>
          : <>A table for <strong className="font-semibold text-ink">{done.party}</strong> on <strong className="font-semibold text-ink">{done.dateLabel} at {done.timeLabel}</strong>, at {D.info.address} in Downtown Tehachapi.</>}
        {done.confirmationSent ? <> We emailed the details to {done.email}.</> : null}
      </p>
      <div className="flex flex-wrap gap-3">
        <a href={asset(done.manage.replace(/^\//, ""))} className="inline-flex min-h-11 items-center rounded-full bg-ink px-6 text-cream no-underline">{request ? "See or cancel your request" : "See or cancel your reservation"}</a>
        <Button type="button" variant="outline" onClick={onAgain}>Make another reservation</Button>
      </div>
      <p className="mt-6 mb-0 text-[0.95rem] text-ink-soft">Running late or need to change something? Call us at <a className="underline underline-offset-2" href={D.info.phoneHref}>{D.info.phone}</a>.</p>
    </motion.div>
  );
}
