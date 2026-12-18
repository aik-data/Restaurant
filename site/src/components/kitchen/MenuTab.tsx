/*
 * Menu: tonight's specials and the whole menu (MenuManager.tsx, which lays
 * them out): every dish with its price, where it shows and what's in stock, a
 * full editor for each, the add-ons, Clover's prices, Clover items to add,
 * the limited menu and Print menu.
 * Several specials can run in one night (up to MAX_TONIGHT, worker/src/specials.js).
 * Each works like a dish on the menu: its price comes from its
 * item in Clover (or, for an item priced at the register, like a generic
 * "Special", the price typed here), it can come with a house salad or soup
 * (the customer picks one when they order it online), and it can have add-ons.
 * Every special is kept on the owners' specials list with all of that, like
 * the soups: one tap runs it tonight, another takes it off (worker/src/specials.js).
 * A special runs tonight only unless it's given a later last day (in its editor,
 * or on its card once it's running); Take off ends the whole run. The website
 * only ever sees tonight's specials, never the last day.
 */
import { useEffect, useState, type FormEvent } from "react";
import { IconAlertTriangle, IconPencil, IconPlus } from "@tabler/icons-react";
import { D } from "@/lib/data";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { nameScore } from "@/lib/menu-live.js";
import { addDays, comesWithText } from "@/lib/pickup.js";
import type { Special as Tonight } from "@/lib/live";
import type { SavedSpecial, State } from "./api";
import type { Run } from "./KitchenApp";
import { CloverSearch } from "./MenuClover";
import MenuManager, { type Say, type SpecialMenu } from "./MenuManager";
import { usable } from "./menu-model";
import { Btn, Card, fieldClass, Label, shortDate, Toggle } from "./ui";

/** onMenuChanged: a menu change (a dish added, moved to another page...) reloads the kitchen state, so stock follows */
export default function MenuTab({ state, run, busy, token, onSignedOut, onMenuChanged, say }: {
  state: State; run: Run; busy: boolean; token: string; onSignedOut: (why: string) => void; onMenuChanged?: () => void; say: Say;
}) {
  return <MenuManager state={state} run={run} busy={busy} token={token} onSignedOut={onSignedOut} onChanged={onMenuChanged} say={say} special={(menu) => <Special state={state} run={run} busy={busy} menu={menu} />} />;
}

/** "garlic bread and a house salad or soup": what a special served like an entrée comes with */
const SIDES = comesWithText(D);
const orList = (xs: string[]) => (xs.length > 1 ? xs.slice(0, -1).join(", ") + " or " + xs[xs.length - 1] : xs[0] || "");
const DESC_MAX = 300;
/** The specials shown before "All N specials" */
const FEW = 12;
/** The specials that can run in one night (as worker/src/specials.js MAX_TONIGHT) */
const MAX_TONIGHT = 6;
/** How far ahead a special's last day can be (as worker/src/specials.js MAX_RUN_DAYS) */
const MAX_RUN_DAYS = 60;
/** "Tonight only" or "Tonight through Sun, Dec 21" */
const runText = (until: string, today: string) => (until > today ? `Tonight through ${shortDate(until)}` : "Tonight only");

/**
 * The editor: id is the saved special it's for ("" for a new one); price is typed (for a Clover item with no set price);
 * until: the last day it runs (YYYY-MM-DD; today: tonight only)
 */
type Form = { id: string; name: string; desc: string; ref: string; price: string; sides: boolean; addOns: string[]; until: string };
/** new: a new special; saved: one on the list; tonight: one of tonight's specials (Change) */
type Mode = "new" | "saved" | "tonight";
const BLANK: Form = { id: "", name: "", desc: "", ref: "", price: "", sides: true, addOns: ["chicken", "shrimp"], until: "" };
const priceField = (n: number | null | undefined) => (n == null ? "" : String(n));

/** menu: Clover's items and the add-ons (null while the menu loads) */
function Special({ state, run, busy, menu }: { state: State; run: Run; busy: boolean; menu: SpecialMenu | null }) {
  const tonight = state.live.specials ?? [];
  const running = new Set(tonight.map((x) => x.saved).filter(Boolean));
  const today = state.today;
  const lastDay = addDays(today, MAX_RUN_DAYS);
  const list = state.specials ?? [];
  const [mode, setMode] = useState<Mode | null>(null);
  const [f, setF] = useState<Form>(BLANK);
  const [picking, setPicking] = useState(false);
  const [err, setErr] = useState("");
  const [all, setAll] = useState(false);
  const [editingList, setEditingList] = useState(false);
  // Tonight's specials on the pickup page (with a price), for sold out
  const onPickup = state.menu.find((s) => s.id === "special")?.items ?? [];
  const item = f.ref ? menu?.byRef.get(f.ref) : undefined;
  // The Clover item has no set price (a generic "Special" priced at the register): the price is typed here
  const typed = !!item && !item.gone && !usable(item);
  const addOnNames = (ids: string[]) => (menu?.addOns ?? []).filter((a) => ids.includes(a.id)).map((a) => a.name.toLowerCase());
  const shown = all || editingList ? list : list.slice(0, FEW);

  const open = (m: Mode, form: Form, why = "") => {
    setF({ ...form, until: form.until || today });
    setPicking(!form.ref);
    setErr(why);
    setMode(m);
  };
  const openSaved = (x: SavedSpecial, why = "") =>
    open("saved", { id: x.id, name: x.name, desc: x.desc, ref: x.ref, price: priceField(x.price), sides: x.sides, addOns: x.addOns, until: tonight.find((y) => y.saved === x.id)?.until || "" }, why);
  const openTonight = (sp: Tonight) => open("tonight", { id: sp.saved || "", name: sp.name, desc: sp.desc, ref: sp.ref || "", price: priceField(sp.typed), sides: sp.sides, addOns: sp.addOns, until: sp.until || "" });
  // One tap: it runs tonight too, as saved (one that can't run as is opens to be finished); again: it's off tonight
  const pick = (x: SavedSpecial) => {
    if (running.has(x.id)) return run({ action: "special.off", id: x.id });
    if (x.cost == null) return openSaved(x, !x.item ? `Choose ${x.name}'s item in Clover, then save it.` : `${x.item.name} has no set price in Clover, so type ${x.name}'s price.`);
    run({ action: "special.pick", id: x.id });
  };
  // Saving one that runs tonight changes tonight's too
  const isTonight = mode === "tonight" || (mode === "saved" && running.has(f.id));

  async function save(e: FormEvent | null, action: "special" | "special.keep") {
    e?.preventDefault();
    setErr("");
    if (!f.name.trim()) return setErr("Give the special a name.");
    if (!f.ref || !item || item.gone) return setErr("Choose the special's item in Clover: its price comes from there.");
    const price = Number(f.price);
    if (typed && !(f.price.trim() && price >= 1 && price <= 500)) return setErr(`${item.name} has no set price in Clover, so type the special's price ($1 to $500).`);
    // The last day counts when it runs (Run it tonight, or saving one that's running); empty: tonight only
    const until = f.until || today;
    if (action === "special" && (until < today || until > lastDay)) return setErr(`Pick a last day from tonight to ${shortDate(lastDay)}.`);
    const ok = await run({ action, saved: f.id, name: f.name, desc: f.desc, ref: f.ref, price: typed ? price : null, sides: f.sides, addOns: f.addOns, ...(action === "special" ? { until } : {}) });
    if (ok) setMode(null);
  }

  // The Clover items most likely to be the special: the Specials category, and names like the one typed
  const suggested = menu
    ? menu.clover
        .filter((c) => c.kind === "item" && !c.gone)
        .map((c) => ({ c, score: Math.max(/special/i.test(c.category) ? 0.6 : 0, f.name.trim() ? nameScore(f.name, c.name) : 0) }))
        .filter((x) => x.score >= 0.5)
        .sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name))
        .slice(0, 8)
        .map((x) => x.c)
    : [];

  if (mode) {
    return (
      <Card title={mode === "new" ? "New special" : mode === "tonight" ? `Tonight: ${tonight.find((x) => x.saved === f.id)?.name ?? f.name}` : `Edit ${list.find((x) => x.id === f.id)?.name ?? "the special"}`}
        hint={isTonight ? "Changes it tonight, and the same special on your list." : "Saved on your specials list with everything below, so next time it's one tap."}>
        <form onSubmit={(e) => save(e, isTonight ? "special" : "special.keep")} className="grid gap-4" noValidate>
          <div>
            <Label htmlFor="sp-name">Dish</Label>
            <input id="sp-name" className={fieldClass} value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Lamb Piccata" />
          </div>
          <div>
            <Label htmlFor="sp-desc" extra={`${f.desc.length}/${DESC_MAX}`}>Description (optional)</Label>
            <textarea id="sp-desc" className={cn(fieldClass, "h-auto min-h-24 py-3")} value={f.desc} maxLength={DESC_MAX} onChange={(e) => setF({ ...f, desc: e.target.value })} placeholder="e.g. Braised veal shank, saffron risotto" />
          </div>

          <div>
            <p className="m-0 mb-1.5 text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">Price</p>
            {!menu ? (
              <p className="m-0 text-[0.92rem] text-ink-soft">Loading the Clover menu…</p>
            ) : item && !picking ? (
              <div className="grid gap-2 rounded-lg bg-paper px-3.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="m-0 text-[0.95rem] text-ink">
                    {usable(item) ? <><strong className="font-semibold tabular-nums">{money(item.price / 100)}</strong> <span className="text-ink-soft">from Clover ({item.name})</span></>
                      : item.gone ? <span className="text-tomato">{item.name} isn't in Clover anymore.</span>
                      : <span className="text-ink-soft">{item.name} in Clover has no set price, so type the special's price.</span>}
                  </p>
                  <Btn kind="ghost" className="min-h-9 px-2 text-[0.86rem] underline underline-offset-2" onClick={() => setPicking(true)}>Change the Clover item</Btn>
                </div>
                {typed && (
                  <div className="max-w-44">
                    <Label htmlFor="sp-price">Price</Label>
                    <div className="relative">
                      <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true">$</span>
                      <input id="sp-price" className={cn(fieldClass, "pl-7 tabular-nums")} inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value.replace(/[^\d.]/g, "") })} placeholder="e.g. 28" />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <CloverSearch
                id="sp-clover"
                label="The special's item in Clover"
                clover={menu.clover.filter((c) => c.kind === "item" && !c.gone)}
                suggested={suggested}
                current={f.ref}
                busy={busy}
                empty="Search the Clover menu for the special."
                onPick={(c) => { setF({ ...f, ref: c.ref, name: f.name.trim() ? f.name : c.name.slice(0, 60) }); setPicking(false); setErr(""); }}
                onCancel={item ? () => setPicking(false) : undefined}
              />
            )}
            <p className="m-0 mt-2 text-[0.84rem] leading-snug text-ink-soft">A special with its own item in Clover (in your Specials category) takes Clover's price. For your generic Special, which has no set price in Clover, type the price here.</p>
          </div>

          <div className="divide-y divide-ink/10">
            <Toggle label={`Comes with ${SIDES}`} detail={f.sides ? "Customers choose the salad or soup when they order it online, like an entrée (and a dressing with the salad)." : "Served on its own."} on={f.sides} onChange={(v) => setF({ ...f, sides: v })} />
            {(menu?.addOns ?? []).map((a) => (
              <Toggle
                key={a.id}
                label={`Add ${a.name.toLowerCase()}`}
                detail={a.price != null ? `Customers can add it for +${money(a.price)}.` : "No price in Clover yet, so it isn't offered."}
                on={f.addOns.includes(a.id)}
                onChange={(v) => setF({ ...f, addOns: v ? [...f.addOns, a.id] : f.addOns.filter((x) => x !== a.id) })}
              />
            ))}
          </div>

          <div className="max-w-64">
            <Label htmlFor="sp-until">Last day</Label>
            <input id="sp-until" type="date" className={fieldClass} min={today} max={lastDay} value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} aria-describedby="sp-until-text" />
            <p id="sp-until-text" className="m-0 mt-1.5 text-[0.86rem] text-ink-soft">{runText(f.until || today, today)}{!isTonight && ", once you run it"}. It comes off by itself after the last day.</p>
          </div>

          {err && <p role="alert" className="m-0 text-[0.92rem] text-tomato">{err}</p>}
          <div className="flex flex-wrap gap-2">
            {isTonight ? (
              <Btn type="submit" kind="dark" disabled={busy || !menu}>Save special</Btn>
            ) : (
              <>
                <Btn kind="dark" disabled={busy || !menu} onClick={() => save(null, "special")}>Run it tonight</Btn>
                <Btn kind="light" disabled={busy || !menu} onClick={() => save(null, "special.keep")}>Save for later</Btn>
              </>
            )}
            <Btn kind="ghost" onClick={() => setMode(null)}>Never mind</Btn>
          </div>
          {mode === "saved" && f.id && (
            <Btn kind="ghost" className="min-h-9 justify-self-start px-0 text-[0.86rem] text-tomato underline underline-offset-2 hover:text-tomato" disabled={busy}
              onClick={async () => { if (await run({ action: "special.forget", id: f.id })) setMode(null); }}>
              Take it off the list
            </Btn>
          )}
        </form>
      </Card>
    );
  }

  return (
    <Card title="Tonight's specials" hint={`Shown at the top of the pickup menu and on the home page. Tap your specials to run them tonight (up to ${MAX_TONIGHT}); tap one again to take it off. To keep one running for several days, give it a later last day.`}>
      {tonight.length > 0 ? (
        <ul className="m-0 mb-4 grid list-none gap-3 p-0" aria-label="Tonight's specials">
          {tonight.map((sp) => {
            const item = onPickup.find((it) => it.id === sp.id);
            return (
              <li key={sp.id}>
                <div className="rounded-lg bg-gold/15 px-4 py-3.5">
                  <p className="m-0 font-display text-[1.5rem] leading-tight text-ink">
                    {sp.name} {sp.price != null && <span className="font-sans text-[1rem] text-ink-soft tabular-nums">{money(sp.price)}</span>}
                  </p>
                  {sp.desc && <p className="m-0 mt-1 text-[0.92rem] text-ink-soft">{sp.desc}</p>}
                  {(sp.sides || sp.addOns.length > 0) && (
                    <p className="m-0 mt-1 text-[0.88rem] text-ink-soft">
                      {[sp.sides ? `Comes with ${SIDES}` : "", addOnNames(sp.addOns).length ? `add ${orList(addOnNames(sp.addOns))}` : ""].filter(Boolean).join(" · ").replace(/^a/, "A")}
                    </p>
                  )}
                </div>
                {sp.price == null && (
                  <p role="status" className="m-0 mt-2 text-[0.92rem] text-tomato">
                    <IconAlertTriangle size={15} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> No price, so it isn't on the pickup page. Choose Change and pick its item in Clover (or type its price).
                  </p>
                )}
                {item && (
                  <Toggle label={`${sp.name} sold out`} detail={item.soldOut ? `Customers can't order it anymore tonight.${(sp.until ?? today) > today ? " It's back tomorrow." : ""}` : "Turn on when it runs out."} on={item.soldOut} tone="tomato" disabled={busy} onChange={(v) => run({ action: "soldOut.tonight", id: sp.id, value: v })} />
                )}
                {sp.saved && <LastDay sp={sp} today={today} lastDay={lastDay} run={run} busy={busy} />}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Btn kind="light" onClick={() => openTonight(sp)} aria-label={`Change ${sp.name}`}>Change</Btn>
                  {(sp.until ?? today) > today ? (
                    <Btn kind="danger" disabled={busy} onClick={() => run({ action: "special.off", id: sp.saved })} aria-label={`Take ${sp.name} off`}>Take it off</Btn>
                  ) : (
                    <Btn kind="danger" disabled={busy} onClick={() => run({ action: "special.off", id: sp.saved })} aria-label={`Take ${sp.name} off tonight`}>Take off tonight</Btn>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-0 mb-4 text-[0.95rem] text-ink">No specials tonight.</p>
      )}

      {list.length > 0 && (
        <>
          <p className="m-0 mb-2 text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">Your specials</p>
          <ul className="m-0 mb-2 flex list-none flex-wrap gap-2 p-0" aria-label="Your specials">
            {shown.map((x) => {
              const on = running.has(x.id);
              return (
                <li key={x.id} className="flex">
                  <button type="button" disabled={busy} aria-pressed={editingList ? undefined : on}
                    onClick={() => (editingList ? openSaved(x) : pick(x))}
                    aria-label={editingList ? `Edit ${x.name}` : undefined}
                    className={cn("inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-ink/20 bg-white px-4 text-left text-[0.9rem] text-ink disabled:cursor-wait",
                      on && !editingList && "border-gold-ink bg-gold/20 font-semibold", editingList && "hover:border-ink")}>
                    {x.name}
                    {x.cost != null ? <span className="font-normal text-ink-soft tabular-nums">{money(x.cost)}</span>
                      : <IconAlertTriangle size={15} stroke={1.8} className="text-tomato" aria-label={x.item ? "needs a price" : "needs its Clover item"} />}
                    {editingList && <IconPencil size={14} stroke={1.8} className="text-ink-soft" aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mb-3 flex flex-wrap gap-x-4">
            {!editingList && list.length > FEW && (
              <Btn kind="ghost" className="min-h-9 px-0 text-[0.86rem] underline underline-offset-2" onClick={() => setAll((a) => !a)}>{all ? "Fewer" : `All ${list.length} specials`}</Btn>
            )}
            <Btn kind="ghost" className="min-h-9 px-0 text-[0.86rem] underline underline-offset-2" onClick={() => setEditingList((v) => !v)}>{editingList ? "Done" : "Edit the list"}</Btn>
          </div>
          {editingList && <p className="mt-0 mb-3 text-[0.86rem] text-ink-soft">Tap a special to change it or take it off the list.</p>}
        </>
      )}
      <Btn kind={tonight.length ? "light" : "dark"} onClick={() => open("new", BLANK)}>
        <IconPlus size={17} stroke={2} aria-hidden="true" /> New special
      </Btn>
    </Card>
  );
}

/**
 * A running special's last day, on its card: tonight only, or through a later day.
 * Saved with its button (a date typed digit by digit passes through other days).
 */
function LastDay({ sp, today, lastDay, run, busy }: { sp: Tonight; today: string; lastDay: string; run: Run; busy: boolean }) {
  const saved = sp.until && sp.until > today ? sp.until : today;
  const [v, setV] = useState(saved);
  const [err, setErr] = useState("");
  useEffect(() => setV(saved), [saved]);
  const id = `until-${sp.id}`;
  const changed = !!v && v !== saved;
  async function save() {
    setErr("");
    if (v < today || v > lastDay) return setErr(`Pick a last day from tonight to ${shortDate(lastDay)}.`);
    await run({ action: "special.until", id: sp.saved, until: v });
  }
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-full max-w-56">
          <Label htmlFor={id}>Last day</Label>
          <input id={id} type="date" className={fieldClass} min={today} max={lastDay} value={v} onChange={(e) => { setV(e.target.value); setErr(""); }} aria-describedby={`${id}-text`} />
        </div>
        {changed && <Btn kind="dark" disabled={busy} onClick={save} aria-label={`Save ${sp.name}'s last day`}>Save</Btn>}
      </div>
      <p id={`${id}-text`} className="m-0 mt-1.5 text-[0.86rem] text-ink-soft">{runText(saved, today)}{saved > today ? ". It comes off by itself after that." : ". Set a later day to keep it running."}</p>
      {err && <p role="alert" className="m-0 mt-1 text-[0.9rem] text-tomato">{err}</p>}
    </div>
  );
}
