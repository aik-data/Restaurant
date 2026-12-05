/*
 * Menu: tonight's special and the whole menu (MenuManager.tsx, which lays
 * them out): every dish with its price, where it shows and what's in stock, a
 * full editor for each, the add-ons, Clover's prices, Clover items to add,
 * and Print menu.
 * Tonight's special works like a dish on the menu: its price comes from its
 * item in Clover, it can come with a house salad or soup (the customer picks
 * one when they order it online), and it can have add-ons.
 */
import { useState, type FormEvent } from "react";
import { IconAlertTriangle } from "@tabler/icons-react";
import { D } from "@/lib/data";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { nameScore } from "@/lib/menu-live.js";
import type { State } from "./api";
import type { Run } from "./KitchenApp";
import { CloverSearch } from "./MenuClover";
import MenuManager, { type Say, type SpecialMenu } from "./MenuManager";
import { usable } from "./menu-model";
import { Btn, Card, fieldClass, Label, Toggle } from "./ui";

/** onMenuChanged: a menu change (a dish added, moved to another page...) reloads the kitchen state, so stock follows */
export default function MenuTab({ state, run, busy, token, onSignedOut, onMenuChanged, say }: {
  state: State; run: Run; busy: boolean; token: string; onSignedOut: (why: string) => void; onMenuChanged?: () => void; say: Say;
}) {
  return <MenuManager state={state} run={run} busy={busy} token={token} onSignedOut={onSignedOut} onChanged={onMenuChanged} say={say} special={(menu) => <Special state={state} run={run} busy={busy} menu={menu} />} />;
}

/** "house salad or soup" */
const SIDES = (() => {
  const s = D.pickup.servedWith.sides.map((x) => x.toLowerCase());
  return s.length > 1 ? s.slice(0, -1).join(", ") + " or " + s[s.length - 1] : s[0] || "";
})();
const orList = (xs: string[]) => (xs.length > 1 ? xs.slice(0, -1).join(", ") + " or " + xs[xs.length - 1] : xs[0] || "");

type Form = { name: string; desc: string; ref: string; sides: boolean; addOns: string[] };

/** menu: Clover's items and the add-ons (null while the menu loads) */
function Special({ state, run, busy, menu }: { state: State; run: Run; busy: boolean; menu: SpecialMenu | null }) {
  const sp = state.live.special;
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState<Form>({ name: "", desc: "", ref: "", sides: true, addOns: [] });
  const [picking, setPicking] = useState(false);
  const [err, setErr] = useState("");
  const special = state.menu.find((s) => s.id === "special")?.items[0];
  const item = f.ref ? menu?.byRef.get(f.ref) : undefined;
  const addOnNames = (ids: string[]) => (menu?.addOns ?? []).filter((a) => ids.includes(a.id)).map((a) => a.name.toLowerCase());

  const open = () => {
    const ref = sp?.ref || "";
    setF(sp ? { name: sp.name, desc: sp.desc, ref, sides: sp.sides, addOns: sp.addOns } : { name: "", desc: "", ref: "", sides: true, addOns: [] });
    setPicking(!ref);
    setErr("");
    setEditing(true);
  };
  async function save(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!f.name.trim()) return setErr("Give the special a name.");
    if (!f.ref || !item) return setErr("Choose the special's item in Clover: its price comes from there.");
    if (!usable(item)) return setErr(`${item.name} has no set price in Clover. Give it a price in Clover first.`);
    if (await run({ action: "special", name: f.name, desc: f.desc, ref: f.ref, sides: f.sides, addOns: f.addOns })) setEditing(false);
  }

  // The Clover items most likely to be tonight's special: the Specials category, and names like the one typed
  const suggested = menu
    ? menu.clover
        .filter((c) => c.kind === "item" && !c.gone)
        .map((c) => ({ c, score: Math.max(/special/i.test(c.category) ? 0.6 : 0, f.name.trim() ? nameScore(f.name, c.name) : 0) }))
        .filter((x) => x.score >= 0.5)
        .sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name))
        .slice(0, 8)
        .map((x) => x.c)
    : [];

  return (
    <Card title="Tonight's special" hint="Shows at the top of the pickup menu and on the home page, tonight only. Its price comes from its item in Clover, like every dish.">
      {editing ? (
        <form onSubmit={save} className="grid gap-4" noValidate>
          <div>
            <Label htmlFor="sp-name">Dish</Label>
            <input id="sp-name" className={fieldClass} value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Lamb Piccata" />
          </div>
          <div>
            <Label htmlFor="sp-desc" extra={`${f.desc.length}/160`}>Description (optional)</Label>
            <textarea id="sp-desc" className={cn(fieldClass, "h-auto min-h-20 py-3")} value={f.desc} maxLength={160} onChange={(e) => setF({ ...f, desc: e.target.value })} placeholder="e.g. Braised veal shank, saffron risotto" />
          </div>

          <div>
            <p className="m-0 mb-1.5 text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">Price from Clover</p>
            {!menu ? (
              <p className="m-0 text-[0.92rem] text-ink-soft">Loading the Clover menu…</p>
            ) : item && !picking ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-paper px-3.5 py-2.5">
                <p className="m-0 text-[0.95rem] text-ink">
                  {usable(item) ? <><strong className="font-semibold tabular-nums">{money(item.price / 100)}</strong> <span className="text-ink-soft">from Clover ({item.name})</span></>
                    : <span className="text-tomato">{item.gone ? `${item.name} isn't in Clover anymore.` : `${item.name} has no set price in Clover.`}</span>}
                </p>
                <Btn kind="ghost" className="min-h-9 px-2 text-[0.86rem] underline underline-offset-2" onClick={() => setPicking(true)}>Change the Clover item</Btn>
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
                onPick={(c) => { setF({ ...f, ref: c.ref, name: f.name.trim() ? f.name : c.name.slice(0, 60) }); setPicking(false); }}
                onCancel={item ? () => setPicking(false) : undefined}
              />
            )}
            <p className="m-0 mt-2 text-[0.84rem] leading-snug text-ink-soft">Put the special in Clover with its price (or change the price of your special's item there), then choose it here.</p>
          </div>

          <div className="divide-y divide-ink/10">
            <Toggle label={`Comes with ${SIDES}`} detail={f.sides ? "Customers choose one when they order it online, like an entrée (and a dressing with the salad)." : "Served on its own."} on={f.sides} onChange={(v) => setF({ ...f, sides: v })} />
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

          {err && <p role="alert" className="m-0 text-[0.92rem] text-tomato">{err}</p>}
          <div className="flex flex-wrap gap-2">
            <Btn type="submit" kind="dark" disabled={busy || !menu}>Save special</Btn>
            <Btn kind="ghost" onClick={() => setEditing(false)}>Never mind</Btn>
          </div>
        </form>
      ) : sp ? (
        <>
          <div className="rounded-lg bg-paper px-4 py-3.5">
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
              <IconAlertTriangle size={15} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> No price from Clover, so it isn't on the pickup page. Choose Change and pick its item in Clover.
            </p>
          )}
          {special && (
            <Toggle label="Sold out" detail={special.soldOut ? "Customers can't order it anymore tonight." : "Turn on when it runs out."} on={special.soldOut} tone="tomato" disabled={busy} onChange={(v) => run({ action: "soldOut.tonight", id: "special", value: v })} />
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <Btn kind="light" onClick={open}>Change</Btn>
            <Btn kind="danger" disabled={busy} onClick={() => run({ action: "special", clear: true })}>Remove</Btn>
          </div>
        </>
      ) : (
        <Btn kind="dark" onClick={open}>Add tonight's special</Btn>
      )}
    </Card>
  );
}
