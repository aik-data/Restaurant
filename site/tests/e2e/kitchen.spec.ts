/*
 * The Perfetto Kitchen app (/kitchen): sign in, tonight's orders, sold out,
 * tonight's special, holiday hours, the home page notice and pausing orders,
 * and that the public pages follow each change.
 */
import { test, expect, placePickupOrder, resetEmails, sentEmails, setNow } from "./helpers";
import type { Page } from "@playwright/test";

const PIN = "246810";
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Kitchen app" }).getByRole("button", { name: new RegExp(`^${name}`) });
const saved = (page: Page, text: string | RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();

async function signIn(page: Page) {
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("Staff PIN").fill(PIN);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Taking online orders")).toBeVisible();
}

test("signing in: a wrong PIN is refused, the right one keeps the phone signed in", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await page.goto("kitchen");
  await expect(page).toHaveTitle("Perfetto Kitchen");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/Restaurant/kitchen.webmanifest");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("Staff PIN").fill("111111");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("That PIN isn't right.");

  await page.getByLabel("Staff PIN").fill(PIN);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Taking online orders")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Taking online orders")).toBeVisible();

  const manifest = await (await page.request.get("kitchen.webmanifest")).json();
  expect(manifest.start_url).toBe("/Restaurant/kitchen");
  expect(manifest.display).toBe("standalone");
});

test("tonight's orders: a new order shows up, then Ready and Picked up (no email to the customer)", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await expect(page.getByText("No online orders waiting.")).toBeVisible();

  expect((await placePickupOrder()).number).toBe("P-1001");
  await page.getByRole("button", { name: "Refresh" }).click();
  const card = page.getByRole("listitem").filter({ hasText: "P-1001" });
  await expect(card).toContainText("Maria Lopez");
  await expect(card).toContainText("5:15 PM");
  await expect(card).toContainText("Note: No croutons");
  await expect(card).toContainText("$83.33");
  await card.getByRole("button", { name: "Ticket" }).click();
  await expect(card.locator("pre")).toContainText("ONLINE PICKUP");

  await card.getByRole("button", { name: "Ready", exact: true }).click();
  await saved(page, "Marked P-1001 ready");
  expect(await sentEmails(), "only the two order emails, nothing for Ready").toHaveLength(2);
  await card.getByRole("button", { name: "Picked up" }).click();
  await saved(page, "Marked P-1001 picked up");
  await page.getByRole("radio", { name: /Done \(1\)/ }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "P-1001" })).toContainText("Picked up");
});

test("changes in the kitchen app show on the website: sold out, special, notice, holiday hours, pause", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);

  // Menu: one dish sold out, and tonight's special
  await tab(page, "Menu").click();
  await page.getByRole("switch", { name: /Bolognese Lasagna/ }).click();
  await saved(page, "Marked Bolognese Lasagna sold out");
  await page.getByRole("button", { name: "Add tonight's special" }).click();
  await page.getByLabel("Dish", { exact: true }).fill("Osso Buco");
  await page.getByLabel(/Description/).fill("Braised veal shank, saffron risotto");
  await page.getByLabel(/Price/).fill("32");
  await page.getByRole("button", { name: "Save special" }).click();
  await saved(page, "Set tonight's special: Osso Buco");

  // Hours: closed on Christmas
  await tab(page, "Hours").click();
  await page.getByLabel("First day").fill("2026-12-25");
  await page.getByLabel(/What for/).fill("Christmas");
  await page.getByRole("button", { name: "Add closed day" }).click();
  await saved(page, /Closed Fri, Dec 25/);

  // Website: the home page notice
  await tab(page, "Website").click();
  await page.getByLabel("Notice", { exact: true }).fill("Closed Christmas Day");
  await page.getByLabel("When tapped, go to").selectOption("#visit");
  await page.getByRole("button", { name: "Save notice" }).click();
  await saved(page, 'Set the home page notice: "Closed Christmas Day"');
  await expect(page.getByText("Mom", { exact: false }).first()).toBeVisible();

  // The home page follows
  await page.goto("./");
  const notice = page.locator("[data-live-notice]");
  await expect(notice).toHaveText(/Closed Christmas Day/);
  await expect(notice.locator("a")).toHaveAttribute("href", "#visit");
  await expect(page.locator("[data-live-special]")).toContainText("Osso Buco");
  await expect(page.locator("[data-live-special]")).toContainText("$32");
  await expect(page.locator("[data-live-hours]")).toContainText("Fri, Dec 25 · Christmas");
  await expect(page.locator("[data-live-hours]")).toContainText("Closed");

  // The pickup page follows
  await page.goto("pickup");
  await expect(page.locator("#pm-special")).toContainText("Osso Buco");
  await page.getByRole("tab", { name: /^Pasta/ }).click();
  await expect(page.getByRole("button", { name: "Add Bolognese Lasagna" })).toHaveCount(0);
  await expect(page.locator("#pm-pasta").getByText("Sold out", { exact: true })).toBeVisible();

  // Pause online orders: the pickup page says to call
  await page.goto("kitchen");
  await page.getByRole("switch", { name: /Pause online orders tonight/ }).click();
  await saved(page, "Paused online orders for tonight");
  await page.goto("pickup");
  await expect(page.getByText("Online ordering is paused tonight.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Place test order/ })).toBeDisabled();
});

test("hours: a day that's already on the list can't be added twice", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await tab(page, "Hours").click();
  await page.getByLabel("First day").fill("2026-12-24");
  await page.getByLabel("Last day").fill("2026-12-26");
  await page.getByRole("button", { name: "Add closed day" }).click();
  await saved(page, /Closed Thu, Dec 24 to Sat, Dec 26/);

  await page.getByRole("radio", { name: "Different hours" }).click();
  await page.getByLabel("Date", { exact: true }).fill("2026-12-25");
  await page.getByRole("button", { name: "Add special hours" }).click();
  await expect(page.getByRole("alert")).toHaveText("Thu, Dec 24 to Sat, Dec 26 is already on the list as closed. Remove it first, then add the new one.");
  await expect(page.getByRole("listitem").filter({ hasText: "Dec 24" })).toHaveCount(1);
});

test("removing the home page notice hides it on the home page", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await page.goto("./");
  await expect(page.locator("[data-live-notice]")).toHaveText(/Now booking holiday parties/);
  await signIn(page);
  await tab(page, "Website").click();
  await page.getByRole("button", { name: "Remove" }).click();
  await saved(page, "Removed the home page notice");
  await page.goto("./");
  await expect(page.locator("[data-live-notice]")).toBeHidden();
});
