import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { IconCircleCheck, IconGift, IconLoader2, IconLock, IconMail, IconSearch, IconSparkles } from "@tabler/icons-react";
import { D } from "@/lib/data";
import { backendUrl } from "@/lib/endpoint";
import { GIFT_AMOUNTS, GIFT_MAX, GIFT_MIN, GIFT_TERMS, LIST_OFFER, bonusFor, giftAmount, goodDates, normalizeCode } from "@/lib/giftcards.js";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { asset, cn } from "@/lib/utils";
import { Field, Section, inputClass } from "./form-kit";

/** What the Worker says once a card is made (worker/src/giftcards.js doneBody): never the code */
type Done = { amount: number; toName: string; toEmail: string; email: string; sendOn: string; sent: boolean; test: boolean; bonus?: number; bonusGood?: string };
/** The owners' bonus offer (GET giftcards/offer) */
/** list: only for people on the email list, who came with the link in its email */
type Offer = { spend: number; bonus: number; until: string; from: string; through: string; list: boolean } | null;
/** noBonus: they can buy it without the bonus */
type Problem = { text: string; field?: string; noBonus?: boolean } | null;

const money = (n: number) => "$" + (Number.isInteger(n) ? String(n) : n.toFixed(2));
const money2 = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const longDate = (ymd: string) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const MESSAGE_MAX = 300;
const unreachable = "We couldn't reach the restaurant just now. Please try again in a minute.";

/** The card itself: dark, gold rule, the Perfetto wordmark (and the amount chosen, on the page) */
export function GiftCardArt({ amount, className }: { amount?: number | null; className?: string }) {
  return (
    <div className={cn("relative aspect-[270/168] w-full overflow-hidden rounded-[18px] bg-[linear-gradient(135deg,#251C15,#1A140F)] text-cream shadow-[0_34px_60px_-30px_rgb(28_22_18/.9)]", className)}>
      <div className="absolute inset-[3.5%] rounded-[10px] border border-gold/80" />
      <div className="absolute inset-x-0 top-[25%] text-center font-display text-[clamp(2.3rem,7.5vw,3.4rem)] leading-none font-light italic">Perfetto</div>
      <div className="absolute inset-x-0 top-[62%] text-center text-[0.68rem] font-semibold tracking-[0.32em] text-gold">GIFT CARD</div>
      <div className="absolute bottom-[11%] left-[8%] text-[0.58rem] tracking-[0.22em] text-cream/55">TEHACHAPI · CA</div>
      {amount ? <div className="absolute right-[8%] bottom-[8%] font-display text-[1.6rem] leading-none text-gold tabular-nums">{money(amount)}</div> : null}
    </div>
  );
}

/**
 * The gift card page (/gift-cards): buy one (for yourself, or emailed to someone now or
 * on a day you choose; paid on Clover's payment page), and check a card's balance.
 * Back from Clover (?bought=…) it waits for Clover to confirm the payment.
 */
export default function GiftCards() {
  const reduce = useReducedMotion();
  const [choice, setChoice] = useState<number | "other">(50);
  const [other, setOther] = useState("");
  const [forSomeone, setForSomeone] = useState(true);
  const [toName, setToName] = useState("");
  const [toEmail, setToEmail] = useState("");
  const [message, setMessage] = useState("");
  const [later, setLater] = useState(false);
  const [sendOn, setSendOn] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [specials, setSpecials] = useState(false);
  const [website, setWebsite] = useState(""); // spam trap
  const [problem, setProblem] = useState<Problem>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<{ kind: "form" } | { kind: "checking" } | { kind: "done"; done: Done } | { kind: "unpaid"; failed: boolean }>({ kind: "form" });
  const timer = useRef<number | undefined>(undefined);
  const top = useRef<HTMLDivElement>(null);

  const amount = choice === "other" ? giftAmount(other) : choice;
  const [offer, setOffer] = useState<Offer>(null);
  const [offerOver, setOfferOver] = useState(false); // came with the email's link, but the offer has ended
  const bonus = offer && amount ? bonusFor({ ...offer, on: true }, amount, today()) : 0;

  // The owners' bonus offer, if one is on (one for the email list only shows with the link in its email)
  const loadOffer = useCallback(() => {
    const viaLink = new URLSearchParams(location.search).get("offer") === LIST_OFFER;
    const url = backendUrl(`giftcards/offer${viaLink ? `?for=${LIST_OFFER}` : ""}`);
    if (!url) return;
    fetch(url, { headers: { Accept: "application/json" }, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => { if (b) { setOffer(b.bonus ?? null); setOfferOver(viaLink && !b.bonus); } })
      .catch(() => {});
  }, []);
  useEffect(() => { loadOffer(); }, [loadOffer]);

  // Back from Clover's payment page
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const id = q.get("bought");
    if (!id) return;
    if (q.get("cancelled") === "1" || q.get("failed") === "1") { setView({ kind: "unpaid", failed: q.get("failed") === "1" }); return; }
    setView({ kind: "checking" });
    let tries = 0;
    const check = async () => {
      try {
        const res = await fetch(backendUrl(`giftcards/buy?id=${encodeURIComponent(id)}`), { headers: { Accept: "application/json" }, cache: "no-store" });
        const body = await res.json().catch(() => ({}));
        if (res.ok && body.status === "paid") { setView({ kind: "done", done: body.done }); return; }
        if (res.ok && body.status === "waiting" && tries++ < 45) { timer.current = window.setTimeout(check, 2000); return; }
        setView({ kind: "unpaid", failed: false });
      } catch {
        if (tries++ < 45) timer.current = window.setTimeout(check, 3000);
      }
    };
    check();
    return () => window.clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    if (view.kind !== "form") top.current?.scrollIntoView({ block: "start" });
  }, [view.kind]);

  async function buy(e?: FormEvent, plain = false) {
    e?.preventDefault();
    setProblem(null);
    if (!amount) return setProblem({ text: `Choose an amount from ${money(GIFT_MIN)} to ${money(GIFT_MAX)}, in whole dollars.`, field: "amount" });
    const url = backendUrl("giftcards/buy");
    if (!url) return setProblem({ text: "This copy of the site isn't connected to our payments." });
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ amount, name, email, phone, forSomeone, toName, toEmail, message, sendOn: forSomeone && later ? sendOn : "", specials, website, ...(plain ? { expectBonus: 0 } : { offer: offer?.list ? LIST_OFFER : "", expectBonus: bonus }) }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.pay) { location.href = body.pay; return; }
      if (res.ok && body.done) { setView({ kind: "done", done: body.done }); setBusy(false); return; }
      setProblem({ text: body.error || "Something went wrong. Please try again.", field: body.field, noBonus: body.noBonus === true });
      if (body.bonusChanged) loadOffer();
    } catch {
      setProblem({ text: unreachable });
    }
    setBusy(false);
  }

  const call = <a href={D.info.phoneHref} className="whitespace-nowrap underline underline-offset-2">{D.info.phone}</a>;
  const bad = (f: string) => problem?.field === f;
  const chip = (on: boolean) => cn(
    "h-12 cursor-pointer rounded-full border px-5 text-[1rem] font-semibold tabular-nums transition-colors",
    on ? "border-ink bg-ink text-cream" : "border-ink/20 bg-white text-ink hover:border-ink/50"
  );

  let main: ReactNode;
  if (view.kind === "checking") {
    main = (
      <div role="status" className="py-10">
        <h2 className="display-2 mb-4">Checking your payment…</h2>
        <p className="flex items-center gap-3 text-ink-soft"><IconLoader2 size={20} className="animate-spin" aria-hidden="true" /> Clover is confirming it. This usually takes a few seconds.</p>
      </div>
    );
  } else if (view.kind === "unpaid") {
    main = (
      <div role="status" className="py-6">
        <h2 className="display-2 mb-4">{view.failed ? "The payment didn't go through" : "No payment yet"}</h2>
        <p className="mb-6">{view.failed ? "Nothing was charged. You can try again." : `If you paid, there's no need to pay again: your gift card email arrives once Clover confirms it. Questions? Call us at `}{!view.failed && call}{!view.failed && "."}</p>
        <button type="button" className="inline-flex h-12 items-center gap-2 rounded-full bg-ink px-6 font-semibold text-cream hover:bg-ink/85" onClick={() => { history.replaceState(null, "", location.pathname); setView({ kind: "form" }); }}>Buy a gift card</button>
      </div>
    );
  } else if (view.kind === "done") {
    const d = view.done;
    main = (
      <div role="status" className="py-4">
        <motion.div initial={reduce ? false : { opacity: 0, y: 40, rotate: -4 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ duration: 0.8, ease: [0.2, 0.8, 0.2, 1] }} className="mb-8 max-w-[22rem]">
          <GiftCardArt amount={d.amount} />
        </motion.div>
        <h2 className="display-2 mb-4 flex items-center gap-3"><IconCircleCheck size={40} stroke={1.4} className="text-gold-ink" aria-hidden="true" /> Grazie!</h2>
        {d.test && <p className="rounded-lg bg-[#fff4cc] px-4 py-3">Test gift card: nothing was charged.</p>}
        {d.toEmail ? (
          <p>Your {money(d.amount)} gift card {d.sendOn && !d.sent ? <>will be emailed to {d.toName} ({d.toEmail}) on {longDate(d.sendOn)}.</> : <>is on its way to {d.toName} ({d.toEmail}).</>} We sent you a copy at {d.email}.</p>
        ) : (
          <p>Your {money(d.amount)} gift card is on its way to {d.email}. The code is in the email.</p>
        )}
        {!!d.bonus && <p className="flex items-start gap-2 rounded-lg bg-gold/15 px-4 py-3"><IconSparkles size={20} stroke={1.5} className="mt-0.5 shrink-0 text-gold-ink" aria-hidden="true" /> <span>Plus a {money(d.bonus)} bonus card, just for you. It's in its own email to {d.email}.{d.bonusGood ? ` You can use it ${d.bonusGood}.` : ""}</span></p>}
        <p className="text-ink-soft">Don't see it in a few minutes? Check your spam folder, or call us at {call}.</p>
        <p><a href={asset("gift-cards")} className="underline underline-offset-2">Buy another gift card</a></p>
      </div>
    );
  } else {
    main = (
      <form onSubmit={buy} noValidate className="min-w-0">
        <input type="text" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 opacity-0" />
        <Section n={1} title="Choose an amount">
          {offer && (
            <p className="mb-5 flex items-start gap-2.5 rounded-xl border border-gold/50 bg-gold/12 px-4 py-3 text-[0.98rem]">
              <IconSparkles size={20} stroke={1.5} className="mt-0.5 shrink-0 text-gold-ink" aria-hidden="true" />
              <span>
                <strong>{offer.list ? "For our email list:" : "Bonus:"}</strong> get a {money(offer.bonus)} bonus for every {money(offer.spend)}, on a bonus card for yourself{offer.until ? `. Buy by ${longDate(offer.until)}` : ""}.
                {(offer.from || offer.through) && ` The bonus card can be used ${goodDates(offer.from, offer.through)}.${offer.through ? " The gift card you buy never expires." : ""}`}
                {offer.list && " One per person: use the email address our email came to."}
              </span>
            </p>
          )}
          {offerOver && <p className="mb-5 rounded-xl border border-ink/15 bg-white px-4 py-3 text-[0.98rem] text-ink-soft">That bonus offer has ended. You can still buy a gift card.</p>}
          <div role="radiogroup" aria-label="Amount" className="flex flex-wrap gap-2.5">
            {GIFT_AMOUNTS.map((a) => (
              <button key={a} type="button" role="radio" aria-checked={choice === a} className={chip(choice === a)} onClick={() => { setChoice(a); setProblem(null); }}>{money(a)}</button>
            ))}
            <button type="button" role="radio" aria-checked={choice === "other"} className={chip(choice === "other")} onClick={() => setChoice("other")}>Other</button>
          </div>
          {choice === "other" && (
            <Field id="gift-other" label={`Amount (${money(GIFT_MIN)} to ${money(GIFT_MAX)})`} invalid={bad("amount")} className="mt-5 max-w-[14rem]">
              <div className="relative">
                <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft">$</span>
                <Input id="gift-other" inputMode="numeric" autoFocus value={other} onChange={(e) => setOther(e.target.value.replace(/[^\d]/g, "").slice(0, 3))} aria-invalid={bad("amount") || undefined} className={cn(inputClass, "pl-7")} placeholder="75" />
              </div>
            </Field>
          )}
        </Section>

        <Section n={2} title="Who's it for?">
          <div role="radiogroup" aria-label="Who it's for" className="mb-5 flex flex-wrap gap-2.5">
            <button type="button" role="radio" aria-checked={forSomeone} className={chip(forSomeone)} onClick={() => setForSomeone(true)}>Someone else</button>
            <button type="button" role="radio" aria-checked={!forSomeone} className={chip(!forSomeone)} onClick={() => setForSomeone(false)}>Me</button>
          </div>
          {forSomeone ? (
            <div className="grid gap-5">
              <div className="grid gap-5 sm:grid-cols-2">
                <Field id="gift-to-name" label="Their name" invalid={bad("toName")}>
                  <Input id="gift-to-name" autoComplete="off" value={toName} onChange={(e) => setToName(e.target.value)} aria-invalid={bad("toName") || undefined} className={inputClass} />
                </Field>
                <Field id="gift-to-email" label="Their email" invalid={bad("toEmail")}>
                  <Input id="gift-to-email" type="email" autoComplete="off" value={toEmail} onChange={(e) => setToEmail(e.target.value)} aria-invalid={bad("toEmail") || undefined} className={inputClass} />
                </Field>
              </div>
              <Field id="gift-message" label="A message" optional>
                <Textarea id="gift-message" rows={3} maxLength={MESSAGE_MAX} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Happy birthday! Dinner's on me." className="min-h-24 rounded-md border-ink/20 bg-white px-3.5 py-3 text-base text-ink shadow-none focus-visible:border-ink focus-visible:ring-4 focus-visible:ring-gold/35" />
              </Field>
              <div>
                <p className="mb-2 text-[0.78rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">When should it arrive?</p>
                <div role="radiogroup" aria-label="When to send it" className="flex flex-wrap gap-2.5">
                  <button type="button" role="radio" aria-checked={!later} className={chip(!later)} onClick={() => setLater(false)}>Now</button>
                  <button type="button" role="radio" aria-checked={later} className={chip(later)} onClick={() => setLater(true)}>On a date</button>
                </div>
                {later && (
                  <Field id="gift-send-on" label="Send it on" invalid={bad("sendOn")} className="mt-4 max-w-[14rem]">
                    <Input id="gift-send-on" type="date" min={today()} value={sendOn} onChange={(e) => setSendOn(e.target.value)} aria-invalid={bad("sendOn") || undefined} className={inputClass} />
                  </Field>
                )}
              </div>
            </div>
          ) : (
            <p className="text-ink-soft">We'll email the gift card to you.</p>
          )}
        </Section>

        <Section n={3} title="Your details">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field id="gift-name" label="Your name" invalid={bad("name")}>
              <Input id="gift-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={bad("name") || undefined} className={inputClass} />
            </Field>
            <Field id="gift-email" label="Your email" invalid={bad("email")}>
              <Input id="gift-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={bad("email") || undefined} className={inputClass} />
            </Field>
            <Field id="gift-phone" label="Phone" optional invalid={bad("phone")}>
              <Input id="gift-phone" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} aria-invalid={bad("phone") || undefined} className={inputClass} />
            </Field>
            <label className="col-span-full -mt-1 flex cursor-pointer items-start gap-3 text-[0.92rem] leading-snug text-ink-soft">
              <input type="checkbox" checked={specials} onChange={(e) => setSpecials(e.target.checked)} className="mt-0.5 size-[18px] shrink-0 accent-[var(--ink)]" />
              <span>Email me Perfetto coupons and important updates (unsubscribe anytime)</span>
            </label>
          </div>
        </Section>

        {problem && <p role="alert" className="mb-4 rounded-lg bg-[#fbe9e7] px-4 py-3 text-[#7a1f1f]">{problem.text}</p>}
        {problem?.noBonus && <button type="button" disabled={busy} onClick={() => buy(undefined, true)} className="mb-4 block cursor-pointer border-0 bg-transparent p-0 font-semibold underline underline-offset-2">Buy it without the bonus</button>}
        <button type="submit" disabled={busy} className="inline-flex h-13 items-center gap-2 rounded-full bg-ink px-7 text-[1.05rem] font-semibold text-cream transition-colors hover:bg-ink/85 disabled:opacity-60">
          {busy ? <IconLoader2 size={18} className="animate-spin" aria-hidden="true" /> : <IconLock size={18} aria-hidden="true" />}
          {amount ? `Pay ${money(amount)}` : "Pay"}
        </button>
        {!!bonus && <p className="mt-3 mb-0 flex items-center gap-2 font-semibold text-gold-ink"><IconSparkles size={18} stroke={1.5} aria-hidden="true" /> Plus a {money(bonus)} bonus card for you</p>}
        <p className="mt-4 text-[0.92rem] text-ink-soft">You'll pay on Clover's secure payment page, the same system we use at the restaurant. The gift card is emailed once your payment goes through.</p>
      </form>
    );
  }

  return (
    <div ref={top} className="scroll-mt-[calc(var(--header-h)+24px)]">
      <div className="grid gap-[clamp(40px,6vw,90px)] min-[1000px]:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">{main}</div>
        <aside className="order-first min-[1000px]:order-none">
          <div className="sticky top-[calc(var(--header-h)+24px)]">
            <motion.div initial={reduce ? false : { opacity: 0, y: 30, rotate: 3 }} animate={{ opacity: 1, y: 0, rotate: -2 }} transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }} whileHover={reduce ? undefined : { rotate: 0, y: -4 }}>
              <GiftCardArt amount={view.kind === "form" ? amount : null} />
            </motion.div>
            <ul className="mt-7 grid list-none gap-3 p-0 text-[0.95rem] text-ink-soft">
              <li className="flex gap-3"><IconMail size={20} stroke={1.5} className="mt-0.5 shrink-0 text-gold-ink" aria-hidden="true" /> Emailed right away, or on the day you choose.</li>
              <li className="flex gap-3"><IconGift size={20} stroke={1.5} className="mt-0.5 shrink-0 text-gold-ink" aria-hidden="true" /> Use it dining in, or for pickup orders on our website.</li>
              <li className="flex gap-3"><IconCircleCheck size={20} stroke={1.5} className="mt-0.5 shrink-0 text-gold-ink" aria-hidden="true" /> Never expires. What's not spent stays on the card.</li>
            </ul>
          </div>
        </aside>
      </div>
      <BalanceCheck />
      <p className="mx-auto mt-8 max-w-[44rem] text-center text-[0.82rem] leading-relaxed text-ink-soft">{GIFT_TERMS}</p>
    </div>
  );
}

/** Check a card's balance: the code in, the balance out (nothing else about the card) */
export function BalanceCheck() {
  const [code, setCode] = useState("");
  const [state, setState] = useState<{ kind: "idle" } | { kind: "busy" } | { kind: "ok"; balance: number; code: string; good: string; closed: string } | { kind: "err"; text: string }>({ kind: "idle" });

  async function check(e: FormEvent) {
    e.preventDefault();
    const k = normalizeCode(code);
    if (!k) return setState({ kind: "err", text: "That code isn't right. It looks like PF-XXXX-XXXX-XXXX." });
    const url = backendUrl("giftcards/balance");
    if (!url) return setState({ kind: "err", text: "This copy of the site isn't connected to the restaurant." });
    setState({ kind: "busy" });
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ code: k }) });
      const body = await res.json().catch(() => ({}));
      if (res.ok && typeof body.balance === "number") setState({ kind: "ok", balance: body.balance, code: k, good: goodDates(body.from ?? "", body.through ?? ""), closed: body.closed ?? "" });
      else setState({ kind: "err", text: body.error || "Something went wrong. Please try again." });
    } catch {
      setState({ kind: "err", text: unreachable });
    }
  }

  return (
    <section id="balance" aria-labelledby="balance-title" className="mt-[clamp(60px,8vw,110px)] scroll-mt-[calc(var(--header-h)+24px)] rounded-[14px] bg-white px-[clamp(22px,4vw,44px)] py-[clamp(28px,4vw,44px)] shadow-[0_1px_0_rgb(28_22_18/.06),0_24px_50px_-34px_rgb(28_22_18/.5)]">
      <h2 id="balance-title" className="m-0 mb-2 font-display text-[clamp(1.7rem,2.6vw,2.1rem)] leading-[1.1] font-light">Check your balance</h2>
      <p className="mb-5 text-ink-soft">Type the code from your gift card email.</p>
      <form onSubmit={check} className="flex max-w-[34rem] flex-wrap gap-3">
        <label htmlFor="gift-code" className="sr-only">Gift card code</label>
        <Input
          id="gift-code" value={code} placeholder="PF-XXXX-XXXX-XXXX" autoComplete="off" autoCapitalize="characters" spellCheck={false}
          onChange={(e) => { setCode(e.target.value.toUpperCase()); if (state.kind !== "busy") setState({ kind: "idle" }); }}
          className={cn(inputClass, "min-w-0 flex-1 font-mono tracking-[0.06em]")}
        />
        <button type="submit" disabled={state.kind === "busy"} className="inline-flex h-12 items-center gap-2 rounded-full bg-ink px-6 font-semibold text-cream transition-colors hover:bg-ink/85 disabled:opacity-60">
          {state.kind === "busy" ? <IconLoader2 size={18} className="animate-spin" aria-hidden="true" /> : <IconSearch size={18} aria-hidden="true" />}
          Check balance
        </button>
      </form>
      <div role="status" className="mt-5 min-h-[2rem]">
        {state.kind === "ok" && (
          <p className="m-0 text-[1.1rem]"><span className="font-display text-[2.2rem] leading-none tabular-nums">{money2(state.balance)}</span> <span className="text-ink-soft">left on {state.code.slice(0, 3)}…{state.code.slice(-4)}</span></p>
        )}
        {state.kind === "ok" && state.good && <p className="m-0 mt-2">{state.closed || `This bonus card can be used ${state.good}.`}{state.closed && !state.closed.includes("expired") ? ` It works ${state.good}.` : ""}</p>}
        {state.kind === "err" && <p role="alert" className="m-0 rounded-lg bg-[#fbe9e7] px-4 py-3 text-[#7a1f1f]">{state.text}</p>}
      </div>
    </section>
  );
}
