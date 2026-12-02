/*
 * Everything the catering order form knows: the fields, the package and the
 * dishes picked for it, trays, extras, pickup or delivery. Works out the live
 * estimate with the same code the email Worker uses (lib/estimate.js), and
 * keeps a draft on the visitor's device so a refresh doesn't lose the order.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { D, type Choice } from "@/lib/data";
import { estimate } from "@/lib/estimate.js";
import { clearDraft, loadDraft, saveDraft } from "@/lib/draft";

export const DRAFT_KEY = "perfetto-catering-draft";

export const blankFields = { eventType: "", date: "", time: "", guests: "20", name: "", phone: "", email: "", notes: "", address: "", website: "" };
export type Fields = typeof blankFields;
export type Fulfillment = "pickup" | "delivery";
export type Line = { label: string; amount?: number; sub?: boolean };
export type Problem = { group: string; message: string };

type Draft = {
  f: Fields;
  packageId: string;
  picks: Record<string, string[]>;
  upgrades: Record<string, boolean>;
  boxes: Record<string, number>;
  trays: Record<string, number>;
  extras: Record<string, number>;
  fulfillment: Fulfillment;
  chafers: boolean;
};

const emptyDraft = (): Draft => ({
  f: blankFields,
  packageId: "",
  picks: {},
  upgrades: {},
  boxes: {},
  trays: {},
  extras: {},
  fulfillment: "pickup",
  chafers: false,
});

const hasContent = (d: Draft) => {
  const { website: _spam, guests, ...rest } = d.f;
  return (
    guests !== blankFields.guests ||
    Object.values(rest).some((v) => v.trim() !== "") ||
    d.packageId !== "" ||
    Object.values(d.trays).some((q) => q > 0) ||
    Object.values(d.extras).some((q) => q > 0) ||
    d.fulfillment !== "pickup" ||
    d.chafers
  );
};

export function useCateringOrder() {
  const [f, setF] = useState<Fields>(blankFields);
  const [packageId, setPackageId] = useState("");
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  const [upgrades, setUpgrades] = useState<Record<string, boolean>>({});
  const [boxes, setBoxes] = useState<Record<string, number>>({});
  const [trays, setTrays] = useState<Record<string, number>>({}); // "t-bolognese:half" -> 2
  const [extras, setExtras] = useState<Record<string, number>>({});
  const [fulfillment, setFulfillment] = useState<Fulfillment>("pickup");
  const [chafers, setChafers] = useState(false);
  const [restored, setRestored] = useState(false); // a saved draft was brought back
  const loaded = useRef(false);

  const pkg = D.packages.find((p) => p.id === packageId) ?? null;

  function apply(d: Draft) {
    setF({ ...blankFields, ...d.f, website: "" });
    setPackageId(D.packages.some((p) => p.id === d.packageId) ? d.packageId : "");
    setPicks(d.picks ?? {});
    setUpgrades(d.upgrades ?? {});
    setBoxes(d.boxes ?? {});
    setTrays(d.trays ?? {});
    setExtras(d.extras ?? {});
    setFulfillment(d.fulfillment === "delivery" ? "delivery" : "pickup");
    setChafers(!!d.chafers);
  }

  function choosePackage(id: string) {
    setPackageId(id);
    setPicks({});
    setUpgrades({});
    setBoxes({});
  }

  /** Clear the whole order (after sending, or "Start over") */
  function reset() {
    apply(emptyDraft());
    setRestored(false);
    clearDraft(DRAFT_KEY);
  }

  // On load: bring back a saved draft, then apply a package picked on the home page (?package=dinner)
  useEffect(() => {
    const saved = loadDraft<Draft>(DRAFT_KEY);
    if (saved && hasContent({ ...emptyDraft(), ...saved })) {
      apply({ ...emptyDraft(), ...saved });
      setRestored(true);
    }
    const wanted = new URLSearchParams(window.location.search).get("package");
    if (wanted && wanted !== saved?.packageId && D.packages.some((p) => p.id === wanted)) choosePackage(wanted);
    loaded.current = true;
  }, []);

  // Keep the draft up to date (a moment after the last change)
  const draft: Draft = useMemo(
    () => ({ f, packageId, picks, upgrades, boxes, trays, extras, fulfillment, chafers }),
    [f, packageId, picks, upgrades, boxes, trays, extras, fulfillment, chafers]
  );
  useEffect(() => {
    if (!loaded.current) return;
    const id = window.setTimeout(() => {
      if (hasContent(draft)) saveDraft(DRAFT_KEY, { ...draft, f: { ...draft.f, website: "" } });
      else clearDraft(DRAFT_KEY);
    }, 400);
    return () => window.clearTimeout(id);
  }, [draft]);

  // The order as the Worker expects it
  const order = useMemo(
    () => ({
      ...f,
      packageId,
      picks,
      upgrades,
      boxes,
      trays: Object.entries(trays)
        .filter(([, q]) => q > 0)
        .map(([k, q]) => ({ id: k.split(":")[0], size: k.split(":")[1], qty: String(q) })),
      extras: Object.entries(extras)
        .filter(([, q]) => q > 0)
        .map(([id, q]) => ({ id, qty: String(q) })),
      fulfillment,
      chafers,
    }),
    [f, packageId, picks, upgrades, boxes, trays, extras, fulfillment, chafers]
  );
  const r = useMemo(() => estimate(order, D), [order]) as {
    guests: number;
    total: number;
    perGuest: number;
    delivery: boolean;
    hasFood: boolean;
    lines: Line[];
    problems: Problem[];
  };

  return {
    f, setF, pkg, packageId, choosePackage,
    picks, setPicks, togglePick: (c: Choice, values: string[]) => setPicks((s) => ({ ...s, [c.id]: values.slice(0, c.pick) })),
    upgrades, setUpgrades, boxes, setBoxes, trays, setTrays, extras, setExtras,
    fulfillment, setFulfillment, chafers, setChafers,
    order, r,
    billed: pkg ? Math.max(r.guests, pkg.min) : 0,
    boxCount: Object.values(boxes).reduce((n, v) => n + (v > 0 ? v : 0), 0),
    restored, reset,
  };
}

export type CateringOrder = ReturnType<typeof useCateringOrder>;
