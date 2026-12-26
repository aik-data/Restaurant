/*
 * Menu > Specials. The nights to come across the top: tap one to set its specials ahead of time. Then
 * that night's specials, every special the owners keep (with how each sold the nights it ran), and the
 * board customers read, drawn as it's set: to show on a screen, print for the tables, or send by email
 * (SpecialsBoard.tsx).
 *
 * Several specials can run in one night (up to MAX_TONIGHT, worker/src/specials.js). Each works like a
 * dish on the menu: its price comes from its item in Clover (or, for an item priced at the register,
 * like a generic "Special", the price typed here), it can come with a house salad or soup (the
 * customer picks one when they order it online), and it can have add-ons. Every special is kept on the
 * owners' list with all of that, like the soups, so running it again is one tap. It runs one night
 * unless it's given a later last day, and has one run at a time: tonight's, or one planned for later.
 * The website only ever sees tonight's specials, never the last day or what's planned.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { IconAlertTriangle, IconCheck, IconDeviceTv, IconFileText, IconLayoutGrid, IconMail, IconPencil, IconPlus, IconSearch } from "@tabler/icons-react";
import { D } from "@/lib/data";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { nameScore } from "@/lib/menu-live.js";
import { addDays, comesWithText, hoursOn } from "@/lib/pickup.js";
import type { Special as Tonight } from "@/lib/live";
import { fetchSpecials, SignedOut, type SavedSpecial, type SpecialsRecord, type State } from "./api";
import type { Run } from "./KitchenApp";
import { CloverSearch } from "./MenuClover";
import type { SpecialMenu } from "./MenuManager";
import { ask } from "./confirm";
import { SampleNote } from "./insight-ui";
import { usable } from "./menu-model";
import { priceText } from "./print";
import { startEmail } from "./PromosTab";
import { Board, BoardScreen, extraText, printSpecials, type OnBoard } from "./SpecialsBoard";
import { Btn, Card, fieldClass, Label, longDate, shortDate, ShowMore, Toggle, pairs } from "./ui";

/** "garlic bread and a house salad or soup": what a special served like an entrée comes with */
const SIDES = comesWithText(D);
const DESC_MAX = 300;
/** The specials shown before "Show all" */
const FEW = 8;
/** The specials that can run in one night (as worker/src/specials.js MAX_TONIGHT) */
const MAX_TONIGHT = 6;
/** How far ahead a special can be set, in days (as worker/src/specials.js MAX_RUN_DAYS) */
const MAX_RUN_DAYS = 60;
/** The nights across the top: the next ones we're open, and any with a special planned */
const NIGHTS = 6;

const weekday = (ymd: string, how: "long" | "short" = "long") => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: how, timeZone: "UTC" });
const monthDay = (ymd: string) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
/** "Tonight only", "Tonight through Sun, Dec 21", "Fri, Dec 4 only" or "Fri, Dec 4 through Sat, Dec 5" */
const runText = (from: string, until: string, today: string) => {
  const first = from > today ? shortDate(from) : "Tonight";
  return until > (from > today ? from : today) ? `${first} through ${shortDate(until)}` : `${first} only`;
};

/** A special on some night: running since tonight or before (live: as the website has it), or planned */
type Entry = { saved: string; name: string; desc: string; price: number | null; sides: boolean; addOns: string[]; from: string; until: string; live?: Tonight };
/**
 * The editor: id is the saved special it's for ("" for a new one); price is typed (for a Clover item with no
 * set price); from, until: the nights it runs (YYYY-MM-DD)
 */
type Form = { id: string; name: string; desc: string; ref: string; price: string; sides: boolean; addOns: string[]; from: string; until: string };
/** new: a new special; saved: one on the list; tonight: one of tonight's specials (Change) */
type Mode = "new" | "saved" | "tonight";
const priceField = (n: number | null | undefined) => (n == null ? "" : String(n));

type Sort = "last" | "best" | "rested" | "name";

/** menu: Clover's items and the add-ons (null while the menu loads); board: the board is over the whole screen */
export default function Specials({ state, run, busy, menu, token, board, onBoard, onSignedOut, onEmail }: {
  state: State; run: Run; busy: boolean; menu: SpecialMenu | null; token: string; board: boolean; onBoard: (open: boolean) => void; onSignedOut: (why: string) => void; onEmail: () => void;
}) {
  const today = state.today, lastDay = addDays(today, MAX_RUN_DAYS);
  const list = useMemo(() => state.specials ?? [], [state.specials]);
  const [picked, setNight] = useState(today);
  const night = picked < today ? today : picked;
  const [mode, setMode] = useState<Mode | null>(null);
  const [f, setF] = useState<Form>({ id: "", name: "", desc: "", ref: "", price: "", sides: true, addOns: [], from: today, until: today });
  const [why, setWhy] = useState("");
  const [record, setRecord] = useState<SpecialsRecord | null>(null);
  useEffect(() => {
    let on = true;
    fetchSpecials(token).then((r) => { if (on) setRecord(r); }).catch((e) => { if (on && e instanceof SignedOut) onSignedOut(e.message); });
    return () => { on = false; };
  }, [token, onSignedOut]);

  const entries: Entry[] = [
    ...(state.live.specials ?? []).map((sp) => ({ saved: sp.saved || "", name: sp.name, desc: sp.desc, price: sp.price, sides: sp.sides, addOns: sp.addOns, from: today, until: sp.until ?? today, live: sp })),
    ...(state.planned ?? []).map((p) => {
      const x = list.find((y) => y.id === p.saved);
      return { saved: p.saved, name: x?.name ?? p.name, desc: x?.desc ?? "", price: x?.cost ?? null, sides: !!x?.sides, addOns: x?.addOns ?? [], from: p.from, until: p.until };
    }),
  ];
  const on = (d: string) => entries.filter((e) => e.from <= d && e.until >= d);
  const nights = [today];
  for (let i = 1; nights.length < NIGHTS && i < MAX_RUN_DAYS; i++) { const d = addDays(today, i); if (hoursOn(d, D.info.schedule, state.live)) nights.push(d); }
  for (const e of entries) if (!e.live && !nights.includes(e.from)) nights.push(e.from);
  nights.sort();

  const addOnNames = (ids: string[]) => (menu?.addOns ?? []).filter((a) => ids.includes(a.id)).map((a) => a.name);
  const soldOut = (e: Entry) => !!e.live && !!state.menu.find((s) => s.id === "special")?.items.find((it) => it.id === e.live!.id)?.soldOut;
  const onBoardAt = (d: string): OnBoard[] => on(d).map((e) => ({ key: e.saved || e.name, name: e.name, desc: e.desc, price: e.price, extra: extraText(e.sides, addOnNames(e.addOns)), soldOut: d === today && soldOut(e) }));
  const boardFor = (d: string, items = onBoardAt(d)) => ({
    title: `${d === today ? "Tonight" : weekday(d)}'s special${items.length > 1 ? "s" : ""}`,
    when: longDate(d), items, soup: d === today ? state.soups?.tonight || "" : "",
  });

  const open = (m: Mode, form: Partial<Form>, reason = "") => {
    setF({ id: "", name: "", desc: "", ref: "", price: "", sides: true, addOns: ["chicken", "shrimp"], from: night, until: night, ...form });
    setWhy(reason);
    setMode(m);
    window.scrollTo({ top: 0 });
  };
  const openSaved = (x: SavedSpecial, reason = "") => {
    const e = entries.find((y) => y.saved === x.id);
    open("saved", { id: x.id, name: x.name, desc: x.desc, ref: x.ref, price: priceField(x.price), sides: x.sides, addOns: x.addOns, ...(e ? { from: e.from, until: e.until } : {}) }, reason);
  };
  const change = (e: Entry) => {
    const x = list.find((y) => y.id === e.saved);
    if (e.live) open("tonight", { id: e.saved, name: e.live.name, desc: e.live.desc, ref: e.live.ref || "", price: priceField(e.live.typed), sides: e.live.sides, addOns: e.live.addOns, from: today, until: e.until });
    else if (x) openSaved(x);
  };

  const screen = board && <BoardScreen {...boardFor(today)} onClose={() => onBoard(false)} />;
  if (mode) {
    return (
      <>
        <Editor key={`${mode}-${f.id}`} {...{ state, run, busy, menu, mode, f, setF, today, lastDay }} why={why} running={entries.find((e) => e.saved === f.id && !!f.id)}
          title={mode === "new" ? "New special" : mode === "tonight" ? `Tonight: ${entries.find((x) => x.saved === f.id)?.name ?? f.name}` : `Edit ${list.find((x) => x.id === f.id)?.name ?? "the special"}`}
          board={(item) => boardFor(f.from, [...onBoardAt(f.from).filter((x) => x.key !== f.id), item])} addOnNames={addOnNames} onDone={() => setMode(null)} />
        {screen}
      </>
    );
  }

  const here = on(night), tonight = night === today;
  const left = here.filter((e) => !(tonight && soldOut(e))); // what's sold out isn't printed or emailed
  const shown = boardFor(night);
  const email = async () => {
    const names = left.map((e) => e.name), when = tonight ? "Tonight" : night < addDays(today, 7) ? `This ${weekday(night)}` : longDate(night);
    const subject = `${when} at Perfetto: ${names.length > 2 ? `${names.length} specials` : names.join(" and ")}`;
    const lines = left.map((e) => `${e.name}${e.price != null ? `, ${priceText(e.price)}` : ""}${e.desc ? `\n${e.desc}` : ""}`);
    const message = [tonight ? `Here's what we're cooking tonight:` : `Here's what we're cooking ${night < addDays(today, 7) ? "this " + weekday(night) : "on " + longDate(night)}:`, ...lines, tonight ? "Come see us tonight, or order it online for pickup." : `Come see us ${weekday(night)}.`].join("\n\n");
    if (await startEmail({ subject, message, now: tonight })) onEmail();
  };

  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 room-xl:grid-cols-[minmax(0,1fr)_minmax(380px,460px)] room-xl:items-start">
        <p className="m-0 -mb-1.5 text-[1rem] text-ink-soft room-xl:col-span-2">Tap a night to set its specials ahead of time.</p>
        <div role="radiogroup" aria-label="Which night" className={cn("grid grid-cols-3 gap-2 room-xl:col-span-2", nights.length > 6 ? "room-sm:grid-cols-[repeat(auto-fill,minmax(8.6rem,1fr))]" : "room-sm:grid-cols-6")}>
          {nights.map((d) => {
            const names = on(d).map((e) => e.name), it = d === night;
            return (
              <button key={d} type="button" role="radio" aria-checked={it} onClick={() => setNight(d)}
                aria-label={`${d === today ? "Tonight" : longDate(d)}: ${names.length ? names.join(", ") : "no specials"}`}
                className={cn("flex min-h-[5.6rem] min-w-0 cursor-pointer flex-col rounded-2xl border bg-white px-3 py-2.5 text-left shadow-[var(--k-shadow)] transition-colors hover:border-ink/40 focus-visible:outline-3 focus-visible:outline-gold-ink room-sm:px-4",
                  it ? "border-ink bg-ink text-cream hover:border-ink" : "border-ink/10 text-ink")}>
                <span className="text-[1.02rem] leading-tight font-semibold">{d === today ? "Tonight" : weekday(d, "short")}</span>
                <span className={cn("text-[.88rem] leading-tight", it ? "text-cream/75" : "text-ink-soft")}>{monthDay(d)}</span>
                <span className={cn("mt-auto w-full pt-1.5 text-[.88rem] leading-tight", names.length ? (it ? "text-gold-2" : "font-semibold text-gold-ink") : it ? "text-cream/70" : "text-ink-soft")}>
                  {names.length ? <><span className="line-clamp-2 break-words">{names[0]}</span>{names.length > 1 && <span className="block">+ {names.length - 1} more</span>}</> : "None yet"}
                </span>
              </button>
            );
          })}
        </div>

        <Card title={tonight ? "Tonight's specials" : `${night < addDays(today, 7) ? weekday(night) : longDate(night)}'s specials`}
          hint={tonight ? "At the top of the pickup menu and on the home page." : `${night < addDays(today, 7) ? `${longDate(night)}. ` : ""}They start by themselves that day. Customers don't see them on the website before then.`}
          action={<Btn kind={here.length ? "light" : "dark"} className="whitespace-nowrap" onClick={() => open("new", {})}><IconPlus size={18} stroke={2} aria-hidden="true" /> New special</Btn>}>
          {here.length ? (
            <ul className="m-0 grid grid-cols-[minmax(0,1fr)] list-none gap-3.5 p-0" aria-label={tonight ? "Tonight's specials" : "That night's specials"}>
              {here.map((e) => (
                <EntryCard key={e.saved || e.name} e={e} {...{ today, lastDay, run, busy, tonight }} extra={extraText(e.sides, addOnNames(e.addOns))} soldOut={soldOut(e)}
                  onPickup={!!state.menu.find((s) => s.id === "special")?.items.some((it) => it.id === e.live?.id)} onChange={() => change(e)} />
              ))}
            </ul>
          ) : <p className="m-0 text-[1rem] text-ink">{tonight ? "No specials tonight." : "Nothing set for that night yet."} {list.length ? "Run one of yours, or make a new one." : "Make your first one."}</p>}
        </Card>

        <section aria-label="What customers see" className="grid grid-cols-[minmax(0,1fr)] min-w-0 gap-3 room-xl:sticky room-xl:top-6 room-xl:col-start-2 room-xl:row-span-3 room-xl:row-start-3">
          <Board {...shown} empty={tonight ? "No specials tonight" : "No specials yet"} />
          <div className="grid grid-cols-2 gap-2">
            {tonight && <Btn kind="dark" className="col-span-2" onClick={() => onBoard(true)}><IconDeviceTv size={20} stroke={1.7} aria-hidden="true" /> Show it on a screen</Btn>}
            <Btn kind="light" disabled={!left.length} onClick={() => printSpecials(shown, "page")}><IconFileText size={19} stroke={1.7} aria-hidden="true" /> Print a page</Btn>
            <Btn kind="light" disabled={!left.length} onClick={() => printSpecials(shown, "cards")}><IconLayoutGrid size={19} stroke={1.7} aria-hidden="true" /> Print cards<span className="sr-only"> for the tables</span></Btn>
            <Btn kind="light" className="col-span-2" disabled={!left.length} onClick={email}><IconMail size={19} stroke={1.7} aria-hidden="true" /> Email it to customers</Btn>
          </div>
        </section>

        <YourSpecials {...{ list, record, entries, night, today, run, busy }} full={here.length >= MAX_TONIGHT} onEdit={openSaved} />
      </div>
      {screen}
    </>
  );
}

/** One special on the night that's showing, with what can be changed about it */
function EntryCard({ e, extra, soldOut, onPickup, tonight, today, lastDay, run, busy, onChange }: {
  e: Entry; extra: string; soldOut: boolean; onPickup: boolean; tonight: boolean; today: string; lastDay: string; run: Run; busy: boolean; onChange: () => void;
}) {
  const off = async () => {
    const more = e.until > (e.live ? today : e.from);
    if (more && !(await ask({ title: `Take ${e.name} off?`, body: `It's set for ${runText(e.from, e.until, today).replace("Tonight", "tonight")}. This takes off all of its nights.`, yes: "Yes, take it off" }))) return;
    run({ action: "special.off", id: e.saved });
  };
  return (
    <li className="@container rounded-2xl bg-gold/12 p-4 room-sm:p-5">
      <div className="flex items-start justify-between gap-4">
        <p className="m-0 min-w-0 font-display text-[1.6rem] leading-tight text-ink">{e.name} {e.price != null && <span className="font-sans text-[1.1rem] font-semibold tabular-nums">{money(e.price)}</span>}</p>
        <Btn kind="ghost" className="min-h-10 shrink-0 px-2" onClick={onChange}><IconPencil size={18} stroke={1.8} aria-hidden="true" /> Change<span className="sr-only">: {e.name}</span></Btn>
      </div>
      {e.desc && <p className="m-0 mt-1 text-[1rem] leading-snug text-ink">{e.desc}</p>}
      {extra && <p className="m-0 mt-1 text-[0.92rem] text-ink-soft">{extra}</p>}
      {e.price == null && (
        <p role="status" className="m-0 mt-2 text-[0.95rem] text-tomato-ink">
          <IconAlertTriangle size={16} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> No price, so it won't be on the pickup page. Choose Change and pick its item in Clover (or type its price).
        </p>
      )}
      <div className="mt-3 grid gap-x-6 gap-y-3 border-t border-ink/10 pt-3 @min-[30rem]:grid-cols-2">
        {tonight && onPickup && (
          <Toggle label={<><span className="sr-only">{e.name} </span>Sold out</>} detail={soldOut ? `Off the pickup menu tonight.${e.until > today ? " It's back tomorrow." : ""}` : "Turn on when it runs out."} on={soldOut} tone="tomato" disabled={busy} onChange={(v) => run({ action: "soldOut.tonight", id: e.live!.id, value: v })} />
        )}
        {e.saved && <Nights e={e} {...{ today, lastDay, run, busy }} className={cn(!(tonight && onPickup) && "@min-[30rem]:col-span-2")} />}
      </div>
      {e.saved && (
        <Btn kind="danger" className="mt-3" disabled={busy} onClick={off}>{tonight && e.until <= today ? "Take off tonight" : "Take it off"}<span className="sr-only">: {e.name}</span></Btn>
      )}
    </li>
  );
}

/**
 * The nights a special runs, on its card: its last day, and for one that's planned its first.
 * Saved with its button (a date typed digit by digit passes through other days).
 */
function Nights({ e, today, lastDay, run, busy, className }: { e: Entry; today: string; lastDay: string; run: Run; busy: boolean; className?: string }) {
  const [from, setFrom] = useState(e.from), [until, setUntil] = useState(e.until);
  const [err, setErr] = useState("");
  useEffect(() => { setFrom(e.from); setUntil(e.until); setErr(""); }, [e.from, e.until]);
  const id = `nights-${e.saved}`, first = e.live ? today : addDays(today, 1);
  const changed = !!from && !!until && (from !== e.from || until !== e.until);
  async function save() {
    setErr("");
    if (!e.live && (from < first || from > lastDay)) return setErr(`Pick a first night from ${shortDate(first)} to ${shortDate(lastDay)}.`);
    if (until < from || until > lastDay) return setErr(`Pick a last day from ${from > today ? shortDate(from) : "tonight"} to ${shortDate(lastDay)}.`);
    await run(e.live ? { action: "special.until", id: e.saved, until } : { action: "special.pick", id: e.saved, from, until });
  }
  return (
    <div className={className}>
      <div className="flex max-w-[34rem] flex-wrap items-end gap-2">
        {!e.live && (
          <div className="min-w-0 flex-1 basis-36">
            <Label htmlFor={`${id}-from`}>First night</Label>
            <input id={`${id}-from`} type="date" className={fieldClass} min={first} max={lastDay} value={from} onChange={(x) => { setFrom(x.target.value); if (x.target.value > until) setUntil(x.target.value); setErr(""); }} />
          </div>
        )}
        <div className="min-w-0 flex-1 basis-36">
          <Label htmlFor={`${id}-until`}>Last day</Label>
          <input id={`${id}-until`} type="date" className={fieldClass} min={from || first} max={lastDay} value={until} onChange={(x) => { setUntil(x.target.value); setErr(""); }} aria-describedby={`${id}-text`} />
        </div>
        {changed && <Btn kind="dark" disabled={busy} onClick={save}>Save<span className="sr-only"> {e.name}'s {e.live ? "last day" : "nights"}</span></Btn>}
      </div>
      <p id={`${id}-text`} className="m-0 mt-1.5 text-[0.9rem] text-ink-soft">{runText(e.from, e.until, today)}. {e.until > e.from ? "It comes off by itself after that." : "Set a later day to keep it running."}</p>
      {err && <p role="alert" className="m-0 mt-1 text-[0.9rem] text-tomato-ink">{err}</p>}
    </div>
  );
}

/** Every special the owners keep: what it is, how it sold the nights it ran, and one tap to run it on the night that's showing */
function YourSpecials({ list, record, entries, night, today, full, run, busy, onEdit }: {
  list: SavedSpecial[]; record: SpecialsRecord | null; entries: Entry[]; night: string; today: string; full: boolean; run: Run; busy: boolean; onEdit: (x: SavedSpecial, why?: string) => void;
}) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("last");
  const sold = useMemo(() => new Map((record?.list ?? []).map((r) => [r.id, { ...r, each: r.sold / r.nights }])), [record]);
  const most = Math.max(1, ...[...sold.values()].map((r) => r.each));
  const found = useMemo(() => {
    const words = q.toLowerCase().trim();
    const some = list.filter((x) => !words || `${x.name} ${x.desc}`.toLowerCase().includes(words));
    if (sort === "name") return [...some].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === "best") return [...some].sort((a, b) => (sold.get(b.id)?.each ?? 0) - (sold.get(a.id)?.each ?? 0));
    if (sort === "rested") return [...some].sort((a, b) => (sold.get(a.id)?.last.date ?? "").localeCompare(sold.get(b.id)?.last.date ?? ""));
    return some;
  }, [list, q, sort, sold]);
  if (!list.length) return null;
  return (
    <Card title="Your specials" hint={<>Every special you've made, ready to run again.{sold.size > 0 && <> What each sold is from the last six months.</>}</>}>
      {record?.sample && <SampleNote className="mb-4" />}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <Label htmlFor="ys-q">Find a special</Label>
          <div className="relative">
            <IconSearch size={19} stroke={1.8} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
            <input id="ys-q" type="search" className={cn(fieldClass, "pl-11")} value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. salmon" />
          </div>
        </div>
        {sold.size > 0 && (
          <div className="min-w-0 flex-1 basis-48">
            <Label htmlFor="ys-sort">Sort by</Label>
            <select id="ys-sort" className={fieldClass} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="last">Used last</option>
              <option value="best">Sells the most</option>
              <option value="rested">Longest since it ran</option>
              <option value="name">A to Z</option>
            </select>
          </div>
        )}
      </div>
      {found.length ? (
        <ShowMore items={found} first={FEW}>
          {(shown) => (
            <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3 p-0" aria-label="Your specials">
              {shown.map((x) => <SavedCard key={x.id} x={x} sold={sold.get(x.id)} most={most} e={entries.find((y) => y.saved === x.id)} {...{ night, today, full, run, busy }} onEdit={(why) => onEdit(x, why)} />)}
            </ul>
          )}
        </ShowMore>
      ) : <p className="m-0 text-ink-soft">No special called “{q.trim()}”.</p>}
    </Card>
  );
}

function SavedCard({ x, sold, most, e, night, today, full, run, busy, onEdit }: {
  x: SavedSpecial; sold?: SpecialsRecord["list"][number] & { each: number }; most: number; e?: Entry; night: string; today: string; full: boolean; run: Run; busy: boolean; onEdit: (why?: string) => void;
}) {
  const it = !!e && e.from <= night && e.until >= night;
  // One run at a time: one already set for other nights is stretched to this one, or moved to tonight
  const go = async () => {
    if (!e) return run({ action: "special.pick", id: x.id, from: night, until: night });
    if (e.live) return run({ action: "special.until", id: x.id, until: night });
    if (night > e.until) return run({ action: "special.pick", id: x.id, from: e.from, until: night });
    if (night > today) return run({ action: "special.pick", id: x.id, from: night, until: e.until });
    if (await ask({ title: `Run ${x.name} tonight instead?`, body: `It's planned for ${runText(e.from, e.until, today).replace(" only", "")}. It runs tonight, and comes off that plan.`, yes: "Yes, tonight" })) run({ action: "special.pick", id: x.id });
  };
  const name = night <= today ? "tonight" : night < addDays(today, 7) ? weekday(night, "short") : monthDay(night);
  const verb = !e || night <= today ? `Run it ${name}` : e.live || night > e.until ? `Keep through ${name}` : `Start it ${name}`;
  return (
    <li className={cn("flex flex-col rounded-2xl border p-4", it ? "border-gold-ink bg-gold/12" : "border-ink/12 bg-white")}>
      <div className="flex items-start justify-between gap-3">
        <h3 className="m-0 font-display text-[1.3rem] leading-tight font-normal text-ink">{x.name}</h3>
        {x.cost != null && <span className="shrink-0 pt-0.5 text-[1.02rem] font-semibold text-ink tabular-nums">{money(x.cost)}</span>}
      </div>
      {x.desc && <p className="m-0 mt-1 line-clamp-2 text-[0.92rem] leading-snug text-ink-soft">{x.desc}</p>}
      {sold && (
        <div className="mt-2.5">
          <p className="m-0 text-[0.92rem] text-ink"><strong className="font-semibold">{Math.round(sold.each)} a night</strong> <span className="text-ink-soft">· ran {sold.nights} {sold.nights === 1 ? "night" : "nights"}, last {monthDay(sold.last.date)}</span></p>
          <span aria-hidden="true" className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-ink/8"><span className="k-grow block h-full rounded-full bg-gold-ink" style={{ width: `${Math.max(3, (sold.each / most) * 100)}%` }} /></span>
        </div>
      )}
      {e && !it && <p className="m-0 mt-2 text-[0.9rem] font-semibold text-gold-ink">{e.live ? "On tonight" : `Planned: ${runText(e.from, e.until, today).replace(" only", "")}`}</p>}
      {!e && x.cost == null && <p className="m-0 mt-2 text-[0.9rem] text-tomato-ink"><IconAlertTriangle size={16} stroke={1.9} className="inline align-[-2px]" aria-hidden="true" /> {x.item ? "Needs a price" : "Needs its item in Clover"}</p>}
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-3.5">
        {it ? <span className="inline-flex min-h-11 items-center gap-1.5 text-[1rem] font-semibold text-gold-ink"><IconCheck size={20} stroke={2.4} aria-hidden="true" /> On {name}</span>
          : x.cost == null ? <Btn kind="light" onClick={() => onEdit(!x.item ? `Choose ${x.name}'s item in Clover, then save it.` : `${x.item.name} has no set price in Clover, so type ${x.name}'s price.`)}>Finish it<span className="sr-only">: {x.name}</span></Btn>
          : <Btn kind="dark" className="px-4 whitespace-nowrap" disabled={busy || (full && !e)} onClick={go}>{verb}<span className="sr-only">: {x.name}</span></Btn>}
        {(it || x.cost != null) && <Btn kind="ghost" className="ml-auto px-2.5" onClick={() => onEdit()}><IconPencil size={18} stroke={1.8} aria-hidden="true" /> Edit<span className="sr-only">: {x.name}</span></Btn>}
      </div>
    </li>
  );
}

/** A special being made or changed, with the board beside it showing each word as it's typed */
function Editor({ state, run, busy, menu, mode, title, f, setF, why, running, today, lastDay, board, addOnNames, onDone }: {
  state: State; run: Run; busy: boolean; menu: SpecialMenu | null; mode: Mode; title: string; f: Form; setF: (f: Form) => void; why: string; running?: Entry; today: string; lastDay: string;
  board: (item: OnBoard) => React.ComponentProps<typeof Board>; addOnNames: (ids: string[]) => string[]; onDone: () => void;
}) {
  const [picking, setPicking] = useState(!f.ref);
  const [err, setErr] = useState(why);
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (err) alert.current?.scrollIntoView({ block: "nearest" }); }, [err]);
  const item = f.ref ? menu?.byRef.get(f.ref) : undefined;
  // The Clover item has no set price (a generic "Special" priced at the register): the price is typed here
  const typed = !!item && !item.gone && !usable(item);
  // Saving one that's running (tonight, or planned) changes that too
  const live = !!running?.live, planned = !!running && !live;
  const from = f.from || today, until = f.until || from;
  const price = item && !item.gone ? (usable(item) ? item.price / 100 : Number(f.price) || null) : null;

  async function save(e: FormEvent | null, action: "special" | "special.keep") {
    e?.preventDefault();
    setErr("");
    if (!f.name.trim()) return setErr("Give the special a name.");
    if (!f.ref || !item || item.gone) return setErr("Choose the special's item in Clover: its price comes from there.");
    const cost = Number(f.price);
    if (typed && !(f.price.trim() && cost >= 1 && cost <= 500)) return setErr(`${item.name} has no set price in Clover, so type the special's price ($1 to $500).`);
    // The nights count when it runs (Run it tonight, or saving one that's running or planned)
    if (action === "special" && (from < today || from > lastDay)) return setErr(`Pick a first night from tonight to ${shortDate(lastDay)}.`);
    if (action === "special" && (until < from || until > lastDay)) return setErr(`Pick a last day from ${from > today ? shortDate(from) : "tonight"} to ${shortDate(lastDay)}.`);
    const ok = await run({ action, saved: f.id, name: f.name, desc: f.desc, ref: f.ref, price: typed ? cost : null, sides: f.sides, addOns: f.addOns, ...(action === "special" ? { from, until } : {}) });
    if (ok) onDone();
  }

  // The Clover items most likely to be the special: the Specials category, and names like the one typed
  const suggested = menu
    ? menu.clover
        .filter((c) => c.kind === "item" && !c.gone)
        .map((c) => ({ c, score: Math.max(/special/i.test(c.category) ? 0.6 : 0, f.name.trim() ? nameScore(f.name, c.name) : 0) }))
        .filter((x) => x.score >= 0.5)
        .sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name))
        .slice(0, 8)
        .map((x) => x.c)
    : [];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 room-xl:grid-cols-[minmax(0,1fr)_minmax(380px,460px)] room-xl:items-start">
      <Card title={title}
        hint={live ? "Changes it tonight, and the same special on your list." : planned ? `Planned: ${runText(running!.from, running!.until, today)}. Changes it then, and on your list.` : "Saved on your list with everything below, so next time it's one tap."}>
        <form onSubmit={(e) => save(e, running ? "special" : "special.keep")} className="grid grid-cols-[minmax(0,1fr)] gap-5" noValidate>
          <div>
            <Label htmlFor="sp-name">Dish</Label>
            <input id="sp-name" className={fieldClass} value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Lamb Piccata" />
          </div>
          <div>
            <Label htmlFor="sp-desc" extra={`${f.desc.length}/${DESC_MAX}`}>Description (optional)</Label>
            <textarea id="sp-desc" className={cn(fieldClass, "h-auto min-h-24 py-3")} value={f.desc} maxLength={DESC_MAX} onChange={(e) => setF({ ...f, desc: e.target.value })} placeholder="e.g. Braised veal shank, saffron risotto" />
          </div>

          <div>
            <p className="m-0 mb-1.5 text-[0.95rem] font-semibold text-ink">Price</p>
            {!menu ? (
              <p className="m-0 text-[0.92rem] text-ink-soft">Loading the Clover menu…</p>
            ) : item && !picking ? (
              <div className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl bg-paper px-3.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="m-0 text-[1rem] text-ink">
                    {usable(item) ? <><strong className="font-semibold tabular-nums">{money(item.price / 100)}</strong> <span className="text-ink-soft">from Clover ({item.name})</span></>
                      : item.gone ? <span className="text-tomato-ink">{item.name} isn't in Clover anymore.</span>
                      : <span className="text-ink-soft">{item.name} in Clover has no set price, so type the special's price.</span>}
                  </p>
                  <Btn kind="ghost" className="min-h-9 px-2 text-[0.92rem] underline underline-offset-2" onClick={() => setPicking(true)}>Change the Clover item</Btn>
                </div>
                {typed && (
                  <div className="max-w-44">
                    <Label htmlFor="sp-price">Price</Label>
                    <div className="relative">
                      <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true">$</span>
                      <input id="sp-price" className={cn(fieldClass, "pl-7 tabular-nums")} inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value.replace(/[^\d.]/g, "") })} placeholder="e.g. 28" />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <CloverSearch
                id="sp-clover"
                label="The special's item in Clover"
                clover={menu.clover.filter((c) => c.kind === "item" && !c.gone)}
                suggested={suggested}
                current={f.ref}
                busy={busy}
                empty="Search the Clover menu for the special."
                onPick={(c) => { setF({ ...f, ref: c.ref, name: f.name.trim() ? f.name : c.name.slice(0, 60) }); setPicking(false); setErr(""); }}
                onCancel={item ? () => setPicking(false) : undefined}
              />
            )}
            <p className="m-0 mt-2 text-[0.9rem] leading-snug text-ink-soft">A special with its own item in Clover (in your Specials category) takes Clover's price. For your generic Special, which has no set price in Clover, type the price here.</p>
          </div>

          <div className="divide-y divide-ink/10">
            <Toggle label={`Comes with ${SIDES}`} detail={f.sides ? "Customers choose the salad or soup when they order it online, like an entrée (and a dressing with the salad)." : "Served on its own."} on={f.sides} onChange={(v) => setF({ ...f, sides: v })} />
            {(menu?.addOns ?? []).map((a) => (
              <Toggle
                key={a.id}
                label={`Add ${a.name.toLowerCase()}`}
                detail={a.price != null ? `Customers can add it for +${money(a.price)}.` : "No price in Clover yet, so it isn't offered."}
                on={f.addOns.includes(a.id)}
                onChange={(v) => setF({ ...f, addOns: v ? [...f.addOns, a.id] : f.addOns.filter((x) => x !== a.id) })}
              />
            ))}
          </div>

          <div>
            <div className={cn(pairs, "max-w-[30rem]")}>
              {!live && (
                <div>
                  <Label htmlFor="sp-from">First night</Label>
                  <input id="sp-from" type="date" className={fieldClass} min={today} max={lastDay} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, until: e.target.value > f.until ? e.target.value : f.until })} aria-describedby="sp-until-text" />
                </div>
              )}
              <div>
                <Label htmlFor="sp-until">Last day</Label>
                <input id="sp-until" type="date" className={fieldClass} min={from} max={lastDay} value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} aria-describedby="sp-until-text" />
              </div>
            </div>
            <p id="sp-until-text" className="m-0 mt-1.5 text-[0.92rem] text-ink-soft">{runText(from, until, today)}{!running && ", once you run it"}. It comes off by itself after the last day.</p>
          </div>

          {err && <p ref={alert} role="alert" className="m-0 text-[1rem] text-tomato-ink">{err}</p>}
          <div className="flex flex-wrap gap-2">
            {running ? (
              <Btn type="submit" kind="dark" disabled={busy || !menu}>Save special</Btn>
            ) : (
              <>
                <Btn kind="dark" disabled={busy || !menu} onClick={() => save(null, "special")}>{from > today ? `Plan it for ${shortDate(from)}` : "Run it tonight"}</Btn>
                <Btn kind="light" disabled={busy || !menu} onClick={() => save(null, "special.keep")}>Save for later</Btn>
              </>
            )}
            <Btn kind="ghost" onClick={onDone}>Never mind</Btn>
          </div>
          {mode === "saved" && f.id && (
            <Btn kind="ghost" className="min-h-9 justify-self-start px-0 text-[0.95rem] text-tomato-ink underline underline-offset-2 hover:text-tomato" disabled={busy}
              onClick={async () => { if (await ask({ title: `Take ${f.name} off your list?`, body: "What it comes with and its description go too. You can make it again as a new special.", yes: "Yes, take it off", danger: true }) && (await run({ action: "special.forget", id: f.id }))) onDone(); }}>
              Take it off the list
            </Btn>
          )}
        </form>
      </Card>
      <section aria-label="What customers see" className="grid grid-cols-[minmax(0,1fr)] min-w-0 gap-2 room-xl:sticky room-xl:top-6">
        <Board {...board({ key: f.id || "new", name: f.name.trim() || "Your special", desc: f.desc.trim(), price, extra: extraText(f.sides, addOnNames(f.addOns)) })} />
        <p className="m-0 text-center text-[0.9rem] text-ink-soft">{from > today ? "How the board will read that night." : "How the board reads as you type."}</p>
      </section>
    </div>
  );
}
