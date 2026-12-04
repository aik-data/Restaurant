/*
 * Menu: tonight's special, what's in stock (the Sold out card), and the
 * website menu with Clover's prices (WebsiteMenu.tsx).
 * Each dish is available, sold out tonight (still on the menu and pickup
 * pages, marked sold out, back by itself tomorrow morning) or out of stock
 * (off the menu and pickup pages until it's set back to available).
 */
import { useState, type FormEvent } from "react";
import { IconChevronDown, IconLeaf, IconSearch } from "@tabler/icons-react";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { State, Stock, StockDish } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, fieldClass, Label, Toggle } from "./ui";
import WebsiteMenu from "./WebsiteMenu";

const STOCK: { value: Stock; label: string }[] = [
  { value: "in", label: "Available" },
  { value: "tonight", label: "Sold out tonight" },
  { value: "out", label: "Out of stock" },
];

/** Where a dish shows, when it isn't both pages */
const whereText = (d: StockDish) => (d.menu && d.pickup ? "" : d.menu ? "Menu page only" : "Pickup page only");

/** onMenuChanged: a change under Website menu (a dish added, moved to another page...) reloads the Sold out card */
export default function MenuTab({ state, run, busy, token, onSignedOut, onMenuChanged }: { state: State; run: Run; busy: boolean; token: string; onSignedOut: (why: string) => void; onMenuChanged?: () => void }) {
  const [q, setQ] = useState("");
  const all = state.stock.flatMap((s) => s.items);
  const tonight = all.filter((d) => d.stock === "tonight");
  const out = all.filter((d) => d.stock === "out");
  const match = (name: string) => name.toLowerCase().includes(q.trim().toLowerCase());

  return (
    <div className="grid gap-4">
      <Special state={state} run={run} busy={busy} />

      <Card title="Sold out" hint="Set each dish to available, sold out tonight or out of stock. It changes the menu page and the pickup page together.">
        {(tonight.length > 0 || out.length > 0) && (
          <div className="mb-4 grid gap-3 rounded-lg bg-tomato/10 px-3.5 py-3 text-[0.92rem] text-ink">
            {tonight.length > 0 && (
              <div>
                <p className="m-0"><strong className="text-tomato">Sold out tonight:</strong> {tonight.map((d) => d.name).join(", ")}</p>
                <Btn kind="light" disabled={busy} className="mt-2 min-h-10 px-4 text-[0.88rem]" onClick={() => { if (confirm("Put every dish sold out tonight back on the menu?")) run({ action: "soldOut.clear" }); }}>
                  Put tonight's back on the menu
                </Btn>
              </div>
            )}
            {out.length > 0 && <p className="m-0"><strong className="text-ink">Out of stock:</strong> {out.map((d) => d.name).join(", ")}</p>}
          </div>
        )}
        <dl className="m-0 mb-4 grid gap-1.5 text-[0.86rem] leading-snug text-ink-soft">
          <div><dt className="inline font-semibold text-ink">Sold out tonight: </dt><dd className="inline m-0">still on both pages, marked sold out. Back by itself tomorrow morning.</dd></div>
          <div><dt className="inline font-semibold text-ink">Out of stock: </dt><dd className="inline m-0">off the menu page and the pickup page until you set it back to available.</dd></div>
        </dl>
        <div className="relative mb-2">
          <IconSearch size={18} stroke={1.6} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a dish" aria-label="Find a dish" className={cn(fieldClass, "pl-10")} />
        </div>
        {state.stock.map((s) => {
          const items = s.items.filter((i) => match(i.name));
          if (!items.length) return null;
          return (
            <div key={s.id} className="mt-4">
              <h3 className="m-0 mb-1 font-sans text-[0.76rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">{s.title}</h3>
              <ul className="m-0 list-none divide-y divide-ink/10 p-0">
                {items.map((d) => <StockRow key={d.id} d={d} busy={busy} onChange={(stock) => run({ action: "stock", id: d.id, stock })} />)}
              </ul>
            </div>
          );
        })}
        {q && !all.some((d) => match(d.name)) && <p className="mt-4 mb-0 text-ink-soft">No dish matches “{q}”.</p>}
        <p className="mt-5 mb-0 text-[0.84rem] text-ink-soft">Which page each dish is on (menu page, pickup page or both), its name, description and price link to Clover are set below, under Website menu.</p>
      </Card>

      <WebsiteMenu token={token} onSignedOut={onSignedOut} onChanged={onMenuChanged} />
    </div>
  );
}

/** One dish on the Sold out card: its name, where it shows, and a picker for available / sold out tonight / out of stock */
function StockRow({ d, busy, onChange }: { d: StockDish; busy: boolean; onChange: (s: Stock) => void }) {
  const where = whereText(d);
  const id = "stock-" + d.id;
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className={cn("block text-[1rem] font-medium text-ink", d.stock === "out" && "text-ink-soft")}>
          {d.name}
          {d.veg && <IconLeaf size={15} stroke={1.6} className="ml-1.5 inline align-[-2px] text-veg" aria-label="vegetarian" />}
        </span>
        <span className="block text-[0.86rem] leading-snug text-ink-soft">
          {[d.price != null ? money(d.price) : "", where].filter(Boolean).join(" · ")}
        </span>
      </label>
      <span className="relative shrink-0">
        <select
          id={id}
          aria-label={d.name}
          value={d.stock}
          disabled={busy}
          onChange={(e) => onChange(e.target.value as Stock)}
          className={cn(
            "h-10 cursor-pointer appearance-none rounded-full border py-0 pr-8 pl-3.5 text-[0.88rem] font-semibold outline-none focus-visible:ring-4 focus-visible:ring-gold/40 disabled:cursor-wait disabled:opacity-60",
            d.stock === "in" && "border-ink/20 bg-white text-ink",
            d.stock === "tonight" && "border-tomato bg-tomato text-white",
            d.stock === "out" && "border-ink bg-ink text-cream"
          )}
        >
          {STOCK.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <IconChevronDown size={16} stroke={2} aria-hidden="true" className={cn("pointer-events-none absolute top-1/2 right-3 -translate-y-1/2", d.stock === "in" ? "text-ink-soft" : "text-white")} />
      </span>
    </li>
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
