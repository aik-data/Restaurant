/*
 * Step 3 of the catering order: trays by the half or full pan, starters,
 * desserts and drinks. Each category folds open with its heading; the first
 * one, and any with something chosen, start open.
 */
import { useState, type ReactNode } from "react";
import { IconChevronDown } from "@tabler/icons-react";
import { D } from "@/lib/data";
import { MAX_QTY } from "@/lib/estimate.js";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Stepper } from "../form-kit";
import type { CateringOrder } from "./useCateringOrder";

export default function TrayPicker({ o }: { o: CateringOrder }) {
  // What the customer opened or closed; the rest follows the rule above
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const blocks = [
    ...D.trays.map((g) => ({ title: g.group, count: g.items.length, chosen: g.items.filter((t) => (o.trays[`${t.id}:half`] ?? 0) + (o.trays[`${t.id}:full`] ?? 0) > 0).length })),
    { title: "Starters, Bread & Desserts", count: D.extras.length, chosen: D.extras.filter((x) => (o.extras[x.id] ?? 0) > 0).length },
    { title: "Drinks", count: D.drinks.length, chosen: D.drinks.filter((x) => (o.extras[x.id] ?? 0) > 0).length },
  ];
  const isOpen = (i: number) => toggled[blocks[i].title] ?? (i === 0 || blocks[i].chosen > 0);
  const toggle = (i: number) => setToggled((s) => ({ ...s, [blocks[i].title]: !isOpen(i) }));
  const group = (i: number, body: ReactNode) => (
    <Group key={blocks[i].title} id={`trays-${i}`} {...blocks[i]} open={isOpen(i)} onToggle={() => toggle(i)}>
      {body}
    </Group>
  );

  return (
    <>
      {D.trays.map((g, i) =>
        group(
          i,
          g.items.map((t) => (
            <div key={t.id} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 gap-y-2 border-b border-border py-2.5 max-[560px]:grid-cols-2">
              <span className="max-[560px]:col-span-2">
                {t.name}{" "}
                <small className="mt-0.5 block text-[0.82rem] text-ink-soft">Half {money(t.half)} · Full {money(t.full)}</small>
              </span>
              {(["half", "full"] as const).map((size) => (
                <div key={size} className="flex items-center gap-2">
                  <span className="w-7 text-[0.7rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">{size}</span>
                  <Stepper label={`${t.name} ${size} pans`} value={o.trays[`${t.id}:${size}`] ?? 0} max={MAX_QTY} onChange={(v) => o.setTrays((s) => ({ ...s, [`${t.id}:${size}`]: v }))} />
                </div>
              ))}
            </div>
          ))
        )
      )}
      {[D.extras, D.drinks].map((items, j) =>
        group(
          D.trays.length + j,
          items.map((x) => (
            <div key={x.id} className="grid grid-cols-[1fr_auto] items-center gap-4 border-b border-border py-2.5">
              <span>
                {x.name}{" "}
                <small className="mt-0.5 block text-[0.82rem] text-ink-soft">
                  {money(x.price)} per {x.unit}
                  {x.note ? ` · ${x.note}` : ""}
                </small>
              </span>
              <Stepper label={`${x.name} quantity`} value={o.extras[x.id] ?? 0} max={MAX_QTY} onChange={(v) => o.setExtras((s) => ({ ...s, [x.id]: v }))} />
            </div>
          ))
        )
      )}
    </>
  );
}

function Group({ id, title, count, chosen, open, onToggle, children }: { id: string; title: string; count: number; chosen: number; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className="mt-2 first:mt-0">
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
          className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-4 border-b border-ink/15 py-2 text-left"
        >
          <span className="kicker">{title}</span>
          <span className="flex items-center gap-2 font-sans text-[0.85rem] text-ink-soft">
            {chosen > 0 ? <span className="font-medium text-ink">{chosen} chosen</span> : `${count} choices`}
            <IconChevronDown size={18} stroke={1.6} aria-hidden="true" className={cn("transition-transform duration-300", open && "rotate-180")} />
          </span>
        </button>
      </h3>
      <div id={id} hidden={!open} className="pb-4">
        {children}
      </div>
    </div>
  );
}
