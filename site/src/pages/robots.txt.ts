/* robots.txt: lets search engines in and points them to the sitemap. The kitchen
   app, the print menu and the personal pages from our emails carry their own
   "noindex" tag (Layout.astro index={false}). The sandbox copy (lib/sandbox.ts) keeps
   every search engine out. */
import type { APIRoute } from "astro";
import { asset } from "@/lib/utils";
import { SANDBOX } from "@/lib/sandbox";

export const GET: APIRoute = ({ site }) =>
  new Response(SANDBOX ? "User-agent: *\nDisallow: /\n" : `User-agent: *\nAllow: /\n\nSitemap: ${new URL(asset("sitemap.xml"), site).href}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
