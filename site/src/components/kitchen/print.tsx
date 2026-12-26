/*
 * Printing from the kitchen app: only what's printed goes on paper (the print styles in kitchen.astro).
 * printTicket prints an order's ticket as the kitchen printer would; printSheet prints a page, such as a
 * catering job for the kitchen, a gift card or tonight's specials for the tables.
 */
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cash } from "@/lib/format";
import { timeLabel, toMinutes } from "@/lib/pickup.js";
import type { Request } from "./api";
import { longDate } from "./ui";

let show: ((node: ReactNode) => void) | null = null;
/** Laid out out of sight first (as wide as the narrower paper, A4), so words that grow to fill the page can be sized */
export const printSheet = (node: ReactNode) => show?.(<div id="print-sheet" aria-hidden="true" className="pointer-events-none invisible absolute top-0 left-0 h-0 w-[182mm] overflow-hidden">{node}</div>);
export const printTicket = (lines: string[]) => show?.(<pre id="print-ticket" className="hidden">{lines.join("\n")}</pre>);

/** Where what's printed is drawn (once, in KitchenApp): at the end of the page itself, so all the rest can be left out */
export function PrintHost() {
  const [node, setNode] = useState<ReactNode>(null);
  useEffect(() => { show = setNode; return () => { show = null; }; }, []);
  useEffect(() => {
    if (!node) return;
    const done = () => setNode(null);
    window.addEventListener("afterprint", done, { once: true });
    const id = window.setTimeout(() => window.print(), 50);
    return () => { window.clearTimeout(id); window.removeEventListener("afterprint", done); };
  }, [node]);
  return node && createPortal(node, document.body);
}

const brand = "font-display text-[1.5rem] leading-none italic";

/** A catering job or private event on one page for the kitchen wall: when, how many, what to make. No prices. */
export function JobSheet({ r }: { r: Request }) {
  const said = (r.details.rows ?? []).filter(([k]) => !["Event", "Date", "Preferred date", "Guests", "Budget"].includes(k));
  const lines = r.details.lines ?? [];
  return (
    <div className="p-2 text-black">
      <div className="flex items-end justify-between border-b-2 border-black pb-2"><p className={`${brand} m-0`}>Perfetto</p><p className="m-0 text-[1rem] font-semibold">{r.kind === "event" ? "Private event" : "Catering"}</p></div>
      <p className="m-0 mt-5 text-[2.4rem] leading-tight font-semibold">{longDate(r.event_date)}{r.details.time ? `, ${timeLabel(toMinutes(r.details.time))}` : ""}</p>
      <p className="m-0 mt-1 text-[1.5rem]">{r.guests} guests · {r.title}</p>
      <p className="m-0 mt-1 text-[1.2rem]">For {r.name}{r.phone && `, ${r.phone}`}</p>
      {r.status === "new" && <p className="m-0 mt-3 inline-block border-2 border-black px-2.5 py-1 text-[1.05rem] font-semibold">Not confirmed yet</p>}
      {lines.length > 0 && (
        <>
          <h2 className="m-0 mt-6 font-sans text-[1.25rem] font-semibold">What to make</h2>
          <ul className="m-0 mt-2 list-none p-0 text-[1.2rem]">{lines.map((l, i) => l.sub ? <li key={i} className="pl-10 text-[1.05rem]">{l.label}</li> : <li key={i} className="flex gap-3.5 border-t border-black/25 py-2"><span className="mt-0.5 size-6 shrink-0 border-2 border-black" />{l.label}</li>)}</ul>
        </>
      )}
      {(said.length > 0 || r.details.chafers) && (
        <dl className="m-0 mt-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-[1.2rem]">
          {said.map(([k, v]) => <div key={k} className="contents"><dt className="font-semibold">{k}</dt><dd className="m-0">{v}</dd></div>)}
          {r.details.chafers && <div className="contents"><dt className="font-semibold">Chafing dishes</dt><dd className="m-0">Yes</dd></div>}
        </dl>
      )}
      {r.notes && <><h2 className="m-0 mt-6 font-sans text-[1.25rem] font-semibold">Notes</h2><p className="m-0 mt-1 text-[1.2rem] whitespace-pre-wrap">{r.notes}</p></>}
    </div>
  );
}

export const priceText = (n: number) => cash(n).replace(/\.00$/, "");
