/*
 * The Perfetto Kitchen app talks to the backend's /kitchen/... routes
 * (worker/src/kitchen.js). The phone keeps its signed pass in localStorage.
 */
import { backendUrl } from "@/lib/endpoint";
import type { Live } from "@/lib/live";

const PASS_KEY = "perfetto-kitchen-pass";

export type Line = {
  id: string; name: string; qty: number; price: number; amount: number;
  side?: string; addOns?: { id: string; name: string; price: number }[]; // entrées and pasta (orders from before Dec 2026 have neither)
};
export type Order = {
  id: number; number: string; created_at: string; pickup_date: string; pickup_time: string;
  name: string; phone: string; email: string; items: Line[]; notes: string;
  subtotal: number; tax: number; tip: number; total: number;
  status: "new" | "ready" | "picked_up" | "cancelled"; test: boolean; asap: boolean; ticket: string[];
  emailed: boolean | null; confirmation_sent: boolean | null; // null: from before these were noted
};
export type Request = {
  id: number; created_at: string; kind: "catering" | "event"; event_date: string;
  name: string; phone: string; email: string; guests: number; title: string; notes: string;
  details: { rows?: [string, string][]; lines?: { label: string; amount?: number; sub?: boolean }[]; chafers?: boolean };
  total: number | null; quote: string | null;
  status: "new" | "confirmed" | "invoiced" | "paid" | "declined"; status_at: string | null;
  emailed: boolean; confirmation_sent: boolean;
};
export type Totals = { orders: number; subtotal: number; tax: number; tip: number; total: number };
export type History = {
  from: string; to: string; q: string; orders: Order[]; more: boolean;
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
  today: string;
  live: Live;
  menu: { id: string; title: string; items: Dish[] }[];
  slots: Slots;
  orders: Order[];
  requests: Request[];
  log: { at: string; who: string; action: string }[];
  schedule: { days: number[]; open: string; close: string };
  pickup: { leadMinutes: number };
};

export class SignedOut extends Error {}
export class Offline extends Error {}

export function getPass(): { token: string; name: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(PASS_KEY) || "null");
    return v && typeof v.token === "string" ? v : null;
  } catch { return null; }
}
export function setPass(p: { token: string; name: string } | null) {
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

export const login = (pin: string, name: string) => call<{ token: string; name: string }>("POST", "kitchen/login", { pin, name });
export const fetchState = (token: string) => call<State>("GET", "kitchen/state", undefined, token);
export const act = (token: string, action: Record<string, unknown>) => call<State>("POST", "kitchen/action", action, token);
export const fetchHistory = (token: string, from: string, to: string, q: string) =>
  call<History>("GET", `kitchen/history?${new URLSearchParams({ from, to, q })}`, undefined, token);

// Notifications on this phone
export const pushKey = (token: string) => call<{ key: string }>("GET", "kitchen/push/key", undefined, token);
export const pushSubscribe = (token: string, subscription: PushSubscriptionJSON) => call<{ ok: true }>("POST", "kitchen/push/subscribe", { subscription }, token);
export const pushUnsubscribe = (token: string, endpoint: string) => call<{ ok: true }>("POST", "kitchen/push/unsubscribe", { endpoint }, token);
export const pushTest = (token: string, endpoint: string) => call<{ ok: true }>("POST", "kitchen/push/test", { endpoint }, token);
