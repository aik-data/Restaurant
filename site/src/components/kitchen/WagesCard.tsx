/* Employees: what the pay period's wages come to next to the nights' sales, in cents on the dollar. */
import { dollars, wages } from "@/lib/insights.js";
import { Card } from "./ui";
import { SampleNote } from "./insight-ui";
import { useInsights } from "./useInsights";

export default function WagesCard({ token, from, to, onSignedOut }: { token: string; from: string; to: string; onSignedOut: (why?: string) => void }) {
  const { data } = useInsights(token, onSignedOut);
  const w = data ? (wages(data.days.filter((d) => d.date >= from && d.date <= to)) as { nights: number; sales: number; labor: number; minutes: number; share: number } | null) : null;
  if (!data || !w) return null;
  const cents = Math.round(w.share * 100);
  return (
    <Card title="Wages and sales" hint="For this pay period, before payroll taxes.">
      <p className="m-0 text-[1.05rem] leading-snug text-ink"><strong className="block text-[2.4rem] leading-none font-semibold tabular-nums">{cents}¢</strong> <span className="mt-1.5 block">of every dollar in sales went to wages.</span></p>
      <div aria-hidden="true" className="mt-4 h-5 rounded-r-[4px] bg-paper-2"><span className="k-grow block h-full rounded-r-[4px] bg-ink" style={{ width: `${Math.min(100, cents)}%` }} /></div>
      <dl className="m-0 mt-4 grid grid-cols-2 gap-3 text-[1rem]">
        <div><dt className="text-ink-soft">Wages</dt><dd className="m-0 font-semibold tabular-nums">{dollars(w.labor)}</dd></div>
        <div><dt className="text-ink-soft">Sales those nights</dt><dd className="m-0 font-semibold tabular-nums">{dollars(w.sales)}</dd></div>
      </dl>
      {data.sample && <SampleNote className="mt-4" />}
    </Card>
  );
}
