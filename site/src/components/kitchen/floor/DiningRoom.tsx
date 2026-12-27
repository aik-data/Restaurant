/*
 * The dining room over the whole screen (#tonight/floor), for the servers' tablet or a phone: the map
 * of the real tables, and beside it (on a tablet held upright, below it) the larger part of the screen: the
 * table that's tapped, or what needs doing (Now.tsx). On a phone a tap switches between the map and that.
 * What it means and who may do what is in worker/src/tables.js; the rules are in lib/floor.js.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { IconArmchair, IconListCheck, IconPaperBag, IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { joinable, minutesSince, tablesFrom, tableName, toPrint } from "@/lib/floor.js";
import { tehachapiNow, timeLabel } from "@/lib/pickup.js";
import type { Check, FloorScreen, State } from "../api";
import { chime } from "../chime";
import type { Run } from "../KitchenApp";
import { ask } from "../confirm";
import { Btn, useOverlay, useStayOn } from "../ui";
import Now, { todos } from "./Now";
import OrderPad from "./OrderPad";
import { LOOK, type StateName } from "./look";
import Room, { tablesOf, view, type Full } from "./Room";
import TablePanel, { Practice, TogoPanel, type Placing } from "./TablePanel";
import { useFloor, usePad, type Act } from "./useFloor";

const NUDGE_MIN = 3; // an order nobody has printed after this long chimes
const LOOSE_MIN = 120; // a check with no table stops asking after this long

/** Room for the map and the panel at once, whatever the size of the text (not a phone on its side) */
const isTablet = () => window.innerWidth >= 700 && Math.min(screen.width, screen.height) >= 560;
const onSize = (f: () => void) => { window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); };

export default function DiningRoom({ state, run, busy: running, token, say, onSignedOut, onClose }: {
  state: State; run: Run; busy: boolean; token: string; say: (kind: "ok" | "err" | "new" | "note", text: string) => void; onSignedOut: (why: string) => void; onClose: () => void;
}) {
  const tablet = useSyncExternalStore(onSize, isTablet, () => false);
  const { s, error, busy: saving, act, now } = useFloor(token, onSignedOut, say);
  const busy = running || saving, owner = state.role === "owner";
  const [at, setAt] = useState(""); // the table (any one of its numbers) or "check:<id>" that's open
  const [placing, setPlacing] = useState<Placing | null>(null);
  const [side, setSide] = useState<"room" | "now">("room");
  const [pad, setPad] = useState(""); // the table whose order is being taken, on top of its panel
  const card = usePad(token, pad, s?.menu ?? "");
  const box = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setAt(""), []);
  // Escape steps back one thing at a time
  const back = useCallback(() => { if (placing) setPlacing(null); else if (at) close(); else onClose(); }, [placing, at, close, onClose]);
  useOverlay(box, back);
  useStayOn();
  useNews(s, now);

  // What was tapped has the focus, and closing gives it back to the table on the map
  const tapped = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (at) sheet.current?.querySelector<HTMLElement>("[data-focus]")?.focus({ preventScroll: true });
    else { tapped.current?.focus({ preventScroll: true }); tapped.current = null; }
  }, [at]);
  const show = (to: string) => { if (!at) tapped.current = document.activeElement as HTMLElement; setAt(to); };

  const tables = s ? tablesOf(s) : [];
  const table = at && !at.startsWith("check:") ? tables.find((t) => t.tables.includes(at)) : undefined;
  const togo = at.startsWith("check:") ? s?.checks.find((c) => c.id === at.slice(6) && c.tables[0] === "togo") : undefined;
  const pick = async (key: string) => {
    const first = tablesFrom(key)[0];
    if (!placing) { if (table?.key === key) close(); else show(first); return; }
    const body = placing.kind === "move" ? { action: "move", table: placing.from, to: key } : placing.kind === "assign" ? { action: "assign", order: placing.order, table: key } : { action: "join", tables: [...tablesFrom(placing.from), first] };
    if (await act(body)) { setPlacing(null); setAt(first); }
  };
  const can = placing && ((t: Full) => (placing.kind === "move" ? t.state === "free" || t.state === "paid" : placing.kind === "join" ? joinable(s!.floor, tablesFrom(placing.from)).some((id: string) => t.tables.includes(id)) : true));
  const place = (p: Placing) => { setAt(""); setSide("room"); setPlacing(p); };

  const count = (...names: StateName[]) => tables.filter((t) => names.includes(t.state)).length;
  const list = s ? todos(s, tables, state.orders, now) : [];
  const take = (t: Full) => { if (at !== t.tables[0]) show(t.tables[0]); setPad(t.tables[0]); };
  // Said once in words: what has printed is on the table's panel. The button that was tapped is gone, so the focus goes to the panel's name
  const sent = (name: string) => { say("ok", `${name}: sent to the kitchen`); sheet.current?.querySelector<HTMLElement>("[data-focus]")?.focus({ preventScroll: true }); };
  const common = s && { s, act, busy, now, onClose: close, place, sent, owner };
  const panel = common && (table ? <TablePanel key={table.tables[0]} t={table} {...common} order={() => take(table)} /> : togo ? <TogoPanel key={togo.id} check={togo} tickets={s.tickets.filter((t) => t.order === togo.id)} {...common} /> : null);
  // Paid and gone while it was open, or put on a table: nothing left to show
  useEffect(() => { if (at && s && !panel) setAt(""); });

  const taking = pad && s ? tables.find((t) => t.tables.includes(pad)) : undefined;

  const todo = s && <Now state={state} s={s} now={now} list={list} act={act} run={run} busy={busy} sent={sent} open={show} take={take} />;
  const loose = s && <Loose s={s} now={now} act={act} busy={busy} place={place} open={(id) => show(`check:${id}`)} />;
  const map = s && <Room s={s} tables={tables} selected={table?.key ?? ""} onPick={pick} can={can} className="w-full" />;
  const practice = s?.settings.practice && (
    <Practice>
      <Btn kind="light" disabled={busy} onClick={() => act({ action: "practice", what: "order" })}>An order with no table</Btn>
      <Btn kind="light" disabled={busy} onClick={async () => { if (await ask({ title: "Start the practice evening over?", body: "The pretend guests, orders and tickets go back to how they began. Nothing real is touched.", yes: "Start over" })) { close(); act({ action: "practice", what: "reset" }); } }}>Start the evening over</Btn>
    </Practice>
  );

  // A table with a check has a lot to show: all of the larger side. The rest leave room for what needs doing under them
  const full = !!togo || !!table?.checks.some((c) => !c.paid);
  const waiting = !!s?.checks.some((c) => isLoose(c, now));

  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Dining room" className="fixed inset-0 z-40 flex flex-col bg-[#0D0A08] shadow-[0_-8rem_0_0_#0D0A08] pt-[env(safe-area-inset-top)] text-cream outline-none">
      <header className="flex items-center gap-x-5 gap-y-2 border-b border-cream/12 px-3.5 py-2.5 room-md:px-5">
        <h2 className="m-0 shrink-0 font-display text-[1.55rem] whitespace-nowrap leading-none text-cream italic room-md:text-[1.9rem]">Dining room</h2>
        <p className="m-0 text-[1.15rem] font-semibold whitespace-nowrap tabular-nums tight-sm:hidden room-md:text-[1.35rem]">{timeLabel(tehachapiNow(new Date(now)).minutes)}</p>
        {s && tablet && (
          <ul aria-label="Tonight's tables" className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[1.05rem]">
            {([["print", "to print"], ["next", "entrées next"], ["paid", "paid"], ["free", "free"]] as [StateName, string][]).map(([k, word]) => { const n = count(k); return (n > 0 || k === "print" || k === "free") && <li key={k} className="flex items-center gap-1.5 whitespace-nowrap"><span aria-hidden="true" className="size-3 rounded-full" style={{ background: LOOK[k].glow }} /><strong>{n}</strong> {word}</li>; })}
          </ul>
        )}
        <button type="button" onClick={onClose} className="ml-auto inline-flex min-h-12 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-cream/30 bg-transparent px-4 text-[1.05rem] font-semibold text-cream hover:border-cream focus-visible:outline-3 focus-visible:outline-gold"><IconX size={22} aria-hidden="true" /> Close<span className="sr-only"> the dining room</span></button>
      </header>
      {(error || s?.error) && <p role="alert" className="m-0 bg-tomato px-4 py-2.5 text-[1.02rem] font-medium text-white">{error || s!.error}</p>}
      {placing && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 bg-gold px-4 py-2.5 text-[#1A120B]">
          <p className="m-0 text-[1.12rem] font-semibold">{placing.kind === "move" ? `Tap the free table ${tableName(tablesFrom(placing.from))} is moving to.` : placing.kind === "join" ? "Tap the table to push up to it." : "Tap the table this order is for."}</p>
          <Btn kind="dark" className="min-h-11" onClick={() => setPlacing(null)}>Cancel</Btn>
        </div>
      )}
      {!s ? <p className="m-auto text-[1.15rem] text-cream/80">{error ? "Waiting for the connection…" : "Opening the dining room…"}</p> : tablet ? (
        <div className="grid min-h-0 flex-1 gap-4 p-4 landscape:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] landscape:grid-rows-[minmax(0,1fr)] portrait:grid-cols-[minmax(0,1fr)] portrait:grid-rows-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="flex min-h-0 min-w-0 gap-3 portrait:items-center">
            <div className="@container-size grid min-h-0 min-w-0 flex-1 content-start justify-center portrait:self-stretch">
              <div className="grid gap-3 [--key:0rem] landscape:[--key:3.5rem]" style={{ width: `min(100cqw, calc((100cqh - var(--key)) * ${view.w / view.h}))` }}>{map}<Legend className="portrait:hidden" /></div>
            </div>
            <Legend className="flex-col landscape:hidden" />
          </div>
          <div className="flex min-h-0 min-w-0 flex-col gap-4">
            {panel && <div ref={sheet} role="region" aria-label="The table you tapped" className={cn("flex flex-col overflow-hidden rounded-3xl bg-white text-ink shadow-[0_20px_50px_-20px_#000]", !full ? "max-h-[70%] shrink-0" : waiting ? "min-h-0 flex-[2]" : "min-h-0 flex-1")}>{panel}</div>}
            {(!full || waiting) && <div tabIndex={0} role="group" aria-label="The list" className="focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-gold relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-5 overflow-y-auto overscroll-contain pr-1 pb-4">{loose}{!full && todo}{!panel && practice}</div>}
          </div>
        </div>
      ) : (
        <>
          <div role="radiogroup" aria-label="Show" className="grid grid-cols-2 gap-1.5 p-2.5 pb-0">
            {([["room", "Tables", IconArmchair, 0], ["now", "To do", IconListCheck, list.length]] as const).map(([id, label, I, n]) => (
              <button key={id} type="button" role="radio" aria-checked={side === id} onClick={() => setSide(id)} className={cn("inline-flex min-h-13 cursor-pointer items-center justify-center gap-2 rounded-xl text-[1.1rem] font-semibold focus-visible:outline-3 focus-visible:outline-gold", side === id ? "bg-cream text-ink" : "bg-white/8 text-cream")}><I size={22} stroke={1.8} aria-hidden="true" /> {label}{n > 0 && <span className="grid min-w-7 place-items-center rounded-full bg-gold px-1.5 text-[1rem] leading-7 text-[#1A120B]">{n}</span>}</button>
            ))}
          </div>
          <div tabIndex={0} role="group" aria-label={side === "room" ? "The tables" : "The list"} className="focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-gold flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-2.5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] room-sm:p-4 *:shrink-0">
            {side === "room" ? <>{loose}{map}<Legend />{practice}</> : todo}
          </div>
          {panel && (
            <div className="absolute inset-0 z-10 flex items-end justify-center bg-black/55" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
              <div ref={sheet} role="region" aria-label="The table you tapped" className="flex max-h-[88%] w-full max-w-[44rem] flex-col overflow-hidden rounded-t-3xl bg-white pb-[env(safe-area-inset-bottom)] text-ink shadow-[0_-20px_60px_#000]">{panel}</div>
            </div>
          )}
        </>
      )}
      {taking && s && <OrderPad key={pad} t={taking} s={s} menu={card.menu} menuError={card.error} act={act} busy={busy} onClose={() => setPad("")}
        onSent={(ticket, warn) => { setPad(""); if (warn) say("err", warn); else if (ticket) sent(ticket.name); else say("ok", "It's on their check"); }} />}
    </div>
  );
}

const Legend = ({ className }: { className?: string }) => (
  <ul aria-label="What the colors mean" className={cn("m-0 flex list-none flex-wrap justify-center gap-x-4 gap-y-1 p-0 text-[0.94rem] text-cream/85", className)}>
    {([["held", "Reserved"], ["seated", "Seated"], ["print", "Order to print"], ["next", "Entrées next"], ["sent", "Ordered"], ["paid", "Paid"]] as [StateName, string][]).map(([k, word]) => (
      <li key={k} className="flex items-center gap-1.5 whitespace-nowrap"><span aria-hidden="true" className="size-3 rounded-full" style={{ background: LOOK[k].glow }} />{word}</li>
    ))}
  </ul>
);

const isLoose = (c: Check, now: number) => !c.paid && !c.register && (c.tables[0] === "togo" ? toPrint(c) > 0 : !c.tables.length && minutesSince(c.at, now) < LOOSE_MIN);
/** Orders saved on the Flex without a table's number, and to-go ones waiting to be printed */
function Loose({ s, now, act, busy, place, open }: { s: FloorScreen; now: number; act: Act; busy: boolean; place: (p: Placing) => void; open: (id: string) => void }) {
  const list = s.checks.filter((c) => isLoose(c, now));
  if (!list.length) return null;
  const what = (c: Check) => c.lines.map((l) => `${l.ids.length} ${l.name}`).join(", ");
  const btn: (props: { onClick: () => void; children: ReactNode; gold?: boolean }) => ReactNode = ({ onClick, children, gold }) => <Btn kind={gold ? "gold" : "light"} className="min-h-11 px-4 whitespace-nowrap" disabled={busy} onClick={onClick}>{children}</Btn>;
  return (
    <ul aria-label="Orders with no table" className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-3 p-0">
      {list.map((c) => (
        <li key={c.id} className="rounded-2xl border-3 border-[#FFA64F] bg-white p-3.5 text-ink">
          <h3 className="m-0 flex items-center gap-2 font-sans text-[1.2rem] font-bold">{c.tables.length ? <><IconPaperBag size={22} aria-hidden="true" /> To go</> : "Which table?"}</h3>
          <p className="m-0 mt-1 mb-3 text-[1.02rem] leading-snug text-ink-soft">{c.title && <strong className="text-ink">“{c.title}” </strong>}{what(c)}</p>
          <div className="flex flex-wrap gap-2">
            {c.tables.length ? btn({ gold: true, onClick: () => open(c.id), children: "Print it" }) : <>
              {btn({ gold: true, onClick: () => place({ kind: "assign", order: c.id }), children: "Tap its table" })}
              {btn({ onClick: async () => { if (await act({ action: "assign", order: c.id, table: "togo" })) open(c.id); }, children: "It's to go" })}
              {btn({ onClick: () => act({ action: "assign", order: c.id, table: "hide" }), children: "Not for the kitchen" })}
            </>}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A chime when a ticket didn't come out, or an order has waited to be printed (not what's on hold on purpose) */
function useNews(s: FloorScreen | null, now: number) {
  const known = useRef<Map<number, boolean> | null>(null), waiting = useRef(new Map<string, { since: number; told: boolean }>());
  useEffect(() => {
    if (!s) return;
    const was = known.current;
    known.current = new Map(s.tickets.map((t) => [t.id, t.printed === "stuck"]));
    if (was && s.tickets.some((t) => t.printed === "stuck" && was.get(t.id) === false)) chime();
  }, [s]);
  useEffect(() => {
    if (!s) return;
    const open = new Map(s.checks.filter((c) => toPrint(c) > 0 && !(c.pad && c.lines.some((l) => l.printed))).map((c) => [`${c.id}:${c.lines.flatMap((l) => (l.kind === "food" ? l.left : [])).join()}`, c]));
    for (const k of waiting.current.keys()) if (!open.has(k)) waiting.current.delete(k);
    let ring = false;
    for (const [k, c] of open) {
      const w = waiting.current.get(k) ?? { since: c.lines.some((l) => l.printed) ? now : Date.parse(c.at), told: false };
      waiting.current.set(k, w);
      if (!w.told && now - w.since >= NUDGE_MIN * 60e3) { w.told = true; ring = true; }
    }
    if (ring) { chime(); navigator.vibrate?.([200, 100, 200]); }
  }, [s, now]);
}
