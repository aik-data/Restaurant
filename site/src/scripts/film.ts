/*
 * Short films laid over their photo (markup in Film.astro). Each one is fetched
 * shortly before it scrolls into view and plays once, silently, when about half of
 * it shows. If it isn't there in time, the photo simply stays.
 */
export function initFilms() {
  const films = document.querySelectorAll<HTMLElement>("[data-film]");
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  if (!films.length || saveData || !("IntersectionObserver" in window)) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  films.forEach((box) => {
    let video: HTMLVideoElement | null = null;
    let seen = false;

    const load = async () => {
      try {
        // As a whole file: iPhones only stream video from servers that send it in parts
        const res = await fetch(box.dataset.film ?? "");
        if (!res.ok) return;
        const url = URL.createObjectURL(await res.blob());
        if (seen) return URL.revokeObjectURL(url);
        const v = document.createElement("video");
        v.muted = true;
        v.playsInline = true;
        v.preload = "auto";
        v.setAttribute("aria-hidden", "true"); // the photo's description covers it
        v.className = "absolute inset-0 size-full object-cover";
        v.addEventListener("loadeddata", () => {
          if (seen) return;
          box.append(v);
          video = v;
        }, { once: true });
        v.addEventListener("ended", () => { v.remove(); URL.revokeObjectURL(url); }, { once: true });
        v.src = url;
        v.load();
      } catch {
        /* the photo stays */
      }
    };

    const near = new IntersectionObserver((e) => {
      if (!e.some((x) => x.isIntersecting)) return;
      near.disconnect();
      void load();
    }, { rootMargin: "1200px 0px" });
    near.observe(box);

    const view = new IntersectionObserver((e) => {
      if (!e.some((x) => x.intersectionRatio >= 0.45)) return;
      view.disconnect();
      seen = true;
      // Low power mode can refuse to play: back to the photo
      video?.play().catch(() => video?.remove());
    }, { threshold: 0.45 });
    view.observe(box);
  });
}
