/*
 * The dining room, alive (Scene.tsx, stage.ts): every table where it really stands, drawn on a canvas, with a
 * button over each one that has its number and how it's doing in words. The canvas acts out what
 * changes; the buttons are what's tapped, and what a screen reader hears.
 */
import { useMemo } from "react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { furniture, LIFT, roomView, spotsOf, spotState, spotWords, STATES, tableName, tablesFrom } from "@/lib/floor.js";
import type { FloorScreen, Seat, Ticket } from "../api";
import { LOOK, type StateName } from "./look";
import Scene from "./Scene";
import { dishFor, type Stand } from "./stage";

export type Spot = { key: string; tables: string[]; seats: number; x: number; y: number };
export type Doing = { state: StateName; since: string | null; minutes: number };
/** A table as the screen talks about it: who's there, its checks, its tickets, how it's doing */
export type Full = Spot & { seat: Seat | null; checks: FloorScreen["checks"]; tickets: Ticket[]; doing: Doing };

/** Every table with what's on it, from what the order system sent */
export function tablesOf(s: FloorScreen, now: number): Full[] {
  return (spotsOf(s.floor, s.joined.map(tablesFrom)) as Spot[]).map((spot) => {
    const mine = (t: string[]) => t.some((id) => spot.tables.includes(id));
    const seat = s.seats.find((x) => mine(x.tables)) ?? null, checks = s.checks.filter((c) => mine(c.tables)), tickets = s.tickets.filter((t) => mine(t.tables));
    return { ...spot, seat, checks, tickets, doing: spotState({ seat, checks, tickets }, now, s.settings.wait) as Doing };
  });
}

export default function Room({ s, tables, tall, selected, onPick, can, wait, className }: {
  s: FloorScreen; tables: Full[]; tall: boolean; selected: string; onPick: (key: string) => void;
  /** While something is being put on a table: which ones it can go on (null: all of them, as usual) */
  can: ((t: Full) => boolean) | null; wait: number; className?: string;
}) {
  const still = !!useReducedMotion(), view = useMemo(() => roomView(tall), [tall]);
  const by = new Map(tables.map((t) => [t.key, t]));
  // Nobody tapped "Seat" but there's an order: one guest a plate, as far as the seats go, just for the picture
  const here = (key: string): { n: number; who: string } => {
    const t = by.get(key)!, open = t.checks.filter((c) => !c.paid);
    if (t.seat?.kind === "seated") return { n: Math.min(t.seat.party, 12), who: t.seat.at };
    const plates = open.flatMap((c) => c.lines).filter((l) => l.kind === "food").reduce((n, l) => n + l.ids.length, 0);
    return open.length ? { n: Math.max(1, Math.min(plates, t.seats)), who: open[0].id } : { n: 0, who: "" };
  };
  const party = (key: string) => here(key).n;
  const stands = (furniture(s.floor, tables, view, party) as Omit<Stand, "state" | "part" | "party" | "dishes">[]).map((f): Stand => {
    const t = by.get(f.key)!, items = t.tickets.filter((x) => x.status !== "new").flatMap((x) => x.items);
    return { ...f, state: t.doing.state, part: t.doing.minutes / wait, party: here(f.key).who, dishes: dishes(items) };
  });
  const plates = s.tickets.map((t) => ({ id: t.id, status: t.status, tables: t.tables, dishes: dishes(t.items) }));
  return (
    <Scene view={view} stands={stands} plates={plates} still={still} className={className}>
      {stands.map((f) => {
        const t = by.get(f.key)!, look = LOOK[t.doing.state], off = !!can && !can(t), I = look.Icon;
        const who = t.seat?.kind === "seated" ? `, ${t.seat.name ? `${t.seat.name}, ` : ""}${t.seat.party} ${t.seat.party === 1 ? "guest" : "guests"}` : "";
        const allergy = t.checks.some((c) => !c.paid && c.allergy) || t.tickets.some((x) => x.allergy && x.status !== "served");
        const paid = s.paid.some((p) => p.tables.some((id) => t.tables.includes(id))) && t.doing.state === "free";
        const words = spotWords(t.doing, t);
        // Said aloud: what's on the table's label first, word for word, then what it means
        const means = t.doing.state === "print" ? "order waiting to be printed" : t.doing.state === "held" ? "reserved" : t.doing.state === "late" ? "taking long" : STATES[t.doing.state].word.toLowerCase();
        const says = [paid ? "Paid" : words, allergy && "allergy", paid ? "free" : words.toLowerCase() !== means && means].filter(Boolean).join(", ");
        return (
          <button key={f.key} type="button" disabled={off} onClick={() => onPick(f.key)} aria-pressed={selected === f.key} data-state={t.doing.state}
            aria-label={`${tableName(t.tables)}: ${says}${who}`}
            className="group absolute grid -translate-1/2 cursor-pointer place-items-center rounded-[1.4rem] bg-transparent p-0 transition-[left,top,width,height,opacity] duration-700 ease-out focus-visible:outline-4 focus-visible:-outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-35 motion-reduce:transition-none"
            style={{ left: `${(f.x / view.w) * 100}%`, top: `${((f.y - LIFT) / view.h) * 100}%`, width: `${(f.w / view.w) * 100}%`, height: `${(f.h / view.h) * 100}%` }}>
            <span aria-hidden="true" className={cn("absolute inset-0 rounded-[1.4rem] border-3 border-transparent transition-colors group-hover:border-white/45", selected === f.key && "border-white bg-white/4 group-hover:border-white", can && !off && "k-throb border-gold bg-gold/15")} />
            <span className="relative flex flex-col items-center gap-[.5cqw] text-center" style={{ left: `${((f.top.x - f.x) / view.w) * 100}cqw`, top: `${((f.top.y - f.y) / view.w) * 100}cqw` }}>
              <span className="text-[clamp(1.25rem,4.3cqw,2.7rem)] leading-[.95] font-bold text-white tabular-nums [text-shadow:0_2px_6px_#000,0_0_14px_rgb(0_0_0/.8)]">{t.tables.join(" + ")}</span>{" "}
              <span key={t.doing.state} className="k-come inline-flex items-center gap-1 rounded-full px-[.6em] py-[.16em] text-[clamp(.74rem,2cqw,1.12rem)] leading-tight font-bold whitespace-nowrap shadow-[0_3px_10px_rgb(0_0_0/.55)]" style={paid ? { background: "#8ADBA5", color: "#0B2A16" } : { background: look.pill, color: look.ink }}>
                {I && <I size="1.1em" stroke={2.4} aria-hidden="true" className="tight-sm:hidden" />}{paid ? "Paid" : words}
              </span>
              {" "}
              {allergy && <span aria-hidden="true" className="absolute bottom-full mb-[.4cqw] rounded-full border-2 border-white bg-[#C2271A] px-[.55em] py-[.1em] text-[clamp(.72rem,1.7cqw,1rem)] leading-tight font-bold text-white">Allergy</span>}
            </span>
          </button>
        );
      })}
    </Scene>
  );
}

/** The dishes on a ticket, one for each plate, the same ones each time */
const dishes = (items: Ticket["items"]) => items.flatMap((i) => Array.from({ length: Math.min(i.qty, 6) }, () => dishFor(i.name))).slice(0, 12);
