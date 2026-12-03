/* The normal build: password screen, first-visit intro, preview mode, reduced motion, 404. */
import { test as plain } from "@playwright/test";
import { test, expect, inDays, PREVIEW, GATE_HASH } from "./helpers";

plain("password screen, then the first-visit intro", async ({ page }) => {
  await page.goto(PREVIEW);
  await expect(page.locator("#gate")).toBeVisible();
  await page.locator("#gatePw").fill("wrong");
  await page.keyboard.press("Enter");
  await expect(page.locator("#gate .g-err")).not.toBeEmpty();
  await page.locator("#gatePw").fill("Petra1");
  await page.keyboard.press("Enter");
  await expect(page.locator("#gate")).toHaveCount(0);
  await expect(page.locator("html")).toHaveClass(/intro/);
  await expect(page.locator("#loader")).toHaveCount(0, { timeout: 4_000 }); // the intro is short
  await expect(page.locator("#hero h1")).toBeVisible();
});

test("forms show a preview until email sending is connected", async ({ page }) => {
  await page.goto(PREVIEW + "order.html");
  await page.locator("#f-eventType").click();
  await page.getByRole("option", { name: "Holiday party" }).click();
  await page.locator("#f-date").fill(inDays(5));
  await page.getByRole("button", { name: "More: Bolognese Lasagna full pans" }).click();
  await page.locator("#f-name").fill("P");
  await page.locator("#f-phone").fill("661-555-0100");
  await page.locator("#f-email").fill("p@example.com");
  await page.getByRole("button", { name: /Send quote request/ }).click();
  await expect(page.locator("form [role=status]").last()).toContainText("Preview mode");
  await expect(page.locator("form [role=status]").last()).toContainText("CATERING REQUEST");
});

plain("reduce motion: no intro, everything visible, nothing drifting", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  await ctx.addInitScript((h) => location.hostname === "localhost" && localStorage.setItem("perfetto-preview-ok", h), GATE_HASH);
  const page = await ctx.newPage();
  await page.goto(PREVIEW);
  await expect(page.locator("html")).not.toHaveClass(/intro/);
  await page.locator("#catering").scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => getComputedStyle(document.querySelector("#catering [data-reveal]")!).opacity)).toBe("1");
  expect(await page.evaluate(() => getComputedStyle(document.querySelector(".band-track")!).animationName)).toBe("none");
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => document.querySelectorAll(".hero-slide.is-active").length)).toBe(1);
  await ctx.close();
});

test("unknown pages show the 404 page", async ({ page }) => {
  const res = await page.goto(PREVIEW + "no-such-page.html");
  expect(res?.status()).toBe(404);
  await expect(page.locator("main")).toContainText(/couldn.t find|not found/i);
});

test("sitemap and robots.txt", async ({ request }) => {
  const sitemap = await (await request.get(PREVIEW + "sitemap.xml")).text();
  expect(sitemap).toContain("<loc>https://aik-data.github.io/Restaurant/order</loc>");
  const robots = await (await request.get(PREVIEW + "robots.txt")).text();
  expect(robots).toContain("Sitemap: https://aik-data.github.io/Restaurant/sitemap.xml");
});
