/*
 * Settings > Recent changes: who changed what, a day at a time, as far back as the app goes
 * (/kitchen/log, worker/src/kitchen.js changesScreen). It narrows to what a change is about
 * (lib/changes.js), who made it, or words in it. Sign-ins are left out unless they're asked for.
 */
import { useEffect, useState } from "react";
import { IconBell, IconCalendarEvent, IconCalendarUser, IconConfetti, IconGift, IconLoader2, IconLogin2, IconMail, IconSearch, IconSettings, IconToolsKitchen2, IconUsers, type Icon } from "@tabler/icons-react";
import { CHANGE_KINDS } from "@/lib/changes.js";
import { addDays, tehachapiNow } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";
import { fetchLog, SignedOut, type Change, type ChangeLog } from "./api";
import { Btn, Card, fieldClass, Label, longDate } from "./ui";

const ICONS: Record<string, Icon> = {
  menu: IconToolsKitchen2, orders: IconBell, reservations: IconCalendarUser, catering: IconConfetti, gifts: IconGift,
  emails: IconMail, hours: IconCalendarEvent, staff: IconUsers, settings: IconSettings, signin: IconLogin2,
};
const dayOf = (iso: string) => tehachapiNow(new Date(iso)).date as string;
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });

export default function Changes({ token, today, onSignedOut }: { token: string; today: string; onSignedOut: (why: string) => void }) {
  const [kind, setKind] = useState("");
  const [who, setWho] = useState("");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [log, setLog] = useState<ChangeLog | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState("");
  useEffect(() => { const id = window.setTimeout(() => setQ(typed.trim()), 300); return () => window.clearTimeout(id); }, [typed]);

  const problem = (e: unknown) => { if (e instanceof SignedOut) onSignedOut(e.message); else setFailed("Couldn't load the changes just now. Try again in a minute."); };
  useEffect(() => {
    let on = true;
    setLoading(true);
    setFailed("");
    fetchLog(token, { kind, who, q }).then((d) => { if (on) setLog(d); }).catch((e) => { if (on) problem(e); }).finally(() => { if (on) setLoading(false); });
    return () => { on = false; };
  }, [token, kind, who, q]);
  async function older() {
    if (!log) return;
    setLoading(true);
    try { const d = await fetchLog(token, { kind, who, q, before: log.next }); setLog({ ...d, list: [...log.list, ...d.list] }); } catch (e) { problem(e); }
    setLoading(false);
  }

  const days: [string, Change[]][] = [];
  for (const c of log?.list ?? []) { const d = dayOf(c.at); if (days.at(-1)?.[0] !== d) days.push([d, []]); days.at(-1)![1].push(c); }
  const narrowed = !!(kind || who || q), yesterday = addDays(today, -1);

  return (
    <Card title="Recent changes" hint="Everything changed in this app, and who changed it.">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">
        <div className="room-sm:col-span-2">
          <Label htmlFor="ch-q">Find a change</Label>
          <div className="relative">
            <IconSearch size={19} stroke={1.8} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
            <input id="ch-q" type="search" className={cn(fieldClass, "pl-11")} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="e.g. tiramisu" maxLength={60} />
          </div>
        </div>
        <div>
          <Label htmlFor="ch-kind">About</Label>
          <select id="ch-kind" className={fieldClass} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Everything</option>
            {CHANGE_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </div>
        <div>
          <Label htmlFor="ch-who">Who</Label>
          <select id="ch-who" className={fieldClass} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Everyone</option>
            {(log?.people ?? []).map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
      </div>

      {failed && <p role="alert" className="mt-4 mb-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.96rem] text-tomato-ink">{failed}</p>}
      {!log ? (!failed && <p className="mt-5 mb-0 flex items-center gap-2 text-ink-soft"><IconLoader2 className="animate-spin" size={20} aria-hidden="true" /> Loading…</p>) : (
        <div className={cn("transition-opacity", loading && "opacity-60")} aria-busy={loading}>
          {days.map(([d, list]) => (
            <section key={d} aria-label={d === today ? "Today" : longDate(d)} className="mt-6">
              <h3 className="m-0 mb-3 flex items-baseline gap-2.5 font-sans text-[1.08rem] font-semibold tracking-normal text-ink">
                {d === today ? "Today" : d === yesterday ? "Yesterday" : longDate(d)}
                {(d === today || d === yesterday) && <span className="text-[0.94rem] font-normal text-ink-soft">{longDate(d)}</span>}
              </h3>
              <ol className="m-0 list-none p-0">
                {list.map((c) => {
                  const I = ICONS[c.kind] ?? IconSettings;
                  return (
                    <li key={c.id} className="relative flex gap-3.5 pb-4 before:absolute before:top-10 before:bottom-0 before:left-5 before:w-px before:bg-ink/12 before:content-[''] last:pb-0 last:before:hidden">
                      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-gold/18 text-gold-ink" aria-hidden="true"><I size={21} stroke={1.6} /></span>
                      <div className="min-w-0 pt-0.5">
                        <p className="m-0 text-[1rem] leading-snug text-ink">{c.action}</p>
                        <p className="m-0 mt-0.5 text-[0.92rem] text-ink-soft">{timeOf(c.at)} · {c.who}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
          {!log.list.length && <p className="mt-5 mb-0 text-ink-soft">{narrowed ? "Nothing like that in the changes." : "Nothing yet."}</p>}
          {log.next > 0 && <Btn kind="light" className="mt-5 w-full" disabled={loading} onClick={older}>Show older changes</Btn>}
        </div>
      )}
      <p role="status" className="sr-only">{log && !loading ? `${log.list.length}${log.next ? " or more" : ""} changes` : ""}</p>
    </Card>
  );
}
