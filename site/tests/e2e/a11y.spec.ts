/* Accessibility: axe checks every page against WCAG 2.2 AA after scrolling it all into view. */
import AxeBuilder from "@axe-core/playwright";
import { PRICES, WORKER, expect, openSection, openTab, resetEmails, scrollThrough, setNow, test, openTile } from "./helpers";

// The last two: the home page and catering order with catering prices on (the :8790 copy)
for (const path of ["", "pickup", "reserve", "reservation.html?r=1&t=x", "order.html", "events.html", "privacy.html", "terms.html", "join.html", "gift-cards", "email.html?a=unsubscribe&c=1&t=x", "pay.html?l=AAAAAAAAAAAAAAAAAAAAAAAA", "404.html", PRICES, PRICES + "order.html"]) {
  test(`no accessibility problems on /${path}`, async ({ page }) => {
    await page.goto(path);
    await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true))); // the folded parts too
    await scrollThrough(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(600);
    // (cast: axe is typed against a slightly different Playwright version)
    const { violations } = await new AxeBuilder({ page: page as never })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
      .disableRules(["region"])
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")})`)).toEqual([]);
  });
}

// The kitchen app, signed in, on each of its screens
test("no accessibility problems in the kitchen app", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await page.goto("kitchen");
  const check = async () => {
    const { violations } = await new AxeBuilder({ page: page as never })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
      .disableRules(["region"])
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")})`)).toEqual([]);
  };
  // The app draws itself after the page loads: check the sign-in screen once it's there
  await expect(page.getByLabel("Your name")).toBeVisible();
  await check();
  const nav = (tab: string) => page.getByRole("navigation", { name: "Kitchen app" }).getByRole("button", { name: new RegExp("^" + tab) });
  // The kitchen view (staff PIN), and the owner PIN box on it
  await page.getByLabel("Your name").fill("Luis");
  await page.getByLabel("PIN", { exact: true }).fill("246810");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Taking online orders")).toBeVisible();
  await check();
  // The soup card (its photo across the top) with a soup on its list, and Edit the list
  const soup = await openTile(page, "Soup of the day");
  await soup.getByLabel("New soup").fill("Minestrone");
  await soup.getByRole("button", { name: "Set", exact: true }).click();
  await expect(soup).toContainText("Tonight: Minestrone");
  await expect(page.getByRole("status").filter({ hasText: "Set tonight's soup" })).toBeVisible();
  await page.waitForTimeout(400); // the note has faded in
  await check();
  await soup.getByRole("button", { name: "Edit the list" }).click();
  await expect(soup.getByRole("button", { name: "Take Minestrone off the list" })).toBeVisible();
  await check();
  await soup.getByRole("button", { name: "Done", exact: true }).first().click();
  await soup.getByRole("button", { name: "Close" }).click();
  // The pop-up that asks first
  await page.getByRole("switch", { name: /Pause online orders/ }).click();
  await check();
  await page.getByRole("alertdialog").getByRole("button", { name: "No, keep taking orders" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "On this device" })).toBeVisible();
  await check();
  await openTab(page, "Catering");
  await page.waitForTimeout(300);
  await check();
  await openTab(page, "Reservations");
  await expect(page.getByRole("button", { name: "Add reservation" })).toBeVisible();
  await check();
  await page.getByRole("button", { name: "Door list" }).click();
  await expect(page.getByRole("dialog", { name: "Door list" })).toBeVisible();
  await check();
  await page.getByRole("button", { name: /^Close/ }).click();
  // A phone booking the kitchen adds: new to the owners (their reservation log, below)
  const pass = await page.evaluate(() => JSON.parse(localStorage.getItem("perfetto-kitchen-pass") || "{}").token as string);
  const added = await fetch(WORKER + "/kitchen/reservations", {
    method: "POST", headers: { Authorization: "Bearer " + pass, Origin: "http://localhost:8788", "Content-Type": "application/json" },
    body: JSON.stringify({ action: "add", date: "2026-12-02", time: "18:00", party: 4, name: "Rossi", phone: "661-555-0110", notes: "Birthday" }),
  });
  expect(added.status).toBe(200);
  await openTab(page, "Gift");
  await expect(page.getByLabel("Gift card code")).toBeVisible();
  await check();
  await openTab(page, "Timesheet");
  await expect(page.getByText("Nobody is on the timesheet yet")).toBeVisible();
  await check();
  await page.getByRole("button", { name: "Owner" }).click();
  await expect(page.getByRole("dialog", { name: "Owner view" })).toBeVisible();
  await check();
  // The owner view, on each of its screens
  await page.getByRole("dialog").getByLabel("Your name").fill("Mom");
  await page.getByLabel("Owner PIN").fill("975310");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(nav("Home")).toBeVisible();
  await page.waitForTimeout(400);
  await check();
  for (const [tab, section] of [["Orders"], ["Catering"], ["Menu"], ["Menu", "Specials"], ["Menu", "Order pad"], ["Menu", "Limited menu"], ["Menu", "Print"], ["Gift"], ["Gift", "All cards"], ["Gift", "Bonus offer"], ["Hours"], ["Settings"]]) {
    await openTab(page, tab, section);
    await page.waitForTimeout(300);
    await check();
  }
  // Reservations, with the owners' settings, and the kitchen's booking new in the reservation log
  await openTab(page, "Reservations");
  await expect(page.getByRole("heading", { name: "New reservations (1)" })).toBeVisible();
  await check();
  await page.getByRole("button", { name: "Got it (R-1001, Rossi)" }).click();
  await expect(page.getByRole("heading", { name: "Reservation log" })).toBeVisible();
  await page.waitForTimeout(400); // the note has faded in
  await check();
  await openTab(page, "Settings", "Reservations");
  await expect(page.getByRole("switch", { name: /Guests can book/ })).toBeVisible();
  await check();
  // Employees: adding one (with an hourly rate); then, locked, the kitchen's Timesheet tab, its
  // keypad, a clock-in and My hours; then unlocked again, the hours and pay
  await openTab(page, "Employees");
  await page.getByRole("button", { name: "Add an employee" }).click();
  await page.locator("#emp-name").fill("Maria Lopez");
  await page.locator("#emp-pin").fill("4821");
  await page.locator("#emp-rate").fill("18.50");
  await check();
  await page.getByRole("dialog").getByRole("button", { name: "Add employee" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Lock", exact: true }).click();
  await openTab(page, "Timesheet");
  await page.getByRole("button", { name: "Clock in" }).click();
  await expect(page.getByRole("dialog", { name: "Clock in" })).toBeVisible();
  await check();
  await page.keyboard.type("4821");
  await expect(page.getByRole("dialog", { name: "Clocked in" })).toBeVisible();
  await check();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("since 3:00 PM")).toBeVisible();
  await check();
  await page.getByRole("button", { name: "My hours" }).click();
  await page.keyboard.type("4821");
  await expect(page.getByRole("dialog", { name: "Maria Lopez's hours" })).toContainText("on the clock");
  await check();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Owner" }).click();
  await page.getByRole("dialog").getByLabel("Your name").fill("Mom");
  await page.getByLabel("Owner PIN").fill("975310");
  await page.getByRole("button", { name: "Unlock" }).click();
  await openTab(page, "Employees");
  await expect(page.getByRole("region", { name: "Maria Lopez" })).toContainText("$18.50 an hour");
  await check();
  await page.getByRole("region", { name: "Maria Lopez" }).getByRole("button", { name: /Change Maria Lopez's shift/ }).click();
  await expect(page.getByRole("dialog", { name: "Maria Lopez's shift" })).toBeVisible();
  await check();
  await page.keyboard.press("Escape");
  // Promos, on each of its views
  await openTab(page, "Promos");
  for (const view of ["Emails", "Offers", "Codes", "Customers"]) {
    await page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: view }).click();
    await page.waitForTimeout(400);
    await check();
  }
});
