/*
 * Menu: tonight's special, then the whole menu (MenuManager.tsx): every dish
 * with its price, where it shows and what's in stock, a full editor for each,
 * Clover's prices, Clover items to add, and Print menu.
 */
import { useState, type FormEvent } from "react";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { State } from "./api";
import type { Run } from "./KitchenApp";
import MenuManager, { type Say } from "./MenuManager";
import { Btn, Card, fieldClass, Label, Toggle } from "./ui";

/** onMenuChanged: a menu change (a dish added, moved to another page...) reloads the kitchen state, so stock follows */
export default function MenuTab({ state, run, busy, token, onSignedOut, onMenuChanged, say }: {
  state: State; run: Run; busy: boolean; token: string; onSignedOut: (why: string) => void; onMenuChanged?: () => void; say: Say;
}) {
  return (
    <div className="grid gap-4">
      <Special state={state} run={run} busy={busy} />
      <MenuManager state={state} run={run} busy={busy} token={token} onSignedOut={onSignedOut} onChanged={onMenuChanged} say={say} />
    </div>
  );
}

function Special({ state, run, busy }: { state: State; run: Run; busy: boolean }) {
  const sp = state.live.special;
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ name: "", desc: "", price: "" });
  const [err, setErr] = useState("");
  const special = state.menu.find((s) => s.id === "special")?.items[0];

  const open = () => {
    setF(sp ? { name: sp.name, desc: sp.desc, price: String(sp.price) } : { name: "", desc: "", price: "" });
    setErr("");
    setEditing(true);
  };
  async function save(e: FormEvent) {
    e.preventDefault();
    const price = Number(f.price.replace(/[$,\s]/g, ""));
    if (!f.name.trim()) return setErr("Give the special a name.");
    if (!(price >= 1)) return setErr("Enter the price, like 28 or 28.50.");
    if (await run({ action: "special", name: f.name, desc: f.desc, price })) setEditing(false);
  }

  return (
    <Card title="Tonight's special" hint="Shows at the top of the pickup menu and on the home page, tonight only.">
      {editing ? (
        <form onSubmit={save} className="grid gap-4" noValidate>
          <div>
            <Label htmlFor="sp-name">Dish</Label>
            <input id="sp-name" className={fieldClass} value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Osso Buco" />
          </div>
          <div>
            <Label htmlFor="sp-desc" extra={`${f.desc.length}/160`}>Description (optional)</Label>
            <textarea id="sp-desc" className={cn(fieldClass, "h-auto min-h-20 py-3")} value={f.desc} maxLength={160} onChange={(e) => setF({ ...f, desc: e.target.value })} placeholder="e.g. Braised veal shank, saffron risotto" />
          </div>
          <div className="max-w-[180px]">
            <Label htmlFor="sp-price">Price ($)</Label>
            <input id="sp-price" className={fieldClass} inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} placeholder="28" />
          </div>
          {err && <p role="alert" className="m-0 text-[0.92rem] text-tomato">{err}</p>}
          <div className="flex flex-wrap gap-2">
            <Btn type="submit" kind="dark" disabled={busy}>Save special</Btn>
            <Btn kind="ghost" onClick={() => setEditing(false)}>Never mind</Btn>
          </div>
        </form>
      ) : sp ? (
        <>
          <div className="rounded-lg bg-paper px-4 py-3.5">
            <p className="m-0 font-display text-[1.5rem] leading-tight text-ink">{sp.name} <span className="font-sans text-[1rem] text-ink-soft tabular-nums">{money(sp.price)}</span></p>
            {sp.desc && <p className="m-0 mt-1 text-[0.92rem] text-ink-soft">{sp.desc}</p>}
          </div>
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
