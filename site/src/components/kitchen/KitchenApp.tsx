/*
 * Perfetto Kitchen: the restaurant's app at /kitchen, added to phones' and
 * the kitchen tablet's home screens.
 *   - Kitchen view (staff PIN): tonight's pickup orders without prices, Ready
 *     and Picked up, pause, busy mode, sold out tonight, reservations (the book,
 *     adding phone bookings), upcoming catering, and the timesheet (employees
 *     clock in and out with their own 4-digit PIN).
 *   - Owner view (owner PIN): opens on Home (what needs them, tonight at a glance: OwnerHome.tsx),
 *     with "Find anything" (Finder.tsx: questions answered, and every task) at the top; that, plus
 *     sales, the menu and what's selling, the employees (names, PINs, each pay period's hours,
 *     emailing them to the accountant), hours, promotions (customers, promo emails, codes), the
 *     website notice, catering statuses, cancelling orders and the staff PIN. A night's story and
 *     a dish's own page open over any of them.
 * On the kitchen tablet, "Owner" unlocks the owner view with the owner PIN;
 * it locks again after 10 minutes without a tap, or with "Lock".
 * The backend (worker/src/kitchen.js) checks the PIN and every change, so a
 * staff sign-in can't reach the owners' parts however it's sent.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { IconAlertTriangle, IconCircleCheck, IconMailCheck, IconBell, IconCalendarEvent, IconCalendarUser, IconChartBar, IconClockHour4, IconConfetti, IconGift, IconHome, IconLayoutGrid, IconLock, IconLockOpen, IconRefresh, IconSearch, IconSettings, IconTicket, IconToolsKitchen2, IconUsers, IconX, type Icon } from "@tabler/icons-react";
import { act, fetchState, getPass, setPass, SignedOut, type Pass, type State } from "./api";
import { holdPage, longDate, onBack, pointOut, readHash, useWide, writeHash } from "./ui";
import { OwnerUnlock, SignIn } from "./SignIn";
import DishPage from "./DishPage";
import Finder, { type Task } from "./Finder";
import OwnerHome from "./OwnerHome";
import { PrintHost } from "./print";
import Story from "./Story";
import Tonight from "./Tonight";
import MenuManager from "./MenuManager";
import HoursTab from "./HoursTab";
import WebsiteTab from "./WebsiteTab";
import HistoryTab from "./HistoryTab";
import PromosTab from "./PromosTab";
import CateringTab from "./CateringTab";
import ReservationsTab from "./ReservationsTab";
import TimesheetTab from "./TimesheetTab";
import EmployeesTab from "./EmployeesTab";
import GiftCardsTab from "./GiftCardsTab";
import DeviceSettings from "./DeviceSettings";
import { AskHost } from "./confirm";
import { registerWorker, stopPush } from "./device";
import { cn } from "@/lib/utils";
import { savedNotice } from "@/lib/kitchen-notice.js";
import { timeLabel, toMinutes } from "@/lib/pickup.js";

type Group = "Today" | "Business" | "Manage";
/** note: what the tab is for, in the owners' More menu. kitchen: staff have it too */
const TABS: readonly { id: string; label: string; short?: string; Icon: Icon; kitchen: boolean; group: Group; note: string }[] = [
  { id: "home", label: "Home", Icon: IconHome, kitchen: false, group: "Today", note: "What needs you, and how tonight is going" },
  { id: "tonight", label: "Orders", Icon: IconBell, kitchen: true, group: "Today", note: "Tonight's online orders, the soup, sold out" },
  { id: "reservations", label: "Reservations", short: "Tables", Icon: IconCalendarUser, kitchen: true, group: "Today", note: "Who's coming, and adding a booking" },
  { id: "catering", label: "Catering", Icon: IconConfetti, kitchen: true, group: "Today", note: "Catering and private event requests" },
  { id: "history", label: "Sales", Icon: IconChartBar, kitchen: false, group: "Business", note: "How much came in, and when" },
  // Gift cards: look one up and use it dining in, sell one at the counter (both views); the owners' comps and every card
  { id: "gifts", label: "Gift cards", short: "Gifts", Icon: IconGift, kitchen: true, group: "Business", note: "Use, sell or look up a card" },
  { id: "promos", label: "Promos", Icon: IconTicket, kitchen: false, group: "Business", note: "Emails, codes and your customers" },
  { id: "menu", label: "Menu", Icon: IconToolsKitchen2, kitchen: false, group: "Manage", note: "Dishes, specials, and what's selling" },
  { id: "hours", label: "Hours", Icon: IconCalendarEvent, kitchen: false, group: "Manage", note: "Holidays, and when people can order" },
  // Clocking in and out, and each employee's own hours (the kitchen view only); the owners'
  // employees, PINs, rates and pay-period hours
  { id: "timesheet", label: "Timesheet", Icon: IconClockHour4, kitchen: true, group: "Manage", note: "Clock in and out" },
  { id: "employees", label: "Employees", Icon: IconUsers, kitchen: false, group: "Manage", note: "Hours, pay and PINs" },
  { id: "website", label: "Settings", Icon: IconSettings, kitchen: false, group: "Manage", note: "This phone, reservations, delivery, PIN" },
];
type Tab = string;
const GROUPS: readonly Group[] = ["Today", "Business", "Manage"];
/** The owners' tabs along the bottom of a phone; the rest are under More */
const PHONE_TABS: readonly string[] = ["home", "tonight", "reservations", "history"];
/** Where the app opens: the tab in the address (a link in an email), else Home for the owners and Orders for the kitchen
 *  (never Settings for the kitchen: an owner may have locked the tablet from there, and staff need the orders) */
const firstTab = (p: Pass): Tab => {
  const h = readHash().tab;
  if (h === "website" && p.role !== "owner") return "tonight";
  return opens(h, p.role === "owner") ? h : p.role === "owner" ? "home" : "tonight";
};

/** ok: a change saved (or an email sent), with what the server says it did; note: anything else worth saying */
type Toast = { kind: "ok" | "err" | "new" | "note"; text: string; n: number } | null;
type Unlock = Pass & { expires: number };
const REFRESH_MS = 20_000;
const IDLE_LOCK_MS = 10 * 60_000;
// Only in the kitchen view: employees clock in and out on the kitchen tablet, not in the owner view
const KITCHEN_ONLY: readonly string[] = ["timesheet"];
const tabsFor = (owner: boolean) => TABS.filter((t) => (owner ? !KITCHEN_ONLY.includes(t.id) : t.kitchen));
/** Every screen that can open: for staff, also Settings (the gear at the top) */
const opens = (id: string, owner: boolean) => (!owner && id === "website") || tabsFor(owner).some((t) => t.id === id);
/** The tab to show: a kitchen-only one becomes the owners' Employees tab once the owner view opens */
const shownTab = (tab: Tab, owner: boolean): Tab => (owner && KITCHEN_ONLY.includes(tab) ? "employees" : tab);

/** quiet: the screen shows the change itself, so only a problem or an email is worth a note */
export type Run = (action: Record<string, unknown>, quiet?: boolean) => Promise<boolean>;

export default function KitchenApp() {
  const [pass, setPassState] = useState<Pass | null>(null);
  // The owner view unlocked on the kitchen tablet (memory only: a reload locks it)
  const [unlock, setUnlock] = useState<Unlock | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const [tab, setTab] = useState<Tab>("tonight");
  const [finding, setFinding] = useState(false);
  const [story, setStory] = useState(""); // a night's story, open over everything (its date)
  const [dish, setDish] = useState(""); // a dish's own page, open over everything (its name)
  const [more, setMore] = useState(false);
  // The Refresh button: goes up on each tap, so the tab on screen loads its own data again too
  const [reloads, setReloads] = useState(0);
  // The night showing under Reservations: kept through Refresh, and back to tonight on the next visit
  const [night, setNight] = useState("");
  useEffect(() => { if (tab !== "reservations") setNight(""); }, [tab]);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState("");
  const [toast, setToast] = useState<Toast>(null);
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

  // Computers have the tabs down the side, phones and tablets along the bottom
  const computer = useWide(1024);
  const active = unlock ?? pass;
  const owner = active?.role === "owner";
  const unlockRef = useRef<Unlock | null>(null);
  unlockRef.current = unlock;

  // Back to the kitchen view: the owners' tabs and numbers go away at once
  const staffTab = useRef<Tab>("tonight");
  const lock = useCallback((why = "") => {
    if (!unlockRef.current) return;
    unlockRef.current = null;
    setUnlock(null);
    setState(null);
    setFinding(false);
    setStory("");
    setDish("");
    setMore(false);
    setTab(staffTab.current); // back where the kitchen was (its orders, if that was Settings)
    if (why) say("note", why);
  }, [say]);

  const signOut = useCallback((why = "") => {
    const old = getPass();
    if (old && !why) { // signing out on purpose: this phone stops getting notifications, and opens at the start next time
      stopPush(old.token);
      history.replaceState(null, "", location.pathname);
    }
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
    if (p) setTab(firstTab(p));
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
        const h = String(e.data.url || "").split("#")[1]?.split(/[/?]/)[0];
        if (h && opens(h, owner)) { setTab(h); writeHash(h); setMore(false); setFinding(false); setStory(""); setDish(""); }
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

  // Find anything: Ctrl or ⌘ + K
  useEffect(() => {
    if (!owner) return;
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setMore(false); setFinding(true); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [owner]);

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

  const run: Run = useCallback(async (action, quiet = false) => {
    if (!active) return false;
    setBusy(true);
    try {
      const s = await act(active.token, action);
      setState(s);
      setOffline("");
      noticeNewOrders(s);
      const notice = savedNotice(s.done || "");
      if (!quiet || notice.email || notice.warn) say("ok", s.done || "");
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

  /** Opens a tab, at a section of it, pointing out the card with that title */
  const go = useCallback((t: Tab, section = "", card = "") => {
    setTab(t);
    setMore(false);
    setFinding(false);
    setDish("");
    writeHash(t, section);
    window.scrollTo({ top: 0 });
    if (card) pointOut(card);
  }, []);

  // Back, or a link to another screen (with none in the address, the one the app opens with)
  useEffect(() => (active ? onBack((t) => setTab(opens(t, owner) ? t : owner ? "home" : "tonight")) : undefined), [!!active, owner]); // eslint-disable-line react-hooks/exhaustive-deps

  const openStory = useCallback((date: string) => { setFinding(false); setStory(date); }, []);
  const closeFinder = useCallback(() => setFinding(false), []);
  const closeStory = useCallback(() => setStory(""), []);
  const openDish = useCallback((name: string) => { setFinding(false); setDish(name); }, []);
  const closeDish = useCallback(() => setDish(""), []);

  if (!ready) return null;
  if (!pass || !active) {
    return (
      <SignIn onIn={(p) => { setPass(p); setPassState(p); setTab(firstTab(p)); }}>
        <ToastView toast={toast} onClose={hush} />
      </SignIn>
    );
  }
  const tabs = tabsFor(owner);
  const view = shownTab(tab, owner);
  // A tab that is mostly forms stays a readable width
  const narrow = view === "timesheet" || (view === "website" && !owner);
  const title = TABS.find((t) => t.id === view)?.label ?? "";

  const badges: Partial<Record<Tab, number>> = {
    tonight: state ? state.orders.filter((o) => o.status === "new").length : 0,
    catering: state ? state.requests.filter((r) => r.status === "new").length : 0,
    // Big-party reservation requests waiting for an answer; for the owners, also the ones new to them
    reservations: state?.reservations?.badge ?? state?.reservations?.requests ?? 0,
    // Forgotten clock-outs to fix
    employees: state?.timesheet?.missing ?? 0,
  };

  const inMore = tabs.filter((t) => !PHONE_TABS.includes(t.id));
  const moreCount = inMore.reduce((n, t) => n + (badges[t.id] ?? 0), 0);
  const badge = (id: string, where: string) => (badges[id] ?? 0) > 0 && (
    <span className={cn("grid min-w-6 place-items-center rounded-full bg-tomato px-1.5 text-[0.84rem] leading-6 font-bold text-white", where)} aria-label={`${badges[id]} ${id === "employees" ? "to fix" : "new"}`}>{badges[id]}</span>
  );
  const round = "inline-flex h-[min(3rem,13.5vw)] min-w-[min(3rem,13.5vw)] cursor-pointer items-center justify-center gap-2 rounded-xl border border-ink/15 bg-white px-[min(0.75rem,3vw)] text-[1rem] font-semibold text-ink hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink";
  // One side of the screen or the bottom: a tab
  const side = (t: (typeof TABS)[number]) => (
    <li key={t.id}>
      <button
        type="button" onClick={() => go(t.id)} aria-current={view === t.id ? "page" : undefined}
        className={cn(
          "flex min-h-12 w-full cursor-pointer items-center gap-3.5 rounded-xl px-3.5 text-left text-[1.04rem] font-medium focus-visible:outline-3 focus-visible:outline-gold",
          owner ? "text-cream/85 hover:bg-white/8 hover:text-cream aria-[current=page]:bg-gold aria-[current=page]:font-semibold aria-[current=page]:text-[#1A120B]"
            : "min-h-15 text-[1.12rem] text-ink hover:bg-paper aria-[current=page]:bg-ink aria-[current=page]:font-semibold aria-[current=page]:text-cream"
        )}
      >
        <t.Icon size={owner ? 23 : 27} stroke={1.7} aria-hidden="true" className="shrink-0" />
        {t.label}
        {badge(t.id, "ml-auto")}
      </button>
    </li>
  );
  const bottom = "relative flex h-[4.4rem] w-full cursor-pointer flex-col items-center justify-center gap-1 text-[min(0.84rem,3.7vw)] font-semibold focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-gold-ink " +
    (owner ? "text-cream/75 aria-[current=page]:text-gold-2" : "text-ink-soft aria-[current=page]:text-ink");

  return (
    // Phones and tablets: tabs along the bottom. Computers (1024 px and up): tabs down the left side.
    // The owner view's tabs are dark and the kitchen's are light, so it's clear which one is open
    <div className="kitchen-screen min-h-svh pb-[calc(6rem+env(safe-area-inset-bottom))] room-lg:pb-12 room-lg:pl-[17rem]" data-view={owner ? "owner" : "kitchen"}>
      {/* The strip above it is covered too: an iPhone shows the page under its clock. Each shadow is only as tall as the bar, so they're stacked closer than that */}
      <header className="sticky top-0 z-20 border-b border-ink/10 bg-paper/95 shadow-[0_-2rem_0_0_var(--color-paper),0_-4rem_0_0_var(--color-paper),0_-6rem_0_0_var(--color-paper),0_-8rem_0_0_var(--color-paper)] px-4 pt-[calc(12px+env(safe-area-inset-top))] pb-3 backdrop-blur room-md:px-6 room-lg:px-8 room-lg:pt-4">
        <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="m-0 truncate font-display text-[min(1.7rem,7.4vw)] leading-tight text-ink room-lg:text-[2rem]"><span className="sr-only">Perfetto Kitchen: </span>{title}</h1>
            <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.94rem] leading-snug text-ink-soft">{state ? longDate(state.today).replace(/ (\d+)$/, "\u00a0$1") : "Loading…"}{state?.live.pickupMode === "test" && <span className="rounded bg-gold-ink px-1.5 py-0.5 text-[0.8rem] font-semibold tracking-[0.04em] text-white uppercase">Test<span className="tight-sm:sr-only"> mode</span></span>}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {owner && (
              <button type="button" onClick={() => setFinding(true)} className={cn(round, "room-xl:min-w-64 room-xl:justify-start room-xl:font-normal room-xl:text-ink-soft")} aria-label="Find anything">
                <IconSearch size={21} stroke={1.9} aria-hidden="true" /> <span className="hidden room-xl:inline">Find anything</span>
              </button>
            )}
            {/* Staff have only this device's settings: out of the way of their tabs */}
            {!owner && (
              <button type="button" onClick={() => go("website")} aria-current={view === "website" ? "page" : undefined} className={cn(round, "aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-cream")} aria-label="Settings"><IconSettings size={23} stroke={1.8} aria-hidden="true" /></button>
            )}
            <button type="button" onClick={() => { refresh(token); setReloads((n) => n + 1); }} className={round} aria-label="Refresh">
              <IconRefresh size={21} stroke={1.8} aria-hidden="true" className={cn(busy && "animate-spin")} /> <span className="hidden room-md:inline">Refresh</span>
            </button>
            {unlock ? (
              <button type="button" onClick={() => lock()} className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-xl bg-gold px-4 text-[1rem] font-semibold text-[#1A120B]">
                <IconLockOpen size={20} stroke={1.8} aria-hidden="true" /> Lock
              </button>
            ) : pass.role === "kitchen" ? (
              <button type="button" onClick={() => setUnlocking(true)} className={round}>
                <IconLock size={20} stroke={1.8} aria-hidden="true" /> <span className="tight-sm:sr-only">Owner</span>
              </button>
            ) : null}
          </div>
        </div>
        {unlock && (
          <p className="mx-auto mt-3 mb-0 max-w-[1320px] rounded-xl bg-gold/25 px-3.5 py-2.5 text-[0.94rem] text-ink">
            <strong>Owner view</strong>, unlocked by {unlock.name}. It locks by itself after 10 minutes without a tap.
          </p>
        )}
        {offline && <p role="alert" className="mx-auto mt-3 mb-0 max-w-[1320px] rounded-xl bg-tomato/12 px-3.5 py-2.5 text-[0.96rem] font-medium text-tomato-ink">{offline}</p>}
      </header>

      <main key={reloads} className={cn("mx-auto max-w-[1384px] px-4 pt-5 room-md:px-6 room-lg:px-8 room-lg:pt-7", narrow && "max-w-[784px]")}>
        {!state || (state.role === "owner") !== owner ? (
          <p className="mt-16 text-center text-ink-soft">{offline ? "Waiting for the connection…" : "Loading tonight…"}</p>
        ) : view === "home" ? (
          <OwnerHome state={state} run={run} busy={busy} name={active.name} token={token} go={go} onStory={openStory} onDish={openDish} onSignedOut={signedOutOwner} />
        ) : view === "tonight" ? (
          <Tonight state={state} run={run} busy={busy} onReservations={() => go("reservations")} />
        ) : view === "reservations" ? (
          <ReservationsTab
            token={token} owner={owner} today={state.today} date={night || state.today} setDate={setNight} schedule={state.schedule} live={state.live} say={say} onSignedOut={signedOutOwner} onChanged={() => refresh(token)}
            onSettings={() => go("website", "reservations")}
            news={(state.reservations?.unseen ?? []).map((n) => `${n.id}:${n.kind}`).join(",")}
          />
        ) : view === "gifts" ? (
          <GiftCardsTab token={token} owner={owner} say={say} onSignedOut={signedOutOwner} />
        ) : view === "website" && !owner ? (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4"><DeviceSettings token={pass.token} who={active.name} role="kitchen" unlocked={false} onSignOut={() => signOut()} onDone={noted} /></div>
        ) : view === "timesheet" ? (
          <TimesheetTab token={token} onSignedOut={signedOutOwner} />
        ) : !owner ? (
          <CateringTab state={state} run={run} busy={busy} />
        ) : view === "employees" ? (
          <EmployeesTab token={token} say={say} onSignedOut={signedOutOwner} onChanged={() => refresh(token)} />
        ) : view === "history" ? (
          <HistoryTab token={token} today={state.today} onSignedOut={signedOutOwner} onStory={openStory} onDish={openDish} go={go} />
        ) : view === "catering" ? (
          <CateringTab state={state} run={run} busy={busy} />
        ) : view === "menu" ? (
          <MenuManager state={state} run={run} busy={busy} token={token} onSignedOut={signedOutOwner} onChanged={() => refresh(token)} onDish={openDish} onEmail={() => go("promos", "emails")} say={say} />
        ) : view === "hours" ? (
          <HoursTab state={state} run={run} busy={busy} />
        ) : view === "promos" ? (
          <PromosTab token={token} today={state.today} openDays={state.schedule.days} run={run} busy={busy} onSignedOut={signedOutOwner} deliveryOn={!!state.deliveryOn} />
        ) : (
          <WebsiteTab state={state} run={run} busy={busy} who={active.name} unlocked={!!unlock} onSignOut={() => (unlock ? lock() : signOut())} token={token} deviceToken={pass.token} onSignedOut={signedOutOwner} onDone={noted} onChanged={() => refresh(token)} say={say} />
        )}
      </main>

      {computer ? (
        <nav aria-label="Kitchen app" className={cn("fixed inset-y-0 left-0 z-20 flex w-[17rem] flex-col overflow-y-auto", owner ? "bg-char text-cream" : "border-r border-ink/10 bg-white text-ink")}>
          <p aria-hidden="true" className="m-0 px-7 pt-7 pb-5 font-display text-[2.1rem] leading-none italic">
            Perfetto <span className={cn("mt-1.5 block font-sans text-[0.8rem] font-semibold tracking-[0.2em] uppercase not-italic", owner ? "text-gold" : "text-gold-ink")}>{owner ? "Owners" : "Kitchen"}</span>
          </p>
          {owner ? GROUPS.map((g) => (
            <div key={g} className="px-3 pb-3">
              <p id={`nav-${g}`} className="m-0 px-3.5 pb-1 text-[0.9rem] font-semibold text-cream/65">{g}</p>
              <ul aria-labelledby={`nav-${g}`} className="m-0 grid grid-cols-[minmax(0,1fr)] list-none gap-0.5 p-0">{tabs.filter((t) => t.group === g).map(side)}</ul>
            </div>
          )) : <ul className="m-0 grid grid-cols-[minmax(0,1fr)] list-none gap-1.5 px-3 py-0">{tabs.map(side)}</ul>}
          <p className={cn("m-0 mt-auto px-7 py-5 text-[0.94rem] leading-snug", owner ? "text-cream/70" : "text-ink-soft")}>
            <strong className={owner ? "text-cream" : "text-ink"}>{active.name}</strong>
            <span className="block">{owner ? (unlock ? "Owner view, unlocked" : "Owner") : "Kitchen staff"}</span>
          </p>
        </nav>
      ) : (
        <nav aria-label="Kitchen app" className={cn("fixed inset-x-0 bottom-0 z-20 pb-[env(safe-area-inset-bottom)]", owner ? "bg-char" : "border-t border-ink/10 bg-white")}>
          <ul className="mx-auto my-0 grid max-w-[760px] list-none grid-cols-5 p-0">
            {tabs.filter((t) => !owner || PHONE_TABS.includes(t.id)).map((t) => (
              <li key={t.id} className="min-w-0">
                <button type="button" onClick={() => go(t.id)} aria-current={view === t.id && !more ? "page" : undefined} className={bottom}>
                  <t.Icon size={27} stroke={view === t.id && !more ? 2.1 : 1.6} aria-hidden="true" />
                  {t.short ? <>{t.short}<span className="sr-only"> {t.label}</span></> : t.label}
                  {badge(t.id, "absolute top-1.5 left-1/2 ml-1.5")}
                </button>
              </li>
            ))}
            {owner && (
              <li className="min-w-0">
                <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} aria-current={more || !PHONE_TABS.includes(view) ? "page" : undefined} className={bottom}>
                  <IconLayoutGrid size={27} stroke={1.6} aria-hidden="true" /> More
                  {moreCount > 0 && <span className="absolute top-1.5 left-1/2 ml-1.5 grid min-w-6 place-items-center rounded-full bg-tomato px-1.5 text-[0.84rem] leading-6 font-bold text-white" aria-label={`${moreCount} new`}>{moreCount}</span>}
                </button>
              </li>
            )}
          </ul>
        </nav>
      )}

      {more && !computer && (
        <MoreMenu onClose={() => setMore(false)}>
          <ul className="m-0 grid list-none gap-2.5 p-0 room-sm:grid-cols-2">
            {inMore.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => go(t.id)} aria-current={view === t.id ? "page" : undefined}
                  className="flex min-h-[4.6rem] w-full cursor-pointer items-center gap-4 rounded-2xl border border-ink/10 bg-white px-4 py-2.5 text-left shadow-[var(--k-shadow)] focus-visible:outline-3 focus-visible:outline-gold-ink aria-[current=page]:border-ink">
                  <t.Icon size={28} stroke={1.6} className="shrink-0 text-gold-ink" aria-hidden="true" />
                  <span className="min-w-0 flex-1"><span className="block text-[1.12rem] leading-tight font-semibold text-ink">{t.label}</span><span className="block text-[0.94rem] leading-snug text-ink-soft">{t.note}</span></span>
                  {badge(t.id, "shrink-0")}
                </button>
              </li>
            ))}
          </ul>
        </MoreMenu>
      )}
      {finding && owner && <Finder onClose={closeFinder} onPick={(t: Task) => go(t.tab, t.section, t.card)} where={(id) => TABS.find((t) => t.id === id)?.label ?? ""}
        state={state} token={token} go={go} onStory={openStory} onDish={openDish} onSignedOut={signedOutOwner} />}
      {dish && owner && state && <DishPage key={"dish " + dish} token={token} name={dish} state={state} run={run} busy={busy} onClose={closeDish} onStory={openStory} go={go} onSignedOut={signedOutOwner} />}
      {story && owner && <Story key={story} token={token} date={story} onClose={closeStory} onSignedOut={signedOutOwner} />}

      <AskHost key={token} />
      <ToastView toast={toast} onClose={hush} side />
      {unlocking && <OwnerUnlock onClose={() => setUnlocking(false)} onIn={(p) => { setUnlocking(false); setState(null); staffTab.current = tab === "website" ? "tonight" : tab; setUnlock(p); go("home"); say("note", "Owner view unlocked"); }} />}
      <PrintHost />
    </div>
  );
}

/** The rest of the owners' tabs, on a phone: a full page of big rows over the one that's open */
function MoreMenu({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
    const letGo = holdPage();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { letGo(); window.removeEventListener("keydown", onKey); };
  }, [onClose]);
  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-label="More" className="fixed inset-x-0 top-0 bottom-[calc(4.4rem+env(safe-area-inset-bottom))] z-30 overflow-y-auto bg-paper shadow-[0_-8rem_0_0_var(--color-paper)] px-4 pt-[calc(16px+env(safe-area-inset-top))] pb-6 outline-none">
      <div className="mx-auto max-w-[760px]">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="m-0 font-display text-[1.9rem] leading-tight text-ink">More</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-12 cursor-pointer place-items-center rounded-xl text-ink hover:bg-paper-2"><IconX size={24} /></button>
        </div>
        {children}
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
    <div aria-live="polite" className={cn("pointer-events-none fixed inset-x-0 top-[calc(12px+env(safe-area-inset-top))] z-[60] flex justify-center px-4", side && "room-lg:pl-[19rem]")}>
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
