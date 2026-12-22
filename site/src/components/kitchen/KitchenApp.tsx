/*
 * Perfetto Kitchen: the restaurant's app at /kitchen, added to phones' and
 * the kitchen tablet's home screens.
 *   - Kitchen view (staff PIN): tonight's pickup orders without prices, Ready
 *     and Picked up, pause, busy mode, sold out tonight, reservations (the book,
 *     adding phone bookings), upcoming catering, and the timesheet (employees
 *     clock in and out with their own 4-digit PIN).
 *   - Owner view (owner PIN): that, plus sales, the employees (names, PINs,
 *     each pay period's hours, emailing them to the accountant), the menu, hours,
 *     promotions (customers, promo emails, codes), the website notice, catering
 *     statuses, cancelling orders and the staff PIN.
 * On the kitchen tablet, "Owner" unlocks the owner view with the owner PIN;
 * it locks again after 10 minutes without a tap, or with "Lock".
 * The backend (worker/src/kitchen.js) checks the PIN and every change, so a
 * staff sign-in can't reach the owners' parts however it's sent.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { IconAlertTriangle, IconCircleCheck, IconMailCheck, IconBell, IconCalendarEvent, IconCalendarUser, IconChartBar, IconClockHour4, IconConfetti, IconGift, IconLoader2, IconLock, IconLockOpen, IconRefresh, IconSettings, IconTicket, IconToolsKitchen2, IconUsers } from "@tabler/icons-react";
import { act, fetchState, getPass, login, Offline, setPass, SignedOut, type Pass, type State } from "./api";
import { Btn, fieldClass, Label, longDate } from "./ui";
import Tonight from "./Tonight";
import MenuTab from "./MenuTab";
import HoursTab from "./HoursTab";
import WebsiteTab from "./WebsiteTab";
import HistoryTab from "./HistoryTab";
import PromosTab from "./PromosTab";
import CateringTab from "./CateringTab";
import ReservationsTab from "./ReservationsTab";
import TimesheetTab from "./TimesheetTab";
import EmployeesTab from "./EmployeesTab";
import GiftCardsTab from "./GiftCardsTab";
import { registerWorker, stopPush } from "./device";
import { cn } from "@/lib/utils";
import { savedNotice } from "@/lib/kitchen-notice.js";
import { timeLabel, toMinutes } from "@/lib/pickup.js";

const TABS = [
  { id: "tonight", label: "Orders", Icon: IconBell, kitchen: true },
  // "Tables" on the phone's tab bar (it's narrow), "Reservations" down the side on a computer
  { id: "reservations", label: "Reservations", short: "Tables", Icon: IconCalendarUser, kitchen: true },
  { id: "history", label: "Sales", Icon: IconChartBar, kitchen: false },
  { id: "catering", label: "Catering", Icon: IconConfetti, kitchen: true },
  // Gift cards: look one up and use it dining in, sell one at the counter (both views); the owners' comps and every card
  { id: "gifts", label: "Gift cards", short: "Gifts", Icon: IconGift, kitchen: true },
  // Clocking in and out, and each employee's own hours (the kitchen view only); the owners'
  // employees, PINs, rates and pay-period hours
  { id: "timesheet", label: "Timesheet", Icon: IconClockHour4, kitchen: true },
  { id: "employees", label: "Employees", Icon: IconUsers, kitchen: false },
  { id: "menu", label: "Menu", Icon: IconToolsKitchen2, kitchen: false },
  { id: "hours", label: "Hours", Icon: IconCalendarEvent, kitchen: false },
  { id: "promos", label: "Promos", Icon: IconTicket, kitchen: false },
  { id: "website", label: "Settings", Icon: IconSettings, kitchen: false },
] as const;
type Tab = (typeof TABS)[number]["id"];
/** ok: a change saved (or an email sent), with what the server says it did; note: anything else worth saying */
type Toast = { kind: "ok" | "err" | "new" | "note"; text: string; n: number } | null;
type Unlock = Pass & { expires: number };
const REFRESH_MS = 20_000;
const IDLE_LOCK_MS = 10 * 60_000;
// Only in the kitchen view: employees clock in and out on the kitchen tablet, not in the owner view
const KITCHEN_ONLY: readonly string[] = ["timesheet"];
const tabsFor = (owner: boolean) => TABS.filter((t) => (owner ? !KITCHEN_ONLY.includes(t.id) : t.kitchen));
/** The tab to show: a kitchen-only one becomes the owners' Employees tab once the owner view opens */
const shownTab = (tab: Tab, owner: boolean): Tab => (owner && KITCHEN_ONLY.includes(tab) ? "employees" : tab);

export type Run = (action: Record<string, unknown>) => Promise<boolean>;

export default function KitchenApp() {
  const [pass, setPassState] = useState<Pass | null>(null);
  // The owner view unlocked on the kitchen tablet (memory only: a reload locks it)
  const [unlock, setUnlock] = useState<Unlock | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const [tab, setTab] = useState<Tab>("tonight");
  // The Refresh button: goes up on each tap, so the tab on screen loads its own data again too
  const [reloads, setReloads] = useState(0);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState("");
  const [toast, setToast] = useState<Toast>(null);
  const [printing, setPrinting] = useState<string[] | null>(null);
  const known = useRef<Set<number> | null>(null);
  const knownRequests = useRef<Set<number> | null>(null);
  // Owners: the reservations new to them, as "id:how" (a booking, then its cancellation, are two notes)
  const knownNews = useRef<Set<string> | null>(null);
  const toastTimer = useRef(0);
  // Goes up each time a change is saved, so a refresh that started before it can't show the old state
  const saves = useRef(0);
  // After a failed refresh: quick looks again (3, 6, then 12 seconds) before the usual 20-second refresh
  const retryTimer = useRef(0);
  const retries = useRef(0);

  const say = useCallback((kind: "ok" | "err" | "new" | "note", text: string) => {
    setToast((t) => ({ kind, text, n: (t?.n ?? 0) + 1 }));
    window.clearTimeout(toastTimer.current);
    // About an email: it stays until they tap OK
    if (kind === "ok" && savedNotice(text).email) return;
    // Up long enough to read: longer for a problem, and for a longer note (up to 12 seconds)
    toastTimer.current = window.setTimeout(() => setToast(null), Math.min(12_000, Math.max(kind === "err" ? 8000 : 4500, text.length * 60)));
  }, []);
  const noted = useCallback((text: string) => say("note", text), [say]);
  const hush = useCallback(() => { window.clearTimeout(toastTimer.current); setToast(null); }, []);

  const active = unlock ?? pass;
  const owner = active?.role === "owner";
  const unlockRef = useRef<Unlock | null>(null);
  unlockRef.current = unlock;

  // Back to the kitchen view: the owners' tabs and numbers go away at once
  const lock = useCallback((why = "") => {
    if (!unlockRef.current) return;
    unlockRef.current = null;
    setUnlock(null);
    setState(null);
    setTab((t) => (TABS.find((x) => x.id === t)?.kitchen ? t : "tonight"));
    if (why) say("note", why);
  }, [say]);

  const signOut = useCallback((why = "") => {
    const old = getPass();
    if (old && !why) stopPush(old.token); // signing out on purpose: this phone stops getting notifications
    unlockRef.current = null;
    setUnlock(null);
    setPass(null);
    setPassState(null);
    setState(null);
    known.current = null;
    knownRequests.current = null;
    knownNews.current = null;
    if (why) say("err", why);
  }, [say]);

  // An owners' tab found the pass ran out: an unlocked tablet just locks, otherwise sign out
  const signedOutOwner = useCallback((why = "") => (unlockRef.current ? lock(why) : signOut(why)), [lock, signOut]);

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
    // ...and, for the owners, reservations that came in (booked or cancelled online, or added by the kitchen)
    const news = s.role === "owner" ? s.reservations?.unseen : undefined;
    if (!news) knownNews.current = null;
    else {
      const key = (n: { id: number; kind: string }) => `${n.id}:${n.kind}`;
      if (knownNews.current) {
        const fresh = news.filter((n) => !knownNews.current!.has(key(n)));
        if (fresh.length) {
          say("new", fresh.length === 1 ? fresh[0].text : `${fresh.length} new reservations. See them in the Reservations tab.`);
          chime();
        }
      }
      knownNews.current = new Set(news.map(key));
    }
  }, [say]);

  const refresh = useCallback(async (token: string) => {
    const before = saves.current;
    window.clearTimeout(retryTimer.current);
    try {
      const s = await fetchState(token);
      retries.current = 0;
      if (saves.current !== before) return;
      setState(s);
      setOffline("");
      noticeNewOrders(s);
    } catch (err) {
      // An owner unlock that ran out just locks; the tablet stays signed in underneath
      if (err instanceof SignedOut) (unlockRef.current?.token === token ? lock("The owner view locked. Unlock it again to make changes.") : signOut(err.message));
      else {
        setOffline(err instanceof Error ? err.message : "Can't reach the kitchen server.");
        // Most often a blip (an update going live, the Wi-Fi dropping out): look again soon
        if (retries.current < 3) retryTimer.current = window.setTimeout(() => refresh(token), 3000 * 2 ** retries.current++);
      }
    }
  }, [noticeNewOrders, signOut, lock]);

  // Signed in on this phone before?
  useEffect(() => {
    const p = getPass();
    setPassState(p);
    setReady(true);
    const h = location.hash.slice(1);
    if (p && tabsFor(p.role === "owner").some((t) => t.id === h)) setTab(h as Tab);
  }, []);

  // Keep tonight's orders fresh while the app is open (with the owner pass while unlocked)
  const token = active?.token ?? "";
  useEffect(() => {
    if (!token) return;
    retries.current = 0;
    refresh(token);
    const id = window.setInterval(() => { if (document.visibilityState === "visible") refresh(token); }, REFRESH_MS);
    const onShow = () => { if (document.visibilityState === "visible") refresh(token); };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("online", onShow);
    // A notification just came in (kitchen-sw.js), or one was tapped: catch up now
    const onWorker = (e: MessageEvent) => {
      if (e.data?.type === "refresh") refresh(token);
      if (e.data?.type === "open") {
        const h = String(e.data.url || "").split("#")[1];
        if (h && tabsFor(owner).some((t) => t.id === h)) setTab(h as Tab);
        refresh(token);
      }
    };
    navigator.serviceWorker?.addEventListener("message", onWorker);
    registerWorker(); // keeps the notification helper up to date on phones that turned notifications on
    return () => {
      window.clearInterval(id);
      window.clearTimeout(retryTimer.current);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("online", onShow);
      navigator.serviceWorker?.removeEventListener("message", onWorker);
    };
  }, [token, owner, refresh]);

  // On a phone the owners' tabs don't all fit and the tab bar scrolls sideways: keep the open tab in view
  const tabBar = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const ul = tabBar.current;
    const li = ul?.querySelector<HTMLElement>("[aria-current=page]")?.parentElement;
    if (!ul || !li || ul.scrollWidth <= ul.clientWidth) return;
    const left = li.offsetLeft, right = left + li.offsetWidth;
    if (left < ul.scrollLeft) ul.scrollLeft = left - 24;
    else if (right > ul.scrollLeft + ul.clientWidth) ul.scrollLeft = right - ul.clientWidth + 24;
  }, [tab, owner, ready, pass]);

  // The owner view locks itself after 10 minutes without a tap or a key, or when its hour is up
  useEffect(() => {
    if (!unlock) return;
    let last = Date.now();
    const touch = () => { last = Date.now(); };
    const check = () => {
      if (Date.now() - last > IDLE_LOCK_MS || Date.now() > unlock.expires - 5000) lock("The owner view locked by itself.");
    };
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", touch);
    document.addEventListener("visibilitychange", check);
    const id = window.setInterval(check, 15_000);
    return () => {
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      document.removeEventListener("visibilitychange", check);
      window.clearInterval(id);
    };
  }, [unlock, lock]);

  const run: Run = useCallback(async (action) => {
    if (!active) return false;
    setBusy(true);
    try {
      const s = await act(active.token, action);
      setState(s);
      setOffline("");
      noticeNewOrders(s);
      say("ok", s.done || "");
      return true;
    } catch (err) {
      if (err instanceof SignedOut) (unlockRef.current?.token === active.token ? lock("The owner view locked. Unlock it again to make changes.") : signOut(err.message));
      else say("err", err instanceof Error ? err.message : "That didn't save. Try again.");
      return false;
    } finally {
      saves.current++;
      setBusy(false);
    }
  }, [active, noticeNewOrders, say, signOut, lock]);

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
  if (!pass || !active) return <SignIn onIn={(p) => { setPass(p); setPassState(p); setTab("tonight"); }} toast={toast} onHush={hush} />;
  const tabs = tabsFor(owner);
  const view = shownTab(tab, owner);
  // Narrow tabs stay one readable column on tablets; on a computer every tab has room for two columns
  const wide = view === "tonight" || view === "gifts" || view === "catering" || view === "history" || view === "reservations" || view === "employees";
  const title = TABS.find((t) => t.id === view)?.label ?? "";

  const badges: Partial<Record<Tab, number>> = {
    tonight: state ? state.orders.filter((o) => o.status === "new").length : 0,
    catering: state ? state.requests.filter((r) => r.status === "new").length : 0,
    // Big-party reservation requests waiting for an answer; for the owners, also the ones new to them
    reservations: state?.reservations?.badge ?? state?.reservations?.requests ?? 0,
    // Forgotten clock-outs to fix
    employees: state?.timesheet?.missing ?? 0,
  };

  return (
    // Phones and tablets: tabs along the bottom. Computers (1024 px and up): tabs down the left side
    <div className="kitchen-screen mx-auto min-h-svh max-w-[1100px] pb-[calc(84px+env(safe-area-inset-bottom))] lg:max-w-none lg:pb-12 lg:pl-60">
      <header className="sticky top-0 z-20 border-b border-ink/10 bg-paper/95 px-5 pt-[calc(12px+env(safe-area-inset-top))] pb-3 backdrop-blur md:px-6 lg:px-8 lg:pt-4">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="m-0 font-display text-[1.6rem] leading-none text-ink italic lg:sr-only">Perfetto <span className="font-sans text-[0.72rem] font-semibold tracking-[0.2em] text-gold-ink uppercase not-italic">Kitchen</span></h1>
            <p aria-hidden="true" className="m-0 hidden font-display text-[1.9rem] leading-none text-ink lg:block">{title}</p>
            <p className="m-0 mt-1 truncate text-[0.86rem] text-ink-soft">{state ? longDate(state.today) : "Loading…"}{state?.live.pickupMode === "test" && <span className="ml-2 rounded bg-gold-ink px-1.5 py-0.5 text-[0.7rem] font-semibold tracking-[0.08em] text-white uppercase">Test mode</span>}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {unlock ? (
              <button type="button" onClick={() => lock()} className="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-full bg-gold px-4 text-[0.9rem] font-semibold text-[#1A120B]">
                <IconLockOpen size={18} stroke={1.75} aria-hidden="true" /> Lock
              </button>
            ) : pass.role === "kitchen" ? (
              <button type="button" onClick={() => setUnlocking(true)} className="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-full border border-ink/15 px-4 text-[0.9rem] font-medium text-ink hover:bg-paper-2">
                <IconLock size={18} stroke={1.6} aria-hidden="true" /> Owner
              </button>
            ) : null}
            <button type="button" onClick={() => { refresh(token); setReloads((n) => n + 1); }} className="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-full border border-ink/15 px-3 text-[0.9rem] font-medium text-ink hover:bg-paper-2 sm:px-4" aria-label="Refresh">
              <IconRefresh size={19} stroke={1.75} aria-hidden="true" className={cn(busy && "animate-spin")} /> <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>
        {unlock && (
          <p className="m-0 mt-3 rounded-lg bg-gold/18 px-3.5 py-2.5 text-[0.88rem] text-ink">
            <strong>Owner view</strong>, unlocked by {unlock.name}. It locks by itself after 10 minutes without a tap.
          </p>
        )}
        {offline && <p role="alert" className="m-0 mt-3 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.9rem] text-tomato">{offline}</p>}
      </header>

      <main key={reloads} className={cn("mx-auto px-4 pt-4 md:px-6 lg:px-8 lg:pt-6 xl:max-w-[1360px]", !wide && "max-w-[720px] md:max-w-[768px] lg:max-w-[784px]")}>
        {!state || (state.role === "owner") !== owner ? (
          <p className="mt-16 text-center text-ink-soft">{offline ? "Waiting for the connection…" : "Loading tonight…"}</p>
        ) : view === "tonight" ? (
          <Tonight state={state} run={run} busy={busy} onPrint={setPrinting} token={pass.token} onSignOut={() => signOut()} onReservations={() => go("reservations")} onDone={noted} />
        ) : view === "reservations" ? (
          <ReservationsTab
            token={token} owner={owner} today={state.today} schedule={state.schedule} live={state.live} say={say} onSignedOut={signedOutOwner} onChanged={() => refresh(token)}
            news={(state.reservations?.unseen ?? []).map((n) => `${n.id}:${n.kind}`).join(",")}
          />
        ) : view === "gifts" ? (
          <GiftCardsTab token={token} owner={owner} say={say} onSignedOut={signedOutOwner} />
        ) : view === "timesheet" ? (
          <TimesheetTab token={token} onSignedOut={signedOutOwner} />
        ) : !owner ? (
          <CateringTab state={state} run={run} busy={busy} />
        ) : view === "employees" ? (
          <EmployeesTab token={token} say={say} onSignedOut={signedOutOwner} onChanged={() => refresh(token)} />
        ) : view === "history" ? (
          <HistoryTab token={token} today={state.today} onSignedOut={signedOutOwner} />
        ) : view === "catering" ? (
          <CateringTab state={state} run={run} busy={busy} />
        ) : view === "menu" ? (
          <MenuTab state={state} run={run} busy={busy} token={token} onSignedOut={signedOutOwner} onMenuChanged={() => refresh(token)} say={say} />
        ) : view === "hours" ? (
          <HoursTab state={state} run={run} busy={busy} />
        ) : view === "promos" ? (
          <PromosTab token={token} today={state.today} openDays={state.schedule.days} run={run} busy={busy} onSignedOut={signedOutOwner} deliveryOn={!!state.deliveryOn} />
        ) : (
          <WebsiteTab state={state} run={run} busy={busy} who={active.name} unlocked={!!unlock} onSignOut={() => (unlock ? lock() : signOut())} token={token} onSignedOut={signedOutOwner} />
        )}
      </main>

      <nav aria-label="Kitchen app" className="fixed inset-x-0 bottom-0 z-20 border-t border-ink/10 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:inset-x-auto lg:inset-y-0 lg:left-0 lg:flex lg:w-60 lg:flex-col lg:border-t-0 lg:border-r lg:bg-white lg:pb-0">
        <p aria-hidden="true" className="m-0 hidden px-7 pt-7 pb-8 font-display text-[1.9rem] leading-none text-ink italic lg:block">
          Perfetto <span className="mt-1.5 block font-sans text-[0.72rem] font-semibold tracking-[0.22em] text-gold-ink uppercase not-italic">Kitchen</span>
        </p>
        <ul ref={tabBar} className="relative mx-auto m-0 flex max-w-[720px] list-none overflow-x-auto p-0 [scrollbar-width:none] lg:mx-0 lg:max-w-none lg:flex-col lg:gap-1 lg:overflow-visible lg:px-3 [&::-webkit-scrollbar]:hidden">
          {tabs.map(({ id, label, Icon, ...t }) => (
            <li key={id} className="min-w-[4.25rem] flex-1 shrink-0 lg:min-w-0 lg:flex-none">
              <button
                type="button"
                onClick={() => go(id)}
                aria-current={view === id ? "page" : undefined}
                className="relative flex h-[68px] w-full cursor-pointer flex-col items-center justify-center gap-1 text-[0.72rem] font-medium tracking-[-0.01em] text-ink-soft aria-[current=page]:text-ink lg:h-12 lg:flex-row lg:justify-start lg:gap-3 lg:rounded-xl lg:px-4 lg:text-[0.98rem] lg:tracking-normal lg:hover:bg-paper lg:hover:text-ink lg:aria-[current=page]:bg-ink lg:aria-[current=page]:text-cream"
              >
                <Icon size={23} stroke={view === id ? 2 : 1.5} aria-hidden="true" className="shrink-0 lg:size-[21px]" />
                {"short" in t ? <><span className="lg:hidden">{t.short}</span><span className="max-lg:sr-only"><span className="lg:hidden"> </span>{label}</span></> : label}
                {(badges[id] ?? 0) > 0 && (
                  <span className="absolute top-2 left-1/2 ml-1.5 grid min-w-5 place-items-center rounded-full bg-tomato px-1.5 text-[0.7rem] leading-5 font-bold text-white lg:static lg:ml-auto" aria-label={`${badges[id]} ${id === "employees" ? "to fix" : "new"}`}>{badges[id]}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
        <p className="m-0 mt-auto hidden px-7 py-6 text-[0.84rem] leading-snug text-ink-soft lg:block">
          {active.name}
          <span className="block">{owner ? (unlock ? "Owner view, unlocked" : "Owner") : "Kitchen staff"}</span>
        </p>
      </nav>

      <ToastView toast={toast} onClose={hush} side />
      {unlocking && <OwnerUnlock onClose={() => setUnlocking(false)} onIn={(p) => { setUnlocking(false); setState(null); setUnlock(p); say("note", "Owner view unlocked"); }} />}
      {printing && <pre id="print-ticket" className="hidden">{printing.join("\n")}</pre>}
    </div>
  );
}

/** The owner PIN on the kitchen tablet: opens the owner view for a while */
function OwnerUnlock({ onClose, onIn }: { onClose: () => void; onIn: (p: Unlock) => void }) {
  const [name, setName] = useState(() => { try { return localStorage.getItem("perfetto-owner-name") || ""; } catch { return ""; } });
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!name.trim()) return setErr("Enter your name, so changes show who made them.");
    if (!pin.trim()) return setErr("Enter the owner PIN.");
    setSending(true);
    try {
      const p = await login(pin.trim(), name.trim(), true);
      try { localStorage.setItem("perfetto-owner-name", p.name); } catch { /* ignore */ }
      onIn(p);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Couldn't unlock.");
      setPin("");
      setSending(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/55 px-4 backdrop-blur-[2px]" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="unlock-title" className="w-full max-w-[400px]">
      <form onSubmit={submit} noValidate className="grid gap-5 rounded-2xl bg-white p-6 shadow-[0_30px_60px_-30px_rgb(0_0_0/.6)]">
        <div>
          <h2 id="unlock-title" className="m-0 font-sans text-[1.2rem] font-semibold text-ink">Owner view</h2>
          <p className="m-0 mt-1 text-[0.9rem] text-ink-soft">Sales, the menu, hours, promotions and settings. Locks again after 10 minutes without a tap.</p>
        </div>
        <div>
          <Label htmlFor="u-name">Your name</Label>
          <input id="u-name" className={fieldClass} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mom" maxLength={30} />
        </div>
        <div>
          <Label htmlFor="u-pin">Owner PIN</Label>
          <input id="u-pin" autoFocus className={cn(fieldClass, "tracking-[0.3em]")} type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} maxLength={20} />
        </div>
        {err && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato">{err}</p>}
        <div className="flex gap-2">
          <Btn type="button" kind="light" onClick={onClose} className="flex-1">Cancel</Btn>
          <Btn type="submit" kind="dark" disabled={sending} className="flex-1">{sending ? <><IconLoader2 className="animate-spin" size={18} /> Unlocking…</> : "Unlock"}</Btn>
        </div>
      </form>
      </div>
    </div>
  );
}

/**
 * The pop-up that says a change was saved, an email went out or something didn't work. It sits
 * over everything, open windows too, but doesn't block the app: the next tap still works.
 * side: centered over the page, beside the tabs down the left on a computer.
 */
function ToastView({ toast, onClose, side }: { toast: Toast; onClose: () => void; side?: boolean }) {
  const bad = toast?.kind === "err";
  const n = toast?.kind === "ok" ? savedNotice(toast.text) : null;
  const title = bad ? "That didn't work" : n?.title;
  const Icon = bad || n?.warn ? IconAlertTriangle : n?.email ? IconMailCheck : IconCircleCheck;
  return (
    <div aria-live="polite" className={cn("pointer-events-none fixed inset-x-0 top-[calc(12px+env(safe-area-inset-top))] z-[60] flex justify-center px-4", side && "lg:pl-64")}>
      {toast && (
        <div
          key={toast.n}
          role={bad ? "alert" : "status"}
          className={cn(
            "pointer-events-auto flex w-full max-w-[460px] animate-in items-start gap-3 rounded-2xl border-2 bg-white px-4 py-3.5 text-ink shadow-[0_24px_60px_-16px_rgb(0_0_0/.6)] duration-300 fade-in zoom-in-95 slide-in-from-top-2",
            bad ? "border-tomato" : n?.warn ? "border-gold" : toast.kind === "new" ? "border-gold bg-gold text-[#1A120B]" : "border-ink"
          )}
        >
          {title && <Icon size={28} stroke={1.8} className={cn("mt-0.5 shrink-0", bad ? "text-tomato" : "text-gold-ink")} aria-hidden="true" />}
          <div className="min-w-0 flex-1 self-center">
            {title && <p className="m-0 text-[1.08rem] leading-snug font-semibold">{title}</p>}
            {toast.text && <p className={cn("m-0 text-[0.95rem] leading-snug break-words", title ? "mt-0.5" : "font-semibold")}>{toast.text}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="OK, close this message" className="min-h-10 shrink-0 cursor-pointer self-center rounded-full border border-ink/25 bg-transparent px-4 text-[0.92rem] font-semibold hover:border-ink">OK</button>
        </div>
      )}
    </div>
  );
}

function SignIn({ onIn, toast, onHush }: { onIn: (p: Pass) => void; toast: Toast; onHush: () => void }) {
  const [name, setName] = useState(() => { try { return localStorage.getItem("perfetto-kitchen-name") || ""; } catch { return ""; } });
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!name.trim()) return setErr("Enter your name, so changes show who made them.");
    if (!pin.trim()) return setErr("Enter your PIN.");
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
          <Label htmlFor="k-pin">PIN</Label>
          <input id="k-pin" className={cn(fieldClass, "tracking-[0.3em]")} type="password" inputMode="numeric" autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value)} maxLength={20} />
        </div>
        {err && <p role="alert" className="m-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.92rem] text-tomato">{err}</p>}
        <Btn type="submit" kind="dark" disabled={sending} className="h-12 text-[1rem]">
          {sending ? <><IconLoader2 className="animate-spin" size={18} /> Signing in…</> : "Sign in"}
        </Btn>
      </form>
      <p className="mt-6 text-center text-[0.86rem] leading-relaxed text-ink-soft">Kitchen staff: the staff PIN. Owners: the owner PIN.<br />This device stays signed in for six months.</p>
      <ToastView toast={toast} onClose={onHush} />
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
