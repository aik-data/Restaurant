/* Home page: hero, live status, dish band, menu, reviews, phone action bar, phone menu. */
import { test, expect, resetEmails, setNow, PRICES } from "./helpers";

const MONDAY_NOON = "2026-11-30T20:00:00Z"; // closed: catering and private parties first
const TUESDAY_5PM = "2026-12-02T01:00:00Z"; // taking pickup orders: pickup first

test("hero: first photo, notice, live status, and the slideshow", async ({ page }, info) => {
  await page.goto("");
  await expect(page.locator(".hero-slide").first()).toHaveClass(/is-active/);
  await expect(page.locator("#hero h1")).toContainText("Homemade Italian");
  await expect(page.locator("[data-open-status]").first()).toHaveText(/Open now|Opening tonight|Closed (today|for tonight)/);
  await expect(page.locator("[data-open-status]").first()).toHaveAttribute("data-state", /open|soon|closed/);
  await expect(page.getByRole("link", { name: /Now booking holiday parties/ })).toHaveAttribute("href", /\/order$/);

  // The other photos load after the first, then the dots switch photos (desktop only)
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>(".hero-slide img")].every((i) => !!i.currentSrc))).toBe(true);
  if (info.project.name === "desktop") {
    await page.getByRole("button", { name: "Show photo 3 of 4" }).click();
    await expect(page.locator(".hero-slide").nth(2)).toHaveClass(/is-active/);
    await expect(page.getByRole("button", { name: "Show photo 3 of 4" })).toHaveAttribute("aria-current", "true");
  }
});

test("dish band drifts while on screen and pauses off screen", async ({ page }) => {
  await page.goto("");
  const state = () => page.evaluate(() => document.querySelector(".band-track")!.getAnimations()[0]?.playState);
  await page.locator("[data-band]").scrollIntoViewIfNeeded();
  await expect.poll(state).toBe("running");
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(state).toBe("paused");
});

test("menu tabs, prices and vegetarian marks", async ({ page }) => {
  await page.goto("");
  await page.locator("#menu").scrollIntoViewIfNeeded();
  // the menu loads when it scrolls into view: wait until it's ready for taps
  await expect(page.locator('astro-island[component-url*="MenuBoard"]')).not.toHaveAttribute("ssr", /.*/);
  await page.getByRole("tab", { name: "Pasta" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel).toContainText("Bolognese Lasagna");
  await expect(panel).toContainText("$26");
  await expect(panel.getByText("(vegetarian)")).toHaveCount(5);
  await page.getByRole("tab", { name: "Drinks" }).click();
  await expect(page.getByRole("tabpanel")).toContainText("Glass $9 · Bottle $34");
  await expect(page.getByRole("link", { name: /leave one on Google/ })).toHaveAttribute("href", /google\.com\/maps/);
});

test("search engines get the menu as structured data", async ({ page }) => {
  await page.goto("");
  const ld = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent()) ?? "{}");
  expect(ld["@type"]).toBe("Restaurant");
  expect(ld.hasMenu["@type"]).toBe("Menu");
  const items = ld.hasMenu.hasMenuSection.flatMap((s: { hasMenuItem: unknown[] }) => s.hasMenuItem);
  const lasagna = items.find((i: { name: string }) => i.name === "Bolognese Lasagna");
  expect(lasagna.description).toBeTruthy();
  expect(lasagna.offers).toBeUndefined(); // prices come from Clover while the page runs, so the page as built has none
});

test("leads with pickup while online ordering is open, catering and parties the rest of the time", async ({ page }, info) => {
  const hero = page.locator("#hero");
  const main = page.getByRole("navigation", { name: "Main" });

  await resetEmails(); // and the kitchen app's settings: nothing paused
  await setNow(page, TUESDAY_5PM);
  await page.goto("");
  await expect(page.locator("html")).toHaveAttribute("data-focus", "pickup");
  await expect(hero.getByRole("link", { name: "Order pickup" })).toHaveAttribute("href", /\/pickup$/);
  // Online booking is off (the default): no Reserve button, and never one that just dials the phone
  await expect(hero.getByRole("link", { name: "Reserve a table" })).toBeHidden();
  await expect(hero.locator('a[href^="tel:"]')).toHaveCount(0);
  await expect(hero.getByRole("link", { name: "Request catering", exact: true })).toBeHidden();
  if (info.project.name === "desktop") {
    await expect(main.getByRole("link", { name: "Order pickup" })).toHaveCount(1); // the gold button, not the link too
    await expect(main.getByRole("link", { name: "Request catering" })).toBeHidden();
  }

  await setNow(page, MONDAY_NOON);
  await page.reload();
  await expect(page.locator("html")).not.toHaveAttribute("data-focus", /.*/);
  await expect(hero.getByRole("link", { name: "Request catering", exact: true })).toHaveAttribute("href", /\/order$/);
  await expect(hero.getByRole("link", { name: "Plan a private party" })).toHaveAttribute("href", /\/events$/);
  await expect(hero.getByRole("link", { name: "Order pickup" })).toBeHidden();
  if (info.project.name === "desktop") {
    await expect(main.getByRole("link", { name: "Request catering" })).toHaveAttribute("href", /\/order$/);
    await expect(main.getByRole("link", { name: "Order pickup" })).toHaveAttribute("href", /\/pickup$/);
  }

  // The pickup page itself keeps "Request catering" whatever the time
  await setNow(page, TUESDAY_5PM);
  await page.goto("pickup");
  if (info.project.name === "desktop") await expect(main.getByRole("link", { name: "Request catering" })).toBeVisible();
});

test("phones: the action bar slides up after the hero", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phones only");
  await resetEmails();
  await setNow(page, MONDAY_NOON);
  await page.goto("");
  const bar = page.locator("#mobile-cta");
  await expect(bar).toHaveAttribute("inert", "");
  await page.evaluate(() => window.scrollTo(0, window.innerHeight * 1.5));
  await expect(bar).not.toHaveAttribute("inert", "");
  await expect(bar.getByRole("link", { name: "Call" })).toHaveAttribute("href", "tel:+16618221711");
  await expect(bar.getByRole("link", { name: "Events" })).toHaveAttribute("href", /\/events$/);
  await expect(bar.getByRole("link", { name: /Catering/ })).toHaveAttribute("href", /\/order$/);
  await expect(bar.getByRole("link", { name: /Order pickup/ })).toBeHidden();
  await expect.poll(() => bar.evaluate((el) => el.getBoundingClientRect().bottom <= window.innerHeight)).toBe(true);

  // While pickup orders are being taken: directions and pickup instead
  await setNow(page, TUESDAY_5PM);
  await page.reload();
  await page.evaluate(() => window.scrollTo(0, window.innerHeight * 1.5));
  await expect(bar.getByRole("link", { name: "Directions" })).toHaveAttribute("href", /google\.com\/maps\/dir/);
  await expect(bar.getByRole("link", { name: /Order pickup/ })).toHaveAttribute("href", /\/pickup$/);
  await expect(bar.getByRole("link", { name: /Catering/ })).toBeHidden();
  await expect.poll(() => bar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true); // fits on one line
});

test("phones: the menu sheet opens and jumps to a section", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phones only");
  await page.goto("");
  await page.getByRole("button", { name: "Open menu" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await sheet.getByRole("link", { name: /Visit/ }).click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Math.abs(document.getElementById("visit")!.getBoundingClientRect().top))).toBeLessThan(140);
});

test("computers: buttons lean toward the pointer", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mouse only");
  await setNow(page, MONDAY_NOON);
  await page.goto("");
  const btn = page.locator("#hero").getByRole("link", { name: "Request catering" });
  const box = (await btn.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y - 20); // just above it
  await expect.poll(() => btn.evaluate((el) => (el.parentElement as HTMLElement).style.transform)).toMatch(/translate3d\(-?[\d.]+px, -[1-9]/);
  await page.mouse.move(5, 5);
  await expect.poll(() => btn.evaluate((el) => (el.parentElement as HTMLElement).style.transform)).toBe("");
});

test("catering prices on: on phones a catering package shows what's included with a tap; computers show it all", async ({ page }, info) => {
  await page.goto(PRICES);
  await page.getByText("See packages and prices").click();
  const toggle = page.getByRole("button", { name: "What's included" }).first();
  const details = page.locator(".pkg-details").first();
  if (info.project.name === "desktop") {
    await details.scrollIntoViewIfNeeded();
    await expect(toggle).toBeHidden();
    await expect(details).toBeVisible();
    return;
  }
  await toggle.scrollIntoViewIfNeeded();
  await expect(details).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(details).toBeVisible();
  await toggle.click();
  await expect(details).toBeHidden();
});

test("the noodle: it grows down the page, never catches a click, and slurps back up", async ({ page }, info) => {
  test.slow(); // passes the storefront, drawn without a graphics card here
  await page.goto("");
  await expect(page.locator("html")).toHaveClass(/has-noodle/);
  // Strand pixels on the canvas behind the words, inside one of the noodle's places
  const strand = (place: string) =>
    page.evaluate((k) => {
      const c = document.querySelector<HTMLCanvasElement>("[data-noodle-layer] canvas")!, a = c.getBoundingClientRect(), b = document.querySelector(`[data-noodle="${k}"]`)!.getBoundingClientRect(), d = c.width / a.width;
      const px = c.getContext("2d")!.getImageData((b.left - a.left) * d, (b.top - a.top) * d, b.width * d, b.height * d).data;
      let n = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i] > 200) n++;
      return n;
    }, place);
  for (const place of ["fork", "heart", "glass"]) {
    await page.locator(`[data-noodle="${place}"]`).evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect.poll(() => strand(place)).toBeGreaterThan(1500);
  }
  await page.locator('[data-noodle="envelope"]').evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.waitForTimeout(1200);
  if (info.project.name === "desktop") {
    await page.locator('[data-noodle="envelope"]').click(); // the bow lies over it
    await expect(page).toHaveURL(/gift-cards/);
    await page.goBack();
  }
  // It glides: never back down, and no leap at the end
  await page.evaluate(() => {
    const seen: [number, number][] = ((window as unknown as { seen: [number, number][] }).seen = []);
    window.addEventListener("scroll", () => { if (document.documentElement.classList.contains("is-slurping")) seen.push([window.scrollY, document.documentElement.scrollHeight]); });
  });
  await page.getByRole("button", { name: /Slurp it back up/ }).click();
  await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 20_000 }).toBe(0);
  const up = await page.evaluate(() => (window as unknown as { seen: [number, number][] }).seen);
  expect(up.length).toBeGreaterThan(20);
  // (Live prices arriving can make the page longer on the way: the browser moves along with that, which isn't going back)
  expect(up.filter(([y, h], i) => i > 0 && h === up[i - 1][1] && y > up[i - 1][0] + 1)).toEqual([]);
  expect(up[up.length - 1][0]).toBeLessThan(200);
  // The guest reviews all take the same room, so the page doesn't shift for someone reading
  const tall = async (i: number) => { await page.getByRole("button", { name: `Show review ${i} of` }).click(); return page.locator('[data-noodle="reviews"]').evaluate((e) => (e as HTMLElement).offsetHeight); };
  expect(await tall(2)).toBe(await tall(1));
  expect(await tall(3)).toBe(await tall(1));
  // Nothing sticks out sideways
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test("the noodle: with reduced motion it's simply there, all of it", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("");
  await expect(page.locator("html")).toHaveClass(/has-noodle/);
  await expect(page.locator("[data-noodle-layer] canvas").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Slurp it back up/ })).toBeHidden();
});

test("the storefront in Visit: OPEN glows only while it's open, and the clock lands on right now", async ({ page }) => {
  test.slow(); // drawn without a graphics card here
  // How red-bright the OPEN sign's spot is on the picture
  const sign = () =>
    page.evaluate(() => new Promise<number>((done) => {
      const c = document.querySelector<HTMLCanvasElement>(".house canvas")!, gl = c.getContext("webgl2")!, draw = gl.drawArrays;
      gl.drawArrays = function (...a) {
        draw.apply(gl, a);
        gl.drawArrays = draw;
        const V = gl.getUniform(gl.getParameter(gl.CURRENT_PROGRAM), gl.getUniformLocation(gl.getParameter(gl.CURRENT_PROGRAM), "V")!);
        const w = Math.round(0.055 / V[2]), h = Math.round(0.055 / V[3]), px = new Uint8Array(w * h * 4);
        gl.readPixels(Math.round(V[0] + 0.547 / V[2]), Math.round(V[1] + 0.37 / V[3]), w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        let n = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i] > 215 && px[i + 2] > 120) n++;
        done(n / (w * h));
      };
    }));
  const visit = async (iso: string, clock: string) => {
    await page.clock.setFixedTime(new Date(iso));
    await page.goto("");
    await page.locator(".house").evaluate((e) => e.scrollIntoView({ block: "start", behavior: "instant" }));
    await expect(page.locator(".house")).toHaveAttribute("data-ready", "", { timeout: 20_000 });
    await expect(page.locator("[data-house-clock]")).toHaveText(clock, { timeout: 20_000 });
  };
  await visit("2026-12-02T02:10:00Z", "6:10 PM"); // a Tuesday evening
  await expect(page.locator(".house [data-open-status]")).toContainText("Open now");
  await page.waitForTimeout(3000);
  const open = await sign();
  await page.getByRole("button", { name: "Parmesan?" }).hover();
  await page.mouse.down();
  await expect(page.getByRole("button", { name: "Say when" })).toBeVisible();
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "More parmesan?" })).toBeVisible({ timeout: 10_000 });
  await visit("2026-12-01T02:10:00Z", "6:10 PM"); // Monday: closed
  await expect(page.locator(".house [data-open-status]")).toContainText("Closed today");
  await page.waitForTimeout(3000);
  const closed = await sign();
  expect(open).toBeGreaterThan(0.02);
  expect(closed).toBeLessThan(open / 4);
});

test("the storefront in Visit: without WebGL there's a photo of it", async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type === "webgl2" ? null : (get as (...a: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof get;
  });
  await page.goto("");
  await page.locator("#visit").scrollIntoViewIfNeeded();
  await expect.poll(() => page.locator(".house img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(1000);
  await expect(page.getByRole("button", { name: "Parmesan?" })).toBeHidden();
});
