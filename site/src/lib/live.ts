/*
 * What the kitchen app controls (sold out, pause, busy mode, tonight's
 * special, holiday hours, the home page notice...), loaded from the backend's
 * /status once per page and shared by everything on it.
 */
import { backendUrl } from "./endpoint";

export type MenuOverlay = {
  v?: number;
  dishes?: Record<string, { price?: number; prices?: Record<string, number>; name?: string; desc?: string; section?: string; veg?: boolean; favorite?: boolean; hidden?: boolean; offMenu?: boolean; offPickup?: boolean }>;
  addOns?: { id: string; name: string; price: number; dishes: string[] }[];
  added?: { id: string; section: string; name: string; desc: string; price: number; veg?: boolean; favorite?: boolean; offMenu?: boolean; offPickup?: boolean }[];
  /** The salad dressings offered, and the dishes that come with a choice of one */
  dressings?: { names: string[]; dishes: string[] };
  /** The sides to trade up to that are offered, with their Clover prices */
  upgrades?: { id: string; price: number }[];
};
export type Closure = { id: string; start: string; end?: string; type: "closed" | "hours"; open?: string; close?: string; note?: string };
export type Live = {
  date: string;
  soldOut: string[]; // sold out tonight: marked on the menu and pickup pages, back tomorrow morning
  outOfStock: string[]; // off the menu and pickup pages until the owners put them back
  paused: boolean;
  busyMinutes: number;
  /** price: from its Clover item (null: none, so it can't be ordered online); sides: comes with a house salad or soup;
   * addOns: the add-ons it can have; ref: its Clover item (the kitchen app only) */
  special: { name: string; desc: string; price: number | null; sides: boolean; addOns: string[]; ref?: string } | null;
  /** Tonight's soup, set in the kitchen app ("" for none): on the pickup page only */
  soup?: string;
  closures: Closure[];
  blackout: string[];
  notice: { text: string; href: string; until: string } | null;
  slotLimit: number;
  counts: Record<string, number>;
  pickupMode: "test" | "live";
  /** Clover's prices and the owners' menu changes, laid over the menu by lib/menu-live.js (null: none yet) */
  menu?: MenuOverlay | null;
  /** The thank-you offer after a first online order (null when the owners turned it off) */
  /** Online reservations are on (the owners turn them on in the kitchen app) */
  reservations?: boolean;
};

let pending: Promise<Live | null> | null = null;

/** Sent on window with the new settings each time they load */
export const LIVE_EVENT = "pf-live";

/** The live settings, or null when there's no backend or it can't be reached */
export function loadLive(fresh = false): Promise<Live | null> {
  const url = backendUrl("status");
  if (!url) return Promise.resolve(null);
  if (!pending || fresh) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    pending = fetch(url, { cache: "no-store", signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<Live>) : null))
      .then((l) => {
        // Anything on the page that shows live settings can catch up (site.ts listens)
        if (l) window.dispatchEvent(new CustomEvent<Live>(LIVE_EVENT, { detail: l }));
        return l;
      })
      .catch(() => null)
      .finally(() => clearTimeout(timer));
  }
  return pending;
}
