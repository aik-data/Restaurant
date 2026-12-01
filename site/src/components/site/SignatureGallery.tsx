import { useEffect, useRef, useState } from "react";
import { MotionConfig, motion, useReducedMotion, useScroll, useTransform, type MotionValue } from "motion/react";
import SplitWords from "./SplitWords";
import { cn } from "@/lib/utils";
import { money } from "@/lib/format";

export type Dish = { name: string; desc: string; price: number | null; src: string; srcset: string };

const EXPO = [0.16, 1, 0.3, 1] as const;
const QUART = [0.7, 0, 0.2, 1] as const;
// How far each card drifts while the section scrolls past (px, wide screens).
// Uneven on purpose: the row moves like a soft wave and lines up mid-screen.
const DRIFT = [18, 54, 30, 66, 42];

/**
 * Signature dishes. The page never stops scrolling here: as the row comes
 * into view each photo unveils from the bottom, left to right; on wide
 * screens the cards then drift at slightly different speeds and settle into
 * a straight line mid-screen. Phones and tablets get a swipeable row.
 */
export default function SignatureGallery({ dishes, menuHref }: { dishes: Dish[]; menuHref: string }) {
  const section = useRef<HTMLElement>(null);
  const reduce = useReducedMotion() ?? false;
  const [wide, setWide] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const update = () => setWide(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // 0 when the section's top meets the bottom of the screen, 1 when its bottom leaves the top
  const { scrollYProgress } = useScroll({ target: section, offset: ["start end", "end start"] });

  return (
    <MotionConfig reducedMotion="user">
      <section ref={section} id="signature" aria-labelledby="sigTitle" className="surface-char relative overflow-hidden py-[clamp(90px,10vw,150px)]">
        <div className="container-site mb-[clamp(2rem,4vw,3.25rem)] flex items-end justify-between gap-8 max-[900px]:flex-col max-[900px]:items-start max-[900px]:gap-4">
          <div>
            <p className="eyebrow mb-5">Signature dishes</p>
            <SplitWords id="sigTitle" parts={["What our regulars ", { em: "come back for" }]} className="display-2 m-0" />
          </div>
          <a href={menuHref} className="link-wipe font-medium text-cream">
            Full menu <span aria-hidden="true">→</span>
          </a>
        </div>

        <div
          // below 1024px the row scrolls sideways; keyboard users can focus it and use the arrow keys
          tabIndex={wide ? undefined : 0}
          role={wide ? undefined : "region"}
          aria-label={wide ? undefined : "Signature dishes, scroll sideways"}
          className={cn(
            "flex snap-x snap-mandatory gap-[clamp(16px,2vw,28px)] overflow-x-auto px-[max(24px,calc((100vw_-_1280px)/2))] pb-2 [scrollbar-width:none] focus-visible:outline-offset-[-2px] max-[560px]:px-[18px] [&::-webkit-scrollbar]:hidden",
            "lg:container-site lg:grid lg:grid-cols-5 lg:items-start lg:overflow-visible lg:px-0 lg:pb-0"
          )}
        >
          {dishes.map((d, i) => (
            <DishCard key={d.name} dish={d} index={i} progress={scrollYProgress} drift={wide && !reduce ? DRIFT[i % DRIFT.length] : 0} reduce={reduce} />
          ))}
        </div>
      </section>
    </MotionConfig>
  );
}

function DishCard({ dish: d, index: i, progress, drift, reduce }: { dish: Dish; index: number; progress: MotionValue<number>; drift: number; reduce: boolean }) {
  // enters a little low, lines up mid-screen, leaves a little high
  const y = useTransform(progress, [0, 0.5, 1], [drift, 0, -drift]);
  const delay = reduce ? 0 : i * 0.09;

  // The card watches for itself coming into view and tells its parts to play
  // (a fully clipped photo can't be watched: browsers count it as off screen).
  return (
    <motion.article
      style={{ y }}
      initial="hidden"
      whileInView="shown"
      viewport={{ once: true, amount: 0.3 }}
      className="group w-[min(78vw,340px)] shrink-0 snap-start lg:w-auto"
    >
      {/* the photo unveils from the bottom while it settles from a slight zoom */}
      <motion.figure
        className="m-0 mb-5 aspect-[4/5] overflow-hidden rounded-[4px] bg-char-2"
        variants={{
          hidden: { clipPath: "inset(100% 0% 0% 0%)" },
          shown: { clipPath: "inset(0% 0% 0% 0%)", transition: reduce ? { duration: 0 } : { duration: 1.25, ease: QUART, delay } },
        }}
      >
        <motion.div
          className="size-full"
          variants={{ hidden: { scale: 1.22 }, shown: { scale: 1, transition: { duration: 1.9, ease: EXPO, delay } } }}
        >
          <img
            src={d.src}
            srcSet={d.srcset}
            sizes="(min-width: 1024px) 19vw, 78vw"
            alt={d.name}
            loading="lazy"
            decoding="async"
            className="size-full scale-[1.06] object-cover saturate-[.92] transition-[scale,filter] duration-[1400ms] ease-out-expo group-hover:scale-100 group-hover:saturate-[1.05]"
          />
        </motion.div>
      </motion.figure>
      <motion.div
        className="grid grid-cols-[auto_1fr_auto] items-baseline gap-x-3 gap-y-1"
        variants={{ hidden: { opacity: 0, y: 14 }, shown: { opacity: 1, y: 0, transition: { duration: 0.9, ease: EXPO, delay: delay + 0.45 } } }}
      >
        <span className="text-[0.78rem] tracking-[0.14em] text-gold">{String(i + 1).padStart(2, "0")}</span>
        <h3 className="m-0 text-[clamp(1.35rem,1.7vw,1.75rem)]">{d.name}</h3>
        {d.price != null ? <span className="text-base text-gold-2">{money(d.price)}</span> : <span />}
        {d.desc && <p className="col-[2/-1] mt-1 mb-0 line-clamp-3 text-[0.94rem] leading-[1.55] text-muted-foreground">{d.desc}</p>}
      </motion.div>
    </motion.article>
  );
}
