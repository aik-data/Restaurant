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
};
export type Order = {
  id: number; number: string; created_at: string; pickup_date: string; pickup_time: string;
  name: string; phone: string; email?: string; items: Line[]; notes: string;
  subtotal?: number; tax?: number; tip?: number; total?: number;
  status: "new" | "ready" | "picked_up" | "cancelled"; test: boolean; asap: boolean; ticket: string[];
  emailed?: boolean | null; confirmation_sent?: boolean | null; // null: from before these were noted
};
/** An order with everything (the owners' History tab) */
export type FullOrder = Order & { email: string; subtotal: number; tax: number; tip: number; total: number; emailed: boolean | null; confirmation_sent: boolean | null; items: (Line & { price: number; amount: number })[] };
export type Request = {
  id: number; created_at: string; kind: "catering" | "event"; event_date: string;
  name: string; phone: string; email?: string; guests: number; title: string; notes: string;
  details: { rows?: [string, string][]; lines?: { label: string; amount?: number; sub?: boolean }[]; chafers?: boolean };
  total?: number | null; quote?: string | null;
  status: "new" | "confirmed" | "invoiced" | "paid" | "declined"; status_at?: string | null;
  emailed?: boolean; confirmation_sent?: boolean;
};
export type Totals = { orders: number; subtotal: number; tax: number; tip: number; total: number };
export type History = {
  from: string; to: string; q: string; orders: FullOrder[]; more: boolean;
  days: (Totals & { date: string })[];
  totals: Totals & { cancelled: number; test: number };
  dishes: { name: string; qty: number; amount: number }[];
};
export type Dish = { id: string; name: string; desc: string; price: number; veg: boolean; soldOut: boolean; special?: boolean };
export type Slots = {
  date: string; open: boolean; reason: string; message: string; busy: boolean; readyText: string;
  asap: { time: string; label: string } | null; slots: { time: string; label: string; full: boolean }[];
};
export type State = {
  who: string;
  role: Role;
  today: string;
  live: Live;
  menu: { id: string; title: string; items: Dish[] }[];
  slots: Slots;
  orders: Order[];
  requests: Request[];
  log: { at: string; who: string; action: string }[];
  schedule: { days: number[]; open: string; close: string };
  pickup: { leadMinutes: number };
  soldOutTonight: string[]; // dish ids the kitchen marked sold out for tonight (it can put these back)
  done?: string; // after a change: what was saved, in words
  ownerPin?: boolean; // owners only: is an owner PIN set, so the staff PIN opens only the kitchen view?
  staffPinChanged?: boolean;
};

export class SignedOut extends Error {}
export class Offline extends Error {}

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
  if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
  return data as T;
}

/** unlock: the owner PIN on the kitchen tablet, for an hour */
export const login = (pin: string, name: string, unlock = false) =>
  call<Pass & { expires: number }>("POST", "kitchen/login", { pin, name, ...(unlock ? { unlock: true } : {}) });
export const fetchState = (token: string) => call<State>("GET", "kitchen/state", undefined, token);
export const act = (token: string, action: Record<string, unknown>) => call<State>("POST", "kitchen/action", action, token);
export const fetchHistory = (token: string, from: string, to: string, q: string) =>
  call<History>("GET", `kitchen/history?${new URLSearchParams({ from, to, q })}`, undefined, token);

// Notifications on this phone
export const pushKey = (token: string) => call<{ key: string }>("GET", "kitchen/push/key", undefined, token);
export const pushSubscribe = (token: string, subscription: PushSubscriptionJSON) => call<{ ok: true }>("POST", "kitchen/push/subscribe", { subscription }, token);
export const pushUnsubscribe = (token: string, endpoint: string) => call<{ ok: true }>("POST", "kitchen/push/unsubscribe", { endpoint }, token);
export const pushTest = (token: string, endpoint: string) => call<{ ok: true }>("POST", "kitchen/push/test", { endpoint }, token);
