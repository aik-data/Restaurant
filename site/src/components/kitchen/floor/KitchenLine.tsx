/*
 * The kitchen beside the dining room: the online orders still to go out, and every ticket that was sent
 * tonight for a table that hasn't paid, the newest first. Nobody marks a table's food ready or served:
 * the kitchen works from the paper, and a ticket leaves by itself once the table has paid.
 */
import { IconPrinter } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { boardTime } from "@/lib/kitchen-home.js";
import { optionsText, tehachapiNow, timeLabel, toMinutes } from "@/lib/pickup.js";
import type { FloorScreen, Order, Ticket } from "../api";
import type { Run } from "../KitchenApp";
import { AllergyFlag } from "../Tonight";

const TONES = { plain: "bg-[#EFE7D8] text-ink", calm: "bg-[#DCEBDD] text-[#1E4D2C]", soon: "bg-gold text-[#1A120B]", late: "bg-tomato text-white" };
/** "6:12 PM", in Tehachapi */
export const atTime = (iso: string) => timeLabel(tehachapiNow(new Date(iso)).minutes);

export default function KitchenLine({ s, orders, now, run, busy, onTable }: { s: FloorScreen; orders: Order[]; now: number; run: Run; busy: boolean; onTable: (t: Ticket) => void }) {
  const minutes = tehachapiNow(new Date(now)).minutes as number, tickets = [...s.tickets].reverse();
  const online = orders.filter((o) => o.status === "new" || o.status === "ready").sort((a, b) => a.pickup_time.localeCompare(b.pickup_time));
  const heading = "m-0 mb-1 font-sans text-[1.2rem] font-semibold text-cream";
  const cards = "m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] items-start gap-3.5 p-0 -mt-1.5";
  // The rail they hang on
  const rail = <div aria-hidden="true" className="relative z-1 h-3.5 rounded-full bg-[linear-gradient(#F4F5F5,#9CA1A4_45%,#5E6366)] shadow-[0_4px_8px_rgb(0_0_0/.5)]" />;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-6">
      {online.length > 0 && (
        <section aria-labelledby="floor-online">
          <h3 id="floor-online" className={heading}>Online orders</h3>
          {rail}
          <ul className={cards}>{online.map((o) => <OnlineTicket key={o.id} o={o} minutes={minutes} busy={busy} run={run} />)}</ul>
        </section>
      )}
      <section aria-labelledby="floor-sent">
        <h3 id="floor-sent" className={heading}>Sent to the kitchen</h3>
        {tickets.length ? <>{rail}<ol className={cards}>{tickets.map((t) => <TableTicket key={t.id} t={t} onTable={() => onTable(t)} />)}</ol></>
          : <p className="m-0 mt-2 rounded-2xl border border-dashed border-cream/30 px-5 py-7 text-[1.1rem] leading-snug text-cream/80">Nothing sent yet. What prints for the kitchen shows here until the table has paid.</p>}
      </section>
    </div>
  );
}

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

function TableTicket({ t, onTable }: { t: Ticket; onTable: () => void }) {
  return (
    <Paper tone="plain"
      left={t.tables[0] === "togo" ? <span className="text-[1.45rem] leading-none font-bold">To go</span> : <button type="button" onClick={onTable} className="-m-1 min-h-10 cursor-pointer rounded-lg p-1 text-left text-[1.45rem] leading-none font-bold underline-offset-4 hover:underline focus-visible:outline-3 focus-visible:outline-current">{t.name}</button>}
      right={<span className="text-right text-[1.05rem] leading-tight font-semibold tabular-nums">{atTime(t.at)}</span>}>
      {t.added && <p className="m-0 mb-1 text-[1.05rem] font-bold tracking-wide text-ink">ADDED ON</p>}
      {t.allergy && <div className="-mt-1 mb-2"><AllergyFlag text={t.allergy} compact /></div>}
      <ul className={dishes}>{t.items.map((i, k) => <Dish key={k} qty={i.qty} name={i.name} note={i.note} />)}</ul>
      {t.note && <p className="m-0 mt-2 rounded-lg bg-gold/25 px-3 py-1.5 text-[1.02rem]"><strong>Note:</strong> {t.note}</p>}
      {t.printed === "stuck" && <p role="alert" className="m-0 mt-2 flex gap-2 rounded-lg bg-tomato/12 px-3 py-2 text-[1rem] font-medium text-tomato-ink"><IconPrinter size={20} className="mt-0.5 shrink-0" aria-hidden="true" /> This may not have come out of the printer. Check it has paper and is on, then print it again from the table.</p>}
    </Paper>
  );
}

function OnlineTicket({ o, minutes, busy, run }: { o: Order; minutes: number; busy: boolean; run: Run }) {
  const left = (o.status === "ready" ? { tone: "calm", text: "ready" } : boardTime(o, minutes)) as { tone: keyof typeof TONES; text: string };
  return (
    <Paper tone={left.tone} left={<span className="text-[1.45rem] leading-none font-bold tabular-nums">{timeLabel(toMinutes(o.pickup_time))}</span>} right={<span className="text-right text-[1.05rem] leading-tight font-semibold">{left.text}</span>}>
      <p className="m-0 text-[1.15rem] leading-tight font-semibold">{o.name}</p>
      <p className="m-0 mb-1 text-[1rem] text-ink-soft">Online {o.number}{o.delivery && <strong className="text-[#1F5FA8]"> · Delivery</strong>}{o.test && <strong className="text-gold-ink"> · Test</strong>}</p>
      {o.allergy && <div className="mb-2"><AllergyFlag text={o.allergy} compact /></div>}
      <ul className={dishes}>{o.items.map((l, i) => <Dish key={i} qty={l.qty} name={l.name} note={optionsText(l)} />)}</ul>
      {o.notes && <p className="m-0 mt-2 rounded-lg bg-gold/25 px-3 py-1.5 text-[1.02rem]"><strong>Note:</strong> {o.notes}</p>}
      <button type="button" disabled={busy} className="mt-3 min-h-13 w-full cursor-pointer rounded-xl bg-gold px-4 text-[1.15rem] font-semibold text-[#1A120B] hover:bg-gold-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-wait disabled:opacity-60" onClick={() => run({ action: "order.status", id: o.id, status: "picked_up" }, true)}>{o.delivery ? "Driver took it" : "Picked up"}<span className="sr-only">: {o.name}</span></button>
    </Paper>
  );
}
