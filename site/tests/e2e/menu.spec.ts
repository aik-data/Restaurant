/*
 * One menu, Clover's prices: the owners read the Clover menu (the test
 * Worker's fake Clover, tests/server.mjs), link a dish by hand, turn on prices
 * from Clover, put a Clover item on the website, and the pickup page and the
 * home page menu show Clover's prices.
 */
import type { Page } from "@playwright/test";
import { test, expect, resetEmails, setNow, WORKER } from "./helpers";

const OWNER = "975310";
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Kitchen app" }).getByRole("button", { name: new RegExp(`^${name}`) });
const saved = (page: Page, text: string | RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();
const card = (page: Page, title: string) => page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

async function signIn(page: Page) {
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("PIN", { exact: true }).fill(OWNER);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Taking online orders")).toBeVisible();
}

test("the owners link the menu to Clover, and the website shows Clover's prices", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await tab(page, "Menu").click();

  const prices = card(page, "Prices from Clover");
  await expect(prices).toContainText("Not read from Clover yet.");
  await prices.getByRole("button", { name: "Refresh from Clover" }).click();
  await saved(page, "Refreshed the menu from Clover (9 items)");
  await expect(prices).toContainText("2 different in Clover"); // Chicken Marsala $28, chicken add-on $7

  // Exact names linked themselves; a near name is linked by hand from the suggestions
  const menu = card(page, "Website menu");
  await expect(menu.getByText(/Clover \$28 \(Chicken Marsala\) · website \$27/)).toBeVisible();
  await menu.getByRole("button", { name: "Chicken a la Cacciatore" }).click();
  await menu.getByRole("button", { name: "Link to a Clover item" }).click();
  await menu.getByRole("button", { name: /^Chicken Cacciatore · Entrees \$26/ }).click();
  await saved(page, "Linked Chicken a la Cacciatore to Clover's Chicken Cacciatore ($26)");

  // Turning prices from Clover on asks first, since two prices differ
  page.once("dialog", (d) => { expect(d.message()).toContain("2 prices are different in Clover"); d.accept(); });
  await prices.getByRole("switch", { name: /Prices from Clover/ }).click();
  await saved(page, "Turned on prices from Clover");

  // A Clover item that isn't on the website yet
  const extra = card(page, "In Clover, not on the website");
  const garlic = extra.getByRole("listitem").filter({ hasText: "Garlic Bread" });
  await garlic.getByRole("button", { name: "Put on the website" }).click();
  await expect(garlic.getByLabel("Section")).toHaveValue("appetizers");
  await garlic.getByLabel("Description").fill("Toasted, with garlic butter.");
  await garlic.getByRole("button", { name: "Save" }).click();
  await saved(page, "Put Garlic Bread on the website menu ($6, from Clover)");
  await extra.getByRole("listitem").filter({ hasText: "Kids Spaghetti" }).getByRole("button", { name: "Not for the website" }).click();
  await saved(page, "Marked Kids Spaghetti as not for the website");

  // The pickup page charges Clover's prices and has the new dish
  await page.goto("pickup");
  await page.getByRole("tab", { name: /^Entrées/ }).click();
  await expect(page.locator("p", { hasText: "Chicken Marsala" }).first()).toContainText("$28");
  await page.getByRole("tab", { name: /^Appetizers/ }).click();
  await expect(page.locator("p", { hasText: "Garlic Bread" }).first()).toContainText("$6");
  await expect(page.getByRole("button", { name: "Add Garlic Bread" })).toBeVisible();

  // So does the home page menu, add-on wording included
  await page.goto("");
  await page.locator("#menu").scrollIntoViewIfNeeded();
  await expect(page.locator('astro-island[component-url*="MenuBoard"]')).not.toHaveAttribute("ssr", /.*/);
  await page.getByRole("tab", { name: "Entrées" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel).toContainText("Add chicken $7 or shrimp $8");
  await expect(panel.getByRole("listitem").filter({ hasText: "Chicken Marsala" }).first()).toContainText("$28");

  // A price changed in Clover reaches the website after the next read, at the top of the hour
  await fetch(WORKER + "/__clover/menu", { method: "POST", body: JSON.stringify({ price: { "Chicken Marsala": 2950 } }) });
  await fetch(WORKER + "/__cron", { method: "POST", body: JSON.stringify({ at: "2026-12-01T20:00:00Z" }) });
  await page.goto("pickup");
  await page.getByRole("tab", { name: /^Entrées/ }).click();
  await expect(page.locator("p", { hasText: "Chicken Marsala" }).first()).toContainText("$29.50");
});
