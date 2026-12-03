/*
 * Tonight: is online ordering on, how busy is the kitchen, and the orders,
 * in pickup-time order, with Ready, Picked up and the kitchen ticket. Ready
 * and Picked up are just for the kitchen; customers aren't emailed.
 */
import { useState } from "react";
import { IconAlertTriangle, IconPhone, IconPrinter, IconReceipt } from "@tabler/icons-react";
import { optionsText, timeLabel, toMinutes } from "@/lib/pickup.js";
import { cash } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Order, State } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, Choice, Toggle } from "./ui";
import { usePush, useWakeLock } from "./device";

const STATUS: Record<Order["status"], { label: string; cls: string }> = {
  new: { label: "New", cls: "bg-tomato text-white" },
  ready: { label: "Ready", cls: "bg-gold text-[#1A120B]" },
  picked_up: { label: "Picked up", cls: "bg-ink/10 text-ink-soft" },
  cancelled: { label: "Cancelled", cls: "bg-ink/10 text-ink-soft line-through" },
};

export default function Tonight({ state, run, busy, onPrint, token }: { state: State; run: Run; busy: boolean; onPrint: (lines: string[]) => void; token: string }) {
  const { live, slots } = state;
  const [view, setView] = useState<"todo" | "done">("todo");
  const todo = state.orders.filter((o) => o.status === "new" || o.status === "ready");
  const done = state.orders.filter((o) => o.status === "picked_up" || o.status === "cancelled");
  const shown = view === "todo" ? todo : done;
  const soldOut = state.menu.flatMap((s) => s.items).filter((d) => d.soldOut).map((d) => d.name);
  const sales = state.orders.filter((o) => o.status !== "cancelled").reduce((n, o) => n + o.total, 0);

  const headline =
    slots.open ? { text: "Taking online orders", tone: "text-[#2F7A47]", dot: "bg-[#3DA35D]" }
    : slots.reason === "paused" ? { text: "Online orders are paused", tone: "text-tomato", dot: "bg-tomato" }
    : slots.reason === "full" ? { text: "Every pickup time is taken", tone: "text-tomato", dot: "bg-tomato" }
    : slots.reason === "done" ? { text: "Online orders are done for tonight", tone: "text-ink-soft", dot: "bg-ink/30" }
    : { text: "Closed today", tone: "text-ink-soft", dot: "bg-ink/30" };

  return (
    <div className="grid gap-4">
      <Card>
        <p className={cn("m-0 flex items-center gap-2.5 text-[1.15rem] font-semibold", headline.tone)}>
          <span className={cn("size-2.5 rounded-full", headline.dot)} aria-hidden="true" />
          {headline.text}
        </p>
        <p className="mt-1 mb-0 text-[0.92rem] text-ink-soft">
          {slots.open
            ? `"As soon as possible" orders are ready around ${slots.asap?.label}. Last pickup: ${(slots.slots[slots.slots.length - 1] ?? slots.asap)?.label}.`
            : slots.message}
        </p>
        {live.pickupMode === "test" && (
          <p className="mt-3 mb-0 rounded-lg bg-gold/18 px-3.5 py-2.5 text-[0.88rem] text-ink">
            <strong>Test mode:</strong> online payment isn't connected yet, so no cards are charged and every order is marked TEST.
          </p>
        )}
        {soldOut.length > 0 && (
          <p className="mt-3 mb-0 rounded-lg bg-tomato/10 px-3.5 py-2.5 text-[0.9rem] text-ink">
            <strong className="text-tomato">Sold out:</strong> {soldOut.join(", ")}. Change this on the Menu tab.
          </p>
        )}
        <div className="mt-3 border-t border-ink/10 pt-2">
          <Toggle
            label="Pause online orders tonight"
            detail={live.paused ? "Customers are asked to call instead. Turns back on by itself tomorrow." : "Stops new online orders if the kitchen gets slammed."}
            on={live.paused}
            tone="tomato"
            disabled={busy}
            onChange={(v) => run({ action: "pause", value: v })}
          />
        </div>
      </Card>

      <section aria-labelledby="orders-title">
        <div className="mt-2 mb-3 flex items-end justify-between gap-3 px-1">
          <h2 id="orders-title" className="m-0 font-display text-[1.8rem] text-ink">Tonight's orders</h2>
          <p className="m-0 text-[0.86rem] text-ink-soft tabular-nums">{state.orders.length} · {cash(sales)}</p>
        </div>
        <div className="mb-3 flex gap-2">
          <Choice label="Show" value={view} onChange={setView} options={[{ value: "todo", label: `To do (${todo.length})` }, { value: "done", label: `Done (${done.length})` }]} />
        </div>
        {shown.length ? (
          <ol className="m-0 grid list-none gap-3 p-0">
            {shown.map((o) => <OrderCard key={o.id} o={o} run={run} busy={busy} onPrint={onPrint} />)}
          </ol>
        ) : (
          <p className="rounded-xl border border-dashed border-ink/20 px-5 py-8 text-center text-ink-soft">
            {view === "todo" ? "No online orders waiting. New ones show up here by themselves, with a chime." : "Nothing picked up yet tonight."}
          </p>
        )}
      </section>
      <Card title="How soon can orders be ready?" hint={`"As soon as possible" orders and the first pickup time are this far from now. Goes back to normal tomorrow.`}>
        <Choice
          label="Ready in"
          value={live.busyMinutes || 0}
          disabled={busy}
          onChange={(v) => run({ action: "busy", minutes: v })}
          options={[{ value: 0, label: `Normal (${state.pickup.leadMinutes} min)` }, { value: 45, label: "45 min" }, { value: 60, label: "60 min" }]}
        />
        <p className="mt-5 mb-2 text-[0.95rem] font-medium text-ink">Most orders for the same 15 minutes</p>
        <Choice
          label="Most orders per 15 minutes"
          value={live.slotLimit || 0}
          disabled={busy}
          onChange={(v) => run({ action: "slotLimit", value: v })}
          options={[{ value: 0, label: "No limit" }, { value: 2, label: "2" }, { value: 3, label: "3" }, { value: 4, label: "4" }, { value: 6, label: "6" }]}
        />
      </Card>
      <ThisPhone token={token} />
    </div>
  );
}

/** Keep the screen on, and notifications: set on each phone */
function ThisPhone({ token }: { token: string }) {
  const awake = useWakeLock();
  const push = usePush(token);
  const pushText: Record<string, string> = {
    checking: "Checking this phone…",
    unsupported: "This phone's browser can't show notifications from the kitchen app.",
    install: "On iPhone, add the kitchen app to your home screen first (Share, then Add to Home Screen), and open it from there.",
    blocked: "Notifications are blocked for the kitchen app. Turn them on in the phone's Settings, under Notifications.",
    off: "A notification for each new order and catering request, even when the app is closed.",
    on: "On. A notification comes for each new order and catering request, even when the app is closed.",
  };
  return (
    <Card title="On this phone" hint="These are set on each phone separately.">
      <div className="grid gap-1">
        {awake.supported ? (
          <Toggle
            label="Keep the screen on"
            detail={awake.on ? (awake.held ? "The screen stays on while the app is open." : "On. The screen stays on whenever the app is open (not in low power mode).") : "Handy during service, so new orders are always in view."}
            on={awake.on}
            onChange={awake.set}
          />
        ) : (
          <p className="m-0 py-2 text-[0.9rem] text-ink-soft">Keeping the screen on needs a newer phone update.</p>
        )}
        <div className="border-t border-ink/10 pt-2">
          {push.state === "on" || push.state === "off" ? (
            <Toggle
              label="Notifications"
              detail={pushText[push.state]}
              on={push.state === "on"}
              disabled={push.working}
              onChange={(v) => (v ? push.turnOn() : push.turnOff())}
            />
          ) : (
            <div className="py-2">
              <p className="m-0 text-[1rem] font-medium text-ink">Notifications</p>
              <p className="m-0 text-[0.86rem] leading-snug text-ink-soft">{pushText[push.state]}</p>
            </div>
          )}
          {push.state === "on" && (
            <Btn kind="light" disabled={push.working} onClick={push.test} className="mt-2">Send a test notification</Btn>
          )}
          {push.error && <p role="alert" className="mt-2 mb-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.9rem] text-tomato">{push.error}</p>}
        </div>
      </div>
    </Card>
  );
}

/** Emails about an order that didn't go out */
export function EmailFlags({ emailed, confirmation }: { emailed: boolean | null; confirmation: boolean | null }) {
  if (emailed !== false && confirmation !== false) return null;
  return (
    <p className="mt-2 mb-0 flex gap-2 rounded-lg bg-tomato/10 px-3 py-2 text-[0.9rem] leading-snug text-ink">
      <IconAlertTriangle size={18} stroke={1.75} className="mt-0.5 shrink-0 text-tomato" aria-hidden="true" />
      <span>
        {confirmation === false && "The customer's confirmation email didn't go out. Call them if they might be wondering."}
        {confirmation === false && emailed === false && " "}
        {emailed === false && "The order email to the restaurant's inbox didn't go out (it's here in the app)."}
      </span>
    </p>
  );
}

function OrderCard({ o, run, busy, onPrint }: { o: Order; run: Run; busy: boolean; onPrint: (lines: string[]) => void }) {
  const [ticket, setTicket] = useState(false);
  const st = STATUS[o.status];
  const set = (status: Order["status"]) => run({ action: "order.status", id: o.id, status });
  return (
    <li className={cn("rounded-xl bg-white p-5 shadow-[0_14px_30px_-24px_rgb(28_22_18/.5)]", o.status === "new" && "ring-2 ring-tomato/40")}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 font-display text-[2rem] leading-none text-ink tabular-nums">
            {o.asap && <span className="mr-2 inline-block rounded-md bg-tomato px-2 py-1 align-[0.3em] font-sans text-[0.72rem] font-semibold tracking-[0.08em] text-white">ASAP</span>}
            {o.asap ? "~" : ""}{timeLabel(toMinutes(o.pickup_time))}
          </p>
          <p className="m-0 mt-1 text-[0.86rem] text-ink-soft">{o.number}{o.test && <span className="ml-2 font-semibold text-gold-ink">TEST</span>}</p>
        </div>
        <span className={cn("rounded-full px-3 py-1 text-[0.8rem] font-semibold", st.cls)}>{st.label}</span>
      </div>
      <p className="mt-3 mb-0 text-[1.05rem] font-semibold text-ink">{o.name}</p>
      <a href={"tel:" + o.phone.replace(/[^\d+]/g, "")} className="inline-flex min-h-9 items-center gap-1.5 text-[0.95rem] text-ink-soft underline-offset-2 hover:underline">
        <IconPhone size={16} stroke={1.6} aria-hidden="true" /> {o.phone}
      </a>
      <ul className="m-0 mt-3 list-none border-t border-ink/10 p-0 pt-2">
        {o.items.map((l, i) => (
          <li key={i} className="flex justify-between gap-3 py-1 text-[1rem]">
            <span>
              <strong className="tabular-nums">{l.qty} ×</strong> {l.name}
              {optionsText(l) && <span className="block pl-[1.9em] text-[0.92rem] font-medium text-tomato">{optionsText(l)}</span>}
            </span>
            <span className="text-ink-soft tabular-nums">{cash(l.amount)}</span>
          </li>
        ))}
      </ul>
      {o.notes && <p className="mt-2 mb-0 rounded-lg bg-gold/18 px-3 py-2 text-[0.95rem] text-ink"><strong>Note:</strong> {o.notes}</p>}
      <EmailFlags emailed={o.emailed} confirmation={o.confirmation_sent} />
      <p className="mt-3 mb-0 flex justify-between border-t border-ink/10 pt-2 text-[0.95rem] text-ink-soft">
        <span>{o.test ? "Test: not charged" : "Paid online"}{o.tip > 0 ? ` · tip ${cash(o.tip)}` : ""}</span>
        <strong className="text-ink tabular-nums">{cash(o.total)}</strong>
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        {o.status === "new" && <Btn kind="gold" disabled={busy} onClick={() => set("ready")} className="flex-1">Ready</Btn>}
        {o.status === "ready" && <Btn kind="dark" disabled={busy} onClick={() => set("picked_up")} className="flex-1">Picked up</Btn>}
        {(o.status === "picked_up" || o.status === "cancelled") && <Btn kind="light" disabled={busy} onClick={() => set(o.status === "cancelled" ? "new" : "ready")}>Undo</Btn>}
        <Btn kind="light" aria-expanded={ticket} onClick={() => setTicket((t) => !t)}><IconReceipt size={18} stroke={1.6} /> Ticket</Btn>
      </div>
      {ticket && (
        <div className="mt-3">
          <pre className="m-0 overflow-x-auto rounded-lg bg-paper p-3.5 font-mono text-[0.78rem] leading-relaxed text-ink">{o.ticket.join("\n")}</pre>
          <div className="mt-2 flex flex-wrap justify-between gap-2">
            <Btn kind="light" onClick={() => onPrint(o.ticket)}><IconPrinter size={18} stroke={1.6} /> Print</Btn>
            {o.status !== "cancelled" && o.status !== "picked_up" && (
              <Btn kind="danger" disabled={busy} onClick={() => { if (confirm(`Cancel order ${o.number} for ${o.name}? Call the customer to let them know.`)) set("cancelled"); }}>Cancel order</Btn>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
