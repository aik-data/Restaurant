/*
 * Where a delivery address is. The website has its own list of the addresses around Tehachapi
 * (site/src/lib/addresses.js, with where each one is in address-places.js): the pickup page
 * suggests them while a customer types, and distances are measured from them here. Only an
 * address that isn't on it (another town) is asked of Photon (photon.komoot.io), a free address
 * search built on OpenStreetMap that needs no key. PHOTON_BASE is only set by the tests.
 */
import { findAddress, isAroundHere } from "../../site/src/lib/addresses.js";
import { TEXT } from "./address-places.js";

const photon = (env) => env.PHOTON_BASE || "https://photon.komoot.io";
// Downtown Tehachapi: places near the restaurant come first
const NEAR = { lat: 35.1322, lon: -118.449 };

/** Where an address is, by the website's own list, or null: { ok, lat, lon, exact } */
export function placeOf(text) {
  const at = findAddress(text);
  if (!at) return null;
  places ??= JSON.parse(TEXT);
  const p = places[at.street], i = (at.house < 0 ? at.nearest : at.house) * 2;
  return { ok: true, lat: 35 + p[i] / 1e4, lon: -118 + p[i + 1] / 1e4, exact: at.house >= 0 };
}
let places = null;

/**
 * Where an address is (delivery fees by distance, delivery-settings.js): { ok, lat, lon, exact }
 * (exact: the house is known, not just its street), { ok: false } when there's no such place,
 * { ok: false, down: true } when Photon doesn't answer.
 */
export async function geocode(env, text) {
  const known = placeOf(text);
  if (known) return known;
  // Nothing by that name in a town whose streets are all on the list: no use trying again in a moment
  const down = { ok: false, ...(isAroundHere(text) ? {} : { down: true }) };
  const q = String(text || "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (q.length < 6) return { ok: false };
  const url = new URL("/api/", photon(env));
  url.search = new URLSearchParams({ q, lat: String(NEAR.lat), lon: String(NEAR.lon), limit: "5", lang: "en" }).toString();
  try {
    const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "perfetto-kitchen-app" } });
    if (!res.ok) return down;
    const data = await res.json();
    const found = (data?.features || []).filter((f) => f?.properties?.countrycode === "US" && Array.isArray(f?.geometry?.coordinates));
    // The house if Photon knows it, otherwise the street (many rural houses aren't mapped)
    const best = found.find((f) => f.properties.housenumber) || found.find((f) => f.properties.street || f.properties.type === "street") || null;
    if (!best) return { ok: false };
    const [lon, lat] = best.geometry.coordinates.map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { ok: false };
    return { ok: true, lat, lon, exact: !!best.properties.housenumber };
  } catch (err) {
    console.error("Finding an address failed:", err?.message || err);
    return down;
  }
}
