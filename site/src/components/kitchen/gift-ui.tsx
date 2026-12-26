/*
 * What the gift card screens share (GiftCardsTab, GiftSell, GiftCardsAll, GiftBonus): how days and codes
 * read, the card as the customer sees it, the card on paper, and a line of a card's history.
 */
import type { ReactNode } from "react";
import { IconArrowBackUp } from "@tabler/icons-react";
import type { GiftCard, GiftScreen, GiftUse } from "./api";
import { ask } from "./confirm";
import { printSheet, priceText } from "./print";
import { Btn, longDate } from "./ui";
import { D } from "@/lib/data";
import { cash } from "@/lib/format";
import { BONUS_TERMS, GIFT_TERMS } from "@/lib/giftcards.js";
import { cn } from "@/lib/utils";

export type Run = (a: Record<string, unknown>) => Promise<GiftScreen | null>;

export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" });
export const end = (code: string) => `PF-…-${code.slice(-4)}`;
export const SOURCE = { online: "Bought online", counter: "Sold at the counter", comp: "Given by the owners", bonus: "Bonus card" };

/** The card as the customer gets it (the design of the gift card page's), or the gold one that's the bonus card. Its words grow with it. */
export function GiftArt({ amount, to, from, code, bonus, className }: { amount: number; to?: string; from?: string; code?: string; bonus?: boolean; className?: string }) {
  const name = bonus ? "Bonus card" : "Gift card";
  return (
    <div role="img" aria-label={`${name}${amount ? `, ${priceText(amount)}` : ""}${to ? `, for ${to}` : ""}${from ? `, from ${from}` : ""}`}
      className={cn("relative aspect-[270/168] w-full overflow-hidden rounded-[0.95rem] text-left leading-none [container-type:inline-size]",
        bonus ? "bg-[linear-gradient(135deg,#E6C992,#C4974A)] text-[#1A120B]" : "bg-[linear-gradient(135deg,#2B2018,#14100C)] text-cream", className)}>
      <span className={cn("absolute inset-[3.5%] rounded-[0.6rem] border", bonus ? "border-[#1A120B]/45" : "border-gold/80")} />
      <span className="absolute inset-x-0 top-[17%] text-center font-display text-[13.5cqw] font-light italic">Perfetto</span>
      <span className={cn("absolute inset-x-0 top-[48%] text-center text-[3.4cqw] font-semibold tracking-[0.3em]", !bonus && "text-gold")}>{name.toUpperCase()}</span>
      {code && <span className="absolute inset-x-0 top-[58%] text-center font-mono text-[5.4cqw] font-bold">{code}</span>}
      <span className="absolute bottom-[10%] left-[8%] grid max-w-[58%] gap-[1.4cqw] text-[5cqw] leading-tight">
        {to ? <span className="truncate font-semibold">For {to}</span> : !from && <span className="text-[3cqw] tracking-[0.2em] opacity-60">TEHACHAPI · CA</span>}
        {from && <span className="truncate text-[4.2cqw] opacity-75">From {from}</span>}
      </span>
      {amount > 0 && <span className={cn("absolute right-[8%] bottom-[9%] font-display text-[10.5cqw] tabular-nums", !bonus && "text-gold")}>{priceText(amount)}</span>}
    </div>
  );
}

/** The gift card with the bonus card that comes with it looking out from behind */
export function CardWithBonus({ bonus, children }: { bonus: number; children: ReactNode }) {
  return (
    <div className={cn("relative transition-[padding] duration-300", bonus > 0 && "pt-[17%] pr-[5%]")}>
      {bonus > 0 && (
        <div className="absolute top-0 right-0 w-[94%] rotate-[2.5deg]">
          <div role="img" aria-label={`Bonus card, ${priceText(bonus)}`} className="k-rise flex aspect-[270/168] w-full items-start justify-between rounded-[0.95rem] bg-[linear-gradient(135deg,#E6C992,#C4974A)] px-[8%] pt-[3.5%] text-[#1A120B] shadow-[0_12px_24px_-16px_rgb(28_22_18/.8)]">
            <span className="text-[0.94rem] font-semibold">Bonus card</span><span className="font-display text-[1.35rem] leading-none tabular-nums">{priceText(bonus)}</span>
          </div>
        </div>
      )}
      <div className="relative">{children}</div>
    </div>
  );
}

/** What a gift card on paper needs to know */
export type PaperCard = Pick<GiftCard, "code" | "balance" | "source"> & Partial<GiftCard>;

/**
 * Gift cards on paper, each on its own page that folds in three to fit an envelope: the card, the note,
 * and the code with how to use it. Sized for the paper, not the screen's text size.
 */
export const printGiftCards = (cards: PaperCard[]) => printSheet(<>{cards.map((c) => <GiftPaper key={c.code} c={c} />)}</>);

function GiftPaper({ c }: { c: PaperCard }) {
  const bonus = c.source === "bonus", given = c.source === "comp";
  const host = window.location.host.replace(/^www\./, "");
  // A free card's last day in capitals, by its code (California: at least 10 point)
  const dates = [c.from && `GOOD STARTING ${longDate(c.from)}, ${c.from.slice(0, 4)}`, c.through && `EXPIRES ${longDate(c.through)}, ${c.through.slice(0, 4)}`].filter(Boolean) as string[];
  const to = c.to_name || c.buyer_name || "";
  const from = bonus ? "" : given ? "all of us at Perfetto" : c.to_name && c.buyer_name !== c.to_name ? c.buyer_name : "";
  const title = bonus ? (to ? `Thank you, ${to}` : "A bonus card, just for you") : given || c.to_name ? `A gift for you${to ? `, ${to}` : ""}` : to ? `Your gift card, ${to}` : "A gift card for Perfetto";
  return (
    <section className="relative grid h-[248mm] break-after-page grid-rows-[79mm_minmax(0,1fr)_84mm] overflow-hidden text-center text-[11pt] leading-snug text-black last:break-after-auto">
      {[31.5, 66].map((y) => <span key={y} className="absolute inset-x-0 flex justify-between" style={{ top: `${y}%` }}><span className="w-[6mm] border-t border-black/40" /><span className="w-[6mm] border-t border-black/40" /></span>)}
      <div className="grid place-items-center"><div className="w-[108mm]"><GiftArt amount={c.balance} bonus={bonus} to={to} from={from} /></div></div>
      <div className="grid content-center gap-[4mm] px-[18mm]">
        {c.test && <p className="m-0 mx-auto border-2 border-black px-[4mm] py-[1mm] text-[12pt] font-bold">TEST CARD: not paid for</p>}
        <p className="m-0 font-display text-[25pt] leading-tight">{title}</p>
        {c.message && <p className="m-0 font-display text-[15pt] leading-snug whitespace-pre-line italic">“{c.message}”</p>}
        {from && <p className="m-0 text-[12pt]">From {from}</p>}
      </div>
      <div className="grid content-center justify-items-center gap-[3mm]">
        <p className="m-0 rounded-[3mm] border-2 border-black px-[7mm] py-[3mm] font-mono text-[20pt] leading-none font-bold tracking-[0.06em]">{c.code}</p>
        {dates.map((t) => <p key={t} className="m-0 text-[13pt] font-bold uppercase">{t}</p>)}
        <p className="m-0 max-w-[150mm]"><strong>{cash(c.balance)}</strong> to spend at Perfetto. Dining in, show this page when you pay. For pickup, enter the code when you order at {host}.</p>
        <p className="m-0 max-w-[150mm] text-[9pt] text-black/75">See what’s left on it at {host}/gift-cards. {c.through ? BONUS_TERMS : GIFT_TERMS}</p>
        <p className="m-0 text-[9pt] text-black/75">{D.info.name} · {D.info.address}, {D.info.city} · {D.info.phone}</p>
      </div>
    </section>
  );
}

const undoUse = async (u: GiftUse, run: Run) => {
  if (await ask({ title: `Put ${cash(Math.abs(u.amount) + u.tip)} back on the card?`, body: "As if it wasn't used. If the check was closed on Clover, fix it there too.", yes: "Yes, put it back" })) run({ action: "undo", id: u.id });
};
export const UndoUse = ({ u, run, busy }: { u: GiftUse; run: Run; busy?: boolean }) => (
  <Btn kind="ghost" className="min-h-8 px-2" disabled={busy} onClick={() => undoUse(u, run)}><IconArrowBackUp size={16} aria-hidden="true" /> Undo</Btn>
);

/** One use or sale in a list: the code opens the card */
export function UseRow({ u, busy, run, onOpen, withDay }: { u: GiftUse; busy?: boolean; run?: Run; onOpen: (code: string) => void; withDay?: boolean }) {
  return (
    <li className={cn("flex items-center justify-between gap-3 py-1.5", u.undone && "text-ink-soft line-through")}>
      <span className="min-w-0">
        {withDay ? `${day(u.at)} ` : ""}{clock(u.at)} · {u.code ? <button type="button" onClick={() => onOpen(u.code!)} className="cursor-pointer bg-transparent p-0 font-mono text-gold-ink underline decoration-gold/50 underline-offset-2" aria-label={`Open gift card ${u.end}`}>{u.end}</button> : null} · {u.label}{u.note ? ` · ${u.note}` : ""}{u.who ? ` · ${u.who}` : ""}
      </span>
      <span className="flex shrink-0 items-center gap-2 tabular-nums">
        {u.amount < 0 ? "−" : "+"}{cash(Math.abs(u.amount) + (u.amount < 0 ? u.tip : 0))}
        {u.canUndo && run && <UndoUse u={u} run={run} busy={busy} />}
      </span>
    </li>
  );
}
