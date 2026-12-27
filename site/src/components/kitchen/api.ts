/*
 * The Perfetto Kitchen app talks to the backend's /kitchen/... routes
 * (worker/src/kitchen.js). The phone keeps its signed pass in localStorage;
 * an owner unlock on the kitchen tablet is only kept in memory.
 */
import { backendUrl } from "@/lib/endpoint";
import type { Live } from "@/lib/live";

const PASS_KEY = "perfetto-kitchen-pass";

// Kitchen staff get orders and catering without money or email addresses (the server leaves them out),
// so those fields are optional here; the owners always have them.
export type Role = "kitchen" | "owner";
export type Pass = { token: string; name: string; role: Role };
export type Line = {
  id: string; name: string; qty: number; price?: number; amount?: number;
  side?: string; addOns?: { id: string; name: string; price: number }[]; // entrées and pasta (orders from before Dec 2026 have neither)
  dressing?: string; gf?: boolean; gfPrice?: number; // a salad dressing; made gluten-free (and what that cost)
};
export type Order = {
  id: number; number: string; created_at: string; pickup_date: string; pickup_time: string;
  name: string; phone: string; email?: string; items: Line[]; notes: string;
  allergy?: string; // the customer ticked "food allergy" and said what it is ("" or missing: none)
  subtotal?: number; tax?: number; tip?: number; total?: number;
  discount?: number; promo_code?: string | null; // owners only: a personal promo code used on the order
  status: "new" | "ready" | "picked_up" | "cancelled"; test: boolean; asap: boolean; ticket: string[];
  emailed?: boolean | null; confirmation_sent?: boolean | null; // null: from before these were noted
  printed?: string | null; // paid online: "sent" once it went to the Clover printer, else why not
  // Owners only, for orders paid online through Clover
  payment_id?: string | null; paid?: number | null; refund_id?: string | null; refund_error?: string | null; pay_note?: string | null;
  delivery?: Delivery | null; // a DoorDash delivery (worker/src/deliveries.js); null: pickup
};
/** An order's DoorDash delivery; the money (fee, charge, extra, pending) is for the owners only */
export type Delivery = {
  address: string; instructions?: string; status: "quoted" | "booked" | "needs_ok" | "failed" | "cancelled" | "to_book"; ddStatus?: string;
  /** "uber": booked with Uber Direct (otherwise DoorDash) */
  courier?: "uber" | null;
  /** Booked by hand on DoorDash's website: how far, when to book it by, and (until it's booked) what DoorDash's page asks for */
  manual?: boolean; miles?: number | null; bookBy?: string | null; booked?: boolean; orderValue?: number; dasherTip?: number;
  dropoffAt?: string | null; pickupAt?: string | null; trackingUrl?: string | null; dasher?: string | null; error?: string | null; cancelError?: string | null;
  free?: boolean; quoteCharge?: number;
  /** Uber takes only so much of a tip when booking (cents): due while the rest is still to be added */
  tip?: { want: number; sent: number; due: boolean; error?: string | null } | null;
  fee?: number; charge?: number; bookedFee?: number; extra?: number; pending?: { id: string; fee: number; at: string } | null;
};
/** An order with everything (the owners' History tab) */
export type FullOrder = Order & { email: string; subtotal: number; tax: number; tip: number; total: number; emailed: boolean | null; confirmation_sent: boolean | null; items: (Line & { price: number; amount: number })[] };
export type Request = {
  id: number; created_at: string; kind: "catering" | "event"; event_date: string;
  name: string; phone: string; email?: string; guests: number; title: string; notes: string;
  /** rows and lines: what the customer sent. time: "17:30" once there is one. by: who added it here (a phone call). priced: total is an agreed price, not the website's estimate */
  details: { rows?: [string, string][]; lines?: { label: string; amount?: number; sub?: boolean }[]; chafers?: boolean; time?: string; by?: string; changed?: string; priced?: boolean };
  total?: number | null; quote?: string | null;
  status: "new" | "confirmed" | "invoiced" | "paid" | "declined"; status_at?: string | null;
  emailed?: boolean; confirmation_sent?: boolean;
  links?: PayLink[]; // owners only: payment links made for it
};
/** A catering payment link (worker/src/paylinks.js) */
export type PayLink = {
  id: string; kind: "deposit" | "full"; amount: number; status: "open" | "paid" | "off"; url: string;
  created_at: string; created_by: string; paid: number | null; paid_at: string | null; emailed_at: string | null;
};
export type Totals = { orders: number; subtotal: number; discount?: number; tax: number; tip: number; total: number };
/** One stretch's totals for the whole restaurant (GET kitchen/sales), in dollars */
export type SalesTotals = {
  sales: number; checks: number; average: number; tax: number; tips: number; refunds: number; taken: number;
  store: { sales: number; checks: number; tax: number; tips: number; refunds: number };
  online: { sales: number; orders: number; tax: number; tips: number; discounts: number };
  catering: { sales: number; payments: number }; // catering payment links paid through the website
  delivery?: DeliveryTally;
};
/** A delivery fee: up to this many miles from the restaurant (straight-line), this many dollars */
export type DeliveryFee = { upTo: number; fee: number };
/** DoorDash delivery over some orders (worker/src/deliveries.js deliveryTally), in dollars */
export type DeliveryTally = { orders: number; free: number; charged: number; cost: number; covered: number };
export type GiftTotals = { sold: number; soldCount: number; used: number; usedDineIn: number; usedOnline: number; given: number; refunded: number };
export type Sales = {
  gifts?: { now: GiftTotals; before: GiftTotals; outstanding: { cards: number; balance: number } };
  from: string; to: string; today: string;
  compare: { from: string; to: string };
  clover: boolean; // are the Clover keys saved?
  sample?: boolean; // the sandbox's made-up in-store sales (worker/src/sample.js)
  pending: number; // days still to read from Clover: ask again
  error: string;
  unread: number; // days in this stretch not read from Clover yet
  partialDays: number;
  now: SalesTotals; before: SalesTotals;
  days: { date: string; store: number; online: number; catering: number; checks: number; read: boolean }[];
  hours: { hour: number; store: number; online: number }[];
  weekdays: { day: number; average: number; days: number }[];
  tenders: { name: string; count: number; amount: number }[];
  /** Everything that sold, most first: kind tells food from drinks and add-ons; before: how many sold in the compared stretch */
  dishes: SoldDish[];
  /** The menu's dishes that didn't sell at all (out of stock ones left out) */
  unsold?: { name: string; section: string; kind: DishKind; before: number; beforeAmount?: number; site?: boolean }[]; // site: a dish on the website menu
  /** When in-store sales were last read from Clover */
  cloverAt?: string | null;
};
export type DishKind = "food" | "drink" | "addon";
/** id: the website dish it is (none for a Clover item sold under its own name) */
export type SoldDish = { name: string; id?: string; section?: string; kind?: DishKind; store: number; online: number; amount: number; before?: number; beforeAmount?: number };
/** One dish's last half year (worker/src/dish.js): its weeks from Monday (the last one still going), each weekday's plates, the last four weeks next to the four before */
export type DishPage = {
  name: string; id: string | null; today: string; section: string; kind: DishKind; price: number | null; desc: string; favorite: boolean; veg: boolean; gf: boolean;
  clover: boolean; sample: boolean;
  weeks: { from: string; to: string; store: number; online: number; amount: number }[];
  nights: { day: number; nights: number; sold: number }[];
  late: { from: string; to: string; qty: number; amount: number; before: number; beforeAmount: number };
  first: string; best: { date: string; qty: number } | null;
  with: { orders: number; list: { name: string; orders: number }[] } | null; // what online customers order with it
};
export type History = {
  from: string; to: string; q: string; orders: FullOrder[]; more: boolean;
  days: (Totals & { date: string })[];
  totals: Totals & { cancelled: number; test: number };
  delivery?: DeliveryTally;
  dishes: { name: string; qty: number; amount: number }[];
};
export type Dish = { id: string; name: string; desc: string; price: number; veg: boolean; soldOut: boolean; special?: boolean };
/** A dish's stock in the Menu tab: which pages it's on and whether it's in stock (lib/pickup.js stockList) */
export type Stock = "in" | "tonight" | "out";
export type StockDish = { id: string; name: string; price: number | null; veg: boolean; menu: boolean; pickup: boolean; stock: Stock };
export type Slots = {
  date: string; open: boolean; reason: string; message: string; busy: boolean; readyText: string;
  asap: { time: string; label: string } | null; slots: { time: string; label: string; full: boolean }[];
};
/** A way of printing something, kept under a name: setup is read by lib/print-paper.js cleanSetup */
export type SavedPrint = { id: string; name: string; setup: { kind: string } & Record<string, unknown> };

export type State = {
  who: string;
  role: Role;
  today: string;
  live: Live;
  menu: { id: string; title: string; items: Dish[] }[];
  stock: { id: string; title: string; items: StockDish[] }[];
  slots: Slots;
  orders: Order[];
  requests: Request[];
  log: { at: string; who: string; action: string }[];
  schedule: { days: number[]; open: string; close: string };
  /** The prep time, and when online orders are taken (the Hours tab): weekdays (0 = Sunday), first pickup, last order */
  pickup: { leadMinutes: number; hours: { days: number[]; start: string; until: string } };
  soldOutTonight: string[]; // dish ids sold out for tonight (back by themselves tomorrow morning)
  /** The soups made before (newest first) and tonight's ("" for none yet) */
  soups?: { list: string[]; tonight: string };
  /** Owners only: the specials saved to pick from, the one run last first (worker/src/specials.js) */
  specials?: SavedSpecial[];
  /** Owners only: the specials planned for a later night, the soonest first (saved: its id on that list) */
  planned?: { saved: string; name: string; from: string; until: string }[];
  /** Owners only: the print setups they saved, the newest first (Menu > Print, worker/src/prints.js) */
  prints?: SavedPrint[];
  done?: string; // after a change: what was saved, in words
  ownerPin?: boolean; // owners only: is an owner PIN set, so the staff PIN opens only the kitchen view?
  staffPinChanged?: boolean;
  nightly?: { on: boolean; ready: boolean; sent: string | null }; // owners only: the nightly sales email
  cloverPay?: boolean; // owners only: can payment links take cards (Clover keys saved)?
  doordash?: boolean; // owners only: DoorDash keys saved (the sandbox), so Settings offers a test delivery quote
  deliveryOn?: boolean; // owners only: delivery by DoorDash is on for online orders
  doordashWebhook?: { url: string; key: string } | null; // owners only: where DoorDash sends how deliveries are going, and the key it sends
  deliveryMode?: "manual" | "api" | "uber"; // how deliveries are booked: by hand on DoorDash's website, or automatically with DoorDash or Uber (worker/src/delivery-settings.js)
  deliveryCourier?: "DoorDash" | "Uber"; // who brings deliveries booked that way
  uber?: boolean; // owners only: Uber Direct keys saved, so deliveries can be booked with Uber
  uberWebhook?: { url: string; signed: boolean } | null; // owners only: where Uber sends how deliveries are going, and whether its signing key is saved
  deliveryLink?: string; // DoorDash's page for booking a delivery by hand
  deliveryFees?: DeliveryFee[]; // owners only: the customer's delivery fee by distance (booked by hand)
  deliveryOwnLink?: string; // owners only: their own DoorDash booking link ("" for DoorDash's usual page)
  floor?: { on: boolean }; // the dining room's table map (worker/src/tables.js)
  rush?: { checks: number; minutes: number } | null; // busy in the restaurant (Clover): suggest more time for online orders
  /**
   * Online reservations on or off, tonight's count, and big-party requests waiting for an answer.
   * Owners only: the reservations new to them (newest first, up to 20), how many, and the tab's
   * badge (new ones and requests waiting, each counted once)
   */
  reservations?: { on: boolean; tonight: number; guests: number; requests: number; unseen?: ReservationNews[]; unseenCount?: number; badge?: number };
  /** Owners only: forgotten clock-outs to fix in the Employees tab */
  timesheet?: { missing: number };
};

/**
 * A special saved to pick from: price is the price typed for it (null: its Clover item's); item: its Clover item
 * (null: none yet, or gone) with Clover's set price (null: none); cost: tonight's price if it's picked (null: it can't be as is)
 */
export type SavedSpecial = {
  id: string; name: string; desc: string; ref: string; price: number | null; sides: boolean; addOns: string[];
  item: { name: string; price: number | null } | null; cost: number | null;
};

/* ---------- the Reservations tab (worker/src/reservations.js) ---------- */

export type ReservationStatus = "booked" | "requested" | "seated" | "noshow" | "cancelled" | "declined";
/** One reservation: tables and minutes are what it holds (lib/reservations.js); over: how far past the limits it was added ("" if not) */
export type Reservation = {
  id: number; number: string; date: string; time: string; label: string; end: string; endLabel: string;
  party: number; tables: number; minutes: number; name: string; phone: string; email?: string; hasEmail: boolean; notes: string;
  status: ReservationStatus; source: "online" | "phone"; over: string;
  created_at: string; created_by: string; status_at: string | null; status_by: string; reminded_at: string | null;
  emailed: boolean | null; confirmation_sent: boolean | null;
  seen_at?: string | null; seen_by?: string; // the owners' reservation log: when an owner saw it (null: new to them)
  guest?: GuestBadge | null; // who's coming (worker/src/guests.js): on the night's list and the requests
};
/** The badge on a reservation: which visit this is (seated before, plus this one), a regular, their other no-shows, their online orders */
export type GuestBadge = { visit: number; regular: boolean; noshows: number; orders: number };
/** How a reservation came in: booked online (or a request), added in the app (by whom), or cancelled online by the guest */
export type CameIn = { kind: "online" | "added" | "cancelled"; at: string; by: string };
/** A reservation new to the owners, with the words for the note on the screen */
export type ReservationNews = { id: number; number: string; kind: CameIn["kind"]; at: string; text: string };
export type LogEntry = Reservation & { came: CameIn };
export type ReservationSettings = { on: boolean; tables: number; perStart: number; maxOnline: number; days: number; cutoff: string };
export type ReservationsScreen = {
  date: string; today: string;
  settings: ReservationSettings;
  nights: Record<string, number>;
  limit: number; // tables reservations may hold at once that night
  night: number | null; // that night's own number, if the owners set one
  hours: { open: string; close: string; note: string } | null; // null: closed that day
  times: { time: string; label: string }[];
  list: Reservation[];
  timeline: { time: string; label: string; tables: number }[];
  counts: { parties: number; guests: number; seated: number; noshow: number; cancelled: number; over: number };
  week: { date: string; closed: boolean; limit: number; own: boolean; parties: number; guests: number; requests: number }[];
  requests: Reservation[];
  rules: { party: number; tables: number; minutes: number; text: string }[];
  canOnline: boolean; // can the Worker send email (confirmations, reminders)?
  log?: LogEntry[]; // owners only: the reservation log (the new ones first, then the last two weeks')
  done?: string;
};
/** Past the limits: what the server says (409), for "Add anyway?" */
export type OverInfo = { text: string; peak: number; limit: number; from: string | null; to: string | null; starting: number; perStart: number; tablesOver: boolean; startsOver: boolean };

/* ---------- the owners' Promos tab (worker/src/promos.js) ---------- */

/** A discount as the owners set it: $ or % off, the food total it needs, how long it lasts, which days it works */
/** max: the most a percent-off code takes off, in dollars (none or 0: no limit) */
/** giftcard: no code; the gift card bonus, value dollars for every min (from..through: the bonus card's dates) */
export type Offer = { from?: string; through?: string; type: "dollars" | "percent" | "delivery" | "giftcard"; value: number; min: number; max?: number; validDays?: number | null; until?: string | null; days?: number[] };
export type ThanksOffer = { on: boolean; amount: number; min: number; days: number; hours: number };
/** The welcome code for joining the email list: for a first online order */
export type WelcomeOffer = { on: boolean; amount: number; min: number; days: number };
export type Campaign = {
  id: number; created_at: string; created_by: string; subject: string; message: string; audience: string; audienceLabel: string;
  offer: Offer | null; status: "sending" | "sent" | "stopped"; total: number; next_at: string | null;
  sent: number; queued: number; failed: number; skipped: number; used: number; revenue: number;
};
export type Code = {
  code: string; email: string; name?: string | null; kind: "welcome" | "thanks" | "email" | "gift"; campaign: string | null;
  type: "dollars" | "percent"; value: number; min: number; max: number; days: number[]; label: string;
  expires: string; created_at: string; created_by: string; note: string;
  used_at: string | null; order: string | null; void_at: string | null; test: boolean;
  /** The order it was used on: its total, what the code took off, and its pickup day (null: not used) */
  orderTotal: number | null; discount: number | null; orderDate: string | null;
};
/** The Codes list: whether they were used, and where they came from (welcome, thanks, gift, email, or c<campaign id>) */
export type CodeStatus = "all" | "unused" | "used" | "expired";
export type Stats = { sent: number; queued: number; used: number; revenue: number };
export type Promos = {
  offer: ThanksOffer;
  welcome: WelcomeOffer;
  nextClosed: { at: string; day: string; text: string };
  /** The gift card bonus (Gift cards tab), while it's on */
  giftBonus: GiftBonus | null;
  thanks: Stats;
  gifts: Stats;
  welcomes: Stats;
  campaigns: Campaign[];
  codes: Code[];
  /** How many codes match the search and "From", by status (expired includes cancelled) */
  codeCounts: Record<CodeStatus, number>;
  codeFilter: { status: CodeStatus; from: string };
  audiences: Record<string, { label: string; count: number }>;
  sending: { limit: number; used: number; left: number; hold: "dinner" | "limit" | null; queued: number; reserve: number };
};
export type ListStatus = "none" | "pending" | "subscribed" | "unsubscribed";
export type Customer = {
  id: number; email: string; name: string; phone: string; created_at: string; source: "order" | "signup" | "owners" | "reservation";
  list: ListStatus; list_at: string | null; orders: number; spent: number; first_order: string | null; last_order: string | null;
  /** Reservations they made (not declined) and visits (seated), by their email address */
  reservations: number; visits: number; last_visit: string | null;
};
export type Customers = {
  counts: { people: number; customers: number; subscribed: number; pending: number; unsubscribed: number; notOrdered?: number };
  customers: Customer[];
  more: boolean;
};
export type CustomerDetail = {
  contact: Customer;
  orders: { id: number; number: string; pickup_date: string; pickup_time: string; total: number; discount: number; promo_code: string | null; status: string; test: number }[];
  codes: Code[];
  emails: { kind: string; status: string; sent_at: string | null; send_after: string; note: string; subject: string | null }[];
  /** Their history and what it adds up to (worker/src/guests.js) */
  stats: GuestStats;
  tags: GuestTag[];
  timeline: GuestEvent[];
};
export type GuestStats = {
  orders: { count: number; cancelled: number; spent: number; average: number; first: string | null; last: string | null; daysSince: number | null; every: string | null };
  favorites: { name: string; qty: number; orders: number }[];
  usual: { day: string | null; time: string | null };
  reservations: {
    count: number; seated: number; upcoming: number; noshows: number; cancelled: number; party: number | null; lastVisit: string | null;
    next: { date: string; time: string; party: number; number: string } | null;
  };
  codes: { used: number; saved: number; received: number };
  catering: { count: number; paid: number };
  rank: { place: number; of: number } | null;
};
export type GuestTag = { key: string; label: string; tone: "good" | "plain" | "warn" | "bad" };
export type GuestEvent = { kind: "order" | "reservation" | "catering"; date: string; time: string; number: string; status: string; text: string; detail: string; amount: number | null };

export class SignedOut extends Error {}
export class Offline extends Error {}
/** The server said no (400, 403, 409...): its words, its status and the rest of what it sent */
export class Refused extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown>) { super(message); this.status = status; this.data = data; }
}

export function getPass(): Pass | null {
  try {
    const v = JSON.parse(localStorage.getItem(PASS_KEY) || "null");
    // A pass from before the two views has no role; the server signs it out and the app asks for the PIN again
    return v && typeof v.token === "string" ? { ...v, role: v.role === "owner" ? "owner" : "kitchen" } : null;
  } catch { return null; }
}
export function setPass(p: Pass | null) {
  try {
    if (p) localStorage.setItem(PASS_KEY, JSON.stringify(p));
    else localStorage.removeItem(PASS_KEY);
  } catch { /* private mode: signed in until the app closes */ }
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown, token?: string): Promise<T> {
  const url = backendUrl(path);
  if (!url) throw new Offline("This copy of the site isn't connected to the kitchen server.");
  let res: Response;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12_000);
    res = await fetch(url, {
      method,
      cache: "no-store",
      signal: ctrl.signal,
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).finally(() => clearTimeout(timer));
  } catch {
    throw new Offline("Can't reach the kitchen server. Check the Wi-Fi or signal and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "kitchen/login") throw new SignedOut(data.error || "Please sign in again.");
  // No answer from the kitchen server (the website couldn't reach it for a moment, as while an
  // update goes live, or Cloudflare gave up waiting): a blip, not the server saying no
  if (res.status >= 500 && (data.unreachable || !data.error)) throw new Offline("The kitchen server didn't answer just now. Try again in a moment.");
  if (!res.ok) throw new Refused(data.error || "Something went wrong. Try again.", res.status, data);
  return data as T;
}

/** unlock: the owner PIN on the kitchen tablet, for an hour */
export const login = (pin: string, name: string, unlock = false) =>
  call<Pass & { expires: number }>("POST", "kitchen/login", { pin, name, ...(unlock ? { unlock: true } : {}) });
export const fetchState = (token: string) => call<State>("GET", "kitchen/state", undefined, token);
export const act = (token: string, action: Record<string, unknown>) => call<State>("POST", "kitchen/action", action, token);
export const fetchHistory = (token: string, from: string, to: string, q: string) =>
  call<History>("GET", `kitchen/history?${new URLSearchParams({ from, to, q })}`, undefined, token);
/** refresh: the owners pressed Refresh, so the days shown are read from Clover again; day: one day of the week only (0 Sunday to 6) */
export const fetchSales = (token: string, from: string, to: string, refresh = false, day: number | null = null) =>
  call<Sales>("GET", `kitchen/sales?${new URLSearchParams({ from, to, ...(refresh ? { refresh: "1" } : {}), ...(day == null ? {} : { day: String(day) }) })}`, undefined, token);
/** A line of the activity log; kind: what it's about (lib/changes.js) */
export type Change = { id: number; at: string; who: string; action: string; kind: string };
/** The activity log, the latest first, a page at a time; next: what to ask for (before) to go further back, 0 at the end; people: everyone in it */
export type ChangeLog = { list: Change[]; next: number; people: string[] };
export const fetchLog = (token: string, { before = 0, kind = "", who = "", q = "" }: { before?: number; kind?: string; who?: string; q?: string }) =>
  call<ChangeLog>("GET", `kitchen/log?${new URLSearchParams({ before: String(before), kind, who, q })}`, undefined, token);
/** How each saved special sold the nights it ran, the last 26 weeks, not tonight (worker/src/dish.js); sample: made-up sales (the sandbox) */
export type SpecialsRecord = { sample: boolean; list: { id: string; nights: number; sold: number; last: { date: string; qty: number }; best: { date: string; qty: number } }[] };
export const fetchSpecials = (token: string) => call<SpecialsRecord>("GET", "kitchen/specials", undefined, token);
export const fetchDish = (token: string, name: string) => call<DishPage>("GET", `kitchen/dish?${new URLSearchParams({ name })}`, undefined, token);

/** One night, as insights: dollars; days without sales aren't in the list */
export type InsightDay = { date: string; store: number; online: number; catering: number; checks: number; tips: number; hours: Record<string, number> };
/** Every night's sales for 400 days (worker/src/insights.js); at: when this was read */
export type Insights = { today: string; at: string; clover: boolean; sample: boolean; error: string; days: InsightDay[] };
export const fetchInsights = (token: string) => call<Insights>("GET", "kitchen/insights", undefined, token);
export const fetchPromos = (token: string, q = "", status: CodeStatus = "all", from = "all") =>
  call<Promos>("GET", `kitchen/promos?${new URLSearchParams({ q, status, from })}`, undefined, token);
export const fetchCustomers = (token: string, q: string, filter: string) =>
  call<Customers>("GET", `kitchen/customers?${new URLSearchParams({ q, filter })}`, undefined, token);
export const fetchCustomer = (token: string, id: number) => call<CustomerDetail>("GET", `kitchen/customer?id=${id}`, undefined, token);
export const fetchReservations = (token: string, date: string) => call<ReservationsScreen>("GET", `kitchen/reservations?${new URLSearchParams({ date })}`, undefined, token);
/** A change in the Reservations tab. Past the limits it throws Refused with status 409 and data.over (OverInfo). */
export const reservationsAct = (token: string, action: Record<string, unknown>) => call<ReservationsScreen>("POST", "kitchen/reservations", action, token);

/* ---------- the dining room (worker/src/tables.js; the rules in lib/floor.js) ---------- */
export type FloorShape = "booth" | "horseshoe" | "table";
export type FloorTable = { id: string; shape: FloorShape; x: number; y: number; turn: number; seats: number };
/** One line of a check: ids are its plates in Clover, left the ones not printed for the kitchen yet */
/** kind "food": the kitchen makes it. From the order pad too: "server" (on the check, never printed) and "part" (an extra, in its dish's own line); cook: what the kitchen reads */
export type CheckLine = { name: string; note: string; kind: "food" | "drink" | "addon" | "server" | "part"; ids: string[]; printed: number; left: string[]; cook?: string };
/** An open Clover check. tables: ["4"], ["8", "9"], ["togo"], or [] when its name didn't say; register: rung up there, which prints its own; pad: taken on the order pad; next: drinks or appetizers, and no entrées yet; total: owners only */
export type Check = { id: string; pad: boolean; title: string; note: string; at: string; paid: boolean; paidAt: string | null; register: boolean; next?: boolean; tables: string[]; lines: CheckLine[]; allergy: string; total?: number };
/** printed: "sent" to the printer, "printed", "stuck" (it hasn't come out) or "practice" */
export type Ticket = {
  id: number; order: string; at: string; who: string; tables: string[]; name: string; items: { name: string; qty: number; note: string }[]; allergy: string; note: string;
  added: boolean; printed: string;
};
export type Seat = { spot: string; tables: string[]; kind: "seated" | "held"; at: string; name: string; party: number; time: string; reservation: number | null; label: string };
export type FloorBooking = { id: number; name: string; party: number; time: string; label: string; notes: string; spot: string };
export type FloorSettings = { on: boolean; ready: boolean; practice: boolean; free: number; bare: boolean; way: "picked" | "whole"; makes: Record<"salads" | "soup" | "desserts", "kitchen" | "server">; flex: string };
export type FloorScreen = {
  on: boolean; settings: FloorSettings; floor: FloorTable[]; usual: boolean; now: string; at: string; error: string;
  joined: string[]; seats: Seat[]; bookings: FloorBooking[]; checks: Check[]; tickets: Ticket[];
  /** Tables that paid (at), until somebody says they're free, or they are by themselves (free) */ paid: { spot: string; tables: string[]; at: string; free: string }[];
  /** Changes when the pad's menu does */ menu: string; /** What's sold out tonight and only in Clover, by name (the rest is in State) */ soldOut?: string[];
  devices?: { id: string; checks: number; at: string; title: string; dish: string }[]; done?: string; warn?: string;
};
/** A dish on the order pad (worker/src/pad.js) */
export type PadItem = {
  id: string; name: string; desc: string; price: number; soldOut: boolean; section: string; maker: "kitchen" | "server"; special?: boolean; soup?: string;
  sizes?: { label: string; price: number }[]; asks: { ask: string; options: string[] }[]; sides?: string[]; sidePrices?: Record<string, number>; dressings?: string[]; dressingWith?: string;
  included?: string[]; addOns?: { id: string; name: string; price: number }[]; glutenFree?: number;
};
export type PadLine = { k: string; id: string; name: string; qty: number; size: string; side: string; dressing: string; addOns: string[]; gf: boolean; picks: string[]; note: string };
/** only: what's in Clover and not on the website, with its stock (the Menu tab marks it sold out) */
/** notes: the ones a tap away */
export type PadMenu = { notes?: string[]; sections: { id: string; title: string; items: PadItem[] }[]; only: { id: string; name: string; price: number; stock: Stock }[] };
export const fetchFloor = (token: string) => call<FloorScreen>("GET", "kitchen/tables", undefined, token);
export const fetchPad = (token: string) => call<PadMenu>("GET", "kitchen/tables/menu", undefined, token);
export const floorAct = (token: string, action: Record<string, unknown>) => call<FloorScreen>("POST", "kitchen/tables", action, token);

/* ---------- the website menu and Clover's prices (worker/src/menu.js) ---------- */
export type CloverItem = { ref: string; kind: "item" | "modifier"; name: string; altName: string; price: number; priceType: string; hidden: boolean; category: string; group: string; gone: boolean };
export type MenuSlot = { slot: string; kind: "dish" | "size" | "addOn" | "upgrade"; dish: string; label: string; names: string[]; link: { ref: string; auto: boolean } | null };
export type MenuDishEdit = { name?: string; desc?: string; section?: string; veg?: boolean; favorite?: boolean; hidden?: boolean; offMenu?: boolean; offPickup?: boolean; limited?: boolean; gf?: boolean; deleted?: boolean };
/** gf: can be made gluten-free; deleted (edit.deleted): off the menu for good, until put back */
export type MenuDish = { id: string; section: string; name: string; desc: string; veg: boolean; favorite: boolean; alcohol: boolean; limited: boolean; gf: boolean; edit: MenuDishEdit | null };
export type AddedDish = { ref: string; id: string; section: string; name: string; desc: string; veg?: boolean; favorite?: boolean; hidden?: boolean; offMenu?: boolean; offPickup?: boolean; limited?: boolean; gf?: boolean; deleted?: boolean };
/**
 * An add-on and the dishes it goes with: one in menu-data.js (builtIn: priced by
 * its link, slot "addon:<id>") or one made from a Clover item (priced by it, ref)
 */
export type MenuAddOn = { id: string; name: string; dishes: string[]; builtIn: boolean; slot?: string; ref?: string };
/** One thing on a list to pick from: off, not offered now */
export type Offered = { name: string; off?: boolean };
/** The salad dressings (free, so not in Clover): each offered or not (off), the dishes that come with a choice of one, and the side that does ("House salad") */
export type MenuDressings = { list: Offered[]; dishes: string[]; side: string };
/** A side to trade up to (the Caesar in place of the house salad): priced by its link (slot), offered unless off */
export type MenuUpgrade = { id: string; name: string; instead: string; slot: string; off: boolean };
export type MenuScreen = {
  ready: boolean;
  sync: { ok: boolean; error: string; at?: string; tried?: string; items?: number; modifiers?: number } | null;
  sections: { id: string; title: string }[];
  dishes: MenuDish[];
  slots: MenuSlot[];
  added: AddedDish[];
  addOns: MenuAddOn[];
  dressings: MenuDressings;
  /** What servers pick from on the order pad (lib/pad.js CHOICES), and the notes a tap away */
  pad: { notes: Offered[]; choices: Record<string, Offered[]> };
  upgrades: MenuUpgrade[];
  ignored: string[];
  /** The gluten-free option: its name and the slot its Clover price is linked to (null: none) */
  glutenFree: { name: string; slot: string } | null;
  /** The limited menu: on (the pickup page has only the dishes on it) since when and who switched it, or planned (from: its first day); until: its last day ("": until they switch back) */
  limitedMenu: { on: boolean; at: string; who: string; from: string; until: string };
  clover: CloverItem[];
  done?: string;
};
export const fetchMenu = (token: string) => call<MenuScreen>("GET", "kitchen/menu", undefined, token);
export const menuAct = (token: string, action: Record<string, unknown>) => call<MenuScreen>("POST", "kitchen/menu", action, token);

/** Are the Clover keys saved in Cloudflare, and do they work? (Opens a $1 payment page nobody pays.) */
export type CloverCheck = {
  mode: "test" | "live"; merchantId: boolean; ecommKey: boolean; apiToken: boolean; webhookSecret: boolean;
  merchant: string; tax: string; payments: string; problems: string[];
  /** What Clover's last payment notice did: status 200 and result "OK" made an order; 401 had the wrong signature */
  notice: { at: string; status: number; result: string; paid: boolean } | null;
};
export const checkClover = (token: string) => call<CloverCheck>("GET", "kitchen/clover", undefined, token);

/** A DoorDash or Uber delivery quote (worker/src/doordash.js, uber.js): fee in dollars, times as ISO, or null if left out */
export type DeliveryQuote = { ok: true; id: string; fee: number | null; currency: string; pickupAt: string | null; dropoffAt: string | null };
export const courierQuote = (token: string, by: "DoorDash" | "Uber", q: { address: string; phone: string; orderValue: number }) =>
  call<DeliveryQuote>("POST", by === "Uber" ? "kitchen/uber/quote" : "kitchen/doordash/quote", q, token);

/* ---------- the timesheet (worker/src/timesheet.js; the rules in lib/timesheet.js) ---------- */
/** What clocking in or out did: "Clocked in, 4:02 PM" / "Clocked out, 4:02 PM – 9:15 PM" */
export type Punch = { kind: "in" | "out"; name: string; label: string; from?: string; minutes?: number; note: string };
/** The Timesheet tab: who's on the clock now, and whether there are employees at all */
export type ClockScreen = { now: string; today: string; employees: number; onClock: { name: string; since: string; minutes: number }[]; done?: Punch };
/** state: "" clocked out (counted), "now" on the clock, "missing" a forgotten clock-out (not counted) */
export type ShiftView = {
  id: number; employeeId: number; date: string; in: string; inLabel: string; out: string; outLabel: string; nextDay: boolean;
  minutes: number; soFar: number; state: "" | "now" | "missing"; source: "clock" | "added"; edited: { by: string; at: string } | null;
};
export type ReportDay = { date: string; label: string; minutes: number; running: number; long: boolean; shifts: ShiftView[] };
/** rate: the hourly rate in this pay period, in cents; pay: the counted hours × it (both null without a rate) */
export type ReportPerson = { id: number; name: string; active: boolean; minutes: number; rate: number | null; pay: number | null; days: ReportDay[] };
/** pay: everyone with a rate, in cents; noRate: how many worked with no rate (left out of pay) */
export type PeriodReport = {
  minutes: number; shifts: number; pay: number; noRate: number;
  missing: { id: number; employeeId: number; name: string; date: string; inLabel: string }[]; people: ReportPerson[];
};
/** rate: this pay period's hourly rate in cents (null: none); rateEarlier: set in an earlier pay period */
export type Employee = { id: number; name: string; pin: string; active: boolean; rate: number | null; rateEarlier: boolean; onClock: { since: string; minutes: number } | null };
export type PayPeriod = { start: string; end: string; label: string; long: string; prev: string; next: string; current: boolean; over: boolean; future: boolean };
/** The owners' Employees tab: employees and PINs, a pay period's hours, the accountant */
export type EmployeesScreen = {
  today: string; now: string; period: PayPeriod; employees: Employee[]; report: PeriodReport;
  forgotten: { id: number; employeeId: number; name: string; date: string; inLabel: string; period: string }[];
  accountant: string; emailReady: boolean;
  sent: { at: string; to: string; by: string; changedSince: boolean } | null;
  done?: string;
};
/** My hours: an employee's own shifts, this pay period (current) and the one before; missing: forgotten clock-outs */
export type MyHours = {
  name: string;
  periods: { start: string; end: string; label: string; long: string; current: boolean; minutes: number; missing: number; days: ReportDay[] }[];
};
export const fetchClock = (token: string) => call<ClockScreen>("GET", "kitchen/timesheet", undefined, token);
/** An employee's own hours with their PIN (a wrong one throws Refused with the server's words) */
export const fetchMyHours = (token: string, pin: string) => call<MyHours>("POST", "kitchen/timesheet/hours", { pin }, token);
/** Clock in or out with an employee's PIN (a wrong one throws Refused with the server's words) */
export const clockPunch = (token: string, kind: "in" | "out", pin: string) => call<ClockScreen>("POST", "kitchen/timesheet", { kind, pin }, token);
export const fetchEmployees = (token: string, period: string) => call<EmployeesScreen>("GET", `kitchen/employees?${new URLSearchParams({ period })}`, undefined, token);
export const employeesAct = (token: string, action: Record<string, unknown>) => call<EmployeesScreen>("POST", "kitchen/employees", action, token);

// Notifications on this phone
export const pushKey = (token: string) => call<{ key: string }>("GET", "kitchen/push/key", undefined, token);
export const pushSubscribe = (token: string, subscription: PushSubscriptionJSON) => call<{ ok: true }>("POST", "kitchen/push/subscribe", { subscription }, token);
export const pushUnsubscribe = (token: string, endpoint: string) => call<{ ok: true }>("POST", "kitchen/push/unsubscribe", { endpoint }, token);
export const pushTest = (token: string, endpoint: string) => call<{ ok: true }>("POST", "kitchen/push/test", { endpoint }, token);

/* ---------- gift cards (worker/src/giftcards.js) ---------- */

/** One change to a card's balance: amount in dollars, minus for what was spent */
export type GiftUse = {
  id: number; at: string; date?: string; kind: string; label: string; amount: number; tip: number; who: string; note: string;
  order_id: number | null; undone: boolean; canUndo: boolean; code?: string; end?: string;
};
/** A card as the Gift cards tab shows it. Who bought it and the emails are the owners' only. */
export type GiftCard = {
  code: string; amount: number; balance: number; status: "active" | "void"; source: "online" | "counter" | "comp" | "bonus"; test: boolean; created_at: string; cashOut?: boolean;
  buyer_name?: string; buyer_email?: string; buyer_phone?: string; to_name?: string; to_email?: string; message?: string;
  send_on?: string; sent_at?: string | null; send_error?: string | null; created_by?: string; note?: string; payment_id?: string | null;
  good?: string; closed?: string; // a bonus card with dates: when it works, and why it can't be used today ("" if it can)
  from?: string; through?: string; // owners: those dates themselves
  last_used?: string; // in the owners' list: when it was last spent from
  refundable?: boolean; refunded?: number; // owners: can go back to the buyer's card; what was
  uses?: GiftUse[];
};
export type GiftScreen = {
  tender?: string; // what staff tap on Clover to close a check paid with a card ("External Gift Card")
  today: string; day: string; // the day shown (today, or an earlier one for the owners)
  totals: { sold: number; soldCounter: number; dineIn: number; dineInTips: number; online: number; comps: number; cashOut: number };
  tonight: GiftUse[];
  amounts: number[]; min: number; max: number; cashOutUnder: number;
  outstanding?: { cards: number; balance: number }; // owners
  cards?: GiftCard[]; q?: string; // owners: the group's cards, or the ones found
  latest?: GiftCard[]; // owners: the last few made
  groups?: Record<GiftGroup, { cards: number; balance: number }>; show?: GiftGroup; // owners: how many cards each group has, and the one listed
  months?: { month: string; sold: number; used: number }[]; // owners: the last 12 months, this one last
  activity?: GiftUse[]; activityMore?: boolean; activityKind?: GiftActivityKind; activityLimit?: number; // owners: every card's history
  needsVoid?: { id: number; number: string; name: string; amount: number; end: string; cloverOrder: string | null; at: string }[]; // owners: cancelled orders' Gift card payments to void on Clover
  done?: string; card?: GiftCard; bonusCard?: { code: string; amount: number; from: string; through: string }; // after an action
  bonus?: GiftBonus | null; // the bonus offer, while it's on
  bonusSetting?: GiftBonus | null; // owners: the offer as set
  bonusResults?: { since: string; cards: number; given: number; used: number; sold: number; soldAmount: number } | null; // owners: since the offer began
  bonusEmails?: { sent: number; queued: number; last: string }; // owners: promo emails about the offer as set: gone out, still waiting
  bonusLink?: string; // owners: the gift card page's link for an offer that's only for the email list
};
/** The bonus offer: `bonus` dollars for every `spend`, through `until`; the bonus card works from..through ("" for any day) */
export type GiftBonus = { on: boolean; spend: number; bonus: number; until: string; from?: string; through?: string; audience?: "all" | "list"; run?: string };
export type GiftActivityKind = "all" | "sold" | "given" | "used" | "back" | "cashout" | "void";
/** The owners' cards: with money left, never used, with an email still to go out, or used up (voided and expired too) */
export type GiftGroup = "open" | "unused" | "mail" | "spent";
/** What the Gift cards tab is showing: the day, the group of cards, the activity filter and how much of it */
export type GiftView = { date?: string; show?: GiftGroup; kind?: GiftActivityKind; limit?: number };
export const fetchGiftCards = (token: string, q = "", view: GiftView = {}) =>
  call<GiftScreen>("GET", `kitchen/giftcards?${new URLSearchParams({ q, date: view.date || "", show: view.show || "", kind: view.kind || "", limit: String(view.limit || "") })}`, undefined, token);
export const giftAct = (token: string, action: Record<string, unknown>, view: GiftView = {}) => call<GiftScreen>("POST", "kitchen/giftcards", { ...action, view }, token);
