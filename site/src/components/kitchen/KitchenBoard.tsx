/*
 * The kitchen board: tonight's online orders over the whole screen, for a tablet on the
 * kitchen wall. The next one due comes first, with the time left in color and in words;
 * how many of each dish are still to make; and one big button per order, with Undo
 * (staff can undo Picked up; only the owners can undo Ready).
 * The screen stays on while it's open (where the tablet allows it).
 */
import { useEffect, useRef, useState } from "react";
import { IconArrowBackUp, IconToolsKitchen2, IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { boardTime, prepList } from "@/lib/kitchen-home.js";
import { optionsText, tehachapiNow, timeLabel, toMinutes } from "@/lib/pickup.js";
import type { Order, State } from "./api";
import type { Run } from "./KitchenApp";
import { AllergyFlag } from "./Tonight";

type Left = { tone: "calm" | "soon" | "late"; text: string };
const TONES = { calm: "bg-[#DCEBDD] text-[#1E4D2C]", soon: "bg-gold text-[#1A120B]", late: "bg-tomato text-white" };

export default function KitchenBoard({ state, run, busy, onClose }: { state: State; run: Run; busy: boolean; onClose: () => void }) {
  const [now, setNow] = useState(() => tehachapiNow(new Date()));
  const [last, setLast] = useState<{ id: number; number: string; name: string; from: Order["status"]; to: Order["status"] } | null>(null);
  const board = useRef<HTMLDivElement>(null);
  useEffect(() => { board.current?.focus(); }, []);
  useEffect(() => {
    const id = window.setInterval(() => setNow(tehachapiNow(new Date())), 10_000);
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    const y = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Keep the screen on; asked for again when the app comes back to the front
    let lock: WakeLockSentinel | null = null, open = true;
    const stay = () => { if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").then((l) => { if (open) lock = l; else l.release(); }).catch(() => {}); };
    stay();
    document.addEventListener("visibilitychange", stay);
    return () => { open = false; window.clearInterval(id); window.removeEventListener("keydown", esc); document.removeEventListener("visibilitychange", stay); document.body.style.overflow = y; lock?.release().catch(() => {}); };
  }, [onClose]);
  // Undo stays up a while, then gets out of the way
  useEffect(() => {
    if (!last) return;
    const id = window.setTimeout(() => setLast(null), 20_000);
    return () => window.clearTimeout(id);
  }, [last]);

  const byTime = (a: Order, b: Order) => toMinutes(a.pickup_time) - toMinutes(b.pickup_time) || a.id - b.id;
  const make = state.orders.filter((o) => o.status === "new").sort(byTime);
  const ready = state.orders.filter((o) => o.status === "ready").sort(byTime);
  const prep = prepList(state.orders) as { name: string; qty: number }[];
  const set = async (o: Order, to: Order["status"]) => { if (await run({ action: "order.status", id: o.id, status: to }, true)) setLast({ id: o.id, number: o.number, name: o.name, from: o.status, to }); };
  // Only the owners can put an order back to make (the order system says so too)
  const canUndo = !!last && (state.role === "owner" || last.from !== "new");
  const undo = async () => { if (last && (await run({ action: "order.status", id: last.id, status: last.from }, true))) setLast(null); };
  const heading = "m-0 font-sans text-[1.35rem] font-semibold text-cream";

  return (
    <div ref={board} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Kitchen board" className="fixed inset-0 z-40 flex flex-col bg-char pt-[env(safe-area-inset-top)] text-cream outline-none">
      <header className="flex items-center justify-between gap-4 border-b border-cream/15 px-4 py-3 md:px-6">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5">
        <p className="m-0 text-[2rem] leading-none font-semibold whitespace-nowrap tabular-nums md:text-[2.6rem]">{timeLabel(now.minutes)}</p>
        <p className="m-0 text-[1.05rem] leading-tight text-cream/85 md:text-[1.25rem]"><strong className="text-cream">{make.length}</strong> to make <span aria-hidden="true">·</span> <strong className="text-cream">{ready.length}</strong> ready</p>
        </div>
        <button type="button" onClick={onClose} className="inline-flex shrink-0 min-h-13 cursor-pointer items-center gap-2 rounded-xl border border-cream/30 px-4 text-[1.05rem] font-semibold hover:border-cream focus-visible:outline-3 focus-visible:outline-gold"><IconX size={24} aria-hidden="true" /> Close<span className="sr-only"> the board</span></button>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-6 overflow-y-auto p-4 pb-28 md:p-6 md:pb-28 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <section aria-labelledby="board-make" className="min-w-0">
          <h2 id="board-make" className={cn(heading, "mb-3")}>Make next</h2>
          {make.length ? (
            <ol className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] items-start gap-4 p-0">
              {make.map((o) => <Ticket key={o.id} o={o} left={boardTime(o, now.minutes) as Left} busy={busy} onDone={() => set(o, "ready")} />)}
            </ol>
          ) : <p className="m-0 flex items-center gap-4 rounded-2xl border border-dashed border-cream/30 p-8 text-[1.25rem] text-cream/85"><IconToolsKitchen2 size={36} stroke={1.5} className="shrink-0" aria-hidden="true" /> Nothing to make. New orders show up here by themselves, with a chime.</p>}
        </section>
        <aside className="grid content-start gap-6">
          <section aria-labelledby="board-prep">
            <h2 id="board-prep" className={cn(heading, "mb-3")}>All together</h2>
            {prep.length ? <ul className="m-0 list-none divide-y divide-cream/12 rounded-2xl bg-white/7 px-4 py-1">{prep.map((d) => <li key={d.name} className="flex items-baseline gap-3 py-2.5 text-[1.15rem] leading-snug"><strong className="min-w-9 text-[1.6rem] leading-none text-gold-2 tabular-nums">{d.qty}</strong>{d.name}</li>)}</ul> : <p className="m-0 text-cream/75">Nothing yet.</p>}
          </section>
          <section aria-labelledby="board-ready">
            <h2 id="board-ready" className={cn(heading, "mb-3")}>Ready to go</h2>
            {ready.length ? (
              <ul className="m-0 grid list-none gap-3 p-0">
                {ready.map((o) => (
                  <li key={o.id} className="rounded-2xl bg-white p-3.5 text-ink">
                    <p className="m-0 text-[1.2rem] leading-tight font-semibold">{o.name}</p>
                    <p className="m-0 mt-0.5 mb-2.5 text-[1rem] text-ink-soft">{o.number} · {timeLabel(toMinutes(o.pickup_time))}{o.delivery && <strong className="text-[#1F5FA8]"> · Delivery</strong>}</p>
                    <button type="button" disabled={busy} onClick={() => set(o, "picked_up")} className="min-h-13 w-full cursor-pointer rounded-xl bg-ink px-4 text-[1.1rem] font-semibold text-cream focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:cursor-wait disabled:opacity-60">{o.delivery ? "Driver took it" : "Picked up"}<span className="sr-only">: {o.name}</span></button>
                  </li>
                ))}
              </ul>
            ) : <p className="m-0 text-cream/75">Nothing waiting.</p>}
          </section>
        </aside>
      </div>
      {last && (
        <div role="status" className="absolute inset-x-0 bottom-0 flex items-center gap-4 bg-gold px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] text-[#1A120B] md:px-6">
          <p className="m-0 min-w-0 flex-1 text-[1.1rem] leading-snug"><strong>{last.name}</strong> ({last.number}) is {last.to === "ready" ? "ready" : "gone"}.</p>
          {canUndo && <button type="button" disabled={busy} onClick={undo} className="inline-flex min-h-13 cursor-pointer items-center gap-2 rounded-xl bg-[#1A120B] px-5 text-[1.1rem] font-semibold text-cream focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#1A120B]"><IconArrowBackUp size={22} aria-hidden="true" /> Undo</button>}
        </div>
      )}
    </div>
  );
}

function Ticket({ o, left, busy, onDone }: { o: Order; left: Left; busy: boolean; onDone: () => void }) {
  return (
    <li className="overflow-hidden rounded-2xl bg-white text-ink">
      <div className={cn("flex items-center justify-between gap-3 px-4 py-3", TONES[left.tone])}>
        <span className="text-[1.75rem] leading-none font-semibold tabular-nums">{timeLabel(toMinutes(o.pickup_time))}</span>
        <span className="text-right text-[1.1rem] leading-tight font-semibold">{left.text}</span>
      </div>
      <div className="p-4">
        <p className="m-0 text-[1.3rem] leading-tight font-semibold">{o.name}</p>
        <p className="m-0 mt-0.5 text-[1rem] text-ink-soft">{o.number}{o.asap && <strong className="text-tomato-ink"> · As soon as possible</strong>}{o.delivery && <strong className="text-[#1F5FA8]"> · Delivery</strong>}{o.test && <strong className="text-gold-ink"> · Test</strong>}</p>
        {o.allergy && <AllergyFlag text={o.allergy} />}
        <ul className="m-0 mt-3 list-none divide-y divide-ink/10 border-t border-ink/10 p-0">
          {o.items.map((l, i) => (
            <li key={i} className="flex gap-3 py-2.5 text-[1.25rem] leading-snug">
              <strong className="min-w-8 tabular-nums">{l.qty}×</strong>
              <span className="min-w-0">{l.name}{optionsText(l) && <span className="block text-[1.05rem] font-medium text-tomato-ink">{optionsText(l)}</span>}</span>
            </li>
          ))}
        </ul>
        {o.notes && <p className="m-0 mt-2 rounded-lg bg-gold/25 px-3 py-2 text-[1.1rem]"><strong>Note:</strong> {o.notes}</p>}
        <button type="button" disabled={busy} onClick={onDone} className="mt-3 min-h-16 w-full cursor-pointer rounded-xl bg-gold px-4 text-[1.35rem] font-semibold text-[#1A120B] hover:bg-gold-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-wait disabled:opacity-60">Ready<span className="sr-only">: {o.name}</span></button>
      </div>
    </li>
  );
}
