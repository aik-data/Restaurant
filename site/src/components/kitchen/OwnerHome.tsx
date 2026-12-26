/*
 * Home, the owners' first screen: tonight's sales against a usual night (TonightHero.tsx),
 * what needs them (lib/kitchen-home.js), the few things they do most as big buttons (the soup
 * and sold out open right here), who's coming up, and the last seven days. Everything leads to
 * its own tab. Each owner picks what's on it (HomeSetup.tsx).
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  IconAdjustments, IconAlertTriangle, IconCalendarUser, IconChevronRight, IconCircleCheck, IconConfetti, IconInfoCircle, IconPlayerPlay, IconReceipt,
  IconTruckDelivery, IconBell, IconMoonStars, IconPaperBag, type Icon,
} from "@tabler/icons-react";
import { comingUp, greeting, needsYou, nextCatering, openOrders } from "@/lib/kitchen-home.js";
import { addDays, tehachapiNow } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";
import { fetchReservations, fetchSales, SignedOut, type Request, type ReservationsScreen, type Sales, type State } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, Dialog, useSection, useWide, writeHash } from "./ui";
import HomeSetup, { useHome, type QuickButton } from "./HomeSetup";
import TonightHero from "./TonightHero";
import { useInsights } from "./useInsights";
import { SoldOutTonight, SoupTonight, askPause } from "./Tonight";

const REFRESH_MS = 60_000;
type Need = { id: string; tone: "urgent" | "todo" | "info"; title: string; detail: string; button: string; go: [string, string?] | null; action?: Record<string, unknown> | "soup" };
type Next = { key: string; kind: "pickup" | "delivery" | "table"; time: string; name: string; what: string; late: boolean };

const usd = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const weekday = (ymd: string, style: "short" | "long" = "long") => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: style, timeZone: "UTC" });
const monthDay = (ymd: string) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export default function OwnerHome({ state, run, busy, name, token, go, onStory, onDish, onSignedOut }: {
  state: State; run: Run; busy: boolean; name: string; token: string; go: (tab: string, section?: string, card?: string) => void;
  onStory: (date: string) => void; onDish: (name: string) => void; onSignedOut: (why?: string) => void;
}) {
  const today = state.today;
  const [week, setWeek] = useState<Sales | null>(null);
  const [salesErr, setSalesErr] = useState(false);
  const [tables, setTables] = useState<ReservationsScreen | null>(null);
  const insights = useInsights(token, onSignedOut);
  const [open, setOpen] = useState<"soup" | "soldout" | null>(null);
  const [part, setPart] = useSection("home", ["main", "setup"] as const, "main"); // setup: choosing what's on Home
  const closeSetup = useCallback(() => writeHash("home"), []);
  const [now, setNow] = useState(() => tehachapiNow(new Date()).minutes);
  const home = useHome();
  const wide = useWide(1280);
  const close = useCallback(() => setOpen(null), []);

  useEffect(() => {
    let alive = true, timer = 0;
    const failed = (e: unknown) => { if (alive && e instanceof SignedOut) onSignedOut(e.message); };
    // The last 7 days, tonight included. Clover's days come in a few at a time
    const sales = (round = 0) => fetchSales(token, addDays(today, -6), today).then((s) => {
      if (!alive) return;
      setWeek(s);
      setSalesErr(!!s.error);
      if (s.pending > 0 && !s.error && round < 30) timer = window.setTimeout(() => sales(round + 1), 400);
    }).catch((e) => { failed(e); if (alive) setSalesErr(true); });
    const load = () => {
      setNow(tehachapiNow(new Date()).minutes);
      window.clearTimeout(timer);
      sales();
      fetchReservations(token, today).then((r) => { if (alive) setTables(r); }).catch(failed);
    };
    load();
    const id = window.setInterval(() => { if (document.visibilityState === "visible") load(); }, REFRESH_MS);
    return () => { alive = false; window.clearInterval(id); window.clearTimeout(timer); };
  }, [token, today, onSignedOut]);

  const needs = needsYou(state) as Need[];
  const next = comingUp(state, tables?.list ?? [], now) as Next[];
  const orders = openOrders(state);
  const toMake = orders.filter((o: State["orders"][number]) => o.status === "new").length;
  const sold = state.menu.flatMap((s) => s.items).filter((d) => d.soldOut).length;
  const tonight = state.reservations;
  const days = (week?.days ?? []).map((d) => ({ date: d.date, total: d.store + d.online + d.catering, read: d.read || !week?.clover }));
  const lastNight = days.filter((d) => d.date < today && d.read && d.total > 0).at(-1);
  const best = (week?.dishes ?? []).filter((d) => (d.kind ?? "food") === "food").slice(0, 5).map((d) => ({ name: d.name, qty: d.store + d.online }));
  const job = nextCatering(state) as { request: Request; more: number } | null;
  const paused = state.live.paused;

  const need = (n: Need) => {
    if (n.action === "soup") setOpen("soup");
    else if (n.action) run(n.action);
    else if (n.go) go(...n.go);
  };
  const press = async (q: QuickButton) => {
    if (q.act === "pause") { if (paused || (await askPause())) run({ action: "pause", value: !paused }); }
    else if (q.act) setOpen(q.act);
    else if (q.go) go(...q.go);
  };
  const note = (id: string) => (id === "soldout" && sold ? `${sold} sold out` : id === "soup" ? state.soups?.tonight || "" : id === "specials" && state.live.specials?.length ? `${state.live.specials.length} tonight` : "");

  const needsCard = (
    <Card key="needs" title={needs.length ? `Needs you (${needs.length})` : "Needs you"}>
      {needs.length ? (
        <ul className="m-0 -mt-1 list-none divide-y divide-ink/10 p-0">
          {needs.map((n) => {
            const I = n.tone === "urgent" ? IconAlertTriangle : n.tone === "todo" ? IconBell : IconInfoCircle;
            return (
              <li key={n.id} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 py-3.5 room-sm:flex-nowrap">
                <span aria-hidden="true" className={cn("grid size-11 shrink-0 place-items-center rounded-xl", n.tone === "urgent" ? "bg-tomato text-white" : n.tone === "todo" ? "bg-gold/30 text-gold-ink" : "bg-paper-2 text-ink-soft")}><I size={23} stroke={1.8} /></span>
                <span className="min-w-0 flex-1 basis-[60%]">
                  <span className="block text-[1.08rem] leading-snug font-semibold text-ink">{n.title}</span>
                  <span className="block text-[0.96rem] leading-snug text-ink-soft">{n.detail}</span>
                </span>
                <Btn kind={n.tone === "info" ? "light" : "dark"} disabled={busy && !!n.action} onClick={() => need(n)} className="w-full shrink-0 room-sm:w-auto room-sm:min-w-32">{n.button}<span className="sr-only">: {n.title}</span></Btn>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="m-0 flex items-center gap-3 text-[1.05rem] text-ink"><IconCircleCheck size={30} stroke={1.6} className="shrink-0 text-veg" aria-hidden="true" /> You're all caught up. New things show up here by themselves.</p>
      )}
    </Card>
  );
  const quickCard = home.shows("quick") && home.quick.length > 0 && (
    <Card key="quick" title="Quick buttons">
      <div className="grid grid-cols-2 gap-2.5">
        {home.quick.map((q, i) => {
          const off = q.act === "pause" && paused;
          return <Quick key={q.id} Icon={off ? IconPlayerPlay : q.Icon} warn={off} wide={i === home.quick.length - 1 && home.quick.length % 2 === 1} note={note(q.id)} onClick={() => press(q)}>{off ? "Turn online orders back on" : q.label}</Quick>;
        })}
      </div>
    </Card>
  );
  const comingCard = home.shows("coming") && (
    <Card key="coming" title="Coming up tonight">
      {next.length ? (
        <ol className="m-0 -mt-1 list-none divide-y divide-ink/10 p-0">
          {next.slice(0, 7).map((x) => {
            const I = x.kind === "table" ? IconCalendarUser : x.kind === "delivery" ? IconTruckDelivery : IconReceipt;
            return (
              <li key={x.key} className="flex items-center gap-3 py-3">
                <span className={cn("w-[4.7rem] shrink-0 text-[1rem] font-semibold tabular-nums", x.late ? "text-tomato-ink" : "text-ink")}>{x.time}</span>
                <I size={21} stroke={1.7} className="shrink-0 text-gold-ink" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 font-semibold break-words text-ink">{x.name}</span>
                  <span className="line-clamp-2 text-[0.94rem] break-words text-ink-soft">{x.what}{x.late && <strong className="text-tomato-ink"> · late</strong>}</span>
                </span>
              </li>
            );
          })}
        </ol>
      ) : <p className="m-0 text-ink-soft">{tables ? "No orders or reservations waiting." : "Loading…"}</p>}
      {next.length > 7 && <p className="m-0 mt-2 text-[0.94rem] text-ink-soft">And {next.length - 7} more after that.</p>}
    </Card>
  );
  const weekCard = home.shows("week") && <Week key="week" days={days} today={today} error={salesErr} onlineOnly={!!week && !week.clover} onOpen={() => go("history", "overview")} />;
  const bestCard = home.shows("best") && best.length > 0 && <Best key="best" list={best} onOpen={() => go("menu", "working")} onDish={onDish} />;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 room-lg:gap-6">
      <div>
        <p className="m-0 font-display text-[2rem] leading-tight text-ink room-lg:text-[2.4rem]">{greeting(now)}, {name}</p>
        <p className="m-0 mt-1 text-[1.05rem] text-ink-soft">
          {/^We.re closed today/.test(state.slots.message) ? "We're closed today." : needs.some((n) => n.tone !== "info") ? "Here's what needs you today." : "Everything is running smoothly."}
        </p>
      </div>

      {home.shows("sales") && <TonightHero data={insights.data} failed={insights.failed} state={state} onSales={() => go("history", "overview")} onStory={onStory} />}

      {home.shows("today") && (
        <section aria-label="Today at a glance" className="grid grid-cols-2 gap-3 room-lg:gap-4 room-xl:grid-cols-4">
          <Glance label="Online orders" onClick={() => go("tonight")} Icon={IconPaperBag} value={String(state.orders.filter((o) => o.status !== "cancelled").length)}
            sub={paused ? "Paused for tonight" : toMake ? `${toMake} still to make` : orders.length ? `${orders.length} waiting for pickup` : "Nothing waiting"} warn={paused} />
          <Glance label="Reservations" onClick={() => go("reservations", "book")} Icon={IconCalendarUser} value={String(tonight?.tonight ?? 0)}
            sub={tonight?.tonight ? `${tonight.guests} guests tonight` : "None for tonight"} />
          <Glance label="Next catering" onClick={() => go("catering")} Icon={IconConfetti} value={!job ? "None" : job.request.event_date === today ? "Today" : monthDay(job.request.event_date)}
            sub={job ? `${job.request.name}, ${job.request.guests} guests${job.more ? `, and ${job.more} more after` : ""}` : "Nothing coming up"} />
          <Glance label={lastNight && lastNight.date !== addDays(today, -1) ? `Last ${weekday(lastNight.date)}` : "Last night"} onClick={() => (lastNight ? onStory(lastNight.date) : go("history", "overview"))} Icon={IconMoonStars}
            value={lastNight ? usd(lastNight.total) : week || salesErr ? "—" : "…"} sub={lastNight ? "See how it went" : salesErr && !week ? "Couldn't load just now" : ""} />
        </section>
      )}

      {/* On a phone, what needs doing comes first, then the numbers. On a big screen, two columns */}
      {wide && (quickCard || comingCard) ? (
        <div className="grid grid-cols-[minmax(0,7fr)_minmax(0,5fr)] items-start gap-6">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">{needsCard}{weekCard}{bestCard}</div>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">{quickCard}{comingCard}</div>
        </div>
      ) : <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-5 room-lg:gap-6", wide && "grid-cols-2")}>{needsCard}{quickCard}{comingCard}{weekCard}{bestCard}</div>}

      <button type="button" onClick={() => setPart("setup")} className="mx-auto inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl px-4 text-[1rem] font-semibold text-gold-ink hover:text-ink focus-visible:outline-3 focus-visible:outline-gold-ink">
        <IconAdjustments size={21} stroke={1.8} aria-hidden="true" /> Choose what's on Home
      </button>

      {open === "soup" && <Dialog title="Tonight's soup" onClose={close}><SoupTonight state={state} run={run} busy={busy} /></Dialog>}
      {open === "soldout" && <Dialog title="Sold out tonight" onClose={close}><SoldOutTonight state={state} run={run} busy={busy} /></Dialog>}
      {part === "setup" && <HomeSetup saved={home.saved} save={home.save} onClose={closeSetup} />}
    </div>
  );
}

/** A big number that opens its tab */
function Glance({ label, value, sub, onClick, warn, Icon }: { label: string; value: string; sub: string; onClick: () => void; warn?: boolean; Icon: Icon }) {
  return (
    <button type="button" onClick={onClick} className={cn(
      "flex min-h-36 cursor-pointer flex-col rounded-2xl border p-4 text-left shadow-[var(--k-shadow)] transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-gold-ink room-lg:p-5",
      "border-ink/10 bg-white text-ink hover:border-ink/40"
    )}>
      <span className={cn("flex w-full items-center justify-between gap-2 text-[1rem] leading-tight font-semibold text-ink-soft")}>
        {label} <Icon size={22} stroke={1.6} className="shrink-0 text-gold-ink tight-sm:hidden" aria-hidden="true" />
      </span>
      <span className={cn("mt-auto pt-3 leading-none font-semibold tabular-nums", value.length > 5 ? "text-[min(1.9rem,7vw)] room-sm:text-[2.3rem]" : "text-[min(2.5rem,8.8vw)] room-sm:text-[2.5rem]")}>{value}</span>
      <span className={cn("mt-2 text-[0.94rem] leading-snug", warn ? "font-semibold text-tomato-ink" : "text-ink-soft")}>{sub}</span>
    </button>
  );
}

function Quick({ Icon, children, note, onClick, wide, warn }: { Icon: Icon; children: ReactNode; note?: string; onClick: () => void; wide?: boolean; warn?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={cn(
      "flex min-h-24 cursor-pointer flex-col items-start justify-between gap-2 rounded-xl border border-ink/12 bg-paper p-[min(0.875rem,3.6vw)] text-left text-[min(1.02rem,5vw)] leading-tight font-semibold text-ink transition-colors hover:border-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-gold-ink",
      wide && "col-span-2 min-h-15 flex-row items-center justify-start gap-3", warn && "border-tomato bg-tomato text-white hover:border-ink"
    )}>
      <Icon size={27} stroke={1.6} className={cn("shrink-0", warn ? "text-white" : "text-gold-ink")} aria-hidden="true" />
      <span className="min-w-0 max-w-full">{children}{note && <span className="mt-0.5 line-clamp-2 text-[0.9rem] font-normal text-ink-soft">{note}</span>}</span>
    </button>
  );
}

const Open = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="-mt-2 inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-lg px-1 font-semibold text-gold-ink hover:text-ink">{children} <IconChevronRight size={18} aria-hidden="true" /></button>
);

/** The last seven days, each bar with its amount on it: nothing to hover or tap to read it */
function Week({ days, today, error, onlineOnly, onOpen }: { days: { date: string; total: number; read: boolean }[]; today: string; error: boolean; onlineOnly: boolean; onOpen: () => void }) {
  const max = Math.max(...days.map((d) => d.total), 1);
  const total = days.reduce((n, d) => n + d.total, 0);
  const short = (n: number) => (n >= 1000 ? `$${(n / 1000).toFixed(1)}K` : usd(n));
  return (
    <Card title="Sales, last 7 days" action={<Open onClick={onOpen}>All sales</Open>}>
      {!days.length ? <p className="m-0 text-ink-soft">{error ? "Couldn't load sales just now. It tries again in a minute." : "Adding up sales…"}</p> : (
        <>
          <p className="m-0 mb-4 text-[1.05rem] text-ink-soft"><strong className="text-[1.7rem] font-semibold text-ink tabular-nums">{usd(total)}</strong> {onlineOnly ? "from online orders" : "in store and online"}</p>
          <ol className="m-0 flex h-52 list-none items-stretch gap-1.5 p-0 room-sm:gap-3">
            {days.map((d) => (
              <li key={d.date} className="flex min-w-0 flex-1 flex-col items-center">
                <span className="sr-only">{weekday(d.date)}: {d.read ? usd(d.total) : "still loading"}</span>
                <span aria-hidden="true" className="flex w-full flex-1 flex-col items-center justify-end">
                  <span className={cn("mb-1 text-[min(0.86rem,3.3vw)] font-semibold whitespace-nowrap tabular-nums", d.total ? "text-ink" : "text-ink-soft")}>{!d.read ? "…" : d.total ? short(d.total) : "–"}</span>
                  <span className={cn("w-full max-w-16 rounded-t-[4px]", d.date === today ? "bg-gold" : "bg-ink")} style={{ height: d.total ? `${Math.max(3, (d.total / max) * 82)}%` : 2, opacity: d.total ? 1 : 0.2 }} />
                </span>
                <span aria-hidden="true" className={cn("mt-2 text-[min(0.92rem,3.4vw)]", d.date === today ? "font-semibold text-ink" : "text-ink-soft")}>{d.date === today ? "Today" : weekday(d.date, "short")}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </Card>
  );
}

/** The dishes that sold most in the last seven days; each opens its own page */
function Best({ list, onOpen, onDish }: { list: { name: string; qty: number }[]; onOpen: () => void; onDish: (name: string) => void }) {
  return (
    <Card title="Best sellers, last 7 days" action={<Open onClick={onOpen}>All dishes</Open>}>
      <ol className="@container m-0 -mx-2 grid grid-cols-[minmax(0,1fr)] list-none gap-0.5 p-0">
        {list.map((d) => (
          <li key={d.name}>
            <button type="button" onClick={() => onDish(d.name)} className="grid min-h-13 w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-xl px-2 py-1.5 text-left @min-[17rem]:grid-cols-[minmax(0,1fr)_minmax(4rem,38%)_2.6rem] hover:bg-paper focus-visible:outline-3 focus-visible:outline-gold-ink">
              <span className="text-[1.05rem] leading-tight font-semibold text-ink">{d.name}</span>
              <span aria-hidden="true" className="order-last col-span-2 h-3 @min-[17rem]:order-none @min-[17rem]:col-span-1 @min-[17rem]:h-4"><span className="k-grow block h-full rounded-r-[4px] bg-ink" style={{ width: `${(d.qty / list[0].qty) * 100}%` }} /></span>
              <span className="text-right text-[1.05rem] font-semibold text-ink tabular-nums">{d.qty}<span className="sr-only"> sold</span></span>
            </button>
          </li>
        ))}
      </ol>
    </Card>
  );
}
