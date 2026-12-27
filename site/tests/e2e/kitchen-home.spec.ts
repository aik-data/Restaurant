/*
 * The owners' way around the kitchen app: Home (what needs them, the quick buttons), Find
 * anything, More on a phone, sections in the address, the text size, and signing in with taps.
 */
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { TASKS } from "../../src/lib/kitchen-tasks.js";
import { expect, openTab, placePickupOrder, resetEmails, setNow, test, WORKER } from "./helpers";

const OWNER = "975310";
const STAFF = "246810";
const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;
const card = (page: Page, title: string | RegExp) => page.locator("section").filter({ has: page.getByRole("heading", { name: title }) });

async function signIn(page: Page) {
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("PIN", { exact: true }).fill(OWNER);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Good afternoon, Mom")).toBeVisible();
}
const noSideways = async (page: Page, where: string) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${where} fits the screen`).toBeLessThanOrEqual(0);

test("signing in with taps: a name used on this device, then the number keys; staff open on Orders", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await page.evaluate(() => localStorage.removeItem("perfetto-kitchen-pass"));
  await page.evaluate(() => localStorage.setItem("perfetto-kitchen-names", JSON.stringify(["Mom", "Luis"])));
  await page.reload();
  await page.getByRole("button", { name: "Luis" }).click();
  await expect(page.getByLabel("Your name")).toHaveValue("Luis");
  const keys = page.getByRole("group", { name: "Number keys" });
  for (const d of "2469") await keys.getByRole("button", { name: d, exact: true }).click();
  await keys.getByRole("button", { name: "Delete the last number" }).click();
  for (const d of "810") await keys.getByRole("button", { name: d, exact: true }).click();
  await expect(page.getByLabel("PIN", { exact: true })).toHaveValue(STAFF);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Taking online orders")).toBeVisible();
  // Nothing of the owners': no Home, no Find anything
  await expect(page.getByRole("button", { name: "Find anything" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Kitchen app" }).getByRole("button", { name: "Home" })).toHaveCount(0);
});

test("Home: what needs the owners, and the quick buttons do their job right there", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  const needs = card(page, /^Needs you/);
  await expect(needs).toContainText("Tonight's soup isn't set");
  await needs.getByRole("button", { name: /^Pick the soup/ }).click();
  const soup = page.getByRole("dialog", { name: "Tonight's soup" });
  await soup.getByLabel("New soup").fill("Minestrone");
  await soup.getByRole("button", { name: "Set", exact: true }).click();
  await expect(soup).toContainText("Tonight: Minestrone");
  await page.keyboard.press("Escape");
  await expect(needs).toContainText("You're all caught up");

  await placePickupOrder();
  await fetch(WORKER + "/", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788" },
    body: JSON.stringify({ kind: "event", eventType: "Rehearsal dinner", date: "2027-01-16", guests: 40, name: "Ana Cruz", phone: "661-555-0102", email: "ana@example.com", website: "" }),
  });
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(needs).toContainText("1 online order to make");
  await expect(needs).toContainText("Next: Maria Lopez at 5:15 PM.");
  await expect(needs).toContainText("Ana Cruz is asking about a private event");
  await expect(card(page, "Coming up tonight")).toContainText("Maria Lopez");

  // Pausing asks first; then Home says so, with the way back
  await page.getByRole("button", { name: "Pause online orders" }).click();
  await page.getByRole("button", { name: "Yes, pause them" }).click();
  await expect(needs).toContainText("Online orders are paused");
  await needs.getByRole("button", { name: /^Turn back on/ }).click();
  await expect(needs).not.toContainText("Online orders are paused");

  await page.getByRole("button", { name: "Sold out of a dish" }).click();
  const sold = page.getByRole("dialog", { name: "Sold out tonight" });
  await sold.getByRole("switch").first().click();
  await expect(sold.getByRole("switch", { checked: true })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Sold out of a dish" })).toContainText("1 sold out");

  await page.getByRole("button", { name: "Add a reservation" }).click();
  await expect(page.getByRole("dialog").getByLabel("Name")).toBeVisible();
  await page.keyboard.press("Escape");
  await openTab(page, "Home");
  await needs.getByRole("button", { name: /^Answer/ }).click();
  await expect(page.getByRole("heading", { name: "Catering", exact: false }).first()).toBeVisible();
  await expect(page).toHaveURL(/#catering$/);
});

test("a link in an email opens its tab, after signing in too", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await page.goto("kitchen#history");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("PIN", { exact: true }).fill(OWNER);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Sales/);
});

test("Find anything: plain words lead to the right card, and every task leads somewhere real", async ({ page }) => {
  test.setTimeout(150_000);
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await page.keyboard.press("Control+k");
  const find = page.getByRole("dialog", { name: "Find anything" });
  await find.getByLabel("What do you want to do?").fill("christmas closed");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Holidays and special hours" })).toBeInViewport();
  await page.getByRole("button", { name: "Find anything" }).click();
  await find.getByLabel("What do you want to do?").fill("zzz");
  await expect(find).toContainText("Nothing found");
  await find.getByRole("button", { name: "Close" }).click();

  // Cards that only show once there's something to show (sales)
  const later = new Set(["When you're busy", "Every night, by how busy it was"]);
  // Ones that open over the page, and the way out of each
  const over: Record<string, [string | RegExp, string | RegExp]> = {
    "reservations/add": ["Add a reservation", "Close"], "reservations/door": ["Door list", /^Close/], "catering/add": ["Add a catering job", "Close"],
    "home/setup": ["What's on Home", "Done"], "tonight/board": [/board/i, /^Close/], "menu/board": ["Specials board", /^Close/],
  };
  for (const t of TASKS) {
    const at = t.tab + (t.section ? "/" + t.section : "");
    await page.getByRole("button", { name: "Find anything" }).click();
    await find.getByRole("button", { name: t.do }).click();
    await expect(find).toHaveCount(0);
    if (t.card && !later.has(t.card)) await expect(page.getByRole("main").getByRole("heading", { name: t.card, exact: true }).first(), t.do).toBeAttached();
    // (Adding something opens its form, and the address goes back to the tab's)
    if (t.section !== "add") await expect(page, t.do).toHaveURL(new RegExp(`#${at}$`));
    if (!over[at]) continue;
    const box = page.getByRole("dialog", { name: over[at][0] });
    await expect(box, t.do).toBeVisible();
    await box.getByRole("button", { name: over[at][1] }).last().click();
    await expect(box, t.do).toHaveCount(0);
  }
});

test("the largest text: remembered on this device, every screen still fits, and it passes the accessibility checks", async ({ page }) => {
  test.setTimeout(150_000);
  await resetEmails();
  await setNow(page);
  await placePickupOrder();
  await signIn(page);
  await expect(page.getByRole("button", { name: "Text size" })).toHaveCount(0); // only in Settings
  await openTab(page, "Settings", "This device");
  await page.getByRole("radio", { name: "Largest" }).click();
  await openTab(page, "Home");
  await page.reload();
  await expect(page.getByText("Good afternoon, Mom")).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe("22px");

  const check = async (where: string) => {
    await noSideways(page, where);
    const { violations } = await new AxeBuilder({ page: page as never }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).disableRules(["region"]).analyze();
    expect(violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")})`)).toEqual([]);
  };
  await check("Home");
  if (phone(page)) {
    await page.getByRole("button", { name: /^More/ }).click();
    await check("More");
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: "Find anything" }).click();
  await check("Find anything");
  await page.keyboard.press("Escape");
  const screens = [...new Set(TASKS.map((t) => (t.section ? `${t.tab}/${t.section}` : t.tab)))];
  for (const s of screens) {
    await page.goto("about:blank");
    await page.goto("kitchen#" + s); // a link straight to it, as in an email
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByText("Loading…", { exact: true })).toHaveCount(0);
    await page.waitForTimeout(250);
    await check(s);
  }
});
