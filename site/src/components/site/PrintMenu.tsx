/*
 * The printed menu for the dining room (print-menu.astro, opened from the
 * kitchen app's Menu tab): the menu exactly as the menu page shows it right
 * now (the owners' names, descriptions, sections and Clover's prices; dishes
 * kept off the menu page or out of stock are left off; dishes sold out
 * tonight stay on), on 11 × 17 inch paper, front and back.
 *
 * Each section stays whole in one column. Which column it goes in, and the
 * type size on each side, are picked so the type is as big as it can be with
 * the least empty paper (lib/print-plan.js); any room left in a column is
 * shared out between its dishes, so the columns reach the foot of the page.
 * When one column would still be short, a note about catering goes at its foot.
 *
 * With ?limited (the Menu tab's Print limited menu): only the dishes on the
 * limited menu, on either page, on one side, titled Limited Menu so nobody
 * takes it for the whole menu.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { IconLeaf, IconPrinter } from "@tabler/icons-react";
import { D, type MenuItem, type MenuSection } from "@/lib/data";
import { loadLive } from "@/lib/live";
import { limitedPage, menuPage, priceText, withMenu } from "@/lib/menu-live.js";
import { MAX_SPREAD, PAGE_SPREAD, planColumns } from "@/lib/print-plan.js";

const PAGE_W = 1056; // 11in at 96 px to the inch
const PAGE_H = 1632; // 17in
const PAGE_GAP = 40; // between the two sides in the preview
const NOTE = "catering"; // the catering note's place in a plan
const sizes = (top: number) => Array.from({ length: Math.round((top - 9) / 0.25) + 1 }, (_, i) => 9 + i * 0.25);

/** A section as it prints: the drinks list wines and beer in a table */
type Block = { id: string; title: string; sub: string; items: MenuItem[]; drinks: boolean; more?: boolean };
type Menu = { blocks: Block[]; live: boolean; count: number; noPrice: string[]; gfPrice: number | null };
/** Where each section goes (front's left column first), each side's type size and each column's spacing */
type Layout = { cols: string[][]; fs: number[]; sp: number[]; done: boolean };
type Side = "front" | "back" | "one";

/** A dish's price as the page prints it: "$26", "Glass $9 · Bottle $34", or nothing */
const priceOf = (it: MenuItem) => (it.prices?.length ? it.prices.map((p) => `${p.label} ${priceText(p.price)}`).join(" · ") : typeof it.price === "number" ? priceText(it.price) : "");
const andList = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const titleOf = (s: MenuSection) => (s.id === "drinks" && s.title === "Drinks" ? "Wine & Drinks" : s.title);

function blocksOf(sections: MenuSection[], oneSide: boolean): Block[] {
  const blocks: Block[] = sections.map((s) => ({ id: s.id, title: titleOf(s), sub: s.subtitle || "", items: s.items, drinks: s.id === "drinks" }));
  // One long section by itself on one side: half in each column
  if (oneSide && blocks.length === 1 && !blocks[0].drinks && blocks[0].items.length > 3) {
    const b = blocks[0], half = Math.ceil(b.items.length / 2);
    return [{ ...b, items: b.items.slice(0, half) }, { ...b, id: b.id + "~more", title: "", sub: "", items: b.items.slice(half), more: true }];
  }
  return blocks;
}

export default function PrintMenu() {
  const [limited] = useState(() => new URLSearchParams(window.location.search).has("limited"));
  const [menu, setMenu] = useState<Menu | null>(null);
  const [fonts, setFonts] = useState(false);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [scale, setScale] = useState(1);
  const pagesBox = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (limited) document.title = "Perfetto Limited Menu";
    loadLive(true).then((l) => {
      const sections = (limited ? limitedPage(D, l) : menuPage(D, l)) as MenuSection[];
      const items = sections.flatMap((s) => s.items);
      const gf = (withMenu(D, l?.menu || null, "menu") as { glutenFree: { price: number | null } | null }).glutenFree;
      setMenu({ blocks: blocksOf(sections, limited || sections.length < 4), live: !!l, count: items.length, noPrice: items.filter((it) => !priceOf(it)).map((it) => it.name), gfPrice: gf?.price ?? null });
    });
    const done = () => setFonts(true);
    if (document.fonts?.ready) document.fonts.ready.then(done, done);
    else done();
  }, [limited]);

  // The preview fits the screen's width; on paper it's full size
  useEffect(() => {
    const fit = () => setScale(Math.min(1, (window.innerWidth - 32) / PAGE_W));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const blocks = menu?.blocks ?? [];
  const sides: Side[] = !menu ? [] : limited || blocks.length < 4 ? ["one"] : ["front", "back"];
  const drinksId = blocks.find((b) => b.drinks)?.id ?? null;

  // 1. Measure every section, and each side's room for its columns, at each type size; pick the plan
  useLayoutEffect(() => {
    if (!menu || !fonts || !measure.current || !pagesBox.current) return;
    const pageEls = [...pagesBox.current.querySelectorAll<HTMLElement>(".pm-page")];
    const m = measure.current;
    const samples = sizes(limited ? 24 : 19).map((fs) => {
      m.style.fontSize = fs + "px";
      for (const p of pageEls) p.style.fontSize = fs + "px";
      const h: Record<string, number> = {};
      for (const el of m.querySelectorAll<HTMLElement>("[data-block]")) h[el.dataset.block!] = el.offsetHeight;
      return { fs, h, avail: pageEls.map((p) => p.querySelector<HTMLElement>(".pm-cols")!.clientHeight) };
    });
    const plan = planColumns({ blocks: blocks.map((b) => ({ id: b.id, items: b.items.length })), pages: pageEls.length, samples, last: drinksId, extra: NOTE });
    const fs = plan.at.map((k) => samples[k].fs);
    pageEls.forEach((p, i) => (p.style.fontSize = fs[i] + "px"));
    setLayout({ cols: plan.cols, fs, sp: plan.cols.map(() => 1), done: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu, fonts, limited]);

  // 2. With the sections in place: make sure each side fits, then spread each column's dishes to fill it
  useLayoutEffect(() => {
    if (!layout || layout.done || !pagesBox.current) return;
    const pageEls = [...pagesBox.current.querySelectorAll<HTMLElement>(".pm-page")];
    const colEls = [...pagesBox.current.querySelectorAll<HTMLElement>(".pm-col")];
    const over = (c: HTMLElement) => c.scrollHeight > c.clientHeight + 1;
    const fs = [...layout.fs];
    for (const c of colEls) c.style.setProperty("--sp", "1");
    pageEls.forEach((p, i) => {
      const mine = colEls.slice(2 * i, 2 * i + 2);
      p.style.fontSize = fs[i] + "px";
      while (mine.some(over) && fs[i] > 6) {
        fs[i] -= 0.25;
        p.style.fontSize = fs[i] + "px";
      }
    });
    // A side made smaller to fit: the other side's type stays close to it
    const least = Math.min(...fs);
    pageEls.forEach((p, i) => {
      while (fs[i] > least * PAGE_SPREAD) fs[i] -= 0.25;
      p.style.fontSize = fs[i] + "px";
    });
    const sp = colEls.map((c) => {
      let lo = 1, hi = MAX_SPREAD;
      for (let i = 0; i < 10; i++) {
        const mid = (lo + hi) / 2;
        c.style.setProperty("--sp", String(mid));
        if (over(c)) hi = mid;
        else lo = mid;
      }
      const v = Math.floor(lo * 100) / 100;
      c.style.setProperty("--sp", String(v));
      return v;
    });
    setLayout({ ...layout, fs, sp, done: true });
  }, [layout]);

  const fitted = !!layout?.done;
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const cols = layout?.cols ?? sides.flatMap(() => [[], []]);
  const backTitles = sides.length === 2 ? cols.slice(2).flat().map((id) => byId.get(id)).filter((b): b is Block => !!b && !b.more).flatMap((b) => b.title.toLowerCase().split(" & ")) : [];
  const turn = backTitles.length ? andList(backTitles).replace(/^./, (c) => c.toUpperCase()) + " on the back" : "";
  const marks = { veg: blocks.some((b) => b.items.some((it) => it.veg)), gf: blocks.some((b) => b.items.some((it) => it.gf)), fav: blocks.some((b) => b.items.some((it) => it.favorite)) };
  const legend = <Legend {...marks} gfPrice={menu?.gfPrice ?? null} />;
  const info = D.info;

  return (
    <>
      <header className="pm-bar">
        <div className="pm-bar-in">
          <div>
            <h1>{limited ? "Printed limited menu" : "Printed menu"}</h1>
            <p>
              {!menu ? "Loading tonight's menu…"
                : limited && !menu.count ? "No dishes are on the limited menu yet. Choose them in the kitchen app's Menu tab (Limited menu), then reload this page."
                : limited && menu.live ? `${menu.count} dishes on the limited menu, on one side, titled Limited Menu. Dishes out of stock are left off; dishes sold out tonight stay on.`
                : menu.live ? `${menu.count} dishes, as the menu page shows them right now, front and back. Dishes out of stock or kept off the menu page are left off; dishes sold out tonight stay on.`
                : `Couldn't reach the live menu, so this is the menu built into the website (${menu.count} dishes). Check the connection and reload.`}
            </p>
            {menu && menu.noPrice.length > 0 && <p className="pm-warn">No price yet, so printed without one: {menu.noPrice.join(", ")}.</p>}
            <p className="pm-tip">
              In the print window: paper <strong>Tabloid (11 × 17 in)</strong>, margins <strong>None</strong>, scale <strong>100%</strong>
              {sides.length === 2 && <>, <strong>print on both sides</strong> and <strong>flip on short edge</strong></>}. For a PDF, choose <strong>Save as PDF</strong> as the printer. Changed something in the Menu tab? Reload this page first.
            </p>
          </div>
          <button type="button" className="pm-print" disabled={!fitted} onClick={() => window.print()}>
            <IconPrinter size={18} stroke={1.7} aria-hidden="true" /> Print or save as PDF
          </button>
        </div>
      </header>

      <div className="pm-stage" style={{ height: (PAGE_H * Math.max(1, sides.length) + PAGE_GAP * Math.max(0, sides.length - 1) + 30 * sides.length) * scale + 48 }}>
        <div className="pm-scale" style={{ transform: `scale(${scale})`, width: PAGE_W }}>
          <div ref={pagesBox} className="pm-pages" aria-label={limited ? "The printed limited menu" : "The printed menu"}>
            {sides.map((side, i) => (
              <div key={side} className="pm-sheet">
                {sides.length === 2 && <p className="pm-which" aria-hidden="true">{side === "front" ? "Front" : "Back"}</p>}
                <div className={"pm pm-page pm-" + side} aria-label={side === "front" ? "Front of the menu" : side === "back" ? "Back of the menu" : undefined} style={layout ? { fontSize: layout.fs[i] + "px" } : undefined}>
                  <Head big={side !== "back"} limited={limited} />
                  <div className="pm-cols">
                    {[0, 1].map((j) => (
                      <div key={j} className="pm-col" style={{ "--sp": layout?.sp[2 * i + j] ?? 1 } as CSSProperties}>
                        {(cols[2 * i + j] ?? []).map((id) => (id === NOTE ? <CateringNote key={id} /> : byId.has(id) ? <BlockView key={id} b={byId.get(id)!} /> : null))}
                      </div>
                    ))}
                  </div>
                  <footer className="pm-foot">
                    <Ornament />
                    {legend}
                    {side === "front" ? (
                      // Always there (blank until the columns are planned), so the room it takes is measured
                      <p className="pm-turn">{turn || "\u00a0"}</p>
                    ) : (
                      <>
                        <p className="pm-note">{limited ? "Tonight we're serving a limited menu. Thank you for understanding! " : ""}{D.menuNote} Ask your server about tonight's specials.</p>
                        <p className="pm-info">
                          {info.address} · {info.city.replace(/ \d{5}$/, "")} · {info.phone}
                          <br />
                          {info.hours.map((h) => `${h.days} ${h.time}`).join(" · ")}
                        </p>
                      </>
                    )}
                  </footer>
                </div>
              </div>
            ))}
          </div>
        </div>
        {/* Every section once, a column wide, to measure how tall each is at each type size */}
        <div ref={measure} className="pm pm-measure" aria-hidden="true">
          {blocks.map((b) => <BlockView key={b.id} b={b} measuring />)}
          <CateringNote measuring />
        </div>
      </div>
    </>
  );
}

/** For a column that would otherwise end short */
function CateringNote({ measuring }: { measuring?: boolean }) {
  return (
    <aside className="pm-sec pm-aside" {...(measuring ? { "data-block": NOTE } : {})}>
      <p className="pm-aside-title">Catering &amp; Private Parties</p>
      <p className="pm-aside-text">From office lunches to weddings and family celebrations, we'll bring the food to you. Ask your server, or call us at {D.info.phone}.</p>
    </aside>
  );
}

function Head({ big, limited }: { big: boolean; limited: boolean }) {
  return (
    <header className={big ? "pm-head" : "pm-head pm-head-small"}>
      {big && <p className="pm-eyebrow">Downtown Tehachapi</p>}
      <p className="pm-mark">Perfetto</p>
      {big && <p className="pm-sub">Italian Restaurant</p>}
      <Ornament />
      {limited && <p className="pm-limited">Limited Menu</p>}
    </header>
  );
}

function Ornament() {
  return (
    <div className="pm-orn" aria-hidden="true">
      <span />
      <svg viewBox="0 0 12 12" width="0.55em" height="0.55em"><path d="M6 0 12 6 6 12 0 6Z" fill="currentColor" /></svg>
      <span />
    </div>
  );
}

const Leaf = () => <IconLeaf className="pm-leaf" stroke={1.8} aria-label="vegetarian" />;
const Gf = () => <span className="pm-gf" aria-label="can be made gluten-free">GF</span>;
const Star = () => <span className="pm-fav" aria-label="house favorite">★</span>;

function Legend({ veg, gf, fav, gfPrice }: { veg: boolean; gf: boolean; fav: boolean; gfPrice: number | null }) {
  if (!veg && !gf && !fav) return null;
  return (
    <p className="pm-legend">
      {veg && <span><Leaf /> Vegetarian</span>}
      {gf && <span><Gf /> Can be made gluten-free{gfPrice ? ` (+${priceText(gfPrice)})` : ""}</span>}
      {fav && <span><Star /> House favorite</span>}
    </p>
  );
}

function Name({ it }: { it: MenuItem }) {
  const marks = it.veg || it.gf || it.favorite;
  return (
    <span className="pm-name">
      {it.name}
      {marks && <> <span className="pm-marks">{it.veg && <Leaf />}{it.gf && <Gf />}{it.favorite && <Star />}</span></>}
    </span>
  );
}

/** The section's note: what it comes with on one line, the add-ons on their own */
function Note({ text }: { text: string }) {
  if (!text) return null;
  const parts = text.split(" · ");
  const adds = parts.filter((p) => /^Add /.test(p));
  const rest = parts.filter((p) => !/^Add /.test(p));
  return (
    <div className="pm-secsub">
      {rest.length > 0 && <p>{rest.join(" · ")}</p>}
      {adds.map((a) => <p key={a} className="pm-adds">{a}</p>)}
    </div>
  );
}

function BlockView({ b, measuring }: { b: Block; measuring?: boolean }) {
  const [first, ...rest] = b.items;
  const data: Record<string, string> = measuring ? { "data-block": b.id } : {};
  if (b.drinks) return <Drinks b={b} data={data} />;
  return (
    <section className="pm-sec" {...data}>
      {b.more ? (
        b.items.map((it) => <Dish key={it.id ?? it.name} it={it} />)
      ) : (
        <>
          <h2><span>{b.title}</span></h2>
          <Note text={b.sub} />
          {first && <Dish it={first} />}
          {rest.map((it) => <Dish key={it.id ?? it.name} it={it} />)}
        </>
      )}
    </section>
  );
}

function Dish({ it }: { it: MenuItem }) {
  const price = priceOf(it);
  return (
    <div className="pm-dish">
      <p className="pm-line">
        <Name it={it} />
        <span className="pm-dots" aria-hidden="true" />
        {price && <span className="pm-price">{price}</span>}
      </p>
      {it.desc && <p className="pm-desc">{it.desc}</p>}
    </div>
  );
}

/** Wine and beer with glass and bottle prices lined up, then everything else */
function Drinks({ b, data }: { b: Block; data: Record<string, string> }) {
  const wine = b.items.filter((it) => it.alcohol || it.prices?.length);
  const other = b.items.filter((it) => !wine.includes(it));
  const one = (it: MenuItem, label: string) => {
    const p = it.prices?.find((x) => x.label === label);
    return p ? priceText(p.price) : "";
  };
  return (
    <section className="pm-sec pm-drinks" {...data}>
      <h2><span>{b.title}</span></h2>
      <Note text={b.sub} />
      {wine.length > 0 && (
        <table className="pm-wine">
          <thead>
            <tr><th scope="col"><span className="sr-only">Wine and beer</span></th><th scope="col">Glass</th><th scope="col">Bottle</th></tr>
          </thead>
          <tbody>
            {wine.map((it) => (
              <tr key={it.id ?? it.name}>
                <th scope="row">
                  <Name it={it} />
                  {it.desc && <span className="pm-grape">{it.desc}</span>}
                </th>
                {it.prices?.length ? (
                  <>
                    <td>{one(it, "Glass")}</td>
                    <td>{one(it, "Bottle")}</td>
                  </>
                ) : (
                  // One price (house wine, a beer): under both columns
                  <td colSpan={2}>{typeof it.price === "number" ? priceText(it.price) : ""}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {other.length > 0 && <div className="pm-other">{other.map((it) => <Dish key={it.id ?? it.name} it={it} />)}</div>}
    </section>
  );
}
