/*
 * Makes the website's share picture: the preview shown when a link is sent
 * in a text or posted on Facebook. The olive wreath logo (from the brand kit)
 * over the pasta photo, with the site's own fonts. Run again after changing
 * the photo or the logo:
 *
 *   node scripts/make-share-image.mjs
 *
 * Writes src/assets/img/share.jpg (1200 × 630).
 *
 * The phone home-screen icon (public/apple-touch-icon.png) is no longer made
 * here: it's the brand kit's brand/web-icons/apple-touch-icon.png, copied as is.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataUrl = (file, type) => `data:${type};base64,${fs.readFileSync(path.join(root, file)).toString("base64")}`;
// "Perfetto" between two olive sprigs: cream name, gold leaves, for dark backgrounds
const logo = dataUrl("../brand/logo/svg/perfetto-wide-no-tagline-dark-bg.svg", "image/svg+xml");
const fonts = `
  @font-face { font-family: Hanken; src: url(${dataUrl("src/assets/fonts/hanken-grotesk.woff2", "font/woff2")}); }
  * { margin: 0; box-sizing: border-box; }
  html, body { background: #0F0C0A; }`;

const share = `<!doctype html><html><head><style>${fonts}
  body { width: 1200px; height: 630px; position: relative; overflow: hidden; color: #F3EADC; font-family: Hanken, sans-serif; }
  .photo { position: absolute; inset: 0; background: url(${dataUrl("src/assets/img/hero-pasta.jpg", "image/jpeg")}) 70% 50% / cover; }
  .shade { position: absolute; inset: 0; background: linear-gradient(90deg, rgb(15 12 10 / .95) 0%, rgb(15 12 10 / .86) 46%, rgb(15 12 10 / .3) 78%, rgb(15 12 10 / .12) 100%); }
  .text { position: absolute; left: 72px; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; align-items: center; width: 620px; text-align: center; }
  .kicker { font-size: 21px; font-weight: 600; letter-spacing: .26em; text-transform: uppercase; color: #D3AE6B; }
  .logo { display: block; width: 600px; height: auto; margin: 14px 0 18px; }
  p { font-size: 29px; line-height: 1.4; color: rgb(243 234 220 / .86); }
  .rule { width: 72px; height: 2px; background: #D3AE6B; margin: 30px 0 24px; }
  .small { font-size: 22px; letter-spacing: .04em; color: rgb(243 234 220 / .7); }
</style></head><body>
  <div class="photo"></div><div class="shade"></div>
  <div class="text">
    <div class="kicker">Italian Restaurant</div>
    <img class="logo" src="${logo}" alt="">
    <p>Homemade pasta, dinner, catering<br>and private events</p>
    <div class="rule"></div>
    <div class="small">209 S Green St · Downtown Tehachapi · (661) 822-1711</div>
  </div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(share);
await page.evaluate(() => document.fonts.ready);
await page.locator("img.logo").evaluate((img) => img.decode());
await page.screenshot({ path: path.join(root, "src/assets/img/share.jpg"), type: "jpeg", quality: 90 });
await browser.close();
console.log("Wrote src/assets/img/share.jpg");
