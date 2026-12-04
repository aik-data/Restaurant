/*
 * One menu, Clover's prices: the owners read the Clover menu (the test
 * Worker's fake Clover, tests/server.mjs), link a dish by hand (a price can
 * only ever come from Clover, so there's no unlinking), put a Clover item on
 * the website, and the pickup page and the home page menu show Clover's
 * prices. Each dish's editor (a sheet over the Menu tab on a phone, beside
 * the list on a computer) sets its words and pages; Print menu makes the
 * 11 × 17 page.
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

test("the owners link the menu to Clover, and the website shows Clover's prices", async ({ page }, info) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await tab(page, "Menu").click();

  const prices = card(page, "Prices from Clover");
  await expect(prices).toContainText("Not read from Clover yet.");
  await prices.getByRole("button", { name: "Refresh from Clover" }).click();
  await saved(page, "Refreshed the menu from Clover (10 items)");
  await expect(prices.getByRole("switch")).toHaveCount(0); // no switch: Clover's prices are always the ones

  // Exact names linked themselves, with Clover's price; a near name is linked by hand from the suggestions, in the dish's editor
  const menu = card(page, "Menu");
  const editor = page.locator("[data-dish-editor]");
  await expect(menu.getByRole("listitem").filter({ hasText: "Chicken Marsala" }).first()).toContainText("$28");
  await menu.getByRole("button", { name: /^Chicken Marsala/ }).click();
  await expect(editor.getByText("$28 from Clover (Chicken Marsala)")).toBeVisible();
  if (info.project.name === "desktop") {
    // On a computer the editor opens beside the list, in place of the cards on the right, with the dish marked in the list
    await expect(menu.getByRole("button", { name: /^Chicken Marsala/ })).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(prices).toBeHidden();
  }
  await editor.getByRole("button", { name: "Never mind" }).click();
  await expect(editor).toHaveCount(0);
  const cacc = menu.getByRole("listitem").filter({ hasText: "Chicken a la Cacciatore" });
  await expect(cacc).toContainText("No price");
  await expect(cacc).toContainText("Not linked to Clover");
  await menu.getByRole("button", { name: /^Chicken a la Cacciatore/ }).click();
  await expect(editor).toContainText("can't be ordered online");
  await editor.getByRole("button", { name: "Link to a Clover item" }).click();
  await editor.getByRole("button", { name: /^Chicken Cacciatore · Entrees \$26/ }).click();
  await expect(editor).toContainText("$26 from Clover (Chicken Cacciatore)");
  // Linked to another Clover item, never back to a website price
  await editor.getByRole("button", { name: "Change the Clover item" }).click();
  await expect(editor.getByRole("button", { name: /Unlink|website price/ })).toHaveCount(0);
  await editor.getByRole("button", { name: "Close" }).click();
  await expect(cacc).toContainText("$26");
  await expect(cacc).not.toContainText("Not linked");

  // A Clover item that isn't on the website yet
  const extra = card(page, "In Clover, not on the website");
  const garlic = extra.getByRole("listitem").filter({ hasText: "Garlic Bread" });
  await garlic.getByRole("button", { name: "Put on the website" }).click();
  await expect(editor.getByLabel("Section")).toHaveValue("appetizers");
  await editor.getByLabel("Description").fill("Toasted, with garlic butter.");
  await editor.getByRole("button", { name: "Put it on the website" }).click();
  await saved(page, "Put Garlic Bread on the website menu ($6, from Clover)");
  await extra.getByRole("listitem").filter({ hasText: "Kids Spaghetti" }).getByRole("button", { name: "Not for the website" }).click();
  await saved(page, "Marked Kids Spaghetti as not for the website");

  // Which page each dish is on: Garlic Bread on the pickup page only, Pesto Pasta on the menu page only
  const garlicRow = menu.getByRole("listitem").filter({ hasText: "Garlic Bread" });
  await expect(garlicRow).toContainText("From Clover");
  await garlicRow.getByRole("button", { name: /^Garlic Bread/ }).click();
  await expect(editor.getByLabel("Description")).toHaveValue("Toasted, with garlic butter.");
  await editor.getByRole("switch", { name: /On the menu page/ }).click();
  await editor.getByRole("button", { name: "Save" }).click();
  await saved(page, "Garlic Bread: on the pickup page only");
  await expect(garlicRow).toContainText("Pickup page only");
  const pesto = menu.getByRole("listitem").filter({ hasText: "Pesto Pasta" });
  await pesto.getByRole("button", { name: /^Pesto Pasta/ }).click();
  await editor.getByRole("switch", { name: /On the pickup page/ }).click();
  await editor.getByRole("button", { name: "Save" }).click();
  await saved(page, "Pesto Pasta: on the menu page only");
  await expect(pesto).toContainText("Menu page only");
  // A dish's words, section and stock, all from its editor
  await menu.getByRole("button", { name: /^House Salad/ }).click();
  await editor.getByLabel("Name on the menu").fill("Insalata della Casa");
  await editor.getByLabel("Description").fill("Mixed greens, tomato, cucumber, red onion.");
  await editor.getByLabel("Section").selectOption("appetizers");
  await editor.getByRole("radio", { name: "Out of stock" }).click();
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor).toHaveCount(0);
  const casa = menu.getByRole("listitem").filter({ hasText: "Insalata della Casa" });
  await expect(casa.getByLabel("Insalata della Casa", { exact: true })).toHaveValue("out");
  await expect(menu).toContainText("Out of stock: Insalata della Casa");
  await casa.getByLabel("Insalata della Casa", { exact: true }).selectOption("in");
  await saved(page, /Insalata della Casa/);
  await expect(menu.getByRole("link", { name: "Print menu" })).toHaveAttribute("href", /print-menu$/);

  // The pickup page charges Clover's prices and has the new dish
  await page.goto("pickup");
  await page.getByRole("tab", { name: /^Entrées/ }).click();
  await expect(page.locator("p", { hasText: "Chicken Marsala" }).first()).toContainText("$28");
  await page.getByRole("tab", { name: /^Appetizers/ }).click();
  await expect(page.locator("p", { hasText: "Garlic Bread" }).first()).toContainText("$6");
  await expect(page.getByRole("button", { name: "Add Garlic Bread" })).toBeVisible();
  await expect(page.locator("#pm-entrees")).not.toContainText("Lamb Piccata"); // not in Clover, so no price
  await page.getByRole("tab", { name: /^Pasta/ }).click();
  await expect(page.locator("#pm-pasta")).not.toContainText("Pesto Pasta");

  // So does the home page menu, add-on wording included
  await page.goto("");
  await page.locator("#menu").scrollIntoViewIfNeeded();
  await expect(page.locator('astro-island[component-url*="MenuBoard"]')).not.toHaveAttribute("ssr", /.*/);
  await page.getByRole("tab", { name: "Entrées" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel).toContainText("Add chicken $7 or shrimp $8");
  await expect(panel.getByRole("listitem").filter({ hasText: "Chicken Marsala" }).first()).toContainText("$28");
  await page.getByRole("tab", { name: "Pasta" }).click();
  await expect(page.getByRole("tabpanel")).toContainText("Pesto Pasta");
  await page.getByRole("tab", { name: "Appetizers" }).click();
  await expect(page.getByRole("tabpanel")).not.toContainText("Garlic Bread");
  await expect(page.getByRole("tabpanel")).toContainText("Insalata della Casa");

  // The printed menu: what the menu page shows, on one 11 × 17 page
  await page.goto("print-menu");
  const sheet = page.getByLabel("The printed menu");
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeEnabled();
  await expect(sheet).toContainText("Pesto Pasta");
  await expect(sheet).toContainText("Insalata della Casa");
  await expect(sheet).toContainText("Mixed greens, tomato, cucumber, red onion.");
  await expect(sheet).not.toContainText("Garlic Bread");
  await expect(sheet.locator(".pm-dish").filter({ hasText: "Chicken Marsala" }).first()).toContainText("$28");
  const fit = await page.locator(".pm-body").evaluate((el) => ({ content: el.scrollHeight, room: el.clientHeight }));
  expect(fit.content).toBeLessThanOrEqual(fit.room + 1);
  expect(await page.locator(".pm-page").evaluate((el) => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight])).toEqual([1056, 1632]); // 11 × 17 in

  // A price changed in Clover reaches the website after the next read, at the top of the hour
  await fetch(WORKER + "/__clover/menu", { method: "POST", body: JSON.stringify({ price: { "Chicken Marsala": 2950 } }) });
  await fetch(WORKER + "/__cron", { method: "POST", body: JSON.stringify({ at: "2026-12-01T20:00:00Z" }) });
  await page.goto("pickup");
  await page.getByRole("tab", { name: /^Entrées/ }).click();
  await expect(page.locator("p", { hasText: "Chicken Marsala" }).first()).toContainText("$29.50");
});
