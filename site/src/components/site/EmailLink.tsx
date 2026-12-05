import { useEffect, useState } from "react";
import { IconCircleCheck, IconLoader2, IconTicket } from "@tabler/icons-react";
import { backendUrl } from "@/lib/endpoint";
import { D } from "@/lib/data";
import { asset } from "@/lib/utils";

/** The welcome code a confirmed sign-up gets (worker/src/promos.js giveWelcome) */
type WelcomeCode = { code: string; label: string; text: string; expires: string; expiresText: string };
type State = { kind: "loading" | "ask" | "working" | "done" | "error"; text?: string; welcome?: WelcomeCode | null };

/**
 * The links in our emails (/email?a=confirm|unsubscribe&c=…&t=…): confirming
 * a sign-up happens right away, and shows the welcome code if they get one;
 * unsubscribing asks first, so a mail program that opens links to check them
 * can't unsubscribe anyone by accident.
 */
export default function EmailLink() {
  const [action, setAction] = useState<"confirm" | "unsubscribe" | "">("");
  const [params, setParams] = useState({ c: "", t: "" });
  const [state, setState] = useState<State>({ kind: "loading" });

  async function send(path: "list/confirm" | "list/unsubscribe", p = params) {
    const url = backendUrl(path);
    if (!url) { setState({ kind: "error", text: "This copy of the site isn't connected to our email list." }); return; }
    setState({ kind: "working" });
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(p) });
      const body = await res.json().catch(() => ({}));
      if (res.ok) setState({ kind: "done", text: body.name || "", welcome: body.welcome ?? null });
      else setState({ kind: "error", text: body.error || "Something went wrong. Please try again." });
    } catch {
      setState({ kind: "error", text: "We couldn't reach our email list just now. Please try again in a minute." });
    }
  }

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const a = q.get("a");
    const p = { c: q.get("c") || "", t: q.get("t") || "" };
    setParams(p);
    if ((a !== "confirm" && a !== "unsubscribe") || !p.c || !p.t) {
      setState({ kind: "error", text: "This link is incomplete. Please use the link in your email." });
      return;
    }
    setAction(a);
    if (a === "confirm") send("list/confirm", p);
    else setState({ kind: "ask" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const call = <a href={D.info.phoneHref} className="whitespace-nowrap">{D.info.phone}</a>;

  if (state.kind === "loading" || (state.kind === "working" && action === "confirm")) {
    return <p role="status" className="flex items-center gap-3 text-ink-soft"><IconLoader2 size={20} className="animate-spin" aria-hidden="true" /> One moment…</p>;
  }
  if (state.kind === "error") {
    return (
      <div role="alert">
        <h1 className="display-2 mb-4">That didn't work</h1>
        <p>{state.text}</p>
        <p>You can also call us at {call} and we'll take care of it.</p>
      </div>
    );
  }
  if (action === "confirm") {
    const w = state.welcome;
    return (
      <div role="status">
        <h1 className="display-2 mb-4 flex items-center gap-3"><IconCircleCheck size={40} stroke={1.4} className="text-gold-ink" aria-hidden="true" /> You're on the list{state.text ? `, ${state.text}` : ""}!</h1>
        {w ? (
          <>
            <p>Thanks for joining. Here's your welcome code for your first online pickup order:</p>
            <div className="my-6 rounded-xl border border-dashed border-tomato/60 bg-white px-5 py-5 text-center" aria-label="Your welcome code">
              <p className="m-0 flex items-center justify-center gap-2 text-[0.78rem] font-semibold tracking-[0.14em] text-ink-soft uppercase"><IconTicket size={18} stroke={1.6} aria-hidden="true" /> Your code</p>
              <p className="m-0 my-1.5 font-mono text-[1.7rem] font-bold tracking-[0.06em] text-ink">{w.code}</p>
              <p className="m-0 text-[1rem] text-ink">{w.text}</p>
              <p className="m-0 mt-1 text-[1rem] font-semibold text-ink">Good through {w.expiresText}</p>
            </div>
            <p>It's in your email too. It works on an order placed with the email address you signed up with.</p>
            <p>
              <a href={`${asset("pickup")}?code=${encodeURIComponent(w.code)}`} className="inline-flex h-12 items-center gap-2 rounded-full bg-ink px-6 font-semibold text-cream no-underline! transition-colors hover:bg-ink/85">Order pickup with your code</a>
            </p>
            <p>We'll also email you our specials and seasonal dishes now and then, and every email has a link to stop them.</p>
          </>
        ) : (
          <>
            <p>Thanks for joining. We'll email you our specials and seasonal dishes, and every email has a link to stop them.</p>
            <p><a href={asset("pickup")}>Order pickup tonight</a> or <a href={asset("")}>see the menu</a>.</p>
          </>
        )}
      </div>
    );
  }
  if (state.kind === "done") {
    return (
      <div role="status">
        <h1 className="display-2 mb-4">You're unsubscribed</h1>
        <p>We won't send you specials or offers anymore. If you order from us, you'll still get your order confirmation.</p>
        <p>Changed your mind? You can <a href={asset("join")}>join again</a> anytime.</p>
      </div>
    );
  }
  return (
    <div>
      <h1 className="display-2 mb-4">Unsubscribe from Perfetto emails?</h1>
      <p>You'll stop getting our specials and offers, including thank-you codes. Order confirmations still come when you order.</p>
      <button
        type="button"
        onClick={() => send("list/unsubscribe")}
        disabled={state.kind === "working"}
        className="mt-2 inline-flex h-12 items-center gap-2 rounded-full bg-ink px-6 font-semibold text-cream transition-colors hover:bg-ink/85 disabled:opacity-60"
      >
        {state.kind === "working" && <IconLoader2 size={18} className="animate-spin" aria-hidden="true" />}
        Unsubscribe
      </button>
    </div>
  );
}
