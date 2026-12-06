/**
 * Typed view of menu-data.js for the site's TypeScript code. The data file
 * stays plain JavaScript because the email Worker imports it too.
 */
import { PERFETTO } from "./menu-data.js";
import { withMenu } from "./menu-live.js";

export type MenuItem = {
  id?: string; // set once laid out by withMenu (lib/menu-live.js)
  name: string;
  desc: string;
  price: number | null; // from Clover once laid out by withMenu; null = no price (not linked to Clover, or before the live menu loads)
  sizes?: string[]; // wines: "Glass", "Bottle" (each its own Clover item)
  prices?: { label: string; price: number }[]; // wines: the sizes that have a Clover price
  favorite?: boolean;
  veg?: boolean; // vegetarian, marked with a leaf on the menu
  gf?: boolean; // can be made gluten-free (the owners choose in the kitchen app's Menu tab), marked GF
  alcohol?: boolean; // left off online pickup orders
  clover?: string[]; // its name in Clover, when that's spelled differently ("Grill Salmon"), so it links by itself
  limited?: boolean; // on the limited menu (the owners choose in the kitchen app's Menu tab)
};
export type MenuSection = { id: string; title: string; subtitle: string; items: MenuItem[] };
export type Choice = {
  id: string;
  label: string;
  plural: string;
  pick: number;
  hot?: boolean;
  options: string[];
  notSameAs?: string;
  title?: string; // upgrades only
  perPerson?: number; // upgrades only
};
export type Package = {
  id: string;
  name: string;
  tag: string;
  perPerson: number;
  min: number;
  featured?: boolean;
  boxed?: boolean;
  boxOptions?: string[];
  choices?: Choice[];
  upgrades?: Choice[];
  included: string[];
};
export type Tray = { id: string; name: string; half: number; full: number };
export type Extra = { id: string; name: string; unit: string; price: number; note?: string };
export type Photo = { src: string; alt?: string; pexels?: number };
export type Schedule = { days: number[]; open: string; close: string; timeZone: string; closed?: string[] };

export type SiteData = {
  info: {
    name: string;
    address: string;
    city: string;
    phone: string;
    phoneHref: string;
    orderOnline: string; // "" = no online ordering; pickup orders by phone
    orderEmail: string; // where order and event emails go
    cateringEndpoint: string;
    mapsQuery: string;
    hours: { days: string; time: string }[];
    schedule: Schedule;
    cateringHours: string;
    googleReviews: string;
  };
  notice: { text: string; href?: string; until?: string } | null;
  pickup: {
    leadMinutes: number; readyText: string; slotMinutes: number; hours: { start: string; until: string; days?: number[] }; taxRate: number; tipPercents: number[]; maxQty: number;
    servedWith: { sections: string[]; sides: string[]; upgrades?: { id?: string; name: string; instead: string; names?: string[] }[] }; // entrées and pasta come with one of the sides, or one to trade up to
    addOns: { id?: string; name: string; sections?: string[]; dishes?: string[] }[]; // until the owners choose in the kitchen app
    dressings: { names: string[]; side: string; dishes: string[] }; // salad dressings, until the owners change them in the kitchen app
  };
  menu: MenuSection[];
  media: {
    hero: (Photo & { alt: string })[];
    dishes: Record<string, Photo>;
    kitchen: Photo;
    catering: Photo;
    cateringTrays: Photo;
    events: Photo;
  };
  menuNote: string;
  reviews: { quote: string; source: string }[];
  packages: Package[];
  trays: { group: string; items: Tray[] }[];
  extras: Extra[];
  drinks: Extra[];
  services: { deliveryFee: number; chafingPerPan: number; deliveryArea: string };
  cateringTerms: { title: string; text: string; request?: string }[];
  payment: { title: string; steps: { title: string; text: string }[]; note: string };
};

/** The menu as built into the pages: menu-data.js, without prices (they all come from Clover).
 * The website lays the live menu (Clover's prices, the owners' changes) over it as it loads. */
export const D = withMenu(PERFETTO, null) as unknown as SiteData;

/**
 * Catering prices on the website (cateringPrices in menu-data.js): false = a simple request form,
 * no prices. A build can set PUBLIC_CATERING_PRICES=on or off instead (the tests build both).
 */
const pricesEnv = import.meta.env.PUBLIC_CATERING_PRICES as string | undefined;
export const CATERING_PRICES = pricesEnv === "on" ? true : pricesEnv === "off" ? false : (PERFETTO as { cateringPrices?: boolean }).cateringPrices !== false;
/** The catering button's words: an order while prices are on, a request while they're off */
export const CATERING_CTA = CATERING_PRICES ? "Order catering" : "Request catering";
