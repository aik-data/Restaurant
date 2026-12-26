/*
 * The top of the owners' Home: tonight's sales as they come in, drawn against a usual night
 * like this one (lib/insights.js): a soft band where most nights fall, a dashed line for the
 * usual one, and tonight's own line in gold. What it means is said in words beside it.
 */
import { useState, type PointerEvent } from "react";
import { IconChevronRight, IconPlayerPlay } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { dollars, tonight, weekdayOf, DAYS } from "@/lib/insights.js";
import { hoursOn, tehachapiNow, timeLabel } from "@/lib/pickup.js";
import type { Insights, State } from "./api";
import { CountUp, SampleNote, useWidth } from "./insight-ui";

type Point = { minute: number; usual: number | null; low: number | null; high: number | null; sales: number | null };
type Night = {
  phase: "closed" | "before" | "open" | "after"; sales: number; usual: { nights: number; sales: number; low: number; high: number } | null; name: string;
  line: Point[]; now: { minute: number; sales: number } | null; finish?: number | null; headline: string; detail: string; ahead?: number; same?: boolean;
};

export default function TonightHero({ data, failed, state, onSales, onStory }: { data: Insights | null; failed: boolean; state: State; onSales: () => void; onStory: (date: string) => void }) {
  const n = data ? (tonight(data, tehachapiNow(new Date(data.at)).minutes, hoursOn(data.today, state.schedule, state.live)) as Night) : null;
  const last = data?.days.filter((d) => d.date < data.today).at(-1)?.date;
  const story = n?.phase === "after" && n.sales > 0 ? data!.today : last;
  const live = n?.phase === "open";
  return (
    <section aria-label="Tonight" className="k-hero relative grid grid-cols-[minmax(0,1fr)] overflow-hidden rounded-3xl bg-night text-cream lg:grid-cols-[minmax(17rem,5fr)_minmax(0,8fr)]">
      <div className="relative z-1 flex flex-col p-5 sm:p-7 lg:pr-2">
        <h2 className="m-0 flex items-center gap-2.5 font-sans text-[1.05rem] font-semibold text-gold-2">
          {live && <span aria-hidden="true" className="k-live size-2.5 rounded-full bg-open" />}
          {data && !data.clover ? "Online sales today" : "Sales today"}
        </h2>
        <p className="m-0 mt-2 text-[clamp(3rem,13vw,4.6rem)] leading-none font-semibold tracking-tight tabular-nums">{n ? <CountUp value={n.sales} /> : failed ? "—" : "…"}</p>
        <p className="m-0 mt-4 text-[1.3rem] leading-snug font-semibold">{n ? n.headline : failed ? "Couldn't load sales just now" : "Adding up tonight…"}</p>
        <p className="m-0 mt-1 text-[1.02rem] leading-snug text-cream/80">{n ? n.detail || (n.phase === "closed" ? "Enjoy the day off." : "") : failed ? "It tries again in a minute." : ""}</p>
        {data?.sample && <SampleNote dark className="mt-4" />}
        <div className="mt-5 flex flex-wrap gap-2.5 lg:mt-auto lg:pt-5">
          {story && (
            <button type="button" onClick={() => onStory(story)} className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl bg-gold px-4 text-[1rem] font-semibold text-[#1A120B] hover:bg-gold-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-cream">
              <IconPlayerPlay size={19} stroke={2} aria-hidden="true" /> {story === data!.today ? "Tonight's story" : `${DAYS[weekdayOf(story)]}'s story`}
            </button>
          )}
          <button type="button" onClick={onSales} className="inline-flex min-h-12 cursor-pointer items-center gap-1.5 rounded-xl border border-cream/30 px-4 text-[1rem] font-semibold text-cream hover:border-cream focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-cream">
            All sales <IconChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
      {n && n.phase !== "closed" && n.usual ? <Evening n={n} /> : <div aria-hidden="true" className="hidden min-h-72 lg:block" />}
    </section>
  );
}

const H = 300, TOP = 34, BOTTOM = 40, LEFT = 14, RIGHT = 22;

function Evening({ n }: { n: Night }) {
  const [box, width] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState<number | null>(null);
  const line = n.line, first = line[0].minute, last = line[line.length - 1].minute;
  const max = Math.max(...line.map((p) => Math.max(p.high ?? 0, p.sales ?? 0)), n.finish ?? 0, 1) * 1.06;
  const x = (m: number) => LEFT + ((m - first) / (last - first)) * (width - LEFT - RIGHT);
  const y = (v: number) => TOP + (1 - v / max) * (H - TOP - BOTTOM);
  const path = (pts: [number, number][]) => pts.map(([a, b], i) => `${i ? "L" : "M"}${x(a).toFixed(1)} ${y(b).toFixed(1)}`).join("");
  const usual = line.map((p) => [p.minute, p.usual ?? 0] as [number, number]);
  const band = path([...line.map((p) => [p.minute, p.high ?? 0] as [number, number]), ...[...line].reverse().map((p) => [p.minute, p.low ?? 0] as [number, number])]) + "Z";
  const mine = line.filter((p) => p.sales != null).map((p) => [p.minute, p.sales!] as [number, number]);
  if (n.now && (!mine.length || n.now.minute > mine[mine.length - 1][0])) mine.push([n.now.minute, n.now.sales]);
  // From here to the finish, in the shape of a usual evening
  const left = line.filter((q) => n.now && q.minute > n.now.minute), byNow = n.now && n.ahead != null ? n.now.sales - n.ahead : 0, rest = usual[usual.length - 1][1] - byNow;
  const ahead: [number, number][] = n.finish != null && n.now ? [[n.now.minute, n.now.sales], ...left.map((q) => [q.minute, n.now!.sales + (rest > 0 ? ((q.usual ?? 0) - byNow) / rest : 1) * (n.finish! - n.now!.sales)] as [number, number])] : [];
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setAt(Math.max(0, Math.min(line.length - 1, Math.round(((px - LEFT) / (width - LEFT - RIGHT)) * (line.length - 1)))));
  };
  const p = at == null ? null : line[at];
  const tip = p ? Math.min(Math.max(x(p.minute), 92), width - 92) : 0;
  const usualEnd = usual[usual.length - 1];
  return (
    <div ref={box} className="relative min-w-0 self-end px-0 pb-3 lg:pb-5">
      <div className="flex flex-wrap gap-x-5 gap-y-1 px-5 text-[0.92rem] text-cream/85 sm:px-7 lg:absolute lg:top-4 lg:right-5 lg:px-0">
        {n.now && <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="h-1 w-6 rounded-full bg-gold-2" /> Tonight</span>}
        <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="w-6 border-t-2 border-dashed border-cream/75" /> A usual {n.name}</span>
        <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="h-3.5 w-6 rounded-sm bg-cream/20" /> Most {n.name}s</span>
        {n.finish != null && <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="w-6 border-t-3 border-dotted border-gold-2/70" /> Heading for</span>}
      </div>
      {width > 0 && (
        <svg width={width} height={H} className="mt-2 block touch-pan-y lg:mt-8" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} role="img"
          aria-label={`Sales through the evening. ${n.now ? `Tonight: ${dollars(n.now.sales)} by ${timeLabel(n.now.minute)}. ` : ""}A usual ${n.name} ends around ${dollars(n.usual!.sales)}.`}>
          {line.filter((q) => q.minute % 60 === 0).map((q) => (
            <g key={q.minute}>
              <line x1={x(q.minute)} x2={x(q.minute)} y1={TOP} y2={H - BOTTOM} stroke="var(--cream)" strokeOpacity={0.08} />
              <text x={q.minute === last ? width - 8 : x(q.minute)} y={H - 14} textAnchor={q.minute === last ? "end" : "middle"} fill="var(--cream)" fillOpacity={0.78} style={{ fontSize: "0.88rem" }}>{timeLabel(q.minute).replace(":00", "")}</text>
            </g>
          ))}
          <line x1={LEFT} x2={width - RIGHT} y1={H - BOTTOM} y2={H - BOTTOM} stroke="var(--cream)" strokeOpacity={0.25} />
          <path d={band} fill="var(--cream)" fillOpacity={0.12} />
          <path d={path(usual)} fill="none" stroke="var(--cream)" strokeOpacity={0.75} strokeWidth={2} strokeDasharray="2 6" strokeLinecap="round" />
          {n.finish != null && n.now && <path d={path(ahead)} fill="none" stroke="var(--gold-2)" strokeOpacity={0.6} strokeWidth={2.5} strokeDasharray="1 8" strokeLinecap="round" />}
          {mine.length > 1 && <path d={`${path(mine)}L${x(mine[mine.length - 1][0])} ${y(0)}L${x(mine[0][0])} ${y(0)}Z`} fill="var(--gold)" fillOpacity={0.16} />}
          {mine.length > 1 && <path className="k-draw" pathLength={1} d={path(mine)} fill="none" stroke="var(--gold-2)" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />}
          {n.now && <>
            {n.phase === "open" && <circle className="k-ring" cx={x(n.now.minute)} cy={y(n.now.sales)} r={8} fill="none" stroke="var(--gold-2)" strokeWidth={2} />}
            <circle cx={x(n.now.minute)} cy={y(n.now.sales)} r={7} fill="var(--gold-2)" stroke="var(--night)" strokeWidth={2} />
          </>}
          {!p && !(n.now && Math.abs(y(n.now.sales) - y(usualEnd[1])) < 30 && n.now.minute > last - 60) && <text x={x(last)} y={y(usualEnd[1]) + ((n.finish ?? 0) > usualEnd[1] ? 24 : -12)} textAnchor="end" fill="var(--cream)" style={{ fontSize: "0.92rem" }}>{dollars(usualEnd[1])}</text>}
          {p && <line x1={x(p.minute)} x2={x(p.minute)} y1={TOP} y2={H - BOTTOM} stroke="var(--cream)" strokeOpacity={0.5} />}
        </svg>
      )}
      {p && (
        <p className={cn("pointer-events-none absolute m-0 w-46 -translate-x-1/2 rounded-xl bg-cream px-3 py-2 text-[0.92rem] leading-snug text-ink shadow-lg", "top-9 lg:top-14")} style={{ left: tip }}>
          <strong className="block">By {timeLabel(p.minute)}</strong>
          {p.sales != null && <span className="block">Tonight: {dollars(p.sales)}</span>}
          <span className="block">Usual: {dollars(p.usual ?? 0)}</span>
        </p>
      )}
    </div>
  );
}
