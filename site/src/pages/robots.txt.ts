/* robots.txt: lets search engines in and points them to the sitemap. While the
   site is in preview, the "noindex" tag in Layout.astro keeps it out of results.
   Search engines only read robots.txt at the root of a domain, so this starts
   counting once the site is on its own domain. */
import type { APIRoute } from "astro";
import { asset } from "@/lib/utils";

export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *\nAllow: /\n\nSitemap: ${new URL(asset("sitemap.xml"), site).href}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
