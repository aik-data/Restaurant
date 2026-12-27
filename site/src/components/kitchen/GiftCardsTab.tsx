/*
 * The Gift cards tab (both views; worker/src/giftcards.js checks every change):
 *   - Look up a code: the card opens over the page (as does a code tapped in any list). Dining in: take an amount (and the tip) off it, then close
 *     the check on Clover with External Gift Card (Clover's own tender). Undo works the same night.
 *   - Owners: sold at the counter (ring up the "Gift card" item on Clover first, then make the
 *     card here, with the customer's name, after a "Yes, make it": shown on screen, emailed if they want).
 *   - Today: every use and sale, and the totals to match Clover's (it starts fresh at midnight;
 *     the owners can step back to earlier days).
 *   - Owners: give a card (with why), cash out a card under $10, void one, email or print it again
 *     (selling and giving: GiftSell.tsx); every card and its activity (GiftCardsAll.tsx); the bonus
 *     offer (GiftBonus.tsx).
 */
import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { IconChevronLeft, IconChevronRight, IconPrinter, IconSearch } from "@tabler/icons-react";
import { fetchGiftCards, giftAct, SignedOut, type GiftCard, type GiftScreen, type GiftView } from "./api";
import { Btn, Card, Dialog, fieldClass, Label, pointOut, shortDate, ShowMore, SubTabs, useSection, pairs } from "./ui";
import { ask } from "./confirm";
import { clock, day, end, SOURCE, UndoUse, UseRow, type Run } from "./gift-ui";
import { giftPaper } from "./paper/GiftPaper";
import { priceText, printPaper } from "./print";
import GiftBonus from "./GiftBonus";
import GiftCardsAll, { CardRow } from "./GiftCardsAll";
import { Made, SellCard, type MadeCard } from "./GiftSell";
import { cash } from "@/lib/format";
import { normalizeCode } from "@/lib/giftcards.js";
import { addDays } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";

type Props = { token: string; owner: boolean; say: (kind: "ok" | "err", text: string) => void; onSignedOut: (why?: string) => void };

/** What staff tap on Clover for a check paid with a gift card, until the screen says (GiftScreen.tender) */
const TENDER = "External Gift Card";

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
  const [made, setMade] = useState<MadeCard | null>(null);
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
  /** Shows another day, another group of cards (out of any search), or more of the activity */
  const show = (change: GiftView) => { const v = { ...view, ...change }; setView(v); load(change.show ? "" : q, v); };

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
      {owner && section === "all" ? <GiftCardsAll s={s} q={q} setQ={setQ} busy={busy} onSearch={(x) => load(x, view)} onOpen={open} onShow={show} />
        : owner && section === "bonus" ? <GiftBonus key={s.bonusSetting?.run ?? "none"} s={s} busy={busy} run={run} /> : (
        <>
          <section className="k-hero grid gap-x-10 gap-y-4 rounded-2xl bg-char p-5 text-cream shadow-[var(--k-shadow)] room-md:p-6 room-lg:grid-cols-[minmax(0,1fr)_auto] room-lg:items-end">
            <div>
              <h2 className="m-0 font-sans text-[1.3rem] leading-snug font-semibold tracking-normal">Look up a gift card</h2>
              <p className="m-0 mt-1 text-[0.98rem] leading-snug text-cream/80">Type the code from the customer's email. The card opens over the page.</p>
              <form onSubmit={lookup} className="mt-4 flex max-w-[38rem] flex-wrap gap-2">
                <label htmlFor="gc-code" className="sr-only">Gift card code</label>
                <input id="gc-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="PF-XXXX-XXXX-XXXX" autoComplete="off" autoCapitalize="characters" spellCheck={false} className={cn(fieldClass, "h-14 min-w-0 flex-[1_1_16rem] border-transparent font-mono text-[max(16px,1.15rem)] tracking-[0.06em]")} />
                <Btn type="submit" kind="gold" className="min-h-14 shrink-0 whitespace-nowrap tight-sm:flex-1" disabled={busy}><IconSearch size={19} aria-hidden="true" /> Look up</Btn>
              </form>
            </div>
            {s.outstanding && (
              <button type="button" onClick={() => setSection("all")} className="flex min-h-14 cursor-pointer items-center justify-between gap-4 rounded-xl bg-white/8 px-4 py-2.5 text-left hover:bg-white/14 focus-visible:outline-3 focus-visible:outline-gold">
                <span><span className="block font-display text-[1.9rem] leading-none tabular-nums">{priceText(s.outstanding.balance)}</span><span className="mt-1 block text-[0.94rem] text-cream/80">still on {s.outstanding.cards} {s.outstanding.cards === 1 ? "card" : "cards"}</span></span>
                <IconChevronRight size={20} className="text-gold" aria-hidden="true" />
              </button>
            )}
          </section>
          <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4 room-xl:items-start", owner && "room-xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]")}>
            {owner && (made ? <Made made={made} onAgain={() => setMade(null)} /> : <SellCard s={s} busy={busy} run={run} onMade={(m) => { setMade(m); pointOut("The new gift card"); }} />)}
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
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
              {owner && !!s.latest?.length && (
                <Card title="The latest cards" hint="Tap one to open it, email it again or print it.">
                  <ul className="m-0 -mt-1 list-none p-0">{s.latest.map((c) => <CardRow key={c.code} c={c} onOpen={open} />)}</ul>
                </Card>
              )}
            </div>
          </div>
        </>
      )}
      {popup && (
        <Dialog title={popCard ? `Gift card ${end(popCard.code)}` : "Gift card"} onClose={closePopup}>
          {popCard ? <CardView card={popCard} owner={owner} busy={busy} run={run} tender={s.tender || TENDER} /> : <p className="m-0 text-ink-soft">Loading…</p>}
        </Dialog>
      )}
    </div>
  );
}

/** A card looked up: its balance; use it (dining in); the owners' cash out, void, email again */
function CardView({ card, owner, busy, run, tender }: { card: GiftCard; owner: boolean; busy: boolean; run: Run; tender: string }) {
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
    <div>
      <div className="k-hero rounded-2xl bg-char p-4 text-cream">
        <p className="m-0 font-mono text-[min(1.1rem,4.4vw)] leading-tight font-bold tracking-[0.04em] text-gold">{card.code}</p>
        <div className="mt-3 flex items-end justify-between gap-3">
          <p className="m-0 min-w-0 text-[0.94rem] leading-snug text-cream/80">{card.to_name && <span className="block font-semibold text-cream">For {card.to_name}</span>}{SOURCE[card.source]} {day(card.created_at)}{card.test ? " · TEST" : ""}</p>
          <p className="m-0 shrink-0 text-right"><span className="block font-display text-[2.5rem] leading-none tabular-nums">{cash(card.balance)}</span><span className="text-[0.9rem] text-cream/80">{active ? `left of ${priceText(card.amount)}` : card.refunded ? `refunded ${cash(card.refunded)}` : "voided"}</span></p>
        </div>
        <span aria-hidden="true" className="mt-3 block h-1.5 overflow-hidden rounded-full bg-white/15"><span className="block h-full rounded-full bg-gold" style={{ width: `${(card.balance / card.amount) * 100}%` }} /></span>
      </div>
      {active && card.good && <p className={cn("m-0 mt-3 text-[0.9rem]", card.closed ? "font-semibold text-tomato" : "text-ink-soft")}>{card.closed || `Works ${card.good}.`}</p>}
      {active && card.balance > 0 && !card.closed && (
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3">
          <div className={pairs}>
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
                {u.canUndo && <UndoUse u={u} run={run} busy={busy} />}
              </span>
            </li>
          ))}
        </ul>
      )}
      {owner && (
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-ink/10 pt-4">
          {card.buyer_name || card.buyer_email ? <p className="m-0 text-[0.9rem] text-ink-soft">Bought by {card.buyer_name || "—"}{card.buyer_email ? ` (${card.buyer_email})` : ""}{card.to_email ? `; for ${card.to_name} (${card.to_email})` : ""}{card.send_on ? `; sends ${card.send_on}` : ""}{card.sent_at ? `; emailed ${day(card.sent_at)}` : ""}{card.send_error ? `; email failed: ${card.send_error}` : ""}{card.note ? `; ${card.note}` : ""}</p> : null}
          {active && card.balance > 0 && <Btn kind="light" onClick={() => printPaper(giftPaper([card]))}><IconPrinter size={18} stroke={1.7} aria-hidden="true" /> Print the card</Btn>}
          {active && card.cashOut && <Btn kind="light" disabled={busy} onClick={async () => { if (await ask({ title: `Cash out ${cash(card.balance)}?`, body: "Give the customer that much in cash. The card is empty after.", yes: "Yes, cash it out" })) run({ action: "cashOut", code: card.code }); }}>Cash out {cash(card.balance)}</Btn>}
          {active && (
            <div className="flex gap-2">
              <label htmlFor="gc-email" className="sr-only">Email address</label>
              <input id="gc-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={card.to_email || card.buyer_email || "Email address"} className={fieldClass} />
              <Btn kind="light" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={async () => { const to = email.trim() || card.to_email || card.buyer_email; if (!to || (await ask({ title: "Email this gift card?", body: <>The code goes to <strong className="break-all">{to}</strong> right away. Whoever has the code can spend it.</>, yes: "Yes, email it" }))) run({ action: "send", code: card.code, email }); }}>Email it</Btn>
            </div>
          )}
          {card.refundable && <Btn kind="danger" disabled={busy} onClick={() => setRefunding(1)}>Void and refund {cash(card.balance)}…</Btn>}
          {active && !voiding && <Btn kind="danger" disabled={busy} onClick={() => setVoiding(true)}>Void this card…</Btn>}
          {active && voiding && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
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

/** A day's uses and sales, and the totals to match Clover's closeout. Today by default; the owners can go back a day at a time. */
function DayCard({ s, owner, busy, run, onOpen, onShow }: { s: GiftScreen; owner: boolean; busy: boolean; run: Run; onOpen: (code: string) => void; onShow: (v: GiftView) => void }) {
  const t = s.totals;
  const isToday = s.day === s.today;
  const tender = s.tender || TENDER;
  const rows: [string, number][] = [[`Dining in (${tender} on Clover)`, t.dineIn + t.dineInTips], ["  of which tips", t.dineInTips], ["Sold at the counter", t.soldCounter], ["Sold online", t.sold - t.soldCounter], ["Spent on online orders", t.online], ["Given by the owners", t.comps], ["Cashed out", t.cashOut]];
  const go = (n: number) => onShow({ date: addDays(s.day, n) });
  return (
    <Card
      title={isToday ? "Today" : shortDate(s.day)}
      hint={isToday ? `Starts fresh each day at midnight. Dining in should match ${tender} on Clover's closeout; sold at the counter, the Gift card item.` : "An earlier day. Every card's full history is under All cards."}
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
