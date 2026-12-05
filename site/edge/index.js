/*
 * The website's own address for the order system: perfettotehachapi.com/api/…
 * is handed to the backend Worker (worker/, "perfetto-catering") through a
 * Cloudflare service binding, so the site, the forms and the kitchen app all
 * talk to one address and no request leaves Cloudflare. Everything else is the
 * built site, served by Cloudflare as files (this script only runs for /api/*,
 * see run_worker_first in wrangler.toml).
 *
 *   /api                -> the backend's / (catering orders and event requests)
 *
 *   /api/pickup         -> the backend's /pickup
 *   /api/status         -> /status
 *   /api/kitchen/state  -> /kitchen/state
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    const target = new URL(url.pathname.slice(4) || "/", "https://perfetto-catering.internal");
    target.search = url.search;
    const forward = new Request(target, request); // same method, headers and body
    const headers = new Headers(forward.headers);
    // Browsers leave Origin off same-site GET requests; the backend only answers
    // listed websites, so say which one this is. Never for a request another
    // website started (Sec-Fetch-Site: cross-site), which keeps its own Origin or none.
    if (!headers.has("Origin") && request.headers.get("Sec-Fetch-Site") !== "cross-site") headers.set("Origin", url.origin);

    try {
      return await env.API.fetch(new Request(forward, { headers }));
    } catch (err) {
      // No answer at all (for a moment while an update goes live, say). "unreachable" tells the
      // kitchen app it's a blip to try again, not the order system saying no.
      console.error(`The order system didn't answer ${request.method} ${url.pathname}:`, err?.message || err);
      return new Response(JSON.stringify({ error: "The order system can't be reached right now. Please call us.", unreachable: true }), {
        status: 502,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }
  },
};
