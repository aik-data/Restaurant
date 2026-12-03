/*
 * Website: the notice above the home page headline, who changed what
 * (activity log), and this phone's sign-in.
 */
import { useEffect, useState, type FormEvent } from "react";
import { IconArrowRight, IconDeviceMobile, IconLogout } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import type { State } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, fieldClass, Label, shortDate } from "./ui";

const LINKS = [
  { value: "", label: "No link" },
  { value: "pickup", label: "Online pickup ordering" },
  { value: "order", label: "Catering order form" },
  { value: "events", label: "Private events page" },
  { value: "#menu", label: "The menu" },
  { value: "#catering", label: "Catering info" },
  { value: "#visit", label: "Hours & directions" },
];
const MAX = 90;
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function WebsiteTab({ state, run, busy, who, onSignOut }: { state: State; run: Run; busy: boolean; who: string; onSignOut: () => void }) {
  return (
    <div className="grid gap-4">
      <Notice state={state} run={run} busy={busy} />

      <Card title="Recent changes" hint="Every change made in this app, newest first.">
        {state.log.length ? (
          <ol className="m-0 list-none divide-y divide-ink/10 p-0">
            {state.log.map((l, i) => (
              <li key={i} className="py-2.5">
                <p className="m-0 text-[0.95rem] text-ink">{l.action}</p>
                <p className="m-0 text-[0.8rem] text-ink-soft">{l.who} · {when(l.at)}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="m-0 text-ink-soft">Nothing yet.</p>
        )}
      </Card>

      <Card title="This phone">
        <p className="mt-0 mb-4 text-[0.95rem] text-ink">Signed in as <strong>{who}</strong>. Your name goes next to each change you make.</p>
        <details className="mb-4 rounded-lg bg-paper px-4 py-3 text-[0.92rem] text-ink">
          <summary className="flex cursor-pointer items-center gap-2 font-semibold"><IconDeviceMobile size={18} stroke={1.6} aria-hidden="true" /> Put this app on the home screen</summary>
          <p className="mt-3 mb-1"><strong>iPhone (Safari):</strong> tap the Share button, then “Add to Home Screen”.</p>
          <p className="m-0"><strong>Android (Chrome):</strong> tap ⋮ at the top right, then “Add to Home screen” or “Install app”.</p>
        </details>
        <Btn kind="light" onClick={() => { if (confirm("Sign out of the kitchen app on this phone?")) onSignOut(); }}><IconLogout size={18} stroke={1.6} /> Sign out</Btn>
      </Card>
    </div>
  );
}

function Notice({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const n = state.live.notice;
  const [f, setF] = useState({ text: n?.text ?? "", href: n?.href ?? "", until: n?.until ?? "" });
  const [err, setErr] = useState("");
  // Keep the form in step when the notice changes (saved here or on another phone)
  useEffect(() => { setF({ text: n?.text ?? "", href: n?.href ?? "", until: n?.until ?? "" }); }, [n?.text, n?.href, n?.until]);
  const changed = f.text !== (n?.text ?? "") || f.href !== (n?.href ?? "") || f.until !== (n?.until ?? "");

  async function save(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!f.text.trim()) return setErr("Write the notice, or tap Remove to take it down.");
    await run({ action: "notice", text: f.text, href: f.href, until: f.until });
  }

  return (
    <Card title="Home page notice" hint="The short line above the big headline on the home page. Good for holidays, closures or a catering push.">
      <div className="mb-5 rounded-lg bg-night px-4 py-5" aria-label="Preview">
        <p className="m-0 mb-2 text-[0.7rem] font-semibold tracking-[0.18em] text-cream/55 uppercase">{n ? "Showing now" : "Nothing showing"}{changed && f.text ? " · preview of your changes" : ""}</p>
        {f.text.trim() ? (
          <span className="inline-flex items-center gap-2.5 rounded-full border border-gold/45 bg-night/55 py-1.5 pr-4 pl-3 text-[0.86rem] text-cream">
            <span className="size-1.5 rounded-full bg-gold" aria-hidden="true" />{f.text.trim()}{f.href && <IconArrowRight size={14} className="text-gold-2" aria-hidden="true" />}
          </span>
        ) : (
          <span className="text-[0.9rem] text-cream/55 italic">No notice on the home page.</span>
        )}
      </div>
      <form onSubmit={save} className="grid gap-4" noValidate>
        <div>
          <Label htmlFor="n-text" extra={<span className={cn(f.text.length > MAX - 10 && "text-tomato")}>{f.text.length}/{MAX}</span>}>Notice</Label>
          <input id="n-text" className={fieldClass} maxLength={MAX} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} placeholder="e.g. Closed Christmas Day · Open Christmas Eve until 6" />
        </div>
        <div>
          <Label htmlFor="n-href">When tapped, go to</Label>
          <select id="n-href" className={fieldClass} value={f.href} onChange={(e) => setF({ ...f, href: e.target.value })}>
            {LINKS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
          </select>
        </div>
        <div className="max-w-[240px]">
          <Label htmlFor="n-until">Last day to show (optional)</Label>
          <input id="n-until" type="date" min={state.today} className={fieldClass} value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} />
        </div>
        <p className="mt-[-6px] mb-0 text-[0.84rem] text-ink-soft">{f.until ? `It comes down by itself after ${shortDate(f.until)}.` : "With no last day, it stays up until you remove it."}</p>
        {err && <p role="alert" className="m-0 text-[0.92rem] text-tomato">{err}</p>}
        <div className="flex flex-wrap gap-2">
          <Btn type="submit" kind="dark" disabled={busy || !changed}>Save notice</Btn>
          {n && <Btn kind="danger" disabled={busy} onClick={() => run({ action: "notice", clear: true })}>Remove</Btn>}
        </div>
      </form>
    </Card>
  );
}
