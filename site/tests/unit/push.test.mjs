/*
 * Notifications on the owners' phones (worker/src/push.js): the encryption
 * matches the standard's own worked example (RFC 8291), a phone can decrypt
 * what the Worker sends, the signature checks out, and phones that went away
 * drop off. The "push service" here is a stand-in that records what it gets.
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../../../worker/src/index.js";
import { encryptFor, b64url, fromB64url } from "../../../worker/src/push.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });
const subtle = crypto.subtle;

let emails = [], pushes = [], answer = 201;
globalThis.fetch = async (url, opts) => {
  if (String(url).startsWith("https://api.resend.com")) { emails.push(JSON.parse(opts.body)); return new Response('{"id":"x"}', { status: 200 }); }
  pushes.push({ url: String(url), headers: opts.headers, body: new Uint8Array(opts.body) });
  return new Response("", { status: answer });
};

const ORIGIN = "https://perfettotehachapi.com";
let env;
beforeEach(() => {
  emails = []; pushes = []; answer = 201;
  env = {
    DB: hasSqlite ? fakeD1() : null, KITCHEN_PIN: "246810", RESEND_API_KEY: "re_test",
    CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>", ALLOWED_ORIGINS: ORIGIN, PICKUP_MODE: "test",
    TEST_NOW: "2026-12-01T23:00:00Z",
  };
});
const call = async (method, path, body, token, ip = "1.2.3.4") => {
  const headers = { Origin: ORIGIN, "Content-Type": "application/json", "CF-Connecting-IP": ip };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return [r.status, await r.json()];
};
const login = async (name = "Mom") => (await call("POST", "/kitchen/login", { pin: "246810", name }))[1].token;

/** A phone: its own key pair and secret, like a browser's push subscription */
async function phone(endpoint = "https://web.push.apple.com/QGuxyz") {
  const keys = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const pub = new Uint8Array(await subtle.exportKey("raw", keys.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return { keys, subscription: { endpoint, keys: { p256dh: b64url(pub), auth: b64url(auth) } } };
}

/** What the phone does with a push: decrypt it (RFC 8291, aes128gcm) */
async function decrypt(ph, body) {
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  const sealed = body.slice(21 + idlen);
  const uaPublic = fromB64url(ph.subscription.keys.p256dh);
  const as = await subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: as }, ph.keys.privateKey, 256));
  const hk = async (s, ikm, info, n) => new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: s, info }, await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));
  const te = new TextEncoder();
  const info = new Uint8Array([...te.encode("WebPush: info\0"), ...uaPublic, ...asPublic]);
  const ikm = await hk(fromB64url(ph.subscription.keys.auth), shared, info, 32);
  const cek = await hk(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hk(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const plain = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: nonce }, await subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]), sealed));
  assert.equal(plain[plain.length - 1], 2, "ends with the last-record marker");
  return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
}

/** The push service's check: the VAPID token is for this service, not expired, and signed by the key it names */
async function checkVapid(header, endpoint) {
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
  assert.ok(m, header);
  const [, h, c, sig, k] = m;
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(c)));
  assert.equal(claims.aud, new URL(endpoint).origin);
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 24 * 3600);
  assert.match(claims.sub, /^(https:|mailto:)/);
  const key = await subtle.importKey("raw", fromB64url(k), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromB64url(sig), new TextEncoder().encode(`${h}.${c}`)), "signature checks out");
  return k;
}

test("encryption matches the worked example in RFC 8291 (Appendix A)", async () => {
  const asPublic = fromB64url("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
  const jwk = { kty: "EC", crv: "P-256", d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", x: b64url(asPublic.slice(1, 33)), y: b64url(asPublic.slice(33)) };
  const local = {
    privateKey: await subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]),
    publicKey: await subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, true, []),
  };
  const sub = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };
  const body = await encryptFor(sub, "When I grow up, I want to be a watermelon", { salt: fromB64url("DGv6ra1nlYgDCS1FRnbzlw"), local });
  assert.equal(b64url(body), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("a phone turns notifications on, gets a test, and gets one for each new order and request", async () => {
  const token = await login();
  const [, { key }] = await call("GET", "/kitchen/push/key", null, token);
  assert.equal(fromB64url(key).length, 65, "a P-256 public key for the browser");
  assert.equal((await call("GET", "/kitchen/push/key", null, token))[1].key, key, "made once, then the same");

  const ph = await phone();
  assert.equal((await call("POST", "/kitchen/push/subscribe", { subscription: ph.subscription }, token))[0], 200);
  assert.equal((await call("POST", "/kitchen/push/subscribe", { subscription: ph.subscription }, token))[0], 200, "subscribing twice is fine");

  // Only real push services; nothing else
  const bad = await phone("https://evil.example/collect");
  assert.equal((await call("POST", "/kitchen/push/subscribe", { subscription: bad.subscription }, token))[0], 400);
  assert.equal((await call("POST", "/kitchen/push/subscribe", { subscription: { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "AAAA", auth: "BBBB" } } }, token))[0], 400);
  assert.equal((await call("POST", "/kitchen/push/subscribe", { subscription: ph.subscription }))[0], 401, "signed in only");

  assert.equal((await call("POST", "/kitchen/push/test", { endpoint: ph.subscription.endpoint }, token))[0], 200);
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].url, ph.subscription.endpoint);
  assert.equal(pushes[0].headers["Content-Encoding"], "aes128gcm");
  assert.equal(await checkVapid(pushes[0].headers.Authorization, ph.subscription.endpoint), key);
  assert.equal((await decrypt(ph, pushes[0].body)).title, "Notifications are on");

  // A pickup order
  const [code] = await call("POST", "/pickup", {
    items: [{ id: "caesar-salad", qty: 1 }], pickupTime: "asap", name: "Maria Lopez", phone: "6615550100", email: "maria@example.com", tip: { kind: "none" }, website: "",
  });
  assert.equal(code, 200);
  assert.equal(pushes.length, 2);
  const msg = await decrypt(ph, pushes[1].body);
  assert.equal(msg.title, "New pickup order P-1001 (test)");
  assert.match(msg.body, /^ASAP, about 4:30 PM · Maria Lopez · \$15\.16$/);

  // A catering request and an event inquiry
  await call("POST", "/", { eventType: "Holiday party", date: "2026-12-19", guests: "20", fulfillment: "pickup", name: "Sam Reyes", phone: "661-555-0101", email: "sam@example.com", trays: [{ id: "t-tuscan", size: "half", qty: 1 }], extras: [], website: "" }, null, "5.5.5.5");
  await call("POST", "/", { kind: "event", eventType: "Rehearsal dinner", date: "2027-01-16", guests: 40, name: "Ana Cruz", phone: "661-555-0102", email: "ana@example.com", website: "" }, null, "6.6.6.6");
  assert.equal(pushes.length, 4);
  assert.deepEqual([await decrypt(ph, pushes[2].body), await decrypt(ph, pushes[3].body)].map((m) => [m.title, m.body]), [
    ["New catering request", "Holiday party · Sat, Dec 19 · 20 guests · Sam Reyes"],
    ["New private event inquiry", "Rehearsal dinner · Sat, Jan 16 · 40 guests · Ana Cruz"],
  ]);
});

test("a phone that went away drops off; one that turns notifications off stops getting them", async () => {
  const token = await login();
  const a = await phone("https://fcm.googleapis.com/fcm/send/aaa");
  const b = await phone("https://updates.push.services.mozilla.com/wpush/v2/bbb");
  await call("POST", "/kitchen/push/subscribe", { subscription: a.subscription }, token);
  await call("POST", "/kitchen/push/subscribe", { subscription: b.subscription }, token);
  answer = 410; // gone
  await call("POST", "/kitchen/push/test", { endpoint: a.subscription.endpoint }, token);
  answer = 201;
  pushes = [];
  await call("POST", "/kitchen/push/test", { endpoint: a.subscription.endpoint }, token);
  assert.equal(pushes.length, 0, "the gone phone isn't sent to again");
  const [code, body] = await call("POST", "/kitchen/push/test", { endpoint: a.subscription.endpoint }, token);
  assert.equal(code, 400);
  assert.match(body.error, /Turn notifications on/);

  await call("POST", "/kitchen/push/unsubscribe", { endpoint: b.subscription.endpoint }, token);
  await call("POST", "/pickup", { items: [{ id: "caesar-salad", qty: 1 }], pickupTime: "asap", name: "X", phone: "6615550100", email: "x@example.com", tip: { kind: "none" }, website: "" });
  assert.equal(pushes.length, 0);
});

test("a push service that's down doesn't stop the order", async () => {
  const token = await login();
  const ph = await phone();
  await call("POST", "/kitchen/push/subscribe", { subscription: ph.subscription }, token);
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith("https://api.resend.com")) { emails.push(JSON.parse(opts.body)); return new Response('{"id":"x"}', { status: 200 }); }
    throw new Error("network down");
  };
  const [code, body] = await call("POST", "/pickup", { items: [{ id: "caesar-salad", qty: 1 }], pickupTime: "asap", name: "X", phone: "6615550100", email: "x@example.com", tip: { kind: "none" }, website: "" });
  assert.equal(code, 200, JSON.stringify(body));
  assert.equal(emails.length, 2);
});
