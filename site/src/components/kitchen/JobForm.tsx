/*
 * A catering job or private event the owners write down themselves (from a phone call), or a change to one:
 * a new date, more guests, the price they agreed on. Nobody is emailed. A change to one from the website
 * shows to the kitchen right away, in place of what the customer first sent (worker: request.add, request.edit).
 */
import { useState, type FormEvent } from "react";
import { timeLabel, toHHMM, toMinutes } from "@/lib/pickup.js";
import { cn } from "@/lib/utils";
import type { Request } from "./api";
import type { Run } from "./KitchenApp";
import { Btn, Choice, Dialog, fieldClass, Label } from "./ui";

const TIMES = Array.from({ length: (21 - 8) * 4 + 1 }, (_, i) => toHHMM(8 * 60 + i * 15));

export default function JobForm({ job, date = "", today, busy, run, onClose }: { job?: Request; date?: string; today: string; busy: boolean; run: Run; onClose: (saved?: boolean) => void }) {
  const [f, setF] = useState({
    kind: job?.kind ?? ("catering" as Request["kind"]), status: "confirmed" as "confirmed" | "new",
    date: job?.event_date ?? date, time: job?.details.time ?? "", guests: job ? String(job.guests) : "", total: job?.total != null ? String(job.total) : "",
    name: job?.name ?? "", phone: job?.phone ?? "", email: job?.email ?? "", title: job?.title ?? "", notes: job?.notes ?? "",
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((was) => ({ ...was, [k]: v }));
  const text = (k: "date" | "guests" | "total" | "name" | "phone" | "email" | "title") => ({ id: `job-${k}`, value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value), className: fieldClass });
  async function save(e: FormEvent) {
    e.preventDefault();
    const { kind, status, ...rest } = f;
    if (await run({ action: job ? "request.edit" : "request.add", ...(job ? { id: job.id } : { kind, status }), ...rest, guests: Number(f.guests) })) onClose(true);
  }
  return (
    <Dialog title={job ? `Change ${job.name}'s ${job.kind === "event" ? "event" : "catering"}` : "Add a catering job"} onClose={() => onClose()} wide>
      <form onSubmit={save} className="grid grid-cols-2 gap-x-4 gap-y-4">
        {!job && <div className="col-span-2"><Choice label="What it is" value={f.kind} onChange={(v) => set("kind", v)} options={[{ value: "catering", label: "Catering" }, { value: "event", label: "Private event" }]} /></div>}
        <div className="tight-sm:col-span-2"><Label htmlFor="job-date">Day</Label><input type="date" required min={job && job.event_date < today ? job.event_date : today} {...text("date")} /></div>
        <div className="tight-sm:col-span-2">
          <Label htmlFor="job-time" extra="optional">Time</Label>
          <select id="job-time" value={f.time} onChange={(e) => set("time", e.target.value)} className={cn(fieldClass, "cursor-pointer")}>
            <option value="">Not sure yet</option>
            {[...new Set([...TIMES, ...(f.time ? [f.time] : [])])].sort().map((t) => <option key={t} value={t}>{timeLabel(toMinutes(t))}</option>)}
          </select>
        </div>
        <div><Label htmlFor="job-guests">Guests</Label><input type="number" inputMode="numeric" min={1} max={2000} required {...text("guests")} /></div>
        <div>
          <Label htmlFor="job-total" extra="optional">Price</Label>
          <div className="relative"><span aria-hidden="true" className="absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-soft">$</span><input type="number" inputMode="decimal" min={0} step="0.01" {...text("total")} className={cn(fieldClass, "pl-7")} /></div>
        </div>
        <div className="tight-sm:col-span-2"><Label htmlFor="job-name">Name</Label><input required maxLength={100} autoComplete="off" {...text("name")} /></div>
        <div className="tight-sm:col-span-2"><Label htmlFor="job-phone" extra={f.email ? "optional" : undefined}>Phone</Label><input type="tel" required={!f.email} maxLength={40} autoComplete="off" {...text("phone")} /></div>
        <div className="tight-sm:col-span-2"><Label htmlFor="job-email" extra="optional">Email</Label><input type="email" maxLength={200} autoComplete="off" {...text("email")} /></div>
        <div className="tight-sm:col-span-2"><Label htmlFor="job-title" extra="optional">What it's for</Label><input maxLength={80} placeholder={f.kind === "event" ? "Rehearsal dinner" : "Office lunch"} {...text("title")} /></div>
        <div className="col-span-2">
          <Label htmlFor="job-notes" extra="optional">{f.kind === "event" ? "What they'd like" : "What to make, and anything else"}</Label>
          <textarea id="job-notes" rows={3} maxLength={2000} value={f.notes} onChange={(e) => set("notes", e.target.value)} className={cn(fieldClass, "h-auto py-3 leading-snug")} />
        </div>
        {!job && <div className="col-span-2"><p id="job-sure" className="m-0 mb-1.5 text-[0.94rem] font-semibold text-ink">Is it for sure?</p><Choice label="Is it for sure?" value={f.status} onChange={(v) => set("status", v)} options={[{ value: "confirmed", label: "Yes, confirmed" }, { value: "new", label: "Not yet" }]} /></div>}
        <div className="col-span-2 mt-1 flex flex-wrap gap-2.5">
          <Btn type="submit" kind="gold" disabled={busy} className="flex-1 room-sm:flex-none">{job ? "Save changes" : "Add it"}</Btn>
          <Btn kind="ghost" onClick={() => onClose()}>Never mind</Btn>
        </div>
      </form>
    </Dialog>
  );
}
