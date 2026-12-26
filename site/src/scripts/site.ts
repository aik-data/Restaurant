/*
 * Page-wide motion for the static (Astro) parts of the site. React islands
 * handle their own. Every effect respects "reduce motion".
 *   - first-visit intro
 *   - headlines that rise word by word   <h2 data-words>
 *   - content that eases in              data-reveal
 *   - photos: curtain lifts, then drift  .reveal-img, data-parallax="0.08"
 *   - hero slideshow, dish band, magnetic buttons (hero.ts, band.ts, magnet.ts)
 *   - live open/closed lines, online ordering open/closed, phone order bar after the hero, footer year
 *   - what the kitchen app sets: the home page notice, tonight's specials, holiday hours
 */
import { scroll } from "motion";
import { openStatus } from "@/lib/status";
import { loadLive, LIVE_EVENT, type Live } from "@/lib/live";
import { liveSchedule, orderingHours, orderingStatus, pickupFocus, timeLabel, toMinutes } from "@/lib/pickup.js";
import { BACKEND } from "@/lib/endpoint";
import { money } from "@/lib/format";
import { asset } from "@/lib/utils";
import { initHero } from "./hero";
import { initBand } from "./band";
import { initMagnets } from "./magnet";
import { initNoodle } from "./noodle";
import { initHouse } from "./house";

const root = document.documentElement;
const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- Intro: remember that it played this visit ---------- */
const loader = document.getElementById("loader");
if (loader) {
  try { sessionStorage.setItem("pf-intro", "1"); } catch { /* private mode */ }
  // The password screen can hold the intro back, so time it from when it actually starts
  loader.addEventListener("animationstart", () => window.setTimeout(() => loader.remove(), 2500), { once: true });
  loader.addEventListener("animationend", (e) => { if (e.animationName === "loader-out") loader.remove(); });
}

/* ---------- Catering: whoever asks for it (a "Catering" link, or the page opened on it) gets all of it ---------- */
const cateringMore = document.querySelector<HTMLDetailsElement>("[data-catering-more]");
if (cateringMore) {
  if (location.hash === "#catering") cateringMore.open = true;
  document.addEventListener("click", (e) => {
    if ((e.target as Element).closest?.('a[href$="#catering"]')) cateringMore.open = true;
  }, true);
}

/* ---------- Headlines: split into words that rise from a mask ---------- */
function splitWords(el: HTMLElement) {
  let i = 0;
  const walk = (node: Node) => {
    Array.from(node.childNodes).forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        const frag = document.createDocumentFragment();
        (n.textContent ?? "").split(/(\s+)/).forEach((w) => {
          if (!w) return;
          if (/^\s+$/.test(w)) { frag.append(" "); return; }
          const outer = document.createElement("span");
          outer.className = "w";
          const inner = document.createElement("span");
          inner.className = "wi";
          inner.style.transitionDelay = `${i++ * 55}ms`;
          inner.textContent = w;
          outer.append(inner);
          frag.append(outer);
        });
        n.replaceWith(frag);
      } else if (n.nodeType === Node.ELEMENT_NODE) walk(n);
    });
  };
  walk(el);
}
document.querySelectorAll<HTMLElement>("[data-words]").forEach(splitWords);

/* ---------- Reveal on scroll ---------- */
const revealables = document.querySelectorAll<HTMLElement>("[data-words], [data-reveal], .reveal-img");
if (reduce || !("IntersectionObserver" in window)) {
  revealables.forEach((el) => el.classList.add("is-in"));
} else {
  const io = new IntersectionObserver(
    (entries) => {
      entries
        .filter((e) => e.isIntersecting)
        .forEach((e, k) => {
          const el = e.target as HTMLElement;
          if (el.hasAttribute("data-reveal")) {
            // things that arrive together come in one after another
            el.style.transitionDelay = `${Math.min(k * 70, 420)}ms`;
            window.setTimeout(() => (el.style.transitionDelay = ""), 1600);
          }
          el.classList.add("is-in");
          io.unobserve(el);
        });
    },
    { threshold: 0, rootMargin: "0px 0px -10% 0px" }
  );
  revealables.forEach((el) => io.observe(el));
}

/* ---------- Parallax: photos drift a little slower than the page ---------- */
if (!reduce) {
  document.querySelectorAll<HTMLElement>("[data-parallax]").forEach((el) => {
    const img = el.querySelector("img");
    if (!img) return;
    const k = parseFloat(el.dataset.parallax ?? "") || 0.16;
    let travel = 0;
    const measure = () => { travel = (window.innerHeight + el.offsetHeight) * k; };
    measure();
    window.addEventListener("resize", measure, { passive: true });
    scroll((p: number) => img.style.setProperty("--py", `${(travel * (p - 0.5)).toFixed(1)}px`), {
      target: el,
      offset: ["start end", "end start"],
    });
  });
}

/* ---------- Past the hero: show the phone action bar ---------- */
const hero = document.getElementById("hero");
const actionBar = document.getElementById("mobile-cta");
if (hero) {
  let ticking = false;
  const update = () => {
    ticking = false;
    const past = window.scrollY > window.innerHeight * 0.8;
    root.classList.toggle("past-hero", past);
    // Off screen, the bar's buttons stay out of the keyboard tab order
    if (actionBar) actionBar.inert = !past;
  };
  window.addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
  update();
}

/* ---------- Hero slideshow, dish band, magnetic buttons ---------- */
initHero();
initBand();
initMagnets();
initNoodle();
initHouse();

/* ---------- Live "Open now" lines (StatusLine.astro) ---------- */
// The kitchen app's holiday closures and special hours count too, once they've loaded
let live: Live | null = null;
const statusLines = document.querySelectorAll<HTMLElement>("[data-open-status]");
const tickStatus = () =>
  statusLines.forEach((el) => {
    try {
      const st = openStatus(liveSchedule(JSON.parse(el.dataset.openStatus ?? ""), live));
      el.dataset.state = st.state;
      const span = el.querySelector("span");
      if (span) span.textContent = st.text;
    } catch {
      /* keep the regular hours */
    }
  });
if (statusLines.length) {
  tickStatus();
  window.setInterval(tickStatus, 60_000);
}

/* ---------- Pickup first or catering first ---------- */
// Layout.astro's inline script decides from the regular hours before the page shows; this keeps it
// right as the evening goes on, and counts the kitchen app's holidays, special hours and pause
const focusCfg = root.dataset.focusCfg;
const tickFocus = () => {
  if (!focusCfg) return;
  try {
    const { schedule, pickup } = JSON.parse(focusCfg);
    root.toggleAttribute("data-focus", false);
    if (pickupFocus({ pickup, info: { schedule } }, live)) root.setAttribute("data-focus", "pickup");
  } catch {
    /* keep what the inline script chose */
  }
};
if (focusCfg) window.setInterval(tickFocus, 60_000);

/* ---------- Online ordering open or closed (OrderingStatus.astro) ---------- */
// Waits for the kitchen app's settings (a pause shouldn't flash "open" first); without a backend,
// or if it can't be reached, it goes by the schedule alone
const orderingEls = document.querySelectorAll<HTMLElement>("[data-ordering-status]");
let liveTried = !BACKEND;
const tickOrdering = () => {
  if (!liveTried) return;
  orderingEls.forEach((el) => {
    try {
      const { schedule, pickup } = JSON.parse(el.dataset.orderingStatus ?? "");
      const st = orderingStatus({ pickup, info: { schedule } }, live);
      const text = (sel: string, t: string) => {
        const n = el.querySelector(sel);
        if (n && n.textContent !== t) n.textContent = t;
      };
      el.dataset.state = st.state;
      el.querySelector("[data-os-head]")?.setAttribute("data-state", st.state);
      text("[data-os-title]", st.title);
      text("[data-os-detail]", st.detail);
      const call = el.querySelector<HTMLElement>("[data-os-call]");
      if (call) call.hidden = !st.call;
      // The regular hours as the owners set them in the kitchen app's Hours tab
      const hours = el.querySelector<HTMLElement>("[data-os-hours]");
      if (hours) {
        text("[data-os-hours]", `Online ordering: ${orderingHours({ pickup, info: { schedule } }, live)}`);
        hours.hidden = false;
      }
    } catch {
      /* keep the regular hours */
    }
  });
};
if (orderingEls.length) {
  tickOrdering();
  window.setInterval(tickOrdering, 60_000);
  // The pickup form reloads the settings every minute; elsewhere, every 5 minutes
  if (BACKEND && root.dataset.page !== "pickup") window.setInterval(() => loadLive(true), 300_000);
}
/* ---------- Reserve links, while online reservations are on ---------- */
const reserveEls = document.querySelectorAll("[data-reserve-show]");
const showReserve = (l: Live | null) => {
  if (!l) return;
  const on = l.reservations === true;
  if (on) root.setAttribute("data-reserve", "on"); else root.removeAttribute("data-reserve");
  try { localStorage.setItem("pf-reserve", on ? "1" : "0"); } catch { /* private mode: decided on each page */ }
};

// Each time the settings load again (here or by the pickup form), everything catches up
window.addEventListener(LIVE_EVENT, (e) => {
  live = (e as CustomEvent<Live>).detail;
  liveTried = true;
  showReserve(live);
  tickStatus();
  tickFocus();
  tickOrdering();
});

/* ---------- What the kitchen app sets ---------- */
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
const noticeEl = document.querySelector<HTMLElement>("[data-live-notice]");
const specialEl = document.querySelector<HTMLElement>("[data-live-special]");
const hoursEl = document.querySelector<HTMLElement>("[data-live-hours]");
const linkFor = (href: string) => (!href ? "" : href.startsWith("#") ? href : asset(href));
const shortDate = (ymd: string) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

function showNotice(n: { text: string; href?: string; until?: string } | null) {
  if (!noticeEl) return;
  const a = noticeEl.querySelector("a");
  const off = !n || !n.text || (!!n.until && today() > n.until);
  noticeEl.hidden = off;
  if (!off && a) {
    const href = linkFor(n!.href || "");
    a.querySelector("[data-notice-text]")!.textContent = n!.text;
    if (href) a.setAttribute("href", href); else a.removeAttribute("href");
    (a.querySelector("[data-notice-arrow]") as HTMLElement).hidden = !href;
  }
  noticeEl.classList.add("is-ready");
}

/** Tonight's specials (several can run in one night): each one's name, price and description */
function showSpecials(list: Live["specials"] | undefined) {
  if (!specialEl) return;
  const sps = (Array.isArray(list) ? list : []).filter((sp) => sp && sp.name);
  specialEl.hidden = !sps.length;
  if (!sps.length) return;
  specialEl.querySelector("[data-special-label]")!.textContent = sps.length > 1 ? "Tonight's specials" : "Tonight's special";
  const el = (tag: string, className: string, text = "") => Object.assign(document.createElement(tag), { className, textContent: text });
  specialEl.querySelector("[data-special-list]")!.replaceChildren(...sps.map((sp) => {
    const li = el("li", "");
    const name = el("p", sps.length > 1 ? "m-0 font-display text-[1.3rem] leading-tight text-ink" : "m-0 font-display text-[1.6rem] leading-tight text-ink", sp.name);
    if (sp.price != null) name.append(" ", el("span", "font-sans text-[1rem] text-ink-soft tabular-nums", money(sp.price)));
    li.append(name);
    if (sp.desc) li.append(el("p", "m-0 mt-1 max-w-[48ch] text-[0.92rem] text-ink-soft", sp.desc));
    return li;
  }));
}

function showHolidayHours(closures: Live["closures"]) {
  if (!hoursEl) return;
  const list = hoursEl.querySelector("dl")!;
  list.replaceChildren();
  const soon = closures.filter((c) => c.start <= new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10));
  soon.forEach((c) => {
    const dt = document.createElement("dt");
    dt.className = "text-ink-soft";
    dt.textContent = (c.end ? `${shortDate(c.start)} – ${shortDate(c.end)}` : shortDate(c.start)) + (c.note ? ` · ${c.note}` : "");
    const dd = document.createElement("dd");
    dd.className = "m-0 text-right tabular-nums";
    dd.textContent = c.type === "hours" && c.open && c.close ? `${timeLabel(toMinutes(c.open))} – ${timeLabel(toMinutes(c.close))}` : "Closed";
    list.append(dt, dd);
  });
  hoursEl.hidden = !soon.length;
}

// Without the backend (or if it's slow), the notice from menu-data.js shows as built
if (noticeEl) window.setTimeout(() => noticeEl.classList.add("is-ready"), BACKEND ? 2500 : 0);
if (noticeEl && noticeEl.dataset.noticeUntil && today() > noticeEl.dataset.noticeUntil) noticeEl.hidden = true;
if (BACKEND && (noticeEl || specialEl || hoursEl || statusLines.length || focusCfg || orderingEls.length || reserveEls.length)) {
  loadLive().then((l) => {
    liveTried = true;
    if (!l) { noticeEl?.classList.add("is-ready"); tickOrdering(); return; }
    live = l;
    showReserve(l);
    showNotice(l.notice);
    showSpecials(l.specials);
    showHolidayHours(l.closures);
    tickStatus();
    tickFocus();
    tickOrdering();
  });
}

/* ---------- Catering packages: "What's included" on phones ---------- */
document.querySelectorAll<HTMLButtonElement>("[data-pkg-toggle]").forEach((btn) =>
  btn.addEventListener("click", () => {
    const open = !!btn.closest(".pkg")?.classList.toggle("is-open");
    btn.setAttribute("aria-expanded", String(open));
  })
);

/* ---------- Footer year ---------- */
document.querySelectorAll("[data-year]").forEach((el) => (el.textContent = String(new Date().getFullYear())));
