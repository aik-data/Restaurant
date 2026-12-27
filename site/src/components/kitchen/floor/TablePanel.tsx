/*
 * One table, opened from the map: seat guests or hold it for a reservation, pick what the kitchen
 * makes now and print it, move it or push it together with the next one. Taking payment stays on the
 * Flex: the table says Paid by itself, until someone taps "Table is free" or it's been a while.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconAlertTriangle, IconCheck, IconClipboardList, IconCornerDownLeft, IconLink, IconLinkOff, IconPlus, IconPrinter, IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { howLong, joinable, STATES, tableName, tablesKey, toPrint } from "@/lib/floor.js";
import { cash } from "@/lib/format";
import type { Check, CheckLine, FloorScreen, Ticket } from "../api";
import { ask } from "../confirm";
import { Btn, fieldClass } from "../ui";
import { atTime } from "./Now";
import { LOOK } from "./look";
import { useDraft } from "./draft";
import { draftId } from "./OrderPad";
import type { Full } from "./Room";
import type { Act } from "./useFloor";

export type Placing = { kind: "move"; from: string } | { kind: "assign"; order: string } | { kind: "join"; from: string };
type Common = { s: FloorScreen; act: Act; busy: boolean; now: number; onClose: () => void; place: (p: Placing) => void; owner: boolean };

const title = "m-0 mb-2 font-sans text-[1.05rem] font-semibold text-ink", small = "m-0 font-sans text-[1rem] leading-snug font-bold text-gold-ink";
const chip = "min-h-12 min-w-12 cursor-pointer rounded-xl border border-ink/20 bg-white px-3 text-[1.12rem] font-semibold text-ink tabular-nums hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink disabled:cursor-wait disabled:opacity-60";
const top = "min-h-11 px-3.5 text-[1.05rem] whitespace-nowrap", foot = "flex flex-wrap gap-2.5 border-t border-ink/10 p-3", main = "min-h-14 flex-[20_1_11rem] px-3 whitespace-nowrap text-[1.25rem] font-bold", aside = "min-h-14 flex-auto px-4 whitespace-nowrap text-[1.08rem]";

/** The panel's frame, with as much of it as can be left for the order: which table, how it's doing and since when, what else can be done with it, and the way out, all in one row where there's room */
function Shell({ head, words, tone, about, actions, onClose, children, foot }: { head: string; words: ReactNode; tone: { pill: string; ink: string }; about?: ReactNode; actions?: ReactNode; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  return (
    <>
      <header className="@container px-4 pt-3 pb-2"><div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <div className="flex min-w-0 flex-[1_1_9rem] flex-wrap items-center gap-x-3 gap-y-0.5">
          <h2 tabIndex={-1} data-focus="" className="m-0 min-w-0 font-sans text-[1.5rem] leading-tight font-bold tracking-tight text-ink outline-none">{head}</h2>
          <span className="rounded-full px-3 py-0.5 text-[1rem] leading-snug font-semibold" style={{ background: tone.pill, color: tone.ink }}>{words}</span>
          {about && <p className="m-0 text-[1.02rem] leading-snug text-ink-soft tabular-nums">{about}</p>}
        </div>
        {actions && <div className="order-3 flex w-full gap-2 *:flex-1 @min-[31rem]:order-none @min-[31rem]:w-auto @min-[31rem]:*:flex-none">{actions}</div>}
        <button type="button" onClick={onClose} aria-label={`Close ${head}`} className="ml-auto grid size-11 shrink-0 cursor-pointer place-items-center self-start rounded-xl text-ink-soft hover:bg-paper-2 focus-visible:outline-3 focus-visible:outline-gold-ink"><IconX size={24} aria-hidden="true" /></button>
      </div></header>
      <div tabIndex={0} role="group" aria-label={`${head}, all of it`} className="focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-gold-ink grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-3.5 overflow-y-auto overscroll-contain px-4 pt-1 pb-4">{children}</div>
      {foot}
    </>
  );
}

/** order: opens the order pad; just: the ticket an order just sent has printed, to show it coming out */
export default function TablePanel({ t, order, just, ...c }: Common & { t: Full; order: () => void; just: Ticket | null }) {
  const { s, act, busy, place } = c;
  const name = tableName(t.tables), { state } = t, look = LOOK[state];
  const open = t.checks.filter((x) => !x.paid), check = [...open].sort((a, b) => Number(toPrint(b) > 0) - Number(toPrint(a) > 0) || a.at.localeCompare(b.at))[0];
  const seated = t.seat?.kind === "seated" ? t.seat : null, held = t.seat?.kind === "held" ? t.seat : null;
  const empty = !seated && !t.checks.length;
  const next = joinable(s.floor, t.tables) as string[];
  const bookings = s.bookings.filter((b) => !b.spot);
  const lit = { pill: state === "free" ? "#ECE5D9" : look.pill, ink: state === "free" ? "#1C1612" : look.ink };
  const words = STATES[state].word;
  const print = usePrint({ s, act, check, just }), { draft } = useDraft(draftId(t)), started = draft?.lines.reduce((n, l) => n + l.qty, 0) ?? 0;
  if (print.slip) return <Shell head={name} words="Sent" tone={LOOK.sent} onClose={c.onClose}><Slip t={print.slip} practice={s.settings.practice} /></Shell>;
  if (t.paid && state === "paid") return (
    <Shell head={name} words={words} tone={lit} onClose={c.onClose}>
      <p className="m-0 text-[1.12rem] leading-snug text-ink">They paid at {atTime(t.paid.at)}. The table is free again by itself at {atTime(t.paid.free)}, or as soon as you say so.</p>
      <Btn kind="gold" className="min-h-16 w-full text-[1.3rem] font-bold" disabled={busy} onClick={async () => { if (await act({ action: "clear", table: t.key })) c.onClose(); }}><IconCheck size={26} stroke={2.4} aria-hidden="true" /> Table is free</Btn>
      <Party most={t.seats} title="Or seat the next guests. How many?" busy={busy} pick={(party) => act({ action: "seat", table: t.key, party })} />
      <div><Btn kind="light" className="px-4" onClick={order}><IconClipboardList size={20} aria-hidden="true" /> They want something else</Btn></div>
    </Shell>
  );
  const guests = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;
  const about = [seated?.name, seated && guests(seated.party), (seated || open.length > 0) && `since ${atTime(seated?.at ?? open[0].at).replace(/ [AP]M$/, "")}`, state === "seated" && howLong(seated!.at, c.now), c.owner && check?.total !== undefined && cash(check.total)].filter(Boolean).join(" · ");
  const finish = `Finish the order (${started})`, printing = print.rows.length > 0;
  return (
    <Shell head={name} words={words} tone={lit} about={about} onClose={c.onClose}
      actions={(seated || open.length > 0) && <>
        {open.length > 0 && (state !== "next" || printing) && <Btn kind={started ? "gold" : "light"} className={top} onClick={order}>{started ? finish : <><IconPlus size={19} stroke={2.2} aria-hidden="true" /> Add<span className="sr-only"> to the order</span></>}</Btn>}
        <Btn kind="light" className={top} disabled={busy} onClick={() => place({ kind: "move", from: t.key })}>Move<span className="sr-only"> to another table</span></Btn>
      </>}
      foot={printing ? print.foot(busy) : state === "next" ? (
        <footer className={foot}>
          <Btn kind="light" className={aside} disabled={busy} onClick={() => act({ action: "done", table: t.key })}>No entrées</Btn>
          <Btn kind="gold" className={main} onClick={order}><IconClipboardList size={26} stroke={1.9} aria-hidden="true" /> {started ? finish : "Take the entrées"}</Btn>
        </footer>
      ) : seated && !open.length && <footer className={foot}><Btn kind="gold" className={main} onClick={order}><IconClipboardList size={26} stroke={1.9} aria-hidden="true" /> {started ? finish : "Take the order"}</Btn></footer>}>
      {held && (
        <section className="rounded-2xl bg-[#E3EFFC] p-4">
          <p className="m-0 mb-3 text-[1.12rem] text-ink"><strong>{held.name}</strong>, {held.party} {held.party === 1 ? "guest" : "guests"}, {held.label.split(" ").at(-1)}</p>
          <div className="flex flex-wrap gap-2"><Btn kind="gold" className="flex-1 whitespace-nowrap" disabled={busy} onClick={() => act({ action: "seat", table: t.key })}>They're here</Btn><Btn kind="light" className="whitespace-nowrap" disabled={busy} onClick={() => act({ action: "clear", table: t.key })}>Stop holding it</Btn></div>
        </section>
      )}
      {check && <Pick key={check.id} check={check} print={print} s={s} more={open.length - 1} tickets={t.tickets.filter((x) => x.order === check.id)} act={act} busy={busy} />}
      {empty && !held && <Party most={t.seats} title="Seat guests. How many?" busy={busy} pick={(party) => act({ action: "seat", table: t.key, party })} />}
      {empty && !held && bookings.length > 0 && (
        <section>
          <h3 className={title}>Or for a reservation tonight</h3>
          <ul className="m-0 grid list-none gap-2 p-0">
            {bookings.slice(0, 6).map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-ink/12 px-3 py-2">
                <span className="min-w-0 flex-[1_1_8rem] text-[1.05rem] leading-snug"><strong>{b.name}</strong><span className="block text-ink-soft">{b.party} at {b.label}{b.notes && `. ${b.notes}`}</span></span>
                <Btn kind="light" className="px-3.5" disabled={busy} onClick={() => act({ action: "hold", table: t.key, reservation: b.id })}>Hold<span className="sr-only"> it for {b.name}</span></Btn>
                <Btn kind="dark" className="px-3.5" disabled={busy} onClick={() => act({ action: "seat", table: t.key, reservation: b.id })}>Seat<span className="sr-only"> {b.name}</span></Btn>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="Change the table" className="flex flex-wrap gap-2 empty:hidden">
        {next.map((id) => <Btn key={id} kind="light" className="px-4" disabled={busy} onClick={() => act({ action: "join", tables: [...t.tables, id] })}><IconLink size={20} aria-hidden="true" /> Push together with {id}</Btn>)}
        {t.tables.length > 1 && !seated && !open.length && <Btn kind="light" className="px-4" disabled={busy} onClick={() => act({ action: "split", table: t.key })}><IconLinkOff size={20} aria-hidden="true" /> Move apart</Btn>}
        {seated && !open.length && <Btn kind="light" className="px-4" disabled={busy} onClick={() => act({ action: "clear", table: t.key })}>They left</Btn>}
      </section>
      {t.tables.length === 1 && next.length > 0 && empty && <p className="m-0 -mt-3 text-[0.98rem] leading-snug text-ink-soft">Two middle tables together seat 6 to 8.</p>}
      {s.settings.practice && (
        <Practice>
          {!open.length && <Btn kind="light" disabled={busy} onClick={() => act({ action: "practice", what: "order", table: tablesKey(t.tables) })}>Save an order</Btn>}
          {check && <><Btn kind="light" disabled={busy} onClick={() => act({ action: "practice", what: "dessert", order: check.id })}>Add dessert</Btn><Btn kind="light" disabled={busy} onClick={() => act({ action: "practice", what: "pay", order: check.id })}>Take payment</Btn></>}
        </Practice>
      )}
    </Shell>
  );
}

/** How many sat down: one tap */
function Party({ most, title: words, busy, pick }: { most: number; title: string; busy: boolean; pick: (n: number) => void }) {
  return (
    <section>
      <h3 className={title}>{words}</h3>
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: Math.max(6, Math.min(12, most)) }, (_, i) => i + 1).map((n) => <button key={n} type="button" disabled={busy} className={chip} onClick={() => pick(n)}><span className="sr-only">Seat </span>{n}</button>)}
      </div>
    </section>
  );
}

/** A to-go check: the same picking and printing, without a table */
export function TogoPanel({ check, tickets, ...c }: Common & { check: Check; tickets: Ticket[] }) {
  const print = usePrint({ s: c.s, act: c.act, check });
  if (print.slip) return <Shell head="To go" words="Sent" tone={LOOK.sent} onClose={c.onClose}><Slip t={print.slip} practice={c.s.settings.practice} /></Shell>;
  return (
    <Shell head="To go" words={toPrint(check) ? "Print" : "Printed"} tone={toPrint(check) ? LOOK.print : LOOK.sent} about={c.owner && check.total !== undefined && cash(check.total)} onClose={c.onClose} foot={print.rows.length > 0 && print.foot(c.busy)}
      actions={<Btn kind="light" className={top} onClick={() => c.place({ kind: "assign", order: check.id })}>Put it on a table</Btn>}>
      <Pick key={check.id} check={check} print={print} s={c.s} more={0} tickets={tickets} act={c.act} busy={c.busy} />
      {c.s.settings.practice && <Practice><Btn kind="light" disabled={c.busy} onClick={() => c.act({ action: "practice", what: "pay", order: check.id })}>Take payment</Btn></Practice>}
    </Shell>
  );
}

export function Practice({ children }: { children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-dashed border-ink/30 bg-paper p-3.5">
      <h3 className="m-0 mb-2 font-sans text-[0.98rem] font-semibold text-ink-soft">Practice: do what the Flex would</h3>
      <div className="flex flex-wrap gap-2 *:min-h-11 *:px-3.5">{children}</div>
    </section>
  );
}

/* ---------- picking what to print ---------- */

/** What the kitchen makes, unless they say otherwise: not the drinks, nor what the register printed itself */
export const isDue = (l: CheckLine, check: Check) => l.left.length > 0 && !["drink", "server", "part"].includes(l.kind) && !check.register;
export const names = (list: { name: string; qty: number }[]) => list.map((i) => `${i.qty} ${i.name}`).join(", ");

type Print = ReturnType<typeof usePrint>;
/** What's ticked: food to start with, drinks only if they ask (every). An allergy on the check comes along */
function usePrint({ s, act, check, just = null }: { s: FloorScreen; act: Act; check?: Check; just?: Ticket | null }) {
  const [flip, setFlip] = useState<Record<string, boolean>>({}); // only what they changed, by line
  const [every, setEvery] = useState(false), [extra, setExtra] = useState(false);
  const [allergy, setAllergy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [slip, setSlip] = useState<Ticket | null>(just);
  const id = check?.id;
  useEffect(() => { if (just) setSlip(just); }, [just]);
  useEffect(() => { setFlip({}); setAllergy(null); setNote(""); setEvery(false); setExtra(false); }, [id]);
  useEffect(() => {
    if (!slip) return;
    const t = window.setTimeout(() => setSlip(null), 3200);
    return () => window.clearTimeout(t);
  }, [slip]);
  const whole = s.settings.way === "whole" && !check?.pad;
  const key = (l: CheckLine) => l.ids[0];
  const on = (l: CheckLine) => l.left.length > 0 && (whole || (flip[key(l)] ?? isDue(l, check!)));
  const lines = (check?.lines ?? []).filter((l) => l.kind !== "part"), left = lines.filter((l) => l.left.length);
  // One row each for what may print; the rest is a line of words. The pad already sorted what's whose
  const due = left.some((l) => isDue(l, check!)), rows = check?.pad ? left.filter((l) => l.kind === "food") : every || (whole && due) ? left : left.filter((l) => isDue(l, check!));
  const picked = rows.filter(on), n = picked.reduce((sum, l) => sum + l.left.length, 0);
  const warn = allergy ?? check?.allergy ?? "";
  const go = async () => {
    const r = await act({ action: "print", order: id, lines: picked.flatMap((l) => l.left), allergy: warn, note });
    if (!r) return;
    setFlip({}); setNote(""); setEvery(false); setExtra(false);
    const mine = r.tickets.filter((t) => t.order === id).at(-1);
    if (mine) setSlip(mine);
  };
  return {
    on, whole, slip, rows, rest: left.filter((l) => !rows.includes(l)), more: () => setEvery(true), allergy: warn, setAllergy, note, setNote, extra,
    toggle: (l: CheckLine) => setFlip((f) => ({ ...f, [key(l)]: !on(l) })),
    foot: (busy: boolean) => (
      <footer className={foot}>
        <Btn kind="light" className={aside} aria-expanded={extra} onClick={() => setExtra(!extra)}>Allergy or note</Btn>
        <Btn kind="gold" className={cn(main, "disabled:cursor-not-allowed disabled:bg-ink/10 disabled:text-ink-soft disabled:opacity-100")} disabled={busy || !n} onClick={go}><IconPrinter size={26} stroke={1.9} aria-hidden="true" /> {n ? (whole ? "Print the check" : `Print ${n} ${picked.some((l) => l.kind === "drink") ? (n === 1 ? "item" : "items") : n === 1 ? "dish" : "dishes"}`) : "Pick what to print"}</Btn>
      </footer>
    ),
  };
}

/** Their check, tight enough to see all of it at once: what's still to print, a row each; what has printed; and what isn't the kitchen's */
function Pick({ check, print, s, more, tickets, act, busy }: { check: Check; print: Print; s: FloorScreen; more: number; tickets: Ticket[]; act: Act; busy: boolean }) {
  const { rows, rest } = print, first = useRef<HTMLInputElement>(null);
  useEffect(() => { if (print.extra) first.current?.focus(); }, [print.extra]);
  const words = (qty: number, name: string, note: string) => <span className="min-w-0 flex-1 text-[1.12rem] leading-snug break-words"><strong className="tabular-nums">{qty}</strong> <span className="font-medium">{name}</span>{note && <span className="ml-2 text-[1rem] text-ink-soft">{note}</span>}</span>;
  return (
    <>
      {more > 0 && <p className="m-0 text-[1rem] text-ink-soft">This table has {more === 1 ? "another check" : `${more} more checks`} too. It comes up next.</p>}
      {(print.allergy || print.extra) && (print.extra ? (
        <div className="grid gap-3 room-sm:grid-cols-2">
          <label className="grid content-start gap-1 text-[1rem] font-semibold text-tomato-ink">Allergy: prints first, on every dish<input ref={first} value={print.allergy} maxLength={80} onChange={(e) => print.setAllergy(e.target.value)} className={cn(fieldClass, "border-tomato font-medium")} placeholder="Shellfish, nuts…" /></label>
          <label className="grid content-start gap-1 text-[1rem] font-semibold text-ink">Note for the kitchen<input value={print.note} maxLength={80} onChange={(e) => print.setNote(e.target.value)} className={fieldClass} placeholder="Bring the salads first" /></label>
        </div>
      ) : <p role="note" className="m-0 flex items-start gap-2 rounded-xl bg-tomato px-3 py-1.5 text-[1.05rem] leading-snug font-semibold text-white"><IconAlertTriangle size={21} stroke={2} className="mt-px shrink-0" aria-hidden="true" /> <span>Allergy: {print.allergy}</span></p>)}
      {rows.length > 0 && (
        <section>
          <h3 className={small}>To print</h3>
          <ul className="m-0 list-none divide-y divide-ink/10 p-0">
            {rows.map((l) => {
              const on = print.on(l), row = "flex min-h-11 w-full items-center gap-3 py-1 text-left";
              return (
                <li key={l.ids[0]}>
                  {print.whole ? <div className={row}>{words(l.left.length, l.name, l.note)}</div> : (
                    <button type="button" role="checkbox" aria-checked={on} onClick={() => print.toggle(l)} className={cn(row, "cursor-pointer rounded-lg bg-transparent focus-visible:outline-3 focus-visible:outline-gold-ink")}>
                      <span aria-hidden="true" className={cn("grid size-7 shrink-0 place-items-center rounded-lg border-2", on ? "border-ink bg-ink text-cream" : "border-ink/35 bg-white")}>{on && <IconCheck size={19} stroke={3} />}</span>
                      {words(l.left.length, l.name, l.note)}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {/* All of it out: how each dish was ordered. While there's more to print, only what they were */}
      {[...tickets].reverse().map((t) => (
        <section key={t.id} aria-label={`Printed at ${atTime(t.at)}`}>
          <div className="flex items-center justify-between gap-3">
            <h3 className={small}>Printed at {atTime(t.at).replace(/ [AP]M$/, "")}{t.who && ` by ${t.who}`}</h3>
            <button type="button" disabled={busy} onClick={() => printAgain(t, act)} className="-my-1.5 min-h-11 shrink-0 cursor-pointer rounded-lg bg-transparent px-1 text-[1rem] font-semibold text-gold-ink underline underline-offset-4 hover:text-ink focus-visible:outline-3 focus-visible:outline-gold-ink disabled:cursor-wait disabled:opacity-60">Print again</button>
          </div>
          {t.printed === "stuck" && <p role="alert" className="m-0 mb-1 text-[1rem] font-medium text-tomato-ink">It may not have come out of the printer. Check it has paper and is on.</p>}
          {rows.length ? <p className="m-0 text-[1.08rem] leading-snug text-ink">{names(t.items)}</p> : <ul className="m-0 list-none p-0">{t.items.map((i, k) => <li key={k} className="flex py-0.5">{words(i.qty, i.name, i.note)}</li>)}</ul>}
        </section>
      ))}
      {rest.length > 0 && (
        <section>
          <h3 className={small}>{check.register ? "Printed by the register" : "Not for the kitchen"}</h3>
          <p className="m-0 text-[1.08rem] leading-snug text-ink">{rest.map((l) => `${l.left.length} ${l.name}${l.note ? ` (${l.note})` : ""}`).join(", ")}</p>
          {!check.pad && <button type="button" onClick={print.more} className="min-h-11 cursor-pointer rounded-lg bg-transparent p-0 text-[1rem] font-semibold text-gold-ink underline underline-offset-4 hover:text-ink focus-visible:outline-3 focus-visible:outline-gold-ink">{check.register ? "Print some of it here too" : "Print some of these too"}</button>}
        </section>
      )}
      {s.error && <p role="alert" className="m-0 text-[1rem] text-tomato-ink">{s.error}</p>}
    </>
  );
}

export const printAgain = async (t: Ticket, act: Act) => {
  if (await ask({ title: `Print ${t.name}'s ticket again?`, body: "The kitchen gets a second paper marked “again”, so they know it isn't a new order.", yes: "Print it again" })) await act({ action: "reprint", ticket: t.id });
};

/** The ticket coming out of the printer, and its stamp */
function Slip({ t, practice }: { t: Ticket; practice: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  return (
    <div ref={box} tabIndex={-1} role="status" className="outline-none">
      <div aria-hidden="true" className="relative z-1 mx-auto h-9 max-w-[19rem] rounded-xl bg-[linear-gradient(#3A3D40,#17191A)] shadow-[0_8px_14px_-6px_rgb(0_0_0/.7)]"><span className="absolute inset-x-5 bottom-2 h-1.5 rounded-full bg-black" /><span className="k-blink absolute top-2 right-4 size-2.5 rounded-full bg-[#62C985]" /></div>
      <div className="mx-auto -mt-2 max-w-[16.5rem] overflow-hidden px-1 pb-4">
        <div className="k-slip relative bg-[#FFFDF8] px-4 pt-6 pb-5 font-mono text-[0.98rem] text-ink shadow-[0_14px_26px_-12px_rgb(0_0_0/.45)] ring-1 ring-ink/10">
          <p className="m-0 text-center text-[1.4rem] leading-tight font-bold">{t.name.toUpperCase()}</p>
          {t.added && <p className="m-0 text-center font-bold">ADDED ON</p>}
          {t.allergy && <p className="m-0 mt-2 bg-ink px-2 py-1 text-center font-bold text-white">ALLERGY: {t.allergy}</p>}
          <ul className="m-0 mt-3 list-none border-t border-dashed border-ink/50 p-0 pt-2">{t.items.map((i, k) => <li key={k} className="py-0.5 leading-snug">{i.qty} {i.name}{i.note && <span className="block pl-4 text-[0.9rem]">{i.note}</span>}</li>)}</ul>
          {t.note && <p className="m-0 mt-2 border-t border-dashed border-ink/50 pt-2">{t.note}</p>}
          <p className="k-stamp m-0 mx-auto mt-4 flex w-fit -rotate-9 items-center gap-1.5 rounded-lg border-3 border-[#2F7A47] px-3 py-1 font-sans text-[1.05rem] font-bold text-[#2F7A47]"><IconCornerDownLeft size={20} aria-hidden="true" /> Sent to the kitchen</p>
        </div>
      </div>
      {practice && <p className="m-0 text-center text-[0.98rem] text-ink-soft">Practice only. Nothing printed.</p>}
    </div>
  );
}
