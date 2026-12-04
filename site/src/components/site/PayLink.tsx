import { useEffect, useRef, useState } from "react";
import { IconCircleCheck, IconLoader2, IconLock } from "@tabler/icons-react";
import { backendUrl } from "@/lib/endpoint";
import { D } from "@/lib/data";
import { asset } from "@/lib/utils";

/** What the Worker says about a link (worker/src/paylinks.js) */
type Link = {
  status: "open" | "paid" | "off"; kind: "deposit" | "full"; amount: number; paidAt: string | null;
  what: string; title: string; date: string; name: string;
};
type View =
  | { kind: "loading" }
  | { kind: "error"; text: string }
  | { kind: "link"; link: Link; checking?: boolean; waited?: boolean; failed?: boolean; going?: boolean; problem?: string };

const money = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const longDate = (ymd: string) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const paidDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "America/Los_Angeles" });

/**
 * A catering payment link (/pay?l=…) the restaurant sent: what it's for, and a button
 * to Clover's payment page. Back from Clover (&paid=1) it waits for Clover's notice.
 */
export default function PayLink() {
  const [code, setCode] = useState("");
  const [view, setView] = useState<View>({ kind: "loading" });
  const timer = useRef<number | undefined>(undefined);

  async function load(l: string): Promise<Link | null> {
    const url = backendUrl(`pay/link?l=${encodeURIComponent(l)}`);
    if (!url) { setView({ kind: "error", text: "This copy of the site isn't connected to our payments." }); return null; }
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setView({ kind: "error", text: body.error || "Something went wrong. Please try again." }); return null; }
      return body as Link;
    } catch {
      setView({ kind: "error", text: "We couldn't reach the restaurant just now. Please try again in a minute." });
      return null;
    }
  }

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const l = q.get("l") || "";
    setCode(l);
    if (!l) { setView({ kind: "error", text: "This link is incomplete. Please use the link we sent you." }); return; }
    const back = q.get("paid") === "1", failed = q.get("failed") === "1";
    let tries = 0;
    const check = async () => {
      const link = await load(l);
      if (!link) return;
      // Back from paying: Clover's notice usually comes within seconds
      if (back && link.status === "open" && tries < 30) {
        tries++;
        setView({ kind: "link", link, checking: true });
        timer.current = window.setTimeout(check, 2000);
        return;
      }
      setView({ kind: "link", link, failed, waited: back && link.status === "open" });
    };
    check();
    return () => window.clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function pay() {
    if (view.kind !== "link") return;
    const url = backendUrl("pay/link");
    setView({ ...view, going: true, problem: "" });
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ l: code }) });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.url) { location.href = body.url; return; }
      const link = body.status ? ({ ...view.link, ...body } as Link) : view.link;
      setView({ kind: "link", link, problem: body.error || "Something went wrong. Please try again." });
    } catch {
      setView({ ...view, going: false, problem: "We couldn't reach the restaurant just now. Please try again in a minute." });
    }
  }

  const call = <a href={D.info.phoneHref} className="whitespace-nowrap">{D.info.phone}</a>;

  if (view.kind === "loading") {
    return <p role="status" className="flex items-center gap-3 text-ink-soft"><IconLoader2 size={20} className="animate-spin" aria-hidden="true" /> One moment…</p>;
  }
  if (view.kind === "error") {
    return (
      <div role="alert">
        <h1 className="display-2 mb-4">That didn't work</h1>
        <p>{view.text}</p>
        <p>You can also call us at {call} and we'll take care of it.</p>
      </div>
    );
  }
  const { link } = view;
  const forWhat = `your ${link.what} on ${longDate(link.date)}`;
  const label = link.kind === "deposit" ? "Deposit" : "Payment";
  const summary = (
    <dl className="my-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-xl bg-white px-5 py-4 shadow-[0_1px_0_rgb(28_22_18/.06),0_14px_30px_-24px_rgb(28_22_18/.5)]">
      <dt className="text-ink-soft">For</dt><dd className="m-0">{link.title ? `${link.title}, ` : ""}{longDate(link.date)}</dd>
      <dt className="text-ink-soft">{label}</dt><dd className="m-0 font-semibold">{money(link.amount)}</dd>
    </dl>
  );

  if (link.status === "paid") {
    return (
      <div role="status">
        <h1 className="display-2 mb-4 flex items-center gap-3"><IconCircleCheck size={40} stroke={1.4} className="text-gold-ink" aria-hidden="true" /> Paid, thank you{link.name ? `, ${link.name}` : ""}!</h1>
        <p>We received your {link.kind === "deposit" ? "deposit" : "payment"} of {money(link.amount)}{link.paidAt ? ` on ${paidDay(link.paidAt)}` : ""} for {forWhat}. Clover emails your receipt.</p>
        <p>Questions? Call us at {call}.</p>
        <p><a href={asset("")}>Back to Perfetto</a></p>
      </div>
    );
  }
  if (link.status === "off") {
    return (
      <div role="alert">
        <h1 className="display-2 mb-4">This link isn't active</h1>
        <p>The restaurant turned off this payment link, so there's nothing to pay here. Please call us at {call} and we'll sort it out.</p>
      </div>
    );
  }
  if (view.checking) {
    return (
      <div role="status">
        <h1 className="display-2 mb-4">Checking your payment…</h1>
        <p className="flex items-center gap-3 text-ink-soft"><IconLoader2 size={20} className="animate-spin" aria-hidden="true" /> Clover is confirming it. This usually takes a few seconds.</p>
      </div>
    );
  }
  return (
    <div>
      <h1 className="display-2 mb-4">{link.name ? `Hi ${link.name}` : "Your payment"}</h1>
      {view.waited ? (
        <p role="status">We haven't heard from Clover about your payment yet. If you paid, there's no need to pay again: it shows here once Clover confirms it, and you'll get Clover's receipt by email. Questions? Call us at {call}.</p>
      ) : (
        <p>Here's {link.kind === "deposit" ? "the deposit" : "the payment"} for {forWhat}.</p>
      )}
      {view.failed && <p role="alert" className="rounded-lg bg-[#fbe9e7] px-4 py-3 text-[#7a1f1f]">The payment didn't go through, and nothing was charged. You can try again.</p>}
      {summary}
      {view.problem && <p role="alert" className="rounded-lg bg-[#fbe9e7] px-4 py-3 text-[#7a1f1f]">{view.problem}</p>}
      <button
        type="button"
        onClick={pay}
        disabled={view.going}
        className="inline-flex h-12 items-center gap-2 rounded-full bg-ink px-6 font-semibold text-cream transition-colors hover:bg-ink/85 disabled:opacity-60"
      >
        {view.going ? <IconLoader2 size={18} className="animate-spin" aria-hidden="true" /> : <IconLock size={18} aria-hidden="true" />}
        Pay {money(link.amount)}
      </button>
      <p className="mt-4 text-[0.92rem] text-ink-soft">You'll pay on Clover's secure payment page, the same system we use at the restaurant. Questions? Call us at {call}.</p>
    </div>
  );
}
