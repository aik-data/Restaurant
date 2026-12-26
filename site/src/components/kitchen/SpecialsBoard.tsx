/*
 * The specials board, as customers read it: Board draws it (on a chalkboard, or like a paper menu) with
 * its words as big as the space allows. It's the picture beside the specials as they're set (SpecialsTab),
 * the whole screen of a TV or tablet by the door (BoardScreen, at #menu/board), and what's printed: one
 * big page, or four small cards for the tables. It only ever says what's running and what's sold out.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { IconChalkboard, IconFileText, IconX } from "@tabler/icons-react";
import { D } from "@/lib/data";
import { comesWithText } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";
import { priceText, printSheet } from "./print";
import { useOverlay, useStayOn } from "./ui";

/** One special on the board. extra: what it comes with and can have added, in words */
export type OnBoard = { key: string; name: string; desc: string; price: number | null; extra: string; soldOut?: boolean };
export type Look = "chalk" | "paper";

const orList = (xs: string[]) => (xs.length > 1 ? xs.slice(0, -1).join(", ") + " or " + xs.at(-1) : xs[0] || "");
/** "Comes with garlic bread and a house salad or soup · add chicken or shrimp" */
export const extraText = (sides: boolean, addOns: string[]) =>
  [sides ? `Comes with ${comesWithText(D)}` : "", addOns.length ? `add ${orList(addOns.map((x) => x.toLowerCase()))}` : ""].filter(Boolean).join(" · ").replace(/^a/, "A");

/**
 * The biggest size for the words (--fit, in px) at which all of them fit the box: worked out by trying,
 * and again when the box changes size, its words do, or the fonts arrive.
 */
function useFit(box: RefObject<HTMLElement | null>, words: string, min: number, max: number) {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !max) return; // max 0: the size it's given
    const fit = () => {
      let lo = min, hi = max;
      for (let i = 0; i < 10; i++) {
        const size = i === 9 ? lo : (lo + hi) / 2;
        el.style.setProperty("--fit", `${size}px`);
        if (el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1) lo = size; else hi = size;
      }
      el.style.setProperty("--fit", `${lo}px`);
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    document.fonts?.ready.then(fit).catch(() => {});
    return () => watch.disconnect();
  }, [box, words, min, max]);
}

/** A line drawn by hand, with a turn in the middle */
const Flourish = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 240 16" className={className} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M3 9c28-3 58 1 88-1 9-.7 14-5 21-5 6 0 9 4 9 6.500 0 2.500-2 4-4 4s-3.600-1.500-3.600-3.300c0-3 4-6.200 9.600-6.200 7 0 12 4 21 4.600 30 1.800 60-1.600 93 .8" />
  </svg>
);

/**
 * The board. fill: its words grow to fill the space it's given (a screen, a page); otherwise it's as tall
 * as its words. title: "Tonight's specials"; when: the date under it; soup: tonight's soup, if any.
 */
export function Board({ title, when, items, soup, look = "chalk", fill, empty = "No specials yet", className }: {
  title: string; when: string; items: OnBoard[]; soup?: string; look?: Look; fill?: { min: number; max: number; columns: number }; empty?: string; className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const words = JSON.stringify([title, when, items, soup, look, fill?.columns]);
  useFit(box, words, fill?.min ?? 0, fill?.max ?? 0);
  const chalk = look === "chalk";
  // Every special comes with the same thing: said once, at the bottom
  const same = items.length > 1 && items[0].extra && items.every((x) => x.extra === items[0].extra) ? items[0].extra : "";
  const quiet = chalk ? "text-cream/75" : "text-ink-soft", gold = chalk ? "text-gold-2" : "text-gold-ink";
  return (
    <div className={cn("relative flex", chalk ? "rounded-[1.1em] bg-[linear-gradient(135deg,#8A5F38,#5D3E22_45%,#7A5230)] p-[.75em] shadow-[var(--k-shadow)]" : "bg-[#FFFDF8]", className)}>
      <div className={cn("relative flex min-w-0 flex-1 overflow-hidden", chalk
        ? "rounded-[.5em] bg-[#262B28] bg-[radial-gradient(90%_60%_at_20%_15%,rgb(255_255_255/.07),transparent_70%),radial-gradient(70%_50%_at_85%_80%,rgb(255_255_255/.06),transparent_70%),linear-gradient(100deg,transparent_40%,rgb(255_255_255/.035)_50%,transparent_60%)] text-cream shadow-[inset_0_0_2.5em_rgb(0_0_0/.55)]"
        : "text-ink")}>
        {!chalk && <span aria-hidden="true" className="pointer-events-none absolute inset-[.7em] border border-gold after:absolute after:inset-[.25em] after:border after:border-gold/50 after:content-['']" />}
        <div ref={box} style={fill ? undefined : { ["--fit" as string]: "1.62em" }}
          className={cn("flex min-w-0 flex-1 flex-col items-center overflow-hidden text-center *:shrink-0", fill ? "h-full justify-center px-[calc(var(--fit)*1.1)] py-[calc(var(--fit)*.9)]" : "px-[1.6em] py-[1.9em]")}>
          <p className={cn("m-0 font-display text-[length:calc(var(--fit)*.78)] leading-none italic", gold)}>Perfetto</p>
          <p className="m-0 mt-[calc(var(--fit)*.28)] font-display text-[length:calc(var(--fit)*1.28)] leading-none font-light text-balance">{title}</p>
          <p className={cn("m-0 mt-[calc(var(--fit)*.3)] text-[length:max(calc(var(--fit)*.36),.8rem)] leading-none font-medium tracking-[.06em]", quiet)}>{when}</p>
          <Flourish className={cn("mt-[calc(var(--fit)*.35)] h-[calc(var(--fit)*.46)] w-[calc(var(--fit)*7)]", gold)} />
          {items.length ? (
            <ul className={cn("m-0 mt-[calc(var(--fit)*.55)] grid w-full list-none gap-x-[calc(var(--fit)*1.6)] gap-y-[calc(var(--fit)*.75)] p-0", fill && fill.columns > 1 && items.length > 3 ? "grid-cols-2" : "grid-cols-[minmax(0,1fr)]")}>
              {items.map((x, i) => (
                <li key={x.key} className={cn("min-w-0", fill && fill.columns > 1 && items.length > 3 && items.length % 2 && i === items.length - 1 && "col-span-2")}>
                  <p className={cn("m-0 font-display text-[length:var(--fit)] leading-[1.08] text-balance italic", x.soldOut && "opacity-60")}>
                    <span className={cn(x.soldOut && "line-through decoration-[.06em]")}>{x.name}</span>{" "}
                    {x.soldOut ? <strong className={cn("ml-[.2em] inline-block -rotate-3 rounded-[.2em] border-[.05em] px-[.35em] py-[.1em] font-sans text-[.46em] font-semibold not-italic align-[.25em]", chalk ? "border-cream text-cream" : "border-tomato-ink text-tomato-ink")}>Sold out</strong>
                      : x.price != null && <span className={cn("ml-[.15em] font-sans text-[.8em] font-medium whitespace-nowrap not-italic tabular-nums", gold)}>{priceText(x.price)}</span>}
                  </p>
                  {x.desc && !x.soldOut && <p className={cn("m-0 mx-auto mt-[calc(var(--fit)*.18)] max-w-[34em] text-[length:max(calc(var(--fit)*.5),.8rem)] leading-[1.35] text-pretty", chalk ? "text-cream/90" : "text-ink")}>{x.desc}</p>}
                  {x.extra && !same && !x.soldOut && <p className={cn("m-0 mx-auto mt-[calc(var(--fit)*.12)] max-w-[34em] text-[length:max(calc(var(--fit)*.42),.8rem)] leading-[1.35] text-pretty", quiet)}>{x.extra}</p>}
                </li>
              ))}
            </ul>
          ) : <p className={cn("m-0 my-[calc(var(--fit)*1.1)] font-display text-[length:calc(var(--fit)*.9)] italic", quiet)}>{empty}</p>}
          {(same || soup) && (
            <div className={cn("mt-[calc(var(--fit)*.75)] text-[length:max(calc(var(--fit)*.44),.8rem)] leading-[1.4]", quiet)}>
              {same && <p className="m-0 text-pretty">{same}</p>}
              {soup && <p className="m-0 mt-[.35em]">Soup of the day: <span className={cn("font-semibold", chalk ? "text-cream" : "text-ink")}>{soup}</span></p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const LOOK_KEY = "pf-board";
const LOOKS = [{ value: "chalk", label: "Chalkboard", Icon: IconChalkboard }, { value: "paper", label: "Paper menu", Icon: IconFileText }] as const;

/**
 * The board over the whole screen, for a TV or tablet where customers can see it. It keeps up with the
 * app (a special that sells out is crossed off by itself), and its buttons get out of the way until
 * the screen is touched.
 */
export function BoardScreen({ title, when, items, soup, onClose }: { title: string; when: string; items: OnBoard[]; soup?: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [look, setLook] = useState<Look>(() => { try { return localStorage.getItem(LOOK_KEY) === "paper" ? "paper" : "chalk"; } catch { return "chalk"; } });
  const [busy, setBusy] = useState(true); // the buttons show
  const [size, setSize] = useState(() => [window.innerWidth, window.innerHeight]);
  useOverlay(box, onClose);
  useStayOn();
  useEffect(() => {
    let id = 0;
    const touched = () => { setBusy(true); window.clearTimeout(id); id = window.setTimeout(() => setBusy(false), 5000); };
    const sized = () => setSize([window.innerWidth, window.innerHeight]);
    touched();
    for (const e of ["pointermove", "pointerdown", "keydown"]) window.addEventListener(e, touched);
    window.addEventListener("resize", sized);
    return () => { window.clearTimeout(id); for (const e of ["pointermove", "pointerdown", "keydown"]) window.removeEventListener(e, touched); window.removeEventListener("resize", sized); };
  }, []);
  const pick = (l: Look) => { setLook(l); try { localStorage.setItem(LOOK_KEY, l); } catch { /* for this visit only */ } };
  const button = "inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl px-4 text-[1rem] font-semibold focus-visible:outline-3 focus-visible:outline-gold";
  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Specials board" className={cn("fixed inset-0 z-40 bg-[#14100D] outline-none", !busy && "cursor-none")}>
      <Board title={title} when={when} items={items} soup={soup} look={look} empty="Ask us what's good tonight"
        fill={{ min: 14, max: Math.min(size[0] / 9, size[1] / 7), columns: size[0] > size[1] ? 2 : 1 }} className={cn("size-full", look === "chalk" && "rounded-none p-[clamp(.6rem,1.6vmin,1.5rem)] shadow-none")} />
      <div className={cn("absolute top-[calc(1rem+env(safe-area-inset-top))] right-[calc(1rem+env(safe-area-inset-right))] flex flex-wrap justify-end gap-2 rounded-2xl bg-[#14100D]/90 p-2 text-cream transition-opacity duration-500 has-focus-visible:opacity-100", !busy && "opacity-0")}>
        <div role="radiogroup" aria-label="Look" className="flex gap-1">
          {LOOKS.map((l) => <button key={l.value} type="button" role="radio" aria-checked={look === l.value} onClick={() => pick(l.value)} className={cn(button, look === l.value ? "bg-cream text-ink" : "hover:bg-white/10")}><l.Icon size={20} stroke={1.7} aria-hidden="true" /><span className="tight-sm:sr-only">{l.label}</span></button>)}
        </div>
        <button type="button" onClick={onClose} className={cn(button, "border border-cream/30 hover:border-cream")}><IconX size={22} aria-hidden="true" /> Close<span className="sr-only"> the board</span></button>
      </div>
    </div>
  );
}

/** On paper: one big page for the door, or four small cards to cut out for the tables (both sized for the paper) */
export function printSpecials(board: { title: string; when: string; items: OnBoard[]; soup?: string }, as: "page" | "cards") {
  const items = board.items.filter((x) => !x.soldOut);
  const one = (className: string, min: number, max: number) => <Board {...board} items={items} look="paper" fill={{ min, max, columns: 1 }} className={className} />;
  printSheet(as === "page"
    ? <div className="h-[246mm] w-full text-[13pt]">{one("size-full", 12, 64)}</div>
    : <div className="grid h-[246mm] w-full grid-cols-2 grid-rows-2 text-[8pt]">{[0, 1, 2, 3].map((i) => <div key={i} className={cn("min-h-0 min-w-0 p-[3mm]", i % 2 === 0 && "border-r border-dashed border-black/40", i < 2 && "border-b border-dashed border-black/40")}>{one("size-full", 7, 30)}</div>)}</div>);
}
