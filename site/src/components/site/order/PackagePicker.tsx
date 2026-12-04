/* Step 2 of the catering order: pick a package, then build it (dishes, boxes, upgrades). */
import { useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { IconCheck } from "@tabler/icons-react";
import { D, type Choice } from "@/lib/data";
import { MAX_GUESTS } from "@/lib/estimate.js";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { choiceTitle, money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Stepper } from "../form-kit";
import type { CateringOrder } from "./useCateringOrder";

export const EASE = [0.16, 1, 0.3, 1] as const;
export const checkboxClass = "size-[18px] border-ink/40 bg-white data-[state=checked]:border-ink data-[state=checked]:bg-ink data-[state=checked]:text-cream";

export default function PackagePicker({ o, incomplete, onChoose }: { o: CateringOrder; incomplete: Set<string>; onChoose: (id: string) => void }) {
  const { pkg, packageId, picks, upgrades, boxes, billed, boxCount } = o;
  // Boxed lunches: one box per guest, so the boxes stop at the guest count (or the package minimum)
  const boxesLeft = billed - boxCount;
  const [boxNote, setBoxNote] = useState("");
  const fullNote = () =>
    setBoxNote(pkg && o.r.guests < pkg.min
      ? `That's all ${billed} boxes (the ${pkg.name} minimum is ${pkg.min}). To add more, raise the number of guests.`
      : `That's all ${billed} boxes, one per guest. To add this one, take one off another box or raise the number of guests.`);
  const options = [{ id: "", name: "No package", note: "Trays and extras only" }, ...D.packages.map((p) => ({ id: p.id, name: p.name, note: `${money(p.perPerson)}/person · min ${p.min}` }))];

  return (
    <>
      <RadioGroup value={packageId || "none"} onValueChange={(v) => onChoose(v === "none" ? "" : v)} aria-label="Package" className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3">
        {options.map((opt) => (
          <Label
            key={opt.id || "none"}
            htmlFor={`pkg-${opt.id || "none"}`}
            className={cn(
              "relative flex h-full cursor-pointer flex-col items-start gap-1 rounded-lg border border-ink/15 bg-white px-4 py-4 transition-[border-color,box-shadow,translate] duration-300 ease-out-expo hover:border-ink/45 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-gold",
              packageId === opt.id && "-translate-y-0.5 border-ink shadow-[0_14px_30px_-18px_rgb(28_22_18/0.5),inset_0_0_0_1px_var(--ink)]"
            )}
          >
            <RadioGroupItem id={`pkg-${opt.id || "none"}`} value={opt.id || "none"} className="sr-only" />
            <span className="pr-6 font-display text-[1.3rem] leading-tight font-normal text-ink">{opt.name}</span>{" "}
            <span className="text-[0.84rem] leading-snug font-normal text-ink-soft">{opt.note}</span>
            {packageId === opt.id && (
              <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="absolute top-3 right-3 grid size-5 place-items-center rounded-full bg-ink text-cream" aria-hidden="true">
                <IconCheck size={12} stroke={2.5} />
              </motion.span>
            )}
          </Label>
        ))}
      </RadioGroup>

      <AnimatePresence initial={false} mode="wait">
        {pkg && (
          <motion.div key={pkg.id} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.5, ease: EASE }} className="overflow-hidden">
            <div className="mt-7 border-t border-dashed border-ink/15 pt-6">
              <p className="mb-5 font-display text-[1.7rem] font-light">Build your {pkg.name}</p>

              {pkg.boxed && (
                <PickGroup group="boxes" title="How many of each box?" count={`${boxCount} of ${billed} boxes`} complete={billed > 0 && boxCount === billed} incomplete={incomplete.has("boxes") || boxesLeft < 0}>
                  <p className="-mt-1 mb-2 text-[0.88rem] text-ink-soft">One box per guest. Each box comes labeled.</p>
                  {(pkg.boxOptions ?? []).map((b) => {
                    const n = boxes[b] ?? 0;
                    return (
                      <div key={b} className="flex items-center justify-between gap-4 border-t border-border py-2 text-[0.97rem]">
                        <span>{b}</span>
                        <Stepper
                          label={`${b} boxes`}
                          value={n}
                          max={Math.min(MAX_GUESTS, Math.max(n, n + boxesLeft))}
                          onOverMax={fullNote}
                          onChange={(v) => { o.setBoxes((s) => ({ ...s, [b]: v })); if (v < n) setBoxNote(""); }}
                        />
                      </div>
                    );
                  })}
                  <p aria-live="polite" className={cn("m-0 text-[0.9rem] leading-snug font-medium text-tomato", (boxNote || boxesLeft < 0) && "mt-2")}>
                    {boxesLeft < 0
                      ? `That's ${boxCount} boxes, but the order is for ${billed}. Take ${-boxesLeft} off, or raise the number of guests.`
                      : boxesLeft > 0 ? "" : boxNote}
                  </p>
                </PickGroup>
              )}

              {(pkg.choices ?? []).map((c) => (
                <Chips key={c.id} choice={c} values={picks[c.id] ?? []} onChange={(v) => o.togglePick(c, v)} incomplete={incomplete.has(c.id)} />
              ))}

              {(pkg.upgrades ?? []).map((u) => {
                const on = !!upgrades[u.id];
                const taken = u.notSameAs ? picks[u.notSameAs] ?? [] : [];
                return (
                  <div key={u.id} className={cn("mb-5 rounded-lg border border-dashed border-ink/30 px-4 py-4 transition-colors", on && "border-solid border-ink bg-white")}>
                    <Label htmlFor={`up-${u.id}`} className="cursor-pointer gap-3 text-[0.98rem] leading-snug font-normal">
                      <Checkbox
                        id={`up-${u.id}`}
                        checked={on}
                        onCheckedChange={(v) => {
                          o.setUpgrades((s) => ({ ...s, [u.id]: v === true }));
                          if (v !== true) o.setPicks((s) => ({ ...s, [u.id]: [] }));
                        }}
                        className={checkboxClass}
                      />
                      <span>
                        <strong className="font-semibold">{u.title}</strong> +{money(u.perPerson ?? 0)} per person
                      </span>
                    </Label>
                    <AnimatePresence initial={false}>
                      {on && (
                        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.4, ease: EASE }} className="overflow-hidden">
                          <div className="pt-4">
                            <Chips choice={u} values={picks[u.id] ?? []} onChange={(v) => o.togglePick(u, v)} incomplete={incomplete.has(u.id)} taken={taken} last />
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}

              <p className="mt-1 mb-0 text-[0.9rem] text-ink-soft">
                <strong className="font-semibold text-ink">Also included:</strong> {pkg.included.join(", ")}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function PickGroup({ group, title, count, complete, incomplete, children }: { group: string; title: string; count: string; complete: boolean; incomplete: boolean; children: ReactNode }) {
  return (
    <div data-group={group} className={cn("mb-6 border-l-2 border-ink/15 py-0.5 pl-4 transition-colors duration-300", complete && "border-l-[#6E8B5E]", incomplete && !complete && "border-l-tomato")}>
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <span className={cn("font-semibold", incomplete && !complete && "text-tomato")}>{title}</span>{" "}
        <span className={cn("text-[0.8rem] whitespace-nowrap text-faint", complete && "font-semibold text-[#4F7040]")} aria-live="polite">
          {complete && <IconCheck size={13} stroke={2.5} className="mr-1 inline align-[-1px]" />}
          {count}
        </span>
      </div>
      {children}
    </div>
  );
}

function Chips({ choice, values, onChange, incomplete, taken = [], last }: { choice: Choice; values: string[]; onChange: (v: string[]) => void; incomplete: boolean; taken?: string[]; last?: boolean }) {
  const full = values.length >= choice.pick;
  const title = choiceTitle(choice);
  const chip =
    "h-auto min-h-10 gap-1.5 rounded-full border border-ink/20 bg-white px-4 py-2 text-[0.93rem] font-medium text-ink shadow-none transition-[background-color,color,border-color] hover:border-ink hover:bg-white hover:text-ink data-[state=on]:border-ink data-[state=on]:bg-ink data-[state=on]:text-cream disabled:opacity-35";
  const items = choice.options.map((opt) => {
    const on = values.includes(opt);
    const blocked = !on && ((choice.pick > 1 && full) || taken.includes(opt));
    return (
      <ToggleGroupItem key={opt} value={opt} disabled={blocked} className={chip} aria-label={taken.includes(opt) ? `${opt} (already your first choice)` : opt}>
        {on && <IconCheck size={14} stroke={2.5} className="text-gold-2" />}
        {opt}
      </ToggleGroupItem>
    );
  });
  return (
    <div className={last ? "[&>div]:mb-0" : undefined}>
      <PickGroup group={choice.id} title={title} count={`${values.length} of ${choice.pick} chosen`} complete={values.length === choice.pick} incomplete={incomplete}>
        {choice.pick > 1 ? (
          <ToggleGroup type="multiple" value={values} onValueChange={onChange} spacing={2} aria-label={title} className="w-full flex-wrap justify-start">
            {items}
          </ToggleGroup>
        ) : (
          <ToggleGroup type="single" value={values[0] ?? ""} onValueChange={(v) => onChange(v ? [v] : [])} spacing={2} aria-label={title} className="w-full flex-wrap justify-start">
            {items}
          </ToggleGroup>
        )}
      </PickGroup>
    </div>
  );
}
