/*
 * What the Menu tab's pieces share (MenuManager.tsx, MenuEditors.tsx,
 * MenuClover.tsx): where a price stands with Clover, the rows of the list,
 * what's being edited, and the guesses for a Clover item that isn't on the
 * website yet.
 */
import type { AddedDish, CloverItem, MenuAddOn, MenuDish, MenuScreen, MenuSlot, Stock, StockDish } from "./api";

/**
 * Read once by the part that opens, then cleared. edit: a dish's id to open in the editor once Dishes shows (from its
 * own page, DishPage.tsx); print: what Print opens on (from Dishes, Specials and the limited menu)
 */
export const hand: { edit: string; print: { kind: string; card?: string; night?: string } | null } = { edit: "", print: null };

export type Say = (kind: "ok" | "err", text: string) => void;
/** Sends a menu change: "" when it worked, else what went wrong (quiet: no toast for that, the caller shows it) */
export type Act = (action: Record<string, unknown>, quiet?: boolean) => Promise<string>;

/* ---------- prices and Clover ---------- */

/** Where a price stands: from a Clover item with a price (ok), or why there's no price */
export type Status =
  | { kind: "none" }
  | { kind: "gone" | "noprice"; c: CloverItem }
  | { kind: "ok"; c: CloverItem; cp: number };

export const usable = (c?: CloverItem) => !!c && !c.gone && c.priceType === "FIXED" && c.price > 0;

/** A Clover item as a price: none (no item), gone, no set price, or its price */
export function cloverStatus(c?: CloverItem): Status {
  if (!c) return { kind: "none" };
  if (c.gone) return { kind: "gone", c };
  if (!usable(c)) return { kind: "noprice", c };
  return { kind: "ok", c, cp: c.price / 100 };
}
export const statusOf = (slot: MenuSlot, byRef: Map<string, CloverItem>) => cloverStatus(slot.link?.ref ? byRef.get(slot.link.ref) : undefined);
/** An add-on's price: by its link (menu-data.js's add-ons) or its own Clover item */
export const addOnStatus = (a: MenuAddOn, status: Map<string, Status>, byRef: Map<string, CloverItem>): Status =>
  a.builtIn ? status.get(a.slot!) ?? { kind: "none" } : cloverStatus(a.ref ? byRef.get(a.ref) : undefined);

/** What needs the owners' attention about prices, in a few words ("" for nothing) */
export function problemOf(sts: Status[]) {
  if (sts.some((s) => s.kind === "gone")) return "Not in Clover anymore";
  if (sts.some((s) => s.kind === "noprice")) return "No set price in Clover";
  if (sts.some((s) => s.kind === "none")) return "Not linked to Clover";
  return "";
}

export function ago(iso?: string) {
  if (!iso) return "";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} hour${h === 1 ? "" : "s"} ago` : new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/* ---------- a Clover item that isn't on the website yet ---------- */

/** An add-on in Clover: in an add-on category ("Add On", "Extras") or called "Add ..." */
export const looksLikeAddOn = (c: CloverItem) => /add.?ons?\b|extras?\b|toppings?\b/i.test(c.category) || /^add\s/i.test(c.name);

/** The website section a Clover item most likely belongs in, by its Clover category */
export function guessSection(c: CloverItem, sections: MenuScreen["sections"]) {
  const cat = c.category.toLowerCase();
  const rules: [RegExp, string][] = [[/app|starter/, "appetizers"], [/salad/, "salads"], [/entr|main|chicken|lamb|plate|special/, "entrees"], [/pasta|lasagna|ravioli/, "pasta"], [/dessert|sweet/, "desserts"], [/drink|bev|wine|beer|soda|coffee|tea/, "drinks"]];
  const hit = rules.find(([re, id]) => re.test(cat) && sections.some((s) => s.id === id));
  return hit ? hit[1] : sections[0]?.id ?? "";
}

/* ---------- the list ---------- */

export type Pages = { menu: boolean; pickup: boolean };
/** Which pages a dish is on, from its saved change */
export const pagesOf = (e: { hidden?: boolean; offMenu?: boolean; offPickup?: boolean }): Pages => ({ menu: !e.hidden && !e.offMenu, pickup: !e.hidden && !e.offPickup });

export type Row = {
  key: string; kind: "dish" | "added"; id: string; section: string;
  name: string; desc: string; veg: boolean; favorite: boolean; alcohol: boolean; pages: Pages;
  /** On the limited menu (the pickup page while the owners have it on, and the printed Limited Menu) */
  limited: boolean;
  /** Can be made gluten-free (marked GF; ordered that way online once the upcharge has a Clover price) */
  gf: boolean;
  price: string; problem: string; stock?: StockDish;
  dish?: MenuDish; added?: AddedDish;
};
export const isHidden = (r: Row) => !r.pages.menu && (r.alcohol || !r.pages.pickup);

export const STOCK: { value: Stock; label: string }[] = [
  { value: "in", label: "Available" },
  { value: "tonight", label: "Sold out tonight" },
  { value: "out", label: "Out of stock" },
];

/** The pseudo-sections the add-ons and the salad dressings are listed under */
export const ADD_ONS = "addons";
export const DRESSINGS = "dressings";

/**
 * What the editor is open on: a dish in menu-data.js, a dish added from Clover,
 * a Clover item going on the website (as a dish or an add-on), an add-on, a
 * side to trade up to (the Caesar salad upgrade), the salad dressings, the
 * gluten-free upcharge and its dishes, or one of the order pad's lists
 */
export type Editing =
  | { kind: "dish"; id: string }
  | { kind: "added"; ref: string }
  | { kind: "new"; ref: string; as: "dish" | "addon" }
  | { kind: "addon"; id: string }
  | { kind: "upgrade"; id: string }
  | { kind: "dressings" }
  | { kind: "glutenFree" }
  /** one of the order pad's lists: "notes", or one of lib/pad.js's CHOICES */
  | { kind: "pad"; id: string };
export const keyOf = (e: Editing) =>
  e.kind === "dressings" || e.kind === "glutenFree" ? e.kind : e.kind + ":" + (e.kind === "new" || e.kind === "added" ? e.ref : e.id) + (e.kind === "new" ? ":" + e.as : "");

