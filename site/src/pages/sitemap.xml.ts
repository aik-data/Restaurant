/* sitemap.xml: the pages search engines should know about. Add new pages here. */
import type { APIRoute } from "astro";
import { asset } from "@/lib/utils";

const PAGES = ["", "pickup", "reserve", "order", "events", "gift-cards", "join", "privacy", "terms"];

export const GET: APIRoute = ({ site }) => {
  const urls = PAGES.map((p) => `  <url><loc>${new URL(asset(p), site).href}</loc></url>`).join("\n");
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`, {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
};
