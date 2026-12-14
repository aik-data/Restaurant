/*
 * What delivery (DoorDash or Uber) cost over some orders, in a sentence (the History and Sales tabs):
 * what customers paid for it, what the delivery companies charged, and what the restaurant paid itself
 * (free-delivery codes, and a price that went up before it was booked).
 */
import { IconTruckDelivery } from "@tabler/icons-react";
import { cash } from "@/lib/format";
import type { DeliveryTally } from "./api";

export default function DeliveryCosts({ t }: { t?: DeliveryTally }) {
  if (!t?.orders) return null;
  const covered = t.covered > 0.004 ? `the restaurant paid ${cash(t.covered)} of it` : t.covered < -0.004 ? `${cash(-t.covered)} more than delivery cost (rounded up)` : "it paid for itself";
  return (
    <p className="m-0 flex gap-2 rounded-xl bg-[#EAF2FB] px-4 py-3 text-[0.92rem] leading-snug text-ink">
      <IconTruckDelivery size={19} stroke={1.75} className="mt-0.5 shrink-0 text-[#1F5FA8]" aria-hidden="true" />
      <span>
        <strong className="font-semibold">Delivery: {t.orders} order{t.orders === 1 ? "" : "s"}</strong>
        {t.free ? ` (${t.free} free with a code)` : ""}. Customers paid {cash(t.charged)} for delivery and it cost {cash(t.cost)}: {covered}.
      </span>
    </p>
  );
}
