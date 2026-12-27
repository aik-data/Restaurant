/* What the server makes for a table while the kitchen cooks (drinks, side salads, soup, garlic bread, desserts), to tick off */
import { IconBread, IconCheck, IconGlassFull, IconNotes, IconSalad, IconCake, type Icon } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { guestWords } from "@/lib/pad.js";
import { minutesSince } from "@/lib/floor.js";
import type { ServerList } from "../api";
import type { Act } from "./useFloor";

const ICONS: Record<string, Icon> = { Drinks: IconGlassFull, "Salads and soup": IconSalad, "Garlic bread": IconBread, Desserts: IconCake };
type Item = ServerList["items"][number];
export const toDo = (l: ServerList) => l.items.filter((i) => !i.done).reduce((n, i) => n + i.qty, 0);

/** One thing on it, in words: used on the review page before the order goes too */
export function Thing({ i, struck }: { i: Pick<Item, "group" | "what" | "detail" | "qty" | "guests">; struck?: boolean }) {
  const I = ICONS[i.group] ?? IconNotes, sub = [i.detail, guestWords(i.guests)].filter(Boolean).join(" · ");
  return (
    <>
      <I size={26} stroke={1.7} className={cn("shrink-0", struck ? "text-ink-soft" : "text-gold-ink")} aria-hidden="true" />
      <span className="min-w-0 flex-1"><span className={cn("block text-[1.14rem] leading-snug", struck ? "text-ink-soft line-through" : "font-medium text-ink")}><strong className="tabular-nums">{i.qty}</strong> {i.what}</span>{sub && <span className="block text-[1rem] leading-snug text-ink-soft">{sub}</span>}</span>
    </>
  );
}

export default function YourList({ list, act, now, head }: { list: ServerList; act: Act; now: number; head: "you" | "table" }) {
  const left = list.items.filter((i) => !i.done), min = minutesSince(list.at, now);
  const Head = head === "you" ? "h3" : "h4";
  return (
    <section aria-label={`You make, ${list.name}`} className={cn("text-ink", head === "you" ? "rounded-2xl bg-[#FBF3E2] p-3.5" : "")}>
      <div className="mb-1 flex items-center justify-between gap-3">
        <Head className="m-0 font-sans text-[1.12rem] leading-snug font-bold">{head === "you" ? (left.length ? "You make" : "Everything is out") : list.name}<span className="ml-2 text-[0.98rem] font-normal text-ink-soft">{min < 1 ? "just now" : `${min} min`}{list.who && `, ${list.who}`}</span></Head>
        {left.length > 1 && <button type="button" onClick={() => act({ action: "todo", key: list.key, items: left.map((i) => i.k) })} className="min-h-11 shrink-0 cursor-pointer rounded-lg bg-transparent px-2 text-[1.02rem] font-semibold text-gold-ink underline underline-offset-4 hover:text-ink focus-visible:outline-3 focus-visible:outline-gold-ink">All done<span className="sr-only">: {list.name}</span></button>}
      </div>
      <ul className="m-0 list-none divide-y divide-ink/10 p-0">
        {list.items.map((i) => (
          <li key={i.k}>
            <button type="button" role="checkbox" aria-checked={i.done} onClick={() => act({ action: "todo", key: list.key, items: [i.k], done: !i.done })} className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-lg bg-transparent py-1.5 text-left focus-visible:outline-3 focus-visible:outline-gold-ink">
              <Thing i={i} struck={i.done} />
              <span aria-hidden="true" className={cn("grid size-9 shrink-0 place-items-center rounded-full border-2", i.done ? "border-[#2F7A47] bg-[#2F7A47] text-white" : "border-ink/35 bg-white")}>{i.done && <IconCheck size={24} stroke={3} />}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
