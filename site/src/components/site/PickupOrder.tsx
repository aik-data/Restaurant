import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type SyntheticEvent } from "react";
import { MotionConfig, motion, useInView, useReducedMotion } from "motion/react";
import { IconArrowRight, IconCheck, IconChevronDown, IconChevronLeft, IconChevronRight, IconLeaf, IconLoader2, IconPlus, IconStarFilled, IconX } from "@tabler/icons-react";
import { D } from "@/lib/data";
import { TRAVEL_MIN, customerOptionsText, deliveryTimes, isSoupSide, lineKey, needsDressing, optionsText, sidesWords, orderingStatus, parseLineKey, pickupMenu, pickupSlots, pickupTotals, timeLabel, toMinutes } from "@/lib/pickup.js";
import { loadLive, type Live } from "@/lib/live";
import { codeEnd, giftSplit, goodDates, normalizeCode } from "@/lib/giftcards.js";
import { backendUrl } from "@/lib/endpoint";
import { clearDraft, loadDraft, saveDraft } from "@/lib/draft";
import { Input } from "@/components/ui/input";
import { AddressInput } from "@/components/ui/address-input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { cash, money } from "@/lib/format";
import { asset, cn } from "@/lib/utils";
import { Field, FormMessage, Section, Stepper, SummaryCard, fieldInvalid, headerHeight, inputClass, scrollUnderHeader } from "./form-kit";
import { MobileTotal } from "./order/EstimateCard";

const DRAFT_KEY = "perfetto-pickup-draft";
// While the customer is on Clover's payment page: which checkout, and what to put back if they return without paying
const PAYING_KEY = "perfetto-pickup-paying";
type Paying = { id: string; promo: string; tip: Tip; customTip: string; specials: boolean; delivery?: boolean; gift?: string };
/** A gift card the server knows (worker/src/giftcards.js): its code and balance */
type Gift = { code: string; balance: number; good?: string };
/** A delivery price the server keeps (worker/src/deliveries.js): fee is what the customer pays, travel the
 * minutes from the kitchen to the door; key what it was asked for (the address, note and arrival time) */
type Quote = { quote: string; fee: number; dropoffLabel: string; travel: number; at: string; got: number; key: string };
/** A quote is good for 5 minutes at DoorDash: an older one is asked again before ordering */
const QUOTE_FRESH_MS = 4 * 60_000;
/** Enough of an address to ask DoorDash about: a street number and a few words */
const addressReady = (a: string) => a.trim().length >= 8 && /\d/.test(a);
const ASAP = "asap";
type Tip = { kind: "percent" | "amount" | "none"; value: number };
type Msg = { kind: "ok" | "err"; body: ReactNode; cause?: string } | null;
type Slot = { time: string; label: string; full: boolean };
type Slots = { open: boolean; reason: string; message: string; asap: { time: string; label: string } | null; slots: Slot[]; busy: boolean };
/** Delivery: when it can arrive (time), with when the kitchen has it ready for the driver (ready) */
type Arrival = { time: string; ready: string; label: string; full: boolean };
type Arrivals = { asap: { ready: string; arrive: string; label: string } | null; times: Arrival[] };
type AddOn = { id: string; name: string; price: number };
/** dressings: the salad dressings to choose from (only with the side dressingWith, the house salad, when that's set) */
/** sidePrices: what a side to trade up to costs more ({ "Caesar salad": 4 }); soup: tonight's soup (the soup of the day, or with the soup side) */
/** gf: the kitchen can make it gluten-free; glutenFree: what that costs more, once it can be ordered that way online */
type MenuItem = { id: string; name: string; desc: string; price: number; veg: boolean; soldOut: boolean; special?: boolean; sides?: string[]; sidePrices?: Record<string, number>; soup?: string; addOns?: AddOn[]; dressings?: string[]; dressingWith?: string; gf?: boolean; glutenFree?: number; included?: string[] };
type Line = { key: string; id: string; name: string; qty: number; price: number; amount: number; side?: string; sidePrice?: number; dressing?: string; addOns?: AddOn[]; gf?: boolean; included?: string[]; extra?: boolean };
/** Entrées and pasta: the customer picks salad or soup (and the salad's dressing), any extras and gluten-free, when they add the dish; a salad, its dressing */
const hasOptions = (it: MenuItem) => !!(it.sides?.length || it.addOns?.length || it.dressings?.length || it.glutenFree != null);
type MenuSection = { id: string; title: string; items: MenuItem[]; note?: string };
type Done = {
  number: string; asap: boolean; pickupLabel: string; test: boolean; confirmationSent: boolean; email: string;
  lines: Line[]; subtotal: number; discount?: number; promoCode?: string | null; tax: number; tip: number; tipLabel: string; total: number; ticket: string[];
  allergy?: string;
  /** A gift card that paid for some or all of it: its code's end, what it paid, what went on the card */
  gift?: { end: string; amount: number; pay: number; covers: string; left?: number | null } | null;
  /** A delivery order: where, its price, and DoorDash's tracking link once it's booked */
  delivery?: { address: string; charge: number; free?: boolean; booked: boolean; dropoffLabel: string; trackingUrl: string | null } | null;
};
/** A personal promo code the server checked (it belongs to the email address on the order) */
type Promo = { code: string; type: "dollars" | "percent" | "delivery"; value: number; min: number; max?: number; label: string; text: string; expiresText: string };
const blank = { name: "", phone: "", email: "", notes: "", allergy: "", website: "", address: "", instructions: "" };
/** How long the food allergy can be (worker/src/pickup-orders.js ALLERGY_MAX) */
const ALLERGY_MAX = 150;

// Name, phone and email kept on this device after an order, so they're filled in next time ("Not you?" forgets them)
const ME_KEY = "perfetto-pickup-me";
type Me = { name: string; phone: string; email: string };
function loadMe(): Me | null {
  try {
    const m = JSON.parse(localStorage.getItem(ME_KEY) || "null");
    return m && typeof m.name === "string" && typeof m.phone === "string" && typeof m.email === "string" ? { name: m.name, phone: m.phone, email: m.email } : null;
  } catch {
    return null;
  }
}
function saveMe(m: Me | null) {
  try {
    if (m) localStorage.setItem(ME_KEY, JSON.stringify(m)); else localStorage.removeItem(ME_KEY);
  } catch {
    /* private mode: nothing remembered */
  }
}

/**
 * Online pickup ordering: pick dishes (one menu section at a time, swipe or
 * tap the tabs), a pickup time (as soon as possible, or later tonight) and a
 * tip, and send. Sold-out dishes, paused nights, busy mode and tonight's
 * special come from the kitchen app (lib/live.ts). The backend checks every
 * order again. In test mode no card is charged. In live mode "Pay" goes to
 * Clover's secure payment page; Clover sends the customer back here
 * (/pickup?paid=… or ?unpaid=…), and this page waits until the backend has
 * Clover's word that the payment went through, then shows the order.
 */
export default function PickupOrder() {
  const [live, setLive] = useState<Live | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState(() => new Date());
  // Quantities by cart line: a dish's id, or for entrées and pasta its id with the side and extras (lineKey)
  const [cart, setCart] = useState<Record<string, number>>({});
  // The dish whose salad-or-soup and extras are being chosen
  const [picking, setPicking] = useState<MenuItem | null>(null);
  const [time, setTime] = useState(ASAP);
  // Delivery: when they want it at the door (the kitchen's time is worked back from the drive)
  const [deliverAt, setDeliverAt] = useState(ASAP);
  // Set when a time the customer chose stops being available and goes back to "as soon as possible"
  const [timeNote, setTimeNote] = useState("");
  const [f, setF] = useState(blank);
  // "Someone in this order has a food allergy": ticked, the box for what it is opens
  const [allergyOn, setAllergyOn] = useState(false);
  // The name, phone and email came from an earlier order on this device
  const [remembered, setRemembered] = useState(false);
  const [tip, setTip] = useState<Tip>({ kind: "percent", value: 15 });
  const [customTip, setCustomTip] = useState("");
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<Msg>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  // Back from Clover's payment page: the checkout being confirmed, and whether it's taking a while
  const [confirming, setConfirming] = useState<string | null>(null);
  const [confirmSlow, setConfirmSlow] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // "Email me Perfetto coupons and important updates" (never ticked for them)
  const [specials, setSpecials] = useState(false);
  // A personal promo code: what's typed, and the code once the server says it works for this email address
  const [promoOpen, setPromoOpen] = useState(false);
  const [promoInput, setPromoInput] = useState("");
  const [promo, setPromo] = useState<Promo | null>(null);
  const [promoMsg, setPromoMsg] = useState("");
  const [checking, setChecking] = useState(false);
  // A gift card: what's typed, and the card once the server says it has a balance
  const [giftOpen, setGiftOpen] = useState(false);
  const [giftInput, setGiftInput] = useState("");
  const [gift, setGift] = useState<Gift | null>(null);
  const [giftMsg, setGiftMsg] = useState("");
  const [giftChecking, setGiftChecking] = useState(false);
  // Delivery by DoorDash (only when the restaurant offers it): the price comes from DoorDash for the address
  const [delivery, setDelivery] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteMsg, setQuoteMsg] = useState("");
  // Too far for delivery: they're offered pickup instead
  const [tooFar, setTooFar] = useState(false);
  // The address once it's finished (picked from the list, or typed and left): the price is asked for then,
  // not while it's being typed
  const [addrDone, setAddrDone] = useState("");
  // Minutes from the kitchen to their door, from the last price (a typical drive until there is one)
  const [travel, setTravel] = useState<number>(TRAVEL_MIN);
  // What the newest price was asked for (quoteKey): an answer for anything else is dropped
  const asked = useRef("");
  const promoFromLink = useRef(false);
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

  // A promo code from the link in a promo email (/pickup?code=PF-7K3M-Q9XA)
  useEffect(() => {
    const code = new URLSearchParams(location.search).get("code");
    if (code) {
      setPromoInput(code.slice(0, 20));
      setPromoOpen(true);
      promoFromLink.current = true;
    }
  }, []);

  // Back from Clover's payment page: paid (wait for the payment to be confirmed), or not
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const paid = q.get("paid");
    const unpaid = q.get("unpaid");
    if (paid) { setConfirming(paid.slice(0, 64)); return; }
    if (!unpaid) return;
    history.replaceState(null, "", location.pathname);
    // The pickup time and promo code are freed for the next try
    fetch(backendUrl("pickup/checkout/cancel"), { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ id: unpaid }) }).catch(() => {});
    let was: Paying | null = null;
    try { was = JSON.parse(sessionStorage.getItem(PAYING_KEY) || "null"); sessionStorage.removeItem(PAYING_KEY); } catch { /* nothing kept */ }
    if (was && was.id === unpaid) {
      if (was.tip) setTip(was.tip);
      if (was.customTip) setCustomTip(was.customTip);
      setSpecials(!!was.specials);
      if (was.delivery) setDelivery(true);
      if (was.promo) { setPromoInput(was.promo); setPromoOpen(true); promoFromLink.current = true; }
      if (was.gift) { setGiftInput(was.gift); setGiftOpen(true); }
    }
    setMsg({ kind: "err", body: "Your payment wasn't finished, so your order wasn't placed. Everything is still here: place it again when you're ready." });
  }, []);

  // The browser's Back button from Clover's page brings this page back as it was left: the
  // order button works again, and the unpaid checkout gives back its pickup time and promo code
  useEffect(() => {
    const back = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setLeaving(false);
      setSending(false);
      try {
        const was: Paying | null = JSON.parse(sessionStorage.getItem(PAYING_KEY) || "null");
        sessionStorage.removeItem(PAYING_KEY);
        if (was?.id) fetch(backendUrl("pickup/checkout/cancel"), { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ id: was.id }) }).catch(() => {});
      } catch { /* nothing kept */ }
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);

  // Asks the backend every few seconds until Clover's word on the payment is in
  useEffect(() => {
    if (!confirming) return;
    let alive = true;
    let tries = 0;
    let timer = 0;
    const check = async () => {
      tries++;
      try {
        const res = await fetch(backendUrl(`pickup/checkout?id=${encodeURIComponent(confirming)}`), { headers: { Accept: "application/json" }, cache: "no-store" });
        const body = await res.json().catch(() => ({}));
        if (!alive) return;
        if (res.ok && body.status === "paid" && body.order) {
          try { sessionStorage.removeItem(PAYING_KEY); } catch { /* fine */ }
          history.replaceState(null, "", location.pathname);
          clearDraft(DRAFT_KEY);
          setCart({});
          setDone(body.order);
          setConfirming(null);
          loadLive(true).then(setLive);
          return;
        }
        if (res.status === 404) { setConfirmSlow(true); return; }
      } catch { /* try again */ }
      if (!alive) return;
      if (tries >= 15) setConfirmSlow(true); // about 30 seconds
      if (tries < 120) timer = window.setTimeout(check, tries < 15 ? 2000 : 10_000);
    };
    check();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [confirming]);

  // A cart and details from earlier on this device
  useEffect(() => {
    const me = loadMe();
    if (me) {
      setRemembered(true);
      setF((x) => ({ ...x, ...me }));
    }
    const d = loadDraft<{ cart: Record<string, number>; f: typeof blank; allergyOn?: boolean; delivery?: boolean }>(DRAFT_KEY);
    if (d) {
      // Lines that need salad or soup, or a dressing, but don't have one (saved before we asked) are left out
      const dishes = new Map<string, MenuItem>((pickupMenu(D, null) as MenuSection[]).flatMap((s) => s.items).map((it) => [it.id, it]));
      const kept = Object.fromEntries(Object.entries(d.cart || {}).filter(([k, q]) => {
        const { id, side, dressing } = parseLineKey(k);
        const it = dishes.get(id);
        return typeof q === "number" && q > 0 && !(it?.sides && !it.sides.includes(side)) && !(it && needsDressing(it, side) && !dressing);
      }));
      setCart(kept);
      // What was typed in the draft wins over remembered details, but blanks don't wipe them
      const typed = Object.fromEntries(Object.entries(d.f || {}).filter(([, v]) => typeof v === "string" && v.trim()));
      setF({ ...blank, ...me, ...typed, website: "" });
      setAllergyOn(!!d.allergyOn || !!typed.allergy);
      if (d.delivery) setDelivery(true);
      if (typeof typed.address === "string") setAddrDone(typed.address);
    }
    draftReady.current = true;
  }, []);
  useEffect(() => {
    if (!draftReady.current || done) return;
    const id = window.setTimeout(() => {
      const empty = !Object.values(cart).some((q) => q > 0) && !f.name && !f.phone && !f.email && !f.notes && !f.allergy && !allergyOn;
      if (empty) clearDraft(DRAFT_KEY); else saveDraft(DRAFT_KEY, { cart, f: { ...f, website: "" }, allergyOn, delivery });
    }, 400);
    return () => window.clearTimeout(id);
  }, [cart, f, done, allergyOn, delivery]);

  const menu = useMemo(() => pickupMenu(D, live) as MenuSection[], [live]);
  const slots = useMemo(() => pickupSlots(D, live, now) as Slots, [live, now]);
  const arrivals = useMemo(() => deliveryTimes(slots, travel) as Arrivals, [slots, travel]);
  // Why it's closed and when it opens again, in the same words as the box at the top of the page
  const status = useMemo(() => orderingStatus(D, live, now), [live, now]);
  const items = Object.entries(cart).filter(([, q]) => q > 0).map(([key, qty]) => {
    const { id, side, addOns, dressing, gf } = parseLineKey(key);
    return { id, qty, ...(side ? { side } : {}), ...(dressing ? { dressing } : {}), ...(addOns.length ? { addOns } : {}), ...(gf ? { gf: true } : {}) };
  });
  // Delivery only while the restaurant offers it (the owners can turn it off mid-evening)
  const delivering = delivery && !!live?.delivery;
  /** Who brings deliveries: DoorDash or Uber */
  const by = live?.deliveryBy || "DoorDash";
  // Delivering: DoorDash's price once there is one (and a free-delivery code knows it's a delivery before that)
  const totals = pickupTotals(D, live, items, tip, promo, delivering ? { fee: quote ? quote.fee : 0, by } : null);
  const itemCount = items.reduce((n, i) => n + i.qty, 0);
  const testMode = !live || live.pickupMode !== "live";
  // What the gift card pays (lib/giftcards.js), and what's left to pay
  const split = gift ? giftSplit(totals, gift.balance, D.pickup.taxRate) : null;
  const toPay = split ? split.pay : totals.total;
  const chosen = time === ASAP ? slots.asap : slots.slots.find((s) => s.time === time);
  const arrival = deliverAt === ASAP ? arrivals.asap : arrivals.times.find((t) => t.time === deliverAt);
  // Only once tonight's times have loaded, so the page built ahead of time matches
  const whenText = !loaded || !slots.open ? ""
    : delivering ? (!arrival ? "" : quote?.dropoffLabel ? `Arriving ${quote.dropoffLabel}` : deliverAt === ASAP ? "As soon as possible" : `Arriving around ${arrival.label}`)
    : !chosen ? "" : time === ASAP ? `As soon as possible, about ${chosen.label}` : `Today at ${chosen.label}`;

  /** What a delivery price is for: the address, the note for the driver and when it should arrive */
  const quoteKey = () => JSON.stringify([f.address.trim(), f.instructions.trim(), deliverAt]);

  /** A delivery price from DoorDash for the address and time (the server keeps it; the order names it) */
  async function fetchQuote(): Promise<Quote | null> {
    if (!addressReady(f.address)) return null;
    const key = quoteKey();
    asked.current = key;
    // Only the newest answer counts (an address picked while an older one was being priced)
    const latest = () => asked.current === key;
    setQuoting(true);
    setQuoteMsg("");
    setTooFar(false);
    try {
      const res = await fetch(backendUrl("pickup/delivery"), {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ address: f.address.trim(), instructions: f.instructions.trim(), phone: f.phone.trim(), name: f.name.trim(), items, tip, deliverAt }),
      });
      const body = await res.json().catch(() => ({}));
      if (!latest()) return null;
      if (res.ok && body.quote) {
        const q = { quote: body.quote, fee: body.fee, dropoffLabel: body.dropoffLabel || "", travel: typeof body.travel === "number" ? body.travel : TRAVEL_MIN, at: body.at, got: Date.now(), key };
        setQuote(q);
        setTravel(q.travel);
        return q;
      }
      setQuote(null);
      setQuoteMsg(body.error || "We couldn't get a delivery price just now. Please try again, or choose pickup.");
      setTooFar(body.tooFar === true);
    } catch {
      if (!latest()) return null;
      setQuote(null);
      setQuoteMsg("We couldn't get a delivery price just now. Please try again, or choose pickup.");
    } finally {
      if (latest()) setQuoting(false);
    }
    return null;
  }

  // A new address or arrival time: the old price no longer applies. A new one is asked for once the address is
  // finished (picked from the list, Enter, or the field left), never halfway through typing it
  const addressDone = addrDone === f.address && addressReady(f.address);
  useEffect(() => {
    // Already being asked (the order button asks first when the address was typed and not left)
    if (delivering && hasBackend && addressDone && slots.open && asked.current === quoteKey()) return;
    asked.current = "";
    setQuote(null);
    setQuoteMsg("");
    setTooFar(false);
    setQuoting(false);
    if (!delivering || !hasBackend || !addressDone || !slots.open) return;
    fetchQuote();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [delivering, addressDone, f.address, deliverAt, slots.open]);
  // A changed note for the driver goes with the price too: asked again once the note is finished (the price stays meanwhile)
  const noteDone = () => {
    if (delivering && hasBackend && addressDone && slots.open && quote && quote.key !== quoteKey()) fetchQuote();
  };

  // Addresses while typing (AddressInput shows them under the field)
  async function findAddresses(q: string): Promise<string[]> {
    if (!hasBackend) return [];
    const res = await fetch(backendUrl("pickup/address?q=" + encodeURIComponent(q)), { headers: { Accept: "application/json" } });
    const body = await res.json().catch(() => ({}));
    return Array.isArray(body.suggestions) ? body.suggestions : [];
  }

  // A dish the kitchen just marked sold out comes out of the cart, with a note
  useEffect(() => {
    const byId = new Map<string, MenuItem>(menu.flatMap((s) => s.items).map((it) => [it.id, it]));
    const idOf = (key: string) => parseLineKey(key).id;
    const gone = Object.keys(cart).filter((k) => cart[k] > 0 && (!byId.get(idOf(k)) || byId.get(idOf(k))!.soldOut));
    // Gluten-free that can't be ordered online anymore
    const noGf = Object.keys(cart).filter((k) => cart[k] > 0 && !gone.includes(k) && parseLineKey(k).gf && byId.get(idOf(k))?.glutenFree == null);
    if ((!gone.length && !noGf.length) || !loaded) return;
    setCart((c) => { const n = { ...c }; [...gone, ...noGf].forEach((k) => delete n[k]); return n; });
    const names = [...new Set(gone.map((k) => byId.get(idOf(k))?.name).filter(Boolean))];
    const gfNames = [...new Set(noGf.map((k) => byId.get(idOf(k))?.name).filter(Boolean))];
    setMsg({ kind: "err", body: gfNames.length && !gone.length
      ? `Sorry, ${gfNames.join(" and ")} can't be made gluten-free online right now, so we took ${gfNames.length > 1 ? "them" : "it"} out of your order. Please call us to ask.`
      : names.length ? `Sorry, ${names.join(" and ")} ${names.length > 1 ? "are" : "is"} sold out, so we took ${names.length > 1 ? "them" : "it"} out of your order.` : "A dish in your order is no longer available tonight, so we took it out." });
  }, [menu, cart, loaded]);

  // A later time that has passed or filled up goes back to "as soon as possible", with a note saying so
  // (also by the order button, in place of the server's "choose another time", if that's what just happened)
  useEffect(() => {
    if (time === ASAP || slots.slots.some((s) => s.time === time && !s.full)) return;
    setTime(ASAP);
    if (delivering || !slots.open || !slots.asap) return;
    const note = `${timeLabel(toMinutes(time))} isn't available anymore, so your order is set for as soon as possible (about ${slots.asap.label}). You can choose another time.`;
    setTimeNote(note);
    setMsg((m) => (m?.cause === "time" ? { kind: "err", body: note, cause: "time" } : m));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slots, time]);
  // The same for a delivery time (also when a farther address makes the soonest ones too soon)
  useEffect(() => {
    if (deliverAt === ASAP || arrivals.times.some((t) => t.time === deliverAt && !t.full)) return;
    setDeliverAt(ASAP);
    if (!delivering || !arrivals.asap) return;
    const note = `Delivery at ${timeLabel(toMinutes(deliverAt))} isn't available anymore, so it's set for as soon as possible (about ${arrivals.asap.label}). You can choose another time.`;
    setTimeNote(note);
    setMsg((m) => (m?.cause === "time" ? { kind: "err", body: note, cause: "time" } : m));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivals, deliverAt]);

  const set = (k: keyof typeof blank) => (v: string) => {
    setF((s) => ({ ...s, [k]: v }));
    if (invalid.has(k)) setInvalid((s) => { const n = new Set(s); n.delete(k); return n; });
    // A code belongs to one email address: a new address means checking it again
    if (k === "email" && promo) {
      setPromo(null);
      setPromoMsg("Your email address changed. Tap Apply to check your promo code again.");
    }
  };

  /** Asks the server whether the code works for this email address: "ok", "email" (not this address) or "no" */
  async function applyPromo(): Promise<"ok" | "email" | "no"> {
    const code = promoInput.trim();
    setPromoMsg("");
    if (!code) { setPromoMsg("Enter your promo code."); return "no"; }
    if (fieldInvalid("email", f.email)) {
      setPromoMsg("Enter your email address first: your code works with the email address it was sent to.");
      return "email";
    }
    if (!hasBackend) { setPromoMsg("Promo codes work once online ordering is connected."); return "no"; }
    setChecking(true);
    try {
      const res = await fetch(backendUrl("pickup/promo"), {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ code, email: f.email.trim(), phone: f.phone.trim(), items, tip }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.promo) {
        setPromo(body.promo);
        setPromoInput(body.promo.code);
        return "ok";
      }
      setPromo(null);
      setPromoMsg(body.error || "We couldn't check that code just now. Please try again.");
      return body.wrongEmail ? "email" : "no";
    } catch {
      setPromoMsg("We couldn't check that code just now. Please try again.");
      return "no";
    } finally {
      setChecking(false);
    }
  }
  async function applyGift() {
    const code = normalizeCode(giftInput);
    setGiftMsg("");
    if (!code) { setGiftMsg("That code isn't right. It looks like PF-XXXX-XXXX-XXXX."); return; }
    if (!hasBackend) { setGiftMsg("Gift cards work once online ordering is connected."); return; }
    setGiftChecking(true);
    try {
      const res = await fetch(backendUrl("giftcards/balance"), { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ code }) });
      const body = await res.json().catch(() => ({}));
      if (res.ok && typeof body.balance === "number") {
        if (body.balance <= 0) { setGift(null); setGiftMsg("That gift card has no balance left."); }
        else if (body.closed) { setGift(null); setGiftMsg(body.closed); } // a bonus card outside its dates
        else { setGift({ code, balance: body.balance, good: goodDates(body.from ?? "", body.through ?? "") }); setGiftInput(code); }
      } else { setGift(null); setGiftMsg(body.error || "We couldn't check that gift card just now. Please try again."); }
    } catch {
      setGiftMsg("We couldn't check that gift card just now. Please try again.");
    } finally {
      setGiftChecking(false);
    }
  }
  const removeGift = () => { setGift(null); setGiftInput(""); setGiftMsg(""); };

  const removePromo = () => { setPromo(null); setPromoInput(""); setPromoMsg(""); if (msg?.cause === "delivery") setMsg(null); };
  /** "Not you?": forgets the remembered name, phone and email on this device and empties them */
  const forgetMe = () => {
    saveMe(null);
    setRemembered(false);
    setF((x) => ({ ...x, name: "", phone: "", email: "" }));
    if (promo) removePromo();
    document.getElementById("p-name")?.focus();
  };

  // A code from an email link: checked once there's an email address (remembered, or typed and left
  // alone for a moment, so it isn't checked halfway through typing). Until it works with an address,
  // it keeps checking as the address changes.
  useEffect(() => {
    if (!promoFromLink.current || !loaded || !promoInput || promo || fieldInvalid("email", f.email)) return;
    const id = window.setTimeout(() => {
      applyPromo().then((r) => { if (r !== "email") promoFromLink.current = false; });
    }, 900);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, f.email]);
  const setQty = (key: string, qty: number) => {
    setCart((c) => {
      const n = { ...c, [key]: qty };
      if (qty <= 0 && key.includes("~")) delete n[key]; // a dish with its options goes away at zero
      return n;
    });
    if (msg?.cause === "items") setMsg(null);
  };
  /** From the options sheet: add qty more of the dish made this way */
  const addLine = (key: string, qty: number) => {
    setCart((c) => ({ ...c, [key]: Math.min(D.pickup.maxQty, (c[key] || 0) + qty) }));
    if (msg?.cause === "items") setMsg(null);
  };

  async function submit(e: SyntheticEvent) {
    e.preventDefault();
    setMsg(null);
    const bad = new Set<string>();
    (["name", "phone", "email"] as const).forEach((k) => { if (fieldInvalid(k, f[k])) bad.add(k); });
    if (allergyOn && !f.allergy.trim()) bad.add("allergy");
    if (delivering && !addressReady(f.address)) bad.add("address");
    setInvalid(bad);
    if (!items.length) {
      setMsg({ kind: "err", body: "Add at least one dish to your order.", cause: "items" });
      const menuEl = document.getElementById("pickup-menu");
      if (menuEl) scrollUnderHeader(menuEl, 8, true);
      return;
    }
    if (totals.problems.length) { setMsg({ kind: "err", body: totals.problems[0] }); return; }
    if (promoInput.trim() && !promo && !bad.has("email")) {
      setPromoOpen(true);
      setMsg({ kind: "err", body: "Tap Apply to add your promo code, or remove it." });
      return;
    }
    if (giftInput.trim() && !gift) {
      setGiftOpen(true);
      setMsg({ kind: "err", body: "Tap Apply to use your gift card, or remove it." });
      return;
    }
    if (promo && totals.promoNeedsDelivery) {
      setMsg({ kind: "err", body: "Your code is for free delivery. Choose delivery above to use it, or remove the code.", cause: "delivery" });
      return;
    }
    if (promo && totals.promoShort > 0) {
      setMsg({ kind: "err", body: `${promo.type === "delivery" ? "Free delivery is" : "Your promo code is"} for orders of $${promo.min} or more. Add ${cash(totals.promoShort)} more, or remove the code.` });
      return;
    }
    if (bad.size) {
      setMsg({ kind: "err", body: bad.size === 1 && bad.has("allergy") ? "Tell us what the food allergy is, or untick the allergy box." : bad.size === 1 && bad.has("address") ? "Enter the delivery address: street number and name, city and ZIP." : "Please fill in the highlighted fields." });
      document.getElementById("p-" + ["address", "name", "phone", "email", "allergy"].find((k) => bad.has(k)))?.focus();
      return;
    }
    if (!hasBackend) {
      setMsg({ kind: "ok", body: <><strong>Preview mode:</strong> online ordering isn't connected on this copy of the site, so nothing was sent.</> });
      return;
    }

    setSending(true);
    // Delivery: the price must be one DoorDash still holds. An old one is asked again first, and a new price is shown before paying
    let q = quote;
    let expectTotal = totals.total;
    if (delivering) {
      // Asked again if it's old, or for another address, note or time (typed and not left yet)
      if (!q || Date.now() - q.got > QUOTE_FRESH_MS || q.key !== quoteKey()) {
        setAddrDone(f.address);
        const was = q;
        q = await fetchQuote();
        if (!q) { setSending(false); setMsg({ kind: "err", body: "We couldn't get a delivery price. Please check the address, or choose pickup.", cause: "address" }); return; }
        // A new price stops the order so the customer sees it, unless their code makes delivery free anyway
        if (was && q.fee !== was.fee && !pickupTotals(D, live, items, tip, promo, { fee: q.fee, by }).deliveryFree) {
          setSending(false);
          setMsg({ kind: "err", body: `The delivery price is now ${cash(q.fee)} (it was ${cash(was.fee)}). Check your total, then place your order again.` });
          return;
        }
        expectTotal = pickupTotals(D, live, items, tip, promo, { fee: q.fee, by }).total;
      }
    }
    try {
      const res = await fetch(backendUrl("pickup"), {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        // expectTotal: if a price changed since the page loaded, the server says so instead of charging a different total
        body: JSON.stringify({
          items, pickupTime: time, tip, ...f, allergy: allergyOn ? f.allergy.trim() : "", hasAllergy: allergyOn, specials, promo: promo?.code || "", expectTotal,
          ...(gift ? { giftCode: gift.code, expectGift: giftSplit({ ...totals, total: expectTotal }, gift.balance, D.pickup.taxRate)?.gift ?? 0 } : {}),
          ...(delivering && q ? { fulfillment: "delivery", address: f.address.trim(), instructions: f.instructions.trim(), deliveryQuote: q.quote, deliverAt } : { fulfillment: "pickup", address: "", instructions: "" }),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.pay) {
        // Live: on to Clover's payment page. The cart is saved now (not in a moment) in case they come back without paying.
        saveDraft(DRAFT_KEY, { cart, f: { ...f, website: "" }, allergyOn, delivery: delivering });
        saveMe({ name: f.name.trim(), phone: f.phone.trim(), email: f.email.trim() });
        try { sessionStorage.setItem(PAYING_KEY, JSON.stringify({ id: body.checkout, promo: promo?.code || "", tip, customTip, specials, delivery: delivering, gift: gift?.code } satisfies Paying)); } catch { /* fine */ }
        setLeaving(true);
        window.location.assign(body.pay);
        return;
      }
      if (res.ok && body.number) {
        saveMe({ name: f.name.trim(), phone: f.phone.trim(), email: f.email.trim() });
        setRemembered(true);
        setDone({ ...body, email: f.email.trim(), allergy: allergyOn ? f.allergy.trim() : "" });
        setCart({});
        setPromo(null);
        setPromoInput("");
        setPromoOpen(false);
        removeGift();
        setGiftOpen(false);
        setSpecials(false);
        setTime(ASAP);
        setDeliverAt(ASAP);
        setTimeNote("");
        clearDraft(DRAFT_KEY);
        loadLive(true).then(setLive);
      } else if ((res.status === 400 || res.status === 409 || res.status === 429) && body.error) {
        setMsg({ kind: "err", body: body.error, cause: body.field === "time" || /pickup time/i.test(body.error) ? "time" : undefined });
        // The code stopped working (used, expired): take it off so the total is right again
        if (body.promo) { setPromo(null); setPromoMsg(body.error); setPromoOpen(true); }
        // The gift card's balance changed (spent somewhere else): show what it has now
        if (body.gift) {
          setGiftOpen(true);
          if (body.giftChanged && typeof body.balance === "number" && body.balance > 0 && gift) setGift({ ...gift, balance: body.balance });
          else { setGift(null); setGiftMsg(body.error); }
        }
        // DoorDash's price changed: show the new one, so the total is right when they place it again
        if (body.deliveryChanged && body.quote) setQuote({ ...body.quote, travel: body.quote.travel ?? travel, got: Date.now(), key: quoteKey() });
        if (body.field === "address") setQuoteMsg(body.error);
        // Something changed (a dish sold out, a time filled up or passed): catch up
        loadLive(true).then((l) => { setLive(l); setNow(new Date()); });
      } else throw new Error("send failed");
    } catch {
      setMsg({ kind: "err", body: <>Sorry, we couldn't place your order right now. Please call us at <a href={D.info.phoneHref}>{D.info.phone}</a>.</> });
    } finally {
      setSending(false);
    }
  }

  if (done) return <Confirmation done={done} by={by} onAgain={() => setDone(null)} />;
  if (confirming) return <ConfirmingPayment slow={confirmSlow} onAgain={() => { history.replaceState(null, "", location.pathname); setConfirming(null); }} />;

  const closedNotice = loaded && !slots.open;

  return (
    <MotionConfig reducedMotion="user">
      <form onSubmit={submit} noValidate className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-[clamp(2.5rem,5vw,4.5rem)] max-[1060px]:grid-cols-1">
        <div className="min-w-0">
          <Section n={1} title="Choose your dishes">
            {/* "Place order" with nothing in it brings you here, so say why here too (the summary is further down on phones) */}
            {msg?.cause === "items" && (
              <p className="mb-3 rounded-md border border-tomato/35 bg-[#FFF4F1] px-4 py-3 text-[0.95rem] text-ink">Add at least one dish to your order first.</p>
            )}
            {/* Every price comes from Clover, so the dishes come with tonight's status (the page as built has none) */}
            {/* The owners switched online pickup to the limited menu (kitchen app, Menu tab) */}
            {live?.limited && menu.length > 0 && (
              <p role="status" className="mb-3 rounded-md border border-gold/45 bg-gold/10 px-4 py-3 text-[0.95rem] text-ink">
                <strong className="font-semibold">Limited menu tonight.</strong> We're serving a shorter menu right now, so these are the dishes we can make for pickup.
              </p>
            )}
            {menu.length ? (
              <MenuPager menu={menu} cart={cart} onQty={setQty} onPick={setPicking} />
            ) : (
              <p role="status" className="rounded-md border border-ink/15 bg-white px-4 py-8 text-center text-ink-soft">
                {loaded ? <>We couldn't load tonight's menu. Please call <a className="font-semibold text-ink underline underline-offset-2" href={D.info.phoneHref}>{D.info.phone}</a> to order.</> : "Loading tonight's menu…"}
              </p>
            )}
            <OptionsSheet it={picking} cart={cart} onClose={() => setPicking(null)} onAdd={addLine} />
          </Section>

          <Section n={2} title={live?.delivery ? "Pickup or delivery" : "Pickup time"}>
            {loaded && slots.open && slots.asap ? (
              <div className="max-w-[440px]">
                {live?.delivery && (
                  <div role="radiogroup" aria-label="Pickup or delivery" className="mb-4 grid grid-cols-2 gap-2">
                    {[{ v: false, label: "Pickup", note: "At the restaurant" }, { v: true, label: "Delivery", note: `By ${by}` }].map((o) => (
                      <button
                        key={o.label}
                        type="button"
                        role="radio"
                        aria-checked={delivery === o.v}
                        onClick={() => { setDelivery(o.v); if (o.v && msg?.cause === "delivery") setMsg(null); }}
                        className={cn("rounded-md border px-4 py-3 text-left transition-colors", delivery === o.v ? "border-ink bg-ink text-cream" : "border-ink/20 bg-white text-ink hover:border-ink/50")}
                      >
                        <span className="block font-semibold">{o.label}</span>
                        <span className={cn("block text-[0.85rem]", delivery === o.v ? "text-cream/75" : "text-ink-soft")}>{o.note}</span>
                      </button>
                    ))}
                  </div>
                )}
                {delivering && (
                  <div className="mb-4 grid gap-3">
                    <Field id="p-address" label="Delivery address" invalid={invalid.has("address")}>
                      <AddressInput as={Input} id="p-address" type="text" autoComplete="street-address" value={f.address} onValueChange={set("address")} onDone={setAddrDone} find={findAddresses} placeholder="Start typing: street, city" aria-invalid={invalid.has("address") || undefined} aria-describedby="p-address-price" className={inputClass} />
                    </Field>
                    <Field id="p-instructions" label="Apartment, gate code or a note for the driver" optional>
                      <Input id="p-instructions" type="text" maxLength={250} value={f.instructions} onChange={(e) => set("instructions")(e.target.value)} onBlur={noteDone} placeholder="e.g. Apt 4, leave at the door" className={inputClass} />
                    </Field>
                    <p id="p-address-price" role="status" className={cn("m-0 rounded-md px-4 py-3 text-[0.95rem]", quoteMsg ? "border border-tomato/35 bg-[#FFF4F1] text-ink" : "bg-white text-ink-soft")}>
                      {quoteMsg
                        ? quoteMsg
                        : quoting ? <><IconLoader2 className="mr-1.5 inline animate-spin align-[-3px]" size={16} />Getting the delivery price…</>
                        : quote ? <>Delivery <strong className="font-semibold text-ink">{cash(quote.fee)}</strong>{quote.dropoffLabel && <>, arriving <strong className="font-semibold text-ink">{quote.dropoffLabel}</strong></>}.</>
                        : addressDone ? "Getting the delivery price…"
                        : addressReady(f.address) ? "Choose your address from the list, or finish typing it, to see the delivery price."
                        : "Enter your address to see the delivery price."}
                    </p>
                    {tooFar && quoteMsg && <button type="button" onClick={() => setDelivery(false)} className="justify-self-start text-[0.92rem] font-semibold text-ink underline underline-offset-2">Choose pickup instead</button>}
                  </div>
                )}
                {delivering && arrivals.asap ? (
                  <Field id="deliver-at" label="When would you like it delivered?">
                    <div className="relative">
                      <select
                        id="deliver-at"
                        value={deliverAt}
                        onChange={(e) => { setDeliverAt(e.target.value); setTimeNote(""); }}
                        className={cn(inputClass, "w-full cursor-pointer appearance-none border pr-11 font-medium")}
                      >
                        <option value={ASAP}>As soon as possible (about {arrivals.asap.label})</option>
                        {arrivals.times.length > 0 && (
                          <optgroup label="Later tonight">
                            {arrivals.times.map((t) => (
                              <option key={t.time} value={t.time} disabled={t.full}>{t.label}{t.full ? " (full)" : ""}</option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                      <IconChevronDown size={18} stroke={1.75} className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
                    </div>
                  </Field>
                ) : (
                  <Field id="pickup-time" label="When would you like it?">
                    <div className="relative">
                      <select
                        id="pickup-time"
                        value={time}
                        onChange={(e) => { setTime(e.target.value); setTimeNote(""); }}
                        className={cn(inputClass, "w-full cursor-pointer appearance-none border pr-11 font-medium")}
                      >
                        <option value={ASAP}>As soon as possible (about {slots.asap.label})</option>
                        {slots.slots.length > 0 && (
                          <optgroup label="Later tonight">
                            {slots.slots.map((s) => (
                              <option key={s.time} value={s.time} disabled={s.full}>{s.label}{s.full ? " (full)" : ""}</option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                      <IconChevronDown size={18} stroke={1.75} className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
                    </div>
                  </Field>
                )}
                {timeNote && (
                  <p role="status" className="mt-3 mb-0 rounded-md border border-tomato/35 bg-[#FFF4F1] px-4 py-3 text-[0.95rem] text-ink">{timeNote}</p>
                )}
                <p className="mt-3 mb-0 text-[0.95rem] text-ink-soft" aria-live="polite">
                  {delivering
                    ? deliverAt === ASAP || !arrival
                      ? <>We start on it now, and {by === "Uber" ? "an Uber" : "a DoorDash"} driver brings it as soon as it's ready.</>
                      : <>We'll time it to arrive around <strong className="font-semibold text-ink">{arrival.label}</strong>: {by === "Uber" ? "an Uber" : "a DoorDash"} driver picks it up as it's ready.</>
                    : time === ASAP
                    ? <>It'll be ready around <strong className="font-semibold text-ink">{slots.asap.label}</strong> at {D.info.address}.</>
                    : <>It'll be ready for pickup at <strong className="font-semibold text-ink">{chosen?.label}</strong> at {D.info.address}.</>}
                  {slots.busy && " We're busy tonight, so orders are taking a little longer."}
                </p>
              </div>
            ) : (
              <p role="status" className={cn("m-0 text-[0.95rem]", loaded ? "max-w-[440px] rounded-md border border-tomato/35 bg-[#FFF4F1] px-4 py-3 text-ink" : "text-ink-soft")}>
                {loaded ? (
                  <>
                    <strong className="font-semibold">{status.title}.</strong> {status.call ? "Please call us to order at" : `${status.detail} You can still call us at`}{" "}
                    <a className="whitespace-nowrap underline underline-offset-2" href={D.info.phoneHref}>{D.info.phone}</a>.
                  </>
                ) : "Checking tonight's pickup times…"}
              </p>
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
              {remembered && (f.name || f.phone || f.email) && (
                <p className="col-span-full -mt-2 mb-0 text-[0.88rem] text-ink-soft">
                  Filled in from your last order on this device.{" "}
                  <button type="button" onClick={forgetMe} className="border-0 bg-transparent p-0 text-ink underline underline-offset-2 hover:text-gold-ink">Not you? Clear these</button>
                </p>
              )}
              <label className="col-span-full -mt-1 flex cursor-pointer items-start gap-3 text-[0.92rem] leading-snug text-ink-soft">
                <input
                  type="checkbox"
                  checked={specials}
                  onChange={(e) => setSpecials(e.target.checked)}
                  className="mt-0.5 size-[18px] shrink-0 accent-[var(--ink)]"
                />
                <span>Email me Perfetto coupons and important updates (unsubscribe anytime)</span>
              </label>
              <div className="col-span-full">
                <label className="flex cursor-pointer items-start gap-3 text-[0.98rem] leading-snug text-ink">
                  <input
                    type="checkbox"
                    checked={allergyOn}
                    onChange={(e) => { setAllergyOn(e.target.checked); if (!e.target.checked && invalid.has("allergy")) setInvalid((s) => { const n = new Set(s); n.delete("allergy"); return n; }); }}
                    aria-controls={allergyOn ? "p-allergy-box" : undefined}
                    className="mt-0.5 size-[18px] shrink-0 accent-[var(--ink)]"
                  />
                  <span>Someone in this order has a <strong className="font-semibold">food allergy</strong></span>
                </label>
                {allergyOn && (
                  <div id="p-allergy-box" className="mt-3 rounded-md border border-tomato/35 bg-[#FFF4F1] px-4 py-3.5">
                    <Field id="p-allergy" label="What are they allergic to?" invalid={invalid.has("allergy")}>
                      <Input id="p-allergy" type="text" maxLength={ALLERGY_MAX} value={f.allergy} onChange={(e) => set("allergy")(e.target.value)} placeholder="e.g. peanuts and tree nuts, shellfish" aria-invalid={invalid.has("allergy") || undefined} aria-describedby="p-allergy-note" className={inputClass} />
                    </Field>
                    <p id="p-allergy-note" className="mt-2.5 mb-0 text-[0.86rem] leading-snug text-ink-soft">
                      We'll flag your order and print the allergy at the top of the kitchen ticket. Our kitchen handles common allergens, so we can't promise a dish is completely free of them. For a severe allergy, please also call us at{" "}
                      <a className="whitespace-nowrap text-ink underline underline-offset-2" href={D.info.phoneHref}>{D.info.phone}</a>.
                    </p>
                  </div>
                )}
              </div>
              <Field id="p-notes" label="Notes for the kitchen" optional className="col-span-full">
                <Textarea id="p-notes" rows={2} value={f.notes} onChange={(e) => set("notes")(e.target.value)} placeholder="e.g. dressing on the side, no onions" className={cn(inputClass, "min-h-20 py-3")} />
              </Field>
            </div>
          </Section>
        </div>

        <SummaryCard ref={summaryRef} title="Your order">
          {whenText && <p className="mt-[-6px] mb-4 text-[0.9rem] text-muted-foreground">{delivering ? "Delivery" : "Pickup"}: <span className="text-cream">{whenText}</span></p>}
          <ul className="m-0 mb-3 max-h-[300px] list-none overflow-auto p-0 text-[0.92rem]" aria-live="polite">
            {totals.lines.length ? (
              (totals.lines as Line[]).map((l) => (
                <li key={l.key} className="flex justify-between gap-4 border-b border-border py-2">
                  <span>
                    <span className="tabular-nums text-faint">{l.qty} ×</span> {l.name}
                    {customerOptionsText(l) && <span className="block text-[0.84rem] text-muted-foreground">{customerOptionsText(l)}</span>}
                  </span>
                  <span className="whitespace-nowrap text-gold-2 tabular-nums">{cash(l.amount)}</span>
                </li>
              ))
            ) : (
              <li className="text-faint italic">Add dishes to start your order.</li>
            )}
          </ul>
          {allergyOn && f.allergy.trim() && (
            <p className="mt-0 mb-3 rounded-md bg-tomato/20 px-3 py-2 text-[0.86rem] leading-snug text-cream"><strong className="font-semibold">Food allergy:</strong> {f.allergy.trim()}</p>
          )}
          <dl className="m-0 grid grid-cols-[1fr_auto] gap-y-1.5 text-[0.9rem] text-muted-foreground">
            <dt>Subtotal</dt><dd className="m-0 text-right tabular-nums">{cash(totals.subtotal)}</dd>
            {promo && totals.discount > 0 && (<><dt className="text-gold-2">Promo {promo.code}</dt><dd className="m-0 text-right text-gold-2 tabular-nums">−{cash(totals.discount)}</dd></>)}
            <dt>Tax ({(D.pickup.taxRate * 100).toFixed(2).replace(/0$/, "")}%)</dt><dd className="m-0 text-right tabular-nums">{cash(totals.tax)}</dd>
            {delivering && (totals.deliveryFree && quote
              ? (<><dt className="text-gold-2">Delivery ({by})</dt><dd className="m-0 text-right text-gold-2 tabular-nums"><s className="mr-1.5 text-muted-foreground">{cash(quote.fee)}</s>Free</dd></>)
              : (<><dt>Delivery ({by})</dt><dd className="m-0 text-right tabular-nums">{quote ? cash(quote.fee) : "–"}</dd></>))}
            <dt>{totals.tipLabel}</dt><dd className="m-0 text-right tabular-nums">{cash(totals.tip)}</dd>
          </dl>
          {split && gift && (
            <dl className="m-0 mt-1.5 grid grid-cols-[1fr_auto] gap-y-1.5 text-[0.9rem] text-muted-foreground">
              <dt>Order total</dt><dd className="m-0 text-right tabular-nums">{cash(totals.total)}</dd>
              <dt className="text-gold-2">Gift card {codeEnd(gift.code)}</dt><dd className="m-0 text-right text-gold-2 tabular-nums">−{cash(split.gift)}</dd>
            </dl>
          )}
          <PromoBox
            open={promoOpen} onOpen={() => setPromoOpen(true)}
            value={promoInput} onChange={(v) => { setPromoInput(v); setPromoMsg(""); }}
            promo={promo} short={totals.promoShort} needsDelivery={totals.promoNeedsDelivery} msg={promoMsg} checking={checking}
            onApply={applyPromo} onRemove={removePromo}
          />
          <GiftBox
            open={giftOpen} onOpen={() => setGiftOpen(true)} value={giftInput} onChange={(v) => { setGiftInput(v); setGiftMsg(""); }}
            gift={gift} split={split} delivering={delivering} msg={giftMsg} checking={giftChecking} onApply={applyGift} onRemove={removeGift}
          />
          <fieldset className="m-0 mt-4 border-0 p-0">
            <legend className="mb-2 p-0 text-[0.78rem] font-semibold tracking-[0.12em] text-muted-foreground uppercase">{delivering ? "Tip your driver" : "Add a tip"}</legend>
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
            {delivering && <p className="mt-2 mb-0 text-[0.8rem] text-faint">All of it goes to your {by} driver.</p>}
            {tip.kind === "amount" && (
              <label className="mt-3 flex items-center gap-2 text-[0.9rem] text-muted-foreground">
                Tip amount $
                <Input type="number" inputMode="decimal" min={0} step="0.01" value={customTip} onChange={(e) => { setCustomTip(e.target.value); setTip({ kind: "amount", value: Number(e.target.value) || 0 }); }} className="h-10 w-28 border-cream/25 bg-transparent text-cream" aria-label="Tip amount in dollars" />
              </label>
            )}
          </fieldset>
          <div className="mt-4 flex items-baseline justify-between border-t border-cream/30 pt-3.5 text-[0.8rem] tracking-[0.18em] text-muted-foreground uppercase">
            <span>{split ? "Left to pay" : "Total"}</span>
            <strong className="font-display text-[2.4rem] font-light tracking-normal text-cream tabular-nums">{cash(toPay)}</strong>
          </div>
          {testMode && (
            <p className="my-4 rounded-md bg-gold/12 px-3.5 py-3 text-[0.84rem] leading-normal text-cream">
              <strong className="font-semibold text-gold-2">Test mode:</strong> online payment isn't connected yet, so no card is charged. Orders go to the restaurant marked TEST.
            </p>
          )}
          <Button type="submit" className="w-full" disabled={sending || leaving || closedNotice || (delivering && quoting)}>
            {leaving ? (<><IconLoader2 className="animate-spin" size={18} /> Opening secure payment…</>)
              : sending ? (<><IconLoader2 className="animate-spin" size={18} /> {testMode ? "Placing your order…" : "One moment…"}</>)
              : (<>{testMode ? "Place test order" : split && toPay === 0 ? "Place order" : `Pay ${cash(toPay)}`} <IconArrowRight size={18} stroke={1.5} /></>)}
          </Button>
          {!testMode && toPay > 0 && <p className="mt-3 mb-0 text-[0.8rem] text-faint">You'll pay {split ? "the rest " : ""}on Clover's secure page, then come back here to see your order.</p>}
          {!testMode && split && toPay === 0 && <p className="mt-3 mb-0 text-[0.8rem] text-faint">Your gift card pays for all of it.</p>}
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

        <MobileTotal label={split ? "Left to pay" : "Total"} action="Review order" total={toPay} show={itemCount > 0 && !summaryInView} onReview={() => summaryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} />
      </form>
    </MotionConfig>
  );
}

/**
 * The pickup menu, one section at a time. Swipe left or right and the
 * section follows your finger, then always settles on a whole section. The
 * tabs, the arrows (computers), the keyboard and "Next" do the same. The tabs
 * stay in view while you scroll down a long section, and moving to another
 * section starts at its top.
 *
 * The sliding is done here rather than with the browser's scroll snapping,
 * which on iPhones can stop half-way between two sections.
 */
function MenuPager({ menu, cart, onQty, onPick }: { menu: MenuSection[]; cart: Record<string, number>; onQty: (key: string, q: number) => void; onPick: (it: MenuItem) => void }) {
  const [active, setActive] = useState(0);
  const [height, setHeight] = useState<number>();
  const wrap = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const panels = useRef<(HTMLDivElement | null)[]>([]);
  const at = useRef(0); // the section showing, or the one the track is sliding to
  const shownId = useRef(menu[0]?.id);
  const swiped = useRef(false); // a swipe just ended: it mustn't also tap the dish under the finger
  const reduce = useReducedMotion();
  const count = menu.length;

  /** Put the track at section i, sliding over `ms` (0: jump) */
  const place = (i: number, ms: number) => {
    const t = track.current;
    const v = viewport.current;
    if (!t || !v) return;
    t.style.transition = ms > 0 ? `transform ${ms}ms cubic-bezier(0.25, 1, 0.5, 1)` : "none";
    t.style.transform = `translate3d(${-i * v.clientWidth}px, 0, 0)`;
  };
  /** Show section `to`. If you'd scrolled down past the top of the menu, the new section starts at its top. */
  const go = (to: number, ms = 380) => {
    const i = Math.max(0, Math.min(count - 1, to));
    place(i, reduce ? 0 : ms);
    if (i === at.current) return;
    at.current = i;
    shownId.current = menu[i]?.id;
    setActive(i);
    const w = wrap.current;
    if (w && w.getBoundingClientRect().top < headerHeight() + 4) scrollUnderHeader(w, 8);
  };
  const goRef = useRef(go);
  goRef.current = go;
  const focusTab = (i: number) => tabs.current?.querySelector<HTMLElement>(`[data-tab="${i}"]`)?.focus({ preventScroll: true });

  // Tonight's special can appear or go away while the page is open: stay on the same section
  const ids = menu.map((s) => s.id).join();
  useLayoutEffect(() => {
    let i = menu.findIndex((s) => s.id === shownId.current);
    if (i < 0) i = Math.max(0, Math.min(at.current, count - 1));
    if (i !== at.current) { at.current = i; setActive(i); }
    place(i, 0);
    shownId.current = menu[i]?.id;
  }, [ids]);

  // Phone turned sideways or the window resized: keep the same section lined up
  useEffect(() => {
    const v = viewport.current;
    if (!v) return;
    let width = v.clientWidth;
    const ro = new ResizeObserver(() => {
      if (v.clientWidth === width) return; // only the height changed (it follows the section)
      width = v.clientWidth;
      place(at.current, 0);
    });
    ro.observe(v);
    return () => ro.disconnect();
  }, []);

  // As tall as the section showing, so a short section doesn't leave a gap
  useLayoutEffect(() => {
    const p = panels.current[active];
    if (!p) return;
    setHeight(p.offsetHeight);
    const ro = new ResizeObserver(() => setHeight(p.offsetHeight));
    ro.observe(p);
    return () => ro.disconnect();
  }, [active, ids]);

  // The current tab slides into the middle of the tab row
  useEffect(() => {
    const row = tabs.current;
    const tab = row?.querySelector<HTMLElement>(`[data-tab="${active}"]`);
    if (row && tab && row.scrollWidth > row.clientWidth) {
      row.scrollTo({ left: tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2, behavior: reduce ? "auto" : "smooth" });
    }
  }, [active, reduce]);

  // Swiping with a finger. Up-and-down movement is left to the page; sideways movement drags the sections.
  useEffect(() => {
    const v = viewport.current;
    const t = track.current;
    if (!v || !t) return;
    let mode: "" | "x" | "y" = "";
    let x0 = 0, y0 = 0, lastX = 0, lastT = 0, vx = 0, base = 0, width = 1, from = 0;
    const offset = () => {
      const m = getComputedStyle(t).transform;
      return m && m !== "none" ? new DOMMatrixReadOnly(m).m41 : 0;
    };
    const onStart = (e: TouchEvent) => {
      if (e.touches.length > 1) { mode = "y"; return; } // two fingers: zooming
      const p = e.touches[0];
      x0 = lastX = p.clientX;
      y0 = p.clientY;
      lastT = e.timeStamp;
      vx = 0;
      mode = "";
      swiped.current = false;
    };
    const onMove = (e: TouchEvent) => {
      if (mode === "y" || e.touches.length !== 1) return;
      const p = e.touches[0];
      const dx = p.clientX - x0;
      const dy = p.clientY - y0;
      if (!mode) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (Math.abs(dy) >= Math.abs(dx)) { mode = "y"; return; }
        mode = "x";
        swiped.current = true;
        width = v.clientWidth || 1;
        from = at.current;
        base = offset(); // catch the track wherever it is, even mid-slide
        t.style.transition = "none";
      }
      if (e.cancelable) e.preventDefault(); // keep the page still while swiping sideways
      const dt = e.timeStamp - lastT;
      if (dt > 0) vx = 0.7 * ((p.clientX - lastX) / dt) + 0.3 * vx;
      lastX = p.clientX;
      lastT = e.timeStamp;
      const min = -(count - 1) * width;
      let x = base + dx;
      if (x > 0) x /= 3; // stretchy at the first and last section
      else if (x < min) x = min + (x - min) / 3;
      t.style.transform = `translate3d(${x}px, 0, 0)`;
    };
    const onEnd = (e: TouchEvent) => {
      if (mode !== "x") { if (!e.touches.length) mode = ""; return; }
      mode = "";
      if (e.timeStamp - lastT > 100) vx = 0; // held still before letting go: not a flick
      const x = offset();
      const pos = -x / width; // 1.3 = 30% of the way from section 1 to section 2
      const flick = Math.abs(vx) > 0.25;
      let to = flick ? (vx < 0 ? Math.floor(pos) + 1 : Math.ceil(pos) - 1) : Math.round(pos);
      to = Math.max(from - 1, Math.min(from + 1, to)); // one section per swipe
      to = Math.max(0, Math.min(count - 1, to));
      const left = Math.abs(-to * width - x);
      const ms = flick ? left / Math.abs(vx) : 200 + left * 0.5;
      goRef.current(to, Math.round(Math.min(420, Math.max(200, ms))));
      window.setTimeout(() => { swiped.current = false; }, 400);
    };
    // Trackpads: a sideways two-finger swipe moves one section
    let acc = 0, locked = false, quiet = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault(); // and don't go back a page
      window.clearTimeout(quiet);
      quiet = window.setTimeout(() => { locked = false; acc = 0; }, 180);
      if (locked) return;
      acc += e.deltaX;
      if (Math.abs(acc) >= 50) { locked = true; goRef.current(at.current + (acc > 0 ? 1 : -1)); }
    };
    v.addEventListener("touchstart", onStart, { passive: true });
    v.addEventListener("touchmove", onMove, { passive: false });
    v.addEventListener("touchend", onEnd);
    v.addEventListener("touchcancel", onEnd);
    v.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      v.removeEventListener("touchstart", onStart);
      v.removeEventListener("touchmove", onMove);
      v.removeEventListener("touchend", onEnd);
      v.removeEventListener("touchcancel", onEnd);
      v.removeEventListener("wheel", onWheel);
      window.clearTimeout(quiet);
    };
  }, [count]);

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = { ArrowRight: active + 1, ArrowLeft: active - 1, Home: 0, End: count - 1 }[e.key];
    if (i === undefined) return;
    e.preventDefault();
    const to = Math.max(0, Math.min(count - 1, i));
    go(to);
    focusTab(to);
  };
  const inCart = (s: MenuSection) => {
    const ids = new Set(s.items.map((it) => it.id));
    return Object.entries(cart).reduce((n, [k, q]) => n + (ids.has(parseLineKey(k).id) ? q || 0 : 0), 0);
  };

  return (
    <div id="pickup-menu" ref={wrap}>
      <div className="below-header sticky z-10 -mx-1 mb-2 flex items-center gap-2 border-b border-border bg-paper/95 px-1 py-3 backdrop-blur-sm">
        <div ref={tabs} role="tablist" aria-label="Menu sections" onKeyDown={onTabKey} className="relative flex min-w-0 flex-1 gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {menu.map((s, i) => {
            const n = inCart(s);
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                id={`pt-${s.id}`}
                data-tab={i}
                aria-selected={i === active}
                aria-controls={`pm-${s.id}`}
                tabIndex={i === active ? 0 : -1}
                onClick={() => go(i)}
                className={cn(
                  "inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-ink/15 bg-white px-4 text-[0.9rem] font-medium whitespace-nowrap text-ink transition-colors hover:border-ink",
                  i === active && "border-ink bg-ink text-cream hover:border-ink",
                  s.id === "special" && i !== active && "border-gold-ink/40"
                )}
              >
                {s.id === "special" && <IconStarFilled size={12} className={i === active ? "text-gold" : "text-gold-ink"} aria-hidden="true" />}
                {s.title}
                {n > 0 && (
                  <>
                    <span className={cn("grid min-w-5 place-items-center rounded-full px-1 text-[0.72rem] leading-5 font-semibold tabular-nums", i === active ? "bg-gold text-[#1A120B]" : "bg-ink text-cream")} aria-hidden="true">{n}</span>
                    <span className="sr-only">, {n} in your order</span>
                  </>
                )}
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 gap-1 [@media(hover:none)]:hidden">
          <button type="button" onClick={() => go(active - 1)} disabled={active === 0} aria-label="Previous section" className="grid size-10 cursor-pointer place-items-center rounded-full border border-ink/15 bg-white text-ink hover:border-ink disabled:cursor-default disabled:opacity-35 disabled:hover:border-ink/15">
            <IconChevronLeft size={18} stroke={1.75} />
          </button>
          <button type="button" onClick={() => go(active + 1)} disabled={active === count - 1} aria-label="Next section" className="grid size-10 cursor-pointer place-items-center rounded-full border border-ink/15 bg-white text-ink hover:border-ink disabled:cursor-default disabled:opacity-35 disabled:hover:border-ink/15">
            <IconChevronRight size={18} stroke={1.75} />
          </button>
        </div>
      </div>

      <div
        ref={viewport}
        data-menu-viewport=""
        onClickCapture={(e) => { if (swiped.current) { e.stopPropagation(); e.preventDefault(); } }}
        style={{ height, touchAction: "pan-y pinch-zoom" }}
        className="-mx-1.5 overflow-hidden overscroll-x-contain transition-[height] duration-[250ms] ease-out"
      >
        <div ref={track} data-menu-track="" className="flex items-start will-change-transform">
          {menu.map((s, i) => (
            <div
              key={s.id}
              id={`pm-${s.id}`}
              ref={(el) => { panels.current[i] = el; }}
              role="tabpanel"
              aria-labelledby={`pt-${s.id}`}
              inert={i !== active}
              className="w-full shrink-0 px-1.5 pb-2"
            >
              <div className="flex items-baseline justify-between gap-4 pt-3">
                <h3 className={cn("kicker m-0", s.id === "special" && "text-tomato")}>{s.title}</h3>
                <span className="text-[0.8rem] text-faint [@media(hover:hover)]:hidden" aria-hidden="true">Swipe for more ‹ ›</span>
              </div>
              {s.note && <p className="m-0 mt-1 text-[0.92rem] text-ink-soft" data-section-note="">{s.note}</p>}
              {s.items.map((it) => (
                <DishRow key={it.id} it={it} cart={cart} onQty={onQty} onPick={() => onPick(it)} />
              ))}
              {i < count - 1 && (
                <button type="button" onClick={() => { go(i + 1); focusTab(i + 1); }} className="mt-5 mb-1 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-ink/20 bg-white px-5 text-[0.92rem] font-medium text-ink transition-colors hover:border-ink">
                  Next: {menu[i + 1].title} <IconArrowRight size={16} stroke={1.75} aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function DishRow({ it, cart, onQty, onPick }: { it: MenuItem; cart: Record<string, number>; onQty: (key: string, q: number) => void; onPick: () => void }) {
  const options = hasOptions(it);
  const qty = cart[it.id] ?? 0;
  // Entrées and pasta: each way it's been added (salad or soup, dressing, extras) is its own line under the dish
  const ways = options ? Object.entries(cart).filter(([k, q]) => q > 0 && parseLineKey(k).id === it.id) : [];
  const ordered = ways.reduce((n, [, q]) => n + q, 0);
  const wayText = (key: string) => {
    const { side, addOns, dressing, gf } = parseLineKey(key);
    return optionsText({ gf, side, sidePrice: it.sidePrices?.[side], soup: isSoupSide(side) ? it.soup : undefined, dressing, addOns: addOns.map((id) => it.addOns?.find((a) => a.id === id)?.name || id) });
  };
  const wayPrice = (key: string) => {
    const { side, addOns, gf } = parseLineKey(key);
    return it.price + (it.sidePrices?.[side] || 0) + (gf ? it.glutenFree || 0 : 0) + addOns.reduce((n, id) => n + (it.addOns?.find((a) => a.id === id)?.price || 0), 0);
  };
  return (
    <div className={cn("border-b border-border py-3", it.soldOut && "opacity-55")}>
      <div className="grid grid-cols-[1fr_auto] items-center gap-4">
        <div>
          <p className="m-0 text-[1.02rem] font-medium text-ink">
            {it.special && <IconStarFilled size={13} className="mr-1.5 inline align-[-1px] text-gold-ink" aria-hidden="true" />}
            {it.name}
            {it.veg && <IconLeaf size={15} stroke={1.6} className="ml-1.5 inline align-[-2px] text-veg" aria-label="vegetarian" />}
            {it.gf && <GfMark />}
            <span className="ml-2 font-normal text-ink-soft tabular-nums">{money(it.price)}</span>
          </p>
          {it.desc && <p className="mt-0.5 mb-0 max-w-[48ch] text-[0.88rem] leading-snug text-ink-soft">{it.desc}</p>}
        </div>
        {it.soldOut ? (
          <span className="rounded-full bg-paper-2 px-3 py-1.5 text-[0.78rem] font-semibold tracking-[0.06em] text-ink-soft uppercase">Sold out</span>
        ) : options ? (
          <button
            type="button"
            onClick={onPick}
            disabled={ordered >= D.pickup.maxQty}
            className="inline-flex min-h-10 items-center gap-1 rounded-full border border-ink/25 bg-white px-4 text-[0.9rem] font-medium whitespace-nowrap text-ink transition-colors hover:border-ink disabled:opacity-40"
            aria-label={ordered ? `Add another ${it.name}` : `Add ${it.name}`}
            aria-haspopup="dialog"
          >
            {ordered ? <><IconPlus size={15} stroke={2} aria-hidden="true" /> Another</> : "Add"}
          </button>
        ) : qty > 0 ? (
          <Stepper label={`${it.name} quantity`} value={qty} max={D.pickup.maxQty} onChange={(q) => onQty(it.id, q)} />
        ) : (
          <button type="button" onClick={() => onQty(it.id, 1)} className="min-h-10 rounded-full border border-ink/25 bg-white px-4 text-[0.9rem] font-medium text-ink transition-colors hover:border-ink" aria-label={`Add ${it.name}`}>
            Add
          </button>
        )}
      </div>
      {!it.soldOut && ways.length > 0 && (
        <ul className="m-0 mt-2.5 grid list-none gap-2 p-0">
          {ways.map(([key, q]) => (
            <li key={key} className="flex items-center justify-between gap-3 rounded-lg bg-white/70 py-1.5 pr-1.5 pl-3.5 ring-1 ring-ink/10">
              <span className="text-[0.9rem] text-ink">
                {wayText(key) || "As is"}
                <span className="ml-1.5 text-ink-soft tabular-nums">{money(wayPrice(key))} each</span>
              </span>
              <Stepper label={`${it.name}, ${wayText(key)}, quantity`} value={q} max={Math.max(q, D.pickup.maxQty - ordered + q)} onChange={(v) => onQty(key, v)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "GF": the kitchen can make this dish gluten-free */
function GfMark() {
  return (
    <span title="Can be made gluten-free" className="ml-1.5 inline-block rounded border border-veg/50 px-1 align-[2px] font-sans text-[0.66rem] leading-[1.35] font-semibold tracking-[0.06em] text-veg">
      GF<span className="sr-only"> (can be made gluten-free)</span>
    </span>
  );
}

/**
 * Adding an entrée or pasta: choose the house salad or soup it comes with
 * (and the salad's dressing), any extras (chicken, shrimp), and how many; a
 * salad: its dressing. Slides up from the bottom.
 */
function OptionsSheet({ it, cart, onClose, onAdd }: { it: MenuItem | null; cart: Record<string, number>; onClose: () => void; onAdd: (key: string, qty: number) => void }) {
  const [shown, setShown] = useState<MenuItem | null>(it); // stays while the sheet slides away
  const [side, setSide] = useState("");
  const [dressing, setDressing] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const [gf, setGf] = useState(false);
  const [qty, setQty] = useState(1);
  const [missing, setMissing] = useState(false);
  const [noDressing, setNoDressing] = useState(false);
  useEffect(() => {
    if (!it) return;
    setShown(it);
    setSide("");
    setDressing("");
    setExtras([]);
    setGf(false);
    setQty(1);
    setMissing(false);
    setNoDressing(false);
  }, [it]);
  const dish = it || shown;
  if (!dish) return null;
  const already = Object.entries(cart).reduce((n, [k, q]) => n + (parseLineKey(k).id === dish.id ? q : 0), 0);
  const room = Math.max(1, D.pickup.maxQty - already);
  const gfOk = dish.glutenFree != null;
  const each = dish.price + (dish.sidePrices?.[side] || 0) + (gf && gfOk ? dish.glutenFree! : 0) + extras.reduce((n, id) => n + (dish.addOns?.find((a) => a.id === id)?.price || 0), 0);
  const sides = dish.sides || [];
  // A salad's dressing, or the house salad's when that's the side chosen
  const askDressing = needsDressing(dish, side);
  const dressings = dish.dressings || [];
  const add = () => {
    if (sides.length && !sides.includes(side)) {
      setMissing(true);
      document.getElementById("opt-side-0")?.focus();
      return;
    }
    if (askDressing && !dressings.includes(dressing)) {
      setNoDressing(true);
      document.getElementById("opt-dressing-0")?.focus();
      return;
    }
    onAdd(lineKey(dish.id, side, extras, askDressing ? dressing : "", gf && gfOk), Math.min(qty, room));
    onClose();
  };
  const choice = "flex min-h-13 cursor-pointer items-center gap-3 rounded-lg border border-ink/20 bg-white px-4 text-[1rem] text-ink transition-colors hover:border-ink has-[:checked]:border-ink has-[:checked]:ring-1 has-[:checked]:ring-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-gold-ink";
  return (
    <Sheet open={!!it} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        aria-describedby="opt-desc"
        className="mx-auto max-h-[92dvh] w-full max-w-lg gap-0 overflow-y-auto overscroll-contain rounded-t-2xl border-0 bg-paper p-0 text-ink"
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-6 pb-4">
          <div>
            <SheetTitle className="m-0 font-display text-[1.7rem] leading-tight font-normal text-ink">{dish.name}</SheetTitle>
            <SheetDescription id="opt-desc" className="mt-1 mb-0 text-[0.92rem] text-ink-soft">
              {money(dish.price)}{dish.desc ? ` · ${dish.desc}` : ""}
            </SheetDescription>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mt-1 -mr-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-ink-soft hover:bg-paper-2 hover:text-ink">
            <IconX size={22} stroke={1.75} />
          </button>
        </div>

        {sides.length > 0 && (
          <fieldset className="m-0 border-0 px-6 pt-1 pb-4" aria-describedby={missing ? "opt-side-err" : undefined}>
            <legend className="mb-2 flex w-full items-baseline justify-between p-0 text-[0.8rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">
              Comes with {!dish.included?.length && <span className="text-[0.75rem] font-medium tracking-normal normal-case">Choose one</span>}
            </legend>
            {/* What it comes with at no charge (garlic bread), then the side to choose */}
            {dish.included?.map((x) => (
              <p key={x} className="m-0 mb-2.5 flex min-h-13 items-center gap-3 rounded-lg border border-ink/10 bg-paper-2 px-4 text-[1rem] text-ink" data-included="">
                <IconCheck size={20} stroke={2.25} className="shrink-0 text-gold-ink" aria-hidden="true" />
                <span className="flex-1">{x}</span>
                <span className="text-[0.88rem] text-ink-soft">Included</span>
              </p>
            ))}
            {!!dish.included?.length && <p className="m-0 mb-2 text-[0.9rem] text-ink-soft">Plus your choice of one:</p>}
            <div className={cn("grid gap-2.5", sides.length > 2 ? "grid-cols-1" : "grid-cols-2")}>
              {sides.map((x, i) => (
                <label key={x} className={cn(choice, missing && "border-tomato")}>
                  <input id={`opt-side-${i}`} type="radio" name="opt-side" value={x} checked={side === x} onChange={() => { setSide(x); setMissing(false); }} className="size-5 shrink-0 accent-[var(--ink)]" />
                  <span className="flex-1">{x}{dish.soup && isSoupSide(x) && <span className="text-ink-soft"> · {dish.soup}</span>}</span>
                  {dish.sidePrices?.[x] != null && <span className="text-ink-soft tabular-nums">+{money(dish.sidePrices[x])}</span>}
                </label>
              ))}
            </div>
            {missing && <p id="opt-side-err" role="alert" className="mt-2 mb-0 text-[0.9rem] text-tomato">Please choose {sidesWords(dish)}.</p>}
          </fieldset>
        )}

        {askDressing && (
          <fieldset className="m-0 border-0 px-6 pt-1 pb-4" aria-describedby={noDressing ? "opt-dressing-err" : undefined}>
            <legend className="mb-2 flex w-full items-baseline justify-between p-0 text-[0.8rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">
              {dish.dressingWith ? `${dish.dressingWith} dressing` : "Dressing"} <span className="text-[0.75rem] font-medium tracking-normal normal-case">Choose one</span>
            </legend>
            <div className="grid grid-cols-2 gap-2.5">
              {dressings.map((x, i) => (
                <label key={x} className={cn(choice, "min-h-12 text-[0.95rem]", noDressing && "border-tomato")}>
                  <input id={`opt-dressing-${i}`} type="radio" name="opt-dressing" value={x} checked={dressing === x} onChange={() => { setDressing(x); setNoDressing(false); }} className="size-5 shrink-0 accent-[var(--ink)]" />
                  {x}
                </label>
              ))}
            </div>
            {noDressing && <p id="opt-dressing-err" role="alert" className="mt-2 mb-0 text-[0.9rem] text-tomato">Please choose a dressing{dish.dressingWith ? ` for the ${dish.dressingWith.toLowerCase()}` : ""}.</p>}
          </fieldset>
        )}

        {gfOk && (
          <fieldset className="m-0 border-0 px-6 pt-1 pb-4">
            <legend className="mb-2 flex w-full items-baseline justify-between p-0 text-[0.8rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">
              Gluten-free <span className="text-[0.75rem] font-medium tracking-normal normal-case">Optional</span>
            </legend>
            <label className={choice}>
              <input type="checkbox" checked={gf} onChange={(e) => setGf(e.target.checked)} className="size-5 accent-[var(--ink)]" />
              <span className="flex-1">Make it gluten-free</span>
              <span className="text-ink-soft tabular-nums">+{money(dish.glutenFree!)}</span>
            </label>
          </fieldset>
        )}

        {(dish.addOns?.length ?? 0) > 0 && (
          <fieldset className="m-0 border-0 px-6 pt-1 pb-4">
            <legend className="mb-2 flex w-full items-baseline justify-between p-0 text-[0.8rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">
              Add to it <span className="text-[0.75rem] font-medium tracking-normal normal-case">Optional</span>
            </legend>
            <div className="grid gap-2.5">
              {dish.addOns!.map((a) => (
                <label key={a.id} className={choice}>
                  <input
                    type="checkbox"
                    checked={extras.includes(a.id)}
                    onChange={(e) => setExtras((xs) => (e.target.checked ? [...xs, a.id] : xs.filter((x) => x !== a.id)))}
                    className="size-5 accent-[var(--ink)]"
                  />
                  <span className="flex-1">Add {a.name.toLowerCase()}</span>
                  <span className="text-ink-soft tabular-nums">+{money(a.price)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        <div className="sticky bottom-0 flex items-center gap-3 border-t border-ink/10 bg-paper px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Stepper label={`How many ${dish.name}`} value={qty} min={1} max={room} onChange={setQty} />
          <Button type="button" onClick={add} className="min-h-12 flex-1">
            Add to order · {cash(each * Math.min(qty, room))}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/**
 * "Have a promo code?" in the order summary. A code works only with the email
 * address it was sent to, so Apply checks it against the email entered above.
 */
function PromoBox({ open, onOpen, value, onChange, promo, short, needsDelivery = false, msg, checking, onApply, onRemove }: {
  open: boolean; onOpen: () => void; value: string; onChange: (v: string) => void; promo: Promo | null; short: number; needsDelivery?: boolean;
  msg: string; checking: boolean; onApply: () => void; onRemove: () => void;
}) {
  if (!open && !promo) {
    return (
      <button type="button" onClick={onOpen} className="mt-3 border-0 bg-transparent p-0 text-[0.88rem] text-cream underline underline-offset-2 hover:text-gold-2">
        Have a promo code?
      </button>
    );
  }
  if (promo) {
    return (
      <div className="mt-3 rounded-md border border-gold/40 bg-gold/10 px-3.5 py-3 text-[0.86rem] leading-normal text-cream" role="status">
        <div className="flex items-start justify-between gap-3">
          <p className="m-0">
            <strong className="font-semibold text-gold-2">{promo.code}</strong>: {promo.text}. Good through {promo.expiresText}.
          </p>
          <button type="button" onClick={onRemove} className="shrink-0 border-0 bg-transparent p-0 text-[0.84rem] text-cream underline underline-offset-2 hover:text-gold-2">Remove</button>
        </div>
        {needsDelivery
          ? <p className="m-0 mt-2 text-gold-2">Choose delivery above to use it.</p>
          : short > 0 && <p className="m-0 mt-2 text-gold-2">Add {cash(short)} more {promo.type === "delivery" ? "for free delivery" : "to use it"}.</p>}
      </div>
    );
  }
  return (
    <div className="mt-3">
      <label htmlFor="p-promo" className="mb-1.5 block text-[0.78rem] font-semibold tracking-[0.12em] text-muted-foreground uppercase">Promo code</label>
      <div className="flex gap-2">
        <Input
          id="p-promo" value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onApply(); } }}
          placeholder="PF-XXXX-XXXX" aria-describedby={msg ? "p-promo-msg" : undefined} aria-invalid={msg ? true : undefined}
          className="h-11 min-w-0 flex-1 border-cream/25 bg-transparent font-mono tracking-wider text-cream uppercase placeholder:text-cream/35"
        />
        <button type="button" onClick={onApply} disabled={checking} className="min-h-11 shrink-0 rounded-full border border-cream/35 px-4 text-[0.9rem] text-cream transition-colors hover:border-cream/70 disabled:opacity-60">
          {checking ? "Checking…" : "Apply"}
        </button>
      </div>
      {msg && <p id="p-promo-msg" role="alert" className="m-0 mt-2 text-[0.84rem] leading-snug text-[#F2A08E]">{msg}</p>}
    </div>
  );
}

/** "Have a gift card?" in the order summary: the code, checked for its balance */
function GiftBox({ open, onOpen, value, onChange, gift, split, delivering, msg, checking, onApply, onRemove }: {
  open: boolean; onOpen: () => void; value: string; onChange: (v: string) => void; gift: Gift | null;
  split: { gift: number; pay: number; covers: string } | null; delivering: boolean; msg: string; checking: boolean; onApply: () => void; onRemove: () => void;
}) {
  if (!open && !gift) {
    return (
      <button type="button" onClick={onOpen} className="mt-3 ml-4 border-0 bg-transparent p-0 text-[0.88rem] text-cream underline underline-offset-2 hover:text-gold-2">
        Have a gift card?
      </button>
    );
  }
  if (gift) {
    const left = Math.max(0, Math.round((gift.balance - (split?.gift || 0)) * 100) / 100);
    return (
      <div className="mt-3 rounded-md border border-gold/40 bg-gold/10 px-3.5 py-3 text-[0.86rem] leading-normal text-cream" role="status">
        <div className="flex items-start justify-between gap-3">
          <p className="m-0">
            <strong className="font-semibold text-gold-2">Gift card {codeEnd(gift.code)}</strong>: {cash(gift.balance)} on it.
            {split ? <> It pays {cash(split.gift)}{split.covers === "food" ? ` (the food and tax; the tip${delivering ? " and delivery" : ""} go${delivering ? "" : "es"} on your card)` : ""}{left > 0 ? `, and ${cash(left)} stays on it` : ""}.</> : null}
            {gift.good ? ` It can be used ${gift.good}.` : ""}
          </p>
          <button type="button" onClick={onRemove} className="shrink-0 border-0 bg-transparent p-0 text-[0.84rem] text-cream underline underline-offset-2 hover:text-gold-2">Remove</button>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-3">
      <label htmlFor="p-gift" className="mb-1.5 block text-[0.78rem] font-semibold tracking-[0.12em] text-muted-foreground uppercase">Gift card code</label>
      <div className="flex gap-2">
        <Input
          id="p-gift" value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onApply(); } }}
          placeholder="PF-XXXX-XXXX-XXXX" aria-describedby={msg ? "p-gift-msg" : undefined} aria-invalid={msg ? true : undefined}
          className="h-11 min-w-0 flex-1 border-cream/25 bg-transparent font-mono tracking-wider text-cream uppercase placeholder:text-cream/35"
        />
        <button type="button" onClick={onApply} disabled={checking} className="min-h-11 shrink-0 rounded-full border border-cream/35 px-4 text-[0.9rem] text-cream transition-colors hover:border-cream/70 disabled:opacity-60">
          {checking ? "Checking…" : "Apply"}
        </button>
      </div>
      {msg && <p id="p-gift-msg" role="alert" className="m-0 mt-2 text-[0.84rem] leading-snug text-[#F2A08E]">{msg}</p>}
    </div>
  );
}

function Confirmation({ done, by, onAgain }: { done: Done; by: string; onAgain: () => void }) {
  const top = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Start at the top of the confirmation, just under the header, wherever the page was scrolled
  useLayoutEffect(() => {
    if (top.current) scrollUnderHeader(top.current, 24);
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <motion.div
      ref={top}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn("mx-auto grid gap-10", done.test ? "max-w-[900px] grid-cols-[minmax(0,1fr)_320px] max-[860px]:grid-cols-1" : "max-w-[620px] grid-cols-1")}
    >
      <div role="status">
        <p className="mb-2 flex items-center gap-2 text-[0.85rem] font-semibold tracking-[0.14em] text-gold-ink uppercase"><IconCheck size={18} stroke={2.5} /> {done.delivery ? "Delivery" : "Pickup"} order placed{done.test ? " (test)" : ""}</p>
        <h2 ref={heading} tabIndex={-1} className="mb-3 text-[clamp(2.2rem,4vw,3rem)] outline-none">Order {done.number} is in.</h2>
        <p className="mt-0 mb-6 text-[1.1rem] text-ink-soft">
          {done.delivery
            ? <>{by === "Uber" ? "An Uber" : "A DoorDash"} driver brings it to <strong className="font-semibold text-ink">{done.delivery.address}</strong>{done.delivery.dropoffLabel ? <>, arriving <strong className="font-semibold text-ink">{done.delivery.dropoffLabel}</strong></> : null}.</>
            : done.asap
            ? <>It'll be ready around <strong className="font-semibold text-ink">{done.pickupLabel}</strong> today at {D.info.address}.</>
            : <>It'll be ready for pickup at <strong className="font-semibold text-ink">{done.pickupLabel}</strong> today at {D.info.address}.</>}
          {done.confirmationSent && done.email ? <> We emailed your confirmation to {done.email}.</> : null}
        </p>
        {done.delivery?.trackingUrl && (
          <p className="mt-0 mb-6"><a href={done.delivery.trackingUrl} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center rounded-full bg-ink px-5 font-medium text-cream no-underline">Track your delivery <IconArrowRight size={18} stroke={1.5} className="ml-1.5" /></a></p>
        )}
        {done.test && <p className="mb-6 rounded-md border border-gold-ink/30 bg-white px-4 py-3 text-[0.92rem] text-ink-soft"><strong className="text-ink">Test order:</strong> no card was charged. The restaurant got it marked TEST.</p>}
        {!done.test && (done.gift ? done.gift.pay : done.total) > 0 && <p className="mt-0 mb-6 text-ink-soft">Paid {cash(done.gift ? done.gift.pay : done.total)} by card{done.gift ? ` and ${cash(done.gift.amount)} by gift card` : ""}. Clover emails your receipt.</p>}
        {!done.test && done.gift && done.gift.pay === 0 && <p className="mt-0 mb-6 text-ink-soft">Paid with your gift card.</p>}
        {done.allergy && (
          <p className="mt-0 mb-6 rounded-md border border-tomato/35 bg-[#FFF4F1] px-4 py-3 text-[0.95rem] text-ink">
            <strong className="font-semibold">Food allergy: {done.allergy}.</strong> We flagged your order for the kitchen. For a severe allergy, please call us too: <a href={D.info.phoneHref} className="whitespace-nowrap underline underline-offset-2">{D.info.phone}</a>.
          </p>
        )}
        <ul className="m-0 mb-4 list-none border-t border-border p-0">
          {done.lines.map((l, i) => (
            <li key={i} className="flex justify-between gap-4 border-b border-border py-2.5">
              <span>{l.qty} × {l.name}{customerOptionsText(l) && <span className="block text-[0.92rem] text-ink-soft">{customerOptionsText(l)}</span>}</span>
              <span className="tabular-nums">{cash(l.amount)}</span>
            </li>
          ))}
        </ul>
        <dl className="m-0 mb-8 grid grid-cols-[1fr_auto] gap-y-1 text-ink-soft">
          <dt>Subtotal</dt><dd className="m-0 text-right tabular-nums">{cash(done.subtotal)}</dd>
          {!!done.discount && (<><dt>Promo {done.promoCode}</dt><dd className="m-0 text-right tabular-nums">−{cash(done.discount)}</dd></>)}
          <dt>Tax</dt><dd className="m-0 text-right tabular-nums">{cash(done.tax)}</dd>
          {done.delivery && (<><dt>Delivery ({by})</dt><dd className="m-0 text-right tabular-nums">{done.delivery.free ? "Free" : cash(done.delivery.charge)}</dd></>)}
          <dt>{done.tipLabel}</dt><dd className="m-0 text-right tabular-nums">{cash(done.tip)}</dd>
          <dt className="font-semibold text-ink">Total</dt><dd className="m-0 text-right font-semibold text-ink tabular-nums">{cash(done.total)}</dd>
          {done.gift && (<><dt>Gift card {done.gift.end}</dt><dd className="m-0 text-right tabular-nums">−{cash(done.gift.amount)}</dd>
            <dt>{done.test ? "Left to pay" : "Paid by card"}</dt><dd className="m-0 text-right tabular-nums">{cash(done.gift.pay)}</dd>
            {done.gift.left != null && <><dt>Still on the gift card</dt><dd className="m-0 text-right tabular-nums">{cash(done.gift.left)}</dd></>}</>)}
        </dl>
        <div className="flex flex-wrap gap-3">
          <Button type="button" onClick={onAgain}>Start another order</Button>
          <a href={D.info.phoneHref} className="inline-flex min-h-11 items-center rounded-full border border-ink/25 px-5 text-ink no-underline hover:border-ink">Call {D.info.phone}</a>
        </div>
      </div>
      {done.test && (
        <aside aria-label="Kitchen ticket">
          <p className="mb-2 text-[0.78rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">What prints in the kitchen</p>
          <pre className="m-0 overflow-x-auto rounded-md bg-white p-4 font-mono text-[0.78rem] leading-relaxed text-ink shadow-[0_20px_40px_-30px_rgb(28_22_18/.45)]">{done.ticket.join("\n")}</pre>
        </aside>
      )}
    </motion.div>
  );
}

/** Back from Clover's payment page, while the backend waits for Clover's word on the payment */
function ConfirmingPayment({ slow, onAgain }: { slow: boolean; onAgain: () => void }) {
  const top = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (top.current) scrollUnderHeader(top.current, 24);
  }, []);
  return (
    <div ref={top} role="status" className="mx-auto max-w-[620px]">
      {!slow ? (
        <>
          <p className="mb-2 flex items-center gap-2 text-[0.85rem] font-semibold tracking-[0.14em] text-gold-ink uppercase"><IconLoader2 className="animate-spin" size={18} /> One moment</p>
          <h2 className="mb-3 text-[clamp(2rem,4vw,2.6rem)]">Confirming your payment…</h2>
          <p className="m-0 text-[1.05rem] text-ink-soft">This usually takes a few seconds. Please keep this page open.</p>
        </>
      ) : (
        <>
          <h2 className="mb-3 text-[clamp(2rem,4vw,2.6rem)]">Your payment is taking longer to confirm</h2>
          <p className="mt-0 mb-6 text-[1.05rem] text-ink-soft">
            If your card was charged, your order is in: we'll email your confirmation as soon as Clover confirms it, and this page will show it too.
            If you have any doubt, call us at <a href={D.info.phoneHref} className="text-ink underline underline-offset-2">{D.info.phone}</a> and we'll check.
          </p>
          <div className="flex flex-wrap gap-3">
            <a href={D.info.phoneHref} className="inline-flex min-h-11 items-center rounded-full border border-ink/25 px-5 text-ink no-underline hover:border-ink">Call {D.info.phone}</a>
            <Button type="button" variant="ghost" onClick={onAgain}>Back to the menu</Button>
          </div>
        </>
      )}
    </div>
  );
}
