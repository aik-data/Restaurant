/*
 * Building blocks for the Perfetto Kitchen app: big, plain controls that are
 * easy to hit on a phone in a busy kitchen.
 */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { IconChevronDown, IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";

/** A white card; media: a picture across its top, edge to edge, above the title */
export function Card({ title, hint, children, className, action, media }: { title?: string; hint?: ReactNode; children: ReactNode; className?: string; action?: ReactNode; media?: ReactNode }) {
  return (
    <section className={cn("rounded-xl bg-white p-5 shadow-[0_1px_0_rgb(28_22_18/.06),0_14px_30px_-24px_rgb(28_22_18/.5)]", className)}>
      {media && <div className="-mx-5 -mt-5 mb-4 overflow-hidden rounded-t-xl">{media}</div>}
      {(title || action) && (
        <div className="mb-3 flex items-start justify-between gap-4">
          {title && <h2 className="m-0 font-sans text-[1.06rem] leading-snug font-semibold tracking-normal text-ink">{title}</h2>}
          {action}
        </div>
      )}
      {hint && <p className="mt-[-4px] mb-4 text-[0.9rem] leading-snug text-ink-soft">{hint}</p>}
      {children}
    </section>
  );
}

/** An on/off switch with its label, the whole row tappable */
export function Toggle({ label, detail, on, onChange, disabled, tone = "gold" }: { label: ReactNode; detail?: ReactNode; on: boolean; onChange: (v: boolean) => void; disabled?: boolean; tone?: "gold" | "tomato" }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="flex w-full cursor-pointer items-center justify-between gap-4 py-2 text-left disabled:cursor-wait disabled:opacity-60"
    >
      <span className="min-w-0">
        <span className="block text-[1rem] font-medium text-ink">{label}</span>
        {detail && <span className="block text-[0.86rem] leading-snug text-ink-soft">{detail}</span>}
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "relative h-8 w-14 shrink-0 rounded-full bg-ink/15 transition-colors",
          on && (tone === "tomato" ? "bg-tomato" : "bg-gold-ink")
        )}
      >
        <span className={cn("absolute top-1 left-1 size-6 rounded-full bg-white shadow transition-transform", on && "translate-x-6")} />
      </span>
    </button>
  );
}

/** One choice out of a few, as a row of buttons */
export function Choice<T extends string | number>({ label, options, value, onChange, disabled }: { label: string; options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            "min-h-11 flex-1 cursor-pointer rounded-full border border-ink/20 bg-white px-4 text-[0.95rem] font-medium whitespace-nowrap text-ink transition-colors disabled:cursor-wait",
            value === o.value && "border-ink bg-ink text-cream"
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Btn({ children, kind = "dark", className, ...rest }: React.ComponentProps<"button"> & { kind?: "dark" | "gold" | "light" | "danger" | "ghost" }) {
  return (
    <button
      type="button"
      {...rest}
      className={cn(
        "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-[0.95rem] font-semibold transition-colors disabled:cursor-wait disabled:opacity-60",
        kind === "dark" && "bg-ink text-cream hover:bg-ink/90",
        kind === "gold" && "bg-gold text-[#1A120B] hover:bg-gold-2",
        kind === "light" && "border border-ink/20 bg-white text-ink hover:border-ink",
        kind === "danger" && "border border-tomato/40 bg-white text-tomato hover:border-tomato",
        kind === "ghost" && "px-3 text-ink-soft hover:text-ink",
        className
      )}
    >
      {children}
    </button>
  );
}

export const fieldClass =
  "h-12 w-full rounded-lg border border-ink/20 bg-white px-3.5 text-[16px] text-ink outline-none placeholder:text-ink-soft/60 focus:border-ink focus:ring-4 focus:ring-gold/30";

export function Label({ htmlFor, children, extra }: { htmlFor: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[0.8rem] text-ink-soft">
      <label htmlFor={htmlFor} className="font-semibold tracking-[0.08em] uppercase">{children}</label>
      {extra && <span aria-hidden="true">{extra}</span>}
    </div>
  );
}

/** "2026-12-24" -> "Thu, Dec 24" */
export const shortDate = (ymd: string) =>
  new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
/** "2026-12-24" -> "Thursday, December 24" */
export const longDate = (ymd: string) =>
  new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

/** Whether the screen is at least `px` wide, following it as it changes (a computer's window, a tablet turned) */
export function useWide(px: number) {
  const q = `(min-width: ${px}px)`;
  return useSyncExternalStore(
    (on) => { const m = window.matchMedia(q); m.addEventListener("change", on); return () => m.removeEventListener("change", on); },
    () => window.matchMedia(q).matches,
    () => false
  );
}

/** A box over the page (Escape, the X or a tap outside closes it) */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink/55 px-4 py-6 backdrop-blur-[2px] lg:pl-60" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={cn("w-full rounded-2xl", wide ? "max-w-[640px]" : "max-w-[520px]", "bg-white p-6 shadow-[0_30px_60px_-30px_rgb(0_0_0/.6)]")}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="m-0 font-sans text-[1.2rem] font-semibold text-ink">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mt-1 -mr-2 grid size-10 cursor-pointer place-items-center rounded-full text-ink-soft hover:bg-paper-2"><IconX size={20} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * A list that grows over time, cut to its first few: children draws the items shown, and
 * "Show all N" / "Show fewer" sits under them. Short lists show whole, with no button.
 */
export function ShowMore<T>({ items, first, children, className }: { items: T[]; first: number; children: (shown: T[]) => ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const long = items.length > first;
  return (
    <>
      {children(long && !open ? items.slice(0, first) : items)}
      {long && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          className={cn("mt-2 inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full bg-transparent px-1 text-[0.9rem] font-semibold text-gold-ink hover:text-ink", className)}>
          {open ? "Show fewer" : `Show all ${items.length}`}
          <IconChevronDown size={16} stroke={2} aria-hidden="true" className={cn("transition-transform", open && "rotate-180")} />
        </button>
      )}
    </>
  );
}
