/* The kitchen app's web app manifest: name, icons and colors for "Add to Home Screen". */
import type { APIRoute } from "astro";
import { asset } from "@/lib/utils";

export const GET: APIRoute = () =>
  new Response(
    JSON.stringify(
      {
        name: "Perfetto Kitchen",
        short_name: "Kitchen",
        description: "Tonight's orders, sold-out dishes, holiday hours and the website notice for Perfetto Italian Restaurant.",
        id: asset("kitchen"),
        start_url: asset("kitchen"),
        scope: asset("kitchen"),
        display: "standalone",
        orientation: "portrait",
        background_color: "#F5EEE3",
        theme_color: "#F5EEE3",
        icons: [
          { src: asset("icons/kitchen-192.png"), sizes: "192x192", type: "image/png", purpose: "any" },
          { src: asset("icons/kitchen-512.png"), sizes: "512x512", type: "image/png", purpose: "any" },
          { src: asset("icons/kitchen-maskable-512.png"), sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      null,
      2
    ),
    { headers: { "Content-Type": "application/manifest+json" } }
  );
