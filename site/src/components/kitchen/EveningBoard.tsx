/*
 * The evening on one board (Reservations): a row for every table reservations may hold, time going
 * across, and each party a bar over the tables it holds for as long as it's expected to stay. The
 * half hours on top say how many tables are free, and tapping one (or a free spot) adds a reservation
 * then. Tapping a party opens it. A request for the night is dashed, where it would fit.
 * On a phone the same evening is a list of half hours. Which row a party is on: lib/reservations.js.
 */
import { useEffect, useState } from "react";
import { IconCheck, IconPlus } from "@tabler/icons-react";
import { tehachapiNow, timeLabel, toHHMM, toMinutes } from "@/lib/pickup.js";
import { boardRows, heldAt } from "@/lib/reservations.js";
import { cn } from "@/lib/utils";
import type { Reservation, ReservationsScreen } from "./api";
import { Card, useWide } from "./ui";

const HALF = 30, STEP = 15;
const ROW = 3.35; // a table's row, in rem
const people = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;
const tables = (n: number) => `${n} ${n === 1 ? "table" : "tables"}`;
const shortTime = (m: number) => timeLabel(m).replace(/ [AP]M$/, "");
type Party = { r: Reservation; rows: number[] };

export default function EveningBoard({ s, onAdd, onParty }: { s: ReservationsScreen; onAdd: (time: string) => void; onParty: (r: Reservation) => void }) {
  const wide = useWide(760);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (s.date !== s.today) { setNow(null); return; }
    const tick = () => setNow(tehachapiNow().minutes);
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, [s.date, s.today]);

  const open = s.hours ? toMinutes(s.hours.open) : null, close = s.hours ? toMinutes(s.hours.close) : null;
  const first = Math.floor(toMinutes(s.timeline[0].time) / HALF) * HALF;
  const last = Math.ceil((toMinutes(s.timeline[s.timeline.length - 1].time) + STEP) / HALF) * HALF;
  const halves = Array.from({ length: (last - first) / HALF }, (_, i) => first + i * HALF);
  /** A party can still be booked to start then */
  const starts = (m: number) => open != null && close != null && m >= open && m <= close - STEP && (now == null || m + HALF > now);
  const held = (m: number) => Math.max(heldAt(s.list, m), heldAt(s.list, m + STEP));
  const inIt = (m: number) => s.list.filter((r) => (r.status === "booked" || r.status === "seated") && toMinutes(r.time) < m + HALF && toMinutes(r.time) + r.minutes > m);
  const free = (m: number) => s.limit - held(m);
  const asks = s.list.some((r) => r.status === "requested");

  return (
    <Card title="Tables through the evening" hint={wide
      ? <>Each row is one table ({s.limit} for reservations{s.night != null && " this night"}). Tap a time or a free spot to add a reservation, or a party to change it.</>
      : <>How full each half hour is. Tap one to add a reservation then.</>}>
      {wide ? <Board {...{ s, first, last, halves, now, close, starts, free, onAdd, onParty }} /> : (
        <ul className="m-0 -my-2 list-none divide-y divide-ink/10 p-0">
          {halves.map((m) => {
            const names = inIt(m).map((r) => r.name).join(", "), used = held(m);
            const inside = <>
              <span className={cn("text-[1.05rem] whitespace-nowrap tabular-nums", starts(m) && "font-semibold", now != null && m <= now && now < m + HALF ? "text-gold-ink" : "text-ink")}><Time m={m} /></span>
              <span className="min-w-0">
                <span aria-hidden="true" className={cn("flex gap-[3px]", !starts(m) && "opacity-55")}>{Array.from({ length: Math.max(s.limit, used) }, (_, i) => <span key={i} className={cn("h-4 flex-1 rounded-[4px]", i >= s.limit ? "bg-tomato" : i < used ? "bg-ink" : "bg-paper-2")} />)}</span>
                {names && <span className="mt-1 line-clamp-3 text-[0.92rem] leading-tight break-words text-ink-soft">{names}<span className="sr-only">.</span></span>}
              </span>
              <span className={cn("text-right text-[0.96rem] font-semibold whitespace-nowrap", s.limit - used > 0 ? "text-ink-soft" : "text-tomato-ink")}><Free n={free(m)} add={starts(m)} /></span>
            </>;
            const row = "grid w-full grid-cols-[3.2rem_minmax(0,1fr)_auto_1.4rem] items-center gap-3 py-2.5 min-h-14 text-left";
            return (
              <li key={m}>
                {starts(m) ? <button type="button" onClick={() => onAdd(toHHMM(m))} className={cn(row, "cursor-pointer rounded-lg focus-visible:outline-3 focus-visible:outline-gold-ink")}>{inside}<IconPlus size={20} stroke={2} className="text-gold-ink" aria-hidden="true" /></button>
                  : <div className={row}>{inside}</div>}
              </li>
            );
          })}
        </ul>
      )}
      {wide && (
        <p className="m-0 mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[0.92rem] text-ink-soft">
          <span className="inline-flex items-center gap-2"><span className="size-4 rounded-[4px] bg-ink" /> Booked</span>
          <span className="inline-flex items-center gap-2"><span className="grid size-4 place-items-center rounded-[4px] bg-[#2F6B3F] text-white"><IconCheck size={12} stroke={3} aria-hidden="true" /></span> Here</span>
          {asks && <span className="inline-flex items-center gap-2"><span className="size-4 rounded-[4px] border-2 border-dashed border-ink/50 bg-white" /> Asked for, not confirmed</span>}
          {s.counts.over > 0 && <span className="inline-flex items-center gap-2"><span className="size-4 rounded-[4px] bg-ink ring-2 ring-tomato ring-offset-1" /> Over the limit</span>}
        </p>
      )}
    </Card>
  );
}

/** "5:00", and how many tables are free then: "2 free" or "Full" (said in full to a screen reader) */
const Time = ({ m }: { m: number }) => <>{shortTime(m)}<span className="sr-only"> {timeLabel(m).slice(-2)}:</span></>;
const Free = ({ n, add }: { n: number; add: boolean }) => <>{n > 0 ? `${n} free` : "Full"}<span className="sr-only">{n > 0 ? ` ${n === 1 ? "table" : "tables"}` : ""}.{add && " Add a reservation"}</span></>;

function Board({ s, first, last, halves, now, close, starts, free, onAdd, onParty }: {
  s: ReservationsScreen; first: number; last: number; halves: number[]; now: number | null; close: number | null;
  starts: (m: number) => boolean; free: (m: number) => number; onAdd: (time: string) => void; onParty: (r: Reservation) => void;
}) {
  const [ghost, setGhost] = useState<{ row: number; m: number } | null>(null);
  const span = last - first, at = (m: number) => `${((m - first) / span) * 100}%`;
  const { rows, parties } = boardRows(s.list, s.limit) as { rows: number; parties: Party[] };
  // With many tables, the ones nobody holds all evening are a line of words
  const used = Math.max(0, ...parties.flatMap((p) => p.rows)) + (parties.length ? 1 : 0);
  const shown = Math.min(rows, Math.max(used + 1, 4)), hidden = rows - shown;
  const spot = (e: React.PointerEvent | React.MouseEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    const m = first + Math.floor(((e.clientX - box.left) / box.width) * (span / STEP)) * STEP, row = Math.floor(((e.clientY - box.top) / box.height) * shown);
    const taken = parties.some((p) => p.rows.includes(row) && toMinutes(p.r.time) < m + STEP && toMinutes(p.r.time) + p.r.minutes > m);
    return row >= 0 && row < s.limit && starts(m) && !taken ? { row, m } : null;
  };
  return (
    <div>
      <div className={cn("relative", now != null && now > first && now < last ? "h-[4.7rem]" : "h-15")}>
        {halves.map((m) => {
          const box = { left: at(m), width: `calc(${(HALF / span) * 100}% - 3px)` };
          return starts(m) ? (
            <button key={m} type="button" onClick={() => onAdd(toHHMM(m))} style={box}
              className="absolute top-0 flex h-13 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-lg bg-paper leading-tight text-ink hover:bg-gold/30 focus-visible:outline-3 focus-visible:outline-gold-ink">
              <span className="text-[min(0.98rem,1.45vw)] font-semibold tabular-nums"><Time m={m} /></span>
              <span className={cn("text-[min(0.84rem,1.25vw)] whitespace-nowrap", free(m) > 0 ? "text-ink-soft" : "font-semibold text-tomato-ink")}><Free n={free(m)} add /></span>
            </button>
          ) : <p key={m} style={box} className="absolute top-0 m-0 flex h-13 items-center justify-center text-[min(0.92rem,1.4vw)] text-ink-soft tabular-nums">{shortTime(m)}</p>;
        })}
      </div>
      <div className="relative" style={{ height: `${shown * ROW}rem` }}>
        <div aria-hidden="true" className={cn("absolute inset-0", ghost && "cursor-copy")} onPointerMove={(e) => { if (e.pointerType === "mouse") { const g = spot(e); setGhost((was) => (was?.row === g?.row && was?.m === g?.m ? was : g)); } }}
          onPointerLeave={() => setGhost(null)} onClick={(e) => { const g = spot(e); if (g) onAdd(toHHMM(g.m)); }}>
          {Array.from({ length: shown }, (_, i) => <span key={i} className={cn("absolute inset-x-0 rounded-lg border", i < s.limit ? "border-ink/8 bg-paper/55" : "border-tomato/30 bg-tomato/8")} style={{ top: `${i * ROW}rem`, height: `${ROW - 0.3}rem` }} />)}
          {halves.slice(1).map((m) => <span key={m} className="absolute inset-y-0 border-l border-ink/10" style={{ left: at(m) }} />)}
          {close != null && close > first && close < last && <span className="absolute inset-y-0 border-l-2 border-ink/35" style={{ left: at(close) }} />}
          {now != null && now > first && <span className="absolute inset-y-0 left-0 bg-ink/5" style={{ width: at(Math.min(now, last)) }} />}
          {ghost && <span className="absolute grid place-items-center rounded-lg border-2 border-dashed border-gold-ink bg-white text-[0.95rem] font-semibold text-gold-ink" style={{ left: at(ghost.m), width: `${(75 / span) * 100}%`, top: `${ghost.row * ROW}rem`, height: `${ROW - 0.3}rem` }}>+ {timeLabel(ghost.m)}</span>}
        </div>
        {now != null && now > first && now < last && <span aria-hidden="true" className="pointer-events-none absolute -top-2 bottom-0 border-l-[3px] border-gold-ink" style={{ left: at(now) }}><span className="absolute -top-3 left-0 -translate-x-1/2 rounded-full bg-gold-ink px-2 py-px text-[0.8rem] leading-tight font-semibold text-white">Now</span></span>}
        {parties.map(({ r, rows: mine }) => {
          const asked = r.status === "requested", here = r.status === "seated", start = toMinutes(r.time);
          // Tables next to each other are one bar; ones apart are two
          const runs = mine.reduce<number[][]>((out, i) => { const run = out.at(-1); if (run && run.at(-1) === i - 1) run.push(i); else out.push([i]); return out; }, []);
          return runs.map((run, k) => (
            <button key={`${r.id}-${k}`} type="button" onClick={() => onParty(r)} tabIndex={k ? -1 : undefined} aria-hidden={k ? true : undefined}
              className={cn("absolute flex cursor-pointer flex-col justify-center overflow-hidden rounded-lg px-2.5 text-left leading-tight transition-[filter] hover:brightness-110 focus-visible:z-10 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-gold-ink",
                asked ? "border-2 border-dashed border-ink/50 bg-white text-ink hover:brightness-95" : here ? "bg-[#2F6B3F] text-white" : "bg-ink text-cream", r.over && "ring-2 ring-tomato ring-offset-1")}
              style={{ left: at(start), width: `calc(${(r.minutes / span) * 100}% - 3px)`, top: `${run[0] * ROW}rem`, height: `${run.length * ROW - 0.3}rem` }}>
              <span className="flex w-full items-center gap-1.5 text-[1rem] font-semibold">{here && <IconCheck size={17} stroke={2.6} className="shrink-0" aria-hidden="true" />}<span className="truncate">{r.name}</span></span>
              <span className="w-full truncate text-[0.9rem] opacity-85">{r.label.replace(/ [AP]M$/, "")}<span className="sr-only"> {r.label.slice(-2)} to {r.endLabel}</span> · {people(r.party)}<span className="sr-only">, {tables(r.tables)}{asked ? ", asked for, not confirmed" : here ? ", here" : ""}{r.over && ", over the limit"}</span></span>
              {run.length > 1 && r.notes && <span className="mt-1 line-clamp-2 w-full text-[0.9rem] opacity-85">“{r.notes}”</span>}
            </button>
          ));
        })}
      </div>
      {hidden > 0 && <p className="m-0 mt-2 text-[0.95rem] text-ink-soft">{hidden === 1 ? "1 more table is" : `${hidden} more tables are`} free all evening.</p>}
    </div>
  );
}
