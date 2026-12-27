/*
 * Building blocks for the Perfetto Kitchen app: big, plain controls that are
 * easy to hit on a phone in a busy kitchen.
 */
import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { IconChevronDown, IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { fits, onRoom } from "./room";

/** A white card; media: a picture across its top, edge to edge, above the title */
export function Card({ title, hint, children, className, action, media }: { title?: string; hint?: ReactNode; children: ReactNode; className?: string; action?: ReactNode; media?: ReactNode }) {
  return (
    <section className={cn("rounded-2xl bg-white p-5 room-md:p-6 border border-ink/10 shadow-[var(--k-shadow)]", className)}>
      {media && <div className="-mx-5 -mt-5 mb-4 overflow-hidden rounded-t-2xl room-md:-mx-6 room-md:-mt-6">{media}</div>}
      {(title || action) && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          {title && <h2 className="m-0 min-w-0 flex-[1_1_8rem] font-sans text-[1.16rem] leading-snug font-semibold tracking-normal text-ink">{title}</h2>}
          {action}
        </div>
      )}
      {hint && <p className="mt-[-4px] mb-4 max-w-[62ch] text-[0.94rem] leading-snug text-ink-soft">{hint}</p>}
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
        {detail && <span className="block text-[0.9rem] leading-snug text-ink-soft">{detail}</span>}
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
            "min-h-12 flex-1 cursor-pointer rounded-xl border border-ink/20 bg-white px-[min(1rem,4vw)] text-[min(1rem,5.2vw)] font-medium whitespace-nowrap text-ink transition-colors disabled:cursor-wait",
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
        "inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl px-5 text-[1rem] font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-gold-ink disabled:cursor-wait disabled:opacity-60",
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
  "h-12 w-full rounded-xl border border-ink/25 bg-white px-3.5 text-[max(16px,1rem)] text-ink outline-none placeholder:text-ink-soft/60 focus:border-ink focus:ring-4 focus:ring-gold/30";

export function Label({ htmlFor, children, extra }: { htmlFor: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[0.8rem] text-ink-soft">
      <label htmlFor={htmlFor} className="text-[0.94rem] font-semibold text-ink">{children}</label>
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

/** Two fields side by side where they fit, or one over the other */
export const pairs = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3";

/** Whether there's room for what a screen `px` wide holds, following it as it changes (a computer's window, a tablet turned, bigger words) */
export function useWide(px: number) {
  return useSyncExternalStore(onRoom, () => fits(px), () => false);
}

/** A box over the page (Escape, the X or a tap outside closes it) */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  // Listening before it's drawn, so an Escape right as it opens isn't lost
  useLayoutEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  useEffect(holdPage, []);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto overscroll-contain bg-ink/55 px-4 py-6 backdrop-blur-[2px] room-lg:pl-[19rem]" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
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

let held = 0, before = "";
/**
 * The page behind holds still (can't be scrolled) while something is open over it; the result lets it go.
 * Counted, so it scrolls again once the last one has closed, whichever order they close in.
 */
export function holdPage() {
  if (!held++) { before = document.body.style.overflow; document.body.style.overflow = "hidden"; }
  let mine = true;
  return () => { if (mine && !--held) document.body.style.overflow = before; mine = false; };
}

/**
 * A page over the whole screen (a dish, a night's story, the boards): the page behind it holds still,
 * Tab stays inside, Escape closes it, and closing puts the focus back where it was.
 * open: false while it isn't over the screen, for one that's always drawn.
 */
export function useOverlay(box: RefObject<HTMLElement | null>, onClose: () => void, open = true) {
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      const me = box.current;
      // A question or a window open over it (or in it) takes the keys
      if (!me || [...document.querySelectorAll('[role="alertdialog"],[role="dialog"]')].some((d) => d !== me && me.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab") return;
      const all = [...me.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input,select,summary,[tabindex="0"]')].filter((x) => x.getClientRects().length > 0);
      const i = all.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey ? i <= 0 : i === -1 || i === all.length - 1) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0]?.focus(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [box, onClose, open]);
  useEffect(() => {
    if (!open) return;
    const was = document.activeElement as HTMLElement | null, letGo = holdPage();
    box.current?.focus();
    return () => { letGo(); was?.focus?.({ preventScroll: true }); };
  }, [box, open]);
}

/** Keeps the screen on while a board is up (where the device allows it); asked for again when the app comes back to the front */
export function useStayOn() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null, open = true;
    const stay = () => { if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").then((l) => { if (open) lock = l; else l.release(); }).catch(() => {}); };
    stay();
    document.addEventListener("visibilitychange", stay);
    return () => { open = false; document.removeEventListener("visibilitychange", stay); lock?.release().catch(() => {}); };
  }, []);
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

/* ---------- getting around: a tab's sections, in the address as #menu/specials ---------- */

const GO = "kitchen-go";
/** The tab and section in the address: "#menu/specials" (and older links, "#reservations" or "#promos?view=codes") */
export function readHash() {
  const [path, query] = location.hash.slice(1).split("?");
  const [tab = "", section = ""] = path.split("/");
  return { tab, section: section || new URLSearchParams(query || "").get("view") || "" };
}
let here = location.hash;
/** Sections that open over the screen: once closed, the phone's Back arrow doesn't open them again */
const OVER = /\/(add|setup|door|board|floor)$/;
export function writeHash(tab: string, section = "") {
  const to = `#${tab}${section ? "/" + section : ""}`;
  // A step the phone's Back arrow can undo
  if (to !== location.hash) history[OVER.test(location.hash) ? "replaceState" : "pushState"](null, "", to);
  here = to;
  window.dispatchEvent(new Event(GO));
}
/**
 * The phone's Back arrow, or a link to a screen while the app is open. Something open over the
 * screen closes, and the screen stays; otherwise move shows the tab in the address.
 */
export function onBack(move: (tab: string) => void) {
  const on = () => {
    const over = [...document.querySelectorAll('[role="alertdialog"],[role="dialog"]')].some((d) => d.getClientRects().length);
    if (over && !OVER.test(here)) {
      history.pushState(null, "", here || location.pathname);
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      return;
    }
    here = location.hash;
    move(readHash().tab);
    window.dispatchEvent(new Event(GO));
  };
  window.addEventListener("popstate", on);
  return () => window.removeEventListener("popstate", on);
}

/** The section of a tab that's showing, kept in the address. A section it doesn't have shows the first one */
export function useSection<T extends string>(tab: string, sections: readonly T[], first: T): [T, (s: T) => void] {
  const read = useCallback((): T | null => {
    const h = readHash();
    return h.tab !== tab ? null : sections.includes(h.section as T) ? (h.section as T) : first;
  }, [tab, first]); // eslint-disable-line react-hooks/exhaustive-deps
  const [section, setSection] = useState<T>(() => read() ?? first);
  useEffect(() => {
    const on = () => { const s = read(); if (s) setSection(s); };
    window.addEventListener(GO, on);
    return () => window.removeEventListener(GO, on);
  }, [read]);
  return [section, useCallback((s: T) => { writeHash(tab, s); window.scrollTo({ top: 0 }); }, [tab])];
}

/** The sections of a tab: every one in view, never scrolled off the side */
export function SubTabs<T extends string>({ label, options, value, onChange }: { label: string; options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("grid gap-1 rounded-2xl bg-paper-2 p-1.5 room-sm:flex room-sm:w-fit", options.length === 3 ? "grid-cols-3" : "grid-cols-2", options.length % 2 && options.length > 3 && "*:last:col-span-2")}>
      {options.map((o) => (
        <button
          key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={cn(
            "min-h-12 cursor-pointer rounded-xl px-3 text-[1rem] leading-tight font-semibold text-ink-soft transition-colors hover:text-ink focus-visible:outline-3 focus-visible:outline-gold-ink",
            options.length > 6 ? "room-sm:px-3.5" : "room-sm:px-5", // so many still fit on one line
            value === o.value && "bg-white text-ink shadow-[0_1px_3px_rgb(28_22_18/.18)]"
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Points out a card on the screen just opened: scrolls to the heading with these words (once it has
 * loaded, up to 6 seconds) and rings its card for a moment.
 */
export const pointOut = (title: string) => ring(() => {
  const h = [...document.querySelectorAll<HTMLElement>("main h2")].find((x) => x.textContent?.trim() === title);
  return h && (h.closest<HTMLElement>("section") ?? h);
});
/** The same, for whatever this selector finds */
export const pointAt = (selector: string) => ring(() => document.querySelector<HTMLElement>(selector));
function ring(find: () => HTMLElement | null | undefined) {
  const until = Date.now() + 6000;
  const look = () => {
    const card = find();
    if (!card) { if (Date.now() < until) window.setTimeout(look, 120); return; }
    card.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    card.classList.remove("k-point");
    void card.offsetWidth; // so it plays again
    card.classList.add("k-point");
  };
  window.setTimeout(look, 60);
}
