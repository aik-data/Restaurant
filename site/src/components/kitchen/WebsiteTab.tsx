/*
 * Settings (owners only; staff have just DeviceSettings.tsx). This device; the notice above the home
 * page headline; reservations (ReservationSettings.tsx); delivery by DoorDash: on or off, the fees by
 * distance (booked by hand on DoorDash's website), and where DoorDash keys are saved (only the
 * sandbox) the choice to book automatically and a test DoorDash delivery quote; card payments
 * (Clover) and the nightly sales email; the staff PIN; and who changed what (activity log).
 */
import { useEffect, useState, type FormEvent } from "react";
import { IconAlertTriangle, IconCalendarUser, IconArrowRight, IconChevronLeft, IconChevronRight, IconCreditCard, IconHistory, IconKey, IconSpeakerphone, IconTruckDelivery, IconCheck, IconCircleCheck, IconCircleX, IconCopy, IconDeviceMobile, IconLoader2, IconPlus, IconX, type Icon } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { AddressInput } from "@/components/ui/address-input";
import { addressSuggestions, checkClover, courierQuote, SignedOut, type CloverCheck, type DeliveryFee, type DeliveryQuote, type State } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, fieldClass, Label, shortDate, Toggle, ShowMore, useSection, useWide } from "./ui";
import { ask, copyText } from "./confirm";
import DeviceSettings from "./DeviceSettings";
import ReservationSettings from "./ReservationSettings";

const LINKS = [
  { value: "", label: "No link" },
  { value: "pickup", label: "Online pickup ordering" },
  { value: "order", label: "Catering order form" },
  { value: "events", label: "Private events page" },
  { value: "gift-cards", label: "Gift cards" },
  { value: "#menu", label: "The menu" },
  { value: "#catering", label: "Catering info" },
  { value: "#visit", label: "Hours & directions" },
];
const MAX = 90;
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const SECTIONS = ["device", "notice", "reservations", "delivery", "payments", "access", "log"] as const;
type Section = (typeof SECTIONS)[number];

/**
 * Settings as a list, each with how it's set now. A phone: the list, then the one tapped with
 * a way back. A computer: the list stays on the left.
 */
export default function WebsiteTab({ state, run, busy, who, unlocked, onSignOut, token, deviceToken, onSignedOut, onDone, onChanged, say }: {
  state: State; run: Run; busy: boolean; who: string; unlocked: boolean; onSignOut: () => void; token: string; deviceToken: string; onSignedOut: (why: string) => void;
  onDone: (text: string) => void; onChanged: () => void; say: (kind: "ok" | "err", text: string) => void;
}) {
  const beside = useWide(1024);
  const [at, setAt] = useSection<Section | "list">("website", ["list", ...SECTIONS], "list");
  const section: Section | null = at === "list" ? (beside ? "device" : null) : at;
  const list: { id: Section; Icon: Icon; title: string; now: string }[] = [
    { id: "device", Icon: IconDeviceMobile, title: "This device", now: "Notifications, text size, sign out" },
    { id: "notice", Icon: IconSpeakerphone, title: "Website notice", now: state.live.notice ? `“${state.live.notice.text}”` : "Nothing showing" },
    { id: "reservations", Icon: IconCalendarUser, title: "Reservations", now: state.reservations?.on ? "Guests can book online" : "Online booking is off" },
    { id: "delivery", Icon: IconTruckDelivery, title: "Delivery", now: state.deliveryOn ? "On" : "Off: pickup only" },
    { id: "payments", Icon: IconCreditCard, title: "Payments and sales email", now: state.live.pickupMode === "live" ? "Taking cards" : "Test mode: no cards charged" },
    { id: "access", Icon: IconKey, title: "Staff PIN", now: "The PIN for the kitchen tablet" },
    { id: "log", Icon: IconHistory, title: "Recent changes", now: state.log[0] ? `${state.log[0].who}: ${state.log[0].action}` : "Nothing yet" },
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(260px,340px)_minmax(0,760px)] lg:items-start lg:gap-6">
      {(beside || !section) && (
        <ul aria-label="Settings" className="m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] gap-2.5 p-0">
          {list.map(({ id, Icon: I, title, now }) => (
            <li key={id}>
              <button type="button" onClick={() => setAt(id)} aria-current={section === id || undefined}
                className={cn("flex min-h-[4.6rem] w-full cursor-pointer items-center gap-4 rounded-2xl border border-ink/10 bg-white px-4 py-3 text-left shadow-[var(--k-shadow)] hover:border-ink/40 focus-visible:outline-3 focus-visible:outline-gold-ink", section === id && "border-ink bg-gold/20 hover:border-ink")}>
                <I size={27} stroke={1.6} className="shrink-0 text-gold-ink" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[1.08rem] leading-tight font-semibold text-ink">{title}</span>
                  <span className="mt-0.5 block truncate text-[0.94rem] text-ink-soft">{now}</span>
                </span>
                <IconChevronRight size={20} className="shrink-0 text-ink-soft" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {section && (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          {!beside && <Btn kind="light" className="justify-self-start" onClick={() => setAt("list")}><IconChevronLeft size={20} aria-hidden="true" /> All settings</Btn>}
          {section === "notice" && <Notice state={state} run={run} busy={busy} />}
          {section === "delivery" && <>
            <DeliverySettings state={state} run={run} busy={busy} />
            {state.uber && <CourierQuote by="Uber" token={token} onSignedOut={onSignedOut} />}
            {state.doordash && <CourierQuote by="DoorDash" token={token} onSignedOut={onSignedOut} />}
          </>}
          {section === "device" && <DeviceSettings token={deviceToken} who={who} role="owner" unlocked={unlocked} onSignOut={onSignOut} onDone={onDone} />}
          {section === "reservations" && <ReservationSettings token={token} today={state.today} say={say} onSignedOut={onSignedOut} onChanged={onChanged} />}
          {section === "access" && <StaffAccess state={state} run={run} busy={busy} />}
          {section === "payments" && <>
            <Payments token={token} live={state.live.pickupMode === "live"} onSignedOut={onSignedOut} />
            {state.nightly && <Nightly n={state.nightly} run={run} busy={busy} />}
          </>}
          {section === "log" && <Changes log={state.log} />}
        </div>
      )}
    </div>
  );
}

/** Who changed what */
function Changes({ log }: { log: State["log"] }) {
  return (
    <Card title="Recent changes" hint="Every change made in this app, newest first.">
      {log.length ? (
        <ShowMore items={log} first={12}>
          {(shown) => (
            <ol className="m-0 list-none divide-y divide-ink/10 p-0">
              {shown.map((l, i) => (
                <li key={i} className="py-3">
                  <p className="m-0 text-[1rem] text-ink">{l.action}</p>
                  <p className="m-0 text-[0.9rem] text-ink-soft">{l.who} · {when(l.at)}</p>
                </li>
              ))}
            </ol>
          )}
        </ShowMore>
      ) : (
        <p className="m-0 text-ink-soft">Nothing yet.</p>
      )}
    </Card>
  );
}

/**
 * Who can see what: the staff PIN opens only the kitchen view (orders without
 * prices, upcoming catering) once there's an owner PIN. Changing the staff
 * PIN signs every kitchen device out.
 */
/** The last payment notice from Clover, in a line */
function noticeText(n: CloverCheck["notice"]) {
  if (!n) return "No payment notice from Clover yet";
  const when = new Date(n.at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  if (n.status === 401) return `Clover's last payment notice (${when}) had the wrong signature`;
  if (n.status >= 400) return `Clover's last payment notice (${when}) wasn't taken: ${n.result}`;
  return `Clover's last payment notice came in ${when}`;
}

/** Card payments: are the Clover keys saved in Cloudflare, and do they work? */
function Payments({ token, live, onSignedOut }: { token: string; live: boolean; onSignedOut: (why: string) => void }) {
  const [res, setRes] = useState<CloverCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState("");
  const check = async () => {
    setChecking(true);
    setErr("");
    try {
      setRes(await checkClover(token));
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut(e.message);
      else setErr(e instanceof Error && e.message ? e.message : "Couldn't check just now. Try again.");
    } finally {
      setChecking(false);
    }
  };
  const line = (ok: boolean, text: string) => (
    <li className="flex items-start gap-2 py-1">
      {ok ? <IconCircleCheck size={20} stroke={1.75} className="mt-px shrink-0 text-[#2F7A47]" aria-label="Working" /> : <IconCircleX size={20} stroke={1.75} className="mt-px shrink-0 text-tomato" aria-label="Not working" />}
      <span>{text}</span>
    </li>
  );
  return (
    <Card
      title="Card payments (Clover)"
      hint={live
        ? "Online orders are paid on Clover's secure page before they reach the kitchen. Cancelling a paid order refunds the card."
        : "Online ordering is in test mode: orders come in marked TEST and no card is charged."}
    >
      <Btn kind="light" disabled={checking} onClick={check}>
        {checking && <IconLoader2 className="animate-spin" size={18} />} Check the Clover connection
      </Btn>
      {err && <p role="alert" className="mt-3 mb-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato">{err}</p>}
      {res && (
        <div role="status" className="mt-3">
          <ul className="m-0 list-none p-0 text-[0.95rem] text-ink">
            {line(!!res.merchant, res.merchant ? `Connected to ${res.merchant}` : "Not connected to the Clover account")}
            {line(!!res.tax, res.tax ? `Tax rate: ${res.tax}` : "The 8.25% tax rate wasn't found")}
            {line(res.payments === "ok", res.payments === "ok" ? "The payment page opens (nothing was charged)" : "The payment page didn't open")}
            {line(res.webhookSecret, res.webhookSecret ? "Payment notices are signed" : "The payment notice secret isn't saved yet")}
            {line(!!res.notice && res.notice.status < 400, noticeText(res.notice))}
          </ul>
          {!res.notice && (
            <p className="mt-2 mb-0 text-[0.9rem] leading-snug text-ink-soft">
              Clover tells the website the moment a customer pays, once its Hosted Checkout settings have the webhook URL
              https://perfettotehachapi.com/api/clover/webhook (press Generate, then Save, and save that signing secret in
              Cloudflare). Until then paid orders still come in, within about a minute.
            </p>
          )}
          {res.problems.length > 0 && (
            <ul className="mt-2 mb-0 list-disc pl-5 text-[0.9rem] text-ink-soft">
              {res.problems.map((p) => <li key={p}>{p}</li>)}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

/**
 * Delivery by DoorDash on the pickup page: on or off, and how it's booked. By hand (DoorDash
 * Drive On-Demand): the customer's fee by distance, DoorDash's booking page, and who asked for
 * delivery farther out. Automatically (only with the DoorDash keys): where DoorDash sends updates.
 */
function DeliverySettings({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const on = !!state.deliveryOn;
  const mode = state.deliveryMode || "manual";
  const manual = mode === "manual";
  const by = mode === "uber" ? "Uber" : "DoorDash";
  const hook = state.doordashWebhook || null;
  const modes = [
    ["manual", "By hand on DoorDash's website", "Works now. Your fees by distance."],
    ...(state.uber ? [["uber", "Automatically (Uber Direct)", "Uber's price and live tracking. Up to about 10 miles."]] : []),
    ...(state.doordash ? [["api", "Automatically (DoorDash's API)", "Needs DoorDash's approval. DoorDash's price, live tracking."]] : []),
  ] as const;
  return (
    <Card
      title="Delivery"
      hint={manual
        ? "Customers can choose delivery on the pickup page and pay your delivery fee for how far away they are. Staff book each delivery on DoorDash's website: the order shows everything to copy, and when to book it by. Their tip goes to the driver."
        : `Customers can choose delivery on the pickup page. They pay ${by}'s price rounded up to the next dollar, and their tip goes to the driver. It's booked with ${by} as soon as it's paid. If ${by}'s price goes up before then, the restaurant covers up to $2; more than that waits here for you.`}
    >
      <Toggle on={on} disabled={busy} onChange={async (v) => { if (await ask(v
        ? { title: "Turn on delivery?", body: "Customers can choose delivery on the pickup page right away.", yes: "Yes, turn it on" }
        : { title: "Turn off delivery?", body: "Customers can only order pickup. Deliveries already ordered still go out.", yes: "Yes, turn it off" })) run({ action: "delivery", on: v }); }} label="Offer delivery on the pickup page" detail={on ? "On: customers can choose delivery." : "Off: pickup only."} />
      {modes.length > 1 && (
        <fieldset className="mt-4 border-t border-ink/10 pt-3">
          <legend className="sr-only">How deliveries are booked</legend>
          <p className="m-0 mb-2 font-semibold text-ink">How deliveries are booked</p>
          {modes.map(([v, label, note]) => (
            <label key={v} className="flex cursor-pointer items-start gap-2.5 py-1.5 text-[0.95rem] text-ink">
              <input type="radio" name="delivery-mode" className="mt-1 size-4 accent-ink" checked={(state.deliveryMode || "manual") === v} disabled={busy} onChange={() => run({ action: "delivery.mode", mode: v })} />
              <span><span className="font-medium">{label}</span><span className="block text-[0.9rem] text-ink-soft">{note}</span></span>
            </label>
          ))}
        </fieldset>
      )}
      {manual && <DeliveryFees fees={state.deliveryFees || []} link={state.deliveryOwnLink || ""} run={run} busy={busy} />}
      {mode === "uber" && state.uberWebhook && (
        <div className="mt-4 border-t border-ink/10 pt-3 text-[0.92rem]">
          <p className="m-0 font-semibold text-ink">Live delivery updates</p>
          <p className="mt-1 mb-2 text-ink-soft">
            So orders show where the driver is: in the Uber Direct dashboard → Developer → Webhooks, add a webhook with this address, then save its signing key in Cloudflare
            (this Worker → Settings → Variables and Secrets) as a secret named <strong>UBER_WEBHOOK_SECRET</strong>. Without it, the app still checks with Uber every couple of minutes.
          </p>
          <CopyRow label="Address" value={state.uberWebhook.url} />
          <p className={cn("mt-2 mb-0 flex items-center gap-1.5", state.uberWebhook.signed ? "text-[#2F7A47]" : "text-ink-soft")}>
            {state.uberWebhook.signed ? <><IconCheck size={16} aria-hidden="true" /> Signing key saved</> : "Signing key not saved yet"}
          </p>
        </div>
      )}
      {mode === "api" && hook && (
        <div className="mt-4 border-t border-ink/10 pt-3 text-[0.92rem]">
          <p className="m-0 font-semibold text-ink">Live delivery updates</p>
          <p className="mt-1 mb-2 text-ink-soft">
            So orders show where the driver is: in the DoorDash Developer Portal → Webhooks, add a webhook with this address, choose Basic authentication, and paste the key in its Authorization box. Without it, the app still checks with DoorDash every couple of minutes.
          </p>
          <CopyRow label="Address" value={hook.url} />
          <CopyRow label="Key" value={hook.key} />
        </div>
      )}
    </Card>
  );
}

/** "7.5" for a distance, "7.99" or "8" for dollars */
const num = (n: number) => String(Math.round(n * 100) / 100);

/**
 * The customer's delivery fee by distance (straight-line miles from the restaurant, as
 * DoorDash's booking page shows them): up to 5 rows, each farther than the last. Past the last
 * one the pickup page says it's too far. And DoorDash's booking page, if the store has its own link.
 */
function DeliveryFees({ fees, link, run, busy }: { fees: DeliveryFee[]; link: string; run: Run; busy: boolean }) {
  const saved = JSON.stringify({ fees, link });
  const [rows, setRows] = useState(() => fees.map((f) => ({ upTo: num(f.upTo), fee: num(f.fee) })));
  const [ownLink, setOwnLink] = useState(link);
  // The saved fees changed (another phone, or this one saved): start from them again
  useEffect(() => { setRows(fees.map((f) => ({ upTo: num(f.upTo), fee: num(f.fee) }))); setOwnLink(link); }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (i: number, k: "upTo" | "fee", v: string) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const changed = JSON.stringify({ fees: rows.map((r) => ({ upTo: Number(r.upTo), fee: Number(r.fee) })), link: ownLink.trim() }) !== saved;
  const last = rows.length ? rows[rows.length - 1].upTo : "";
  const save = (e: FormEvent) => {
    e.preventDefault();
    run({ action: "delivery.fees", fees: rows.map((r) => ({ upTo: Number(r.upTo), fee: Number(r.fee) })), link: ownLink.trim() });
  };
  return (
    <form onSubmit={save} className="mt-4 border-t border-ink/10 pt-3" aria-label="Delivery fees">
      <p className="m-0 font-semibold text-ink">Delivery fee by distance</p>
      <p className="mt-1 mb-2 text-[0.9rem] text-ink-soft">Miles from the restaurant in a straight line, the way DoorDash's booking page shows them. Set each fee a little above what DoorDash charges you for that distance.</p>
      <ul className="m-0 grid list-none gap-2 p-0">
        {rows.map((r, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2 text-[0.95rem] text-ink">
            <label htmlFor={`dfee-mi-${i}`}>Up to</label>
            <input id={`dfee-mi-${i}`} inputMode="decimal" className={cn(fieldClass, "w-20")} value={r.upTo} onChange={(e) => set(i, "upTo", e.target.value)} aria-label={`Distance ${i + 1}, miles`} />
            <span>miles:</span>
            <span aria-hidden="true">$</span>
            <input id={`dfee-fee-${i}`} inputMode="decimal" className={cn(fieldClass, "w-20")} value={r.fee} onChange={(e) => set(i, "fee", e.target.value)} aria-label={`Fee up to ${r.upTo || "?"} miles, dollars`} />
            {rows.length > 1 && (
              <button type="button" className="inline-flex size-10 items-center justify-center rounded-full text-ink-soft hover:bg-ink/8 hover:text-ink" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} aria-label={`Remove up to ${r.upTo} miles`}>
                <IconX size={18} />
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 mb-0 text-[0.9rem] text-ink-soft">Farther than {last || "that"} miles: no delivery (the pickup page says it's too far, and offers pickup instead).</p>
      {rows.length < 5 && (
        <Btn kind="light" className="mt-2" onClick={() => setRows((x) => [...x, { upTo: String((Number(x.at(-1)?.upTo) || 0) + 2), fee: x.at(-1)?.fee || "10" }])}>
          <IconPlus size={18} /> Add a distance
        </Btn>
      )}
      <div className="mt-3">
        <Label htmlFor="dfee-link">DoorDash's booking page (optional)</Label>
        <input id="dfee-link" type="url" className={cn(fieldClass, "w-full")} placeholder="https://www.doordash.com/merchant/orders#request-delivery" value={ownLink} onChange={(e) => setOwnLink(e.target.value)} />
        <p className="mt-1 mb-0 text-[0.9rem] text-ink-soft">The Open DoorDash button goes here. Paste the address from DoorDash's Request a delivery page if your store has its own.</p>
      </div>
      <Btn kind="dark" type="submit" className="mt-3" disabled={busy || !changed}>Save delivery fees</Btn>
    </form>
  );
}

/** A value to paste somewhere else, with a Copy button */
function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (await copyText(`the ${label.toLowerCase()}`, value)) { setCopied(true); window.setTimeout(() => setCopied(false), 2500); }
  };
  return (
    <div className="mt-1.5 flex items-center gap-2">
      <span className="w-16 shrink-0 text-ink-soft">{label}</span>
      <code className="min-w-0 flex-1 truncate rounded-md bg-paper-2 px-2 py-1.5 font-mono text-[0.84rem] text-ink">{value}</code>
      <Btn kind="light" onClick={copy} aria-label={`Copy the ${label.toLowerCase()}`}>
        {copied ? <IconCheck size={17} aria-hidden="true" /> : <IconCopy size={17} stroke={1.6} aria-hidden="true" />} {copied ? "Copied" : "Copy"}
      </Btn>
    </div>
  );
}

const clock = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" }) : "not given";

/** A test DoorDash delivery quote: can a Dasher deliver there, for how much, and when. Books nothing */
function CourierQuote({ by, token, onSignedOut }: { by: "DoorDash" | "Uber"; token: string; onSignedOut: (why: string) => void }) {
  const id = by === "Uber" ? "ub" : "dd";
  const [f, setF] = useState({ address: "", phone: "", orderValue: "40" });
  const [res, setRes] = useState<DeliveryQuote | null>(null);
  const [err, setErr] = useState("");
  const [asking, setAsking] = useState(false);
  // Address suggestions while typing (AddressInput shows them under the field)
  const findAddresses = async (q: string) => (await addressSuggestions(token, q)).suggestions;
  async function ask(e: FormEvent) {
    e.preventDefault();
    setErr("");
    setRes(null);
    setAsking(true);
    try {
      setRes(await courierQuote(token, by, { address: f.address.trim(), phone: f.phone.trim(), orderValue: Number(f.orderValue) }));
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut(e.message);
      else setErr(e instanceof Error && e.message ? e.message : `Couldn't ask ${by} just now. Try again.`);
    } finally {
      setAsking(false);
    }
  }
  return (
    <Card title={`Test ${by === "Uber" ? "an Uber" : "a DoorDash"} delivery`} hint={`Asks ${by} whether a driver can bring an order from the restaurant to this address, what it costs and when it gets there. Nothing is booked and nothing is charged.`}>
      <form onSubmit={ask} className="grid gap-3" noValidate>
        <div>
          <Label htmlFor={`${id}-address`}>Delivery address</Label>
          <AddressInput id={`${id}-address`} className={fieldClass} value={f.address} onValueChange={(address) => setF((v) => ({ ...v, address }))} find={findAddresses} placeholder="Start typing: street, city" autoComplete="off" />
        </div>
        <div className="flex flex-wrap gap-3">
          <div className="min-w-[160px] flex-1">
            <Label htmlFor={`${id}-phone`}>Customer's phone (optional)</Label>
            <input id={`${id}-phone`} className={fieldClass} type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="The restaurant's, if empty" />
          </div>
          <div className="w-[130px]">
            <Label htmlFor={`${id}-value`}>Order value ($)</Label>
            <input id={`${id}-value`} className={fieldClass} inputMode="decimal" value={f.orderValue} onChange={(e) => setF({ ...f, orderValue: e.target.value.replace(/[^\d.]/g, "") })} />
          </div>
        </div>
        <div><Btn type="submit" kind="dark" disabled={asking || f.address.trim().length < 8}>{asking && <IconLoader2 className="animate-spin" size={18} />} Get a quote</Btn></div>
      </form>
      {err && <p role="alert" className="mt-3 mb-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato">{err}</p>}
      {res && (
        <div role="status" className="mt-3 rounded-lg bg-paper px-4 py-3 text-[0.95rem] text-ink">
          <p className="m-0 flex items-center gap-2 font-semibold"><IconCircleCheck size={20} stroke={1.75} className="text-[#2F7A47]" aria-hidden="true" /> {by} can deliver there</p>
          <ul className="mt-2 mb-0 list-none p-0">
            <li>Delivery fee: <strong>{res.fee == null ? "not given" : `$${res.fee.toFixed(2)}`}</strong>{res.currency && res.currency !== "USD" ? ` ${res.currency}` : ""}</li>
            {res.pickupAt && <li>Driver picks up about {clock(res.pickupAt)}</li>}
            <li>Drops off about {clock(res.dropoffAt)}</li>
          </ul>
          <p className="mt-2 mb-0 text-[0.84rem] text-ink-soft">A test quote shows how it works; the fee may not be {by}'s real price for Tehachapi. Quote {res.id}, good for {by === "Uber" ? 15 : 5} minutes.</p>
        </div>
      )}
    </Card>
  );
}

function StaffAccess({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const [pin, setPin] = useState("");
  if (!state.ownerPin) {
    return (
      <Card title="Staff access">
        <p className="m-0 flex gap-2 rounded-lg bg-gold/18 px-3.5 py-3 text-[0.92rem] leading-snug text-ink">
          <IconAlertTriangle size={18} stroke={1.75} className="mt-0.5 shrink-0 text-gold-ink" aria-hidden="true" />
          <span>
            There's no owner PIN yet, so the staff PIN opens everything here, sales included. Add an owner PIN in Cloudflare
            (the perfetto-catering Worker, Settings, Variables and Secrets, a secret named <strong>OWNER_PIN</strong>). After that the staff PIN
            opens only the kitchen view, and you sign in with the owner PIN.
          </span>
        </p>
      </Card>
    );
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!(await ask({ title: "Change the staff PIN?", body: "Every kitchen device signs out and needs the new PIN.", yes: "Yes, change it" }))) return;
    if (await run({ action: "staffPin", pin: pin.trim() })) setPin("");
  }
  return (
    <Card title="Staff access" hint="The staff PIN opens the kitchen view: tonight's orders without prices, Ready and Picked up, pause, busy mode, sold out tonight, and upcoming catering. Nothing on this page.">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2" noValidate>
        <div className="min-w-[180px] flex-1">
          <Label htmlFor="staff-pin">New staff PIN</Label>
          <input id="staff-pin" className={cn(fieldClass, "tracking-[0.3em]")} type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} maxLength={8} placeholder="4 to 8 numbers" />
        </div>
        <Btn type="submit" kind="dark" disabled={busy || pin.trim().length < 4}>Change staff PIN</Btn>
      </form>
      <p className="mt-3 mb-0 text-[0.9rem] text-ink-soft">Change it when someone leaves. Every kitchen device signs out and needs the new PIN.{state.staffPinChanged ? "" : " (Right now it's the one set in Cloudflare.)"}</p>
    </Card>
  );
}

function Notice({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const n = state.live.notice;
  const [f, setF] = useState({ text: n?.text ?? "", href: n?.href ?? "", until: n?.until ?? "" });
  const [err, setErr] = useState("");
  // Keep the form in step when the notice changes (saved here or on another phone)
  useEffect(() => { setF({ text: n?.text ?? "", href: n?.href ?? "", until: n?.until ?? "" }); }, [n?.text, n?.href, n?.until]);
  const changed = f.text !== (n?.text ?? "") || f.href !== (n?.href ?? "") || f.until !== (n?.until ?? "");

  async function save(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!f.text.trim()) return setErr("Write the notice, or tap Remove to take it down.");
    await run({ action: "notice", text: f.text, href: f.href, until: f.until });
  }

  return (
    <Card title="Home page notice" hint="The short line above the big headline on the home page. Good for holidays, closures or a catering push.">
      <div className="mb-5 rounded-lg bg-night px-4 py-5" aria-label="Preview">
        <p className="m-0 mb-2 text-[0.8rem] font-semibold tracking-[0.18em] text-cream/55 uppercase">{n ? "Showing now" : "Nothing showing"}{changed && f.text ? " · preview of your changes" : ""}</p>
        {f.text.trim() ? (
          <span className="inline-flex items-center gap-2.5 rounded-full border border-gold/45 bg-night/55 py-1.5 pr-4 pl-3 text-[0.9rem] text-cream">
            <span className="size-1.5 rounded-full bg-gold" aria-hidden="true" />{f.text.trim()}{f.href && <IconArrowRight size={14} className="text-gold-2" aria-hidden="true" />}
          </span>
        ) : (
          <span className="text-[0.9rem] text-cream/55 italic">No notice on the home page.</span>
        )}
      </div>
      <form onSubmit={save} className="grid gap-4" noValidate>
        <div>
          <Label htmlFor="n-text" extra={<span className={cn(f.text.length > MAX - 10 && "text-tomato")}>{f.text.length}/{MAX}</span>}>Notice</Label>
          <input id="n-text" className={fieldClass} maxLength={MAX} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} placeholder="e.g. Closed Christmas Day · Open Christmas Eve until 6" />
        </div>
        <div>
          <Label htmlFor="n-href">When tapped, go to</Label>
          <select id="n-href" className={fieldClass} value={f.href} onChange={(e) => setF({ ...f, href: e.target.value })}>
            {LINKS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
          </select>
        </div>
        <div className="max-w-[240px]">
          <Label htmlFor="n-until">Last day to show (optional)</Label>
          <input id="n-until" type="date" min={state.today} className={fieldClass} value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} />
        </div>
        <p className="mt-[-6px] mb-0 text-[0.84rem] text-ink-soft">{f.until ? `It comes down by itself after ${shortDate(f.until)}.` : "With no last day, it stays up until you remove it."}</p>
        {err && <p role="alert" className="m-0 text-[0.92rem] text-tomato">{err}</p>}
        <div className="flex flex-wrap gap-2">
          <Btn type="submit" kind="dark" disabled={busy || !changed}>Save notice</Btn>
          {n && <Btn kind="danger" disabled={busy} onClick={async () => { if (await ask({ title: "Take the notice down?", body: <>“{n.text}” comes off the home page.</>, yes: "Yes, take it down" })) run({ action: "notice", clear: true }); }}>Remove</Btn>}
        </div>
      </form>
    </Card>
  );
}

/** The day's sales by email at 10 p.m. (nightly.js) */
function Nightly({ n, run, busy }: { n: NonNullable<State["nightly"]>; run: Run; busy: boolean }) {
  return (
    <Card title="Nightly sales email" hint="At 10 p.m., the day's sales in store and online, what sold most, and anything that needs a look, to the restaurant's inbox (where catering requests go). Not sent on days with no sales.">
      {n.ready ? (
        <>
          <Toggle label="Email the day's sales at 10 p.m." detail={n.on ? (n.sent ? `On. Last sent ${shortDate(n.sent)}.` : "On.") : "Off."} on={n.on} disabled={busy} onChange={(v) => run({ action: "nightlyEmail", value: v })} />
          <Btn kind="light" className="mt-3" disabled={busy} onClick={async () => { if (await ask({ title: "Email today's sales now?", body: "Sales so far today go to the restaurant's inbox.", yes: "Yes, send it" })) run({ action: "nightlyEmail.send" }); }}>Send today's now</Btn>
        </>
      ) : (
        <p className="m-0 text-[0.92rem] text-ink-soft">Email isn't set up yet, so this can't be sent.</p>
      )}
    </Card>
  );
}
