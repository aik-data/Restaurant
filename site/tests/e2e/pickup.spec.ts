/* Online pickup ordering (test mode): menu, pickup times, tip, totals and sending. */
import { test, expect, resetEmails, sentEmails, setNow, status } from "./helpers";

const place = (page: import("@playwright/test").Page) => page.getByRole("button", { name: /Place test order/ }).click();

test("a pickup order is checked, totaled and sent, and shows its kitchen ticket", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await page.goto("pickup");

  // 3 PM now: "as soon as possible" is opening time (4:30), then every 15 minutes to 30 before closing (7:30)
  const when = page.getByLabel("When would you like it?");
  await expect(when).toHaveValue("asap");
  const options = when.locator("option");
  await expect(options.first()).toHaveText("As soon as possible (about 4:30 PM)");
  await expect(options.nth(1)).toHaveText("4:45 PM");
  await expect(options.last()).toHaveText("7:30 PM");
  await expect(page.getByText("Test mode:")).toBeVisible();
  // Wine and beer aren't sold online
  await expect(page.getByRole("button", { name: /Add .*Chianti/ })).toHaveCount(0);

  await place(page);
  await expect(status(page)).toContainText("Add at least one dish");

  // One menu section at a time
  await expect(page.getByRole("tab", { name: "Appetizers" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Pasta" }).click();
  await page.getByRole("button", { name: "Add Bolognese Lasagna" }).click();
  await page.getByRole("button", { name: "More: Bolognese Lasagna quantity" }).click();
  await expect(page.getByRole("tab", { name: /^Pasta/ })).toContainText("2");
  await page.getByRole("tab", { name: "Salads" }).click();
  await page.getByRole("button", { name: "Add Caesar Salad" }).click();
  await page.getByRole("button", { name: "18%", exact: true }).click();
  const summary = page.locator("aside").filter({ hasText: "Your order" });
  await expect(summary).toContainText("2 × Bolognese Lasagna");
  await expect(summary).toContainText("$66");
  await expect(summary).toContainText("$5.45");
  await expect(summary).toContainText("$11.88");
  await expect(summary).toContainText("$83.33");

  await place(page);
  await expect(status(page)).toContainText("highlighted");
  await when.selectOption("17:15");
  await expect(summary).toContainText("Today at 5:15 PM");
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await page.locator("#p-notes").fill("No croutons");
  await place(page);

  // The confirmation opens at its top, with the same pickup time that was chosen
  const heading = page.getByRole("heading", { name: "Order P-1001 is in." });
  await expect(heading).toBeInViewport();
  await expect(heading).toBeFocused();
  await expect(page.getByRole("status").first()).toContainText("It'll be ready for pickup at 5:15 PM today");
  await expect(page.getByRole("status").first()).toContainText("We emailed your confirmation to maria@example.com.");
  await expect(page.getByRole("status").first()).not.toContainText("minutes");
  await expect(page.getByLabel("Kitchen ticket")).toContainText("** TEST **");
  await expect(page.getByLabel("Kitchen ticket")).toContainText("No croutons");

  const mail = await sentEmails();
  expect(mail).toHaveLength(2);
  expect(mail[0].subject).toBe("TEST Pickup order P-1001: 5:15 PM today, $83.33");
  expect(mail[1].to).toEqual(["maria@example.com"]);

  // The cart was cleared, and the next order starts fresh
  await page.getByRole("button", { name: "Start another order" }).click();
  await expect(page.getByRole("button", { name: "Add Bolognese Lasagna" })).toBeVisible();
});

test("as soon as possible is the default pickup time, and the confirmation and emails agree", async ({ page }) => {
  await resetEmails();
  await setNow(page, "2026-12-02T01:07:00Z"); // Tuesday 5:07 PM: 25 minutes from now, rounded up, is 5:40
  await page.goto("pickup");
  const when = page.getByLabel("When would you like it?");
  await expect(when).toHaveValue("asap");
  await expect(when.locator("option").first()).toHaveText("As soon as possible (about 5:40 PM)");
  await expect(when.locator("option").nth(1)).toHaveText("5:45 PM");
  await expect(page.getByText("It'll be ready around 5:40 PM")).toBeVisible();

  await page.getByRole("tab", { name: "Entrées" }).click();
  await page.locator("#pm-entrees").getByRole("button", { name: /^Add / }).first().click();
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await place(page);

  await expect(page.getByRole("heading", { name: "Order P-1001 is in." })).toBeInViewport();
  await expect(page.getByRole("status").first()).toContainText("It'll be ready around 5:40 PM today");
  const mail = await sentEmails();
  expect(mail[0].subject).toMatch(/^TEST Pickup order P-1001: ASAP, about 5:40 PM today, \$/);
  expect(mail[1].subject).toMatch(/pickup order P-1001: ready around 5:40 PM$/);
  expect(mail[1].html).not.toMatch(/email you when/i);
});

test("swiping the menu moves between sections", async ({ page }) => {
  await setNow(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("pickup");
  const track = page.locator("#pm-appetizers").locator("..");
  await track.evaluate((el) => el.scrollTo({ left: el.clientWidth, behavior: "instant" }));
  await expect(page.getByRole("tab", { name: "Salads" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "Add Caesar Salad" })).toBeInViewport();
  await page.getByRole("button", { name: /^Next: Entrées/ }).click();
  await expect(page.getByRole("tab", { name: "Entrées" })).toHaveAttribute("aria-selected", "true");
});

test("after the last pickup time, online ordering says when it opens again", async ({ page }) => {
  await resetEmails();
  await setNow(page, "2026-12-02T03:45:00Z"); // Tuesday 7:45 PM
  await page.goto("pickup");
  await expect(page.getByText("Online ordering is closed for tonight.").first()).toBeVisible();
  await expect(page.getByText(/opens again tomorrow at 4:30 PM/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Place test order/ })).toBeDisabled();
});

test("the home page links to online pickup", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#menu").getByRole("link", { name: /Order pickup online/ })).toHaveAttribute("href", "/Restaurant/pickup");
  await expect(page.locator("#visit").getByRole("link", { name: "Order pickup online" })).toHaveAttribute("href", "/Restaurant/pickup");
});
