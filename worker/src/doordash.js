/*
 * DoorDash Drive: delivery by a DoorDash driver (Dasher), paid by the restaurant
 * per delivery. For now only a delivery QUOTE, from the owners' Settings tab
 * ("Test a DoorDash delivery"): can DoorDash deliver to this address, for how
 * much, and when. A quote books nothing and costs nothing.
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

/**
 * A delivery quote from the restaurant to `address`. orderValue is the food's value in dollars.
 * Returns { ok: true, fee, currency, pickupAt, dropoffAt, id } (fee in dollars) or { ok: false, error }.
 * Books nothing: a quote lapses by itself after 5 minutes.
 */
export async function deliveryQuote(env, { address, phone, orderValue }, now = new Date()) {
  if (!doordashReady(env)) return { ok: false, error: "The DoorDash keys aren't saved in Cloudflare yet." };
  const id = "PF-QUOTE-" + now.getTime().toString(36).toUpperCase() + "-" + Math.random().toString(36).slice(2, 6).toUpperCase();
  const body = {
    external_delivery_id: id,
    ...PICKUP(),
    dropoff_address: address,
    dropoff_phone_number: phone,
    order_value: Math.round(orderValue * 100),
  };
  let token;
  try {
    token = await doordashToken(env, now);
  } catch {
    return { ok: false, error: "DOORDASH_SIGNING_SECRET in Cloudflare isn't a signing secret (it has characters a signing secret can't have). Copy it again from the DoorDash Developer Portal." };
  }
  let res, data;
  try {
    res = await fetch(`${api(env)}/drive/v2/quotes`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    data = await res.json().catch(() => ({}));
  } catch (err) {
    console.error("DoorDash didn't answer:", err?.message || err);
    return { ok: false, error: "DoorDash didn't answer just now. Try again in a moment." };
  }
  if (!res.ok) return { ok: false, error: problem(res.status, data, env) };
  return {
    ok: true,
    id: data.external_delivery_id || id,
    fee: typeof data.fee === "number" ? data.fee / 100 : null,
    currency: data.currency || "USD",
    pickupAt: data.pickup_time_estimated || null,
    dropoffAt: data.dropoff_time_estimated || null,
  };
}
