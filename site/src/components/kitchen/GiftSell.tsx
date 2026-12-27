/*
 * Making a gift card (the owners; GiftCardsTab): sold at the counter or given, with the card drawn as
 * it's typed, just as the customer gets it. Once it's made, the same place shows its code: to give
 * them, copy, or print on a page that folds into an envelope, with the bonus card if one comes with it.
 */
import { useState } from "react";
import { IconCheck, IconCopy, IconGift, IconMail, IconPrinter } from "@tabler/icons-react";
import type { GiftCard, GiftScreen } from "./api";
import { copyText } from "./confirm";
import { CardWithBonus, GiftArt, type Run } from "./gift-ui";
import { giftPaper, type PaperCard } from "./paper/GiftPaper";
import { priceText, printPaper } from "./print";
import { Btn, Card, Dialog, fieldClass, Label } from "./ui";
import { cash } from "@/lib/format";
import { bonusFor, goodDates } from "@/lib/giftcards.js";
import { cn } from "@/lib/utils";

type Bonus = NonNullable<GiftScreen["bonusCard"]>;
export type MadeCard = { card: GiftCard; bonus?: Bonus };

export function SellCard({ s, busy, run, onMade }: { s: GiftScreen; busy: boolean; run: Run; onMade: (m: MadeCard) => void }) {
  const [comp, setComp] = useState(false);
  const [pick, setPick] = useState<number | "other">(s.amounts[1] ?? 50);
  const [other, setOther] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [toName, setToName] = useState("");
  const [toEmail, setToEmail] = useState("");
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [sure, setSure] = useState(false);
  const amount = pick === "other" ? Number(other) : pick;
  const who = (comp ? toName : name).trim();
  const extra = !comp && s.bonus && s.bonus.audience !== "list" ? bonusFor(s.bonus, amount, s.today) : 0;
  const mailTo = (comp ? [toEmail] : [email, toEmail]).map((x) => x.trim()).filter(Boolean);
  const go = async () => {
    setSure(false);
    const r = await run({ action: comp ? "comp" : "sell", amount, name, email, toName, toEmail, message, note });
    if (r?.card) onMade({ card: r.card, bonus: r.bonusCard });
  };
  const chip = (on: boolean) => cn("min-h-12 min-w-0 cursor-pointer rounded-xl border px-1 text-[1.05rem] font-semibold tabular-nums", on ? "border-ink bg-ink text-cream" : "border-ink/20 bg-white text-ink hover:border-ink");
  return (
    <Card title={comp ? "Give a gift card" : "Sell a gift card"} hint={comp ? "From the owners: no payment. Say why; it goes in the log." : "Ring up the \"Gift card\" item on Clover first and take the payment. Then make the card here."}
      action={<Btn kind="ghost" className="min-h-8 shrink-0 px-2 text-[0.9rem]" onClick={() => setComp(!comp)}>{comp ? "Sell one instead" : "Give one instead"}</Btn>}>
      <div className="@container"><div className="grid gap-x-6 gap-y-5 @min-[31rem]:grid-cols-[minmax(0,1fr)_minmax(0,17rem)] @min-[31rem]:items-start">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(3.4rem,1fr))] gap-2">
            {s.amounts.map((a) => <button key={a} type="button" aria-pressed={pick === a} className={chip(pick === a)} onClick={() => setPick(a)}>${a}</button>)}
            <button type="button" aria-pressed={pick === "other"} className={chip(pick === "other")} onClick={() => setPick("other")}>Other</button>
          </div>
          {pick === "other" && <div><Label htmlFor="gc-other">Amount (${s.min}–${s.max})</Label><input id="gc-other" inputMode="numeric" value={other} onChange={(e) => setOther(e.target.value.replace(/\D/g, "").slice(0, 3))} className={fieldClass} /></div>}
          <div><Label htmlFor="gc-buyer">{comp ? "Their name" : "Customer's name"}</Label><input id="gc-buyer" value={comp ? toName : name} onChange={(e) => (comp ? setToName : setName)(e.target.value)} className={fieldClass} /></div>
          <div><Label htmlFor="gc-buyer-email" extra="optional">Email it to</Label><input id="gc-buyer-email" type="email" value={comp ? toEmail : email} onChange={(e) => (comp ? setToEmail : setEmail)(e.target.value)} className={fieldClass} /></div>
        </div>
        {/* What they get, as it's typed */}
        <div className="mx-auto w-full max-w-[17rem]">
          <CardWithBonus bonus={extra}><GiftArt amount={amount || 0} to={toName.trim() || who} from={comp ? "Perfetto" : toName.trim() && name.trim()} className="shadow-[0_18px_34px_-20px_rgb(28_22_18/.9)]" /></CardWithBonus>
          {message.trim() && <p className="m-0 mt-3 line-clamp-3 text-center font-display text-[1.1rem] leading-snug text-ink italic">“{message.trim()}”</p>}
          <p className="m-0 mt-3 flex items-start gap-1.5 text-[0.92rem] leading-snug text-ink-soft">
            {mailTo.length ? <><IconMail size={18} stroke={1.6} className="mt-px shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">Emailed to {mailTo.join(" and ")}. You can print it too.</span></>
              : <><IconPrinter size={18} stroke={1.6} className="mt-px shrink-0" aria-hidden="true" /><span>No email: print it for them once it's made.</span></>}
          </p>
        </div>
      </div></div>
      <div className="mt-4 grid gap-4 room-sm:grid-cols-2">
        {!comp && <div><Label htmlFor="gc-to" extra="optional">It's for</Label><input id="gc-to" value={toName} onChange={(e) => setToName(e.target.value)} className={fieldClass} /></div>}
        {!comp && <div><Label htmlFor="gc-to-email" extra="optional">Their email</Label><input id="gc-to-email" type="email" value={toEmail} onChange={(e) => setToEmail(e.target.value)} className={fieldClass} /></div>}
        <div className="room-sm:col-span-2"><Label htmlFor="gc-message" extra="optional">Message on the card</Label><input id="gc-message" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={300} placeholder="Happy birthday!" className={fieldClass} /></div>
        {comp && <div className="room-sm:col-span-2"><Label htmlFor="gc-why-comp">Why</Label><input id="gc-why-comp" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Sorry about the wait on Friday" className={fieldClass} /></div>}
      </div>
      {extra > 0 && <p className="m-0 mt-4 rounded-lg bg-gold/15 px-3 py-2 text-[0.94rem]">Comes with a {cash(extra)} bonus card for the customer (the owners' offer).</p>}
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Btn kind="gold" disabled={busy || !(amount >= s.min && amount <= s.max) || !who || (comp && !note.trim())} onClick={() => setSure(true)}>
          <IconGift size={18} aria-hidden="true" /> {comp ? `Give a $${amount || 0} card` : `Sold: make a $${amount || 0} card`}
        </Btn>
        {!who && <p className="m-0 text-[0.94rem] text-ink-soft">Type {comp ? "their" : "the customer's"} name first.</p>}
      </div>
      {sure && (
        <Dialog title={comp ? `Give a ${cash(amount)} gift card?` : `Make a ${cash(amount)} gift card?`} onClose={() => setSure(false)}>
          <p className="m-0">
            {comp
              ? <>A {cash(amount)} card for <strong>{who}</strong>, from the owners, with no payment. Why: {note.trim()}</>
              : <>A {cash(amount)} card for <strong>{who}</strong>. Only if Clover already took the {cash(amount)} payment for the "Gift card" item.</>}
          </p>
          {mailTo.length > 0 && <p className="m-0 mt-2 text-[0.94rem] text-ink-soft">It's emailed to {mailTo.join(" and ")}.</p>}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Btn kind="light" onClick={() => setSure(false)}>Go back</Btn>
            <Btn kind="gold" disabled={busy} onClick={go}><IconGift size={18} aria-hidden="true" /> {comp ? "Yes, give it" : "Yes, make it"}</Btn>
          </div>
        </Dialog>
      )}
    </Card>
  );
}

/** A card just made, where the form was: its code, to give the customer */
export function Made({ made: { card, bonus }, onAgain }: { made: MadeCard; onAgain: () => void }) {
  const emailed = [...new Set([card.buyer_email, card.to_email].filter(Boolean))];
  const who = card.to_name || card.buyer_name || "";
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const text = bonus ? `${card.code} (${priceText(card.amount)} gift card)\n${bonus.code} (${priceText(bonus.amount)} bonus card)` : card.code;
    if (await copyText(bonus ? "both codes" : "the code", text)) { setCopied(true); window.setTimeout(() => setCopied(false), 2500); }
  };
  const paper: PaperCard[] = [card, ...(bonus ? [{ code: bonus.code, balance: bonus.amount, source: "bonus" as const, test: card.test, buyer_name: card.buyer_name, from: bonus.from, through: bonus.through }] : [])];
  return (
    <Card title="The new gift card" hint={emailed.length ? `It's in the email to ${emailed.join(" and ")} too.` : "Give the customer this code: print it, or write it down for them."}>
      <div className="grid gap-x-6 gap-y-5 room-md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] room-md:items-center">
        <GiftArt amount={card.amount} to={who} from={card.to_name && card.buyer_name !== card.to_name ? card.buyer_name : ""} className="k-sheen mx-auto max-w-[17rem] shadow-[0_18px_34px_-20px_rgb(28_22_18/.9)]" />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <p className="m-0 text-[1rem]"><strong>{priceText(card.amount)}</strong>{who && ` for ${who}`}{card.test && <span className="ml-2 rounded bg-gold/25 px-1.5 text-[0.84rem] font-semibold">TEST</span>}</p>
          <Code code={card.code} />
          {bonus && (
            <>
              <p className="m-0 mt-2 text-[1rem]">And the <strong>{priceText(bonus.amount)}</strong> bonus card, for the customer to keep{bonus.from || bonus.through ? ` (works ${goodDates(bonus.from, bonus.through)})` : ""}:</p>
              <Code code={bonus.code} gold />
            </>
          )}
        </div>
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        <Btn kind="gold" onClick={() => printPaper(giftPaper(paper))}><IconPrinter size={19} stroke={1.7} aria-hidden="true" /> {bonus ? "Print both cards" : "Print the card"}</Btn>
        <Btn kind="light" onClick={copy}>{copied ? <><IconCheck size={18} stroke={2} aria-hidden="true" /> Copied</> : <><IconCopy size={18} stroke={1.7} aria-hidden="true" /> {bonus ? "Copy both codes" : "Copy the code"}</>}</Btn>
        <Btn kind="light" onClick={onAgain}><IconGift size={18} aria-hidden="true" /> Make another</Btn>
      </div>
      <p className="m-0 mt-3 text-[0.92rem] text-ink-soft">It prints on a page that folds in three, to fit an envelope.</p>
    </Card>
  );
}

const Code = ({ code, gold }: { code: string; gold?: boolean }) => (
  <p className={cn("m-0 rounded-xl px-3 py-3 text-center font-mono text-[min(1.35rem,5vw)] leading-tight font-bold tracking-[0.04em] whitespace-nowrap select-all", gold ? "bg-gold/25 text-ink" : "bg-ink text-gold")}>{code}</p>
);
