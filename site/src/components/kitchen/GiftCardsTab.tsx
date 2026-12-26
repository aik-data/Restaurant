/*
 * The Gift cards tab (both views; worker/src/giftcards.js checks every change):
 *   - Look up a code: the card opens over the page (as does a code tapped in any list). Dining in: take an amount (and the tip) off it, then close
 *     the check on Clover with External Gift Card (Clover's own tender). Undo works the same night.
 *   - Owners: sold at the counter (ring up the "Gift card" item on Clover first, then make the
 *     card here, with the customer's name, after a "Yes, make it": shown on screen, emailed if they want).
 *   - Today: every use and sale, and the totals to match Clover's (it starts fresh at midnight;
 *     the owners can step back to earlier days).
 *   - Owners: give a card (with why), cash out a card under $10, void one, email it again,
 *     every card's activity, and the cards with money on them (5 at first; used-up ones on request).
 */
import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { IconArrowBackUp, IconChevronLeft, IconChevronRight, IconGift, IconSearch } from "@tabler/icons-react";
import { fetchGiftCards, giftAct, SignedOut, type GiftActivityKind, type GiftCard, type GiftScreen, type GiftUse, type GiftView } from "./api";
import { Btn, Card, Choice, Dialog, fieldClass, Label, ShowMore, SubTabs, useSection } from "./ui";
import { ask } from "./confirm";
import { bonusFor, goodDates, normalizeCode } from "@/lib/giftcards.js";
import { addDays } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";

type Props = { token: string; owner: boolean; say: (kind: "ok" | "err", text: string) => void; onSignedOut: (why?: string) => void };

const cash = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" });
/** What staff tap on Clover for a check paid with a gift card, until the screen says (GiftScreen.tender) */
const TENDER = "External Gift Card";
const end = (code: string) => `PF-…-${code.slice(-4)}`;
const SOURCE = { online: "Bought online", counter: "Sold at the counter", comp: "Given by the owners", bonus: "Bonus card" };

export default function GiftCardsTab({ token, owner, say, onSignedOut }: Props) {
  const [s, setS] = useState<GiftScreen | null>(null);
  const [section, setSection] = useSection("gifts", ["use", "all", "bonus"] as const, "use");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [popCard, setPopCard] = useState<GiftCard | null>(null);
  const [popup, setPopup] = useState(false); // a card looked up, or tapped in a list, shows over the page
  const inPopup = useRef(false);
  const closePopup = useCallback(() => { inPopup.current = false; setPopup(false); setPopCard(null); }, []);
  const [q, setQ] = useState("");
  const [made, setMade] = useState<GiftCard | null>(null);
  const [madeBonus, setMadeBonus] = useState<{ code: string; amount: number } | null>(null);
  const [view, setView] = useState<GiftView>({});

  const failed = useCallback((e: unknown) => {
    if (e instanceof SignedOut) onSignedOut(e.message);
    else say("err", e instanceof Error ? e.message : "That didn't work. Try again.");
  }, [onSignedOut, say]);

  const load = useCallback(async (search: string, v: GiftView) => {
    try {
      setS(await fetchGiftCards(token, search, v));
      setErr("");
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut(e.message);
      else setErr(e instanceof Error ? e.message : "Couldn't load the gift cards.");
    }
  }, [token, onSignedOut]);
  useEffect(() => { load("", {}); }, [load]);
  /** Shows another day, used-up cards, or more of the activity */
  const show = (change: GiftView) => { const v = { ...view, ...change }; setView(v); load(q, v); };

  /** An action; returns the screen (with done and card) or null */
  async function run(action: Record<string, unknown>): Promise<GiftScreen | null> {
    setBusy(true);
    try {
      const r = await giftAct(token, { ...action, q }, view);
      setS(r);
      if (r.card && inPopup.current) setPopCard(r.card);
      if (r.done) say("ok", r.done);
      return r;
    } catch (e) {
      failed(e);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function lookup(e?: FormEvent, raw = code) {
    e?.preventDefault();
    const k = normalizeCode(raw);
    if (!k) { say("err", "That code isn't right. It looks like PF-XXXX-XXXX-XXXX."); return; }
    setCode(k);
    await open(k, true);
  }

  /**
   * A code looked up or tapped in a list: the card opens over the page, right where you are.
   * Looked up, the pop-up waits until the card is found (a wrong code just says so).
   */
  async function open(k: string, wait = false) {
    inPopup.current = true;
    setPopCard(null);
    if (!wait) setPopup(true);
    const r = await run({ action: "lookup", code: k });
    if (r?.card) setPopup(true);
    else closePopup();
  }

  if (!s) return <p className="mt-16 text-center text-ink-soft">{err || "Loading gift cards…"}</p>;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {owner && <SubTabs label="Gift cards" value={section} onChange={setSection} options={[{ value: "use", label: "Use or sell" }, { value: "all", label: "All cards" }, { value: "bonus", label: "Bonus offer" }]} />}
      {owner && section === "all" ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2 lg:items-start">
          <AllCards s={s} q={q} setQ={setQ} onSearch={() => load(q, view)} onOpen={open} onShow={show} />
          <Activity s={s} busy={busy} onOpen={open} onShow={show} />
        </div>
      ) : owner && section === "bonus" ? <div className="max-w-[720px]"><BonusOffer key={s.bonusSetting?.run ?? "none"} s={s} busy={busy} run={run} /></div> : (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2 lg:items-start">
      <div className="grid gap-4">
        <Card title="Look up a gift card" hint="Type the code from the customer's email. The card opens over the page.">
          <form onSubmit={lookup} className="flex gap-2">
            <label htmlFor="gc-code" className="sr-only">Gift card code</label>
            <input id="gc-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="PF-XXXX-XXXX-XXXX" autoComplete="off" autoCapitalize="characters" spellCheck={false} className={cn(fieldClass, "font-mono tracking-[0.06em]")} />
            <Btn type="submit" className="shrink-0 whitespace-nowrap" disabled={busy}><IconSearch size={18} aria-hidden="true" /> Look up</Btn>
          </form>
        </Card>
        {owner && <SellCard s={s} owner={owner} busy={busy} run={run} onMade={(c, b) => { setMade(c); setMadeBonus(b ?? null); }} />}
        {made && (
          <Card title="The new gift card">
            <p className="m-0 text-[0.9rem] text-ink-soft">Give the customer this code (it's also in their email if you entered one):</p>
            <p className="m-0 mt-3 rounded-xl bg-ink px-4 py-4 text-center font-mono text-[1.6rem] font-bold tracking-[0.08em] text-gold select-all">{made.code}</p>
            <p className="m-0 mt-2 text-center text-ink-soft">{cash(made.amount)}</p>
            {madeBonus && (<>
              <p className="m-0 mt-4 text-[0.9rem] text-ink-soft">And the {cash(madeBonus.amount)} bonus card, for the customer to keep:</p>
              <p className="m-0 mt-2 rounded-xl bg-gold/20 px-4 py-3 text-center font-mono text-[1.25rem] font-bold tracking-[0.08em] select-all">{madeBonus.code}</p>
            </>)}
          </Card>
        )}
      </div>
      <div className="grid gap-4">
        {owner && !!s.needsVoid?.length && (
          <Card title="Void on Clover" hint="These orders were cancelled, but Clover wouldn't remove their Gift card payment. Void each one on Clover (Orders), then tap Done.">
            <ul className="m-0 list-none p-0">
              {s.needsVoid.map((n) => (
                <li key={n.id} className="flex items-center justify-between gap-3 border-t border-ink/10 py-2.5 first:border-t-0">
                  <span className="min-w-0"><strong>{n.number}</strong> · {n.name}<span className="block text-[0.84rem] text-ink-soft">{cash(n.amount)} Gift card payment · card {n.end}</span></span>
                  <Btn kind="light" disabled={busy} onClick={async () => { if (await ask({ title: `Did you void ${n.number} on Clover?`, body: `It comes off this list, as if the ${cash(n.amount)} Gift card payment is gone.`, yes: "Yes, it's voided", no: "Not yet" })) run({ action: "cloverVoided", id: n.id }); }} aria-label={`Done: voided ${n.number} on Clover`}>Done</Btn>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <DayCard s={s} owner={owner} busy={busy} run={run} onOpen={open} onShow={show} />
      </div>
    </div>
      )}
      {popup && (
        <Dialog title={popCard ? `Gift card ${end(popCard.code)}` : "Gift card"} onClose={closePopup}>
          {popCard ? <CardView card={popCard} owner={owner} busy={busy} run={run} tender={s.tender || TENDER} /> : <p className="m-0 text-ink-soft">Loading…</p>}
        </Dialog>
      )}
    </div>
  );
}


const undoUse = async (u: GiftUse, run: (a: Record<string, unknown>) => Promise<GiftScreen | null>) => {
  if (await ask({ title: `Put ${cash(Math.abs(u.amount) + u.tip)} back on the card?`, body: "As if it wasn't used. If the check was closed on Clover, fix it there too.", yes: "Yes, put it back" })) run({ action: "undo", id: u.id });
};

/** A card looked up: its balance; use it (dining in); the owners' cash out, void, email again */
function CardView({ card, owner, busy, run, tender }: { card: GiftCard; owner: boolean; busy: boolean; run: (a: Record<string, unknown>) => Promise<GiftScreen | null>; tender: string }) {
  const [amount, setAmount] = useState("");
  const [tip, setTip] = useState("");
  const [note, setNote] = useState("");
  const [why, setWhy] = useState("");
  const [email, setEmail] = useState("");
  const [voiding, setVoiding] = useState(false);
  const [refunding, setRefunding] = useState<0 | 1 | 2>(0); // the reason, then "can't be undone"
  const [refundWhy, setRefundWhy] = useState("");
  const active = card.status === "active";
  const refund = async () => {
    const r = await run({ action: "refund", code: card.code, note: refundWhy, amount: card.balance });
    setRefunding(0);
    if (r) setRefundWhy("");
  };
  const buyer = card.buyer_name || "the buyer";
  const use = async (a: number, t: number) => {
    if (!(await ask({ title: `Take ${cash(a + t)} off this gift card?`, body: <>{t > 0 ? `${cash(a)} and a ${cash(t)} tip. ` : ""}It leaves {cash(Math.max(0, card.balance - a - t))} on card {end(card.code)}.</>, yes: `Yes, take ${cash(a + t)}` }))) return;
    const r = await run({ action: "use", code: card.code, amount: a, tip: t, note });
    if (r) { setAmount(""); setTip(""); setNote(""); }
  };
  const a = Number(amount) || 0, t = Number(tip) || 0;
  return (
    <div className="mt-4 rounded-xl border border-ink/10 bg-paper/60 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 font-mono text-[0.95rem]">{card.code}</p>
          <p className="m-0 text-[0.84rem] text-ink-soft">{SOURCE[card.source]} {day(card.created_at)} · {cash(card.amount)}{card.to_name ? ` · for ${card.to_name}` : ""}{card.test ? " · TEST" : ""}</p>
        </div>
        <p className="m-0 text-right"><span className="block font-display text-[2.2rem] leading-none tabular-nums">{cash(card.balance)}</span><span className="text-[0.8rem] text-ink-soft">{active ? "left" : card.refunded ? `refunded ${cash(card.refunded)}` : "voided"}</span></p>
      </div>
      {active && card.good && <p className={cn("m-0 mt-3 text-[0.9rem]", card.closed ? "font-semibold text-tomato" : "text-ink-soft")}>{card.closed || `Works ${card.good}.`}</p>}
      {active && card.balance > 0 && !card.closed && (
        <div className="mt-4 grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div><Label htmlFor="gc-amount">Check amount</Label><input id="gc-amount" type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={fieldClass} placeholder="0.00" /></div>
            <div><Label htmlFor="gc-tip">Tip</Label><input id="gc-tip" type="number" inputMode="decimal" min={0} step="0.01" value={tip} onChange={(e) => setTip(e.target.value)} className={fieldClass} placeholder="0.00" /></div>
          </div>
          <div><Label htmlFor="gc-note" extra="optional">Table or check</Label><input id="gc-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} className={fieldClass} placeholder="Table 4" /></div>
          <div className="flex flex-wrap gap-2">
            <Btn kind="gold" disabled={busy || a + t <= 0 || a + t > card.balance} onClick={() => use(a, t)}>Take {cash(a + t)} off the card</Btn>
            <Btn kind="light" disabled={busy} onClick={() => use(card.balance, 0)}>Use all {cash(card.balance)}</Btn>
          </div>
          {a + t > card.balance && <p className="m-0 text-[0.9rem] text-tomato">The card only has {cash(card.balance)}. Use all of it and take the rest by another payment.</p>}
          <p className="m-0 text-[0.84rem] text-ink-soft">Then close the check on Clover with <strong className="font-semibold text-ink">{tender}</strong> for the same amount.</p>
        </div>
      )}
      {card.uses && card.uses.length > 0 && (
        <ul className="m-0 mt-4 list-none border-t border-ink/10 p-0 pt-2 text-[0.9rem]">
          {card.uses.map((u) => (
            <li key={u.id} className={cn("flex items-center justify-between gap-3 py-1.5", u.undone && "text-ink-soft line-through")}>
              <span>{day(u.at)} {clock(u.at)} · {u.label}{u.note ? ` · ${u.note}` : ""}{u.who ? ` · ${u.who}` : ""}</span>
              <span className="flex shrink-0 items-center gap-2 tabular-nums">
                {u.amount < 0 ? "−" : "+"}{cash(Math.abs(u.amount) + (u.amount < 0 ? u.tip : 0))}
                {u.canUndo && <Btn kind="ghost" className="min-h-8 px-2" disabled={busy} onClick={() => undoUse(u, run)}><IconArrowBackUp size={16} aria-hidden="true" /> Undo</Btn>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {owner && (
        <div className="mt-4 grid gap-3 border-t border-ink/10 pt-4">
          {card.buyer_name || card.buyer_email ? <p className="m-0 text-[0.9rem] text-ink-soft">Bought by {card.buyer_name || "—"}{card.buyer_email ? ` (${card.buyer_email})` : ""}{card.to_email ? `; for ${card.to_name} (${card.to_email})` : ""}{card.send_on ? `; sends ${card.send_on}` : ""}{card.sent_at ? `; emailed ${day(card.sent_at)}` : ""}{card.send_error ? `; email failed: ${card.send_error}` : ""}{card.note ? `; ${card.note}` : ""}</p> : null}
          {active && card.cashOut && <Btn kind="light" disabled={busy} onClick={async () => { if (await ask({ title: `Cash out ${cash(card.balance)}?`, body: "Give the customer that much in cash. The card is empty after.", yes: "Yes, cash it out" })) run({ action: "cashOut", code: card.code }); }}>Cash out {cash(card.balance)}</Btn>}
          {active && (
            <div className="flex gap-2">
              <label htmlFor="gc-email" className="sr-only">Email address</label>
              <input id="gc-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={card.to_email || card.buyer_email || "Email address"} className={fieldClass} />
              <Btn kind="light" disabled={busy} onClick={async () => { const to = email.trim() || card.to_email || card.buyer_email; if (!to || (await ask({ title: "Email this gift card?", body: <>The code goes to <strong className="break-all">{to}</strong> right away. Whoever has the code can spend it.</>, yes: "Yes, email it" }))) run({ action: "send", code: card.code, email }); }}>Email it</Btn>
            </div>
          )}
          {card.refundable && <Btn kind="danger" disabled={busy} onClick={() => setRefunding(1)}>Void and refund {cash(card.balance)}…</Btn>}
          {active && !voiding && <Btn kind="danger" disabled={busy} onClick={() => setVoiding(true)}>Void this card…</Btn>}
          {active && voiding && (
            <div className="grid gap-2">
              <Label htmlFor="gc-why">Why void it?</Label>
              <input id="gc-why" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Lost, refunded, misused…" className={fieldClass} />
              <div className="flex gap-2">
                <Btn kind="danger" disabled={busy || !why.trim()} onClick={async () => { if ((await ask({ title: `Void gift card ${end(card.code)}?`, body: `The ${cash(card.balance)} left on it is gone, and the code stops working right away.`, yes: "Yes, void it", no: "Keep the card", danger: true })) && (await run({ action: "void", code: card.code, note: why }))) setVoiding(false); }}>Void it ({cash(card.balance)} left)</Btn>
                <Btn kind="ghost" onClick={() => setVoiding(false)}>Keep it</Btn>
              </div>
            </div>
          )}
        </div>
      )}
      {refunding === 1 && (
        <Dialog title={`Refund gift card ${end(card.code)}?`} onClose={() => setRefunding(0)}>
          <p className="m-0">The card is voided, and the {cash(card.balance)} left on it goes back to {buyer}'s card through Clover{card.balance < card.amount ? ` (it was ${cash(card.amount)}; ${cash(card.amount - card.balance)} was used)` : ""}.</p>
          <div className="mt-4"><Label htmlFor="gc-refund-why">Why refund it?</Label><input id="gc-refund-why" value={refundWhy} onChange={(e) => setRefundWhy(e.target.value)} placeholder="Customer asked, bought by mistake…" className={fieldClass} /></div>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Btn kind="light" onClick={() => setRefunding(0)}>Keep the card</Btn>
            <Btn kind="danger" disabled={!refundWhy.trim()} onClick={() => setRefunding(2)}>Next</Btn>
          </div>
        </Dialog>
      )}
      {refunding === 2 && (
        <Dialog title="Are you sure?" onClose={() => setRefunding(0)}>
          <p className="m-0">Refund <strong>{cash(card.balance)}</strong> to <strong>{buyer}</strong>{card.buyer_email ? ` (${card.buyer_email})` : ""} and void gift card <strong className="font-mono">{end(card.code)}</strong>?</p>
          <p className="m-0 mt-2 text-[0.9rem] text-tomato">This can't be undone: the code stops working right away.</p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Btn kind="light" onClick={() => setRefunding(0)}>No, keep it</Btn>
            <Btn kind="danger" disabled={busy} onClick={refund}>Yes, refund {cash(card.balance)}</Btn>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** Sold at the counter, or given: the owners only */
function SellCard({ s, owner, busy, run, onMade }: { s: GiftScreen; owner: boolean; busy: boolean; run: (a: Record<string, unknown>) => Promise<GiftScreen | null>; onMade: (c: GiftCard, bonus?: { code: string; amount: number }) => void }) {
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
  const extra = s.bonus && s.bonus.audience !== "list" ? bonusFor(s.bonus, amount, s.today) : 0;
  const go = async () => {
    setSure(false);
    const r = await run({ action: comp ? "comp" : "sell", amount, name, email, toName, toEmail, message, note });
    if (r?.card) { onMade(r.card, r.bonusCard); setName(""); setEmail(""); setToName(""); setToEmail(""); setMessage(""); setNote(""); }
  };
  const chip = (on: boolean) => cn("min-h-11 rounded-full border px-4 font-semibold tabular-nums", on ? "border-ink bg-ink text-cream" : "border-ink/20 bg-white text-ink");
  return (
    <Card title={comp ? "Give a gift card" : "Sell a gift card"} hint={comp ? "From the owners: no payment. Say why; it goes in the log." : "Ring up the \"Gift card\" item on Clover first and take the payment. Then make the card here."}
      action={owner ? <Btn kind="ghost" className="min-h-8 px-2 text-[0.9rem]" onClick={() => setComp(!comp)}>{comp ? "Sell one instead" : "Give one instead"}</Btn> : undefined}>
      <div className="flex flex-wrap gap-2">
        {s.amounts.map((a) => <button key={a} type="button" className={chip(pick === a)} onClick={() => setPick(a)}>${a}</button>)}
        <button type="button" className={chip(pick === "other")} onClick={() => setPick("other")}>Other</button>
      </div>
      {pick === "other" && <div className="mt-3 max-w-[12rem]"><Label htmlFor="gc-other">Amount (${s.min}–${s.max})</Label><input id="gc-other" inputMode="numeric" value={other} onChange={(e) => setOther(e.target.value.replace(/\D/g, "").slice(0, 3))} className={fieldClass} /></div>}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="gc-buyer">{comp ? "Their name" : "Customer's name"}</Label><input id="gc-buyer" value={comp ? toName : name} onChange={(e) => (comp ? setToName : setName)(e.target.value)} className={fieldClass} /></div>
        <div><Label htmlFor="gc-buyer-email" extra="optional">Email it to</Label><input id="gc-buyer-email" type="email" value={comp ? toEmail : email} onChange={(e) => (comp ? setToEmail : setEmail)(e.target.value)} className={fieldClass} /></div>
        {!comp && <div><Label htmlFor="gc-to" extra="optional">It's for</Label><input id="gc-to" value={toName} onChange={(e) => setToName(e.target.value)} className={fieldClass} /></div>}
        {!comp && <div><Label htmlFor="gc-to-email" extra="optional">Their email</Label><input id="gc-to-email" type="email" value={toEmail} onChange={(e) => setToEmail(e.target.value)} className={fieldClass} /></div>}
      </div>
      <div className="mt-3"><Label htmlFor="gc-message" extra="optional">Message on the email</Label><input id="gc-message" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={300} className={fieldClass} /></div>
      {comp && <div className="mt-3"><Label htmlFor="gc-why-comp">Why</Label><input id="gc-why-comp" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Sorry about the wait on Friday" className={fieldClass} /></div>}
      {!comp && extra > 0 && <p className="m-0 mt-3 rounded-lg bg-gold/15 px-3 py-2 text-[0.9rem]">Comes with a {cash(extra)} bonus card for the customer (the owners' offer).</p>}
      <Btn kind="gold" className="mt-4" disabled={busy || !(amount >= s.min && amount <= s.max) || !who || (comp && !note.trim())} onClick={() => setSure(true)}>
        <IconGift size={18} aria-hidden="true" /> {comp ? `Give a $${amount || 0} card` : `Sold: make a $${amount || 0} card`}
      </Btn>
      {!who && <p className="m-0 mt-2 text-[0.9rem] text-ink-soft">Type {comp ? "their" : "the customer's"} name first.</p>}
      {sure && (
        <Dialog title={comp ? `Give a ${cash(amount)} gift card?` : `Make a ${cash(amount)} gift card?`} onClose={() => setSure(false)}>
          <p className="m-0">
            {comp
              ? <>A {cash(amount)} card for <strong>{who}</strong>, from the owners, with no payment. Why: {note.trim()}</>
              : <>A {cash(amount)} card for <strong>{who}</strong>. Only if Clover already took the {cash(amount)} payment for the "Gift card" item.</>}
          </p>
          {(comp ? toEmail : email || toEmail) && <p className="m-0 mt-2 text-[0.9rem] text-ink-soft">It's emailed to {comp ? toEmail : [email, toEmail].filter(Boolean).join(" and ")}.</p>}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Btn kind="light" onClick={() => setSure(false)}>Go back</Btn>
            <Btn kind="gold" disabled={busy} onClick={go}><IconGift size={18} aria-hidden="true" /> {comp ? "Yes, give it" : "Yes, make it"}</Btn>
          </div>
        </Dialog>
      )}
    </Card>
  );
}

/** Tonight's gift card activity and totals, to match Clover's External Gift Card tender and Gift card item */
const LONG = (ymd: string) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const USE_AMOUNT = (u: GiftUse) => `${u.amount < 0 ? "−" : "+"}${cash(Math.abs(u.amount) + (u.amount < 0 ? u.tip : 0))}`;

/** One use or sale in a list: the code opens the card */
function UseRow({ u, busy, run, onOpen, withDay }: { u: GiftUse; busy?: boolean; run?: (a: Record<string, unknown>) => Promise<GiftScreen | null>; onOpen: (code: string) => void; withDay?: boolean }) {
  return (
    <li className={cn("flex items-center justify-between gap-3 py-1.5", u.undone && "text-ink-soft line-through")}>
      <span className="min-w-0">
        {withDay ? `${day(u.at)} ` : ""}{clock(u.at)} · {u.code ? <button type="button" onClick={() => onOpen(u.code!)} className="cursor-pointer bg-transparent p-0 font-mono text-gold-ink underline decoration-gold/50 underline-offset-2" aria-label={`Open gift card ${u.end}`}>{u.end}</button> : null} · {u.label}{u.note ? ` · ${u.note}` : ""}{u.who ? ` · ${u.who}` : ""}
      </span>
      <span className="flex shrink-0 items-center gap-2 tabular-nums">
        {USE_AMOUNT(u)}
        {u.canUndo && run && <Btn kind="ghost" className="min-h-8 px-2" disabled={busy} onClick={() => undoUse(u, run)}><IconArrowBackUp size={16} aria-hidden="true" /> Undo</Btn>}
      </span>
    </li>
  );
}

/** A day's uses and sales, and the totals to match Clover's closeout. Today by default; the owners can go back a day at a time. */
function DayCard({ s, owner, busy, run, onOpen, onShow }: { s: GiftScreen; owner: boolean; busy: boolean; run: (a: Record<string, unknown>) => Promise<GiftScreen | null>; onOpen: (code: string) => void; onShow: (v: GiftView) => void }) {
  const t = s.totals;
  const isToday = s.day === s.today;
  const tender = s.tender || TENDER;
  const rows: [string, number][] = [[`Dining in (${tender} on Clover)`, t.dineIn + t.dineInTips], ["  of which tips", t.dineInTips], ["Sold at the counter", t.soldCounter], ["Sold online", t.sold - t.soldCounter], ["Spent on online orders", t.online], ["Given by the owners", t.comps], ["Cashed out", t.cashOut]];
  const go = (n: number) => onShow({ date: addDays(s.day, n) });
  return (
    <Card
      title={isToday ? "Today" : LONG(s.day)}
      hint={isToday ? `Starts fresh each day at midnight. Dining in should match ${tender} on Clover's closeout; sold at the counter, the Gift card item.` : "An earlier day. Every card's full history is under All activity."}
      action={owner ? (
        <span className="flex items-center gap-1">
          <Btn kind="ghost" className="min-h-9 px-2" aria-label="The day before" onClick={() => go(-1)}><IconChevronLeft size={18} aria-hidden="true" /></Btn>
          {!isToday && <Btn kind="ghost" className="min-h-9 px-2 text-[0.9rem]" onClick={() => onShow({ date: "" })}>Today</Btn>}
          <Btn kind="ghost" className="min-h-9 px-2" aria-label="The day after" disabled={isToday} onClick={() => go(1)}><IconChevronRight size={18} aria-hidden="true" /></Btn>
        </span>
      ) : undefined}
    >
      <dl className="m-0 grid grid-cols-[1fr_auto] gap-y-1 text-[0.92rem]">
        {rows.filter(([, v], i) => i === 0 || v).map(([k, v]) => (<Fragment key={k}><dt className={cn(k.startsWith("  ") ? "pl-4 text-ink-soft" : "")}>{k.trim()}</dt><dd className="m-0 text-right tabular-nums">{cash(v)}</dd></Fragment>))}
      </dl>
      {s.tonight.length > 0
        ? <ShowMore key={s.day} items={s.tonight} first={10}>{(list) => <ul className="m-0 mt-4 list-none border-t border-ink/10 p-0 pt-2 text-[0.9rem]">{list.map((u) => <UseRow key={u.id} u={u} busy={busy} run={run} onOpen={onOpen} />)}</ul>}</ShowMore>
        : <p className="m-0 mt-4 border-t border-ink/10 pt-3 text-[0.9rem] text-ink-soft">Nothing on gift cards {isToday ? "yet today" : "that day"}.</p>}
    </Card>
  );
}

const KIND_FILTERS: { value: GiftActivityKind; label: string }[] = [
  { value: "all", label: "All" }, { value: "sold", label: "Sold" }, { value: "given", label: "Given" }, { value: "used", label: "Used" },
  { value: "back", label: "Put back / undone" }, { value: "cashout", label: "Cashed out" }, { value: "void", label: "Voided / refunded" },
];

/** The owners: everything that ever happened on any gift card, newest first */
function Activity({ s, busy, onOpen, onShow }: { s: GiftScreen; busy: boolean; onOpen: (code: string) => void; onShow: (v: GiftView) => void }) {
  const kind = s.activityKind || "all";
  const list = s.activity || [];
  return (
    <Card title="All activity" hint="Every gift card: sold, given, used, put back, cashed out and voided. Tap a code to open its card.">
      <div role="radiogroup" aria-label="Show" className="mb-3 flex flex-wrap gap-1.5">
        {KIND_FILTERS.map((f) => (
          <button key={f.value} type="button" role="radio" aria-checked={kind === f.value} onClick={() => onShow({ kind: f.value, limit: 0 })}
            className={cn("min-h-9 cursor-pointer rounded-full border px-3 text-[0.9rem] font-semibold", kind === f.value ? "border-ink bg-ink text-cream" : "border-ink/20 bg-white text-ink")}>{f.label}</button>
        ))}
      </div>
      {list.length
        ? <ul className="m-0 list-none p-0 text-[0.9rem]">{list.map((u) => <UseRow key={u.id} u={u} onOpen={onOpen} withDay />)}</ul>
        : <p className="m-0 text-ink-soft">Nothing here yet.</p>}
      {s.activityMore && <Btn kind="light" className="mt-3" disabled={busy} onClick={() => onShow({ limit: (s.activityLimit || 25) + 25 })}>Show more</Btn>}
    </Card>
  );
}

const FIRST_CARDS = 5;

/** The owners: cards with money on them (5 at first), search, and the used-up and voided ones on request */
function AllCards({ s, q, setQ, onSearch, onOpen, onShow }: { s: GiftScreen; q: string; setQ: (v: string) => void; onSearch: () => void; onOpen: (code: string) => void; onShow: (v: GiftView) => void }) {
  const [more, setMore] = useState(false);
  const cards = s.cards || [];
  const shown = more || s.q ? cards : cards.slice(0, FIRST_CARDS);
  return (
    <Card title="All gift cards" hint={s.outstanding ? `${s.outstanding.cards} card${s.outstanding.cards === 1 ? "" : "s"} with ${cash(s.outstanding.balance)} still on them (what the restaurant owes in meals).` : undefined}>
      <form onSubmit={(e) => { e.preventDefault(); onSearch(); }} className="mb-3 flex gap-2">
        <label htmlFor="gc-search" className="sr-only">Search gift cards</label>
        <input id="gc-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or the code's last 4" className={fieldClass} />
        <Btn type="submit" kind="light">Search</Btn>
      </form>
      {!cards.length ? <p className="m-0 text-ink-soft">{s.q ? "No gift cards match." : s.all ? "No gift cards yet." : "No cards with money on them."}</p> : (
        <ul className="m-0 list-none p-0">
          {shown.map((c) => (
            <li key={c.code} className="border-t border-ink/10 first:border-t-0">
              <button type="button" onClick={() => onOpen(c.code)} className="flex w-full cursor-pointer items-center justify-between gap-3 bg-transparent py-2.5 text-left">
                <span className="min-w-0">
                  <span className="block font-mono text-[0.92rem]">{end(c.code)}{c.test && <span className="ml-2 rounded bg-gold/25 px-1.5 font-sans text-[0.8rem] font-semibold">TEST</span>}{c.status === "void" && <span className="ml-2 rounded bg-tomato/15 px-1.5 font-sans text-[0.8rem] font-semibold text-tomato">VOID</span>}</span>
                  <span className="block truncate text-[0.84rem] text-ink-soft">
                    {day(c.created_at)} · {c.to_name ? `for ${c.to_name}` : c.buyer_name || SOURCE[c.source]}
                    {c.closed ? ` · ${c.closed.includes("expired") ? "expired" : "not started yet"}` : ""}{c.send_on && !c.sent_at ? ` · sends ${c.send_on}` : ""}{c.send_error ? " · email failed" : ""}
                  </span>
                </span>
                <span className="shrink-0 text-right tabular-nums"><strong>{cash(c.balance)}</strong><span className="block text-[0.8rem] text-ink-soft">of {cash(c.amount)}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {!s.q && cards.length > FIRST_CARDS && <Btn kind="light" onClick={() => setMore(!more)}>{more ? "Show fewer" : `Show all ${cards.length}`}</Btn>}
        {!s.q && !!s.spentCount && <Btn kind="ghost" onClick={() => onShow({ all: !s.all })}>{s.all ? "Hide used-up and voided" : `Show used-up and voided (${s.spentCount})`}</Btn>}
      </div>
    </Card>
  );
}


/** The owners' bonus offer: $Y for every $X (on the gift card page and at the counter, or only for the email list) */
function BonusOffer({ s, busy, run }: { s: GiftScreen; busy: boolean; run: (a: Record<string, unknown>) => Promise<GiftScreen | null> }) {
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
      <strong>This changes a promotion that's running now.</strong> You emailed {people(sent)} about the {offerWords(live!.spend, live!.bonus)}{live!.until ? `, good through ${LONG(live!.until)}` : ""}. {what}, they can't get it anymore, even with the email.
      {waiting > 0 && <span className="mt-2 block">{people(waiting)} still waiting for the email won't get it.</span>}
      <span className="mt-2 block text-ink-soft">Bonus cards customers already have still work.</span>
    </>,
    tick: "I understand: people were promised this bonus", stay: true, danger: true, no: "Keep the offer",
  });
  const turnOn = async () => {
    if (!(x > 0 && y > 0) || (await ask({
      title: live ? "Save this bonus offer?" : "Turn on this bonus offer?",
      body: <>{offerWords(x, y)} in gift cards{audience === "list" ? ", for the email list only" : ", for everyone"}{until ? `, through ${LONG(until)}` : ", until you turn it off"}.{live && sent > 0 && <span className="mt-2 block">You already emailed {people(sent)} about this offer as it was.</span>}</>,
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
    <Card title="Bonus offer" hint={live
      ? `On${live.audience === "list" ? " for the email list" : ""}: ${cash(live.bonus)} bonus for every ${cash(live.spend)}${live.until ? `, through ${LONG(live.until)}` : ""}.${live.from || live.through ? ` The bonus card works ${goodDates(live.from ?? "", live.through ?? "")}.` : ""}`
      : over ? `Ended ${LONG(set!.until)}. Gift cards are sold without a bonus.` : "Off: gift cards are sold without a bonus."}>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="gc-bonus-spend">For every ($)</Label><input id="gc-bonus-spend" inputMode="numeric" value={spend} onChange={(e) => setSpend(e.target.value.replace(/\D/g, "").slice(0, 3))} className={fieldClass} /></div>
        <div><Label htmlFor="gc-bonus-amount">Bonus ($)</Label><input id="gc-bonus-amount" inputMode="numeric" value={bonus} onChange={(e) => setBonus(e.target.value.replace(/\D/g, "").slice(0, 3))} className={fieldClass} /></div>
      </div>
      {examples && <p className="m-0 mt-2 text-[0.9rem] text-ink-soft">{examples}, on one bonus card.</p>}
      <div className="mt-4 max-w-[16rem]"><Label htmlFor="gc-bonus-until" extra="optional">Last day of the offer</Label><input id="gc-bonus-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={fieldClass} /></div>
      <p className="m-0 mt-2 text-[0.9rem] text-ink-soft">After this day the bonus turns itself off. With no last day, it runs until you turn it off.</p>

      <p className={legend}>When the bonus card can be used</p>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="gc-bonus-from" extra="optional">First day</Label><input id="gc-bonus-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={fieldClass} /></div>
        <div><Label htmlFor="gc-bonus-through" extra="optional">Expires after</Label><input id="gc-bonus-through" type="date" value={through} onChange={(e) => setThrough(e.target.value)} className={fieldClass} /></div>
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
  );
}
