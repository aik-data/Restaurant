/*
 * "Find anything" (owners): ask a question about the restaurant in plain words and get the
 * answer right there, or type what you want to do and go straight to it. The tasks are in
 * lib/kitchen-tasks.js; the answers are worked out here on the device from the app's own
 * numbers (lib/insights.js). Opens from the header, or with Ctrl/⌘ + K. A question about one
 * dish leads to that dish's own page.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { IconChevronRight, IconLoader2, IconMessageQuestion, IconPlayerPlay, IconSearch, IconVolume, IconVolumeOff, IconX } from "@tabler/icons-react";
import { answer, EXAMPLES, understand } from "@/lib/insights.js";
import { findTasks } from "@/lib/kitchen-tasks.js";
import { hoursOn } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";
import { fetchClock, fetchReservations, fetchSales, SignedOut, type Sales, type State } from "./api";
import { Bars, SampleNote, type Bar } from "./insight-ui";
import { canSpeak, hush, speak } from "./speak";
import { fieldClass } from "./ui";
import { loadInsights } from "./useInsights";

export type Task = { do: string; tab: string; section?: string; card?: string; words: string };
type Ask = { topic: string; need: string; dates: { from: string; to: string; only?: number } | null; dish?: { names: string[] } | "" };
type Answer = { say: string; detail: string; bars: Bar[]; list?: { label: string; text: string }[]; go: [string, string, string] | null; story?: string; more: string[]; sample?: boolean };

export default function Finder({ onClose, onPick, where, state, token, go, onStory, onDish, onSignedOut }: {
  onClose: () => void; onPick: (t: Task) => void; where: (tab: string) => string;
  state: State | null; token: string; go: (tab: string, section?: string) => void; onStory: (date: string) => void; onDish: (name: string) => void; onSignedOut: (why?: string) => void;
}) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [got, setGot] = useState<{ q: string; a: Answer | null } | null>(null); // the last question answered (null: it couldn't be)
  const [talking, setTalking] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const dishes = useMemo(() => [...new Set([...(state?.stock ?? []), ...(state?.menu ?? [])].flatMap((s) => s.items.map((d) => d.name)))], [state?.stock, state?.menu]);
  const today = state?.today ?? "";
  const plan = useMemo(() => (today ? (understand(q, today, dishes) as Ask | null) : null), [q, today, dishes]);
  const found = findTasks(q) as Task[];
  const asking = q.trim() && plan;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const y = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { hush(); document.body.style.overflow = y; before?.focus?.({ preventScroll: true }); };
  }, []);
  // Arrow keys only: the list doesn't jump on its own as an answer comes in above it
  const byKey = useRef(false);
  useEffect(() => { if (byKey.current) list.current?.children[at]?.scrollIntoView({ block: "nearest" }); byKey.current = false; }, [at]);

  // The answer, a moment after typing stops
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => {
    hush();
    setTalking(false);
    if (!plan) { setGot(null); return; }
    let alive = true;
    const id = window.setTimeout(async () => {
      try {
        const [data, extra] = await Promise.all([loadInsights(token), (async () => {
          if (plan.need === "clock") return { clock: await fetchClock(token) };
          if (plan.need === "reservations") return { reservations: await fetchReservations(token, plan.dates!.from) };
          if (plan.need !== "sales") return {};
          // "On Saturdays": those days only
          const read = () => fetchSales(token, plan.dates!.from, plan.dates!.to, false, plan.dates!.only ?? null);
          let sales: Sales = await read();
          for (let i = 0; alive && sales.pending > 0 && !sales.error && i < 60; i++) sales = await read();
          return { sales };
        })()]);
        const s = latest.current;
        if (alive) setGot({ q, a: { ...(answer(plan, data, extra, (d: string) => !s || !!hoursOn(d, s.schedule, s.live)) as Answer), sample: data.sample && !["working", "who", "gifts"].includes(plan.topic) } });
      } catch (e) {
        if (!alive) return;
        if (e instanceof SignedOut) onSignedOut(e.message);
        else setGot({ q, a: null });
      }
    }, 300);
    return () => { alive = false; window.clearTimeout(id); };
  }, [plan, q, token, onSignedOut]);

  const pose = (text: string) => { setQ(text); setAt(0); field.current?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    if (e.key === "ArrowDown") { e.preventDefault(); byKey.current = true; setAt((i) => Math.max(0, Math.min(found.length - 1, i + 1))); }
    if (e.key === "ArrowUp") { e.preventDefault(); byKey.current = true; setAt((i) => Math.max(0, i - 1)); }
    // Enter goes to the task picked out; for a question, the answer is already on its way
    if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); if (found[at] && !asking) onPick(found[at]); }
  };
  const a = asking && got?.q === q ? got.a : undefined;
  const say = () => {
    if (talking) { hush(); setTalking(false); return; }
    if (!a) return;
    setTalking(true);
    speak([a.say, a.detail, ...(a.list ?? []).map((x) => `${x.label}, ${x.text}.`)].join(" ").replace(/¢/g, " cents"), () => setTalking(false));
  };
  // One dish asked about: its own page has the rest
  const one = plan?.topic === "dish" && plan.dish && plan.dish.names.length === 1 ? plan.dish.names[0] : "";
  const chip = "min-h-11 cursor-pointer rounded-full border border-ink/20 bg-white px-4 py-1.5 text-left text-[0.98rem] leading-tight font-medium text-ink hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink";
  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-ink/55 backdrop-blur-[2px] room-sm:px-4 room-sm:py-[7vh]" onKeyDown={onKey} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Find anything" className="flex w-full max-w-[700px] flex-col overflow-hidden bg-white pt-[env(safe-area-inset-top)] room-sm:max-h-[84vh] room-sm:self-start room-sm:rounded-3xl">
        <div className="flex items-center gap-2 border-b border-ink/10 p-3 room-sm:p-4">
          <div className="relative min-w-0 flex-1">
            <IconSearch size={22} stroke={1.8} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
            <input
              ref={field} autoFocus type="text" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} aria-label="What do you want to do?" placeholder="Ask or find anything"
              autoComplete="off" enterKeyHint="search" className={cn(fieldClass, "h-14 pl-12 text-[1.15rem]")}
            />
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-12 shrink-0 cursor-pointer place-items-center rounded-xl text-ink hover:bg-paper-2"><IconX size={24} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!q.trim() && (
            <section aria-label="Questions to try" className="px-4 pt-4 room-sm:px-6">
              <h2 className="m-0 mb-2.5 flex items-center gap-2 font-sans text-[1rem] font-semibold text-ink-soft"><IconMessageQuestion size={21} stroke={1.7} className="text-gold-ink" aria-hidden="true" /> Ask about the restaurant</h2>
              <div className="flex flex-wrap gap-2">{(EXAMPLES as string[]).map((x) => <button key={x} type="button" onClick={() => pose(x)} className={chip}>{x}</button>)}</div>
            </section>
          )}
          {asking && (
            <section aria-label="Answer" aria-live="polite" className="border-b border-ink/10 bg-paper px-5 py-5 room-sm:px-7 room-sm:py-6">
              {a === undefined ? <p className="m-0 flex items-center gap-2.5 text-[1.05rem] text-ink-soft"><IconLoader2 className="animate-spin" size={22} aria-hidden="true" /> Looking that up…</p>
                : !a ? <p className="m-0 text-[1.05rem] text-ink">Couldn't look that up just now. Try again in a minute.</p> : (
                  <div key={got!.q} className="k-rise">
                    <p className="m-0 text-[1.6rem] leading-tight font-semibold text-balance text-ink room-sm:text-[1.9rem]">{a.say}</p>
                    {a.detail && <p className="m-0 mt-2 text-[1.08rem] leading-snug text-ink-soft">{a.detail}</p>}
                    {a.bars.length > 0 && <div className="mt-5"><Bars bars={a.bars} /></div>}
                    {!!a.list?.length && <ul className="m-0 mt-4 list-none divide-y divide-ink/10 p-0">{a.list.map((x, i) => <li key={i} className="flex gap-4 py-2 text-[1.05rem]"><strong className="w-24 shrink-0 font-semibold tabular-nums">{x.label}</strong><span>{x.text}</span></li>)}</ul>}
                    {a.sample && <SampleNote className="mt-4" />}
                    <div className="mt-5 flex flex-wrap gap-2">
                      {a.story && <button type="button" onClick={() => onStory(a.story!)} className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl bg-ink px-4 text-[1rem] font-semibold text-cream"><IconPlayerPlay size={18} aria-hidden="true" /> See that night's story</button>}
                      {one && <button type="button" onClick={() => onDish(one)} className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl bg-ink px-4 text-[1rem] font-semibold text-cream">See this dish's page <IconChevronRight size={18} aria-hidden="true" /></button>}
                      {canSpeak() && <button type="button" onClick={say} aria-pressed={talking} className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border border-ink/20 bg-white px-4 text-[1rem] font-semibold text-ink">{talking ? <IconVolumeOff size={20} aria-hidden="true" /> : <IconVolume size={20} aria-hidden="true" />} {talking ? "Stop" : "Read it to me"}</button>}
                      {a.go && <button type="button" onClick={() => go(a.go![0], a.go![1])} className="inline-flex min-h-12 cursor-pointer items-center gap-1.5 rounded-xl border border-ink/20 bg-white px-4 text-[1rem] font-semibold text-ink">{a.go[2]} <IconChevronRight size={18} aria-hidden="true" /></button>}
                    </div>
                    {a.more.length > 0 && <div className="mt-5"><p className="m-0 mb-2 text-[0.96rem] font-semibold text-ink-soft">Ask next</p><div className="flex flex-wrap gap-2">{a.more.map((x) => <button key={x} type="button" onClick={() => pose(x)} className={chip}>{x}</button>)}</div></div>}
                  </div>
                )}
            </section>
          )}
          {found.length ? (
            <>
              {(!q.trim() || asking) && <h2 className="m-0 px-6 pt-5 pb-1 font-sans text-[1rem] font-semibold text-ink-soft room-sm:px-7">{asking ? "Or go to" : "Or find something to do"}</h2>}
              <ul ref={list} className="m-0 list-none p-2 room-sm:p-3" aria-label="Things to do">
                {found.map((t, i) => (
                  <li key={t.do}>
                    <button type="button" onClick={() => onPick(t)} onPointerMove={() => setAt(i)}
                      className={cn("flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-xl px-3.5 py-2 text-left focus-visible:outline-3 focus-visible:outline-gold-ink", i === at && !asking && "bg-paper-2", asking && "hover:bg-paper-2")}>
                      <span className="min-w-0 flex-1 text-[1.05rem] leading-snug font-medium text-ink">{t.do}</span>
                      <span className="shrink-0 text-[0.9rem] text-ink-soft">{where(t.tab)}</span>
                      <IconChevronRight size={18} stroke={2} className="shrink-0 text-ink-soft" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : !asking && (
            <div className="px-5 py-7 text-center">
              <p className="m-0 mb-5 text-[1.05rem] text-ink-soft">Nothing found for “{q.trim()}”.<br />Try one word, like “soup” or “holiday”, or a question like these:</p>
              <div className="flex flex-wrap justify-center gap-2">{(EXAMPLES as string[]).slice(0, 4).map((x) => <button key={x} type="button" onClick={() => pose(x)} className={chip}>{x}</button>)}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
