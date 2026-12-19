/* The kitchen app's web app manifest: name, icons and colors for "Add to Home Screen".
   The sandbox copy's app is "Kitchen SANDBOX", so it's never mixed up with the real one. */
import type { APIRoute } from "astro";
import { asset } from "@/lib/utils";
import { SANDBOX } from "@/lib/sandbox";

export const GET: APIRoute = () =>
  new Response(
    JSON.stringify(
      {
        name: SANDBOX ? "Perfetto Kitchen SANDBOX" : "Perfetto Kitchen",
        short_name: SANDBOX ? "Kitchen SANDBOX" : "Kitchen",
        description: "Tonight's orders, sold-out dishes, holiday hours and the website notice for Perfetto Italian Restaurant.",
        id: asset("kitchen"),
        start_url: asset("kitchen"),
        scope: asset("kitchen"),
        display: "standalone",
        orientation: "portrait",
        background_color: "#F5EEE3",
        theme_color: "#F5EEE3",
        icons: [
          { src: asset("icons/kitchen-192.png") + "?v=2", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: asset("icons/kitchen-512.png") + "?v=2", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: asset("icons/kitchen-maskable-512.png") + "?v=2", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      null,
      2
    ),
    { headers: { "Content-Type": "application/manifest+json" } }
  );
