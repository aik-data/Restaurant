/* Private event inquiry page. */
import { test, expect, inDays, resetEmails, sentEmails, status } from "./helpers";

test("an event inquiry is checked and emailed", async ({ page }) => {
  await resetEmails();
  await page.goto("events.html");
  const send = () => page.getByRole("button", { name: /Send event inquiry/ }).click();

  await send();
  await expect(status(page)).toContainText("Please fill in the highlighted fields.");

  await page.locator("#f-eventType").click();
  await page.getByRole("option", { name: "Rehearsal dinner" }).click();
  await page.locator("#f-guests").fill("45");
  await page.locator("#f-date").fill(inDays(30));
  await page.locator("#f-timeOfDay").click();
  await page.getByRole("option", { name: "Evening" }).click();
  await page.locator("#f-style").click();
  await page.getByRole("option", { name: "Family-style platters" }).click();
  await page.locator("#f-name").fill("Event Person");
  await page.locator("#f-phone").fill("661-555-0101");
  await page.locator("#f-email").fill("event@example.com");
  // the error goes away once the fields are fixed
  await expect(status(page)).toHaveText("");
  await page.locator("#f-notes").fill("Long table please.");

  await send();
  await expect(status(page)).toContainText("Thank you! Your inquiry was sent.");
  const mail = await sentEmails();
  expect(mail).toHaveLength(2);
  expect(mail[0].subject).toMatch(/New private event inquiry: Rehearsal dinner/);
  expect(mail[0].html).toContain("Family-style platters");
  await expect(page.locator("#f-name")).toHaveValue("");
});

test("an inquiry in progress survives a refresh", async ({ page }) => {
  await page.goto("events.html");
  await page.locator("#f-name").fill("Kept Name");
  await page.locator("#f-notes").fill("Surprise party");
  await page.waitForTimeout(700);
  await page.reload();
  await expect(page.getByText("We kept the inquiry you started earlier on this device.")).toBeVisible();
  await expect(page.locator("#f-name")).toHaveValue("Kept Name");
  await expect(page.locator("#f-notes")).toHaveValue("Surprise party");
  await page.getByRole("button", { name: "Start over" }).click();
  await expect(page.locator("#f-name")).toHaveValue("");
});
