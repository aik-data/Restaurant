/*
 * What's on the owners' Home, their way: which parts show, and which quick buttons. Kept on
 * this phone or computer only, so each owner can have their own. "What needs you" always stays.
 */
import { useCallback, useState } from "react";
import {
  IconArmchair, IconCalendarEvent, IconCalendarOff, IconCalendarPlus, IconChalkboard, IconChartTreemap, IconCheck, IconConfetti, IconDeviceTablet, IconDoorEnter, IconGift, IconListCheck,
  IconMail, IconPencil, IconPlayerPause, IconSoup, IconSpeakerphone, IconStar, IconToolsKitchen2Off, type Icon,
} from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { Btn, Dialog, Toggle } from "./ui";

/** The parts of Home that can be left out, in the order they come */
const PARTS = [
  { id: "sales", label: "Tonight's sales", detail: "The big dark card, next to a usual night" },
  { id: "today", label: "Today's numbers", detail: "Orders, reservations, catering and last night" },
  { id: "quick", label: "Quick buttons", detail: "The things you do most" },
  { id: "coming", label: "Coming up tonight", detail: "Orders and tables, by time" },
  { id: "week", label: "Sales, last 7 days", detail: "Each day next to the others" },
  { id: "best", label: "Best sellers", detail: "The top dishes of the last 7 days" },
] as const;
export type Part = (typeof PARTS)[number]["id"];

/** go: where it leads (tab, section, card); act: what it does right there (OwnerHome) */
export type QuickButton = { id: string; label: string; Icon: Icon; go?: [string, string?, string?]; act?: "soup" | "soldout" | "pause" };
export const QUICK: readonly QuickButton[] = [
  { id: "reservation", label: "Add a reservation", Icon: IconCalendarPlus, go: ["reservations", "add"] },
  { id: "soldout", label: "Sold out of a dish", Icon: IconToolsKitchen2Off, act: "soldout" },
  { id: "soup", label: "Soup of the day", Icon: IconSoup, act: "soup" },
  { id: "specials", label: "Tonight's specials", Icon: IconStar, go: ["menu", "specials"] },
  { id: "gifts", label: "Gift cards", Icon: IconGift, go: ["gifts", "use"] },
  { id: "holiday", label: "Close for a holiday", Icon: IconCalendarOff, go: ["hours", "", "Holidays and special hours"] },
  { id: "pause", label: "Pause online orders", Icon: IconPlayerPause, act: "pause" },
  { id: "door", label: "Door list", Icon: IconDoorEnter, go: ["reservations", "door"] },
  { id: "floor", label: "Dining room", Icon: IconArmchair, go: ["tonight", "floor"] },
  { id: "board", label: "Kitchen board", Icon: IconDeviceTablet, go: ["tonight", "board"] },
  { id: "chalk", label: "Specials board", Icon: IconChalkboard, go: ["menu", "board"] },
  { id: "selling", label: "What's selling", Icon: IconChartTreemap, go: ["menu", "working"] },
  { id: "dish", label: "Change a dish", Icon: IconPencil, go: ["menu", "dishes"] },
  { id: "limited", label: "Limited menu", Icon: IconListCheck, go: ["menu", "limited"] },
  { id: "catering", label: "Catering calendar", Icon: IconConfetti, go: ["catering", "calendar"] },
  { id: "email", label: "Email customers", Icon: IconMail, go: ["promos", "emails"] },
  { id: "year", label: "The whole year", Icon: IconCalendarEvent, go: ["history", "year"] },
  { id: "notice", label: "Home page notice", Icon: IconSpeakerphone, go: ["website", "notice"] },
];
const USUAL = ["reservation", "soldout", "soup", "specials", "gifts", "holiday", "pause"];

const KEY = "pf-home";
type Saved = { off: Part[]; quick: string[] };
const usual = (): Saved => ({ off: [], quick: USUAL });
function read(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    if (!v) return usual();
    return {
      off: PARTS.map((p) => p.id).filter((id) => Array.isArray(v.off) && v.off.includes(id)),
      quick: Array.isArray(v.quick) ? QUICK.map((q) => q.id).filter((id) => v.quick.includes(id)) : USUAL,
    };
  } catch { return usual(); }
}

/** This device's Home: { shows(part), quick (its buttons), save } */
export function useHome() {
  const [saved, setSaved] = useState<Saved>(read);
  const save = useCallback((s: Saved | null) => {
    setSaved(s ?? usual());
    try { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); } catch { /* for this visit only */ }
  }, []);
  return { saved, save, shows: (p: Part) => !saved.off.includes(p), quick: QUICK.filter((q) => saved.quick.includes(q.id)) };
}

export default function HomeSetup({ saved, save, onClose }: { saved: Saved; save: (s: Saved | null) => void; onClose: () => void }) {
  const flip = <T extends string>(list: T[], id: T) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  return (
    <Dialog title="What's on Home" onClose={onClose} wide>
      <p className="m-0 mb-2 text-[1rem] leading-snug text-ink-soft">For this phone or computer only. “Needs you” always stays on top.</p>
      <div className="divide-y divide-ink/10">
        {PARTS.map((p) => <Toggle key={p.id} label={p.label} detail={p.detail} on={!saved.off.includes(p.id)} onChange={() => save({ ...saved, off: flip(saved.off, p.id) })} />)}
      </div>
      {!saved.off.includes("quick") && (
        <fieldset className="m-0 mt-5 border-0 p-0">
          <legend className="mb-2.5 p-0 text-[1.05rem] font-semibold text-ink">Your quick buttons</legend>
          <div className="grid gap-2 room-sm:grid-cols-2">
            {QUICK.map((q) => {
              const on = saved.quick.includes(q.id);
              return (
                <button key={q.id} type="button" role="checkbox" aria-checked={on} onClick={() => save({ ...saved, quick: flip(saved.quick, q.id) })}
                  className={cn("flex min-h-13 cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2 text-left text-[1rem] font-medium text-ink focus-visible:outline-3 focus-visible:outline-gold-ink", on ? "border-ink bg-gold/20" : "border-ink/20 bg-white hover:border-ink")}>
                  <q.Icon size={23} stroke={1.7} className="shrink-0 text-gold-ink" aria-hidden="true" />
                  <span className="min-w-0 flex-1 leading-tight">{q.label}</span>
                  <span aria-hidden="true" className={cn("grid size-6 shrink-0 place-items-center rounded-md border", on ? "border-ink bg-ink text-cream" : "border-ink/30")}>{on && <IconCheck size={17} stroke={2.6} />}</span>
                </button>
              );
            })}
          </div>
        </fieldset>
      )}
      <div className="mt-6 flex flex-wrap justify-between gap-2.5">
        <Btn kind="ghost" onClick={() => save(null)}>Back to how it came</Btn>
        <Btn onClick={onClose} className="min-w-32">Done</Btn>
      </div>
    </Dialog>
  );
}
