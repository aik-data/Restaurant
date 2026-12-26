/*
 * The door list: tonight's reservations over the whole screen, for a tablet or phone at the front.
 * Who's still to come, the next one first, with how long until then (or how late they are) and one big
 * button when they walk in; and who's at their table. Undo stays up a while after each tap. The Reservations tab keeps it up to
 * date, and the screen stays on while it's open (where the device allows it).
 */
import { useEffect, useRef, useState } from "react";
import { IconArrowBackUp, IconDoorEnter, IconPhone, IconX } from "@tabler/icons-react";
import { boardTime } from "@/lib/kitchen-home.js";
import { tehachapiNow, timeLabel, toMinutes } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";
import type { Reservation, ReservationsScreen } from "./api";
import { GuestBadges } from "./CustomerHistory";
import { useOverlay, useStayOn } from "./ui";

type Act = (b: Record<string, unknown>, verb?: string, quiet?: boolean) => Promise<boolean>;
const TONES = { calm: "bg-paper-2 text-ink", soon: "bg-gold text-[#1A120B]", late: "bg-tomato text-white" };
const people = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

export default function DoorList({ s, busy, act, onClose }: { s: ReservationsScreen | null; busy: boolean; act: Act; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => tehachapiNow().minutes);
  const [last, setLast] = useState<{ r: Reservation; to: string } | null>(null);
  useOverlay(box, onClose);
  useStayOn();
  useEffect(() => {
    const id = window.setInterval(() => setNow(tehachapiNow().minutes), 10_000);
    return () => window.clearInterval(id);
  }, []);
  // Undo stays up a while, then gets out of the way
  useEffect(() => {
    if (!last) return;
    const id = window.setTimeout(() => setLast(null), 20_000);
    return () => window.clearTimeout(id);
  }, [last]);
  const byTime = (a: Reservation, b: Reservation) => toMinutes(a.time) - toMinutes(b.time) || a.id - b.id;
  const list = s?.list ?? [];
  const coming = list.filter((r) => r.status === "booked").sort(byTime), here = list.filter((r) => r.status === "seated").sort(byTime), missed = list.filter((r) => r.status === "noshow").sort(byTime);
  const set = async (r: Reservation, status: string) => { if (await act({ action: "status", id: r.id, status }, "Book it anyway", true)) setLast(status === "booked" ? null : { r, to: status }); };
  const heading = "m-0 mb-3 font-sans text-[1.35rem] font-semibold text-ink";
  const back = (r: Reservation) => (
    <button type="button" disabled={busy} onClick={() => set(r, "booked")} className="inline-flex min-h-12 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-ink/20 bg-white px-4 text-[1rem] font-semibold text-ink hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink disabled:opacity-60"><IconArrowBackUp size={19} aria-hidden="true" /> Undo<span className="sr-only">: {r.name}</span></button>
  );
  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Door list" className="fixed inset-0 z-40 flex flex-col bg-paper shadow-[0_-8rem_0_0_var(--color-paper)] pt-[env(safe-area-inset-top)] text-ink outline-none">
      <header className="flex items-center justify-between gap-4 border-b border-ink/12 bg-white px-4 py-3 room-md:px-6">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <p className="m-0 text-[2rem] leading-none font-semibold whitespace-nowrap tabular-nums room-md:text-[2.6rem]">{timeLabel(now)}</p>
          <p className="m-0 text-[1.05rem] leading-tight text-ink-soft room-md:text-[1.25rem]"><strong className="text-ink">{coming.length}</strong> to come <span aria-hidden="true">·</span> <strong className="text-ink">{here.length}</strong> here</p>
        </div>
        <button type="button" onClick={onClose} className="inline-flex min-h-13 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-ink/25 bg-white px-4 text-[1.05rem] font-semibold hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink"><IconX size={24} aria-hidden="true" /> Close<span className="sr-only"> the door list</span></button>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-7 overflow-y-auto p-4 pb-28 room-md:p-6 room-md:pb-28 room-lg:grid-cols-[minmax(0,1fr)_23rem]">
        <section aria-labelledby="door-coming" className="min-w-0">
          <h2 id="door-coming" className={heading}>Still to come</h2>
          {coming.length ? (
            <ol className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,21rem),1fr))] gap-4 p-0">
              {coming.map((r) => {
                const left = boardTime({ pickup_time: r.time }, now) as { tone: keyof typeof TONES; text: string };
                return (
                  <li key={r.id} className="flex flex-col overflow-hidden rounded-2xl border border-ink/10 bg-white shadow-[var(--k-shadow)]">
                    <div className={cn("flex items-center justify-between gap-3 px-4 py-2.5", TONES[left.tone])}>
                      <span className="text-[1.6rem] leading-none font-semibold tabular-nums">{r.label}</span>
                      <span className="text-right text-[1.05rem] leading-tight font-semibold">{left.text}</span>
                    </div>
                    <div className="flex flex-1 flex-col p-4">
                      <p className="m-0 text-[1.5rem] leading-tight font-semibold break-words">{r.name}</p>
                      <p className="m-0 mt-1 text-[1.15rem] text-ink">{people(r.party)}{r.phone && <> <span aria-hidden="true">·</span> <a href={`tel:${r.phone}`} className="inline-flex items-center gap-1 underline underline-offset-3"><IconPhone size={17} aria-hidden="true" />{r.phone}</a></>}</p>
                      <GuestBadges g={r.guest} className="mt-2" />
                      {r.notes && <p className="m-0 mt-3 rounded-lg bg-gold/25 px-3 py-2 text-[1.1rem]">“{r.notes}”</p>}
                      <div className="mt-auto flex gap-2.5 pt-4">
                        <button type="button" disabled={busy} onClick={() => set(r, "seated")} className="min-h-15 flex-1 cursor-pointer rounded-xl bg-gold px-4 text-[1.25rem] font-semibold text-[#1A120B] hover:bg-gold-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-wait disabled:opacity-60">They're here<span className="sr-only">: {r.name}</span></button>
                        <button type="button" disabled={busy} onClick={() => set(r, "noshow")} className="min-h-15 cursor-pointer rounded-xl border border-ink/20 bg-white px-4 text-[1.05rem] font-semibold text-ink-soft hover:border-ink hover:text-ink focus-visible:outline-3 focus-visible:outline-gold-ink disabled:opacity-60">No-show<span className="sr-only">: {r.name}</span></button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : <p className="m-0 flex items-center gap-4 rounded-2xl border border-dashed border-ink/25 p-8 text-[1.2rem] text-ink-soft"><IconDoorEnter size={36} stroke={1.5} className="shrink-0" aria-hidden="true" /> {!s ? "Loading tonight's list…" : list.some((r) => r.status === "seated") ? "Everyone is here." : "Nobody else is booked tonight. New reservations show up here by themselves."}</p>}
        </section>
        <aside className="grid grid-cols-[minmax(0,1fr)] content-start gap-7">
          <section aria-labelledby="door-here">
            <h2 id="door-here" className={heading}>At their tables</h2>
            {here.length ? (
              <ul className="m-0 grid grid-cols-[minmax(0,1fr)] list-none gap-3 p-0">
                {here.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 rounded-2xl border border-ink/10 bg-white p-4">
                    <div className="min-w-0"><p className="m-0 text-[1.15rem] leading-tight font-semibold break-words">{r.name}</p><p className="m-0 mt-0.5 text-[1rem] text-ink-soft">{people(r.party)}, table held to {r.endLabel}</p></div>
                    {back(r)}
                  </li>
                ))}
              </ul>
            ) : <p className="m-0 text-[1.05rem] text-ink-soft">Nobody yet.</p>}
          </section>
          {missed.length > 0 && (
            <section aria-labelledby="door-missed">
              <h2 id="door-missed" className={heading}>Didn't come</h2>
              <ul className="m-0 grid grid-cols-[minmax(0,1fr)] list-none gap-3 p-0">
                {missed.map((r) => <li key={r.id} className="flex items-center justify-between gap-3 rounded-2xl border border-ink/10 bg-white/60 p-4"><p className="m-0 min-w-0 text-[1.05rem] text-ink-soft">{r.name}, {r.label}</p>{back(r)}</li>)}
              </ul>
            </section>
          )}
        </aside>
      </div>
      {last && (
        <div role="status" className="absolute inset-x-0 bottom-0 flex items-center gap-4 bg-ink px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] text-cream room-md:px-6">
          <p className="m-0 min-w-0 flex-1 text-[1.1rem] leading-snug"><strong>{last.r.name}</strong> {last.to === "seated" ? "is here." : "didn't come."}</p>
          {back(last.r)}
        </div>
      )}
    </div>
  );
}
