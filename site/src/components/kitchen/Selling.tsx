/*
 * Menu, What's selling: every dish that sold, in store (Clover) and online together, for the dates
 * and nights chosen, next to the stretch before (/kitchen/sales). Three ways to see it: at a glance
 * (the favorites, what's catching on, what's slipping, what hardly anyone orders), as a map of the
 * menu (MenuMap.tsx), or every dish as a list. A dish opens its own page (DishPage.tsx).
 * The dates carry over from Sales when it's opened from there. The math is lib/insights.js menuCoach.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { IconAdjustments, IconArrowDownRight, IconArrowUpRight, IconChartTreemap, IconChevronRight, IconLayoutGrid, IconList, IconLoader2, IconMoon, IconTrendingDown, IconTrendingUp, IconTrophy } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { menuCoach } from "@/lib/insights.js";
import { fetchSales, SignedOut, type DishKind, type Sales } from "./api";
import { Key, ONLINE, plural, rangeText, STORE, usd } from "./chart";
import { DateRange, useDates, type Picked, type Stretch } from "./DateRange";
import { SampleNote } from "./insight-ui";
import MenuMap, { type MapDish } from "./MenuMap";
import { Btn, Card, Choice, useWide } from "./ui";

type Dish = MapDish & { id: string | null; kind: DishKind; beforeAmount: number };
type Unsold = { name: string; section: string; before: number; site: boolean };
type Coach = {
  list: Dish[]; unsold: Unsold[]; qty: number; before: number; amount: number; beforeAmount: number; online: number; sold: number; offered: number;
  stars: Dish[]; rising: Dish[]; falling: Dish[]; quiet: Dish[];
};
type Kind = "food" | "drink" | "all";
type View = "glance" | "map" | "list";
type Sort = "qty" | "amount" | "up" | "down" | "name";

const DATES: readonly Stretch[] = ["28", "7", "today", "month", "year"];
const KINDS: { value: Kind; label: string }[] = [{ value: "food", label: "Food" }, { value: "drink", label: "Drinks" }, { value: "all", label: "Everything" }];
const NIGHTS = [1, 2, 3, 4, 5, 6, 0].map((day) => ({ day, name: ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"][day] }));
const VIEWS = [{ value: "glance", label: "At a glance", Icon: IconLayoutGrid }, { value: "map", label: "Menu map", Icon: IconChartTreemap }, { value: "list", label: "Every dish", Icon: IconList }] as const;
const SORTS: { value: Sort; label: string }[] = [{ value: "qty", label: "Most ordered" }, { value: "amount", label: "Most money" }, { value: "up", label: "Went up the most" }, { value: "down", label: "Went down the most" }, { value: "name", label: "A to Z" }];
const TOP = 12;

/** The dates last looked at here, or handed over by Sales */
let looking: Picked = "28";
export const lookAt = (p: Picked) => { looking = typeof p === "string" && !DATES.includes(p) ? "28" : p; };

const kept = <T extends string>(key: string, among: readonly T[], first: T): T => { try { const v = localStorage.getItem(key) as T; return among.includes(v) ? v : first; } catch { return first; } };
const keep = (key: string, v: string) => { try { localStorage.setItem(key, v); } catch { /* remembered for this visit only */ } };

export default function Selling({ token, today, onDish, onSignedOut }: { token: string; today: string; onDish: (name: string) => void; onSignedOut: (why: string) => void }) {
  const [picked, setPicked] = useState<Picked>(looking);
  const [night, setNight] = useState<number | null>(null);
  const [kind, setKind] = useState<Kind>(() => kept("pf-sales-show", ["food", "drink", "all"], "food"));
  const [section, setSection] = useState("");
  const [view, setView] = useState<View>(() => kept("pf-selling", ["glance", "map", "list"], "glance"));
  const [sort, setSort] = useState<Sort>("qty");
  const [by, setBy] = useState<"qty" | "amount">("qty");
  const [changing, setChanging] = useState(false); // a phone: the choices are open
  const wide = useWide(768);
  const { from, to } = useDates(picked, today);
  const [data, setData] = useState<{ sales: Sales; night: number | null } | null>(null);
  const [failed, setFailed] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => { looking = picked; }, [picked]);
  useEffect(() => {
    let alive = true, timer = 0;
    setLoading(true);
    setFailed("");
    // Clover's days come in a few at a time: ask again until they're all read
    const load = (round = 0) => fetchSales(token, from, to, false, night).then((sales) => {
      if (!alive) return;
      setData({ sales, night });
      if (sales.pending > 0 && !sales.error && round < 200) timer = window.setTimeout(() => load(round + 1), 250);
      else setLoading(false);
    }).catch((e) => { if (!alive) return; setLoading(false); if (e instanceof SignedOut) onSignedOut(e.message); else setFailed("Couldn't load what sold just now. Try Refresh in a minute."); });
    load();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [token, from, to, night, onSignedOut]);

  const sales = data?.sales;
  const coach = useMemo(() => (sales ? menuCoach(sales, { kind, section }) as Coach : null), [sales, kind, section]);
  const sections = useMemo(() => [...new Set([...(sales?.dishes ?? []), ...(sales?.unsold ?? [])].filter((d) => kind === "all" || (d.kind ?? "food") === kind).map((d) => d.section || "").filter(Boolean))].sort(), [sales, kind]);
  const nightName = NIGHTS.find((n) => n.day === night)?.name;
  const [one, many] = kind === "drink" ? ["drink", "drinks"] : kind === "food" ? ["dish", "dishes"] : ["item", "items"];
  const vs = !sales ? "" : picked === "28" ? "the four weeks before" : rangeText(sales.compare.from, sales.compare.to, sales.today);

  const select = "h-12 min-w-0 cursor-pointer rounded-xl border border-ink/20 bg-white px-3 text-[max(16px,1rem)] font-medium text-ink focus-visible:outline-3 focus-visible:outline-gold-ink tight-md:w-full";
  const choices = (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <DateRange id="w" today={today} options={DATES} value={picked} onChange={setPicked} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="tight-md:w-full"><Choice label="Show" options={KINDS} value={kind} onChange={(k) => { setKind(k); setSection(""); keep("pf-sales-show", k); }} /></div>
        {sections.length > 1 && (
          <select aria-label="Section" value={section} onChange={(e) => setSection(e.target.value)} className={select}>
            <option value="">Every section</option>
            {sections.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        )}
        <select aria-label="Which nights" value={night ?? ""} onChange={(e) => setNight(e.target.value === "" ? null : Number(e.target.value))} className={select}>
          <option value="">Every night</option>
          {NIGHTS.map((n) => <option key={n.day} value={n.day}>{n.name} only</option>)}
        </select>
      </div>
    </div>
  );
  const sizes = <Choice label="Size of each tile" options={[{ value: "qty", label: "How many" }, { value: "amount", label: "Money" }]} value={by} onChange={setBy} />;
  const what = [rangeText(from, to, today), KINDS.find((k) => k.value === kind)!.label, section, nightName && `${nightName} only`].filter(Boolean).join(" · ");

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {wide ? choices : (
        <section aria-label="What's counted" className="rounded-2xl border border-ink/10 bg-white p-3.5 shadow-[var(--k-shadow)]">
          <button type="button" onClick={() => setChanging(!changing)} aria-expanded={changing} className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-xl text-left focus-visible:outline-3 focus-visible:outline-gold-ink">
            <IconAdjustments size={24} stroke={1.7} className="shrink-0 text-gold-ink" aria-hidden="true" />
            <span className="min-w-0 flex-1 text-[1rem] leading-snug font-semibold text-ink">{what}</span>
            <span className="shrink-0 text-[1rem] font-semibold text-gold-ink underline underline-offset-3">{changing ? "Done" : "Change"}</span>
          </button>
          {changing && <div className="mt-3">{choices}</div>}
        </section>
      )}
      {failed && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.96rem] text-tomato-ink">{failed}</p>}
      {!sales || !coach ? (!failed && <p className="m-0 flex items-center gap-2 px-1 text-ink-soft"><IconLoader2 className="animate-spin" size={20} aria-hidden="true" /> Counting every dish…</p>) : (
        <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4 transition-opacity", (sales.from !== from || sales.to !== to || data?.night !== night) && "opacity-50")} aria-busy={loading}>
          {sales.sample && <SampleNote />}
          {!sales.clover && <p className="m-0 px-1 text-[0.96rem] text-ink-soft">Online orders only: what sells in store shows once the Clover keys are saved (Settings, Check the Clover connection).</p>}
          {sales.error ? <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.96rem] text-tomato-ink">{sales.error}</p>
            : (sales.pending > 0 || sales.unread > 0) && <p role="status" className="m-0 flex items-center gap-2 rounded-lg bg-white px-3.5 py-2.5 text-[0.96rem] text-ink-soft">{loading && <IconLoader2 className="animate-spin" size={18} aria-hidden="true" />} Reading in-store sales from Clover: {plural(Math.max(sales.pending, sales.unread), "day")} to go. The numbers fill in as they arrive.</p>}
          {!coach.qty ? <>
            <Card title="What's selling"><p className="m-0 text-ink-soft">No {section ? `${many} from ${section}` : many} sold {nightName ? `on ${nightName} ` : ""}in these dates.</p></Card>
            <NotOrdered list={coach.unsold} vs={vs} onDish={onDish} />
          </> : <>
            <section aria-label="Totals" className="grid grid-cols-2 gap-3 room-xl:grid-cols-4">
              <Total label={kind === "food" ? "Dishes sold" : kind === "drink" ? "Drinks sold" : "Sold"} big={coach.qty.toLocaleString("en-US")}><Versus now={coach.qty} before={coach.before} vs={vs} /></Total>
              <Total label="Money from them" big={usd(coach.amount)}><Versus now={coach.amount} before={coach.beforeAmount} vs={vs} /></Total>
              <Total label="Ordered online" big={`${Math.round((coach.online / coach.qty) * 100)}%`}>{coach.online.toLocaleString("en-US")} of them</Total>
              {coach.offered > 0 && <Total label="On the menu, and sold" big={`${coach.sold} of ${coach.offered}`}>{coach.offered > coach.sold ? `${coach.offered - coach.sold} nobody ordered` : "Every one sold"}</Total>}
            </section>

            <div role="radiogroup" aria-label="How to see it" className="grid grid-cols-3 gap-1 rounded-2xl bg-paper-2 p-1.5 room-sm:w-fit">
              {VIEWS.map((v) => (
                <button key={v.value} type="button" role="radio" aria-checked={view === v.value} onClick={() => { setView(v.value); keep("pf-selling", v.value); }}
                  className={cn("inline-flex min-h-13 cursor-pointer items-center justify-center gap-2 rounded-xl px-2 text-[1rem] leading-tight font-semibold text-ink-soft transition-colors hover:text-ink focus-visible:outline-3 focus-visible:outline-gold-ink tight-sm:flex-col tight-sm:gap-1 tight-sm:py-2 tight-sm:text-[0.92rem] room-sm:px-5", view === v.value && "bg-white text-ink shadow-[0_1px_3px_rgb(28_22_18/.18)]")}>
                  <v.Icon size={22} stroke={1.7} aria-hidden="true" /> {v.label}
                </button>
              ))}
            </div>

            {view === "glance" ? <Glance c={coach} vs={vs} clover={sales.clover} onDish={onDish} />
              : view === "map" ? (
                <Card title="The menu, by what it sold" action={wide && sizes}>
                  {!wide && <div className="mb-4">{sizes}</div>}
                  <MenuMap dishes={coach.list} by={by} onDish={onDish} onRest={() => { setView("list"); keep("pf-selling", "list"); }} />
                </Card>
              ) : <Every c={coach} sort={sort} setSort={setSort} section={section} clover={sales.clover} one={one} many={many} vs={vs} onDish={onDish} />}
            {sales.clover && <p className="m-0 px-1 text-[0.94rem] leading-snug text-ink-soft">In store and online together, next to {vs}. A Clover item counts with its dish once the two are linked (Menu, Clover).</p>}
          </>}
        </div>
      )}
    </div>
  );
}

/* ---------- the totals ---------- */

function Total({ label, big, children }: { label: string; big: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-ink/10 bg-white p-4 shadow-[var(--k-shadow)] room-lg:p-5">
      <p className="m-0 text-[0.98rem] leading-tight font-semibold text-ink-soft">{label}</p>
      <p className="m-0 mt-2 text-[min(2rem,7.6vw)] leading-none font-semibold text-ink tabular-nums">{big}</p>
      <div className="mt-2 text-[0.94rem] leading-snug text-ink-soft">{children}</div>
    </div>
  );
}

/** "↑ 12% from 1,080" */
function Versus({ now, before, vs }: { now: number; before: number; vs: string }) {
  if (!before) return <>None in {vs}</>;
  const pct = Math.round((now / before - 1) * 100), Icon = pct >= 0 ? IconArrowUpRight : IconArrowDownRight;
  if (!pct) return <>The same as {vs}</>;
  return <span className={cn("font-semibold", pct > 0 ? "text-veg" : "text-tomato-ink")}><Icon size={18} stroke={2} className="inline align-[-3px]" aria-hidden="true" />{Math.abs(pct)}% {pct > 0 ? "more" : "less"} <span className="font-normal text-ink-soft">than {vs}</span></span>;
}

/* ---------- at a glance ---------- */

/** A dish's line: its name, a number or two, and what's under them; opens its page */
function Row({ name, side, children, onDish }: { name: string; side: ReactNode; children?: ReactNode; onDish: (name: string) => void }) {
  return (
    <button type="button" onClick={() => onDish(name)} className="group flex min-h-13 w-full cursor-pointer items-center gap-2 rounded-lg py-2.5 text-left hover:bg-paper focus-visible:outline-3 focus-visible:outline-gold-ink">
      <span className="min-w-0 flex-1">
        <span className="flex justify-between gap-3 text-[1.05rem] leading-snug"><span className="font-semibold text-ink">{name}</span><span className="shrink-0 tabular-nums">{side}</span></span>
        {children}
      </span>
      <IconChevronRight size={18} stroke={2} className="shrink-0 text-ink/40 group-hover:text-ink" aria-hidden="true" />
    </button>
  );
}

/** How much of it sold in store and online, as a bar next to the best seller's */
function Split({ d, max }: { d: Dish; max: number }) {
  return (
    <span className="mt-1.5 flex h-2.5 gap-[2px]" role="img" aria-label={`${d.store} in store, ${d.online} online`}>
      {d.store > 0 && <span className={cn("k-grow", !d.online && "rounded-r-[4px]")} style={{ width: `${(d.store / max) * 100}%`, background: STORE }} />}
      {d.online > 0 && <span className="k-grow rounded-r-[4px]" style={{ width: `${(d.online / max) * 100}%`, background: ONLINE }} />}
    </span>
  );
}
const Where = () => <div className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-[0.94rem] text-ink-soft"><Key color={STORE}>In store</Key><Key color={ONLINE}>Online</Key></div>;

function Glance({ c, vs, clover, onDish }: { c: Coach; vs: string; clover: boolean; onDish: (name: string) => void }) {
  const change = (d: Dish) => (d.change == null ? "" : `${d.change > 0 ? "+" : "−"}${Math.round(Math.abs(d.change) * 100)}%`);
  const was = (d: Dish) => <span className="mt-0.5 block text-[0.96rem] leading-snug text-ink-soft">{d.change != null ? `${d.before} before, ${d.qty} now` : d.before ? `${d.before} in ${vs}` : `None in ${vs} either`}</span>;
  const rows = (list: Dish[], side: (d: Dish) => ReactNode) => <ul className="m-0 -my-1 list-none divide-y divide-ink/10 p-0">{list.map((d) => <li key={d.name}><Row name={d.name} side={side(d)} onDish={onDish}>{was(d)}</Row></li>)}</ul>;
  const two = useWide(1024);
  const favorites = (
      <Group title="The favorites" hint="Keep these easy to find on the menu, and never run out." Icon={<IconTrophy size={24} stroke={1.7} />} tone="bg-gold/30 text-gold-ink" empty="">
        {clover && <Where />}
        <ol className="m-0 list-none p-0">
          {c.stars.map((d) => <li key={d.name}><Row name={d.name} side={<span className="text-ink-soft"><strong className="font-semibold text-ink">{d.qty}</strong> · {usd(d.amount)}</span>} onDish={onDish}><Split d={d} max={c.stars[0].qty} /></Row></li>)}
        </ol>
      </Group>
  );
  const rising = (
      <Group title="Catching on" hint="Put one in a promo email, or have servers suggest it." Icon={<IconTrendingUp size={24} stroke={1.8} />} tone="bg-veg/15 text-veg" empty="Nothing has jumped lately. The menu is steady.">
        {c.rising.length > 0 && rows(c.rising, (d) => <strong className="text-veg">{change(d)}</strong>)}
      </Group>
  );
  const falling = (
      <Group title="Slipping" hint="Taste it, check the price, or run it as a special." Icon={<IconTrendingDown size={24} stroke={1.8} />} tone="bg-tomato/12 text-tomato-ink" empty="Nothing is slipping. Nice.">
        {c.falling.length > 0 && rows(c.falling, (d) => <strong className="text-tomato-ink">{change(d)}</strong>)}
      </Group>
  );
  const quiet = (
      <Group title="Hardly ordered" hint="A better description might help. Or make the menu shorter." Icon={<IconMoon size={24} stroke={1.7} />} tone="bg-paper-2 text-ink-soft" empty="Every dish sells. Nothing to trim.">
        {c.quiet.length > 0 && rows(c.quiet, (d) => <span className="text-ink-soft">{d.qty ? `${d.qty} sold` : "None"}</span>)}
      </Group>
  );
  // Two columns that each fill up by themselves on a computer; in order on a phone
  const col = "grid grid-cols-[minmax(0,1fr)] content-start gap-4";
  return two ? <div className="grid grid-cols-2 gap-4"><div className={col}>{favorites}{falling}</div><div className={col}>{rising}{quiet}</div></div>
    : <div className={col}>{favorites}{rising}{falling}{quiet}</div>;
}

function Group({ title, hint, Icon, tone, empty, children }: { title: string; hint: string; Icon: ReactNode; tone: string; empty: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-ink/10 bg-white p-5 shadow-[var(--k-shadow)] room-md:p-6">
      <div className="mb-3 flex items-center gap-3.5"><span aria-hidden="true" className={cn("grid size-12 shrink-0 place-items-center rounded-xl", tone)}>{Icon}</span>
        <div><h2 className="m-0 font-sans text-[1.2rem] leading-tight font-semibold text-ink">{title}</h2>{children && <p className="m-0 mt-0.5 text-[0.96rem] leading-snug text-ink-soft">{hint}</p>}</div></div>
      {children || <p className="m-0 text-ink-soft">{empty}</p>}
    </section>
  );
}

/* ---------- every dish ---------- */

const ORDER: Record<Sort, (a: Dish, b: Dish) => number> = {
  qty: (a, b) => b.qty - a.qty || b.amount - a.amount, amount: (a, b) => b.amount - a.amount,
  up: (a, b) => (b.qty - b.before) - (a.qty - a.before), down: (a, b) => (a.qty - a.before) - (b.qty - b.before),
  name: (a, b) => a.name.localeCompare(b.name),
};

function Every({ c, sort, setSort, section, clover, one, many, vs, onDish }: { c: Coach; sort: Sort; setSort: (s: Sort) => void; section: string; clover: boolean; one: string; many: string; vs: string; onDish: (name: string) => void }) {
  const [all, setAll] = useState(false);
  const list = useMemo(() => [...c.list].sort(ORDER[sort]), [c, sort]);
  const max = Math.max(...list.map((d) => d.qty), 1), shown = all ? list : list.slice(0, TOP);
  return (
    <>
      <Card title={`Every ${one} that sold`} action={
        <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-12 min-w-0 cursor-pointer rounded-xl border border-ink/20 bg-white px-3 text-[max(16px,1rem)] font-medium text-ink focus-visible:outline-3 focus-visible:outline-gold-ink">
          {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>}>
        {clover && <Where />}
        <ol aria-label={`Best selling ${many}`} className="m-0 list-none gap-10 p-0 room-lg:columns-2">
          {shown.map((d, i) => (
            <li key={d.name} className="break-inside-avoid border-t border-ink/10">
              <Row name={d.name} side={<span className="text-ink-soft"><strong className="font-semibold text-ink">{d.qty}</strong> · {usd(d.amount)}</span>} onDish={onDish}>
                <span className="mt-0.5 flex justify-between gap-3 text-[0.94rem] leading-snug text-ink-soft">
                  <span className="min-w-0">{sort !== "name" && <span className="tabular-nums">{i + 1}. </span>}{section ? "" : d.section}</span><Trend now={d.qty} before={d.before} vs={vs} />
                </span>
                <Split d={d} max={max} />
              </Row>
            </li>
          ))}
        </ol>
        {list.length > TOP && <Btn kind="light" className="mt-3 w-full" aria-expanded={all} onClick={() => setAll(!all)}>{all ? `Show the first ${TOP}` : `Show all ${list.length}`}</Btn>}
      </Card>
      <NotOrdered list={c.unsold} vs={vs} onDish={onDish} />
    </>
  );
}

function NotOrdered({ list, vs, onDish }: { list: Unsold[]; vs: string; onDish: (name: string) => void }) {
  if (!list.length) return null;
  return (
    <Card title={`On the menu, not ordered (${list.length})`} hint="Nobody ordered these in these dates, in store or online.">
      <ul aria-label="Not ordered" className="m-0 flex list-none flex-wrap gap-2 p-0">
        {list.map((d) => (
          <li key={d.name}><button type="button" onClick={() => onDish(d.name)} className="min-h-11 cursor-pointer rounded-full bg-paper-2 px-4 text-left text-[0.98rem] text-ink hover:bg-ink/10 focus-visible:outline-3 focus-visible:outline-gold-ink">
            {d.name}{d.before > 0 && <span className="text-ink-soft"> · {d.before} in {vs}</span>}
          </button></li>
        ))}
      </ul>
    </Card>
  );
}

/** How many sold against the stretch before: "↑ from 3", "↓ from 5", "same" */
function Trend({ now, before, vs }: { now: number; before: number; vs: string }) {
  if (now === before) return <span className="shrink-0" title={`${before} in ${vs}`}>same<span className="sr-only"> as {vs}</span></span>;
  const up = now > before, Icon = up ? IconArrowUpRight : IconArrowDownRight;
  return <span className={cn("shrink-0 font-medium", up ? "text-veg" : "text-tomato-ink")} title={`${before} in ${vs}`}><Icon size={16} stroke={2} className="inline align-[-2px]" aria-hidden="true" /><span className="sr-only">{up ? "Up " : "Down "}</span>from {before}<span className="sr-only"> in {vs}</span></span>;
}
