/*
 * Makes the first Instagram posts: five 1080 × 1350 (4:5) graphics in the
 * olive wreath style, with no food photos (the website's food photos are
 * stock, so they stay off Instagram). Run from site/:
 *
 *   node scripts/make-instagram-posts.mjs
 *
 * Writes ../brand/social/instagram/01-gift-cards.png … 05-catering-events.png,
 * 06-follow-on-instagram.png (for Facebook: announces the Instagram account)
 * and 07-giveaway.png (the New Year's $50 gift card giveaway)
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "../brand/social/instagram");
fs.mkdirSync(out, { recursive: true });
const dataUrl = (file, type) => `data:${type};base64,${fs.readFileSync(path.join(root, file)).toString("base64")}`;
const svg = (name) => dataUrl(`../brand/logo/svg/${name}.svg`, "image/svg+xml");

const INK = "#0F0C0A", CREAM = "#F3EADC", GOLD = "#D3AE6B", RED = "#B5412C";
const base = `
  @font-face { font-family: Hanken; src: url(${dataUrl("src/assets/fonts/hanken-grotesk.woff2", "font/woff2")}); }
  @font-face { font-family: News; font-style: italic; src: url(${dataUrl("src/assets/fonts/newsreader-italic.woff2", "font/woff2")}); }
  @font-face { font-family: News; font-style: normal; src: url(${dataUrl("src/assets/fonts/newsreader-roman.woff2", "font/woff2")}); }
  * { margin: 0; box-sizing: border-box; }
  body { width: 1080px; height: 1350px; overflow: hidden; font-family: Hanken, sans-serif; position: relative; }
  .frame { position: absolute; inset: 44px; border: 2px solid; opacity: .55; pointer-events: none; }
  .col { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 0 120px; }
  .kicker { font-size: 28px; font-weight: 600; letter-spacing: .28em; text-transform: uppercase; color: ${GOLD}; }
  h1 { font-family: News; font-weight: 400; line-height: 1.04; letter-spacing: -.01em; }
  h1 em { font-style: italic; }
  .rule { width: 96px; height: 2px; background: ${GOLD}; }
  .small { font-size: 27px; letter-spacing: .05em; }
  .dark { background: radial-gradient(ellipse at 50% 38%, #1d1713 0%, ${INK} 70%); color: ${CREAM}; }
  .dark .frame { border-color: ${GOLD}; }
  .light { background: radial-gradient(ellipse at 50% 40%, #faf3e8 0%, ${CREAM} 72%); color: ${INK}; }
  .light .frame { border-color: #b8925a; }
`;

const posts = {
  // 1. Gift cards: the card in a red envelope, like the gift card email
  "01-gift-cards": `<body class="light"><div class="frame"></div><div class="col">
    <img src="${svg("perfetto-wide-no-tagline-light-bg")}" style="width:360px;margin-bottom:56px">
    <div style="position:relative;width:600px;height:400px;margin-bottom:64px">
      <div style="position:absolute;left:70px;top:0;width:460px;height:290px;border-radius:24px;background:#1b1612;box-shadow:0 18px 40px rgb(0 0 0 / .28);display:flex;flex-direction:column;align-items:center;justify-content:center">
        <div style="position:absolute;inset:14px;border:1.5px solid ${GOLD};border-radius:14px;opacity:.7"></div>
        <img src="${svg("perfetto-wide-no-tagline-dark-bg")}" style="width:330px;margin-top:-30px">
        <div style="font-size:20px;font-weight:600;letter-spacing:.32em;color:${GOLD};margin-top:14px">GIFT CARD</div>
      </div>
      <div style="position:absolute;left:0;bottom:0;width:600px;height:230px;border-radius:10px;background:linear-gradient(180deg,#c8513a,${RED});box-shadow:0 26px 50px rgb(80 20 10 / .3);overflow:hidden">
        <div style="position:absolute;left:0;top:0;width:0;height:0;border-left:300px solid transparent;border-right:300px solid transparent;border-top:120px solid rgb(0 0 0 / .14)"></div>
      </div>
    </div>
    <div class="kicker" style="margin-bottom:22px">Holiday gift cards</div>
    <h1 style="font-size:92px">Give dinner<br><em style="color:${RED}">at Perfetto.</em></h1>
    <div class="small" style="margin-top:34px;color:rgb(15 12 10 / .72);line-height:1.6">Emailed now or on the day you choose, with your note<br>Any amount, $10 to $500 · Never expires</div>
    <div class="rule" style="margin:40px 0 26px"></div>
    <div class="small" style="font-weight:600;letter-spacing:.2em;font-size:22px;color:#8a6a3c">BUY ONLINE AT</div>
    <div style="font-family:News;font-style:italic;font-size:44px;margin-top:6px">perfettotehachapi.com</div>
  </div></body>`,

  // 2. Holiday closure
  "02-holiday-closure": `<body class="dark"><div class="frame"></div><div class="col">
    <img src="${svg("perfetto-wide-no-tagline-dark-bg")}" style="width:380px;margin-bottom:90px">
    <div class="kicker" style="margin-bottom:34px">Closed for the holidays</div>
    <h1 style="font-size:132px;white-space:nowrap">Dec 20 – Jan 5</h1>
    <div class="small" style="margin-top:30px;color:rgb(243 234 220 / .72)">Sunday, December 20 through Tuesday, January 5</div>
    <div class="rule" style="margin:64px 0"></div>
    <h1 style="font-size:66px">We reopen <em style="color:${GOLD}">Wednesday, January 6</em></h1>
    <div class="small" style="margin-top:46px;color:rgb(243 234 220 / .72);line-height:1.6">Gift cards are still available online<br>at perfettotehachapi.com</div>
    <div style="font-family:News;font-style:italic;font-size:46px;margin-top:70px;color:${CREAM}">Buone feste!</div>
    <div class="small" style="margin-top:10px;color:rgb(243 234 220 / .6);font-size:24px">From our family to yours</div>
  </div></body>`,

  // 3. Made from scratch
  "03-from-scratch": `<body class="dark"><div class="frame"></div><div class="col">
    <img src="${svg("perfetto-seal-dark-bg")}" style="width:300px;margin-bottom:80px">
    <div class="kicker" style="margin-bottom:34px">Handcrafted Italian</div>
    <h1 style="font-size:104px">Everything made<br>from scratch.</h1>
    <h1 style="font-size:104px;margin-top:10px"><em style="color:${GOLD}">Pasta included.</em></h1>
    <div class="rule" style="margin:70px 0 40px"></div>
    <div class="small" style="color:rgb(243 234 220 / .72)">209 S Green St · Downtown Tehachapi</div>
  </div></body>`,

  // 4. Dinner hours
  "04-dinner-hours": `<body class="light"><div class="frame"></div><div class="col">
    <img src="${svg("perfetto-wide-no-tagline-light-bg")}" style="width:420px;margin-bottom:90px">
    <div class="kicker" style="color:#9a7642;margin-bottom:30px">Dinner</div>
    <h1 style="font-size:96px;white-space:nowrap">Tuesday – Saturday</h1>
    <h1 style="font-size:120px;margin-top:6px"><em style="color:${RED}">4:30 – 8 PM</em></h1>
    <div class="small" style="margin-top:34px;color:rgb(15 12 10 / .6)">Closed Sunday &amp; Monday</div>
    <div class="rule" style="margin:70px 0 44px"></div>
    <div class="small" style="color:rgb(15 12 10 / .78);line-height:1.7">Dine in, or order pickup online<br><span style="font-family:News;font-style:italic;font-size:44px;letter-spacing:0;color:${INK}">perfettotehachapi.com</span></div>
    <div class="small" style="margin-top:44px;color:rgb(15 12 10 / .6);font-size:25px">209 S Green St, Tehachapi · (661) 822-1711</div>
  </div></body>`,

  // 5. Catering and private events
  "05-catering-events": `<body class="dark"><div class="frame"></div><div class="col">
    <img src="${svg("perfetto-wide-no-tagline-dark-bg")}" style="width:380px;margin-bottom:96px">
    <div class="kicker" style="margin-bottom:34px">Let us cook for your crowd</div>
    <h1 style="font-size:116px">Catering &amp;<br><em style="color:${GOLD}">private events</em></h1>
    <div class="small" style="margin-top:50px;color:rgb(243 234 220 / .78);line-height:1.7">Office lunches · Birthdays · Showers<br>Rehearsal dinners · Holiday parties</div>
    <div class="rule" style="margin:64px 0 40px"></div>
    <div class="small" style="color:rgb(243 234 220 / .72);line-height:1.7">Request a quote at<br><span style="font-family:News;font-style:italic;font-size:44px;letter-spacing:0;color:${CREAM}">perfettotehachapi.com</span></div>
  </div></body>`,

  // 6. For Facebook: "We're on Instagram", a phone showing the profile with
  // posts 1–5. A function, so it's built after those five are written.
  "06-follow-on-instagram": () => {
    const tile = (n) => `<div style="aspect-ratio:4/5;background:url(data:image/png;base64,${fs.readFileSync(path.join(out, n)).toString("base64")}) center/cover"></div>`;
    const grid = ["02-holiday-closure", "01-gift-cards", "04-dinner-hours", "05-catering-events", "03-from-scratch"].map((n) => tile(`${n}.png`)).join("");
    // a plain outline camera glyph, drawn here, in gold
    const glyph = `<svg width="58" height="58" viewBox="0 0 24 24" fill="none" stroke="${GOLD}" stroke-width="1.7"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.1"/><circle cx="17.3" cy="6.7" r=".9" fill="${GOLD}" stroke="none"/></svg>`;
    return `<body class="dark"><div class="frame"></div>
    <div class="col" style="justify-content:flex-start;padding-top:110px">
      <img src="${svg("perfetto-wide-no-tagline-dark-bg")}" style="width:330px;margin-bottom:54px">
      <div style="display:flex;align-items:center;gap:20px;margin-bottom:26px">${glyph}<span class="kicker">We're on Instagram</span></div>
      <h1 style="font-size:96px"><em style="color:${GOLD}">@perfettotehachapi</em></h1>
      <div class="small" style="margin-top:26px;color:rgb(243 234 220 / .78);line-height:1.6">Specials, holiday hours and what's coming<br>out of the kitchen. Come follow along!</div>
    </div>
    <div style="position:absolute;left:50%;top:650px;width:540px;height:800px;margin-left:-270px;border-radius:64px 64px 0 0;background:#2a221c;padding:22px 22px 0;box-shadow:0 -10px 60px rgb(0 0 0 / .5)">
      <div style="height:100%;border-radius:46px 46px 0 0;background:#fff;overflow:hidden;font-family:Hanken,sans-serif;color:#111">
        <div style="display:flex;align-items:center;gap:22px;padding:40px 30px 22px">
          <img src="${svg("perfetto-seal-dark-bg")}" style="width:96px;height:96px;border-radius:50%;background:${INK}">
          <div style="text-align:left"><div style="font-size:25px;font-weight:700">perfettotehachapi</div>
            <div style="font-size:19px;color:#555;margin-top:4px">Perfetto Italian Restaurant</div>
            <div style="font-size:19px;margin-top:8px"><b>5</b> posts</div></div>
        </div>
        <div style="margin:0 30px 20px;padding:13px;border-radius:12px;background:#0095f6;color:#fff;font-size:21px;font-weight:700;text-align:center">Follow</div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:3px">${grid}</div>
      </div>
    </div></body>`;
  },

  // 7. New Year's giveaway ($50 gift card, drawn Jan 1): same picture on
  // Facebook and Instagram; the ways to enter differ, so they're in the captions
  "07-giveaway": () => {
    const spark = (x, y, s, o) => `<div style="position:absolute;left:${x}px;top:${y}px;font-size:${s}px;color:${GOLD};opacity:${o}">✦</div>`;
    const sparks = [[130, 520, 34, .8], [210, 720, 20, .5], [880, 500, 28, .7], [930, 690, 40, .85], [170, 640, 16, .4], [860, 610, 16, .45]].map((a) => spark(...a)).join("");
    const step = (n, t) => `<div style="display:flex;align-items:center;gap:18px"><div style="width:58px;height:58px;border-radius:50%;border:2px solid ${GOLD};color:${GOLD};font-family:News;font-size:34px;display:flex;align-items:center;justify-content:center">${n}</div><div style="font-size:34px;color:${CREAM}">${t}</div></div>`;
    return `<body class="dark"><div class="frame"></div>${sparks}<div class="col">
    <img src="${svg("perfetto-wide-no-tagline-dark-bg")}" style="width:320px;margin-bottom:46px">
    <div class="kicker" style="margin-bottom:22px">New Year's giveaway</div>
    <h1 style="font-size:104px">Win a <em style="color:${GOLD}">$50</em><br>gift card</h1>
    <div style="margin:50px 0 54px;width:470px;height:296px;border-radius:26px;background:linear-gradient(150deg,#2a211b,#141009);box-shadow:0 0 80px rgb(211 174 107 / .22),0 24px 50px rgb(0 0 0 / .6);position:relative;transform:rotate(-5deg);display:flex;flex-direction:column;align-items:center;justify-content:center">
      <div style="position:absolute;inset:14px;border:1.5px solid ${GOLD};border-radius:16px;opacity:.75"></div>
      <img src="${svg("perfetto-wide-no-tagline-dark-bg")}" style="width:300px">
      <div style="display:flex;align-items:baseline;gap:18px;margin-top:6px"><span style="font-size:19px;font-weight:600;letter-spacing:.32em;color:${GOLD}">GIFT CARD</span><span style="font-family:News;font-style:italic;font-size:50px;color:${CREAM}">$50</span></div>
    </div>
    <div class="kicker" style="font-size:24px;margin-bottom:26px">How to enter</div>
    <div style="display:flex;flex-direction:column;gap:18px;align-items:flex-start">${step(1, "Follow us")}${step(2, "Comment on this post")}</div>
    <div class="small" style="margin-top:28px;color:${GOLD}">✦ Bonus entries: see the caption ✦</div>
    <div class="rule" style="margin:36px 0 28px"></div>
    <div class="small" style="color:rgb(243 234 220 / .85)">Ends Dec 31 · Winner announced at noon on New Year's Day</div>
    <div style="font-size:19px;letter-spacing:.04em;margin-top:14px;color:rgb(243 234 220 / .5)">No purchase necessary. Full rules in the caption.</div>
  </div></body>`;
  },
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
for (const [name, make] of Object.entries(posts)) {
  const body = typeof make === "function" ? make() : make;
  await page.setContent(`<!doctype html><html><head><style>${base}</style></head>${body}</html>`);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  console.log(`Wrote brand/social/instagram/${name}.png`);
}
await browser.close();
