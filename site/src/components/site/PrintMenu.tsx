/*
 * The printed menu for the dining room (print-menu.astro, opened from the
 * kitchen app's Menu tab): one 11 × 17 inch page with the menu exactly as the
 * menu page shows it right now (the owners' names, descriptions, sections and
 * Clover's prices; dishes kept off the menu page or out of stock are left off;
 * dishes sold out tonight stay on). The type size is picked so it all fits on
 * the one page. Printing (or Save as PDF) gives the page by itself.
 * With ?limited (the Menu tab's Print limited menu): only the dishes on the
 * limited menu, on either page, titled Limited Menu so nobody takes it for the
 * whole menu.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { IconLeaf, IconPrinter } from "@tabler/icons-react";
import { D, type MenuItem, type MenuSection } from "@/lib/data";
import { loadLive } from "@/lib/live";
import { menuPage, priceText, withMenu } from "@/lib/menu-live.js";

const PAGE_W = 1056; // 11in at 96 px to the inch
const PAGE_H = 1632; // 17in

type Menu = { sections: MenuSection[]; live: boolean };

/** A dish's price as the page prints it: "$26", "Glass $9 · Bottle $34", or nothing */
const priceOf = (it: MenuItem) => (it.prices?.length ? it.prices.map((p) => `${p.label} ${priceText(p.price)}`).join(" · ") : typeof it.price === "number" ? priceText(it.price) : "");

/** The limited menu: the dishes on it that are on either page and in stock, by section */
function limitedMenu(live: Awaited<ReturnType<typeof loadLive>>): MenuSection[] {
  const out = new Set(live?.outOfStock || []);
  return (withMenu(D, live?.menu || null).menu as MenuSection[])
    .map((s) => ({ ...s, items: s.items.filter((it) => it.limited && !out.has(it.id ?? "")) }))
    .filter((s) => s.items.length);
}

export default function PrintMenu() {
  const [limited] = useState(() => new URLSearchParams(window.location.search).has("limited"));
  const [menu, setMenu] = useState<Menu | null>(null);
  const [scale, setScale] = useState(1);
  const [fitted, setFitted] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (limited) document.title = "Perfetto Limited Menu";
    loadLive(true).then((l) => setMenu({ sections: limited ? limitedMenu(l) : (menuPage(D, l) as MenuSection[]), live: !!l }));
  }, [limited]);

  // The preview fits the screen's width; on paper it's full size
  useEffect(() => {
    const fit = () => setScale(Math.min(1, (window.innerWidth - 32) / PAGE_W));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  // The largest type size (in px for 1em) that keeps everything on the one page
  useLayoutEffect(() => {
    if (!menu || !page.current || !body.current) return;
    let alive = true;
    const el = page.current, inner = body.current;
    const fits = (px: number) => {
      el.style.fontSize = px + "px";
      return inner.scrollHeight <= inner.clientHeight + 1;
    };
    const run = () => {
      // A limited menu is short, so its type can be bigger
      let lo = 8, hi = limited ? 22 : 18;
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) lo = mid;
        else hi = mid;
      }
      fits(Math.floor(lo * 20) / 20);
      if (alive) setFitted(true);
    };
    run();
    // Again once the menu's fonts are in, since they change how much fits
    document.fonts?.ready.then(() => { if (alive) run(); });
    return () => { alive = false; };
  }, [menu, limited]);

  const food = menu?.sections.filter((s) => s.id !== "drinks") ?? [];
  const drinks = menu?.sections.find((s) => s.id === "drinks");
  const noPrice = (menu?.sections ?? []).flatMap((s) => s.items).filter((it) => !priceOf(it)).map((it) => it.name);
  const count = (menu?.sections ?? []).reduce((n, s) => n + s.items.length, 0);
  const info = D.info;

  return (
    <>
      <header className="pm-bar">
        <div className="pm-bar-in">
          <div>
            <h1>{limited ? "Printed limited menu" : "Printed menu"}</h1>
            <p>
              {!menu ? "Loading tonight's menu…"
                : limited && !count ? "No dishes are on the limited menu yet. Choose them in the kitchen app's Menu tab (Limited menu), then reload this page."
                : limited && menu.live ? `${count} dishes on the limited menu, titled Limited Menu. Dishes out of stock are left off; dishes sold out tonight stay on.`
                : menu.live ? `${count} dishes, as the menu page shows them right now. Dishes out of stock or kept off the menu page are left off; dishes sold out tonight stay on.`
                : `Couldn't reach the live menu, so this is the menu built into the website (${count} dishes). Check the connection and reload.`}
            </p>
            {noPrice.length > 0 && <p className="pm-warn">No price yet, so printed without one: {noPrice.join(", ")}.</p>}
            <p className="pm-tip">In the print window: paper <strong>Tabloid (11 × 17 in)</strong>, margins <strong>None</strong>, scale <strong>100%</strong>. For a PDF, choose <strong>Save as PDF</strong> as the printer. Changed something in the Menu tab? Reload this page first.</p>
          </div>
          <button type="button" className="pm-print" disabled={!fitted} onClick={() => window.print()}>
            <IconPrinter size={18} stroke={1.7} aria-hidden="true" /> Print or save as PDF
          </button>
        </div>
      </header>

      <div className="pm-stage" style={{ height: PAGE_H * scale + 48 }}>
        <div className="pm-scale" style={{ transform: `scale(${scale})`, width: PAGE_W }}>
          <div ref={page} className="pm-page" aria-label={limited ? "The printed limited menu" : "The printed menu"}>
            <div ref={body} className={limited ? "pm-body pm-short" : "pm-body"}>
              <div className="pm-head">
                <p className="pm-eyebrow">Downtown Tehachapi</p>
                <p className="pm-mark">Perfetto</p>
                <p className="pm-sub">Italian Restaurant</p>
                <Ornament />
                {limited && <p className="pm-limited">Limited Menu</p>}
              </div>

              {menu && (
                <>
                  <div className="pm-cols">
                    {food.map((s) => <Section key={s.id} s={s} />)}
                  </div>
                  {drinks && <Drinks s={drinks} />}
                </>
              )}

              <div className="pm-foot">
                <Ornament />
                <p className="pm-legend">
                  <span><Leaf /> Vegetarian</span>
                  <span><span className="pm-fav">House favorite</span> Our regulars' favorites</span>
                </p>
                <p className="pm-note">{limited ? "Tonight we're serving a limited menu. Thank you for understanding! " : ""}{D.menuNote} Ask your server about tonight's special.</p>
                <p className="pm-info">
                  {info.address} · {info.city.replace(/ \d{5}$/, "")} · {info.phone}
                  <br />
                  {info.hours.map((h) => `${h.days} ${h.time}`).join(" · ")}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function Ornament() {
  return (
    <div className="pm-orn" aria-hidden="true">
      <span />
      <svg viewBox="0 0 12 12" width="0.62em" height="0.62em"><path d="M6 0 12 6 6 12 0 6Z" fill="currentColor" /></svg>
      <span />
    </div>
  );
}

const Leaf = () => <IconLeaf className="pm-leaf" stroke={1.8} aria-label="vegetarian" />;

function Name({ it }: { it: MenuItem }) {
  return (
    <span className="pm-name">
      {it.name}
      {it.veg && <> <Leaf /></>}
      {it.favorite && <> <span className="pm-fav">House favorite</span></>}
    </span>
  );
}

function Section({ s }: { s: MenuSection }) {
  const [first, ...rest] = s.items;
  return (
    <section className="pm-sec">
      {/* The title stays with its first dish, never alone at the foot of a column */}
      <div className="pm-keep">
        <h2>{s.title}</h2>
        {s.subtitle && <p className="pm-secsub">{s.subtitle}</p>}
        {first && <Dish it={first} />}
      </div>
      {rest.map((it) => <Dish key={it.id ?? it.name} it={it} />)}
    </section>
  );
}

function Dish({ it }: { it: MenuItem }) {
  const price = priceOf(it);
  return (
    <div className="pm-dish">
      <p className="pm-line">
        <Name it={it} />
        {price && <span className="pm-price">{price}</span>}
      </p>
      {it.desc && <p className="pm-desc">{it.desc}</p>}
    </div>
  );
}

/**
 * Wine and beer with glass and bottle prices lined up (in two columns when
 * the list is long), and everything else beside them.
 */
function Drinks({ s }: { s: MenuSection }) {
  const wine = s.items.filter((it) => it.alcohol || it.prices?.length);
  const other = s.items.filter((it) => !wine.includes(it));
  const half = wine.length > 5 ? Math.ceil(wine.length / 2) : wine.length;
  const lists = [wine.slice(0, half), wine.slice(half)].filter((l) => l.length);
  const blocks = lists.length + (other.length ? 1 : 0);
  const one = (it: MenuItem, label: string) => {
    const p = it.prices?.find((x) => x.label === label);
    return p ? priceText(p.price) : "";
  };
  return (
    <section className="pm-drinks">
      <div className="pm-drinks-head">
        <h2>{s.title === "Drinks" ? "Wine & Drinks" : s.title}</h2>
        {s.subtitle && <p className="pm-secsub">{s.subtitle}</p>}
      </div>
      <div className="pm-drinks-grid" style={{ gridTemplateColumns: `repeat(${blocks}, minmax(0, 1fr))` }}>
        {lists.map((list, i) => (
          <table key={i} className="pm-wine">
            <thead>
              <tr><th scope="col"><span className="sr-only">Wine and beer</span></th><th scope="col">Glass</th><th scope="col">Bottle</th></tr>
            </thead>
            <tbody>
              {list.map((it) => (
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
                    // One price (a beer): under both columns
                    <td colSpan={2}>{typeof it.price === "number" ? priceText(it.price) : ""}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        ))}
        {other.length > 0 && (
          <div className="pm-other">
            {other.map((it) => <Dish key={it.id ?? it.name} it={it} />)}
          </div>
        )}
      </div>
    </section>
  );
}
