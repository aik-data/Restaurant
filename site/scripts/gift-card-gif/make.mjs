/*
 * Makes the gift card email's animation, public/email/gift-card.gif, from envelope.html:
 * a picture of each frame (Playwright), then one GIF with its own colors (ffmpeg).
 *   node scripts/gift-card-gif/make.mjs     (needs ffmpeg)
 * The GIF plays once and stays on its last frame: the card out of its envelope.
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "../../public/email/gift-card.gif");
const FPS = 12, SECONDS = 4.4, HOLD = 1.5, SCALE = Number(process.env.GIF_SCALE || 1.5);
const dir = mkdtempSync(join(tmpdir(), "gift-gif-"));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 560, height: 380 }, deviceScaleFactor: SCALE });
await page.goto(pathToFileURL(join(here, "envelope.html")).href);
await page.evaluate(() => document.fonts.ready);
const frames = Math.round(SECONDS * FPS);
for (let i = 0; i <= frames + Math.round(HOLD * FPS); i++) {
  const t = Math.min(i, frames) / FPS;
  await page.evaluate((t) => window.render(t), t);
  await page.locator("#stage").screenshot({ path: join(dir, `f${String(i).padStart(3, "0")}.png`) });
}
await browser.close();
const w = Math.round(560 * SCALE);
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(dir, "f%03d.png"),
  "-filter_complex", `[0:v]scale=${w}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
  "-loop", "-1", out]);
rmSync(dir, { recursive: true, force: true });
console.log(`${out}: ${(statSync(out).size / 1024).toFixed(0)} KB`);
