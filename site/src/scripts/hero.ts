/*
 * Hero slideshow (markup in Hero.astro). Changes the photo every 7 seconds,
 * restarts the slow zoom and the progress bar, and pauses while the tab is
 * hidden. The other photos start loading once the first one has arrived.
 * With "reduce motion" the first photo just stays.
 */
const HOLD = 7000; // ms each photo stays up

export function initHero() {
  const hero = document.querySelector<HTMLElement>("[data-hero]");
  if (!hero) return;
  const slides = Array.from(hero.querySelectorAll<HTMLElement>(".hero-slide"));
  const dots = Array.from(hero.querySelectorAll<HTMLButtonElement>("[data-slide-to]"));
  const bars = dots.map((d) => d.querySelector<HTMLElement>(".hero-bar"));
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  hero.style.setProperty("--hold", `${HOLD}ms`);

  // Load the other photos after the first one (and the rest of the page)
  const loadRest = () =>
    slides.slice(1).forEach((s) => {
      const img = s.querySelector("img");
      if (img?.dataset.srcset) {
        img.srcset = img.dataset.srcset;
        img.src = img.dataset.src ?? "";
        delete img.dataset.srcset;
      }
    });

  if (slides.length < 2 || reduce) return;
  if (document.readyState === "complete") window.setTimeout(loadRest, 300);
  else window.addEventListener("load", () => window.setTimeout(loadRest, 300), { once: true });

  let cur = 0;
  let timer = 0;

  // Restart a CSS animation by taking its class off and putting it back
  const restart = (el: Element | null | undefined, cls: string) => {
    if (!el) return;
    el.classList.remove(cls);
    void (el as HTMLElement).offsetWidth;
    el.classList.add(cls);
  };

  const go = (n: number) => {
    const next = (n + slides.length) % slides.length;
    if (next === cur) return;
    loadRest();
    slides.forEach((s, i) => {
      s.classList.toggle("is-active", i === next);
      // The photo fading out keeps zooming; any older one stops
      if (i !== next && i !== cur) s.classList.remove("is-zooming");
    });
    restart(slides[next], "is-zooming");
    bars.forEach((b, i) => {
      if (!b) return;
      b.classList.remove("is-running");
      b.classList.toggle("scale-x-0", i > next);
    });
    restart(bars[next], "is-running");
    dots.forEach((d, i) => (i === next ? d.setAttribute("aria-current", "true") : d.removeAttribute("aria-current")));
    cur = next;
  };

  const start = () => {
    window.clearInterval(timer);
    if (document.hidden) return;
    restart(bars[cur], "is-running");
    timer = window.setInterval(() => go(cur + 1), HOLD);
  };

  dots.forEach((d, i) =>
    d.addEventListener("click", () => {
      go(i);
      start(); // a full 7 seconds on the photo you picked
    })
  );
  document.addEventListener("visibilitychange", start);
  start();
}
