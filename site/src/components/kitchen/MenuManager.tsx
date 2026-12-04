/*
 * The owners' menu, in the Menu tab: every dish as customers see it, by
 * section. Each row shows the price (always Clover's), where the dish shows
 * (the menu page, the pickup page) and what's in stock (available, sold out
 * tonight, out of stock), which can be changed right there. Choosing a dish
 * opens its editor: name, description, section, which Clover item its price
 * comes from, tags, which pages, and stock. "Print menu" opens the menu as an
 * 11 × 17 page (print-menu.astro). Also: tonight's special (from MenuTab),
 * Clover (refresh, how many prices are linked, the add-ons) and the Clover
 * items that aren't on the website yet, which open the same editor.
 *
 * Phones and tablets: one column (the special, the menu, Clover, Clover items
 * to add), and the editor slides up over it. A computer (1280 px and up): the
 * menu on the left and the rest on the right, where the editor opens in place
 * of them, beside the list, so going from dish to dish is one click each.
 * Menu changes go to /kitchen/menu (worker/src/menu.js); stock to /kitchen/action (kitchen.js).
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { IconAlertTriangle, IconCheck, IconChevronDown, IconLeaf, IconLoader2, IconPrinter, IconRefresh, IconSearch, IconStarFilled, IconX } from "@tabler/icons-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { money } from "@/lib/format";
import { asset, cn } from "@/lib/utils";
import { nameScore, suggest } from "@/lib/menu-live.js";
import { fetchMenu, menuAct, SignedOut, type AddedDish, type CloverItem, type MenuDish, type MenuScreen, type MenuSlot, type State, type Stock, type StockDish } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Card, Choice, fieldClass, Label, Toggle, useWide } from "./ui";

export type Say = (kind: "ok" | "err", text: string) => void;
/** Sends a menu change: "" when it worked, else what went wrong (quiet: no toast for that, the caller shows it) */
type Act = (action: Record<string, unknown>, quiet?: boolean) => Promise<string>;

/* ---------- prices and Clover ---------- */

/** Where a price stands: linked to a Clover item with a price (ok), or why there's no price */
type Status =
  | { kind: "none" }
  | { kind: "gone" | "noprice"; c: CloverItem }
  | { kind: "ok"; c: CloverItem; cp: number };

function statusOf(slot: MenuSlot, byRef: Map<string, CloverItem>): Status {
  const c = slot.link?.ref ? byRef.get(slot.link.ref) : undefined;
  if (!c) return { kind: "none" };
  if (c.gone) return { kind: "gone", c };
  if (c.priceType !== "FIXED" || !(c.price > 0)) return { kind: "noprice", c };
  return { kind: "ok", c, cp: c.price / 100 };
}
const usable = (c?: CloverItem) => !!c && !c.gone && c.priceType === "FIXED" && c.price > 0;

/** What needs the owners' attention about a dish's prices, in a few words ("" for nothing) */
function problemOf(sts: Status[]) {
  if (sts.some((s) => s.kind === "gone")) return "Not in Clover anymore";
  if (sts.some((s) => s.kind === "noprice")) return "No set price in Clover";
  if (sts.some((s) => s.kind === "none")) return "Not linked to Clover";
  return "";
}

function ago(iso?: string) {
  if (!iso) return "";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} hour${h === 1 ? "" : "s"} ago` : new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** A Clover category name to the website section it most likely belongs in */
function guessSection(c: CloverItem, sections: MenuScreen["sections"]) {
  const cat = c.category.toLowerCase();
  const rules: [RegExp, string][] = [[/app|starter/, "appetizers"], [/salad/, "salads"], [/entr|main|chicken|lamb|plate/, "entrees"], [/pasta|lasagna|ravioli/, "pasta"], [/dessert|sweet/, "desserts"], [/drink|bev|wine|beer|soda|coffee|tea/, "drinks"]];
  const hit = rules.find(([re, id]) => re.test(cat) && sections.some((s) => s.id === id));
  return hit ? hit[1] : sections[0]?.id ?? "";
}

/* ---------- one row of the menu ---------- */

type Pages = { menu: boolean; pickup: boolean };
/** Which pages a dish is on, from its saved change */
const pagesOf = (e: { hidden?: boolean; offMenu?: boolean; offPickup?: boolean }): Pages => ({ menu: !e.hidden && !e.offMenu, pickup: !e.hidden && !e.offPickup });

type Row = {
  key: string; kind: "dish" | "added"; id: string; section: string;
  name: string; desc: string; veg: boolean; favorite: boolean; alcohol: boolean; pages: Pages;
  price: string; problem: string; stock?: StockDish;
  dish?: MenuDish; added?: AddedDish;
};
const isHidden = (r: Row) => !r.pages.menu && (r.alcohol || !r.pages.pickup);
/** "Menu page only", "Pickup page only", "Hidden", or "" for both pages */
function whereOf(r: Row) {
  if (isHidden(r)) return "Hidden";
  if (!r.pages.menu) return "Pickup page only";
  if (!r.pages.pickup && !r.alcohol) return "Menu page only";
  return "";
}

const STOCK: { value: Stock; label: string }[] = [
  { value: "in", label: "Available" },
  { value: "tonight", label: "Sold out tonight" },
  { value: "out", label: "Out of stock" },
];

type Editing = { kind: "dish"; id: string } | { kind: "added"; ref: string } | { kind: "new"; ref: string };
const keyOf = (e: Editing) => e.kind + ":" + (e.kind === "dish" ? e.id : e.ref);

/** special: the Tonight's special card, placed with the rest */
export default function MenuManager({ state, run, busy, token, onSignedOut, onChanged, say, special }: {
  state: State; run: Run; busy: boolean; token: string; onSignedOut: (why: string) => void; onChanged?: () => void; say: Say; special: ReactNode;
}) {
  const [data, setData] = useState<MenuScreen | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [working, setWorking] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "off" | "look">("all");
  const [editing, setEditing] = useState<Editing | null>(null);
  // What the editor shows: stays put while it slides away after closing
  const [shown, setShown] = useState<Editing | null>(null);
  useEffect(() => { if (editing) setShown(editing); }, [editing]);
  // A computer: the editor opens beside the list instead of over it
  const wide = useWide(1280);
  const inline = wide && !!editing;

  useEffect(() => {
    let alive = true;
    fetchMenu(token).then((d) => { if (alive) setData(d); }).catch((e) => {
      if (!alive) return;
      if (e instanceof SignedOut) onSignedOut(e.message);
      else setLoadErr(e instanceof Error ? e.message : "Couldn't load the menu.");
    });
    return () => { alive = false; };
  }, [token, onSignedOut]);

  const act: Act = async (action, quiet) => {
    setWorking(true);
    try {
      const d = await menuAct(token, action);
      setData(d);
      say("ok", d.done ? `Saved: ${d.done}` : "Saved");
      onChanged?.();
      return "";
    } catch (e) {
      if (e instanceof SignedOut) { onSignedOut(e.message); return e.message; }
      const m = e instanceof Error ? e.message : "That didn't save. Try again.";
      if (!quiet) say("err", m);
      return m;
    } finally {
      setWorking(false);
    }
  };

  const byRef = useMemo(() => new Map((data?.clover ?? []).map((c) => [c.ref, c])), [data]);
  if (!data) {
    return (
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(360px,420px)]">
        <div className="xl:col-start-2">{special}</div>
        <Card title="Menu" className="xl:col-start-1 xl:row-start-1">
          {loadErr ? <p role="alert" className="m-0 text-tomato">{loadErr}</p> : <IconLoader2 className="animate-spin text-ink-soft" size={20} aria-label="Loading" />}
        </Card>
      </div>
    );
  }

  const status = new Map(data.slots.map((s) => [s.slot, statusOf(s, byRef)]));
  const slotsOf = (dish: string) => data.slots.filter((s) => s.dish === dish);
  const stockById = new Map(state.stock.flatMap((s) => s.items).map((d) => [d.id, d]));
  const rows: Row[] = [
    ...data.dishes.map((d): Row => {
      const e = d.edit || {};
      const slots = slotsOf(d.id);
      const price = slots.filter((s) => s.kind === "dish" || s.kind === "size").map((s) => {
        const st = status.get(s.slot)!;
        return st.kind !== "ok" ? "" : (s.kind === "size" ? s.slot.split("|")[1] + " " : "") + money(st.cp);
      }).filter(Boolean).join(" · ");
      return {
        key: d.id, kind: "dish", id: d.id, section: e.section || d.section, name: e.name || d.name, desc: e.desc ?? d.desc,
        veg: e.veg ?? d.veg, favorite: e.favorite ?? d.favorite, alcohol: d.alcohol, pages: pagesOf(e),
        price: price || "No price", problem: problemOf(slots.map((s) => status.get(s.slot)!)), stock: stockById.get(d.id), dish: d,
      };
    }),
    ...data.added.map((a): Row => {
      const c = byRef.get(a.ref);
      return {
        key: a.ref, kind: "added", id: a.id, section: a.section, name: a.name, desc: a.desc || "", veg: !!a.veg, favorite: !!a.favorite, alcohol: false,
        pages: pagesOf(a), price: usable(c) ? money(c!.price / 100) : "No price",
        problem: !c || c.gone ? "Not in Clover anymore" : !usable(c) ? "No set price in Clover" : "", stock: stockById.get(a.id), added: a,
      };
    }),
  ];
  const isOff = (r: Row) => !!r.stock && r.stock.stock !== "in";
  const needsLook = (r: Row) => !!r.problem || isHidden(r);
  const match = (text: string) => !q.trim() || text.toLowerCase().includes(q.trim().toLowerCase());
  const visible = (r: Row) => match(r.name) && (filter === "all" || (filter === "off" ? isOff(r) : needsLook(r)));
  const tonight = rows.filter((r) => r.stock?.stock === "tonight");
  const out = rows.filter((r) => r.stock?.stock === "out");

  const linkedRefs = new Set(data.slots.map((s) => s.link?.ref).filter(Boolean) as string[]);
  const addedRefs = new Set(data.added.map((a) => a.ref));
  const ignored = new Set(data.ignored);
  const notOnSite = data.clover.filter((c) => c.kind === "item" && !c.gone && !c.hidden && !linkedRefs.has(c.ref) && !addedRefs.has(c.ref) && !ignored.has(c.ref));

  const setStock = (r: Row, stock: Stock) => run({ action: "stock", id: r.id, stock });
  const targetOf = (r: Row): Editing => (r.kind === "dish" ? { kind: "dish", id: r.id } : { kind: "added", ref: r.key });
  const open = (r: Row) => setEditing(targetOf(r));
  const openKey = editing ? keyOf(editing) : "";
  // The cards beside the menu on a computer (under it on a phone), out of the way while the editor is open there
  const side = (more = "") => cn("xl:col-start-2", inline && "hidden", more);
  const editor = (t: Editing, here: boolean) => (
    <Editor key={keyOf(t)} target={t} rows={rows} data={data} byRef={byRef} status={status} act={act} run={run} working={working || busy} inline={here} onClose={() => setEditing(null)} />
  );

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(360px,420px)] xl:grid-rows-[auto_auto_auto_1fr] xl:items-start">
      <div className={side("xl:row-start-1")}>{special}</div>

      <Card
        title="Menu"
        hint="Everything on your menu, the way customers see it. Choose a dish to change its name, description, section, price, tags and where it shows. Set what's sold out right from the list."
        className="xl:col-start-1 xl:row-span-4 xl:row-start-1"
      >
        <div className="mb-4 flex flex-wrap gap-2">
          <a href={asset("print-menu")} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 text-[0.95rem] font-semibold text-cream no-underline hover:bg-ink/90">
            <IconPrinter size={18} stroke={1.7} aria-hidden="true" /> Print menu
          </a>
          {notOnSite.length > 0 && (
            <a href="#from-clover" onClick={(e) => { if (!inline) return; e.preventDefault(); setEditing(null); requestAnimationFrame(() => document.getElementById("from-clover")?.scrollIntoView()); }} className="inline-flex min-h-11 items-center justify-center rounded-full border border-ink/20 bg-white px-5 text-[0.95rem] font-semibold text-ink no-underline hover:border-ink">
              Add from Clover ({notOnSite.length})
            </a>
          )}
        </div>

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
          <div><dt className="inline font-semibold text-ink">Sold out tonight: </dt><dd className="m-0 inline">marked sold out on the pickup page; the menu page still shows it. Back by itself tomorrow morning.</dd></div>
          <div><dt className="inline font-semibold text-ink">Out of stock: </dt><dd className="m-0 inline">off the menu page and the pickup page until you set it back to available.</dd></div>
        </dl>

        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-3">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Show">
            {([["all", "Every dish", rows.length], ["off", "Sold out", rows.filter(isOff).length], ["look", "Needs a look", rows.filter(needsLook).length]] as const).map(([id, label, n]) => (
              <button key={id} type="button" role="radio" aria-checked={filter === id} onClick={() => setFilter(id)} className={cn("min-h-10 cursor-pointer rounded-full border border-ink/20 bg-white px-4 text-[0.9rem] font-medium text-ink", filter === id && "border-ink bg-ink text-cream")}>
                {label} <span className={cn("tabular-nums", filter === id ? "text-cream/70" : "text-ink-soft")}>{n}</span>
              </button>
            ))}
          </div>
          <div className="relative w-full md:w-auto md:min-w-[220px] md:flex-1">
            <IconSearch size={18} stroke={1.6} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a dish" aria-label="Find a dish" className={cn(fieldClass, "pl-10")} />
          </div>
        </div>

        {data.sections.map((sec) => {
          const list = rows.filter((r) => r.section === sec.id && visible(r));
          if (!list.length) return null;
          return (
            <div key={sec.id} className="mt-5">
              <h3 className="m-0 mb-1 font-sans text-[0.76rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">{sec.title}</h3>
              <ul className="m-0 list-none divide-y divide-ink/10 p-0">
                {list.map((r) => <DishRow key={r.key} r={r} busy={busy} selected={inline && openKey === keyOf(targetOf(r))} onOpen={() => open(r)} onStock={(s) => setStock(r, s)} />)}
              </ul>
            </div>
          );
        })}
        {!rows.some(visible) && (
          <p className="mt-4 mb-0 text-ink-soft">{q ? `No dish matches “${q}”.` : filter === "off" ? "Everything is available." : "Nothing needs a look: every price is linked to Clover."}</p>
        )}
      </Card>

      <CloverCard data={data} status={status} byRef={byRef} act={act} working={working} className={side()} />

      <Card title="In Clover, not on the website" hint="Clover items that aren't on the website. Put the ones customers should see on the menu; mark the rest (open items, extras for servers) as not for the website." className={side("scroll-mt-28")}>
        <span id="from-clover" className="block scroll-mt-28" />
        {notOnSite.length ? (
          <ul className="m-0 list-none divide-y divide-ink/10 p-0">
            {notOnSite.map((c) => {
              const priced = usable(c);
              return (
                <li key={c.ref} className="flex flex-wrap items-start justify-between gap-2 py-3">
                  <p className="m-0">
                    <span className="font-semibold text-ink">{c.name}</span>
                    <span className="block text-[0.88rem] text-ink-soft">{priced ? money(c.price / 100) : "No set price in Clover"}{c.category ? ` · ${c.category}` : ""}</span>
                  </p>
                  <span className="flex flex-wrap gap-2">
                    <Btn kind="light" className="min-h-10 px-3.5 text-[0.86rem]" disabled={working || !priced} onClick={() => setEditing({ kind: "new", ref: c.ref })}>Put on the website</Btn>
                    <Btn kind="ghost" className="min-h-10 px-3 text-[0.86rem]" disabled={working} onClick={() => act({ action: "ignore", ref: c.ref })}>Not for the website</Btn>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="m-0 text-ink-soft">{data.sync?.at ? "Everything in Clover is on the website or marked as not for it." : "Tap Refresh from Clover to see what's in Clover."}</p>
        )}
        {data.ignored.length > 0 && (
          <details className="mt-4">
            <summary className="min-h-10 cursor-pointer text-[0.92rem] text-ink-soft">Not for the website ({data.ignored.length})</summary>
            <ul className="m-0 mt-1 list-none p-0">
              {data.ignored.map((ref) => (
                <li key={ref} className="flex items-center justify-between gap-3 py-1.5 text-[0.92rem]">
                  <span>{byRef.get(ref)?.name ?? "An item no longer in Clover"}</span>
                  <Btn kind="ghost" className="min-h-9 px-3 text-[0.86rem]" disabled={working} onClick={() => act({ action: "ignore", ref, on: false })}>Show again</Btn>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      {inline && editing && (
        <div
          className="sticky top-24 col-start-2 row-span-4 row-start-1 flex max-h-[calc(100dvh-7.5rem)] min-h-0 flex-col self-start overflow-hidden rounded-xl bg-white shadow-[0_1px_0_rgb(28_22_18/.06),0_14px_30px_-24px_rgb(28_22_18/.5)]"
          onKeyDown={(e) => { if (e.key === "Escape") setEditing(null); }}
        >
          {editor(editing, true)}
        </div>
      )}

      {!wide && (
        <Sheet open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            aria-describedby={undefined}
            className="max-h-[92dvh] gap-0 overflow-hidden rounded-t-2xl border-0 bg-white p-0 text-ink sm:inset-x-0 sm:bottom-4 sm:mx-auto sm:max-w-[620px] sm:rounded-2xl"
          >
            {shown && editor(shown, false)}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

function Tags({ veg, favorite, fromClover }: { veg?: boolean; favorite?: boolean; fromClover?: boolean }) {
  return (
    <>
      {veg && <IconLeaf size={15} stroke={1.6} className="ml-1.5 inline align-[-2px] text-veg" aria-label="vegetarian" />}
      {favorite && <IconStarFilled size={13} className="ml-1.5 inline align-[-1px] text-gold-ink" aria-label="favorite" />}
      {fromClover && <span className="ml-2 rounded bg-paper px-1.5 py-0.5 align-[1px] text-[0.7rem] font-semibold tracking-[0.06em] text-ink-soft uppercase">From Clover</span>}
    </>
  );
}

/** selected: its editor is open beside the list (a computer) */
function DishRow({ r, busy, selected, onOpen, onStock }: { r: Row; busy: boolean; selected: boolean; onOpen: () => void; onStock: (s: Stock) => void }) {
  const where = whereOf(r);
  const out = r.stock?.stock === "out";
  return (
    <li className={cn("flex items-start gap-3 py-3", selected && "-mx-3 rounded-lg bg-gold/15 px-3")}>
      <button type="button" onClick={onOpen} aria-current={selected || undefined} className="min-w-0 flex-1 cursor-pointer rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-ink">
        <span className={cn("block text-[1rem] leading-snug font-semibold", out || where === "Hidden" ? "text-ink-soft" : "text-ink")}>
          {r.name}
          <Tags veg={r.veg} favorite={r.favorite} fromClover={r.kind === "added"} />
        </span>
        <span className="mt-0.5 block text-[0.86rem] leading-snug text-ink-soft">
          <span className="tabular-nums">{r.price}</span>
          {where && <> · <span className={cn("font-semibold", where === "Hidden" ? "text-tomato" : "text-gold-ink")}>{where}</span></>}
          {r.problem && <> · <span className="text-gold-ink"><IconAlertTriangle size={13} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> {r.problem}</span></>}
        </span>
        {r.desc && <span className="mt-1 line-clamp-2 block text-[0.84rem] leading-snug text-ink-soft">{r.desc}</span>}
      </button>
      {r.stock && <StockSelect d={r.stock} name={r.name} busy={busy} onChange={onStock} />}
    </li>
  );
}

/** Available / sold out tonight / out of stock, as a pill that opens the phone's own picker */
function StockSelect({ d, name, busy, onChange }: { d: StockDish; name: string; busy: boolean; onChange: (s: Stock) => void }) {
  return (
    <span className="relative mt-0.5 shrink-0">
      <select
        aria-label={name}
        value={d.stock}
        disabled={busy}
        onChange={(e) => onChange(e.target.value as Stock)}
        className={cn(
          "h-10 max-w-[10.5rem] cursor-pointer appearance-none rounded-full border py-0 pr-8 pl-3.5 text-[0.86rem] font-semibold outline-none focus-visible:ring-4 focus-visible:ring-gold/40 disabled:cursor-wait disabled:opacity-60",
          d.stock === "in" && "border-ink/20 bg-white text-ink",
          d.stock === "tonight" && "border-tomato bg-tomato text-white",
          d.stock === "out" && "border-ink bg-ink text-cream"
        )}
      >
        {STOCK.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <IconChevronDown size={16} stroke={2} aria-hidden="true" className={cn("pointer-events-none absolute top-1/2 right-3 -translate-y-1/2", d.stock === "in" ? "text-ink-soft" : "text-white")} />
    </span>
  );
}

/* ---------- the editor ---------- */

type Words = { name: string; desc: string; section: string; veg: boolean; favorite: boolean; menu: boolean; pickup: boolean };

/** inline: beside the list on a computer, rather than in the sheet that slides up */
function Editor({ target, rows, data, byRef, status, act, run, working, inline, onClose }: {
  target: Editing; rows: Row[]; data: MenuScreen; byRef: Map<string, CloverItem>; status: Map<string, Status>;
  act: Act; run: Run; working: boolean; inline: boolean; onClose: () => void;
}) {
  const row = target.kind === "new" ? undefined : rows.find((r) => (target.kind === "dish" ? r.kind === "dish" && r.id === target.id : r.kind === "added" && r.key === target.ref));
  const clover = target.kind === "new" ? byRef.get(target.ref) : target.kind === "added" ? byRef.get(target.ref) : undefined;
  const init: Words = row
    ? { name: row.name, desc: row.desc, section: row.section, veg: row.veg, favorite: row.favorite, ...row.pages }
    : { name: clover?.name ?? "", desc: "", section: clover ? guessSection(clover, data.sections) : data.sections[0]?.id ?? "", veg: false, favorite: false, menu: true, pickup: true };
  const [w, setW] = useState<Words>(init);
  const [stock, setStock] = useState<Stock | undefined>(row?.stock?.stock);
  const [err, setErr] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  // Beside the list, the dish just chosen gets the focus, so a keyboard or screen reader follows along
  useEffect(() => { if (inline) heading.current?.focus({ preventScroll: true }); }, [inline]);
  // The toasts sit under the sheet, so what goes wrong in here is said in here
  const actHere: Act = async (action) => { setErr(""); const m = await act(action, true); if (m) setErr(m); return m; };
  const slots = row?.kind === "dish" ? data.slots.filter((s) => s.dish === row.id) : [];
  const alcohol = !!row?.alcohol;
  const one = slots.length === 1 ? slots[0] : undefined;
  const oneSt = one ? status.get(one.slot) : undefined;
  // No price from Clover: it can't be ordered online yet
  const noPrice = (!!one && one.kind === "dish" && oneSt?.kind !== "ok") || (!!clover && !usable(clover));
  const id = "ed-" + keyOf(target).replace(/[^a-z0-9]/gi, "-");
  const title = target.kind === "new" ? `Put ${clover?.name ?? "it"} on the website` : row?.name ?? "Dish";

  async function save(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!w.name.trim()) return setErr("Give the dish a name.");
    const words = { name: w.name, desc: w.desc, section: w.section, veg: w.veg, favorite: w.favorite, menu: w.menu, pickup: alcohol || w.pickup };
    const problem = await actHere(target.kind === "dish" ? { action: "edit", id: target.id, ...words } : { action: "add", ref: target.ref, ...words });
    if (problem) return;
    if (row?.stock && stock && stock !== row.stock.stock && !(await run({ action: "stock", id: row.id, stock }))) {
      return setErr("The dish is saved, but what's in stock didn't change. Try again.");
    }
    onClose();
  }

  return (
    <form onSubmit={save} noValidate data-dish-editor="" aria-labelledby={id + "-title"} className={cn("flex min-h-0 flex-col", inline ? "flex-1" : "max-h-[92dvh]")}>
      <div className="flex items-start justify-between gap-3 border-b border-ink/10 px-5 pt-4 pb-3">
        <div className="min-w-0">
          {inline ? (
            <h2 ref={heading} id={id + "-title"} tabIndex={-1} className="m-0 font-sans text-[1.12rem] leading-snug font-semibold text-ink outline-none">{title}</h2>
          ) : (
            <SheetTitle id={id + "-title"} className="m-0 font-sans text-[1.12rem] leading-snug font-semibold text-ink">{title}</SheetTitle>
          )}
          {row?.kind === "added" && <p className="m-0 text-[0.86rem] text-ink-soft">Added from Clover</p>}
        </div>
        <button type="button" onClick={onClose} className="-mt-1 -mr-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-ink-soft hover:bg-paper" aria-label="Close">
          <IconX size={20} stroke={1.8} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
        {!row && target.kind !== "new" ? (
          <p className="m-0 text-ink-soft">This dish isn't on the menu anymore.</p>
        ) : (
          <div className="grid gap-5">
            <div className="grid gap-3">
              <div>
                <Label htmlFor={id + "-name"}>Name on the menu</Label>
                <input id={id + "-name"} className={fieldClass} maxLength={80} value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} />
              </div>
              <div>
                <Label htmlFor={id + "-desc"} extra={`${w.desc.length}/300`}>Description</Label>
                <textarea id={id + "-desc"} className={cn(fieldClass, "h-auto min-h-24 py-3 leading-snug")} maxLength={300} value={w.desc} onChange={(e) => setW({ ...w, desc: e.target.value })} placeholder="What's in it, how it's made" />
              </div>
              <div>
                <Label htmlFor={id + "-sec"}>Section</Label>
                <select id={id + "-sec"} className={fieldClass} value={w.section} onChange={(e) => setW({ ...w, section: e.target.value })}>
                  {data.sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                </select>
              </div>
            </div>

            <Group title="Price">
              {clover ? (
                <p className="m-0 text-[0.92rem] text-ink">{usable(clover) ? <>{money(clover.price / 100)} <span className="text-ink-soft">from Clover ({clover.name})</span></> : <span className="text-tomato">{clover.gone ? "Not in Clover anymore: it's hidden from the website." : `${clover.name} has no set price in Clover.`}</span>}</p>
              ) : (
                <div className="grid gap-2">
                  {slots.map((s) => (
                    <div key={s.slot}>
                      <SlotLine slot={s} st={status.get(s.slot)!} label={slots.length === 1 ? "" : s.kind === "size" ? s.slot.split("|")[1] : s.label.replace(`${row?.dish?.name ?? ""}: `, "")} />
                      <SlotPicker slot={s} clover={data.clover} byRef={byRef} act={actHere} busy={working} />
                    </div>
                  ))}
                </div>
              )}
              <p className="m-0 mt-2 text-[0.84rem] leading-snug text-ink-soft">
                Every price comes from Clover. To change one, change it in Clover: the website follows within the hour, or right away with Refresh from Clover.
              </p>
            </Group>

            <Group title="Tags">
              <div className="divide-y divide-ink/10">
                <Toggle label="Vegetarian" detail="Shows a leaf next to the dish." on={w.veg} onChange={(v) => setW({ ...w, veg: v })} />
                <Toggle label="House favorite" detail="Shows a House favorite tag." on={w.favorite} onChange={(v) => setW({ ...w, favorite: v })} />
              </div>
            </Group>

            <Group title="Where it shows">
              <div className="divide-y divide-ink/10">
                <Toggle label="On the menu page" detail={w.menu ? "Shows on the menu on the home page, and on the printed menu." : "Not on the menu page or the printed menu."} on={w.menu} onChange={(v) => setW({ ...w, menu: v })} />
                {alcohol ? (
                  <p className="m-0 py-2 text-[0.86rem] text-ink-soft">Wine and beer aren't sold online, so this is never on the pickup page.</p>
                ) : (
                  <Toggle
                    label="On the pickup page"
                    detail={!w.pickup ? "Can't be ordered online." : noPrice ? "Can't be ordered until it has a price: link it to its Clover item under Price." : "Can be ordered online for pickup."}
                    on={w.pickup}
                    onChange={(v) => setW({ ...w, pickup: v })}
                  />
                )}
              </div>
            </Group>

            {row?.stock && stock && (
              <Group title="In stock">
                <Choice label="In stock" options={STOCK} value={stock} onChange={setStock} />
                <p className="m-0 mt-2 text-[0.84rem] leading-snug text-ink-soft">
                  {stock === "tonight" ? "Marked sold out on the pickup page for the rest of tonight; the menu page still shows it. Back by itself tomorrow morning."
                    : stock === "out" ? "Off the menu page and the pickup page until you set it back to available."
                    : "On the menu as usual."}
                </p>
              </Group>
            )}

            {row?.kind === "added" && (
              <Btn kind="danger" disabled={working} className="justify-self-start" onClick={async () => { if (confirm(`Take ${row.name} off the website menu? It stays in Clover.`) && !(await actHere({ action: "remove", ref: row.key }))) onClose(); }}>
                Take it off the website
              </Btn>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-ink/10 px-5 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
        {err && <p role="alert" className="m-0 mb-1 w-full text-[0.92rem] text-tomato">{err}</p>}
        <Btn type="submit" kind="dark" disabled={working || (!row && target.kind !== "new")}>{target.kind === "new" ? "Put it on the website" : "Save"}</Btn>
        <Btn kind="ghost" onClick={onClose}>Never mind</Btn>
      </div>
    </form>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="m-0 mb-1.5 font-sans text-[0.76rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">{title}</h3>
      {children}
    </section>
  );
}

/* ---------- Clover: refresh, the switch, add-ons ---------- */

function CloverCard({ data, status, byRef, act, working, className }: { data: MenuScreen; status: Map<string, Status>; byRef: Map<string, CloverItem>; act: Act; working: boolean; className?: string }) {
  const count = (k: Status["kind"]) => [...status.values()].filter((s) => s.kind === k).length;
  const linked = data.slots.length - count("none");
  const synced = data.sync?.at;
  const addOnSlots = data.slots.filter((s) => s.kind === "addOn");
  return (
    <Card
      className={className}
      title="Prices from Clover"
      hint="Every price on the website comes from Clover: each dish is linked to its item in Clover (in the dish's editor). Change a price in Clover and the website follows within the hour, or right away with Refresh from Clover. A dish that isn't linked has no price and can't be ordered online."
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
      <ul className="m-0 mt-3 grid list-none grid-cols-2 gap-2 p-0 text-[0.88rem] max-[420px]:grid-cols-1">
        <Fact n={linked} of={data.slots.length} text="prices linked" />
        <Fact n={count("none")} text="not linked" warn />
        <Fact n={count("gone") + count("noprice")} text="Clover problems" warn />
      </ul>
      <div className="mt-5">
        <h3 className="m-0 mb-1 font-sans text-[0.76rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">Add-ons for entrées and pasta</h3>
        <ul className="m-0 list-none divide-y divide-ink/10 p-0">
          {addOnSlots.map((s) => (
            <li key={s.slot} className="py-3">
              <SlotLine slot={s} st={status.get(s.slot)!} />
              <SlotPicker slot={s} clover={data.clover} byRef={byRef} act={act} busy={working} />
            </li>
          ))}
        </ul>
      </div>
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

/** One price and how it lines up with Clover */
function SlotLine({ slot, st, label }: { slot: MenuSlot; st: Status; label?: string }) {
  const name = label ?? slot.label;
  const what = slot.kind === "dish" || slot.kind === "size" ? "can't be ordered online" : "not offered online";
  let line: ReactNode, tone = "text-ink-soft";
  switch (st.kind) {
    case "none": line = <>No price · not linked to Clover, so it {what}</>; tone = "text-gold-ink"; break;
    case "ok": line = <><IconCheck size={15} stroke={2} className="inline align-[-2px] text-veg" aria-hidden="true" /> <strong className="font-semibold text-ink tabular-nums">{money(st.cp)}</strong> from Clover ({st.c.name})</>; break;
    case "gone": line = <><IconAlertTriangle size={15} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> {st.c.name} isn't in Clover anymore{slot.kind === "dish" ? ", so it's hidden from the website" : ", so it has no price"}</>; tone = "text-tomato"; break;
    case "noprice": line = <><IconAlertTriangle size={15} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> {st.c.name} has no set price in Clover, so it {what}. Give it a price in Clover.</>; tone = "text-tomato"; break;
  }
  return (
    <p className="m-0 text-[0.9rem]">
      {name && <span className="font-medium text-ink">{name}: </span>}
      <span className={tone}>{line}</span>
      {slot.link?.auto && st.kind !== "none" && <span className="text-ink-soft"> · matched by name</span>}
    </p>
  );
}

/** Link a price to a Clover item: the best matches first, or search */
function SlotPicker({ slot, clover, byRef, act, busy }: { slot: MenuSlot; clover: CloverItem[]; byRef: Map<string, CloverItem>; act: Act; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const live = clover.filter((c) => !c.gone);
  const picks = q.trim()
    ? live.map((c) => ({ c, score: Math.max(nameScore(q, c.name), c.name.toLowerCase().includes(q.trim().toLowerCase()) ? 0.9 : 0) })).filter((x) => x.score >= 0.4).sort((a, b) => b.score - a.score).slice(0, 8).map((x) => x.c)
    : suggest(slot, live, 4).map((x: { ref: string }) => byRef.get(x.ref)!).filter(Boolean);
  const current = slot.link?.ref || "";
  if (!open) {
    return (
      <Btn kind="ghost" className="mt-1 min-h-9 px-0 text-[0.86rem] underline underline-offset-2" disabled={busy} onClick={() => setOpen(true)}>
        {current ? "Change the Clover item" : "Link to a Clover item"}
      </Btn>
    );
  }
  const id = "pick-" + slot.slot.replace(/[^a-z0-9]/gi, "-");
  return (
    <div className="mt-2 rounded-lg bg-paper p-3">
      <Label htmlFor={id}>Clover item for {slot.label}</Label>
      <input id={id} type="search" className={fieldClass} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the Clover menu" autoComplete="off" />
      <ul className="m-0 mt-2 grid list-none gap-1.5 p-0">
        {picks.map((c) => (
          <li key={c.ref}>
            <button type="button" disabled={busy} onClick={async () => { if (!(await act({ action: "link", slot: slot.slot, ref: c.ref }))) setOpen(false); }}
              className={cn("flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-lg border border-ink/15 bg-white px-3 text-left text-[0.92rem] text-ink", current === c.ref && "border-ink")}>
              <span>{c.name}<span className="text-ink-soft">{c.kind === "modifier" ? ` · add-on${c.group ? ` in ${c.group}` : ""}` : c.category ? ` · ${c.category}` : ""}</span></span>
              <span className="text-ink-soft tabular-nums">{c.priceType === "FIXED" ? money(c.price / 100) : "price at register"}</span>
            </button>
          </li>
        ))}
        {!picks.length && <li className="text-[0.9rem] text-ink-soft">{q ? "Nothing in Clover by that name." : "No close match in Clover. Search for it above."}</li>}
      </ul>
      <div className="mt-2 flex flex-wrap gap-2">
        <Btn kind="ghost" className="min-h-10 px-3 text-[0.88rem]" onClick={() => setOpen(false)}>Never mind</Btn>
      </div>
    </div>
  );
}
