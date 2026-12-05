import { useEffect, useState } from "react";
import { IconTicket, IconX } from "@tabler/icons-react";
import ListSignup from "./ListSignup";
import { listPopupAllowed, rememberClosed } from "@/lib/list-popup";
import { loadLive, welcomeLabel, type Welcome } from "@/lib/live";
import { asset } from "@/lib/utils";

/**
 * "$5 off your first order": a small card at the bottom of the home page asking for an email
 * address, for the same email list as the footer form (the backend emails a link to confirm,
 * then the welcome code). It says what the welcome code is worth, as the owners set it in the
 * kitchen app; with no welcome code it's "Coupons by email", for the promo codes the list gets.
 * It waits until the visitor has looked around: LOOK_AROUND_MS past the top of the page, not
 * counting time back at the top or with the page in the background. It also waits while the
 * footer's own sign-up form is on screen or the phone menu is open.
 * Closed with its X or Escape, it stays away for two weeks; after signing up with any form, for good
 * (lib/list-popup.ts). It never takes the focus. On phones it sits above the Call / Catering bar
 * (Layout.astro), and the prototype notice steps aside while it's open.
 */
const LOOK_AROUND_MS = 6000;
const CLOSE_AFTER_JOIN_MS = 10000;
const dollars = (n: number) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`);

export default function ListPopup() {
  const [open, setOpen] = useState(false);
  const [joined, setJoined] = useState(false);
  const [welcome, setWelcome] = useState<Welcome | null>(null);

  // The home page loads the live settings anyway (lib/live.ts): the welcome code comes with them
  useEffect(() => {
    let alive = true;
    loadLive().then((l) => { if (alive) setWelcome(l?.welcome ?? null); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!listPopupAllowed()) return;
    let left = LOOK_AROUND_MS, started = 0, timer = 0, frame = 0, done = false, footerShown = false;
    // Past the top: the same line as the phone bar's (scripts/site.ts)
    const looking = () => window.scrollY > window.innerHeight * 0.8 && document.visibilityState === "visible";
    const busy = () => footerShown || !!document.querySelector('[role="dialog"][data-state="open"]');
    const check = () => {
      if (done) return;
      if (left > 0) {
        if (looking() && !timer) {
          started = performance.now();
          timer = window.setTimeout(() => { timer = 0; left = 0; check(); }, left);
        } else if (!looking() && timer) {
          window.clearTimeout(timer);
          timer = 0;
          left -= performance.now() - started;
        }
        return;
      }
      if (looking() && !busy()) { stop(); setOpen(true); }
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; check(); }); };
    const footerForm = document.querySelector("footer form");
    const watch = footerForm && "IntersectionObserver" in window
      ? new IntersectionObserver(([e]) => { footerShown = e.isIntersecting; check(); })
      : null;
    if (footerForm) watch?.observe(footerForm);
    function stop() {
      done = true;
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", check);
      watch?.disconnect();
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", check);
    check();
    return stop;
  }, []);

  // While it's open: the prototype notice steps aside on phones (Layout.astro)
  useEffect(() => {
    document.documentElement.classList.toggle("list-pop-open", open);
    return () => document.documentElement.classList.remove("list-pop-open");
  }, [open]);

  // Signed up: the card says to check their email, then goes
  useEffect(() => {
    if (!joined) return;
    const t = window.setTimeout(() => setOpen(false), CLOSE_AFTER_JOIN_MS);
    return () => window.clearTimeout(t);
  }, [joined]);

  const close = () => {
    if (!joined) rememberClosed();
    setOpen(false);
  };

  if (!open) return null;
  return (
    <div
      id="list-pop"
      role="dialog"
      aria-labelledby="list-pop-title"
      aria-describedby="list-pop-text"
      onKeyDown={(e) => { if (e.key === "Escape") close(); }}
      className="fixed inset-x-3 bottom-3 z-30 animate-[rise_0.7s_var(--expo)_both] rounded-2xl border border-border bg-night/95 px-4 pt-2 pb-3.5 text-cream min-[561px]:pt-3 min-[561px]:pb-4 shadow-[0_24px_48px_-16px_rgb(0_0_0/0.7)] backdrop-blur-md transition-[bottom] duration-[600ms] ease-out-expo motion-reduce:animate-none min-[901px]:right-auto min-[901px]:bottom-6 min-[901px]:left-6 min-[901px]:w-[400px]"
    >
      <div className="flex items-center gap-2.5">
        <IconTicket size={22} stroke={1.5} className="shrink-0 text-gold-2" aria-hidden="true" />
        <h2 id="list-pop-title" className="m-0 flex-1 font-display text-[1.2rem] leading-tight font-normal text-cream min-[561px]:text-[1.3rem]">
          {welcome ? `${welcomeLabel(welcome)} your first order` : "Coupons by email"}
        </h2>
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="-mr-2 grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-cream/70 transition-colors hover:bg-cream/10 hover:text-cream"
        >
          <IconX size={18} stroke={1.6} aria-hidden="true" />
        </button>
      </div>
      <p id="list-pop-text" className="m-0 mb-2.5 text-[0.88rem] leading-snug text-cream/75 min-[561px]:mb-3 min-[561px]:text-[0.9rem]">
        {welcome
          ? `Join our email list and get a code for ${welcomeLabel(welcome)} your first pickup order${welcome.min > 0 ? ` of ${dollars(welcome.min)}+` : ""}.`
          : "Promo codes made just for you, plus our specials."}
      </p>
      <ListSignup variant="popup" onJoined={() => setJoined(true)} />
      {!joined && (
        <p className="m-0 mt-2 text-[0.78rem] leading-snug text-cream/60 min-[561px]:mt-2.5">
          We'll email you a link to confirm.{welcome ? ` Code good for ${welcome.days} days.` : ""}<span className="max-[560px]:hidden"> Unsubscribe anytime.</span>{" "}
          <a className="whitespace-nowrap text-cream/80 underline underline-offset-2 hover:text-cream" href={asset("privacy")}>Privacy policy</a>
        </p>
      )}
    </div>
  );
}
