/*
 * The website's /api address (site/edge/index.js): requests under /api/ go to
 * the order system with /api taken off, everything else is the built site.
 * Run with: npm run test:unit
 */
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import edge from "../../edge/index.js";
import worker from "../../../worker/src/index.js";
import { fakeD1, hasSqlite } from "../fake-d1.mjs";

const test = hasSqlite ? nodeTest : (name) => nodeTest(name, { skip: "needs Node 22.13+ (node:sqlite)" });
globalThis.fetch = async () => new Response('{"id":"x"}', { status: 200 }); // emails

const SITE = "https://perfettotehachapi.com";
const backend = {
  DB: hasSqlite ? fakeD1() : null,
  KITCHEN_PIN: "246810",
  RESEND_API_KEY: "re_test",
  CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
  ALLOWED_ORIGINS: SITE + ",https://www.perfettotehachapi.com",
  PICKUP_MODE: "test",
  TEST_NOW: "2026-12-01T23:00:00Z",
};
// The service binding: the real order system, and what it was asked
const seen = [];
const env = {
  API: { fetch: (req) => { seen.push(req); return worker.fetch(req, backend); } },
  ASSETS: { fetch: (req) => new Response("page " + new URL(req.url).pathname) },
};
const get = (path, headers = {}) => edge.fetch(new Request(SITE + path, { headers }), env);

test("pages are the built site; /api/... is the order system with /api taken off", async () => {
  assert.equal(await (await get("/order")).text(), "page /order");
  assert.equal(await (await get("/apiary")).text(), "page /apiary");
  const r = await get("/api/status", { "Sec-Fetch-Site": "same-origin" });
  assert.equal(r.status, 200);
  assert.equal(typeof (await r.json()).paused, "boolean");
  assert.equal(new URL(seen.at(-1).url).pathname, "/status");
});

test("same-site requests without an Origin are vouched for; other websites' are not", async () => {
  // A same-site GET from the kitchen app (browsers send no Origin): allowed through to the PIN check
  let r = await get("/api/kitchen/state", { "Sec-Fetch-Site": "same-origin" });
  assert.equal(r.status, 401);
  assert.equal(seen.at(-1).headers.get("Origin"), SITE);
  // From www, it's www
  r = await edge.fetch(new Request("https://www.perfettotehachapi.com/api/kitchen/state", { headers: { "Sec-Fetch-Site": "same-origin" } }), env);
  assert.equal(seen.at(-1).headers.get("Origin"), "https://www.perfettotehachapi.com");
  // Started by another website: no Origin added, so the order system refuses it
  r = await get("/api/kitchen/state", { "Sec-Fetch-Site": "cross-site" });
  assert.equal(r.status, 403);
  // Another website's own Origin is passed on as it is, and refused
  r = await get("/api/kitchen/state", { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" });
  assert.equal(r.status, 403);
  assert.equal(seen.at(-1).headers.get("Origin"), "https://evil.example");
});

test("a sent form keeps its body, method, query and the visitor's address", async () => {
  const r = await edge.fetch(
    new Request(SITE + "/api/pickup?x=1", {
      method: "POST",
      headers: { Origin: SITE, "Content-Type": "application/json", "CF-Connecting-IP": "9.9.9.9" },
      body: JSON.stringify({ pickupTime: "asap", items: [], name: "Maria" }),
    }),
    env
  );
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, "Please enter a phone number we can reach you at."); // it read the name and time
  const req = seen.at(-1);
  assert.equal(req.method, "POST");
  assert.equal(new URL(req.url).pathname + new URL(req.url).search, "/pickup?x=1");
  assert.equal(req.headers.get("CF-Connecting-IP"), "9.9.9.9");

  // POST /api is the catering and event forms' address (the backend's /)
  const c = await edge.fetch(new Request(SITE + "/api", { method: "POST", headers: { Origin: SITE, "Content-Type": "application/json" }, body: "{}" }), env);
  assert.equal(new URL(seen.at(-1).url).pathname, "/");
  assert.equal(c.status, 400);
});

test("if the order system can't be reached, a clear error instead of a broken page", async () => {
  const r = await edge.fetch(new Request(SITE + "/api/status"), { ...env, API: { fetch: () => Promise.reject(new Error("down")) } });
  assert.equal(r.status, 502);
  const body = await r.json();
  assert.match(body.error, /call us/);
  assert.equal(body.unreachable, true); // the kitchen app tries again in a few seconds
});
