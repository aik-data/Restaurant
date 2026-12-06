import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { IconArrowRight, IconCheck, IconLoader2 } from "@tabler/icons-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { D } from "@/lib/data";
import { MAX_GUESTS, requestDishes } from "@/lib/estimate.js";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { timeLabel, toMinutes } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";
import { loadLive } from "@/lib/live";
import { Field, FormMessage, Section, SummaryCard, fieldInvalid, inputClass, previewBlock, scrollUnderHeader, twoDaysOut } from "./form-kit";
import { EVENT_TYPES } from "./order/event-types";

type Fields = { eventType: string; date: string; time: string; guests: string; address: string; name: string; phone: string; email: string; notes: string; website: string };
type Msg = { kind: "ok" | "err"; body: ReactNode } | null;
type Sent = { name: string; email: string; confirmationSent: boolean; eventType: string; date: string; time: string; guests: string; delivery: boolean; address: string; dishes: string[] };

const EMPTY: Fields = { eventType: "", date: "", time: "", guests: "", address: "", name: "", phone: "", email: "", notes: "", website: "" };
const REQUIRED = ["eventType", "date", "guests", "address", "name", "phone", "email"] as const;
const GROUPS: { group: string; items: string[] }[] = requestDishes(D);
const longDay = (ymd: string) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const chip = "inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-[0.92rem] transition-colors";

/**
 * The catering page while catering prices are off (cateringPrices in menu-data.js): a simple
 * request with no prices. The event, the dishes they'd like (ticked from our list), pickup or
 * delivery, and how to reach them. The restaurant replies with a menu and a price. The full
 * price order (OrderBuilder) comes back when the prices are switched on.
 */
export default function CateringRequest({ endpoint }: { endpoint: string }) {
  const [f, setF] = useState<Fields>(EMPTY);
  const [dishes, setDishes] = useState<string[]>([]);
  const [delivery, setDelivery] = useState(false);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<Msg>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const [minDate, setMinDate] = useState<string>();
  useEffect(() => setMinDate(twoDaysOut()), []);
  // Days the kitchen app marked fully booked for catering
  const [booked, setBooked] = useState<string[]>([]);
  useEffect(() => { loadLive().then((l) => l && setBooked(l.blackout)); }, []);
  const fullyBooked = !!f.date && booked.includes(f.date);
  const bookedText = fullyBooked ? `We're fully booked for catering on ${longDay(f.date)}. Please choose another date.` : "";

  const set = (k: keyof Fields) => (v: string) => {
    setF((s) => ({ ...s, [k]: v }));
    if (invalid.has(k)) setInvalid((s) => { const n = new Set(s); n.delete(k); return n; });
  };
  const toggle = (d: string) => setDishes((list) => (list.includes(d) ? list.filter((x) => x !== d) : [...list, d]));
  // A message about the highlighted fields goes once they're all fixed
  useEffect(() => { if (msg?.kind === "err" && invalid.size === 0 && !fullyBooked) setMsg(null); }, [invalid, fullyBooked]); // eslint-disable-line react-hooks/exhaustive-deps

  function previewText() {
    const out = [
      "CATERING REQUEST",
      "Event: " + f.eventType,
      "Date: " + f.date + (f.time ? " at " + f.time : ""),
      "Guests: " + f.guests,
      "Fulfillment: " + (delivery ? "Delivery to " + f.address : "Pickup"),
      "",
      "Dishes they'd like: " + (dishes.length ? dishes.join(", ") : "none picked"),
      "",
      "Name: " + f.name, "Phone: " + f.phone, "Email: " + f.email,
    ];
    if (f.notes) out.push("Notes: " + f.notes);
    return out.join("\n");
  }

  async function submit(e: SyntheticEvent) {
    e.preventDefault();
    setMsg(null);
    const bad = new Set<string>();
    (["eventType", "date", "guests", "name", "phone", "email"] as const).forEach((k) => { if (fieldInvalid(k, f[k])) bad.add(k); });
    if (delivery && !f.address.trim()) bad.add("address");
    if (fullyBooked) bad.add("date");
    setInvalid(bad);
    if (bad.size) {
      setMsg({ kind: "err", body: fullyBooked && bad.size === 1 ? bookedText : "Please fill in the highlighted fields." });
      document.getElementById("f-" + REQUIRED.find((k) => bad.has(k)))?.focus();
      return;
    }
    if (!endpoint || !/^https?:$/.test(window.location.protocol)) {
      setMsg({ kind: "ok", body: <><strong>Preview mode:</strong> email sending isn't connected yet, so nothing was sent. Once it is, the restaurant gets this by email and the customer gets a confirmation:{previewBlock(previewText())}</> });
      return;
    }
    setSending(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ ...f, guests: f.guests.trim(), fulfillment: delivery ? "delivery" : "pickup", address: delivery ? f.address : "", dishes }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setSent({
          name: f.name.trim(), email: f.email.trim(), confirmationSent: data.confirmationSent !== false, eventType: f.eventType, date: f.date, time: f.time,
          guests: f.guests.trim(), delivery, address: f.address.trim(), dishes,
        });
        setF(EMPTY); setDishes([]); setDelivery(false); setInvalid(new Set());
      } else if ((res.status === 400 || res.status === 429) && data.error) {
        setMsg({ kind: "err", body: data.error });
      } else throw new Error("send failed");
    } catch {
      setMsg({ kind: "err", body: <>Sorry, we couldn't send your request right now. Please try again in a minute, or call us at <a href={D.info.phoneHref}>{D.info.phone}</a>.</> });
    } finally {
      setSending(false);
    }
  }

  if (sent) return <RequestSent sent={sent} onAgain={() => setSent(null)} />;

  return (
    <MotionConfig reducedMotion="user">
      <form onSubmit={submit} noValidate className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-[clamp(2.5rem,5vw,4.5rem)] max-[1060px]:grid-cols-1">
        <div className="min-w-0">
          <Section n={1} title="Your event">
            <div className="grid grid-cols-2 gap-x-5 gap-y-4 max-[560px]:grid-cols-1">
              <Field id="f-eventType" label="Event type" invalid={invalid.has("eventType")}>
                <Select value={f.eventType} onValueChange={set("eventType")}>
                  <SelectTrigger id="f-eventType" aria-invalid={invalid.has("eventType") || undefined} className={cn(inputClass, "w-full")}>
                    <SelectValue placeholder="Choose one" />
                  </SelectTrigger>
                  <SelectContent position="popper" className="surface-paper">
                    {EVENT_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field id="f-date" label="Event date" invalid={invalid.has("date")}>
                <Input id="f-date" type="date" min={minDate} value={f.date} onChange={(e) => set("date")(e.target.value)} aria-invalid={invalid.has("date") || fullyBooked || undefined} aria-describedby={fullyBooked ? "f-date-booked" : undefined} className={inputClass} required />
                {fullyBooked && <p id="f-date-booked" className="m-0 text-[0.86rem] leading-snug text-tomato">{bookedText}</p>}
              </Field>
              <Field id="f-guests" label="Number of guests" invalid={invalid.has("guests")}>
                <Input id="f-guests" type="number" inputMode="numeric" min={1} max={MAX_GUESTS} value={f.guests} onChange={(e) => set("guests")(e.target.value)} aria-invalid={invalid.has("guests") || undefined} className={inputClass} required />
              </Field>
              <Field id="f-time" label="Serving time" optional>
                <Input id="f-time" type="time" value={f.time} onChange={(e) => set("time")(e.target.value)} className={inputClass} />
              </Field>
            </div>
          </Section>

          <Section n={2} title="What you'd like" optional>
            <p className="mt-0 mb-5 max-w-[560px] text-[0.95rem] text-ink-soft">Tap any dishes that sound good. We'll put together a menu and a price for your group.</p>
            <div className="grid gap-5">
              {GROUPS.map((g) => (
                <div key={g.group} role="group" aria-label={g.group}>
                  <h3 className="m-0 mb-2.5 font-sans text-[0.78rem] font-semibold tracking-[0.12em] text-faint uppercase">{g.group}</h3>
                  <div className="flex flex-wrap gap-2">
                    {g.items.map((d) => {
                      const on = dishes.includes(d);
                      return (
                        <button key={d} type="button" aria-pressed={on} onClick={() => toggle(d)} className={cn(chip, on ? "border-ink bg-ink text-cream" : "border-ink/15 bg-white text-ink hover:border-ink")}>
                          {on && <IconCheck size={15} stroke={2.5} aria-hidden="true" />}{d}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </Section>

          <Section n={3} title="Pickup or delivery">
            <RadioGroup
              value={delivery ? "delivery" : "pickup"}
              onValueChange={(v) => {
                setDelivery(v === "delivery");
                if (v === "pickup" && invalid.has("address")) setInvalid((s) => { const n = new Set(s); n.delete("address"); return n; });
              }}
              className="mb-2 flex flex-wrap gap-x-8 gap-y-3"
              aria-label="Pickup or delivery"
            >
              {[{ v: "pickup", label: "Pickup at the restaurant" }, { v: "delivery", label: "Delivery", note: "(Tehachapi area)" }].map((opt) => (
                <Label key={opt.v} htmlFor={`ful-${opt.v}`} className="cursor-pointer gap-2.5 text-[0.98rem] font-medium">
                  <RadioGroupItem id={`ful-${opt.v}`} value={opt.v} className="size-[18px] border-ink/40 bg-white text-ink [&_svg]:fill-ink" />
                  <span>{opt.label} {opt.note && <span className="font-normal text-faint">{opt.note}</span>}</span>
                </Label>
              ))}
            </RadioGroup>
            <AnimatePresence initial={false}>
              {delivery && (
                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.4 }} className="overflow-hidden">
                  <div className="pt-4">
                    <Field id="f-address" label="Delivery address" invalid={invalid.has("address")}>
                      <Input id="f-address" type="text" autoComplete="street-address" value={f.address} onChange={(e) => set("address")(e.target.value)} aria-invalid={invalid.has("address") || undefined} className={inputClass} />
                    </Field>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </Section>

          <Section n={4} title="Your contact info">
            <div className="grid grid-cols-2 gap-x-5 gap-y-4 max-[560px]:grid-cols-1">
              <Field id="f-name" label="Name" invalid={invalid.has("name")}>
                <Input id="f-name" type="text" autoComplete="name" value={f.name} onChange={(e) => set("name")(e.target.value)} aria-invalid={invalid.has("name") || undefined} className={inputClass} required />
              </Field>
              <Field id="f-phone" label="Phone" invalid={invalid.has("phone")}>
                <Input id="f-phone" type="tel" autoComplete="tel" value={f.phone} onChange={(e) => set("phone")(e.target.value)} aria-invalid={invalid.has("phone") || undefined} className={inputClass} required />
              </Field>
              <Field id="f-email" label="Email" invalid={invalid.has("email")} className="col-span-full">
                <Input id="f-email" type="email" autoComplete="email" value={f.email} onChange={(e) => set("email")(e.target.value)} aria-invalid={invalid.has("email") || undefined} className={inputClass} required />
              </Field>
              <Field id="f-notes" label="Anything else we should know?" optional className="col-span-full">
                <Textarea id="f-notes" rows={3} value={f.notes} onChange={(e) => set("notes")(e.target.value)} placeholder="e.g. a budget per person, buffet or boxed lunches, 4 vegetarians, one nut allergy" className={cn(inputClass, "min-h-24 py-3")} />
              </Field>
            </div>
          </Section>
        </div>

        <SummaryCard title="Your request">
          <dl className="m-0 mb-5 grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-[0.95rem]">
            <dt className="text-muted-foreground">Event</dt><dd className="m-0 text-cream">{f.eventType || "—"}</dd>
            <dt className="text-muted-foreground">Date</dt><dd className="m-0 text-cream">{f.date ? longDay(f.date) : "—"}</dd>
            <dt className="text-muted-foreground">Guests</dt><dd className="m-0 text-cream tabular-nums">{f.guests || "—"}</dd>
            <dt className="text-muted-foreground">Dishes</dt><dd className="m-0 text-cream">{dishes.length ? dishes.join(", ") : "We'll suggest some"}</dd>
          </dl>
          <div className="mb-4"><FormMessage msg={msg} /></div>
          <Button type="submit" className="w-full" disabled={sending}>
            {sending ? <><IconLoader2 className="animate-spin" size={18} /> Sending…</> : <>Send request <IconArrowRight size={18} stroke={1.5} /></>}
          </Button>
          <p className="mt-3 mb-0 text-[0.8rem] text-faint">Nothing to pay now. We'll call or email you within one business day with a menu and a price.</p>
        </SummaryCard>

        {/* Spam trap: hidden from people, bots fill it in and get ignored */}
        <div className="absolute -left-[10000px] h-px w-px overflow-hidden" aria-hidden="true">
          <label>Leave this empty <input type="text" name="website" tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => set("website")(e.target.value)} /></label>
        </div>
      </form>
    </MotionConfig>
  );
}

/** After sending: thank you and what happens next, at the top of the page */
function RequestSent({ sent, onAgain }: { sent: Sent; onAgain: () => void }) {
  const top = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (top.current) scrollUnderHeader(top.current, 24);
    heading.current?.focus({ preventScroll: true });
  }, []);
  const when = longDay(sent.date) + (sent.time ? ` at ${timeLabel(toMinutes(sent.time))}` : "");
  const first = sent.name.split(/\s+/)[0];
  return (
    <motion.div ref={top} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="mx-auto max-w-[720px]">
      <div role="status">
        <p className="mb-2 flex items-center gap-2 text-[0.85rem] font-semibold tracking-[0.14em] text-gold-ink uppercase"><IconCheck size={18} stroke={2.5} aria-hidden="true" /> Catering request sent</p>
        <h2 ref={heading} tabIndex={-1} className="mb-3 text-[clamp(2.2rem,4vw,3rem)] outline-none">Thank you{first ? `, ${first}` : ""}!</h2>
        <p className="mt-0 mb-6 text-[1.1rem] text-ink-soft">
          {sent.confirmationSent && <>We emailed a copy to {sent.email}. </>}
          We'll call or email you within one business day to plan your menu and give you a price. Nothing to pay now.
        </p>
      </div>
      <dl className="m-0 mb-8 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 border-t border-border pt-4 text-ink-soft">
        <dt className="font-semibold text-ink">Event</dt><dd className="m-0">{sent.eventType}, {when}</dd>
        <dt className="font-semibold text-ink">Guests</dt><dd className="m-0 tabular-nums">{sent.guests}</dd>
        <dt className="font-semibold text-ink">{sent.delivery ? "Delivery" : "Pickup"}</dt><dd className="m-0">{sent.delivery ? sent.address : `At the restaurant, ${D.info.address}`}</dd>
        {sent.dishes.length > 0 && <><dt className="font-semibold text-ink">Dishes</dt><dd className="m-0">{sent.dishes.join(", ")}</dd></>}
      </dl>
      <Button type="button" onClick={onAgain}>Send another request</Button>
    </motion.div>
  );
}
