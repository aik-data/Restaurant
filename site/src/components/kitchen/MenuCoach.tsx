/*
 * Menu, What's selling: the last four weeks of the menu next to the four before
 * (lib/insights.js menuCoach): the favorites, what's catching on, what's slipping and
 * what hardly anyone orders, each group with something to try.
 */
import { useEffect, useState, type ReactNode } from "react";
import { IconMoon, IconTrendingDown, IconTrendingUp, IconTrophy } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { addDays } from "@/lib/pickup.js";
import { dollars, menuCoach } from "@/lib/insights.js";
import { fetchSales, SignedOut, type Sales } from "./api";
import { SampleNote } from "./insight-ui";
import { Card } from "./ui";

type Dish = { name: string; qty: number; before: number; amount: number; change: number | null };
type Coach = { sold: number; stars: Dish[]; rising: Dish[]; falling: Dish[]; quiet: Dish[] };

export default function MenuCoach({ token, today, onSignedOut }: { token: string; today: string; onSignedOut: (why: string) => void }) {
  const [sales, setSales] = useState<Sales | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true, timer = 0;
    const load = (round = 0) => fetchSales(token, addDays(today, -28), addDays(today, -1)).then((s) => {
      if (!alive) return;
      setSales(s);
      if (s.pending > 0 && !s.error && round < 40) timer = window.setTimeout(() => load(round + 1), 300);
    }).catch((e) => { if (!alive) return; if (e instanceof SignedOut) onSignedOut(e.message); else setFailed(true); });
    load();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [token, today, onSignedOut]);
  if (!sales) return <Card title="What's selling"><p className="m-0 text-ink-soft">{failed ? "Couldn't load what sold just now. Try Refresh in a minute." : "Counting every dish…"}</p></Card>;
  const c = menuCoach(sales) as Coach;
  if (!c.sold) return <Card title="What's selling"><p className="m-0 text-ink-soft">Nothing sold in the last four weeks yet. Once dishes sell, this says what's working and what isn't.</p></Card>;
  const max = c.stars[0].qty;
  const change = (d: Dish) => (d.change == null ? "" : `${d.change > 0 ? "+" : "−"}${Math.round(Math.abs(d.change) * 100)}%`);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1">
        <p className="m-0 text-[1rem] text-ink-soft">The last four weeks next to the four before: {c.sold.toLocaleString("en-US")} dishes.</p>
        {sales.sample && <SampleNote />}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
        <Group title="The favorites" hint="Keep these easy to find on the menu, and never run out." Icon={<IconTrophy size={24} stroke={1.7} />} tone="bg-gold/30 text-gold-ink" empty="">
          <ol className="m-0 grid list-none gap-3.5 p-0">
            {c.stars.map((d) => (
              <li key={d.name}>
                <p className="m-0 flex justify-between gap-3 text-[1.05rem]"><span className="font-semibold text-ink">{d.name}</span><span className="shrink-0 text-ink-soft tabular-nums"><strong className="font-semibold text-ink">{d.qty}</strong> · {dollars(d.amount)}</span></p>
                <span aria-hidden="true" className="mt-1.5 block h-2.5 rounded-r-[4px] bg-paper-2"><span className="k-grow block h-full rounded-r-[4px] bg-ink" style={{ width: `${(d.qty / max) * 100}%` }} /></span>
              </li>
            ))}
          </ol>
        </Group>
        <Group title="Catching on" hint="Put one in a promo email, or have servers suggest it." Icon={<IconTrendingUp size={24} stroke={1.8} />} tone="bg-veg/15 text-veg" empty="Nothing has jumped lately. The menu is steady.">
          {c.rising.length > 0 && <Rows list={c.rising} side={(d) => <strong className="text-veg">{change(d)}</strong>} />}
        </Group>
        <Group title="Slipping" hint="Taste it, check the price, or run it as a special." Icon={<IconTrendingDown size={24} stroke={1.8} />} tone="bg-tomato/12 text-tomato-ink" empty="Nothing is slipping. Nice.">
          {c.falling.length > 0 && <Rows list={c.falling} side={(d) => <strong className="text-tomato-ink">{change(d)}</strong>} />}
        </Group>
        <Group title="Hardly ordered" hint="A better description might help. Or make the menu shorter." Icon={<IconMoon size={24} stroke={1.7} />} tone="bg-paper-2 text-ink-soft" empty="Every dish sells. Nothing to trim.">
          {c.quiet.length > 0 && <Rows list={c.quiet} side={(d) => <span className="text-ink-soft">{d.qty ? `${d.qty} sold` : "None"}</span>} />}
        </Group>
      </div>
    </div>
  );
}

function Group({ title, hint, Icon, tone, empty, children }: { title: string; hint: string; Icon: ReactNode; tone: string; empty: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-ink/10 bg-white p-5 shadow-[var(--k-shadow)] md:p-6">
      <div className="mb-4 flex items-center gap-3.5"><span aria-hidden="true" className={cn("grid size-12 shrink-0 place-items-center rounded-xl", tone)}>{Icon}</span>
        <div><h2 className="m-0 font-sans text-[1.2rem] leading-tight font-semibold text-ink">{title}</h2>{children && <p className="m-0 mt-0.5 text-[0.96rem] leading-snug text-ink-soft">{hint}</p>}</div></div>
      {children || <p className="m-0 text-ink-soft">{empty}</p>}
    </section>
  );
}

function Rows({ list, side }: { list: Dish[]; side: (d: Dish) => ReactNode }) {
  return (
    <ul className="m-0 -my-1 list-none divide-y divide-ink/10 p-0">
      {list.map((d) => (
        <li key={d.name} className="py-3">
          <p className="m-0 flex justify-between gap-3 text-[1.05rem]"><span className="font-semibold text-ink">{d.name}</span><span className="shrink-0 tabular-nums">{side(d)}</span></p>
          <p className="m-0 mt-0.5 text-[0.96rem] leading-snug text-ink-soft">{d.change != null ? `${d.before} before, ${d.qty} now` : d.before ? `${d.before} in the four weeks before` : "None in the four weeks before either"}</p>
        </li>
      ))}
    </ul>
  );
}
