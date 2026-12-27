/* Settings, Dining room (owners): the table map on or off, how it reads Clover's checks, what prints, and where the tables stand */
import { useState } from "react";
import { IconDeviceMobileDollar, IconListDetails, IconMap2 } from "@tabler/icons-react";
import { timeLabel, tehachapiNow } from "@/lib/pickup.js";
import type { FloorTable } from "../api";
import { ask } from "../confirm";
import { Btn, Card, Choice, Toggle } from "../ui";
import Arrange from "./Arrange";
import { useFloor } from "./useFloor";

const MAKES = [["salads", "Full salads"], ["soup", "Soup"], ["desserts", "Desserts"]] as const;
const FREES = [5, 10, 15, 20, 30];
const asks = "m-0 mb-2 text-[1.05rem] font-medium";

export default function FloorSettings({ token, onSignedOut, onChanged, say, onLists }: { token: string; onSignedOut: (why: string) => void; onChanged: () => void; say: (kind: "ok" | "err", text: string) => void; /** opens the order pad's lists, in the Menu tab */ onLists: () => void }) {
  const { s, error, busy, act } = useFloor(token, onSignedOut, say);
  const [arranging, setArranging] = useState(false);
  if (!s) return <Card title="Dining room"><p className="m-0 text-ink-soft">{error || "One moment…"}</p></Card>;
  const set = async (body: Record<string, unknown>, done: string) => { if (await act({ action: "settings", ...body })) { say("ok", done); onChanged(); } };
  const f = s.settings, seats = s.floor.reduce((n, t) => n + t.seats, 0), flex = f.flex && s.devices?.find((d) => d.id === f.flex);
  const turn = async (on: boolean) => {
    const yes = await ask(on
      ? { title: "Turn on the dining room?", body: "The servers and the kitchen get a map of your tables, and can print what's saved on the Flex from it.", yes: "Turn it on" }
      : { title: "Turn off the dining room?", body: "The map goes away on every device, and nobody can print to the kitchen from it.", yes: "Turn it off" });
    if (yes) set({ on }, on ? "The dining room is on" : "The dining room is off");
  };
  return <>
    <Card title="Dining room" hint="A map of your tables for the servers: tap one to take its order here, or to print the one saved on the Flex.">
      <Toggle label="Show the dining room" detail={f.ready ? (f.on ? "On, at the top of Orders" : "Off") : "Clover isn't connected yet, so the tables can't be read."} on={f.on} disabled={busy || !f.ready} onChange={turn} />
      {f.practice && <p className="m-0 mt-2 rounded-xl bg-gold/20 px-3.5 py-2.5 text-[1rem] leading-snug">This is the practice site: the orders are pretend and nothing prints.</p>}
    </Card>
    <Card title="Where the tables are" hint={`${s.floor.length} tables, ${seats} seats${s.usual ? ", as you drew them" : ""}. Move them, change a number, or set how many each one seats.`}>
      <Btn onClick={() => setArranging(true)}><IconMap2 size={22} aria-hidden="true" /> Arrange the tables</Btn>
    </Card>
    <Card title="Tickets and tables">
      <div className="grid gap-5">
        <div><p className={asks}>A table that paid is free again after</p><Choice label="A table that paid is free again after" options={FREES.map((n) => ({ value: n, label: `${n} min` }))} value={f.free} disabled={busy} onChange={(free) => set({ free }, `Free again after ${free} minutes`)} /><p className="m-0 mt-2 text-[1rem] leading-snug text-ink-soft">Or right away: tap the table, then “Table is free”.</p></div>
        <div><p className={asks}>What prints for the kitchen</p><Choice label="What prints for the kitchen" options={[{ value: "picked" as const, label: "Only what's picked" }, { value: "whole" as const, label: "The whole check" }]} value={f.way} disabled={busy} onChange={(way) => set({ way }, "Saved")} /></div>
        <div className="divide-y divide-ink/10">
          <Toggle label="A check named “4” is table 4" detail="Off: it has to say “Table 4” or “T4”." on={f.bare} disabled={busy} onChange={(bare) => set({ bare }, "Saved")} />
        </div>
      </div>
    </Card>
    <Card title="What prints in the kitchen?" hint="For orders taken on the tablet. Everything goes on the check. Drinks, side salads and garlic bread never print.">
      <div className="grid gap-5">
        {MAKES.map(([k, label]) => <div key={k}><p className={asks}>{label}</p><Choice label={label} options={[{ value: "kitchen" as const, label: "Prints" }, { value: "server" as const, label: "Doesn't print" }]} value={f.makes[k]} disabled={busy} onChange={(who) => set({ makes: { [k]: who } }, "Saved")} /></div>)}
      </div>
    </Card>
    <Card title="What servers pick from" hint="The quick notes, the salad dressings, and which beers, sodas and house wines you have. They're under Menu, Order pad.">
      <Btn onClick={onLists}><IconListDetails size={22} aria-hidden="true" /> Change the lists</Btn>
    </Card>
    <Card title="Which one is your Flex?" hint="Orders rung up on the register already print by themselves. Once the app knows your Flex, only its orders ask to be printed.">
      {f.flex && <p className="m-0 mb-3 flex items-center gap-2 text-[1.05rem] font-semibold"><IconDeviceMobileDollar size={23} className="text-gold-ink" aria-hidden="true" /> Your Flex is set{flex ? `: its last order was at ${timeLabel(tehachapiNow(new Date(flex.at)).minutes)}` : ""}.</p>}
      {s.devices?.length ? (
        <ul className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-2.5 p-0">
          {s.devices.filter((d) => d.id !== f.flex).map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink/12 px-4 py-3">
              <span className="min-w-0 text-[1.02rem] leading-snug">{d.checks} {d.checks === 1 ? "order" : "orders"} tonight. Last one {timeLabel(tehachapiNow(new Date(d.at)).minutes)}{d.title ? `, “${d.title}”` : ""}{d.dish ? `, ${d.dish}` : ""}</span>
              <Btn kind="light" disabled={busy} onClick={() => set({ flex: d.id }, "That's your Flex")}>That's the Flex</Btn>
            </li>
          ))}
        </ul>
      ) : <p className="m-0 text-[1.02rem] text-ink-soft">{f.on ? "Save an order on the Flex and it shows up here." : "Turn on the dining room, save an order on the Flex, and it shows up here."}</p>}
      {f.flex && <Btn kind="ghost" className="mt-3" disabled={busy} onClick={() => set({ flex: "" }, "Every order asks to be printed again")}>Forget it</Btn>}
    </Card>
    {arranging && <Arrange floor={s.floor as FloorTable[]} usual={s.usual} busy={busy} onClose={() => setArranging(false)} save={async (body) => { const ok = await act({ action: "layout", ...body }); if (ok) say("ok", "The tables are saved"); return !!ok; }} />}
  </>;
}
