/*
 * Promos (owners only): promo emails to the email list, each person with their
 * own code; the welcome code for joining the list and the thank-you code after a
 * customer's first online order; every code there is, used or not; and the
 * customers, with who's on the list. Everything comes
 * from the backend's /kitchen/promos, /kitchen/customers and /kitchen/customer
 * (worker/src/promos.js), and changes go through the app's usual actions.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { IconBan, IconCalendarX, IconChevronDown, IconCircleCheck, IconClock, IconDownload, IconLoader2, IconMail, IconSearch, IconSend, IconTicket } from "@tabler/icons-react";
import { cash } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  fetchCustomer, fetchCustomers, fetchPromos, SignedOut,
  type Campaign, type Code, type CodeStatus, type Customer, type CustomerDetail, type Customers, type GiftBonus, type Offer, type Promos, type ThanksOffer, type WelcomeOffer,
} from "./api";
import { CustomerHistory } from "./CustomerHistory";
import type { Run } from "./KitchenApp";
import { Btn, Card, Choice, fieldClass, Label, shortDate, Toggle, ShowMore, SubTabs, useSection } from "./ui";
import { ask } from "./confirm";
import { PromoIdeas, PromoPreview, type Idea } from "./PromoPreview";
import { goodDates } from "@/lib/giftcards.js";
import { tehachapiNow } from "@/lib/pickup.js";

type View = "emails" | "offer" | "codes" | "people";
const VIEWS: { value: View; label: string }[] = [
  { value: "emails", label: "Emails" },
  { value: "offer", label: "Offers" },
  { value: "codes", label: "Codes" },
  { value: "people", label: "Customers" },
];
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_PLURAL = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const DRAFT_KEY = "perfetto-promo-draft";

const dollars = (n: number) => (Number.isInteger(n) ? `$${n}` : cash(n));
const offerLabel = (o: { type: string; value: number }) => (o.type === "giftcard" ? "Gift card bonus" : o.type === "delivery" ? "Free delivery" : o.type === "percent" ? `${o.value}% off` : `${dollars(o.value)} off`);
/** Delivery by DoorDash is on (Settings), so a code can be for free delivery */
const DeliveryOn = createContext(false);
/** A free-delivery code's order minimum to start from */
const FREE_DELIVERY_MIN = "50";
const listOf = (names: string[]) => (names.length < 3 ? names.join(" and ") : names.slice(0, -1).join(", ") + " and " + names.at(-1));
/** "$5 off a pickup order of $25 or more, good for 14 days, on Tuesdays and Wednesdays"; "25% off a pickup order, up to $50 off, ..." */
function offerText(o: Offer) {
  if (o.type === "giftcard") return `${dollars(o.value)} bonus for every ${dollars(o.min)} in gift cards${o.until ? `, through ${shortDate(o.until)}` : ""}${o.from || o.through ? `; the bonus card works ${goodDates(o.from ?? "", o.through ?? "")}` : ""}`;
  const parts = [o.type === "delivery"
    ? "Free delivery" + (o.min > 0 ? ` on an order of ${dollars(o.min)} or more` : " on a delivery order")
    : offerLabel(o) + (o.min > 0 ? ` a pickup order of ${dollars(o.min)} or more` : " a pickup order")];
  if (o.type === "percent" && o.max) parts.push(`up to ${dollars(o.max)} off`);
  if (o.until) parts.push(`good through ${shortDate(o.until)}`);
  else if (o.validDays) parts.push(`good for ${o.validDays} days after it's sent`);
  if (o.days?.length) parts.push(`on ${listOf(o.days.map((d) => DAY_PLURAL[d]))}`);
  return parts.join(", ");
}
/** "Sun, Dec 6, 10:00 AM" in Tehachapi */
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const dayOf = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" }) : "");

export default function PromosTab({ token, today, openDays, run, busy, onSignedOut, deliveryOn = false }: {
  token: string; today: string; openDays: number[]; run: Run; busy: boolean; onSignedOut: (why: string) => void; deliveryOn?: boolean;
}) {
  const [view, setView] = useSection<View>("promos", VIEWS.map((x) => x.value), "emails");
  const [data, setData] = useState<Promos | null>(null);
  const [codeQ, setCodeQ] = useState("");
  const [codeQuery, setCodeQuery] = useState("");
  const [codeStatus, setCodeStatus] = useState<CodeStatus>("all");
  const [codeFrom, setCodeFrom] = useState("all");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const id = window.setTimeout(() => setCodeQuery(codeQ.trim()), 350);
    return () => window.clearTimeout(id);
  }, [codeQ]);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await fetchPromos(token, codeQuery, codeStatus, codeFrom));
      setErr("");
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut(e.message);
      else setErr(e instanceof Error ? e.message : "Couldn't load promotions.");
    } finally {
      setLoading(false);
    }
  }, [token, codeQuery, codeStatus, codeFrom, onSignedOut]);
  useEffect(() => { reload(); }, [reload]);

  /** "See the codes" from an offer or a promo email: the Codes list, showing just those */
  const seeCodes = useCallback((from: string) => {
    setCodeFrom(from);
    setCodeStatus("all");
    setCodeQ("");
    setView("codes");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  /** A change, then fresh numbers */
  const change: Run = useCallback(async (action) => {
    const ok = await run(action);
    if (ok) await reload();
    return ok;
  }, [run, reload]);

  return (
    <DeliveryOn.Provider value={deliveryOn}>
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-3 room-sm:flex">
        <SubTabs label="Show" options={VIEWS} value={view} onChange={setView} />
        {loading && <IconLoader2 className="animate-spin text-ink-soft" size={20} aria-label="Loading" />}
      </div>
      {err && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.9rem] text-tomato">{err}</p>}
      {view === "people" ? (
        <CustomersView token={token} today={today} openDays={openDays} run={change} busy={busy} onSignedOut={onSignedOut} />
      ) : !data ? (
        <p className="mt-10 text-center text-ink-soft">{err ? "" : "Loading…"}</p>
      ) : view === "emails" ? (
        <EmailsView data={data} today={today} openDays={openDays} run={change} busy={busy} seeCodes={seeCodes} />
      ) : view === "offer" ? (
        <OfferView data={data} run={change} busy={busy} seeCodes={seeCodes} />
      ) : (
        <CodesView data={data} today={today} q={codeQ} setQ={setCodeQ} status={codeStatus} setStatus={setCodeStatus} from={codeFrom} setFrom={setCodeFrom} run={change} busy={busy} />
      )}
    </div>
    </DeliveryOn.Provider>
  );
}

/* ---------- a discount: $ or % off, minimum, how long, which days ---------- */

/** max: the most a percent-off code takes off, in dollars ("" for no limit; drafts saved before it have none) */
type OfferDraft = { type: "none" | "dollars" | "percent" | "delivery" | "giftcard"; value: string; min: string; max?: string; validDays: string; days: number[] };

/** "On a $300 order: $50 off instead of $75." for 25% off, at most $50 */
function maxExample(pct: number, max: number) {
  if (!(pct > 0) || !(max > 0)) return "";
  const order = Math.ceil(((max * 100) / pct) * 1.5 / 10) * 10;
  return `On a ${dollars(order)} order: ${dollars(max)} off instead of ${dollars(Math.round(order * pct) / 100)}.`;
}

function OfferFields({ id, o, set, openDays, allowNone = true, bonus }: { id: string; o: OfferDraft; set: (o: OfferDraft) => void; openDays: number[]; allowNone?: boolean; /** promo emails only: the gift card bonus, or null while it's off */ bonus?: GiftBonus | null }) {
  const deliveryOn = useContext(DeliveryOn);
  const kinds = [
    ...(allowNone ? [{ value: "none" as const, label: "No code" }] : []), { value: "dollars" as const, label: "$ off" }, { value: "percent" as const, label: "% off" },
    ...(deliveryOn || o.type === "delivery" ? [{ value: "delivery" as const, label: "Free delivery" }] : []),
    ...(bonus !== undefined ? [{ value: "giftcard" as const, label: "Gift card bonus" }] : []),
  ];
  const free = o.type === "delivery";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div>
        <p className="m-0 mb-1.5 text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">{allowNone ? "Personal code" : "Discount"}</p>
        <Choice label={allowNone ? "Personal code" : "Discount"} options={kinds} value={o.type} onChange={(type) => set({
          ...o, type, value: type === "percent" ? "10" : type === "dollars" ? "5" : type === "delivery" ? "0" : o.value,
          // Free delivery starts from orders of $50 or more (the owners change it here, code by code)
          min: type === "delivery" && o.type !== "delivery" ? FREE_DELIVERY_MIN : o.type === "delivery" && type !== "delivery" ? "30" : o.min,
        })} />
      </div>
      {free && (
        <p className="m-0 -mt-1 text-[0.9rem] text-ink-soft">
          The delivery is free on a delivery order of at least the minimum: the customer pays nothing for it and the restaurant pays DoorDash. Nothing comes off the food. Sales shows what delivery cost.
        </p>
      )}
      {o.type === "giftcard" && (
        <p className="m-0 -mt-1 text-[0.9rem] text-ink-soft">
          {bonus ? <>{offerText(bonusOffer(bonus))}. No code: the email's button opens the gift card page with the bonus on it. Change it on the Gift cards tab.</>
            : <span className="text-tomato">The bonus offer is off. Turn it on first, on the Gift cards tab.</span>}
        </p>
      )}
      {o.type !== "none" && o.type !== "giftcard" && (
        <>
          <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-3", free ? "room-sm:grid-cols-2" : "room-sm:grid-cols-3")}>
            {!free && (
              <div>
                <Label htmlFor={`${id}-value`}>{o.type === "percent" ? "Percent off" : "Dollars off"}</Label>
                <input id={`${id}-value`} className={fieldClass} inputMode="decimal" value={o.value} onChange={(e) => set({ ...o, value: e.target.value.replace(/[^\d.]/g, "") })} />
              </div>
            )}
            <div>
              <Label htmlFor={`${id}-min`}>{free ? "Free on orders of ($)" : "Order minimum ($)"}</Label>
              <input id={`${id}-min`} className={fieldClass} inputMode="decimal" value={o.min} onChange={(e) => set({ ...o, min: e.target.value.replace(/[^\d.]/g, "") })} placeholder="0" />
            </div>
            <div>
              <Label htmlFor={`${id}-days`}>Good for</Label>
              <select id={`${id}-days`} className={fieldClass} value={o.validDays} onChange={(e) => set({ ...o, validDays: e.target.value })}>
                {[7, 10, 14, 21, 30, 60].map((d) => <option key={d} value={d}>{d} days</option>)}
              </select>
            </div>
          </div>
          {o.type === "percent" && (
            <div className="room-sm:max-w-[260px]">
              <Label htmlFor={`${id}-max`}>Most off ($)</Label>
              <input id={`${id}-max`} className={fieldClass} inputMode="decimal" value={o.max ?? ""} onChange={(e) => set({ ...o, max: e.target.value.replace(/[^\d.]/g, "") })} placeholder="No limit" />
              <p className="m-0 mt-1.5 text-[0.84rem] text-ink-soft">
                {Number(o.max) > 0 ? maxExample(Number(o.value), Number(o.max)) : "Leave empty for no limit, or set the most dollars the code can take off one order."}
              </p>
            </div>
          )}
          <div>
            <p className="m-0 mb-1.5 text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">Works on</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Days the code works">
              {openDays.map((d) => {
                const on = o.days.includes(d);
                return (
                  <button key={d} type="button" aria-pressed={on} onClick={() => set({ ...o, days: on ? o.days.filter((x) => x !== d) : [...o.days, d].sort() })}
                    className={cn("min-h-11 min-w-14 cursor-pointer rounded-full border border-ink/20 bg-white px-3 text-[0.92rem] font-medium text-ink", on && "border-ink bg-ink text-cream")}>
                    {DAY_NAMES[d]}
                  </button>
                );
              })}
            </div>
            <p className="m-0 mt-1.5 text-[0.84rem] text-ink-soft">{o.days.length === 0 || o.days.length === openDays.length ? "Any night we're open." : "Only on the days you picked. Good for filling slow nights."}</p>
          </div>
        </>
      )}
    </div>
  );
}

/** The gift card bonus as a promo email's offer */
const bonusOffer = (g: GiftBonus): Offer => ({ type: "giftcard", value: g.bonus, min: g.spend, until: g.until, from: g.from, through: g.through });

const toOffer = (o: OfferDraft, openDays: number[]): Offer | null =>
  o.type === "none" ? null : o.type === "giftcard" ? { type: "giftcard", value: 0, min: 0 } : {
    type: o.type, value: o.type === "delivery" ? 0 : Number(o.value) || 0, min: Number(o.min) || 0, ...(o.type === "percent" && Number(o.max) > 0 ? { max: Number(o.max) } : {}),
    validDays: Number(o.validDays) || 14, days: o.days.length === openDays.length ? [] : o.days,
  };

/* ---------- promo emails ---------- */

type Draft = { subject: string; message: string; audience: string; when: "closed" | "now"; offer: OfferDraft };
const blankDraft = (openDays: number[]): Draft => ({ subject: "", message: "", audience: "all", when: "closed", offer: { type: "dollars", value: "5", min: "30", validDays: "14", days: openDays } });

/** An email started somewhere else in the app (the specials), for the composer to open with */
let started: { subject: string; message: string; now: boolean } | null = null;
/** Starts an email with these words, sent right now or on the next closed day; false when the one being written stays */
export async function startEmail(email: { subject: string; message: string; now: boolean }) {
  let was: Partial<Draft> | null = null;
  try { was = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); } catch { /* nothing saved */ }
  if ((was?.subject?.trim() || was?.message?.trim()) && !(await ask({ title: "Replace the email you're writing?", body: was.subject?.trim() ? `“${was.subject.trim()}” hasn't been sent.` : "It hasn't been sent.", yes: "Yes, replace it", no: "Keep mine" }))) return false;
  started = email;
  return true;
}

function EmailsView({ data, today, openDays, run, busy, seeCodes }: { data: Promos; today: string; openDays: number[]; run: Run; busy: boolean; seeCodes: (from: string) => void }) {
  useEffect(() => { started = null; }, []);
  const [d, setD] = useState<Draft>(() => {
    if (started) return { ...blankDraft(openDays), subject: started.subject.slice(0, 120), message: started.message, when: started.now ? "now" : "closed", offer: { ...blankDraft(openDays).offer, type: "none" } };
    try {
      const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
      if (saved && typeof saved.subject === "string") return { ...blankDraft(openDays), ...saved, when: "closed" };
    } catch { /* nothing saved */ }
    return blankDraft(openDays);
  });
  const [err, setErr] = useState("");
  // The draft stays on this device until it's sent, so a locked screen doesn't lose it
  useEffect(() => {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch { /* private mode */ }
  }, [d]);

  const audience = data.audiences[d.audience];
  // Today is a closed day: "the next closed day" is now
  const today0 = data.nextClosed.text.startsWith("Today");
  const offer = toOffer(d.offer, openDays);
  const count = audience?.count ?? 0;

  function check() {
    if (!d.subject.trim()) return "Write a subject line.";
    if (!d.message.trim()) return "Write a message.";
    if (offer?.type === "giftcard") return data.giftBonus ? "" : "The gift card bonus is off. Turn it on first, on the Gift cards tab.";
    if (offer && offer.type !== "delivery" && !(offer.value > 0)) return "Enter the discount.";
    return "";
  }
  const payload = () => ({ subject: d.subject, message: d.message, offer, audience: d.audience, when: d.when });

  async function test() {
    const problem = check();
    setErr(problem);
    if (!problem && (await ask({ title: "Send yourself a test?", body: <>“{d.subject.trim()}” goes to the restaurant's inbox only. No customers get it.</>, yes: "Send the test" }))) await run({ action: "campaign.test", ...payload() });
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    const problem = check() || (!count ? "Nobody is in that group yet." : "");
    setErr(problem);
    if (problem) return;
    const now = d.when === "now" || today0;
    const people = `${count} ${count === 1 ? "person" : "people"}`;
    if (!(await ask({
      title: `Email ${people} ${now ? "right now" : `on ${data.nextClosed.text}`}?`,
      body: <>
        “{d.subject.trim()}” goes to: {audience?.label}.{offer?.type === "giftcard" ? " With the gift card bonus." : offer ? " Each gets their own code." : ""}
        <span className="mt-2 block text-ink-soft">{now ? "Once it's sent, it can't be taken back." : "You can stop it any time before then."}</span>
      </>,
      yes: now ? `Yes, email ${people}` : "Yes, schedule it", no: "No, go back",
    }))) return;
    if (await run({ action: "campaign.send", ...payload() })) {
      setD(blankDraft(openDays));
      try { localStorage.removeItem(DRAFT_KEY); } catch { /* private mode */ }
    }
  }
  const use = async (i: Idea) => {
    if ((d.subject.trim() || d.message.trim()) && !(await ask({ title: "Replace what you've written?", body: `“${i.title}” fills in the subject, message and offer.`, yes: "Yes, replace it", no: "Keep mine" }))) return;
    setErr("");
    setD({ subject: i.subject, message: i.message, audience: i.audience in data.audiences ? i.audience : "all", when: d.when, offer: { ...blankDraft(openDays).offer, ...i.offer } });
  };
  const reuse = (c: Campaign) => {
    setD({
      subject: c.subject, message: c.message, audience: c.audience in data.audiences ? c.audience : "all", when: "closed",
      offer: c.offer?.type === "giftcard" ? { ...blankDraft(openDays).offer, type: "giftcard" } : c.offer ? { type: c.offer.type, value: String(c.offer.value), min: String(c.offer.min), max: c.offer.max ? String(c.offer.max) : "", validDays: String(c.offer.validDays || 14), days: c.offer.days?.length ? c.offer.days : openDays } : { ...blankDraft(openDays).offer, type: "none" },
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 room-xl:grid-cols-2">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <PromoIdeas openDays={openDays} onPick={use} />
      <Card title="New promo email" hint="Goes to people on your email list. With a personal code, each person gets their own: it works once, only with their email address, so it's no use if it's shared.">
        <form onSubmit={send} className="grid grid-cols-[minmax(0,1fr)] gap-4" noValidate>
          <div>
            <Label htmlFor="pe-subject" extra={`${d.subject.length}/120`}>Subject</Label>
            <input id="pe-subject" className={fieldClass} maxLength={120} value={d.subject} onChange={(e) => setD({ ...d, subject: e.target.value })} placeholder="e.g. Our holiday lasagna is back" />
          </div>
          <div>
            <Label htmlFor="pe-message">Message</Label>
            <textarea id="pe-message" className={cn(fieldClass, "h-auto min-h-36 py-3 leading-relaxed")} rows={6} maxLength={3000} value={d.message} onChange={(e) => setD({ ...d, message: e.target.value })}
              placeholder={"Write it like a note to a regular. It starts with \"Hi Maria,\" and ends with \"The Perfetto family\".\n\nLeave a blank line between paragraphs."} />
          </div>
          <OfferFields id="pe" o={d.offer} set={(offer) => setD({ ...d, offer })} openDays={openDays} bonus={data.giftBonus} />
          <fieldset className="m-0 border-0 p-0">
            <legend className="mb-1.5 p-0 text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">Who it goes to</legend>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              {Object.entries(data.audiences).map(([key, a]) => (
                <label key={key} className={cn("flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-lg border px-3.5 text-[0.95rem]", d.audience === key ? "border-ink bg-paper-2" : "border-ink/15")}>
                  <span className="flex items-center gap-3">
                    <input type="radio" name="pe-audience" value={key} checked={d.audience === key} onChange={() => setD({ ...d, audience: key })} className="size-[18px] accent-[var(--ink)]" />
                    {a.label}
                  </span>
                  <span className="text-ink-soft tabular-nums">{a.count}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <p className="m-0 mb-1.5 text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">When</p>
            <Choice label="When" options={[{ value: "closed" as const, label: data.nextClosed.text }, { value: "now" as const, label: "Right now" }]} value={d.when} onChange={(w) => setD({ ...d, when: w })} />
            <p className="m-0 mt-1.5 text-[0.84rem] text-ink-soft">{d.when === "closed" ? (today0 ? "We're closed today, so it goes out now." : "The next day we're closed, when no order emails need the room.") : "Goes out now (after the dinner rush, if it's during service)."}</p>
          </div>
          <p className="m-0 rounded-lg bg-paper-2 px-3.5 py-3 text-[0.92rem] leading-snug text-ink">
            {count ? <><strong>{count} {count === 1 ? "person" : "people"}</strong> ({audience?.label.toLowerCase()})</> : <>Nobody is in this group yet</>}
            {offer?.type === "giftcard" ? <>, with the gift card bonus.</> : offer ? <>, each with their own code: {offerText(offer)}.</> : <>, no code.</>}
          </p>
          {err && <p role="alert" className="m-0 text-[0.9rem] text-tomato">{err}</p>}
          <div className="flex flex-wrap gap-2">
            <Btn kind="light" onClick={test} disabled={busy}><IconMail size={18} stroke={1.6} aria-hidden="true" /> Send me a test</Btn>
            <Btn type="submit" kind="dark" disabled={busy} className="flex-1"><IconSend size={18} stroke={1.6} aria-hidden="true" /> {d.when === "now" || today0 ? "Send now" : `Schedule for ${data.nextClosed.text.split(",")[0]}`}</Btn>
          </div>
          <p className="m-0 text-[0.84rem] text-ink-soft">The test goes to the restaurant's inbox, with a sample code that doesn't work.</p>
        </form>
      </Card>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <SendingNote data={data} />
        <PromoPreview subject={d.subject} message={d.message} offer={offer} today={d.when === "now" || today0 ? today : tehachapiNow(new Date(data.nextClosed.at)).date} />

        <Card title="Sent and scheduled">
          {data.campaigns.length === 0 ? (
            <p className="m-0 text-ink-soft">No promo emails yet.</p>
          ) : (
            <ShowMore items={data.campaigns} first={5}>
              {(shown) => (
                <ul className="m-0 grid grid-cols-[minmax(0,1fr)] list-none gap-0 p-0">
                  {shown.map((c) => <CampaignRow key={c.id} c={c} run={run} busy={busy} onReuse={() => reuse(c)} onCodes={() => seeCodes(`c${c.id}`)} />)}
                </ul>
              )}
            </ShowMore>
          )}
        </Card>
      </div>
    </div>
  );
}

function SendingNote({ data }: { data: Promos }) {
  const s = data.sending;
  if (!s.limit && !s.queued) return null;
  return (
    <p className="m-0 rounded-lg bg-gold/14 px-3.5 py-3 text-[0.9rem] leading-snug text-ink">
      {s.limit ? <>Your email plan sends {s.limit} emails a day, shared with order emails. Promo emails keep {s.reserve} free for orders and wait until after dinner service; anything over goes the next day. </> : null}
      {s.queued ? <><strong>{s.queued}</strong> waiting to go out.</> : null}
    </p>
  );
}

function CampaignRow({ c, run, busy, onReuse, onCodes }: { c: Campaign; run: Run; busy: boolean; onReuse: () => void; onCodes: () => void }) {
  const [open, setOpen] = useState(false);
  const scheduled = c.queued > 0 && c.next_at && new Date(c.next_at) > new Date();
  const status = c.status === "stopped" ? `Stopped after ${c.sent}` : scheduled ? `Scheduled for ${when(c.next_at!)}` : c.queued > 0 ? `Sending: ${c.sent} of ${c.total} sent` : `Sent to ${c.sent}`;
  return (
    <li className="border-b border-ink/10 py-3 last:border-0">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full cursor-pointer items-start justify-between gap-3 text-left">
        <span className="min-w-0">
          <span className="block font-semibold text-ink">{c.subject}</span>
          <span className="block text-[0.9rem] text-ink-soft">{status} · {c.audienceLabel}</span>
          <span className="block text-[0.9rem] text-ink-soft">
            {c.offer?.type === "giftcard" ? "Gift card bonus" : c.offer ? <>{offerLabel(c.offer)} codes · <strong className="text-ink">{c.used}</strong> used · {cash(c.revenue)} in orders</> : "No code"}
            {c.failed ? <span className="text-tomato"> · {c.failed} didn't send</span> : null}
          </span>
        </span>
        <IconChevronDown size={20} className={cn("mt-1 shrink-0 text-ink-soft transition-transform", open && "rotate-180")} aria-hidden="true" />
      </button>
      {open && (
        <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-3">
          {c.offer && <p className="m-0 text-[0.9rem] text-ink">{offerText(c.offer)}.</p>}
          <p className="m-0 rounded-lg bg-paper-2 px-3.5 py-3 text-[0.92rem] leading-relaxed whitespace-pre-wrap text-ink">{c.message}</p>
          <p className="m-0 text-[0.84rem] text-ink-soft">By {c.created_by}, {when(c.created_at)}{c.skipped ? ` · ${c.skipped} skipped (unsubscribed or stopped)` : ""}</p>
          <div className="flex flex-wrap gap-2">
            <Btn kind="light" onClick={onReuse}>Use again</Btn>
            {c.offer && c.offer.type !== "giftcard" && <Btn kind="light" onClick={onCodes}><IconTicket size={18} stroke={1.6} aria-hidden="true" /> See its codes</Btn>}
            {c.queued > 0 && c.status !== "stopped" && (
              <Btn kind="danger" disabled={busy} onClick={async () => { if (await ask({ title: `Stop “${c.subject}”?`, body: `The ${c.queued} not sent yet won't go out.`, yes: "Yes, stop it", no: "Keep sending", danger: true })) run({ action: "campaign.stop", id: c.id }); }}>Stop sending</Btn>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/* ---------- the welcome code and the thank-you code ---------- */

function OfferView({ data, run, busy, seeCodes }: { data: Promos; run: Run; busy: boolean; seeCodes: (from: string) => void }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 room-xl:grid-cols-2">
      <WelcomeCard data={data} run={run} busy={busy} onCodes={() => seeCodes("welcome")} />
      <ThanksCard data={data} run={run} busy={busy} onCodes={() => seeCodes("thanks")} />
    </div>
  );
}

/** What a code did: sent, used, and the orders it brought in */
function OfferStats({ s, onCodes, label }: { s: Promos["thanks"]; onCodes: () => void; label: string }) {
  return (
    <div className="mt-5 border-t border-ink/10 pt-4">
      <h3 className="m-0 mb-2 text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">How it's doing</h3>
      <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(5.2rem,1fr))] gap-3">
        <Stat label={s.queued ? `Sent (${s.queued} waiting)` : "Sent"} value={s.sent} />
        <Stat label="Used" value={s.used} />
        <Stat label="In orders" value={cash(s.revenue)} />
      </dl>
      <Btn kind="light" className="mt-3" onClick={onCodes}><IconTicket size={18} stroke={1.6} aria-hidden="true" /> {label}</Btn>
    </div>
  );
}

function WelcomeCard({ data, run, busy, onCodes }: { data: Promos; run: Run; busy: boolean; onCodes: () => void }) {
  const o = data.welcome;
  const fromOffer = (x: WelcomeOffer) => ({ amount: String(x.amount), min: String(x.min), days: String(x.days) });
  const [f, setF] = useState(fromOffer(o));
  useEffect(() => { setF(fromOffer(o)); }, [o.amount, o.min, o.days]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = f.amount !== String(o.amount) || f.min !== String(o.min) || f.days !== String(o.days);
  const save = (on: boolean) => run({ action: "welcome.set", on, amount: Number(f.amount), min: Number(f.min), days: Number(f.days) });
  const num = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value.replace(/[^\d.]/g, "") });
  return (
    <Card title="Welcome code for joining the email list" hint="When someone signs up on the website (the pop-up, the footer or the Join page) and confirms their email, they get their own code for their first online order, right away. The website says what it's worth. Someone who has ordered online before doesn't get one, and nobody gets two.">
      <Toggle label="Send the welcome code" detail={o.on ? `On: ${offerLabel({ type: "dollars", value: o.amount })} a first order${o.min > 0 ? ` of ${dollars(o.min)}+` : ""}, good for ${o.days} days` : "Off: the website doesn't offer a code for joining"} on={o.on} disabled={busy} onChange={async (v) => {
        if (await ask(v
          ? { title: "Turn on the welcome code?", body: "From now on, everyone who joins the email list is emailed a code by itself.", yes: "Yes, turn it on" }
          : { title: "Turn off the welcome code?", body: "People who join the email list won't get a code. Codes already sent still work.", yes: "Yes, turn it off" })) save(v);
      }} />
      <form onSubmit={(e) => { e.preventDefault(); save(o.on); }} className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4" noValidate aria-label="Welcome code">
        <div className="grid gap-3 room-sm:grid-cols-3">
          <div><Label htmlFor="wo-amount">Dollars off</Label><input id="wo-amount" className={fieldClass} inputMode="decimal" value={f.amount} onChange={num("amount")} /></div>
          <div><Label htmlFor="wo-min">Order minimum ($)</Label><input id="wo-min" className={fieldClass} inputMode="decimal" value={f.min} onChange={num("min")} /></div>
          <div><Label htmlFor="wo-days">Good for (days)</Label><input id="wo-days" className={fieldClass} inputMode="numeric" value={f.days} onChange={num("days")} /></div>
        </div>
        <Btn type="submit" kind="dark" disabled={busy || !changed}>Save</Btn>
      </form>
      <p className="mt-4 mb-0 text-[0.9rem] text-ink-soft">Codes already sent keep their amount and last day. Each sign-up uses two emails from your daily limit: the link to confirm, then the code.</p>
      <OfferStats s={data.welcomes} onCodes={onCodes} label="See welcome codes" />
    </Card>
  );
}

function ThanksCard({ data, run, busy, onCodes }: { data: Promos; run: Run; busy: boolean; onCodes: () => void }) {
  const o = data.offer;
  const fromOffer = (x: ThanksOffer) => ({ amount: String(x.amount), min: String(x.min), days: String(x.days), hours: String(x.hours) });
  const [f, setF] = useState(fromOffer(o));
  useEffect(() => { setF(fromOffer(o)); }, [o.amount, o.min, o.days, o.hours]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = f.amount !== String(o.amount) || f.min !== String(o.min) || f.days !== String(o.days) || f.hours !== String(o.hours);
  const save = (on: boolean) => run({ action: "offer.set", on, amount: Number(f.amount), min: Number(f.min), days: Number(f.days), hours: Number(f.hours) });
  const num = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value.replace(/[^\d.]/g, "") });
  return (
    <Card title="Thank-you code after a first order" hint="A day after someone's first online order, they get their own code for their next one. It's how a first order turns into a second. A returning customer (same email or phone) doesn't get another.">
      <Toggle label="Send the thank-you code" detail={o.on ? `On: ${offerLabel({ type: "dollars", value: o.amount })} orders of ${dollars(o.min)}+, good for ${o.days} days, sent ${o.hours} hours after the order` : "Off: no thank-you codes go out"} on={o.on} disabled={busy} onChange={async (v) => {
        if (await ask(v
          ? { title: "Turn on the thank-you code?", body: "From now on, customers are emailed a code by itself after their first online order.", yes: "Yes, turn it on" }
          : { title: "Turn off the thank-you code?", body: "No more thank-you codes go out. Codes already sent still work.", yes: "Yes, turn it off" })) save(v);
      }} />
      <form onSubmit={(e) => { e.preventDefault(); save(o.on); }} className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4" noValidate aria-label="Thank-you code">
        <div className="grid grid-cols-2 gap-3">
          <div><Label htmlFor="to-amount">Dollars off</Label><input id="to-amount" className={fieldClass} inputMode="decimal" value={f.amount} onChange={num("amount")} /></div>
          <div><Label htmlFor="to-min">Order minimum ($)</Label><input id="to-min" className={fieldClass} inputMode="decimal" value={f.min} onChange={num("min")} /></div>
          <div><Label htmlFor="to-days">Good for (days)</Label><input id="to-days" className={fieldClass} inputMode="numeric" value={f.days} onChange={num("days")} /></div>
          <div><Label htmlFor="to-hours">Send after (hours)</Label><input id="to-hours" className={fieldClass} inputMode="numeric" value={f.hours} onChange={num("hours")} /></div>
        </div>
        <Btn type="submit" kind="dark" disabled={busy || !changed}>Save</Btn>
      </form>
      <p className="mt-4 mb-0 text-[0.9rem] text-ink-soft">It isn't advertised: it just arrives by email, and the email says the exact last day it works. Codes already sent keep their amount and date.</p>
      <OfferStats s={data.thanks} onCodes={onCodes} label="See thank-you codes" />
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg bg-paper-2 px-[min(0.875rem,3vw)] py-3">
      <dt className="text-[min(0.8rem,3.6vw)] font-semibold tracking-[0.08em] break-words text-ink-soft uppercase">{label}</dt>
      <dd className="m-0 mt-1 font-display text-[min(1.6rem,7.6vw)] leading-none text-ink tabular-nums">{value}</dd>
    </div>
  );
}

/* ---------- every code ---------- */

type CodeState = "unused" | "used" | "expired" | "cancelled";
const stateOf = (c: Code, today: string): CodeState => (c.void_at ? "cancelled" : c.used_at ? "used" : c.expires < today ? "expired" : "unused");
/** Each status with its own icon and words, so it never rests on color alone */
const BADGES: Record<CodeState, { label: string; icon: typeof IconClock; className: string }> = {
  used: { label: "Used", icon: IconCircleCheck, className: "bg-open/15 text-ink [&>svg]:text-open" },
  unused: { label: "Not used yet", icon: IconClock, className: "bg-gold/25 text-ink" },
  expired: { label: "Expired", icon: IconCalendarX, className: "bg-ink/8 text-ink-soft" },
  cancelled: { label: "Cancelled", icon: IconBan, className: "bg-tomato/12 text-tomato-ink" },
};

function CodeBadge({ state }: { state: CodeState }) {
  const b = BADGES[state];
  const Icon = b.icon;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.8rem] font-semibold", b.className)}>
      <Icon size={15} stroke={2} aria-hidden="true" /> {b.label}
    </span>
  );
}

/** "Used on P-1003 (pickup Fri, Dec 4): $5 off a $42.50 order"; "Good through Wed, Dec 16" */
function codeDetail(c: Code, state: CodeState) {
  if (state === "cancelled") return `Cancelled ${dayOf(c.void_at)}`;
  if (state === "used") {
    if (!c.order) return `In a checkout since ${dayOf(c.used_at)}: the customer is paying on Clover's page`;
    const when = c.orderDate ? ` (pickup ${shortDate(c.orderDate)})` : "";
    const what = c.discount != null && c.orderTotal != null ? `: ${cash(c.discount)} off a ${cash(c.orderTotal)} order` : "";
    return `Used on ${c.order}${when}${what}`;
  }
  if (state === "expired") return `Expired ${shortDate(c.expires)}, not used`;
  return `Good through ${shortDate(c.expires)}`;
}
const kindText = (c: Code) => (c.kind === "welcome" ? "Welcome" : c.kind === "thanks" ? "Thank-you" : c.kind === "email" ? `Email: ${c.campaign ?? ""}` : `Made by ${c.created_by}`);

function CodeRow({ c, today, run, busy, showWho = true }: { c: Code; today: string; run: Run; busy: boolean; showWho?: boolean }) {
  const state = stateOf(c, today);
  return (
    <li className="border-b border-ink/10 py-3 last:border-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="font-mono text-[1rem] font-semibold tracking-wider text-ink">{c.code}</span>
        <CodeBadge state={state} />
      </div>
      {showWho && <p className="m-0 mt-0.5 text-[0.9rem] text-ink">{c.name || c.email}{c.name ? <span className="text-ink-soft"> · {c.email}</span> : null}</p>}
      <p className="m-0 text-[0.9rem] text-ink-soft">{c.label}{c.days.length ? `, ${listOf(c.days.map((d) => DAY_PLURAL[d]))}` : ""} · {kindText(c)}{c.test ? " · test" : ""}</p>
      <p className={cn("m-0 text-[0.9rem]", state === "used" || state === "unused" ? "text-ink" : "text-ink-soft")}>{codeDetail(c, state)}</p>
      {c.note && <p className="m-0 text-[0.9rem] text-ink-soft italic">"{c.note}"</p>}
      {state === "unused" && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Btn kind="danger" disabled={busy} onClick={async () => { if (await ask({ title: `Cancel ${c.code}?`, body: "It stops working right away.", yes: "Yes, cancel it", no: "Keep the code", danger: true })) run({ action: "code.void", code: c.code }); }}>Cancel code</Btn>
        </div>
      )}
    </li>
  );
}

const STATUS_FILTERS: { value: CodeStatus; label: string }[] = [
  { value: "all", label: "All" },
  { value: "unused", label: "Not used yet" },
  { value: "used", label: "Used" },
  { value: "expired", label: "Expired or cancelled" },
];

function CodesView({ data, today, q, setQ, status, setStatus, from, setFrom, run, busy }: {
  data: Promos; today: string; q: string; setQ: (v: string) => void; status: CodeStatus; setStatus: (v: CodeStatus) => void;
  from: string; setFrom: (v: string) => void; run: Run; busy: boolean;
}) {
  const n = data.codeCounts;
  const emails = data.campaigns.filter((c) => c.offer && c.offer.type !== "giftcard");
  // A promo email older than the list of 30 still shows by name once it's picked
  const picked = /^c\d+$/.test(from) && !emails.some((c) => `c${c.id}` === from);
  const shown = data.codes.length;
  return (
    <Card title="Promo codes" hint="Every personal code: who it's for, what it's worth, and whether it was used. A customer can't find their code? Search their name or email.">
      <div className="relative mb-3">
        <label htmlFor="codes-q" className="sr-only">Search codes</label>
        <IconSearch size={18} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
        <input id="codes-q" className={cn(fieldClass, "pl-10")} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Code, name or email" autoComplete="off" />
      </div>
      <div className="mb-3 grid gap-3 room-sm:grid-cols-[1fr_auto] room-sm:items-end">
        <div role="radiogroup" aria-label="Which codes" className="flex flex-wrap gap-2">
          {STATUS_FILTERS.map((f) => (
            <button key={f.value} type="button" role="radio" aria-checked={status === f.value} onClick={() => setStatus(f.value)}
              className={cn("inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border border-ink/20 bg-white px-3.5 text-[0.9rem] font-medium text-ink", status === f.value && "border-ink bg-ink text-cream")}>
              {f.label}
              <span className={cn("tabular-nums", status === f.value ? "text-cream/75" : "text-ink-soft")}>{n[f.value]}</span>
            </button>
          ))}
        </div>
        <div className="room-sm:w-60">
          <Label htmlFor="codes-from">From</Label>
          <select id="codes-from" className={fieldClass} value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="all">Everywhere</option>
            <option value="welcome">Welcome codes</option>
            <option value="thanks">Thank-you codes</option>
            <option value="gift">Codes you made</option>
            <option value="email">All promo emails</option>
            {picked && <option value={from}>That promo email</option>}
            {emails.map((c) => <option key={c.id} value={`c${c.id}`}>Email: {c.subject}</option>)}
          </select>
        </div>
      </div>
      <p className="m-0 mb-1 text-[0.9rem] text-ink-soft">
        {shown ? `${shown} shown${shown < n[status] ? ` of ${n[status]}` : ""}, newest first` : q || from !== "all" || status !== "all" ? "No codes match." : "No codes yet."}
      </p>
      <ShowMore items={data.codes} first={10}>
        {(list) => (
          <ul className="m-0 list-none p-0" aria-label="Codes">
            {list.map((c) => <CodeRow key={c.code} c={c} today={today} run={run} busy={busy} />)}
          </ul>
        )}
      </ShowMore>
    </Card>
  );
}

/* ---------- customers ---------- */

const FILTERS = [
  { value: "all", label: "All" },
  { value: "list", label: "On the list" },
  { value: "regulars", label: "Regulars" },
  { value: "lapsed", label: "Not back in 60 days" },
  { value: "notordered", label: "Not ordered yet" },
  { value: "unsubscribed", label: "Unsubscribed" },
];
const listText: Record<Customer["list"], string> = {
  subscribed: "On the email list",
  pending: "Signed up, hasn't confirmed",
  unsubscribed: "Unsubscribed",
  none: "Not on the list",
};

function CustomersView({ token, today, openDays, run, busy, onSignedOut }: { token: string; today: string; openDays: number[]; run: Run; busy: boolean; onSignedOut: (why: string) => void }) {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [data, setData] = useState<Customers | null>(null);
  const [err, setErr] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => setQuery(q.trim()), 350);
    return () => window.clearTimeout(id);
  }, [q]);
  const reload = useCallback(async () => {
    try {
      setData(await fetchCustomers(token, query, filter));
      setErr("");
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut(e.message);
      else setErr(e instanceof Error ? e.message : "Couldn't load customers.");
    }
  }, [token, query, filter, onSignedOut]);
  useEffect(() => { reload(); }, [reload]);

  /** Everyone shown, as a spreadsheet file (opens in Excel, Numbers or Google Sheets) */
  function download() {
    if (!data) return;
    const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    // What customers typed can't start a spreadsheet formula (=, +, -, @): it's shown as plain text
    const text = (v: string) => (/^[=+\-@\t\r]/.test(v) ? "'" + v : v);
    const rows = [["Name", "Email", "Phone", "Orders", "Spent", "First order", "Last order", "Email list"],
      ...data.customers.map((c) => [text(c.name), text(c.email), c.phone, String(c.orders), c.spent.toFixed(2), c.first_order ?? "", c.last_order ?? "", listText[c.list]])];
    const csv = "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n"); // the mark tells Excel it's UTF-8
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `perfetto-customers-${today}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  const n = data?.counts;
  return (
    <>
      {n && (
        <dl className="m-0 grid grid-cols-2 gap-3 room-sm:grid-cols-4">
          <Stat label="People" value={n.people} />
          <Stat label="Ordered online" value={n.customers} />
          <Stat label="On the list" value={n.subscribed} />
          <Stat label="Unsubscribed" value={n.unsubscribed} />
        </dl>
      )}
      <GiftForm openDays={openDays} run={async (a) => { const ok = await run(a); if (ok) await reload(); return ok; }} busy={busy} />
      <Card>
        <div className="relative mb-3">
          <label htmlFor="people-q" className="sr-only">Search customers</label>
          <IconSearch size={18} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
          <input id="people-q" className={cn(fieldClass, "pl-10")} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or phone" autoComplete="off" />
        </div>
        <div role="radiogroup" aria-label="Which customers" className="mb-3 flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button key={f.value} type="button" role="radio" aria-checked={filter === f.value} onClick={() => setFilter(f.value)}
              className={cn("min-h-10 cursor-pointer rounded-full border border-ink/20 bg-white px-3.5 text-[0.9rem] font-medium text-ink", filter === f.value && "border-ink bg-ink text-cream")}>
              {f.label}
            </button>
          ))}
        </div>
        {filter === "notordered" && <p className="m-0 mb-3 text-[0.9rem] text-ink-soft">Signed up for the email list but haven't placed an online pickup order yet.</p>}
        {err && <p role="alert" className="m-0 mb-2 text-[0.9rem] text-tomato">{err}</p>}
        {!data ? <p className="m-0 text-ink-soft">Loading…</p> : data.customers.length === 0 ? (
          <p className="m-0 text-ink-soft">{q || filter !== "all" ? "Nobody matches." : "No customers yet. Everyone who orders online or joins the email list shows up here."}</p>
        ) : (
          <ShowMore items={data.customers} first={15}>
            {(list) => (
              <ul className="m-0 list-none p-0">
                {list.map((c) => (
                  <CustomerRow key={c.id} c={c} open={openId === c.id} onToggle={() => setOpenId(openId === c.id ? null : c.id)} token={token} today={today} openDays={openDays}
                    run={async (a) => { const ok = await run(a); if (ok) await reload(); return ok; }} busy={busy} onSignedOut={onSignedOut} />
                ))}
              </ul>
            )}
          </ShowMore>
        )}
        {data && data.customers.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="m-0 text-[0.84rem] text-ink-soft">{data.more ? "Showing the first 500. Search to find someone." : `${data.customers.length} shown`}</p>
            <Btn kind="light" onClick={download}><IconDownload size={18} stroke={1.6} aria-hidden="true" /> Download (spreadsheet)</Btn>
          </div>
        )}
      </Card>
    </>
  );
}

function CustomerRow({ c, open, onToggle, token, today, openDays, run, busy, onSignedOut }: {
  c: Customer; open: boolean; onToggle: () => void; token: string; today: string; openDays: number[]; run: Run; busy: boolean; onSignedOut: (why: string) => void;
}) {
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const load = useCallback(async () => {
    try { setDetail(await fetchCustomer(token, c.id)); } catch (e) { if (e instanceof SignedOut) onSignedOut(e.message); }
  }, [token, c.id, onSignedOut]);
  useEffect(() => { if (open) load(); }, [open, load]);
  const act: Run = async (a) => { const ok = await run(a); if (ok) await load(); return ok; };

  return (
    <li className="border-b border-ink/10 last:border-0">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full cursor-pointer items-start justify-between gap-3 py-3 text-left">
        <span className="min-w-0">
          <span className="block font-semibold text-ink">{c.name || c.email}</span>
          <span className="block text-[0.9rem] break-words text-ink-soft">{c.email}{c.phone ? <> · <span className="whitespace-nowrap">{c.phone}</span></> : ""}</span>
          <span className="block text-[0.9rem] text-ink-soft">
            {c.orders ? `${c.orders} order${c.orders === 1 ? "" : "s"} · ${cash(c.spent)} · last ${shortDate(c.last_order!)}` : "No online orders yet"}
            {c.reservations > 0 && ` · ${c.reservations} reservation${c.reservations === 1 ? "" : "s"}${c.visits ? ` (${c.visits} seated)` : ""}`}
          </span>
        </span>
        <span className={cn("mt-0.5 shrink-0 rounded-full px-2.5 py-1 text-[0.8rem] font-semibold", c.list === "subscribed" ? "bg-gold/25 text-ink" : c.list === "unsubscribed" ? "bg-tomato/12 text-tomato" : "bg-ink/8 text-ink-soft")}>
          {c.list === "subscribed" ? "On list" : c.list === "unsubscribed" ? "Unsubscribed" : c.list === "pending" ? "Confirming" : "Not on list"}
        </span>
      </button>
      {open && (
        <div className="mb-4 grid grid-cols-[minmax(0,1fr)] gap-4 rounded-lg bg-paper-2 p-4">
          <p className="m-0 text-[0.92rem] text-ink">
            <strong>{listText[c.list]}</strong>{c.list_at ? ` since ${dayOf(c.list_at)}` : ""}.{" "}
            {c.list === "unsubscribed" ? "Gets no offers or promo emails." : c.list === "subscribed" ? "Gets your promo emails." : "Gets the thank-you code after a first order, not your promo emails."}
          </p>
          {!detail ? <p className="m-0 text-ink-soft">Loading…</p> : (
            <>
              <CustomerHistory d={detail} />
              {detail.codes.length > 0 && (
                <div>
                  <h3 className="m-0 mb-1 text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">Codes</h3>
                  <ul className="m-0 list-none p-0">{detail.codes.map((x) => <CodeRow key={x.code} c={x} today={today} run={act} busy={busy} showWho={false} />)}</ul>
                </div>
              )}
              {detail.emails.filter((e) => e.kind !== "confirm" || e.status !== "sent").length > 0 && (
                <div>
                  <h3 className="m-0 mb-1 text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">Emails</h3>
                  <ul className="m-0 list-none p-0 text-[0.9rem]">
                    {detail.emails.map((e, i) => (
                      <li key={i} className="py-1">
                        {e.kind === "welcome" ? "Welcome code" : e.kind === "thanks" ? "Thank-you code" : e.kind === "campaign" ? `"${e.subject}"` : e.kind === "gift" ? "A code from you" : "Sign-up link"}
                        <span className="text-ink-soft"> · {e.status === "sent" ? `sent ${dayOf(e.sent_at)}` : e.status === "queued" ? `goes out ${when(e.send_after)}` : e.note || e.status}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
          <GiftForm c={c} openDays={openDays} run={act} busy={busy} />
          <div className="flex flex-wrap gap-2">
            {(c.list === "none" || c.list === "pending") && (
              <Btn kind="light" disabled={busy} onClick={async () => { if (await ask({ title: "Email a sign-up link?", body: <>It goes to <strong className="break-all">{c.email}</strong>. They join the email list only if they tap it.</>, yes: "Yes, email it" })) act({ action: "contact.invite", id: c.id }); }}>Email them a sign-up link</Btn>
            )}
            {c.list !== "unsubscribed" && (
              <Btn kind="danger" disabled={busy} onClick={async () => { if (await ask({ title: `Take ${c.name || c.email} off the email list?`, body: "They'll get no promo emails or thank-you codes.", yes: "Yes, take them off", danger: true })) act({ action: "contact.unsubscribe", id: c.id }); }}>Take off the list</Btn>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * A code for one customer: to make up for a mistake, or to thank a regular.
 * Without `c`, it's for anyone by the email address typed in (someone who called, say):
 * they're added to Customers without joining the email list.
 */
function GiftForm({ c, openDays, run, busy }: { c?: Customer; openDays: number[]; run: Run; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [o, setO] = useState<OfferDraft>({ type: "dollars", value: "10", min: "0", validDays: "30", days: openDays });
  const [note, setNote] = useState("");
  const [to, setTo] = useState("");
  const [name, setName] = useState("");
  const [problem, setProblem] = useState("");
  const canEmail = !c || c.list !== "unsubscribed";
  const [email, setEmail] = useState(canEmail);
  const offer = useMemo(() => toOffer(o, openDays), [o, openDays]);
  const id = c ? `gift-${c.id}` : "gift-new";
  const address = c ? c.email : to.trim().toLowerCase();
  if (!open) {
    if (c) return <Btn kind="dark" onClick={() => setOpen(true)}>Make a code for {c.name.split(" ")[0] || "them"}</Btn>;
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink/10 bg-white px-4 py-3">
        <p className="m-0 text-[0.92rem] text-ink-soft">Someone not in Customers? Make them a code with their email address.</p>
        <Btn kind="light" onClick={() => setOpen(true)}>Code for any email</Btn>
      </div>
    );
  }
  async function make(e: FormEvent) {
    e.preventDefault();
    if (!offer || (offer.type !== "delivery" && !(offer.value > 0))) return;
    if (!c && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) { setProblem("Type their email address: the code only works with it."); return; }
    setProblem("");
    const who = c ? { contactId: c.id } : { email: address, name: name.trim() };
    const mail = email && canEmail;
    if (!(await ask({
      title: mail ? "Make this code and email it?" : "Make this code?",
      body: <>{offerText(offer)}, for <strong className="break-all">{address}</strong>.{mail ? " It's emailed right away." : " It isn't emailed: read it to them."}</>,
      yes: mail ? "Yes, make and email it" : "Yes, make it",
    }))) return;
    if (await run({ action: "code.gift", ...who, offer, note, send: email && canEmail })) { setOpen(false); setNote(""); setTo(""); setName(""); }
  }
  return (
    <form onSubmit={make} className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-lg bg-white p-4" noValidate aria-label={c ? undefined : "A code for any email"}>
      <h3 className="m-0 text-[1rem] font-semibold text-ink">{c ? `A code for ${c.name || c.email}` : "A code for any email"}</h3>
      {!c && (
        <div className="grid gap-3 room-sm:grid-cols-2">
          <div>
            <Label htmlFor={`${id}-email`}>Their email</Label>
            <input id={`${id}-email`} type="email" inputMode="email" autoComplete="off" className={fieldClass} value={to} maxLength={200}
              onChange={(e) => setTo(e.target.value)} aria-invalid={!!problem} aria-describedby={problem ? `${id}-problem` : undefined} />
          </div>
          <div>
            <Label htmlFor={`${id}-name`}>Their name (optional)</Label>
            <input id={`${id}-name`} autoComplete="off" className={fieldClass} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          </div>
          {problem && <p id={`${id}-problem`} role="alert" className="m-0 text-[0.9rem] text-tomato room-sm:col-span-2">{problem}</p>}
        </div>
      )}
      <OfferFields id={id} o={o} set={setO} openDays={openDays} allowNone={false} />
      <div>
        <Label htmlFor={`${id}-note`}>Note in the email (optional)</Label>
        <textarea id={`${id}-note`} className={cn(fieldClass, "h-auto min-h-20 py-3")} rows={3} maxLength={600} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Sorry about the wait on Friday. Your next dinner is on us." />
      </div>
      <label className={cn("flex items-start gap-3 text-[0.95rem]", !canEmail && "opacity-60")}>
        <input type="checkbox" checked={email && canEmail} disabled={!canEmail} onChange={(e) => setEmail(e.target.checked)} className="mt-0.5 size-[18px] accent-[var(--ink)]" />
        <span>{canEmail ? "Email it to them" : "They unsubscribed, so it can't be emailed. Read them the code instead."}</span>
      </label>
      {offer && <p className="m-0 text-[0.9rem] text-ink-soft">{offerText(offer)}. Works once, only with {address || "that email address"}.{!c && " They aren't added to the email list."}</p>}
      <div className="flex gap-2">
        <Btn type="submit" kind="dark" disabled={busy} className="flex-1">Make the code</Btn>
        <Btn kind="ghost" onClick={() => { setOpen(false); setProblem(""); }}>Cancel</Btn>
      </div>
    </form>
  );
}
