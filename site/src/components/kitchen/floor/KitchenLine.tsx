/*
 * The kitchen beside the dining room: every ticket that was printed and every online order still to
 * make, hanging on one rail, the next one due first; above them what's ready to go out, and what the
 * servers make themselves (salads, soup, bread, drinks) for the orders they took on the pad.
 */
import { IconBellRinging, IconCheck, IconPrinter, IconSalad } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { kitchenLine, minutesSince } from "@/lib/floor.js";
import { boardTime } from "@/lib/kitchen-home.js";
import { optionsText, tehachapiNow, timeLabel, toMinutes } from "@/lib/pickup.js";
import type { FloorScreen, Order, Ticket } from "../api";
import type { Run } from "../KitchenApp";
import { AllergyFlag } from "../Tonight";
import YourList, { toDo } from "./YourList";
import type { Act } from "./useFloor";

type Hung = { key: string; kind: "table" | "online"; due: number; ticket?: Ticket; order?: Order };
const TONES = { calm: "bg-[#DCEBDD] text-[#1E4D2C]", soon: "bg-gold text-[#1A120B]", late: "bg-tomato text-white" };
const clock = (iso: string) => tehachapiNow(new Date(iso)).minutes as number;
const big = "min-h-13 cursor-pointer rounded-xl px-4 text-[1.1rem] font-semibold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-wait disabled:opacity-60";

export default function KitchenLine({ s, orders, now, act, run, busy, onTable, owner, open }: { s: FloorScreen; orders: Order[]; now: number; act: Act; run: Run; busy: boolean; onTable: (t: Ticket) => void; owner: boolean; /** The table whose own list is already on the screen beside this */ open?: string }) {
  const line = kitchenLine(s.tickets, orders, { wait: s.settings.wait, clock, toMinutes }) as Hung[];
  const lists = s.lists.filter((l) => toDo(l) > 0 && !(open && l.tables.includes(open)));
  const minutes = tehachapiNow(new Date(now)).minutes as number;
  const ready = [...s.tickets.filter((t) => t.status === "ready").map((t) => ({ key: `t${t.id}`, at: t.status_at, ticket: t, order: undefined })), ...orders.filter((o) => o.status === "ready").map((o) => ({ key: `o${o.id}`, at: "", ticket: undefined, order: o }))]
    .sort((a, b) => a.at.localeCompare(b.at));
  const heading = "m-0 font-sans text-[1.2rem] font-semibold text-cream";
  const cards = "m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] items-start gap-3.5 p-0";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-6">
      {ready.length > 0 && (
        <section aria-labelledby="floor-ready">
          <h3 id="floor-ready" className={cn(heading, "mb-2.5 flex items-center gap-2")}><IconBellRinging size={22} aria-hidden="true" className="text-gold-2" /> Ready to go out</h3>
          <ul className={cards}>
            {ready.map(({ key, ticket: t, order: o }) => (
              <li key={key} className="k-come rounded-2xl border-3 border-gold bg-white p-3.5 text-ink">
                <p className="m-0 flex items-baseline justify-between gap-3"><strong className="text-[1.35rem] leading-tight">{t ? t.name : o!.name}</strong><span className="shrink-0 text-[1rem] text-ink-soft">{t ? wait(minutesSince(t.status_at, now)) : timeLabel(toMinutes(o!.pickup_time))}</span></p>
                <p className="m-0 mt-0.5 mb-3 text-[1rem] leading-snug text-ink-soft">{t ? t.items.map((i) => `${i.qty} ${i.name}`).join(", ") : `${o!.delivery ? "Delivery" : "Pickup"} ${o!.number}`}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} className={cn(big, "flex-1 bg-ink text-cream")} onClick={() => (t ? act({ action: "ticket", ticket: t.id, status: "served" }) : run({ action: "order.status", id: o!.id, status: "picked_up" }, true))}>{t ? "Served" : o!.delivery ? "Driver took it" : "Picked up"}<span className="sr-only">: {t ? t.name : o!.name}</span></button>
                  {(t || owner) && <button type="button" disabled={busy} className={cn(big, "border border-ink/20 bg-white text-[0.98rem] text-ink-soft")} onClick={() => (t ? act({ action: "ticket", ticket: t.id, status: "new" }) : run({ action: "order.status", id: o!.id, status: "new" }, true))}>Not yet<span className="sr-only">: {t ? t.name : o!.name}</span></button>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {lists.length > 0 && (
        <section aria-labelledby="floor-yours">
          <h3 id="floor-yours" className={cn(heading, "mb-2.5 flex items-center gap-2")}><IconSalad size={22} aria-hidden="true" className="text-gold-2" /> The server makes</h3>
          <ul className={cards}>{lists.map((l) => <li key={l.key} className="k-come rounded-2xl bg-[#FBF3E2] p-3.5"><YourList list={l} act={act} now={now} head="table" /></li>)}</ul>
        </section>
      )}
      <section aria-labelledby="floor-make">
        <h3 id="floor-make" className={cn(heading, "mb-1")}>In the kitchen</h3>
        {line.length ? (
          <>
            {/* The rail they hang on */}
            <div aria-hidden="true" className="relative z-1 h-3.5 rounded-full bg-[linear-gradient(#F4F5F5,#9CA1A4_45%,#5E6366)] shadow-[0_4px_8px_rgb(0_0_0/.5)]" />
            <ol className={cn(cards, "-mt-1.5")}>
              {line.map((h) => (h.ticket ? <TableTicket key={h.key} t={h.ticket} now={now} limit={s.settings.wait} busy={busy} act={act} onTable={() => onTable(h.ticket!)} /> : <OnlineTicket key={h.key} o={h.order!} minutes={minutes} busy={busy} run={run} />))}
            </ol>
          </>
        ) : <p className="m-0 mt-2 rounded-2xl border border-dashed border-cream/30 px-5 py-7 text-[1.1rem] leading-snug text-cream/80">Nothing to make. Tickets hang here once they're printed, and online orders by themselves.</p>}
      </section>
    </div>
  );
}
const wait = (min: number) => (min < 1 ? "just now" : `${min} min`);

function Paper({ tone, left, right, children }: { tone: keyof typeof TONES; left: React.ReactNode; right: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="k-hang bg-[#FFFDF8] text-ink shadow-[0_14px_28px_-12px_#000] [clip-path:polygon(0_0,100%_0,100%_calc(100%-7px),96%_100%,92%_calc(100%-7px),88%_100%,84%_calc(100%-7px),80%_100%,76%_calc(100%-7px),72%_100%,68%_calc(100%-7px),64%_100%,60%_calc(100%-7px),56%_100%,52%_calc(100%-7px),48%_100%,44%_calc(100%-7px),40%_100%,36%_calc(100%-7px),32%_100%,28%_calc(100%-7px),24%_100%,20%_calc(100%-7px),16%_100%,12%_calc(100%-7px),8%_100%,4%_calc(100%-7px),0_100%)]">
      <div className={cn("flex items-center justify-between gap-3 px-3.5 pt-4 pb-2.5", TONES[tone])}>{left}{right}</div>
      <div className="p-3.5 pb-5">{children}</div>
    </li>
  );
}
const Dish = ({ qty, name, note }: { qty: number; name: string; note?: string }) => (
  <li className="flex gap-2.5 py-1.5 text-[1.12rem] leading-snug"><strong className="min-w-6 tabular-nums">{qty}</strong><span className="min-w-0 break-words">{name}{note && <span className="block text-[1rem] font-medium text-tomato-ink">{note}</span>}</span></li>
);
const dishes = "m-0 list-none divide-y divide-dashed divide-ink/20 p-0";

function TableTicket({ t, now, limit, busy, act, onTable }: { t: Ticket; now: number; limit: number; busy: boolean; act: Act; onTable: () => void }) {
  const min = minutesSince(t.at, now) as number, tone = min >= limit ? "late" : min >= limit * 0.7 ? "soon" : "calm";
  return (
    <Paper tone={tone}
      left={t.tables[0] === "togo" ? <span className="text-[1.45rem] leading-none font-bold">To go</span> : <button type="button" onClick={onTable} className="-m-1 min-h-10 cursor-pointer rounded-lg p-1 text-left text-[1.45rem] leading-none font-bold underline-offset-4 hover:underline focus-visible:outline-3 focus-visible:outline-current">{t.name}</button>}
      right={<span className="text-right text-[1.1rem] leading-tight font-semibold">{wait(min)}{tone === "late" && <span className="block text-[0.9rem]">taking long</span>}</span>}>
      {t.added && <p className="m-0 mb-1 text-[1.05rem] font-bold tracking-wide text-ink">ADDED ON</p>}
      {t.allergy && <div className="-mt-1 mb-2"><AllergyFlag text={t.allergy} compact /></div>}
      <ul className={dishes}>{t.items.map((i, k) => <Dish key={k} qty={i.qty} name={i.name} note={i.note} />)}</ul>
      {t.note && <p className="m-0 mt-2 rounded-lg bg-gold/25 px-3 py-1.5 text-[1.02rem]"><strong>Note:</strong> {t.note}</p>}
      {t.printed === "stuck" && <p role="alert" className="m-0 mt-2 flex gap-2 rounded-lg bg-tomato/12 px-3 py-2 text-[1rem] font-medium text-tomato-ink"><IconPrinter size={20} className="mt-0.5 shrink-0" aria-hidden="true" /> This may not have come out of the printer. Check it has paper and is on, then print it again from the table.</p>}
      <button type="button" disabled={busy} className={cn(big, "mt-3 w-full bg-gold text-[1.2rem] text-[#1A120B] hover:bg-gold-2")} onClick={() => act({ action: "ticket", ticket: t.id, status: "ready" })}><IconCheck size={22} stroke={2.4} className="mr-1.5 inline align-[-4px]" aria-hidden="true" />Ready<span className="sr-only">: {t.name}</span></button>
    </Paper>
  );
}

function OnlineTicket({ o, minutes, busy, run }: { o: Order; minutes: number; busy: boolean; run: Run }) {
  const left = boardTime(o, minutes) as { tone: keyof typeof TONES; text: string };
  return (
    <Paper tone={left.tone} left={<span className="text-[1.45rem] leading-none font-bold tabular-nums">{timeLabel(toMinutes(o.pickup_time))}</span>} right={<span className="text-right text-[1.05rem] leading-tight font-semibold">{left.text}</span>}>
      <p className="m-0 text-[1.15rem] leading-tight font-semibold">{o.name}</p>
      <p className="m-0 mb-1 text-[1rem] text-ink-soft">Online {o.number}{o.delivery && <strong className="text-[#1F5FA8]"> · Delivery</strong>}{o.test && <strong className="text-gold-ink"> · Test</strong>}</p>
      {o.allergy && <div className="mb-2"><AllergyFlag text={o.allergy} compact /></div>}
      <ul className={dishes}>{o.items.map((l, i) => <Dish key={i} qty={l.qty} name={l.name} note={optionsText(l)} />)}</ul>
      {o.notes && <p className="m-0 mt-2 rounded-lg bg-gold/25 px-3 py-1.5 text-[1.02rem]"><strong>Note:</strong> {o.notes}</p>}
      <button type="button" disabled={busy} className={cn(big, "mt-3 w-full bg-gold text-[1.2rem] text-[#1A120B] hover:bg-gold-2")} onClick={() => run({ action: "order.status", id: o.id, status: "ready" }, true)}><IconCheck size={22} stroke={2.4} className="mr-1.5 inline align-[-4px]" aria-hidden="true" />Ready<span className="sr-only">: {o.name}</span></button>
    </Paper>
  );
}
