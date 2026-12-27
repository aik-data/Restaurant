/*
 * A dish's own page, over the whole screen: what it sold in the last four weeks next to the four
 * before, half a year of weeks (in store and online), the nights it sells best, its best night (a
 * tap from that night's story), and what online customers order with it. It can be marked sold out
 * for tonight right here, or opened in the menu to change it. From /kitchen/dish (worker/src/dish.js).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconArrowDownRight, IconArrowUpRight, IconLeaf, IconLoader2, IconPencil, IconStarFilled, IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { cash, money } from "@/lib/format";
import { dayName } from "@/lib/insights.js";
import { fetchDish, SignedOut, type DishPage as Dish, type State } from "./api";
import { Columns, monthDay, Numbers, ONLINE, plural, Stacked, STORE, usd } from "./chart";
import { SampleNote } from "./insight-ui";
import type { Run } from "./KitchenApp";
import { hand } from "./menu-model";
import { Btn, Card, useOverlay } from "./ui";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS_PLURAL = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
/** 14, or 3.4 when it's only a few */
const few = (n: number) => (n >= 10 || Number.isInteger(n) ? String(Math.round(n)) : n.toFixed(1));

export default function DishPage({ token, name, state, run, busy, onClose, onStory, go, onSignedOut }: {
  token: string; name: string; state: State; run: Run; busy: boolean; onClose: () => void; onStory: (date: string) => void; go: (tab: string, section?: string) => void; onSignedOut: (why?: string) => void;
}) {
  const [d, setD] = useState<Dish | null>(null);
  const [failed, setFailed] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useOverlay(box, onClose);
  useEffect(() => {
    let alive = true;
    fetchDish(token, name).then((x) => { if (alive) setD(x); }).catch((e) => { if (!alive) return; if (e instanceof SignedOut) onSignedOut(e.message); else setFailed(e instanceof Error ? e.message : "Couldn't load that dish just now."); });
    return () => { alive = false; };
  }, [token, name, onSignedOut]);

  const stock = d?.id ? state.stock.flatMap((s) => s.items).find((x) => x.id === d.id) : undefined;
  const off = stock?.stock === "tonight";
  const sold = !!d && d.weeks.some((w) => w.store + w.online > 0);
  // The weeks since it first sold: a new dish isn't drawn as months of nothing
  const weeks = d ? d.weeks.slice(Math.max(0, d.weeks.findIndex((w) => w.store + w.online > 0) - 1)) : [];
  const nights = (d?.nights ?? []).filter((n) => n.nights > 0).map((n) => ({ ...n, each: n.sold / n.nights }));
  const best = [...nights].sort((a, b) => b.each - a.each)[0];
  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={d?.name ?? name} className="fixed inset-0 z-45 overflow-y-auto bg-paper shadow-[0_-8rem_0_0_var(--color-paper)] outline-none">
      <div className="sticky top-0 z-10 border-b border-ink/10 bg-paper/95 pt-[calc(0.9rem+env(safe-area-inset-top))] pb-3.5 backdrop-blur">
        <div className="mx-auto flex max-w-[72rem] items-start justify-between gap-4 px-4 room-md:px-8">
          <div className="min-w-0">
            <h1 className="m-0 font-display text-[min(2.3rem,9vw)] leading-[1.08] text-ink">{d?.name ?? name}</h1>
            {d && <p className="m-0 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[1rem] text-ink-soft">
              {d.section && <span>{d.section}</span>}{d.price != null && <strong className="font-semibold text-ink tabular-nums">{money(d.price)}</strong>}
              {d.favorite && <span className="inline-flex items-center gap-1 text-gold-ink"><IconStarFilled size={15} aria-hidden="true" /> Favorite</span>}
              {d.veg && <span className="inline-flex items-center gap-1 text-veg"><IconLeaf size={16} aria-hidden="true" /> Vegetarian</span>}
              {stock?.stock === "out" && <strong className="text-tomato-ink">Out of stock</strong>}
            </p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-13 shrink-0 cursor-pointer place-items-center rounded-2xl border border-ink/20 bg-white text-ink hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink"><IconX size={26} /></button>
        </div>
      </div>
      <div className="mx-auto grid max-w-[72rem] grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-5 pb-[calc(2.5rem+env(safe-area-inset-bottom))] room-md:px-8">
        {failed ? <p role="alert" className="m-0 rounded-xl bg-white p-5 text-[1.05rem] text-ink">{failed}</p>
          : !d ? <p className="m-0 flex items-center gap-2 text-ink-soft"><IconLoader2 className="animate-spin" size={20} aria-hidden="true" /> Counting every plate…</p> : <>
            {d.sample && <SampleNote />}
            {d.desc && <p className="m-0 max-w-[60ch] text-[1.05rem] leading-snug text-ink">{d.desc}</p>}
            {(stock || d.id) && (
              <div className="flex flex-wrap items-center gap-2.5">
                {stock && stock.stock !== "out" && <Btn kind={off ? "dark" : "light"} disabled={busy} onClick={() => run({ action: "stock", id: stock.id, stock: off ? "in" : "tonight" })}>{off ? "Put it back for tonight" : "Sold out tonight"}</Btn>}
                {d.id && <Btn kind="light" onClick={() => { hand.edit = d.id!; onClose(); go("menu", "dishes"); }}><IconPencil size={19} stroke={1.7} aria-hidden="true" /> Change it on the menu</Btn>}
                {off && <p role="status" className="m-0 text-[1rem] font-semibold text-tomato-ink">Sold out tonight. It's back by itself tomorrow.</p>}
              </div>
            )}
            {!sold ? <Card title="Nobody has ordered it in half a year"><p className="m-0 text-[1.02rem] text-ink-soft">{d.clover ? "Not in store and not online. If it sells in store under another name, link the two in Menu, Clover." : "Not online. What sells in store shows once the Clover keys are saved."}</p></Card> : <>
              <section aria-label="What it sold" className="grid grid-cols-2 gap-3 room-lg:grid-cols-4">
                <Fact label="Last four weeks" big={`${d.late.qty.toLocaleString("en-US")} sold`}><Against now={d.late.qty} before={d.late.before} /></Fact>
                <Fact label="Money it brought in" big={usd(d.late.amount)}>in the last four weeks</Fact>
                {best && best.each > 0 && <Fact label="Sells best on" big={DAYS_PLURAL[best.day]}>{few(best.each)} a night</Fact>}
                {d.best && <Fact label="Its best night" big={`${d.best.qty} sold`} onClick={() => onStory(d.best!.date)}>{dayName(d.best.date, d.today)}<span className="mt-1 block font-semibold text-gold-ink">See that night</span></Fact>}
              </section>
              <Card title="Each week" hint={weeks.length < d.weeks.length ? "Since it first sold." : "The last half year."}>
                <Stacked title="Sold each week" unit="week" whole format={(n) => n.toLocaleString("en-US")} axis={(n) => n.toLocaleString("en-US")}
                  parts={[{ name: "In store", color: STORE }, { name: "Online", color: ONLINE }]}
                  items={weeks.map((w) => ({ key: w.from, label: monthDay(w.from), long: `Week of ${monthDay(w.from)}`, values: [w.store, w.online], note: w.to >= d.today ? "still going" : "", extra: usd(w.amount) }))} />
                <Numbers summary="See the numbers for each week">
                  <table className="w-full text-[0.94rem]">
                    <thead><tr className="text-left text-ink-soft"><th className="py-1 font-medium">Week of</th><th className="py-1 text-right font-medium">In store</th><th className="py-1 text-right font-medium">Online</th><th className="py-1 text-right font-medium">Money</th></tr></thead>
                    <tbody>{[...weeks].reverse().map((w) => <tr key={w.from} className="border-t border-ink/10"><td className="py-1">{monthDay(w.from)}</td><td className="py-1 text-right tabular-nums">{w.store}</td><td className="py-1 text-right tabular-nums">{w.online}</td><td className="py-1 text-right tabular-nums">{cash(w.amount)}</td></tr>)}</tbody>
                  </table>
                </Numbers>
              </Card>
              <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 room-lg:grid-cols-2">
                <Card title="The nights it sells">
                  <Columns title="How many on a usual night" format={few} note={(x) => `${x.long}: ${few(x.value)} a night`}
                    items={[1, 2, 3, 4, 5, 6, 0].map((k) => nights.find((n) => n.day === k)).filter((n) => !!n).map((n) => ({ key: String(n!.day), label: DAYS[n!.day], long: DAYS_PLURAL[n!.day], value: n!.each }))} />
                </Card>
                {d.with && (
                  <Card title="Ordered with it" hint={`From the ${plural(d.with.orders, "online order")} with ${d.name} in half a year.`}>
                    {d.with.list.length ? (
                      <ul className="m-0 -my-1 list-none divide-y divide-ink/10 p-0">
                        {d.with.list.map((x) => (
                          <li key={x.name} className="py-3">
                            <p className="m-0 flex justify-between gap-3 text-[1.05rem]"><span className="font-semibold text-ink">{x.name}</span><span className="shrink-0 text-ink-soft tabular-nums"><strong className="font-semibold text-ink">{Math.round((x.orders / d.with!.orders) * 100)}%</strong> of them</span></p>
                            <span aria-hidden="true" className="mt-1.5 block h-2.5"><span className="k-grow block h-full rounded-r-[4px]" style={{ width: `${(x.orders / d.with!.orders) * 100}%`, background: ONLINE }} /></span>
                          </li>
                        ))}
                      </ul>
                    ) : <p className="m-0 text-ink-soft">Nothing in particular yet.</p>}
                  </Card>
                )}
              </div>
            </>}
          </>}
      </div>
    </div>
  );
}

function Fact({ label, big, onClick, children }: { label: string; big: string; onClick?: () => void; children: ReactNode }) {
  const inside = <>
    <span className="block text-[0.98rem] leading-tight font-semibold text-ink-soft">{label}</span>
    <span className="mt-2 block text-[min(1.7rem,6.4vw)] leading-[1.05] font-semibold text-ink tabular-nums">{big}</span>
    <span className="mt-2 block text-[0.94rem] leading-snug text-ink-soft">{children}</span>
  </>;
  const box = "rounded-2xl border border-ink/10 bg-white p-4 text-left shadow-[var(--k-shadow)] room-lg:p-5";
  return onClick ? <button type="button" onClick={onClick} className={cn(box, "cursor-pointer hover:border-ink/40 focus-visible:outline-3 focus-visible:outline-gold-ink")}>{inside}</button> : <div className={box}>{inside}</div>;
}

function Against({ now, before }: { now: number; before: number }) {
  if (!before) return <>None in the four weeks before</>;
  const pct = Math.round((now / before - 1) * 100), Icon = pct >= 0 ? IconArrowUpRight : IconArrowDownRight;
  return pct ? <><span className={cn("font-semibold", pct > 0 ? "text-veg" : "text-tomato-ink")}><Icon size={18} stroke={2} className="inline align-[-3px]" aria-hidden="true" />{Math.abs(pct)}%<span className="sr-only"> {pct > 0 ? "more" : "less"}</span></span> from {before.toLocaleString("en-US")} in the four before</> : <>The same as the four before</>;
}
