/*
 * One menu, Clover's prices: the owners read the Clover menu (the test
 * Worker's fake Clover, tests/server.mjs), link a dish by hand (a price can
 * only ever come from Clover, so there's no unlinking), put a Clover item on
 * the website, and the pickup page and the home page menu show Clover's
 * prices. Each dish's editor (a sheet over the Menu tab on a phone, beside
 * the list on a computer) sets its words, pages and add-ons; Print menu makes
 * the 11 × 17 page. The list narrows to one section, and the add-ons are a
 * section of their own: made from Clover items, each with the dishes it goes
 * with, and offered and charged on the pickup page. So is the Caesar salad
 * upgrade (priced by Clover's Caesar Upgrade item), and the salad dressings
 * are kept here too.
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
  await saved(page, "Refreshed the menu from Clover (14 items)");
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

test("one section at a time, and add-ons made from Clover items, switched on per dish, offered and charged", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await tab(page, "Menu").click();
  await card(page, "Prices from Clover").getByRole("button", { name: "Refresh from Clover" }).click();
  await saved(page, "Refreshed the menu from Clover (14 items)");
  const menu = card(page, "Menu");
  const editor = page.locator("[data-dish-editor]");
  const sections = menu.getByRole("radiogroup", { name: "Section" });

  // One section at a time; on a phone the row scrolls sideways inside the card, not the page
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await sections.getByRole("radio", { name: /^Drinks/ }).click();
  await expect(menu.getByRole("heading", { name: "Drinks" })).toBeVisible();
  await expect(menu.getByRole("button", { name: /^Coffee/ })).toBeVisible();
  await expect(menu.getByRole("button", { name: /^Chicken Marsala/ })).toHaveCount(0);
  await sections.getByRole("radio", { name: /^Add-ons/ }).click();
  await expect(menu.getByRole("heading", { name: "Add-ons" })).toBeVisible();
  await expect(menu.getByRole("button", { name: /^Chicken\s*\+\$7 · with \d+ dishes/ })).toBeVisible();
  await expect(menu.getByRole("button", { name: /^Pasta\s*\+\$5 · with 1 dish$/ })).toBeVisible();
  await expect(menu.getByRole("button", { name: /^Coffee/ })).toHaveCount(0);

  // An item in Clover's Add On category goes on as an add-on, not a dish
  const extra = card(page, "In Clover, not on the website");
  await extra.getByRole("listitem").filter({ hasText: "White Sauce" }).getByRole("button", { name: "Put on the website" }).click();
  await expect(editor.getByRole("radio", { name: "An add-on" })).toHaveAttribute("aria-checked", "true");
  await expect(editor).toContainText("$4 from Clover (White Sauce)");
  await expect(editor.getByLabel("Name on the menu")).toHaveValue("White Sauce");
  await editor.locator("summary").filter({ hasText: "Pasta" }).click();
  await editor.getByLabel("Bolognese Lasagna").check();
  await editor.getByRole("button", { name: "Make it an add-on" }).click();
  await saved(page, "Made White Sauce an add-on ($4, from Clover): with 1 dish");
  await expect(menu.getByRole("button", { name: /^White Sauce\s*From Clover\s*\+\$4 · with 1 dish/ })).toBeVisible();
  // ...or from the Add-ons section
  await menu.getByRole("button", { name: "New add-on from Clover" }).click();
  await menu.getByRole("button", { name: /^Meat Ball · Add On \$10/ }).click();
  await expect(editor.getByRole("radio", { name: "An add-on" })).toHaveAttribute("aria-checked", "true");
  await editor.getByRole("button", { name: "Make it an add-on" }).click();
  await saved(page, "Made Meat Ball an add-on ($10, from Clover): not offered with any dish");
  await expect(menu.getByRole("listitem").filter({ hasText: "Meat Ball" })).toContainText("Not offered with any dish");

  // Tuscan Pasta's editor: white sauce on, shrimp off
  await sections.getByRole("radio", { name: /^Pasta/ }).click();
  await menu.getByRole("button", { name: /^Tuscan Pasta/ }).click();
  const addOns = editor.locator("section").filter({ has: page.getByRole("heading", { name: "Add-ons" }) });
  await expect(addOns.getByRole("switch", { name: /^Chicken/ })).toHaveAttribute("aria-checked", "true");
  await expect(addOns.getByRole("switch", { name: /^White Sauce/ })).toHaveAttribute("aria-checked", "false");
  await addOns.getByRole("switch", { name: /^White Sauce/ }).click();
  await addOns.getByRole("switch", { name: /^Shrimp/ }).click();
  await editor.getByRole("button", { name: "Save" }).click();
  await saved(page, "Saved Tuscan Pasta on the website menu");
  await expect(editor).toHaveCount(0);
  // The add-on's own editor shows it, and the dishes it goes with
  await sections.getByRole("radio", { name: /^Add-ons/ }).click();
  await expect(menu.getByRole("button", { name: /^White Sauce.*with 2 dishes/ })).toBeVisible();
  await menu.getByRole("button", { name: /^White Sauce/ }).click();
  await expect(editor.getByLabel("Tuscan Pasta")).toBeChecked();
  await expect(editor.getByLabel("Bolognese Lasagna")).toBeChecked();
  await expect(editor.getByLabel("Chicken Marsala")).not.toBeChecked();
  await editor.getByRole("button", { name: "Never mind" }).click();

  // The pickup page offers it with its dishes, and charges for it
  await page.goto("pickup");
  await page.getByRole("tab", { name: /^Pasta/ }).click();
  await page.getByRole("button", { name: "Add Bolognese Lasagna" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("radio", { name: "Soup" }).check();
  await sheet.getByRole("checkbox", { name: /Add white sauce/ }).check();
  await expect(sheet.getByRole("checkbox", { name: /Add meat ball/ })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: /Add to order · \$30/ })).toBeVisible();
  await sheet.getByRole("button", { name: /Add to order/ }).click();
  const summary = page.locator("aside").filter({ hasText: "Your order" });
  await expect(summary).toContainText("white sauce");
  await expect(summary).toContainText("$30");

  // The home page menu says so: not every pasta has shrimp now, so each that does says it
  await page.goto("");
  await page.locator("#menu").scrollIntoViewIfNeeded();
  await expect(page.locator('astro-island[component-url*="MenuBoard"]')).not.toHaveAttribute("ssr", /.*/);
  await page.getByRole("tab", { name: "Pasta" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByRole("listitem").filter({ hasText: "Tuscan Pasta" })).toContainText("Add white sauce +$4.");
  await expect(panel.getByRole("listitem").filter({ hasText: "Bolognese Lasagna" })).toContainText("Add shrimp +$8 or white sauce +$4.");
  await expect(panel).toContainText("Add chicken $7");
});

test("salad dressings: kept in the Menu tab, chosen with a house salad and with a salad on the pickup page", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await tab(page, "Menu").click();
  await card(page, "Prices from Clover").getByRole("button", { name: "Refresh from Clover" }).click();
  await saved(page, "Refreshed the menu from Clover (14 items)");
  const menu = card(page, "Menu");
  const editor = page.locator("[data-dish-editor]");
  const sections = menu.getByRole("radiogroup", { name: "Section" });

  // The dressings are their own section: menu-data.js's to start with
  await sections.getByRole("radio", { name: /^Dressings 5/ }).click();
  await expect(menu.getByRole("heading", { name: "Salad dressings" })).toBeVisible();
  await expect(menu.getByRole("button", { name: /^Chicken Marsala/ })).toHaveCount(0);
  await menu.getByRole("button", { name: /^Sweet Italian, Ranch, Balsamic vinegar, Caesar, Blue cheese/ }).click();
  // A new one, one out for now, Ranch first, and the Caesar salad comes with a choice too
  await editor.getByLabel("New dressing").fill("Honey mustard");
  await editor.getByLabel("New dressing").press("Enter");
  await expect(editor.getByLabel("Dressing 6")).toHaveValue("Honey mustard");
  await editor.getByRole("switch", { name: "Offer Blue cheese" }).click();
  await expect(editor.getByRole("switch", { name: "Offer Blue cheese" })).toHaveAttribute("aria-checked", "false");
  await editor.getByRole("button", { name: "Move Ranch up" }).click();
  await expect(editor.getByLabel("Dressing 1")).toHaveValue("Ranch");
  // (Salads starts open: it has dishes that come with a choice)
  await expect(editor.getByLabel("House Salad")).toBeChecked();
  await editor.getByLabel("Caesar Salad").check();
  await editor.getByRole("button", { name: "Save" }).click();
  await saved(page, "Saved the salad dressings: 5 offered, with 8 dishes and the house salad side");
  await expect(menu.getByRole("button", { name: /^Ranch, Sweet Italian, Balsamic vinegar, Caesar, Honey mustard/ })).toContainText("Not offered now: Blue cheese");
  // A salad's editor shows it
  await sections.getByRole("radio", { name: /^Salads/ }).click();
  await menu.getByRole("button", { name: /^Caesar Salad/ }).click();
  await expect(editor.getByRole("switch", { name: /^Choice of dressing/ })).toHaveAttribute("aria-checked", "true");
  await editor.getByRole("button", { name: "Never mind" }).click();

  // The pickup page: chosen with the house salad (not with soup), and with the Caesar
  await page.goto("pickup");
  await page.getByRole("tab", { name: /^Entrées/ }).click();
  await page.getByRole("button", { name: "Add Chicken Marsala" }).click();
  const sheet = page.getByRole("dialog", { name: "Chicken Marsala" });
  await sheet.getByRole("radio", { name: "Soup" }).check();
  await expect(sheet.getByRole("radio", { name: "Ranch" })).toHaveCount(0);
  await sheet.getByRole("radio", { name: "House salad" }).check();
  // The ones offered, in the owners' order
  await expect(sheet.getByRole("group", { name: /House salad dressing/ }).locator("label")).toHaveText(["Ranch", "Sweet Italian", "Balsamic vinegar", "Caesar", "Honey mustard"]);
  await sheet.getByRole("button", { name: /Add to order/ }).click();
  await expect(sheet.getByRole("alert")).toHaveText("Please choose a dressing for the house salad.");
  await sheet.getByRole("radio", { name: "Honey mustard" }).check();
  await sheet.getByRole("button", { name: /Add to order · \$28/ }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole("tab", { name: /^Salads/ }).click();
  await page.getByRole("button", { name: "Add Caesar Salad" }).click();
  const salad = page.getByRole("dialog", { name: "Caesar Salad" });
  await salad.getByRole("button", { name: /Add to order/ }).click();
  await expect(salad.getByRole("alert")).toHaveText("Please choose a dressing.");
  await salad.getByRole("radio", { name: "Caesar", exact: true }).check();
  await salad.getByRole("button", { name: /Add to order · \$14/ }).click();
  const summary = page.locator("aside").filter({ hasText: "Your order" });
  await expect(summary).toContainText("House salad · Honey mustard dressing");
  await expect(summary).toContainText("Caesar dressing");
  await page.getByRole("button", { name: "No tip", exact: true }).click();
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await page.getByRole("button", { name: /Place test order/ }).click();
  await expect(page.getByRole("heading", { name: "Order P-1001 is in." })).toBeVisible();
  await expect(page.getByLabel("Kitchen ticket")).toContainText("Dressing: Honey mustard");
  await expect(page.getByLabel("Kitchen ticket")).toContainText("Dressing: Caesar");

  // The home page menu's Salads line follows the list
  await page.goto("");
  await page.locator("#menu").scrollIntoViewIfNeeded();
  await expect(page.locator('astro-island[component-url*="MenuBoard"]')).not.toHaveAttribute("ssr", /.*/);
  await page.getByRole("tab", { name: "Salads" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel).toContainText("Dressings: Ranch, Sweet Italian, Balsamic vinegar, Caesar or Honey mustard");
  await expect(panel).not.toContainText("Blue cheese");
});

test("the Caesar salad upgrade: priced from Clover, offered in place of the house salad, turned off and on in the Menu tab", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await tab(page, "Menu").click();
  await card(page, "Prices from Clover").getByRole("button", { name: "Refresh from Clover" }).click();
  await saved(page, "Refreshed the menu from Clover (14 items)");
  const menu = card(page, "Menu");
  const editor = page.locator("[data-dish-editor]");
  const sections = menu.getByRole("radiogroup", { name: "Section" });

  // Listed with the add-ons, linked to Clover's Caesar Upgrade by its name
  await sections.getByRole("radio", { name: /^Add-ons/ }).click();
  const row = menu.getByRole("button", { name: /^Caesar salad upgrade/ });
  await expect(row).toHaveText(/\+\$4 · in place of the house salad$/);
  await row.click();
  await expect(editor).toContainText("$4 from Clover (Caesar Upgrade) · matched by name");
  const offer = editor.getByRole("switch", { name: /^Offer the Caesar salad upgrade/ });
  await expect(offer).toHaveAttribute("aria-checked", "true");
  await expect(editor).toContainText("The menu says “Upgrade to a Caesar salad +$4” under Entrées and Pasta.");
  // Off for now
  await offer.click();
  await editor.getByRole("button", { name: "Save" }).click();
  await saved(page, "Stopped offering the Caesar salad upgrade");
  await expect(row).toContainText("Not offered");

  // The pickup page: the house salad or soup, as before
  await page.goto("pickup");
  await page.getByRole("tab", { name: /^Entrées/ }).click();
  await page.getByRole("button", { name: "Add Chicken Marsala" }).click();
  const sheet = page.getByRole("dialog", { name: "Chicken Marsala" });
  await expect(sheet.getByRole("radio", { name: "Soup" })).toBeVisible();
  await expect(sheet.getByRole("radio", { name: /Caesar salad/ })).toHaveCount(0);

  // Back on
  await page.goto("kitchen");
  await tab(page, "Menu").click();
  await sections.getByRole("radio", { name: /^Add-ons/ }).click();
  await row.click();
  await offer.click();
  await editor.getByRole("button", { name: "Save" }).click();
  await saved(page, "Offering the Caesar salad upgrade in place of the house salad");

  // Ordered: $4 more, no dressing to choose (it comes with Caesar dressing), and the kitchen sees it's the upgrade
  await page.goto("pickup");
  await page.getByRole("tab", { name: /^Entrées/ }).click();
  await page.getByRole("button", { name: "Add Chicken Marsala" }).click();
  await sheet.getByRole("button", { name: "Add to order · $28.00" }).click();
  await expect(sheet.getByRole("alert")).toHaveText("Please choose house salad, Caesar salad or soup.");
  await sheet.getByRole("radio", { name: /^Caesar salad/ }).check();
  await expect(sheet.getByRole("radio", { name: "Ranch" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Add to order · $32.00" }).click();
  await expect(sheet).toBeHidden();
  const summary = page.locator("aside").filter({ hasText: "Your order" });
  await expect(summary).toContainText("Caesar salad (upgrade)");
  await expect(summary).toContainText("$32");
  await page.getByRole("button", { name: "No tip", exact: true }).click();
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await page.getByRole("button", { name: /Place test order/ }).click();
  await expect(page.getByRole("heading", { name: /^Order P-\d+ is in\.$/ })).toBeVisible();
  await expect(page.getByLabel("Kitchen ticket")).toContainText("Side: Caesar salad (upgrade)");
  await expect(page.getByLabel("Kitchen ticket")).not.toContainText("Dressing");

  // The home page menu says so under Entrées
  await page.goto("");
  await page.locator("#menu").scrollIntoViewIfNeeded();
  await expect(page.locator('astro-island[component-url*="MenuBoard"]')).not.toHaveAttribute("ssr", /.*/);
  await page.getByRole("tab", { name: "Entrées" }).click();
  await expect(page.getByRole("tabpanel")).toContainText("Served with a house salad or soup · Upgrade to a Caesar salad +$4");
});
