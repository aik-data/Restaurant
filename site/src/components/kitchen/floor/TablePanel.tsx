/*
 * One table, opened from the map: seat guests or hold it for a reservation, pick what the kitchen
 * makes now and print it, move it or push it together with the next one. Taking payment stays on the
 * Flex: the table says Paid by itself, until someone taps "Table is free" or it's been a while.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconArrowsMove, IconCheck, IconClipboardList, IconCornerDownLeft, IconLink, IconLinkOff, IconPrinter, IconUsers, IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { joinable, STATES, tableName, tablesKey, toPrint } from "@/lib/floor.js";
import { cash } from "@/lib/format";
import type { Check, CheckLine, FloorScreen, Ticket } from "../api";
import { ask } from "../confirm";
import { Btn, fieldClass } from "../ui";
import { atTime } from "./KitchenLine";
import { LOOK } from "./look";
import { useDraft } from "./draft";
import { draftId } from "./OrderPad";
import type { Full } from "./Room";
import type { Act } from "./useFloor";

export type Placing = { kind: "move"; from: string } | { kind: "assign"; order: string } | { kind: "join"; from: string };
type Common = { s: FloorScreen; act: Act; busy: boolean; now: number; onClose: () => void; place: (p: Placing) => void; owner: boolean };

const title = "m-0 mb-2 font-sans text-[1.05rem] font-semibold text-ink";
const chip = "min-h-12 min-w-12 cursor-pointer rounded-xl border border-ink/20 bg-white px-3 text-[1.12rem] font-semibold text-ink tabular-nums hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink disabled:cursor-wait disabled:opacity-60";

/** The panel's frame: which table, how it's doing, and the way out */
function Shell({ head, words, tone, onClose, children, foot }: { head: string; words: ReactNode; tone: { pill: string; ink: string }; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  return (
    <>
      <header className="flex items-center gap-3 border-b border-ink/10 px-4 py-3">
        <h2 tabIndex={-1} data-focus="" className="m-0 min-w-0 font-sans text-[1.55rem] leading-tight font-bold tracking-tight text-ink outline-none">{head}</h2>
        <span className="rounded-full px-3 py-1 text-[0.98rem] leading-tight font-semibold" style={{ background: tone.pill, color: tone.ink }}>{words}</span>
        <button type="button" onClick={onClose} aria-label={`Close ${head}`} className="ml-auto grid size-12 shrink-0 cursor-pointer place-items-center rounded-xl text-ink-soft hover:bg-paper-2 focus-visible:outline-3 focus-visible:outline-gold-ink"><IconX size={24} aria-hidden="true" /></button>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-5 overflow-y-auto overscroll-contain p-4">{children}</div>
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
  const words = state === "print" ? "Waiting to print" : STATES[state].word;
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
  return (
    <Shell head={name} words={words} tone={lit} onClose={c.onClose} foot={check && print.foot(busy)}>
      {seated && <p className="m-0 flex items-center gap-2 text-[1.05rem] text-ink"><IconUsers size={22} stroke={1.8} className="shrink-0 text-gold-ink" aria-hidden="true" /> <span>{seated.name && <strong>{seated.name}, </strong>}{seated.party} {seated.party === 1 ? "guest" : "guests"}, seated at {atTime(seated.at)}</span></p>}
      {held && (
        <section className="rounded-2xl bg-[#E3EFFC] p-4">
          <p className="m-0 mb-3 text-[1.12rem] text-ink"><strong>{held.name}</strong>, {held.party} {held.party === 1 ? "guest" : "guests"}, {held.label.split(" ").at(-1)}</p>
          <div className="flex flex-wrap gap-2"><Btn kind="gold" className="flex-1 whitespace-nowrap" disabled={busy} onClick={() => act({ action: "seat", table: t.key })}>They're here</Btn><Btn kind="light" className="whitespace-nowrap" disabled={busy} onClick={() => act({ action: "clear", table: t.key })}>Stop holding it</Btn></div>
        </section>
      )}
      {(seated || open.length > 0) && (
        <Btn kind={open.length && !started ? "light" : "gold"} className={cn("w-full", open.length && !started ? "min-h-13 text-[1.1rem]" : "min-h-16 text-[1.3rem] font-bold")} onClick={order}>
          <IconClipboardList size={26} stroke={1.9} aria-hidden="true" /> {started ? `Finish the order (${started})` : open.length ? "Add to the order" : "Take the order"}
        </Btn>
      )}
      {check && <Pick key={check.id} check={check} print={print} s={s} owner={c.owner} more={open.length - 1} />}
      {t.tickets.map((x) => <TicketRow key={x.id} t={x} act={act} busy={busy} />)}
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
      <section aria-label="Change the table" className="flex flex-wrap gap-2">
        {next.map((id) => <Btn key={id} kind="light" className="px-4" disabled={busy} onClick={() => act({ action: "join", tables: [...t.tables, id] })}><IconLink size={20} aria-hidden="true" /> Push together with {id}</Btn>)}
        {t.tables.length > 1 && !seated && !open.length && <Btn kind="light" className="px-4" disabled={busy} onClick={() => act({ action: "split", table: t.key })}><IconLinkOff size={20} aria-hidden="true" /> Move apart</Btn>}
        {(seated || open.length > 0) && <Btn kind="light" className="px-4" disabled={busy} onClick={() => place({ kind: "move", from: t.key })}><IconArrowsMove size={20} aria-hidden="true" /> Move to another table</Btn>}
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
    <Shell head="To go" words={toPrint(check) ? "Waiting to print" : "Printed"} tone={toPrint(check) ? LOOK.print : LOOK.sent} onClose={c.onClose} foot={print.foot(c.busy)}>
      <Pick key={check.id} check={check} print={print} s={c.s} owner={c.owner} more={0} />
      {tickets.map((x) => <TicketRow key={x.id} t={x} act={c.act} busy={c.busy} />)}
      <div><Btn kind="light" onClick={() => c.place({ kind: "assign", order: check.id })}>Put it on a table</Btn></div>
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

type Print = ReturnType<typeof usePrint>;
/** What's ticked: food to start with, drinks only if they ask. An allergy on the check comes along */
function usePrint({ s, act, check, just = null }: { s: FloorScreen; act: Act; check?: Check; just?: Ticket | null }) {
  const [flip, setFlip] = useState<Record<string, boolean>>({}); // only what they changed, by line
  const [allergy, setAllergy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [slip, setSlip] = useState<Ticket | null>(just);
  const id = check?.id;
  useEffect(() => { if (just) setSlip(just); }, [just]);
  useEffect(() => { setFlip({}); setAllergy(null); setNote(""); }, [id]);
  useEffect(() => {
    if (!slip) return;
    const t = window.setTimeout(() => setSlip(null), 3200);
    return () => window.clearTimeout(t);
  }, [slip]);
  const whole = s.settings.way === "whole" && !check?.pad;
  const key = (l: CheckLine) => l.ids[0];
  const on = (l: CheckLine) => l.left.length > 0 && (whole || (flip[key(l)] ?? (!["drink", "server"].includes(l.kind) && !check?.register)));
  const lines = (check?.lines ?? []).filter((l) => l.kind !== "part");
  const picked = lines.filter(on), n = picked.reduce((sum, l) => sum + l.left.length, 0);
  // The pad already sorted what's whose: only the kitchen's dishes still ask to be printed
  const left = lines.some((l) => l.left.length && (!check?.pad || l.kind === "food"));
  const warn = allergy ?? check?.allergy ?? "";
  const go = async () => {
    const r = await act({ action: "print", order: id, lines: picked.flatMap((l) => l.left), allergy: warn, note });
    if (!r) return;
    setFlip({}); setNote("");
    const mine = r.tickets.filter((t) => t.order === id).at(-1);
    if (mine) setSlip(mine);
  };
  return {
    on, whole, slip, lines, allergy: warn, setAllergy, note, setNote, left,
    toggle: (l: CheckLine) => setFlip((f) => ({ ...f, [key(l)]: !on(l) })),
    foot: (busy: boolean) => left && (
      <footer className="border-t border-ink/10 p-3.5">
        <button type="button" disabled={busy || !n} onClick={go} className="flex min-h-16 w-full cursor-pointer items-center justify-center gap-3 rounded-2xl bg-gold px-4 text-[1.35rem] font-bold text-[#1A120B] hover:bg-gold-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-not-allowed disabled:bg-ink/10 disabled:text-ink-soft">
          <IconPrinter size={28} stroke={1.9} aria-hidden="true" /> {n ? (whole ? "Print the check" : `Print ${n} ${n === 1 ? "item" : "items"}`) : "Pick what to print"}
        </button>
      </footer>
    ),
  };
}

function Pick({ check, print, s, owner, more }: { check: Check; print: Print; s: FloorScreen; owner: boolean; more: number }) {
  const [extra, setExtra] = useState(false);
  const show = extra || !!print.allergy;
  return (
    <section>
      <div className="mb-1 flex items-baseline justify-between gap-3"><h3 className={cn(title, "mb-0")}>{print.left ? "What should the kitchen make?" : check.pad ? "Their check" : "Everything is printed"}</h3>{owner && check.total !== undefined && <span className="text-[1.02rem] text-ink-soft tabular-nums">{cash(check.total)}</span>}</div>
      {check.register && <p className="m-0 mb-1 text-[1rem] leading-snug text-ink-soft">Rung up on the register, which prints its own ticket. Tick something to print it again here.</p>}
      {more > 0 && <p className="m-0 mb-1 text-[1rem] text-ink-soft">This table has {more === 1 ? "another check" : `${more} more checks`} too. It comes up next.</p>}
      <ul className="m-0 list-none divide-y divide-ink/10 p-0">
        {print.lines.map((l) => {
          const theirs = check.pad && (l.kind === "drink" || l.kind === "server"), gone = !l.left.length || theirs, on = print.on(l), qty = gone ? l.ids.length : l.left.length;
          const body = <span className="min-w-0 flex-1"><span className={cn("block text-[1.14rem] leading-snug", gone ? "text-ink-soft" : "font-medium text-ink")}>{qty > 1 && <strong>{qty} × </strong>}{l.name}</span>{l.note && <span className={cn("block text-[1rem] leading-snug", check.pad ? "text-ink-soft" : "text-tomato-ink")}>{l.note}</span>}</span>;
          return (
            <li key={l.ids[0]}>
              {gone || print.whole ? (
                <div className="flex min-h-12 items-center gap-3 py-2">{theirs && <span className="w-6 shrink-0" />}{gone && !theirs && <IconCheck size={24} stroke={2.4} className="shrink-0 text-[#2F7A47]" aria-hidden="true" />}{body}{gone && !theirs && <span className="shrink-0 text-[0.96rem] font-medium text-[#2F7A47]">Printed</span>}</div>
              ) : (
                <button type="button" role="checkbox" aria-checked={on} onClick={() => print.toggle(l)} className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-lg bg-transparent py-2 text-left focus-visible:outline-3 focus-visible:outline-gold-ink">
                  <span aria-hidden="true" className={cn("grid size-8 shrink-0 place-items-center rounded-lg border-2", on ? "border-ink bg-ink text-cream" : "border-ink/35 bg-white")}>{on && <IconCheck size={22} stroke={3} />}</span>
                  {body}{l.kind === "drink" && <span className="shrink-0 text-[0.96rem] text-ink-soft">Drink</span>}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {print.left && (show ? (
        <div className="mt-3 grid gap-3">
          <label className="grid gap-1 text-[0.98rem] font-semibold text-tomato-ink">Allergy: prints first, on every dish<input value={print.allergy} maxLength={80} onChange={(e) => { setExtra(true); print.setAllergy(e.target.value); }} className={cn(fieldClass, "border-tomato font-medium")} placeholder="Shellfish, nuts…" /></label>
          <label className="grid gap-1 text-[0.98rem] font-semibold text-ink">Note for the kitchen<input value={print.note} maxLength={80} onChange={(e) => print.setNote(e.target.value)} className={fieldClass} placeholder="Bring the salads first" /></label>
        </div>
      ) : <button type="button" onClick={() => setExtra(true)} className="mt-2 inline-flex min-h-11 cursor-pointer items-center gap-2 bg-transparent p-0 text-[1.02rem] font-semibold text-gold-ink hover:text-ink">+ Add an allergy or a note</button>)}
      {s.error && <p role="alert" className="m-0 mt-2 text-[1rem] text-tomato-ink">{s.error}</p>}
    </section>
  );
}

function TicketRow({ t, act, busy }: { t: Ticket; act: Act; busy: boolean }) {
  const again = async () => {
    if (await ask({ title: `Print ${t.name}'s ticket again?`, body: "The kitchen gets a second paper marked “again”, so they know it isn't a new order.", yes: "Print it again" })) act({ action: "reprint", ticket: t.id });
  };
  return (
    <section className="rounded-2xl border border-ink/12 bg-paper p-3.5">
      <p className="m-0 flex flex-wrap items-baseline justify-between gap-x-3 text-[1.05rem] font-semibold text-ink">Sent to the kitchen<span className="text-[0.98rem] font-normal text-ink-soft">{atTime(t.at)}{t.who && ` by ${t.who}`}</span></p>
      <p className="m-0 mt-1 mb-3 text-[1.02rem] leading-snug text-ink-soft">{t.items.map((i) => `${i.qty} ${i.name}`).join(", ")}</p>
      {t.printed === "stuck" && <p role="alert" className="m-0 mb-3 text-[1rem] font-medium text-tomato-ink">It may not have come out of the printer. Check it has paper and is on.</p>}
      <Btn kind="light" className="min-h-11 px-4" disabled={busy} onClick={again}><IconPrinter size={19} aria-hidden="true" /> Print again</Btn>
    </section>
  );
}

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
