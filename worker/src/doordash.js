/*
 * DoorDash Drive: delivery by a DoorDash driver (Dasher), paid by the restaurant
 * per delivery: quotes (the owners' "Test a DoorDash delivery" in Settings, and
 * the pickup page's delivery price), booking, checking on and cancelling a
 * delivery. Online orders' deliveries are in deliveries.js.
 *
 * Keys (Cloudflare → the Worker → Settings → Variables and Secrets), from the
 * DoorDash Developer Portal → Credentials:
 *   DOORDASH_DEVELOPER_ID     secret
 *   DOORDASH_KEY_ID           secret
 *   DOORDASH_SIGNING_SECRET   secret
 * Only the sandbox (perfetto-catering-staging) has them, with a SANDBOX access
 * key: the sandbox never sends a real Dasher. Without the keys nothing here runs
 * and the Settings tab doesn't show the DoorDash card.
 *
 * Each request is signed with a short-lived token (a JWT, HS256, "dd-ver":
 * "DD-JWT-V1") made from the three keys with the Worker's built-in WebCrypto.
 * DOORDASH_API_BASE is only set by the tests.
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";

const api = (env) => env.DOORDASH_API_BASE || "https://openapi.doordash.com";
const TOKEN_SECONDS = 5 * 60; // DoorDash allows up to 30 minutes

export const doordashReady = (env) => !!(env.DOORDASH_DEVELOPER_ID && env.DOORDASH_KEY_ID && env.DOORDASH_SIGNING_SECRET);

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlText = (text) => b64url(new TextEncoder().encode(text));
function fromB64url(s) {
  const t = String(s).trim().replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "=".repeat((4 - (t.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** The signed token DoorDash wants with each request (exported for the tests) */
export async function doordashToken(env, now = new Date()) {
  const iat = Math.floor(now.getTime() / 1000);
  const header = b64urlText(JSON.stringify({ alg: "HS256", typ: "JWT", "dd-ver": "DD-JWT-V1" }));
  const payload = b64urlText(JSON.stringify({ aud: "doordash", iss: tidy(env.DOORDASH_DEVELOPER_ID), kid: tidy(env.DOORDASH_KEY_ID), exp: iat + TOKEN_SECONDS, iat }));
  const key = await crypto.subtle.importKey("raw", fromB64url(tidy(env.DOORDASH_SIGNING_SECRET)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${header}.${payload}`)));
  return `${header}.${payload}.${b64url(sig)}`;
}

/** A US phone number as DoorDash wants it: "+16618221711", or "" if it isn't one */
export function usPhone(text) {
  const d = String(text || "").replace(/\D/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d[0] === "1") return "+" + d;
  return "";
}

/** The restaurant, where the Dasher picks up */
const PICKUP = () => ({
  pickup_address: `${DATA.info.address}, ${DATA.info.city}`,
  pickup_business_name: DATA.info.name,
  pickup_phone_number: usPhone(DATA.info.phone),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A saved key without stray spaces, line breaks or quotes around it (easy to paste in by mistake) */
const tidy = (v) => String(v ?? "").trim().replace(/^["']+|["']+$/g, "").trim();

/**
 * What the saved keys look like, never what they are: DoorDash's developer ID and key ID
 * are each a UUID (8-4-4-4-12 letters and digits), the signing secret is a longer code
 * that isn't. Tells the owners which one was pasted wrong (exported for the tests).
 */
export function keyShapes(env) {
  const dev = tidy(env.DOORDASH_DEVELOPER_ID), kid = tidy(env.DOORDASH_KEY_ID), secret = tidy(env.DOORDASH_SIGNING_SECRET);
  const notes = [];
  if (!UUID.test(dev)) notes.push(`DOORDASH_DEVELOPER_ID doesn't look like a developer ID (${dev.length} characters; it should be 36, like 1a2b3c4d-...)`);
  if (!UUID.test(kid)) notes.push(`DOORDASH_KEY_ID doesn't look like a key ID (${kid.length} characters; it should be 36, like 1a2b3c4d-...)`);
  if (UUID.test(secret)) notes.push("DOORDASH_SIGNING_SECRET looks like an ID, not the signing secret: the values may be in the wrong boxes");
  else if (!/^[A-Za-z0-9_\-+/=]{20,}$/.test(secret)) notes.push(`DOORDASH_SIGNING_SECRET doesn't look like a signing secret (${secret.length} characters)`);
  if (dev && dev === kid) notes.push("DOORDASH_DEVELOPER_ID and DOORDASH_KEY_ID are the same: one of them is wrong");
  return notes;
}

/** DoorDash's answer when it says no, in words for the owners */
function problem(status, data, env) {
  const fields = Array.isArray(data?.field_errors) ? data.field_errors.map((f) => [f.field, f.error].filter(Boolean).join(": ")).filter(Boolean) : [];
  const said = [data?.message, ...fields].filter(Boolean).join(" · ");
  if (status === 401 || status === 403) {
    const shapes = keyShapes(env);
    const hint = shapes.length
      ? " What's saved in Cloudflare: " + shapes.join("; ") + "."
      : " All three look the right shape, so the signing secret probably belongs to a different access key: in the DoorDash Developer Portal, make a new Sandbox access key and save all three of its values again.";
    return `DoorDash didn't accept the keys (${status}).${hint}${said ? " DoorDash said: " + said : ""}`;
  }
  return said ? `DoorDash said: ${said}` : `DoorDash didn't give a quote (${status}).`;
}

/** A request to DoorDash: { ok, status, data } (status 0: no answer at all) */
async function dd(env, method, path, body, now = new Date()) {
  let token;
  try {
    token = await doordashToken(env, now);
  } catch {
    return { ok: false, status: -1, data: {}, error: "DOORDASH_SIGNING_SECRET in Cloudflare isn't a signing secret (it has characters a signing secret can't have). Copy it again from the DoorDash Developer Portal." };
  }
  try {
    const res = await fetch(`${api(env)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, status: res.status, data } : { ok: false, status: res.status, data, error: problem(res.status, data, env) };
  } catch (err) {
    console.error("DoorDash didn't answer:", err?.message || err);
    return { ok: false, status: 0, data: {}, error: "DoorDash didn't answer just now. Try again in a moment." };
  }
}

/** A delivery as the website keeps it, from DoorDash's answer (a quote or a delivery) */
function readDelivery(data, fallbackId) {
  return {
    id: data.external_delivery_id || fallbackId,
    fee: typeof data.fee === "number" ? data.fee : null, // cents
    currency: data.currency || "USD",
    status: data.delivery_status || "",
    pickupAt: data.pickup_time_estimated || null,
    dropoffAt: data.dropoff_time_estimated || null,
    trackingUrl: data.tracking_url || null,
    dasher: data.dasher_name || null,
    dasherPhone: data.dasher_dropoff_phone_number || data.dasher_phone_number || null,
    supportRef: data.support_reference || null,
    cancelReason: data.cancellation_reason_message || data.cancellation_reason || null,
  };
}

/**
 * A quote for a delivery from the restaurant (books nothing; it lapses after 5 minutes).
 * q: { id (our external_delivery_id), address, phone, name?, instructions?, orderValue (dollars), pickupAt? (ISO: when the food is ready), tip? (cents) }
 * Returns { ok: true, quote: readDelivery } or { ok: false, error, status }.
 */
export async function quoteDelivery(env, q, now = new Date()) {
  if (!doordashReady(env)) return { ok: false, status: -1, error: "The DoorDash keys aren't saved in Cloudflare yet." };
  const body = {
    external_delivery_id: q.id,
    ...PICKUP(),
    dropoff_address: q.address,
    dropoff_phone_number: q.phone,
    order_value: Math.round(q.orderValue * 100),
  };
  if (q.name) body.dropoff_contact_given_name = String(q.name).slice(0, 60);
  if (q.instructions) body.dropoff_instructions = String(q.instructions).slice(0, 300);
  if (q.pickupInstructions) body.pickup_instructions = String(q.pickupInstructions).slice(0, 300);
  if (q.pickupAt) body.pickup_time = q.pickupAt;
  if (q.tip > 0) body.tip = Math.round(q.tip);
  const r = await dd(env, "POST", "/drive/v2/quotes", body, now);
  return r.ok ? { ok: true, quote: readDelivery(r.data, q.id) } : { ok: false, status: r.status, error: r.error };
}

/** Books the delivery a quote is for (within 5 minutes of the quote). tip in cents goes to the Dasher */
export async function acceptQuote(env, id, { tip = 0, phone } = {}, now = new Date()) {
  const body = {};
  if (tip > 0) body.tip = Math.round(tip);
  if (phone) body.dropoff_phone_number = phone;
  const r = await dd(env, "POST", `/drive/v2/quotes/${encodeURIComponent(id)}/accept`, body, now);
  return r.ok ? { ok: true, delivery: readDelivery(r.data, id) } : { ok: false, status: r.status, error: r.error };
}

/**
 * The key DoorDash sends with its delivery notices (POST /doordash/webhook): pasted in the
 * Developer Portal → Webhooks → Authorization, from the kitchen app's Settings. Made from
 * the signing secret, so there's nothing more to save in Cloudflare (DOORDASH_WEBHOOK_SECRET,
 * if it's saved, is used instead). A new signing secret makes a new key: paste it again.
 */
export async function webhookKey(env) {
  if (env.DOORDASH_WEBHOOK_SECRET) return tidy(env.DOORDASH_WEBHOOK_SECRET);
  if (!doordashReady(env)) return "";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(tidy(env.DOORDASH_SIGNING_SECRET)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("perfetto doordash webhook")));
  return "pfdd_" + b64url(sig).slice(0, 32);
}

/** Where a booked delivery is now */
export async function getDelivery(env, id, now = new Date()) {
  const r = await dd(env, "GET", `/drive/v2/deliveries/${encodeURIComponent(id)}`, null, now);
  return r.ok ? { ok: true, delivery: readDelivery(r.data, id) } : { ok: false, status: r.status, error: r.error };
}

/** Cancels a booked delivery (DoorDash may charge for one a Dasher is already on) */
export async function cancelDelivery(env, id, now = new Date()) {
  const r = await dd(env, "PUT", `/drive/v2/deliveries/${encodeURIComponent(id)}/cancel`, null, now);
  return r.ok ? { ok: true, delivery: readDelivery(r.data, id) } : { ok: false, status: r.status, error: r.error };
}

/**
 * The owners' test quote (Settings): from the restaurant to `address`. orderValue in dollars.
 * Returns { ok: true, fee, currency, pickupAt, dropoffAt, id } (fee in dollars) or { ok: false, error }.
 */
export async function deliveryQuote(env, { address, phone, orderValue }, now = new Date()) {
  const id = "PF-QUOTE-" + now.getTime().toString(36).toUpperCase() + "-" + Math.random().toString(36).slice(2, 6).toUpperCase();
  const r = await quoteDelivery(env, { id, address, phone, orderValue }, now);
  if (!r.ok) return { ok: false, error: r.error };
  const q = r.quote;
  return { ok: true, id: q.id, fee: q.fee == null ? null : q.fee / 100, currency: q.currency, pickupAt: q.pickupAt, dropoffAt: q.dropoffAt };
}
