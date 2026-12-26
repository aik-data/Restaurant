/*
 * The owners' bonus offer (GiftCardsTab): $Y for every $X in gift cards, for everyone (the gift card page
 * and the counter) or only for the email list, with the days it runs and the days the bonus card works.
 * Beside it: what customers see as it's typed, its days on a line, and how the offer has done.
 */
import { useState } from "react";
import type { GiftScreen } from "./api";
import { ask } from "./confirm";
import { CardWithBonus, day, GiftArt, type Run } from "./gift-ui";
import { priceText } from "./print";
import { Btn, Card, Choice, fieldClass, Label, longDate, shortDate, pairs } from "./ui";
import { cash } from "@/lib/format";
import { bonusFor, goodDates } from "@/lib/giftcards.js";
import { cn } from "@/lib/utils";

export default function GiftBonus({ s, busy, run }: { s: GiftScreen; busy: boolean; run: Run }) {
  const set = s.bonusSetting;
  const [spend, setSpend] = useState(String(set?.spend ?? 50));
  const [bonus, setBonus] = useState(String(set?.bonus ?? 10));
  const [until, setUntil] = useState(set?.until ?? "");
  const [from, setFrom] = useState(set?.from ?? "");
  const [through, setThrough] = useState(set?.through ?? "");
  const [audience, setAudience] = useState<"all" | "list">(set?.audience ?? "all");
  const live = s.bonus;
  const over = !live && !!set?.on && !!set.until && set.until < s.today;
  const x = Number(spend), y = Number(bonus);
  const examples = x > 0 && y > 0 ? [x, x * 2, x * 3].filter((n) => n <= s.max).map((n) => `$${n} gets $${bonusFor({ on: true, spend: x, bonus: y }, n, "")}`).join(", ") : "";
  const mail = s.bonusEmails;
  const sent = mail?.sent ?? 0, waiting = mail?.queued ?? 0;
  const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
  const offerWords = (sp: number, bo: number) => `${cash(bo)} bonus for every ${cash(sp)}`;
  // People were emailed a bonus that's still on: this pop-up stays until it's answered, with a box to tick
  const promised = (what: string) => ({
    body: <>
      <strong>This changes a promotion that's running now.</strong> You emailed {people(sent)} about the {offerWords(live!.spend, live!.bonus)}{live!.until ? `, good through ${shortDate(live!.until)}` : ""}. {what}, they can't get it anymore, even with the email.
      {waiting > 0 && <span className="mt-2 block">{people(waiting)} still waiting for the email won't get it.</span>}
      <span className="mt-2 block text-ink-soft">Bonus cards customers already have still work.</span>
    </>,
    tick: "I understand: people were promised this bonus", stay: true, danger: true, no: "Keep the offer",
  });
  const turnOn = async () => {
    if (!(x > 0 && y > 0) || (await ask({
      title: live ? "Save this bonus offer?" : "Turn on this bonus offer?",
      body: <>{offerWords(x, y)} in gift cards{audience === "list" ? ", for the email list only" : ", for everyone"}{until ? `, through ${shortDate(until)}` : ", until you turn it off"}.{live && sent > 0 && <span className="mt-2 block">You already emailed {people(sent)} about this offer as it was.</span>}</>,
      yes: live ? "Yes, save it" : "Yes, turn it on",
    }))) run({ action: "bonus", on: true, spend: x, bonus: y, until, from, through, audience });
  };
  const turnOff = async () => {
    if (await ask({ title: "Turn off the bonus offer?", yes: "Yes, turn it off", ...(sent ? promised("Once it's off") : { body: "Gift cards are sold without a bonus from now on. Bonus cards customers already have still work." }) })) run({ action: "bonus", on: false });
  };
  const reset = async () => {
    if (await ask({
      title: live ? "Reset a bonus that's on now?" : "Reset the bonus offer?", yes: "Yes, reset it",
      ...(live && sent ? promised("Once it's reset") : {
        no: "Cancel",
        body: <>{live ? "The offer turns off, and its" : "Its"} amounts and dates are cleared, so you can start a new one.{waiting > 0 && ` The email waiting to go to ${people(waiting)} won't be sent.`} Bonus cards customers already have still work.</>,
      }),
    })) run({ action: "bonus.reset", ...(live && sent ? { sure: true } : {}) });
  };
  const legend = "m-0 mt-5 mb-2 text-[0.95rem] font-semibold text-ink";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 room-xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] room-xl:items-start">
    <Card title="Bonus offer" hint={live
      ? `On${live.audience === "list" ? " for the email list" : ""}: ${cash(live.bonus)} bonus for every ${cash(live.spend)}${live.until ? `, through ${shortDate(live.until)}` : ""}.${live.from || live.through ? ` The bonus card works ${goodDates(live.from ?? "", live.through ?? "")}.` : ""}`
      : over ? `Ended ${shortDate(set!.until)}. Gift cards are sold without a bonus.` : "Off: gift cards are sold without a bonus."}>
      <div className={pairs}>
        <div><Label htmlFor="gc-bonus-spend">For every ($)</Label><input id="gc-bonus-spend" inputMode="numeric" value={spend} onChange={(e) => setSpend(e.target.value.replace(/\D/g, "").slice(0, 3))} className={fieldClass} /></div>
        <div><Label htmlFor="gc-bonus-amount">Bonus ($)</Label><input id="gc-bonus-amount" inputMode="numeric" value={bonus} onChange={(e) => setBonus(e.target.value.replace(/\D/g, "").slice(0, 3))} className={fieldClass} /></div>
      </div>
      {examples && <p className="m-0 mt-2 text-[0.9rem] text-ink-soft">{examples}, on one bonus card.</p>}
      <div className="mt-4 max-w-[16rem]"><Label htmlFor="gc-bonus-until" extra="optional">Last day of the offer</Label><input id="gc-bonus-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={fieldClass} /></div>
      <p className="m-0 mt-2 text-[0.9rem] text-ink-soft">After this day the bonus turns itself off. With no last day, it runs until you turn it off.</p>

      <p className={cn(legend, "flex items-baseline justify-between gap-3")}>When the bonus card can be used <span aria-hidden="true" className="text-[0.8rem] font-normal text-ink-soft">optional</span></p>
      <div className={pairs}>
        <div><Label htmlFor="gc-bonus-from">First day</Label><input id="gc-bonus-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={fieldClass} /></div>
        <div><Label htmlFor="gc-bonus-through">Expires after</Label><input id="gc-bonus-through" type="date" value={through} onChange={(e) => setThrough(e.target.value)} className={fieldClass} /></div>
      </div>
      <p className="m-0 mt-2 text-[0.9rem] text-ink-soft">Only the free bonus card has these dates, and they show in capitals by its code. The gift card the customer pays for never expires.</p>

      <p className={legend}>Who gets it</p>
      <Choice label="Who gets the bonus" options={[{ value: "all" as const, label: "Everyone" }, { value: "list" as const, label: "Email list only" }]} value={audience} onChange={setAudience} />
      <p className="m-0 mt-2 text-[0.9rem] text-ink-soft">{audience === "list"
        ? "Online only, one per subscriber. They get it by buying with the email address that's on your list. The gift card page mentions it only to people who open the link in your promo email. Send it from Promos: choose \"Gift card bonus\"."
        : "It shows on the gift card page, and comes with cards sold at the counter."}</p>
      {live?.audience === "list" && s.bonusLink && <p className="m-0 mt-2 text-[0.9rem] break-all text-ink-soft">The link: <span className="select-all text-ink">{s.bonusLink}</span></p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Btn kind="gold" disabled={busy} onClick={turnOn}>{live ? "Save" : "Turn it on"}</Btn>
        {live && <Btn kind="light" disabled={busy} onClick={turnOff}>Turn it off</Btn>}
      </div>
      {set && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 pt-4">
          <p className="m-0 min-w-0 flex-1 basis-60 text-[0.94rem] text-ink-soft">
            {sent ? `Emailed to ${people(sent)}${mail?.last ? `, last on ${day(mail.last)}` : ""}.` : waiting ? `An email about it is waiting to go to ${people(waiting)}.` : "No email has gone out about this offer."} Reset clears it all, to start a new one.
          </p>
          <Btn kind="danger" disabled={busy} onClick={reset}>Reset the offer</Btn>
        </div>
      )}
    </Card>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {s.bonusResults && set && <Results r={s.bonusResults} on={!!live} />}
        <Preview s={s} x={x} y={y} until={until} from={from} through={through} audience={audience} />
      </div>
    </div>
  );
}

/** What the offer has brought in since it began */
function Results({ r, on }: { r: NonNullable<GiftScreen["bonusResults"]>; on: boolean }) {
  const tiles: [string, string, string][] = [
    ["Gift cards sold", String(r.sold), `${priceText(r.soldAmount)} in all`],
    ["Bonus cards given", String(r.cards), `${priceText(r.given)} in all`],
    ["Spent from them", priceText(r.used), r.given ? `of ${priceText(r.given)}` : "none given yet"],
  ];
  return (
    <Card title={on ? "How it's doing" : "How it did"} hint={`Since the offer began, ${shortDate(r.since)}.`}>
      <dl className="m-0 grid grid-cols-3 gap-3">
        {tiles.map(([k, v, note]) => (
          <div key={k} className="flex min-w-0 flex-col">
            <dt className="text-[0.92rem] leading-snug text-ink-soft">{k}</dt>
            <dd className="m-0 mt-auto pt-1 text-[1.6rem] leading-none font-semibold text-ink tabular-nums">{v}<span className="mt-1 block text-[0.88rem] leading-snug font-normal text-ink-soft">{note}</span></dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** The offer as it's typed: both cards, the words on the gift card page, and its days on a line */
function Preview({ s, x, y, until, from, through, audience }: { s: GiftScreen; x: number; y: number; until: string; from: string; through: string; audience: "all" | "list" }) {
  if (!(x > 0 && y > 0)) return null;
  const good = goodDates(from, through);
  return (
    <Card title="What customers see" hint={audience === "list" ? "On the gift card page, for people who come from your email." : "On the gift card page, as you type it here."}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
        <div className="mx-auto w-full max-w-[16rem]"><CardWithBonus bonus={y}><GiftArt amount={x} className="shadow-[0_18px_34px_-20px_rgb(28_22_18/.9)]" /></CardWithBonus></div>
        <p className="m-0 rounded-xl border border-gold/50 bg-gold/12 px-4 py-3 text-[1rem] leading-relaxed text-ink">
          <strong>{audience === "list" ? "For our email list:" : "Bonus:"}</strong> get a {priceText(y)} bonus for every {priceText(x)}, on a bonus card for yourself{until ? `. Buy by ${longDate(until)}` : ""}.{good && ` The bonus card can be used ${good}.${through ? " The gift card you buy never expires." : ""}`}{audience === "list" && " One per person: use the email address our email came to."}
        </p>
      </div>
      <Days today={s.today} until={until} from={from} through={through} />
    </Card>
  );
}

const WEEK = 7 * 864e5;
/** Two bars on one line of days: when they can buy, and when the bonus card works. One without an end fades out. */
function Days({ today, until, from, through }: { today: string; until: string; from: string; through: string }) {
  const at = (ymd: string) => Date.parse(ymd + "T12:00:00Z");
  const start = at(today), last = Math.max(start + 2 * WEEK, ...[until, from, through].filter(Boolean).map(at));
  const end = until && through ? last : last + Math.max(2 * WEEK, (last - start) * 0.3); // room for a bar that goes on
  const x = (t: number) => Math.min(100, Math.max(0, ((t - start) / (end - start)) * 100));
  const bars = [
    { name: "Buy the gift card", words: until ? `today to ${shortDate(until)}` : "today, until you turn it off", a: start, b: until ? at(until) + 864e5 : end, open: !until, cls: "bg-ink" },
    { name: "Use the bonus card", words: from || through ? `${from ? shortDate(from) : "right away"}${through ? ` to ${shortDate(through)}` : " on"}` : "any day", a: from ? Math.max(start, at(from)) : start, b: through ? at(through) + 864e5 : end, open: !through, cls: "bg-gold" },
  ];
  return (
    <ul aria-label="The offer's days" className="m-0 mt-5 grid list-none grid-cols-[minmax(0,1fr)] gap-3 border-t border-ink/10 p-0 pt-4">
      {bars.map((b) => (
        <li key={b.name}>
          <p className="m-0 flex flex-wrap items-baseline justify-between gap-x-3 text-[0.96rem]"><strong className="font-semibold text-ink">{b.name}</strong><span className="text-ink-soft">{b.words}</span></p>
          <span aria-hidden="true" className="relative mt-1.5 block h-3 overflow-hidden rounded-full bg-paper-2">
            <span className={cn("absolute inset-y-0 rounded-full", b.cls, b.open && "rounded-r-none [mask-image:linear-gradient(90deg,#000_60%,transparent)]")} style={{ left: `${x(b.a)}%`, width: `${Math.max(2, x(b.b) - x(b.a))}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}
