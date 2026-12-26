/*
 * One tap to paper: draws the pages out of sight, fits them, and prints. On an iPhone or iPad it shows
 * them first with a Print button, since the list with Print in it only opens right on a tap.
 */
import { useEffect, useRef, useState } from "react";
import { IconLoader2, IconPrinter } from "@tabler/icons-react";
import type { Paper } from "../print";
import { Btn, Dialog } from "../ui";
import "./paper.css";
import { useFonts } from "./fonts";
import { isTouchApple, printPages } from "./output";
import { Shown } from "./parts";
import { pagesToPdf } from "./to-pdf";

export default function PaperOut({ paper, onDone }: { paper: Paper; onDone: () => void }) {
  const { fonts, failed, retry } = useFonts();
  const [apple] = useState(isTouchApple);
  const box = useRef<HTMLDivElement>(null), went = useRef(false);
  const [err, setErr] = useState(false);

  const go = async () => {
    const els = [...(box.current?.querySelectorAll<HTMLElement>(".pf-page") ?? [])];
    if (!els.length || !fonts) return;
    setErr(false);
    try { await printPages(els, () => pagesToPdf(els, fonts, { title: paper.title }), paper.title); onDone(); } catch (e) { console.error(e); setErr(true); }
  };
  useEffect(() => {
    if (!fonts || !box.current) return;
    // Anything too tall for its page is made a little smaller, words and spaces together
    for (const el of box.current.querySelectorAll<HTMLElement>("[data-fit]")) for (let size = 100; size > 45 && el.scrollHeight > el.clientHeight + 1; size -= 2.5) el.style.fontSize = size / 100 + "em";
    if (!apple && !went.current) { went.current = true; go(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fonts]);

  if (!apple && !failed && !err) return <div className="pf-measure" aria-hidden="true"><div ref={box} style={{ width: "20in" }}>{fonts && paper.pages}</div></div>;
  return (
    <Dialog title="Ready to print" onClose={onDone}>
      {failed || err ? (
        <><p role="alert" className="m-0 mb-4 text-[1rem] text-tomato-ink">That didn't print. Check the connection and try again.</p><Btn onClick={failed ? retry : go}>Try again</Btn></>
      ) : (
        <>
          <div className="mb-4 max-h-[52vh] overflow-auto rounded-xl bg-paper-2 p-4">
            <div ref={box} className="grid justify-center gap-5"><Shown.Provider value={0.34}>{fonts && paper.pages}</Shown.Provider></div>
          </div>
          {fonts ? <Btn className="min-h-14 w-full text-[1.1rem]" onClick={go}><IconPrinter size={23} stroke={1.8} aria-hidden="true" /> Print</Btn> : <p className="m-0 flex items-center gap-2 text-[1rem] text-ink-soft"><IconLoader2 className="animate-spin" size={20} aria-hidden="true" /> Getting it ready…</p>}
          <p className="m-0 mt-3 text-[.96rem] leading-snug text-ink-soft">Tap <strong className="font-semibold text-ink">Print</strong>, then Print again in the list that opens. Paper: 8½ × 11.</p>
        </>
      )}
    </Dialog>
  );
}
