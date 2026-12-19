/*
 * Makes the giveaway drawing wheel: fills the brand fonts and logos into
 * scripts/giveaway-wheel/wheel.html and writes one self-contained file that
 * opens by double-click, with no internet. Run from site/:
 *
 *   node scripts/make-giveaway-wheel.mjs
 *
 * Writes ../brand/giveaway/perfetto-giveaway-wheel.html
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataUrl = (file, type) => `data:${type};base64,${fs.readFileSync(path.join(root, file)).toString("base64")}`;
const fill = {
  __HANKEN__: dataUrl("src/assets/fonts/hanken-grotesk.woff2", "font/woff2"),
  __NEWS_ROMAN__: dataUrl("src/assets/fonts/newsreader-roman.woff2", "font/woff2"),
  __NEWS_ITALIC__: dataUrl("src/assets/fonts/newsreader-italic.woff2", "font/woff2"),
  __LOGO__: dataUrl("../brand/logo/svg/perfetto-wide-no-tagline-dark-bg.svg", "image/svg+xml"),
  __SEAL__: dataUrl("../brand/logo/svg/perfetto-seal-dark-bg.svg", "image/svg+xml"),
};
let html = fs.readFileSync(path.join(root, "scripts/giveaway-wheel/wheel.html"), "utf8");
for (const [key, value] of Object.entries(fill)) html = html.replaceAll(key, value);
const out = path.join(root, "../brand/giveaway/perfetto-giveaway-wheel.html");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log("Wrote brand/giveaway/perfetto-giveaway-wheel.html");
