/* The room on its canvas (stage.ts), with whatever goes over it: the map's buttons, or the ones to arrange the tables with */
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/utils";
import type { roomView } from "@/lib/floor.js";
import { Art } from "./art";
import { Stage, type Plates, type Stand } from "./stage";

const NONE: Plates[] = [];

export default function Scene({ view, stands, plates = NONE, still, className, children, ref }: {
  view: ReturnType<typeof roomView>; stands: Stand[]; plates?: Plates[]; still: boolean; className?: string; children: ReactNode; ref?: Ref<HTMLDivElement>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null), stage = useRef<Stage | null>(null), latest = useRef<() => void>(() => {});
  const [up, setUp] = useState<"wait" | "on" | "no">("wait");
  latest.current = () => stage.current?.show(stands, plates);
  useEffect(() => {
    let gone = false, made: Stage | null = null;
    Art.load(view.tall).then(
      (art) => { if (gone || !canvas.current) return; made = stage.current = new Stage(canvas.current, view, art, still); latest.current(); setUp("on"); },
      () => { if (!gone) setUp("no"); },
    );
    const resized = new ResizeObserver(() => stage.current?.size());
    resized.observe(canvas.current!);
    return () => { gone = true; made?.stop(); stage.current = null; resized.disconnect(); };
  }, [view, still]);
  useEffect(() => { latest.current(); });
  const pc = (n: number, of: number) => `${(n / of) * 100}%`;
  return (
    <div ref={ref} data-room={up} className={cn("@container/room relative overflow-hidden rounded-3xl bg-[#1E1B1A] shadow-[0_30px_80px_-30px_#000]", className)} style={{ aspectRatio: `${view.w} / ${view.h}` }}>
      <canvas ref={canvas} aria-hidden="true" className={cn("absolute inset-0 size-full transition-opacity duration-700 select-none motion-reduce:transition-none", up === "on" ? "opacity-100" : "opacity-0")} />
      {/* If the pictures can't be had, plain shapes: the tables still work */}
      {up === "no" && stands.map((f) => <span key={f.key} aria-hidden="true" className="absolute -translate-1/2 rounded-3xl border-2 border-cream/25 bg-[#5E0B12]" style={{ left: pc(f.x, view.w), top: pc(f.y, view.h), width: pc(f.w * 0.94, view.w), height: pc(f.h * 0.9, view.h) }} />)}
      {children}
    </div>
  );
}
