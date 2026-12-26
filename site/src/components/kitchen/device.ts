/*
 * Things the kitchen app does on this phone only: keep the screen on during
 * service, and get a notification for each new order or catering request
 * (with the app closed too). Both are remembered on the phone.
 *
 * Notifications on iPhone need iOS 16.4 or newer and the app added to the
 * home screen (Share → Add to Home Screen); they're asked for with a tap.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { asset } from "@/lib/utils";
import { pushKey, pushSubscribe, pushTest, pushUnsubscribe } from "./api";

const AWAKE_KEY = "perfetto-kitchen-awake";
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } };

/** Keep the screen from going dark while the app is open (Screen Wake Lock) */
export function useWakeLock() {
  const supported = typeof navigator !== "undefined" && "wakeLock" in navigator;
  const [on, setOn] = useState(() => read(AWAKE_KEY) === "1");
  const [held, setHeld] = useState(false);
  const lock = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    if (!on || !supported) return;
    let stopped = false;
    const take = async () => {
      if (stopped || lock.current || document.visibilityState !== "visible") return;
      try {
        const l = await navigator.wakeLock.request("screen");
        if (stopped) { l.release(); return; }
        lock.current = l;
        setHeld(true);
        l.addEventListener("release", () => { lock.current = null; setHeld(false); });
      } catch {
        setHeld(false); // low battery mode, or the browser said no
      }
    };
    take();
    // The phone lets go when the app is hidden; take it again on the way back
    const onShow = () => { if (document.visibilityState === "visible") take(); };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onShow);
      lock.current?.release().catch(() => {});
      lock.current = null;
      setHeld(false);
    };
  }, [on, supported]);

  const set = useCallback((v: boolean) => { setOn(v); write(AWAKE_KEY, v ? "1" : null); }, []);
  return { supported, on, held, set };
}

/* ---------- notifications ---------- */

export type PushState = "checking" | "unsupported" | "install" | "off" | "on" | "blocked";

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isInstalled = () => matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const pushSupported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** The kitchen app's service worker (public/kitchen-sw.js): shows the notifications */
export function registerWorker() {
  if (!("serviceWorker" in navigator)) return Promise.resolve(null);
  return navigator.serviceWorker.register(asset("kitchen-sw.js"), { scope: asset("kitchen") }).catch(() => null);
}

function keyBytes(b64: string) {
  const raw = atob(b64.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Turns notifications off on this phone (signing out does this too). Never throws. */
export async function stopPush(token: string) {
  try {
    const reg = await navigator.serviceWorker?.getRegistration(asset("kitchen"));
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await pushUnsubscribe(token, sub.endpoint).catch(() => {});
    await sub.unsubscribe();
  } catch { /* nothing to undo */ }
}

/** done: told what was just turned on, turned off or sent, for the pop-up */
export function usePush(token: string, done: (text: string) => void) {
  const [state, setState] = useState<PushState>("checking");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);

  // What's true on this phone right now; a phone that's on tells the server again (in case it forgot)
  useEffect(() => {
    let alive = true;
    (async () => {
      if (!pushSupported()) return setState(isIos() && !isInstalled() ? "install" : "unsupported");
      if (Notification.permission === "denied") return setState("blocked");
      const reg = await registerWorker();
      const sub = await reg?.pushManager.getSubscription().catch(() => null);
      if (!alive) return;
      if (sub && Notification.permission === "granted") {
        setState("on");
        pushSubscribe(token, sub.toJSON()).catch(() => {});
      } else setState("off");
    })();
    return () => { alive = false; };
  }, [token]);

  const turnOn = useCallback(async () => {
    setError("");
    // Asked first, straight from the tap: phones only show the question then
    const asked = Notification.requestPermission();
    setWorking(true);
    try {
      const permission = await asked;
      if (permission !== "granted") { setState(permission === "denied" ? "blocked" : "off"); return; }
      const reg = await registerWorker();
      if (!reg) throw new Error("This phone couldn't set up notifications.");
      await navigator.serviceWorker.ready;
      const { key } = await pushKey(token);
      let sub = await reg.pushManager.getSubscription();
      if (sub) await sub.unsubscribe(); // made with another key, maybe: start fresh
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
      await pushSubscribe(token, sub.toJSON());
      setState("on");
      done("Notifications are on for this device");
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Notifications couldn't be turned on. Try again.");
    } finally {
      setWorking(false);
    }
  }, [token, done]);

  const turnOff = useCallback(async () => {
    setWorking(true);
    await stopPush(token);
    setState("off");
    setWorking(false);
    done("Notifications are off for this device");
  }, [token, done]);

  const test = useCallback(async () => {
    setError("");
    setWorking(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration(asset("kitchen"));
      const sub = await reg?.pushManager.getSubscription();
      if (!sub) { setState("off"); return; }
      await pushTest(token, sub.endpoint);
      done("Test notification sent to this device");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The test didn't go through.");
    } finally {
      setWorking(false);
    }
  }, [token, done]);

  return { state, error, working, turnOn, turnOff, test };
}

/* ---------- the size of the words, on this device ---------- */

export type TextSize = "normal" | "large" | "largest";
export const TEXT_SIZES: { value: TextSize; label: string }[] = [{ value: "normal", label: "Normal" }, { value: "large", label: "Large" }, { value: "largest", label: "Largest" }];
const TEXT_KEY = "perfetto-kitchen-text";
/** Everything in the app is sized from the page's own size (kitchen.astro), so this makes all of it bigger */
const applyText = (s: TextSize) => { if (typeof document !== "undefined") document.documentElement.dataset.text = s; };
const savedText = (): TextSize => { const v = read(TEXT_KEY); return v === "large" || v === "largest" ? v : "normal"; };
if (typeof document !== "undefined") applyText(savedText());

export function useTextSize(): [TextSize, (s: TextSize) => void] {
  const [size, setSize] = useState<TextSize>(savedText);
  return [size, useCallback((s: TextSize) => { write(TEXT_KEY, s); applyText(s); setSize(s); }, [])];
}

/* ---------- who signs in on this device ---------- */

const NAMES_KEY = "perfetto-kitchen-names";
/** The last few names used on this device, newest first, to tap instead of typing */
export function rememberedNames(): string[] {
  try {
    const list = JSON.parse(read(NAMES_KEY) || "[]");
    return Array.isArray(list) ? list.filter((n) => typeof n === "string" && n).slice(0, 5) : [];
  } catch { return []; }
}
export const rememberName = (name: string) =>
  write(NAMES_KEY, JSON.stringify([name, ...rememberedNames().filter((n) => n.toLowerCase() !== name.toLowerCase())].slice(0, 5)));
