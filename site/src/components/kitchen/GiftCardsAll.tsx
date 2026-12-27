/*
 * Every gift card (the owners; GiftCardsTab): how many have money on them, were never used, have an
 * email still to go out, or are used up (each a tap to list), a search, what's been sold and used
 * month by month, and everything that ever happened on any card.
 */
import { useState } from "react";
import { IconSearch } from "@tabler/icons-react";
import type { GiftActivityKind, GiftCard, GiftGroup, GiftScreen, GiftView } from "./api";
import { axisUsd, Numbers, Stacked } from "./chart";
import { day, end, SOURCE, UseRow } from "./gift-ui";
import { priceText } from "./print";
import { Btn, Card, fieldClass, shortDate, ShowMore } from "./ui";
import { cash } from "@/lib/format";
import { cn } from "@/lib/utils";

const GROUPS: { id: GiftGroup; label: string; note: (g: { cards: number; balance: number }) => string; none: string }[] = [
  { id: "open", label: "With money left", note: (g) => `${priceText(g.balance)} still to spend`, none: "No cards with money on them." },
  { id: "unused", label: "Never used", note: (g) => (g.cards ? `${priceText(g.balance)} on them` : "all have been used"), none: "Every card has been used at least once." },
  { id: "mail", label: "Emails to go out", note: () => "on their day, or didn't go", none: "No card is waiting for its email." },
  { id: "spent", label: "Used up", note: () => "voided and expired too", none: "No used-up cards yet." },
];
const SORTS = { new: "Newest first", most: "Most money left", quiet: "Not used the longest" };
const SOLD = "#7a4fb5", USED = "#2a8f5b"; // checked for color blindness

export default function GiftCardsAll({ s, q, setQ, busy, onSearch, onOpen, onShow }: { s: GiftScreen; q: string; setQ: (v: string) => void; busy: boolean; onSearch: (q: string) => void; onOpen: (code: string) => void; onShow: (v: GiftView) => void }) {
  const shown = GROUPS.find((g) => g.id === s.show) ?? GROUPS[0];
  const sold = s.months?.some((m) => m.sold || m.used);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div role="group" aria-label="Which cards" className="grid grid-cols-2 gap-2.5 room-lg:grid-cols-4">
        {GROUPS.map((g) => {
          const now = s.groups?.[g.id] ?? { cards: 0, balance: 0 }, on = !s.q && shown.id === g.id;
          return (
            <button key={g.id} type="button" aria-pressed={on} onClick={() => { setQ(""); onShow({ show: g.id }); }}
              className={cn("min-w-0 cursor-pointer rounded-2xl border border-ink/10 bg-white px-4 py-3 text-left shadow-[var(--k-shadow)] hover:border-ink/45 focus-visible:outline-3 focus-visible:outline-gold-ink", on && "border-ink ring-1 ring-ink")}>
              <span className="flex items-start justify-between gap-2"><span className="text-[1rem] leading-snug font-semibold text-ink">{g.label}</span><span className="text-[1.75rem] leading-none font-semibold text-ink tabular-nums">{now.cards}</span></span>
              <span className="mt-1 block text-[0.94rem] leading-snug text-ink-soft">{g.note(now)}</span>
            </button>
          );
        })}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 room-xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] room-xl:items-start">
        <List s={s} group={shown} q={q} setQ={setQ} onSearch={onSearch} onOpen={onOpen} />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {sold && <Months months={s.months!} />}
          <Activity s={s} busy={busy} onOpen={onOpen} onShow={onShow} />
        </div>
      </div>
    </div>
  );
}

/** The cards of the group picked, or the ones found: each opens over the page */
function List({ s, group, q, setQ, onSearch, onOpen }: { s: GiftScreen; group: (typeof GROUPS)[number]; q: string; setQ: (v: string) => void; onSearch: (q: string) => void; onOpen: (code: string) => void }) {
  const [sort, setSort] = useState<keyof typeof SORTS>("new");
  const cards = [...(s.cards || [])];
  if (sort === "most") cards.sort((a, b) => b.balance - a.balance);
  if (sort === "quiet") cards.sort((a, b) => (a.last_used || a.created_at).localeCompare(b.last_used || b.created_at));
  return (
    <Card title="All gift cards" hint={s.q ? undefined : `${group.label}. Tap a card to open it.`}>
      <div className="mb-3 flex flex-wrap gap-2">
        <form onSubmit={(e) => { e.preventDefault(); onSearch(q); }} className="flex min-w-0 flex-[1_1_18rem] gap-2">
          <label htmlFor="gc-search" className="sr-only">Search gift cards</label>
          <input id="gc-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or last 4 of the code" className={fieldClass} />
          <Btn type="submit" kind="light" className="shrink-0"><IconSearch size={18} aria-hidden="true" /><span className="tight-sm:sr-only">Search</span></Btn>
        </form>
        <label htmlFor="gc-sort" className="sr-only">Sort by</label>
        <select id="gc-sort" value={sort} onChange={(e) => setSort(e.target.value as keyof typeof SORTS)} className={cn(fieldClass, "w-auto tight-sm:w-full")}>
          {Object.entries(SORTS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </div>
      {s.q && <p className="m-0 mb-2 flex flex-wrap items-center gap-x-3 text-[0.96rem] text-ink-soft">{cards.length ? `${cards.length} found for “${s.q}”` : ""} <button type="button" onClick={() => { setQ(""); onSearch(""); }} className="min-h-9 cursor-pointer bg-transparent p-0 font-semibold text-gold-ink underline underline-offset-2">Clear the search</button></p>}
      {!cards.length ? <p className="m-0 text-ink-soft">{s.q ? `No gift cards match “${s.q}”.` : group.none}</p> : (
        <ShowMore key={`${s.show}${s.q}`} items={cards} first={8}>{(list) => <ul className="m-0 list-none p-0">{list.map((c) => <CardRow key={c.code} c={c} onOpen={onOpen} />)}</ul>}</ShowMore>
      )}
    </Card>
  );
}

/** A card in a list: who has it, what's left, when it was last used; a tap opens it */
export function CardRow({ c, onOpen }: { c: GiftCard; onOpen: (code: string) => void }) {
  const tag = (text: string, cls: string) => <span className={cn("ml-2 inline-block rounded px-1.5 font-sans text-[0.8rem] leading-normal font-semibold", cls)}>{text}</span>;
  const who = c.to_name ? `for ${c.to_name}` : c.buyer_name || SOURCE[c.source];
  const mail = c.send_error ? "email didn't go out" : c.send_on && !c.sent_at ? `emails ${shortDate(c.send_on)}` : "";
  return (
    <li className="border-t border-ink/10 first:border-t-0">
      <button type="button" onClick={() => onOpen(c.code)} className="-mx-2 grid w-[calc(100%+1rem)] cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 rounded-xl bg-transparent px-2 py-2.5 text-left hover:bg-paper focus-visible:outline-3 focus-visible:outline-gold-ink">
        <span className="min-w-0">
          <span className="block font-mono text-[0.98rem] text-ink">{end(c.code)}{c.test && tag("TEST", "bg-gold/25")}{c.source === "bonus" && tag("BONUS", "bg-gold/25")}{c.status === "void" && tag("VOID", "bg-tomato/15 text-tomato-ink")}{c.closed && tag(c.closed.includes("expired") ? "EXPIRED" : "NOT STARTED", "bg-paper-2")}</span>
          <span className="block text-[0.92rem] leading-snug text-ink-soft">{who} · {day(c.created_at)}{c.last_used ? ` · last used ${day(c.last_used)}` : c.balance > 0 && c.balance === c.amount ? " · never used" : ""}{mail && <strong className="font-semibold text-tomato-ink"> · {mail}</strong>}</span>
        </span>
        <span className="text-right tabular-nums"><strong className="text-[1.1rem]">{cash(c.balance)}</strong><span className="block text-[0.86rem] text-ink-soft">of {priceText(c.amount)}</span></span>
        {c.balance > 0 && c.balance < c.amount && <span aria-hidden="true" className="col-span-2 h-1.5 overflow-hidden rounded-full bg-paper-2"><span className="block h-full rounded-full bg-gold" style={{ width: `${(c.balance / c.amount) * 100}%` }} /></span>}
      </button>
    </li>
  );
}

const monthName = (month: string, o: Intl.DateTimeFormatOptions) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US", { ...o, timeZone: "UTC" });

function Months({ months }: { months: NonNullable<GiftScreen["months"]> }) {
  // From the first month with any, so a new restaurant's chart isn't mostly empty (three months at least)
  const first = Math.min(months.findIndex((m) => m.sold || m.used), months.length - 3);
  const list = months.slice(Math.max(0, first));
  return (
    <Card title="Sold and used" hint="Each month. Used is what cards paid for, dining in (with tips) and online.">
      <Stacked beside title="Gift cards sold and used each month" unit="month" format={priceText} axis={axisUsd}
        parts={[{ name: "Sold", color: SOLD }, { name: "Used", color: USED }]}
        items={list.map((m, i) => ({ key: m.month, label: monthName(m.month, { month: "short" }), long: monthName(m.month, { month: "long", year: "numeric" }), values: [m.sold, m.used], note: i === list.length - 1 ? "so far" : "" }))} />
      <Numbers summary="See the numbers for each month">
        <table className="w-full text-[0.94rem]">
          <thead><tr className="text-left text-ink-soft"><th className="py-1 font-medium">Month</th><th className="py-1 text-right font-medium">Sold</th><th className="py-1 text-right font-medium">Used</th></tr></thead>
          <tbody>{[...list].reverse().map((m) => <tr key={m.month} className="border-t border-ink/10"><td className="py-1">{monthName(m.month, { month: "long", year: "numeric" })}</td><td className="py-1 text-right tabular-nums">{cash(m.sold)}</td><td className="py-1 text-right tabular-nums">{cash(m.used)}</td></tr>)}</tbody>
        </table>
      </Numbers>
    </Card>
  );
}

const FEW = 8;
const KIND_FILTERS: { value: GiftActivityKind; label: string }[] = [
  { value: "all", label: "All" }, { value: "sold", label: "Sold" }, { value: "given", label: "Given" }, { value: "used", label: "Used" },
  { value: "back", label: "Put back" }, { value: "cashout", label: "Cashed out" }, { value: "void", label: "Voided" },
];

/** Everything that ever happened on any gift card, newest first */
function Activity({ s, busy, onOpen, onShow }: { s: GiftScreen; busy: boolean; onOpen: (code: string) => void; onShow: (v: GiftView) => void }) {
  const kind = s.activityKind || "all";
  const all = s.activity || [];
  // A few at first, beside the cards; then all that came, then more from the server
  const [open, setOpen] = useState(false);
  const list = open ? all : all.slice(0, FEW);
  return (
    <Card title="All activity" hint="Everything on every card, newest first. Tap a code to open its card.">
      <div role="radiogroup" aria-label="Show" className="mb-3 flex flex-wrap gap-1.5">
        {KIND_FILTERS.map((f) => (
          <button key={f.value} type="button" role="radio" aria-checked={kind === f.value} onClick={() => onShow({ kind: f.value, limit: 0 })}
            className={cn("min-h-10 cursor-pointer rounded-full border px-3 text-[0.92rem] font-semibold", kind === f.value ? "border-ink bg-ink text-cream" : "border-ink/20 bg-white text-ink hover:border-ink")}>{f.label}</button>
        ))}
      </div>
      {list.length
        ? <ul className="m-0 list-none p-0 text-[0.94rem]">{list.map((u) => <UseRow key={u.id} u={u} onOpen={onOpen} withDay />)}</ul>
        : <p className="m-0 text-ink-soft">Nothing here yet.</p>}
      {(s.activityMore || all.length > list.length) && <Btn kind="light" className="mt-3" disabled={busy} onClick={() => (open ? onShow({ limit: (s.activityLimit || 25) + 25 }) : setOpen(true))}>Show more</Btn>}
    </Card>
  );
}
