/*
 * The owners' menu, in the Menu tab: every dish as customers see it, by
 * section, the add-ons and the Caesar salad upgrade, grouped together under
 * Add-ons, and the salad dressings (free, so not in Clover). Each dish shows
 * its price (always Clover's), where it shows (the menu page, the pickup
 * page) and what's in stock (available, sold out tonight, out of stock),
 * which can be changed right there; each add-on shows its price and how many
 * dishes it goes with. The list can be narrowed to one section (Appetizers,
 * Drinks, Add-ons, Dressings...), to what's sold out or needs a look, and by
 * name. Choosing a dish, an add-on, the upgrade or the dressings opens its
 * editor (MenuEditors.tsx). Also: the
 * specials (SpecialsTab.tsx), the order pad's lists (quick notes, beers, sodas...), the limited menu (LimitedMenu.tsx), Print (menus, cards and signs on
 * paper, paper/PrintStudio.tsx), Prices from Clover (MenuClover.tsx) and the Clover
 * items that aren't on the website yet, which open the same editors. Deleted
 * dishes are listed under the menu, each with Put back. The gluten-free
 * upcharge is listed with the add-ons.
 *
 * Phones and tablets: one column (the special, the menu, Clover, Clover items
 * to add), and the editor slides up over it. A computer (1280 px and up): the
 * menu on the left and the rest on the right, where the editor opens in place
 * of them, beside the list, so going from dish to dish is one click each.
 * Menu changes go to /kitchen/menu (worker/src/menu.js); stock to /kitchen/action (kitchen.js).
 */
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { IconAlertTriangle, IconChevronDown, IconChevronRight, IconLeaf, IconLoader2, IconPlus, IconPrinter, IconSearch, IconStarFilled } from "@tabler/icons-react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { money } from "@/lib/format";
import { CHOICES } from "@/lib/pad.js";
import { cn } from "@/lib/utils";
import { fetchMenu, fetchPad, menuAct, SignedOut, type CloverItem, type MenuAddOn, type Offered, type MenuScreen, type MenuUpgrade, type PadMenu, type State, type Stock, type StockDish } from "./api";
import type { Run } from "./KitchenApp";
import { CloverCard, CloverSearch } from "./MenuClover";
import { AddOnEditor, DishEditor, DressingEditor, GlutenFreeEditor, PadListEditor, UpgradeEditor } from "./MenuEditors";
import LimitedMenu from "./LimitedMenu";
import { ADD_ONS, DRESSINGS, addOnStatus, cloverStatus, hand, isHidden, keyOf, looksLikeAddOn, pagesOf, problemOf, statusOf, STOCK, usable, type Act, type Editing, type Row, type Say, type Status } from "./menu-model";
import { Btn, Card, fieldClass, useWide, SubTabs, useSection } from "./ui";
import { ask } from "./confirm";
import Selling from "./Selling";
import Specials from "./SpecialsTab";

export type { Say };

/** Print: its own download, the first time it's opened */
const PrintStudio = lazy(() => import("./paper/PrintStudio"));

/** What tonight's special needs from the menu: Clover's items and the add-ons with their prices */
export type SpecialMenu = { clover: CloverItem[]; byRef: Map<string, CloverItem>; addOns: { id: string; name: string; price: number | null }[] };

/** "Menu page only", "Pickup page only", "Hidden", or "" for both pages */
function whereOf(r: Row) {
  if (isHidden(r)) return "Hidden";
  if (!r.pages.menu) return "Pickup page only";
  if (!r.pages.pickup && !r.alcohol) return "Menu page only";
  return "";
}

type AddOnRow = { a: MenuAddOn; st: Status; problem: string; dishes: number };
/** A side to trade up to (the Caesar salad in place of the house salad), listed with the add-ons */
type UpgradeRow = { u: MenuUpgrade; st: Status; problem: string };
/** The gluten-free upcharge, listed with the add-ons */
type GfRow = { name: string; st: Status; problem: string; dishes: number };

/** The parts of the tab (and "board": Specials with its board over the whole screen) */
const PARTS = [{ value: "dishes", label: "Dishes" }, { value: "specials", label: "Specials" }, { value: "pad", label: "Order pad" }, { value: "working", label: "What's selling" }, { value: "limited", label: "Limited menu" }, { value: "print", label: "Print" }, { value: "clover", label: "Clover" }] as const;

/** onChanged: a menu change (a dish added, moved to another page...) reloads the kitchen state, so stock follows; onEmail: to the email being written */
export default function MenuManager({ state, run, busy, token, onSignedOut, onChanged, onDish, onEmail, say }: {
  state: State; run: Run; busy: boolean; token: string; onSignedOut: (why: string) => void; onChanged?: () => void; onDish: (name: string) => void; onEmail: () => void; say: Say;
}) {
  const [data, setData] = useState<MenuScreen | null>(null);
  const [at, setPart] = useSection("menu", [...PARTS.map((p) => p.value), "board"], "dishes");
  const part = at === "board" ? "specials" : at;
  const special = (menu: SpecialMenu | null) => <Specials {...{ state, run, busy, menu, token, onSignedOut, onEmail }} board={at === "board"} onBoard={(open) => setPart(open ? "board" : "specials")} onPrint={() => setPart("print")} />;
  const print = <Suspense fallback={<Card title="Print"><IconLoader2 className="animate-spin text-ink-soft" size={20} aria-label="Loading" /></Card>}><PrintStudio {...{ state, run, busy }} onPart={setPart} /></Suspense>;
  const [loadErr, setLoadErr] = useState("");
  const [working, setWorking] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "off" | "look">("all");
  // One section of the menu, the add-ons, or everything
  const [sec, setSec] = useState("all");
  const [newAddOn, setNewAddOn] = useState(false);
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

  // What's only in Clover, not on the website: the servers' order pad has it, so it can sell out too (worker/src/pad.js)
  const padOn = !!state.floor?.on && part === "dishes";
  const [only, setOnly] = useState<PadMenu["only"]>([]);
  useEffect(() => {
    if (!padOn) return;
    let alive = true;
    fetchPad(token).then((m) => { if (alive) setOnly(m.only); }).catch((e) => { if (alive && e instanceof SignedOut) onSignedOut(e.message); });
    return () => { alive = false; };
  }, [padOn, token, onSignedOut, data]);

  // "Change it on the menu", on a dish's own page: its editor opens once the dishes show
  useEffect(() => {
    if (!data || part !== "dishes" || !hand.edit) return;
    const id = hand.edit, added = data.added.find((a) => a.id === id && !a.deleted);
    hand.edit = "";
    setEditing(added ? { kind: "added", ref: added.ref } : { kind: "dish", id });
  }, [data, part]);

  const act: Act = async (action, quiet) => {
    setWorking(true);
    try {
      const d = await menuAct(token, action);
      setData(d);
      say("ok", d.done || "");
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
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <SubTabs label="Menu" value={part} onChange={setPart} options={[...PARTS]} />
        {part === "specials" ? special(null) : part === "print" ? print : part === "working" ? <Selling token={token} today={state.today} onDish={onDish} onSignedOut={onSignedOut} /> : (
          <Card title={PARTS.find((p) => p.value === part)?.label}>
            {loadErr ? <p role="alert" className="m-0 text-tomato-ink">{loadErr}</p> : <IconLoader2 className="animate-spin text-ink-soft" size={20} aria-label="Loading" />}
          </Card>
        )}
      </div>
    );
  }

  const status = new Map(data.slots.map((s) => [s.slot, statusOf(s, byRef)]));
  const slotsOf = (dish: string) => data.slots.filter((s) => s.dish === dish);
  const stockById = new Map(state.stock.flatMap((s) => s.items).map((d) => [d.id, d]));
  // Deleted dishes aren't on the list: they're under Deleted dishes, to put back
  const deleted = [
    ...data.dishes.filter((d) => d.edit?.deleted).map((d) => ({ key: d.id, name: d.edit?.name || d.name, action: { action: "restore", id: d.id } })),
    ...data.added.filter((a) => a.deleted).map((a) => ({ key: a.ref, name: a.name || byRef.get(a.ref)?.name || "A dish", action: { action: "restore", ref: a.ref } })),
  ];
  const rows: Row[] = [
    ...data.dishes.filter((d) => !d.edit?.deleted).map((d): Row => {
      const e = d.edit || {};
      const slots = slotsOf(d.id);
      const price = slots.map((s) => {
        const st = status.get(s.slot)!;
        return st.kind !== "ok" ? "" : (s.kind === "size" ? s.slot.split("|")[1] + " " : "") + money(st.cp);
      }).filter(Boolean).join(" · ");
      return {
        key: d.id, kind: "dish", id: d.id, section: e.section || d.section, name: e.name || d.name, desc: e.desc ?? d.desc,
        veg: e.veg ?? d.veg, favorite: e.favorite ?? d.favorite, alcohol: d.alcohol, pages: pagesOf(e), limited: e.limited ?? d.limited, gf: e.gf ?? !!d.gf,
        price: price || "No price", problem: problemOf(slots.map((s) => status.get(s.slot)!)), stock: stockById.get(d.id), dish: d,
      };
    }),
    ...data.added.filter((a) => !a.deleted).map((a): Row => {
      const st = cloverStatus(byRef.get(a.ref));
      return {
        key: a.ref, kind: "added", id: a.id, section: a.section, name: a.name, desc: a.desc || "", veg: !!a.veg, favorite: !!a.favorite, alcohol: false,
        pages: pagesOf(a), limited: !!a.limited, gf: !!a.gf, price: st.kind === "ok" ? money(st.cp) : "No price",
        problem: st.kind === "none" ? "Not in Clover anymore" : problemOf([st]), stock: stockById.get(a.id), added: a,
      };
    }),
  ];
  const dishIds = new Set(rows.map((r) => r.id));
  const addOnRows: AddOnRow[] = data.addOns.map((a) => {
    const st = addOnStatus(a, status, byRef);
    return { a, st, problem: !a.builtIn && st.kind === "none" ? "Not in Clover anymore" : problemOf([st]), dishes: new Set(a.dishes.filter((id) => dishIds.has(id))).size };
  });
  const upgradeRows: UpgradeRow[] = (data.upgrades ?? []).map((u) => {
    const st = status.get(u.slot) ?? { kind: "none" as const };
    return { u, st, problem: u.off ? "" : problemOf([st]) };
  });
  // The gluten-free upcharge, listed with the add-ons: its price and how many dishes can be made that way
  const gfRows: GfRow[] = data.glutenFree ? [(() => {
    const st = status.get(data.glutenFree.slot) ?? { kind: "none" as const };
    const dishes = rows.filter((r) => r.gf).length;
    return { name: data.glutenFree.name, st, problem: dishes ? problemOf([st]) : "", dishes };
  })()] : [];

  // What's listed: the section chosen, then sold out / needs a look, then the name typed
  const showAddOns = sec === "all" || sec === ADD_ONS;
  // The dressings: one row for the whole list, when nothing narrower is asked for (or a dressing's name is typed)
  const dressings = data.dressings;
  const showDressings = (sec === "all" || sec === DRESSINGS) && filter === "all" && (!q.trim() || dressings.list.some((d) => match(d.name)));
  const inSec = (r: Row) => sec === "all" || r.section === sec;
  const isOff = (r: Row) => !!r.stock && r.stock.stock !== "in";
  const needsLook = (r: Row) => !!r.problem || isHidden(r);
  function match(text: string) { return !q.trim() || text.toLowerCase().includes(q.trim().toLowerCase()); }
  const visible = (r: Row) => inSec(r) && match(r.name) && (filter === "all" || (filter === "off" ? isOff(r) : needsLook(r)));
  const addOnVisible = (x: { problem: string }, name: string) => showAddOns && match(name) && (filter === "all" || (filter === "look" && !!x.problem));
  const scope = rows.filter(inSec), addOnScope = showAddOns ? [...addOnRows, ...upgradeRows, ...gfRows] : [];
  const tonight = [...rows.filter((r) => r.stock?.stock === "tonight"), ...only.filter((x) => x.stock === "tonight")];
  const out = [...rows.filter((r) => r.stock?.stock === "out"), ...only.filter((x) => x.stock === "out")];
  const onlyVisible = sec === "all" && filter !== "look" ? only.filter((x) => match(x.name) && (filter === "all" || x.stock !== "in")) : [];

  const linkedRefs = new Set(data.slots.map((s) => s.link?.ref).filter(Boolean) as string[]);
  // The specials' items (on the specials list, or in a Specials category in Clover) are for tonight's special, not the menu
  const specialRefs = (state.specials ?? []).map((x) => x.ref).filter(Boolean);
  const usedRefs = new Set([...data.added.map((a) => a.ref), ...data.addOns.map((a) => a.ref).filter(Boolean) as string[], ...data.ignored, ...linkedRefs, ...specialRefs]);
  const notOnSite = data.clover.filter((c) => c.kind === "item" && !c.gone && !c.hidden && !usedRefs.has(c.ref) && !/special/i.test(c.category));

  const setStock = (r: Row, stock: Stock) => run({ action: "stock", id: r.id, stock });
  const setOnlyStock = async (id: string, stock: Stock) => { if (await run({ action: "stock", id, stock })) setOnly((l) => l.map((x) => (x.id === id ? { ...x, stock } : x))); };
  const targetOf = (r: Row): Editing => (r.kind === "dish" ? { kind: "dish", id: r.id } : { kind: "added", ref: r.key });
  const openKey = editing ? keyOf(editing) : "";
  const editor = (t: Editing, here: boolean) => {
    const props = { target: t, rows, data, byRef, status, act, run, working: working || busy, inline: here, onClose: () => setEditing(null), onOpen: setEditing };
    if (t.kind === "dressings") return <DressingEditor key="dressings" {...props} />;
    if (t.kind === "pad") return <PadListEditor key={keyOf(t)} {...props} />;
    if (t.kind === "glutenFree") return <GlutenFreeEditor key="glutenFree" {...props} />;
    if (t.kind === "upgrade") return <UpgradeEditor key={keyOf(t)} {...props} />;
    return t.kind === "addon" || (t.kind === "new" && t.as === "addon") ? <AddOnEditor key={keyOf(t)} {...props} /> : <DishEditor key={keyOf(t)} {...props} />;
  };
  const listedAddOns = addOnRows.filter((x) => addOnVisible(x, x.a.name));
  const listedUpgrades = upgradeRows.filter((x) => addOnVisible(x, `${x.u.name} upgrade`));
  const listedGf = gfRows.filter((x) => addOnVisible(x, `${x.name} upcharge gluten free`));
  const anything = rows.some(visible) || onlyVisible.length > 0 || listedAddOns.length > 0 || listedUpgrades.length > 0 || listedGf.length > 0 || showDressings;
  const chips: [string, string, number][] = [
    ["all", "All", rows.length + addOnRows.length + upgradeRows.length + gfRows.length],
    ...data.sections.map((s): [string, string, number] => [s.id, s.title, rows.filter((r) => r.section === s.id).length]),
    [ADD_ONS, "Add-ons", addOnRows.length + upgradeRows.length + gfRows.length],
    [DRESSINGS, "Dressings", dressings.list.length],
  ];
  const choice = (c: { id: string; title: string }): PadList => ({ t: { kind: "pad", id: c.id }, title: c.title, list: data.pad.choices[c.id] ?? [], none: "Nothing, so servers aren't asked" });
  const offered = dressings.list.filter((d) => !d.off);
  const dressed = new Set(dressings.dishes.filter((id) => dishIds.has(id))).size;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
    <SubTabs label="Menu" value={part} onChange={(p) => { setEditing(null); setPart(p); }} options={[...PARTS]} />
    <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4", part === "clover" && "room-lg:grid-cols-2 room-lg:items-start", (inline || part === "dishes") && "room-xl:grid-cols-[minmax(0,1fr)_minmax(360px,420px)] room-xl:items-start")}>
      {part === "working" && <Selling token={token} today={state.today} onDish={onDish} onSignedOut={onSignedOut} />}
      {part === "specials" && special({ clover: data.clover, byRef, addOns: addOnRows.map((x) => ({ id: x.a.id, name: x.a.name, price: x.st.kind === "ok" ? x.st.cp : null })) })}

      {part === "print" && print}

      {part === "limited" && <LimitedMenu onPrint={() => setPart("print")} {...{ rows, sections: data.sections, lm: data.limitedMenu, live: state.live, act, token, today: state.today, onSignedOut }} working={working || busy} />}

      {part === "dishes" && <Card
        title="Menu"
        hint="Tap a dish to change its name, description, price or add-ons. Set what's sold out right from the list."
      >
        {/* The section: a row that scrolls sideways on a phone, and wraps on anything wider */}
        <div role="radiogroup" aria-label="Section" className="-mx-5 mb-3 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none] room-md:mx-0 room-md:flex-wrap room-md:overflow-visible room-md:px-0 room-md:pb-0 [&::-webkit-scrollbar]:hidden">
          {chips.map(([id, label, n]) => (
            <button key={id} type="button" role="radio" aria-checked={sec === id} onClick={() => { setSec(id); setNewAddOn(false); }} className={cn("min-h-10 shrink-0 cursor-pointer rounded-full border border-ink/20 bg-white px-4 text-[0.9rem] font-medium whitespace-nowrap text-ink", sec === id && "border-gold-ink bg-gold/20 font-semibold")}>
              {label} <span className="text-ink-soft tabular-nums">{n}</span>
            </button>
          ))}
        </div>

        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-3">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Show">
            {([["all", "All", scope.length + addOnScope.length + (sec === DRESSINGS ? dressings.list.length : 0)], ["off", "Sold out", scope.filter(isOff).length + (sec === "all" ? only.filter((x) => x.stock !== "in").length : 0)], ["look", "Needs a look", scope.filter(needsLook).length + addOnScope.filter((x) => x.problem).length]] as const).map(([id, label, n]) => (
              <button key={id} type="button" role="radio" aria-checked={filter === id} onClick={() => setFilter(id)} className={cn("min-h-10 cursor-pointer rounded-full border border-ink/20 bg-white px-4 text-[0.9rem] font-medium text-ink", filter === id && "border-ink bg-ink text-cream")}>
                {label} <span className={cn("tabular-nums", filter === id ? "text-cream/70" : "text-ink-soft")}>{n}</span>
              </button>
            ))}
          </div>
          <div className="relative w-full room-md:w-auto room-md:min-w-[220px] room-md:flex-1">
            <IconSearch size={18} stroke={1.6} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={findWord(sec)} aria-label={findWord(sec)} className={cn(fieldClass, "pl-10")} />
          </div>
        </div>

        {data.sections.map((s) => {
          const list = rows.filter((r) => r.section === s.id && visible(r));
          if (!list.length) return null;
          return (
            <div key={s.id} className="mt-5">
              <h3 className="m-0 mb-1 font-sans text-[0.8rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">{s.title}</h3>
              <ul className="m-0 list-none divide-y divide-ink/10 p-0">
                {list.map((r) => <DishRow key={r.key} r={r} busy={busy} selected={inline && openKey === keyOf(targetOf(r))} onOpen={() => setEditing(targetOf(r))} onStock={(st) => setStock(r, st)} />)}
              </ul>
            </div>
          );
        })}

        {onlyVisible.length > 0 && (
          <details className="mt-5" open={filter === "off" || !!q.trim() || undefined}>
            <summary className="min-h-11 cursor-pointer py-2 font-sans text-[0.8rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">Only on the servers' order pad ({onlyVisible.length})</summary>
            <p className="m-0 mb-1 text-[0.9rem] leading-snug text-ink-soft">These are in Clover but not on the website. Mark one sold out and it turns off on the order pad.</p>
            <ul className="m-0 list-none divide-y divide-ink/10 p-0">
              {onlyVisible.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                  <span className="min-w-0 flex-[1_1_9rem]"><span className={cn("block text-[1rem] leading-snug font-semibold", x.stock === "out" ? "text-ink-soft" : "text-ink")}>{x.name}</span><span className="block text-[0.9rem] text-ink-soft tabular-nums">{money(x.price)}</span></span>
                  <StockSelect d={x} name={x.name} busy={busy} onChange={(st) => setOnlyStock(x.id, st)} />
                </li>
              ))}
            </ul>
          </details>
        )}

        {deleted.length > 0 && sec === "all" && filter === "all" && !q.trim() && (
          <details className="mt-5 rounded-lg border border-ink/15 px-3.5">
            <summary className="min-h-11 cursor-pointer py-2.5 text-[0.92rem] font-semibold text-ink-soft">Deleted dishes ({deleted.length})</summary>
            <p className="m-0 mb-1 text-[0.9rem] leading-snug text-ink-soft">Off the menu page, the pickup page and the printed menu. Put one back and it's on the menu again just as it was.</p>
            <ul className="m-0 mb-2 list-none divide-y divide-ink/10 p-0">
              {deleted.map((d) => (
                <li key={d.key} className="flex items-center justify-between gap-3 py-2 text-[0.95rem] text-ink">
                  <span>{d.name}</span>
                  <Btn kind="light" className="min-h-10 px-4 text-[0.9rem]" disabled={working} onClick={() => act(d.action)} aria-label={`Put ${d.name} back`}>Put back</Btn>
                </li>
              ))}
            </ul>
          </details>
        )}

        {showAddOns && (listedAddOns.length > 0 || listedUpgrades.length > 0 || listedGf.length > 0 || (filter === "all" && !q.trim())) && (
          <div className="mt-5" id="add-ons">
            <h3 className="m-0 mb-1 font-sans text-[0.8rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">Add-ons</h3>
            <p className="m-0 mb-1 text-[0.9rem] leading-snug text-ink-soft">Extras customers can add to a dish when they order online (white sauce, chicken...){upgradeRows.length ? `, and the ${upgradeRows.map((x) => x.u.name).join(" and ")} upgrade in place of the ${upgradeRows[0].u.instead.toLowerCase()}` : ""}. Each one's price comes from its Clover item.</p>
            <ul className="m-0 list-none divide-y divide-ink/10 p-0">
              {listedAddOns.map((x) => <AddOnLine key={x.a.id} x={x} selected={inline && openKey === keyOf({ kind: "addon", id: x.a.id })} onOpen={() => setEditing({ kind: "addon", id: x.a.id })} />)}
              {listedUpgrades.map((x) => <UpgradeLine key={x.u.id} x={x} selected={inline && openKey === keyOf({ kind: "upgrade", id: x.u.id })} onOpen={() => setEditing({ kind: "upgrade", id: x.u.id })} />)}
              {listedGf.map((x) => <GfLine key="gf" x={x} selected={inline && openKey === "glutenFree"} onOpen={() => setEditing({ kind: "glutenFree" })} />)}
            </ul>
            {filter === "all" && !q.trim() && (newAddOn ? (
              <CloverSearch
                id="new-addon"
                label="Make an add-on from a Clover item"
                clover={data.clover.filter((c) => !c.gone && !usedRefs.has(c.ref))}
                suggested={notOnSite.filter(looksLikeAddOn)}
                busy={working}
                empty="Search for the Clover item above."
                onPick={(c) => { setNewAddOn(false); setEditing({ kind: "new", ref: c.ref, as: "addon" }); }}
                onCancel={() => setNewAddOn(false)}
              />
            ) : (
              <Btn kind="light" className="mt-2" disabled={working} onClick={() => setNewAddOn(true)}><IconPlus size={18} stroke={1.8} aria-hidden="true" /> New add-on from Clover</Btn>
            ))}
          </div>
        )}

        {showDressings && (
          <div className="mt-5" id="dressings">
            <h3 className="m-0 mb-1 font-sans text-[0.8rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">Salad dressings</h3>
            <p className="m-0 mb-1 text-[0.9rem] leading-snug text-ink-soft">Free, so not in Clover. Customers choose one with the {dressings.side.toLowerCase() || "house salad"} an entrée comes with, and with the salads that come with a choice.</p>
            <ul className="m-0 list-none p-0">
              <li className={cn("py-3", inline && openKey === "dressings" && "-mx-3 rounded-lg bg-gold/15 px-3")}>
                <button type="button" onClick={() => setEditing({ kind: "dressings" })} aria-current={(inline && openKey === "dressings") || undefined} className="w-full cursor-pointer rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-ink">
                  <span className={cn("block text-[1rem] leading-snug font-semibold", offered.length ? "text-ink" : "text-tomato")}>
                    {offered.length ? offered.map((d) => d.name).join(", ") : "No dressings offered"}
                  </span>
                  <span className="mt-0.5 block text-[0.9rem] leading-snug text-ink-soft">
                    With the {dressings.side.toLowerCase() || "house salad"} side{dressed ? ` and ${dressed} dish${dressed === 1 ? "" : "es"}` : ""}
                    {offered.length < dressings.list.length && <> · <span className="font-semibold text-gold-ink">Not offered now: {dressings.list.filter((d) => d.off).map((d) => d.name).join(", ")}</span></>}
                  </span>
                </button>
              </li>
            </ul>
          </div>
        )}

        {!anything && !(showAddOns && filter === "all" && !q.trim()) && (
          <p className="mt-4 mb-0 text-ink-soft">
            {q ? `Nothing matches “${q}”${sec === "all" ? "" : " here"}.` : filter === "off" ? "Everything here is available." : filter === "look" ? "Nothing here needs a look: every price is linked to Clover." : "Nothing in this section yet."}
          </p>
        )}
      </Card>}

      {part === "dishes" && !inline && <Card title="Print and sold out" className="tight-xl:order-first">
        <div className="mb-3 flex flex-wrap gap-2">
          <Btn onClick={() => { hand.print = { kind: "menu" }; setPart("print"); }}>
            <IconPrinter size={18} stroke={1.7} aria-hidden="true" /> Print menu
          </Btn>
          {notOnSite.length > 0 && (
            <button type="button" onClick={() => setPart("clover")} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-ink/20 bg-white px-5 text-[1rem] font-semibold text-ink no-underline hover:border-ink cursor-pointer">
              Add from Clover ({notOnSite.length})
            </button>
          )}
        </div>

        {(tonight.length > 0 || out.length > 0) && (
          <div className="mb-4 grid grid-cols-[minmax(0,1fr)] gap-3 rounded-lg bg-tomato/10 px-3.5 py-3 text-[0.92rem] text-ink">
            {tonight.length > 0 && (
              <div>
                <p className="m-0"><strong className="text-tomato">Sold out tonight:</strong> {tonight.map((d) => d.name).join(", ")}</p>
                <Btn kind="light" disabled={busy} className="mt-2 min-h-10 px-4 text-[0.9rem]" onClick={async () => { if (await ask({ title: "Put every sold-out dish back?", body: "Customers can order all of them online again tonight.", yes: "Yes, put them back" }) && await run({ action: "soldOut.clear" })) setOnly((l) => l.map((x) => (x.stock === "tonight" ? { ...x, stock: "in" } : x))); }}>
                  Put tonight's back on the menu
                </Btn>
              </div>
            )}
            {out.length > 0 && <p className="m-0"><strong className="text-ink">Out of stock:</strong> {out.map((d) => d.name).join(", ")}</p>}
          </div>
        )}
        <details className="text-[0.96rem] text-ink-soft">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-gold-ink">Sold out or out of stock?</summary>
        <dl className="m-0 mt-1 grid grid-cols-[minmax(0,1fr)] gap-2 text-[0.96rem] leading-snug text-ink-soft">
          <div><dt className="inline font-semibold text-ink">Sold out tonight: </dt><dd className="m-0 inline">marked sold out on the pickup page{state.floor?.on && " and the servers' order pad"}; the menu page still shows it. Back by itself tomorrow morning.</dd></div>
          <div><dt className="inline font-semibold text-ink">Out of stock: </dt><dd className="m-0 inline">off the menu page{state.floor?.on ? ", the pickup page and the servers' order pad" : " and the pickup page"} until you set it back to available.</dd></div>
        </dl>
        </details>

      </Card>}

      {part === "pad" && <Card title="Order pad" hint="What your servers pick from when they take an order. Tap a list to change it.">
        {!state.floor?.on && <p className="m-0 mb-4 rounded-xl bg-gold/20 px-3.5 py-2.5 text-[1rem] leading-snug">The dining room is off, so servers don't have the order pad yet. Turn it on in Settings, Dining room.</p>}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
          {([
            ["With the food", [
              { t: { kind: "pad", id: "notes" }, title: "Quick notes", list: data.pad.notes, none: "None. Servers can still type one." },
              { t: { kind: "dressings" }, title: "Salad dressings", list: dressings.list, none: "None offered" },
            ]],
            ["Drinks", CHOICES.filter((c) => DRINKS.has(c.id)).map(choice)],
            // Not for a dish that's off the menu
            ["What a dish comes in", CHOICES.filter((c) => !DRINKS.has(c.id) && c.of.some((id) => dishIds.has(id))).map(choice)],
          ] as [string, PadList[]][]).map(([title, lists]) => lists.length > 0 && (
            <section key={title}>
              <h3 className="m-0 mb-1 font-sans text-[0.8rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">{title}</h3>
              <ul className="m-0 list-none divide-y divide-ink/10 p-0">
                {lists.map((x) => <PadListLine key={keyOf(x.t)} x={x} selected={inline && openKey === keyOf(x.t)} onOpen={() => setEditing(x.t)} />)}
              </ul>
            </section>
          ))}
        </div>
      </Card>}

      {part === "clover" && <CloverCard data={data} status={status} act={act} working={working} />}

      {part === "clover" && <Card title="In Clover, not on the website" hint="Clover items that aren't on the website. Put the ones customers should see on the menu, as a dish or as an add-on; mark the rest (open items, extras for servers) as not for the website.">
        {notOnSite.length ? (
          <ul className="m-0 list-none divide-y divide-ink/10 p-0">
            {notOnSite.map((c) => {
              const priced = usable(c);
              return (
                <li key={c.ref} className="flex flex-wrap items-start justify-between gap-2 py-3">
                  <p className="m-0">
                    <span className="font-semibold text-ink">{c.name}</span>
                    <span className="block text-[0.9rem] text-ink-soft">{priced ? money(c.price / 100) : "No set price in Clover"}{c.category ? ` · ${c.category}` : ""}</span>
                  </p>
                  <span className="flex flex-wrap gap-2">
                    <Btn kind="light" className="min-h-10 px-3.5 text-[0.9rem]" disabled={working || !priced} onClick={() => setEditing({ kind: "new", ref: c.ref, as: looksLikeAddOn(c) ? "addon" : "dish" })}>Put on the website</Btn>
                    <Btn kind="ghost" className="min-h-10 px-3 text-[0.9rem]" disabled={working} onClick={() => act({ action: "ignore", ref: c.ref })}>Not for the website</Btn>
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
                  <Btn kind="ghost" className="min-h-9 px-3 text-[0.9rem]" disabled={working} onClick={() => act({ action: "ignore", ref, on: false })}>Show again</Btn>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>}

      {inline && editing && (
        <div
          className="sticky top-24 col-start-2 row-span-5 row-start-1 flex max-h-[calc(100dvh-7.5rem)] min-h-0 flex-col self-start overflow-hidden rounded-xl bg-white border border-ink/10 shadow-[var(--k-shadow)]"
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
    </div>
  );
}

/** The search box's words for the section chosen */
const findWord = (sec: string) => (sec === ADD_ONS ? "Find an add-on" : sec === DRESSINGS ? "Find a dressing" : "Find a dish");

function Tags({ veg, favorite, fromClover, limited, gf }: { veg?: boolean; favorite?: boolean; fromClover?: boolean; limited?: boolean; gf?: boolean }) {
  return (
    <>
      {limited && <span className="ml-2 rounded bg-gold/20 px-1.5 py-0.5 align-[1px] text-[0.8rem] font-semibold tracking-[0.06em] text-gold-ink uppercase">Limited</span>}
      {veg && <IconLeaf size={15} stroke={1.6} className="ml-1.5 inline align-[-2px] text-veg" aria-label="vegetarian" />}
      {gf && <span className="ml-1.5 rounded border border-veg/50 px-1 py-px align-[1px] text-[0.8rem] font-bold tracking-[0.04em] text-veg" title="Can be made gluten-free">GF<span className="sr-only"> (can be made gluten-free)</span></span>}
      {favorite && <IconStarFilled size={13} className="ml-1.5 inline align-[-1px] text-gold-ink" aria-label="favorite" />}
      {fromClover && <span className="ml-2 rounded bg-paper px-1.5 py-0.5 align-[1px] text-[0.8rem] font-semibold tracking-[0.06em] text-ink-soft uppercase">From Clover</span>}
    </>
  );
}

/** selected: its editor is open beside the list (a computer) */
function DishRow({ r, busy, selected, onOpen, onStock }: { r: Row; busy: boolean; selected: boolean; onOpen: () => void; onStock: (s: Stock) => void }) {
  const where = whereOf(r);
  const out = r.stock?.stock === "out";
  return (
    <li className={cn("flex flex-wrap items-start gap-x-3 gap-y-2 py-3", selected && "-mx-3 rounded-lg bg-gold/15 px-3")}>
      <button type="button" onClick={onOpen} aria-current={selected || undefined} className="min-w-0 flex-[1_1_9rem] cursor-pointer rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-ink">
        <span className={cn("block text-[1rem] leading-snug font-semibold", out || where === "Hidden" ? "text-ink-soft" : "text-ink")}>
          {r.name}
          <Tags veg={r.veg} favorite={r.favorite} fromClover={r.kind === "added"} limited={r.limited} gf={r.gf} />
        </span>
        <span className="mt-0.5 block text-[0.9rem] leading-snug text-ink-soft">
          <span className="tabular-nums">{r.price}</span>
          {where && <> · <span className={cn("font-semibold", where === "Hidden" ? "text-tomato" : "text-gold-ink")}>{where}</span></>}
          {r.problem && <> · <span className="text-gold-ink"><IconAlertTriangle size={13} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> {r.problem}</span></>}
        </span>
        {r.desc && <span className="mt-1 line-clamp-2 text-[0.84rem] leading-snug text-ink-soft">{r.desc}</span>}
      </button>
      {r.stock && <StockSelect d={r.stock} name={r.name} busy={busy} onChange={onStock} />}
    </li>
  );
}

/** One of the order pad's lists: what's on it, and what isn't offered now */
type PadList = { t: Editing; title: string; list: Offered[]; none: string };
const DRINKS = new Set(["beer", "soda", "wine"]);
function PadListLine({ x, selected, onOpen }: { x: PadList; selected: boolean; onOpen: () => void }) {
  const on = x.list.filter((o) => !o.off), off = x.list.filter((o) => o.off);
  return (
    <li className={cn("py-3", selected && "-mx-3 rounded-lg bg-gold/15 px-3")}>
      <button type="button" onClick={onOpen} aria-current={selected || undefined} className="flex w-full cursor-pointer items-center gap-3 rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-ink">
        <span className="min-w-0 flex-1">
          <span className="block text-[1.05rem] leading-snug font-semibold text-ink">{x.title}</span>
          <span className="mt-0.5 block text-[0.96rem] leading-snug text-ink-soft">
            {on.map((o) => o.name).join(", ") || x.none}
            {off.length > 0 && <> · <span className="font-semibold text-gold-ink">Not offered now: {off.map((o) => o.name).join(", ")}</span></>}
          </span>
        </span>
        <IconChevronRight size={20} className="shrink-0 text-ink-soft" aria-hidden="true" />
      </button>
    </li>
  );
}

/** An add-on in the list: its price and how many dishes it goes with */
function AddOnLine({ x, selected, onOpen }: { x: AddOnRow; selected: boolean; onOpen: () => void }) {
  return (
    <li className={cn("py-3", selected && "-mx-3 rounded-lg bg-gold/15 px-3")}>
      <button type="button" onClick={onOpen} aria-current={selected || undefined} className="w-full cursor-pointer rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-ink">
        <span className="block text-[1rem] leading-snug font-semibold text-ink">
          {x.a.name}
          <Tags fromClover={!x.a.builtIn} />
        </span>
        <span className="mt-0.5 block text-[0.9rem] leading-snug text-ink-soft">
          <span className="tabular-nums">{x.st.kind === "ok" ? `+${money(x.st.cp)}` : "No price"}</span>
          {" · "}
          {x.dishes ? `with ${x.dishes} dish${x.dishes === 1 ? "" : "es"}` : <span className="font-semibold text-gold-ink">Not offered with any dish</span>}
          {x.problem && <> · <span className="text-gold-ink"><IconAlertTriangle size={13} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> {x.problem}</span></>}
        </span>
      </button>
    </li>
  );
}

/** A side to trade up to in the list: its price and what it takes the place of, or that it's turned off */
function UpgradeLine({ x, selected, onOpen }: { x: UpgradeRow; selected: boolean; onOpen: () => void }) {
  return (
    <li className={cn("py-3", selected && "-mx-3 rounded-lg bg-gold/15 px-3")}>
      <button type="button" onClick={onOpen} aria-current={selected || undefined} className="w-full cursor-pointer rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-ink">
        <span className="block text-[1rem] leading-snug font-semibold text-ink">{x.u.name} upgrade</span>
        <span className="mt-0.5 block text-[0.9rem] leading-snug text-ink-soft">
          <span className="tabular-nums">{x.st.kind === "ok" ? `+${money(x.st.cp)}` : "No price"}</span>
          {" · "}
          {x.u.off ? <span className="font-semibold text-gold-ink">Not offered</span> : `in place of the ${x.u.instead.toLowerCase()}`}
          {x.problem && <> · <span className="text-gold-ink"><IconAlertTriangle size={13} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> {x.problem}</span></>}
        </span>
      </button>
    </li>
  );
}

/** The gluten-free upcharge in the list: its price and how many dishes can be made gluten-free */
function GfLine({ x, selected, onOpen }: { x: GfRow; selected: boolean; onOpen: () => void }) {
  return (
    <li className={cn("py-3", selected && "-mx-3 rounded-lg bg-gold/15 px-3")}>
      <button type="button" onClick={onOpen} aria-current={selected || undefined} className="w-full cursor-pointer rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-ink">
        <span className="block text-[1rem] leading-snug font-semibold text-ink">{x.name} upcharge</span>
        <span className="mt-0.5 block text-[0.9rem] leading-snug text-ink-soft">
          <span className="tabular-nums">{x.st.kind === "ok" ? `+${money(x.st.cp)}` : "No price"}</span>
          {" · "}
          {x.dishes ? `${x.dishes} dish${x.dishes === 1 ? "" : "es"} can be made gluten-free` : <span className="font-semibold text-gold-ink">No dish marked gluten-free yet</span>}
          {x.problem && <> · <span className="text-gold-ink"><IconAlertTriangle size={13} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> {x.problem}</span></>}
        </span>
      </button>
    </li>
  );
}

/** Available / sold out tonight / out of stock, as a pill that opens the phone's own picker */
function StockSelect({ d, name, busy, onChange }: { d: { stock: Stock }; name: string; busy: boolean; onChange: (s: Stock) => void }) {
  return (
    <span className="relative mt-0.5 shrink-0">
      <select
        aria-label={name}
        value={d.stock}
        disabled={busy}
        onChange={(e) => onChange(e.target.value as Stock)}
        className={cn(
          "h-10 max-w-[10.5rem] cursor-pointer appearance-none rounded-full border py-0 pr-8 pl-3.5 text-[0.9rem] font-semibold outline-none focus-visible:ring-4 focus-visible:ring-gold/40 disabled:cursor-wait disabled:opacity-60",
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
