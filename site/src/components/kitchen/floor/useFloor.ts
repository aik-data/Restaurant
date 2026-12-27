/* The dining room's data: read again every few seconds while it's on screen, and right away after a change */
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchFloor, fetchPad, floorAct, SignedOut, type FloorScreen, type PadMenu } from "../api";

const EVERY_MS = 5000;
const QUIET_MS = 10000; // when nothing has changed for a while
const QUIET_READS = 12;
const WORST_MS = 40000; // the longest it waits between tries when the server isn't answering

export function useFloor(token: string, onSignedOut: (why: string) => void, say: (kind: "ok" | "err", text: string) => void) {
  const [s, setS] = useState<FloorScreen | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saves = useRef(0); // so a read that started before a change can't show the room as it was
  const ahead = useRef(0); // the order system's clock against this device's, which may be off
  const had = useRef(false);
  const take = useCallback((r: FloorScreen) => { had.current = true; ahead.current = Date.parse(r.now) - Date.now(); setS(r); setError(""); }, []);

  useEffect(() => {
    let alive = true, asking = false, timer = 0, misses = 0, same = 0, last = "";
    const next = () => { window.clearTimeout(timer); if (alive) timer = window.setTimeout(read, misses > 1 ? Math.min(EVERY_MS * 2 ** (misses - 1), WORST_MS) : same >= QUIET_READS ? QUIET_MS : EVERY_MS); };
    const read = async () => {
      if (asking || document.visibilityState !== "visible") return next();
      asking = true;
      const before = saves.current;
      try {
        const r = await fetchFloor(token);
        misses = 0;
        const what = JSON.stringify([r.checks, r.tickets, r.seats, r.bookings, r.joined, r.paid, r.menu]);
        same = what === last && saves.current === before ? same + 1 : 0;
        last = what;
        if (alive && saves.current === before) take(r);
      } catch (e) {
        if (!alive) return;
        misses++;
        if (e instanceof SignedOut) onSignedOut(e.message);
        // One missed read is nothing to stop for: the room stays as it was, and it's read again in seconds
        else if (misses > 1 || !had.current) setError(e instanceof Error ? e.message : "Can't reach the kitchen server.");
      } finally { asking = false; next(); }
    };
    read();
    document.addEventListener("visibilitychange", read);
    return () => { alive = false; window.clearTimeout(timer); document.removeEventListener("visibilitychange", read); };
  }, [token, onSignedOut, take]);

  /** Sends a change; what the order system says it did, or null if it said no (which shows as a message) */
  const act = useCallback(async (body: Record<string, unknown>): Promise<FloorScreen | null> => {
    setBusy(true);
    saves.current++;
    try {
      const r = await floorAct(token, body);
      take(r);
      return r;
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut(e.message);
      else say("err", e instanceof Error ? e.message : "That didn't save. Try again.");
      return null;
    } finally { saves.current++; setBusy(false); }
  }, [token, onSignedOut, say, take]);

  // The time, by the order system's clock
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now() + ahead.current);
    tick();
    const id = window.setInterval(tick, 15000);
    return () => window.clearInterval(id);
  }, [s]);
  return { s, error, busy, act, now };
}
export type Act = ReturnType<typeof useFloor>["act"];

/**
 * The order pad's menu, read when the pad opens (on: which table), with the last one read shown meanwhile, and
 * again when something on it changes (stamp, which comes with the room): a dish that sells out turns off on
 * every pad within seconds, and nothing is asked for until then.
 */
export function usePad(token: string, on: string, stamp: string) {
  const [menu, setMenu] = useState<PadMenu | null>(null), [error, setError] = useState("");
  useEffect(() => {
    if (!on) return;
    let alive = true, timer = 0;
    const read = async () => {
      try { const m = await fetchPad(token); if (alive) { setMenu(m); setError(""); } }
      catch { if (alive) { setError("The menu didn't load. Trying again…"); timer = window.setTimeout(read, 4000); } }
    };
    read();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [token, on, stamp]);
  return { menu, error };
}
