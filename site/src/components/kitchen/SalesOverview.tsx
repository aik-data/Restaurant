/*
 * The Sales tab's top half: the whole restaurant, in store (Clover) and online,
 * for the dates chosen, next to an earlier stretch (backend: /kitchen/sales,
 * worker/src/sales.js). Clover's days are read a few at a time the first time,
 * so this asks again until they're all in, keeping what it has on screen.
 * The charts and their colors are chart.tsx. Which dishes sold has its own page, under Menu
 * (Selling.tsx): here only the top few show, with a button that opens it for the same dates.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { IconArrowDownRight, IconArrowUpRight, IconChevronRight, IconLoader2, IconRefresh } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { cash } from "@/lib/format";
import { PERFETTO } from "@/lib/menu-data.js";
import { tehachapiNow, toMinutes } from "@/lib/pickup.js";
import DeliveryCosts from "./DeliveryCosts";
import { fetchSales, SignedOut, type Sales, type SalesTotals } from "./api";
import { axisUsd, CATERING, Columns, Key, monthDay, Numbers, ONLINE, plural, rangeText, Stacked, STORE, STRONG, usd } from "./chart";
import { Btn, Card, shortDate } from "./ui";
import { SampleNote } from "./insight-ui";

const CLOSE = toMinutes(PERFETTO.info.schedule.close);

/** onSelling: opens What's selling for these dates; onDish: a dish's own page */
export default function SalesOverview({ token, from, to, onSelling, onDish, onSignedOut }: { token: string; from: string; to: string; onSelling: () => void; onDish: (name: string) => void; onSignedOut: (why: string) => void }) {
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
    <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4 transition-opacity", stale && "opacity-50")} aria-busy={loading}>
      {err && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato">{err}</p>}
      {data.sample ? <SampleNote /> : data.clover && (
        <CloverRead data={data} refreshing={refreshing} disabled={loading || stale}
          onRefresh={() => { wantRefresh.current = true; setRefreshing(true); setTick((t) => t + 1); }} />
      )}
      <Reading data={data} loading={loading} />
      <Totals now={data.now} before={data.before} vs={vs} clover={data.clover} going={from === to && to === data.today && tehachapiNow().minutes < CLOSE + 60} />
      {data.gifts && <GiftKpis g={data.gifts} vs={vs} />}
      {data.days.length > 1 && <DayChart data={data} />}
      <div className="grid items-start gap-4 room-md:grid-cols-2">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Tenders tenders={data.tenders} />
          <TopSellers data={data} onSelling={onSelling} onDish={onDish} />
        </div>
        <Busiest data={data} />
      </div>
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

/**
 * "+12%" against the earlier stretch, green when it's good news.
 * whole: tonight isn't over yet, so being behind a whole night says nothing: that night's number instead
 */
function Change({ now, before, vs, upIsGood = true, dark, whole }: { now: number; before: number; vs: string; upIsGood?: boolean; dark?: boolean; whole?: (n: number) => string }) {
  if (whole && now < before) return <p className={cn("m-0 mt-1.5 text-[0.8rem]", dark ? "text-cream/70" : "text-ink-soft")}>{whole(before)} on all of {vs}</p>;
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

function Totals({ now, before, vs, clover, going }: { now: SalesTotals; before: SalesTotals; vs: string; clover: boolean; going: boolean }) {
  const whole = going ? usd : undefined;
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
    <section aria-label="Sales totals" className="grid gap-3 room-xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="rounded-2xl bg-ink px-5 py-5 text-cream room-md:px-6">
        <p className="m-0 text-[1rem] font-semibold text-gold-2">Sales</p>
        <p className="m-0 mt-1 text-[3rem] leading-none font-semibold tabular-nums">{usd(now.sales)}</p>
        <Change now={now.sales} before={before.sales} vs={vs} dark whole={whole} />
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
      <div className="grid grid-cols-2 gap-3 room-md:grid-cols-3">
        <Tile label="Checks" value={now.checks.toLocaleString("en-US")}><Change now={now.checks} before={before.checks} vs={vs} whole={going ? (n) => n.toLocaleString("en-US") : undefined} /></Tile>
        <Tile label="Average check" value={now.checks ? cash(now.average) : "—"}><Change now={now.average} before={before.average} vs={vs} /></Tile>
        <Tile label="Tips" value={usd(now.tips)}><Change now={now.tips} before={before.tips} vs={vs} whole={whole} /></Tile>
        <Tile label="Sales tax" value={usd(now.tax)} />
        <Tile label="Refunds" value={now.refunds ? "−" + usd(now.refunds) : "$0"}><Change now={now.refunds} before={before.refunds} vs={vs} upIsGood={false} whole={whole} /></Tile>
        <Tile label="Taken in" value={usd(now.taken)}><Change now={now.taken} before={before.taken} vs={vs} whole={whole} /></Tile>
      </div>
      {now.delivery?.orders ? <div className="room-xl:col-span-2"><DeliveryCosts t={now.delivery} /></div> : null}
      <details className="px-1 room-xl:col-span-2">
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
    <section aria-labelledby="sales-gifts" className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-3">
      <h2 id="sales-gifts" className="m-0 px-1 font-sans text-[0.8rem] font-semibold tracking-[0.12em] text-gold-ink uppercase">Gift cards</h2>
      <div className="grid grid-cols-2 gap-3 room-md:grid-cols-4">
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

function DayChart({ data }: { data: Sales }) {
  const { unit, list } = useMemo(() => buckets(data), [data]);
  const withCatering = list.some((x) => x.catering > 0);
  const title = unit === "day" ? "Each day" : unit === "week" ? "Each week" : "Each month";
  if (!list.length) return null;
  return (
    <Card title={title}>
      <Stacked
        title={`Sales ${title.toLowerCase()}`} unit={unit} format={cash} axis={axisUsd}
        parts={[{ name: "In store", color: STORE }, { name: "Online", color: ONLINE }, ...(withCatering ? [{ name: "Catering", color: CATERING }] : [])]}
        items={list.map((b) => ({ key: b.key, label: b.label, long: b.long, values: [b.store, b.online, ...(withCatering ? [b.catering] : [])], note: b.unread ? "still reading Clover" : "", extra: plural(b.checks, "check") }))}
      />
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

/* ---------- card and cash ---------- */

function Tenders({ tenders }: { tenders: Sales["tenders"] }) {
  if (!tenders.length) return null;
  const max = Math.max(...tenders.map((t) => t.amount));
  const all = tenders.reduce((n, t) => n + t.amount, 0);
  return (
    <Card title="Card and cash" hint="Everything taken, tax and tips included.">
      <ul className="m-0 grid grid-cols-[minmax(0,1fr)] list-none gap-3 p-0">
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

/* ---------- the best sellers, and the way to the rest ---------- */

function TopSellers({ data, onSelling, onDish }: { data: Sales; onSelling: () => void; onDish: (name: string) => void }) {
  const top = data.dishes.filter((d) => (d.kind ?? "food") === "food").slice(0, 3);
  if (!top.length) return null;
  return (
    <Card title="Best sellers">
      <ol className="m-0 -mt-1 list-none divide-y divide-ink/10 p-0">
        {top.map((d, i) => (
          <li key={d.name}>
            <button type="button" onClick={() => onDish(d.name)} className="flex min-h-13 w-full cursor-pointer items-center gap-3 rounded-lg py-2 text-left text-[1rem] hover:bg-paper focus-visible:outline-3 focus-visible:outline-gold-ink">
              <span aria-hidden="true" className="w-5 shrink-0 text-ink-soft tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1 font-semibold text-ink">{d.name}</span>
              <span className="shrink-0 text-ink tabular-nums">{d.store + d.online} <span className="text-[0.88rem] text-ink-soft">· {usd(d.amount)}</span></span>
            </button>
          </li>
        ))}
      </ol>
      <Btn kind="light" className="mt-3 w-full" onClick={onSelling}>See what's selling <IconChevronRight size={18} stroke={2} aria-hidden="true" /></Btn>
    </Card>
  );
}
