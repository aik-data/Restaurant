/*
 * A menu on paper: the sections in columns, on one page, front and back, two sheets, or a sheet folded in
 * half. Each section stays whole in its column (a very long one is cut in two). Which column each goes in,
 * how many columns, and the size of the words are worked out so the words are as big as they can be with
 * the least empty paper (lib/print-plan.js); the room left in a column is then shared out between its
 * dishes, so the columns end at the foot of the page. A column that would still end short gets a note
 * about catering.
 */
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { D, type MenuItem } from "@/lib/data";
import { priceText } from "@/lib/menu-live.js";
import { menuSides, sheetOf, type Setup } from "@/lib/print-paper.js";
import { MAX_SPREAD, PAGE_SPREAD, planColumns, splitBlocks } from "@/lib/print-plan.js";
import { cn } from "@/lib/utils";
import { Code, Frame, Gf, IN, Leaf, Mark, noPrices, Ornament, Page, priceOf, Star } from "./parts";

/** A section as it prints: the drinks list wines and beer with glass and bottle prices lined up. more: the second part of a long one */
export type Block = { id: string; title: string; sub: string; items: MenuItem[]; drinks?: boolean; more?: boolean };
/** size: the descriptions' size in points; fits: false when it doesn't all go on, even in tiny words */
export type Fit = { size: number; fits: boolean };
type Panel = { role: string; x: number; w: number; h: number };
type Layout = { k: number; blocks: Block[]; cols: string[][]; fs: number[]; sp: number[]; done: boolean; over?: boolean };

const NOTE = "catering"; // the catering note's place in a plan
const TRY = [5, 6, 7, 8, 9, 10, 11.5, 13, 15, 17.5, 20.5, 24]; // the sizes measured; the ones between are worked out from them
const LEAST = 4;
const EDGE: Record<string, number> = { narrow: 0.4, normal: 0.55, wide: 0.8 };
const andList = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export default function MenuPages({ setup: s, blocks, gfPrice, shown, pagesRef, onFit }: {
  setup: Setup; blocks: Block[]; gfPrice: number | null; shown: number; pagesRef: React.RefObject<HTMLDivElement | null>; onFit: (f: Fit) => void;
}) {
  const sheet = sheetOf(s), { sides, flow, names } = menuSides(s), panel = flow[0] as Panel;
  const pad = EDGE[s.edge] + (s.frame === "none" ? 0 : 0.18), room = panel.w - 2 * pad, gap = Math.min(0.5, Math.max(0.26, room * 0.05));
  const widthOf = (k: number) => (room - (k - 1) * gap) / k;
  const most = s.kind === "menu" ? 20 : 24;

  // How many columns there could be, each with its sections (cut where they have to be)
  const tries = useMemo(() => {
    const could = s.columns ? [s.columns] : [1, 2, 3, 4].filter((k) => k === 1 || widthOf(k) >= 2.1);
    const size = (it: MenuItem) => 1.7 + (s.desc ? Math.ceil((it.desc || "").length / 46) * 1.1 : 0);
    return could.map((k) => ({ k, blocks: splitBlocks(blocks, k * flow.length, size) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks, s.columns, s.desc, s.paper, s.wide, s.fold, s.pages, s.edge, s.frame]);

  const [layout, setLayout] = useState<Layout | null>(null);
  const measure = useRef<HTMLDivElement>(null);
  const plan = JSON.stringify([tries, s, gfPrice]);

  // 1. How tall every section is at each size, and how much room each page has: pick the columns
  useLayoutEffect(() => {
    if (!measure.current || !pagesRef.current) return;
    const avail = panelsOf(pagesRef.current).map((p) => p.querySelector<HTMLElement>(".pf-cols")!.clientHeight);
    let best: (Layout & { value: number }) | null = null;
    for (const t of tries) {
      const box = measure.current.querySelector<HTMLElement>(`[data-columns="${t.k}"]`)!, els = [...box.querySelectorAll<HTMLElement>("[data-block]")];
      const seen = TRY.map((fs) => { box.style.fontSize = fs + "px"; return Object.fromEntries(els.map((el) => [el.dataset.block!, el.offsetHeight])); });
      // The biggest size at which every word of a section fits its column
      const limit = Object.fromEntries(els.map((el) => [el.dataset.block!, TRY[TRY.length - 1] * across(el)]));
      const samples: { fs: number; avail: number[]; h: Record<string, number> }[] = [];
      for (let fs = TRY[0]; fs <= most; fs += 0.25) {
        const i = Math.max(0, TRY.findIndex((x) => x >= fs) - 1), part = Math.min(1, (fs - TRY[i]) / (TRY[i + 1] - TRY[i]));
        samples.push({ fs, avail, h: Object.fromEntries(Object.keys(seen[0]).map((id) => [id, fs > limit[id] ? 1e6 : seen[i][id] + part * (seen[i + 1][id] - seen[i][id])])) });
      }
      const p = planColumns({ blocks: t.blocks.map((b) => ({ id: b.id, items: b.items.length })), pages: flow.length, per: t.k, samples, last: t.blocks.at(-1)?.drinks ? t.blocks.at(-1)!.id : null, extra: s.catering ? NOTE : null });
      const fs = p.at.map((i) => samples[i].fs), least = Math.min(...fs);
      // Long lines are hard to follow: a size gained by them doesn't count for much
      const value = p.value - Math.max(0, (widthOf(t.k) * IN) / least - 40) * 0.2;
      if (!best || value > best.value) best = { k: t.k, ...joined(t.blocks, p.cols), fs, sp: p.cols.map(() => 1), done: false, value };
    }
    setLayout(best);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan]);

  // 2. With the sections in place: the biggest words that really fit, then each column's dishes spread to fill it
  useLayoutEffect(() => {
    if (!layout || layout.done || !pagesRef.current) return;
    const panels = panelsOf(pagesRef.current).map((p) => { const box = p.querySelector<HTMLElement>(".pf-cols")!; return { box, cols: [...box.querySelectorAll<HTMLElement>(".pf-col")] }; });
    const over = (c: HTMLElement) => c.scrollHeight > c.clientHeight || across(c) < 1;
    for (const p of panels) for (const c of p.cols) c.style.setProperty("--sp", "1");
    let fits = true;
    const found = panels.map((p) => {
      let lo = LEAST, hi = most;
      p.box.style.fontSize = lo + "px";
      if (p.cols.some(over)) fits = false;
      for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; p.box.style.fontSize = mid + "px"; if (p.cols.some(over)) hi = mid; else lo = mid; }
      return lo;
    });
    const filled = found.filter((_, i) => layout.cols.slice(i * layout.k, (i + 1) * layout.k).some((c) => c.length));
    const least = Math.min(...(filled.length ? filled : found));
    // Every page close to the smallest one's size, then as much smaller as they asked for
    const fs = found.map((x) => Math.floor(((Math.min(x, least * PAGE_SPREAD) * s.size * 0.996) / 100) * 20) / 20); // a hair smaller: widths are measured in whole pixels
    panels.forEach((p, i) => (p.box.style.fontSize = fs[i] + "px"));
    const sp = panels.flatMap((p) => p.cols.map((c) => {
      let lo = 1, hi = MAX_SPREAD;
      for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; c.style.setProperty("--sp", String(mid)); if (over(c)) hi = mid; else lo = mid; }
      const v = Math.floor(lo * 100) / 100;
      c.style.setProperty("--sp", String(v));
      return v;
    }));
    setLayout({ ...layout, fs, sp, done: true, over: !fits });
    onFit({ size: Math.min(...fs) * 1.08 * 0.75, fits });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  const k = layout?.k ?? tries[0].k, byId = new Map((layout?.blocks ?? []).map((b) => [b.id, b]));
  const marks = s.marks ? { veg: blocks.some((b) => b.items.some((it) => it.veg)), gf: blocks.some((b) => b.items.some((it) => it.gf)), fav: blocks.some((b) => b.items.some((it) => it.favorite)) } : { veg: false, gf: false, fav: false };
  const backs = layout && !s.fold && s.pages === 2 ? layout.cols.slice(k).flat().map((id) => byId.get(id)).filter((b): b is Block => !!b && !b.more).flatMap((b) => b.title.toLowerCase().split(" & ")) : [];
  const inner = (p: Panel, i: number) => {
    const cols = layout?.cols.slice(i * k, (i + 1) * k) ?? [];
    return (
      <>
        <Head s={s} role={p.role} width={p.w} />
        <div className="pf-cols" data-over={layout?.over || undefined} style={{ gridTemplateColumns: `repeat(${k}, minmax(0, 1fr))`, columnGap: `${gap}in`, fontSize: layout ? layout.fs[i] + "px" : undefined }}>
          {Array.from({ length: k }, (_, j) => (
            <div key={j} className="pf-col" style={{ "--sp": layout?.sp[i * k + j] ?? 1 } as CSSProperties}>
              {(cols[j] ?? []).map((id) => (id === NOTE ? <CateringNote key={id} /> : byId.has(id) ? <Section key={id} b={byId.get(id)!} s={s} /> : null))}
            </div>
          ))}
        </div>
        <Foot s={s} role={p.role} width={p.w} marks={marks} gfPrice={gfPrice} specials={blocks.some((b) => b.id === "specials")} drinksOnly={blocks.every((b) => b.drinks)}
          turn={s.pages === 2 && !s.fold && p.role === "first" ? (backs.length ? andList(backs).replace(/^./, (c) => c.toUpperCase()) + " on the back" : "\u00a0") : ""} />
      </>
    );
  };

  return (
    <>
      <div ref={pagesRef} className="pf-pages flex flex-wrap items-start gap-[24px]" data-ready={layout?.done || undefined}>
        {sides.map((panels, i) => (
          <figure key={i} className="m-0">
            {names[i] && <figcaption className="mb-1.5 text-[.94rem] font-semibold text-ink">{names[i]}</figcaption>}
            <Page w={sheet.w} h={sheet.h} shown={shown} setup={s} name={names[i] || "The menu"}>
              {!s.fold && <Frame kind={s.frame} inset={0.3} />}
              {(panels as Panel[]).map((p) => {
                const at = flow.indexOf(p);
                return (
                  <div key={p.x} className={cn("pf-panel", p.role === "cover" && "pf-cover")} data-flow={at < 0 ? undefined : at}
                    style={{ left: `${p.x}in`, width: `${p.w}in`, height: `${p.h}in`, padding: `${pad}in ${pad}in ${pad * 0.88}in`, fontSize: p.role === "cover" ? headSize(p.w) + "px" : undefined }}>
                    {s.fold && <Frame kind={s.frame} inset={0.3} />}
                    {p.role === "cover" ? <Cover s={s} /> : inner(p, at)}
                  </div>
                );
              })}
            </Page>
          </figure>
        ))}
      </div>
      {/* Every section once, a column wide, to measure how tall each is at each size */}
      <div ref={measure} className="pf-measure" aria-hidden="true">
        {tries.map((t) => (
          <div key={t.k} data-columns={t.k} className={cn("pf-page", `pf-${s.look}`)} style={{ width: `${widthOf(t.k)}in` }}>
            {t.blocks.map((b) => <div key={b.id} data-block={b.id}><Section b={b} s={s} /></div>)}
            <div data-block={NOTE}><CateringNote /></div>
          </div>
        ))}
      </div>
    </>
  );
}

/** Two parts of a long section that ended up one under the other are one section again */
function joined(blocks: Block[], cols: string[][]): { blocks: Block[]; cols: string[][] } {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const out = cols.map((c) => c.filter((id, i) => {
    const above = i > 0 ? c.slice(0, i).reverse().find((x) => byId.has(x)) : undefined;
    if (!above || !id.includes("~") || c[i - 1] === NOTE) return true;
    // The part above may itself have gone into the one above it
    let to = above;
    while (!byId.get(to)!.items.length) to = c[c.indexOf(to) - 1];
    if (to.split("~")[0] !== id.split("~")[0]) return true;
    byId.set(to, { ...byId.get(to)!, items: [...byId.get(to)!.items, ...byId.get(id)!.items] });
    byId.set(id, { ...byId.get(id)!, items: [] });
    return false;
  }));
  return { blocks: [...byId.values()].filter((b) => b.items.length), cols: out };
}

/** How much of what's in it fits across: under 1 when a word sticks out (of it, or of the note's box) */
const across = (el: HTMLElement) => Math.min(...[el, ...el.querySelectorAll(".pf-box-text")].map((e) => (e.scrollWidth > e.clientWidth ? e.clientWidth / e.scrollWidth : Infinity)));

/** The panels with a menu on them, in the order they're read */
const panelsOf = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>("[data-flow]")].sort((a, b) => Number(a.dataset.flow) - Number(b.dataset.flow));
/** The heading and the small print keep a size of their own, by the width of the page */
const headSize = (w: number) => Math.min(17, Math.max(9.4, w * IN * 0.0135));
const footSize = (w: number) => Math.min(13.6, Math.max(9.6, w * IN * 0.0126));

function Head({ s, role, width }: { s: Setup; role: string; width: number }) {
  const top = role === "first" || role === "only", big = top && s.heading === "big";
  // Folded, the cover has the name; without a heading, only what they called it
  if (s.fold || (s.heading === "none" && !(top && s.title))) return null;
  return (
    <div className={cn("pf-head", !big && "pf-small")} style={{ fontSize: headSize(width) + "px" }}>
      {s.heading !== "none" && (
        <>
          {big && s.line && <p className="pf-caps pf-line">{s.line.toUpperCase()}</p>}
          <Mark />
          {big && <p className="pf-caps pf-sub">ITALIAN RESTAURANT</p>}
          <Ornament />
        </>
      )}
      {top && s.title && <p className="pf-caps pf-title" style={{ letterSpacing: ".16em" }}>{s.title.toUpperCase()}</p>}
    </div>
  );
}

function Cover({ s }: { s: Setup }) {
  return (
    <>
      {s.line && <p className="pf-caps" style={{ fontSize: ".95em", color: "var(--gold)", marginBottom: "1em" }}>{s.line.toUpperCase()}</p>}
      <Mark />
      <p className="pf-caps" style={{ marginTop: ".7em" }}>ITALIAN RESTAURANT</p>
      <Ornament />
      <p className="pf-title">{s.title || (s.kind === "drinks" ? "Wine & Drinks" : "Menu")}</p>
      {s.info && <p className="pf-where">{D.info.address}, {D.info.city.replace(/ \d{5}$/, "")}<br />{D.info.phone}</p>}
    </>
  );
}

function Foot({ s, role, width, marks: { veg, gf, fav }, gfPrice, turn, specials, drinksOnly }: { s: Setup; role: string; width: number; marks: { veg: boolean; gf: boolean; fav: boolean }; gfPrice: number | null; turn: string; specials: boolean; drinksOnly: boolean }) {
  const end = role === "last" || role === "only", info = D.info;
  // The first sentence is about what the dishes come with: not for a drinks list
  const terms = (drinksOnly ? D.menuNote.replace(/^[^.]*\.\s*/, "") : D.menuNote) + (specials || drinksOnly ? "" : " Ask your server about tonight's specials.");
  const said = end && s.note, small = end && (s.terms || s.info), code = end && s.qr;
  if (!veg && !gf && !fav && !turn && !said && !small && !code) return null;
  return (
    <div className="pf-foot" style={{ fontSize: footSize(width) + "px" }}>
      <Ornament />
      {(veg || gf || fav) && (
        <p className="pf-legend">
          {veg && <span><Leaf /> Vegetarian</span>}
          {gf && <span><Gf /> Can be made gluten-free{gfPrice && s.prices ? ` (+${priceText(gfPrice)})` : ""}</span>}
          {fav && <span><Star /> House favorite</span>}
        </p>
      )}
      {turn && <p className="pf-turn">{turn}</p>}
      {(said || small || code) && (
        <div className="pf-foot-in">
          {(said || small) && (
            <div>
              {said && <p className="pf-said">{s.note}</p>}
              {s.terms && <p className="pf-terms">{terms}</p>}
              {s.info && <p className="pf-info">{[info.address, info.city.replace(/ \d{5}$/, ""), info.phone].join("\u00a0· ")}<br />{info.hours.map((h) => `${h.days} ${h.time}`).join("\u00a0· ")}</p>}
            </div>
          )}
          {code && <Code code={s.qr} size={0.85} />}
        </div>
      )}
    </div>
  );
}

/** For a column that would otherwise end short */
const CateringNote = () => (
  <div className="pf-sec pf-box">
    <p className="pf-caps pf-box-title">CATERING & PRIVATE PARTIES</p>
    <p className="pf-box-text">From office lunches to weddings and family celebrations, we'll bring the food to you. Ask your server, or call us:</p>
    <p className="pf-box-text pf-box-phone">{D.info.phone}</p>
  </div>
);

function Name({ it, s }: { it: MenuItem; s: Setup }) {
  return <span className="pf-name">{it.name}{s.marks && (it.veg || it.gf || it.favorite) && <> <span className="pf-marks">{it.veg && <Leaf />}{it.gf && <Gf />}{it.favorite && <Star />}</span></>}</span>;
}

/** The section's note: what it comes with on one line, the add-ons on their own */
function Sub({ text, s }: { text: string; s: Setup }) {
  const parts = (s.prices ? text : noPrices(text)).split(/\s·\s/).filter(Boolean), adds = parts.filter((p) => /^Add /.test(p)), rest = parts.filter((p) => !/^Add /.test(p));
  if (!parts.length) return null;
  return <div className="pf-secsub">{rest.length > 0 && <p>{rest.join("\u00a0· ")}</p>}{adds.map((a) => <p key={a} className="pf-adds">{a}</p>)}</div>;
}

function Section({ b, s }: { b: Block; s: Setup }) {
  // Wine and beer first, with glass and bottle prices lined up; then everything else
  const wine = b.drinks ? b.items.filter((it) => it.alcohol || it.prices?.length) : [], rest = b.items.filter((it) => !wine.includes(it));
  const one = (it: MenuItem, label: string) => { const p = it.prices?.find((x) => x.label === label); return p ? priceText(p.price) : ""; };
  // Two columns only when a wine here has both prices. Otherwise every price lines up at the edge, and one by the glass says so
  const two = s.prices && wine.some((it) => one(it, "Glass") && one(it, "Bottle")), bottles = s.prices && wine.some((it) => one(it, "Bottle"));
  const single = (it: MenuItem) => (one(it, "Bottle") ? <>{one(it, "Bottle")}</> : one(it, "Glass") ? <><span className="pf-by">Glass</span> {one(it, "Glass")}</> : typeof it.price === "number" ? <>{priceText(it.price)}</> : null);
  return (
    <div className="pf-sec">
      <h2 className={cn(b.more && "pf-more")}>{b.more ? `${b.title}, continued` : b.title}<i /></h2>
      {!b.more && b.sub && <Sub text={b.sub} s={s} />}
      {wine.length > 0 && (
        <div className="pf-wine">
          {two ? <><span /><span className="pf-by">Glass</span><span className="pf-by">Bottle</span></> : bottles && <><span /><span className="pf-by" style={{ gridColumn: "2 / -1" }}>Bottle</span></>}
          {wine.map((it) => (
            <div key={it.id ?? it.name} className="contents">
              <div style={s.prices ? undefined : { gridColumn: "1 / -1" }}><p><Name it={it} s={s} /></p>{s.desc && it.desc && <p className="pf-grape">{it.desc}</p>}</div>
              {s.prices && (two && it.prices?.length ? <><div className="pf-cell pf-price">{one(it, "Glass")}</div><div className="pf-cell pf-price">{one(it, "Bottle")}</div></>
                : <div className="pf-cell pf-price" style={{ gridColumn: "2 / -1" }}>{single(it)}</div>)}
            </div>
          ))}
        </div>
      )}
      {rest.map((it) => {
        const price = s.prices ? priceOf(it) : "", desc = s.prices ? it.desc : noPrices(it.desc || "");
        return (
          <div key={it.id ?? it.name} className="pf-dish">
            <p className="pf-row"><Name it={it} s={s} />{price && <><span className="pf-dots" /><span className="pf-price">{price}</span></>}</p>
            {s.desc && desc && <p className="pf-desc">{desc}</p>}
          </div>
        );
      })}
    </div>
  );
}
