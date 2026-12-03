/* Home page: hero, live status, dish band, menu, reviews, phone action bar, phone menu. */
import { test, expect } from "./helpers";

test("hero: first photo, notice, live status, and the slideshow", async ({ page }, info) => {
  await page.goto("");
  await expect(page.locator(".hero-slide").first()).toHaveClass(/is-active/);
  await expect(page.locator("#hero h1")).toContainText("Homemade Italian");
  await expect(page.locator("[data-open-status]").first()).toHaveText(/Open now|Opening tonight|Closed (today|for tonight)/);
  await expect(page.locator("[data-open-status]").first()).toHaveAttribute("data-state", /open|soon|closed/);
  await expect(page.getByRole("link", { name: /Now booking holiday parties/ })).toHaveAttribute("href", /order\.html$/);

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
  expect(lasagna.offers[0]).toMatchObject({ price: 26, priceCurrency: "USD" });
});

test("phones: the action bar slides up after the hero", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phones only");
  await page.goto("");
  const bar = page.locator("#mobile-cta");
  await expect(bar).toHaveAttribute("inert", "");
  await page.evaluate(() => window.scrollTo(0, window.innerHeight * 1.5));
  await expect(bar).not.toHaveAttribute("inert", "");
  await expect(bar.getByRole("link", { name: "Call" })).toHaveAttribute("href", "tel:+16618221711");
  await expect(bar.getByRole("link", { name: "Directions" })).toHaveAttribute("href", /google\.com\/maps\/dir/);
  await expect(bar.getByRole("link", { name: /Catering/ })).toHaveAttribute("href", /order\.html$/);
  await expect.poll(() => bar.evaluate((el) => el.getBoundingClientRect().bottom <= window.innerHeight)).toBe(true);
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
  await page.goto("");
  const btn = page.getByRole("link", { name: "Reserve a table" });
  const box = (await btn.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y - 20); // just above it
  await expect.poll(() => btn.evaluate((el) => (el.parentElement as HTMLElement).style.transform)).toMatch(/translate3d\(-?[\d.]+px, -[1-9]/);
  await page.mouse.move(5, 5);
  await expect.poll(() => btn.evaluate((el) => (el.parentElement as HTMLElement).style.transform)).toBe("");
});
