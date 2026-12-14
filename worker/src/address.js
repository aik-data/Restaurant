/*
 * Address suggestions while typing (a customer's delivery address on the pickup page, and
 * the owners' "Test a delivery"). From Photon (photon.komoot.io), a free
 * address search built on OpenStreetMap that needs no key and is meant for
 * search-as-you-type. Results lean toward Tehachapi and only US street addresses
 * are kept. Photon is shared and free, so it's for light use: if the restaurant
 * ever sends it a lot, a paid service (Google, Mapbox) slots in here.
 * PHOTON_BASE is only set by the tests.
 */
const photon = (env) => env.PHOTON_BASE || "https://photon.komoot.io";
// Downtown Tehachapi: suggestions near the restaurant come first
const NEAR = { lat: 35.1322, lon: -118.449 };
const STATES = { California: "CA", Nevada: "NV", Arizona: "AZ", Oregon: "OR" };

/** One Photon result as a mailing address: "100 Main St, Tehachapi, CA 93561", or "" if it isn't one */
export function addressLabel(p) {
  if (!p || p.countrycode !== "US") return "";
  const street = p.street ? [p.housenumber, p.street].filter(Boolean).join(" ") : p.type === "street" || p.type === "house" ? p.name || "" : "";
  const city = p.city || p.town || p.village || p.locality || p.district || p.county || "";
  if (!street || !city) return "";
  const state = STATES[p.state] || p.state || "";
  return `${street}, ${city}, ${[state, p.postcode].filter(Boolean).join(" ")}`.replace(/,\s*$/, "");
}

/**
 * Where an address is (delivery fees by distance, delivery-settings.js): { ok, lat, lon, exact }
 * (exact: Photon knows the house, not just the street), { ok: false } when Photon finds nothing
 * there, { ok: false, down: true } when it doesn't answer.
 */
export async function geocode(env, text) {
  const q = String(text || "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (q.length < 6) return { ok: false };
  const url = new URL("/api/", photon(env));
  url.search = new URLSearchParams({ q, lat: String(NEAR.lat), lon: String(NEAR.lon), limit: "5", lang: "en" }).toString();
  try {
    const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "perfetto-kitchen-app" } });
    if (!res.ok) return { ok: false, down: true };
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
    return { ok: false, down: true };
  }
}

// Suggestions come from around Tehachapi only (about 35 miles each way), not every Main St in the country
const AREA = [NEAR.lon - 0.6, NEAR.lat - 0.5, NEAR.lon + 0.6, NEAR.lat + 0.5].map((n) => n.toFixed(3)).join(",");

/**
 * Up to 5 addresses matching what's typed so far ([] when there's too little or Photon doesn't
 * answer). Many houses out here aren't mapped, only their street: then the house number typed
 * goes in front of the street ("20020 Sears Dr" -> "20020 Sears Drive, Tehachapi, CA 93561"),
 * and mapped houses whose number doesn't start with the one typed are left out.
 */
export async function addressSuggestions(env, text) {
  const q = String(text || "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (q.length < 4) return [];
  const typed = /^(\d+[a-z]?)\s+\S/i.exec(q)?.[1] || "";
  const url = new URL("/api/", photon(env));
  url.search = new URLSearchParams({ q, lat: String(NEAR.lat), lon: String(NEAR.lon), bbox: AREA, limit: "10", lang: "en" }).toString();
  try {
    const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "perfetto-kitchen-app" } });
    if (!res.ok) return [];
    const data = await res.json();
    const out = [];
    for (const f of data?.features || []) {
      const p = f?.properties || {};
      if (typed && p.housenumber && !String(p.housenumber).toLowerCase().startsWith(typed.toLowerCase())) continue;
      const street = !p.housenumber && (p.street || p.type === "street");
      const label = addressLabel(typed && street ? { ...p, housenumber: typed, street: p.street || p.name } : p);
      if (label && !out.includes(label)) out.push(label);
      if (out.length === 5) break;
    }
    return out;
  } catch (err) {
    console.error("Address suggestions failed:", err?.message || err);
    return [];
  }
}
