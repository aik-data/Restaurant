/*
 * Makes the website's share picture (the preview shown when a link is sent
 * in a text or posted on Facebook) and its home-screen icon, from HTML with
 * the site's own fonts and photo. Run again after changing the photo:
 *
 *   node scripts/make-icons.mjs
 *
 * Writes src/assets/img/share.jpg (1200 × 630) and public/apple-touch-icon.png (180 × 180).
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataUrl = (file, type) => `data:${type};base64,${fs.readFileSync(path.join(root, file)).toString("base64")}`;
const fonts = `
  @font-face { font-family: Newsreader; font-style: normal; src: url(${dataUrl("src/assets/fonts/newsreader-roman.woff2", "font/woff2")}); }
  @font-face { font-family: Newsreader; font-style: italic; src: url(${dataUrl("src/assets/fonts/newsreader-italic.woff2", "font/woff2")}); }
  @font-face { font-family: Hanken; src: url(${dataUrl("src/assets/fonts/hanken-grotesk.woff2", "font/woff2")}); }
  * { margin: 0; box-sizing: border-box; }
  html, body { background: #0F0C0A; }`;

const share = `<!doctype html><html><head><style>${fonts}
  body { width: 1200px; height: 630px; position: relative; overflow: hidden; color: #F3EADC; font-family: Hanken, sans-serif; }
  .photo { position: absolute; inset: 0; background: url(${dataUrl("src/assets/img/hero-pasta.jpg", "image/jpeg")}) 70% 50% / cover; }
  .shade { position: absolute; inset: 0; background: linear-gradient(90deg, rgb(15 12 10 / .94) 0%, rgb(15 12 10 / .82) 42%, rgb(15 12 10 / .25) 75%, rgb(15 12 10 / .1) 100%); }
  .text { position: absolute; left: 80px; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; width: 640px; }
  .kicker { font-size: 21px; font-weight: 600; letter-spacing: .26em; text-transform: uppercase; color: #D3AE6B; }
  h1 { font-family: Newsreader, serif; font-style: italic; font-weight: 400; font-size: 168px; line-height: .95; margin: 18px 0 22px -6px; letter-spacing: -.01em; }
  p { font-size: 30px; line-height: 1.4; color: rgb(243 234 220 / .86); }
  .rule { width: 72px; height: 2px; background: #D3AE6B; margin: 34px 0 26px; }
  .small { font-size: 23px; letter-spacing: .04em; color: rgb(243 234 220 / .7); }
</style></head><body>
  <div class="photo"></div><div class="shade"></div>
  <div class="text">
    <div class="kicker">Italian Restaurant</div>
    <h1>Perfetto</h1>
    <p>Homemade pasta, dinner, catering<br>and private events</p>
    <div class="rule"></div>
    <div class="small">209 S Green St · Downtown Tehachapi · (661) 822-1711</div>
  </div>
</body></html>`;

const icon = `<!doctype html><html><head><style>${fonts}
  body { width: 180px; height: 180px; display: grid; place-items: center; background: radial-gradient(circle at 50% 35%, #2A2019, #0F0C0A 75%); }
  span { font-family: Newsreader, serif; font-style: italic; font-size: 150px; line-height: 1; color: #D3AE6B; transform: translate(4px, -4px); }
</style></head><body><span>P</span></body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(share);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: path.join(root, "src/assets/img/share.jpg"), type: "jpeg", quality: 90 });
await page.setViewportSize({ width: 180, height: 180 });
await page.setContent(icon);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: path.join(root, "public/apple-touch-icon.png") });
await browser.close();
console.log("Wrote src/assets/img/share.jpg and public/apple-touch-icon.png");
