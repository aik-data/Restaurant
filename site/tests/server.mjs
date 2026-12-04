/*
 * Test servers for the browser tests (started by playwright.config.ts):
 *   :8788  the test build (dist-test, forms send to the Worker below)
 *   :8789  a copy built with no email backend (dist-nomail, forms in preview mode)
 *   :8787  the real email Worker (worker/src/index.js) with a fake email service
 *          and an in-memory database: emails are kept instead of sent.
 *          GET /__sent lists them (GET /__pushes the notifications), POST /__reset clears them and the database,
 *          POST /__cron runs the Worker's 15-minute schedule (promo emails that are due),
 *          POST /__now {"now": ISO time} sets the Worker's clock (the browser
 *          tests set the page's clock to match). The kitchen app's staff PIN is 246810, the owner PIN 975310.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../../worker/src/index.js";
import { fakeD1 } from "./fake-d1.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const sent = [];
const pushes = [];

// The Worker sends email (Resend) and notifications (push services) with fetch(); keep them instead
globalThis.fetch = async (url, opts) => {
  if (!String(url).startsWith("https://api.resend.com")) {
    pushes.push({ url: String(url), bytes: opts.body?.length || 0 });
    return new Response("", { status: 201 });
  }
  const body = JSON.parse(opts.body);
  // Promo emails go in batches (an array); everything else one at a time
  if (Array.isArray(body)) {
    sent.push(...body);
    return new Response(JSON.stringify({ data: body.map(() => ({ id: "test" })) }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  sent.push(body);
  return new Response('{"id":"test"}', { status: 200, headers: { "Content-Type": "application/json" } });
};
const env = {
  RESEND_API_KEY: "re_test",
  CATERING_TO_EMAIL: "owners@example.com",
  CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
  ALLOWED_ORIGINS: "http://localhost:8788",
  DB: fakeD1(),
  KITCHEN_PIN: "246810",
  OWNER_PIN: "975310",
  PICKUP_MODE: "test",
  // The browser tests' stand-in for a phone's push service (kitchen.spec.ts): notifications to it are recorded at /__pushes
  PUSH_TEST_ORIGIN: "http://localhost:8787",
  // Links in emails point at the test site; no daily email limit (so promo emails don't wait out "dinner")
  SITE_URL: "http://localhost:8788",
  EMAILS_PER_DAY: "0",
};

http
  .createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.url === "/__sent") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(sent));
    }
    if (req.url === "/__pushes") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(pushes));
    }
    if (req.url === "/__reset") {
      sent.length = 0;
      pushes.length = 0;
      env.DB = fakeD1();
      delete env.TEST_NOW;
      res.writeHead(204);
      return res.end();
    }
    if (req.url === "/__cron") {
      const waiting = [];
      await worker.scheduled({}, env, { waitUntil: (p) => waiting.push(p) });
      await Promise.all(waiting);
      res.writeHead(204);
      return res.end();
    }
    if (req.url === "/__now") {
      env.TEST_NOW = JSON.parse(body || "{}").now;
      res.writeHead(204);
      return res.end();
    }
    const r = await worker.fetch(
      new Request("http://localhost:8787" + req.url, {
        method: req.method,
        headers: req.headers,
        body: ["GET", "HEAD", "OPTIONS"].includes(req.method) ? undefined : body,
      }),
      env
    );
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(await r.text());
  })
  .listen(8787);

// The headers Cloudflare adds (public/_headers), so the tests catch anything the
// security policy would block. The page may also call the test Worker; HTTPS-only rules are left out.
const headerRules = [];
for (const line of fs.readFileSync(path.resolve(here, "../public/_headers"), "utf8").split("\n")) {
  if (!line.trim() || line.trim().startsWith("#")) continue;
  if (!/^\s/.test(line)) headerRules.push({ pattern: line.trim(), headers: {} });
  else {
    const i = line.indexOf(":");
    headerRules.at(-1).headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
}
function headersFor(pathname) {
  const out = {};
  for (const r of headerRules) {
    if (r.pattern.endsWith("*") ? pathname.startsWith(r.pattern.slice(0, -1)) : pathname === r.pattern) Object.assign(out, r.headers);
  }
  delete out["Strict-Transport-Security"];
  if (out["Content-Security-Policy"]) {
    out["Content-Security-Policy"] = out["Content-Security-Policy"].replace("connect-src 'self'", "connect-src 'self' http://localhost:8787").replace(/;\s*upgrade-insecure-requests/, "");
  }
  return out;
}

const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2", ".xml": "application/xml", ".txt": "text/plain", ".webmanifest": "application/manifest+json" };
function site(root, port) {
  http
    .createServer((req, res) => {
      const u = new URL(req.url, "http://localhost");
      let rel = decodeURIComponent(u.pathname) || "/";
      if (rel.endsWith("/")) rel += "index.html";
      // "/order" serves order.html, as Cloudflare does
      if (!path.extname(rel) && fs.existsSync(path.join(root, rel + ".html"))) rel += ".html";
      const file = path.join(root, rel);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404, { ...headersFor(u.pathname), "Content-Type": "text/html; charset=utf-8" });
        return res.end(fs.existsSync(path.join(root, "404.html")) ? fs.readFileSync(path.join(root, "404.html")) : "not found");
      }
      res.writeHead(200, { ...headersFor(u.pathname), "Content-Type": types[path.extname(file)] || "application/octet-stream" });
      res.end(fs.readFileSync(file));
    })
    .listen(port, () => console.log(`serving ${path.basename(root)} on :${port}`));
}
site(path.resolve(here, "../dist-test"), 8788);
site(path.resolve(here, "../dist-nomail"), 8789);
