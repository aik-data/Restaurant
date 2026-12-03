import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { IconCheck } from "@tabler/icons-react";
import { AnimatePresence, MotionConfig, motion, useInView } from "motion/react";
import { D } from "@/lib/data";
import { MAX_GUESTS } from "@/lib/estimate.js";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { timeLabel, toMinutes } from "@/lib/pickup.js";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadLive } from "@/lib/live";
import { Field, Section, fieldInvalid, inputClass, previewBlock, scrollUnderHeader, twoDaysOut } from "./form-kit";
import DraftNotice from "./DraftNotice";
import { useCateringOrder, type Fields, type Fulfillment } from "./order/useCateringOrder";
import PackagePicker, { EASE, checkboxClass } from "./order/PackagePicker";
import TrayPicker from "./order/TrayPicker";
import EstimateCard, { MobileTotal } from "./order/EstimateCard";

const EVENT_TYPES = ["Office lunch / meeting", "Wedding / rehearsal dinner", "Team dinner / banquet", "Church / community event", "Birthday / graduation", "Holiday party", "Other"];
const REQUIRED = ["eventType", "date", "guests", "address", "name", "phone", "email"] as const;

type Msg = { kind: "ok" | "err"; body: ReactNode; cause?: "fields" | "picks" | "food" } | null;
/** What was sent, for the thank-you screen (the form itself is cleared) */
type Sent = { name: string; email: string; confirmationSent: boolean; eventType: string; date: string; time: string; guests: number; delivery: boolean; address: string; total: number; hasFood: boolean };

/**
 * The catering order page: event details, a package with dishes picked from
 * the menu, trays and drinks, pickup or delivery, and contact info, with a
 * live estimate. Sends to the email Worker, or shows a preview until it's
 * set up. The order itself lives in useCateringOrder (with a saved draft);
 * this file handles checking and sending it.
 */
export default function OrderBuilder({ endpoint }: { endpoint: string }) {
  const o = useCateringOrder();
  const { f, r } = o;
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [incomplete, setIncomplete] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<Msg>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const [minDate, setMinDate] = useState<string>();
  const summaryRef = useRef<HTMLElement>(null);
  const summaryInView = useInView(summaryRef, { amount: 0.1 });

  useEffect(() => setMinDate(twoDaysOut()), []);
  // Days the kitchen app marked fully booked for catering
  const [booked, setBooked] = useState<string[]>([]);
  useEffect(() => { loadLive().then((l) => l && setBooked(l.blackout)); }, []);
  const fullyBooked = !!f.date && booked.includes(f.date);
  const bookedText = fullyBooked
    ? `We're fully booked for catering on ${new Date(f.date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}. Please choose another date, or call us.`
    : "";

  const set = (k: keyof Fields) => (v: string) => {
    o.setF((s) => ({ ...s, [k]: v }));
    if (invalid.has(k)) setInvalid((s) => { const n = new Set(s); n.delete(k); return n; });
  };
  const choosePackage = (id: string) => {
    o.choosePackage(id);
    setIncomplete(new Set());
  };

  // Once a group is complete, drop its red "incomplete" mark
  useEffect(() => {
    if (!incomplete.size) return;
    const open = new Set(r.problems.map((p) => p.group));
    const next = new Set([...incomplete].filter((g) => open.has(g)));
    if (next.size !== incomplete.size) setIncomplete(next);
  }, [r, incomplete]);

  // An error message goes away once its cause is fixed
  useEffect(() => {
    if (msg?.kind !== "err" || !msg.cause) return;
    const fixed =
      (msg.cause === "fields" && invalid.size === 0) ||
      (msg.cause === "picks" && r.problems.length === 0) ||
      (msg.cause === "food" && (r.hasFood || f.notes.trim() !== ""));
    if (fixed) setMsg(null);
  }, [msg, invalid, r, f.notes]);

  function startOver() {
    o.reset();
    setInvalid(new Set());
    setIncomplete(new Set());
    setMsg(null);
  }

  function previewText() {
    const out = [
      "CATERING REQUEST",
      "Event: " + f.eventType,
      "Date: " + f.date + (f.time ? " at " + f.time : ""),
      "Guests: " + r.guests,
      "Fulfillment: " + (r.delivery ? "Delivery to " + f.address : "Pickup"),
      "",
      "Order:",
    ];
    r.lines.forEach((l) => out.push(l.sub ? "      · " + l.label : "  - " + l.label + ": " + money(l.amount ?? 0)));
    out.push("Estimated total: " + money(r.total), "", "Name: " + f.name, "Phone: " + f.phone, "Email: " + f.email);
    if (f.notes) out.push("Notes: " + f.notes);
    return out.join("\n");
  }

  async function submit(e: SyntheticEvent) {
    e.preventDefault();
    setMsg(null);
    const bad = new Set<string>();
    (["eventType", "date", "guests", "name", "phone", "email"] as const).forEach((k) => { if (fieldInvalid(k, f[k])) bad.add(k); });
    if (o.fulfillment === "delivery" && !f.address.trim()) bad.add("address");
    if (fullyBooked) bad.add("date");
    setInvalid(bad);
    if (bad.size) {
      setMsg({ kind: "err", body: fullyBooked && bad.size === 1 ? bookedText : "Please fill in the highlighted fields.", cause: "fields" });
      document.getElementById("f-" + REQUIRED.find((k) => bad.has(k)))?.focus();
      return;
    }
    if (!r.hasFood && !f.notes.trim()) {
      setMsg({ kind: "err", body: "Choose a package or trays, or describe what you'd like in the notes.", cause: "food" });
      return;
    }
    if (r.problems.length) {
      setIncomplete(new Set(r.problems.map((p) => p.group)));
      setMsg({ kind: "err", body: r.problems[0].message, cause: "picks" });
      document.querySelector(`[data-group="${r.problems[0].group}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    if (!endpoint || !/^https?:$/.test(window.location.protocol)) {
      setMsg({
        kind: "ok",
        body: (
          <>
            <strong>Preview mode:</strong> email sending isn't connected yet, so nothing was sent. Once it is, the restaurant gets this by email and the customer gets a
            confirmation:
            {previewBlock(previewText())}
          </>
        ),
      });
      return;
    }

    setSending(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(o.order),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        // A thank-you screen at the top of the page: clearing this long form would otherwise leave a phone at the footer
        const done: Sent = {
          name: f.name.trim(), email: f.email.trim(), confirmationSent: data.confirmationSent !== false,
          eventType: f.eventType, date: f.date, time: f.time, guests: r.guests, delivery: r.delivery, address: f.address.trim(), total: r.total, hasFood: r.hasFood,
        };
        o.reset();
        setInvalid(new Set());
        setIncomplete(new Set());
        setMsg(null);
        setSent(done);
      } else if ((res.status === 400 || res.status === 429) && data.error) {
        setMsg({ kind: "err", body: data.error });
      } else throw new Error("send failed");
    } catch {
      setMsg({
        kind: "err",
        body: (
          <>
            Sorry, we couldn't send your request right now. Please call us at <a href={D.info.phoneHref}>{D.info.phone}</a>.
          </>
        ),
      });
    } finally {
      setSending(false);
    }
  }

  if (sent) return <CateringSent sent={sent} onAgain={() => setSent(null)} />;

  return (
    <MotionConfig reducedMotion="user">
      <form onSubmit={submit} noValidate className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-[clamp(2.5rem,5vw,4.5rem)] max-[1060px]:grid-cols-1">
        <div>
          {o.restored && <DraftNotice what="order" onStartOver={startOver} />}

          <Section n={1} title="Your event">
            <div className="grid grid-cols-2 gap-x-5 gap-y-4 max-[560px]:grid-cols-1">
              <Field id="f-eventType" label="Event type" invalid={invalid.has("eventType")}>
                <Select value={f.eventType} onValueChange={set("eventType")}>
                  <SelectTrigger id="f-eventType" aria-invalid={invalid.has("eventType") || undefined} className={cn(inputClass, "w-full")}>
                    <SelectValue placeholder="Choose one" />
                  </SelectTrigger>
                  <SelectContent position="popper" className="surface-paper">
                    {EVENT_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>{t}</SelectItem>
                    ))}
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
              <Field id="f-time" label="Serving time">
                <Input id="f-time" type="time" value={f.time} onChange={(e) => set("time")(e.target.value)} className={inputClass} />
              </Field>
            </div>
          </Section>

          <Section n={2} title="Package" optional>
            <PackagePicker o={o} incomplete={incomplete} onChoose={choosePackage} />
          </Section>

          <Section n={3} title="Add trays & extras" optional>
            <TrayPicker o={o} />
          </Section>

          <Section n={4} title="Pickup or delivery">
            <RadioGroup
              value={o.fulfillment}
              onValueChange={(v) => {
                o.setFulfillment(v as Fulfillment);
                // the address field hides for pickup, so its error goes with it
                if (v === "pickup" && invalid.has("address")) setInvalid((s) => { const n = new Set(s); n.delete("address"); return n; });
              }}
              className="mb-4 flex flex-wrap gap-x-8 gap-y-3"
              aria-label="Pickup or delivery"
            >
              {[
                { v: "pickup", label: "Pickup at the restaurant", note: "(free)" },
                { v: "delivery", label: "Delivery", note: `(${money(D.services.deliveryFee)} in the Tehachapi area)` },
              ].map((opt) => (
                <Label key={opt.v} htmlFor={`ful-${opt.v}`} className="cursor-pointer gap-2.5 text-[0.98rem] font-medium">
                  <RadioGroupItem id={`ful-${opt.v}`} value={opt.v} className="size-[18px] border-ink/40 bg-white text-ink [&_svg]:fill-ink" />
                  <span>
                    {opt.label} <span className="font-normal text-faint">{opt.note}</span>
                  </span>
                </Label>
              ))}
            </RadioGroup>
            <Label htmlFor="f-chafers" className="cursor-pointer gap-2.5 text-[0.98rem] font-medium">
              <Checkbox id="f-chafers" checked={o.chafers} onCheckedChange={(v) => o.setChafers(v === true)} className={checkboxClass} />
              <span>
                Add disposable chafing dishes <span className="font-normal text-faint">({money(D.services.chafingPerPan)} per hot pan)</span>
              </span>
            </Label>
            <AnimatePresence initial={false}>
              {o.fulfillment === "delivery" && (
                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.4, ease: EASE }} className="overflow-hidden">
                  <div className="pt-4">
                    <Field id="f-address" label="Delivery address" invalid={invalid.has("address")}>
                      <Input id="f-address" type="text" autoComplete="street-address" value={f.address} onChange={(e) => set("address")(e.target.value)} aria-invalid={invalid.has("address") || undefined} className={inputClass} />
                    </Field>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </Section>

          <Section n={5} title="Your contact info">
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
              <Field id="f-notes" label="Dietary needs or special requests" optional className="col-span-full">
                <Textarea
                  id="f-notes"
                  rows={3}
                  value={f.notes}
                  onChange={(e) => set("notes")(e.target.value)}
                  placeholder="e.g. 4 vegetarians, one nut allergy, deliver to the 2nd floor conference room"
                  className={cn(inputClass, "min-h-24 py-3")}
                />
              </Field>
            </div>
          </Section>
        </div>

        <EstimateCard ref={summaryRef} r={r} sending={sending} msg={msg} />

        {/* Spam trap: hidden from people, bots fill it in and get ignored */}
        <div className="absolute -left-[10000px] h-px w-px overflow-hidden" aria-hidden="true">
          <label>
            Leave this empty <input type="text" name="website" tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => set("website")(e.target.value)} />
          </label>
        </div>

        <MobileTotal total={r.total} show={r.hasFood && !summaryInView} onReview={() => summaryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} />
      </form>
    </MotionConfig>
  );
}

/** After sending: thank you and what happens next, shown at the top of the page */
function CateringSent({ sent, onAgain }: { sent: Sent; onAgain: () => void }) {
  const top = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (top.current) scrollUnderHeader(top.current, 24);
    heading.current?.focus({ preventScroll: true });
  }, []);
  const day = sent.date ? new Date(sent.date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }) : "";
  const when = day + (sent.time ? ` at ${timeLabel(toMinutes(sent.time))}` : "");
  const first = sent.name.split(/\s+/)[0];
  return (
    <motion.div ref={top} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="mx-auto max-w-[720px]">
      <div role="status">
        <p className="mb-2 flex items-center gap-2 text-[0.85rem] font-semibold tracking-[0.14em] text-gold-ink uppercase"><IconCheck size={18} stroke={2.5} aria-hidden="true" /> Quote request sent</p>
        <h2 ref={heading} tabIndex={-1} className="mb-3 text-[clamp(2.2rem,4vw,3rem)] outline-none">Thank you{first ? `, ${first}` : ""}!</h2>
        <p className="mt-0 mb-6 text-[1.1rem] text-ink-soft">
          Your request was sent.{" "}
          {sent.confirmationSent && <>A confirmation with your quote (as a PDF) is on its way to {sent.email}. </>}
          We'll contact you within one business day to confirm, then email you a secure invoice.
        </p>
      </div>
      <dl className="m-0 mb-8 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 border-t border-border pt-4 text-ink-soft">
        <dt className="font-semibold text-ink">Event</dt>
        <dd className="m-0">{sent.eventType}{when ? `, ${when}` : ""}</dd>
        <dt className="font-semibold text-ink">Guests</dt>
        <dd className="m-0 tabular-nums">{sent.guests}</dd>
        <dt className="font-semibold text-ink">{sent.delivery ? "Delivery" : "Pickup"}</dt>
        <dd className="m-0">{sent.delivery ? sent.address : `At the restaurant, ${D.info.address}`}</dd>
        {sent.hasFood && (
          <>
            <dt className="font-semibold text-ink">Estimate</dt>
            <dd className="m-0 tabular-nums">{money(sent.total)}</dd>
          </>
        )}
      </dl>
      <div className="flex flex-wrap gap-3">
        <Button type="button" onClick={onAgain}>Start another request</Button>
        <a href={D.info.phoneHref} className="inline-flex min-h-11 items-center rounded-full border border-ink/25 px-5 text-ink no-underline hover:border-ink">Call {D.info.phone}</a>
      </div>
    </motion.div>
  );
}
