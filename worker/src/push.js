/*
 * Notifications on the owners' phones: "New pickup order P-1047", "New catering
 * request", even with the kitchen app closed. Standard Web Push, sent straight
 * to the phone's push service (Apple, Google, Mozilla); no outside account.
 * ------------------------------------------------------------
 * The Worker makes its own key pair the first time (kept in the database's
 * vault table), so there's nothing to set up. Each phone that turns
 * notifications on in the kitchen app is saved in push_subs; a phone that
 * signs out or uninstalls the app drops off by itself (its push service
 * answers 404/410).
 *
 * Messages are encrypted for each phone (RFC 8291, aes128gcm) and signed with
 * the key pair (VAPID, RFC 8292), all with the Worker's built-in WebCrypto.
 */
import { vaultGet, vaultPutOnce, pushSubs, removePushSub } from "./store.js";

const enc = new TextEncoder();
export const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromB64url = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};

// Push services the phones use. A subscription pointing anywhere else is refused,
// so the Worker only ever sends to these.
const PUSH_HOSTS = [/\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

/** A subscription from the browser, checked: { endpoint, p256dh, auth } or null */
export function readSubscription(raw, env) {
  const endpoint = String(raw?.endpoint || "");
  const p256dh = String(raw?.keys?.p256dh || "");
  const auth = String(raw?.keys?.auth || "");
  let url;
  try { url = new URL(endpoint); } catch { return null; }
  if (endpoint.length > 1000) return null;
  const testing = env.PUSH_TEST_ORIGIN && url.origin === env.PUSH_TEST_ORIGIN; // the browser tests' fake push service
  if (!testing && (url.protocol !== "https:" || !PUSH_HOSTS.some((h) => h.test(url.hostname)))) return null;
  try {
    if (fromB64url(p256dh).length !== 65 || fromB64url(auth).length !== 16) return null;
  } catch { return null; }
  return { endpoint, p256dh, auth };
}

/** The Worker's push key pair, made once: { publicKey (base64url, for the browser), privateJwk } */
export async function vapidKeys(env) {
  const have = await vaultGet(env, "vapid");
  if (have) return have;
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const made = {
    publicKey: b64url(await crypto.subtle.exportKey("raw", pair.publicKey)),
    privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey),
  };
  return vaultPutOnce(env, "vapid", made); // if two requests made one at once, both use the first saved
}

/** The VAPID header for one push service: a short-lived token signed with the Worker's key */
async function vapidHeader(keys, endpoint, subject) {
  const header = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey("jwk", keys.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64url(sig)}, k=${keys.publicKey}`;
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/**
 * Encrypts a message for one phone (RFC 8291): the request body, with its salt and key in front.
 * A fresh salt and key pair every time; the tests pass fixed ones to check against the RFC's example.
 */
export async function encryptFor(sub, text, { salt = crypto.getRandomValues(new Uint8Array(16)), local = null } = {}) {
  const uaPublic = fromB64url(sub.p256dh);
  const authSecret = fromB64url(sub.auth);
  local = local || (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]));
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, local.privateKey, 256));

  const ikm = await hkdf(authSecret, shared, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(enc.encode(text), new Uint8Array([2]))));

  const rs = new Uint8Array([0, 0, 16, 0]); // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, sealed);
}

/** Sends one message to one phone. Returns the push service's status (0 if it couldn't be reached). */
async function sendOne(env, keys, sub, text) {
  try {
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: await vapidHeader(keys, sub.endpoint, env.PUSH_SUBJECT || "https://perfettotehachapi.com"),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "3600", // an hour: after that, a missed order notification isn't worth showing
        Urgency: "high",
      },
      body: await encryptFor(sub, text),
    });
    if (res.status === 404 || res.status === 410) await removePushSub(env, sub.endpoint); // that phone unsubscribed
    else if (!res.ok) console.error(`Push to ${new URL(sub.endpoint).hostname} failed: ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
    return res.status;
  } catch (err) {
    console.error("Push failed:", err.message);
    return 0;
  }
}

/**
 * Notifies every phone that turned notifications on (or just `only`, an endpoint).
 * message: { title, body, tag, url }. Never throws.
 */
export async function notify(env, message, only = "") {
  try {
    if (!env.DB) return [];
    const subs = (await pushSubs(env)).filter((s) => !only || s.endpoint === only);
    if (!subs.length) return [];
    const keys = await vapidKeys(env);
    const text = JSON.stringify(message);
    return Promise.all(subs.map((s) => sendOne(env, keys, s, text)));
  } catch (err) {
    console.error("Notifications failed:", err.message);
    return [];
  }
}

/** Runs after the response is sent where the platform allows it (ctx.waitUntil), so customers don't wait on it */
export function inBackground(ctx, promise) {
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(promise);
  else return promise; // tests: the caller can await it
}
