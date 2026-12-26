/*
 * Menu > Print: menus, the drinks list, tonight's specials, cards for the tables and signs, on 8½ × 11,
 * 8½ × 14 or 11 × 17 paper. Pick what to print and the paper; everything else has a good start and can be
 * changed (what's on it, how it looks, its words). The page on the screen is the page that prints: the
 * dishes, prices, specials and hours in it are the ones on the website right now.
 *
 * Each kind of print is remembered on this device as it was last set; one saved under a name is on every
 * device (worker/src/prints.js).
 */
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { IconBook2, IconCards, IconChevronDown, IconCircleCheck, IconAlertTriangle, IconDeviceFloppy, IconDownload, IconGlass, IconLoader2, IconPrinter, IconSignRight, IconSparkles, IconToolsKitchen2, IconX, IconZoomIn } from "@tabler/icons-react";
import { cardSheet, CODES, cleanSetup, flipOf, inches, isCards, KINDS, PAPERS, sheetOf, SIZES, type Setup } from "@/lib/print-paper.js";
import { cn } from "@/lib/utils";
import type { SavedPrint, State } from "../api";
import { ask } from "../confirm";
import type { Run } from "../KitchenApp";
import { hand } from "../menu-model";
import { Btn, Card, Choice, fieldClass, Label, longDate, Toggle, useOverlay, useWide } from "../ui";
import { weekday } from "../specials-model";
import "./paper.css";
import CardPages from "./CardPages";
import { cardChoices, cardFaces, menuBlocks, sectionKey, sectionsFor, signIdeas, specialsFor } from "./content";
import { useFonts, type Fonts } from "./fonts";
import MenuPages, { type Fit } from "./MenuPages";
import { isTouchApple, printPages, savePdf } from "./output";
import { IN } from "./parts";
import { pagesToPdf } from "./to-pdf";

const WHAT = [
  { kind: "menu", label: "Full menu", note: "Every dish and price", Icon: IconBook2 },
  { kind: "limited", label: "Limited menu", note: "Only the dishes on it", Icon: IconToolsKitchen2 },
  { kind: "drinks", label: "Wine and drinks", note: "Glass and bottle prices", Icon: IconGlass },
  { kind: "specials", label: "Specials", note: "Cards or a page for a night", Icon: IconSparkles },
  { kind: "table", label: "Table cards", note: "Desserts, or any section", Icon: IconCards },
  { kind: "sign", label: "A sign", note: "Hours, closed, your own words", Icon: IconSignRight },
] as const;

/* How each kind was last printed, on this device */
const KEY = "pf-print";
const kept = (): Record<string, unknown> => { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { return {}; } };
const keep = (s: Setup) => { try { localStorage.setItem(KEY, JSON.stringify({ ...kept(), last: s.kind, [s.kind]: s })); } catch { /* for this visit only */ } };

const without = (list: string[], x: string) => list.filter((y) => y !== x);

export default function PrintStudio({ state, run, busy, onPart }: { state: State; run: Run; busy: boolean; onPart: (part: "limited" | "specials") => void }) {
  const [from] = useState(() => hand.print);
  useEffect(() => { hand.print = null; }, []);
  const [s, setS] = useState<Setup>(() => {
    const k = from?.kind ?? String(kept().last ?? "menu"), was = kept()[k] as object | undefined;
    // From Specials: that night, whole, on the size that was tapped
    return cleanSetup(k, from?.card ? { ...was, card: from.card, skip: [] } : was);
  });
  const [picked, setNight] = useState(from?.night ?? state.today);
  const [fit, setFit] = useState<Fit | null>(null);
  const [near, setNear] = useState(false);
  const [err, setErr] = useState("");
  const [working, setWorking] = useState(false);
  const pages = useRef<HTMLDivElement>(null);
  const { fonts, failed, retry } = useFonts();
  const night = picked < state.today ? state.today : picked;

  const set = (x: Partial<Setup>) => { const next = cleanSetup(x.kind ?? s.kind, { ...s, ...x }); setS(next); keep(next); };
  const choose = (kind: string) => { const next = cleanSetup(kind, kept()[kind]); setS(next); keep(next); };
  const cards = isCards(s.kind), sheet = sheetOf(s);

  // What's drawn follows the choices a moment later, so a tap or a letter typed never waits for it
  const shownSetup = useDeferredValue(s), shownNight = useDeferredValue(night);
  const made = useMemo(() => (fonts ? (isCards(shownSetup.kind) ? { faces: cardFaces(shownSetup, state, shownNight, fonts) } : menuBlocks(clean(shownSetup, fonts), state, fonts)) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fonts, shownSetup, shownNight, state.live, state.planned, state.specials, state.soups, state.menu]);
  const ready = !!fonts && !!made, printSetup = fonts ? clean(shownSetup, fonts) : shownSetup;
  const empty = made ? ("faces" in made ? !made.faces.length : !made.blocks.length) : false;
  const title = titleFor(s, night);
  // Nothing prints with words cut off, or while the page is still being drawn
  const stuck = working || fit?.fits === false || shownSetup !== s;

  const print = async (how: "print" | "save") => {
    const els = [...(pages.current?.querySelectorAll<HTMLElement>(".pf-page") ?? [])];
    if (!els.length || !fonts) return;
    setErr("");
    setWorking(true);
    const make = () => pagesToPdf(els, fonts, { title, flip: flipOf(s) });
    try { if (how === "save") await savePdf(make(), title); else await printPages(els, make, title); }
    catch (e) { console.error(e); setErr("That didn't print. Try again, or save it as a PDF."); }
    finally { setWorking(false); }
  };

  const preview = failed ? (
    <div role="alert" className="grid justify-items-start gap-3 p-5"><p className="m-0 text-[1rem] text-tomato-ink">The page couldn't be drawn. Check the connection.</p><Btn kind="light" onClick={retry}>Try again</Btn></div>
  ) : !ready ? <p className="m-0 flex items-center gap-2 p-5 text-[1rem] text-ink-soft"><IconLoader2 className="animate-spin" size={20} aria-hidden="true" /> Getting the page ready…</p>
    : empty ? <Empty s={s} onPart={onPart} />
    : <Preview sheet={sheetOf(shownSetup)} count={cards ? 1 : shownSetup.fold ? 2 : shownSetup.pages} near={near} onNear={setNear}>
        {(shown) => ("faces" in made
          ? <CardPages key="cards" setup={printSetup} faces={made.faces} shown={shown} pagesRef={pages} onFit={setFit} />
          : <MenuPages key="menu" setup={printSetup} blocks={made.blocks} gfPrice={made.gfPrice} shown={shown} pagesRef={pages} onFit={setFit} />)}
      </Preview>;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 room-xl:grid-cols-[minmax(340px,410px)_minmax(0,1fr)] room-xl:grid-rows-[auto_1fr] room-xl:items-start">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Card title="What would you like to print?" hint="The dishes, prices and specials fill in by themselves.">
          <Saved prints={state.prints ?? []} now={s} run={run} busy={busy} onPick={(p) => { const next = cleanSetup(p.setup.kind, p.setup); setS(next); keep(next); }} />
          <div role="radiogroup" aria-label="What to print" className="grid grid-cols-2 gap-2">
            {WHAT.map((w) => (
              <button key={w.kind} type="button" role="radio" aria-checked={s.kind === w.kind} onClick={() => choose(w.kind)}
                className={cn("flex min-h-20 min-w-0 cursor-pointer flex-col items-start gap-1 rounded-xl border px-3.5 py-3 text-left focus-visible:outline-3 focus-visible:outline-gold-ink", s.kind === w.kind ? "border-ink bg-ink text-cream" : "border-ink/20 bg-white text-ink hover:border-ink")}>
                <w.Icon size={24} stroke={1.6} aria-hidden="true" className={s.kind === w.kind ? "text-gold-2" : "text-gold-ink"} />
                <span className="text-[1rem] leading-tight font-semibold">{w.label}</span>
                <span className={cn("text-[.88rem] leading-tight", s.kind === w.kind ? "text-cream/80" : "text-ink-soft")}>{w.note}</span>
              </button>
            ))}
          </div>
          <SaveAs now={s} run={run} busy={busy} />
        </Card>
        {s.kind === "specials" && <Nights state={state} night={night} onPick={setNight} />}
        <Card title="Paper">
          <div role="radiogroup" aria-label="Paper size" className="grid grid-cols-3 gap-2">
            {PAPERS.map((p) => (
              <button key={p.value} type="button" role="radio" aria-checked={s.paper === p.value} onClick={() => set({ paper: p.value })}
                className={cn("flex min-w-0 cursor-pointer flex-col items-center justify-end gap-2 rounded-xl border px-1.5 pt-3 pb-2.5 focus-visible:outline-3 focus-visible:outline-gold-ink", s.paper === p.value ? "border-ink bg-ink text-cream" : "border-ink/20 bg-white text-ink hover:border-ink")}>
                <span aria-hidden="true" className={cn("rounded-[2px] border-2", s.paper === p.value ? "border-gold-2" : "border-gold-ink/60")} style={{ width: p.w * 3.2, height: p.h * 3.2 }} />
                <span className="text-[min(1rem,4.6vw)] leading-tight font-semibold whitespace-nowrap">{p.label}</span>
              </button>
            ))}
          </div>
          {cards ? <CardSize s={s} set={set} /> : (
            <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4">
              <Field label="Pages">
                <Tiles label="Pages" value={s.fold ? "fold" : String(s.pages)} onPick={(v) => set(v === "fold" ? { fold: true } : { fold: false, pages: Number(v), ...(s.fold ? { wide: false } : {}) })}
                  options={[{ value: "1", label: "One side" }, { value: "2", label: "Front and back" }, { value: "fold", label: "Folded in half" }, { value: "4", label: "Two sheets" }]} />
              </Field>
              {!s.fold && <Field label="The page is"><Choice label="The page is" value={s.wide ? "wide" : "tall"} onChange={(v) => set({ wide: v === "wide" })} options={[{ value: "tall", label: "Tall" }, { value: "wide", label: "Wide" }]} /></Field>}
            </div>
          )}
        </Card>
      </div>

      {/* Up close it covers the whole screen: held in place, it would be under the bar at the top */}
      <section aria-label="Preview" className={cn("grid grid-cols-[minmax(0,1fr)] min-w-0 gap-4 room-xl:col-start-2 room-xl:row-span-2 room-xl:row-start-1", !near && "room-xl:sticky room-xl:top-24")}>
        <div className="overflow-hidden rounded-2xl border border-ink/10 bg-white shadow-[var(--k-shadow)]">
          <div className="bg-paper-2">{preview}</div>
          {ready && !empty && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-ink/10 p-5">
              <div className="flex flex-wrap gap-2">
                <Btn className="min-h-14 flex-[1_1_12rem] text-[1.1rem]" disabled={stuck} onClick={() => print("print")}><IconPrinter size={23} stroke={1.8} aria-hidden="true" /> Print</Btn>
                <Btn kind="light" className="min-h-14 flex-[1_1_10rem]" disabled={stuck} onClick={() => print("save")}><IconDownload size={21} stroke={1.7} aria-hidden="true" /> Save as PDF</Btn>
                <Btn kind="light" className="min-h-14 flex-[1_1_10rem]" onClick={() => setNear(true)}><IconZoomIn size={21} stroke={1.7} aria-hidden="true" /> Look closer</Btn>
              </div>
              {err && <p role="alert" className="m-0 text-[1rem] text-tomato-ink">{err}</p>}
              {fit && <Reading fit={fit} s={s} set={set} />}
              {"noPrice" in made && s.prices && made.noPrice.length > 0 && <p className="m-0 text-[.96rem] leading-snug text-gold-ink"><strong className="font-semibold">No price yet, so printed without one:</strong> {made.noPrice.join(", ")}.</p>}
              <How s={s} sheet={sheet} />
            </div>
          )}
        </div>
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {s.kind === "sign" && <SignWords s={s} set={set} state={state} />}
        {s.kind === "table" && <WhichSection s={s} set={set} state={state} />}
        <More title="What's on it" now={contentNow(s)}><Contents s={s} set={set} state={state} night={night} /></More>
        <More title="How it looks" now={lookNow(s)}><Looks s={s} set={set} /></More>
        {s.kind !== "sign" && <More title="Its words" now={s.title || s.note ? "Changed" : "As usual"}><Words s={s} set={set} /></More>}
        <Btn kind="ghost" className="justify-self-start" onClick={async () => { if (await ask({ title: "Start this one over?", body: "Every choice goes back to how it was at first. What you saved under a name stays.", yes: "Yes, start over" })) { const next = cleanSetup(s.kind); setS(next); keep(next); } }}>Start over with the usual look</Btn>
      </div>
    </div>
  );
}

/** Its own words without what can't be printed */
const clean = (s: Setup, fonts: Fonts): Setup => ({ ...s, title: tidy(s.title, fonts), line: tidy(s.line, fonts), note: tidy(s.note, fonts) });
const tidy = (x: string, fonts: Fonts) => Array.from(x.normalize("NFC")).filter((c) => c === "\n" || fonts.sans.map.has(c.codePointAt(0)!)).join("").trim();

/** Its name in the printer's list, and as a file */
const titleFor = (s: Setup, night: string) => {
  const what = s.kind === "menu" ? "menu" : s.kind === "limited" ? "limited menu" : s.kind === "drinks" ? "wine and drinks" : s.kind === "specials" ? `specials ${longDate(night)}` : s.kind === "table" ? "table cards" : `sign ${s.title}`;
  return `Perfetto ${what}, ${PAPERS.find((p) => p.value === s.paper)!.label.replace(" × ", "x").replace(/½/g, ".5")}`;
};

const Field = ({ label, children }: { label: string; children: ReactNode }) => <div><p aria-hidden="true" className="m-0 mb-1.5 text-[.94rem] font-semibold text-ink">{label}</p>{children}</div>;

/** One of a few, two across, each with room for a line under it */
function Tiles({ label, options, value, onPick }: { label: string; options: { value: string; label: string; note?: string }[]; value: string; onPick: (v: string) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-2">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onPick(o.value)}
          className={cn("flex min-h-12 min-w-0 cursor-pointer flex-col justify-center rounded-xl border px-3.5 py-2 text-left focus-visible:outline-3 focus-visible:outline-gold-ink", value === o.value ? "border-ink bg-ink text-cream" : "border-ink/20 bg-white text-ink hover:border-ink")}>
          <span className="text-[1rem] leading-tight font-medium">{o.label}</span>
          {o.note && <span className={cn("mt-0.5 text-[.88rem] leading-tight", value === o.value ? "text-cream/80" : "text-ink-soft")}>{o.note}</span>}
        </button>
      ))}
    </div>
  );
}

/** A card that opens, saying what's chosen in it while it's closed */
function More({ title, now, children }: { title: string; now: string; children: ReactNode }) {
  return (
    <details className="group rounded-2xl border border-ink/10 bg-white shadow-[var(--k-shadow)]">
      <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-5 py-3 focus-visible:outline-3 focus-visible:outline-gold-ink room-md:px-6 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0"><span className="block text-[1.12rem] leading-snug font-semibold text-ink">{title}</span><span className="block text-[.94rem] leading-snug text-ink-soft group-open:hidden">{now}</span></span>
        <IconChevronDown size={22} stroke={1.8} aria-hidden="true" className="shrink-0 text-ink-soft transition-transform group-open:rotate-180" />
      </summary>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-5 pb-5 room-md:px-6">{children}</div>
    </details>
  );
}

type Set = (x: Partial<Setup>) => void;
const listed = (xs: (string | false)[]) => { const t = xs.filter(Boolean).join(", "); return t ? t[0].toUpperCase() + t.slice(1) : ""; };
const contentNow = (s: Setup) => listed([s.kind !== "sign" && (s.prices ? "prices" : "no prices"), s.kind !== "sign" && (s.desc ? "descriptions" : "no descriptions"), s.kind === "menu" && s.specials && "tonight's specials", !!s.qr && "a code to scan", s.skip.length > 0 && `${s.skip.length} left off`]) || "Only your words";
const lookNow = (s: Setup) => listed([s.look, s.ink === "black" ? "black only" : "color", s.frame === "none" ? "no frame" : "framed", s.size < 100 && `words at ${s.size}%`]);

/* ---------- the paper ---------- */

function CardSize({ s, set }: { s: Setup; set: Set }) {
  const about = (card: string) => { const g = cardSheet({ ...s, card }); return `${g.cells.length > 1 ? `${g.cells.length} to a sheet, ` : ""}${inches(g.w)} × ${inches(g.h)}`; };
  return (
    <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4">
      <Field label="Size">
        <Tiles label="Size" value={s.card} onPick={(card) => set({ card })} options={[
          { value: "quarter", label: "Small cards", note: about("quarter") }, { value: "half", label: "Big cards", note: about("half") },
          { value: "tent", label: "Stand on the table", note: about("tent") }, { value: "full", label: "A whole page", note: about("full") }]} />
      </Field>
      {s.card === "full" && <Field label="The page is"><Choice label="The page is" value={s.wide ? "wide" : "tall"} onChange={(v) => set({ wide: v === "wide" })} options={[{ value: "tall", label: "Tall" }, { value: "wide", label: "Wide" }]} /></Field>}
      {(s.card !== "full" || s.kind !== "sign") && (
        <div className="grid divide-y divide-ink/10">
          {s.kind !== "sign" && <Toggle label={s.kind === "specials" ? "One special on each" : "One dish on each"} detail="Instead of all of them together" on={s.each} onChange={(each) => set({ each })} />}
          {s.card !== "full" && <Toggle label={s.card === "tent" ? "Lines to cut and fold" : "Lines to cut along"} on={s.cut} onChange={(cut) => set({ cut })} />}
        </div>
      )}
    </div>
  );
}

function Nights({ state, night, onPick }: { state: State; night: string; onPick: (d: string) => void }) {
  const { nights, onBoardAt } = specialsFor(state), with_ = nights.map((d) => ({ d, names: onBoardAt(d).filter((x) => !x.soldOut).map((x) => x.name) })).filter((x) => x.names.length || x.d === night);
  return (
    <Card title="Which night?">
      <div role="radiogroup" aria-label="Which night" className="grid grid-cols-[minmax(0,1fr)] gap-2">
        {with_.map(({ d, names }) => (
          <button key={d} type="button" role="radio" aria-checked={d === night} onClick={() => onPick(d)} className={cn("min-h-12 cursor-pointer rounded-xl border px-3.5 py-2 text-left focus-visible:outline-3 focus-visible:outline-gold-ink", d === night ? "border-ink bg-ink text-cream" : "border-ink/20 bg-white text-ink hover:border-ink")}>
            <span className="block text-[1rem] leading-tight font-semibold">{d === state.today ? "Tonight" : longDate(d)}</span>
            <span className={cn("block text-[.92rem] leading-snug", d === night ? "text-cream/80" : "text-ink-soft")}>{names.join(", ") || "No specials"}</span>
          </button>
        ))}
      </div>
    </Card>
  );
}

function Empty({ s, onPart }: { s: Setup; onPart: (part: "limited" | "specials") => void }) {
  const [words, part] = s.kind === "limited" ? ["No dishes are on the limited menu yet. Pick them first.", "limited" as const]
    : s.kind === "specials" ? ["No specials to print for this night. Set them first.", "specials" as const]
    : s.kind === "sign" ? ["Type your sign's words, or start from one of the ideas.", null] : ["Nothing is picked to go on it. Choose something under “What's on it”.", null];
  return <div className="grid justify-items-start gap-3 p-5"><p className="m-0 text-[1.04rem] text-ink">{words}</p>{part && <Btn onClick={() => onPart(part)}>{part === "limited" ? "Go to the limited menu" : "Go to Specials"}</Btn>}</div>;
}

/* ---------- the page on the screen ---------- */

/** The pages as big as there's room for; near: over the whole screen, big enough to read */
function Preview({ sheet, count, near, onNear, children }: { sheet: { w: number; h: number }; count: number; near: boolean; onNear: (v: boolean) => void; children: (shown: number) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const wide = useWide(1280);
  useEffect(() => {
    const el = box.current!;
    // A phone's address bar comes and goes as they scroll: the page doesn't change size for that
    const see = () => setRoom((r) => (r.w === el.clientWidth && Math.abs(r.h - window.innerHeight) < 160 ? r : { w: el.clientWidth, h: window.innerHeight }));
    see();
    const watch = new ResizeObserver(see);
    watch.observe(el);
    window.addEventListener("resize", see);
    return () => { watch.disconnect(); window.removeEventListener("resize", see); };
  }, []);
  const close = useRef(() => onNear(false));
  useOverlay(box, close.current, near);
  const across = count > 1 && room.w >= 560 && sheet.w < sheet.h ? 2 : 1, pad = near ? 32 : 40;
  const w = (room.w - pad - 2 - (across - 1) * 24) / across / (sheet.w * IN);
  const shown = near ? Math.max(w, Math.min(1, (room.w - pad) / (sheet.w * IN)), 0.75) : Math.min(1, Math.max(0.1, w), (wide ? Math.max(420, room.h - 330) : Math.max(380, room.h * 0.68)) / (sheet.h * IN));
  return (
    <div ref={box} tabIndex={-1} role={near ? "dialog" : undefined} aria-modal={near || undefined} aria-label={near ? "The page, up close" : undefined} className={cn("relative outline-none", near ? "fixed inset-0 z-40 overflow-auto bg-[#E4DBCB] p-[16px] pt-20" : "overflow-hidden p-[20px]")}>
      {near && <Btn className="fixed top-[calc(1rem+env(safe-area-inset-top))] right-4 z-10 shadow-[0_8px_24px_-10px_rgb(0_0_0/.6)]" onClick={() => onNear(false)}><IconX size={21} aria-hidden="true" /> Close</Btn>}
      {room.w > 0 && children(shown)}
    </div>
  );
}
/** How easy its words are to read, and what would make them bigger */
function Reading({ fit, s, set }: { fit: Fit; s: Setup; set: Set }) {
  const small = !fit.fits || fit.size < 7.5, cards = isCards(s.kind);
  const fixes: [string, Partial<Setup>][] = !small ? [] : ([
    s.size < 100 && ["Use the biggest words", { size: 100 }],
    !cards && !s.fold && s.pages === 1 && ["Print on both sides", { pages: 2 }],
    !fit.fits && !cards && s.wide && !s.fold && ["Turn the page tall", { wide: false }],
    !cards && s.edge !== "narrow" && s.fold && ["Use narrow edges", { edge: "narrow" }],
    s.paper !== "tabloid" && ["Use 11 × 17 paper", { paper: "tabloid" }],
    cards && (s.card === "quarter" || s.card === "tent") && ["Make the cards bigger", { card: "half" }],
    cards && !s.each && s.kind === "table" && ["One dish on each", { each: true }],
    s.desc && s.kind !== "sign" && ["Leave out the descriptions", { desc: false }],
  ].filter(Boolean) as [string, Partial<Setup>][]).slice(0, 3);
  const points = Math.round(fit.size * 2) / 2;
  return (
    <div role="status" className={cn("rounded-xl px-4 py-3", small ? "bg-gold/20" : "bg-paper")}>
      <p className="m-0 flex items-start gap-2 text-[1rem] leading-snug text-ink">
        {small ? <IconAlertTriangle size={21} stroke={1.8} className="mt-px shrink-0 text-gold-ink" aria-hidden="true" /> : <IconCircleCheck size={21} stroke={1.8} className="mt-px shrink-0 text-veg" aria-hidden="true" />}
        <span>{!fit.fits ? "It doesn't all fit on this paper, even with tiny words. Pick one of these:" : small ? <><strong className="font-semibold">Small words ({points} point).</strong> They'd be hard to read in a dim dining room.</> : <><strong className="font-semibold">Easy to read.</strong> The smallest text is {points} point{s.size === 100 ? ", as big as fits" : ""}.</>}</span>
      </p>
      {fixes.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{fixes.map(([label, x]) => <Btn key={label} kind="light" className="min-h-11 px-4" onClick={() => set(x)}>{label}</Btn>)}</div>}
    </div>
  );
}

/** What to pick in the print window */
function How({ s, sheet }: { s: Setup; sheet: { name: string; label: string } }) {
  const flip = flipOf(s), [apple] = useState(isTouchApple);
  return (
    <div className="text-[.96rem] leading-snug text-ink-soft [&_strong]:font-semibold [&_strong]:text-ink">
      <p className="m-0">
        {apple ? <>Tap Print, then <strong>Print</strong> in the list that opens. Paper: <strong>{sheet.label}{s.paper !== "letter" && ` (${sheet.name})`}</strong></>
          : <>In the print window: paper <strong>{sheet.label} ({sheet.name})</strong>, margins <strong>None</strong>, scale <strong>100%</strong></>}
        {flip && <>, <strong>both sides, flip on the {flip} edge</strong></>}.
        {s.fold && " Then fold it in half, with the cover on the outside."}
        {isCards(s.kind) && s.card === "tent" && " Cut down the middle, then fold each one in half so it stands."}
      </p>
      {s.paper === "tabloid" && <p className="mt-1.5 mb-0">Most office printers can't take 11 × 17 paper. A print shop can print the PDF.</p>}
    </div>
  );
}

/* ---------- the choices ---------- */

function Contents({ s, set, state, night }: { s: Setup; set: Set; state: State; night: string }) {
  const cards = isCards(s.kind), tick = (key: string, on: boolean) => set({ skip: on ? without(s.skip, key) : [...s.skip, key] });
  const codes = CODES.filter((c) => c.value !== "reserve" || state.live.reservations);
  const choices = cards ? cardChoices(s, state, night) : [];
  return (
    <>
      {!cards && (
        <Field label="Sections and dishes">
          <ul className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-2 p-0">
            {sectionsFor(s.kind, state.live).map((sec) => {
              const key = sectionKey(sec.id), on = !s.skip.includes(key), off = sec.items.filter((it) => s.skip.includes(it.id!)).length;
              return (
                <li key={sec.id} className="rounded-xl border border-ink/15">
                  <Tick label={sec.title} on={on} onChange={(v) => tick(key, v)} big />
                  {on && (
                    <details className="group/d border-t border-ink/10">
                      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3.5 text-[.94rem] text-ink-soft focus-visible:outline-3 focus-visible:outline-gold-ink [&::-webkit-details-marker]:hidden"><span>{off ? `${sec.items.length - off} of ${sec.items.length} dishes` : `All ${sec.items.length} dishes`}<span className="sr-only">, {sec.title}</span></span><IconChevronDown size={18} aria-hidden="true" className="group-open/d:rotate-180" /></summary>
                      <div className="pb-1.5">{sec.items.map((it) => <Tick key={it.id} label={it.name} on={!s.skip.includes(it.id!)} onChange={(v) => tick(it.id!, v)} />)}</div>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        </Field>
      )}
      {choices.length > 1 && <Field label={s.kind === "specials" ? "Specials" : "Dishes"}><div className="rounded-xl border border-ink/15 py-1">{choices.map((x) => <Tick key={x.key} label={x.name} on={!s.skip.includes(x.key)} onChange={(v) => tick(x.key, v)} />)}</div></Field>}
      {s.kind !== "sign" && (
        <div className="grid divide-y divide-ink/10">
          {(s.kind === "menu" || s.kind === "limited") && <Toggle label="Tonight's specials" detail="At the top, with the soup of the day" on={s.specials} onChange={(specials) => set({ specials })} />}
          <Toggle label="Prices" on={s.prices} onChange={(prices) => set({ prices })} />
          <Toggle label="Descriptions" on={s.desc} onChange={(desc) => set({ desc })} />
          {!cards && <Toggle label="Vegetarian, gluten-free and favorite marks" on={s.marks} onChange={(marks) => set({ marks })} />}
          {!cards && <Toggle label="The small print" detail="What comes with a dish, the 18% gratuity, cards accepted" on={s.terms} onChange={(terms) => set({ terms })} />}
          {!cards && <Toggle label="Address, phone and hours" on={s.info} onChange={(info) => set({ info })} />}
          {!cards && <Toggle label="A note about catering" detail="Only where a column would end short" on={s.catering} onChange={(catering) => set({ catering })} />}
          {s.kind === "specials" && <Toggle label="The date" on={s.date} onChange={(date) => set({ date })} />}
          {s.kind === "specials" && <Toggle label="What they come with" on={s.extras} onChange={(extras) => set({ extras })} />}
          {s.kind === "specials" && <Toggle label="The soup of the day" detail="Tonight's cards only" on={s.soup} onChange={(soup) => set({ soup })} />}
        </div>
      )}
      <div>
        <Label htmlFor="print-qr">A code to scan with a phone</Label>
        <select id="print-qr" value={s.qr} onChange={(e) => set({ qr: e.target.value })} className={fieldClass}>{codes.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
      </div>
    </>
  );
}

function Tick({ label, on, onChange, big }: { label: string; on: boolean; onChange: (v: boolean) => void; big?: boolean }) {
  return (
    <label className={cn("flex cursor-pointer items-center gap-3 px-3.5 text-ink", big ? "min-h-12 text-[1.02rem] font-semibold" : "min-h-11 text-[1rem]")}>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="size-6 shrink-0 cursor-pointer accent-[var(--gold-ink)]" /> <span className="min-w-0">{label}</span>
    </label>
  );
}

function Looks({ s, set }: { s: Setup; set: Set }) {
  const cards = isCards(s.kind);
  return (
    <>
      <Field label="Style"><Tiles label="Style" value={s.look} onPick={(look) => set({ look })} options={[{ value: "classic", label: "Classic", note: "Like the website" }, { value: "modern", label: "Modern", note: "Plain and clean" }, { value: "trattoria", label: "Trattoria", note: "Bands of color" }]} /></Field>
      <Field label="Ink"><Choice label="Ink" value={s.ink} onChange={(ink) => set({ ink })} options={[{ value: "color", label: "Color" }, { value: "black", label: "Black only" }]} /></Field>
      <Field label="Frame"><Choice label="Frame" value={s.frame} onChange={(frame) => set({ frame })} options={[{ value: "none", label: "None" }, { value: "line", label: "One line" }, { value: "double", label: "Two lines" }]} /></Field>
      <Field label={cards ? "The name at the top" : "The heading"}><Choice label={cards ? "The name at the top" : "The heading"} value={cards && s.heading === "small" ? "big" : s.heading} onChange={(heading) => set({ heading })} options={cards ? [{ value: "big", label: "Perfetto" }, { value: "none", label: "None" }] : [{ value: "big", label: "Big" }, { value: "small", label: "Small" }, { value: "none", label: "None" }]} /></Field>
      {!cards && <Field label="Columns"><Choice label="Columns" value={s.columns} onChange={(columns) => set({ columns })} options={[{ value: 0, label: "Best fit" }, { value: 1, label: "1" }, { value: 2, label: "2" }, { value: 3, label: "3" }]} /></Field>}
      {!cards && <Field label="Edges"><Choice label="Edges" value={s.edge} onChange={(edge) => set({ edge })} options={[{ value: "narrow", label: "Narrow" }, { value: "normal", label: "Normal" }, { value: "wide", label: "Wide" }]} /></Field>}
      <Field label="Size of the words">
        <div className="flex items-center gap-3">
          <Btn kind="light" className="min-w-14 px-0 text-[1.2rem]" disabled={s.size <= SIZES.min} onClick={() => set({ size: s.size - SIZES.step })} aria-label="Smaller words">A−</Btn>
          <p role="status" className="m-0 flex-1 text-center text-[1rem] font-medium text-ink">{s.size === 100 ? "As big as fits" : `${s.size}% of that`}</p>
          <Btn kind="light" className="min-w-14 px-0 text-[1.2rem]" disabled={s.size >= SIZES.max} onClick={() => set({ size: s.size + SIZES.step })} aria-label="Bigger words">A+</Btn>
        </div>
      </Field>
    </>
  );
}

function Words({ s, set }: { s: Setup; set: Set }) {
  const cards = isCards(s.kind);
  return (
    <>
      <div><Label htmlFor="print-title">Title</Label><input id="print-title" value={s.title} maxLength={60} onChange={(e) => set({ title: e.target.value })} placeholder={cards ? "The usual one" : s.kind === "menu" ? "None (or New Year's Eve Menu)" : "None"} className={fieldClass} /></div>
      {!cards && (s.heading === "big" || s.fold) && <div><Label htmlFor="print-line">Small line above the name</Label><input id="print-line" value={s.line} maxLength={80} onChange={(e) => set({ line: e.target.value })} className={fieldClass} /></div>}
      <div><Label htmlFor="print-note">Message at the bottom</Label><textarea id="print-note" value={s.note} maxLength={400} rows={3} onChange={(e) => set({ note: e.target.value })} placeholder="Happy holidays from our family to yours!" className={cn(fieldClass, "h-auto py-2.5 leading-snug")} /></div>
    </>
  );
}

function SignWords({ s, set, state }: { s: Setup; set: Set; state: State }) {
  return (
    <Card title="What it says">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Field label="Start from"><div className="flex flex-wrap gap-2">{signIdeas(state).map((x) => <Btn key={x.label} kind="light" className="min-h-11 px-4" onClick={() => set({ title: x.title, message: x.message })}>{x.label}</Btn>)}</div></Field>
        <div><Label htmlFor="print-title">Big words</Label><input id="print-title" value={s.title} maxLength={60} onChange={(e) => set({ title: e.target.value })} className={fieldClass} /></div>
        <div><Label htmlFor="print-message">Under them</Label><textarea id="print-message" value={s.message} maxLength={600} rows={5} onChange={(e) => set({ message: e.target.value })} className={cn(fieldClass, "h-auto py-2.5 leading-snug")} /></div>
      </div>
    </Card>
  );
}

function WhichSection({ s, set, state }: { s: Setup; set: Set; state: State }) {
  return (
    <Card title="Which part of the menu?">
      <label htmlFor="print-section" className="sr-only">Which part of the menu</label>
      <select id="print-section" value={s.section} onChange={(e) => set({ section: e.target.value, skip: [] })} className={fieldClass}>{sectionsFor("table", state.live).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select>
    </Card>
  );
}

/* ---------- saved under a name ---------- */

function Saved({ prints, now, run, busy, onPick }: { prints: SavedPrint[]; now: Setup; run: Run; busy: boolean; onPick: (p: SavedPrint) => void }) {
  const same = (p: SavedPrint) => JSON.stringify(cleanSetup(p.setup.kind, p.setup)) === JSON.stringify(now);
  const known = prints.filter((p) => KINDS.includes(p.setup.kind));
  if (!known.length) return null;
  return (
    <div className="mb-5 grid grid-cols-[minmax(0,1fr)] gap-2">
      <p className="m-0 text-[.94rem] font-semibold text-ink" id="your-prints">Your saved ones</p>
      <ul aria-labelledby="your-prints" className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-2 p-0">
        {known.map((p) => (
          <li key={p.id} className={cn("flex items-stretch rounded-xl border", same(p) ? "border-ink bg-paper" : "border-ink/20 bg-white")}>
            <button type="button" onClick={() => onPick(p)} aria-current={same(p) || undefined} className="min-h-12 min-w-0 flex-1 cursor-pointer rounded-xl px-3.5 py-2 text-left focus-visible:outline-3 focus-visible:outline-gold-ink">
              <span className="block truncate text-[1rem] leading-tight font-semibold text-ink">{p.name}</span>
              <span className="block text-[.9rem] leading-tight text-ink-soft">{WHAT.find((w) => w.kind === p.setup.kind)?.label}, {PAPERS.find((x) => x.value === cleanSetup(p.setup.kind, p.setup).paper)?.label}</span>
            </button>
            <button type="button" disabled={busy} aria-label={`Remove ${p.name}`} onClick={async () => { if (await ask({ title: `Remove “${p.name}”?`, body: "It goes from every device. The menu itself isn't changed.", yes: "Yes, remove it" })) run({ action: "print.remove", id: p.id }); }} className="grid w-12 shrink-0 cursor-pointer place-items-center rounded-xl text-ink-soft hover:text-ink focus-visible:outline-3 focus-visible:outline-gold-ink"><IconX size={19} aria-hidden="true" /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SaveAs({ now, run, busy }: { now: Setup; run: Run; busy: boolean }) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  if (!naming) return <Btn kind="ghost" className="mt-3 justify-self-start px-2" onClick={() => setNaming(true)}><IconDeviceFloppy size={20} stroke={1.7} aria-hidden="true" /> Save this setup for next time</Btn>;
  return (
    <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (name.trim() && (await run({ action: "print.save", name, setup: now }))) { setNaming(false); setName(""); } }}>
      <div className="min-w-0 flex-[1_1_10rem]"><Label htmlFor="print-name">Name it</Label><input id="print-name" autoFocus value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Dining room menu" className={fieldClass} /></div>
      <Btn type="submit" disabled={busy || !name.trim()}>Save</Btn><Btn kind="ghost" onClick={() => setNaming(false)}>Never mind</Btn>
    </form>
  );
}
