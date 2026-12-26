/*
 * Which specials run on which night, and how a night's board reads: for the Specials screen (SpecialsTab)
 * and the Print screen (paper/PrintStudio).
 */
import type { Special as Tonight } from "@/lib/live";
import { D } from "@/lib/data";
import { addDays, hoursOn } from "@/lib/pickup.js";
import type { State } from "./api";
import { extraText, type OnBoard } from "./SpecialsBoard";
import { longDate } from "./ui";

/** How far ahead a special can be set, in days (as worker/src/specials.js MAX_RUN_DAYS) */
export const MAX_RUN_DAYS = 60;
/** The nights to choose from: the next ones we're open, and any with a special planned */
const NIGHTS = 6;
export const weekday = (ymd: string, how: "long" | "short" = "long") => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: how, timeZone: "UTC" });

/** A special on some night: running since tonight or before (live: as the website has it), or planned */
export type Entry = { saved: string; name: string; desc: string; price: number | null; sides: boolean; addOns: string[]; from: string; until: string; live?: Tonight };

/** addOns: each add-on's name, for "add chicken or shrimp" */
export function specialsOf(state: State, addOns: { id: string; name: string }[]) {
  const today = state.today, list = state.specials ?? [];
  const entries: Entry[] = [
    ...(state.live.specials ?? []).map((sp) => ({ saved: sp.saved || "", name: sp.name, desc: sp.desc, price: sp.price, sides: sp.sides, addOns: sp.addOns, from: today, until: sp.until ?? today, live: sp })),
    ...(state.planned ?? []).map((p) => {
      const x = list.find((y) => y.id === p.saved);
      return { saved: p.saved, name: x?.name ?? p.name, desc: x?.desc ?? "", price: x?.cost ?? null, sides: !!x?.sides, addOns: x?.addOns ?? [], from: p.from, until: p.until };
    }),
  ];
  const on = (d: string) => entries.filter((e) => e.from <= d && e.until >= d);
  const nights = [today];
  for (let i = 1; nights.length < NIGHTS && i < MAX_RUN_DAYS; i++) { const d = addDays(today, i); if (hoursOn(d, D.info.schedule, state.live)) nights.push(d); }
  for (const e of entries) if (!e.live && !nights.includes(e.from)) nights.push(e.from);
  nights.sort();
  const addOnNames = (ids: string[]) => addOns.filter((a) => ids.includes(a.id)).map((a) => a.name);
  const soldOut = (e: Entry) => !!e.live && !!state.menu.find((s) => s.id === "special")?.items.find((it) => it.id === e.live!.id)?.soldOut;
  const onBoardAt = (d: string): OnBoard[] => on(d).map((e) => ({ key: e.saved || e.name, name: e.name, desc: e.desc, price: e.price, extra: extraText(e.sides, addOnNames(e.addOns)), soldOut: d === today && soldOut(e) }));
  const boardFor = (d: string, items = onBoardAt(d)) => ({
    title: `${d === today ? "Tonight" : weekday(d)}'s special${items.length > 1 ? "s" : ""}`,
    when: longDate(d), items, soup: d === today ? state.soups?.tonight || "" : "",
  });
  return { entries, on, nights, addOnNames, soldOut, onBoardAt, boardFor };
}
