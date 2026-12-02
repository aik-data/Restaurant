/*
 * Magnetic buttons: the button nearest the pointer leans toward it, then
 * eases back when the pointer leaves. Markup comes from Magnet.astro
 * (<div data-magnet="40"><div class="magnet-inner">button</div></div>).
 * Computers with a mouse only; skipped entirely with "reduce motion".
 */
export function initMagnets() {
  const fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const magnets = Array.from(document.querySelectorAll<HTMLElement>("[data-magnet]"));
  if (!fine || reduce || !magnets.length) return;

  const items = magnets.map((el) => ({
    el,
    inner: el.firstElementChild as HTMLElement,
    padding: Number(el.dataset.magnet) || 40,
    strength: Number(el.dataset.magnetStrength) || 4,
    max: Number(el.dataset.magnetMax) || 12,
    moved: false,
  }));

  let pointer: { x: number; y: number } | null = null;
  let raf = 0;

  const frame = () => {
    raf = 0;
    // Only the nearest button within reach moves
    let best: (typeof items)[number] | null = null;
    let bestGap = Infinity;
    let offset = { x: 0, y: 0 };
    if (pointer) {
      for (const it of items) {
        const r = it.el.getBoundingClientRect();
        if (!r.width) continue;
        const dx = pointer.x - (r.left + r.width / 2);
        const dy = pointer.y - (r.top + r.height / 2);
        const gap = Math.hypot(Math.max(0, Math.abs(dx) - r.width / 2), Math.max(0, Math.abs(dy) - r.height / 2));
        if (gap <= it.padding && gap < bestGap) {
          bestGap = gap;
          best = it;
          // Full pull up close, fading out over the outer half of the reach
          const t = Math.min(1, Math.max(0, (gap - it.padding / 2) / (it.padding / 2)));
          const pull = 1 - t * t * (3 - 2 * t);
          let x = (dx / it.strength) * pull;
          let y = (dy / it.strength) * pull;
          const len = Math.hypot(x, y);
          if (len > it.max) { x *= it.max / len; y *= it.max / len; }
          offset = { x, y };
        }
      }
    }
    for (const it of items) {
      if (it === best) {
        it.inner.style.transform = `translate3d(${offset.x.toFixed(1)}px, ${offset.y.toFixed(1)}px, 0)`;
        it.moved = true;
      } else if (it.moved) {
        it.inner.style.transform = "";
        it.moved = false;
      }
    }
  };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(frame); };

  window.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    pointer = { x: e.clientX, y: e.clientY };
    schedule();
  }, { passive: true });
  window.addEventListener("scroll", schedule, { passive: true });
  const leave = () => { pointer = null; schedule(); };
  document.documentElement.addEventListener("pointerleave", leave);
  window.addEventListener("blur", leave);
}
