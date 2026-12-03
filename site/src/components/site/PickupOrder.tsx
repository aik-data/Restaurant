import { useEffect, useMemo, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { AnimatePresence, MotionConfig, motion, useInView } from "motion/react";
import { IconArrowRight, IconCheck, IconLeaf, IconLoader2, IconStarFilled } from "@tabler/icons-react";
import { D } from "@/lib/data";
import { pickupMenu, pickupSlots, pickupTotals } from "@/lib/pickup.js";
import { loadLive, type Live } from "@/lib/live";
import { backendUrl } from "@/lib/endpoint";
import { clearDraft, loadDraft, saveDraft } from "@/lib/draft";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { cash, money } from "@/lib/format";
import { asset, cn } from "@/lib/utils";
import { Field, FormMessage, Section, Stepper, SummaryCard, fieldInvalid, inputClass } from "./form-kit";
import { MobileTotal } from "./order/EstimateCard";

const DRAFT_KEY = "perfetto-pickup-draft";
type Tip = { kind: "percent" | "amount" | "none"; value: number };
type Msg = { kind: "ok" | "err"; body: ReactNode; cause?: string } | null;
type Done = {
  number: string; pickupLabel: string; readyText: string; test: boolean; confirmationSent: boolean;
  lines: { name: string; qty: number; amount: number }[]; subtotal: number; tax: number; tip: number; tipLabel: string; total: number; ticket: string[];
};
const blank = { name: "", phone: "", email: "", notes: "", website: "" };
const CLOSED_TITLE: Record<string, string> = {
  paused: "Online ordering is paused tonight.",
  full: "Tonight's pickup times are all taken.",
  done: "Online ordering is closed for tonight.",
  closed: "We're closed today.",
};

/**
 * Online pickup ordering: pick dishes, a pickup time and a tip, and send.
 * Sold-out dishes, paused nights, busy mode and tonight's special come from
 * the kitchen app (lib/live.ts). The backend checks every order again.
 * In test mode no card is charged; with Clover connected, "Pay" will go to
 * Clover's payment page.
 */
export default function PickupOrder() {
  const [live, setLive] = useState<Live | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [cart, setCart] = useState<Record<string, number>>({});
  const [time, setTime] = useState("");
  const [f, setF] = useState(blank);
  const [tip, setTip] = useState<Tip>({ kind: "percent", value: 15 });
  const [customTip, setCustomTip] = useState("");
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<Msg>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const draftReady = useRef(false);
  const summaryRef = useRef<HTMLElement>(null);
  const summaryInView = useInView(summaryRef, { amount: 0.1 });
  const hasBackend = !!backendUrl("pickup");

  // Live settings now and every minute; the clock moves the pickup times along
  useEffect(() => {
    let alive = true;
    const refresh = (fresh: boolean) => loadLive(fresh).then((l) => { if (alive) { setLive(l); setLoaded(true); setNow(new Date()); } });
    refresh(false);
    const id = window.setInterval(() => refresh(true), 60_000);
    return () => { alive = false; window.clearInterval(id); };
  }, []);

  // A cart and details from earlier on this device
  useEffect(() => {
    const d = loadDraft<{ cart: Record<string, number>; f: typeof blank }>(DRAFT_KEY);
    if (d) { setCart(d.cart || {}); setF({ ...blank, ...d.f, website: "" }); }
    draftReady.current = true;
  }, []);
  useEffect(() => {
    if (!draftReady.current || done) return;
    const id = window.setTimeout(() => {
      const empty = !Object.values(cart).some((q) => q > 0) && !f.name && !f.phone && !f.email && !f.notes;
      if (empty) clearDraft(DRAFT_KEY); else saveDraft(DRAFT_KEY, { cart, f: { ...f, website: "" } });
    }, 400);
    return () => window.clearTimeout(id);
  }, [cart, f, done]);

  const menu = useMemo(() => pickupMenu(D, live), [live]);
  const slots = useMemo(() => pickupSlots(D, live, now), [live, now]);
  const items = Object.entries(cart).filter(([, q]) => q > 0).map(([id, qty]) => ({ id, qty }));
  const totals = pickupTotals(D, live, items, tip);
  const itemCount = items.reduce((n, i) => n + i.qty, 0);
  const testMode = !live || live.pickupMode !== "live";

  // A dish the kitchen just marked sold out comes out of the cart, with a note
  useEffect(() => {
    const byId = new Map<string, MenuItem>((menu as { items: MenuItem[] }[]).flatMap((s) => s.items).map((it) => [it.id, it]));
    const gone = Object.keys(cart).filter((id) => cart[id] > 0 && (!byId.get(id) || byId.get(id)!.soldOut));
    if (!gone.length || !loaded) return;
    setCart((c) => { const n = { ...c }; gone.forEach((id) => delete n[id]); return n; });
    const names = gone.map((id) => byId.get(id)?.name).filter(Boolean);
    setMsg({ kind: "err", body: names.length ? `Sorry, ${names.join(" and ")} ${names.length > 1 ? "are" : "is"} sold out, so we took ${names.length > 1 ? "them" : "it"} out of your order.` : "A dish in your order is no longer available tonight, so we took it out." });
  }, [menu, cart, loaded]);

  // A chosen time that has passed or filled up is cleared
  useEffect(() => {
    if (time && !slots.slots.some((s: { time: string; full: boolean }) => s.time === time && !s.full)) setTime("");
  }, [slots, time]);

  const set = (k: keyof typeof blank) => (v: string) => {
    setF((s) => ({ ...s, [k]: v }));
    if (invalid.has(k)) setInvalid((s) => { const n = new Set(s); n.delete(k); return n; });
  };
  const setQty = (id: string, qty: number) => {
    setCart((c) => ({ ...c, [id]: qty }));
    if (msg?.cause === "items") setMsg(null);
  };

  async function submit(e: SyntheticEvent) {
    e.preventDefault();
    setMsg(null);
    const bad = new Set<string>();
    (["name", "phone", "email"] as const).forEach((k) => { if (fieldInvalid(k, f[k])) bad.add(k); });
    if (!time) bad.add("time");
    setInvalid(bad);
    if (!items.length) {
      setMsg({ kind: "err", body: "Add at least one dish to your order.", cause: "items" });
      document.getElementById("pickup-menu")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (totals.problems.length) { setMsg({ kind: "err", body: totals.problems[0] }); return; }
    if (bad.size) {
      setMsg({ kind: "err", body: bad.has("time") && bad.size === 1 ? "Choose a pickup time." : "Please fill in the highlighted fields." });
      const first = ["time", "name", "phone", "email"].find((k) => bad.has(k));
      document.getElementById(first === "time" ? "pickup-times" : "p-" + first)?.focus();
      return;
    }
    if (!hasBackend) {
      setMsg({ kind: "ok", body: <><strong>Preview mode:</strong> online ordering isn't connected on this copy of the site, so nothing was sent.</> });
      return;
    }

    setSending(true);
    try {
      const res = await fetch(backendUrl("pickup"), {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ items, pickupTime: time, tip, ...f }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.number) {
        setDone(body);
        setCart({});
        setTime("");
        clearDraft(DRAFT_KEY);
        window.scrollTo({ top: 0, behavior: "smooth" });
        loadLive(true).then(setLive);
      } else if (res.status === 400 && body.error) {
        setMsg({ kind: "err", body: body.error });
        loadLive(true).then(setLive); // something changed: sold out, a time filled up
      } else throw new Error("send failed");
    } catch {
      setMsg({ kind: "err", body: <>Sorry, we couldn't place your order right now. Please call us at <a href={D.info.phoneHref}>{D.info.phone}</a>.</> });
    } finally {
      setSending(false);
    }
  }

  if (done) return <Confirmation done={done} onAgain={() => setDone(null)} />;

  const closedNotice = loaded && !slots.open;

  return (
    <MotionConfig reducedMotion="user">
      <form onSubmit={submit} noValidate className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-[clamp(2.5rem,5vw,4.5rem)] max-[1060px]:grid-cols-1">
        <div>
          {closedNotice && (
            <div role="status" className="mb-8 rounded-md border border-tomato/35 bg-[#FFF4F1] px-5 py-4 text-ink">
              <strong className="font-semibold">{CLOSED_TITLE[slots.reason] || CLOSED_TITLE.closed}</strong>{" "}
              {slots.message.match(/Online ordering opens again[^.]*\./)?.[0] ?? ""} You can still call us at{" "}
              <a className="whitespace-nowrap underline underline-offset-2" href={D.info.phoneHref}>{D.info.phone}</a>.
            </div>
          )}

          <Section n={1} title="Choose your dishes">
            <div id="pickup-menu" className="scroll-mt-[calc(var(--header-h)+20px)]">
              <nav aria-label="Menu sections" className="mb-6 flex flex-wrap gap-2">
                {menu.map((s: { id: string; title: string }) => (
                  <a key={s.id} href={`#pm-${s.id}`} className="rounded-full border border-ink/15 bg-white px-3.5 py-1.5 text-[0.86rem] text-ink no-underline transition-colors hover:border-ink">{s.title}</a>
                ))}
              </nav>
              {menu.map((s: { id: string; title: string; items: MenuItem[] }) => (
                <div key={s.id} id={`pm-${s.id}`} className="mt-8 scroll-mt-[calc(var(--header-h)+20px)] first:mt-0">
                  <h3 className={cn("kicker mb-1", s.id === "special" && "text-tomato")}>{s.title}</h3>
                  {s.items.map((it) => (
                    <DishRow key={it.id} it={it} qty={cart[it.id] ?? 0} onQty={(q) => setQty(it.id, q)} />
                  ))}
                </div>
              ))}
            </div>
          </Section>

          <Section n={2} title="Pickup time">
            {loaded && slots.open ? (
              <>
                <p className="mt-0 mb-4 text-[0.95rem] text-ink-soft">
                  Today at {D.info.address}. Orders are ready in {slots.readyText}.
                </p>
                <div id="pickup-times" tabIndex={-1} role="radiogroup" aria-label="Pickup time" className={cn("grid grid-cols-[repeat(auto-fill,minmax(98px,1fr))] gap-2 rounded-lg outline-none", invalid.has("time") && "ring-2 ring-tomato/50 ring-offset-4 ring-offset-paper")}>
                  {slots.slots.map((s: { time: string; label: string; full: boolean }) => (
                    <button
                      key={s.time}
                      type="button"
                      role="radio"
                      aria-checked={time === s.time}
                      disabled={s.full}
                      onClick={() => { setTime(s.time); setInvalid((v) => { const n = new Set(v); n.delete("time"); return n; }); }}
                      className={cn(
                        "min-h-11 rounded-full border border-ink/20 bg-white px-3 text-[0.93rem] font-medium tabular-nums text-ink transition-colors hover:border-ink disabled:cursor-not-allowed disabled:opacity-40",
                        time === s.time && "border-ink bg-ink text-cream hover:border-ink"
                      )}
                    >
                      {s.full ? `${s.label} · full` : s.label}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <p className="m-0 text-[0.95rem] text-ink-soft">{loaded ? slots.message : "Checking tonight's pickup times…"}</p>
            )}
          </Section>

          <Section n={3} title="Your details">
            <div className="grid grid-cols-2 gap-x-5 gap-y-4 max-[560px]:grid-cols-1">
              <Field id="p-name" label="Name" invalid={invalid.has("name")}>
                <Input id="p-name" type="text" autoComplete="name" value={f.name} onChange={(e) => set("name")(e.target.value)} aria-invalid={invalid.has("name") || undefined} className={inputClass} />
              </Field>
              <Field id="p-phone" label="Phone" invalid={invalid.has("phone")}>
                <Input id="p-phone" type="tel" autoComplete="tel" value={f.phone} onChange={(e) => set("phone")(e.target.value)} aria-invalid={invalid.has("phone") || undefined} className={inputClass} />
              </Field>
              <Field id="p-email" label="Email" invalid={invalid.has("email")} className="col-span-full">
                <Input id="p-email" type="email" autoComplete="email" value={f.email} onChange={(e) => set("email")(e.target.value)} aria-invalid={invalid.has("email") || undefined} className={inputClass} />
              </Field>
              <Field id="p-notes" label="Notes for the kitchen" optional className="col-span-full">
                <Textarea id="p-notes" rows={2} value={f.notes} onChange={(e) => set("notes")(e.target.value)} placeholder="e.g. dressing on the side, no onions" className={cn(inputClass, "min-h-20 py-3")} />
              </Field>
            </div>
          </Section>
        </div>

        <SummaryCard ref={summaryRef} title="Your order">
          <ul className="m-0 mb-3 max-h-[300px] list-none overflow-auto p-0 text-[0.92rem]" aria-live="polite">
            {totals.lines.length ? (
              totals.lines.map((l: { id: string; name: string; qty: number; amount: number }) => (
                <li key={l.id} className="flex justify-between gap-4 border-b border-border py-2">
                  <span><span className="tabular-nums text-faint">{l.qty} ×</span> {l.name}</span>
                  <span className="whitespace-nowrap text-gold-2 tabular-nums">{cash(l.amount)}</span>
                </li>
              ))
            ) : (
              <li className="text-faint italic">Add dishes to start your order.</li>
            )}
          </ul>
          <dl className="m-0 grid grid-cols-[1fr_auto] gap-y-1.5 text-[0.9rem] text-muted-foreground">
            <dt>Subtotal</dt><dd className="m-0 text-right tabular-nums">{cash(totals.subtotal)}</dd>
            <dt>Tax ({(D.pickup.taxRate * 100).toFixed(2).replace(/0$/, "")}%)</dt><dd className="m-0 text-right tabular-nums">{cash(totals.tax)}</dd>
            <dt>{totals.tipLabel}</dt><dd className="m-0 text-right tabular-nums">{cash(totals.tip)}</dd>
          </dl>
          <fieldset className="m-0 mt-4 border-0 p-0">
            <legend className="mb-2 p-0 text-[0.78rem] font-semibold tracking-[0.12em] text-muted-foreground uppercase">Add a tip</legend>
            <div className="flex flex-wrap gap-2">
              {[{ label: "No tip", t: { kind: "none", value: 0 } as Tip }, ...D.pickup.tipPercents.map((p) => ({ label: `${p}%`, t: { kind: "percent", value: p } as Tip })), { label: "Other", t: { kind: "amount", value: Number(customTip) || 0 } as Tip }].map((o) => {
                const on = tip.kind === o.t.kind && (o.t.kind !== "percent" || tip.value === o.t.value);
                return (
                  <button key={o.label} type="button" aria-pressed={on} onClick={() => setTip(o.t)} className={cn("min-h-10 rounded-full border border-cream/25 px-3.5 text-[0.88rem] text-cream transition-colors hover:border-cream/60", on && "border-gold bg-gold text-[#1A120B] hover:border-gold")}>
                    {o.label}
                  </button>
                );
              })}
            </div>
            {tip.kind === "amount" && (
              <label className="mt-3 flex items-center gap-2 text-[0.9rem] text-muted-foreground">
                Tip amount $
                <Input type="number" inputMode="decimal" min={0} step="0.01" value={customTip} onChange={(e) => { setCustomTip(e.target.value); setTip({ kind: "amount", value: Number(e.target.value) || 0 }); }} className="h-10 w-28 border-cream/25 bg-transparent text-cream" aria-label="Tip amount in dollars" />
              </label>
            )}
          </fieldset>
          <div className="mt-4 flex items-baseline justify-between border-t border-cream/30 pt-3.5 text-[0.8rem] tracking-[0.18em] text-muted-foreground uppercase">
            <span>Total</span>
            <strong className="font-display text-[2.4rem] font-light tracking-normal text-cream tabular-nums">{cash(totals.total)}</strong>
          </div>
          {testMode && (
            <p className="my-4 rounded-md bg-gold/12 px-3.5 py-3 text-[0.84rem] leading-normal text-cream">
              <strong className="font-semibold text-gold-2">Test mode:</strong> online payment isn't connected yet, so no card is charged. Orders go to the restaurant marked TEST.
            </p>
          )}
          <Button type="submit" className="w-full" disabled={sending || closedNotice}>
            {sending ? (<><IconLoader2 className="animate-spin" size={18} /> Placing your order…</>) : (<>{testMode ? "Place test order" : "Pay and place order"} <IconArrowRight size={18} stroke={1.5} /></>)}
          </Button>
          <p className="mt-3 mb-0 text-[0.8rem] text-faint">
            {itemCount ? `${itemCount} item${itemCount === 1 ? "" : "s"} · ` : ""}Prefer to order by phone? Call <a className="whitespace-nowrap text-cream underline underline-offset-2" href={D.info.phoneHref}>{D.info.phone}</a>
          </p>
          <p className="mt-2 mb-0 text-[0.8rem] text-faint">
            See our <a className="text-cream underline underline-offset-2" href={asset("privacy")}>privacy policy</a> and{" "}
            <a className="text-cream underline underline-offset-2" href={asset("terms")}>terms</a>.
          </p>
          <FormMessage msg={msg} />
        </SummaryCard>

        <div className="absolute -left-[10000px] h-px w-px overflow-hidden" aria-hidden="true">
          <label>Leave this empty <input type="text" name="website" tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => set("website")(e.target.value)} /></label>
        </div>

        <MobileTotal total={totals.total} show={itemCount > 0 && !summaryInView} onReview={() => summaryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} />
      </form>
    </MotionConfig>
  );
}

type MenuItem = { id: string; name: string; desc: string; price: number; veg: boolean; soldOut: boolean; special?: boolean };

function DishRow({ it, qty, onQty }: { it: MenuItem; qty: number; onQty: (q: number) => void }) {
  return (
    <div className={cn("grid grid-cols-[1fr_auto] items-center gap-4 border-b border-border py-3", it.soldOut && "opacity-55")}>
      <div>
        <p className="m-0 text-[1.02rem] font-medium text-ink">
          {it.special && <IconStarFilled size={13} className="mr-1.5 inline align-[-1px] text-gold-ink" aria-hidden="true" />}
          {it.name}
          {it.veg && <IconLeaf size={15} stroke={1.6} className="ml-1.5 inline align-[-2px] text-veg" aria-label="vegetarian" />}
          <span className="ml-2 font-normal text-ink-soft tabular-nums">{money(it.price)}</span>
        </p>
        {it.desc && <p className="mt-0.5 mb-0 max-w-[48ch] text-[0.88rem] leading-snug text-ink-soft">{it.desc}</p>}
      </div>
      {it.soldOut ? (
        <span className="rounded-full bg-paper-2 px-3 py-1.5 text-[0.78rem] font-semibold tracking-[0.06em] text-ink-soft uppercase">Sold out</span>
      ) : qty > 0 ? (
        <Stepper label={`${it.name} quantity`} value={qty} max={D.pickup.maxQty} onChange={onQty} />
      ) : (
        <button type="button" onClick={() => onQty(1)} className="min-h-10 rounded-full border border-ink/25 bg-white px-4 text-[0.9rem] font-medium text-ink transition-colors hover:border-ink" aria-label={`Add ${it.name}`}>
          Add
        </button>
      )}
    </div>
  );
}

function Confirmation({ done, onAgain }: { done: Done; onAgain: () => void }) {
  return (
    <AnimatePresence>
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="mx-auto grid max-w-[900px] grid-cols-[minmax(0,1fr)_320px] gap-10 max-[860px]:grid-cols-1">
        <div role="status">
          <p className="mb-2 flex items-center gap-2 text-[0.85rem] font-semibold tracking-[0.14em] text-gold-ink uppercase"><IconCheck size={18} stroke={2.5} /> Order placed{done.test ? " (test)" : ""}</p>
          <h2 className="mb-3 text-[clamp(2.2rem,4vw,3rem)]">Order {done.number} is in.</h2>
          <p className="mt-0 mb-6 text-[1.1rem] text-ink-soft">
            Pick it up at <strong className="font-semibold text-ink">{done.pickupLabel}</strong> today at {D.info.address}. It'll be ready in {done.readyText}.
            {done.confirmationSent ? " A confirmation is on its way to your email, and we'll email you again when it's ready." : ""}
          </p>
          {done.test && <p className="mb-6 rounded-md border border-gold-ink/30 bg-white px-4 py-3 text-[0.92rem] text-ink-soft"><strong className="text-ink">Test order:</strong> no card was charged. The restaurant got it marked TEST.</p>}
          <ul className="m-0 mb-4 list-none border-t border-border p-0">
            {done.lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-4 border-b border-border py-2.5"><span>{l.qty} × {l.name}</span><span className="tabular-nums">{cash(l.amount)}</span></li>
            ))}
          </ul>
          <dl className="m-0 mb-8 grid grid-cols-[1fr_auto] gap-y-1 text-ink-soft">
            <dt>Subtotal</dt><dd className="m-0 text-right tabular-nums">{cash(done.subtotal)}</dd>
            <dt>Tax</dt><dd className="m-0 text-right tabular-nums">{cash(done.tax)}</dd>
            <dt>{done.tipLabel}</dt><dd className="m-0 text-right tabular-nums">{cash(done.tip)}</dd>
            <dt className="font-semibold text-ink">Total</dt><dd className="m-0 text-right font-semibold text-ink tabular-nums">{cash(done.total)}</dd>
          </dl>
          <div className="flex flex-wrap gap-3">
            <Button type="button" onClick={onAgain}>Start another order</Button>
            <a href={D.info.phoneHref} className="inline-flex min-h-11 items-center rounded-full border border-ink/25 px-5 text-ink no-underline hover:border-ink">Call {D.info.phone}</a>
          </div>
        </div>
        <aside aria-label="Kitchen ticket">
          <p className="mb-2 text-[0.78rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">What prints in the kitchen</p>
          <pre className="m-0 overflow-x-auto rounded-md bg-white p-4 font-mono text-[0.78rem] leading-relaxed text-ink shadow-[0_20px_40px_-30px_rgb(28_22_18/.45)]">{done.ticket.join("\n")}</pre>
        </aside>
      </motion.div>
    </AnimatePresence>
  );
}
