/*
 * Menu: tonight's special, marking dishes sold out for tonight (both clear
 * themselves the next morning), and the website menu with Clover's prices
 * (WebsiteMenu.tsx).
 */
import { useState, type FormEvent } from "react";
import { IconLeaf, IconSearch } from "@tabler/icons-react";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { State } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, fieldClass, Label, Toggle } from "./ui";
import WebsiteMenu from "./WebsiteMenu";

export default function MenuTab({ state, run, busy, token, onSignedOut }: { state: State; run: Run; busy: boolean; token: string; onSignedOut: (why: string) => void }) {
  const [q, setQ] = useState("");
  const dishes = state.menu.filter((s) => s.id !== "special");
  const soldOut = dishes.flatMap((s) => s.items).filter((i) => i.soldOut);
  const match = (name: string) => name.toLowerCase().includes(q.trim().toLowerCase());

  return (
    <div className="grid gap-4">
      <Special state={state} run={run} busy={busy} />

      <Card
        title="Sold out"
        hint={state.live.soldOutDaily
          ? "Tap a dish to take it off online orders. Sold-out dishes come back by themselves each morning."
          : "Tap a dish to take it off online orders. It stays sold out until you tap it again."}
      >
        {soldOut.length > 0 && (
          <div className="mb-4 rounded-lg bg-tomato/10 px-3.5 py-3 text-[0.92rem] text-ink">
            <p className="m-0"><strong className="text-tomato">{soldOut.length} sold out:</strong> {soldOut.map((d) => d.name).join(", ")}</p>
            <Btn kind="light" disabled={busy} className="mt-3 min-h-10 px-4 text-[0.88rem]" onClick={() => { if (confirm("Put every sold-out dish back on the menu?")) run({ action: "soldOut.clear" }); }}>
              Put them all back on the menu
            </Btn>
          </div>
        )}
        <div className="mb-3 border-b border-ink/10 pb-2">
          <Toggle
            label="Bring sold-out dishes back each morning"
            detail={state.live.soldOutDaily ? "On: every dish is back on the menu when the day starts." : "Off: sold-out dishes stay off until you turn them back on."}
            on={state.live.soldOutDaily}
            disabled={busy}
            onChange={(v) => run({ action: "soldOutDaily", value: v })}
          />
        </div>
        <div className="relative mb-2">
          <IconSearch size={18} stroke={1.6} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a dish" aria-label="Find a dish" className={cn(fieldClass, "pl-10")} />
        </div>
        {dishes.map((s) => {
          const items = s.items.filter((i) => match(i.name));
          if (!items.length) return null;
          return (
            <div key={s.id} className="mt-4">
              <h3 className="m-0 mb-1 font-sans text-[0.76rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">{s.title}</h3>
              <ul className="m-0 list-none divide-y divide-ink/10 p-0">
                {items.map((d) => (
                  <li key={d.id}>
                    <Toggle
                      label={<>{d.name}{d.veg && <IconLeaf size={15} stroke={1.6} className="ml-1.5 inline align-[-2px] text-veg" aria-label="vegetarian" />}</>}
                      detail={d.soldOut ? <span className="font-semibold text-tomato">Sold out</span> : money(d.price)}
                      on={d.soldOut}
                      tone="tomato"
                      disabled={busy}
                      onChange={(v) => run({ action: "soldOut", id: d.id, value: v })}
                    />
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {q && !dishes.some((s) => s.items.some((i) => match(i.name))) && <p className="mt-4 mb-0 text-ink-soft">No dish matches “{q}”.</p>}
        <p className="mt-5 mb-0 text-[0.84rem] text-ink-soft">Wine and beer aren't sold online, so they aren't listed. Prices come from Clover once they're linked below; names, descriptions and tags are changed below too.</p>
      </Card>

      <WebsiteMenu token={token} onSignedOut={onSignedOut} />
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
            <Toggle label="Sold out" detail={special.soldOut ? "Customers can't order it anymore tonight." : "Turn on when it runs out."} on={special.soldOut} tone="tomato" disabled={busy} onChange={(v) => run({ action: "soldOut", id: "special", value: v })} />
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
