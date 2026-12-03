// Perfetto website: Astro + React islands + Tailwind.
// Cloudflare builds and publishes it for perfettotehachapi.com from main
// (wrangler.toml, npm run build:cloudflare); GitHub Actions runs the tests
// (.github/workflows/test-site.yml). SITE_URL and BASE_PATH can build a copy
// for another address.
import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  site: process.env.SITE_URL || "https://perfettotehachapi.com",
  base: process.env.BASE_PATH || "/",
  build: { format: "file" }, // keeps the familiar order.html / events.html addresses
  integrations: [react()],
  vite: { plugins: [tailwindcss()] },
});
