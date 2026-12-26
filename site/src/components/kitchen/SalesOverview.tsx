/*
 * The Sales tab's top half: the whole restaurant, in store (Clover) and online,
 * for the dates chosen, next to an earlier stretch (backend: /kitchen/sales,
 * worker/src/sales.js). Clover's days are read a few at a time the first time,
 * so this asks again until they're all in, keeping what it has on screen.
 *
 * Charts are plain HTML: In store is blue, Online amber (checked for color
 * blindness), and charts of one series show the busiest bar dark and the rest
 * light. Every chart has its numbers in a table under "See the numbers".
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { IconArrowDownRight, IconArrowUpRight, IconLoader2, IconRefresh } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { cash } from "@/lib/format";
import DeliveryCosts from "./DeliveryCosts";
import { fetchSales, SignedOut, type DishKind, type Sales, type SalesTotals } from "./api";
import { Card, shortDate } from "./ui";
import { SampleNote } from "./insight-ui";

const STORE = "#1f6fa8";
const ONLINE = "#c77a14";
const CATERING = "#a8327a";
const MUTED = "#d9cfc3";
const STRONG = "#1C1612";

/** $1,240 (no cents once it's over $100, for tiles and axes) */
const usd = (n: number) => (Math.abs(n) >= 100 ? "$" + Math.round(n).toLocaleString("en-US") : cash(n));
/** $1.2K on an axis */
const axisUsd = (n: number) => (n >= 10000 ? "$" + Math.round(n / 1000) + "K" : n >= 1000 ? "$" + (n / 1000).toFixed(n % 1000 ? 1 : 0) + "K" : "$" + n);
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const monthDay = (ymd: string, year = false) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });

/** "Tue, Nov 24", "Nov 18–24", "Oct 27 – Nov 6", "Jan 1 – Dec 1, 2025" */
export function rangeText(from: string, to: string, today: string) {
  if (from === to) return shortDate(from) + (from.slice(0, 4) !== today.slice(0, 4) ? ", " + from.slice(0, 4) : "");
  const yearNote = to.slice(0, 4) !== today.slice(0, 4) ? ", " + to.slice(0, 4) : "";
  if (from.slice(0, 7) === to.slice(0, 7)) return `${monthDay(from)}–${Number(to.slice(8))}${yearNote}`;
  return `${monthDay(from)} – ${monthDay(to)}${yearNote}`;
}

export default function SalesOverview({ token, from, to, onSignedOut }: { token: string; from: string; to: string; onSignedOut: (why: string) => void }) {
  const [data, setData] = useState<Sales | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  // Refresh: the days shown are read from Clover again (asked once, then followed up like any load)
  const [tick, setTick] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const wantRefresh = useRef(false);

  useEffect(() => {
    let alive = true;
    let timer = 0;
    setLoading(true);
    setErr("");
    const refresh = wantRefresh.current;
    wantRefresh.current = false;
    const load = (round: number) =>
      fetchSales(token, from, to, refresh && round === 0)
        .then((s) => {
          if (!alive) return;
          setData(s);
          // Clover's days come in a week at a time: ask again until they're all read
          if (s.pending > 0 && !s.error && round < 200) timer = window.setTimeout(() => load(round + 1), 250);
          else { setLoading(false); setRefreshing(false); }
        })
        .catch((e) => {
          if (!alive) return;
          setLoading(false);
          setRefreshing(false);
          if (e instanceof SignedOut) onSignedOut(e.message);
          else setErr(e instanceof Error ? e.message : "Couldn't load sales.");
        });
    load(0);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [token, from, to, tick, onSignedOut]);

  if (!data) {
    return err ? <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato">{err}</p> : (
      <p className="m-0 flex items-center gap-2 px-1 text-ink-soft"><IconLoader2 className="animate-spin" size={18} aria-hidden="true" /> Adding up sales…</p>
    );
  }
  const stale = data.from !== from || data.to !== to;
  const vs = rangeText(data.compare.from, data.compare.to, data.today);
  return (
    <div className={cn("grid gap-4 transition-opacity", stale && "opacity-50")} aria-busy={loading}>
      {err && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato">{err}</p>}
      {data.sample ? <SampleNote /> : data.clover && (
        <CloverRead data={data} refreshing={refreshing} disabled={loading || stale}
          onRefresh={() => { wantRefresh.current = true; setRefreshing(true); setTick((t) => t + 1); }} />
      )}
      <Reading data={data} loading={loading} />
      <Totals now={data.now} before={data.before} vs={vs} clover={data.clover} />
      {data.gifts && <GiftKpis g={data.gifts} vs={vs} />}
      <DayChart data={data} />
      <div className="grid items-start gap-4 md:grid-cols-2">
        <Tenders tenders={data.tenders} />
        <Busiest data={data} />
      </div>
      <WhatSells data={data} vs={vs} />
    </div>
  );
}

/** "at 7:42 PM" today, else "Tue, Dec 1 at 3:02 AM" (Tehachapi time) */
function readText(iso: string, today: string) {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });
  return day === today ? `at ${time}` : `${shortDate(day)} at ${time}`;
}

/** When in-store sales were last read from Clover, and a button to read them again now */
function CloverRead({ data, refreshing, disabled, onRefresh }: { data: Sales; refreshing: boolean; disabled: boolean; onRefresh: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1">
      <p className="m-0 text-[0.9rem] text-ink-soft" aria-live="polite">
        {refreshing ? "Getting the latest from Clover…" : data.cloverAt ? `In-store sales from Clover, read ${readText(data.cloverAt, data.today)}. Online orders are always up to date.` : "Online orders are always up to date."}
      </p>
      <button type="button" onClick={onRefresh} disabled={disabled}
        className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border border-ink/20 bg-white px-4 text-[0.9rem] font-medium text-ink disabled:cursor-default disabled:opacity-60">
        <IconRefresh size={17} stroke={1.8} className={refreshing ? "animate-spin" : ""} aria-hidden="true" />
        {refreshing ? "Refreshing…" : "Refresh from Clover"}
      </button>
    </div>
  );
}

/** Where reading Clover's days is up to, or why it can't */
function Reading({ data, loading }: { data: Sales; loading: boolean }) {
  if (!data.clover) {
    return <p className="m-0 px-1 text-[0.9rem] text-ink-soft">These are online orders only: in-store sales show once the Clover keys are saved (Settings, Check the Clover connection).</p>;
  }
  if (data.error) return <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato">{data.error}{data.unread > 0 && ` ${plural(data.unread, "day")} of in-store sales aren't counted below.`}</p>;
  if (data.pending > 0 || data.unread > 0) {
    return (
      <p role="status" className="m-0 flex items-center gap-2 rounded-lg bg-paper px-3.5 py-2.5 text-[0.92rem] text-ink-soft">
        {loading && <IconLoader2 className="animate-spin" size={18} aria-hidden="true" />}
        Reading in-store sales from Clover: {plural(Math.max(data.pending, data.unread), "day")} to go. The numbers fill in as they arrive.
      </p>
    );
  }
  if (data.partialDays > 0) return <p className="m-0 px-1 text-[0.9rem] text-ink-soft">Clover had more sales on {plural(data.partialDays, "day")} than the app can add up, so those days are short.</p>;
  return null;
}

/* ---------- the totals ---------- */

/** "+12%" against the earlier stretch, green when it's good news */
function Change({ now, before, vs, upIsGood = true, dark }: { now: number; before: number; vs: string; upIsGood?: boolean; dark?: boolean }) {
  if (!before) return <p className={cn("m-0 mt-1.5 text-[0.8rem]", dark ? "text-cream/70" : "text-ink-soft")}>Nothing on {vs}</p>;
  const pct = Math.round(((now - before) / Math.abs(before)) * 100);
  const good = pct === 0 ? null : (pct > 0) === upIsGood;
  const Icon = pct >= 0 ? IconArrowUpRight : IconArrowDownRight;
  const tone = good === null ? (dark ? "text-cream/70" : "text-ink-soft") : good ? (dark ? "text-[#8fd19e]" : "text-[#22663A]") : (dark ? "text-[#ffab98]" : "text-tomato");
  return (
    <p className={cn("m-0 mt-1.5 flex items-center gap-1 text-[0.8rem]", tone)}>
      {pct !== 0 && <Icon size={15} stroke={2} aria-hidden="true" />}
      <span><strong className="font-semibold">{pct > 0 ? "+" : ""}{pct}%</strong> <span className={dark ? "text-cream/70" : "text-ink-soft"}>vs {vs}</span></span>
    </p>
  );
}

function Tile({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl bg-white px-4 py-4 border border-ink/10 shadow-[var(--k-shadow)]">
      <p className="m-0 text-[0.8rem] font-semibold text-ink-soft">{label}</p>
      <p className="m-0 mt-1 text-[1.55rem] leading-none font-semibold text-ink">{value}</p>
      {children}
    </div>
  );
}

function Totals({ now, before, vs, clover }: { now: SalesTotals; before: SalesTotals; vs: string; clover: boolean }) {
  const catering = now.catering?.sales || 0;
  const total = now.store.sales + now.online.sales + catering;
  // Each part's share of the bar, adding up to 100
  const parts = [
    { name: "In store", amount: clover ? now.store.sales : 0, color: STORE },
    { name: "Online", amount: now.online.sales, color: ONLINE },
    { name: "Catering", amount: catering, color: CATERING },
  ].filter((p) => p.amount > 0).map((p) => ({ ...p, share: Math.round((p.amount / total) * 100) }));
  if (parts.length) parts[parts.length - 1].share = 100 - parts.slice(0, -1).reduce((n, p) => n + p.share, 0);
  return (
    <section aria-label="Sales totals" className="grid gap-3 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="rounded-2xl bg-ink px-5 py-5 text-cream md:px-6">
        <p className="m-0 text-[1rem] font-semibold text-gold-2">Sales</p>
        <p className="m-0 mt-1 text-[3rem] leading-none font-semibold tabular-nums">{usd(now.sales)}</p>
        <Change now={now.sales} before={before.sales} vs={vs} dark />
        {(clover || catering > 0) && total > 0 && (
          <div className="mt-4">
            <div className="flex h-7 gap-[2px] overflow-hidden" role="img" aria-label={parts.map((p) => `${p.name} ${usd(p.amount)} (${p.share}%)`).join(", ")}>
              {parts.map((p) => <div key={p.name} className="flex items-center rounded-[4px] pl-2 text-[0.8rem] font-semibold text-white" style={{ width: `${p.share}%`, background: p.color }}>{p.share >= 14 ? p.share + "%" : ""}</div>)}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[0.9rem] text-cream/85">
              {clover && <Key color={STORE}>In store {usd(now.store.sales)}</Key>}
              <Key color={ONLINE}>Online {usd(now.online.sales)}</Key>
              {catering > 0 && <Key color={CATERING}>Catering {usd(catering)}</Key>}
            </div>
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Tile label="Checks" value={now.checks.toLocaleString("en-US")}><Change now={now.checks} before={before.checks} vs={vs} /></Tile>
        <Tile label="Average check" value={now.checks ? cash(now.average) : "—"}><Change now={now.average} before={before.average} vs={vs} /></Tile>
        <Tile label="Tips" value={usd(now.tips)}><Change now={now.tips} before={before.tips} vs={vs} /></Tile>
        <Tile label="Sales tax" value={usd(now.tax)} />
        <Tile label="Refunds" value={now.refunds ? "−" + usd(now.refunds) : "$0"}><Change now={now.refunds} before={before.refunds} vs={vs} upIsGood={false} /></Tile>
        <Tile label="Taken in" value={usd(now.taken)}><Change now={now.taken} before={before.taken} vs={vs} /></Tile>
      </div>
      {now.delivery?.orders ? <div className="xl:col-span-2"><DeliveryCosts t={now.delivery} /></div> : null}
      <details className="px-1 xl:col-span-2">
        <summary className="inline-block min-h-11 cursor-pointer py-2 text-[0.96rem] font-semibold text-gold-ink underline underline-offset-3">What do these numbers mean?</summary>
        <p className="m-0 mt-1 max-w-[75ch] text-[0.98rem] leading-relaxed text-ink-soft">
        Sales are food and drink before tax and tips{now.online.discounts > 0 ? `, after ${cash(now.online.discounts)} in promo codes` : ""}. Checks are checks paid at the restaurant plus online orders. Taken in is sales, tax and tips{now.delivery?.orders ? ", and what customers paid for delivery" : ""}, less refunds.
        {clover ? " In store is everything Clover took at the restaurant (cards and cash), leaving out the website's orders." : ""}
        {catering > 0 ? " Catering is deposits and payments made through payment links from the Catering tab, on the day they were paid; they aren't counted as checks." : ""} Cancelled and test orders aren't counted.
      </p>
      </details>
    </section>
  );
}

/** Gift cards in the stretch shown: sold, used, given; and what's still on cards today */
function GiftKpis({ g, vs }: { g: NonNullable<Sales["gifts"]>; vs: string }) {
  const { now, before, outstanding } = g;
  if (!now.sold && !now.used && !now.given && !now.refunded && !outstanding.balance && !before.sold && !before.used) return null;
  return (
    <section aria-labelledby="sales-gifts" className="mt-3 grid gap-3">
      <h3 id="sales-gifts" className="m-0 px-1 text-[0.8rem] font-semibold tracking-[0.12em] text-gold-ink uppercase">Gift cards</h3>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Sold" value={usd(now.sold)}>
          <p className="m-0 text-[0.8rem] text-ink-soft">{now.soldCount} {now.soldCount === 1 ? "card" : "cards"}</p>
          <Change now={now.sold} before={before.sold} vs={vs} />
        </Tile>
        <Tile label="Used" value={usd(now.used)}>
          <p className="m-0 text-[0.8rem] text-ink-soft">{usd(now.usedDineIn)} dining in · {usd(now.usedOnline)} online</p>
          <Change now={now.used} before={before.used} vs={vs} />
        </Tile>
        <Tile label="Given & bonus" value={usd(now.given)}>
          {now.refunded > 0 && <p className="m-0 text-[0.8rem] text-ink-soft">{usd(now.refunded)} refunded</p>}
        </Tile>
        <Tile label="Still on cards" value={usd(outstanding.balance)}>
          <p className="m-0 text-[0.8rem] text-ink-soft">{outstanding.cards} {outstanding.cards === 1 ? "card" : "cards"}, today</p>
        </Tile>
      </div>
      <p className="m-0 px-1 text-[0.84rem] leading-snug text-ink-soft">
        Gift cards sold aren't sales: a card counts when it's spent, as the food it buys, so Used is already in the totals above (the food in Sales, with its tax and tips). Still on cards is what customers can still spend.
      </p>
    </section>
  );
}

function Key({ color, children, line }: { color: string; children: ReactNode; line?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={line ? "h-[3px] w-3 rounded-full" : "size-2.5 rounded-[3px]"} style={{ background: color }} />
      {children}
    </span>
  );
}

/* ---------- each day ---------- */

type Bucket = { key: string; label: string; long: string; store: number; online: number; catering: number; checks: number; unread: boolean };

/** Days up to two months; weeks (from Monday) up to ~6 months; months past that */
function buckets(data: Sales): { unit: "day" | "week" | "month"; list: Bucket[] } {
  const n = data.days.length;
  const unit = n <= 62 ? "day" : n <= 200 ? "week" : "month";
  const map = new Map<string, Bucket>();
  for (const d of data.days) {
    let key = d.date;
    if (unit === "week") {
      const wd = (new Date(d.date + "T12:00:00Z").getUTCDay() + 6) % 7;
      key = new Date(Date.parse(d.date + "T12:00:00Z") - wd * 864e5).toISOString().slice(0, 10);
    } else if (unit === "month") key = d.date.slice(0, 7);
    if (!map.has(key)) {
      const label = unit === "month" ? new Date(key + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }) : monthDay(key);
      const long = unit === "day" ? shortDate(key) : unit === "week" ? `Week of ${monthDay(key)}` : new Date(key + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
      map.set(key, { key, label, long, store: 0, online: 0, catering: 0, checks: 0, unread: false });
    }
    const b = map.get(key)!;
    b.store += d.store;
    b.online += d.online;
    b.catering += d.catering || 0;
    b.checks += d.checks;
    if (data.clover && !d.read) b.unread = true;
  }
  return { unit, list: [...map.values()] };
}

/** A round top for the axis, and 3 or 4 steps up to it */
function ticks(max: number) {
  if (max <= 0) return { top: 100, steps: [0, 50, 100] };
  const raw = max / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
  const top = Math.ceil(max / step) * step;
  const steps = [];
  for (let v = 0; v <= top + step / 2; v += step) steps.push(Math.round(v));
  return { top, steps };
}

function DayChart({ data }: { data: Sales }) {
  const { unit, list } = useMemo(() => buckets(data), [data]);
  const [pick, setPick] = useState<number | null>(null);
  const sel = pick !== null && pick < list.length ? pick : list.length - 1;
  const max = Math.max(...list.map((b) => b.store + b.online + b.catering), 0);
  const withCatering = list.some((x) => x.catering > 0);
  const { top, steps } = ticks(max);
  const b = list[sel];
  const title = unit === "day" ? "Each day" : unit === "week" ? "Each week" : "Each month";
  const move = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); setPick(Math.max(0, sel - 1)); }
    if (e.key === "ArrowRight") { e.preventDefault(); setPick(Math.min(list.length - 1, sel + 1)); }
  };
  if (!list.length) return null;
  const labelAt = new Set([0, Math.floor((list.length - 1) / 2), list.length - 1]);
  return (
    <Card title={title}>
      <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-[0.9rem] text-ink-soft">
        <Key color={STORE}>In store</Key>
        <Key color={ONLINE}>Online</Key>
        {withCatering && <Key color={CATERING}>Catering</Key>}
      </div>
      {/* The readout: the day picked (the latest at first) */}
      <div aria-live="polite" className="mb-3 min-h-[3.2rem] rounded-lg bg-paper px-3.5 py-2">
        <p className="m-0 text-[0.9rem] text-ink-soft">{b.long}{b.unread ? " · still reading Clover" : ""}</p>
        <p className="m-0 flex flex-wrap items-baseline gap-x-4 text-[0.92rem] text-ink">
          <strong className="text-[1.15rem] font-semibold">{cash(b.store + b.online + b.catering)}</strong>
          <Key color={STORE} line>In store {cash(b.store)}</Key>
          <Key color={ONLINE} line>Online {cash(b.online)}</Key>
          {withCatering && <Key color={CATERING} line>Catering {cash(b.catering)}</Key>}
          <span className="text-ink-soft">{plural(b.checks, "check")}</span>
        </p>
      </div>
      <div
        role="group"
        tabIndex={0}
        aria-label={`Sales ${title.toLowerCase()}: use the arrow keys to move between ${unit}s`}
        onKeyDown={move}
        className="relative h-44 rounded-md pl-11 outline-none focus-visible:ring-4 focus-visible:ring-gold/40"
      >
        {steps.map((v) => (
          <div key={v} aria-hidden="true" className="absolute right-0 left-11 border-t border-[#ece5da]" style={{ bottom: `${(v / top) * 100}%` }}>
            <span className="absolute top-0 -left-11 w-10 -translate-y-1/2 pr-1.5 text-right text-[0.8rem] text-ink-soft tabular-nums">{axisUsd(v)}</span>
          </div>
        ))}
        <div className="absolute inset-y-0 right-0 left-11 flex items-stretch">
          {list.map((x, i) => {
            const all = x.store + x.online + x.catering;
            return (
              <div
                key={x.key}
                aria-hidden="true"
                onPointerEnter={(e) => e.pointerType === "mouse" && setPick(i)}
                onPointerDown={() => setPick(i)}
                className={cn("flex min-w-0 flex-1 cursor-pointer flex-col justify-end px-[1px]", i === sel && "bg-ink/[.05]")}
              >
                <div className="mx-auto flex w-full max-w-6 flex-col justify-end" style={{ height: `${(all / top) * 100}%` }}>
                  {x.catering > 0 && <div className="rounded-t-[4px]" style={{ flexGrow: x.catering, flexBasis: 0, background: CATERING, marginBottom: x.store + x.online > 0 ? 2 : 0 }} />}
                  {x.online > 0 && <div className={x.catering > 0 ? "" : "rounded-t-[4px]"} style={{ flexGrow: x.online, flexBasis: 0, background: ONLINE, marginBottom: x.store > 0 ? 2 : 0 }} />}
                  {x.store > 0 && <div className={x.online + x.catering > 0 ? "" : "rounded-t-[4px]"} style={{ flexGrow: x.store, flexBasis: 0, background: STORE }} />}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div aria-hidden="true" className="relative mt-1.5 ml-11 h-4 text-[0.8rem] text-ink-soft">
        {list.map((x, i) => labelAt.has(i) && (
          <span key={x.key} className={cn("absolute top-0 whitespace-nowrap", i === 0 ? "left-0" : i === list.length - 1 ? "right-0" : "-translate-x-1/2")} style={i > 0 && i < list.length - 1 ? { left: `${((i + 0.5) / list.length) * 100}%` } : undefined}>{x.label}</span>
        ))}
      </div>
      <Numbers summary={`See the numbers for ${unit === "day" ? "each day" : unit === "week" ? "each week" : "each month"}`}>
        <table className="w-full text-[0.9rem]">
          <thead><tr className="text-left text-ink-soft"><th className="py-1 font-medium">{unit === "day" ? "Day" : unit === "week" ? "Week of" : "Month"}</th><th className="py-1 text-right font-medium">In store</th><th className="py-1 text-right font-medium">Online</th>{withCatering && <th className="py-1 text-right font-medium">Catering</th>}<th className="py-1 text-right font-medium">Checks</th></tr></thead>
          <tbody>
            {[...list].reverse().map((x) => (
              <tr key={x.key} className="border-t border-ink/10"><td className="py-1">{unit === "week" ? monthDay(x.key) : x.long}</td><td className="py-1 text-right tabular-nums">{x.unread ? "…" : cash(x.store)}</td><td className="py-1 text-right tabular-nums">{cash(x.online)}</td>{withCatering && <td className="py-1 text-right tabular-nums">{cash(x.catering)}</td>}<td className="py-1 text-right tabular-nums">{x.checks}</td></tr>
            ))}
          </tbody>
        </table>
      </Numbers>
    </Card>
  );
}

function Numbers({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="mt-3 text-ink">
      <summary className="min-h-9 cursor-pointer py-1 text-[0.9rem] text-ink-soft underline underline-offset-2">{summary}</summary>
      <div className="mt-1 max-h-80 overflow-y-auto">{children}</div>
    </details>
  );
}

/* ---------- card and cash ---------- */

function Tenders({ tenders }: { tenders: Sales["tenders"] }) {
  if (!tenders.length) return null;
  const max = Math.max(...tenders.map((t) => t.amount));
  const all = tenders.reduce((n, t) => n + t.amount, 0);
  return (
    <Card title="Card and cash" hint="Everything taken, tax and tips included.">
      <ul className="m-0 grid list-none gap-3 p-0">
        {tenders.map((t) => (
          <li key={t.name}>
            <div className="flex items-baseline justify-between gap-3 text-[0.95rem]">
              <span className="text-ink">{t.name} <span className="text-[0.84rem] text-ink-soft">· {plural(t.count, t.name.startsWith("Online") ? "order" : "payment")}</span></span>
              <span className="text-ink tabular-nums">{usd(t.amount)} <span className="text-[0.84rem] text-ink-soft">{all ? Math.round((t.amount / all) * 100) : 0}%</span></span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-[#f1ebe2]">
              <div className="h-2 rounded-full" style={{ width: `${max ? (t.amount / max) * 100 : 0}%`, background: STRONG }} />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------- busiest days and hours ---------- */

const WEEK = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS_PLURAL = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const hourText = (h: number) => (h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`);

function Busiest({ data }: { data: Sales }) {
  const days = WEEK.map((d) => data.weekdays.find((w) => w.day === d)!).filter(Boolean);
  const showDays = data.days.length >= 7;
  // Every hour from the first sale to the last, quiet ones included
  const first = Math.min(...data.hours.map((h) => h.hour)), last = Math.max(...data.hours.map((h) => h.hour));
  const hours = data.hours.length ? Array.from({ length: last - first + 1 }, (_, i) => {
    const hour = first + i;
    const h = data.hours.find((x) => x.hour === hour);
    return { key: String(hour), label: hourText(hour).replace(" ", "").toLowerCase(), long: hourText(hour), value: h ? h.store + h.online : 0 };
  }) : [];
  if (!hours.length && !showDays) return null;
  return (
    <Card title="Busiest times">
      {showDays && (
        <Columns
          title="Average sales by day of the week"
          note={(x) => `${x.long}: ${cash(x.value)} on average`}
          items={days.map((w) => ({ key: String(w.day), label: DAY_NAMES[w.day], long: DAYS_PLURAL[w.day], value: w.average }))}
        />
      )}
      {hours.length > 0 && (
        <div className={showDays ? "mt-5" : ""}>
          <Columns title="Sales by hour" note={(x) => `${x.long}: ${cash(x.value)}`} items={hours} />
          <p className="mt-2 mb-0 text-[0.8rem] text-ink-soft">In store by when the check was paid, online by pickup time.{data.now.catering?.payments ? " Catering payment links aren't counted here." : ""}</p>
        </div>
      )}
    </Card>
  );
}

type Col = { key: string; label: string; long: string; value: number };

/** One series of columns: the biggest dark, the rest light; tap one to read it */
function Columns({ title, items, note }: { title: string; items: Col[]; note: (c: Col) => string }) {
  const max = Math.max(...items.map((x) => x.value), 0);
  const top = items.findIndex((x) => x.value === max && max > 0);
  const [pick, setPick] = useState<number | null>(null);
  const sel = pick ?? top;
  return (
    <div>
      <p className="m-0 text-[0.9rem] font-medium text-ink">{title}</p>
      <p aria-live="polite" className="m-0 min-h-5 text-[0.84rem] text-ink-soft">{sel >= 0 ? note(items[sel]) : "No sales yet"}</p>
      <div role="group" aria-label={title} className="mt-2 flex h-24 items-stretch">
        {items.map((x, i) => (
          <button
            key={x.key}
            type="button"
            aria-label={note(x)}
            aria-pressed={i === sel}
            onClick={() => setPick(i)}
            onPointerEnter={(e) => e.pointerType === "mouse" && setPick(i)}
            className={cn("flex min-w-0 flex-1 cursor-pointer flex-col justify-end rounded-[3px] px-[1px] outline-none focus-visible:ring-2 focus-visible:ring-gold", i === sel && "bg-ink/[.05]")}
          >
            <span className="mx-auto block w-full max-w-6 rounded-t-[4px]" style={{ height: `${max ? Math.max((x.value / max) * 100, x.value ? 3 : 0) : 0}%`, background: i === top ? STRONG : MUTED }} />
          </button>
        ))}
      </div>
      <div aria-hidden="true" className="mt-1 flex text-[0.8rem] text-ink-soft">
        {items.map((x, i) => (
          <span key={x.key} className="min-w-0 flex-1 overflow-visible text-center whitespace-nowrap">{items.length <= 8 || i % 2 === 0 ? x.label : ""}</span>
        ))}
      </div>
      <Numbers summary={`See the numbers: ${title.toLowerCase()}`}>
        <table className="w-full text-[0.9rem]">
          <tbody>{items.map((x) => <tr key={x.key} className="border-t border-ink/10 first:border-t-0"><td className="py-1">{x.long}</td><td className="py-1 text-right tabular-nums">{cash(x.value)}</td></tr>)}</tbody>
        </table>
      </Numbers>
    </div>
  );
}

/* ---------- what's selling ---------- */

type Show = "food" | "drink" | "all";
const SHOW: { value: Show; label: string }[] = [{ value: "food", label: "Food" }, { value: "drink", label: "Drinks" }, { value: "all", label: "Everything" }];
const SHOW_KEY = "pf-sales-show";
const TOP = 10;
type Line = { name: string; section?: string; kind?: DishKind; qty: number; before?: number };

/**
 * Every dish that sold, most first, with how it did against the earlier stretch; the ones
 * selling less; and the menu's dishes nobody ordered. Food only to start (drinks and
 * add-ons a tap away), narrowed to one section if wanted.
 */
function WhatSells({ data, vs }: { data: Sales; vs: string }) {
  const [show, setShow] = useState<Show>(() => {
    try { const v = localStorage.getItem(SHOW_KEY); return v === "drink" || v === "all" ? v : "food"; } catch { return "food"; }
  });
  const [section, setSection] = useState("");
  const [all, setAll] = useState(false);
  const [allUnsold, setAllUnsold] = useState(false);
  const pick = (v: Show) => {
    setShow(v); setSection(""); setAll(false);
    try { localStorage.setItem(SHOW_KEY, v); } catch { /* remembered for this visit only */ }
  };
  const ofKind = (d: { kind?: DishKind }) => show === "all" || (d.kind ?? "food") === show;
  const sections = useMemo(() => [...new Set([...data.dishes, ...(data.unsold ?? [])].filter(ofKind).map((d) => d.section || "").filter(Boolean))].sort(), [data, show]);
  const fits = (d: { kind?: DishKind; section?: string }) => ofKind(d) && (!section || d.section === section);
  const sold = data.dishes.filter(fits).map((d) => ({ ...d, qty: d.store + d.online }));
  const unsold = data.unsold && data.unread === 0 ? data.unsold.filter(fits) : [];
  const less: Line[] = [...sold, ...unsold.map((d) => ({ ...d, qty: 0 }))]
    .filter((d) => (d.before ?? 0) > d.qty)
    .sort((a, b) => (b.before! - b.qty) - (a.before! - a.qty) || a.name.localeCompare(b.name))
    .slice(0, 5);
  if (!data.dishes.length && !unsold.length) return null;
  const max = Math.max(...sold.map((d) => d.qty), 1);
  const shown = all ? sold : sold.slice(0, TOP);
  const kindWord = show === "drink" ? "drinks" : show === "food" ? "food" : "items";
  return (
    <Card title="What's selling" hint={`In store and online together, next to ${vs}.${data.clover ? " A Clover item counts with its website dish once it's linked in the Menu tab." : " Online orders only."}${data.unread > 0 ? " Still reading in-store sales, so this isn't complete yet." : ""}`}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Show" className="flex flex-wrap gap-2">
          {SHOW.map((o) => (
            <button key={o.value} type="button" role="radio" aria-checked={show === o.value} onClick={() => pick(o.value)}
              className={cn("min-h-10 cursor-pointer rounded-full border border-ink/20 bg-white px-3.5 text-[0.9rem] font-medium text-ink", show === o.value && "border-ink bg-ink text-cream")}>
              {o.label}
            </button>
          ))}
        </div>
        {sections.length > 1 && (
          <select aria-label="Section" value={section} onChange={(e) => { setSection(e.target.value); setAll(false); }}
            className="min-h-10 cursor-pointer rounded-full border border-ink/20 bg-white px-3.5 text-[0.9rem] text-ink">
            <option value="">Every section</option>
            {sections.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        )}
      </div>
      {data.clover && sold.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-[0.9rem] text-ink-soft">
          <Key color={STORE}>In store</Key>
          <Key color={ONLINE}>Online</Key>
        </div>
      )}
      {sold.length === 0 ? <p className="m-0 text-ink-soft">No {kindWord} sold in these dates.</p> : (
        <ol aria-label={`Best selling ${kindWord}`} className="m-0 grid list-none gap-2.5 p-0">
          {shown.map((d, i) => (
            <li key={d.name + i}>
              <div className="flex items-baseline justify-between gap-3 text-[0.95rem]">
                <span className="min-w-0 text-ink">
                  <span className="inline-block w-7 text-ink-soft tabular-nums">{i + 1}.</span>{d.name}
                  {d.section && !section && <span className="text-[0.84rem] text-ink-soft"> · {d.section}</span>}
                </span>
                <span className="shrink-0 text-ink tabular-nums">{d.qty} <span className="text-[0.84rem] text-ink-soft">· {usd(d.amount)}</span></span>
              </div>
              <div className="mt-1 ml-7 flex items-center gap-3">
                <div className="flex h-2 min-w-0 flex-1 gap-[2px]" role="img" aria-label={`${d.store} in store, ${d.online} online`}>
                  {d.store > 0 && <span className="rounded-full" style={{ width: `${(d.store / max) * 100}%`, background: STORE }} />}
                  {d.online > 0 && <span className="rounded-full" style={{ width: `${(d.online / max) * 100}%`, background: ONLINE }} />}
                </div>
                <Trend now={d.qty} before={d.before} vs={vs} />
              </div>
            </li>
          ))}
        </ol>
      )}
      {sold.length > TOP && (
        <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className="mt-3 cursor-pointer text-[0.9rem] font-medium text-ink underline underline-offset-4">
          {all ? `Show the top ${TOP}` : `Show all ${sold.length}`}
        </button>
      )}
      {less.length > 0 && (
        <div className="mt-5 border-t border-ink/10 pt-4">
          <h3 className="m-0 text-[0.95rem] font-semibold text-ink">Selling less than {vs}</h3>
          <ul className="m-0 mt-2 grid list-none gap-1.5 p-0 text-[0.92rem]">
            {less.map((d) => (
              <li key={d.name} className="flex justify-between gap-3">
                <span className="min-w-0 text-ink">{d.name}{d.section && !section && <span className="text-[0.84rem] text-ink-soft"> · {d.section}</span>}</span>
                <span className="shrink-0 text-ink-soft tabular-nums">{d.qty} <span className="text-tomato">(was {d.before})</span></span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {unsold.length > 0 && (
        <div className="mt-5 border-t border-ink/10 pt-4">
          <h3 className="m-0 text-[0.95rem] font-semibold text-ink">On the menu, not ordered ({unsold.length})</h3>
          <p className="m-0 mt-0.5 text-[0.84rem] text-ink-soft">Nobody ordered these in these dates, in store or online.</p>
          <ul aria-label="Not ordered" className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0">
            {(allUnsold ? unsold : unsold.slice(0, 18)).map((d) => (
              <li key={d.name} className="rounded-full bg-paper-2 px-3 py-1 text-[0.9rem] text-ink">
                {d.name}{d.before > 0 && <span className="text-ink-soft"> · {d.before} on {vs}</span>}
              </li>
            ))}
          </ul>
          {unsold.length > 18 && (
            <button type="button" onClick={() => setAllUnsold(!allUnsold)} aria-expanded={allUnsold} className="mt-2 cursor-pointer text-[0.9rem] font-medium text-ink underline underline-offset-4">
              {allUnsold ? "Show fewer" : `Show all ${unsold.length}`}
            </button>
          )}
        </div>
      )}
    </Card>
  );
}

/** How many sold against the earlier stretch: "↑ from 3", "↓ from 5", "same" */
function Trend({ now, before, vs }: { now: number; before?: number; vs: string }) {
  if (before == null) return null;
  const label = `${before} on ${vs}`;
  if (now === before) return <span className="w-[5.5rem] shrink-0 text-right text-[0.8rem] text-ink-soft" title={label}>same<span className="sr-only"> as {vs}</span></span>;
  const up = now > before;
  const Icon = up ? IconArrowUpRight : IconArrowDownRight;
  return (
    <span className={cn("inline-flex w-[5.5rem] shrink-0 items-center justify-end gap-0.5 text-[0.8rem]", up ? "text-[#22663A]" : "text-tomato")} title={label}>
      <Icon size={14} stroke={2} aria-hidden="true" />from {before}<span className="sr-only"> on {vs}</span>
    </span>
  );
}
