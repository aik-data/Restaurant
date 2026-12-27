/*
 * The Menu tab's editors, beside the list on a computer or sliding up over it
 * on a phone or tablet (MenuManager.tsx places them):
 *   DishEditor      a dish: name, description, section, its price from Clover,
 *                   its add-ons, whether it comes with a choice of dressing,
 *                   tags, which pages, and stock; or a Clover item going on
 *                   the website as a dish
 *   AddOnEditor     an add-on: name, its price from Clover, and the dishes it
 *                   goes with; or a Clover item going on the website as an add-on
 *   UpgradeEditor   a side to trade up to (the Caesar salad in place of the
 *                   house salad): its price from Clover, and offered or not
 *   DressingEditor  the salad dressings: the list (each offered or not, in
 *                   order) and the dishes that come with a choice of one
 *   PadListEditor   one of the order pad's lists: the quick notes, the beers...
 *   GlutenFreeEditor  the gluten-free upcharge: its price from Clover, and the
 *                   dishes that can be made gluten-free
 * A dish (from menu-data.js or added from Clover) can be deleted: off every
 * page, kept under Deleted dishes (MenuManager.tsx) to put back.
 * A Clover item can go on as either, and switch: a dish added from Clover can
 * become an add-on, and an add-on made from Clover a dish.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { IconArrowUp, IconChevronDown, IconPlus, IconTrash, IconX } from "@tabler/icons-react";
import { SheetTitle } from "@/components/ui/sheet";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CHOICES, MAX_CHOICE, MAX_LIST, MAX_QUICK_NOTE } from "@/lib/pad.js";
import type { CloverItem, MenuScreen, Offered, Stock } from "./api";
import type { Run } from "./KitchenApp";
import { PriceLine, SlotLine, SlotPicker } from "./MenuClover";
import { addOnStatus, cloverStatus, guessSection, isHidden, keyOf, STOCK, usable, type Act, type Editing, type Row, type Status } from "./menu-model";
import { Btn, Choice, fieldClass, Label, Toggle } from "./ui";
import { ask } from "./confirm";

export type EditorProps = {
  target: Editing; rows: Row[]; data: MenuScreen; byRef: Map<string, CloverItem>; status: Map<string, Status>;
  act: Act; run: Run; working: boolean;
  /** beside the list on a computer, rather than in the sheet that slides up */
  inline: boolean;
  onClose: () => void;
  /** opens another editor in this one's place (a Clover item switching between dish and add-on) */
  onOpen: (t: Editing) => void;
};

/* ---------- the frame both editors share ---------- */

function Shell({ id, title, sub, inline, onClose, onSubmit, err, footer, children }: {
  id: string; title: string; sub?: ReactNode; inline: boolean; onClose: () => void; onSubmit: (e: FormEvent) => void; err: string; footer: ReactNode; children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // Beside the list, what was just chosen gets the focus, so a keyboard or screen reader follows along
  useEffect(() => { if (inline) heading.current?.focus({ preventScroll: true }); }, [inline]);
  return (
    <form onSubmit={onSubmit} noValidate data-dish-editor="" aria-labelledby={id + "-title"} className={cn("flex min-h-0 flex-col", inline ? "flex-1" : "max-h-[92dvh]")}>
      <div className="flex items-start justify-between gap-3 border-b border-ink/10 px-5 pt-4 pb-3">
        <div className="min-w-0">
          {inline ? (
            <h2 ref={heading} id={id + "-title"} tabIndex={-1} className="m-0 font-sans text-[1.12rem] leading-snug font-semibold text-ink outline-none">{title}</h2>
          ) : (
            <SheetTitle id={id + "-title"} className="m-0 font-sans text-[1.12rem] leading-snug font-semibold text-ink">{title}</SheetTitle>
          )}
          {sub && <p className="m-0 text-[0.9rem] text-ink-soft">{sub}</p>}
        </div>
        <button type="button" onClick={onClose} className="-mt-1 -mr-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-ink-soft hover:bg-paper" aria-label="Close">
          <IconX size={20} stroke={1.8} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
      <div className="flex flex-wrap items-center gap-2 border-t border-ink/10 px-5 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
        {err && <p role="alert" className="m-0 mb-1 w-full text-[0.92rem] text-tomato">{err}</p>}
        {footer}
      </div>
    </form>
  );
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="m-0 mb-1.5 font-sans text-[0.8rem] font-semibold tracking-[0.16em] text-gold-ink uppercase">{title}</h3>
      {children}
    </section>
  );
}

const Hint = ({ children }: { children: ReactNode }) => <p className="m-0 mt-2 text-[0.84rem] leading-snug text-ink-soft">{children}</p>;

/** A Clover item going on the website: as a dish or as an add-on */
function AsChoice({ target, onOpen }: { target: Extract<Editing, { kind: "new" }>; onOpen: (t: Editing) => void }) {
  return (
    <div>
      <p className="m-0 mb-1.5 text-[0.8rem] font-semibold tracking-[0.08em] text-ink-soft uppercase">Put it on the website as</p>
      <Choice label="Put it on the website as" options={[{ value: "dish", label: "A dish" }, { value: "addon", label: "An add-on" }]} value={target.as} onChange={(as) => as !== target.as && onOpen({ ...target, as })} />
    </div>
  );
}

const idOf = (t: Editing) => "ed-" + keyOf(t).replace(/[^a-z0-9]/gi, "-");

/* ---------- a dish ---------- */

type Words = { name: string; desc: string; section: string; veg: boolean; favorite: boolean; menu: boolean; pickup: boolean; limited: boolean; gf: boolean };

export function DishEditor({ target, rows, data, byRef, status, act, run, working, inline, onClose, onOpen }: EditorProps) {
  const row = target.kind === "new" ? undefined : rows.find((r) => (target.kind === "dish" ? r.kind === "dish" && r.id === target.id : r.kind === "added" && r.key === (target as { ref: string }).ref));
  const ref = target.kind === "new" || target.kind === "added" ? target.ref : "";
  const clover = ref ? byRef.get(ref) : undefined;
  // The add-ons most of a section's dishes have: where a new dish starts
  const sectionAddOns = (sec: string) => {
    const ids = rows.filter((r) => r.section === sec && !r.alcohol).map((r) => r.id);
    return ids.length ? data.addOns.filter((a) => ids.filter((id) => a.dishes.includes(id)).length * 2 > ids.length).map((a) => a.id) : [];
  };
  const init: Words = row
    ? { name: row.name, desc: row.desc, section: row.section, veg: row.veg, favorite: row.favorite, ...row.pages, limited: row.limited, gf: row.gf }
    : { name: clover?.name ?? "", desc: "", section: clover ? guessSection(clover, data.sections) : data.sections[0]?.id ?? "", veg: false, favorite: false, menu: true, pickup: true, limited: false, gf: false };
  const [w, setW] = useState<Words>(init);
  const [addOns, setAddOns] = useState<string[]>(() => (row ? data.addOns.filter((a) => a.dishes.includes(row.id)).map((a) => a.id) : sectionAddOns(init.section)));
  // A choice of dressing: as it is, or for a new dish, as most of its section's dishes have
  const sectionDressing = (sec: string) => {
    const ids = rows.filter((r) => r.section === sec && !r.alcohol).map((r) => r.id);
    return ids.filter((x) => data.dressings.dishes.includes(x)).length * 2 > ids.length;
  };
  const [dressing, setDressing] = useState(() => (row ? data.dressings.dishes.includes(row.id) : sectionDressing(init.section)));
  const offered = data.dressings.list.filter((d) => !d.off).map((d) => d.name);
  const [touched, setTouched] = useState(!!row);
  const [stock, setStock] = useState<Stock | undefined>(row?.stock?.stock);
  const [err, setErr] = useState("");
  // What goes wrong in here is said in here, by the fields
  const actHere: Act = async (action) => { setErr(""); const m = await act(action, true); if (m) setErr(m); return m; };
  const slots = row?.kind === "dish" ? data.slots.filter((s) => s.dish === row.id) : [];
  const alcohol = !!row?.alcohol;
  const one = slots.length === 1 ? slots[0] : undefined;
  const oneSt = one ? status.get(one.slot) : undefined;
  // No price from Clover: it can't be ordered online yet
  const noPrice = (!!one && one.kind === "dish" && oneSt?.kind !== "ok") || (!!clover && !usable(clover));
  const id = idOf(target);
  const missing = !row && target.kind !== "new";
  // The gluten-free upcharge's price from Clover (null: none yet, so it isn't offered online)
  const gfSt = data.glutenFree ? status.get(data.glutenFree.slot) : undefined;
  const gfPrice = gfSt?.kind === "ok" ? gfSt.cp : null;

  async function save(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!w.name.trim()) return setErr("Give the dish a name.");
    const words = { name: w.name, desc: w.desc, section: w.section, veg: w.veg, favorite: w.favorite, menu: w.menu, pickup: alcohol || w.pickup, limited: w.limited, ...(alcohol ? {} : { addOns, dressing, gf: w.gf }) };
    const problem = await actHere(target.kind === "dish" ? { action: "edit", id: target.id, ...words } : { action: "add", ref, ...words });
    if (problem) return;
    if (row?.stock && stock && stock !== row.stock.stock && !(await run({ action: "stock", id: row.id, stock }))) {
      return setErr("The dish is saved, but what's in stock didn't change. Try again.");
    }
    onClose();
  }

  return (
    <Shell
      id={id}
      title={target.kind === "new" ? `Put ${clover?.name ?? "it"} on the website` : row?.name ?? "Dish"}
      sub={row?.kind === "added" ? "Added from Clover" : undefined}
      inline={inline}
      onClose={onClose}
      onSubmit={save}
      err={err}
      footer={<>
        <Btn type="submit" kind="dark" disabled={working || missing}>{target.kind === "new" ? "Put it on the website" : "Save"}</Btn>
        <Btn kind="ghost" onClick={onClose}>Never mind</Btn>
      </>}
    >
      {missing ? (
        <p className="m-0 text-ink-soft">This dish isn't on the menu anymore.</p>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          {target.kind === "new" && <AsChoice target={target} onOpen={onOpen} />}
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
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
              <select id={id + "-sec"} className={fieldClass} value={w.section} onChange={(e) => { setW({ ...w, section: e.target.value }); if (!touched) { setAddOns(sectionAddOns(e.target.value)); setDressing(sectionDressing(e.target.value)); } }}>
                {data.sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
              </select>
            </div>
          </div>

          <Group title="Price">
            {clover ? (
              <PriceLine st={cloverStatus(clover)} />
            ) : (
              <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
                {slots.map((s) => (
                  <div key={s.slot}>
                    <SlotLine slot={s} st={status.get(s.slot)!} label={slots.length === 1 ? "" : s.kind === "size" ? s.slot.split("|")[1] : s.label} />
                    <SlotPicker slot={s} clover={data.clover} byRef={byRef} act={actHere} busy={working} />
                  </div>
                ))}
              </div>
            )}
            <Hint>Every price comes from Clover. To change one, change it in Clover: the website follows within the hour, or right away with Refresh from Clover.</Hint>
          </Group>

          {!alcohol && (
            <Group title="Add-ons">
              {data.addOns.length ? (
                <div className="divide-y divide-ink/10">
                  {data.addOns.map((a) => {
                    const st = addOnStatus(a, status, byRef);
                    return (
                      <Toggle
                        key={a.id}
                        label={a.name}
                        detail={st.kind === "ok" ? `+${money(st.cp)}` : "No price in Clover yet, so it isn't offered"}
                        on={addOns.includes(a.id)}
                        onChange={(v) => { setTouched(true); setAddOns(v ? [...addOns, a.id] : addOns.filter((x) => x !== a.id)); }}
                      />
                    );
                  })}
                </div>
              ) : (
                <p className="m-0 text-[0.92rem] text-ink-soft">No add-ons yet. Choose Add-ons above the menu to make one from a Clover item.</p>
              )}
              <Hint>What customers can add to it when they order online. The menu says “Add white sauce +$4.” Change an add-on itself (its name, all its dishes) under Add-ons.</Hint>
            </Group>
          )}

          {/* Salads (and any dish that has one already): whether it comes with a choice of dressing */}
          {!alcohol && (dressing || w.section === "salads") && (
            <Group title="Salad dressing">
              <Toggle
                label="Choice of dressing"
                detail={!dressing ? "No dressing to choose." : offered.length ? `Customers choose ${offered.length === 1 ? offered[0] : "one"} when they order it online${offered.length > 1 ? `: ${offered.join(", ")}` : ""}.` : "No dressings are offered right now, so there's nothing to choose."}
                on={dressing}
                onChange={(v) => { setTouched(true); setDressing(v); }}
              />
              <Hint>Change the dressings themselves under Order pad, at the top.</Hint>
            </Group>
          )}

          <Group title="Tags">
            <div className="divide-y divide-ink/10">
              <Toggle label="Vegetarian" detail="Shows a leaf next to the dish." on={w.veg} onChange={(v) => setW({ ...w, veg: v })} />
              <Toggle label="House favorite" detail="Shows a House favorite tag." on={w.favorite} onChange={(v) => setW({ ...w, favorite: v })} />
              {data.glutenFree && !alcohol && (
                <Toggle
                  label="Can be made gluten-free"
                  detail={!w.gf ? "Not marked GF." : gfPrice != null ? `Marked GF on the menu, and customers can order it gluten-free online for +${money(gfPrice)}.` : "Marked GF on the menu. Customers can order it gluten-free online once the gluten-free upcharge has a price in Clover (under Add-ons)."}
                  on={w.gf}
                  onChange={(v) => setW({ ...w, gf: v })}
                />
              )}
            </div>
          </Group>

          <Group title="Where it shows">
            <div className="divide-y divide-ink/10">
              <Toggle label="On the menu page" detail={w.menu ? "Shows on the menu on the home page, and on the printed menu." : "Not on the menu page or the printed menu."} on={w.menu} onChange={(v) => setW({ ...w, menu: v })} />
              {alcohol ? (
                <p className="m-0 py-2 text-[0.9rem] text-ink-soft">Wine and beer aren't sold online, so this is never on the pickup page.</p>
              ) : (
                <Toggle
                  label="On the pickup page"
                  detail={!w.pickup ? "Can't be ordered online." : noPrice ? "Can't be ordered until it has a price: link it to its Clover item under Price." : "Can be ordered online for pickup."}
                  on={w.pickup}
                  onChange={(v) => setW({ ...w, pickup: v })}
                />
              )}
              <Toggle
                label="On the limited menu"
                detail={w.limited ? (alcohol ? "On the printed Limited Menu." : "Stays on the pickup page when you switch to the limited menu, and is on the printed Limited Menu.") : "Not on the limited menu."}
                on={w.limited}
                onChange={(v) => setW({ ...w, limited: v })}
              />
            </div>
          </Group>

          {row?.stock && stock && (
            <Group title="In stock">
              <Choice label="In stock" options={STOCK} value={stock} onChange={setStock} />
              <Hint>
                {stock === "tonight" ? "Marked sold out on the pickup page for the rest of tonight; the menu page still shows it. Back by itself tomorrow morning."
                  : stock === "out" ? "Off the menu page and the pickup page until you set it back to available."
                  : "On the menu as usual."}
              </Hint>
            </Group>
          )}

          {row && (
            <div className="flex flex-wrap gap-2">
              {row.kind === "added" && <Btn kind="light" disabled={working} onClick={() => onOpen({ kind: "new", ref: row.key, as: "addon" })}>Make it an add-on instead</Btn>}
              <Btn
                kind="danger"
                disabled={working}
                onClick={async () => {
                  if (!(await ask({ title: `Delete ${row.name} from the menu?`, body: `It comes off the menu page, the pickup page and the printed menu${row.kind === "added" ? " (it stays in Clover)" : ""}. You can put it back from Deleted dishes, under the menu.`, yes: "Yes, delete it", danger: true }))) return;
                  if (!(await actHere(row.kind === "dish" ? { action: "delete", id: row.id } : { action: "delete", ref: row.key }))) onClose();
                }}
              >
                <IconTrash size={17} stroke={1.8} aria-hidden="true" /> Delete this dish
              </Btn>
            </div>
          )}
        </div>
      )}
    </Shell>
  );
}

/* ---------- an add-on ---------- */

export function AddOnEditor({ target, rows, data, byRef, status, act, working, inline, onClose, onOpen }: EditorProps) {
  const a = target.kind === "addon" ? data.addOns.find((x) => x.id === target.id) : undefined;
  const ref = target.kind === "new" ? target.ref : a?.ref ?? "";
  const clover = ref ? byRef.get(ref) : undefined;
  const [name, setName] = useState(a?.name ?? clover?.name.slice(0, 40) ?? "");
  const [dishes, setDishes] = useState<string[]>(a?.dishes ?? []);
  const [err, setErr] = useState("");
  const actHere: Act = async (action) => { setErr(""); const m = await act(action, true); if (m) setErr(m); return m; };
  const slot = a?.builtIn ? data.slots.find((s) => s.slot === a.slot) : undefined;
  const st = a ? addOnStatus(a, status, byRef) : cloverStatus(clover);
  const id = idOf(target);
  const missing = target.kind === "addon" && !a;
  const shown = `Add ${(name.trim() || "it").toLowerCase()}${st.kind === "ok" ? ` +${money(st.cp)}` : ""}`;

  async function save(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!name.trim()) return setErr("Give the add-on a name.");
    const problem = await actHere(target.kind === "new" ? { action: "addAddon", ref, name, dishes } : { action: "addon", id: a!.id, name, dishes });
    if (!problem) onClose();
  }

  return (
    <Shell
      id={id}
      title={target.kind === "new" ? `Put ${clover?.name ?? "it"} on the website` : a?.name ?? "Add-on"}
      sub={a ? (a.builtIn ? "Add-on" : "Add-on from Clover") : undefined}
      inline={inline}
      onClose={onClose}
      onSubmit={save}
      err={err}
      footer={<>
        <Btn type="submit" kind="dark" disabled={working || missing}>{target.kind === "new" ? "Make it an add-on" : "Save"}</Btn>
        <Btn kind="ghost" onClick={onClose}>Never mind</Btn>
      </>}
    >
      {missing ? (
        <p className="m-0 text-ink-soft">This add-on isn't on the website anymore.</p>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          {target.kind === "new" && <AsChoice target={target} onOpen={onOpen} />}
          <div>
            <Label htmlFor={id + "-name"}>Name on the menu</Label>
            <input id={id + "-name"} className={fieldClass} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
            <Hint>Shows as “{shown}” on the menu, and as an extra customers can tick when they order one of its dishes online.</Hint>
          </div>

          <Group title="Price">
            {slot ? (
              <>
                <SlotLine slot={slot} st={st} label="" />
                <SlotPicker slot={slot} clover={data.clover} byRef={byRef} act={actHere} busy={working} />
              </>
            ) : (
              <PriceLine st={st} orderable={false} />
            )}
            <Hint>The price comes from Clover. An add-on without one isn't offered.</Hint>
          </Group>

          <Group title="Offered with">
            <DishPicker id={id} rows={rows} sections={data.sections} value={dishes} onChange={setDishes} />
            <Hint>{dishes.length ? `Offered with ${dishes.length} dish${dishes.length === 1 ? "" : "es"}.` : "Not offered with any dish yet."} You can also switch it on and off in each dish's editor.</Hint>
          </Group>

          {a && !a.builtIn && (
            <div className="flex flex-wrap gap-2">
              <Btn kind="light" disabled={working} onClick={() => onOpen({ kind: "new", ref, as: "dish" })}>Make it a dish instead</Btn>
              <Btn kind="danger" disabled={working} onClick={async () => { if ((await ask({ title: `Take the ${a.name} add-on off the website?`, body: "It stays in Clover.", yes: "Yes, take it off", danger: true })) && !(await actHere({ action: "removeAddon", id: a.id }))) onClose(); }}>
                Take it off the website
              </Btn>
            </div>
          )}
        </div>
      )}
    </Shell>
  );
}

/* ---------- a side to trade up to ---------- */

export function UpgradeEditor({ target, data, byRef, status, act, working, inline, onClose }: EditorProps) {
  const u = target.kind === "upgrade" ? (data.upgrades ?? []).find((x) => x.id === target.id) : undefined;
  const [on, setOn] = useState(!u?.off);
  const [err, setErr] = useState("");
  const actHere: Act = async (action) => { setErr(""); const m = await act(action, true); if (m) setErr(m); return m; };
  const slot = u ? data.slots.find((s) => s.slot === u.slot) : undefined;
  const st: Status = (slot && status.get(slot.slot)) || { kind: "none" };
  const id = idOf(target);
  const instead = (u?.instead || "House salad").toLowerCase();
  const price = st.kind === "ok" ? ` for ${money(st.cp)} more` : "";

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!u || on === !u.off) return onClose();
    if (!(await actHere({ action: "upgrade", id: u.id, on }))) onClose();
  }

  return (
    <Shell
      id={id}
      title={u ? `${u.name} upgrade` : "Upgrade"}
      sub={`In place of the ${instead}`}
      inline={inline}
      onClose={onClose}
      onSubmit={save}
      err={err}
      footer={<>
        <Btn type="submit" kind="dark" disabled={working || !u}>Save</Btn>
        <Btn kind="ghost" onClick={onClose}>Never mind</Btn>
      </>}
    >
      {!u ? (
        <p className="m-0 text-ink-soft">This upgrade isn't on the website anymore.</p>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <Group title="Price">
            {slot && (
              <>
                <SlotLine slot={slot} st={st} label="" />
                <SlotPicker slot={slot} clover={data.clover} byRef={byRef} act={actHere} busy={working} />
              </>
            )}
            <Hint>The price comes from Clover. Until it has one, customers aren't offered the upgrade.</Hint>
          </Group>

          <Group title="Online orders">
            <Toggle
              label={`Offer the ${u.name} upgrade`}
              detail={on
                ? `Entrées, pasta and tonight's specials can come with a ${u.name}${price} in place of the ${instead}. It comes with its own dressing, so customers aren't asked for one.`
                : "Not offered for now. It stays here for next time."}
              on={on}
              onChange={setOn}
            />
            {on && st.kind === "ok" && <Hint>The menu says “Upgrade to a {u.name} +{money(st.cp)}” under Entrées and Pasta.</Hint>}
          </Group>
        </div>
      )}
    </Shell>
  );
}

/* ---------- the lists to pick from: the salad dressings, and the order pad's ---------- */

type NameRow = { key: number; name: string; off: boolean };

/** A list the owners write: each name, offered or not, and moved, taken off or added. kept(): what to save, or what's wrong with it */
function useNames(start: Offered[], max: number) {
  const next = useRef(start.length);
  const [list, setList] = useState<NameRow[]>(() => start.map((x, i) => ({ key: i, name: x.name, off: !!x.off })));
  const [adding, setAdding] = useState("");
  const [err, setErr] = useState("");
  const add = () => {
    const name = adding.trim();
    if (!name) return;
    if (list.some((x) => x.name.trim().toLowerCase() === name.toLowerCase())) return setErr(`${name} is on the list already.`);
    if (list.length >= max) return setErr(`${max} is the most this list can have. Take one off first.`);
    setErr("");
    setList((l) => [...l, { key: next.current++, name, off: false }]);
    setAdding("");
  };
  /** The list as it's saved, with a name still in the "new" box on it too; null when a name is on it twice */
  const kept = (): Offered[] | null => {
    const all = [...list.map((x) => ({ name: x.name.trim(), off: x.off })), { name: adding.trim(), off: false }].filter((x) => x.name), seen = new Set<string>();
    for (const x of all) {
      if (seen.has(x.name.toLowerCase())) { setErr(`${x.name} is on the list twice.`); return null; }
      seen.add(x.name.toLowerCase());
    }
    setErr("");
    return all;
  };
  return { list, setList, adding, setAdding, err, setErr, add, kept, names: list.filter((x) => !x.off && x.name.trim()).map((x) => x.name.trim()) };
}

/** one: what one of them is called ("dressing"); offer: each can be turned off for now, and stay on the list */
function NameList({ n, one, example, longest, none, offer = true }: { n: ReturnType<typeof useNames>; one: string; example: string; longest: number; none: string; offer?: boolean }) {
  const { list, setList, adding, setAdding, add } = n, One = one[0].toUpperCase() + one.slice(1);
  const change = (key: number, v: Partial<NameRow>) => setList((l) => l.map((x) => (x.key === key ? { ...x, ...v } : x)));
  const up = (i: number) => setList((l) => (i < 1 ? l : [...l.slice(0, i - 1), l[i], l[i - 1], ...l.slice(i + 1)]));
  return (
    <>
      {list.length ? (
        <ul className="m-0 grid grid-cols-[minmax(0,1fr)] list-none gap-2 p-0">
          {list.map((x, i) => (
            <li key={x.key} className="flex flex-wrap items-center justify-end gap-1.5">
              {/* On a phone the name has a line of its own, so all of it shows */}
              <input
                className={cn(fieldClass, "min-w-0 flex-[1_1_11rem]", x.off && "text-ink-soft line-through decoration-ink/30")}
                aria-label={`${One} ${i + 1}`}
                maxLength={longest}
                value={x.name}
                onChange={(e) => change(x.key, { name: e.target.value })}
              />
              <span className="flex shrink-0 items-center gap-1.5">
                {offer && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!x.off}
                    aria-label={`Offer ${x.name.trim() || `${one} ${i + 1}`}`}
                    onClick={() => change(x.key, { off: !x.off })}
                    className={cn("min-h-11 w-[5.25rem] shrink-0 cursor-pointer rounded-full border text-[0.8rem] font-semibold", x.off ? "border-ink/20 bg-white text-ink-soft" : "border-gold-ink bg-gold/20 text-ink")}
                  >
                    {x.off ? "Not offered" : "Offered"}
                  </button>
                )}
                <button type="button" onClick={() => up(i)} disabled={i === 0} aria-label={`Move ${x.name.trim() || `${one} ${i + 1}`} up`} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-ink-soft hover:bg-paper disabled:cursor-default disabled:opacity-30">
                  <IconArrowUp size={18} stroke={1.8} aria-hidden="true" />
                </button>
                <button type="button" onClick={() => setList((l) => l.filter((y) => y.key !== x.key))} aria-label={`Take ${x.name.trim() || `${one} ${i + 1}`} off the list`} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-ink-soft hover:bg-paper hover:text-tomato">
                  <IconTrash size={18} stroke={1.7} aria-hidden="true" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-[0.92rem] text-ink-soft">{none}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <input
          className={cn(fieldClass, "min-w-0 flex-[1_1_11rem]")}
          aria-label={`New ${one}`}
          placeholder={`New ${one}, e.g. ${example}`}
          maxLength={longest}
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
        />
        <Btn kind="light" className="shrink-0" disabled={!adding.trim()} onClick={add}><IconPlus size={18} stroke={1.8} aria-hidden="true" /> Add</Btn>
      </div>
    </>
  );
}

export function DressingEditor({ target, rows, data, act, working, inline, onClose }: EditorProps) {
  const d = data.dressings;
  const side = (d.side || "House salad").toLowerCase();
  const n = useNames(d.list, 20);
  const [dishes, setDishes] = useState<string[]>(d.dishes);
  const id = idOf(target);
  const orList = (xs: string[]) => (xs.length > 1 ? xs.slice(0, -1).join(", ") + " or " + xs[xs.length - 1] : xs[0] || "");

  async function save(e: FormEvent) {
    e.preventDefault();
    const list = n.kept();
    if (!list) return;
    const m = await act({ action: "dressings", list, dishes }, true);
    if (m) n.setErr(m); else onClose();
  }

  return (
    <Shell
      id={id}
      title="Salad dressings"
      sub="Free, so not in Clover"
      inline={inline}
      onClose={onClose}
      onSubmit={save}
      err={n.err}
      footer={<>
        <Btn type="submit" kind="dark" disabled={working}>Save</Btn>
        <Btn kind="ghost" onClick={onClose}>Never mind</Btn>
      </>}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
        <Group title="Dressings">
          <NameList n={n} one="dressing" example="Honey mustard" longest={30} none="No dressings yet, so nobody's asked for one." />
          <Hint>
            Customers and your servers see them in this order. Out of one tonight? Tap Offered to turn it off; it stays on the list for next time.
            {n.names.length ? ` The menu says “Dressings: ${orList(n.names)}.”` : ""}
          </Hint>
        </Group>

        <Group title="Choice of dressing with">
          <DishPicker id={id} rows={rows} sections={data.sections} value={dishes} onChange={setDishes} />
          <Hint>The {side} that comes with entrées, pasta and tonight's specials always comes with a choice of dressing. You can also switch it on and off in each salad's editor.</Hint>
        </Group>
      </div>
    </Shell>
  );
}

/** One of the order pad's lists (lib/pad.js): the quick notes, or what a drink or a dish comes in */
export function PadListEditor({ target, data, act, working, inline, onClose }: EditorProps) {
  const which = (target as { id: string }).id, notes = which === "notes", c = CHOICES.find((x) => x.id === which);
  const n = useNames(notes ? data.pad.notes : data.pad.choices[which] ?? [], MAX_LIST);
  const drink = ["beer", "soda", "wine"].includes(which);

  async function save(e: FormEvent) {
    e.preventDefault();
    const items = n.kept();
    if (!items) return;
    const m = await act({ action: "pad", list: which, items }, true);
    if (m) n.setErr(m); else onClose();
  }

  return (
    <Shell
      id={idOf(target)}
      title={notes ? "Quick notes" : c?.title ?? ""}
      sub="On the servers' order pad"
      inline={inline}
      onClose={onClose}
      onSubmit={save}
      err={n.err}
      footer={<>
        <Btn type="submit" kind="dark" disabled={working}>Save</Btn>
        <Btn kind="ghost" onClick={onClose}>Never mind</Btn>
      </>}
    >
      <NameList n={n} offer={!notes} one={notes ? "note" : { beer: "beer", soda: "soda", wine: "wine" }[which] ?? "choice"}
        example={notes ? "No cheese" : { beer: "Moretti", soda: "Lemonade", wine: "Pinot Grigio" }[which] ?? "Mushroom"} longest={notes ? MAX_QUICK_NOTE : MAX_CHOICE}
        none={notes ? "No quick notes. Servers can still type one." : "Nothing on the list, so servers aren't asked."} />
      <Hint>
        {notes ? "Servers tap these on any dish, in this order. They can always type their own."
          : "Servers pick one, and it goes on the check. Out of one tonight? Tap Offered to turn it off; it stays on the list for next time."}
        {drink && " This is only for your servers: the website's menu has its own words, under Dishes."}
      </Hint>
    </Shell>
  );
}

/* ---------- gluten-free ---------- */

/** The gluten-free upcharge: its price from Clover, and the dishes that can be made gluten-free */
export function GlutenFreeEditor({ target, rows, data, byRef, status, act, working, inline, onClose }: EditorProps) {
  const [dishes, setDishes] = useState<string[]>(() => rows.filter((r) => r.gf).map((r) => r.id));
  const [err, setErr] = useState("");
  const actHere: Act = async (action) => { setErr(""); const m = await act(action, true); if (m) setErr(m); return m; };
  const gf = data.glutenFree;
  const slot = gf ? data.slots.find((s) => s.slot === gf.slot) : undefined;
  const st: Status = (slot && status.get(slot.slot)) || { kind: "none" };
  const id = idOf(target);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!(await actHere({ action: "glutenFree", ids: dishes }))) onClose();
  }
  return (
    <Shell
      id={id}
      title="Gluten-free"
      sub={`${dishes.length} dish${dishes.length === 1 ? "" : "es"} can be made gluten-free`}
      inline={inline}
      onClose={onClose}
      onSubmit={save}
      err={err}
      footer={<>
        <Btn type="submit" kind="dark" disabled={working || !gf}>Save</Btn>
        <Btn kind="ghost" onClick={onClose}>Never mind</Btn>
      </>}
    >
      {!slot ? (
        <p className="m-0 text-ink-soft">The gluten-free option isn't on the website.</p>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <Group title="Upcharge">
            <SlotLine slot={slot} st={st} label="" />
            <SlotPicker slot={slot} clover={data.clover} byRef={byRef} act={actHere} busy={working} />
            <Hint>The price comes from your Gluten Free item in Clover (make one at $4 if it isn't there). Until it has a price, the dishes are marked GF on the menu, but customers can't order them gluten-free online.</Hint>
          </Group>
          <Group title="Dishes that can be made gluten-free">
            <DishPicker id={id} rows={rows} sections={data.sections} value={dishes} onChange={setDishes} />
            <Hint>Each one is marked GF on the menu, and customers can choose “Make it gluten-free” when they order it online. The kitchen ticket says GLUTEN-FREE under the dish.</Hint>
          </Group>
        </div>
      )}
    </Shell>
  );
}

/** Which dishes an add-on goes with (or which come with a choice of dressing): a section at a time, each with All and None */
function DishPicker({ id, rows, sections, value, onChange }: { id: string; rows: Row[]; sections: MenuScreen["sections"]; value: string[]; onChange: (ids: string[]) => void }) {
  const on = new Set(value);
  // The sections with a dish chosen start open; the rest open with a tap
  const [opened] = useState(() => new Set(rows.filter((r) => on.has(r.id)).map((r) => r.section)));
  const set = (ids: string[], v: boolean) => {
    const next = new Set(on);
    for (const x of ids) if (v) next.add(x); else next.delete(x);
    onChange([...next]);
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      {sections.map((s) => {
        const list = rows.filter((r) => r.section === s.id && !r.alcohol);
        if (!list.length) return null;
        const ids = list.map((r) => r.id);
        const n = ids.filter((x) => on.has(x)).length;
        return (
          <details key={s.id} open={opened.has(s.id)} className="group rounded-lg border border-ink/15">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 text-[0.95rem] [&::-webkit-details-marker]:hidden">
              <span className="font-semibold text-ink">{s.title}</span>
              <span className="flex items-center gap-2 text-[0.9rem] text-ink-soft tabular-nums">
                {n} of {list.length}
                <IconChevronDown size={16} stroke={2} aria-hidden="true" className="transition-transform group-open:rotate-180" />
              </span>
            </summary>
            <div className="border-t border-ink/10 px-3 pb-1.5">
              <div className="flex gap-2 py-2">
                <Btn kind="light" className="min-h-9 px-3.5 text-[0.84rem]" disabled={n === list.length} onClick={() => set(ids, true)} aria-label={`All of ${s.title}`}>All</Btn>
                <Btn kind="ghost" className="min-h-9 px-3 text-[0.84rem]" disabled={!n} onClick={() => set(ids, false)} aria-label={`None of ${s.title}`}>None</Btn>
              </div>
              <ul className="m-0 list-none p-0">
                {list.map((r) => (
                  <li key={r.key}>
                    <label htmlFor={`${id}-d-${r.id}`} className="flex min-h-11 cursor-pointer items-center gap-3 text-[0.95rem] text-ink">
                      <input id={`${id}-d-${r.id}`} type="checkbox" checked={on.has(r.id)} onChange={(e) => set([r.id], e.target.checked)} className="size-5 shrink-0 cursor-pointer accent-ink" />
                      <span className="min-w-0">{r.name}{isHidden(r) && <span className="text-ink-soft"> · hidden</span>}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          </details>
        );
      })}
    </div>
  );
}
