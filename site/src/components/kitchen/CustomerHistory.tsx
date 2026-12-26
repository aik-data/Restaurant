/*
 * One guest's history in the kitchen app: what they've done online, at their tables and in
 * catering, and what it adds up to (worker/src/guests.js works it out). CustomerHistory is the
 * top of a customer's card in Promos > Customers; GuestBadges is the line on each reservation.
 * In-store sales aren't in it: Clover doesn't tell us who paid.
 */
import { IconAlertTriangle, IconCalendarUser, IconConfetti, IconShoppingBag, IconStar } from "@tabler/icons-react";
import type { ReactNode } from "react";
import { cash } from "@/lib/format";
import { timeLabel, toMinutes } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";
import type { CustomerDetail, GuestBadge, GuestEvent, GuestTag } from "./api";
import { shortDate, ShowMore } from "./ui";

/** 1st, 2nd, 3rd, 4th, 11th, 22nd */
export function ordinal(n: number) {
  const t = n % 100;
  return n + (t >= 11 && t <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
}
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

const TONE: Record<GuestTag["tone"], string> = {
  good: "bg-[#E6F0E1] text-[#2F5A26]",
  plain: "bg-ink/8 text-ink",
  warn: "bg-gold/25 text-ink",
  bad: "bg-tomato/10 text-tomato-ink",
};

function Pill({ tone, children }: { tone: GuestTag["tone"]; children: ReactNode }) {
  return <li className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.8rem] font-semibold", TONE[tone])}>{children}</li>;
}
const PILLS = "m-0 flex list-none flex-wrap gap-1.5 p-0";

/** The line on a reservation: "4th visit · Regular · 1 no-show · 5 online orders" */
export function GuestBadges({ g, className }: { g?: GuestBadge | null; className?: string }) {
  if (!g) return null;
  return (
    <ul className={cn(PILLS, className)} aria-label="Guest history">
      <Pill tone="plain">{g.visit === 1 ? "First visit" : `${ordinal(g.visit)} visit`}</Pill>
      {g.regular && <Pill tone="good"><IconStar size={12} aria-hidden="true" /> Regular</Pill>}
      {g.noshows > 0 && <Pill tone="bad"><IconAlertTriangle size={12} aria-hidden="true" /> {plural(g.noshows, "no-show")}</Pill>}
      {g.orders > 0 && <Pill tone="plain">{plural(g.orders, "online order")}</Pill>}
    </ul>
  );
}

function Tile({ label, value, sub, bad }: { label: string; value: ReactNode; sub?: string; bad?: boolean }) {
  return (
    <div className="rounded-lg bg-white px-3 py-2.5">
      <dt className="text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">{label}</dt>
      <dd className={cn("m-0 mt-1 font-display text-[1.35rem] leading-none tabular-nums", bad ? "text-tomato-ink" : "text-ink")}>{value}</dd>
      {sub && <p className="m-0 mt-1 text-[0.8rem] text-ink-soft">{sub}</p>}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2 py-1">
      <dt className="text-[0.9rem] text-ink-soft">{label}</dt>
      <dd className="m-0 text-[0.9rem] text-ink">{children}</dd>
    </div>
  );
}

const ago = (days: number) => (days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`);
const ICON: Record<GuestEvent["kind"], typeof IconShoppingBag> = { order: IconShoppingBag, reservation: IconCalendarUser, catering: IconConfetti };
const BAD = new Set(["cancelled", "noshow", "declined"]);

/** The KPIs, the facts and everything they've done, newest first */
export function CustomerHistory({ d }: { d: CustomerDetail }) {
  const s = d.stats;
  const o = s.orders, r = s.reservations;
  const usual = [s.usual.day ? `${s.usual.day}s` : "", s.usual.time ? `around ${s.usual.time}` : ""].filter(Boolean).join(", ");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {d.tags.length > 0 && (
        <ul className={PILLS} aria-label="Tags">
          {d.tags.map((t) => <Pill key={t.key} tone={t.tone}>{t.label}</Pill>)}
        </ul>
      )}
      <dl className="m-0 grid grid-cols-2 gap-2 room-sm:grid-cols-4">
        <Tile label="Online orders" value={o.count} sub={o.count ? `${cash(o.average)} on average` : "None yet"} />
        <Tile label="Spent online" value={cash(o.spent)} sub={s.rank ? `${ordinal(s.rank.place)} of ${s.rank.of} customers` : undefined} />
        <Tile label="Visits" value={r.seated} sub={r.lastVisit ? `Last ${shortDate(r.lastVisit)}` : r.count ? plural(r.count, "reservation") : "No reservations yet"} />
        <Tile label="No-shows" value={r.noshows} bad={r.noshows > 0} sub={r.cancelled ? `${r.cancelled} cancelled` : undefined} />
      </dl>
      <dl className="m-0">
        {o.last && <Fact label="Last order">{shortDate(o.last)} ({ago(o.daysSince ?? 0)}){o.every ? ` · ${o.every.toLowerCase()}` : ""}</Fact>}
        {usual && <Fact label="Usually orders">{usual}</Fact>}
        {s.favorites.length > 0 && <Fact label="Favorites">{s.favorites.map((f) => `${f.name} (${f.qty})`).join(" · ")}</Fact>}
        {r.count > 0 && (
          <Fact label="Reservations">
            {[plural(r.count, "made", "made"), r.seated ? `${r.seated} seated` : "", r.upcoming ? `${r.upcoming} coming up` : "", r.party ? `party of ${r.party} on average` : ""].filter(Boolean).join(" · ")}
          </Fact>
        )}
        {r.next && <Fact label="Next visit">{shortDate(r.next.date)} at {r.next.time}, party of {r.next.party} ({r.next.number})</Fact>}
        {(s.codes.received > 0 || s.codes.used > 0) && <Fact label="Codes">Used {s.codes.used} of {s.codes.received}{s.codes.saved ? ` · saved ${cash(s.codes.saved)}` : ""}</Fact>}
        {s.catering.count > 0 && <Fact label="Catering">{plural(s.catering.count, "request")}{s.catering.paid ? ` · ${cash(s.catering.paid)} paid` : ""}</Fact>}
      </dl>
      {d.timeline.length > 0 && (
        <div>
          <h3 className="m-0 mb-1 text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">History</h3>
          <ShowMore items={d.timeline} first={8}>
          {(timeline) => (
          <ul className="m-0 list-none p-0 text-[0.9rem]" aria-label="History">
            {timeline.map((e, i) => {
              const Icon = ICON[e.kind];
              return (
                <li key={`${e.kind}-${e.number}-${i}`} className={cn("grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-start gap-2 py-1.5", BAD.has(e.status) && "text-ink-soft")}>
                  <Icon size={17} stroke={1.6} className="mt-0.5 text-ink-soft" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="font-medium">{shortDate(e.date)}{e.time ? `, ${timeLabel(toMinutes(e.time))}` : ""}</span>
                    {" · "}{e.text}{e.number ? ` · ${e.number}` : ""}
                    {e.detail && <span className={cn("text-ink-soft", e.status === "noshow" && "font-semibold text-tomato-ink")}> · {e.detail}</span>}
                  </span>
                  <span className="tabular-nums">{e.amount != null ? cash(e.amount) : ""}</span>
                </li>
              );
            })}
          </ul>
          )}
          </ShowMore>
        </div>
      )}
    </div>
  );
}
