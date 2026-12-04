/*
 * The website menu and Clover's prices (owners only), at the bottom of the
 * Menu tab. Each website price is linked to its Clover item once; with
 * "Prices from Clover" on, the website charges Clover's price. Names,
 * descriptions, sections and tags are changed here, each dish can be on the
 * menu page, the pickup page, both or neither, and items that are in Clover
 * but not on the website can be added.
 * The backend's /kitchen/menu (worker/src/menu.js) does the work.
 */
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { IconAlertTriangle, IconCheck, IconLeaf, IconLoader2, IconRefresh, IconSearch, IconStarFilled } from "@tabler/icons-react";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { nameScore, suggest } from "@/lib/menu-live.js";
import { fetchMenu, menuAct, SignedOut, type AddedDish, type CloverItem, type MenuDish, type MenuScreen, type MenuSlot } from "./api";
import { Btn, Card, fieldClass, Label, Toggle } from "./ui";

type Status =
  | { kind: "none" }
  | { kind: "gone" | "noprice"; c: CloverItem }
  | { kind: "same" | "differs" | "new"; c: CloverItem; cp: number };

function statusOf(slot: MenuSlot, byRef: Map<string, CloverItem>): Status {
  const c = slot.link?.ref ? byRef.get(slot.link.ref) : undefined;
  if (!c) return { kind: "none" };
  if (c.gone) return { kind: "gone", c };
  if (c.priceType !== "FIXED" || !(c.price > 0)) return { kind: "noprice", c };
  const cp = c.price / 100;
  if (slot.price == null) return { kind: "new", c, cp };
  return { kind: Math.round(cp * 100) === Math.round(slot.price * 100) ? "same" : "differs", c, cp };
}
const needsLook = (s: Status) => s.kind !== "same";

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

export default function WebsiteMenu({ token, onSignedOut, onChanged }: { token: string; onSignedOut: (why: string) => void; onChanged?: () => void }) {
  const [data, setData] = useState<MenuScreen | null>(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<"look" | "all">("look");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState("");

  useEffect(() => {
    let alive = true;
    fetchMenu(token).then((d) => { if (alive) setData(d); }).catch((e) => {
      if (!alive) return;
      if (e instanceof SignedOut) onSignedOut(e.message);
      else setErr(e instanceof Error ? e.message : "Couldn't load the website menu.");
    });
    return () => { alive = false; };
  }, [token, onSignedOut]);

  /** Sends a change; true when it worked */
  async function act(action: Record<string, unknown>) {
    setBusy(true);
    setErr("");
    setNote("");
    try {
      const d = await menuAct(token, action);
      setData(d);
      setNote(d.done || "Saved.");
      onChanged?.();
      return true;
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut(e.message);
      else setErr(e instanceof Error ? e.message : "That didn't save. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const byRef = useMemo(() => new Map((data?.clover ?? []).map((c) => [c.ref, c])), [data]);
  if (!data) {
    return (
      <Card title="Website menu and Clover prices">
        {err ? <p role="alert" className="m-0 text-tomato">{err}</p> : <IconLoader2 className="animate-spin text-ink-soft" size={20} aria-label="Loading" />}
      </Card>
    );
  }

  const status = new Map(data.slots.map((s) => [s.slot, statusOf(s, byRef)]));
  const linkedRefs = new Set(data.slots.map((s) => s.link?.ref).filter(Boolean) as string[]);
  const addedRefs = new Set(data.added.map((a) => a.ref));
  const ignored = new Set(data.ignored);
  const notOnSite = data.clover.filter((c) => c.kind === "item" && !c.gone && !c.hidden && !linkedRefs.has(c.ref) && !addedRefs.has(c.ref) && !ignored.has(c.ref));
  const count = (k: Status["kind"]) => [...status.values()].filter((s) => s.kind === k).length;
  const linked = data.slots.length - count("none");
  const slotsOf = (dish: string) => data.slots.filter((s) => s.dish === dish);
  const match = (text: string) => !q.trim() || text.toLowerCase().includes(q.trim().toLowerCase());
  const shown = (d: MenuDish) => match(d.edit?.name || d.name) && (filter === "all" || !!d.edit?.hidden || slotsOf(d.id).some((s) => needsLook(status.get(s.slot)!)));
  const addOnSlots = data.slots.filter((s) => s.kind === "addOn");
  const synced = data.sync?.at;

  return (
    <>
      <Card
        title="Prices from Clover"
        hint="Link each website price to its item in Clover once. With this on, the website charges Clover's price, so a price changed in Clover shows on the website within the hour (or right away with Refresh from Clover)."
      >
        {!data.ready && <p className="m-0 mb-3 rounded-lg bg-tomato/10 px-3.5 py-3 text-[0.92rem] text-ink">The Clover merchant ID and API token aren't saved in Cloudflare yet, so the menu can't be read from Clover.</p>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 text-[0.92rem] text-ink-soft">
            {synced ? <>Read from Clover {ago(synced)}: {data.sync?.items ?? 0} items, {data.sync?.modifiers ?? 0} modifiers.</> : "Not read from Clover yet."}
          </p>
          <Btn kind="light" disabled={busy || !data.ready} onClick={() => act({ action: "sync" })}><IconRefresh size={18} stroke={1.6} /> Refresh from Clover</Btn>
        </div>
        {data.sync && !data.sync.ok && data.sync.error && (
          <p role="alert" className="mt-3 mb-0 rounded-lg bg-tomato/10 px-3.5 py-3 text-[0.92rem] text-ink"><strong className="text-tomato">Last try {ago(data.sync.tried)}:</strong> {data.sync.error}</p>
        )}
        <div className="mt-3 border-t border-ink/10 pt-2">
          <Toggle
            label="Prices from Clover"
            detail={data.on
              ? "On: linked dishes cost what they cost in Clover. Dishes that aren't linked keep the website's price."
              : synced ? "Off: the website uses its own prices. Check the list below, then turn this on." : "Tap Refresh from Clover first."}
            on={data.on}
            disabled={busy || (!data.on && !synced)}
            onChange={(v) => {
              const differ = count("differs");
              if (v && differ && !confirm(`${differ} price${differ === 1 ? " is" : "s are"} different in Clover. Turn on prices from Clover anyway? The website will charge Clover's prices.`)) return;
              act({ action: "switch", on: v });
            }}
          />
        </div>
        <ul className="m-0 mt-3 grid list-none grid-cols-2 gap-2 p-0 text-[0.88rem] max-[420px]:grid-cols-1">
          <Fact n={linked} of={data.slots.length} text="prices linked" />
          <Fact n={count("differs")} text="different in Clover" warn />
          <Fact n={count("none")} text="not linked" warn />
          <Fact n={count("gone") + count("noprice")} text="Clover problems" warn />
          <Fact n={notOnSite.length} text="in Clover, not on the website" warn />
        </ul>
        {note && <p role="status" className="mt-3 mb-0 text-[0.92rem] text-veg">{note}</p>}
        {err && <p role="alert" className="mt-3 mb-0 text-[0.92rem] text-tomato">{err}</p>}
      </Card>

      <Card title="Website menu" hint="Names, descriptions, sections and tags as the website shows them. Tap a dish to link its price or change it.">
        <div className="mb-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Show">
          {([["look", "Needs a look"], ["all", "Every dish"]] as const).map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={filter === id} onClick={() => setFilter(id)} className={cn("min-h-10 cursor-pointer rounded-full border border-ink/20 bg-white px-4 text-[0.9rem] font-medium text-ink", filter === id && "border-ink bg-ink text-cream")}>{label}</button>
          ))}
        </div>
        <div className="relative mb-2">
          <IconSearch size={18} stroke={1.6} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a dish" aria-label="Find a dish on the website menu" className={cn(fieldClass, "pl-10")} />
        </div>

        {data.sections.map((sec) => {
          const dishes = data.dishes.filter((d) => (d.edit?.section || d.section) === sec.id && shown(d));
          const added = data.added.filter((a) => a.section === sec.id && match(a.name) && (filter === "all" || a.hidden || !byRef.get(a.ref) || byRef.get(a.ref)!.gone));
          if (!dishes.length && !added.length) return null;
          return (
            <div key={sec.id} className="mt-4">
              <h3 className="m-0 mb-1 font-sans text-[0.76rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">{sec.title}</h3>
              <ul className="m-0 list-none divide-y divide-ink/10 p-0">
                {dishes.map((d) => (
                  <DishRow key={d.id} d={d} slots={slotsOf(d.id)} status={status} data={data} byRef={byRef} on={data.on} open={editing === d.id} onOpen={(o) => setEditing(o ? d.id : "")} act={act} busy={busy} />
                ))}
                {added.map((a) => (
                  <AddedRow key={a.ref} a={a} c={byRef.get(a.ref)} data={data} open={editing === a.ref} onOpen={(o) => setEditing(o ? a.ref : "")} act={act} busy={busy} />
                ))}
              </ul>
            </div>
          );
        })}
        {filter === "look" && !data.dishes.some(shown) && <p className="mt-4 mb-0 text-ink-soft">{q ? `No dish that needs a look matches “${q}”.` : "Every dish on the website matches Clover."}</p>}

        <div className="mt-6">
          <h3 className="m-0 mb-1 font-sans text-[0.76rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">Add-ons for entrées and pasta</h3>
          <ul className="m-0 list-none divide-y divide-ink/10 p-0">
            {addOnSlots.filter((s) => filter === "all" || needsLook(status.get(s.slot)!)).map((s) => (
              <li key={s.slot} className="py-3">
                <SlotLine slot={s} st={status.get(s.slot)!} on={data.on} />
                <SlotPicker slot={s} clover={data.clover} byRef={byRef} act={act} busy={busy} />
              </li>
            ))}
          </ul>
          {filter === "look" && addOnSlots.every((s) => !needsLook(status.get(s.slot)!)) && <p className="m-0 text-[0.92rem] text-ink-soft">Both add-ons match Clover.</p>}
        </div>
      </Card>

      <Card title="In Clover, not on the website" hint="Clover items that aren't linked to anything on the website. Put the ones customers should see on the menu; mark the rest (open items, extras for servers) as not for the website.">
        {notOnSite.length ? (
          <ul className="m-0 list-none divide-y divide-ink/10 p-0">
            {notOnSite.map((c) => <NewItemRow key={c.ref} c={c} data={data} open={editing === c.ref} onOpen={(o) => setEditing(o ? c.ref : "")} act={act} busy={busy} />)}
          </ul>
        ) : (
          <p className="m-0 text-ink-soft">{synced ? "Everything in Clover is on the website or marked as not for it." : "Tap Refresh from Clover to see what's in Clover."}</p>
        )}
        {data.ignored.length > 0 && (
          <details className="mt-4">
            <summary className="min-h-10 cursor-pointer text-[0.92rem] text-ink-soft">Not for the website ({data.ignored.length})</summary>
            <ul className="m-0 mt-1 list-none p-0">
              {data.ignored.map((ref) => (
                <li key={ref} className="flex items-center justify-between gap-3 py-1.5 text-[0.92rem]">
                  <span>{byRef.get(ref)?.name ?? "An item no longer in Clover"}</span>
                  <Btn kind="ghost" className="min-h-9 px-3 text-[0.86rem]" disabled={busy} onClick={() => act({ action: "ignore", ref, on: false })}>Show again</Btn>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>
    </>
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
function SlotLine({ slot, st, on, label }: { slot: MenuSlot; st: Status; on: boolean; label?: string }) {
  const site = slot.price == null ? "no price" : money(slot.price);
  const name = label ?? slot.label;
  let line: React.ReactNode, tone = "text-ink-soft";
  switch (st.kind) {
    case "none": line = <>Website {site} · not linked to Clover</>; tone = "text-gold-ink"; break;
    case "same": line = <><IconCheck size={15} stroke={2} className="inline align-[-2px] text-veg" aria-hidden="true" /> {money(st.cp)} · same in Clover ({st.c.name})</>; break;
    case "differs": line = <>Clover {money(st.cp)} ({st.c.name}) · website {site}{on ? ` · charging ${money(st.cp)}` : ""}</>; tone = "text-gold-ink"; break;
    case "new": line = <>Clover {money(st.cp)} ({st.c.name}) · no price on the website{on && !slot.label.includes(",") ? " · sold online at Clover's price" : ""}</>; tone = "text-gold-ink"; break;
    case "gone": line = <><IconAlertTriangle size={15} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> {st.c.name} isn't in Clover anymore{on && slot.kind === "dish" ? ": hidden from the website" : ""}</>; tone = "text-tomato"; break;
    case "noprice": line = <><IconAlertTriangle size={15} stroke={1.8} className="inline align-[-2px]" aria-hidden="true" /> {st.c.name} has no set price in Clover, so the website keeps {site}</>; tone = "text-tomato"; break;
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
function SlotPicker({ slot, clover, byRef, act, busy }: { slot: MenuSlot; clover: CloverItem[]; byRef: Map<string, CloverItem>; act: (a: Record<string, unknown>) => Promise<boolean>; busy: boolean }) {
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
            <button type="button" disabled={busy} onClick={async () => { if (await act({ action: "link", slot: slot.slot, ref: c.ref })) setOpen(false); }}
              className={cn("flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-lg border border-ink/15 bg-white px-3 text-left text-[0.92rem] text-ink", current === c.ref && "border-ink")}>
              <span>{c.name}<span className="text-ink-soft">{c.kind === "modifier" ? ` · add-on${c.group ? ` in ${c.group}` : ""}` : c.category ? ` · ${c.category}` : ""}</span></span>
              <span className="tabular-nums text-ink-soft">{c.priceType === "FIXED" ? money(c.price / 100) : "price at register"}</span>
            </button>
          </li>
        ))}
        {!picks.length && <li className="text-[0.9rem] text-ink-soft">{q ? "Nothing in Clover by that name." : "No close match in Clover. Search for it above."}</li>}
      </ul>
      <div className="mt-2 flex flex-wrap gap-2">
        {current && <Btn kind="light" className="min-h-10 px-4 text-[0.88rem]" disabled={busy} onClick={async () => { if (await act({ action: "link", slot: slot.slot, ref: "" })) setOpen(false); }}>Unlink: use the website price</Btn>}
        <Btn kind="ghost" className="min-h-10 px-3 text-[0.88rem]" onClick={() => setOpen(false)}>Never mind</Btn>
      </div>
    </div>
  );
}

/** Which pages a dish is on, from its saved change */
const pagesOf = (e: { hidden?: boolean; offMenu?: boolean; offPickup?: boolean }) => ({ menu: !e.hidden && !e.offMenu, pickup: !e.hidden && !e.offPickup });

function Tags({ veg, favorite, pages, fromClover, alcohol }: { veg?: boolean; favorite?: boolean; pages: { menu: boolean; pickup: boolean }; fromClover?: boolean; alcohol?: boolean }) {
  const off = !pages.menu && (alcohol || !pages.pickup) ? "Hidden" : !pages.menu ? "Pickup page only" : !pages.pickup && !alcohol ? "Menu page only" : "";
  return (
    <>
      {veg && <IconLeaf size={15} stroke={1.6} className="ml-1.5 inline align-[-2px] text-veg" aria-label="vegetarian" />}
      {favorite && <IconStarFilled size={13} className="ml-1.5 inline align-[-1px] text-gold-ink" aria-label="favorite" />}
      {fromClover && <span className="ml-2 rounded bg-paper px-1.5 py-0.5 text-[0.72rem] font-semibold tracking-[0.06em] text-ink-soft uppercase">From Clover</span>}
      {off && <span className={cn("ml-2 rounded px-1.5 py-0.5 text-[0.72rem] font-semibold tracking-[0.06em] uppercase", off === "Hidden" ? "bg-tomato/12 text-tomato" : "bg-gold/20 text-gold-ink")}>{off}</span>}
    </>
  );
}

type Words = { name: string; desc: string; section: string; veg: boolean; favorite: boolean; menu: boolean; pickup: boolean };

/**
 * Name, description, section, tags, and which pages it's on.
 * alcohol: never sold online, so there's no pickup page switch.
 * noPrice: can't be ordered until it has a price (said under the pickup switch).
 */
function WordsForm({ idBase, init, sections, busy, onSave, onCancel, extra, alcohol, noPrice }: { idBase: string; init: Words; sections: MenuScreen["sections"]; busy: boolean; onSave: (w: Words) => void; onCancel: () => void; extra?: React.ReactNode; alcohol?: boolean; noPrice?: boolean }) {
  const [w, setW] = useState(init);
  const submit = (e: FormEvent) => { e.preventDefault(); onSave(w); };
  return (
    <form onSubmit={submit} noValidate className="mt-2 grid gap-3 rounded-lg bg-paper p-3">
      <div>
        <Label htmlFor={idBase + "-name"}>Name on the website</Label>
        <input id={idBase + "-name"} className={fieldClass} maxLength={80} value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} />
      </div>
      <div>
        <Label htmlFor={idBase + "-desc"} extra={`${w.desc.length}/300`}>Description</Label>
        <textarea id={idBase + "-desc"} className={cn(fieldClass, "h-auto min-h-20 py-3")} maxLength={300} value={w.desc} onChange={(e) => setW({ ...w, desc: e.target.value })} />
      </div>
      <div>
        <Label htmlFor={idBase + "-sec"}>Section</Label>
        <select id={idBase + "-sec"} className={fieldClass} value={w.section} onChange={(e) => setW({ ...w, section: e.target.value })}>
          {sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
      </div>
      <div className="divide-y divide-ink/10">
        <Toggle label="Vegetarian" detail="Shows a leaf next to the dish." on={w.veg} onChange={(v) => setW({ ...w, veg: v })} />
        <Toggle label="Favorite" detail="Shows a Favorite tag." on={w.favorite} onChange={(v) => setW({ ...w, favorite: v })} />
        <Toggle label="On the menu page" detail={w.menu ? "Shows on the menu on the home page." : "Not on the menu page."} on={w.menu} onChange={(v) => setW({ ...w, menu: v })} />
        {alcohol ? (
          <p className="m-0 py-2 text-[0.86rem] text-ink-soft">Wine and beer aren't sold online, so this is never on the pickup page.</p>
        ) : (
          <Toggle
            label="On the pickup page"
            detail={!w.pickup ? "Can't be ordered online." : noPrice ? "Can't be ordered until it has a price: link it to its Clover item and turn on Prices from Clover." : "Can be ordered online for pickup."}
            on={w.pickup}
            onChange={(v) => setW({ ...w, pickup: v })}
          />
        )}
      </div>
      {extra}
      <div className="flex flex-wrap gap-2">
        <Btn type="submit" kind="dark" disabled={busy}>Save</Btn>
        <Btn kind="ghost" onClick={onCancel}>Never mind</Btn>
      </div>
    </form>
  );
}

function DishRow({ d, slots, status, data, byRef, on, open, onOpen, act, busy }: {
  d: MenuDish; slots: MenuSlot[]; status: Map<string, Status>; data: MenuScreen; byRef: Map<string, CloverItem>; on: boolean;
  open: boolean; onOpen: (o: boolean) => void; act: (a: Record<string, unknown>) => Promise<boolean>; busy: boolean;
}) {
  const e = d.edit || {};
  const name = e.name || d.name;
  const pages = pagesOf(e);
  const words: Words = { name, desc: e.desc ?? d.desc, section: e.section || d.section, veg: e.veg ?? d.veg, favorite: e.favorite ?? d.favorite, ...pages };
  const one = slots.length === 1;
  // One price, none on the website, and none coming from Clover: it can't be ordered online yet
  const st = one ? status.get(slots[0].slot) : undefined;
  const noPrice = one && slots[0].kind === "dish" && slots[0].price == null && !(on && st && (st.kind === "new" || st.kind === "same" || st.kind === "differs"));
  return (
    <li className="py-3">
      <button type="button" aria-expanded={open} onClick={() => onOpen(!open)} className="block w-full cursor-pointer text-left">
        <span className="text-[1rem] font-semibold text-ink">{name}</span>
        <Tags veg={words.veg} favorite={words.favorite} pages={pages} alcohol={d.alcohol} />
        {d.alcohol && <span className="ml-2 text-[0.8rem] text-ink-soft">(not sold online)</span>}
      </button>
      {slots.map((s) => <SlotLine key={s.slot} slot={s} st={status.get(s.slot)!} on={on} label={one ? "" : s.kind === "size" ? s.slot.split("|")[1] : s.label.replace(`${d.name}: `, "")} />)}
      {open && (
        <>
          {slots.map((s) => <SlotPicker key={s.slot} slot={s} clover={data.clover} byRef={byRef} act={act} busy={busy} />)}
          <WordsForm
            idBase={"d-" + d.id}
            init={words}
            sections={data.sections}
            busy={busy}
            alcohol={d.alcohol}
            noPrice={noPrice}
            onCancel={() => onOpen(false)}
            onSave={async (w) => {
              if (await act({ action: "edit", id: d.id, name: w.name, desc: w.desc, section: w.section, veg: w.veg, favorite: w.favorite, menu: w.menu, pickup: d.alcohol || w.pickup })) onOpen(false);
            }}
          />
        </>
      )}
    </li>
  );
}

function AddedRow({ a, c, data, open, onOpen, act, busy }: { a: AddedDish; c?: CloverItem; data: MenuScreen; open: boolean; onOpen: (o: boolean) => void; act: (x: Record<string, unknown>) => Promise<boolean>; busy: boolean }) {
  const gone = !c || c.gone;
  return (
    <li className="py-3">
      <button type="button" aria-expanded={open} onClick={() => onOpen(!open)} className="block w-full cursor-pointer text-left">
        <span className="text-[1rem] font-semibold text-ink">{a.name}</span>
        <Tags veg={a.veg} favorite={a.favorite} pages={pagesOf(a)} fromClover />
      </button>
      <p className={cn("m-0 text-[0.9rem]", gone ? "text-tomato" : "text-ink-soft")}>
        {gone ? "Not in Clover anymore: hidden from the website." : c.priceType === "FIXED" && c.price > 0 ? `${money(c.price / 100)} from Clover (${c.name})` : `${c.name} has no set price in Clover: hidden from the website.`}
      </p>
      {open && (
        <WordsForm
          idBase={"a-" + a.id}
          init={{ name: a.name, desc: a.desc || "", section: a.section, veg: !!a.veg, favorite: !!a.favorite, ...pagesOf(a) }}
          sections={data.sections}
          busy={busy}
          onCancel={() => onOpen(false)}
          onSave={async (w) => { if (await act({ action: "add", ref: a.ref, name: w.name, desc: w.desc, section: w.section, veg: w.veg, favorite: w.favorite, menu: w.menu, pickup: w.pickup })) onOpen(false); }}
          extra={<Btn kind="danger" disabled={busy} onClick={async () => { if (confirm(`Take ${a.name} off the website menu? It stays in Clover.`) && (await act({ action: "remove", ref: a.ref }))) onOpen(false); }}>Take it off the website</Btn>}
        />
      )}
    </li>
  );
}

function NewItemRow({ c, data, open, onOpen, act, busy }: { c: CloverItem; data: MenuScreen; open: boolean; onOpen: (o: boolean) => void; act: (x: Record<string, unknown>) => Promise<boolean>; busy: boolean }) {
  const priced = c.priceType === "FIXED" && c.price > 0;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="m-0">
          <span className="font-semibold text-ink">{c.name}</span>
          <span className="block text-[0.88rem] text-ink-soft">{priced ? money(c.price / 100) : "No set price in Clover"}{c.category ? ` · ${c.category}` : ""}</span>
        </p>
        {!open && (
          <span className="flex flex-wrap gap-2">
            <Btn kind="light" className="min-h-10 px-3.5 text-[0.86rem]" disabled={busy || !priced} onClick={() => onOpen(true)}>Put on the website</Btn>
            <Btn kind="ghost" className="min-h-10 px-3 text-[0.86rem]" disabled={busy} onClick={() => act({ action: "ignore", ref: c.ref })}>Not for the website</Btn>
          </span>
        )}
      </div>
      {open && (
        <WordsForm
          idBase={"n-" + c.ref.replace(/[^a-z0-9]/gi, "-")}
          init={{ name: c.name, desc: "", section: guessSection(c, data.sections), veg: false, favorite: false, menu: true, pickup: true }}
          sections={data.sections}
          busy={busy}
          onCancel={() => onOpen(false)}
          onSave={async (w) => { if (await act({ action: "add", ref: c.ref, name: w.name, desc: w.desc, section: w.section, veg: w.veg, favorite: w.favorite, menu: w.menu, pickup: w.pickup })) onOpen(false); }}
        />
      )}
    </li>
  );
}
