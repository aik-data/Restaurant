/*
 * History: past online pickup orders, by pickup date. Totals for the dates
 * chosen (food, tax, tips), what sold most, each day's orders and totals,
 * a search by name, phone, email or order number, and a spreadsheet file
 * (CSV) of the orders for the books. Cancelled orders are listed but not
 * counted. Everything comes from the backend's /kitchen/history.
 */
import { useEffect, useMemo, useState } from "react";
import { IconChevronDown, IconDownload, IconLoader2, IconSearch } from "@tabler/icons-react";
import { addDays, optionsText, timeLabel, toMinutes } from "@/lib/pickup.js";
import { cash } from "@/lib/format";
import { cn } from "@/lib/utils";
import { fetchHistory, SignedOut, type History, type StoreSales, type FullOrder as Order } from "./api";
import { Btn, Card, fieldClass, Label, shortDate } from "./ui";
import { EmailFlags, PayFlags } from "./Tonight";

type Range = { id: string; label: string; from: string; to: string };

function ranges(today: string): Range[] {
  const [y, m] = today.split("-").map(Number);
  const first = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, "0")}-01`;
  const lastMonth = m === 1 ? [y - 1, 12] : [y, m - 1];
  return [
    { id: "today", label: "Today", from: today, to: today },
    { id: "7", label: "Last 7 days", from: addDays(today, -6), to: today },
    { id: "month", label: "This month", from: first(y, m), to: today },
    { id: "lastmonth", label: "Last month", from: first(lastMonth[0], lastMonth[1]), to: addDays(first(y, m), -1) },
    { id: "year", label: "This year", from: `${y}-01-01`, to: today },
  ];
}

export default function HistoryTab({ token, today, onSignedOut }: { token: string; today: string; onSignedOut: (why: string) => void }) {
  const presets = useMemo(() => ranges(today), [today]);
  const [range, setRange] = useState({ from: presets[1].from, to: presets[1].to });
  const [q, setQ] = useState("");
  const [query, setQuery] = useState(""); // what was last searched, a moment after typing stops
  const [data, setData] = useState<History | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    const id = window.setTimeout(() => setQuery(q.trim()), 350);
    return () => window.clearTimeout(id);
  }, [q]);

  useEffect(() => {
    if (!range.from || !range.to) return;
    let alive = true;
    setLoading(true);
    setErr("");
    fetchHistory(token, range.from, range.to, query)
      .then((h) => { if (alive) setData(h); })
      .catch((e) => {
        if (!alive) return;
        if (e instanceof SignedOut) onSignedOut(e.message);
        else setErr(e instanceof Error ? e.message : "Couldn't load the history.");
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [token, range.from, range.to, query, onSignedOut]);

  const preset = presets.find((p) => p.from === range.from && p.to === range.to)?.id ?? "custom";
  const byDay = useMemo(() => {
    const m = new Map<string, Order[]>();
    for (const o of data?.orders ?? []) m.set(o.pickup_date, [...(m.get(o.pickup_date) ?? []), o]);
    return m;
  }, [data]);
  // Days that only had cancelled orders still show, with their orders
  const dayList = useMemo(() => [...byDay.keys()].sort().reverse(), [byDay]);
  const t = data?.totals;

  return (
    <div className="grid gap-4">
      <div className="mt-2 flex items-end justify-between gap-3 px-1">
        <h2 className="m-0 font-display text-[1.8rem] text-ink">Order history</h2>
        {loading && <IconLoader2 className="mb-2 animate-spin text-ink-soft" size={20} aria-label="Loading" />}
      </div>

      <Card>
        <div role="radiogroup" aria-label="Dates" className="flex flex-wrap gap-2">
          {[...presets, { id: "custom", label: "Pick dates", from: range.from, to: range.to }].map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={preset === p.id}
              onClick={() => p.id !== "custom" && setRange({ from: p.from, to: p.to })}
              className={cn("min-h-11 cursor-pointer rounded-full border border-ink/20 bg-white px-4 text-[0.92rem] font-medium text-ink transition-colors", preset === p.id && "border-ink bg-ink text-cream")}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="h-from">From</Label>
            <input id="h-from" type="date" max={today} className={fieldClass} value={range.from} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} />
          </div>
          <div>
            <Label htmlFor="h-to">To</Label>
            <input id="h-to" type="date" max={today} className={fieldClass} value={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} />
          </div>
        </div>
        <div className="relative mt-3">
          <label htmlFor="h-q" className="sr-only">Search orders</label>
          <IconSearch size={18} stroke={1.75} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
          <input id="h-q" type="search" className={cn(fieldClass, "pl-10")} placeholder="Name, phone, email or order number" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </Card>

      {err && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato">{err}</p>}

      {data && t && (
        <>
          <section aria-label="Totals" className="grid grid-cols-2 gap-3">
            <Stat label="Orders" value={String(t.orders)} />
            <Stat label="Total taken" value={cash(t.total)} big />
            <Stat label="Food" value={cash(t.subtotal)} />
            <Stat label="Tips" value={cash(t.tip)} />
            <Stat label="Sales tax" value={cash(t.tax)} />
            <Stat label="Average order" value={t.orders ? cash(Math.round((t.total / t.orders) * 100) / 100) : "—"} />
          </section>
          <p className="m-0 px-1 text-[0.86rem] text-ink-soft">
            {shortDate(data.from)}{data.from !== data.to ? ` to ${shortDate(data.to)}` : ""}{data.q ? `, matching "${data.q}"` : ""}.
            {t.cancelled > 0 && ` ${t.cancelled} cancelled order${t.cancelled === 1 ? " isn't" : "s aren't"} counted.`}
            {t.test > 0 && ` Includes ${t.test === t.orders ? "only " : ""}${t.test} test order${t.test === 1 ? "" : "s"} (no card charged).`}
            {data.more && " Showing the newest 3,000 orders: choose fewer days to see them all."}
          </p>

          {data.store && <InStore s={data.store} />}

          {data.dishes.length > 0 && (
            <Card title="Most ordered">
              <ol className="m-0 grid list-none gap-1 p-0">
                {data.dishes.map((d, i) => (
                  <li key={d.name} className="flex justify-between gap-3 py-1 text-[0.95rem]">
                    <span><span className="inline-block w-6 text-ink-soft tabular-nums">{i + 1}.</span>{d.name}</span>
                    <span className="text-ink-soft tabular-nums">{d.qty} · {cash(d.amount)}</span>
                  </li>
                ))}
              </ol>
            </Card>
          )}

          <div className="flex items-center justify-between gap-3 px-1">
            <h3 className="m-0 font-sans text-[1.06rem] font-semibold text-ink">By day</h3>
            <Btn kind="light" disabled={!data.orders.length} onClick={() => downloadCsv(data)}><IconDownload size={18} stroke={1.6} /> Spreadsheet</Btn>
          </div>
          {dayList.length ? (
            <ol className="m-0 grid list-none gap-3 p-0">
              {dayList.map((d) => <Day key={d} date={d} orders={byDay.get(d)!} totals={data.days.find((x) => x.date === d)} />)}
            </ol>
          ) : (
            <p className="rounded-xl border border-dashed border-ink/20 px-5 py-8 text-center text-ink-soft">
              {data.q ? "No orders match that search on these dates." : "No online orders on these dates."}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** The website's paid orders next to what Clover took at the restaurant */
function InStore({ s }: { s: NonNullable<StoreSales> }) {
  const row = (label: string, value: string, strong = false) => (
    <div className={cn("flex justify-between gap-3 py-1", strong && "mt-1 border-t border-ink/10 pt-2 font-semibold text-ink")}>
      <dt className="m-0">{label}</dt><dd className="m-0 tabular-nums">{value}</dd>
    </div>
  );
  return (
    <Card title="In store and online">
      <dl className="m-0 text-[0.95rem] text-ink-soft">
        {row(`Online, paid (${s.online.orders} order${s.online.orders === 1 ? "" : "s"})`, cash(s.online.total))}
        {s.clover && (
          <>
            {row(`In store, Clover (${s.clover.payments} payment${s.clover.payments === 1 ? "" : "s"})`, cash(s.clover.total))}
            <div className="pl-4 text-[0.88rem]">
              {row("Sales", cash(s.clover.sales))}
              {row("Tax", cash(s.clover.tax))}
              {row("Tips", cash(s.clover.tips))}
              {s.clover.refunds > 0 && row("Refunds", "−" + cash(s.clover.refunds))}
            </div>
            {row("Combined", cash(s.combined ?? 0), true)}
          </>
        )}
      </dl>
      {s.error && <p className="mt-2 mb-0 text-[0.88rem] text-ink-soft">{s.error}</p>}
      {s.clover?.partial && <p className="mt-2 mb-0 text-[0.88rem] text-ink-soft">Clover had more payments than this adds up: choose fewer days.</p>}
      {s.clover && <p className="mt-2 mb-0 text-[0.84rem] text-ink-soft">In store is everything Clover took at the restaurant (cards and cash), less refunds, leaving out the website's orders. Test orders aren't counted.</p>}
    </Card>
  );
}

function Stat({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <div className={cn("rounded-xl bg-white px-4 py-3.5 shadow-[0_1px_0_rgb(28_22_18/.06),0_14px_30px_-24px_rgb(28_22_18/.5)]", big && "bg-ink text-cream")}>
      <p className={cn("m-0 text-[0.76rem] font-semibold tracking-[0.12em] uppercase", big ? "text-gold" : "text-ink-soft")}>{label}</p>
      <p className={cn("m-0 mt-1 font-display text-[1.7rem] leading-none tabular-nums", big ? "text-cream" : "text-ink")}>{value}</p>
    </div>
  );
}

function Day({ date, orders, totals }: { date: string; orders: Order[]; totals?: { orders: number; total: number } }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-xl bg-white shadow-[0_1px_0_rgb(28_22_18/.06),0_14px_30px_-24px_rgb(28_22_18/.5)]">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex min-h-16 w-full cursor-pointer items-center justify-between gap-3 px-5 text-left">
        <span>
          <span className="block text-[1.02rem] font-semibold text-ink">{shortDate(date)}</span>
          <span className="block text-[0.86rem] text-ink-soft">{totals ? `${totals.orders} order${totals.orders === 1 ? "" : "s"}` : "Cancelled only"}</span>
        </span>
        <span className="flex items-center gap-2">
          <strong className="text-[1.02rem] text-ink tabular-nums">{cash(totals?.total ?? 0)}</strong>
          <IconChevronDown size={18} stroke={1.75} className={cn("text-ink-soft transition-transform", open && "rotate-180")} aria-hidden="true" />
        </span>
      </button>
      {open && (
        <ol className="m-0 list-none border-t border-ink/10 p-0">
          {orders.map((o) => <PastOrder key={o.id} o={o} />)}
        </ol>
      )}
    </li>
  );
}

function PastOrder({ o }: { o: Order }) {
  const [ticket, setTicket] = useState(false);
  const cancelled = o.status === "cancelled";
  return (
    <li className="border-b border-ink/10 px-5 py-3.5 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={cn("m-0 font-semibold text-ink", cancelled && "text-ink-soft line-through")}>
            {o.asap ? "ASAP ~" : ""}{timeLabel(toMinutes(o.pickup_time))} · {o.name}
          </p>
          <p className="m-0 text-[0.84rem] text-ink-soft">
            {o.number}{o.test ? " · TEST" : ""}{cancelled ? (o.refund_id ? " · cancelled and refunded" : " · cancelled") : ""} · <a className="underline-offset-2 hover:underline" href={"tel:" + o.phone.replace(/[^\d+]/g, "")}>{o.phone}</a>
          </p>
        </div>
        <strong className={cn("text-ink tabular-nums", cancelled && "text-ink-soft line-through")}>{cash(o.total)}</strong>
      </div>
      <ul className="m-0 mt-1.5 list-none p-0 text-[0.92rem] text-ink">
        {o.items.map((l, i) => (
          <li key={i}>{l.qty} × {l.name}{optionsText(l) && <span className="text-ink-soft"> ({optionsText(l)})</span>}</li>
        ))}
      </ul>
      {o.notes && <p className="mt-1 mb-0 text-[0.88rem] text-ink-soft">Note: {o.notes}</p>}
      <EmailFlags emailed={o.emailed} confirmation={o.confirmation_sent} />
      <PayFlags o={o} />
      <button type="button" aria-expanded={ticket} onClick={() => setTicket((t) => !t)} className="mt-1 min-h-9 cursor-pointer text-[0.86rem] text-ink-soft underline underline-offset-2">
        {ticket ? "Hide ticket" : "Ticket"}
      </button>
      {ticket && <pre className="m-0 mt-1 overflow-x-auto rounded-lg bg-paper p-3 font-mono text-[0.76rem] leading-relaxed text-ink">{o.ticket.join("\n")}</pre>}
    </li>
  );
}

/** The orders as a spreadsheet file (opens in Excel, Numbers or Google Sheets) */
function downloadCsv(h: History) {
  const cell = (v: unknown) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // What customers typed can't start a spreadsheet formula (=, +, -, @): it's shown as plain text
  const text = (v: string) => (/^[=+\-@\t\r]/.test(v) ? "'" + v : v);
  const head = ["Order", "Pickup date", "Pickup time", "ASAP", "Status", "Test", "Name", "Phone", "Email", "Items", "Food", "Discount", "Promo code", "Tax", "Tip", "Total", "Notes", "Placed"];
  const rows = h.orders.map((o) => [
    o.number, o.pickup_date, timeLabel(toMinutes(o.pickup_time)), o.asap ? "yes" : "", o.status.replace("_", " "), o.test ? "yes" : "",
    text(o.name), o.phone, text(o.email),
    o.items.map((l) => `${l.qty} x ${l.name}${optionsText(l) ? ` (${optionsText(l)})` : ""}`).join("; "),
    o.subtotal.toFixed(2), (o.discount || 0).toFixed(2), o.promo_code || "", o.tax.toFixed(2), o.tip.toFixed(2), o.total.toFixed(2), text(o.notes || ""),
    new Date(o.created_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles" }),
  ]);
  const csv = "﻿" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n"); // the mark tells Excel it's UTF-8
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `perfetto-pickup-orders-${h.from}-to-${h.to}.csv`;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
