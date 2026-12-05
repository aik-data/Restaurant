import { useEffect, useState } from "react";
import { IconCalendarEvent, IconCheck, IconLoader2, IconX } from "@tabler/icons-react";
import { backendUrl } from "@/lib/endpoint";
import { D } from "@/lib/data";
import { asset } from "@/lib/utils";

/** The guest's reservation, as the Worker shows it (worker/src/reservations.js) */
type Res = {
  number: string; status: "booked" | "requested" | "seated" | "noshow" | "cancelled" | "declined";
  dateLabel: string; timeLabel: string; party: number; name: string; notes: string; canCancel: boolean;
};
type View = { kind: "loading" } | { kind: "error"; text: string } | { kind: "res"; res: Res; asking?: boolean; cancelling?: boolean; problem?: string };

const STATUS: Record<Res["status"], string> = {
  booked: "Confirmed", requested: "Request: waiting for us to confirm", seated: "Seated", noshow: "Missed", cancelled: "Cancelled", declined: "We couldn't fit this one",
};

/**
 * The link in a reservation email (/reservation?r=…&t=…): the reservation, and a button to
 * cancel it until its time. No preview password screen: guests must be able to open it.
 */
export default function ReservationLink() {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [key, setKey] = useState({ r: "", t: "" });

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const r = q.get("r") || "", t = q.get("t") || "";
    setKey({ r, t });
    if (!r || !t) { setView({ kind: "error", text: "This link is incomplete. Please use the link in your email." }); return; }
    const url = backendUrl(`reservations/manage?r=${encodeURIComponent(r)}&t=${encodeURIComponent(t)}`);
    if (!url) { setView({ kind: "error", text: "This copy of the site isn't connected to our reservations." }); return; }
    fetch(url, { cache: "no-store", headers: { Accept: "application/json" } })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        setView(res.ok ? { kind: "res", res: body as Res } : { kind: "error", text: body.error || "Something went wrong. Please try again." });
      })
      .catch(() => setView({ kind: "error", text: "We couldn't reach the restaurant just now. Please try again in a minute." }));
  }, []);

  async function cancel() {
    if (view.kind !== "res") return;
    setView({ ...view, cancelling: true, problem: "" });
    try {
      const res = await fetch(backendUrl("reservations/cancel"), {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(key),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) setView({ kind: "res", res: body as Res });
      else setView({ ...view, asking: false, cancelling: false, problem: body.error || "That didn't work. Please call us." });
    } catch {
      setView({ ...view, asking: false, cancelling: false, problem: "We couldn't reach the restaurant just now. Please call us." });
    }
  }

  if (view.kind === "loading") return <p role="status" className="flex items-center gap-2 text-ink-soft"><IconLoader2 className="animate-spin" size={18} /> Loading your reservation…</p>;
  if (view.kind === "error") {
    return (
      <div role="status">
        <h1 className="mb-3 text-[clamp(2rem,4vw,2.6rem)]">Your reservation</h1>
        <p>{view.text}</p>
        <p>Or call us at <a href={D.info.phoneHref}>{D.info.phone}</a>.</p>
      </div>
    );
  }
  const r = view.res;
  const gone = r.status === "cancelled" || r.status === "declined";
  return (
    <div>
      <p className="mb-2 flex items-center gap-2 text-[0.85rem] font-semibold tracking-[0.14em] text-gold-ink uppercase">
        {gone ? <IconX size={18} stroke={2.5} /> : r.status === "requested" ? <IconCalendarEvent size={18} stroke={2} /> : <IconCheck size={18} stroke={2.5} />}
        {STATUS[r.status]} · {r.number}
      </p>
      <h1 className="mb-5 text-[clamp(2rem,4vw,2.6rem)]">{gone ? (r.status === "cancelled" ? "This reservation is cancelled" : "Sorry, we couldn't fit this one") : `A table for ${r.party}, ${r.name.split(" ")[0]}`}</h1>
      <dl className="m-0 mb-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 border-y border-border py-4">
        <dt className="text-ink-soft">Day</dt><dd className="m-0">{r.dateLabel}</dd>
        <dt className="text-ink-soft">Time</dt><dd className="m-0">{r.timeLabel}</dd>
        <dt className="text-ink-soft">Party</dt><dd className="m-0">{r.party} {r.party === 1 ? "guest" : "guests"}</dd>
        {r.notes && (<><dt className="text-ink-soft">Notes</dt><dd className="m-0">{r.notes}</dd></>)}
        <dt className="text-ink-soft">Where</dt><dd className="m-0">{D.info.name}, {D.info.address}, Downtown Tehachapi</dd>
      </dl>
      {view.problem && <p role="alert" className="rounded-md border border-tomato/35 bg-[#FFF4F1] px-4 py-3 text-[0.95rem]">{view.problem}</p>}
      {r.canCancel && !view.asking && (
        <button type="button" onClick={() => setView({ ...view, asking: true, problem: "" })} className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-ink/25 bg-white px-5 text-ink hover:border-ink">
          {r.status === "requested" ? "Cancel my request" : "Cancel my reservation"}
        </button>
      )}
      {r.canCancel && view.asking && (
        <div className="rounded-md border border-ink/15 bg-white p-4">
          <p className="mt-0 mb-3">Cancel your table for {r.party} on {r.dateLabel} at {r.timeLabel}?</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={cancel} disabled={view.cancelling} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-tomato px-5 font-medium text-white disabled:opacity-60">
              {view.cancelling && <IconLoader2 className="animate-spin" size={18} />} Yes, cancel it
            </button>
            <button type="button" onClick={() => setView({ ...view, asking: false })} className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-ink/25 bg-white px-5 text-ink hover:border-ink">Keep it</button>
          </div>
        </div>
      )}
      <p className="mt-6">
        {gone ? <>Want another time? <a href={asset("reserve")}>Book a table</a> or call us at <a href={D.info.phoneHref}>{D.info.phone}</a>.</>
          : <>To change the time or party size, call us at <a href={D.info.phoneHref}>{D.info.phone}</a>.</>}
      </p>
    </div>
  );
}
