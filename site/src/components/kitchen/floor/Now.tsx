/*
 * The dining room with no table tapped: what needs doing right now, each with the one button that does it,
 * and under it what a server gets asked tonight (the special, the soup, what's sold out, who's coming in).
 * A job leaves the list by itself once it's done. The rules for both lists are in lib/floor.js.
 */
import { IconAlertTriangle, IconCircleCheck, IconPaperBag } from "@tabler/icons-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { comingIn, howLong, needsDoing, tableName } from "@/lib/floor.js";
import { priceText } from "@/lib/menu-live.js";
import { tehachapiNow, timeLabel, toMinutes } from "@/lib/pickup.js";
import type { Check, FloorScreen, Order, State, Ticket } from "../api";
import type { Run } from "../KitchenApp";
import { Btn } from "../ui";
import { useDraft } from "./draft";
import { LOOK } from "./look";
import { draftId } from "./OrderPad";
import type { Full } from "./Room";
import { isDue, names, printAgain } from "./TablePanel";
import type { Act } from "./useFloor";

/** "6:12 PM", in Tehachapi */
export const atTime = (iso: string) => timeLabel(tehachapiNow(new Date(iso)).minutes);
const short = (label: string) => label.replace(/ [AP]M$/, ""), clock = (hhmm: string) => short(timeLabel(toMinutes(hhmm)));
const guests = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

export type Todo = { key: string; kind: "stuck" | "print" | "next" | "order" | "seat" | "online" | "paid"; at: string; table?: Full; check?: Check; ticket?: Ticket; order?: Order };
export const todos = (s: FloorScreen, tables: Full[], orders: Order[], now: number) => needsDoing({ tables, tickets: s.tickets, orders, minutes: tehachapiNow(new Date(now)).minutes }) as Todo[];

type Common = { s: FloorScreen; act: Act; run: Run; busy: boolean; /** says a table's ticket is on its way */ sent: (name: string) => void; open: (table: string) => void; take: (t: Full) => void };
const card = "min-w-0 rounded-2xl bg-white px-4 text-ink", label = "m-0 font-sans text-[1rem] leading-snug font-bold text-gold-ink", heading = "m-0 mb-2 font-sans text-[1.2rem] leading-tight font-semibold text-cream";

export default function Now({ state, now, list, ...c }: Common & { state: State; now: number; list: Todo[] }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-5">
      <section aria-labelledby="floor-now">
        <h3 id="floor-now" className={heading}>What needs doing</h3>
        {list.length ? <ul className={cn(card, "list-none divide-y divide-ink/12 py-1")}>{list.map((x) => <Job key={x.key} x={x} now={now} {...c} />)}</ul>
          : <p className="m-0 flex items-center gap-2.5 rounded-2xl border border-cream/25 px-4 py-3 text-[1.1rem] text-cream/85"><IconCircleCheck size={24} stroke={1.8} className="shrink-0 text-[#62C985]" aria-hidden="true" /> Nothing right now</p>}
      </section>
      <Tonight state={state} s={c.s} now={now} />
    </div>
  );
}

/** One thing to do: whose it is in the room's own color, what it is, and its button. Tapping the words opens the table */
function Job({ x, now, s, act, run, busy, sent, open, take }: Common & { x: Todo; now: number }) {
  const { table: t, check, ticket, order: o } = x, started = useDraft(t ? draftId(t) : "none").draft?.lines.length ?? 0;
  const due = check?.lines.filter((l) => isDue(l, check)) ?? [], n = due.reduce((sum, l) => sum + l.left.length, 0);
  const print = async () => {
    const r = await act({ action: "print", order: check!.id, lines: due.flatMap((l) => l.left), allergy: check!.allergy, note: "" });
    if (r) sent(tableName(t!.tables));
  };
  const btn = (words: string, go: () => void, gold = false) => <Btn kind={gold ? "gold" : "light"} className="min-h-11 shrink-0 px-3.5 text-[1.05rem] whitespace-nowrap" disabled={busy} onClick={go}>{words}<span className="sr-only">: {t ? tableName(t.tables) : o ? o.name : ticket!.name}</span></Btn>;
  const does: Record<Todo["kind"], () => { what: ReactNode; more?: string; button: ReactNode }> = {
    stuck: () => ({ what: "The ticket may not have printed. Check the printer has paper.", button: btn("Print again", () => printAgain(ticket!, act, sent), true) }),
    print: () => ({ what: check!.lines.some((l) => l.printed) ? "More to print" : "New order", more: names(due.map((l) => ({ name: l.name, qty: l.left.length }))), button: btn(`Print ${n}`, print, true) }),
    next: () => ({ what: <>Entrées next<span className="text-ink-soft"> · {check!.lines.some((l) => !["drink", "part"].includes(l.kind)) ? "appetizers" : "drinks"} in at {short(atTime(x.at))}</span></>, more: names(t!.checks.flatMap((c) => c.lines).filter((l) => l.kind !== "part").map((l) => ({ name: l.name, qty: l.ids.length }))), button: btn(started ? "Finish the order" : "Take the entrées", () => take(t!)) }),
    order: () => ({ what: <>{guests(t!.seat!.party)}, seated at {short(atTime(x.at))}<span className="whitespace-nowrap text-ink-soft"> · {howLong(x.at, now)}</span></>, button: btn(started ? "Finish the order" : "Take the order", () => take(t!)) }),
    seat: () => ({ what: `${t!.seat!.name || "Reserved"}, ${guests(t!.seat!.party)} at ${clock(x.at)}`, button: btn("They're here", () => act({ action: "seat", table: t!.key })) }),
    online: () => ({ what: `${o!.name}, ${o!.status === "ready" ? "ready" : `for ${clock(o!.pickup_time)}`}${o!.test ? " (test)" : ""}`, more: names(o!.items), button: btn(o!.delivery ? "Driver took it" : "Picked up", () => run({ action: "order.status", id: o!.id, status: "picked_up" }, true)) }),
    paid: () => ({ what: `Paid at ${short(atTime(x.at))}`, button: btn("Table is free", () => act({ action: "clear", table: t!.key })) }),
  };
  const { what, more, button } = does[x.kind](), look = t ? LOOK[t.state] : null, I = look?.Icon ?? (x.kind === "stuck" ? IconAlertTriangle : IconPaperBag), allergy = check?.allergy || o?.allergy;
  const name = t ? tableName(t.tables) : ticket ? ticket.name : o!.delivery ? "Delivery" : "Pickup", to = t?.tables[0] ?? (ticket && s.floor.some((f) => f.id === ticket.tables[0]) ? ticket.tables[0] : "");
  const words = (
    <>
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full" style={look ? { background: look.pill, color: look.ink } : x.kind === "stuck" ? { background: "#C2271A", color: "#fff" } : { background: "#ECE5D9", color: "#1C1612" }}><I size={21} stroke={2} /></span>
      <span className="min-w-0 flex-1 leading-snug">
        <span className="block text-[1.1rem]"><strong className="mr-2">{name}</strong> {what}</span>
        {allergy && <span className="mr-2 inline-block rounded-md bg-tomato px-2 text-[.98rem] font-semibold text-white">Allergy: {allergy}</span>}
        {more && <span className="line-clamp-2 text-[1rem] text-ink-soft">{more}</span>}
      </span>
    </>
  );
  const row = "flex min-h-11 min-w-0 flex-[1_1_11rem] items-center gap-3 text-left";
  return (
    <li className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5 py-2" data-job={x.kind}>
      {to ? <button type="button" onClick={() => open(to)} className={cn(row, "cursor-pointer rounded-lg bg-transparent p-0 text-ink focus-visible:outline-3 focus-visible:outline-gold-ink")}>{words}</button> : <div className={row}>{words}</div>}
      {button}
    </li>
  );
}

/** What guests ask about, so nobody has to walk to the kitchen for it */
function Tonight({ state, s, now }: { state: State; s: FloorScreen; now: number }) {
  const { specials = [], soldOut = [] } = state.live, soup = state.soups?.tonight ?? state.live.soup ?? "";
  const gone = [...new Set([...specials.filter((x) => soldOut.includes(x.id)).map((x) => x.name), ...state.stock.flatMap((x) => x.items).filter((i) => i.stock === "tonight").map((i) => i.name), ...(s.soldOut ?? [])])];
  const coming = comingIn({ s, orders: state.orders, minutes: tehachapiNow(new Date(now)).minutes });
  const box = cn(card, "py-3");
  return (
    <section aria-labelledby="floor-tonight">
      <h3 id="floor-tonight" className={heading}>Tonight</h3>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 room-sm:grid-cols-2">
        {specials.length > 0 && (
          <div className={cn(box, "room-sm:col-span-2")}>
            <h4 className={label}>{specials.length > 1 ? "Tonight's specials" : "Tonight's special"}</h4>
            {specials.map((x) => (
              <div key={x.id} className="mt-0.5">
                <p className="m-0 flex items-baseline justify-between gap-3 text-[1.15rem] leading-snug font-bold"><span className="min-w-0 break-words">{x.name}</span>{soldOut.includes(x.id) ? <span className="shrink-0 text-[1.02rem] text-tomato-ink">Sold out</span> : x.price != null && <span className="shrink-0 tabular-nums">{priceText(x.price)}</span>}</p>
                {(x.desc || x.sides) && <p className="m-0 text-[1.02rem] leading-snug text-ink-soft">{[x.desc.replace(/\.$/, ""), x.sides && "Salad or soup"].filter(Boolean).join(". ")}.</p>}
              </div>
            ))}
          </div>
        )}
        <div className={box}><h4 className={label}>Soup</h4><p className={cn("m-0 text-[1.1rem] leading-snug break-words", soup ? "font-bold" : "text-ink-soft")}>{soup || "Not picked yet"}</p></div>
        <div className={box}><h4 className={label}>Sold out</h4><p className={cn("m-0 text-[1.1rem] leading-snug break-words", gone.length ? "font-bold" : "text-ink-soft")}>{gone.join(", ") || "Nothing"}</p></div>
        <div className={cn(box, "room-sm:col-span-2")}>
          <h4 className={label}>Coming in</h4>
          {coming.length ? (
            <ul className="m-0 list-none divide-y divide-ink/12 p-0">
              {coming.map((x) => <li key={x.key} className="flex items-baseline gap-3 py-1.5 text-[1.1rem] leading-snug"><strong className="min-w-13 tabular-nums">{clock(x.time)}</strong><span className="min-w-0 flex-1 break-words">{x.name}, {x.what}</span><span className="shrink-0 text-[1.02rem] text-ink-soft">{x.where}</span></li>)}
            </ul>
          ) : <p className="m-0 text-[1.1rem] leading-snug text-ink-soft">No more reservations tonight</p>}
        </div>
      </div>
    </section>
  );
}
