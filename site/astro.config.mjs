// Perfetto website: Astro + React islands + Tailwind.
// Published two ways from main: Cloudflare builds it for perfettotehachapi.com
// (wrangler.toml, npm run build:cloudflare), and GitHub Actions tests it and
// publishes the preview copy to GitHub Pages (.github/workflows/deploy-site.yml).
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
