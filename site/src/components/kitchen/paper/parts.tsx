/* The small pieces printed pages share: the name, ornaments, marks, a code to scan, and the page itself */
import { createContext, useContext, type CSSProperties, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/utils";
import { CODES, codeAddress, type Setup } from "@/lib/print-paper.js";
import { priceText } from "@/lib/menu-live.js";
import { qrPath } from "@/lib/qr.js";
import type { MenuItem } from "@/lib/data";

export const IN = 96; // pixels in an inch

/** How big pages are on the screen, next to their real size, where a page doesn't say */
export const Shown = createContext(1);

/** One side of a sheet, w by h inches. shown: how big it is on the screen */
export function Page({ w, h, shown: own, setup, name, children, ref }: { w: number; h: number; shown?: number; setup?: Pick<Setup, "look" | "ink">; name?: string; children: ReactNode; ref?: Ref<HTMLDivElement> }) {
  const usual = useContext(Shown), shown = own ?? usual;
  return (
    <div className="pf-shown" style={{ width: w * IN * shown, height: h * IN * shown }}>
      <div ref={ref} role="group" aria-label={name || "The page"} className={cn("pf-page", setup && `pf-${setup.look}`, setup?.ink === "black" && "pf-black")} style={{ width: `${w}in`, height: `${h}in`, transform: shown === 1 ? undefined : `scale(${shown})` }}>{children}</div>
    </div>
  );
}

/** A line around the page, a panel or a card: inset inches in from its edge */
export function Frame({ kind, inset, style }: { kind: string; inset: number; style?: CSSProperties }) {
  if (kind === "none") return null;
  return <div className="pf-frame" style={{ inset: `${inset}in`, ...style }}>{kind === "double" && <span />}</div>;
}

export const Mark = ({ children = "Perfetto" }: { children?: string }) => <p className="pf-mark">{children}</p>;
export const Ornament = () => <div className="pf-ornament"><span /><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 0L12 6L6 12L0 6Z" fill="currentColor" /></svg><span /></div>;
export const Flourish = () => (
  <svg viewBox="0 0 240 16" className="pf-flourish" aria-hidden="true">
    <path d="M3 9c28-3 58 1 88-1 9-.7 14-5 21-5 6 0 9 4 9 6.500 0 2.500-2 4-4 4s-3.600-1.500-3.600-3.300c0-3 4-6.200 9.600-6.200 7 0 12 4 21 4.600 30 1.800 60-1.600 93 .8" fill="none" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);

export const Leaf = () => <svg viewBox="0 0 24 24" className="pf-leaf" role="img" aria-label="vegetarian"><path d="M4 20C5 13 9 9.500 14 8M9 19C17 19.500 21 14 21 3C9 3 4 8 6 16" fill="none" stroke="currentColor" strokeWidth="2.2" /></svg>;
export const Star = () => <svg viewBox="0 0 24 24" className="pf-star" role="img" aria-label="house favorite"><path d="M12 1.500L15.200 8.600L23 9.400L17.200 14.600L18.800 22.200L12 18.300L5.200 22.200L6.800 14.600L1 9.400L8.800 8.600Z" fill="currentColor" /></svg>;
export const Gf = () => <span className="pf-gf" role="img" aria-label="can be made gluten-free">GF</span>;

/** A code to scan, size inches square, with what it's for beside or under it */
export function Code({ code, size }: { code: string; size: number }) {
  const c = CODES.find((x) => x.value === code);
  if (!code || !c) return null;
  const q = qrPath(codeAddress(code));
  return <div className="pf-code"><svg viewBox={`0 0 ${q.size} ${q.size}`} style={{ width: `${size}in`, height: `${size}in`, color: "#000" }} role="img" aria-label={`Code to scan: ${codeAddress(code)}`}><path d={q.d} fill="currentColor" /></svg><p>{c.says}</p></div>;
}

/** A dish's price in words: "$26", "Glass $9 · Bottle $34", or nothing */
export const priceOf = (it: MenuItem) => (it.prices?.length ? it.prices.map((p) => `${p.label} ${priceText(p.price)}`).join(" · ") : typeof it.price === "number" ? priceText(it.price) : "");
/** "Add chicken $7 or shrimp $8" without the prices, for a menu printed without them */
export const noPrices = (s: string) => s.replace(/ \+?\$\d+(?:\.\d\d)?/g, "");
