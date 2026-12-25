/*
 * Dish band (markup in DishBand.astro). The drift itself is a CSS animation;
 * this sets its speed, nudges it faster while the page scrolls (backwards
 * when scrolling up), and pauses it while it's off screen. Only does work
 * on scroll events, never every frame.
 */
const SPEED = 42; // px per second at rest

export function initBand() {
  const band = document.querySelector<HTMLElement>("[data-band]");
  const track = band?.querySelector<HTMLElement>(".band-track");
  if (!band || !track || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  // One copy of the row moves past every cycle
  const row = track.firstElementChild as HTMLElement;
  track.style.animationDuration = `${Math.max(20, row.offsetWidth / SPEED)}s`;
  const anim = track.getAnimations()[0];
  if (!anim) return;

  let visible = false;
  let lastY = window.scrollY;
  let lastT = performance.now();
  let rate = 1;
  let settle = 0;

  // Ease back to the resting speed once scrolling stops
  const relax = () => {
    rate += ((rate < 0 ? -1 : 1) - rate) * 0.08;
    anim.playbackRate = rate;
    if (Math.abs(Math.abs(rate) - 1) > 0.02) settle = requestAnimationFrame(relax);
    else settle = 0;
  };

  window.addEventListener("scroll", () => {
    if (!visible) return;
    const now = performance.now();
    const v = (window.scrollY - lastY) / Math.max(16, now - lastT); // px per ms
    lastY = window.scrollY;
    lastT = now;
    const dir = v < -0.05 ? -1 : v > 0.05 ? 1 : Math.sign(rate) || 1;
    rate = dir * Math.min(6, 1 + Math.abs(v) * 2.5);
    anim.playbackRate = rate;
    if (!settle) settle = requestAnimationFrame(relax);
  }, { passive: true });

  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (!visible) return anim.pause();
    // An endless animation can't start while it runs backwards (the page was scrolled up fast)
    if (rate < 0) anim.playbackRate = rate = 1;
    anim.play();
  }).observe(band);
}
