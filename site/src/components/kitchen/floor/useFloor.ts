/* The dining room's data: read again every few seconds while it's on screen, and right away after a change */
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchFloor, floorAct, SignedOut, type FloorScreen } from "../api";

const EVERY_MS = 5000;

export function useFloor(token: string, onSignedOut: (why: string) => void, say: (kind: "ok" | "err", text: string) => void) {
  const [s, setS] = useState<FloorScreen | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saves = useRef(0); // so a read that started before a change can't show the room as it was
  const ahead = useRef(0); // the order system's clock against this device's, which may be off
  const take = useCallback((r: FloorScreen) => { ahead.current = Date.parse(r.now) - Date.now(); setS(r); setError(""); }, []);

  useEffect(() => {
    let alive = true, asking = false;
    const read = async () => {
      if (asking || document.visibilityState !== "visible") return;
      asking = true;
      const before = saves.current;
      try {
        const r = await fetchFloor(token);
        if (alive && saves.current === before) take(r);
      } catch (e) {
        if (!alive) return;
        if (e instanceof SignedOut) onSignedOut(e.message);
        else setError(e instanceof Error ? e.message : "Can't reach the kitchen server.");
      } finally { asking = false; }
    };
    read();
    const id = window.setInterval(read, EVERY_MS);
    document.addEventListener("visibilitychange", read);
    return () => { alive = false; window.clearInterval(id); document.removeEventListener("visibilitychange", read); };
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

  // The minutes on the tables, by the order system's clock
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now() + ahead.current);
    tick();
    const id = window.setInterval(tick, 5000);
    return () => window.clearInterval(id);
  }, [s]);
  return { s, error, busy, act, now };
}
export type Act = ReturnType<typeof useFloor>["act"];
