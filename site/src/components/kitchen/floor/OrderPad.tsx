/*
 * The order pad, over the dining room: a server takes a table's order. Tap who it's for, tap the dish;
 * a dish with choices asks for them (Choices.tsx). Then one page to read back: what the kitchen makes
 * and what the server makes. Sending saves it as the table's check in Clover, to pay on the Flex, and
 * prints the kitchen's part (worker/src/pad.js). The order is kept on the device until it goes (draft.ts).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { IconArrowLeft, IconCheck, IconPlus, IconSearch, IconSend, IconToolsKitchen2, IconUser, IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { tableName } from "@/lib/floor.js";
import { priceText, slug } from "@/lib/menu-live.js";
import { cookWords, guestWords, isStarter, lineWords, MAX_GUESTS, MAX_LINES, missing, oneTap, serverList, startersFirst } from "@/lib/pad.js";
import type { Check, FloorScreen, PadItem, PadLine, PadMenu, Ticket } from "../api";
import { Btn, fieldClass, useOverlay, useWide } from "../ui";
import Choices, { Count } from "./Choices";
import { shortId, useDraft } from "./draft";
import type { Full } from "./Room";
import type { Act } from "./useFloor";
import { Thing } from "./YourList";

type Row = { item: PadItem; line: PadLine; maker: PadItem["maker"] };
/** Whose order it is: the party that sat down, or the check it's added to */
export const draftId = (t: Full) => (t.seat?.kind === "seated" ? t.seat.at : t.checks.find((c) => !c.paid)?.id ?? t.key);
const blank = (item: PadItem, guest: number): PadLine => ({ k: shortId(), id: item.id, name: item.name, qty: 1, guest, size: item.sizes?.length === 1 ? item.sizes[0].label : "", side: "", dressing: "", addOns: [], gf: false, picks: [], note: "" });
const same = (a: PadLine, b: PadLine) => a.id === b.id && a.guest === b.guest && [a, b].every((l) => !l.note && !l.addOns.length && !l.gf && !l.side && !l.dressing && !l.picks.length) && a.size === b.size;

export default function OrderPad({ t, s, menu, menuError, act, busy, onClose, onSent }: {
  t: Full; s: FloorScreen; menu: PadMenu | null; menuError: string; act: Act; busy: boolean; onClose: () => void; onSent: (ticket: Ticket | null, warn: string) => void;
}) {
  const wide = useWide(880), box = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null);
  const [id] = useState(() => draftId(t)), { draft, change, clear } = useDraft(id);
  const [view, setView] = useState<"menu" | "order" | "review">("menu");
  const [section, setSection] = useState(""), [find, setFind] = useState("");
  const [guest, setGuest] = useState(0), [extra, setExtra] = useState(0);
  const [open, setOpen] = useState<{ item: PadItem; line: PadLine; editing: boolean } | null>(null);
  const back = () => (view === "menu" ? onClose() : setView("menu"));
  useOverlay(box, back);
  useEffect(() => { body.current?.scrollTo(0, 0); }, [view, section]);
  useEffect(() => { if (wide && view === "order") setView("menu"); }, [wide, view]);

  const byId = useMemo(() => new Map((menu?.sections ?? []).flatMap((x) => x.items.map((i) => [i.id, i] as const))), [menu]);
  const lines = draft?.lines ?? [], rows = lines.flatMap((line): Row[] => { const item = byId.get(line.id); return item ? [{ item, line, maker: item.maker }] : []; });
  // Off the menu, sold out or changed since it was tapped: said on its line, and it has to be fixed first
  const wrong = (l: PadLine) => { const item = byId.get(l.id); return !item ? "Not on the menu anymore" : item.soldOut ? "Sold out" : missing(item, l).length ? `Pick the ${missing(item, l).join(" and ")}` : ""; };
  const stop = lines.some(wrong), n = lines.reduce((sum, l) => sum + l.qty, 0);
  const onto = [...t.checks].filter((c) => !c.paid && !c.register).sort((a, b) => Number(b.pad) - Number(a.pad) || a.at.localeCompare(b.at))[0] as Check | undefined;
  const party = t.seat?.kind === "seated" ? t.seat.party : 0;
  const guests = Math.min(MAX_GUESTS, Math.max(party || 2, extra, ...lines.map((l) => l.guest)));
  const name = tableName(t.tables);

  const add = (item: PadItem) => {
    const line = blank(item, guest);
    if (!oneTap(item) && missing(item, line).length) { setOpen({ item, line, editing: false }); return; }
    change((d) => (d.lines.some((l) => same(l, line)) ? { lines: d.lines.map((l) => (same(l, line) ? { ...l, qty: Math.min(20, l.qty + 1) } : l)) } : { lines: [...d.lines, line].slice(0, MAX_LINES) }));
  };
  const save = (line: PadLine) => { change((d) => ({ lines: d.lines.some((l) => l.k === line.k) ? d.lines.map((l) => (l.k === line.k ? line : l)) : [...d.lines, line].slice(0, MAX_LINES) })); setOpen(null); };
  const remove = (k: string) => { change((d) => ({ lines: d.lines.filter((l) => l.k !== k), hold: d.hold.filter((x) => x !== k) })); setOpen(null); };
  const send = async () => {
    const d = draft!;
    const r = await act({ action: "order", key: d.key, table: t.key, party, order: onto?.id, lines: d.lines, allergy: d.allergy, note: d.note, hold: d.hold });
    if (!r) return;
    clear();
    const mine = onto ? r.checks.find((c) => c.id === onto.id) : r.checks.filter((c) => c.tables.some((x) => t.tables.includes(x))).at(-1);
    const had = new Set(s.tickets.map((x) => x.id));
    onSent(r.tickets.filter((x) => x.order === mine?.id && !had.has(x.id)).at(-1) ?? null, r.warn ?? "");
  };

  const head = (
    <header className="flex items-center gap-3 border-b border-ink/12 bg-white px-3 py-2.5 room-md:px-5">
      {view !== "menu" && <button type="button" onClick={() => setView("menu")} className="inline-flex min-h-12 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-ink/20 bg-white px-3.5 text-[1.05rem] font-semibold hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink"><IconArrowLeft size={22} aria-hidden="true" /> Menu</button>}
      <div className="min-w-0 flex-1"><h2 className="m-0 truncate font-sans text-[1.4rem] leading-tight font-bold">{view === "review" && <span className="tight-sm:sr-only">Read it back: </span>}{name}</h2><p className="m-0 truncate text-[1rem] leading-snug text-ink-soft tight-sm:hidden">{onto ? "Adding to their check" : "New order"}{party > 0 && `, ${party} ${party === 1 ? "guest" : "guests"}`}</p></div>
      <button type="button" onClick={onClose} className="inline-flex min-h-12 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-ink/20 bg-white px-3.5 text-[1.05rem] font-semibold hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink"><IconX size={22} aria-hidden="true" /> <span className={cn(view !== "menu" && "tight-sm:sr-only")}>{lines.length ? "Finish later" : "Close"}</span></button>
    </header>
  );

  const sections = menu?.sections ?? [], at = sections.find((x) => x.id === section) ?? sections[0];
  const words = slug(find), hits = words ? sections.flatMap((x) => x.items).filter((i) => words.split("-").every((w) => slug(i.name).includes(w))) : null;
  const tile = (i: PadItem) => {
    const has = lines.filter((l) => l.id === i.id).reduce((sum, l) => sum + l.qty, 0);
    return (
      <li key={i.id}>
        <button type="button" disabled={i.soldOut} onClick={() => add(i)} className={cn("relative flex h-full min-h-22 w-full cursor-pointer flex-col justify-between gap-1.5 rounded-2xl border-2 bg-white px-3.5 py-3 text-left transition-[border-color,transform] active:scale-[.97] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-gold-ink disabled:cursor-not-allowed disabled:bg-paper-2 motion-reduce:active:scale-100", has ? "border-gold-ink" : "border-ink/12 hover:border-ink")}>
          <span className={cn("block text-[1.12rem] leading-tight font-semibold break-words", i.soldOut && "text-ink-soft")}>{i.name}</span>
          <span className="flex items-baseline justify-between gap-2 text-[1rem] text-ink-soft tabular-nums">{i.soldOut ? <strong className="text-tomato-ink">Sold out</strong> : <span>{i.sizes ? i.sizes.map((z) => priceText(z.price)).join(" / ") : priceText(i.price)}</span>}</span>
          {has > 0 && <span className="absolute right-2.5 bottom-2.5 grid h-8 min-w-8 place-items-center rounded-full bg-gold-ink px-1.5 text-[1.05rem] font-bold text-white"><span className="sr-only">On the order: </span>{has}</span>}
        </button>
      </li>
    );
  };
  const who = (
    <div role="radiogroup" aria-label="Who is it for?" data-slides="" className="flex items-center gap-2 overflow-x-auto p-1">
      {Array.from({ length: guests + 1 }, (_, g) => (
        <button key={g} type="button" role="radio" aria-checked={guest === g} onClick={() => setGuest(g)} className={cn("inline-flex min-h-13 min-w-13 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border-2 px-3 text-[1.1rem] font-semibold whitespace-nowrap focus-visible:outline-3 focus-visible:outline-gold-ink", guest === g ? "border-gold-ink bg-gold text-[#1A120B]" : "border-ink/20 bg-white hover:border-ink")}>
          {g ? <><IconUser size={20} stroke={2} aria-hidden="true" /><span className="sr-only">Guest </span>{g}</> : "Whole table"}
        </button>
      ))}
      {guests < MAX_GUESTS && <button type="button" aria-label="One more guest" onClick={() => { setExtra(guests + 1); setGuest(guests + 1); }} className="grid size-13 shrink-0 cursor-pointer place-items-center rounded-xl border-2 border-dashed border-ink/30 bg-transparent text-ink-soft hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink"><IconPlus size={22} aria-hidden="true" /></button>}
    </div>
  );
  const pick = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 border-b border-ink/12 px-3 py-2.5 room-md:px-5">
        {who}
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Menu" data-slides="" className="flex min-w-0 flex-[1_1_20rem] flex-wrap gap-1.5 tight-sm:flex-nowrap tight-sm:overflow-x-auto tight-sm:p-1">
            {sections.map((x) => { const on = !hits && x.id === at?.id; return <button key={x.id} type="button" role="tab" aria-selected={on} aria-controls="pad-dishes" onClick={(e) => { setSection(x.id); setFind(""); e.currentTarget.scrollIntoView({ block: "nearest", inline: "center" }); }} className={cn("min-h-12 shrink-0 cursor-pointer rounded-full px-4 text-[1.05rem] font-semibold whitespace-nowrap focus-visible:outline-3 focus-visible:outline-gold-ink", on ? "bg-ink text-cream" : "bg-ink/7 text-ink hover:bg-ink/14")}>{x.title}</button>; })}
          </div>
          <label className="relative flex-[1_1_9rem] room-md:max-w-[13rem]"><span className="sr-only">Find a dish</span><IconSearch size={20} className="absolute top-1/2 left-3 -translate-y-1/2 text-ink-soft" aria-hidden="true" /><input value={find} onChange={(e) => setFind(e.target.value)} type="search" placeholder="Find a dish" className={cn(fieldClass, "pl-10")} /></label>
        </div>
      </div>
      <div ref={body} id="pad-dishes" role="tabpanel" aria-label={hits ? "Found" : at?.title ?? "Menu"} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 room-md:p-5">
        {!menu ? <p role="status" className="m-0 text-[1.1rem] text-ink-soft">{menuError || "Getting the menu…"}</p> : !sections.length ? <p className="m-0 text-[1.1rem] text-ink-soft">No dish has a price from Clover yet. Link them in the Menu tab.</p>
          : hits && !hits.length ? <p role="status" className="m-0 text-[1.1rem] text-ink-soft">Nothing called “{find}”.</p>
          : <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(47%,10.5rem),1fr))] gap-2.5 p-0">{(hits ?? at!.items).map(tile)}</ul>}
      </div>
    </div>
  );

  const by = [...new Set(lines.map((l) => l.guest))].sort((a, b) => a - b);
  const order = (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
      {onto && <p className="m-0 mb-3 rounded-xl bg-paper px-3.5 py-2.5 text-[1rem] leading-snug text-ink-soft"><strong className="text-ink">Already on their check: </strong>{onto.lines.filter((l) => l.kind !== "part").map((l) => `${l.ids.length} ${l.name}`).join(", ")}</p>}
      {!lines.length && <p className="m-0 py-4 text-[1.1rem] leading-snug text-ink-soft">Tap what they'd like. It shows here.</p>}
      {by.map((g) => (
        <section key={g} aria-label={g ? guestWords([g]) : "Whole table"} className="mb-3">
          <h3 className="m-0 font-sans text-[1rem] font-bold text-gold-ink">{g ? guestWords([g]) : "Whole table"}</h3>
          <ul className="m-0 list-none divide-y divide-ink/10 p-0">
            {lines.filter((l) => l.guest === g).map((l) => {
              const item = byId.get(l.id), bad = menu ? wrong(l) : "", sub = item ? lineWords(item, l) : "";
              return (
                <li key={l.k} className="flex items-center gap-2 py-1.5">
                  <button type="button" onClick={() => (item ? setOpen({ item, line: l, editing: true }) : remove(l.k))} className="min-h-12 min-w-0 flex-1 cursor-pointer rounded-lg bg-transparent py-1 text-left focus-visible:outline-3 focus-visible:outline-gold-ink">
                    <span className="block text-[1.12rem] leading-snug font-semibold break-words">{l.name}<span className="sr-only">, {item ? "change it" : "take it off"}</span></span>{sub && <span className="block text-[1rem] leading-snug text-ink-soft">{sub}</span>}{bad && <span className="block text-[1rem] font-semibold text-tomato-ink">{bad}</span>}
                  </button>
                  <Count n={l.qty} min={0} what={l.name} onChange={(qty) => (qty ? change((d) => ({ lines: d.lines.map((x) => (x.k === l.k ? { ...x, qty } : x)) })) : remove(l.k))} />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
  const next = (
    <footer className="border-t border-ink/12 bg-white p-3 pb-[calc(.75rem+env(safe-area-inset-bottom))]">
      {stop && menu && <p role="alert" className="m-0 mb-2 text-[1rem] font-semibold text-tomato-ink">Fix the dish in red first.</p>}
      <div className="flex gap-2.5">
        {!wide && view === "menu" && <Btn kind="light" className="min-h-15 flex-1 text-[1.1rem]" disabled={!lines.length} onClick={() => setView("order")}>See order</Btn>}
        <Btn kind="gold" className="min-h-15 flex-[1.4] text-[1.15rem] font-bold disabled:cursor-not-allowed disabled:bg-ink/10 disabled:text-ink-soft disabled:opacity-100" disabled={!lines.length || stop || !menu} onClick={() => setView("review")}>{n ? `Read it back (${n})` : "Nothing yet"}</Btn>
      </div>
    </footer>
  );

  const hold = new Set(draft?.hold ?? []), cook = startersFirst(rows.filter((r) => r.maker === "kitchen")) as Row[], mine = serverList(rows) as Parameters<typeof Thing>[0]["i"][];
  const mains = cook.filter((r) => !isStarter(r.item.section)), starters = cook.length - mains.length;
  const later = mains.length > 0 && mains.every((r) => hold.has(r.line.k)), now = cook.filter((r) => !hold.has(r.line.k)).reduce((sum, r) => sum + r.line.qty, 0);
  const card = "min-w-0 rounded-3xl border border-ink/12 bg-white p-4 room-md:p-5", h3 = "m-0 mb-1 flex items-center gap-2 font-sans text-[1.25rem] font-bold";
  const review = (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-paper p-3 room-md:p-5">
        <div className="mx-auto grid max-w-[68rem] grid-cols-[minmax(0,1fr)] items-start gap-4 room-md:grid-cols-2">
          <section className={card} aria-labelledby="pad-cook">
            <h3 id="pad-cook" className={h3}><IconToolsKitchen2 size={26} stroke={1.8} className="text-gold-ink" aria-hidden="true" /> The kitchen makes</h3>
            {starters > 0 && mains.length > 0 && (
              <div role="radiogroup" aria-label="When" className="my-3 grid grid-cols-2 gap-2">
                {([[false, "All now"], [true, "Starters first"]] as const).map(([v, label]) => <button key={label} type="button" role="radio" aria-checked={later === v} onClick={() => change(() => ({ hold: v ? mains.map((r) => r.line.k) : [] }))} className={cn("min-h-13 cursor-pointer rounded-xl border-2 px-2 text-[1.06rem] font-semibold focus-visible:outline-3 focus-visible:outline-gold-ink", later === v ? "border-ink bg-ink text-cream" : "border-ink/20 bg-white hover:border-ink")}>{label}</button>)}
              </div>
            )}
            {cook.length ? (
              <ul className="m-0 list-none divide-y divide-ink/10 p-0">
                {cook.map(({ item, line }) => {
                  const on = !hold.has(line.k), sub = [cookWords(item, line), line.guest && guestWords([line.guest])].filter(Boolean).join(" · ");
                  return (
                    <li key={line.k}>
                      <button type="button" role="checkbox" aria-checked={on} onClick={() => change((d) => ({ hold: on ? [...d.hold, line.k] : d.hold.filter((x) => x !== line.k) }))} className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-lg bg-transparent py-1.5 text-left focus-visible:outline-3 focus-visible:outline-gold-ink">
                        <span aria-hidden="true" className={cn("grid size-8 shrink-0 place-items-center rounded-lg border-2", on ? "border-ink bg-ink text-cream" : "border-ink/35 bg-white")}>{on && <IconCheck size={22} stroke={3} />}</span>
                        <span className="min-w-0 flex-1"><span className="block text-[1.14rem] leading-snug font-medium"><strong className="tabular-nums">{line.qty}</strong> {item.name}</span>{sub && <span className="block text-[1rem] leading-snug text-ink-soft">{sub}</span>}</span>
                        {!on && <span className="shrink-0 rounded-full bg-gold/35 px-2.5 py-0.5 text-[0.96rem] font-semibold">Hold</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="m-0 text-[1.05rem] text-ink-soft">Nothing. No ticket prints.</p>}
            {hold.size > 0 && <p className="m-0 mt-2 text-[1rem] leading-snug text-ink-soft">What's on hold goes on the check now. Tap the table and Print when they're ready for it.</p>}
          </section>
          <section className={card} aria-labelledby="pad-mine">
            <h3 id="pad-mine" className={h3}><IconUser size={26} stroke={1.8} className="text-gold-ink" aria-hidden="true" /> You make</h3>
            {mine.length ? <ul className="m-0 list-none divide-y divide-ink/10 p-0">{mine.map((i, k) => <li key={k} className="flex min-h-13 items-center gap-3 py-1.5"><Thing i={i} /></li>)}</ul> : <p className="m-0 text-[1.05rem] text-ink-soft">Nothing this time.</p>}
          </section>
          <section className={cn(card, "grid gap-3 room-md:col-span-2 room-md:grid-cols-2")} aria-label="Allergy and note">
            <label className="grid content-start gap-1 text-[1.02rem] font-semibold text-tomato-ink">Allergy: prints first, on every dish<input value={draft?.allergy ?? ""} maxLength={80} onChange={(e) => change(() => ({ allergy: e.target.value }))} className={cn(fieldClass, "border-tomato font-medium")} placeholder="Shellfish, nuts…" /></label>
            <label className="grid content-start gap-1 text-[1.02rem] font-semibold">Note for the kitchen<input value={draft?.note ?? ""} maxLength={80} onChange={(e) => change(() => ({ note: e.target.value }))} className={fieldClass} placeholder="Birthday at the table" /></label>
          </section>
          {party >= 8 && <p className="m-0 rounded-2xl bg-gold/25 px-4 py-3 text-[1.05rem] leading-snug room-md:col-span-2">{party} guests: add the 18% gratuity on the Flex when they pay.</p>}
        </div>
      </div>
      <footer className="border-t border-ink/12 bg-white p-3 pb-[calc(.75rem+env(safe-area-inset-bottom))]">
        <Btn kind="gold" className="mx-auto flex min-h-16 w-full max-w-[34rem] text-[1.3rem] font-bold disabled:cursor-wait" disabled={busy || !lines.length || stop} onClick={send}><IconSend size={26} aria-hidden="true" /> {busy ? "Sending…" : now ? "Send to the kitchen" : "Save to their check"}</Btn>
        <p className="m-0 mt-1.5 text-center text-[1rem] text-ink-soft">{onto ? "Adds it to their check in Clover." : `Makes “${name}” in Clover, to pay on the Flex.`}{s.settings.practice && " Practice: nothing prints."}</p>
      </footer>
    </>
  );

  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Order for ${name}`} className="absolute inset-0 z-20 flex flex-col bg-paper pt-[env(safe-area-inset-top)] text-ink outline-none">
      {head}
      {view === "review" ? review : wide ? (
        <div className="flex min-h-0 flex-1">
          {pick}
          <aside aria-label="The order" className="flex w-[clamp(19rem,34%,26rem)] shrink-0 flex-col border-l border-ink/12 bg-white">{order}{next}</aside>
        </div>
      ) : <>{view === "menu" ? pick : <div className="flex min-h-0 flex-1 flex-col bg-white">{order}</div>}{next}</>}
      {open && <Choices key={open.line.k} item={open.item} line={open.line} editing={open.editing} guests={guests} onSave={save} onRemove={() => remove(open.line.k)} onClose={() => setOpen(null)} />}
    </div>
  );
}
