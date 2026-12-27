/*
 * Arranging the tables (owners, Settings, Dining room): the room as it is, each table dragged to where
 * it stands, or moved a step at a time with the arrows. A booth comes to rest against its wall and right
 * up to the next one (lib/floor.js snap). Nothing changes for the servers until it's saved.
 */
import { useMemo, useRef, useState } from "react";
import { IconArrowDown, IconArrowLeft, IconArrowRight, IconArrowUp, IconMinus, IconPlus, IconRotateClockwise, IconTrash } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { DEFAULT_FLOOR, furniture, LIFT, MAX_SEATS, MAX_TABLES, overlaps, roomView, SHAPES, snap, spotsOf } from "@/lib/floor.js";
import type { FloorShape, FloorTable } from "../api";
import { ask } from "../confirm";
import { Btn, Choice, fieldClass, Label, useOverlay, useWide } from "../ui";
import Scene from "./Scene";
import type { Stand } from "./stage";

const STEP = 20;

export default function Arrange({ floor: was, usual, busy, save, onClose }: { floor: FloorTable[]; usual: boolean; busy: boolean; save: (body: { floor: FloorTable[] } | { reset: true }) => Promise<boolean>; onClose: () => void }) {
  const beside = useWide(900), view = useMemo(() => roomView(false), []);
  const [floor, setFloor] = useState(was);
  const [id, setId] = useState(was[0].id);
  const [typed, setTyped] = useState<string | null>(null); // a number being typed, before it's one that can be used
  const box = useRef<HTMLDivElement>(null), room = useRef<HTMLDivElement>(null), held = useRef<{ dx: number; dy: number } | null>(null);
  const changed = JSON.stringify(floor) !== JSON.stringify(was), t = floor.find((x) => x.id === id);
  const leave = async () => { if (!changed || (await ask({ title: "Leave without saving?", body: "The tables go back to how they were.", yes: "Leave", no: "Keep arranging" }))) onClose(); };
  useOverlay(box, leave);
  const change = (to: Partial<FloorTable>) => setFloor((l) => l.map((x) => (x.id === id ? { ...x, ...to } : x)));
  const move = (table: FloorTable, x: number, y: number, pull?: number) => { const p = snap(floor, table, x, y, pull); setFloor((l) => l.map((o) => (o.id === table.id ? { ...o, ...p } : o))); };
  const stands = (furniture(floor, spotsOf(floor), view, () => 0) as Omit<Stand, "state" | "part" | "party" | "dishes">[]).map((f): Stand => ({ ...f, state: "free", part: 0, party: "", dishes: [], lit: f.tables[0] === id }));
  const at = (e: React.PointerEvent) => { const r = room.current!.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * view.w, y: ((e.clientY - r.top) / r.height) * view.h }; };
  const rename = (v: string) => {
    const to = v.trim().toUpperCase();
    if (/^[A-Z0-9]{1,4}$/.test(to) && !floor.some((x) => x.id === to && x.id !== id)) { change({ id: to }); setId(to); setTyped(null); } else setTyped(v);
  };
  const add = () => {
    let n = 1;
    while (floor.some((x) => x.id === String(n))) n++;
    setFloor((l) => [...l, { id: String(n), shape: "table", x: 520, y: 480, turn: 0, seats: 4 }]);
    setId(String(n)); setTyped(null);
  };
  const over = overlaps(floor) as string[][];
  const arrow = (label: string, I: typeof IconArrowUp, dx: number, dy: number, cell: string) => t && <button key={label} type="button" aria-label={`Move table ${id} ${label}`} onClick={() => move(t, t.x + dx, t.y + dy, 8)} className={cn("grid size-13 cursor-pointer place-items-center rounded-xl border border-ink/25 bg-white hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink", cell)}><I size={24} aria-hidden="true" /></button>;
  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Arrange the tables" className="fixed inset-0 z-40 flex flex-col bg-[#0D0A08] pt-[env(safe-area-inset-top)] text-cream shadow-[0_-8rem_0_0_#0D0A08] outline-none">
      <header className="flex flex-wrap items-center gap-3 border-b border-cream/12 px-4 py-2.5">
        <h2 className="m-0 mr-auto font-display text-[1.55rem] leading-none text-cream italic">Arrange the tables</h2>
        <Btn kind="light" onClick={leave}>Cancel</Btn>
        <Btn kind="gold" disabled={!changed || busy || typed !== null} onClick={async () => { if (await save({ floor })) onClose(); }}>Save</Btn>
      </header>
      <div className={cn("min-h-0 flex-1 gap-4", beside ? "grid grid-cols-[minmax(0,1fr)_21rem] overflow-hidden p-4" : "flex flex-col overflow-y-auto p-3 *:shrink-0")}>
        <div className={cn(beside && "@container-size grid min-h-0 place-items-center")}>
          <div style={{ width: beside ? `min(100cqw, calc(100cqh * ${view.w / view.h}))` : "100%" }}>
            <Scene ref={room} view={view} stands={stands} still className="w-full">
              {stands.map((f) => {
                const table = floor.find((x) => x.id === f.tables[0])!;
                return (
                  <button key={f.key} type="button" aria-pressed={id === table.id} aria-label={`Table ${table.id}, ${SHAPES[table.shape].label.toLowerCase()}, seats ${table.seats}`} onClick={() => { setId(table.id); setTyped(null); }}
                    onPointerDown={(e) => { const p = at(e); held.current = { dx: table.x - p.x, dy: table.y - p.y }; setId(table.id); setTyped(null); e.currentTarget.setPointerCapture(e.pointerId); }}
                    onPointerMove={(e) => { if (!held.current) return; const p = at(e); move(table, p.x + held.current.dx, p.y + held.current.dy); }}
                    onPointerUp={() => { held.current = null; }} onPointerCancel={() => { held.current = null; }}
                    className={cn("absolute grid -translate-1/2 cursor-grab touch-none place-items-center rounded-[1.2rem] border-3 bg-transparent focus-visible:outline-4 focus-visible:outline-white active:cursor-grabbing", id === table.id ? "z-1 border-white bg-white/4" : "border-transparent hover:border-white/45")}
                    style={{ left: `${(f.x / view.w) * 100}%`, top: `${((f.y - LIFT) / view.h) * 100}%`, width: `${(f.w / view.w) * 100}%`, height: `${(f.h / view.h) * 100}%` }}>
                    <span className="relative text-[clamp(1.2rem,4.3cqw,2.7rem)] leading-none font-bold text-white [text-shadow:0_2px_6px_#000,0_0_14px_#000]" style={{ left: `${((f.top.x - f.x) / view.w) * 100}cqw`, top: `${((f.top.y - f.y) / view.w) * 100}cqw` }}>{table.id}</span>
                  </button>
                );
              })}
            </Scene>
          </div>
        </div>
        <div className={cn("grid content-start gap-4 rounded-3xl bg-white p-4 text-ink", beside && "min-h-0 overflow-y-auto")}>
          <p className="m-0 text-[1rem] leading-snug text-ink-soft">Drag a table, or tap it and use the arrows. Booths line up against the wall and each other.</p>
          {over.length > 0 && <p role="status" className="m-0 rounded-xl bg-gold/25 px-3 py-2 text-[1rem] font-medium">{over.map(([a, b]) => `Tables ${a} and ${b}`).join(", ")} are on top of each other.</p>}
          {t && <>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="arr-no">Table number</Label><input id="arr-no" value={typed ?? t.id} maxLength={4} autoComplete="off" onChange={(e) => rename(e.target.value)} aria-invalid={typed !== null} aria-describedby={typed !== null ? "arr-no-why" : undefined} className={fieldClass} /></div>
              <div role="group" aria-label="Seats"><span className="mb-1.5 block text-[1rem] font-medium">Seats</span>
                <div className="flex items-center gap-2">
                  <button type="button" aria-label="One seat fewer" disabled={t.seats <= 1} onClick={() => change({ seats: t.seats - 1 })} className="grid size-12 cursor-pointer place-items-center rounded-xl border border-ink/25 bg-white hover:border-ink disabled:opacity-40"><IconMinus size={20} aria-hidden="true" /></button>
                  <strong role="status" className="min-w-7 text-center text-[1.25rem] tabular-nums">{t.seats}</strong>
                  <button type="button" aria-label="One seat more" disabled={t.seats >= MAX_SEATS} onClick={() => change({ seats: t.seats + 1 })} className="grid size-12 cursor-pointer place-items-center rounded-xl border border-ink/25 bg-white hover:border-ink disabled:opacity-40"><IconPlus size={20} aria-hidden="true" /></button>
                </div>
              </div>
            </div>
            {typed !== null && <p id="arr-no-why" role="alert" className="m-0 text-[1rem] font-medium text-tomato">{typed.trim() ? "Another table has that number, or it isn't one: up to 4 letters and numbers." : "Type its number."}</p>}
            <Choice label="What it is" options={(Object.keys(SHAPES) as FloorShape[]).map((k) => ({ value: k, label: SHAPES[k].label }))} value={t.shape} onChange={(shape) => change({ shape, seats: SHAPES[shape].seats })} />
            <div className="flex flex-wrap items-center gap-4">
              <div role="group" aria-label="Move it" className="grid grid-cols-3 gap-1.5">
                {arrow("up", IconArrowUp, 0, -STEP, "col-start-2")}{arrow("left", IconArrowLeft, -STEP, 0, "col-start-1 row-start-2")}{arrow("down", IconArrowDown, 0, STEP, "col-start-2 row-start-2")}{arrow("right", IconArrowRight, STEP, 0, "col-start-3 row-start-2")}
              </div>
              <Btn kind="light" onClick={() => change({ turn: (t.turn + 90) % 360 })}><IconRotateClockwise size={20} aria-hidden="true" /> Turn it</Btn>
            </div>
          </>}
          <div className="flex flex-wrap gap-2 border-t border-ink/10 pt-4">
            <Btn kind="light" disabled={floor.length >= MAX_TABLES} onClick={add}><IconPlus size={20} aria-hidden="true" /> Add a table</Btn>
            {t && <Btn kind="light" disabled={floor.length < 2} onClick={async () => { if (await ask({ title: `Take table ${id} off the map?`, body: "Nothing changes for the servers until you save.", yes: "Take it off" })) { const rest = floor.filter((x) => x.id !== id); setFloor(rest); setId(rest[0].id); setTyped(null); } }}><IconTrash size={20} aria-hidden="true" /> Take it off</Btn>}
            {(!usual || changed) && <Btn kind="ghost" disabled={busy} onClick={async () => {
              if (!(await ask({ title: "Put back the usual layout?", body: "All the tables go back to where they stood on your drawing, with their usual numbers and seats.", yes: "Put it back" }))) return;
              if (usual) { setFloor(DEFAULT_FLOOR as FloorTable[]); setId(DEFAULT_FLOOR[0].id); setTyped(null); } else if (await save({ reset: true })) onClose();
            }}>Back to the usual layout</Btn>}
          </div>
        </div>
      </div>
    </div>
  );
}
