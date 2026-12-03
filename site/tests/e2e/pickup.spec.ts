/* Online pickup ordering (test mode): menu, pickup times, tip, totals and sending. */
import { test, expect, resetEmails, sentEmails, setNow, status } from "./helpers";

const place = (page: import("@playwright/test").Page) => page.getByRole("button", { name: /Place test order/ }).click();

test("a pickup order is checked, totaled and sent, and shows its kitchen ticket", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await page.goto("pickup");

  // Tonight's times: 3 PM now, so from opening (4:30) to 30 minutes before closing (7:30)
  const times = page.getByRole("radiogroup", { name: "Pickup time" }).getByRole("radio");
  await expect(times.first()).toHaveText("4:30 PM");
  await expect(times.last()).toHaveText("7:30 PM");
  await expect(page.getByText("Test mode:")).toBeVisible();
  // Wine and beer aren't sold online
  await expect(page.getByRole("button", { name: /Add .*Chianti/ })).toHaveCount(0);

  await place(page);
  await expect(status(page)).toContainText("Add at least one dish");

  await page.getByRole("button", { name: "Add Bolognese Lasagna" }).click();
  await page.getByRole("button", { name: "More: Bolognese Lasagna quantity" }).click();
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
  await page.getByRole("radio", { name: "5:15 PM" }).click();
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await page.locator("#p-notes").fill("No croutons");
  await place(page);

  await expect(page.getByRole("heading", { name: "Order P-1001 is in." })).toBeVisible();
  await expect(page.getByText("5:15 PM", { exact: true })).toBeVisible();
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
