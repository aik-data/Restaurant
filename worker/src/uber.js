/*
 * Uber Direct: delivery by an Uber courier, paid by the restaurant per delivery: quotes,
 * booking, checking on and cancelling a delivery. Online orders' deliveries are in
 * deliveries.js, which uses this the same way as DoorDash's (doordash.js).
 *
 * Keys (Cloudflare → the Worker → Settings → Variables and Secrets), from the Uber Direct
 * dashboard (direct.uber.com) → Developer:
 *   UBER_CUSTOMER_ID      secret   the Customer ID
 *   UBER_CLIENT_ID        secret   the Client ID
 *   UBER_CLIENT_SECRET    secret   the Client Secret
 *   UBER_WEBHOOK_SECRET   secret   optional: the webhook's signing key (Developer → Webhooks)
 * Only the sandbox (perfetto-catering-staging) has them, with the dashboard's TEST keys: the
 * sandbox never sends a real courier, and UBER_TEST_COURIER = "auto" (wrangler.toml) asks for
 * Uber's pretend courier, which moves each test delivery along by itself.
 *
 * Uber's API: a token (OAuth client credentials, scope eats.deliveries, good for 30 days) from
 * auth.uber.com, then https://api.uber.com/v1/customers/{customer ID}/delivery_quotes and
 * /deliveries. Addresses go as JSON text ({ street_address: [...], city, state, zip_code,
 * country }). UBER_API_BASE and UBER_AUTH_BASE are only set by the tests.
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { RESTAURANT } from "./delivery-settings.js";
import { usPhone } from "./doordash.js";

const api = (env) => env.UBER_API_BASE || "https://api.uber.com";
const auth = (env) => env.UBER_AUTH_BASE || "https://auth.uber.com";

/** A saved key without stray spaces, line breaks or quotes around it */
const tidy = (v) => String(v ?? "").trim().replace(/^["']+|["']+$/g, "").trim();

export const uberReady = (env) => !!(tidy(env.UBER_CUSTOMER_ID) && tidy(env.UBER_CLIENT_ID) && tidy(env.UBER_CLIENT_SECRET));

/** Uber's quote is good for 15 minutes: it's used until a little before that */
export const UBER_QUOTE_GOOD_MS = 14 * 60e3;

// The token, kept while the Worker runs (asked for again a day before it runs out, or when Uber says no)
let held = { key: "", token: "", until: 0 };
/** For the tests: forget the token */
export const forgetUberToken = () => { held = { key: "", token: "", until: 0 }; };

async function token(env, now, fresh = false) {
  const key = tidy(env.UBER_CLIENT_ID) + ":" + tidy(env.UBER_CUSTOMER_ID);
  if (!fresh && held.key === key && held.token && held.until > now.getTime()) return { ok: true, token: held.token };
  try {
    const res = await fetch(`${auth(env)}/oauth/v2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ client_id: tidy(env.UBER_CLIENT_ID), client_secret: tidy(env.UBER_CLIENT_SECRET), grant_type: "client_credentials", scope: "eats.deliveries" }).toString(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      return { ok: false, status: res.status || -1, error: `Uber didn't accept the keys (${res.status}). Check UBER_CLIENT_ID and UBER_CLIENT_SECRET in Cloudflare: copy them again from the Uber Direct dashboard → Developer.${data.error ? ` Uber said: ${String(data.error_description || data.error).slice(0, 160)}` : ""}` };
    }
    const seconds = Number(data.expires_in) || 3600;
    held = { key, token: data.access_token, until: now.getTime() + Math.max(60, seconds - 24 * 3600) * 1000 };
    return { ok: true, token: held.token };
  } catch (err) {
    console.error("Uber's sign-in didn't answer:", err?.message || err);
    return { ok: false, status: 0, error: "Uber didn't answer just now. Try again in a moment." };
  }
}

/** Uber's answer when it says no, in words for the owners (code: Uber's own, for deliveries.js) */
function problem(status, data) {
  const code = String(data?.code || "");
  const detail = data?.metadata ? Object.values(data.metadata).filter((v) => typeof v === "string").join(" · ") : "";
  if (status === 401) return "Uber didn't accept the keys (401). Check UBER_CLIENT_ID and UBER_CLIENT_SECRET in Cloudflare.";
  if (status === 404 && code === "customer_not_found") return "Uber doesn't know that customer ID. Check UBER_CUSTOMER_ID in Cloudflare (Uber Direct dashboard → Developer).";
  if (code === "missing_payment" || code === "customer_suspended") return "Uber needs a payment method on the Uber Direct account first (Uber Direct dashboard → Billing).";
  const said = [data?.message, detail].filter(Boolean).join(" · ");
  return said ? `Uber said: ${said}` : `Uber didn't answer as expected (${status}).`;
}

/** A request to Uber: { ok, status, data, error, code } (status 0: no answer at all) */
async function ub(env, method, path, body, now = new Date()) {
  let t = await token(env, now);
  if (!t.ok) return { ok: false, status: t.status, data: {}, error: t.error, code: "auth" };
  const url = `${api(env)}/v1/customers/${encodeURIComponent(tidy(env.UBER_CUSTOMER_ID))}${path}`;
  const send = (tok) => fetch(url, {
    method,
    headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  try {
    let res = await send(t.token);
    if (res.status === 401) {
      // The token ran out or was replaced: once more with a new one
      t = await token(env, now, true);
      if (!t.ok) return { ok: false, status: t.status, data: {}, error: t.error, code: "auth" };
      res = await send(t.token);
    }
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, status: res.status, data } : { ok: false, status: res.status, data, code: String(data?.code || ""), error: problem(res.status, data) };
  } catch (err) {
    console.error("Uber didn't answer:", err?.message || err);
    return { ok: false, status: 0, data: {}, code: "", error: "Uber didn't answer just now. Try again in a moment." };
  }
}

/**
 * An address as Uber wants it: JSON text with the street, city, state and ZIP. "100 West
 * Tehachapi Boulevard, Tehachapi, CA 93561" -> street ["100 West Tehachapi Boulevard"], city
 * "Tehachapi", state "CA", zip "93561" (exported for the tests). Without a city it's Tehachapi's.
 */
export function uberAddress(text) {
  // "California 93561" as "CA 93561" (not California City)
  const s = String(text || "").replace(/\s+/g, " ").trim().replace(/\bCalifornia(?=,?\s+\d{5})/i, "CA");
  const parts = s.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1 && /^(USA|US|United States)$/i.test(parts[parts.length - 1])) parts.pop();
  let state = "CA", zip = "";
  const tail = /^(.*?)\s*\b([A-Za-z]{2})\s+(\d{5})(?:-\d{4})?$/.exec(parts[parts.length - 1] || "");
  const zipOnly = /^(\d{5})(?:-\d{4})?$/.exec(parts[parts.length - 1] || "");
  if (tail) {
    state = tail[2].toUpperCase();
    zip = tail[3];
    if (tail[1]) parts[parts.length - 1] = tail[1]; else parts.pop();
  } else if (zipOnly) {
    zip = zipOnly[1];
    parts.pop();
    if (/^[A-Za-z]{2}$/.test(parts[parts.length - 1] || "")) state = parts.pop().toUpperCase();
  } else if (/^(CA|California)$/i.test(parts[parts.length - 1] || "")) {
    parts.pop();
  }
  const city = parts.length > 1 ? parts.pop() : "Tehachapi";
  return JSON.stringify({ street_address: parts.length ? parts : [s], city, state, zip_code: zip || (/tehachapi/i.test(city) ? "93561" : ""), country: "US" });
}

/** The restaurant, where the courier picks up */
const PICKUP = () => ({
  pickup_address: uberAddress(`${DATA.info.address}, ${DATA.info.city}`),
  pickup_latitude: RESTAURANT.lat,
  pickup_longitude: RESTAURANT.lon,
  pickup_phone_number: usPhone(DATA.info.phone),
});

/** Uber's delivery statuses, in DoorDash's words (deliveries.js follows those) */
export function uberStatus(data) {
  const s = String(data?.status || "").toLowerCase();
  const near = data?.courier_imminent === true;
  if (s === "pending") return data?.courier ? "confirmed" : "created";
  if (s === "pickup") return near ? "arrived_at_pickup" : "enroute_to_pickup";
  if (s === "pickup_complete") return "picked_up";
  if (s === "dropoff") return near ? "arrived_at_dropoff" : "enroute_to_dropoff";
  if (s === "delivered") return "delivered";
  if (s === "canceled" || s === "cancelled") return "cancelled";
  if (s === "returned") return "returned";
  return "";
}

/** A delivery as the website keeps it, from Uber's answer (fee without the tip, in cents) */
function readDelivery(data) {
  const fee = typeof data.fee === "number" ? data.fee - (Number(data.tip) || 0) : null;
  return {
    id: data.id || "",
    fee,
    tip: typeof data.tip === "number" ? data.tip : null,
    currency: String(data.currency || "usd").toUpperCase(),
    status: uberStatus(data),
    pickupAt: data.pickup_eta || null,
    dropoffAt: data.dropoff_eta || null,
    trackingUrl: data.tracking_url || null,
    dasher: data.courier?.name || null,
    dasherPhone: data.courier?.phone_number || null,
    supportRef: data.uuid || null,
    cancelReason: data.undeliverable_reason || null,
  };
}

/**
 * A quote for a delivery from the restaurant (books nothing; Uber keeps it 15 minutes).
 * q: { address, phone, orderValue (dollars), pickupAt? (ISO: when the food is ready), lat?, lon? }
 * Returns { ok: true, quote: { id (Uber's dqt_...), fee (cents), dropoffAt, pickupAt } } or { ok: false, error, status, code }.
 */
export async function uberQuote(env, q, now = new Date()) {
  if (!uberReady(env)) return { ok: false, status: -1, code: "keys", error: "The Uber keys aren't saved in Cloudflare yet." };
  const body = {
    ...PICKUP(),
    dropoff_address: uberAddress(q.address),
    manifest_total_value: Math.round((Number(q.orderValue) || 0) * 100),
  };
  if (q.phone) body.dropoff_phone_number = q.phone;
  if (Number.isFinite(q.lat) && Number.isFinite(q.lon)) { body.dropoff_latitude = q.lat; body.dropoff_longitude = q.lon; }
  if (q.pickupAt && Date.parse(q.pickupAt) > now.getTime()) body.pickup_ready_dt = q.pickupAt;
  const r = await ub(env, "POST", "/delivery_quotes", body, now);
  if (!r.ok) return { ok: false, status: r.status, code: r.code, error: r.error };
  return { ok: true, quote: { id: r.data.id, fee: typeof r.data.fee === "number" ? r.data.fee : null, dropoffAt: r.data.dropoff_eta || null, pickupAt: null, expires: r.data.expires || null } };
}

/** The most Uber takes as a tip (cents), from its no: "Tip exceeds max amount of 500". Null when that's not why */
const mostTip = (r) => { const m = r.ok ? null : /tip exceeds max(?:imum)? amount of (\d+)/i.exec(r.error || ""); return m ? Number(m[1]) : null; };

/**
 * Books a delivery with a quote Uber still holds. A tip over what Uber takes when booking goes
 * with the most it takes (delivery.tip says how much); deliveries.js adds the rest later (uberTip).
 * o: { quoteId, address, instructions, name, phone, orderValue (dollars), tip (cents, the courier's), pickupAt?, number (P-1001), items:
 * [{ name, qty }], lat?, lon?, key (a new one for each try, so a repeat isn't booked twice),
 * test (a test order: never with a real driver) }.
 */
export async function uberBook(env, o, now = new Date()) {
  const body = {
    ...PICKUP(),
    pickup_name: DATA.info.name,
    pickup_business_name: DATA.info.name,
    pickup_notes: `Perfetto order ${o.number}`,
    dropoff_name: String(o.name || "Customer").slice(0, 60),
    dropoff_address: uberAddress(o.address),
    dropoff_phone_number: o.phone || usPhone(DATA.info.phone),
    manifest_items: (o.items?.length ? o.items : [{ name: "Food order", qty: 1 }]).slice(0, 30).map((l) => ({ name: String(l.name).slice(0, 80), quantity: Math.max(1, Math.round(l.qty) || 1), size: "small" })),
    manifest_total_value: Math.round((Number(o.orderValue) || 0) * 100),
    manifest_reference: o.number,
    external_id: o.number,
    idempotency_key: o.key,
  };
  if (o.quoteId) body.quote_id = o.quoteId;
  if (o.instructions) body.dropoff_notes = String(o.instructions).slice(0, 280);
  if (o.tip > 0) body.tip = Math.round(o.tip);
  if (Number.isFinite(o.lat) && Number.isFinite(o.lon)) { body.dropoff_latitude = o.lat; body.dropoff_longitude = o.lon; }
  if (o.pickupAt && Date.parse(o.pickupAt) > now.getTime()) body.pickup_ready_dt = o.pickupAt;
  // The sandbox's pretend courier (Uber's test keys only), so a test delivery moves along by itself
  if (env.UBER_TEST_COURIER === "auto") body.test_specifications = { robo_courier_specification: { mode: "auto" } };
  let r = await ub(env, "POST", "/deliveries", body, now);
  const most = body.tip ? mostTip(r) : null;
  if (most !== null && most < body.tip) {
    const { tip: _, ...rest } = body;
    r = await ub(env, "POST", "/deliveries", { ...rest, ...(most > 0 ? { tip: most } : {}), idempotency_key: `${o.key}t` }, now);
    if (r.ok) return bookedWith(env, o, r, most, now);
  }
  if (!r.ok) return { ok: false, status: r.status, code: r.code, error: r.error };
  return bookedWith(env, o, r, body.tip || 0, now);
}

/** Uber said yes, with this tip (cents) */
async function bookedWith(env, o, r, tip, now) {
  // A test order (not paid for) booked with Uber's LIVE keys would send a real driver: called off at once
  if (o.test && r.data.live_mode === true) {
    await ub(env, "POST", `/deliveries/${encodeURIComponent(r.data.id)}/cancel`, null, now);
    return { ok: false, status: 400, code: "live_keys", error: "These are Uber's live keys, so a test order isn't sent to a real driver (Uber's booking was cancelled). Save Uber's test keys here instead." };
  }
  return { ok: true, delivery: { ...readDelivery(r.data), tip } };
}

/**
 * Raises a booked delivery's tip to `tip` cents in all. Uber takes this once the driver is on the
 * way to the customer, up to three weeks after, and never less than it was. Over the most Uber
 * takes, it's raised to that. Returns { ok, tip (what the driver now gets), status, error }.
 */
export async function uberTip(env, id, tip, had = 0, now = new Date()) {
  const path = `/deliveries/${encodeURIComponent(id)}`;
  let to = tip, r = await ub(env, "POST", path, { tip_by_customer: to }, now);
  const most = mostTip(r), why = r.error;
  if (most !== null && most > had && most < tip) r = await ub(env, "POST", path, { tip_by_customer: (to = most) }, now);
  if (r.ok) {
    return { ok: to >= tip, tip: to, status: r.status, error: to >= tip ? null : why };
  }
  return { ok: false, tip: had, status: r.status, error: r.error };
}

/** Where a booked delivery is now */
export async function uberGet(env, id, now = new Date()) {
  const r = await ub(env, "GET", `/deliveries/${encodeURIComponent(id)}`, null, now);
  return r.ok ? { ok: true, delivery: readDelivery(r.data) } : { ok: false, status: r.status, error: r.error };
}

/** Cancels a booked delivery (Uber may charge for one a courier already has) */
export async function uberCancel(env, id, now = new Date()) {
  const r = await ub(env, "POST", `/deliveries/${encodeURIComponent(id)}/cancel`, null, now);
  return r.ok ? { ok: true, delivery: readDelivery(r.data) } : { ok: false, status: r.status, error: r.error };
}

/** "abcd" as hex of its HMAC-SHA256 with the key */
async function hmacHex(key, text) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Uber signed this notice with the webhook's signing key (x-uber-signature, or the older x-postmates-signature) */
export async function uberSigned(env, headers, raw) {
  const secret = tidy(env.UBER_WEBHOOK_SECRET);
  const given = String(headers.get("x-uber-signature") || headers.get("x-postmates-signature") || "").trim().toLowerCase();
  if (!secret || !/^[0-9a-f]{64}$/.test(given)) return false;
  const want = await hmacHex(secret, raw);
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= want.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

/** A notice from Uber, as a change to a delivery (the same fields as DoorDash's, deliveries.js) */
export function readUberNotice(body) {
  const data = body?.data && typeof body.data === "object" ? body.data : {};
  const kind = String(body?.kind || "");
  const status = kind === "event.courier_update" ? "" : uberStatus({ ...data, status: body?.status || data.status });
  return {
    id: String(body?.delivery_id || data.id || ""),
    event: kind,
    status,
    dasher: data.courier?.name || null,
    dasherPhone: data.courier?.phone_number || null,
    trackingUrl: data.tracking_url || null,
    pickupAt: data.pickup_eta || null,
    dropoffAt: data.dropoff_eta || null,
    reason: data.undeliverable_reason || null,
  };
}

/** The owners' test quote (Settings): from the restaurant to `address`. orderValue in dollars */
export async function uberTestQuote(env, { address, phone, orderValue }, now = new Date()) {
  const r = await uberQuote(env, { address, phone, orderValue }, now);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, id: r.quote.id, fee: r.quote.fee == null ? null : r.quote.fee / 100, currency: "USD", pickupAt: null, dropoffAt: r.quote.dropoffAt };
}
