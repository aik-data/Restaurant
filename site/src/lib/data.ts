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
  price: number | null; // null = not confirmed yet, shown as "—"
  prices?: { label: string; price: number }[]; // wines: glass and bottle
  favorite?: boolean;
  veg?: boolean; // vegetarian, marked with a leaf on the menu
  soldOut?: boolean; // sold out tonight (set on the menu page from the live settings, lib/menu-live.js menuPage)
  alcohol?: boolean; // left off online pickup orders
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
  pickup: { leadMinutes: number; readyText: string; slotMinutes: number; lastPickup: number; taxRate: number; tipPercents: number[]; maxQty: number };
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
  cateringTerms: { title: string; text: string }[];
  payment: { title: string; steps: { title: string; text: string }[]; note: string };
};

/** The menu as built into the pages: menu-data.js with the wording that carries prices filled in.
 * The website lays the live menu (Clover's prices, the owners' changes) over it as it loads. */
export const D = withMenu(PERFETTO, null) as unknown as SiteData;
