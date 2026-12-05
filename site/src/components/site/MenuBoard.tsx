import { useEffect, useRef, useState } from "react";
import { LayoutGroup, MotionConfig, motion, useMotionValue, useSpring, useTransform } from "motion/react";
import { IconLeaf } from "@tabler/icons-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { D } from "@/lib/data";
import { loadLive, LIVE_EVENT, type Live } from "@/lib/live";
import { menuPage, withMenu } from "@/lib/menu-live.js";

import type { MenuItem as Item, MenuSection as Section } from "@/lib/data";

export type Photo = { src: string; srcset: string };

/**
 * The dinner menu: shadcn Tabs for the sections, a gold ink that slides to the
 * chosen tab, and (with a mouse) the dish photo floats next to the cursor.
 * Every section is in the page HTML, so search engines see the whole menu.
 * Once the live settings load, Clover's prices and the owners' changes from the
 * kitchen app's Menu tab are laid over it (lib/menu-live.js): dishes kept off
 * the menu page or out of stock come off.
 */
export default function MenuBoard({ sections: built, photos }: { sections: Section[]; photos: Record<string, Photo> }) {
  const [sections, setSections] = useState(built);
  // What making a dish gluten-free costs (Clover's), for the GF note; null: no price yet
  const [gfPrice, setGfPrice] = useState<number | null>(null);
  useEffect(() => {
    const apply = (l: Live | null) => {
      if (!l) return;
      setSections(menuPage(D, l) as Section[]);
      setGfPrice(withMenu(D, l.menu || null, "menu").glutenFree?.price ?? null);
    };
    loadLive().then(apply);
    const onLive = (e: Event) => apply((e as CustomEvent<Live>).detail);
    window.addEventListener(LIVE_EVENT, onLive);
    return () => window.removeEventListener(LIVE_EVENT, onLive);
  }, []);
  const [tab, setTab] = useState(built[0]?.id ?? "");
  const listRef = useRef<HTMLDivElement>(null);
  // A section can empty out (everything in it out of stock): show the first one left
  useEffect(() => {
    if (sections.length && !sections.some((s) => s.id === tab)) setTab(sections[0].id);
  }, [sections, tab]);

  // Phones: the tab row scrolls sideways; centre the chosen tab in it. Only the row
  // scrolls (never the page), and nothing moves when the menu first loads.
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const strip = listRef.current;
    const el = strip?.querySelector<HTMLElement>(`[data-value="${tab}"]`);
    if (!strip || !el) return;
    const a = el.getBoundingClientRect(), b = strip.getBoundingClientRect();
    strip.scrollBy({ left: a.left - b.left - (b.width - a.width) / 2, behavior: "smooth" });
  }, [tab]);

  return (
    <MotionConfig reducedMotion="user">
      <Tabs value={tab} onValueChange={setTab} className="gap-0">
        <div ref={listRef} className="mx-auto mb-12 w-full max-w-[980px] overflow-x-auto border-b border-border [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <LayoutGroup id="menu-tabs">
            <TabsList variant="line" aria-label="Menu sections" className="h-auto! w-max min-w-full justify-start gap-x-5 rounded-none p-0 min-[901px]:justify-center">
              {sections.map((s) => (
                <TabsTrigger
                  key={s.id}
                  value={s.id}
                  data-value={s.id}
                  className="h-auto flex-none rounded-md border-0 px-2 pt-1.5 pb-4 focus-visible:ring-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring text-base font-medium tracking-[0.02em] text-ink-soft after:hidden hover:text-ink data-[state=active]:text-ink"
                >
                  {s.title}
                  {tab === s.id && (
                    <motion.span
                      layoutId="ink"
                      className="absolute inset-x-2 -bottom-px h-0.5 bg-ink"
                      transition={{ type: "spring", stiffness: 380, damping: 34 }}
                    />
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </LayoutGroup>
        </div>

        {sections.map((s) => (
          <TabsContent key={s.id} value={s.id} forceMount className="mx-auto w-full max-w-[1080px] data-[state=inactive]:hidden">
            <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-4">
              <h3 className="display-3 m-0">{s.title}</h3>
              <p className="m-0 text-[0.92rem] text-ink-soft">{s.subtitle}</p>
            </div>
            <ul className="m-0 list-none columns-1 gap-x-[clamp(2.5rem,6vw,5rem)] p-0 min-[901px]:columns-2">
              {s.items.map((it, i) => (
                <MenuItem key={it.id ?? it.name} item={it} index={i} photo={photos[it.name]} />
              ))}
            </ul>
            {s.items.some((it) => it.gf) && (
              <p className="m-0 mt-4 text-[0.9rem] text-ink-soft"><GfMark /> Can be made gluten-free{gfPrice != null ? ` (+${money(gfPrice)})` : ""}. Just ask, or choose it when you order online.</p>
            )}
          </TabsContent>
        ))}
      </Tabs>
      <PhotoPreview photos={photos} />
    </MotionConfig>
  );
}

/** "GF": a dish that can be made gluten-free */
function GfMark() {
  return (
    <span className="ml-1 inline-block rounded border border-veg/50 px-1 align-[0.2em] font-sans text-[0.62rem] leading-[1.35] font-bold tracking-[0.06em] text-veg" title="Can be made gluten-free">
      GF<span className="sr-only"> (can be made gluten-free)</span>
    </span>
  );
}

function MenuItem({ item, index, photo }: { item: Item; index: number; photo?: Photo }) {
  return (
    <li
      data-photo={photo ? item.name : undefined}
      className={cn(
        "group/item break-inside-avoid border-b border-border py-[1.15rem] transition-[padding] duration-500 ease-out-expo",
        "animate-in fill-mode-both duration-700 fade-in slide-in-from-bottom-3",
        photo && "pointer-fine:hover:pl-2.5"
      )}
      style={{ animationDelay: `${Math.min(index, 6) * 40}ms` }}
    >
      <div className="flex items-baseline gap-2.5">
        <span className="font-display text-[1.38rem] leading-tight">
          {item.name}
          {item.veg && " "}
          {item.veg && (
            <span className="ml-1 inline-block align-[-0.05em] text-veg" title="Vegetarian">
              <IconLeaf size={17} stroke={1.6} aria-hidden="true" />
              <span className="sr-only">(vegetarian)</span>
            </span>
          )}
          {item.gf && " "}
          {item.gf && <GfMark />}
          {item.favorite && " "}
          {item.favorite && (
            <span className="ml-1.5 inline-block align-[0.25em] font-sans text-[0.62rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">House favorite</span>
          )}
          {photo && " "}
          {photo && (
            <span className="ml-1 hidden align-[0.25em] font-sans text-[0.62rem] tracking-[0.16em] text-gold-ink uppercase opacity-0 transition-opacity duration-300 group-hover/item:opacity-100 pointer-fine:inline">
              ◦ photo
            </span>
          )}
        </span>
        {/* Prices come from Clover with the live menu; a dish without one (not linked yet, or before it loads) shows none */}
        {(item.prices?.length || item.price != null) && (
          <>
            <span className="min-w-4 flex-1 -translate-y-[0.3em] border-b border-dotted border-ink/35" aria-hidden="true" />
            <span className="font-medium whitespace-nowrap tabular-nums">
              {item.prices?.length ? item.prices.map((p) => `${p.label} ${money(p.price)}`).join(" · ") : money(item.price!)}
            </span>
          </>
        )}
      </div>
      {item.desc && <p className="mt-1.5 mb-0 max-w-[42ch] text-[0.95rem] text-ink-soft">{item.desc}</p>}
    </li>
  );
}

/** The dish photo that follows the cursor over menu items that have one. */
function PhotoPreview({ photos }: { photos: Record<string, Photo> }) {
  const [enabled, setEnabled] = useState(false);
  const [on, setOn] = useState(false);
  const [name, setName] = useState("");
  const [loaded, setLoaded] = useState("");
  const tx = useMotionValue(0);
  const ty = useMotionValue(0);
  const x = useSpring(tx, { stiffness: 260, damping: 28, mass: 0.6 });
  const y = useSpring(ty, { stiffness: 260, damping: 28, mass: 0.6 });
  const rotate = useTransform(() => Math.max(-8, Math.min(8, (tx.get() - x.get()) * 0.06)));

  useEffect(() => {
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!fine || calm) return;
    setEnabled(true);
    let current = "";
    const move = (e: PointerEvent) => {
      const w = window.innerWidth, h = window.innerHeight;
      tx.set(e.clientX > w - 340 ? e.clientX - 300 : e.clientX + 40);
      ty.set(Math.min(h - 340, Math.max(10, e.clientY - 160)));
      const item = (e.target as Element | null)?.closest?.<HTMLElement>("[data-photo]");
      const next = item?.dataset.photo ?? "";
      if (next !== current) {
        if (!current && next) {
          // jump to the cursor before showing, so it doesn't fly in from afar
          x.jump(tx.get());
          y.jump(ty.get());
        }
        current = next;
        setOn(!!next);
        if (next) setName(next);
      }
    };
    // the list can scroll under a still cursor, or the cursor can leave the window:
    // hide the photo until the next move tells us what's under the cursor
    const hide = () => {
      current = "";
      setOn(false);
    };
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("scroll", hide, { passive: true });
    document.documentElement.addEventListener("pointerleave", hide);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("scroll", hide);
      document.documentElement.removeEventListener("pointerleave", hide);
    };
  }, [tx, ty, x, y]);

  if (!enabled) return null;
  const photo = photos[name];
  return (
    <motion.div
      aria-hidden="true"
      style={{ x, y, rotate }}
      className={cn(
        "pointer-events-none fixed top-0 left-0 z-30 aspect-[4/5] w-[260px] overflow-hidden rounded-[4px] shadow-[0_30px_60px_-20px_rgb(28_22_18/0.55)]",
        "transition-[opacity,clip-path] duration-[350ms,600ms] ease-in-out-quart",
        on ? "opacity-100 [clip-path:inset(0_0_0_0)]" : "opacity-0 [clip-path:inset(50%_0_50%_0)]"
      )}
    >
      {photo && (
        <img
          key={name}
          src={photo.src}
          srcSet={photo.srcset}
          sizes="260px"
          alt=""
          onLoad={() => setLoaded(name)}
          className={cn("size-full object-cover transition-[opacity,scale] duration-700 ease-out-expo", loaded === name ? "scale-100 opacity-100" : "scale-[1.08] opacity-0")}
        />
      )}
    </motion.div>
  );
}
