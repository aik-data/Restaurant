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
 * are kept here too. The owners' specials (tonight's, and the nights to come),
 * the specials board, and the limited menu.
 */
import type { Page } from "@playwright/test";
import { WORKER, expect, openSection, openTab, resetEmails, sentEmails, setNow, test, sure } from "./helpers";

const OWNER = "975310";
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Kitchen app" }).getByRole("button", { name: new RegExp(`^${name}`) });
const saved = (page: Page, text: string | RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();
const card = (page: Page, title: string) => page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

async function signIn(page: Page) {
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("PIN", { exact: true }).fill(OWNER);
  await page.getByRole("button", { name: "Sign in" }).click();
  await openTab(page, "Orders"); // the owners start on Home
  await expect(page.getByText("Taking online orders")).toBeVisible();
}

test("the owners link the menu to Clover, and the website shows Clover's prices", async ({ page }, info) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await openTab(page, "Menu", "Clover");

  const prices = card(page, "Prices from Clover");
  await expect(prices).toContainText("Not read from Clover yet.");
  await prices.getByRole("button", { name: "Refresh from Clover" }).click();
  await saved(page, "Refreshed the menu from Clover (15 items)");
  await expect(prices.getByRole("switch")).toHaveCount(0); // no switch: Clover's prices are always the ones

  // Exact names linked themselves, with Clover's price; a near name is linked by hand from the suggestions, in the dish's editor
  await openSection(page, "Dishes");
  const menu = card(page, "Menu");
  const editor = page.locator("[data-dish-editor]");
  await expect(menu.getByRole("listitem").filter({ hasText: "Chicken Marsala" }).first()).toContainText("$28");
  await menu.getByRole("button", { name: /^Chicken Marsala/ }).click();
  await expect(editor.getByText("$28 from Clover (Chicken Marsala)")).toBeVisible();
  if (info.project.name === "desktop") {
    // On a computer the editor opens beside the list, in place of the card on the right, with the dish marked in the list
    await expect(menu.getByRole("button", { name: /^Chicken Marsala/ })).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(card(page, "Print and sold out")).toHaveCount(0);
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
  await openSection(page, "Clover");
  const extra = card(page, "In Clover, not on the website");
  const garlic = extra.getByRole("listitem").filter({ hasText: "Garlic Bread" });
  await garlic.getByRole("button", { name: "Put on the website" }).click();
  await expect(editor.getByLabel("Section")).toHaveValue("appetizers");
  await editor.getByLabel("Description").fill("Toasted, with garlic butter.");
  await editor.getByRole("button", { name: "Put it on the website" }).click();
  await saved(page, "Put Garlic Bread on the website menu ($6, from Clover)");
  await extra.getByRole("listitem").filter({ hasText: "Kids Spaghetti" }).getByRole("button", { name: "Not for the website" }).click();
  await saved(page, "Marked Kids Spaghetti as not for the website");

  await openSection(page, "Dishes");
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
  await expect(card(page, "Print and sold out")).toContainText("Out of stock: Insalata della Casa");
  await casa.getByLabel("Insalata della Casa", { exact: true }).selectOption("in");
  await saved(page, /Insalata della Casa/);
  await page.getByRole("button", { name: "Print menu" }).click();
  await expect(page).toHaveURL(/#menu\/print$/);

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

  // The printed menu: what the menu page shows, on 11 × 17 paper, front and back (its old page leads there)
  await page.goto("print-menu");
  await expect(page).toHaveURL(/kitchen#menu\/print$/);
  const sheet = page.locator(".pf-pages[data-ready]");
  await expect(sheet).toContainText("Pesto Pasta");
  await expect(sheet).toContainText("Insalata della Casa");
  await expect(sheet).toContainText("Mixed greens, tomato, cucumber, red onion.");
  await expect(sheet).not.toContainText("Garlic Bread");
  await expect(sheet.locator(".pf-dish").filter({ hasText: "Chicken Marsala" }).first()).toContainText("$28");
  await expect(page.getByLabel("Front", { exact: true })).toContainText("Appetizers");
  await expect(page.getByLabel("Front", { exact: true })).toContainText(/on the back$/);
  await expect(page.getByLabel("Back", { exact: true })).toContainText("(661) 822-1711");
  // Each section once, whole in one column; every column fits on its side
  for (const title of ["Appetizers", "Entrées", "Pasta", "Wine & Drinks"]) await expect(sheet.getByRole("heading", { name: title, exact: true })).toHaveCount(1);
  const cols = await sheet.locator(".pf-col").evaluateAll((els) => els.map((el) => el.scrollHeight - el.clientHeight));
  expect(cols).toHaveLength(4);
  for (const over of cols) expect(over).toBeLessThanOrEqual(1);
  expect(await sheet.locator(".pf-page").evaluateAll((els) => els.map((el) => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight]))).toEqual([[1056, 1632], [1056, 1632]]); // 11 × 17 in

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
  await openTab(page, "Menu");
  await openSection(page, "Clover");
  await card(page, "Prices from Clover").getByRole("button", { name: "Refresh from Clover" }).click();
  await saved(page, "Refreshed the menu from Clover (15 items)");
  await openSection(page, "Dishes");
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
  await openSection(page, "Clover");
  const extra = card(page, "In Clover, not on the website");
  await extra.getByRole("listitem").filter({ hasText: "Extra Cheese" }).getByRole("button", { name: "Put on the website" }).click();
  await expect(editor.getByRole("radio", { name: "An add-on" })).toHaveAttribute("aria-checked", "true");
  await expect(editor).toContainText("$4 from Clover (Extra Cheese)");
  await expect(editor.getByLabel("Name on the menu")).toHaveValue("Extra Cheese");
  await editor.locator("summary").filter({ hasText: "Pasta" }).click();
  await editor.getByLabel("Bolognese Lasagna").check();
  await editor.getByRole("button", { name: "Make it an add-on" }).click();
  await saved(page, "Made Extra Cheese an add-on ($4, from Clover): with 1 dish");
  await openSection(page, "Dishes");
  await sections.getByRole("radio", { name: /^Add-ons/ }).click();
  await expect(menu.getByRole("button", { name: /^Extra Cheese\s*From Clover\s*\+\$4 · with 1 dish/ })).toBeVisible();
  // ...or from the Add-ons section
  await menu.getByRole("button", { name: "New add-on from Clover" }).click();
  await menu.getByRole("button", { name: /^Truffle Oil · Add On \$10/ }).click();
  await expect(editor.getByRole("radio", { name: "An add-on" })).toHaveAttribute("aria-checked", "true");
  await editor.getByRole("button", { name: "Make it an add-on" }).click();
  await saved(page, "Made Truffle Oil an add-on ($10, from Clover): not offered with any dish");
  await expect(menu.getByRole("listitem").filter({ hasText: "Truffle Oil" })).toContainText("Not offered with any dish");

  // Carbonara's editor: extra cheese on, shrimp off
  await sections.getByRole("radio", { name: /^Pasta/ }).click();
  await menu.getByRole("button", { name: /^Carbonara/ }).click();
  const addOns = editor.locator("section").filter({ has: page.getByRole("heading", { name: "Add-ons" }) });
  await expect(addOns.getByRole("switch", { name: /^Chicken/ })).toHaveAttribute("aria-checked", "true");
  await expect(addOns.getByRole("switch", { name: /^Extra Cheese/ })).toHaveAttribute("aria-checked", "false");
  await addOns.getByRole("switch", { name: /^Extra Cheese/ }).click();
  await addOns.getByRole("switch", { name: /^Shrimp/ }).click();
  await editor.getByRole("button", { name: "Save" }).click();
  await saved(page, "Saved Carbonara on the website menu");
  await expect(editor).toHaveCount(0);
  // The add-on's own editor shows it, and the dishes it goes with
  await sections.getByRole("radio", { name: /^Add-ons/ }).click();
  await expect(menu.getByRole("button", { name: /^Extra Cheese.*with 2 dishes/ })).toBeVisible();
  await menu.getByRole("button", { name: /^Extra Cheese/ }).click();
  await expect(editor.getByLabel("Carbonara")).toBeChecked();
  await expect(editor.getByLabel("Bolognese Lasagna")).toBeChecked();
  await expect(editor.getByLabel("Chicken Marsala")).not.toBeChecked();
  await editor.getByRole("button", { name: "Never mind" }).click();

  // The pickup page offers it with its dishes, and charges for it
  await page.goto("pickup");
  await page.getByRole("tab", { name: /^Pasta/ }).click();
  await page.getByRole("button", { name: "Add Bolognese Lasagna" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("radio", { name: "Soup" }).check();
  await sheet.getByRole("checkbox", { name: /Add extra cheese/ }).check();
  await expect(sheet.getByRole("checkbox", { name: /Add truffle oil/ })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: /Add to order · \$30/ })).toBeVisible();
  await sheet.getByRole("button", { name: /Add to order/ }).click();
  const summary = page.locator("aside").filter({ hasText: "Your order" });
  await expect(summary).toContainText("extra cheese");
  await expect(summary).toContainText("$30");

  // The home page menu says so: not every pasta has shrimp now, so each that does says it
  await page.goto("");
  await page.locator("#menu").scrollIntoViewIfNeeded();
  await expect(page.locator('astro-island[component-url*="MenuBoard"]')).not.toHaveAttribute("ssr", /.*/);
  await page.getByRole("tab", { name: "Pasta" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByRole("listitem").filter({ hasText: "Carbonara" })).toContainText("Add extra cheese +$4.");
  await expect(panel.getByRole("listitem").filter({ hasText: "Bolognese Lasagna" })).toContainText("Add shrimp +$8 or extra cheese +$4.");
  await expect(panel).toContainText("Add chicken $7");
});

test("salad dressings: kept in the Menu tab, chosen with a house salad and with a salad on the pickup page", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await openTab(page, "Menu");
  await openSection(page, "Clover");
  await card(page, "Prices from Clover").getByRole("button", { name: "Refresh from Clover" }).click();
  await saved(page, "Refreshed the menu from Clover (15 items)");
  await openSection(page, "Dishes");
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
  await openTab(page, "Menu");
  await openSection(page, "Clover");
  await card(page, "Prices from Clover").getByRole("button", { name: "Refresh from Clover" }).click();
  await saved(page, "Refreshed the menu from Clover (15 items)");
  await openSection(page, "Dishes");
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
  await openTab(page, "Menu");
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
  await expect(page.getByRole("tabpanel")).toContainText("Served with garlic bread and a house salad or soup · Upgrade to a Caesar salad +$4");
});

/** The Menu tab with Clover's menu read, on one of its sections */
async function menuFromClover(page: Page, section: string) {
  await openTab(page, "Menu", "Clover");
  await page.getByRole("button", { name: "Refresh from Clover" }).click();
  await saved(page, "Refreshed the menu from Clover (15 items)");
  await openSection(page, section);
}

test("your specials: one without its Clover item is finished first, then each runs in one tap, tonight or on a night to come", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await menuFromClover(page, "Specials");

  // They start with the specials moved off the menu: eight to begin with, the rest a tap away
  const tonight = card(page, "Tonight's specials");
  const yours = card(page, "Your specials");
  const list = yours.getByRole("list", { name: "Your specials" });
  const one = (name: string) => list.getByRole("listitem").filter({ hasText: name });
  await expect(list.getByRole("listitem")).toHaveCount(8);
  await yours.getByRole("button", { name: "Show all 11" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(11);
  await yours.getByLabel("Find a special").fill("vodka");
  await expect(list.getByRole("listitem")).toHaveCount(1);
  // One without its Clover item opens to be finished
  await list.getByRole("button", { name: /^Finish it ?: Vodka Sausage$/ }).click();
  const edit = card(page, "Edit Vodka Sausage");
  await expect(edit.getByRole("alert")).toContainText("Choose Vodka Sausage's item in Clover");
  await expect(edit.getByLabel(/Description/)).toHaveValue(/Creamy vodka sauce/);
  // On the generic Special, which is priced at the register: the price is typed here
  await edit.getByRole("button", { name: /^Special · Specials\s*price at register/ }).click();
  await expect(edit).toContainText("Special in Clover has no set price");
  await edit.getByLabel("Price", { exact: true }).fill("26");
  // The board beside it reads as it's typed
  const board = page.getByRole("region", { name: "What customers see" });
  await expect(board).toContainText("Vodka Sausage $26");
  await edit.getByRole("button", { name: "Run it tonight" }).click();
  await saved(page, "Running Vodka Sausage tonight: $26");
  await expect(tonight).toContainText("Vodka Sausage $26");
  await expect(one("Vodka Sausage")).toContainText("On tonight");
  // A new one, saved for later
  await tonight.getByRole("button", { name: "New special" }).click();
  const fresh = card(page, "New special");
  await fresh.getByLabel("Dish", { exact: true }).fill("Osso Buco");
  await fresh.getByRole("button", { name: /^Osso Buco · Specials \$32/ }).click();
  await fresh.getByRole("button", { name: "Save for later" }).click();
  await saved(page, "Added Osso Buco to the specials list");
  await expect(tonight).toContainText("Vodka Sausage $26");
  await expect(tonight).not.toContainText("Osso Buco");
  // One tap runs it tonight
  await yours.getByLabel("Find a special").fill("osso");
  await list.getByRole("button", { name: /^Run it tonight ?: Osso Buco$/ }).click();
  await saved(page, "Running Osso Buco tonight: $32 from Clover");
  await expect(one("Osso Buco")).toContainText("On tonight");
  await expect(tonight).toContainText("Osso Buco $32");
  await expect(page.getByRole("radio", { name: "Tonight: Vodka Sausage, Osso Buco" })).toBeVisible();

  // Another night: one that's on tonight is kept through it, and a new one is planned for it alone
  await page.getByRole("radio", { name: "Friday, December 4: no specials" }).click();
  await expect(card(page, "Friday's specials")).toContainText("Nothing set for that night yet.");
  await list.getByRole("button", { name: /^Keep through Fri ?: Osso Buco$/ }).click();
  await saved(page, "Running Osso Buco through Fri, Dec 4");
  await expect(card(page, "Friday's specials").getByRole("listitem")).toContainText("Tonight through Fri, Dec 4. It comes off by itself after that.");
  await card(page, "Friday's specials").getByRole("button", { name: "New special" }).click();
  await fresh.getByLabel("Dish", { exact: true }).fill("Lamb Piccata");
  await fresh.getByRole("button", { name: /^Special · Specials\s*price at register/ }).click();
  await fresh.getByLabel("Price", { exact: true }).fill("34");
  await expect(fresh).toContainText("Fri, Dec 4 only, once you run it.");
  await fresh.getByRole("button", { name: "Plan it for Fri, Dec 4" }).click();
  await saved(page, "Planned Lamb Piccata for Fri, Dec 4: $34");
  await expect(page.getByRole("radio", { name: "Friday, December 4: Osso Buco, Lamb Piccata" })).toBeVisible();
  // Moved up a day on its card
  const lamb = card(page, "Friday's specials").getByRole("listitem").filter({ hasText: "Lamb Piccata" });
  await lamb.getByLabel("First night").fill("2026-12-03");
  await lamb.getByRole("button", { name: "Save Lamb Piccata's nights" }).click();
  await saved(page, "Planned Lamb Piccata for Thu, Dec 3 through Fri, Dec 4");
  // Tonight hasn't got it, on the app or on the website
  await page.getByRole("radio", { name: /^Tonight:/ }).click();
  await expect(tonight).not.toContainText("Lamb Piccata");
  await page.goto("./");
  await expect(page.locator("[data-live-special]")).toContainText("Osso Buco");
  await expect(page.locator("[data-live-special]")).not.toContainText("Lamb Piccata");

  // On Thursday it's there by itself. A dish that's on more than tonight is asked about before it comes off.
  await setNow(page, "2026-12-03T23:00:00Z");
  await page.goto("kitchen#menu/specials");
  await expect(tonight).toContainText("Lamb Piccata $34");
  await tonight.getByRole("button", { name: /^Take it off ?: Lamb Piccata$/ }).click();
  await sure(page, "Take Lamb Piccata off?");
  await saved(page, "Took Lamb Piccata off the specials (it was running through Fri, Dec 4)");
  await expect(tonight).not.toContainText("Lamb Piccata");
  // Off the owners' list for good
  await yours.getByLabel("Find a special").fill("pasta perf");
  await list.getByRole("button", { name: /^(Finish it|Edit) ?: Pasta Perfetto$/ }).first().click();
  await card(page, "Edit Pasta Perfetto").getByRole("button", { name: "Take it off the list" }).click();
  await sure(page, "Take Pasta Perfetto off your list?");
  await saved(page, "Took Pasta Perfetto off the specials list");
  await yours.getByLabel("Find a special").fill("pasta perf");
  await expect(yours).toContainText("No special called “pasta perf”.");
});

test("the specials board: on a screen, printed for the door and the tables, and as an email to customers", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await menuFromClover(page, "Specials");
  const tonight = card(page, "Tonight's specials");
  await tonight.getByRole("button", { name: "New special" }).click();
  const fresh = card(page, "New special");
  await fresh.getByLabel("Dish", { exact: true }).fill("Osso Buco");
  await fresh.getByLabel(/Description/).fill("Braised veal shank, saffron risotto");
  await fresh.getByRole("button", { name: /^Osso Buco · Specials \$32/ }).click();
  await fresh.getByRole("button", { name: "Run it tonight" }).click();
  await expect(tonight).toContainText("Osso Buco $32");

  // Over the whole screen, for a TV or tablet customers can see: a chalkboard or a paper menu
  const see = page.getByRole("region", { name: "What customers see" });
  await see.getByRole("button", { name: "Show it on a screen" }).click();
  await expect(page).toHaveURL(/#menu\/board$/);
  const board = page.getByRole("dialog", { name: "Specials board" });
  await expect(board).toContainText("Tonight's special");
  await expect(board).toContainText("Osso Buco $32");
  await expect(board).toContainText("Braised veal shank, saffron risotto");
  const fills = async () => {
    const [box, size] = [await board.boundingBox(), page.viewportSize()!];
    expect([box!.width, box!.height]).toEqual([size.width, size.height]);
    expect(await board.evaluate((el) => [...el.querySelectorAll("div")].some((d) => d.scrollHeight > d.clientHeight + 2 && getComputedStyle(d).overflow === "hidden")), "all of it shows").toBe(false);
  };
  await fills();
  await board.getByRole("radio", { name: "Paper menu" }).click();
  await expect(board.getByRole("radio", { name: "Paper menu" })).toHaveAttribute("aria-checked", "true");
  await fills();
  // It keeps up with the app: sold out is crossed off by itself
  const token = await page.evaluate(() => JSON.parse(localStorage.getItem("perfetto-kitchen-pass") || "{}").token as string);
  const special = (await (await fetch(WORKER + "/status", { headers: { Origin: "http://localhost:8788" } })).json()).specials[0];
  await fetch(WORKER + "/kitchen/action", {
    method: "POST", headers: { Authorization: "Bearer " + token, Origin: "http://localhost:8788", "Content-Type": "application/json" },
    body: JSON.stringify({ action: "soldOut.tonight", id: special.id, value: true }),
  });
  await expect(board).toContainText("Sold out", { timeout: 30_000 });
  await board.getByRole("button", { name: /^Close/ }).click();
  await expect(board).toHaveCount(0);
  await expect(page).toHaveURL(/#menu\/specials$/);
  // With nothing left to sell there's nothing to print or email
  await expect(see.getByRole("button", { name: "Print a page" })).toBeDisabled();
  await expect(see.getByRole("button", { name: "Email it to customers" })).toBeDisabled();
  await tonight.getByRole("switch", { name: "Osso Buco Sold out" }).click();
  await saved(page, /Osso Buco/);
  await expect(see.getByRole("button", { name: "Print a page" })).toBeEnabled();

  // On paper: one big page, or four cards for the tables, on the Print screen
  await see.getByRole("button", { name: "Print a page" }).click();
  await expect(page).toHaveURL(/#menu\/print$/);
  const paper = page.locator(".pf-pages[data-ready]");
  await expect(paper.locator(".pf-card")).toHaveCount(1);
  await expect(paper).toContainText(/Perfetto.*Tuesday, December 1.*Osso Buco \$32/);
  await openSection(page, "Specials");
  await see.getByRole("button", { name: "Print cards for the tables" }).click();
  await expect(paper.locator(".pf-card")).toHaveCount(4);
  await openSection(page, "Specials");

  // By email: written for them in Promos, to look over and send
  await see.getByRole("button", { name: "Email it to customers" }).click();
  await expect(page).toHaveURL(/#promos/);
  await expect(page.getByLabel("Subject")).toHaveValue("Tonight at Perfetto: Osso Buco");
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(/Osso Buco, \$32\nBraised veal shank, saffron risotto/);
  expect(await sentEmails(), "nothing is sent until they send it").toHaveLength(0);
  // One that's being written isn't lost without asking
  await openTab(page, "Menu", "Specials");
  await see.getByRole("button", { name: "Email it to customers" }).click();
  const box = page.getByRole("alertdialog", { name: "Replace the email you're writing?" });
  await box.getByRole("button", { name: "Keep mine" }).click();
  await expect(page).toHaveURL(/#menu\/specials$/);
});

test("the limited menu: online pickup has only its dishes tonight, on the days it's planned for, or until it's switched back", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await menuFromClover(page, "Limited menu");
  const limited = card(page, "Limited menu"), dishes = card(page, "Pick its dishes");
  const phone = page.getByRole("region", { name: "The pickup page with the limited menu" });
  await expect(limited).toContainText("Off: online pickup has the full menu.");
  await expect(limited.getByRole("button", { name: "Switch to the limited menu" })).toBeDisabled();
  await expect(limited).toContainText("Pick its dishes first.");
  await expect(phone).toContainText("Pick some dishes");

  // Its dishes, by section; the picture beside them is what customers will see
  const pick = async (section: string, dish: string) => {
    const box = dishes.getByRole("checkbox", { name: dish, exact: true });
    if (!(await box.isVisible())) await dishes.locator("summary").filter({ hasText: section }).click();
    await box.check();
  };
  await pick("Entrées", "Chicken Marsala");
  await pick("Desserts", "Tiramisu");
  await expect(dishes).toContainText("2 picked");
  await expect(dishes).toContainText("2 changes not saved");
  await expect(phone).toContainText("Chicken Marsala");
  await expect(phone).not.toContainText("Bolognese Lasagna");
  await dishes.getByRole("button", { name: "Save", exact: true }).click();
  await saved(page, "Saved the limited menu: 2 dishes");
  await expect(dishes).not.toContainText("not saved");

  // Just for tonight: the full menu is back by itself in the morning
  await expect(limited.getByRole("radio", { name: "Just tonight" })).toHaveAttribute("aria-checked", "true");
  await limited.getByRole("button", { name: "Switch to the limited menu" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Customers can order only these 2 dishes (and tonight's specials) for the rest of tonight.");
  await sure(page, "Switch online pickup to the limited menu?");
  await saved(page, "Switched online pickup to the limited menu for tonight (2 dishes)");
  await expect(limited).toContainText("On: online pickup has only the limited menu (2 dishes).");
  await expect(limited).toContainText("The full menu is back by itself tomorrow.");
  await openSection(page, "Dishes");
  await expect(card(page, "Menu").getByRole("listitem").filter({ hasText: "Tiramisu" })).toContainText("Limited");
  await openTab(page, "Orders");
  await expect(page.getByText("Limited menu:", { exact: false })).toBeVisible();

  // The pickup page: only those dishes, and it says why
  await page.goto("pickup");
  await expect(page.getByText("Limited menu tonight.")).toBeVisible();
  await expect(page.locator("#pm-desserts")).toContainText("Tiramisu");
  await expect(page.locator("#pm-pasta")).toHaveCount(0);

  // The printed limited menu says so at the top
  await page.goto("kitchen#menu/limited");
  await page.getByRole("button", { name: "Print it for the tables" }).click();
  const printed = page.locator(".pf-pages[data-ready]");
  await expect(printed).toContainText("LIMITED MENU");
  await expect(printed).toContainText("Chicken Marsala");
  await expect(printed).not.toContainText("Bolognese Lasagna");
  await expect(printed.locator(".pf-page")).toHaveCount(1); // one side
  await openSection(page, "Limited menu");

  // Back to the full menu, then planned for New Year's Eve
  await page.goto("kitchen#menu/limited");
  await limited.getByRole("button", { name: "Back to the full menu" }).click();
  await saved(page, "Switched online pickup back to the full menu");
  await limited.getByRole("radio", { name: "Pick the days" }).click();
  await limited.getByLabel("First day").fill("2026-12-31");
  await expect(limited.getByLabel("Last day")).toHaveValue("2026-12-31");
  await limited.getByRole("button", { name: "Plan it for Thu, Dec 31" }).click();
  await saved(page, "Planned the limited menu for Thu, Dec 31 (2 dishes)");
  await expect(limited).toContainText("Planned: Thu, Dec 31 (2 dishes).");
  await expect(limited).toContainText("It has the full menu until then, and again after it.");
  await page.goto("pickup");
  await expect(page.locator("#pm-pasta")).toContainText("Bolognese Lasagna");
  await expect(page.getByText("Limited menu tonight.")).toHaveCount(0);

  // That night it's on by itself; the night after, off again
  await setNow(page, "2026-12-31T23:00:00Z");
  await page.goto("pickup");
  await expect(page.getByText("Limited menu tonight.")).toBeVisible();
  await expect(page.locator("#pm-pasta")).toHaveCount(0);
  await page.goto("kitchen#menu/limited");
  await expect(limited).toContainText("On: online pickup has only the limited menu (2 dishes).");
  // Moving it to a later day would take it off tonight: it asks first
  await limited.getByRole("button", { name: "Change the days" }).click();
  await limited.getByRole("radio", { name: "Pick the days" }).click();
  await limited.getByLabel("First day").fill("2027-01-08");
  await limited.getByRole("button", { name: "Plan it for Fri, Jan 8" }).click();
  const later = page.getByRole("alertdialog", { name: "Plan it for Fri, Jan 8?" });
  await expect(later).toContainText("it goes off right away");
  await later.getByRole("button", { name: "Keep it on" }).click();
  await expect(limited).toContainText("On: online pickup has only the limited menu (2 dishes).");
  await setNow(page, "2027-01-02T23:00:00Z");
  await page.reload();
  await expect(limited).toContainText("Off: online pickup has the full menu.");
  await page.goto("pickup");
  await expect(page.locator("#pm-pasta")).toContainText("Bolognese Lasagna");
});
