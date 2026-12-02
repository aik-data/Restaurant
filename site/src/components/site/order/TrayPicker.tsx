/* Step 3 of the catering order: trays by the half or full pan, starters, desserts and drinks. */
import { D } from "@/lib/data";
import { MAX_QTY } from "@/lib/estimate.js";
import { money } from "@/lib/format";
import { Stepper } from "../form-kit";
import type { CateringOrder } from "./useCateringOrder";

export default function TrayPicker({ o }: { o: CateringOrder }) {
  return (
    <>
      {D.trays.map((g) => (
        <div key={g.group} className="mt-7 first:mt-0">
          <h3 className="kicker mb-1">{g.group}</h3>
          {g.items.map((t) => (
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
          ))}
        </div>
      ))}
      {[
        { title: "Starters, Bread & Desserts", items: D.extras },
        { title: "Drinks", items: D.drinks },
      ].map((block) => (
        <div key={block.title} className="mt-7">
          <h3 className="kicker mb-1">{block.title}</h3>
          {block.items.map((x) => (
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
          ))}
        </div>
      ))}
    </>
  );
}
