/*
 * Promos, New promo email: how it will look on a customer's phone, as it's typed (it follows
 * worker/src/promos.js campaignEmail), and a few ideas to start from.
 */
import type { ReactNode } from "react";
import { IconBulb } from "@tabler/icons-react";
import { dayName } from "@/lib/insights.js";
import { addDays, promoText } from "@/lib/pickup.js";
import type { Offer } from "./api";
import { Card } from "./ui";

export type Idea = { title: string; why: string; subject: string; message: string; audience: string; offer: { type: "dollars" | "percent" | "none"; value: string; min: string; validDays: string; days: number[] } };

/** Filled in, ready to change: nothing goes out until it's sent */
export const ideas = (openDays: number[]): Idea[] => [
  { title: "We miss you", why: "For people who haven't ordered in a while", audience: "lapsed", subject: "We've missed you", message: "It's been a while, and we'd love to cook for you again.\n\nHere's a little something toward your next dinner.", offer: { type: "dollars", value: "5", min: "30", validDays: "14", days: openDays } },
  { title: "Fill the slow nights", why: "A code that only works early in the week", audience: "all", subject: "A midweek treat from Perfetto", message: "Midweek dinners should be easy. Let us do the cooking.\n\nYour code works on our quieter nights.", offer: { type: "percent", value: "10", min: "25", validDays: "14", days: openDays.slice(0, 2) } },
  { title: "Share some news", why: "No code, just a note", audience: "all", subject: "Something new at Perfetto", message: "We have news we couldn't wait to share.\n\n(Write what's new here.)\n\nCome see us soon.", offer: { type: "none", value: "", min: "", validDays: "14", days: openDays } },
];

export function PromoIdeas({ openDays, onPick }: { openDays: number[]; onPick: (i: Idea) => void }) {
  return (
    <Card title="Not sure what to write?" hint="Pick one to fill in the email, then make it yours.">
      <div className="grid gap-2.5 room-sm:grid-cols-3">
        {ideas(openDays).map((i) => (
          <button key={i.title} type="button" onClick={() => onPick(i)} className="flex min-h-24 cursor-pointer flex-col items-start gap-2 rounded-xl border border-ink/12 bg-paper p-3.5 text-left hover:border-ink focus-visible:outline-3 focus-visible:outline-gold-ink">
            <IconBulb size={24} stroke={1.6} className="text-gold-ink" aria-hidden="true" />
            <span className="text-[1.02rem] leading-tight font-semibold text-ink">{i.title}<span className="mt-1 block text-[0.92rem] leading-snug font-normal text-ink-soft">{i.why}</span></span>
          </button>
        ))}
      </div>
    </Card>
  );
}

export function PromoPreview({ subject, message, offer, today }: { subject: string; message: string; offer: Offer | null; today: string }) {
  const paragraphs = message.trim().split(/\n\s*\n/).filter(Boolean);
  const code = offer && offer.type !== "giftcard";
  const line = (children: ReactNode, key: number) => <p key={key} className="m-0 mb-3.5 whitespace-pre-wrap">{children}</p>;
  return (
    <Card title="How it will look" hint="On a customer's phone, as you type.">
      <div className="mx-auto max-w-[22rem] rounded-[2.4rem] border-[9px] border-ink bg-white p-1 shadow-[0_24px_50px_-28px_rgb(0_0_0/.7)]">
        <div className="max-h-[34rem] overflow-y-auto rounded-[1.7rem] px-4 pt-4 pb-6" tabIndex={0} role="region" aria-label="Email preview">
          <p className="m-0 text-[0.9rem] text-ink-soft">Perfetto</p>
          <p className={`m-0 mb-4 border-b border-ink/10 pb-3 text-[1.1rem] leading-snug font-semibold ${subject.trim() ? "text-ink" : "text-ink-soft"}`}>{subject.trim() || "Your subject line"}</p>
          <div className="text-[0.98rem] leading-relaxed text-ink">
            {line("Hi Maria,", -1)}
            {paragraphs.length ? paragraphs.map(line) : <p className="m-0 mb-3.5 text-ink-soft">Your message shows here.</p>}
            {code && (
              <div className="my-5 rounded-xl border border-dashed border-tomato px-4 py-4 text-center">
                <p className="m-0 text-[0.86rem] text-ink-soft">Your code</p>
                <p className="m-0 my-1 font-mono text-[1.4rem] font-bold tracking-wide">ABCD-2345</p>
                <p className="m-0">{promoText(offer)}</p>
                <p className="m-0 mt-1 font-semibold">Good through {dayName(addDays(today, offer.validDays || 14), today)}</p>
              </div>
            )}
            {offer?.type === "giftcard" && <div className="my-5 rounded-xl border border-dashed border-tomato px-4 py-4 text-center font-semibold">Your gift card bonus</div>}
            <p className="m-0 mb-4"><span className="inline-block rounded-full bg-[#7a1f1f] px-5 py-2.5 font-semibold text-white">{offer?.type === "giftcard" ? "Buy a gift card" : offer?.type === "delivery" ? "Order delivery" : "Order pickup"}</span></p>
            <p className="m-0">The Perfetto family</p>
          </div>
        </div>
      </div>
    </Card>
  );
}
