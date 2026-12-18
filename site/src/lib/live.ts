/*
 * What the kitchen app controls (sold out, pause, busy mode, tonight's
 * specials, holiday hours, the home page notice...), loaded from the backend's
 * /status once per page and shared by everything on it.
 */
import { backendUrl } from "./endpoint";

export type MenuOverlay = {
  v?: number;
  dishes?: Record<string, { price?: number; prices?: Record<string, number>; name?: string; desc?: string; section?: string; veg?: boolean; favorite?: boolean; hidden?: boolean; offMenu?: boolean; offPickup?: boolean; limited?: boolean }>;
  addOns?: { id: string; name: string; price: number; dishes: string[] }[];
  added?: { id: string; section: string; name: string; desc: string; price: number; veg?: boolean; favorite?: boolean; offMenu?: boolean; offPickup?: boolean; limited?: boolean }[];
  /** The salad dressings offered, and the dishes that come with a choice of one */
  dressings?: { names: string[]; dishes: string[] };
  /** The sides to trade up to that are offered, with their Clover prices */
  upgrades?: { id: string; price: number }[];
};
export type Closure = { id: string; start: string; end?: string; type: "closed" | "hours"; open?: string; close?: string; note?: string };
/**
 * One of tonight's specials. id: "special-..." (the pickup page's, and for sold out tonight); price: from its
 * Clover item, or the price typed in the kitchen app for an item priced at the register (null: none, so it can't
 * be ordered online); sides: comes with a house salad or soup; addOns: the add-ons it can have.
 * The kitchen app only: ref: its Clover item; typed: the price typed for it (null: Clover's); saved: which saved special it is;
 * until: its last day (YYYY-MM-DD; today: tonight only)
 */
export type Special = { id: string; name: string; desc: string; price: number | null; sides: boolean; addOns: string[]; ref?: string; typed?: number | null; saved?: string; until?: string };
export type Live = {
  date: string;
  soldOut: string[]; // sold out tonight: marked on the menu and pickup pages, back tomorrow morning
  outOfStock: string[]; // off the menu and pickup pages until the owners put them back
  paused: boolean;
  busyMinutes: number;
  /** Tonight's specials (several can run in one night) */
  specials: Special[];
  /** Tonight's soup, set in the kitchen app ("" for none): on the pickup page only */
  soup?: string;
  closures: Closure[];
  blackout: string[];
  notice: { text: string; href: string; until: string } | null;
  slotLimit: number;
  counts: Record<string, number>;
  pickupMode: "test" | "live";
  /** The sandbox takes pickup orders at any hour (PICKUP_ANY_TIME; never on the live site) */
  anyTime?: boolean;
  /** Delivery is offered on the pickup page (worker/src/deliveries.js) */
  delivery?: boolean;
  /** Who brings it: "DoorDash" or "Uber" */
  deliveryBy?: "DoorDash" | "Uber";
  /** Clover's prices and the owners' menu changes, laid over the menu by lib/menu-live.js (null: none yet) */
  menu?: MenuOverlay | null;
  /** The limited menu is on: the pickup page has only the dishes on it (the owners switch it in the kitchen app) */
  limited?: boolean;
  /** Online reservations are on (the owners turn them on in the kitchen app) */
  reservations?: boolean;
  /** The welcome code for joining the email list, for a first online order (null: the owners turned it off) */
  welcome?: Welcome | null;
};
export type Welcome = { amount: number; min: number; days: number };

const dollars = (n: number) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`);
/** "$5 off" */
export const welcomeLabel = (w: Welcome) => `${dollars(w.amount)} off`;
/** "$5 off your first pickup order of $30 or more" */
export const welcomeText = (w: Welcome) => `${welcomeLabel(w)} your first pickup order${w.min > 0 ? ` of ${dollars(w.min)} or more` : ""}`;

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
