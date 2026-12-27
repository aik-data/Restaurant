/*
 * Printing one thing from the kitchen app with a tap. printTicket prints an order's ticket as the kitchen
 * printer would, as plain words. printPaper prints finished pages, such as a gift card or a catering job
 * for the kitchen (menus, cards and signs have their own screen, paper/PrintStudio.tsx): it's a separate
 * download, the first time.
 */
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cash } from "@/lib/format";

const PaperOut = lazy(() => import("./paper/PaperOut"));
/** pages: <Page>s, drawn with the print fonts; title: its name in the printer's list, or as a file */
export type Paper = { title: string; pages: ReactNode };
type Out = { ticket: string[] } | { paper: Paper; n: number } | null;

let show: ((out: Out) => void) | null = null, count = 0;
export const printTicket = (lines: string[]) => show?.({ ticket: lines });
export const printPaper = (paper: Paper) => show?.({ paper, n: ++count });

/** Where what's printed is drawn (once, in KitchenApp): at the end of the page itself, so all the rest can be left out */
export function PrintHost() {
  const [out, setOut] = useState<Out>(null);
  useEffect(() => { show = setOut; return () => { show = null; }; }, []);
  useEffect(() => {
    if (!out || !("ticket" in out)) return;
    const done = () => setOut(null);
    window.addEventListener("afterprint", done, { once: true });
    const id = window.setTimeout(() => window.print(), 50);
    return () => { window.clearTimeout(id); window.removeEventListener("afterprint", done); };
  }, [out]);
  if (!out) return null;
  return createPortal("ticket" in out ? <pre id="print-ticket" className="hidden">{out.ticket.join("\n")}</pre> : <Suspense fallback={null}><PaperOut key={out.n} paper={out.paper} onDone={() => setOut(null)} /></Suspense>, document.body);
}

export const priceText = (n: number) => cash(n).replace(/\.00$/, "");
