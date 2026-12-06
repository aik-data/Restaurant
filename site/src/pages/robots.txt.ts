/* robots.txt: lets search engines in and points them to the sitemap. The kitchen
   app, the print menu and the personal pages from our emails carry their own
   "noindex" tag (Layout.astro index={false}). */
import type { APIRoute } from "astro";
import { asset } from "@/lib/utils";

export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *\nAllow: /\n\nSitemap: ${new URL(asset("sitemap.xml"), site).href}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
