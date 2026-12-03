/* The dark estimate card beside the catering form, and the running total bar on phones. */
import { useEffect, type ReactNode, type Ref } from "react";
import { AnimatePresence, motion } from "motion/react";
import { IconArrowRight, IconLoader2 } from "@tabler/icons-react";
import { D } from "@/lib/data";
import { NumberTicker } from "@/components/ui/number-ticker";
import { Button } from "@/components/ui/button";
import { money } from "@/lib/format";
import { asset } from "@/lib/utils";
import { FormMessage, SummaryCard } from "../form-kit";
import { EASE } from "./PackagePicker";
import type { CateringOrder } from "./useCateringOrder";

type Msg = { kind: "ok" | "err"; body: ReactNode } | null;

export default function EstimateCard({ r, sending, msg, ref }: { r: CateringOrder["r"]; sending: boolean; msg: Msg; ref?: Ref<HTMLElement> }) {
  const cents = Math.round(r.total * 100) % 100 !== 0;
  return (
    <SummaryCard ref={ref} title="Your estimate">
      <ul className="m-0 mb-4 max-h-[340px] list-none overflow-auto p-0 text-[0.92rem]" aria-live="polite">
        {r.hasFood ? (
          r.lines.map((l, i) =>
            l.sub ? (
              <li key={i} className="py-0.5 pl-4 text-[0.82rem] text-faint">{l.label}</li>
            ) : (
              <li key={i} className="flex justify-between gap-4 border-b border-border py-2">
                <span>{l.label}</span>
                <span className="whitespace-nowrap text-gold-2 tabular-nums">{money(l.amount ?? 0)}</span>
              </li>
            )
          )
        ) : (
          <li className="text-faint italic">Choose a package or trays to see an estimate.</li>
        )}
      </ul>
      <div className="flex items-baseline justify-between border-t border-cream/30 pt-3.5 text-[0.8rem] tracking-[0.18em] text-muted-foreground uppercase">
        <span>Estimated total</span>
        <strong className="font-display text-[2.6rem] font-light tracking-normal text-cream">
          $<NumberTicker value={r.total} decimalPlaces={cents ? 2 : 0} stiffness={220} damping={32} className="tracking-normal text-cream dark:text-cream" />
        </strong>
      </div>
      <p className="mt-1 mb-0 min-h-[1.2em] text-[0.86rem] text-faint">{r.hasFood && r.guests > 0 ? `About ${money(r.perGuest)} per guest for ${r.guests} guests` : ""}</p>
      <p className="my-3 text-[0.8rem] text-faint">Before tax and gratuity. Final pricing confirmed by Perfetto.</p>
      <p className="my-4 rounded-md bg-cream/6 px-3.5 py-3 text-[0.84rem] leading-normal text-muted-foreground">
        Nothing is charged when you send this. After we confirm, you'll get a secure invoice by email to pay by card.
      </p>
      <Button type="submit" className="w-full" disabled={sending}>
        {sending ? (
          <>
            <IconLoader2 className="animate-spin" size={18} /> Sending…
          </>
        ) : (
          <>
            Send quote request <IconArrowRight size={18} stroke={1.5} />
          </>
        )}
      </Button>
      <p className="mt-3 mb-0 text-[0.8rem] text-faint">
        Prefer to talk? Call <a className="whitespace-nowrap text-cream underline underline-offset-2" href={D.info.phoneHref}>{D.info.phone}</a>
      </p>
      <p className="mt-2 mb-0 text-[0.8rem] text-faint">
        We use your details only to answer your request. See our{" "}
        <a className="text-cream underline underline-offset-2" href={asset("privacy")}>privacy policy</a> and{" "}
        <a className="text-cream underline underline-offset-2" href={asset("terms")}>terms</a>.
      </p>
      <FormMessage msg={msg} />
    </SummaryCard>
  );
}

/** Phones: the running total stays in reach while you scroll the form */
export function MobileTotal({ total, show, onReview, label = "Estimate", action = "Review & send" }: { total: number; show: boolean; onReview: () => void; label?: string; action?: string }) {
  // lets the page move the prototype notice up out of the bar's way
  useEffect(() => {
    document.documentElement.classList.toggle("has-total-bar", show);
    return () => document.documentElement.classList.remove("has-total-bar");
  }, [show]);
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ y: "140%" }}
          animate={{ y: 0 }}
          exit={{ y: "140%" }}
          transition={{ duration: 0.5, ease: EASE }}
          className="fixed inset-x-3 bottom-3 z-30 hidden items-center justify-between gap-4 rounded-full bg-night py-2 pr-2 pl-5 text-cream shadow-[0_16px_34px_-12px_rgb(0_0_0/0.6)] max-[1060px]:flex"
        >
          <span className="text-[0.78rem] tracking-[0.14em] text-muted-foreground uppercase">
            {label} <strong className="ml-1.5 font-display text-[1.4rem] font-light tracking-normal text-cream normal-case">{money(total)}</strong>
          </span>
          <Button type="button" size="sm" onClick={onReview}>
            {action}
          </Button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
