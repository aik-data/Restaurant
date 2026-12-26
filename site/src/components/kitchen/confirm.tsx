/*
 * "Are you sure?" inside the app, in place of the browser's own pop-ups: before an email goes
 * out, money moves, or something customers see is turned off. Any code can ask:
 *
 *   if (await ask({ title: "Send it?", body: "...", yes: "Send it" })) run(...)
 *
 * stay: only its buttons close it (not Escape or a tap outside), and with `tick` the yes button
 * waits for the box to be ticked. AskHost, in KitchenApp, is what draws it.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { IconAlertTriangle } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { Btn, holdPage } from "./ui";

type Question = { title: string; body?: ReactNode; yes: string; no?: string; danger?: boolean; stay?: boolean; tick?: string };
type Asked = Question & { n: number; answer: (yes: boolean) => void };

let show: ((a: Asked) => void) | null = null;
let count = 0;

/** Asks, and resolves true for yes; false for no, or when the app locks or signs out meanwhile */
export const ask = (q: Question) => new Promise<boolean>((resolve) => { if (show) show({ ...q, n: ++count, answer: resolve }); else resolve(false); });

/** Copies a value; where the browser won't, shows it to copy by hand. True when it was copied */
export async function copyText(what: string, value: string) {
  try { await navigator.clipboard.writeText(value); return true; }
  catch {
    await ask({ title: `Copy ${what}`, body: <>Press and hold to copy it:<span className="mt-2 block rounded-xl bg-paper px-3.5 py-3 break-all text-ink select-all">{value}</span></>, yes: "Done", no: "" });
    return false;
  }
}

export function AskHost() {
  const [q, setQ] = useState<Asked | null>(null);
  const now = useRef<Asked | null>(null);
  useEffect(() => {
    show = (a) => { now.current?.answer(false); now.current = a; setQ(a); };
    return () => { show = null; now.current?.answer(false); now.current = null; };
  }, []);
  if (!q) return null;
  return <Box key={q.n} q={q} onAnswer={(yes) => { now.current = null; setQ(null); q.answer(yes); }} />;
}

function Box({ q, onAnswer }: { q: Asked; onAnswer: (yes: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [ticked, setTicked] = useState(false);
  const answer = useRef(onAnswer);
  answer.current = onAnswer;
  const stay = !!q.stay;
  useEffect(holdPage, []);
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    // Ahead of any box underneath, so Escape closes only this one; Tab stays inside it
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); if (!stay) answer.current(false); }
      if (e.key !== "Tab" || !box.current) return;
      const all = [...box.current.querySelectorAll<HTMLElement>("button:not(:disabled), input")];
      const at = all.indexOf(document.activeElement as HTMLElement);
      const to = e.shiftKey ? (at <= 0 ? all.length - 1 : at - 1) : (at + 1) % all.length;
      e.preventDefault();
      all[to]?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); if (before?.isConnected) before.focus(); };
  }, [stay]);
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center overflow-y-auto overscroll-contain bg-ink/60 px-4 py-6 room-lg:pl-[19rem]" onClick={(e) => { if (!stay && e.target === e.currentTarget) onAnswer(false); }}>
      <div
        ref={box} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="ask-title" aria-describedby={q.body ? "ask-body" : undefined}
        className={cn("w-full max-w-[480px] rounded-2xl bg-white p-6 shadow-[0_30px_60px_-20px_rgb(0_0_0/.6)] outline-none", stay && "border-t-8 border-tomato")}
      >
        <h2 id="ask-title" className="m-0 flex items-start gap-2.5 font-sans text-[1.3rem] leading-snug font-semibold text-ink">
          {stay && <IconAlertTriangle size={28} stroke={1.8} className="shrink-0 text-tomato" aria-hidden="true" />}{q.title}
        </h2>
        {q.body && <div id="ask-body" className="mt-2.5 text-[1.05rem] leading-relaxed text-ink">{q.body}</div>}
        {q.tick && (
          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-ink/20 px-4 py-3.5 text-[1.02rem] font-medium text-ink">
            <input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} className="mt-0.5 size-6 shrink-0 accent-[var(--ink)]" /> {q.tick}
          </label>
        )}
        <div className="mt-6 flex flex-wrap gap-2.5">
          {q.no !== "" && <Btn kind="light" className="min-h-13 flex-1 px-3 py-2 leading-tight" onClick={() => onAnswer(false)}>{q.no ?? "Cancel"}</Btn>}
          <Btn kind="dark" className={cn("min-h-13 flex-1 px-3 py-2 leading-tight", q.danger && "bg-tomato text-white hover:bg-tomato-ink", q.tick && !ticked && "disabled:cursor-not-allowed")} disabled={!!q.tick && !ticked} onClick={() => onAnswer(true)}>{q.yes}</Btn>
        </div>
      </div>
    </div>
  );
}
