/*
 * Orders: is online ordering on, how busy is the kitchen, and tonight's
 * orders in pickup-time order, with Ready, Picked up and the kitchen ticket.
 * Ready and Picked up are just for the kitchen; customers aren't emailed.
 * Kitchen staff (role "kitchen") see no prices or sales, can't cancel, and
 * mark dishes "sold out tonight" here; the owners see it all. Both set
 * tonight's soup here, from the soups made before or a new one.
 */
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { IconAlertTriangle, IconBowl, IconCamera, IconLoader2, IconLogout, IconPhone, IconPrinter, IconReceipt, IconSearch, IconX } from "@tabler/icons-react";
import { optionsText, timeLabel, toMinutes } from "@/lib/pickup.js";
import { cash } from "@/lib/format";
import { cn } from "@/lib/utils";
import { saveSoupPhoto, soupPhotoUrl, type Order, type State } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, Choice, fieldClass, Toggle } from "./ui";
import { usePush, useWakeLock } from "./device";
import { shrinkPhoto } from "./photo";

type Say = (kind: "ok" | "err" | "new", text: string) => void;

const STATUS: Record<Order["status"], { label: string; cls: string }> = {
  new: { label: "New", cls: "bg-tomato text-white" },
  ready: { label: "Ready", cls: "bg-gold text-[#1A120B]" },
  picked_up: { label: "Picked up", cls: "bg-ink/10 text-ink-soft" },
  cancelled: { label: "Cancelled", cls: "bg-ink/10 text-ink-soft line-through" },
};

export default function Tonight({ state, run, busy, onPrint, token, onSignOut, say, onChanged }: { state: State; run: Run; busy: boolean; onPrint: (lines: string[]) => void; token: string; onSignOut: () => void; say: Say; onChanged: () => void }) {
  const { live, slots } = state;
  const owner = state.role === "owner";
  const [view, setView] = useState<"todo" | "done">("todo");
  const [rushSeen, setRushSeen] = useState<number | null>(null); // "Not now" hides it until the number of checks changes
  const todo = state.orders.filter((o) => o.status === "new" || o.status === "ready");
  const done = state.orders.filter((o) => o.status === "picked_up" || o.status === "cancelled");
  const shown = view === "todo" ? todo : done;
  const soldOut = state.menu.flatMap((s) => s.items).filter((d) => d.soldOut).map((d) => d.name);
  const sales = state.orders.filter((o) => o.status !== "cancelled").reduce((n, o) => n + (o.total ?? 0), 0);

  const headline =
    slots.open ? { text: "Taking online orders", tone: "text-[#2F7A47]", dot: "bg-[#3DA35D]" }
    : slots.reason === "paused" ? { text: "Online orders are paused", tone: "text-tomato", dot: "bg-tomato" }
    : slots.reason === "full" ? { text: "Every pickup time is taken", tone: "text-tomato", dot: "bg-tomato" }
    : slots.reason === "done" ? { text: "Online orders are done for tonight", tone: "text-ink-soft", dot: "bg-ink/30" }
    : { text: "Closed today", tone: "text-ink-soft", dot: "bg-ink/30" };

  return (
    // A computer: tonight's orders on the left; the status, busy, how soon and this phone on the right
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(340px,380px)] xl:grid-rows-[auto_auto_auto_auto_1fr] xl:items-start">
      <Card className="xl:col-start-2">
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
        {owner && soldOut.length > 0 && (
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

      {state.rush && !live.busyMinutes && rushSeen !== state.rush.checks && (
        <section aria-label="Busy in the restaurant" className="rounded-xl border border-gold-ink/30 bg-[#FBF3E2] px-5 py-4 xl:col-start-2">
          <p className="m-0 font-semibold text-ink">Busy in the restaurant</p>
          <p className="mt-1 mb-3 text-[0.95rem] text-ink">{state.rush.checks} checks rung up in Clover in the last {state.rush.minutes} minutes. Give online orders more time tonight?</p>
          <div className="flex flex-wrap gap-2">
            <Btn kind="dark" disabled={busy} onClick={() => run({ action: "busy", minutes: 45 })}>45 minutes</Btn>
            <Btn kind="dark" disabled={busy} onClick={() => run({ action: "busy", minutes: 60 })}>60 minutes</Btn>
            <Btn kind="ghost" onClick={() => setRushSeen(state.rush!.checks)}>Not now</Btn>
          </div>
        </section>
      )}

      <section aria-labelledby="orders-title" className="@container xl:col-start-1 xl:row-span-5 xl:row-start-1">
        <div className="mt-2 mb-3 flex items-end justify-between gap-3 px-1">
          <h2 id="orders-title" className="m-0 font-display text-[1.8rem] text-ink">Tonight's orders</h2>
          <p className="m-0 text-[0.86rem] text-ink-soft tabular-nums">{state.orders.length}{owner ? ` · ${cash(sales)}` : ` order${state.orders.length === 1 ? "" : "s"}`}</p>
        </div>
        <div className="mb-3 flex gap-2">
          <Choice label="Show" value={view} onChange={setView} options={[{ value: "todo", label: `To do (${todo.length})` }, { value: "done", label: `Done (${done.length})` }]} />
        </div>
        {shown.length ? (
          <ol className="m-0 grid list-none items-start gap-3 p-0 @min-[700px]:grid-cols-2">
            {shown.map((o) => <OrderCard key={o.id} o={o} owner={owner} run={run} busy={busy} onPrint={onPrint} />)}
          </ol>
        ) : (
          <p className="rounded-xl border border-dashed border-ink/20 px-5 py-8 text-center text-ink-soft">
            {view === "todo" ? "No online orders waiting. New ones show up here by themselves, with a chime." : "Nothing picked up yet tonight."}
          </p>
        )}
      </section>
      <div className="grid items-start gap-4 min-[900px]:grid-cols-2 xl:col-start-2 xl:grid-cols-1">
        <Card title="How soon can orders be ready?" hint={`"As soon as possible" orders and the first pickup time are this far from now. Goes back to normal tomorrow.`}>
          <Choice
            label="Ready in"
            value={live.busyMinutes || 0}
            disabled={busy}
            onChange={(v) => run({ action: "busy", minutes: v })}
            options={[{ value: 0, label: `Normal (${state.pickup.leadMinutes} min)` }, { value: 45, label: "45 min" }, { value: 60, label: "60 min" }]}
          />
          {owner && (
            <>
              <p className="mt-5 mb-2 text-[0.95rem] font-medium text-ink">Most orders for the same 15 minutes</p>
              <Choice
                label="Most orders per 15 minutes"
                value={live.slotLimit || 0}
                disabled={busy}
                onChange={(v) => run({ action: "slotLimit", value: v })}
                options={[{ value: 0, label: "No limit" }, { value: 2, label: "2" }, { value: 3, label: "3" }, { value: 4, label: "4" }, { value: 6, label: "6" }]}
              />
            </>
          )}
        </Card>
        <SoupTonight state={state} run={run} busy={busy} token={token} say={say} onChanged={onChanged} />
        {!owner && <SoldOutTonight state={state} run={run} busy={busy} />}
      </div>
      <ThisPhone token={token} who={owner ? "" : state.who} onSignOut={onSignOut} className="xl:col-start-2" />
    </div>
  );
}

/**
 * Tonight's soup, for the pickup page (the soup of the day and the soup side):
 * a tap on one made before, or a new one, which is kept on the list for next time.
 * Picked again each day. Each soup can have a photo (taken or picked on the tablet, in
 * "Edit the list", or straight from tonight's), so they're easy to tell apart.
 */
function SoupTonight({ state, run, busy, token, say, onChanged }: { state: State; run: Run; busy: boolean; token: string; say: Say; onChanged: () => void }) {
  const { list, tonight, photos = {} } = state.soups ?? { list: [], tonight: "" };
  const [name, setName] = useState("");
  const [editing, setEditing] = useState(false);
  const [all, setAll] = useState(false);
  // The soup whose photo is being sent
  const [sending, setSending] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const forSoup = useRef("");
  const FEW = 8;
  const shown = all || editing ? list : list.slice(0, FEW);
  const photoOf = (s: string) => soupPhotoUrl(s, photos[s.trim().toLowerCase()]);
  async function add(e: FormEvent) {
    e.preventDefault();
    if (name.trim() && (await run({ action: "soup", name }))) setName("");
  }
  const pick = (s: string) => { forSoup.current = s; file.current?.click(); };
  async function save(soup: string, photo: string | null) {
    setSending(soup);
    try {
      const r = await saveSoupPhoto(token, soup, photo);
      say("ok", `Saved: ${r.done}`);
      onChanged();
    } catch (x) {
      say("err", x instanceof Error ? x.message : "The photo didn't save. Try again.");
    } finally {
      setSending("");
    }
  }
  async function picked(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = ""; // the same photo can be picked again
    if (!f || !forSoup.current) return;
    const soup = forSoup.current;
    setSending(soup);
    try {
      await save(soup, await shrinkPhoto(f));
    } catch (x) {
      setSending("");
      say("err", x instanceof Error ? x.message : "That photo couldn't be used. Try another one.");
    }
  }
  const tonightPhoto = tonight ? photoOf(tonight) : "";
  return (
    <Card title="Soup of the day" hint="Shows on the pickup page with the soup of the day and the soup side. Pick it again each day; the soups you've made stay here.">
      <input ref={file} type="file" accept="image/*" className="hidden" onChange={picked} aria-hidden="true" tabIndex={-1} data-testid="soup-photo-file" />
      {tonight ? (
        <div className="mb-4 flex items-center gap-3 rounded-lg bg-gold/15 p-2.5 pr-3.5">
          {tonightPhoto ? (
            <img src={tonightPhoto} alt="" className="size-16 shrink-0 rounded-md object-cover" />
          ) : (
            <button type="button" onClick={() => pick(tonight)} disabled={!!sending} className="grid size-16 shrink-0 cursor-pointer place-items-center rounded-md border border-dashed border-ink/30 bg-white/70 text-ink-soft hover:border-ink hover:text-ink disabled:cursor-wait">
              {sending === tonight ? <IconLoader2 size={22} className="animate-spin" aria-hidden="true" /> : <IconCamera size={24} stroke={1.6} aria-hidden="true" />}
              <span className="sr-only">Add a photo of {tonight}</span>
            </button>
          )}
          <p className="m-0 min-w-0 flex-1 text-[1rem] text-ink">Tonight: <strong className="font-semibold">{tonight}</strong></p>
          <Btn kind="ghost" className="min-h-10 shrink-0 px-3 text-[0.86rem]" disabled={busy} onClick={() => run({ action: "soup.clear" })}>Take it off</Btn>
        </div>
      ) : (
        <p className="mt-0 mb-4 text-[0.95rem] text-ink">Not set for tonight, so the pickup page just says soup.</p>
      )}
      {list.length > 0 && (
        <>
          <ul className="m-0 mb-2 grid list-none grid-cols-2 gap-2.5 p-0 sm:grid-cols-4" aria-label="Soups made before">
            {shown.map((s) => {
              const src = photoOf(s);
              const on = s === tonight;
              return (
                <li key={s} className={cn("overflow-hidden rounded-xl border bg-white", on ? "border-gold-ink ring-2 ring-gold/45" : "border-ink/15")}>
                  {editing ? (
                    <div>
                      <SoupPicture src={src} sending={sending === s} />
                      <p className="m-0 truncate px-2.5 pt-2 text-[0.92rem] font-medium text-ink">{s}</p>
                      <div className="grid justify-items-start px-1 pb-1.5 text-[0.84rem]">
                        <button type="button" disabled={!!sending} onClick={() => pick(s)} className="min-h-9 cursor-pointer px-1.5 font-medium text-gold-ink hover:underline disabled:cursor-wait">
                          {src ? "Change photo" : "Add photo"}<span className="sr-only"> of {s}</span>
                        </button>
                        {src && (
                          <button type="button" disabled={!!sending} onClick={() => save(s, null)} className="min-h-9 cursor-pointer px-1.5 text-ink-soft hover:underline disabled:cursor-wait">
                            Remove photo<span className="sr-only"> of {s}</span>
                          </button>
                        )}
                        <button type="button" disabled={busy} onClick={() => run({ action: "soup.remove", name: s })} aria-label={`Take ${s} off the list`}
                          className="inline-flex min-h-9 cursor-pointer items-center gap-1 px-1.5 text-tomato hover:underline disabled:cursor-wait">
                          <IconX size={14} stroke={2} aria-hidden="true" /> Off the list
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" disabled={busy} aria-pressed={on} onClick={() => !on && run({ action: "soup", name: s })}
                      className="block w-full cursor-pointer text-left disabled:cursor-wait">
                      <SoupPicture src={src} sending={sending === s} />
                      <span className={cn("block truncate px-2.5 py-2 text-[0.92rem] text-ink", on && "font-semibold")}>{s}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="mb-3 flex flex-wrap gap-x-4">
            {!editing && list.length > FEW && (
              <Btn kind="ghost" className="min-h-9 px-0 text-[0.86rem] underline underline-offset-2" onClick={() => setAll((a) => !a)}>{all ? "Fewer" : `All ${list.length} soups`}</Btn>
            )}
            <Btn kind="ghost" className="min-h-9 px-0 text-[0.86rem] underline underline-offset-2" onClick={() => setEditing((v) => !v)}>{editing ? "Done" : "Edit the list"}</Btn>
          </div>
        </>
      )}
      <form onSubmit={add} className="flex gap-2">
        <input className={cn(fieldClass, "min-w-0 flex-1")} aria-label="New soup" placeholder={list.length ? "Or a new one, e.g. Minestrone" : "e.g. Minestrone"} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        <Btn type="submit" kind="dark" className="shrink-0" disabled={busy || !name.trim()}>Set</Btn>
      </form>
    </Card>
  );
}

/** A soup's photo on its tile, or a plain bowl when it has none */
function SoupPicture({ src, sending }: { src: string; sending?: boolean }) {
  return (
    <span className="relative block aspect-[4/3] bg-paper">
      {src ? <img src={src} alt="" loading="lazy" className="size-full object-cover" /> : (
        <span className="grid size-full place-items-center text-ink-soft/60"><IconBowl size={34} stroke={1.3} aria-hidden="true" /></span>
      )}
      {sending && <span className="absolute inset-0 grid place-items-center bg-white/70"><IconLoader2 size={26} className="animate-spin text-ink" aria-label="Saving the photo" /></span>}
    </span>
  );
}

/**
 * Kitchen staff: mark a dish sold out for the rest of tonight (back by itself
 * tomorrow morning). Dishes the owners marked out of stock aren't on the
 * pickup menu at all, so they aren't here; only the owners put those back.
 */
function SoldOutTonight({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const [open, setOpen] = useState(false);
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
    <Card title="Sold out tonight" hint="Ran out of something? Mark it sold out on online orders for the rest of tonight. It's back by itself tomorrow morning.">
      {soldOut.length > 0 ? (
        <ul className="m-0 mb-3 list-none divide-y divide-ink/10 rounded-lg bg-tomato/8 px-3.5 py-0">{soldOut.map(row)}</ul>
      ) : (
        <p className="mt-0 mb-3 text-[0.95rem] text-ink">Everything is available.</p>
      )}
      <Btn kind="light" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "Done" : "Mark a dish sold out"}</Btn>
      {open && (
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
                <h3 className="m-0 font-sans text-[0.76rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">{s.title}</h3>
                <ul className="m-0 list-none divide-y divide-ink/10 p-0">{items.map(row)}</ul>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

/** Keep the screen on, and notifications: set on each phone (and, for kitchen staff, signing out) */
function ThisPhone({ token, who, onSignOut, className }: { token: string; who: string; onSignOut: () => void; className?: string }) {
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
    <Card title="On this phone" hint="These are set on each phone separately." className={className}>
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
        {who && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 pt-4">
            <p className="m-0 text-[0.95rem] text-ink">Signed in as <strong>{who}</strong> (kitchen)</p>
            <Btn kind="light" onClick={() => { if (confirm("Sign out of the kitchen app on this device?")) onSignOut(); }}><IconLogout size={18} stroke={1.6} /> Sign out</Btn>
          </div>
        )}
      </div>
    </Card>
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

function OrderCard({ o, owner, run, busy, onPrint }: { o: Order; owner: boolean; run: Run; busy: boolean; onPrint: (lines: string[]) => void }) {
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
            {l.amount != null && <span className="text-ink-soft tabular-nums">{cash(l.amount)}</span>}
          </li>
        ))}
      </ul>
      {o.notes && <p className="mt-2 mb-0 rounded-lg bg-gold/18 px-3 py-2 text-[0.95rem] text-ink"><strong>Note:</strong> {o.notes}</p>}
      <EmailFlags emailed={o.emailed} confirmation={o.confirmation_sent} />
      <PayFlags o={o} />
      <p className="mt-3 mb-0 flex justify-between border-t border-ink/10 pt-2 text-[0.95rem] text-ink-soft">
        <span>{o.test ? "Test: not charged" : <><strong className="font-semibold text-[#2F7A47]">Paid online</strong>{!owner && " · nothing to collect"}</>}{(o.tip ?? 0) > 0 ? ` · tip ${cash(o.tip!)}` : ""}</span>
        {o.total != null && <strong className="text-ink tabular-nums">{cash(o.total)}</strong>}
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        {o.status === "new" && <Btn kind="gold" disabled={busy} onClick={() => set("ready")} className="flex-1">Ready</Btn>}
        {o.status === "ready" && <Btn kind="dark" disabled={busy} onClick={() => set("picked_up")} className="flex-1">Picked up</Btn>}
        {(o.status === "picked_up" || (owner && o.status === "cancelled")) && <Btn kind="light" disabled={busy} onClick={() => set(o.status === "cancelled" ? "new" : "ready")}>Undo</Btn>}
        <Btn kind="light" aria-expanded={ticket} onClick={() => setTicket((t) => !t)}><IconReceipt size={18} stroke={1.6} /> Ticket</Btn>
      </div>
      {ticket && (
        <div className="mt-3">
          <pre className="m-0 overflow-x-auto rounded-lg bg-paper p-3.5 font-mono text-[0.78rem] leading-relaxed text-ink">{o.ticket.join("\n")}</pre>
          <div className="mt-2 flex flex-wrap justify-between gap-2">
            <Btn kind="light" onClick={() => onPrint(o.ticket)}><IconPrinter size={18} stroke={1.6} /> Print</Btn>
            {owner && o.status !== "cancelled" && o.status !== "picked_up" && (
              <Btn kind="danger" disabled={busy} onClick={() => { if (confirm(o.payment_id ? `Cancel order ${o.number} for ${o.name} and refund ${cash(o.paid ?? o.total ?? 0)} to their card? Call the customer to let them know.` : `Cancel order ${o.number} for ${o.name}? Call the customer to let them know.`)) set("cancelled"); }}>{o.payment_id ? "Cancel and refund" : "Cancel order"}</Btn>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
