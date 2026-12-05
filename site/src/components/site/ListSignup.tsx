import { useEffect, useState, type SyntheticEvent } from "react";
import { IconArrowRight, IconLoader2, IconMailCheck, IconTicket } from "@tabler/icons-react";
import { backendUrl } from "@/lib/endpoint";
import { rememberJoined } from "@/lib/list-popup";
import { loadLive, welcomeLabel, welcomeText, type Welcome } from "@/lib/live";
import { cn } from "@/lib/utils";

/**
 * "Join our email list": an email address (and a first name on the /join page).
 * The backend emails a link to confirm, so nobody can sign up someone else.
 * Without a backend (a preview copy of the site) it says so instead of sending.
 * Variants: the footer's, the /join page's, and the home page pop-up's (ListPopup, dark like the footer).
 * Signing up with any of them keeps the pop-up away in this browser.
 * While the owners offer a welcome code for joining (worker/src/promos.js), the footer and
 * the /join page say what it's worth (the pop-up says it itself), and so does "Almost done".
 */
export default function ListSignup({ variant = "footer", onJoined }: { variant?: "footer" | "page" | "popup"; onJoined?: () => void }) {
  const page = variant === "page";
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState("");
  const [welcome, setWelcome] = useState<Welcome | null>(null);
  const id = page ? "join" : variant === "popup" ? "pop-join" : "footer-join";
  useEffect(() => {
    let alive = true;
    loadLive().then((l) => { if (alive) setWelcome(l?.welcome ?? null); });
    return () => { alive = false; };
  }, []);

  async function submit(e: SyntheticEvent) {
    e.preventDefault();
    setError("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError("Please enter a valid email address."); return; }
    const url = backendUrl("list/join");
    if (!url) { setError("Preview mode: the email list isn't connected on this copy of the site."); return; }
    setState("sending");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ email: email.trim(), name: name.trim(), website }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        if ("welcome" in body) setWelcome(body.welcome ?? null);
        rememberJoined();
        setState("done");
        onJoined?.();
        return;
      }
      setError(body.error || "We couldn't sign you up just now. Please try again later.");
    } catch {
      setError("We couldn't sign you up just now. Please try again later.");
    }
    setState("idle");
  }

  if (state === "done") {
    return (
      <p role="status" className={cn("m-0 flex items-start gap-3 rounded-md px-4 py-3 text-[0.95rem] leading-snug", page ? "border border-gold-ink/30 bg-white text-ink" : "bg-cream/8 text-cream")}>
        <IconMailCheck size={22} stroke={1.6} className={cn("mt-0.5 shrink-0", page ? "text-gold-ink" : "text-gold-2")} aria-hidden="true" />
        <span>
          <strong className="font-semibold">Almost done:</strong> check your email and tap the link to confirm{welcome ? <>, and your {welcomeLabel(welcome)} code comes right after</> : null}. (Already on our list? Then you're all set.)
        </span>
      </p>
    );
  }

  const field = page
    ? "h-12 w-full rounded-full border border-border bg-white px-5 text-[1rem] text-ink placeholder:text-ink-soft/60 focus:border-ink focus:outline-none"
    : "h-11 w-full min-w-0 rounded-full border border-cream/25 bg-cream/5 px-4 text-[0.95rem] text-cream placeholder:text-cream/45 focus:border-gold focus:outline-none";
  return (
    <form onSubmit={submit} noValidate className={cn(page ? "grid gap-3" : "")} aria-label={page ? "Sign up for specials by email" : variant === "popup" ? "Get coupons by email" : "Join our email list"}>
      {page && welcome && (
        <p className="m-0 mb-2 flex items-start gap-3 rounded-md border border-gold-ink/30 bg-gold/12 px-4 py-3 text-[1rem] leading-snug text-ink">
          <IconTicket size={22} stroke={1.6} className="mt-0.5 shrink-0 text-gold-ink" aria-hidden="true" />
          <span><strong className="font-semibold">Welcome gift:</strong> join and we'll email you a code for {welcomeText(welcome)}, good for {welcome.days} days.</span>
        </p>
      )}
      {page && (
        <label className="grid gap-1.5 text-[0.85rem] font-semibold tracking-[0.1em] text-ink-soft uppercase" htmlFor={`${id}-name`}>
          First name <span className="sr-only">(optional)</span>
          <input id={`${id}-name`} type="text" autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} className={cn(field, "font-normal tracking-normal normal-case")} />
        </label>
      )}
      <label htmlFor={`${id}-email`} className={page ? "grid gap-1.5 text-[0.85rem] font-semibold tracking-[0.1em] text-ink-soft uppercase" : "sr-only"}>
        Email
        {page && <input id={`${id}-email`} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : undefined} className={cn(field, "font-normal tracking-normal normal-case")} />}
      </label>
      <div className={cn("flex gap-2", page && "mt-1")}>
        {!page && <input id={`${id}-email`} type="email" autoComplete="email" placeholder="Your email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : undefined} className={field} />}
        <button
          type="submit"
          disabled={state === "sending"}
          className={cn(
            "inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-semibold transition-colors disabled:opacity-60",
            page ? "h-12 bg-ink px-6 text-cream hover:bg-ink/85" : "h-11 bg-gold px-5 text-[0.92rem] text-[#1A120B] hover:bg-gold-2"
          )}
        >
          {state === "sending" ? <IconLoader2 size={18} className="animate-spin" aria-hidden="true" /> : null}
          {page ? "Join the list" : "Join"}
          {page && state !== "sending" && <IconArrowRight size={18} stroke={1.5} aria-hidden="true" />}
        </button>
      </div>
      {error && <p id={`${id}-err`} role="alert" className={cn("m-0 mt-2 text-[0.88rem]", page ? "text-tomato" : "text-[#F2A08E]")}>{error}</p>}
      {variant === "footer" && welcome && <p className="m-0 mt-2 text-[0.86rem] text-cream/70">New here? Join for {welcomeText(welcome)}.</p>}
      <div className="absolute -left-[10000px] h-px w-px overflow-hidden" aria-hidden="true">
        <label>Leave this empty <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
      </div>
    </form>
  );
}
