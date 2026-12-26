/*
 * A night's story: that night as a few big cards, one thought each (lib/insights.js nightStory),
 * over the whole screen. Next and Back, the arrow keys, or a swipe. It never moves on by itself,
 * so there's time to read, and Read it to me says it out loud (the phone's own voice).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { IconArrowLeft, IconArrowRight, IconLoader2, IconVolume, IconVolumeOff, IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { dayName, dollars, hourName, nightStory } from "@/lib/insights.js";
import { fetchReservations, fetchSales, SignedOut, type Insights, type Sales } from "./api";
import { SampleNote } from "./insight-ui";
import { hush, speak, canSpeak } from "./speak";
import { loadInsights } from "./useInsights";

type StoryCard = { id: string; kicker: string; big: string; text: string; note?: string; usual?: number | null; value?: number; hours?: Record<string, number> };

export default function Story({ token, date, onClose, onSignedOut }: { token: string; date: string; onClose: () => void; onSignedOut: (why?: string) => void }) {
  const [data, setData] = useState<Insights | null>(null);
  const [cards, setCards] = useState<StoryCard[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState(0);
  const [talking, setTalking] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const down = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const d = await loadInsights(token);
      // A long stretch of Clover may still be coming in: this one day is enough here
      let sales: Sales | null = null;
      for (let i = 0; i < 8; i++) { sales = await fetchSales(token, date, date); if (!alive || !sales.pending || sales.error) break; }
      const book = await fetchReservations(token, date).then((r) => r.counts, (e) => { if (e instanceof SignedOut) throw e; return null; });
      if (!alive) return;
      setData(d);
      setCards(nightStory(d, date, sales, book) as StoryCard[]);
    })().catch((e) => { if (!alive) return; if (e instanceof SignedOut) onSignedOut(e.message); else setFailed(true); });
    return () => { alive = false; };
  }, [token, date, onSignedOut]);

  const total = cards?.length ?? 0;
  const move = useCallback((by: number) => { hush(); setTalking(false); setAt((i) => Math.max(0, Math.min(total - 1, i + by))); }, [total]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") move(1);
      if (e.key === "ArrowLeft") move(-1);
      // Tab stays in here: the page behind is covered
      if (e.key === "Tab" && box.current) {
        const all = [...box.current.querySelectorAll<HTMLElement>("button:not(:disabled)")], i = all.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [move, onClose]);
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null, y = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    box.current?.focus();
    return () => { hush(); document.body.style.overflow = y; was?.focus?.({ preventScroll: true }); };
  }, []);

  const c = cards?.[at];
  const say = () => {
    if (talking) { hush(); setTalking(false); return; }
    if (!c) return;
    setTalking(true);
    speak(`${c.kicker}. ${c.big}. ${c.text} ${c.note ?? ""}`.replace(/¢/g, " cents"), () => setTalking(false));
  };
  const round = "inline-flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-2xl px-5 text-[1.1rem] font-semibold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-cream disabled:cursor-default";
  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`The story of ${dayName(date, "")}`} className="k-hero fixed inset-0 z-50 flex flex-col bg-night pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] text-cream outline-none"
      onPointerDown={(e) => { down.current = e.clientX; }} onPointerUp={(e) => { const d = down.current; down.current = null; if (d != null && Math.abs(e.clientX - d) > 60) move(e.clientX < d ? 1 : -1); }}>
      <div className="mx-auto flex w-full max-w-[60rem] items-center gap-3 px-5">
        <p className="m-0 min-w-0 flex-1 text-[1.1rem] leading-snug font-semibold text-gold-2">{dayName(date, data?.today ?? "")}</p>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-13 shrink-0 cursor-pointer place-items-center rounded-2xl border border-cream/30 text-cream hover:border-cream focus-visible:outline-3 focus-visible:outline-cream"><IconX size={26} /></button>
      </div>
      <div aria-hidden="true" className="mx-auto mt-4 flex w-full max-w-[60rem] gap-1.5 px-5">
        {(cards ?? [0]).map((_, i) => <span key={i} className={cn("h-1.5 flex-1 rounded-full transition-colors duration-500", i <= at ? "bg-gold" : "bg-cream/20")} />)}
      </div>

      <div className="mx-auto flex min-h-0 w-full max-w-[60rem] flex-1 flex-col overflow-y-auto px-5 select-none">
        <div className="my-auto py-8" aria-live="polite">
          {failed ? <p className="m-0 text-[1.4rem]">Couldn't load that night just now. Close this and try again in a minute.</p>
            : !cards ? <p className="m-0 flex items-center gap-3 text-[1.2rem]"><IconLoader2 className="animate-spin" size={26} aria-hidden="true" /> Putting the night together…</p>
            : !c ? <p className="m-0 text-[1.6rem]">No sales that night.</p>
            : (
              <div key={at} className="k-rise">
                <p className="m-0 text-[1.25rem] font-semibold text-gold-2">{c.kicker}</p>
                <p className={cn("m-0 mt-3 font-semibold text-balance", c.big.length > 16 ? "text-[clamp(2.6rem,9vw,5rem)]" : "text-[clamp(3.6rem,14vw,8rem)]", "leading-[1.02]")}>{c.big}</p>
                <p className="m-0 mt-5 max-w-[30ch] text-[clamp(1.4rem,3.6vw,2rem)] leading-snug">{c.text}</p>
                {c.usual != null && <Against value={c.value!} usual={c.usual} />}
                {c.hours && <Hours hours={c.hours} />}
                {c.note && <p className="m-0 mt-5 text-[1.2rem] leading-snug text-gold-2">{c.note}</p>}
              </div>
            )}
        </div>
        {data?.sample && <SampleNote dark className="mb-3" />}
      </div>

      <div className="mx-auto flex w-full max-w-[60rem] flex-wrap items-center gap-2.5 px-5">
        <button type="button" onClick={() => move(-1)} disabled={!at} className={cn(round, "border border-cream/30 text-cream hover:border-cream disabled:opacity-35")}><IconArrowLeft size={22} aria-hidden="true" /> Back</button>
        {canSpeak() && c && <button type="button" onClick={say} aria-pressed={talking} className={cn(round, "border border-cream/30 text-cream hover:border-cream max-sm:px-4")}>{talking ? <IconVolumeOff size={22} aria-hidden="true" /> : <IconVolume size={22} aria-hidden="true" />}<span className="max-sm:sr-only">{talking ? "Stop" : "Read it to me"}</span></button>}
        {at < total - 1 ? <button type="button" onClick={() => move(1)} className={cn(round, "ml-auto flex-1 bg-gold text-[#1A120B] hover:bg-gold-2 sm:max-w-56")}>Next <IconArrowRight size={22} aria-hidden="true" /></button>
          : <button type="button" onClick={onClose} className={cn(round, "ml-auto flex-1 bg-gold text-[#1A120B] hover:bg-gold-2 sm:max-w-56")}>Done</button>}
      </div>
    </div>
  );
}

function Against({ value, usual }: { value: number; usual: number }): ReactNode {
  const max = Math.max(value, usual);
  return (
    <div className="mt-7 grid max-w-[36rem] gap-2.5 text-[1.05rem]">
      {[["This night", value, "bg-gold"], ["A usual one", usual, "bg-cream/40"]].map(([label, n, tone]) => (
        <p key={String(label)} className="m-0 grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-3">
          <span>{label}</span><span aria-hidden="true" className="h-5"><span className={cn("k-grow block h-full rounded-r-[4px]", String(tone))} style={{ width: `${(Number(n) / max) * 100}%` }} /></span><span className="tabular-nums">{dollars(Number(n))}</span>
        </p>
      ))}
    </div>
  );
}

function Hours({ hours }: { hours: Record<string, number> }) {
  const list = Object.entries(hours).map(([h, c]) => ({ h: Number(h), c })).sort((a, b) => a.h - b.h);
  const max = Math.max(...list.map((x) => x.c));
  return (
    <ul className="m-0 mt-7 flex h-44 max-w-[36rem] list-none items-stretch gap-3 p-0">
      {list.map((x) => (
        <li key={x.h} className="flex min-w-0 flex-1 flex-col items-center justify-end text-[0.95rem]">
          <span className="tabular-nums">{dollars(x.c)}</span>
          <span aria-hidden="true" className={cn("mt-1 w-full max-w-16 rounded-t-[4px]", x.c === max ? "bg-gold" : "bg-cream/35")} style={{ height: `${(x.c / max) * 65}%` }} />
          <span className="mt-1.5 text-cream/80">{hourName(x.h)}</span>
        </li>
      ))}
    </ul>
  );
}
