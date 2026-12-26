/*
 * The Menu tab and Clover: the Prices from Clover card (refresh, how many
 * prices are linked), one price and how it lines up with Clover, and the
 * search for a Clover item (a price's item, a new add-on, tonight's special).
 */
import { useState, type ReactNode } from "react";
import { IconAlertTriangle, IconCheck, IconRefresh } from "@tabler/icons-react";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { nameScore, suggest } from "@/lib/menu-live.js";
import type { CloverItem, MenuScreen, MenuSlot } from "./api";
import { ago, type Act, type Status } from "./menu-model";
import { Btn, Card, fieldClass, Label } from "./ui";

export function CloverCard({ data, status, act, working, className }: { data: MenuScreen; status: Map<string, Status>; act: Act; working: boolean; className?: string }) {
  const count = (k: Status["kind"]) => [...status.values()].filter((s) => s.kind === k).length;
  const linked = data.slots.length - count("none");
  const synced = data.sync?.at;
  return (
    <Card
      className={className}
      title="Prices from Clover"
      hint="Every price on the website comes from Clover: each dish, add-on and upgrade is linked to its item in Clover (in its editor). Change a price in Clover and the website follows within the hour, or right away with Refresh from Clover. A dish that isn't linked has no price and can't be ordered online."
    >
      {!data.ready && <p className="m-0 mb-3 rounded-lg bg-tomato/10 px-3.5 py-3 text-[0.92rem] text-ink">The Clover merchant ID and API token aren't saved in Cloudflare yet, so the menu can't be read from Clover.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-[0.92rem] text-ink-soft">
          {synced ? <>Read from Clover {ago(synced)}: {data.sync?.items ?? 0} items, {data.sync?.modifiers ?? 0} modifiers.</> : "Not read from Clover yet."}
        </p>
        <Btn kind="light" disabled={working || !data.ready} onClick={() => act({ action: "sync" })}><IconRefresh size={18} stroke={1.6} /> Refresh from Clover</Btn>
      </div>
      {data.sync && !data.sync.ok && data.sync.error && (
        <p role="alert" className="mt-3 mb-0 rounded-lg bg-tomato/10 px-3.5 py-3 text-[0.92rem] text-ink"><strong className="text-tomato">Last try {ago(data.sync.tried)}:</strong> {data.sync.error}</p>
      )}
      <ul className="m-0 mt-3 grid list-none grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-2 p-0 text-[0.9rem]">
        <Fact n={linked} of={data.slots.length} text="prices linked" />
        <Fact n={count("none")} text="not linked" warn />
        <Fact n={count("gone") + count("noprice")} text="Clover problems" warn />
      </ul>
    </Card>
  );
}

function Fact({ n, of, text, warn }: { n: number; of?: number; text: string; warn?: boolean }) {
  return (
    <li className={cn("rounded-lg bg-paper px-3 py-2", warn && n > 0 && "bg-gold/15")}>
      <strong className="text-ink tabular-nums">{n}{of != null ? ` of ${of}` : ""}</strong> <span className="text-ink-soft">{text}</span>
    </li>
  );
}

/**
 * One price and how it lines up with Clover.
 * orderable: a dish (it can't be ordered online without one), or an add-on or upgrade (it isn't offered without one)
 */
export function PriceLine({ st, label, orderable = true, auto }: { st: Status; label?: string; orderable?: boolean; auto?: boolean }) {
  const what = orderable ? "can't be ordered online" : "isn't offered online";
  let line: ReactNode, tone = "text-ink-soft";
  switch (st.kind) {
    case "none": line = <>No price · not linked to Clover, so it {what}</>; tone = "text-gold-ink"; break;
    case "ok": line = <><IconCheck size={15} stroke={2} className="inline align-[-2px] text-veg" aria-hidden="true" /> <strong className="font-semibold text-ink tabular-nums">{money(st.cp)}</strong> from Clover ({st.c.name})</>; break;
    case "gone": line = <><IconAlertTriangle size={15} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> {st.c.name} isn't in Clover anymore, so it has no price</>; tone = "text-tomato"; break;
    case "noprice": line = <><IconAlertTriangle size={15} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> {st.c.name} has no set price in Clover, so it {what}. Give it a price in Clover.</>; tone = "text-tomato"; break;
  }
  return (
    <p className="m-0 text-[0.9rem]">
      {label && <span className="font-medium text-ink">{label}: </span>}
      <span className={tone}>{line}</span>
      {auto && st.kind !== "none" && <span className="text-ink-soft"> · matched by name</span>}
    </p>
  );
}

/** One price on the menu and how it lines up with Clover (a dish whose item is gone is hidden from the website) */
export function SlotLine({ slot, st, label }: { slot: MenuSlot; st: Status; label?: string }) {
  if (st.kind === "gone" && slot.kind === "dish") {
    return (
      <p className="m-0 text-[0.9rem] text-tomato">
        {label && <span className="font-medium text-ink">{label}: </span>}
        <IconAlertTriangle size={15} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> {st.c.name} isn't in Clover anymore, so it's hidden from the website
      </p>
    );
  }
  return <PriceLine st={st} label={label ?? slot.label} orderable={slot.kind === "dish" || slot.kind === "size"} auto={slot.link?.auto} />;
}

/** Link a price to a Clover item: the best matches first, or search */
export function SlotPicker({ slot, clover, byRef, act, busy }: { slot: MenuSlot; clover: CloverItem[]; byRef: Map<string, CloverItem>; act: Act; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const current = slot.link?.ref || "";
  if (!open) {
    return (
      <Btn kind="ghost" className="mt-1 min-h-9 px-0 text-[0.9rem] underline underline-offset-2" disabled={busy} onClick={() => setOpen(true)}>
        {current ? "Change the Clover item" : "Link to a Clover item"}
      </Btn>
    );
  }
  const live = clover.filter((c) => !c.gone);
  return (
    <CloverSearch
      id={"pick-" + slot.slot.replace(/[^a-z0-9]/gi, "-")}
      label={`Clover item for ${slot.label}`}
      clover={live}
      suggested={suggest(slot, live, 4).map((x: { ref: string }) => byRef.get(x.ref)!).filter(Boolean)}
      current={current}
      busy={busy}
      onPick={async (c) => { if (!(await act({ action: "link", slot: slot.slot, ref: c.ref }))) setOpen(false); }}
      onCancel={() => setOpen(false)}
    />
  );
}

/**
 * Find a Clover item: the suggested ones until something is typed, then the
 * closest names. current: the one chosen now (outlined).
 */
export function CloverSearch({ id, label, clover, suggested, current, busy, onPick, onCancel, empty }: {
  id: string; label: string; clover: CloverItem[]; suggested: CloverItem[]; current?: string; busy: boolean;
  onPick: (c: CloverItem) => void; onCancel?: () => void; empty?: string;
}) {
  const [q, setQ] = useState("");
  const t = q.trim().toLowerCase();
  const picks = t
    ? clover.map((c) => ({ c, score: Math.max(nameScore(q, c.name), c.name.toLowerCase().includes(t) ? 0.9 : 0) })).filter((x) => x.score >= 0.4).sort((a, b) => b.score - a.score).slice(0, 8).map((x) => x.c)
    : suggested;
  return (
    <div className="mt-2 rounded-lg bg-paper p-3">
      <Label htmlFor={id}>{label}</Label>
      <input id={id} type="search" className={fieldClass} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the Clover menu" autoComplete="off" />
      <ul className="m-0 mt-2 grid grid-cols-[minmax(0,1fr)] list-none gap-1.5 p-0">
        {picks.map((c) => (
          <li key={c.ref}>
            <button type="button" disabled={busy} onClick={() => onPick(c)}
              className={cn("flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-lg border border-ink/15 bg-white px-3 text-left text-[0.92rem] text-ink", current === c.ref && "border-ink")}>
              <span>{c.name}<span className="text-ink-soft">{c.kind === "modifier" ? ` · add-on${c.group ? ` in ${c.group}` : ""}` : c.category ? ` · ${c.category}` : ""}</span></span>
              <span className="text-ink-soft tabular-nums">{c.priceType === "FIXED" ? money(c.price / 100) : "price at register"}</span>
            </button>
          </li>
        ))}
        {!picks.length && <li className="text-[0.9rem] text-ink-soft">{q ? "Nothing in Clover by that name." : empty ?? "No close match in Clover. Search for it above."}</li>}
      </ul>
      {onCancel && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Btn kind="ghost" className="min-h-10 px-3 text-[0.9rem]" onClick={onCancel}>Never mind</Btn>
        </div>
      )}
    </div>
  );
}
