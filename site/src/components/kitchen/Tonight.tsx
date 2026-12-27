/*
 * Orders: is online ordering on; three tiles (tonight's soup, what's sold out, how soon
 * orders are ready) that each open a pop-up to change it; and tonight's orders in
 * pickup-time order, with Ready, Picked up and the kitchen ticket.
 * Ready and Picked up are just for the kitchen; customers aren't emailed.
 * Kitchen staff (role "kitchen") see no prices or sales and can't cancel; the
 * owners see it all. Both mark dishes "sold out tonight" here, and set
 * tonight's soup here, from the soups made before or a new one. The owners
 * also see a note here when reservations come in (the Reservations tab's log).
 * The dining room (floor/) opens from the top, when the owners have it on.
 */
import { useCallback, useState, type FormEvent, type ReactNode } from "react";
import { IconAlertTriangle, IconArmchair, IconChevronRight, IconCalendarUser, IconCheck, IconClock, IconCopy, IconExternalLink, IconLayoutBoard, IconPhone, IconPrinter, IconReceipt, IconSearch, IconToolsKitchen2Off, IconTruckDelivery, IconX } from "@tabler/icons-react";
import { optionsText, timeLabel, toMinutes } from "@/lib/pickup.js";
import { cash } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Delivery, Order, State } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, Choice, Dialog, fieldClass, Toggle, useSection } from "./ui";
import KitchenBoard from "./KitchenBoard";
import DiningRoom from "./floor/DiningRoom";
import { printTicket } from "./print";
import { ask, copyText } from "./confirm";
import soupPhoto from "@/assets/img/soup-of-the-day.webp";

const STATUS: Record<Order["status"], { label: string; cls: string }> = {
  new: { label: "New", cls: "bg-tomato text-white" },
  ready: { label: "Ready", cls: "bg-gold text-[#1A120B]" },
  picked_up: { label: "Picked up", cls: "bg-ink/10 text-ink-soft" },
  cancelled: { label: "Cancelled", cls: "bg-ink/10 text-ink-soft line-through" },
};

export default function Tonight({ state, run, busy, token, say, onSignedOut, onReservations }: {
  state: State; run: Run; busy: boolean; token: string; say: (kind: "ok" | "err" | "new" | "note", text: string) => void; onSignedOut: (why: string) => void; onReservations: () => void;
}) {
  const { live, slots } = state;
  const owner = state.role === "owner";
  const [view, setView] = useState<"todo" | "done">("todo");
  const [screen, setScreen] = useSection("tonight", ["orders", "board", "floor"] as const, "orders");
  const closeBoard = useCallback(() => setScreen("orders"), [setScreen]);
  const [rushSeen, setRushSeen] = useState<number | null>(null); // "Not now" hides it until the number of checks changes
  const todo = state.orders.filter((o) => o.status === "new" || o.status === "ready");
  const done = state.orders.filter((o) => o.status === "picked_up" || o.status === "cancelled");
  const shown = view === "todo" ? todo : done;
  const sales = state.orders.filter((o) => o.status !== "cancelled").reduce((n, o) => n + (o.total ?? 0), 0);
  // Owners: reservations that came in since they last looked (Got it is on the Reservations tab)
  const news = state.reservations?.unseen ?? [];
  const newCount = state.reservations?.unseenCount ?? news.length;

  const headline =
    slots.open ? { text: "Taking online orders", tone: "text-[#2F7A47]", dot: "bg-[#3DA35D]" }
    : slots.reason === "paused" ? { text: "Online orders are paused", tone: "text-tomato", dot: "bg-tomato" }
    : slots.reason === "full" ? { text: "Every pickup time is taken", tone: "text-tomato", dot: "bg-tomato" }
    : slots.reason === "done" ? { text: "Online orders are done for tonight", tone: "text-ink-soft", dot: "bg-ink/30" }
    : { text: "Closed today", tone: "text-ink-soft", dot: "bg-ink/30" };

  return (
    // Everything in one look: the status, the soup, sold out and ready time in a row (each opens over the page), then the orders
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 room-lg:gap-5">
      {news.length > 0 && (
        <button
          type="button" onClick={onReservations}
          className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-gold-ink/35 bg-[#FBF3E2] px-4 py-3.5 text-left text-ink hover:border-gold-ink"
        >
          <IconCalendarUser size={24} stroke={1.7} className="shrink-0 text-gold-ink" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{newCount === 1 ? "1 new reservation" : `${newCount} new reservations`}</span>
            <span className="block text-[0.9rem] text-ink-soft">{newCount === 1 ? news[0].text : `Latest: ${news[0].text}`}</span>
          </span>
          <span className="shrink-0 text-[0.9rem] font-semibold text-gold-ink">See {newCount === 1 ? "it" : "them"}</span>
        </button>
      )}
      {state.floor?.on && (
        <button type="button" onClick={() => setScreen("floor")}
          className="k-hero group relative flex min-h-20 w-full cursor-pointer items-center gap-4 overflow-hidden rounded-2xl bg-night px-5 py-4 text-left text-cream focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-gold-ink">
          <span aria-hidden="true" className="grid size-13 shrink-0 place-items-center rounded-xl bg-gold text-[#1A120B]"><IconArmchair size={30} stroke={1.7} /></span>
          <span className="min-w-0 flex-1"><span className="block text-[1.25rem] leading-tight font-semibold">Dining room</span><span className="mt-0.5 block text-[1rem] leading-snug text-cream/80">Tap a table to print its order for the kitchen</span></span>
          <IconChevronRight size={26} aria-hidden="true" className="shrink-0 text-gold-2" />
        </button>
      )}
      <Card>
        <h2 className="sr-only">Online orders</h2>
        <div className="grid items-center gap-x-8 gap-y-3 room-md:grid-cols-[minmax(0,1fr)_minmax(0,25rem)]">
        <div>
        <p className={cn("m-0 flex items-center gap-3 text-[1.3rem] leading-tight font-semibold", headline.tone)}>
          <span className={cn("size-3.5 shrink-0 rounded-full", headline.dot)} aria-hidden="true" />
          {headline.text}
        </p>
        <p className="mt-1.5 mb-0 text-[1rem] text-ink-soft">
          {slots.open
            ? `"As soon as possible" orders are ready around ${slots.asap?.label}. Last pickup: ${(slots.slots[slots.slots.length - 1] ?? slots.asap)?.label}.`
            : slots.message}
        </p>
        </div>
        <div className="border-t border-ink/10 pt-2 room-md:border-t-0 room-md:border-l room-md:pt-0 room-md:pl-8">
          <Toggle
            label="Pause online orders tonight"
            detail={live.paused ? "Customers are asked to call instead. Turns back on by itself tomorrow." : "Stops new online orders if the kitchen gets slammed."}
            on={live.paused}
            tone="tomato"
            disabled={busy}
            onChange={async (v) => { if (!v || (await askPause())) run({ action: "pause", value: v }); }}
          />
        </div>
        </div>
        {live.pickupMode === "test" && (
          <p className="mt-3 mb-0 rounded-lg bg-gold/18 px-3.5 py-2.5 text-[0.9rem] text-ink">
            <strong>Test mode:</strong> no cards are charged.
          </p>
        )}
        {live.limited && (
          <p className="mt-3 mb-0 rounded-lg bg-gold/18 px-3.5 py-2.5 text-[0.9rem] text-ink">
            <strong>Limited menu:</strong> online pickup has only the dishes on the limited menu (and tonight's special).{owner ? " Switch back to the full menu on the Menu tab." : ""}
          </p>
        )}
      </Card>

      <Controls state={state} run={run} busy={busy} />

      {state.rush && !live.busyMinutes && rushSeen !== state.rush.checks && (
        <section aria-label="Busy in the restaurant" className="rounded-xl border border-gold-ink/30 bg-[#FBF3E2] px-5 py-4">
          <p className="m-0 font-semibold text-ink">Busy in the restaurant</p>
          <p className="mt-1 mb-3 text-[0.95rem] text-ink">{state.rush.checks} checks rung up in Clover in the last {state.rush.minutes} minutes. Give online orders more time tonight?</p>
          <div className="flex flex-wrap gap-2">
            <Btn kind="dark" disabled={busy} onClick={() => run({ action: "busy", minutes: 45 })}>45 minutes</Btn>
            <Btn kind="dark" disabled={busy} onClick={() => run({ action: "busy", minutes: 60 })}>60 minutes</Btn>
            <Btn kind="ghost" onClick={() => setRushSeen(state.rush!.checks)}>Not now</Btn>
          </div>
        </section>
      )}

      {screen === "floor" && state.floor?.on && <DiningRoom state={state} run={run} busy={busy} token={token} say={say} onSignedOut={onSignedOut} onClose={closeBoard} />}
      {screen === "board" && <KitchenBoard state={state} run={run} busy={busy} onClose={closeBoard} />}

      <section aria-labelledby="orders-title" className="@container min-w-0">
        <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2.5 px-1">
          <h2 id="orders-title" className="m-0 font-sans text-[1.3rem] font-semibold text-ink">Tonight's orders</h2>
          <Btn kind="light" onClick={() => setScreen("board")}><IconLayoutBoard size={20} stroke={1.7} aria-hidden="true" /> Kitchen board</Btn>
          <p className="m-0 ml-auto text-[1rem] text-ink-soft tabular-nums room-sm:order-last">{state.orders.length}{owner ? ` · ${cash(sales)}` : ` order${state.orders.length === 1 ? "" : "s"}`}</p>
        <div className="flex gap-2 tight-sm:basis-full">
          <Choice label="Show" value={view} onChange={setView} options={[{ value: "todo", label: `To do (${todo.length})` }, { value: "done", label: `Done (${done.length})` }]} />
        </div>
        </div>
        {shown.length ? (
          <ol className="m-0 grid list-none items-start gap-3 p-0 @min-[41rem]:grid-cols-2 @min-[63.5rem]:grid-cols-3">
            {shown.map((o) => <OrderCard key={o.id} o={o} owner={owner} run={run} busy={busy} link={state.deliveryLink} />)}
          </ol>
        ) : (
          <p className="rounded-xl border border-dashed border-ink/20 px-5 py-8 text-center text-ink-soft">
            {view === "todo" ? "No online orders waiting. New ones show up here by themselves, with a chime." : "Nothing picked up yet tonight."}
          </p>
        )}
      </section>
    </div>
  );
}

/** Before online orders stop for the night (here and on the owners' Home) */
export const askPause = () => ask({
  title: "Pause online orders?",
  body: "Customers won't be able to order on the website for the rest of tonight. They're asked to call instead. It turns back on by itself tomorrow.",
  yes: "Yes, pause them", no: "No, keep taking orders",
});

type Panel = "soup" | "soldout" | "ready";

/** The soup, sold out and ready time, each with how it's set now: a tap changes it over the page */
function Controls({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const [open, setOpen] = useState<Panel | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const soup = state.soups?.tonight;
  const sold = state.menu.flatMap((s) => s.items).filter((d) => d.soldOut).map((d) => d.name);
  const slow = !!state.live.busyMinutes;
  const limit = state.role === "owner" ? state.live.slotLimit : 0;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(6.4rem,100%),1fr))] gap-2.5 room-sm:gap-4">
      <Tile title="Soup of the day" now={soup || "Not set"} todo={!soup} onOpen={() => setOpen("soup")}
        // Stock photo (Pexels photo 1703272, free to use under the Pexels license), cut to a band
        media={<img src={soupPhoto.src} width={soupPhoto.width} height={soupPhoto.height} alt="" decoding="async" className="size-full object-cover object-[35%_55%]" />} />
      <Tile title="Sold out tonight" now={sold.length ? (sold.length === 1 ? sold[0] : `${sold.length} dishes`) : "Nothing"} detail={sold.length > 1 ? sold.join(", ") : undefined} warn={sold.length > 0} onOpen={() => setOpen("soldout")} media={<IconToolsKitchen2Off size={26} stroke={1.6} />} />
      <Tile title="Ready time" now={`${state.live.busyMinutes || state.pickup.leadMinutes} min`} detail={[slow ? "Busy: longer than usual" : "", limit ? `Up to ${limit} orders per 15 min` : ""].filter(Boolean).join(". ") || undefined} warn={slow} onOpen={() => setOpen("ready")} media={<IconClock size={26} stroke={1.6} />} />
      {open && (
        <Dialog title={PANEL[open]} onClose={close}>
          {open === "soup" ? <SoupTonight state={state} run={run} busy={busy} /> : open === "soldout" ? <SoldOutTonight state={state} run={run} busy={busy} /> : <ReadyTime state={state} run={run} busy={busy} />}
          <Btn kind="dark" className="mt-5 w-full" onClick={close}>Done</Btn>
        </Dialog>
      )}
    </div>
  );
}
const PANEL: Record<Panel, string> = { soup: "Tonight's soup", soldout: "Sold out tonight", ready: "How soon can orders be ready?" };

function Tile({ title, now, detail, todo, warn, media, onOpen }: { title: string; now: string; detail?: string; todo?: boolean; warn?: boolean; media: ReactNode; onOpen: () => void }) {
  return (
    <section className="relative flex min-w-0 flex-col gap-2 rounded-2xl border border-ink/10 bg-white p-3 shadow-[var(--k-shadow)] focus-within:border-ink hover:border-ink/40 room-sm:flex-row room-sm:items-center room-sm:gap-4 room-sm:p-4">
      <span aria-hidden="true" className="grid h-11 w-full shrink-0 place-items-center overflow-hidden rounded-xl bg-paper-2 text-gold-ink room-sm:size-16">{media}</span>
      <span className="min-w-0 flex-1">
        <h2 className="m-0 font-sans text-[0.92rem] leading-tight font-semibold tracking-normal text-ink-soft">{title}</h2>
        <span className={cn("mt-1 line-clamp-2 text-[1.08rem] leading-tight font-semibold room-sm:text-[1.2rem]", warn ? "text-tomato-ink" : todo ? "text-gold-ink" : "text-ink")}>{now}</span>
        {detail && <span className="mt-0.5 block truncate text-[0.88rem] text-ink-soft tight-sm:hidden">{detail}</span>}
      </span>
      {/* The whole tile is the button */}
      <button type="button" onClick={onOpen} className="absolute inset-0 cursor-pointer rounded-2xl bg-transparent focus-visible:outline-3 focus-visible:outline-gold-ink"><span className="sr-only">Change: {title}</span></button>
    </section>
  );
}

function ReadyTime({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const { live } = state;
  return (
    <div className="tight-sm:[&_[role=radio]]:px-2">{/* each row of choices on one line on a phone */}
      <p className="m-0 mb-4 text-ink-soft">"As soon as possible" orders and the first pickup time are this far from now. Goes back to normal tomorrow.</p>
      <Choice
        label="Ready in" value={live.busyMinutes || 0} disabled={busy} onChange={(v) => run({ action: "busy", minutes: v })}
        options={[{ value: 0, label: `Normal (${state.pickup.leadMinutes} min)` }, { value: 45, label: "45 min" }, { value: 60, label: "60 min" }]}
      />
      {state.role === "owner" && (
        <>
          <p className="mt-5 mb-2 text-[1rem] font-medium text-ink">Most orders for the same 15 minutes</p>
          <Choice
            label="Most orders per 15 minutes" value={live.slotLimit || 0} disabled={busy} onChange={(v) => run({ action: "slotLimit", value: v })}
            options={[{ value: 0, label: "No limit" }, { value: 2, label: "2" }, { value: 3, label: "3" }, { value: 4, label: "4" }, { value: 6, label: "6" }]}
          />
        </>
      )}
    </div>
  );
}

/**
 * Tonight's soup, for the pickup page (the soup of the day and the soup side):
 * a tap on one made before, or a new one, which is kept on the list for next time.
 * Picked again each day. Shown in a pop-up, from Orders and the owners' Home.
 */
export function SoupTonight({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const { list, tonight } = state.soups ?? { list: [], tonight: "" };
  const [name, setName] = useState("");
  const [editing, setEditing] = useState(false);
  const [all, setAll] = useState(false);
  const FEW = 8;
  const shown = all || editing ? list : list.slice(0, FEW);
  async function add(e: FormEvent) {
    e.preventDefault();
    if (name.trim() && (await run({ action: "soup", name }))) setName("");
  }
  return (
    <div>
      <p className="m-0 mb-4 text-ink-soft">Shows on the pickup page with the soup of the day and the soup side. Pick it again each day; the soups you've made stay here.</p>
      {tonight ? (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-lg bg-gold/15 px-3.5 py-2.5">
          <p className="m-0 text-[1rem] text-ink">Tonight: <strong className="font-semibold">{tonight}</strong></p>
          <Btn kind="ghost" className="min-h-10 px-3 text-[0.9rem]" disabled={busy} onClick={() => run({ action: "soup.clear" })}>Take it off</Btn>
        </div>
      ) : (
        <p className="mt-0 mb-4 text-[0.95rem] text-ink">Not set for tonight, so the pickup page just says soup.</p>
      )}
      {list.length > 0 && (
        <>
          <ul className="m-0 mb-2 flex list-none flex-wrap gap-2 p-0" aria-label="Soups made before">
            {shown.map((s) => (
              <li key={s} className="flex">
                {editing ? (
                  <button type="button" disabled={busy} onClick={() => run({ action: "soup.remove", name: s })} aria-label={`Take ${s} off the list`}
                    className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-ink/20 bg-white py-0 pr-3 pl-4 text-[0.9rem] text-ink hover:border-tomato hover:text-tomato disabled:cursor-wait">
                    {s} <IconX size={15} stroke={2} aria-hidden="true" />
                  </button>
                ) : (
                  <button type="button" disabled={busy} aria-pressed={s === tonight} onClick={() => s !== tonight && run({ action: "soup", name: s })}
                    className={cn("min-h-10 cursor-pointer rounded-full border border-ink/20 bg-white px-4 text-[0.9rem] text-ink disabled:cursor-wait", s === tonight && "border-gold-ink bg-gold/20 font-semibold")}>
                    {s}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="mb-3 flex flex-wrap gap-x-4">
            {!editing && list.length > FEW && (
              <Btn kind="ghost" className="min-h-9 px-0 text-[0.9rem] underline underline-offset-2" onClick={() => setAll((a) => !a)}>{all ? "Fewer" : `All ${list.length} soups`}</Btn>
            )}
            <Btn kind="ghost" className="min-h-9 px-0 text-[0.9rem] underline underline-offset-2" onClick={() => setEditing((v) => !v)}>{editing ? "Done" : "Edit the list"}</Btn>
          </div>
        </>
      )}
      <form onSubmit={add} className="flex gap-2">
        <input className={cn(fieldClass, "min-w-0 flex-1")} aria-label="New soup" placeholder={list.length ? "Or a new one, e.g. Minestrone" : "e.g. Minestrone"} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        <Btn type="submit" kind="dark" className="shrink-0" disabled={busy || !name.trim()}>Set</Btn>
      </form>
    </div>
  );
}

/**
 * Mark a dish sold out for the rest of tonight (back by itself
 * tomorrow morning). Dishes the owners marked out of stock aren't on the
 * pickup menu at all, so they aren't here; only the owners put those back.
 */
export function SoldOutTonight({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const [q, setQ] = useState("");
  const all = state.menu.flatMap((s) => s.items);
  const soldOut = all.filter((d) => d.soldOut);
  const match = (name: string) => name.toLowerCase().includes(q.trim().toLowerCase());
  const row = (d: (typeof all)[number]) => (
    <li key={d.id}>
      <Toggle
        label={d.name}
        detail={d.soldOut ? <span className="font-semibold text-tomato">Sold out tonight</span> : undefined}
        on={d.soldOut}
        tone="tomato"
        disabled={busy}
        onChange={(v) => run({ action: "soldOut.tonight", id: d.id, value: v })}
      />
    </li>
  );
  return (
    <div>
      <p className="m-0 mb-4 text-ink-soft">Ran out of something? Mark it sold out on online orders for the rest of tonight. It's back by itself tomorrow morning.</p>
      {soldOut.length > 0 ? (
        <ul className="m-0 mb-3 list-none divide-y divide-ink/10 rounded-lg bg-tomato/8 px-3.5 py-0">{soldOut.map(row)}</ul>
      ) : (
        <p className="mt-0 mb-3 text-[0.95rem] text-ink">Everything is available.</p>
      )}
        <div className="mt-3">
          <div className="relative mb-1">
            <IconSearch size={18} stroke={1.6} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a dish" aria-label="Find a dish" className={cn(fieldClass, "pl-10")} />
          </div>
          {state.menu.map((s) => {
            const items = s.items.filter((d) => !d.soldOut && match(d.name));
            if (!items.length) return null;
            return (
              <div key={s.id} className="mt-3">
                <h3 className="m-0 font-sans text-[0.8rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">{s.title}</h3>
                <ul className="m-0 list-none divide-y divide-ink/10 p-0">{items.map(row)}</ul>
              </div>
            );
          })}
        </div>
    </div>
  );
}

/** Emails about an order that didn't go out */
export function EmailFlags({ emailed, confirmation }: { emailed?: boolean | null; confirmation?: boolean | null }) {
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

/** A food allergy the customer told us about: it can't be missed (it's at the top of the ticket too) */
export function AllergyFlag({ text, compact = false }: { text: string; compact?: boolean }) {
  return (
    <p role="note" className={cn("mb-0 flex gap-2 rounded-lg bg-tomato font-semibold text-white", compact ? "mt-1.5 px-3 py-1.5 text-[0.9rem]" : "mt-3 px-3.5 py-2.5 text-[1rem] leading-snug")}>
      <IconAlertTriangle size={compact ? 17 : 20} stroke={2} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span><span className="tracking-[0.06em] uppercase">Food allergy:</span> {text}</span>
    </p>
  );
}

/** worker/src/pickup-orders.js FREE: a promo code covered the whole order, so there was no payment (it's made in Clover and printed all the same) */
const FREE = "Nothing to pay";

/** A paid order that didn't print in Clover, was charged a different amount, or was refunded; or one with nothing to pay */
export function PayFlags({ o }: { o: Order }) {
  const notes: string[] = [];
  if (o.printed && o.printed !== "sent") notes.push("It didn't print on the Clover printer: use Ticket, then Print.");
  if (o.pay_note && o.pay_note !== FREE) notes.push(o.pay_note);
  if (o.status === "cancelled" && o.refund_error) notes.push("The refund didn't go through. Refund it on the Clover device (Transactions).");
  return (
    <>
      {notes.length > 0 && (
        <p className="mt-2 mb-0 flex gap-2 rounded-lg bg-tomato/10 px-3 py-2 text-[0.9rem] leading-snug text-ink">
          <IconAlertTriangle size={18} stroke={1.75} className="mt-0.5 shrink-0 text-tomato" aria-hidden="true" />
          <span>{notes.join(" ")}</span>
        </p>
      )}
      {o.status === "cancelled" && o.refund_id && <p className="mt-2 mb-0 text-[0.9rem] text-ink-soft">Refunded to the customer's card.</p>}
      {o.pay_note === FREE && <p className="mt-2 mb-0 text-[0.9rem] text-ink-soft">Nothing to pay: the promo code covered it all.</p>}
    </>
  );
}

const clock = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" }) : "");
/** DoorDash's delivery_status in plain words */
const DD_WORDS: Record<string, string> = {
  created: "Looking for a driver", confirmed: "Driver assigned", enroute_to_pickup: "Driver on the way here", arrived_at_pickup: "Driver is here",
  picked_up: "Picked up by the driver", enroute_to_dropoff: "On the way to the customer", arrived_at_dropoff: "Driver at the customer's",
  delivered: "Delivered", cancelled: "Cancelled", returned: "Brought back to the restaurant",
};

/** Before the driver has the food: when DoorDash expects them at the restaurant */
const HERE_SOON = new Set(["created", "confirmed", "enroute_to_pickup"]);

/** A delivery order: where it goes, how DoorDash or Uber is doing, and the owners' part when it needs them */
function DeliveryBox({ d, o, owner, run, busy }: { d: Delivery; o: Order; owner: boolean; run: Run; busy: boolean }) {
  const by = d.courier === "uber" ? "Uber" : "DoorDash";
  const words = d.status === "booked" ? (d.ddStatus === "cancelled" ? `Cancelled by ${by}` : DD_WORDS[d.ddStatus || "created"] || String(d.ddStatus).replace(/_/g, " ")) : "";
  return (
    <div className="mt-3 rounded-lg bg-[#EAF2FB] px-3.5 py-3 text-[0.95rem] text-ink">
      <p className="m-0 flex items-center gap-2 font-semibold"><IconTruckDelivery size={19} stroke={1.75} aria-hidden="true" /> {by} delivery</p>
      <p className="mt-1 mb-0">{d.address}{d.instructions ? <span className="block text-[0.9rem] text-ink-soft">Note: {d.instructions}</span> : null}</p>
      {d.status === "booked" && (
        <p className="mt-1.5 mb-0 text-[0.92rem]">
          <strong className="font-semibold">{words}</strong>{d.dasher ? ` · ${d.dasher}` : ""}
          {d.pickupAt && HERE_SOON.has(d.ddStatus || "created") ? ` · here about ${clock(d.pickupAt)}` : ""}
          {d.dropoffAt && d.ddStatus !== "delivered" ? ` · drop-off about ${clock(d.dropoffAt)}` : ""}
          {owner && d.extra ? <span className="block text-ink-soft">Cost {cash(d.extra / 100)} more than quoted (covered by the restaurant).</span> : null}
          {d.trackingUrl && <a href={d.trackingUrl} target="_blank" rel="noopener" className="ml-1 inline-flex items-center gap-1 underline underline-offset-2">Track <IconExternalLink size={14} stroke={1.75} aria-hidden="true" /></a>}
        </p>
      )}
      {owner && d.status === "booked" && d.tip && d.tip.sent < d.tip.want && o.status !== "cancelled" && d.ddStatus !== "cancelled" && (d.tip.due
        ? <p className="mt-1.5 mb-0 text-[0.92rem] text-ink-soft">Uber has {cash(d.tip.sent / 100)} of the {cash(d.tip.want / 100)} tip, the most it takes at booking. The other {cash((d.tip.want - d.tip.sent) / 100)} is added once the driver leaves with the food.</p>
        : (
          <p className="mt-2 mb-0 flex gap-2 rounded-md bg-white px-3 py-2.5 text-[0.92rem] leading-snug">
            <IconAlertTriangle size={18} stroke={1.75} className="mt-0.5 shrink-0 text-tomato" aria-hidden="true" />
            <span>The driver got {cash(d.tip.sent / 100)} of the {cash(d.tip.want / 100)} tip. Uber wouldn't take the other {cash((d.tip.want - d.tip.sent) / 100)}: give it back to {o.name}, or ask Uber to add it.</span>
          </p>
        ))}
      {d.cancelError && o.status === "cancelled" && d.status === "booked" && (
        <p className="mt-2 mb-0 flex gap-2 rounded-md bg-white px-3 py-2.5 text-[0.92rem] leading-snug">
          <IconAlertTriangle size={18} stroke={1.75} className="mt-0.5 shrink-0 text-tomato" aria-hidden="true" />
          <span>{by} didn't cancel the delivery: {d.cancelError}. Call {by} support so the driver doesn't bring it.</span>
        </p>
      )}
      {d.status === "cancelled" && o.status === "cancelled" && <p className="mt-1.5 mb-0 text-[0.92rem] text-ink-soft">Delivery cancelled.</p>}
      {(d.status === "needs_ok" || d.status === "failed" || d.status === "quoted" || d.status === "cancelled") && o.status !== "cancelled" && (
        <div className="mt-2 rounded-md bg-white px-3 py-2.5">
          <p className="m-0 flex gap-2 text-[0.92rem] leading-snug">
            <IconAlertTriangle size={18} stroke={1.75} className="mt-0.5 shrink-0 text-tomato" aria-hidden="true" />
            <span>
              {d.status === "needs_ok" && d.pending && d.fee != null
                ? <>{by}'s price went up to <strong>{cash(d.pending.fee / 100)}</strong> (the customer paid for {cash(d.fee / 100)}). Book it anyway, or call {o.name} to deliver it yourselves, switch to pickup, or cancel.</>
                : d.status === "needs_ok" ? <>{by}'s price went up. Book it anyway, or call {o.name}.</>
                : d.status === "failed" ? <>The {by} delivery isn't booked{d.error ? `: ${d.error}` : ""}. Try again, or call {o.name}.</>
                : d.status === "cancelled" ? <>The delivery was cancelled with the order. Book it again if the order is going out.</>
                : <>The {by} delivery isn't booked yet.</>}
            </span>
          </p>
          {owner ? (
            <Btn kind="dark" disabled={busy} className="mt-2" onClick={async () => { if (await ask({ title: `Book the delivery with ${by}?`, body: d.status === "needs_ok" && d.pending ? <>{by} charges the restaurant {cash(d.pending.fee / 100)} for it.</> : <>{by} sends a driver for {o.name}'s order, and charges the restaurant.</>, yes: "Yes, book it" })) run({ action: "delivery.book", id: o.id }); }}>
              {d.status === "needs_ok" ? "Book anyway" : `Book with ${by}`}
            </Btn>
          ) : <p className="mt-1.5 mb-0 text-[0.9rem] text-ink-soft">The owners can book it from their kitchen app.</p>}
        </div>
      )}
    </div>
  );
}

/** A detail to copy into DoorDash's booking page */
function CopyLine({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { if (await copyText(`the ${label.toLowerCase()}`, value)) { setCopied(true); window.setTimeout(() => setCopied(false), 2000); } };
  return (
    <div className="flex items-center gap-2 border-b border-ink/8 py-0.5 last:border-0">
      <dt className="w-[6.5rem] shrink-0 text-[0.84rem] text-ink-soft">{label}</dt>
      <dd className="m-0 min-w-0 flex-1 truncate font-medium">{value}</dd>
      <button type="button" onClick={copy} className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-full px-2.5 text-[0.9rem] text-ink-soft hover:bg-ink/8 hover:text-ink" aria-label={`Copy the ${label.toLowerCase()}`}>
        {copied ? <IconCheck size={16} aria-hidden="true" /> : <IconCopy size={16} stroke={1.6} aria-hidden="true" />} {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/**
 * A delivery booked by hand on DoorDash's website (worker/src/deliveries.js): when to book it
 * by, every detail DoorDash's page asks for with a Copy button, Open DoorDash, then Booked with
 * what DoorDash charged (and its tracking link, emailed to the customer). Once booked: change
 * those, or "DoorDash cancelled it" to book it again. Kitchen staff can do all of it.
 */
function ManualDelivery({ d, o, owner, run, busy, link }: { d: Delivery; o: Order; owner: boolean; run: Run; busy: boolean; link: string }) {
  const [form, setForm] = useState(false);
  const [cost, setCost] = useState("");
  const [track, setTrack] = useState("");
  const cancelled = o.status === "cancelled";
  const toBook = d.status === "to_book" && !cancelled;
  const due = !d.bookBy || Date.parse(d.bookBy) <= Date.now();
  const [first, ...rest] = o.name.trim().split(/\s+/);
  // What DoorDash's page asks for: the food's value and the Dasher's tip (owners have them on the order)
  const value = d.orderValue ?? o.subtotal ?? null;
  const tip = d.dasherTip ?? o.tip ?? null;
  const open = () => { setCost(owner && d.bookedFee != null ? String(d.bookedFee / 100) : ""); setTrack(d.trackingUrl || ""); setForm(true); };
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (track.trim() && track.trim() !== d.trackingUrl && !(await ask({ title: `Email ${first} the tracking link?`, body: "It's saved on the order, and goes to them right away.", yes: "Yes, save and email it", no: "Go back" }))) return;
    if (await run({ action: "delivery.manual", id: o.id, step: "booked", cost: cost.trim(), trackingUrl: track.trim() })) setForm(false);
  };
  const bookedForm = (
    <form onSubmit={send} className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2" aria-label={`Booked ${o.number} on DoorDash`}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-[0.84rem] text-ink-soft">What DoorDash charged
          <span className="flex items-center gap-1 text-ink"><span aria-hidden="true">$</span><input inputMode="decimal" required className={cn(fieldClass, "h-11 w-24")} value={cost} onChange={(e) => setCost(e.target.value)} placeholder="7.99" /></span>
        </label>
        <label className="grid min-w-[12rem] flex-1 gap-1 text-[0.84rem] text-ink-soft">DoorDash tracking link (optional)
          <input type="url" className={cn(fieldClass, "h-11")} value={track} onChange={(e) => setTrack(e.target.value)} placeholder="https://..." />
        </label>
      </div>
      <p className="m-0 text-[0.84rem] text-ink-soft">The tracking link is emailed to {first}.</p>
      <div className="flex flex-wrap gap-2">
        <Btn kind="dark" type="submit" disabled={busy}>{d.status === "booked" ? "Save" : "Booked"}</Btn>
        <Btn kind="ghost" onClick={() => setForm(false)}>Not yet</Btn>
      </div>
    </form>
  );
  return (
    <div className="mt-3 rounded-lg bg-[#EAF2FB] px-3.5 py-3 text-[0.95rem] text-ink">
      <p className="m-0 flex items-center gap-2 font-semibold">
        <IconTruckDelivery size={19} stroke={1.75} aria-hidden="true" /> DoorDash delivery
        {d.miles != null && <span className="font-normal text-ink-soft">· {d.miles} mi</span>}
      </p>
      <p className="mt-1 mb-0">{d.address}{d.instructions ? <span className="block text-[0.9rem] text-ink-soft">Note: {d.instructions}</span> : null}</p>
      {cancelled && d.status === "cancelled" && <p className="mt-1.5 mb-0 text-[0.92rem] text-ink-soft">Delivery cancelled. If it was already booked, cancel it on DoorDash's website too.</p>}

      {toBook && (
        <div className="mt-2 rounded-md bg-white px-3 py-2.5">
          <p className={cn("m-0 flex items-center gap-2 font-semibold", due ? "text-tomato" : "text-ink")}>
            <IconAlertTriangle size={18} stroke={1.75} className="shrink-0" aria-hidden="true" />
            {due ? "Book it on DoorDash now" : `Book it on DoorDash by ${clock(d.bookBy)}`}
          </p>
          {d.error && <p className="m-0 mt-1 text-[0.9rem]">{d.error}. Book it again, or call {first}.</p>}
          <dl className="m-0 mt-2">
            <CopyLine label="First name" value={first || o.name} />
            {rest.length > 0 && <CopyLine label="Last name" value={rest.join(" ")} />}
            <CopyLine label="Phone" value={o.phone} />
            <CopyLine label="Address" value={d.address} />
            {d.instructions && <CopyLine label="Driver note" value={d.instructions} />}
            {value != null && <CopyLine label="Order subtotal" value={value.toFixed(2)} />}
            {tip != null && <CopyLine label="Dasher tip" value={tip.toFixed(2)} />}
          </dl>
          <div className="mt-2 flex flex-wrap gap-2">
            <a href={link} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-tomato px-4 font-medium text-white no-underline hover:brightness-110">
              Open DoorDash <IconExternalLink size={16} stroke={1.75} aria-hidden="true" />
            </a>
            {!form && <Btn kind="dark" onClick={open}>Booked it</Btn>}
          </div>
          {form && bookedForm}
        </div>
      )}

      {d.status === "booked" && !cancelled && (
        <div className="mt-1.5">
          <p className="m-0 text-[0.92rem]">
            <strong className="font-semibold">Booked on DoorDash</strong>
            {owner && d.bookedFee != null ? ` · ${cash(d.bookedFee / 100)}` : ""}
            {d.dropoffAt && o.status !== "picked_up" ? ` · drop-off about ${clock(d.dropoffAt)}` : ""}
            {d.trackingUrl && <a href={d.trackingUrl} target="_blank" rel="noopener" className="ml-1 inline-flex items-center gap-1 underline underline-offset-2">Track <IconExternalLink size={14} stroke={1.75} aria-hidden="true" /></a>}
          </p>
          {form ? bookedForm : o.status !== "picked_up" && (
            <div className="mt-1 flex flex-wrap gap-x-3">
              <button type="button" className="min-h-10 text-[0.9rem] text-ink-soft underline underline-offset-2 hover:text-ink" onClick={open}>{d.trackingUrl ? "Change" : "Add the tracking link"}</button>
              <button type="button" disabled={busy} className="min-h-10 text-[0.9rem] text-ink-soft underline underline-offset-2 hover:text-ink" onClick={async () => { if (await ask({ title: `Did DoorDash cancel ${o.number}'s delivery?`, body: "It goes back to be booked again.", yes: "Yes, they cancelled", no: "No" })) run({ action: "delivery.manual", id: o.id, step: "cancelled" }); }}>DoorDash cancelled it</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function OrderCard({ o, owner, run, busy, link }: { o: Order; owner: boolean; run: Run; busy: boolean; link?: string }) {
  const [ticket, setTicket] = useState(false);
  const st = STATUS[o.status];
  const set = (status: Order["status"]) => run({ action: "order.status", id: o.id, status });
  return (
    <li className={cn("rounded-xl bg-white p-5 border border-ink/10 shadow-[var(--k-shadow)]", o.status === "new" && "ring-2 ring-tomato/40")}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 font-display text-[2rem] leading-none text-ink tabular-nums">
            {o.asap && <span className="mr-2 inline-block rounded-md bg-tomato px-2 py-1 align-[0.3em] font-sans text-[0.8rem] font-semibold tracking-[0.08em] text-white">ASAP</span>}
            {o.asap ? "~" : ""}{timeLabel(toMinutes(o.pickup_time))}
          </p>
          <p className="m-0 mt-1 text-[0.9rem] text-ink-soft">{o.number}{o.delivery && <span className="ml-2 font-semibold text-[#1F5FA8]">DELIVERY</span>}{o.test && <span className="ml-2 font-semibold text-gold-ink">TEST</span>}</p>
        </div>
        <span className={cn("rounded-full px-3 py-1 text-[0.8rem] font-semibold", st.cls)}>{st.label}</span>
      </div>
      <p className="mt-3 mb-0 text-[1.2rem] font-semibold text-ink">{o.name}</p>
      <a href={"tel:" + o.phone.replace(/[^\d+]/g, "")} className="inline-flex min-h-9 items-center gap-1.5 text-[0.95rem] text-ink-soft underline-offset-2 hover:underline">
        <IconPhone size={16} stroke={1.6} aria-hidden="true" /> {o.phone}
      </a>
      {o.allergy && <AllergyFlag text={o.allergy} />}
      {o.delivery && (o.delivery.manual
        ? <ManualDelivery d={o.delivery} o={o} owner={owner} run={run} busy={busy} link={link || "https://www.doordash.com/merchant/orders#request-delivery"} />
        : <DeliveryBox d={o.delivery} o={o} owner={owner} run={run} busy={busy} />)}
      <ul className="m-0 mt-3 list-none border-t border-ink/10 p-0 pt-2">
        {o.items.map((l, i) => (
          <li key={i} className="flex justify-between gap-3 py-1 text-[1.08rem]">
            <span>
              <strong className="tabular-nums">{l.qty} ×</strong> {l.name}
              {optionsText(l) && <span className="block pl-[1.9em] text-[0.92rem] font-medium text-tomato">{optionsText(l)}</span>}
            </span>
            {l.amount != null && <span className="text-ink-soft tabular-nums">{cash(l.amount)}</span>}
          </li>
        ))}
      </ul>
      {o.notes && <p className="mt-2 mb-0 rounded-lg bg-gold/18 px-3 py-2 text-[0.95rem] text-ink"><strong>Note:</strong> {o.notes}</p>}
      <EmailFlags emailed={o.emailed} confirmation={o.confirmation_sent} />
      <PayFlags o={o} />
      <p className="mt-3 mb-0 flex justify-between border-t border-ink/10 pt-2 text-[0.95rem] text-ink-soft">
        <span>{o.test ? "Test: not charged" : <><strong className="font-semibold text-[#2F7A47]">Paid online</strong>{!owner && " · nothing to collect"}</>}{(o.tip ?? 0) > 0 ? ` · ${o.delivery ? "driver's tip" : "tip"} ${cash(o.tip!)}` : ""}{owner && o.delivery?.charge != null ? ` · delivery ${cash(o.delivery.charge)}` : ""}</span>
        {o.total != null && <strong className="text-ink tabular-nums">{cash(o.total)}</strong>}
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        {o.status === "new" && <Btn kind="gold" disabled={busy} onClick={() => set("ready")} className="min-h-14 flex-1 text-[1.12rem]">Ready</Btn>}
        {o.status === "ready" && <Btn kind="dark" disabled={busy} onClick={() => set("picked_up")} className="min-h-14 flex-1 text-[1.12rem]">{o.delivery ? "Driver took it" : "Picked up"}</Btn>}
        {(o.status === "picked_up" || (owner && o.status === "cancelled")) && <Btn kind="light" disabled={busy} onClick={() => set(o.status === "cancelled" ? "new" : "ready")}>Undo</Btn>}
        <Btn kind="light" aria-expanded={ticket} onClick={() => setTicket((t) => !t)}><IconReceipt size={18} stroke={1.6} /> Ticket</Btn>
      </div>
      {ticket && (
        <div className="mt-3">
          <pre className="m-0 overflow-x-auto rounded-lg bg-paper p-3.5 font-mono text-[0.8rem] leading-relaxed text-ink">{o.ticket.join("\n")}</pre>
          <div className="mt-2 flex flex-wrap justify-between gap-2">
            <Btn kind="light" onClick={() => printTicket(o.ticket)}><IconPrinter size={18} stroke={1.6} /> Print</Btn>
            {owner && o.status !== "cancelled" && o.status !== "picked_up" && (
              <Btn kind="danger" disabled={busy} onClick={async () => {
                if (await ask({
                  title: o.payment_id ? `Cancel order ${o.number} and refund ${cash(o.paid ?? o.total ?? 0)}?` : `Cancel order ${o.number}?`,
                  body: <>{o.payment_id ? <>The money goes back to <strong>{o.name}</strong>'s card. </> : <>It's for <strong>{o.name}</strong>. </>}Call them to let them know.</>,
                  yes: o.payment_id ? "Yes, cancel and refund" : "Yes, cancel it", no: "Keep the order", danger: true,
                })) set("cancelled");
              }}>{o.payment_id ? "Cancel and refund" : "Cancel order"}</Btn>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
