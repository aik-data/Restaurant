/*
 * "Find anything" (owners): type what you want to do, in your own words, and go straight to
 * it. The tasks are in lib/kitchen-tasks.js. Opens from the header, or with Ctrl/⌘ + K.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { IconChevronRight, IconSearch, IconX } from "@tabler/icons-react";
import { findTasks } from "@/lib/kitchen-tasks.js";
import { cn } from "@/lib/utils";
import { fieldClass } from "./ui";

export type Task = { do: string; tab: string; section?: string; card?: string; words: string };

export default function Finder({ onClose, onPick, where }: { onClose: () => void; onPick: (t: Task) => void; where: (tab: string) => string }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const found = findTasks(q) as Task[];
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const y = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = y; before?.focus?.({ preventScroll: true }); };
  }, []);
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: "nearest" }); }, [at]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(found.length - 1, i + 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
    if (e.key === "Enter" && e.target instanceof HTMLInputElement && found[at]) { e.preventDefault(); onPick(found[at]); }
  };
  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-ink/55 backdrop-blur-[2px] sm:px-4 sm:py-[8vh]" onKeyDown={onKey} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Find anything" className="flex w-full max-w-[640px] flex-col overflow-hidden bg-white pt-[env(safe-area-inset-top)] sm:max-h-[76vh] sm:rounded-3xl">
        <div className="flex items-center gap-2 border-b border-ink/10 p-3 sm:p-4">
          <div className="relative min-w-0 flex-1">
            <IconSearch size={22} stroke={1.8} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
            <input
              autoFocus type="text" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} aria-label="What do you want to do?" placeholder="What do you want to do?"
              autoComplete="off" className={cn(fieldClass, "h-14 pl-12 text-[1.15rem]")}
            />
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-12 shrink-0 cursor-pointer place-items-center rounded-xl text-ink hover:bg-paper-2"><IconX size={24} /></button>
        </div>
        {found.length ? (
          <ul ref={list} className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-2 sm:p-3" aria-label="Things to do">
            {found.map((t, i) => (
              <li key={t.do}>
                <button type="button" onClick={() => onPick(t)} onPointerMove={() => setAt(i)}
                  className={cn("flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-xl px-3.5 py-2 text-left focus-visible:outline-3 focus-visible:outline-gold-ink", i === at && "bg-paper-2")}>
                  <span className="min-w-0 flex-1 text-[1.05rem] leading-snug font-medium text-ink">{t.do}</span>
                  <span className="shrink-0 text-[0.9rem] text-ink-soft">{where(t.tab)}</span>
                  <IconChevronRight size={18} stroke={2} className="shrink-0 text-ink-soft" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 px-6 py-10 text-center text-[1.05rem] text-ink-soft">Nothing found for “{q.trim()}”.<br />Try one word, like “soup”, “holiday” or “sales”.</p>
        )}
      </div>
    </div>
  );
}
