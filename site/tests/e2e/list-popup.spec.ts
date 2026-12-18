/* The home page's email list pop-up, "$5 off your first order" (components/site/ListPopup.tsx) */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { test, expect, resetEmails, sentEmails, WORKER } from "./helpers";

test.use({ listPopup: true }); // the other tests keep it away
test.beforeEach(async () => { await resetEmails(); }); // and the owners' welcome code as it starts: $5 off $30+

const START = new Date("2026-12-01T20:00:00Z"); // a Tuesday, noon in Tehachapi
const popup = (page: Page) => page.getByRole("dialog", { name: "$5 off your first order" });

/** Scrolls below the top of the page (the hero), as a visitor looking around would */
async function lookAround(page: Page) {
  await page.evaluate(() => window.scrollTo(0, window.innerHeight * 1.5));
  await page.waitForTimeout(300);
}

test("the email pop-up waits until they've looked around, then signs them up for the welcome code", async ({ page }) => {
  await page.clock.install({ time: START });
  await page.goto("");
  const pop = popup(page);
  // Not while they're still at the top of the page, however long they stay
  await page.clock.runFor(20_000);
  await expect(pop).toHaveCount(0);
  // Scrolled down: a few seconds of looking around first
  await lookAround(page);
  await page.clock.runFor(3_000);
  await expect(pop).toHaveCount(0);
  await page.clock.runFor(3_500);
  await expect(pop).toBeVisible();
  await expect(pop).toContainText("Join our email list and get a code for $5 off your first pickup order of $30+.");
  await expect(pop).toContainText("We'll email you a link to confirm. Code good for 30 days.");
  await expect(pop.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", /\/privacy$/);
  // It doesn't take the focus from what they're doing
  expect(await page.evaluate(() => document.getElementById("list-pop")!.contains(document.activeElement))).toBe(false);

  // Signing up: the same list as the footer form, with a link to confirm by email
  await pop.getByRole("textbox", { name: "Email" }).fill("not-an-email");
  await pop.getByRole("button", { name: "Join" }).click();
  await expect(pop.getByRole("alert")).toHaveText("Please enter a valid email address.");
  await pop.getByRole("textbox", { name: "Email" }).fill("new.guest@example.com");
  await pop.getByRole("button", { name: "Join" }).click();
  await expect(pop.getByRole("status")).toContainText("check your email and tap the link to confirm, and your $5 off code comes right after");
  const mail = (await sentEmails()).filter((m) => m.to[0] === "new.guest@example.com");
  expect(mail.map((m) => m.subject)).toEqual(["Confirm your email for Perfetto coupons and updates"]);

  // It goes by itself a few seconds later, and doesn't come back
  await page.clock.runFor(11_000);
  await expect(pop).toHaveCount(0);
  await page.reload();
  await lookAround(page);
  await page.clock.runFor(10_000);
  await expect(pop).toHaveCount(0);
});

test("closed, the pop-up stays away for two weeks; Escape closes it too", async ({ page }) => {
  await page.clock.install({ time: START });
  await page.goto("");
  const pop = popup(page);
  await lookAround(page);
  await page.clock.runFor(6_500);
  await pop.getByRole("button", { name: "Close" }).click();
  await expect(pop).toHaveCount(0);
  await page.reload();
  await lookAround(page);
  await page.clock.runFor(10_000);
  await expect(pop).toHaveCount(0);

  // Two weeks later it asks again
  await page.clock.setSystemTime(new Date(START.getTime() + 15 * 86_400_000));
  await page.reload();
  await lookAround(page);
  await page.clock.runFor(6_500);
  await expect(pop).toBeVisible();
  await pop.getByRole("textbox", { name: "Email" }).focus();
  await page.keyboard.press("Escape");
  await expect(pop).toHaveCount(0);
});

test("the pop-up sits at the bottom: above the Call / Catering bar on phones, in the corner on computers", async ({ page }, info) => {
  await page.clock.install({ time: START });
  await page.goto("");
  await lookAround(page);
  await page.clock.runFor(6_500);
  const pop = page.locator("#list-pop");
  await expect(pop).toBeVisible();
  const { width, height } = page.viewportSize()!;
  if (info.project.name === "phone") {
    const bar = page.locator("#mobile-cta");
    await expect.poll(async () => {
      const [p, b] = await Promise.all([pop.boundingBox(), bar.boundingBox()]);
      return !!p && !!b && p.y + p.height <= b.y + 0.5 && p.x >= 0 && p.x + p.width <= width;
    }, { message: "above the bar, inside the screen" }).toBe(true);
  } else {
    await expect.poll(async () => {
      const p = await pop.boundingBox();
      return !!p && p.x < 40 && p.width <= 420 && p.y + p.height <= height - 16 && p.y + p.height >= height - 40;
    }, { message: "in the bottom left corner" }).toBe(true);
  }
});

test("with the welcome code turned off, the pop-up offers promo codes by email instead", async ({ page }) => {
  const headers = { "Content-Type": "application/json", Origin: "http://localhost:8788" };
  const { token } = await (await fetch(WORKER + "/kitchen/login", { method: "POST", headers, body: JSON.stringify({ pin: "975310", name: "Mom" }) })).json();
  const off = await fetch(WORKER + "/kitchen/action", {
    method: "POST", headers: { ...headers, Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: "welcome.set", on: false, amount: 5, min: 30, days: 30 }),
  });
  expect(off.status).toBe(200);
  await page.clock.install({ time: START });
  await page.goto("");
  await lookAround(page);
  await page.clock.runFor(6_500);
  const pop = page.getByRole("dialog", { name: "Coupons by email" });
  await expect(pop).toBeVisible();
  await expect(pop).toContainText("Coupons made just for you, plus important updates.");
  await expect(pop).not.toContainText("Code good for");
});

test("the pop-up is only on the home page", async ({ page }) => {
  await page.clock.install({ time: START });
  await page.goto("order");
  await lookAround(page);
  await page.clock.runFor(10_000);
  await expect(page.locator("#list-pop")).toHaveCount(0);
});

test("no accessibility problems in the pop-up", async ({ page }) => {
  await page.clock.install({ time: START });
  await page.goto("");
  await lookAround(page);
  await page.clock.runFor(6_500);
  await expect(popup(page)).toBeVisible();
  await page.waitForTimeout(900); // the slide-up has finished
  const { violations } = await new AxeBuilder({ page: page as never })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .include("#list-pop")
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")})`)).toEqual([]);
});
