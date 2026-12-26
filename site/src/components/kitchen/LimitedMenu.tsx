/*
 * Menu > Limited menu: the short menu for a night the kitchen can't make everything (short on hands or
 * ingredients, a holiday). Its dishes are picked right on the page, each with how many sold the last four
 * weeks, and beside them is the pickup page as customers will see it. It's switched on just for tonight,
 * for days to come, or until it's switched back (worker/src/menu.js limitedFrom). Wine, beer and dishes
 * that can't be ordered online can be on it too: the printed Limited Menu lists them.
 */
import { useEffect, useMemo, useState } from "react";
import { IconChevronDown, IconPrinter, IconTrophy } from "@tabler/icons-react";
import { D } from "@/lib/data";
import { money } from "@/lib/format";
import type { Live } from "@/lib/live";
import { addDays, pickupMenu } from "@/lib/pickup.js";
import { asset, cn } from "@/lib/utils";
import { fetchSales, SignedOut, type MenuScreen } from "./api";
import { ask } from "./confirm";
import { SampleNote } from "./insight-ui";
import { ago, type Act, type Row } from "./menu-model";
import { Btn, Card, Choice, fieldClass, Label, shortDate, useWide, pairs } from "./ui";

type PickupSection = { id: string; title: string; note?: string; items: { id: string; name: string; desc: string; price: number; soldOut?: boolean }[] };
type When = "tonight" | "days" | "on";
const WHEN: { value: When; label: string }[] = [{ value: "tonight", label: "Just tonight" }, { value: "days", label: "Pick the days" }, { value: "on", label: "Until I switch back" }];
/** The best sellers added with one tap */
const TOP = 10;
/** How far ahead it can be planned, in days (as worker/src/menu.js) */
const MAX_DAYS = 60;
const dishes = (n: number) => `${n} dish${n === 1 ? "" : "es"}`;

/** Dishes picked and not saved yet: kept while the app is open, so going to look at something else loses nothing */
let unsaved: string[] | null = null;

export default function LimitedMenu({ rows, sections, lm, live, act, working, token, today, onSignedOut }: {
  rows: Row[]; sections: MenuScreen["sections"]; lm: MenuScreen["limitedMenu"]; live: Live; act: Act; working: boolean; token: string; today: string; onSignedOut: (why: string) => void;
}) {
  const saved = rows.filter((r) => r.limited).map((r) => r.id);
  const [draft, setDraft] = useState<string[] | null>(unsaved);
  useEffect(() => { unsaved = draft; }, [draft]);
  const picked = new Set(draft ?? saved);
  const changes = draft ? saved.filter((id) => !picked.has(id)).length + draft.filter((id) => !saved.includes(id)).length : 0;
  const pick = (ids: string[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    setDraft([...next]);
  };

  // The pickup page's own dishes: what can be ordered online tonight, by section
  const full = useMemo(() => pickupMenu(D, { ...live, limited: false }) as PickupSection[], [live]);
  const online = useMemo(() => new Set(full.flatMap((s) => s.items.map((it) => it.id))), [full]);
  const count = (ids: Iterable<string>) => [...ids].filter((id) => online.has(id)).length;

  const planned = !lm.on && !!lm.from, set = lm.on || planned;
  const [changing, setChanging] = useState(false);
  const [when, setWhen] = useState<When>("tonight");
  const [from, setFrom] = useState(addDays(today, 1)), [until, setUntil] = useState(addDays(today, 1));
  const [err, setErr] = useState("");
  const later = when === "days" && from > today;
  const change = () => {
    setWhen(planned || (lm.until && lm.until > today) ? "days" : lm.until ? "tonight" : "on");
    if (set) { setFrom(lm.from || today); setUntil(lm.until || lm.from || today); }
    setChanging(true);
  };

  /** Saves the dishes picked; false when that didn't work */
  async function save() {
    setErr("");
    if (!changes) return true;
    const m = await act({ action: "limited", ids: [...picked] }, true);
    if (m) setErr(m); else setDraft(null);
    return !m;
  }
  async function start(how: When = when) {
    const n = count(picked), first = how === "days" ? from : today;
    if (how === "days" && (first < today || !until || until < first)) return setErr("Pick a last day that isn't before the first one.");
    const long = how === "on" ? "until you switch back" : how === "tonight" || until <= today ? "for the rest of tonight. The full menu is back by itself tomorrow" : `through ${shortDate(until)}. The full menu is back by itself after that`;
    if (first <= today && !lm.on && !(await ask({ title: "Switch online pickup to the limited menu?", body: `Customers can order only ${n === 1 ? "this dish" : `these ${n} dishes`} (and tonight's specials) ${long}.`, yes: "Yes, switch" }))) return;
    // It's on, and now it's for later: that switches it off tonight
    if (first > today && lm.on && !(await ask({ title: `Plan it for ${shortDate(first)}?`, body: "The limited menu is on now. Planned for later, it goes off right away, and customers can order the full menu until then. To keep it on tonight too, make today the first day.", yes: "Yes, plan it", no: "Keep it on" }))) return;
    if (!(await save())) return;
    const m = await act({ action: "limitedMenu", on: true, ...(how === "days" ? { from, until } : how === "tonight" ? { until: today } : {}) }, true);
    if (m) setErr(m); else setChanging(false);
  }
  const stop = async () => { setErr(""); const m = await act({ action: "limitedMenu", on: false }, true); if (m) setErr(m); setChanging(false); };

  // How many of each sold, the last four weeks: beside each dish, and for the best sellers
  const [sold, setSold] = useState<{ sample: boolean; by: Map<string, number> } | null>(null);
  useEffect(() => {
    let on = true, timer = 0;
    const load = (round = 0) => fetchSales(token, addDays(today, -28), addDays(today, -1)).then((s) => {
      if (!on) return;
      if (s.pending > 0 && !s.error && round < 200) timer = window.setTimeout(() => load(round + 1), 250);
      else setSold({ sample: !!s.sample, by: new Map(s.dishes.filter((d) => d.id).map((d) => [d.id!, d.store + d.online])) });
    }).catch((e) => { if (on && e instanceof SignedOut) onSignedOut(e.message); });
    load();
    return () => { on = false; window.clearTimeout(timer); };
  }, [token, today, onSignedOut]);
  const best = rows.filter((r) => online.has(r.id) && sold?.by.get(r.id)).sort((a, b) => sold!.by.get(b.id)! - sold!.by.get(a.id)!).slice(0, TOP);

  const wide = useWide(768);
  // The sections open to start with: all but wine and beer on a computer, the ones with a dish picked on a phone
  const [opened] = useState(() => new Set(sections.filter((s) => { const list = rows.filter((r) => r.section === s.id); return list.some((r) => picked.has(r.id)) || (wide && list.some((r) => !r.alcohol)); }).map((s) => s.id)));
  const n = count(picked), paper = picked.size - n;
  const shows = full.map((s) => ({ ...s, items: s.id === "special" ? (later || planned ? [] : s.items) : s.items.filter((it) => picked.has(it.id)) })).filter((s) => s.items.length);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 room-xl:grid-cols-[minmax(0,1fr)_minmax(340px,400px)] room-xl:items-start">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <Card title="Limited menu" hint="Short on hands or ingredients, or cooking for a holiday? Online pickup gets a short menu: only the dishes you pick below, and that night's specials.">
          <div role="status" className={cn("flex items-start gap-3 rounded-xl px-4 py-3.5", lm.on ? "bg-tomato/10" : planned ? "bg-gold/20" : "bg-paper")}>
            <span aria-hidden="true" className={cn("mt-1.5 size-3 shrink-0 rounded-full", lm.on ? "bg-tomato" : planned ? "bg-gold-ink" : "bg-ink/30")} />
            <div>
              <p className="m-0 text-[1.05rem] leading-snug text-ink">
                {lm.on ? <><strong>On:</strong> online pickup has only the limited menu ({dishes(count(saved))}).</>
                  : planned ? <><strong>Planned:</strong> {shortDate(lm.from)}{!lm.until ? " on, until you switch back" : lm.until > lm.from ? ` through ${shortDate(lm.until)}` : ""} ({dishes(count(saved))}).</>
                  : <><strong>Off:</strong> online pickup has the full menu.</>}
              </p>
              {set && <p className="m-0 mt-1 text-[0.94rem] leading-snug text-ink-soft">
                {planned ? `It has the full menu until then${lm.until ? ", and again after it" : ""}.`
                  : lm.until ? `The full menu is back by itself ${lm.until <= today ? "tomorrow" : `after ${shortDate(lm.until)}`}.` : "It stays on until you switch back."}
                {lm.on && lm.at && ` Switched on ${ago(lm.at)}${lm.who ? ` by ${lm.who}` : ""}.`}
              </p>}
            </div>
          </div>

          {(!set || changing) && (
            <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3">
              <p className="m-0 text-[1rem] font-semibold text-ink">For how long?</p>
              <Choice label="For how long?" options={WHEN} value={when} onChange={(w) => { setWhen(w); setErr(""); }} />
              {when === "days" && (
                <div className={cn(pairs, "max-w-[30rem]")}>
                  <div>
                    <Label htmlFor="lm-from">First day</Label>
                    <input id="lm-from" type="date" className={fieldClass} min={today} max={addDays(today, MAX_DAYS)} value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value > until) setUntil(e.target.value); setErr(""); }} />
                  </div>
                  <div>
                    <Label htmlFor="lm-until">Last day</Label>
                    <input id="lm-until" type="date" className={fieldClass} min={from} max={addDays(today, MAX_DAYS)} value={until} onChange={(e) => { setUntil(e.target.value); setErr(""); }} />
                  </div>
                </div>
              )}
            </div>
          )}
          {err && <p role="alert" className="m-0 mt-3 text-[1rem] text-tomato-ink">{err}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {set && !changing ? (
              <>
                <Btn kind={lm.on ? "dark" : "danger"} disabled={working} onClick={stop}>{lm.on ? "Back to the full menu" : "Take it off the plan"}</Btn>
                {planned && <Btn kind="light" disabled={working || !n} onClick={() => start("tonight")}>Switch to it tonight</Btn>}
                <Btn kind="light" onClick={change}>Change the days</Btn>
              </>
            ) : (
              <>
                <Btn kind="dark" disabled={working || !n} onClick={() => start()}>{later ? (from ? `Plan it for ${shortDate(from)}` : "Plan it") : lm.on ? "Save" : "Switch to the limited menu"}</Btn>
                {changing && <Btn kind="ghost" onClick={() => { setChanging(false); setErr(""); }}>Never mind</Btn>}
                {!n && <span className="text-[0.96rem] text-ink-soft">Pick its dishes first.</span>}
              </>
            )}
            {!changes && picked.size > 0 && (
              <a href={asset("print-menu") + "?limited"} target="_blank" rel="noopener" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-ink/20 bg-white px-5 text-[1rem] font-semibold text-ink no-underline hover:border-ink">
                <IconPrinter size={19} stroke={1.7} aria-hidden="true" /> Print it for the tables
              </a>
            )}
          </div>
        </Card>

        <Card title="Pick its dishes" hint={<>Tap a dish to put it on, tap again to take it off.{sold && <> Beside each: how many sold in the last four weeks.</>}</>}
          action={<p className="m-0 shrink-0 pt-0.5 text-[1rem] font-semibold text-ink tabular-nums" role="status">{picked.size} picked</p>}>
          {(best.length > 0 || picked.size > 0) && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              {best.length > 0 && <Btn kind="light" disabled={best.every((r) => picked.has(r.id))} onClick={() => pick(best.map((r) => r.id), true)}><IconTrophy size={20} stroke={1.7} className="text-gold-ink" aria-hidden="true" /> Add your {best.length} best sellers</Btn>}
              {picked.size > 0 && <Btn kind="ghost" onClick={() => pick([...picked], false)}>Clear them all</Btn>}
              {sold?.sample && <SampleNote />}
            </div>
          )}
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
            {sections.map((s) => {
              const list = rows.filter((r) => r.section === s.id);
              if (!list.length) return null;
              const on = list.filter((r) => picked.has(r.id)).length;
              return (
                <details key={s.id} open={opened.has(s.id)} className="group rounded-2xl border border-ink/12">
                  <summary className="flex min-h-13 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 focus-visible:outline-3 focus-visible:outline-gold-ink [&::-webkit-details-marker]:hidden">
                    <span className="text-[1.05rem] font-semibold text-ink">{s.title}</span>
                    <span className={cn("flex items-center gap-2 text-[0.96rem] tabular-nums", on ? "font-semibold text-gold-ink" : "text-ink-soft")}>
                      {on} of {list.length}
                      <IconChevronDown size={18} stroke={2} aria-hidden="true" className="transition-transform group-open:rotate-180" />
                    </span>
                  </summary>
                  <div className="px-3 pb-3">
                    <div className="mb-2 flex gap-1">
                      <Btn kind="ghost" className="min-h-10 px-3 text-[0.94rem] underline underline-offset-3" disabled={on === list.length} onClick={() => pick(list.map((r) => r.id), true)}>All<span className="sr-only"> of {s.title}</span></Btn>
                      <Btn kind="ghost" className="min-h-10 px-3 text-[0.94rem] underline underline-offset-3" disabled={!on} onClick={() => pick(list.map((r) => r.id), false)}>None<span className="sr-only"> of {s.title}</span></Btn>
                    </div>
                    <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,11.5rem),1fr))] gap-2 p-0">
                      {list.map((r) => {
                        const it = picked.has(r.id), qty = sold?.by.get(r.id);
                        const why = online.has(r.id) ? "" : r.alcohol ? "printed menu only" : r.stock?.stock === "out" ? "out of stock" : !r.pages.pickup ? "not on the pickup page" : r.price === "No price" ? "no price in Clover yet" : "printed menu only";
                        return (
                          <li key={r.key}>
                            <label className={cn("flex h-full min-h-15 cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 transition-colors", it ? "border-gold-ink bg-gold/14" : "border-ink/12 bg-white hover:border-ink/40")}>
                              <input type="checkbox" checked={it} onChange={(e) => pick([r.id], e.target.checked)} className="size-5.5 shrink-0 cursor-pointer accent-ink" aria-describedby={`lm-${r.id}`} aria-label={r.name} />
                              <span className="min-w-0">
                                <span className="block text-[1rem] leading-tight font-medium text-ink">{r.name}</span>
                                <span id={`lm-${r.id}`} className="mt-0.5 block text-[0.88rem] leading-tight text-ink-soft">{[r.price === "No price" ? "" : r.price, qty ? `${qty} sold` : "", why].filter(Boolean).join(" · ")}</span>
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </details>
              );
            })}
          </div>
          {changes > 0 && (
            <div className="sticky bottom-3 z-10 mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-ink py-2.5 pr-3 pl-5 text-cream shadow-[0_12px_30px_rgb(0_0_0/.28)] tight-lg:bottom-[calc(5.6rem+env(safe-area-inset-bottom))]">
              <p role="status" className="m-0 flex-1 basis-44 text-[1rem] font-semibold">{changes} change{changes === 1 ? "" : "s"} not saved{lm.on && <span className="block text-[0.92rem] font-normal text-cream/80">Customers see them once you save.</span>}</p>
              <Btn kind="ghost" className="text-cream/85 hover:text-cream" onClick={() => { setDraft(null); setErr(""); }}>Never mind</Btn>
              <Btn kind="gold" disabled={working} onClick={save}>Save</Btn>
            </div>
          )}
        </Card>
      </div>

      <section aria-labelledby="lm-see" className="min-w-0 room-xl:sticky room-xl:top-6">
        <h2 id="lm-see" className="m-0 mb-3 text-center font-sans text-[1.1rem] font-semibold tracking-normal text-ink">What customers see</h2>
        <div className="mx-auto w-full max-w-[23rem] rounded-[2.6rem] bg-ink p-[0.7rem] shadow-[var(--k-shadow)]">
          <div tabIndex={0} role="region" aria-label="The pickup page with the limited menu" className="h-[34rem] overflow-y-auto overscroll-contain rounded-[2rem] bg-paper px-4.5 pt-6 pb-8 outline-none focus-visible:outline-3 focus-visible:outline-gold">
            <p className="m-0 font-display text-[1.75rem] leading-none text-ink">Order pickup</p>
            {shows.length ? <>
              <p className="mt-4 mb-0 rounded-lg border border-gold/45 bg-gold/10 px-3.5 py-2.5 text-[0.9rem] leading-snug text-ink"><strong className="font-semibold">Limited menu tonight.</strong> We're serving a shorter menu right now, so these are the dishes we can make for pickup.</p>
              {shows.map((s) => (
                <div key={s.id} className="mt-5">
                  <p className="m-0 border-b border-ink/15 pb-1 font-display text-[1.25rem] text-ink">{s.title}</p>
                  <ul className="m-0 list-none divide-y divide-ink/8 p-0">
                    {s.items.map((it) => (
                      <li key={it.id} className="flex items-baseline justify-between gap-3 py-2 text-[0.95rem] text-ink">
                        <span className={cn("min-w-0 leading-snug", it.soldOut && "line-through opacity-60")}>{it.name}</span>
                        <span className="shrink-0 tabular-nums">{it.soldOut ? "Sold out" : money(it.price)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </> : <p className="mt-6 mb-0 text-[0.98rem] text-ink-soft">Pick some dishes, and they show here the way customers see them.</p>}
          </div>
        </div>
        <p className="mx-auto mt-3 mb-0 max-w-[23rem] text-center text-[0.94rem] leading-snug text-ink-soft">{picked.size ? `${dishes(n)} to order online.` : "No dishes picked yet."}{paper > 0 && ` ${paper} more on the printed menu only.`}{changes > 0 && " With your changes, once you save."}</p>
      </section>
    </div>
  );
}
