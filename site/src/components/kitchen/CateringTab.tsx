/*
 * Catering: every catering order and private event inquiry sent from the
 * website, by event date, with where each one stands (new, confirmed,
 * invoiced, paid, or declined). Changing the status is just for the
 * restaurant: nobody is emailed. Also the days catering is fully booked.
 * Kitchen staff see only what's coming up and what to make: no prices,
 * quotes, email addresses or status buttons (the server leaves those out).
 * The owners can make payment links for a deposit or the full amount
 * (worker/src/paylinks.js): copied into a text or emailed from here, paid on
 * Clover's payment page, marked paid here by itself, and counted in Sales.
 */
import { useState } from "react";
import { IconAlertTriangle, IconCheck, IconChevronDown, IconCopy, IconLink, IconMail, IconPhone, IconTrash } from "@tabler/icons-react";
import { cash } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PayLink, Request, State } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, Choice, fieldClass, shortDate, ShowMore } from "./ui";
import { ask, copyText } from "./confirm";

const STATUS: Record<Request["status"], { label: string; cls: string }> = {
  new: { label: "New", cls: "bg-tomato text-white" },
  confirmed: { label: "Confirmed", cls: "bg-gold text-[#1A120B]" },
  invoiced: { label: "Invoiced", cls: "bg-[#E7DCC8] text-ink" },
  paid: { label: "Paid", cls: "bg-[#DCEBDD] text-[#22592F]" },
  declined: { label: "Declined", cls: "bg-ink/10 text-ink-soft" },
};
// The usual next step for each, as the big button
const NEXT: Partial<Record<Request["status"], { to: Request["status"]; label: string }>> = {
  new: { to: "confirmed", label: "Confirmed with them" },
  confirmed: { to: "invoiced", label: "Invoice sent" },
  invoiced: { to: "paid", label: "Paid" },
};

/** "today", "tomorrow", "in 12 days", "3 days ago" */
function fromToday(today: string, ymd: string) {
  const n = Math.round((Date.parse(ymd) - Date.parse(today)) / 864e5);
  return n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : n > 0 ? `in ${n} days` : `${-n} days ago`;
}

export default function CateringTab({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const [view, setView] = useState<"open" | "done">("open");
  if (state.role !== "owner") return <KitchenCatering state={state} />;
  const open = state.requests.filter((r) => r.status === "new" || r.status === "confirmed" || r.status === "invoiced");
  const done = state.requests.filter((r) => r.status === "paid" || r.status === "declined").reverse();
  const shown = view === "open" ? open : done;
  const fresh = open.filter((r) => r.status === "new").length;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(340px,380px)] xl:items-start">
      <section aria-labelledby="requests-title">
        <div className="mb-3 flex items-end justify-between gap-3 px-1">
          <h2 id="requests-title" className="m-0 font-sans text-[1.3rem] font-semibold text-ink">Catering & events</h2>
          {fresh > 0 && <p className="m-0 text-[0.9rem] font-semibold text-tomato">{fresh} new</p>}
        </div>
        <div className="mb-3 flex gap-2">
          <Choice label="Show" value={view} onChange={setView} options={[{ value: "open", label: `Open (${open.length})` }, { value: "done", label: `Done (${done.length})` }]} />
        </div>
        {shown.length ? (
          <ShowMore key={view} items={shown} first={view === "done" ? 5 : 20}>
            {(list) => (
              <ol className="m-0 grid list-none gap-3 p-0">
                {list.map((r) => <RequestCard key={r.id} r={r} today={state.today} run={run} busy={busy} cloverPay={!!state.cloverPay} />)}
              </ol>
            )}
          </ShowMore>
        ) : (
          <p className="rounded-xl border border-dashed border-ink/20 px-5 py-8 text-center text-ink-soft">
            {view === "open"
              ? "No catering requests or event inquiries waiting. New ones from the website show up here, and are emailed to you as before."
              : "Paid and declined requests stay here for six weeks."}
          </p>
        )}
      </section>
      <Blackout state={state} run={run} busy={busy} />
    </div>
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
        <ol className="m-0 grid list-none items-start gap-3 p-0 min-[900px]:grid-cols-2">
          {list.map((r) => <RequestCard key={r.id} r={r} today={state.today} kitchen />)}
        </ol>
      ) : (
        <p className="rounded-xl border border-dashed border-ink/20 px-5 py-8 text-center text-ink-soft">No catering or private events coming up.</p>
      )}
    </section>
  );
}

function RequestCard({ r, today, run, busy, kitchen = false, cloverPay = false }: { r: Request; today: string; run?: Run; busy?: boolean; kitchen?: boolean; cloverPay?: boolean }) {
  const [more, setMore] = useState(kitchen);
  const st = STATUS[r.status];
  const next = NEXT[r.status];
  const set = (status: Request["status"]) => run?.({ action: "request.status", id: r.id, status });
  const past = r.event_date < today;
  return (
    <li className={cn("rounded-xl bg-white p-5 border border-ink/10 shadow-[var(--k-shadow)]", r.status === "new" && "ring-2 ring-tomato/40")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 text-[0.8rem] font-semibold tracking-[0.12em] text-gold-ink uppercase">{r.kind === "event" ? "Private event" : "Catering"}</p>
          <p className="m-0 mt-0.5 font-display text-[1.7rem] leading-tight text-ink">{shortDate(r.event_date)}</p>
          <p className={cn("m-0 text-[0.9rem]", past ? "text-tomato" : "text-ink-soft")}>{fromToday(today, r.event_date)} · {r.guests} guests</p>
        </div>
        <span className={cn("shrink-0 rounded-full px-3 py-1 text-[0.8rem] font-semibold", st.cls)}>{st.label}</span>
      </div>
      <p className="mt-3 mb-0 text-[1.05rem] font-semibold text-ink">{r.title} <span className="font-normal text-ink-soft">for {r.name}</span></p>
      <div className="mt-1 flex flex-wrap gap-x-4">
        <a href={"tel:" + r.phone.replace(/[^\d+]/g, "")} className="inline-flex min-h-10 items-center gap-1.5 text-[0.95rem] text-ink-soft underline-offset-2 hover:underline">
          <IconPhone size={16} stroke={1.6} aria-hidden="true" /> {r.phone}
        </a>
        {r.email && (
          <a href={"mailto:" + r.email} className="inline-flex min-h-10 min-w-0 items-center gap-1.5 text-[0.95rem] break-all text-ink-soft underline-offset-2 hover:underline">
            <IconMail size={16} stroke={1.6} aria-hidden="true" /> {r.email}
          </a>
        )}
      </div>
      {(r.total != null || r.quote) && (
        <p className="mt-1 mb-0 flex justify-between gap-3 border-t border-ink/10 pt-2 text-[0.95rem] text-ink-soft">
          <span>{r.quote ? `${r.total != null ? "Quote" : "Request"} ${r.quote}` : ""}</span>
          {r.total != null && <strong className="text-ink tabular-nums">Estimate {cash(r.total)}</strong>}
        </p>
      )}
      {!kitchen && !r.emailed && (
        <p className="mt-2 mb-0 flex gap-2 rounded-lg bg-tomato/10 px-3 py-2 text-[0.9rem] leading-snug text-ink">
          <IconAlertTriangle size={18} stroke={1.75} className="mt-0.5 shrink-0 text-tomato" aria-hidden="true" />
          <span>This one's email to you didn't go out, and the website asked them to call. Call them back if they haven't.</span>
        </p>
      )}
      {!kitchen && r.emailed && !r.confirmation_sent && (
        <p className="mt-2 mb-0 flex gap-2 rounded-lg bg-gold/18 px-3 py-2 text-[0.9rem] leading-snug text-ink">
          <IconAlertTriangle size={18} stroke={1.75} className="mt-0.5 shrink-0 text-gold-ink" aria-hidden="true" />
          <span>Their confirmation email didn't go out, so they may not have a copy.</span>
        </p>
      )}

      <button type="button" aria-expanded={more} onClick={() => setMore((m) => !m)} className="mt-2 inline-flex min-h-10 cursor-pointer items-center gap-1 text-[0.92rem] font-medium text-ink underline-offset-2 hover:underline">
        {more ? "Hide details" : "Details"} <IconChevronDown size={16} stroke={1.75} className={cn("transition-transform", more && "rotate-180")} aria-hidden="true" />
      </button>
      {more && (
        <div className="mt-1 rounded-lg bg-paper px-4 py-3 text-[0.92rem] text-ink">
          {r.details.rows && (
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              {r.details.rows.map(([k, v]) => (
                <div key={k} className="contents"><dt className="text-ink-soft">{k}</dt><dd className="m-0">{v}</dd></div>
              ))}
            </dl>
          )}
          {r.details.lines && r.details.lines.length > 0 && (
            <ul className="m-0 mt-3 list-none border-t border-ink/10 p-0 pt-2">
              {r.details.lines.map((l, i) => l.sub
                ? <li key={i} className="pl-4 text-[0.9rem] text-ink-soft">{l.label}</li>
                : <li key={i} className="flex justify-between gap-3 pt-1.5"><span>{l.label}</span>{l.amount != null && <span className="tabular-nums">{cash(l.amount)}</span>}</li>)}
            </ul>
          )}
          {r.details.chafers && <p className="mt-2 mb-0">Chafing dishes requested.</p>}
          {r.notes && <p className="mt-3 mb-0 whitespace-pre-wrap"><strong>Notes:</strong> {r.notes}</p>}
          {!kitchen && <p className="mt-3 mb-0 text-[0.84rem] text-ink-soft">Sent {new Date(r.created_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</p>}
        </div>
      )}

      {!kitchen && run && (r.status !== "declined" || (r.links || []).length > 0) && <PayLinks r={r} run={run} busy={!!busy} ready={cloverPay} />}

      {!kitchen && (
      <div className="mt-4 flex flex-wrap gap-2">
        {next && <Btn kind={r.status === "new" ? "gold" : "dark"} disabled={busy} onClick={() => set(next.to)} className="flex-1">{next.label}</Btn>}
        {r.status !== "declined" && r.status !== "paid" && (
          <Btn kind="danger" disabled={busy} onClick={async () => { if (await ask({ title: `Decline ${r.name}'s ${r.kind === "event" ? "event inquiry" : "catering request"}?`, body: `Nobody is emailed; let them know yourself.${(r.links || []).some((l) => l.status === "open") ? " Its unpaid payment links stop working." : ""}`, yes: "Yes, decline it", danger: true })) set("declined"); }}>Decline</Btn>
        )}
        {r.status !== "new" && (
          <Btn kind="light" disabled={busy} onClick={() => set(r.status === "paid" ? "invoiced" : r.status === "declined" ? "new" : r.status === "invoiced" ? "confirmed" : "new")}>Undo</Btn>
        )}
      </div>
      )}
    </li>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** The request's payment links, and a form to make one */
function PayLinks({ r, run, busy, ready }: { r: Request; run: Run; busy: boolean; ready: boolean }) {
  const links = r.links || [];
  const paid = links.filter((l) => l.status === "paid").reduce((n, l) => n + (l.paid ?? l.amount), 0);
  const left = r.total != null ? Math.max(0, Math.round((r.total - paid) * 100) / 100) : 0;
  const [making, setMaking] = useState(false);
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
        <ul className="m-0 mt-2 grid list-none gap-2 p-0">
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
          className="mt-2 grid gap-2 rounded-lg border border-ink/15 p-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run({ action: "request.payLink", id: r.id, kind, amount: Number(amount) })) { setMaking(false); setAmount(""); }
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
          <Btn kind="ghost" onClick={() => setMaking(false)} className="justify-self-start">Cancel</Btn>
        </form>
      )}
    </section>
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
