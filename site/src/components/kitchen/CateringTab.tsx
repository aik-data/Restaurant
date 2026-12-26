/*
 * Catering: every catering order and private event, from the website or written down here from a phone
 * call, by where each one stands (new, confirmed, invoiced, paid or declined) and by day on a calendar.
 * On a computer the calendar and the list are side by side with the job that's chosen; on a phone they're
 * two views. Changing one is just for the restaurant: nobody is emailed.
 * Kitchen staff see only what's coming up and what to make: no prices, quotes, email addresses or
 * status buttons (the server leaves those out). Both can print a job for the kitchen (print.tsx).
 * The owners can make payment links for a deposit or the full amount
 * (worker/src/paylinks.js): copied into a text or emailed from here, paid on
 * Clover's payment page, marked paid here by itself, and counted in Sales.
 */
import { useEffect, useState } from "react";
import { IconAlertTriangle, IconArrowBackUp, IconCheck, IconChevronDown, IconCopy, IconLink, IconMail, IconPencil, IconPhone, IconPlus, IconPrinter } from "@tabler/icons-react";
import { cash } from "@/lib/format";
import { timeLabel, toMinutes } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";
import type { PayLink, Request, State } from "./api";
import type { Run } from "./KitchenApp";
import CateringCalendar, { STATUS } from "./CateringCalendar";
import JobForm from "./JobForm";
import { priceText, printPaper } from "./print";
import { jobPaper } from "./paper/JobSheet";
import { Btn, Card, Choice, fieldClass, pointAt, shortDate, ShowMore, SubTabs, useSection, useWide } from "./ui";
import { ask, copyText } from "./confirm";

// The usual next step for each, as the big button
const NEXT: Partial<Record<Request["status"], { to: Request["status"]; label: string }>> = {
  new: { to: "confirmed", label: "Confirmed with them" },
  confirmed: { to: "invoiced", label: "Invoice sent" },
  invoiced: { to: "paid", label: "Paid" },
};
const STEPS = ["new", "confirmed", "invoiced", "paid"] as const;
type Stage = "new" | "confirmed" | "invoiced" | "done";
const stageOf = (r: Request): Stage => (r.status === "paid" || r.status === "declined" ? "done" : r.status);
const paidSoFar = (r: Request) => (r.links || []).filter((l) => l.status === "paid").reduce((n, l) => n + (l.paid ?? l.amount), 0);

/** "today", "tomorrow", "in 12 days", "3 days ago" */
function fromToday(today: string, ymd: string) {
  const n = Math.round((Date.parse(ymd) - Date.parse(today)) / 864e5);
  return n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : n > 0 ? `in ${n} days` : `${-n} days ago`;
}
const hour = (r: Request) => (r.details.time ? timeLabel(toMinutes(r.details.time)) : "");

export default function CateringTab({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  return state.role === "owner" ? <OwnersCatering state={state} run={run} busy={busy} /> : <KitchenCatering state={state} />;
}

function OwnersCatering({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const { today, requests } = state;
  const [view, setView] = useSection("catering", ["list", "calendar", "add"] as const, "list");
  const [stage, setStage] = useState<Stage | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [day, setDay] = useState("");
  const [form, setForm] = useState<{ job?: Request; date?: string } | null>(null);
  const [added, setAdded] = useState(false);
  const wide = useWide(1280);
  useEffect(() => { if (view === "add") { setForm({}); setView("list"); } }, [view, setView]);
  // The one just added is opened: beside the list on a computer, pointed out in it on a phone
  useEffect(() => {
    if (!added || !requests.length) return;
    const r = requests.reduce((a, b) => (b.id > a.id ? b : a));
    setAdded(false);
    setStage(null);
    setPicked(r.id);
    setDay(r.event_date);
    if (!wide && view === "list") pointAt(`#job-${r.id}`);
  }, [added, requests, wide, view]);

  const open = requests.filter((r) => stageOf(r) !== "done");
  const done = requests.filter((r) => stageOf(r) === "done").reverse();
  const shown = stage === "done" ? done : stage ? open.filter((r) => r.status === stage) : open;
  // On a computer one job is always open beside the list: the one tapped, else the first to answer or the next one
  const job = requests.find((r) => r.id === picked) ?? shown.find((r) => r.status === "new") ?? shown[0] ?? open[0] ?? done[0];
  const pick = (r: Request) => { setPicked(r.id); setDay(r.event_date); };
  const calendar = (
    <CateringCalendar state={state} run={run} busy={busy} day={day || (wide && job ? job.event_date : today)} onAdd={(date) => setForm({ date })}
      onDay={(d) => { setDay(d); const first = requests.find((r) => r.event_date === d && r.status !== "declined"); if (first) setPicked(first.id); }}
      onJob={(r) => { pick(r); if (!wide) { setStage(stageOf(r) === "done" ? "done" : null); setView("list"); pointAt(`#job-${r.id}`); } }} />
  );
  // Whatever is done to a job, it stays the one that's open
  const card = (r: Request, whole = false) => <JobCard key={r.id} r={r} today={today} run={(...a) => { setPicked(r.id); return run(...a); }} busy={busy} cloverPay={!!state.cloverPay} whole={whole} onEdit={() => setForm({ job: r })} />;
  const none = stage === "done" ? "Paid and declined jobs stay here for six weeks."
    : stage ? `Nothing ${stage === "new" ? "to answer" : stage} right now.`
    : "No catering requests or event inquiries waiting. New ones from the website show up here, and are emailed to you as before. Took one on the phone? Add it here.";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="m-0 font-sans text-[1.3rem] font-semibold text-ink">Catering & events</h2>
        <Btn kind="gold" onClick={() => setForm({})}><IconPlus size={18} stroke={2} aria-hidden="true" /> Add a job</Btn>
      </div>
      <Stages open={open} done={done} stage={stage} onStage={(s) => { setStage(s); setPicked(null); if (!wide) setView("list"); }} />
      {wide ? (
        <div className="grid grid-cols-[minmax(0,1fr)_26rem] items-start gap-4">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
            {calendar}
            <Card title={stage ? (stage === "done" ? "Paid or declined" : STATUS[stage].label) : "Coming up"}>
              {shown.length ? <ShowMore key={stage} items={shown} first={8}>{(list) => <ol className="m-0 -mx-2.5 grid grid-cols-[minmax(0,1fr)] list-none gap-1 p-0">{list.map((r) => <li key={r.id}><Row r={r} today={today} on={r.id === job?.id} onPick={() => pick(r)} /></li>)}</ol>}</ShowMore> : <p className="m-0 text-ink-soft">{none}</p>}
            </Card>
          </div>
          <div className="sticky top-28">{job ? card(job, true) : null}</div>
        </div>
      ) : (
        <>
          <SubTabs label="See them as" value={view === "calendar" ? "calendar" : "list"} onChange={setView} options={[{ value: "list", label: "List" }, { value: "calendar", label: "Calendar" }]} />
          {view === "calendar" ? calendar : shown.length ? (
            <ShowMore key={stage} items={shown} first={stage === "done" ? 5 : 20}>{(list) => <ol className="m-0 grid list-none items-start gap-3 p-0 room-md:grid-cols-2">{list.map((r) => <li key={r.id} className="min-w-0">{card(r)}</li>)}</ol>}</ShowMore>
          ) : <p className="m-0 rounded-2xl border border-dashed border-ink/20 px-5 py-8 text-center text-ink-soft">{none}</p>}
        </>
      )}
      {form && <JobForm {...form} today={today} busy={busy} run={run} onClose={(saved) => { setForm(null); if (saved && !form.job) setAdded(true); }} />}
    </div>
  );
}

/** The path a job takes, with how many are at each step and what they come to; tapping one shows those */
function Stages({ open, done, stage, onStage }: { open: Request[]; done: Request[]; stage: Stage | null; onStage: (s: Stage | null) => void }) {
  const at = (s: Stage) => (s === "done" ? done : open.filter((r) => r.status === s));
  const worth = (list: Request[]) => list.reduce((n, r) => n + (r.total ?? 0), 0);
  const owed = at("invoiced").reduce((n, r) => n + Math.max(0, (r.total ?? 0) - paidSoFar(r)), 0);
  const line = (what: string, n: number) => (n > 0 ? `${priceText(n)} ${what}` : what);
  const tiles: { id: Stage; label: string; note: string }[] = [
    { id: "new", label: "New", note: at("new").length ? "to answer" : "nobody waiting" },
    { id: "confirmed", label: "Confirmed", note: line("to invoice", worth(at("confirmed"))) },
    { id: "invoiced", label: "Invoiced", note: owed > 0 ? `${priceText(owed)} still owed` : "to be paid" },
    { id: "done", label: "Done", note: "paid or declined" },
  ];
  return (
    <div role="group" aria-label="Where they stand" className="grid grid-cols-2 gap-2.5 room-lg:grid-cols-4">
      {tiles.map((t) => (
        <button key={t.id} type="button" aria-pressed={stage === t.id} onClick={() => onStage(stage === t.id ? null : t.id)}
          className={cn("min-w-0 cursor-pointer rounded-2xl border border-ink/10 bg-white px-4 py-3 text-left shadow-[var(--k-shadow)] hover:border-ink/45 focus-visible:outline-3 focus-visible:outline-gold-ink", stage === t.id && "border-ink ring-1 ring-ink")}>
          <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <span className="flex items-center gap-2 text-[min(1rem,5vw)] font-semibold text-ink"><span aria-hidden="true" className={cn("size-3 shrink-0 rounded-full ring-1 ring-ink/15", STATUS[t.id === "done" ? "paid" : t.id].cls)} />{t.label}</span>
            <span className="text-[1.75rem] leading-none font-semibold text-ink tabular-nums">{at(t.id).length}</span>
          </span>
          <span className="mt-1 block text-[0.94rem] leading-snug text-ink-soft">{t.note}</span>
        </button>
      ))}
    </div>
  );
}

/** A day like a page of a wall calendar */
function Leaf({ date }: { date: string }) {
  const d = new Date(date + "T12:00:00Z"), say = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
  return (
    <span className="grid w-[3.4rem] shrink-0 overflow-hidden rounded-lg border border-ink/15 bg-white text-center">
      <span className="bg-char py-px text-[0.8rem] font-semibold text-cream">{say({ month: "short" })}</span>
      <span className="pt-1 text-[1.4rem] leading-none font-semibold text-ink tabular-nums">{d.getUTCDate()}</span>
      <span className="pb-1 text-[0.8rem] text-ink-soft">{say({ weekday: "short" })}</span>
    </span>
  );
}

function Row({ r, today, on, onPick }: { r: Request; today: string; on: boolean; onPick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onPick} className={cn("flex w-full cursor-pointer items-center gap-4 rounded-xl border border-transparent px-2.5 py-2 text-left hover:bg-paper focus-visible:outline-3 focus-visible:outline-gold-ink", on && "border-ink/20 bg-paper")}>
      <Leaf date={r.event_date} />
      <span className="min-w-0 flex-1">
        <span className="block text-[1.06rem] leading-snug font-semibold text-ink">{r.title} <span className="font-normal text-ink-soft">for {r.name}</span></span>
        <span className={cn("block text-[0.96rem]", r.event_date < today && stageOf(r) !== "done" ? "text-tomato-ink" : "text-ink-soft")}>{fromToday(today, r.event_date)}{hour(r) && `, ${hour(r)}`} · {r.guests} guests</span>
      </span>
      <span className="shrink-0 text-right">
        <span className={cn("inline-block rounded-full px-3 py-1 text-[0.84rem] font-semibold", STATUS[r.status].cls)}>{STATUS[r.status].label}</span>
        {r.total != null && <span className="mt-0.5 block text-[0.96rem] text-ink tabular-nums">{priceText(r.total)}</span>}
      </span>
    </button>
  );
}

/** The kitchen's list: upcoming catering jobs and events, soonest first, with what to make */
function KitchenCatering({ state }: { state: State }) {
  const list = state.requests;
  return (
    <section aria-labelledby="requests-title">
      <div className="mb-3 px-1">
        <h2 id="requests-title" className="m-0 font-sans text-[1.3rem] font-semibold text-ink">Upcoming catering</h2>
        <p className="m-0 mt-1 text-[0.9rem] text-ink-soft">Catering orders and private events coming up, soonest first. "New" ones aren't confirmed with the customer yet.</p>
      </div>
      {list.length ? (
        <ol className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,21rem),1fr))] items-start gap-3 p-0">
          {list.map((r) => <li key={r.id} className="min-w-0"><JobCard r={r} today={state.today} kitchen whole /></li>)}
        </ol>
      ) : (
        <p className="rounded-xl border border-dashed border-ink/20 px-5 py-8 text-center text-ink-soft">No catering or private events coming up.</p>
      )}
    </section>
  );
}

const TOP_ROWS = ["Event", "Date", "Preferred date", "Guests"]; // already at the top of the card

/** One job, with everything about it. whole: its details are always open (beside the list, and for the kitchen) */
function JobCard({ r, today, run, busy, kitchen = false, cloverPay = false, whole = false, onEdit }: { r: Request; today: string; run?: Run; busy?: boolean; kitchen?: boolean; cloverPay?: boolean; whole?: boolean; onEdit?: () => void }) {
  const [more, setMore] = useState(r.status === "new");
  const [linking, setLinking] = useState(false);
  const next = NEXT[r.status], step = STEPS.indexOf(r.status as (typeof STEPS)[number]);
  const set = (status: Request["status"]) => run?.({ action: "request.status", id: r.id, status });
  const over = r.event_date < today, paid = paidSoFar(r), openJob = stageOf(r) !== "done";
  const rows = (r.details.rows ?? []).filter(([k]) => !TOP_ROWS.includes(k)), lines = r.details.lines ?? [];
  const has = rows.length > 0 || lines.length > 0 || !!r.details.chafers || !!r.notes;
  const quiet = "min-h-11 px-3.5 text-[0.96rem]";
  return (
    <article id={`job-${r.id}`} aria-label={`${r.title} for ${r.name}`} className={cn("scroll-mt-28 rounded-2xl border border-ink/10 bg-white p-5 shadow-[var(--k-shadow)]", !kitchen && r.status === "new" && "ring-2 ring-tomato/40")}>
      <div className="flex items-center justify-between gap-3">
        <p className="m-0 text-[0.8rem] font-semibold tracking-[0.12em] text-gold-ink uppercase">{r.kind === "event" ? "Private event" : "Catering"}</p>
        {(kitchen || r.status === "declined") && <span className={cn("-my-1 shrink-0 rounded-full px-3 py-1 text-[0.84rem] font-semibold", STATUS[r.status].cls)}>{STATUS[r.status].label}</span>}
      </div>
      <p className="m-0 mt-0.5 font-display text-[1.7rem] leading-tight text-ink">{shortDate(r.event_date)}{hour(r) && `, ${hour(r).replace(" ", "\u00a0")}`}</p>
      <p className={cn("m-0 text-[0.96rem]", over && openJob ? "text-tomato-ink" : "text-ink-soft")}>{fromToday(today, r.event_date)} · {r.guests} guests</p>
      {!kitchen && step >= 0 && (
        <ol aria-label="Where it stands" className="m-0 mt-3 grid list-none grid-cols-4 gap-1.5 p-0">
          {STEPS.map((s, i) => (
            <li key={s} aria-current={i === step ? "step" : undefined} className={cn("min-w-0 text-[min(0.86rem,3.4vw)] leading-tight", i === step ? "font-semibold text-ink" : "text-ink-soft")}>
              <span aria-hidden="true" className={cn("mb-1 block h-2 rounded-full", i <= step ? (step === 0 ? "bg-tomato" : step === 3 ? "bg-[#2F6B3F]" : "bg-gold-ink") : "bg-paper-2")} />{STATUS[s].label}
            </li>
          ))}
        </ol>
      )}
      <p className="mt-3 mb-0 text-[1.08rem] font-semibold text-ink">{r.title} <span className="font-normal text-ink-soft">for {r.name}</span></p>
      <div className="mt-0.5 flex flex-wrap gap-x-4">
        {r.phone && (
          <a href={"tel:" + r.phone.replace(/[^\d+]/g, "")} className="inline-flex min-h-10 items-center gap-1.5 text-[1rem] text-ink underline underline-offset-3">
            <IconPhone size={17} stroke={1.6} aria-hidden="true" /> {r.phone}
          </a>
        )}
        {r.email && (
          <a href={"mailto:" + r.email} className="inline-flex min-h-10 min-w-0 items-center gap-1.5 text-[1rem] break-all text-ink underline underline-offset-3">
            <IconMail size={17} stroke={1.6} className="shrink-0" aria-hidden="true" /> {r.email}
          </a>
        )}
      </div>
      {!kitchen && (r.total != null || openJob) && (
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 border-t border-ink/10 pt-3 text-[1rem] text-ink-soft">
          {r.total != null ? <><span>{r.details.priced ? "Price" : "Estimate"}</span><strong className="text-[1.3rem] leading-none text-ink tabular-nums">{cash(r.total)}</strong></>
            : <><span>No price yet</span><button type="button" onClick={onEdit} className="min-h-10 cursor-pointer font-semibold text-gold-ink underline underline-offset-3 hover:text-ink">Add a price</button></>}
          {r.total != null && paid > 0 && <span className="w-full text-right text-[0.94rem]">{cash(paid)} paid{r.total > paid ? `, ${cash(r.total - paid)} to go` : ""}</span>}
        </div>
      )}
      {!kitchen && !r.emailed && (
        <p className="mt-3 mb-0 flex gap-2 rounded-lg bg-tomato/10 px-3 py-2 text-[0.94rem] leading-snug text-ink">
          <IconAlertTriangle size={18} stroke={1.75} className="mt-0.5 shrink-0 text-tomato" aria-hidden="true" />
          <span>This one's email to you didn't go out, and the website asked them to call. Call them back if they haven't.</span>
        </p>
      )}
      {!kitchen && r.emailed && !r.confirmation_sent && (
        <p className="mt-3 mb-0 flex gap-2 rounded-lg bg-gold/18 px-3 py-2 text-[0.94rem] leading-snug text-ink">
          <IconAlertTriangle size={18} stroke={1.75} className="mt-0.5 shrink-0 text-gold-ink" aria-hidden="true" />
          <span>Their confirmation email didn't go out, so they may not have a copy.</span>
        </p>
      )}

      {has && !whole && (
        <button type="button" aria-expanded={more} onClick={() => setMore((m) => !m)} className="mt-2 inline-flex min-h-11 cursor-pointer items-center gap-1 text-[1rem] font-semibold text-ink underline-offset-3 hover:underline">
          {more ? "Hide details" : "Details"} <IconChevronDown size={17} stroke={1.75} className={cn("transition-transform", more && "rotate-180")} aria-hidden="true" />
        </button>
      )}
      {has && (more || whole) && (
        <div className="@container mt-2 rounded-xl bg-paper px-4 py-3 text-[0.98rem] text-ink">
          {rows.length > 0 && (
            <dl className="m-0 grid gap-x-4 @min-[16rem]:grid-cols-[auto_1fr] @min-[16rem]:gap-y-1.5">
              {rows.map(([k, v]) => (
                <div key={k} className="contents"><dt className="text-ink-soft">{k}</dt><dd className="m-0 min-w-0 pb-1.5 break-words @min-[16rem]:pb-0">{v}</dd></div>
              ))}
            </dl>
          )}
          {lines.length > 0 && (
            <ul className={cn("m-0 list-none p-0", rows.length > 0 && "mt-3 border-t border-ink/10 pt-2")}>
              {lines.map((l, i) => l.sub
                ? <li key={i} className="pl-4 text-[0.94rem] text-ink-soft">{l.label}</li>
                : <li key={i} className="flex justify-between gap-3 pt-1.5"><span>{l.label}</span>{l.amount != null && <span className="tabular-nums">{cash(l.amount)}</span>}</li>)}
            </ul>
          )}
          {r.details.chafers && <p className="mt-2 mb-0">Chafing dishes requested.</p>}
          {r.notes && <p className={cn("mb-0 whitespace-pre-wrap", rows.length + lines.length > 0 ? "mt-3" : "mt-0")}><strong>Notes:</strong> {r.notes}</p>}
        </div>
      )}

      {!kitchen && run && ((r.links || []).length > 0 || linking) && <PayLinks r={r} run={run} busy={!!busy} ready={cloverPay} start={linking} onDone={() => setLinking(false)} />}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {!kitchen && next && <Btn kind={r.status === "new" ? "gold" : "dark"} disabled={busy} onClick={() => set(next.to)} className="w-full">{next.label}</Btn>}
        {!kitchen && r.status !== "declined" && !(r.links || []).length && !linking && <Btn kind="light" className={quiet} disabled={busy} onClick={() => setLinking(true)}><IconLink size={18} stroke={1.7} aria-hidden="true" /> Make a payment link</Btn>}
        {!kitchen && <Btn kind="light" className={quiet} disabled={busy} onClick={onEdit}><IconPencil size={18} stroke={1.7} aria-hidden="true" /> Change</Btn>}
        <Btn kind="light" className={quiet} onClick={() => printPaper(jobPaper(r))}><IconPrinter size={18} stroke={1.7} aria-hidden="true" /> Print<span className="sr-only"> for the kitchen</span></Btn>
        {!kitchen && r.status !== "new" && (
          <Btn kind="light" className={quiet} disabled={busy} onClick={() => set(r.status === "paid" ? "invoiced" : r.status === "declined" ? "new" : r.status === "invoiced" ? "confirmed" : "new")}><IconArrowBackUp size={18} stroke={1.7} aria-hidden="true" /> Undo<span className="sr-only"> ({STATUS[r.status].label.toLowerCase()})</span></Btn>
        )}
        {!kitchen && openJob && (
          <Btn kind="danger" className={quiet} disabled={busy} onClick={async () => { if (await ask({ title: `Decline ${r.name}'s ${r.kind === "event" ? "event inquiry" : "catering request"}?`, body: `Nobody is emailed; let them know yourself.${(r.links || []).some((l) => l.status === "open") ? " Its unpaid payment links stop working." : ""}`, yes: "Yes, decline it", danger: true })) set("declined"); }}>Decline</Btn>
        )}
      </div>
      {!kitchen && <p className="mt-3 mb-0 text-[0.88rem] text-ink-soft">{r.details.by ? `Added by ${r.details.by}` : "Sent from the website"}, {when(r.created_at)}{r.details.changed && `. Changed by ${r.details.changed}`}{r.quote && <>. <span className="whitespace-nowrap">{r.total != null && !r.details.priced ? "Quote" : "Request"} {r.quote}</span></>}</p>}
    </article>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** The request's payment links, and a form to make one (start: open already) */
function PayLinks({ r, run, busy, ready, start, onDone }: { r: Request; run: Run; busy: boolean; ready: boolean; start: boolean; onDone: () => void }) {
  const links = r.links || [];
  const paid = paidSoFar(r);
  const left = r.total != null ? Math.max(0, Math.round((r.total - paid) * 100) / 100) : 0;
  const [making, setMaking] = useState(start && ready);
  const [kind, setKind] = useState<PayLink["kind"]>("deposit");
  const [amount, setAmount] = useState("");
  const [copied, setCopied] = useState("");
  const who = r.kind === "event" ? "event" : "catering";
  const pick = (k: PayLink["kind"]) => { setKind(k); if (k === "full" && left > 0) setAmount(left.toFixed(2)); else if (k === "deposit") setAmount(""); };
  async function copy(l: PayLink) {
    if (await copyText("this link", l.url)) { setCopied(l.id); window.setTimeout(() => setCopied(""), 2500); }
  }
  return (
    <section aria-label={`Payment links for ${r.name}`} className="mt-4 border-t border-ink/10 pt-3">
      <p className="m-0 flex items-center gap-1.5 text-[0.8rem] font-semibold tracking-[0.12em] text-ink-soft uppercase"><IconLink size={15} stroke={1.75} aria-hidden="true" /> Payment links</p>
      {links.length > 0 && (
        <ul className="m-0 mt-2 grid grid-cols-[minmax(0,1fr)] list-none gap-2 p-0">
          {links.map((l) => (
            <li key={l.id} className="rounded-lg bg-paper px-3.5 py-2.5 text-[0.92rem] text-ink">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <strong className="font-semibold">{l.kind === "deposit" ? "Deposit" : "Full amount"} {cash(l.amount)}</strong>
                <span className={cn("rounded-full px-2.5 py-0.5 text-[0.8rem] font-semibold", l.status === "paid" ? "bg-[#DCEBDD] text-[#22592F]" : l.status === "off" ? "bg-ink/10 text-ink-soft" : "bg-gold/25 text-ink")}>
                  {l.status === "paid" ? `Paid ${l.paid_at ? when(l.paid_at) : ""}` : l.status === "off" ? "Turned off" : "Not paid yet"}
                </span>
              </div>
              {l.status === "open" && (
                <>
                  <p className="m-0 mt-1 text-[0.8rem] break-all text-ink-soft select-all">{l.url}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Btn kind="light" disabled={busy} onClick={() => copy(l)} className="min-h-10 px-4">
                      {copied === l.id ? <IconCheck size={17} aria-hidden="true" /> : <IconCopy size={17} stroke={1.6} aria-hidden="true" />} {copied === l.id ? "Copied" : "Copy link"}
                    </Btn>
                    {r.email && (
                      <Btn kind="light" disabled={busy} onClick={async () => { if (await ask({ title: `Email this ${cash(l.amount)} payment link?`, body: <>It goes to <strong className="break-all">{r.email}</strong> right away.</>, yes: "Yes, email it" })) run({ action: "request.payLink.email", link: l.id }); }} className="min-h-10 px-4">
                        <IconMail size={17} stroke={1.6} aria-hidden="true" /> {l.emailed_at ? "Email it again" : "Email it to them"}
                      </Btn>
                    )}
                    <Btn kind="ghost" disabled={busy} onClick={async () => { if (await ask({ title: "Turn off this payment link?", body: "The customer won't be able to pay with it.", yes: "Yes, turn it off", danger: true })) run({ action: "request.payLink.off", link: l.id }); }} className="min-h-10">Turn off</Btn>
                  </div>
                  {l.emailed_at && <p className="m-0 mt-1 text-[0.8rem] text-ink-soft">Emailed {when(l.emailed_at)}</p>}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {paid > 0 && <p className="m-0 mt-2 text-[0.9rem] text-ink-soft">Paid through links so far: <strong className="text-ink tabular-nums">{cash(paid)}</strong></p>}
      {!ready ? (
        <p className="m-0 mt-2 text-[0.9rem] text-ink-soft">Payment links take cards through Clover, once the Clover keys are saved (Settings).</p>
      ) : r.status === "declined" ? null : !making ? (
        <Btn kind="light" disabled={busy} onClick={() => { setMaking(true); pick("deposit"); }} className="mt-2">Make a payment link</Btn>
      ) : (
        <form
          className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2 rounded-lg border border-ink/15 p-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run({ action: "request.payLink", id: r.id, kind, amount: Number(amount) })) { setMaking(false); setAmount(""); onDone(); }
          }}
        >
          <Choice label="What it's for" value={kind} onChange={pick} options={[{ value: "deposit", label: "Deposit" }, { value: "full", label: left > 0 && paid > 0 ? "The rest" : "Full amount" }]} />
          <label htmlFor={`pl-${r.id}`} className="text-[0.9rem] font-medium text-ink">Amount</label>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <span aria-hidden="true" className="absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft">$</span>
              <input id={`pl-${r.id}`} type="number" inputMode="decimal" min="1" max="20000" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} className={cn(fieldClass, "w-full pl-7")} />
            </div>
            <Btn type="submit" kind="dark" disabled={busy || !(Number(amount) >= 1)}>Make link</Btn>
          </div>
          <p className="m-0 text-[0.84rem] leading-snug text-ink-soft">
            They pay by card on Clover's payment page, with no sales tax added. Copy the link into a text, or email it from here. A paid {kind === "deposit" ? "deposit confirms a new request" : "full amount marks the request paid"}, and it counts in Sales as {who}.
          </p>
          <Btn kind="ghost" onClick={() => { setMaking(false); onDone(); }} className="justify-self-start">Cancel</Btn>
        </form>
      )}
    </section>
  );
}
