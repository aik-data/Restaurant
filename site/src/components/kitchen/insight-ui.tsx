/* Small pieces the insight screens share: the "sample numbers" label, a number that counts up, a width to draw in, and plain bars. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { IconFlask } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { dollars } from "@/lib/insights.js";

export const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Said wherever the sandbox's made-up sales show */
export function SampleNote({ dark, className }: { dark?: boolean; className?: string }) {
  return (
    <p className={cn("m-0 inline-flex w-fit items-center gap-1.5 rounded-lg px-2.5 py-1 text-[0.86rem] font-medium", dark ? "bg-white/10 text-cream" : "bg-gold/25 text-ink", className)}>
      <IconFlask size={16} stroke={1.8} aria-hidden="true" /> Sample numbers, made up for the sandbox
    </p>
  );
}

/** A dollar amount that counts up the first time it shows, and glides to a new one */
export function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(() => (calm() ? value : 0));
  const from = useRef(shown);
  useEffect(() => {
    if (calm()) { setShown(value); return; }
    const start = performance.now(), was = from.current;
    let id = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - start) / 900);
      from.current = was + (value - was) * (1 - (1 - p) ** 3);
      setShown(from.current);
      if (p < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [value]);
  return <><span aria-hidden="true">{dollars(shown)}</span><span className="sr-only">{dollars(value)}</span></>;
}

/** The width a drawing has, following it as it changes, so its words stay their real size */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const el = ref.current, watch = new ResizeObserver(() => setWidth(el.clientWidth));
    setWidth(el.clientWidth);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}

export type Bar = { label: string; value: number; text?: string; strong?: boolean };
/** Bars lying down, each with its amount: nothing to hover or tap to read them */
export function Bars({ bars }: { bars: Bar[] }) {
  const max = Math.max(...bars.map((b) => b.value), 1);
  return (
    <ul className="m-0 grid grid-cols-[minmax(0,1fr)] list-none gap-2 p-0">
      {bars.map((b) => (
        <li key={b.label} className="grid grid-cols-[minmax(4.5rem,8.5rem)_minmax(0,1fr)_auto] items-center gap-3 text-[1rem]">
          <span className={cn("leading-tight", b.strong ? "font-semibold text-ink" : "text-ink-soft")}>{b.label}</span>
          <span aria-hidden="true" className="h-6 rounded-r-[4px]"><span className={cn("k-grow block h-full rounded-r-[4px]", b.strong ? "bg-ink" : "bg-[#D3C7B8]")} style={{ width: `${Math.max(1, (b.value / max) * 100)}%` }} /></span>
          <span className={cn("text-right tabular-nums", b.strong ? "font-semibold text-ink" : "text-ink")}>{b.text ?? dollars(b.value)}</span>
        </li>
      ))}
    </ul>
  );
}
