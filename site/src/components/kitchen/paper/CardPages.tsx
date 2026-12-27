/*
 * Cards and signs on paper: tonight's specials, a part of the menu or their own words, on a full page, in
 * cards to cut out, or in ones that fold and stand on the table. The words on each are as big as fit the
 * card, whatever is on it: nothing is ever cut off.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { cardSheet, dealCards, sheetOf, type Setup } from "@/lib/print-paper.js";
import { Code, Flourish, Frame, IN, Mark, Page } from "./parts";
import type { Fit } from "./MenuPages";

/** What's on one card. same: what every dish on it comes with, said once */
export type Face = { title: string; when: string; items: { key: string; name: string; desc: string; price: string; extra: string }[]; same: string; soup: string; message: string };

export default function CardPages({ setup: s, faces, shown, pagesRef, onFit }: { setup: Setup; faces: Face[]; shown: number; pagesRef: React.RefObject<HTMLDivElement | null>; onFit: (f: Fit) => void }) {
  const sheet = sheetOf(s), { cells, lines, w, h } = cardSheet(s), sheets = dealCards(faces, cells.length);
  const words = JSON.stringify([s, faces]);
  const [done, setDone] = useState("");

  // The biggest words that fit, tried on every card. All of them get the size of the fullest one, so a sheet of cards matches
  useLayoutEffect(() => {
    const boxes = [...(pagesRef.current?.querySelectorAll<HTMLElement>(".pf-fit") ?? [])];
    if (!boxes.length) return;
    const most = Math.min(w, h) * IN * 0.13;
    const bad = (size: number) => boxes.some((b) => { b.style.setProperty("--fit", size + "px"); const x = b.firstElementChild as HTMLElement; return x.offsetHeight > b.clientHeight || [x, ...x.querySelectorAll("p")].some((e) => e.scrollWidth > e.clientWidth + 1); }); // the title too, inside its band
    const biggest = () => { let lo = 4, hi = most; for (let i = 0; i < 11; i++) { const mid = (lo + hi) / 2; if (bad(mid)) hi = mid; else lo = mid; } return lo; };
    const whole = (on: boolean) => boxes.forEach((b) => b.classList.toggle("pf-whole", on));
    whole(false);
    const fits = !bad(4);
    let lo = biggest();
    // A sign's own lines each stay on one line, unless that makes the words much smaller
    if (faces.some((f) => f.message)) { whole(true); const one = bad(4) ? 0 : biggest(); if (one >= lo * 0.6) lo = one; else whole(false); }
    const size = Math.floor(lo * s.size / 10) / 10;
    boxes.forEach((b) => b.style.setProperty("--fit", size + "px"));
    // The smallest words that matter on it
    onFit({ size: size * (faces.some((f) => f.message) ? 0.72 : faces.some((f) => f.items.some((x) => x.desc)) ? 0.52 : faces.some((f) => f.same || f.items.some((x) => x.extra)) ? 0.46 : 1) * 0.75, fits });
    setDone(words);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words]);

  return (
    <div ref={pagesRef} className="pf-pages flex flex-wrap items-start gap-[24px]" data-ready={done === words || undefined}>
      {sheets.map((cards, i) => (
        <figure key={i} className="m-0">
          {sheets.length > 1 && <figcaption className="mb-1.5 text-[.94rem] font-semibold text-ink">Sheet {i + 1}</figcaption>}
          <Page w={sheet.w} h={sheet.h} shown={shown} setup={s} name={sheets.length > 1 ? `Sheet ${i + 1}` : "The page"}>
            {cards.flatMap((face, j) => cells[j].map((c) => <Card key={`${j}${c.turn}`} s={s} face={face} at={c} alone={cells.length === 1 && s.card === "full"} />))}
            {s.cut && lines.map((l, j) => (
              <div key={j} className={l.fold ? "pf-cutline pf-fold" : "pf-cutline"} style={l.x1 === l.x2
                ? { left: `${l.x1}in`, top: 0, height: "100%", borderLeftWidth: ".75px" }
                : l.fold ? { left: 0, top: `${l.y1}in`, width: "100%", borderTopWidth: ".5px" } : { left: 0, top: `${l.y1}in`, width: "100%", borderTopWidth: ".75px" }} />
            ))}
          </Page>
        </figure>
      ))}
    </div>
  );
}

function Card({ s, face: f, at, alone }: { s: Setup; face: Face; at: { x: number; y: number; w: number; h: number; turn: boolean }; alone: boolean }) {
  // Most printers can't reach the last quarter inch: the frame and the words stay well inside
  const inset = alone ? 0.4 : 0.26, pad = inset + (s.frame === "none" ? 0.06 : Math.min(at.w, at.h) * 0.035 + 0.05), band = s.look === "trattoria";
  const small = Math.min(16, Math.max(11, at.w * IN * 0.0255));
  const top = (
    <>
      {s.heading !== "none" && <Mark />}
      {f.title && <p className="pf-card-title" style={s.heading === "none" ? { marginTop: 0 } : undefined}>{f.title}</p>}
      {f.when && <p className="pf-when">{f.when}</p>}
    </>
  );
  return (
    <div className="pf-card" data-turn={at.turn ? "" : undefined} style={{ left: `${at.x}in`, top: `${at.y}in`, width: `${at.w}in`, height: `${at.h}in`, padding: `${pad}in` }}>
      <Frame kind={s.frame} inset={inset} />
      <div className="pf-fit">
        <div className="pf-fit-in">
          {band ? <div className="pf-band">{top}</div> : top}
          <Flourish />
          {f.items.length > 0 && (
            <ul>
              {f.items.map((x) => (
                <li key={x.key}>
                  <p className="pf-dish-name">{x.name}<span className="pf-gap"> </span>{x.price && <span className="pf-dish-price">{x.price}</span>}</p>
                  {x.desc && <p className="pf-dish-desc">{x.desc}</p>}
                  {x.extra && !f.same && <p className="pf-dish-extra">{x.extra}</p>}
                </li>
              ))}
            </ul>
          )}
          {f.message && <p className="pf-message">{f.message}</p>}
          {(f.same || f.soup) && <div className="pf-same">{f.same && <p>{f.same}</p>}{f.soup && <p style={f.same ? { marginTop: ".3em" } : undefined}>Soup of the day: <b>{f.soup}</b></p>}</div>}
        </div>
      </div>
      {(s.note || s.qr) && (
        <div className="pf-card-foot" style={{ fontSize: small + "px" }}>
          {s.note && <p className="pf-said">{s.note}</p>}
          {s.qr && <Code code={s.qr} size={Math.min(1.6, Math.max(0.8, Math.min(at.w, at.h) * 0.2))} />}
        </div>
      )}
    </div>
  );
}
