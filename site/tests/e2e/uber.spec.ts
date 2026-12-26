/*
 * Delivery by Uber Direct (against the fake Uber in tests/server.mjs): the owners choose Uber
 * in Settings, the pickup page says Uber with Uber's price, the order is booked with Uber, the
 * kitchen app follows it, and cancelling the order cancels Uber's delivery.
 */
import type { Page } from "@playwright/test";
import { WORKER, expect, openTab, resetEmails, setNow, test, sure } from "./helpers";

const ADDRESS = "100 West Tehachapi Boulevard, Tehachapi, CA 93561";
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Kitchen app" }).getByRole("button", { name: new RegExp(`^${name}`) });
const saved = (page: Page, text: string | RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();

async function signIn(page: Page) {
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("PIN", { exact: true }).fill("975310");
  await page.getByRole("button", { name: "Sign in" }).click();
  await openTab(page, "Orders"); // the owners start on Home
  await expect(page.getByText("Taking online orders")).toBeVisible();
}

test("Uber Direct: the owners choose it, the customer sees Uber's price, the order is booked with Uber, and cancelling cancels it", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await openTab(page, "Settings", "Delivery");
  await page.getByRole("switch", { name: /Offer delivery on the pickup page/ }).click();
  await sure(page, "Turn on delivery?");
  await saved(page, "Turned on delivery by DoorDash");
  await page.getByRole("radio", { name: /Automatically \(Uber Direct\)/ }).click();
  await saved(page, "Deliveries are booked with Uber automatically");
  await expect(page.getByRole("radio", { name: /Automatically \(Uber Direct\)/ })).toBeChecked();
  await expect(page.locator("code").filter({ hasText: "/api/uber/webhook" })).toHaveText("http://localhost:8788/api/uber/webhook");
  await expect(page.getByText("Signing key not saved yet")).toBeVisible();
  await expect(page.getByRole("form", { name: "Delivery fees" })).toHaveCount(0);

  // The owners' test quote
  await page.locator("#ub-address").fill(ADDRESS);
  await page.locator("#ub-address").locator("xpath=ancestor::form").getByRole("button", { name: "Get a quote" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Uber can deliver there" })).toContainText("$11.99");

  // The customer
  await page.goto("pickup");
  await page.getByRole("tab", { name: "Salads" }).click();
  await page.getByRole("button", { name: "Add Caesar Salad" }).click();
  await page.getByRole("button", { name: "18%", exact: true }).click();
  await expect(page.getByRole("radio", { name: /Delivery/ })).toContainText("By Uber");
  await page.getByRole("radio", { name: /Delivery/ }).click();
  // Addresses are suggested while typing; tapping one fills the field
  await page.locator("#p-address").fill("100 W Teh");
  await page.getByRole("option", { name: ADDRESS }).click();
  await expect(page.locator("#p-address")).toHaveValue(ADDRESS);
  await expect(page.getByRole("listbox", { name: "Suggested addresses" })).toHaveCount(0);
  await expect(page.locator("#p-address-price")).toContainText("Delivery $12.00, arriving 4:40–4:55 PM"); // as soon as possible: ready at 4:30
  const summary = page.locator("aside").filter({ hasText: "Your order" });
  await expect(summary).toContainText("Delivery (Uber)");
  await expect(summary).toContainText("Driver tip (18%)");
  await expect(page.getByText("All of it goes to your Uber driver.")).toBeVisible();
  // The times offered are when it arrives, starting with the soonest the drive allows
  const when = page.getByLabel("When would you like it delivered?");
  await expect(when.locator("option").first()).toHaveText("As soon as possible (about 4:45 PM)");
  await expect(when.locator("option").nth(1)).toHaveText("5:00 PM");
  await expect(page.getByText("We start on it now, and an Uber driver brings it as soon as it's ready.")).toBeVisible();
  await when.selectOption("17:30");
  await expect(page.getByText("We'll time it to arrive around 5:30 PM")).toBeVisible();
  await expect(page.locator("#p-address-price")).toContainText("Delivery $12.00, arriving around 5:30 PM");
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await page.getByRole("button", { name: /Place test order/ }).click();
  await expect(page.getByRole("heading", { name: "Order P-1001 is in." })).toBeVisible();
  await expect(page.getByRole("status").first()).toContainText(`An Uber driver brings it to ${ADDRESS}, arriving around 5:30 PM`);
  await expect(page.getByRole("link", { name: /Track your delivery/ })).toHaveAttribute("href", /__uber\/track\/del_test1/);
  await expect(page.getByLabel("Kitchen ticket")).toContainText("UBER DELIVERY");
  const booked = await (await fetch(WORKER + "/__uber")).json();
  const book = booked.find((c: { method: string; path: string }) => c.method === "POST" && c.path.endsWith("/deliveries"));
  expect(book.body.quote_id).toMatch(/^dqt_test\d+$/); // the quote the page showed (asked again when the time changed)
  expect(book.body.dropoff_name).toBe("Maria Lopez");
  expect(book.body.pickup_ready_dt).toBe("2026-12-02T01:15:00.000Z"); // the driver comes at 5:15 PM, for 5:30 at the door

  // The kitchen app (still signed in) follows it, and cancelling the order cancels Uber's delivery
  await page.goto("kitchen#tonight");
  const card = page.getByRole("listitem").filter({ hasText: "P-1001" }).first();
  await expect(card).toContainText("Uber delivery");
  await expect(card).toContainText("Looking for a driver");
  await expect(card.getByRole("link", { name: /Track/ })).toHaveAttribute("href", /__uber\/track\/del_test1/);
  await card.getByRole("button", { name: "Ticket" }).click();
  await card.getByRole("button", { name: "Cancel order" }).click();
  await sure(page, "Cancel order P-1001?");
  await saved(page, /cancelled the Uber delivery/);
  const asked = await (await fetch(WORKER + "/__uber")).json();
  expect(asked.some((c: { method: string; path: string }) => c.method === "POST" && c.path.endsWith("/deliveries/del_test1/cancel"))).toBe(true);
});
