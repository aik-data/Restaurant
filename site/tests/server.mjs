/*
 * Test servers for the browser tests (started by playwright.config.ts):
 *   :8788  the test build (dist-test, forms send to the Worker below), at /Restaurant/ like GitHub Pages
 *   :8789  a copy built with no email backend (dist-nomail, forms in preview mode)
 *   :8787  the real email Worker (worker/src/index.js) with a fake email service:
 *          emails are kept in memory instead of sent. GET /__sent lists them,
 *          POST /__reset clears them.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../../worker/src/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const sent = [];

// The Worker sends email with fetch(); keep the messages instead
globalThis.fetch = async (_url, opts) => {
  sent.push(JSON.parse(opts.body));
  return new Response('{"id":"test"}', { status: 200, headers: { "Content-Type": "application/json" } });
};
const env = {
  RESEND_API_KEY: "re_test",
  CATERING_TO_EMAIL: "owners@example.com",
  CATERING_FROM_EMAIL: "Perfetto Catering <catering@example.com>",
  ALLOWED_ORIGINS: "http://localhost:8788",
};

http
  .createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.url === "/__sent") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(sent));
    }
    if (req.url === "/__reset") {
      sent.length = 0;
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

const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2", ".xml": "application/xml", ".txt": "text/plain" };
function site(root, port) {
  http
    .createServer((req, res) => {
      const u = new URL(req.url, "http://localhost");
      if (!u.pathname.startsWith("/Restaurant")) {
        res.writeHead(302, { Location: "/Restaurant/" });
        return res.end();
      }
      let rel = decodeURIComponent(u.pathname.slice("/Restaurant".length)) || "/";
      if (rel.endsWith("/")) rel += "index.html";
      // "/order" serves order.html, as GitHub Pages and Cloudflare do
      if (!path.extname(rel) && fs.existsSync(path.join(root, rel + ".html"))) rel += ".html";
      const file = path.join(root, rel);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(fs.existsSync(path.join(root, "404.html")) ? fs.readFileSync(path.join(root, "404.html")) : "not found");
      }
      res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
      res.end(fs.readFileSync(file));
    })
    .listen(port, () => console.log(`serving ${path.basename(root)} on :${port}`));
}
site(path.resolve(here, "../dist-test"), 8788);
site(path.resolve(here, "../dist-nomail"), 8789);
