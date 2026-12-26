/*
 * What goes on the paper, filled in from the menu, the specials and the hours as they are right now: a
 * menu's sections (MenuPages), what's on each card (CardPages), and signs they can start from.
 */
import { D, type MenuSection } from "@/lib/data";
import type { Closure, Live } from "@/lib/live";
import { limitedPage, menuPage, withMenu } from "@/lib/menu-live.js";
import { addDays, hoursOn, timeLabel, toMinutes } from "@/lib/pickup.js";
import type { Setup } from "@/lib/print-paper.js";
import type { State } from "../api";
import type { OnBoard } from "../SpecialsBoard";
import { specialsOf } from "../specials-model";
import { longDate } from "../ui";
import { priceText } from "../print";
import type { Face } from "./CardPages";
import { printable, type Fonts } from "./fonts";
import type { Block } from "./MenuPages";
import { noPrices, priceOf } from "./parts";

/** A dot between two things stays at the end of a line, never at the start of the next */
const dotted = (x: string) => x.replace(/ · /g, "\u00a0· ");

/** In a setup's skip list: a whole section, and a dish */
export const sectionKey = (id: string) => "s:" + id;
const dishKey = (it: { id?: string; name: string }) => it.id ?? it.name;

/** The sections this kind of print can have, everything in them included */
export function sectionsFor(kind: string, live: Live): MenuSection[] {
  const all = (kind === "limited" ? limitedPage(D, live) : menuPage(D, live)) as MenuSection[];
  return kind === "drinks" ? all.filter((s) => s.id === "drinks") : all;
}
const titleOf = (s: MenuSection) => (s.id === "drinks" && s.title === "Drinks" ? "Wine & Drinks" : s.title);

/** The specials that can be printed for a night: what's sold out is left off */
export const specialsFor = (state: State) => specialsOf(state, state.live.menu?.addOns ?? []);

export function menuBlocks(s: Setup, state: State, fonts: Fonts): { blocks: Block[]; gfPrice: number | null; noPrice: string[]; count: number } {
  const say = (x: string) => dotted(printable(x, fonts));
  const blocks: Block[] = sectionsFor(s.kind, state.live)
    .filter((sec) => !s.skip.includes(sectionKey(sec.id)))
    .map((sec) => ({ id: sec.id, title: say(titleOf(sec)), sub: say(sec.subtitle || ""), drinks: sec.id === "drinks", items: sec.items.filter((it) => !s.skip.includes(dishKey(it))).map((it) => ({ ...it, name: say(it.name), desc: say(it.desc || "") })) }))
    .filter((b) => b.items.length);
  const noPrice = blocks.flatMap((b) => b.items).filter((it) => !priceOf(it)).map((it) => it.name);
  if (s.specials && s.kind !== "drinks") {
    const { boardFor } = specialsFor(state), b = boardFor(state.today), items = b.items.filter((x) => !x.soldOut);
    const same = items.length > 1 && items.every((x) => x.extra === items[0].extra) ? items[0].extra : "";
    if (items.length) blocks.unshift({ id: "specials", title: `Tonight's Special${items.length > 1 ? "s" : ""}`, sub: say([same, b.soup && `Soup of the day: ${b.soup}`].filter(Boolean).join(" · ")), items: items.map((x) => ({ id: "special-" + x.key, name: say(x.name), desc: say([x.desc, same ? "" : x.extra && x.extra + "."].filter(Boolean).join(" ")), price: x.price })) });
  }
  const gf = (withMenu(D, state.live.menu || null, "menu") as { glutenFree: { price: number | null } | null }).glutenFree;
  return { blocks, gfPrice: gf?.price ?? null, noPrice, count: blocks.reduce((n, b) => n + b.items.length, 0) };
}

export function cardFaces(s: Setup, state: State, night: string, fonts: Fonts): Face[] {
  const say = (x: string) => dotted(printable(x, fonts)), title = say(s.title), blank = { when: "", items: [], same: "", soup: "", message: "" };
  if (s.kind === "sign") return title || s.message.trim() ? [{ ...blank, title, message: say(s.message) }] : [];
  const face = (items: OnBoard[], usual: string, when: string, soup: string): Face => {
    const extras = items.map((x) => (s.extras ? say(x.extra) : ""));
    const same = items.length > 1 && extras[0] && extras.every((x) => x === extras[0]) ? extras[0] : "";
    return { title: title || usual, when: s.date ? when : "", same, soup: s.soup ? say(soup) : "", message: "", items: items.map((x, i) => ({ key: x.key, name: say(x.name), desc: s.desc ? say(x.desc) : "", price: s.prices && x.price != null ? priceText(x.price) : "", extra: extras[i] })) };
  };
  if (s.kind === "specials") {
    const { boardFor } = specialsFor(state), b = boardFor(night), items = b.items.filter((x) => !x.soldOut && !s.skip.includes(x.key));
    if (!items.length) return [];
    return s.each ? items.map((x) => face([x], boardFor(night, [x]).title, b.when, "")) : [face(items, boardFor(night, items).title, b.when, b.soup)];
  }
  const sec = sectionsFor("table", state.live).find((x) => x.id === s.section);
  const dishes = (sec?.items ?? []).filter((it) => !s.skip.includes(dishKey(it))).map((it) => ({ key: dishKey(it), name: say(it.name), desc: s.desc ? say(s.prices ? it.desc : noPrices(it.desc || "")) : "", price: s.prices ? priceOf(it) : "", extra: "" }));
  if (!sec || !dishes.length) return [];
  const usual = say(titleOf(sec)), one = (items: Face["items"]): Face => ({ ...blank, title: title || usual, items });
  return s.each ? dishes.map((x) => one([x])) : [one(dishes)];
}

/** What a card can leave off, by name: the specials that night, or the dishes of the section */
export function cardChoices(s: Setup, state: State, night: string): { key: string; name: string }[] {
  if (s.kind === "specials") return specialsFor(state).onBoardAt(night).filter((x) => !x.soldOut).map((x) => ({ key: x.key, name: x.name }));
  return s.kind === "table" ? (sectionsFor("table", state.live).find((x) => x.id === s.section)?.items ?? []).map((it) => ({ key: dishKey(it), name: it.name })) : [];
}

const clock = (hhmm: string) => timeLabel(toMinutes(hhmm)).replace(":00", "");
/** Signs to start from, with the days and times filled in */
export function signIdeas(state: State): { label: string; title: string; message: string }[] {
  const { info } = D, open = (d: string) => hoursOn(d, info.schedule, state.live) as { open: string; close: string } | null;
  const ideas = [{ label: "Our hours", title: "Our Hours", message: info.hours.map((h) => `${h.days}\n${h.time}`).join("\n\n") }];
  for (const c of (state.live.closures ?? []).slice(0, 3) as Closure[]) {
    const last = c.end || c.start;
    let back = addDays(last, 1);
    for (let i = 0; i < 30 && !open(back); i++) back = addDays(back, 1);
    const days = last > c.start ? `${longDate(c.start)}\nthrough ${longDate(last)}` : longDate(c.start), h = open(back);
    ideas.push(c.type === "hours"
      ? { label: `Special hours, ${longDate(c.start).split(", ")[1]}`, title: "Special Hours", message: `${days}\n${clock(c.open || "")} to ${clock(c.close || "")}` }
      : { label: `Closed ${longDate(c.start).split(", ")[1]}`, title: "We're Closed", message: `${days}${h ? `\n\nSee you ${longDate(back)} at ${clock(h.open)}.` : ""}` });
  }
  return [...ideas,
    { label: "Wait to be seated", title: "Welcome!", message: "Please wait to be seated.\nWe'll be right with you." },
    { label: "Private party", title: "Private Party Tonight", message: "We're hosting a private event.\nThank you for understanding." },
    { label: "Catering", title: "Let Us Cater", message: `Office lunches, birthdays, weddings.\nAsk us, or call ${info.phone}.` },
  ];
}
