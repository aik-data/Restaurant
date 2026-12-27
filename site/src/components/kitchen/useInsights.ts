/*
 * Every night's sales (fetchInsights), shared by the screens that use it: kept for a minute,
 * so going from Home to a question to the year doesn't load it again each time.
 */
import { useEffect, useState } from "react";
import { fetchInsights, SignedOut, type Insights } from "./api";

const FRESH_MS = 55_000;
let kept: { token: string; at: number; data: Insights } | null = null;
let asking: { token: string; work: Promise<Insights> } | null = null;

export function loadInsights(token: string, fresh = false): Promise<Insights> {
  if (!fresh && kept?.token === token && Date.now() - kept.at < FRESH_MS) return Promise.resolve(kept.data);
  if (asking?.token === token) return asking.work;
  const work = fetchInsights(token).then((data) => { kept = { token, at: Date.now(), data }; return data; }).finally(() => { asking = null; });
  asking = { token, work };
  return work;
}

/** The nights' sales, kept up to date while on screen; failed: couldn't be loaded (and there's nothing older to show) */
export function useInsights(token: string, onSignedOut: (why?: string) => void) {
  const [data, setData] = useState<Insights | null>(() => (kept?.token === token ? kept.data : null));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () => loadInsights(token)
      .then((d) => { if (alive) { setData(d); setFailed(false); } })
      .catch((e) => { if (!alive) return; if (e instanceof SignedOut) onSignedOut(e.message); else setFailed(true); });
    load();
    const id = window.setInterval(() => { if (document.visibilityState === "visible") load(); }, 60_000);
    return () => { alive = false; window.clearInterval(id); };
  }, [token, onSignedOut]);
  return { data, failed };
}
