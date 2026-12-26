/*
 * The print setups the owners keep (kitchen app, Menu > Print): how a menu, cards or a sign are printed,
 * under a name, so every device has them. Only choices are kept, never a menu's words or prices: those
 * are filled in when it's printed. The site cleans a setup as it's printed too, so one saved by an older
 * version still works (site/src/lib/print-paper.js, which this uses).
 */
import { cleanSetup, KINDS } from "../../site/src/lib/print-paper.js";

export const MAX_PRINTS = 20;

/** As saved, the newest first */
export const savedPrints = (settings) => (Array.isArray(settings.prints) ? settings.prints : []).filter((p) => p && p.id && p.name && KINDS.includes(p.setup?.kind));

/** The list with this one on top, in place of one with the same name; null: not a setup */
export function keepPrint(list, name, setup) {
  if (!setup || typeof setup !== "object" || !KINDS.includes(setup.kind)) return null;
  const same = (p) => p.name.toLowerCase() === name.toLowerCase();
  return [{ id: list.find(same)?.id || crypto.randomUUID().slice(0, 8), name, setup: cleanSetup(setup.kind, setup) }, ...list.filter((p) => !same(p))];
}
