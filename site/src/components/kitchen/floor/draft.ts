/*
 * An order being taken, kept on this device until it's sent, so closing the pad, a call or a dead battery
 * doesn't lose it. It belongs to the party (when they sat down) or the check it's added to, so it follows
 * them to another table and is gone with them.
 */
import { useCallback, useSyncExternalStore } from "react";
import type { PadLine } from "../api";

export type Draft = { key: string; at: number; lines: PadLine[]; allergy: string; note: string; hold: string[] };
const PRE = "pad:", KEEP_MS = 16 * 3600e3, CHANGED = "pad-draft";
export const shortId = () => Math.random().toString(36).slice(2, 10);
const fresh = (): Draft => ({ key: `${Date.now().toString(36)}-${shortId()}`, at: Date.now(), lines: [], allergy: "", note: "", hold: [] });
const memory = new Map<string, string>(); // where the browser won't keep anything (a private window)

const raw = (id: string) => { try { return localStorage.getItem(PRE + id) ?? memory.get(id) ?? null; } catch { return memory.get(id) ?? null; } };
function read(text: string | null): Draft | null {
  try { const d = JSON.parse(text || "null") as Draft | null; return d && Array.isArray(d.lines) && Date.now() - d.at < KEEP_MS ? d : null; } catch { return null; }
}
function write(id: string, d: Draft | null) {
  const text = d && JSON.stringify(d);
  if (text) memory.set(id, text); else memory.delete(id);
  try {
    if (text) localStorage.setItem(PRE + id, text); else localStorage.removeItem(PRE + id);
    for (const k of Object.keys(localStorage)) if (k.startsWith(PRE) && !read(localStorage.getItem(k))) localStorage.removeItem(k);
  } catch { /* in memory only */ }
  window.dispatchEvent(new Event(CHANGED));
}
const follow = (on: () => void) => { window.addEventListener(CHANGED, on); window.addEventListener("storage", on); return () => { window.removeEventListener(CHANGED, on); window.removeEventListener("storage", on); }; };

/** The draft for a party: what's in it, changing it, and starting over once it's sent */
export function useDraft(id: string) {
  const text = useSyncExternalStore(follow, () => raw(id), () => null), draft = read(text);
  const change = useCallback((to: (d: Draft) => Partial<Draft>) => { const d = read(raw(id)) ?? fresh(), next = { ...d, ...to(d), at: Date.now() }; write(id, next.lines.length || next.allergy || next.note ? next : null); }, [id]);
  const clear = useCallback(() => write(id, null), [id]);
  return { draft, change, clear };
}
