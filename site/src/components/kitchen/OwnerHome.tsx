/*
 * Home, the owners' first screen: tonight's sales against a usual night (TonightHero.tsx), a
 * place to ask anything, what needs them (lib/kitchen-home.js), the few things they do most as
 * big buttons (the soup and sold out open right here), the last week and the week ahead, and
 * who's coming up. Everything leads to its own tab.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  IconAlertTriangle, IconCalendarOff, IconCalendarPlus, IconCalendarUser, IconChevronRight, IconCircleCheck, IconClockHour4, IconGift, IconInfoCircle,
  IconPlayerPause, IconPlayerPlay, IconReceipt, IconSoup, IconStar, IconToolsKitchen2Off, IconTruckDelivery, IconBell, IconMessageQuestion, IconMoonStars, IconPaperBag, type Icon,
} from "@tabler/icons-react";
import { comingUp, greeting, needsYou, openOrders } from "@/lib/kitchen-home.js";
import { addDays, tehachapiNow } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";
import { fetchClock, fetchReservations, fetchSales, SignedOut, type ClockScreen, type ReservationsScreen, type Sales, type State } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, Dialog } from "./ui";
import TonightHero from "./TonightHero";
import WeekAhead from "./WeekAhead";
import { useInsights } from "./useInsights";
import { SoldOutTonight, SoupTonight, askPause } from "./Tonight";

const REFRESH_MS = 60_000;
type Need = { id: string; tone: "urgent" | "todo" | "info"; title: string; detail: string; button: string; go: [string, string?] | null; action?: Record<string, unknown> | "soup" };
type Next = { key: string; kind: "pickup" | "delivery" | "table"; time: string; name: string; what: string; late: boolean };

const usd = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const weekday = (ymd: string, style: "short" | "long" = "long") => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: style, timeZone: "UTC" });

export default function OwnerHome({ state, run, busy, name, token, go, onAsk, onStory, onSignedOut }: {
  state: State; run: Run; busy: boolean; name: string; token: string; go: (tab: string, section?: string, card?: string) => void; onAsk: () => void; onStory: (date: string) => void; onSignedOut: (why?: string) => void;
}) {
  const today = state.today;
  const [week, setWeek] = useState<Sales | null>(null);
  const [salesErr, setSalesErr] = useState(false);
  const [tables, setTables] = useState<ReservationsScreen | null>(null);
  const insights = useInsights(token, onSignedOut);
  const [clock, setClock] = useState<ClockScreen | null>(null);
  const [open, setOpen] = useState<"soup" | "soldout" | null>(null);
  const [now, setNow] = useState(() => tehachapiNow(new Date()).minutes);
  const close = useCallback(() => setOpen(null), []);

  useEffect(() => {
    let alive = true, timer = 0;
    const failed = (e: unknown) => { if (alive && e instanceof SignedOut) onSignedOut(e.message); };
    // The last 8 days: today, the week, and the same day last week. Clover's days come in a few at a time
    const sales = (round = 0) => fetchSales(token, addDays(today, -7), today).then((s) => {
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
      fetchClock(token).then((c) => { if (alive) setClock(c); }).catch(failed);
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
  const paused = state.live.paused;

  const need = (n: Need) => {
    if (n.action === "soup") setOpen("soup");
    else if (n.action) run(n.action);
    else if (n.go) go(...n.go);
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:gap-6">
      <div className="grid items-end gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div>
        <p className="m-0 font-display text-[2rem] leading-tight text-ink lg:text-[2.4rem]">{greeting(now)}, {name}</p>
        <p className="m-0 mt-1 text-[1.05rem] text-ink-soft">
          {/^We.re closed today/.test(state.slots.message) ? "We're closed today." : needs.some((n) => n.tone !== "info") ? "Here's what needs you today." : "Everything is running smoothly."}
        </p>
        </div>
        <button type="button" onClick={onAsk} className="flex min-h-15 w-full cursor-pointer items-center gap-3 rounded-2xl border border-ink/20 bg-white px-4 py-2 text-left shadow-[var(--k-shadow)] hover:border-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-gold-ink">
          <IconMessageQuestion size={27} stroke={1.6} className="shrink-0 text-gold-ink" aria-hidden="true" />
          <span className="text-[1.05rem] leading-tight font-semibold text-ink">Ask a question<span className="mt-0.5 block text-[0.94rem] font-normal text-ink-soft">Like “How did we do last week?”</span></span>
        </button>
      </div>

      <TonightHero data={insights.data} failed={insights.failed} state={state} onSales={() => go("history", "overview")} onStory={onStory} />

      <section aria-label="Today at a glance" className="grid grid-cols-2 gap-3 lg:gap-4 xl:grid-cols-4">
        <Glance label="Online orders" onClick={() => go("tonight")} Icon={IconPaperBag} value={String(state.orders.filter((o) => o.status !== "cancelled").length)}
          sub={paused ? "Paused for tonight" : toMake ? `${toMake} still to make` : orders.length ? `${orders.length} waiting for pickup` : "Nothing waiting"} warn={paused} />
        <Glance label="Reservations" onClick={() => go("reservations", "book")} Icon={IconCalendarUser} value={String(tonight?.tonight ?? 0)}
          sub={tonight?.tonight ? `${tonight.guests} guests tonight` : "None for tonight"} />
        <Glance label="Working now" onClick={() => go("employees")} Icon={IconClockHour4} value={clock ? String(clock.onClock.length) : "…"}
          sub={clock?.onClock.length ? clock.onClock.map((p) => p.name.split(" ")[0]).join(", ") : clock ? "Nobody clocked in" : ""} />
        <Glance label={lastNight && lastNight.date !== addDays(today, -1) ? `Last ${weekday(lastNight.date)}` : "Last night"} onClick={() => (lastNight ? onStory(lastNight.date) : go("history", "overview"))} Icon={IconMoonStars}
          value={lastNight ? usd(lastNight.total) : week || salesErr ? "—" : "…"} sub={lastNight ? "See how it went" : salesErr && !week ? "Couldn't load just now" : ""} />
      </section>

      {/* On a phone, what needs doing comes first, then the numbers. On a computer, two columns */}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <Card title={needs.length ? `Needs you (${needs.length})` : "Needs you"}>
            {needs.length ? (
              <ul className="m-0 -mt-1 list-none divide-y divide-ink/10 p-0">
                {needs.map((n) => {
                  const I = n.tone === "urgent" ? IconAlertTriangle : n.tone === "todo" ? IconBell : IconInfoCircle;
                  return (
                    <li key={n.id} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 py-3.5 sm:flex-nowrap">
                      <span aria-hidden="true" className={cn("grid size-11 shrink-0 place-items-center rounded-xl", n.tone === "urgent" ? "bg-tomato text-white" : n.tone === "todo" ? "bg-gold/30 text-gold-ink" : "bg-paper-2 text-ink-soft")}><I size={23} stroke={1.8} /></span>
                      <span className="min-w-0 flex-1 basis-[60%]">
                        <span className="block text-[1.08rem] leading-snug font-semibold text-ink">{n.title}</span>
                        <span className="block text-[0.96rem] leading-snug text-ink-soft">{n.detail}</span>
                      </span>
                      <Btn kind={n.tone === "info" ? "light" : "dark"} disabled={busy && !!n.action} onClick={() => need(n)} className="w-full shrink-0 sm:w-auto sm:min-w-32">{n.button}<span className="sr-only">: {n.title}</span></Btn>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="m-0 flex items-center gap-3 text-[1.05rem] text-ink"><IconCircleCheck size={30} stroke={1.6} className="shrink-0 text-veg" aria-hidden="true" /> You're all caught up. New things show up here by themselves.</p>
            )}
          </Card>
          <Card title="Quick buttons">
            <div className="grid grid-cols-2 gap-2.5">
              <Quick Icon={IconCalendarPlus} onClick={() => go("reservations", "add")}>Add a reservation</Quick>
              <Quick Icon={IconToolsKitchen2Off} onClick={() => setOpen("soldout")} note={sold ? `${sold} sold out` : undefined}>Sold out of a dish</Quick>
              <Quick Icon={IconSoup} onClick={() => setOpen("soup")} note={state.soups?.tonight || undefined}>Soup of the day</Quick>
              <Quick Icon={IconStar} onClick={() => go("menu", "specials")} note={state.live.specials?.length ? `${state.live.specials.length} tonight` : undefined}>Tonight's specials</Quick>
              <Quick Icon={IconGift} onClick={() => go("gifts", "use")}>Gift cards</Quick>
              <Quick Icon={IconCalendarOff} onClick={() => go("hours", "", "Holidays and special hours")}>Close for a holiday</Quick>
              <Quick Icon={paused ? IconPlayerPlay : IconPlayerPause} wide warn={paused} onClick={async () => { if (paused || (await askPause())) run({ action: "pause", value: !paused }); }}>
                {paused ? "Turn online orders back on" : "Pause online orders"}
              </Quick>
            </div>
          </Card>
          <div className="xl:order-1">
          <Card title="Coming up tonight">
            {next.length ? (
              <ol className="m-0 -mt-1 list-none divide-y divide-ink/10 p-0">
                {next.slice(0, 7).map((x) => {
                  const I = x.kind === "table" ? IconCalendarUser : x.kind === "delivery" ? IconTruckDelivery : IconReceipt;
                  return (
                    <li key={x.key} className="flex items-center gap-3 py-3">
                      <span className={cn("w-[4.7rem] shrink-0 text-[1rem] font-semibold tabular-nums", x.late ? "text-tomato-ink" : "text-ink")}>{x.time}</span>
                      <I size={21} stroke={1.7} className="shrink-0 text-gold-ink" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-ink">{x.name}</span>
                        <span className="block truncate text-[0.94rem] text-ink-soft">{x.what}{x.late && <strong className="text-tomato-ink"> · late</strong>}</span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            ) : <p className="m-0 text-ink-soft">{tables ? "No orders or reservations waiting." : "Loading…"}</p>}
            {next.length > 7 && <p className="m-0 mt-2 text-[0.94rem] text-ink-soft">And {next.length - 7} more after that.</p>}
          </Card>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:gap-6">
          <Week days={days.filter((d) => d.date !== addDays(today, -7))} today={today} error={salesErr} onlineOnly={!!week && !week.clover} onOpen={() => go("history", "overview")} />
          {insights.data && <WeekAhead data={insights.data} week={tables?.week ?? []} state={state} onDay={() => go("reservations", "book")} />}
          </div>
      </div>

      {open === "soup" && <Dialog title="Tonight's soup" onClose={close}><SoupTonight state={state} run={run} busy={busy} /></Dialog>}
      {open === "soldout" && <Dialog title="Sold out tonight" onClose={close}><SoldOutTonight state={state} run={run} busy={busy} /></Dialog>}
    </div>
  );
}

/** A big number that opens its tab */
function Glance({ label, value, sub, onClick, warn, Icon }: { label: string; value: string; sub: string; onClick: () => void; warn?: boolean; Icon: Icon }) {
  return (
    <button type="button" onClick={onClick} className={cn(
      "flex min-h-36 cursor-pointer flex-col rounded-2xl border p-4 text-left shadow-[var(--k-shadow)] transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-gold-ink lg:p-5",
      "border-ink/10 bg-white text-ink hover:border-ink/40"
    )}>
      <span className={cn("flex w-full items-center justify-between gap-2 text-[1rem] leading-tight font-semibold text-ink-soft")}>
        {label} <Icon size={22} stroke={1.6} className="shrink-0 text-gold-ink max-sm:hidden" aria-hidden="true" />
      </span>
      <span className={cn("mt-auto pt-3 leading-none font-semibold tabular-nums", value.length > 6 ? "text-[min(1.9rem,7vw)] sm:text-[2.3rem]" : "text-[min(2.5rem,8.8vw)] sm:text-[2.5rem]")}>{value}</span>
      <span className={cn("mt-2 text-[0.94rem] leading-snug", warn ? "font-semibold text-tomato-ink" : "text-ink-soft")}>{sub}</span>
    </button>
  );
}

function Quick({ Icon, children, note, onClick, wide, warn }: { Icon: Icon; children: ReactNode; note?: string; onClick: () => void; wide?: boolean; warn?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={cn(
      "flex min-h-24 cursor-pointer flex-col items-start justify-between gap-2 rounded-xl border border-ink/12 bg-paper p-3.5 text-left text-[1.02rem] leading-tight font-semibold text-ink transition-colors hover:border-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-gold-ink",
      wide && "col-span-2 min-h-15 flex-row items-center justify-start gap-3", warn && "border-tomato bg-tomato text-white hover:border-ink"
    )}>
      <Icon size={27} stroke={1.6} className={cn("shrink-0", warn ? "text-white" : "text-gold-ink")} aria-hidden="true" />
      <span className="min-w-0 max-w-full">{children}{note && <span className="mt-0.5 block truncate text-[0.9rem] font-normal text-ink-soft">{note}</span>}</span>
    </button>
  );
}

/** The last seven days, each bar with its amount on it: nothing to hover or tap to read it */
function Week({ days, today, error, onlineOnly, onOpen }: { days: { date: string; total: number; read: boolean }[]; today: string; error: boolean; onlineOnly: boolean; onOpen: () => void }) {
  const max = Math.max(...days.map((d) => d.total), 1);
  const total = days.reduce((n, d) => n + d.total, 0);
  const short = (n: number) => (n >= 1000 ? `$${(n / 1000).toFixed(1)}K` : usd(n));
  return (
    <Card title="Sales, last 7 days" action={<button type="button" onClick={onOpen} className="-mt-2 inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-lg px-1 font-semibold text-gold-ink hover:text-ink">All sales <IconChevronRight size={18} aria-hidden="true" /></button>}>
      {!days.length ? <p className="m-0 text-ink-soft">{error ? "Couldn't load sales just now. It tries again in a minute." : "Adding up sales…"}</p> : (
        <>
          <p className="m-0 mb-4 text-[1.05rem] text-ink-soft"><strong className="text-[1.7rem] font-semibold text-ink tabular-nums">{usd(total)}</strong> {onlineOnly ? "from online orders" : "in store and online"}</p>
          <ol className="m-0 flex h-52 list-none items-stretch gap-1.5 p-0 sm:gap-3">
            {days.map((d) => (
              <li key={d.date} className="flex min-w-0 flex-1 flex-col items-center">
                <span className="sr-only">{weekday(d.date)}: {d.read ? usd(d.total) : "still loading"}</span>
                <span aria-hidden="true" className="flex w-full flex-1 flex-col items-center justify-end">
                  <span className={cn("mb-1 text-[min(0.86rem,3.3vw)] font-semibold whitespace-nowrap tabular-nums", d.total ? "text-ink" : "text-ink-soft")}>{!d.read ? "…" : d.total ? short(d.total) : "–"}</span>
                  <span className={cn("w-full max-w-16 rounded-t-lg", d.date === today ? "bg-gold" : "bg-ink")} style={{ height: d.total ? `${Math.max(3, (d.total / max) * 82)}%` : 2, opacity: d.total ? 1 : 0.2 }} />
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
