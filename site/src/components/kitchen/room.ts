/*
 * How much fits across the window. The words can be made bigger (Settings, This device), and bigger words need more
 * room, so the app's layouts go by both: with the largest text, a 1440 px window is laid out like one of 1110 px.
 * In a class that's room-lg: (or tight-lg: for less than that) where the website has lg:, and in the code useWide(1024).
 */
export type TextSize = "normal" | "large" | "largest";

/** How much bigger than normal the words are. The sizes themselves are in kitchen.astro */
const BIGGER: Record<TextSize, number> = { normal: 1, large: 19.5 / 17, largest: 22 / 17 };
const ROOMS = { sm: 640, md: 768, lg: 1024, xl: 1280 };
const CHANGED = "kitchen-text";
let text: TextSize = "normal";

/** True when the window holds what this many pixels hold at the normal text size */
export const fits = (px: number) => typeof window !== "undefined" && window.matchMedia(`(min-width: ${px * BIGGER[text]}px)`).matches;

/** Tells when what fits may have changed: the window's size, or the size of the words */
export function onRoom(on: () => void) {
  window.addEventListener("resize", on);
  window.addEventListener(CHANGED, on);
  return () => { window.removeEventListener("resize", on); window.removeEventListener(CHANGED, on); };
}

const measure = () => { document.documentElement.dataset.room = Object.entries(ROOMS).filter(([, px]) => fits(px)).map(([name]) => name).join(" "); };

/** Everything in the app is sized from the page's own size (kitchen.astro), so this makes all of it bigger */
export function applyText(size: TextSize) {
  if (typeof document === "undefined") return;
  text = size;
  document.documentElement.dataset.text = size;
  measure();
  window.dispatchEvent(new Event(CHANGED));
}
if (typeof window !== "undefined") window.addEventListener("resize", measure);
