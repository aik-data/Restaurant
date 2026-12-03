/*
 * Perfetto Kitchen: the owners' app at /kitchen, added to their phones' home
 * screens. Tonight's orders, order history, catering requests, sold-out
 * dishes, pausing online orders, holiday hours, tonight's special and the
 * home page notice, all in one place.
 * The backend (worker/src/kitchen.js) checks the PIN and every change.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { IconBell, IconCalendarEvent, IconChefHat, IconConfetti, IconHistory, IconLoader2, IconToolsKitchen2, IconWorld } from "@tabler/icons-react";
import { act, fetchState, getPass, login, Offline, setPass, SignedOut, type State } from "./api";
import { Btn, fieldClass, Label, longDate } from "./ui";
import Tonight from "./Tonight";
import MenuTab from "./MenuTab";
import HoursTab from "./HoursTab";
import WebsiteTab from "./WebsiteTab";
import HistoryTab from "./HistoryTab";
import CateringTab from "./CateringTab";
import { registerWorker, stopPush } from "./device";
import { cn } from "@/lib/utils";
import { timeLabel, toMinutes } from "@/lib/pickup.js";

const TABS = [
  { id: "tonight", label: "Tonight", Icon: IconBell },
  { id: "history", label: "History", Icon: IconHistory },
  { id: "catering", label: "Catering", Icon: IconConfetti },
  { id: "menu", label: "Menu", Icon: IconToolsKitchen2 },
  { id: "hours", label: "Hours", Icon: IconCalendarEvent },
  { id: "website", label: "Website", Icon: IconWorld },
] as const;
type Tab = (typeof TABS)[number]["id"];
type Toast = { kind: "ok" | "err" | "new"; text: string; n: number } | null;
const REFRESH_MS = 20_000;

export type Run = (action: Record<string, unknown>) => Promise<boolean>;

export default function KitchenApp() {
  const [pass, setPassState] = useState<{ token: string; name: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const [tab, setTab] = useState<Tab>("tonight");
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState("");
  const [toast, setToast] = useState<Toast>(null);
  const [printing, setPrinting] = useState<string[] | null>(null);
  const known = useRef<Set<number> | null>(null);
  const knownRequests = useRef<Set<number> | null>(null);
  const toastTimer = useRef(0);
  // Goes up each time a change is saved, so a refresh that started before it can't show the old state
  const saves = useRef(0);

  const say = useCallback((kind: "ok" | "err" | "new", text: string) => {
    setToast((t) => ({ kind, text, n: (t?.n ?? 0) + 1 }));
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), kind === "err" ? 6000 : 3500);
  }, []);

  const signOut = useCallback((why = "") => {
    const old = getPass();
    if (old && !why) stopPush(old.token); // signing out on purpose: this phone stops getting notifications
    setPass(null);
    setPassState(null);
    setState(null);
    known.current = null;
    knownRequests.current = null;
    if (why) say("err", why);
  }, [say]);

  // New online orders since the last look: a sound, a buzz and a note
  const noticeNewOrders = useCallback((s: State) => {
    const ids = new Set(s.orders.map((o) => o.id));
    if (known.current) {
      const fresh = s.orders.filter((o) => !known.current!.has(o.id));
      if (fresh.length) {
        say("new", fresh.length === 1 ? `New order ${fresh[0].number}: ${fresh[0].asap ? "ASAP, about " : ""}${timeLabel(toMinutes(fresh[0].pickup_time))}` : `${fresh.length} new orders`);
        chime();
        navigator.vibrate?.([200, 100, 200]);
      }
    }
    known.current = ids;
    // ...and new catering requests and event inquiries
    const reqIds = new Set(s.requests.map((r) => r.id));
    if (knownRequests.current) {
      const fresh = s.requests.filter((r) => !knownRequests.current!.has(r.id));
      if (fresh.length) {
        say("new", fresh.length === 1 ? `New ${fresh[0].kind === "event" ? "event inquiry" : "catering request"} from ${fresh[0].name}` : `${fresh.length} new catering requests`);
        chime();
      }
    }
    knownRequests.current = reqIds;
  }, [say]);

  const refresh = useCallback(async (token: string) => {
    const before = saves.current;
    try {
      const s = await fetchState(token);
      if (saves.current !== before) return;
      setState(s);
      setOffline("");
      noticeNewOrders(s);
    } catch (err) {
      if (err instanceof SignedOut) signOut(err.message);
      else setOffline(err instanceof Error ? err.message : "Can't reach the kitchen server.");
    }
  }, [noticeNewOrders, signOut]);

  // Signed in on this phone before?
  useEffect(() => {
    const p = getPass();
    setPassState(p);
    setReady(true);
    const h = location.hash.slice(1);
    if (TABS.some((t) => t.id === h)) setTab(h as Tab);
  }, []);

  // Keep tonight's orders fresh while the app is open
  useEffect(() => {
    if (!pass) return;
    refresh(pass.token);
    const id = window.setInterval(() => { if (document.visibilityState === "visible") refresh(pass.token); }, REFRESH_MS);
    const onShow = () => { if (document.visibilityState === "visible") refresh(pass.token); };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("online", onShow);
    // A notification just came in (kitchen-sw.js), or one was tapped: catch up now
    const onWorker = (e: MessageEvent) => {
      if (e.data?.type === "refresh") refresh(pass.token);
      if (e.data?.type === "open") {
        const h = String(e.data.url || "").split("#")[1];
        if (h && TABS.some((t) => t.id === h)) setTab(h as Tab);
        refresh(pass.token);
      }
    };
    navigator.serviceWorker?.addEventListener("message", onWorker);
    registerWorker(); // keeps the notification helper up to date on phones that turned notifications on
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("online", onShow);
      navigator.serviceWorker?.removeEventListener("message", onWorker);
    };
  }, [pass, refresh]);

  const run: Run = useCallback(async (action) => {
    if (!pass) return false;
    setBusy(true);
    try {
      const s = await act(pass.token, action);
      setState(s);
      setOffline("");
      noticeNewOrders(s);
      say("ok", s.log[0]?.action ? `Saved: ${s.log[0].action}` : "Saved");
      return true;
    } catch (err) {
      if (err instanceof SignedOut) signOut(err.message);
      else say("err", err instanceof Error ? err.message : "That didn't save. Try again.");
      return false;
    } finally {
      saves.current++;
      setBusy(false);
    }
  }, [pass, noticeNewOrders, say, signOut]);

  const go = (t: Tab) => {
    setTab(t);
    history.replaceState(null, "", "#" + t);
    window.scrollTo({ top: 0 });
  };

  // Print one ticket: only the ticket shows on paper (see the print styles in kitchen.astro)
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(null);
    window.addEventListener("afterprint", done, { once: true });
    const id = window.setTimeout(() => window.print(), 50);
    return () => { window.clearTimeout(id); window.removeEventListener("afterprint", done); };
  }, [printing]);

  if (!ready) return null;
  if (!pass) return <SignIn onIn={(p) => { setPass(p); setPassState(p); }} toast={toast} />;

  const badges: Partial<Record<Tab, number>> = {
    tonight: state ? state.orders.filter((o) => o.status === "new").length : 0,
    catering: state ? state.requests.filter((r) => r.status === "new").length : 0,
  };

  return (
    <div className="kitchen-screen mx-auto min-h-svh max-w-[720px] pb-[calc(84px+env(safe-area-inset-bottom))]">
      <header className="sticky top-0 z-20 border-b border-ink/10 bg-paper/95 px-5 pt-[calc(12px+env(safe-area-inset-top))] pb-3 backdrop-blur">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="m-0 font-display text-[1.6rem] leading-none text-ink italic">Perfetto <span className="font-sans text-[0.72rem] font-semibold tracking-[0.2em] text-gold-ink uppercase not-italic">Kitchen</span></h1>
            <p className="m-0 mt-1 truncate text-[0.86rem] text-ink-soft">{state ? longDate(state.today) : "Loading…"}{state?.live.pickupMode === "test" && <span className="ml-2 rounded bg-gold-ink px-1.5 py-0.5 text-[0.7rem] font-semibold tracking-[0.08em] text-white uppercase">Test mode</span>}</p>
          </div>
          <button type="button" onClick={() => refresh(pass.token)} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-ink-soft hover:bg-paper-2" aria-label="Refresh">
            {busy ? <IconLoader2 className="animate-spin" size={22} /> : <IconChefHat size={24} stroke={1.5} />}
          </button>
        </div>
        {offline && <p role="alert" className="m-0 mt-3 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.9rem] text-tomato">{offline}</p>}
      </header>

      <main className="px-4 pt-4">
        {!state ? (
          <p className="mt-16 text-center text-ink-soft">{offline ? "Waiting for the connection…" : "Loading tonight…"}</p>
        ) : tab === "tonight" ? (
          <Tonight state={state} run={run} busy={busy} onPrint={setPrinting} token={pass.token} />
        ) : tab === "history" ? (
          <HistoryTab token={pass.token} today={state.today} onSignedOut={signOut} />
        ) : tab === "catering" ? (
          <CateringTab state={state} run={run} busy={busy} />
        ) : tab === "menu" ? (
          <MenuTab state={state} run={run} busy={busy} />
        ) : tab === "hours" ? (
          <HoursTab state={state} run={run} busy={busy} />
        ) : (
          <WebsiteTab state={state} run={run} busy={busy} who={pass.name} onSignOut={() => signOut()} />
        )}
      </main>

      <nav aria-label="Kitchen app" className="fixed inset-x-0 bottom-0 z-20 border-t border-ink/10 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <ul className="mx-auto m-0 flex max-w-[720px] list-none p-0">
          {TABS.map(({ id, label, Icon }) => (
            <li key={id} className="flex-1">
              <button
                type="button"
                onClick={() => go(id)}
                aria-current={tab === id ? "page" : undefined}
                className="relative flex h-[68px] w-full cursor-pointer flex-col items-center justify-center gap-1 text-[0.72rem] font-medium tracking-[-0.01em] text-ink-soft aria-[current=page]:text-ink"
              >
                <Icon size={23} stroke={tab === id ? 2 : 1.5} aria-hidden="true" />
                {label}
                {(badges[id] ?? 0) > 0 && (
                  <span className="absolute top-2 left-1/2 ml-1.5 grid min-w-5 place-items-center rounded-full bg-tomato px-1.5 text-[0.7rem] leading-5 font-bold text-white" aria-label={`${badges[id]} new`}>{badges[id]}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <ToastView toast={toast} />
      {printing && <pre id="print-ticket" className="hidden">{printing.join("\n")}</pre>}
    </div>
  );
}

function ToastView({ toast }: { toast: Toast }) {
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-[calc(10px+env(safe-area-inset-top))] z-40 flex justify-center px-4">
      {toast && (
        <p
          key={toast.n}
          role={toast.kind === "err" ? "alert" : "status"}
          className={cn(
            "m-0 max-w-[560px] animate-in rounded-xl px-4 py-3 text-[0.95rem] leading-snug shadow-[0_18px_40px_-18px_rgb(0_0_0/.5)] duration-300 fade-in slide-in-from-top-2",
            toast.kind === "ok" && "bg-ink text-cream",
            toast.kind === "err" && "bg-tomato text-white",
            toast.kind === "new" && "bg-gold text-[#1A120B] font-semibold"
          )}
        >
          {toast.text}
        </p>
      )}
    </div>
  );
}

function SignIn({ onIn, toast }: { onIn: (p: { token: string; name: string }) => void; toast: Toast }) {
  const [name, setName] = useState(() => { try { return localStorage.getItem("perfetto-kitchen-name") || ""; } catch { return ""; } });
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!name.trim()) return setErr("Enter your name, so changes show who made them.");
    if (!pin.trim()) return setErr("Enter the staff PIN.");
    setSending(true);
    try {
      const p = await login(pin.trim(), name.trim());
      try { localStorage.setItem("perfetto-kitchen-name", p.name); } catch { /* ignore */ }
      onIn(p);
    } catch (e2) {
      setErr(e2 instanceof Offline || e2 instanceof Error ? e2.message : "Couldn't sign in.");
      setPin("");
    } finally {
      setSending(false);
    }
  }

  return (
    <main className="kitchen-screen mx-auto grid min-h-svh max-w-[440px] content-center px-6 py-12">
      <h1 className="m-0 mb-10 text-center font-display text-[3rem] leading-none text-ink italic">
        Perfetto <span className="mt-2 block font-sans text-[0.8rem] font-semibold tracking-[0.24em] text-gold-ink uppercase not-italic">Kitchen</span>
      </h1>
      <form onSubmit={submit} className="grid gap-5 rounded-2xl bg-white p-6 shadow-[0_24px_50px_-30px_rgb(28_22_18/.55)]" noValidate>
        <div>
          <Label htmlFor="k-name">Your name</Label>
          <input id="k-name" className={fieldClass} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mom" maxLength={30} />
        </div>
        <div>
          <Label htmlFor="k-pin">Staff PIN</Label>
          <input id="k-pin" className={cn(fieldClass, "tracking-[0.3em]")} type="password" inputMode="numeric" autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value)} maxLength={20} />
        </div>
        {err && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato">{err}</p>}
        <Btn type="submit" kind="dark" disabled={sending} className="h-12 text-[1rem]">
          {sending ? <><IconLoader2 className="animate-spin" size={18} /> Signing in…</> : "Sign in"}
        </Btn>
      </form>
      <p className="mt-6 text-center text-[0.86rem] text-ink-soft">This phone stays signed in for six months.</p>
      <ToastView toast={toast} />
    </main>
  );
}

/** A short two-note chime for a new order (phones only allow sound after a tap in the app) */
function chime() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [880, 1320].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      o.connect(g).connect(ctx.destination);
      const t = ctx.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.start(t);
      o.stop(t + 0.4);
    });
    window.setTimeout(() => ctx.close(), 1000);
  } catch { /* no sound */ }
}
