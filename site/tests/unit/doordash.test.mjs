/*
 * DoorDash delivery quotes (worker/src/doordash.js) against a fake DoorDash: the
 * signed token, the quote request (the restaurant as the pickup, the address
 * and phone as the drop-off), DoorDash's answers in words, and the owners'
 * "Test a DoorDash delivery" in the kitchen app's Settings, which only exists
 * where the DoorDash keys are saved (the sandbox).
 * Run with: npm run test:unit
 */
import { test as nodeTest, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import worker from "../../../worker/src/index.js";
import { doordashToken, deliveryQuote, usPhone, doordashReady, keyShapes } from "../../../worker/src/doordash.js";
import { addressLabel } from "../../../worker/src/address.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });

const DD = "https://doordash.test";
const SECRET = crypto.randomBytes(32).toString("base64url");
const DEV = "1a2b3c4d-1111-2222-3333-444455556666";
const KID = "9f8e7d6c-aaaa-bbbb-cccc-ddddeeeeffff";
const KEYS = { DOORDASH_DEVELOPER_ID: DEV, DOORDASH_KEY_ID: KID, DOORDASH_SIGNING_SECRET: SECRET, DOORDASH_API_BASE: DD };

/* ---------- a fake DoorDash (and email service) ---------- */
let calls, answer, photon;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(String(url));
  if (u.host === "api.resend.com") return json({ id: "x" });
  if (u.host === "photon.test") { calls.push({ path: u.pathname, q: u.searchParams.get("q") }); return json(photon); }
  const body = opts.body ? JSON.parse(opts.body) : null;
  calls.push({ method: opts.method || "GET", path: u.pathname, body, auth: opts.headers?.Authorization || "" });
  return answer(body);
};
const quoted = (body) => json({
  external_delivery_id: body.external_delivery_id, currency: "USD", delivery_status: "quote", fee: 975,
  pickup_time_estimated: "2026-12-02T01:20:00Z", dropoff_time_estimated: "2026-12-02T01:45:00Z",
});

const ORIGIN = "https://perfettotehachapi.com";
let env;
beforeEach(() => {
  calls = [];
  answer = quoted;
  photon = { features: [] };
  env = {
    DB: hasSqlite ? fakeD1() : null,
    KITCHEN_PIN: "246810",
    OWNER_PIN: "975310",
    ALLOWED_ORIGINS: ORIGIN,
    PICKUP_MODE: "test",
    TEST_NOW: "2026-12-02T01:00:00Z", // 5 PM in Tehachapi
    ...KEYS,
    PHOTON_BASE: "https://photon.test",
  };
});
const call = async (method, path, body, token) => {
  const headers = { Origin: ORIGIN, "Content-Type": "application/json", "CF-Connecting-IP": "1.2.3.4" };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return [r.status, await r.json()];
};
const login = async (pin) => (await call("POST", "/kitchen/login", { pin, name: "Mom" }))[1].token;

/* ---------- the module ---------- */

nodeTest("the token is a DoorDash JWT signed with the signing secret", async () => {
  const now = new Date("2026-12-02T01:00:00Z");
  const token = await doordashToken(KEYS, now);
  const [h, p, sig] = token.split(".");
  const read = (s) => JSON.parse(Buffer.from(s, "base64url").toString());
  assert.deepEqual(read(h), { alg: "HS256", typ: "JWT", "dd-ver": "DD-JWT-V1" });
  const iat = now.getTime() / 1000;
  assert.deepEqual(read(p), { aud: "doordash", iss: DEV, kid: KID, exp: iat + 300, iat });
  const expected = crypto.createHmac("sha256", Buffer.from(SECRET, "base64url")).update(`${h}.${p}`).digest("base64url");
  assert.equal(sig, expected);
});

nodeTest("phone numbers go to DoorDash as +1 and ten digits", () => {
  assert.equal(usPhone("(661) 822-1711"), "+16618221711");
  assert.equal(usPhone("1-661-555-0100"), "+16615550100");
  assert.equal(usPhone("555-0100"), "");
  assert.equal(usPhone(""), "");
});

nodeTest("without all three keys DoorDash is off", async () => {
  assert.equal(doordashReady(KEYS), true);
  assert.equal(doordashReady({ ...KEYS, DOORDASH_SIGNING_SECRET: "" }), false);
  const r = await deliveryQuote({}, { address: "1 Main St", phone: "+16618221711", orderValue: 40 });
  assert.equal(r.ok, false);
  assert.equal(calls.length, 0);
});

nodeTest("a quote: the restaurant picks up, the customer drops off, the fee in dollars", async () => {
  const r = await deliveryQuote(KEYS, { address: "100 Main St, Tehachapi, CA 93561", phone: "+16615550100", orderValue: 42.5 }, new Date("2026-12-02T01:00:00Z"));
  assert.equal(calls.length, 1);
  const c = calls[0];
  assert.equal(c.method, "POST");
  assert.equal(c.path, "/drive/v2/quotes");
  assert.match(c.auth, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.equal(c.body.pickup_address, "209 S Green St, Tehachapi, CA 93561");
  assert.equal(c.body.pickup_business_name, "Perfetto Italian Restaurant");
  assert.equal(c.body.pickup_phone_number, "+16618221711");
  assert.equal(c.body.dropoff_address, "100 Main St, Tehachapi, CA 93561");
  assert.equal(c.body.dropoff_phone_number, "+16615550100");
  assert.equal(c.body.order_value, 4250);
  assert.match(c.body.external_delivery_id, /^PF-QUOTE-/);
  assert.deepEqual(r, {
    ok: true, id: c.body.external_delivery_id, fee: 9.75, currency: "USD",
    pickupAt: "2026-12-02T01:20:00Z", dropoffAt: "2026-12-02T01:45:00Z",
  });
});

nodeTest("DoorDash saying no comes back in words", async () => {
  answer = () => json({ code: "validation_error", message: "Validation Failed", field_errors: [{ field: "dropoff_address", error: "Address not serviceable" }] }, 400);
  let r = await deliveryQuote(KEYS, { address: "1 Nowhere Rd", phone: "+16618221711", orderValue: 40 });
  assert.equal(r.ok, false);
  assert.equal(r.error, "DoorDash said: Validation Failed · dropoff_address: Address not serviceable");

  answer = () => json({ code: "authentication_error", message: "The [iss] claim is invalid" }, 401);
  r = await deliveryQuote(KEYS, { address: "100 Main St, Tehachapi, CA", phone: "+16618221711", orderValue: 40 });
  assert.match(r.error, /didn't accept the keys \(401\)/);
  assert.match(r.error, /different access key/);
  assert.match(r.error, /\[iss\] claim is invalid/);

  answer = () => { throw new Error("network down"); };
  r = await deliveryQuote(KEYS, { address: "100 Main St, Tehachapi, CA", phone: "+16618221711", orderValue: 40 });
  assert.equal(r.error, "DoorDash didn't answer just now. Try again in a moment.");
});

/* ---------- the kitchen app ---------- */

test("owners get a quote from Settings; the restaurant's phone stands in for a missing one", async () => {
  const token = await login("975310");
  const [s, state] = await call("GET", "/kitchen/state", null, token);
  assert.equal(s, 200);
  assert.equal(state.doordash, true);

  const [st, q] = await call("POST", "/kitchen/doordash/quote", { address: "100 Main St, Tehachapi, CA 93561", phone: "", orderValue: 40 }, token);
  assert.equal(st, 200);
  assert.equal(q.fee, 9.75);
  assert.equal(calls.at(-1).body.dropoff_phone_number, "+16618221711");
  assert.equal(calls.at(-1).body.order_value, 4000);
});

test("the quote checks the address and the order value before asking DoorDash", async () => {
  const token = await login("975310");
  let [st, r] = await call("POST", "/kitchen/doordash/quote", { address: "Main", orderValue: 40 }, token);
  assert.equal(st, 400);
  assert.match(r.error, /full delivery address/);
  [st, r] = await call("POST", "/kitchen/doordash/quote", { address: "100 Main St, Tehachapi, CA", orderValue: 0 }, token);
  assert.equal(st, 400);
  assert.match(r.error, /order's value/);
  assert.equal(calls.length, 0);
});

test("the kitchen view (staff PIN) can't ask DoorDash", async () => {
  const token = await login("246810");
  const [st] = await call("POST", "/kitchen/doordash/quote", { address: "100 Main St, Tehachapi, CA", orderValue: 40 }, token);
  assert.equal(st, 403);
  assert.equal(calls.length, 0);
});

test("without the DoorDash keys (the live site) there's no DoorDash in Settings", async () => {
  for (const k of Object.keys(KEYS)) delete env[k];
  const token = await login("975310");
  const [, state] = await call("GET", "/kitchen/state", null, token);
  assert.equal(state.doordash, false);
  const [st, r] = await call("POST", "/kitchen/doordash/quote", { address: "100 Main St, Tehachapi, CA", orderValue: 40 }, token);
  assert.equal(st, 400);
  assert.match(r.error, /keys aren't saved/);
  assert.equal(calls.length, 0);
});

nodeTest("pasted keys: spaces and quotes around them are ignored", async () => {
  const now = new Date("2026-12-02T01:00:00Z");
  const messy = { DOORDASH_DEVELOPER_ID: ` ${DEV}\n`, DOORDASH_KEY_ID: `"${KID}"`, DOORDASH_SIGNING_SECRET: ` ${SECRET} \n` };
  assert.equal(await doordashToken(messy, now), await doordashToken(KEYS, now));
  assert.deepEqual(keyShapes(messy), []);
});

nodeTest("a key in the wrong box is named, without showing it", () => {
  const swapped = keyShapes({ DOORDASH_DEVELOPER_ID: DEV, DOORDASH_KEY_ID: SECRET, DOORDASH_SIGNING_SECRET: KID });
  assert.equal(swapped.length, 2);
  assert.match(swapped[0], /DOORDASH_KEY_ID doesn't look like a key ID \(43 characters/);
  assert.match(swapped[1], /DOORDASH_SIGNING_SECRET looks like an ID/);
  assert.ok(!swapped.join(" ").includes(SECRET) && !swapped.join(" ").includes(KID));
});

nodeTest("a signing secret with characters it can't have says so, and DoorDash isn't asked", async () => {
  const r = await deliveryQuote({ ...KEYS, DOORDASH_SIGNING_SECRET: "not a secret!!" }, { address: "100 Main St, Tehachapi, CA", phone: "+16618221711", orderValue: 40 });
  assert.match(r.error, /isn't a signing secret/);
  assert.equal(calls.length, 0);
});

nodeTest("address suggestions are US street addresses, written for mail", () => {
  assert.equal(addressLabel({ countrycode: "US", housenumber: "209", street: "South Green Street", city: "Tehachapi", state: "California", postcode: "93561" }), "209 South Green Street, Tehachapi, CA 93561");
  assert.equal(addressLabel({ countrycode: "US", street: "Highline Road", town: "Golden Hills", state: "California" }), "Highline Road, Golden Hills, CA");
  assert.equal(addressLabel({ countrycode: "US", name: "Tehachapi", type: "city", state: "California" }), "");
  assert.equal(addressLabel({ countrycode: "CA", housenumber: "1", street: "Main St", city: "Toronto" }), "");
});

test("owners get address suggestions while typing, near Tehachapi first", async () => {
  photon = { features: [
    { properties: { countrycode: "US", housenumber: "100", street: "West Tehachapi Boulevard", city: "Tehachapi", state: "California", postcode: "93561" } },
    { properties: { countrycode: "US", housenumber: "100", street: "West Tehachapi Boulevard", city: "Tehachapi", state: "California", postcode: "93561" } },
    { properties: { countrycode: "US", name: "Tehachapi", type: "city", state: "California" } },
  ] };
  const token = await login("975310");
  let [st, r] = await call("GET", "/kitchen/address?q=" + encodeURIComponent("100 W Teh"), null, token);
  assert.equal(st, 200);
  assert.deepEqual(r.suggestions, ["100 West Tehachapi Boulevard, Tehachapi, CA 93561"]);
  assert.equal(calls.at(-1).q, "100 W Teh");
  [st, r] = await call("GET", "/kitchen/address?q=10", null, token);
  assert.deepEqual(r.suggestions, []); // too little typed: Photon isn't asked
  assert.equal(calls.length, 1);
  const staff = await login("246810");
  [st] = await call("GET", "/kitchen/address?q=100%20Main", null, staff);
  assert.equal(st, 403);
});
