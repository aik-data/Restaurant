/* One dish on the order pad: how they want it. What has to be picked comes first; the button says what's still missing */
import { useRef, useState, type ReactNode } from "react";
import { IconMinus, IconPlus, IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { priceText } from "@/lib/menu-live.js";
import { missing, MAX_EACH, MAX_WORDS, NO_SIDE, QUICK_NOTES } from "@/lib/pad.js";
import { isSoupSide } from "@/lib/pickup.js";
import type { PadItem, PadLine } from "../api";
import { Btn, fieldClass, useOverlay } from "../ui";

export const pill = (on: boolean, more = "") => cn("min-h-13 cursor-pointer rounded-xl border-2 px-4 text-[1.08rem] leading-tight font-semibold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-gold-ink", on ? "border-ink bg-ink text-cream" : "border-ink/20 bg-white text-ink hover:border-ink", more);

/** One out of a few, big */
export function One({ label, options, value, onPick, need, hide }: { label: string; options: { value: string; label: ReactNode; more?: string }[]; value: string; onPick: (v: string) => void; need?: boolean; hide?: boolean }) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className={cn("mb-2 p-0 text-[1.08rem] font-semibold text-ink", hide && "sr-only")}>{label}{need && <span className="ml-2 rounded-full bg-gold/35 px-2.5 py-0.5 text-[0.94rem] font-semibold">Pick one</span>}</legend>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
        {options.map((o) => <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onPick(o.value)} className={pill(value === o.value)}>{o.label}{o.more && <span className={cn("ml-1.5 font-normal", value === o.value ? "text-cream/85" : "text-ink-soft")}>{o.more}</span>}</button>)}
      </div>
    </fieldset>
  );
}
export function Count({ n, onChange, min = 1, what }: { n: number; onChange: (n: number) => void; min?: number; what: string }) {
  const step = "grid size-12 shrink-0 cursor-pointer place-items-center rounded-xl border-2 border-ink/20 bg-white text-ink hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <span role="group" aria-label={`How many: ${what}`} className="inline-flex items-center gap-1">
      <button type="button" className={step} disabled={n <= min} aria-label={`One less ${what}`} onClick={() => onChange(n - 1)}><IconMinus size={22} aria-hidden="true" /></button>
      <span className="min-w-9 text-center text-[1.3rem] font-bold tabular-nums" aria-live="polite">{n}</span>
      <button type="button" className={step} disabled={n >= MAX_EACH} aria-label={`One more ${what}`} onClick={() => onChange(n + 1)}><IconPlus size={22} aria-hidden="true" /></button>
    </span>
  );
}
const plus = (n?: number) => (n ? `+${priceText(n)}` : undefined);
const and = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0]);

export default function Choices({ item, line, guests, editing, onSave, onRemove, onClose }: { item: PadItem; line: PadLine; guests: number; editing: boolean; onSave: (l: PadLine) => void; onRemove: () => void; onClose: () => void }) {
  const [l, setL] = useState(line), box = useRef<HTMLDivElement>(null);
  useOverlay(box, onClose);
  const set = (more: Partial<PadLine>) => setL((x) => ({ ...x, ...more }));
  const need = missing(item, l) as string[];
  const notes = l.note.split(", ").filter(Boolean);
  const flip = (n: string) => set({ note: (notes.includes(n) ? notes.filter((x) => x !== n) : [...notes, n]).join(", ").slice(0, MAX_WORDS) });
  const dressing = !!item.dressings?.length && (!item.dressingWith || l.side === item.dressingWith);
  return (
    <div className="absolute inset-0 z-20 flex items-end justify-center bg-black/60 room-md:items-center room-md:p-5" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={item.name} className="k-sheet flex max-h-[94%] w-full max-w-[46rem] flex-col overflow-hidden rounded-t-3xl bg-white text-ink shadow-[0_-20px_60px_#000] outline-none room-md:rounded-3xl">
        <header className="flex items-start gap-3 border-b border-ink/10 px-4 py-3.5 room-md:px-5">
          <div className="min-w-0 flex-1"><h3 className="m-0 font-sans text-[1.45rem] leading-tight font-bold">{item.name}</h3>{item.desc && <p className="m-0 mt-1 text-[1rem] leading-snug text-ink-soft">{item.desc}</p>}</div>
          <button type="button" onClick={onClose} aria-label={`Close ${item.name}`} className="-mt-1 grid size-12 shrink-0 cursor-pointer place-items-center rounded-xl text-ink-soft hover:bg-paper-2 focus-visible:outline-3 focus-visible:outline-gold-ink"><IconX size={24} aria-hidden="true" /></button>
        </header>
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-5 overflow-y-auto overscroll-contain p-4 room-md:p-5">
          {item.sizes && <One label="Size" need={!l.size} options={item.sizes.map((z) => ({ value: z.label, label: z.label, more: priceText(z.price) }))} value={l.size} onPick={(size) => set({ size })} />}
          {item.asks.map((a, i) => <One key={a.ask} label={a.ask} need={!l.picks[i]} options={a.options.map((o) => ({ value: o, label: o }))} value={l.picks[i] ?? ""} onPick={(v) => set({ picks: item.asks.map((_, k) => (k === i ? v : l.picks[k] ?? "")) })} />)}
          {!!item.sides?.length && <One label="Salad or soup" need={!l.side} value={l.side} onPick={(side) => set({ side, ...(side === item.dressingWith ? {} : { dressing: "" }) })}
            options={[...item.sides.map((x) => ({ value: x, label: isSoupSide(x) && item.soup ? `Soup (${item.soup})` : x, more: plus(item.sidePrices?.[x]) })), { value: NO_SIDE, label: "None" }]} />}
          {dressing && <One label="Dressing" need={!l.dressing} options={item.dressings!.map((d) => ({ value: d, label: d }))} value={l.dressing} onPick={(d) => set({ dressing: d })} />}
          {(!!item.addOns?.length || item.glutenFree != null) && (
            <div role="group" aria-label="Add to it"><p className="m-0 mb-2 text-[1.08rem] font-semibold">Add to it</p><div className="flex flex-wrap gap-2">
              {item.addOns?.map((a) => { const on = l.addOns.includes(a.id); return <button key={a.id} type="button" aria-pressed={on} className={pill(on)} onClick={() => set({ addOns: on ? l.addOns.filter((x) => x !== a.id) : [...l.addOns, a.id] })}>{a.name}<span className={cn("ml-1.5 font-normal", on ? "text-cream/85" : "text-ink-soft")}>{plus(a.price)}</span></button>; })}
              {item.glutenFree != null && <button type="button" aria-pressed={l.gf} className={pill(l.gf)} onClick={() => set({ gf: !l.gf })}>Gluten-free<span className={cn("ml-1.5 font-normal", l.gf ? "text-cream/85" : "text-ink-soft")}>{plus(item.glutenFree)}</span></button>}
            </div></div>
          )}
          <div role="group" aria-label="Notes">
            <p className="m-0 mb-2 text-[1.08rem] font-semibold">Notes</p>
            {item.section !== "drinks" && <div className="mb-2.5 flex flex-wrap gap-2">{QUICK_NOTES.map((n: string) => <button key={n} type="button" aria-pressed={notes.includes(n)} className={pill(notes.includes(n), "min-h-12 text-[1.02rem]")} onClick={() => flip(n)}>{n}</button>)}</div>}
            <input value={l.note} maxLength={MAX_WORDS} onChange={(e) => set({ note: e.target.value })} aria-label="Anything else" placeholder="Anything else" className={fieldClass} />
          </div>
          {guests > 0 && <One label="Who is it for?" options={[{ value: "0", label: "Whole table" }, ...Array.from({ length: guests }, (_, i) => ({ value: String(i + 1), label: `Guest ${i + 1}` }))]} value={String(l.guest)} onPick={(g) => set({ guest: Number(g) })} />}
          <div className="flex flex-wrap items-center gap-3"><span className="text-[1.08rem] font-semibold">How many</span><Count n={l.qty} what={item.name} onChange={(qty) => set({ qty })} /></div>
        </div>
        <footer className="flex flex-wrap gap-2.5 border-t border-ink/10 p-3.5 pb-[calc(.875rem+env(safe-area-inset-bottom))]">
          {editing && <Btn kind="danger" className="min-h-15" onClick={onRemove}>Take it off</Btn>}
          <Btn kind="gold" className="min-h-15 flex-[1_1_14rem] text-[1.2rem] font-bold disabled:cursor-not-allowed disabled:bg-ink/10 disabled:text-ink-soft disabled:opacity-100" disabled={need.length > 0} onClick={() => onSave({ ...l, note: l.note.trim() })}>{need.length ? `Pick the ${and(need)}` : editing ? "Save" : "Add to the order"}</Btn>
        </footer>
      </div>
    </div>
  );
}
