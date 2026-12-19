/*
 * Makes the New Year's giveaway media, in the olive wreath style:
 *   - the Reel: a 10-second 1080 × 1920 video (the giveaway post itself on
 *     Facebook and Instagram), drawn frame by frame (Playwright) and joined
 *     into an MP4 (ffmpeg) with a silent sound track, so music can be added
 *     in the app
 *   - the story pictures (1080 × 1920), one for each reminder day
 * Run from site/ (needs ffmpeg on PATH, or FFMPEG=path\to\ffmpeg.exe):
 *
 *   node scripts/make-giveaway-media.mjs            (everything)
 *   node scripts/make-giveaway-media.mjs stories    (only the stories)
 *
 * Writes ../brand/social/giveaway/giveaway-reel.mp4 and story-*.png.
 * Words stay inside Instagram's safe area: clear of the top 250 px and the
 * bottom 340 px, where the app puts its own buttons and the caption.
 */
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "../brand/social/giveaway");
fs.mkdirSync(out, { recursive: true });
const dataUrl = (file, type) => `data:${type};base64,${fs.readFileSync(path.join(root, file)).toString("base64")}`;
const svg = (name) => dataUrl(`../brand/logo/svg/${name}.svg`, "image/svg+xml");
const LOGO = svg("perfetto-wide-no-tagline-dark-bg");
const only = process.argv[2];

const INK = "#0F0C0A", CREAM = "#F3EADC", GOLD = "#D3AE6B";
const base = `
  @font-face { font-family: Hanken; src: url(${dataUrl("src/assets/fonts/hanken-grotesk.woff2", "font/woff2")}); }
  @font-face { font-family: News; font-style: italic; src: url(${dataUrl("src/assets/fonts/newsreader-italic.woff2", "font/woff2")}); }
  @font-face { font-family: News; font-style: normal; src: url(${dataUrl("src/assets/fonts/newsreader-roman.woff2", "font/woff2")}); }
  * { margin: 0; box-sizing: border-box; }
  body { width: 1080px; height: 1920px; overflow: hidden; position: relative; font-family: Hanken, sans-serif; color: ${CREAM};
    background: radial-gradient(ellipse at 50% 42%, #221b16 0%, ${INK} 68%); }
  .frame { position: absolute; inset: 44px; border: 2px solid ${GOLD}; opacity: .5; border-radius: 6px; }
  .col { position: absolute; left: 0; right: 0; top: 250px; bottom: 340px; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 0 100px; }
  .kicker { font-size: 30px; font-weight: 600; letter-spacing: .28em; text-transform: uppercase; color: ${GOLD}; }
  h1 { font-family: News; font-weight: 400; line-height: 1.02; letter-spacing: -.01em; }
  em { font-style: italic; color: ${GOLD}; }
  .small { font-size: 32px; letter-spacing: .04em; line-height: 1.5; }
  .rule { width: 110px; height: 2px; background: ${GOLD}; }
  .spark { position: absolute; color: ${GOLD}; line-height: 1; }
  .card { width: 560px; height: 352px; border-radius: 30px; background: linear-gradient(150deg, #2c231c, #130f0b); position: relative;
    box-shadow: 0 0 90px rgb(211 174 107 / .25), 0 26px 56px rgb(0 0 0 / .6); display: flex; flex-direction: column; align-items: center; justify-content: center; }
  .card::before { content: ""; position: absolute; inset: 16px; border: 1.5px solid ${GOLD}; border-radius: 18px; opacity: .75; }
  .card img { width: 350px; }
  .card .gc { display: flex; align-items: baseline; gap: 20px; margin-top: 8px; }
  .card .gc span:first-child { font-size: 22px; font-weight: 600; letter-spacing: .32em; color: ${GOLD}; }
  .card .gc span:last-child { font-family: News; font-style: italic; font-size: 60px; }
  .step { display: flex; align-items: center; gap: 22px; }
  .step b { width: 70px; height: 70px; border-radius: 50%; border: 2px solid ${GOLD}; color: ${GOLD}; font: 400 40px News, serif; display: flex; align-items: center; justify-content: center; }
  .step span { font-size: 44px; }
`;
const card = (style = "") => `<div class="card" style="${style}"><img src="${LOGO}"><div class="gc"><span>GIFT CARD</span><span>$50</span></div></div>`;

// ---------- Stories ----------
// Each one sends people to the pinned post, where entries count
const story = ({ kicker, head, sub, cardScale = 0.8 }) => `<body><div class="frame"></div>
  ${[[120, 330, 40, .8], [910, 420, 30, .6], [150, 1300, 26, .5], [890, 1240, 44, .85]].map(([x, y, s, o]) => `<div class="spark" style="left:${x}px;top:${y}px;font-size:${s}px;opacity:${o}">✦</div>`).join("")}
  <div class="col">
    <img src="${LOGO}" style="width:360px;margin-bottom:60px">
    <div class="kicker" style="margin-bottom:26px">${kicker}</div>
    <h1 style="font-size:124px">${head}</h1>
    ${sub ? `<div class="small" style="margin-top:34px;color:rgb(243 234 220 / .8)">${sub}</div>` : ""}
    <div style="margin:64px 0 60px;transform:rotate(-5deg) scale(${cardScale})">${card()}</div>
    <div class="rule" style="margin-bottom:34px"></div>
    <div class="small" style="color:${CREAM}">Enter on our <em>pinned giveaway post</em></div>
    <div class="small" style="margin-top:6px;color:rgb(243 234 220 / .6);font-size:28px">Follow us + comment · Win a $50 gift card</div>
  </div></body>`;
const stories = {
  "story-1-dec-22-giveaway-on": story({ kicker: "New Year's giveaway", head: `Win a <em>$50</em><br>gift card`, sub: "Entries close Dec 31 at 11:59 PM" }),
  "story-2-dec-24-merry-christmas": story({ kicker: "From our family to yours", head: `Merry<br><em>Christmas!</em>`, sub: "There's still time to win<br>a $50 gift card" }),
  "story-3-dec-27-entries-rolling-in": story({ kicker: "Thank you, Tehachapi", head: `Entries are<br><em>rolling in!</em>`, sub: "Haven't entered yet? It only takes a minute" }),
  "story-4-dec-29-three-days-left": story({ kicker: "Giveaway ends Dec 31", head: `<em>3 days</em><br>left`, sub: "to win a $50 Perfetto gift card" }),
  "story-5-dec-31-last-day": story({ kicker: "New Year's Eve", head: `Last day<br>to <em>enter!</em>`, sub: "Entries close tonight at 11:59 PM" }),
  "story-6-dec-31-hours-left": story({ kicker: "Almost time", head: `Hours <em>left!</em>`, sub: "Entries close at midnight.<br>Winner announced at noon tomorrow" }),
};

// ---------- The Reel ----------
// CSS animations, all paused; each frame sets every animation's clock, so frames come out the same every run
const sparks = [[110, 300, 46], [930, 360, 34], [170, 760, 24], [900, 820, 50], [120, 1250, 30], [940, 1330, 26], [520, 250, 22], [300, 1500, 20], [780, 1520, 34]]
  .map(([x, y, s], i) => `<div class="spark tw" style="left:${x}px;top:${y}px;font-size:${s}px;animation-delay:${-i * 370}ms">✦</div>`).join("");
const burst = Array.from({ length: 14 }, (_, i) => {
  const a = (i / 14) * Math.PI * 2, r = 330 + (i % 3) * 60;
  return `<div class="spark bu" style="left:${540 + Math.cos(a) * r - 15}px;top:${1050 + Math.sin(a) * r * 0.55}px;font-size:${24 + (i % 4) * 10}px"></div>`;
}).join("").replaceAll("></div>", ">✦</div>");
const reel = `<body><div class="frame"></div>${sparks}${burst}
  <style>
    .in { opacity: 0; animation: up 800ms cubic-bezier(.2,.8,.2,1) both; }
    @keyframes up { from { opacity: 0; transform: translateY(50px); } to { opacity: 1; transform: none; } }
    .tw { animation: tw 2600ms ease-in-out infinite; }
    @keyframes tw { 0%,100% { opacity: .25; transform: scale(.7); } 50% { opacity: 1; transform: scale(1.1); } }
    .fly { animation: fly 1100ms cubic-bezier(.2,1.1,.3,1) 1200ms both, bob 3000ms ease-in-out 2300ms infinite; }
    @keyframes fly { from { opacity: 0; transform: translateY(420px) rotate(18deg) scale(.5); } to { opacity: 1; transform: rotate(-5deg) scale(1); } }
    @keyframes bob { 0%,100% { transform: rotate(-5deg) translateY(0); } 50% { transform: rotate(-3deg) translateY(-14px); } }
    .glow { animation: glow 1800ms ease-in-out 2300ms infinite; }
    @keyframes glow { 0%,100% { text-shadow: 0 0 0 rgb(211 174 107 / 0); } 50% { text-shadow: 0 0 40px rgb(211 174 107 / .8); } }
    .bu { opacity: 0; animation: bu 1400ms ease-out 5900ms both; }
    @keyframes bu { 0% { opacity: 0; transform: scale(0); } 30% { opacity: 1; transform: scale(1.3); } 100% { opacity: 0; transform: scale(.6) translateY(-40px); } }
  </style>
  <div class="col" style="justify-content:flex-start;padding-top:10px">
    <img src="${LOGO}" style="width:330px">
    <div class="kicker in" style="margin-top:44px;animation-delay:0ms">New Year's giveaway</div>
    <h1 class="in" style="font-size:150px;margin-top:20px;animation-delay:150ms">Win a <em class="glow">$50</em></h1>
    <h1 class="in" style="font-size:150px;animation-delay:450ms">gift card</h1>
    <div class="fly" style="margin:56px 0 64px">${card()}</div>
    <div class="kicker in" style="font-size:28px;animation-delay:3100ms">How to enter</div>
    <div style="display:flex;flex-direction:column;gap:22px;align-items:flex-start;margin-top:30px">
      <div class="step in" style="animation-delay:3500ms"><b>1</b><span>Follow us</span></div>
      <div class="step in" style="animation-delay:4000ms"><b>2</b><span>Comment on this post</span></div>
    </div>
    <div class="small in" style="margin-top:30px;color:${GOLD};animation-delay:4600ms">✦ Bonus entries in the caption ✦</div>
    <div class="rule in" style="margin-top:40px;animation-delay:5400ms"></div>
    <div class="small in" style="margin-top:30px;animation-delay:5700ms">Ends Dec 31 · Winner announced<br>at noon on New Year's Day</div>
  </div></body>`;

const FPS = 30, SECONDS = 10;
const ffmpeg = process.env.FFMPEG || "ffmpeg";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
const ready = async () => {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
};

for (const [name, body] of Object.entries(stories)) {
  await page.setContent(`<!doctype html><html><head><style>${base}</style></head>${body}</html>`);
  await ready();
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  console.log(`Wrote brand/social/giveaway/${name}.png`);
}

if (only !== "stories") {
  await page.setContent(`<!doctype html><html><head><style>${base}</style></head>${reel}</html>`);
  await ready();
  await page.evaluate(() => document.getAnimations().forEach((a) => a.pause()));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giveaway-reel-"));
  for (let i = 0; i < FPS * SECONDS; i++) {
    await page.evaluate((ms) => document.getAnimations().forEach((a) => { a.currentTime = ms; }), (i * 1000) / FPS);
    await page.screenshot({ path: path.join(dir, `f${String(i).padStart(4, "0")}.png`) });
  }
  // A still of the last frame, for checking and for the Reel's cover
  fs.copyFileSync(path.join(dir, `f${String(FPS * SECONDS - 1).padStart(4, "0")}.png`), path.join(out, "giveaway-reel-cover.png"));
  execFileSync(ffmpeg, ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", path.join(dir, "f%04d.png"),
    "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-shortest",
    "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p", "-crf", "18", "-r", String(FPS),
    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", path.join(out, "giveaway-reel.mp4")]);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log("Wrote brand/social/giveaway/giveaway-reel.mp4 and giveaway-reel-cover.png");
}
await browser.close();
