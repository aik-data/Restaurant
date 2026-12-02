// Perfetto website: Astro + React islands + Tailwind.
// GitHub Actions builds this into site/dist and publishes it to GitHub Pages
// (.github/workflows/deploy-site.yml) whenever site/ changes on main.
// The address comes from SITE_URL and BASE_PATH when they're set, so the same
// code builds for the GitHub Pages preview (the defaults below) and for the
// restaurant's own domain (Cloudflare sets SITE_URL=https://perfettotehachapi.com
// and BASE_PATH=/ in its build settings).
import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  site: process.env.SITE_URL || "https://aik-data.github.io",
  base: process.env.BASE_PATH || "/Restaurant",
  build: { format: "file" }, // keeps the familiar order.html / events.html addresses
  integrations: [react()],
  vite: { plugins: [tailwindcss()] },
});
