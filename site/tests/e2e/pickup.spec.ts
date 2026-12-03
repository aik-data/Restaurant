/* Online pickup ordering (test mode): menu, pickup times, tip, totals and sending. */
import type { Page } from "@playwright/test";
import { test, expect, resetEmails, sentEmails, setNow, status } from "./helpers";

const place = (page: Page) => page.getByRole("button", { name: /Place test order/ }).click();

/** An entrée or pasta: Add opens a panel to choose the house salad or soup, any extras, and how many */
async function addDish(page: Page, name: string, { side = "House salad", extras = [] as string[], qty = 1 } = {}) {
  await page.getByRole("button", { name: `Add ${name}` }).click();
  const sheet = page.getByRole("dialog", { name });
  await sheet.getByRole("radio", { name: side }).check();
  for (const x of extras) await sheet.getByRole("checkbox", { name: new RegExp(`Add ${x}`, "i") }).check();
  for (let i = 1; i < qty; i++) await sheet.getByRole("button", { name: `More: How many ${name}` }).click();
  await sheet.getByRole("button", { name: /Add to order/ }).click();
  await expect(sheet).toBeHidden();
}

test("a pickup order is checked, totaled and sent, and shows its kitchen ticket", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await page.goto("pickup");

  // 3 PM now: "as soon as possible" is opening time (4:30), then every 15 minutes to 30 before closing (7:30)
  const when = page.getByLabel("When would you like it?");
  await expect(when).toHaveValue("asap");
  const options = when.locator("option");
  await expect(options.first()).toHaveText("As soon as possible (about 4:30 PM)");
  await expect(options.nth(1)).toHaveText("4:45 PM");
  await expect(options.last()).toHaveText("7:30 PM");
  await expect(page.getByText("Test mode:")).toBeVisible();
  // Wine and beer aren't sold online
  await expect(page.getByRole("button", { name: /Add .*Chianti/ })).toHaveCount(0);

  await place(page);
  await expect(status(page)).toContainText("Add at least one dish");
  // ...and next to the menu, where the page takes you
  await expect(page.getByText("Add at least one dish to your order first.")).toBeInViewport();

  // One menu section at a time
  await expect(page.getByRole("tab", { name: "Appetizers" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Pasta" }).click();
  await addDish(page, "Bolognese Lasagna", { side: "Soup", qty: 2 });
  await expect(page.getByRole("tab", { name: /^Pasta/ })).toContainText("2");
  await page.getByRole("tab", { name: "Salads" }).click();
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
  await when.selectOption("17:15");
  await expect(summary).toContainText("Today at 5:15 PM");
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await page.locator("#p-notes").fill("No croutons");
  await place(page);

  // The confirmation opens at its top, with the same pickup time that was chosen
  const heading = page.getByRole("heading", { name: "Order P-1001 is in." });
  await expect(heading).toBeInViewport();
  await expect(heading).toBeFocused();
  await expect(page.getByRole("status").first()).toContainText("It'll be ready for pickup at 5:15 PM today");
  await expect(page.getByRole("status").first()).toContainText("We emailed your confirmation to maria@example.com.");
  await expect(page.getByRole("status").first()).not.toContainText("minutes");
  await expect(page.getByLabel("Kitchen ticket")).toContainText("** TEST **");
  await expect(page.getByLabel("Kitchen ticket")).toContainText("No croutons");
  await expect(page.getByLabel("Kitchen ticket")).toContainText("Side: Soup");

  const mail = await sentEmails();
  expect(mail).toHaveLength(2);
  expect(mail[0].subject).toBe("TEST Pickup order P-1001: 5:15 PM today, $83.33");
  expect(mail[1].to).toEqual(["maria@example.com"]);

  // The cart was cleared, and the next order starts fresh
  await page.getByRole("button", { name: "Start another order" }).click();
  await expect(page.getByRole("button", { name: "Add Bolognese Lasagna" })).toBeVisible();
});

test("as soon as possible is the default pickup time, and the confirmation and emails agree", async ({ page }) => {
  await resetEmails();
  await setNow(page, "2026-12-02T01:07:00Z"); // Tuesday 5:07 PM: 25 minutes from now, rounded up, is 5:40
  await page.goto("pickup");
  const when = page.getByLabel("When would you like it?");
  await expect(when).toHaveValue("asap");
  await expect(when.locator("option").first()).toHaveText("As soon as possible (about 5:40 PM)");
  await expect(when.locator("option").nth(1)).toHaveText("5:45 PM");
  await expect(page.getByText("It'll be ready around 5:40 PM")).toBeVisible();

  await page.getByRole("tab", { name: "Entrées" }).click();
  await addDish(page, "Eggplant Parmesan");
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await place(page);

  await expect(page.getByRole("heading", { name: "Order P-1001 is in." })).toBeInViewport();
  await expect(page.getByRole("status").first()).toContainText("It'll be ready around 5:40 PM today");
  const mail = await sentEmails();
  expect(mail[0].subject).toMatch(/^TEST Pickup order P-1001: ASAP, about 5:40 PM today, \$/);
  expect(mail[1].subject).toMatch(/pickup order P-1001: ready around 5:40 PM$/);
  expect(mail[1].html).not.toMatch(/email you when/i);
});

test("remember my details: only when ticked, filled in next time, forgotten when unticked", async ({ page }) => {
  await resetEmails();
  await setNow(page, "2026-12-02T01:07:00Z");
  await page.goto("pickup");
  const remember = page.getByRole("checkbox", { name: /Remember my name, phone and email/ });
  await expect(remember).not.toBeChecked();

  // Not ticked: nothing is kept after ordering
  await page.getByRole("tab", { name: "Entrées" }).click();
  await addDish(page, "Eggplant Parmesan");
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await place(page);
  await expect(page.getByRole("heading", { name: /Order P-1001 is in/ })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("perfetto-pickup-me"))).toBeNull();
  await page.goto("pickup");
  await expect(page.locator("#p-name")).toHaveValue("");

  // Ticked: the next visit starts with them filled in
  await page.getByRole("tab", { name: "Entrées" }).click();
  await addDish(page, "Eggplant Parmesan");
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await remember.check();
  await place(page);
  await expect(page.getByRole("heading", { name: /Order P-1002 is in/ })).toBeVisible();
  await page.goto("pickup");
  await expect(page.locator("#p-name")).toHaveValue("Maria Lopez");
  await expect(page.locator("#p-phone")).toHaveValue("(661) 555-0100");
  await expect(page.locator("#p-email")).toHaveValue("maria@example.com");
  await expect(remember).toBeChecked();

  // Unticking forgets them right away
  await remember.uncheck();
  expect(await page.evaluate(() => localStorage.getItem("perfetto-pickup-me"))).toBeNull();
});

test("a chosen time that passes before sending goes back to as soon as possible, and the page says so", async ({ page }) => {
  await resetEmails();
  await setNow(page, "2026-12-02T00:00:00Z"); // Tuesday 4:00 PM
  await page.goto("pickup");
  await page.getByRole("tab", { name: "Entrées" }).click();
  await addDish(page, "Eggplant Parmesan");
  const when = page.getByLabel("When would you like it?");
  await when.selectOption("16:45");
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");

  await setNow(page, "2026-12-02T00:20:00Z"); // 20 minutes later, 4:45 is too soon
  await place(page);
  const note = "4:45 PM isn't available anymore, so your order is set for as soon as possible (about 4:50 PM). You can choose another time.";
  await expect(status(page)).toHaveText(note); // by the order button
  await expect(page.getByRole("status").filter({ hasText: note }).first()).toBeAttached(); // and under the time
  await expect(when).toHaveValue("asap");
  expect(await sentEmails()).toHaveLength(0);

  await when.selectOption("17:15");
  await expect(page.getByText(note)).toHaveCount(1); // the one by the button stays until the next try
  await place(page);
  await expect(page.getByRole("heading", { name: "Order P-1001 is in." })).toBeInViewport();
});

/** Where the menu rests: 1.0 = exactly on the second section, 1.4 = stuck between two */
const menuPosition = (page: Page) =>
  page.evaluate(() => {
    const v = document.querySelector<HTMLElement>("[data-menu-viewport]")!;
    const t = document.querySelector<HTMLElement>("[data-menu-track]")!;
    return -new DOMMatrixReadOnly(getComputedStyle(t).transform).m41 / v.clientWidth;
  });
const selectedTab = (page: Page) => page.getByRole("tab", { selected: true });

/** A finger swipe across the screen (real touch events) */
async function swipe(page: Page, from: { x: number; y: number }, dx: number, ms = 160) {
  const cdp = await page.context().newCDPSession(page);
  const steps = 8;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x, y: from.y }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + (dx * i) / steps, y: from.y }] });
    await page.waitForTimeout(ms / steps);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("phones: swiping the menu always settles on a whole section", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "touch screens");
  await setNow(page);
  await page.goto("pickup");
  const box = (await page.locator("[data-menu-viewport]").boundingBox())!;
  const mid = { x: box.x + box.width * 0.75, y: box.y + 120 };

  await swipe(page, mid, -220);
  await expect(selectedTab(page)).toHaveText("Salads");
  await expect.poll(() => menuPosition(page)).toBe(1);

  // A short, slow drag springs back
  await swipe(page, mid, -80, 700);
  await expect.poll(() => menuPosition(page)).toBe(1);
  await expect(selectedTab(page)).toHaveText("Salads");

  // A swipe that starts on a dish's Add button moves the menu, and doesn't add the dish
  const add = page.getByRole("button", { name: "Add Caesar Salad" });
  const a = (await add.boundingBox())!;
  await swipe(page, { x: a.x + a.width / 2, y: a.y + a.height / 2 }, -220);
  await expect(selectedTab(page)).toHaveText("Entrées");
  await expect.poll(() => menuPosition(page)).toBe(2);
  await expect(page.getByRole("tab", { name: /^Salads/ })).toHaveText("Salads");

  await swipe(page, { x: box.x + 40, y: box.y + 120 }, 220);
  await expect(selectedTab(page)).toHaveText("Salads");
  await expect.poll(() => menuPosition(page)).toBe(1);

  // Next: Entrées
  await page.getByRole("button", { name: /^Next: Entrées/ }).click();
  await expect(selectedTab(page)).toHaveText("Entrées");
  await expect.poll(() => menuPosition(page)).toBe(2);
});

test("computers: arrows, keyboard and trackpad move between menu sections", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mouse and keyboard");
  await setNow(page);
  await page.goto("pickup");
  await page.getByRole("button", { name: "Next section" }).click();
  await expect(selectedTab(page)).toHaveText("Salads");
  await expect.poll(() => menuPosition(page)).toBe(1);
  await page.getByRole("button", { name: "Previous section" }).click();
  await expect(selectedTab(page)).toHaveText("Appetizers");

  // Keyboard: arrow keys and End move along the tabs
  await selectedTab(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Salads" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(selectedTab(page)).toHaveText("Drinks");
  await page.keyboard.press("Home");
  await expect(selectedTab(page)).toHaveText("Appetizers");

  // A sideways two-finger trackpad swipe
  const box = (await page.locator("[data-menu-viewport]").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 100);
  await page.mouse.wheel(120, 0);
  await expect(selectedTab(page)).toHaveText("Salads");
  await expect.poll(() => menuPosition(page)).toBe(1);
  // Ordinary scrolling still scrolls the page
  const y = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y);
  await expect(selectedTab(page)).toHaveText("Salads");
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
  await expect(page.locator("#menu").getByRole("link", { name: /Order pickup online/ })).toHaveAttribute("href", "/pickup");
  await expect(page.locator("#visit").getByRole("link", { name: "Order pickup online" })).toHaveAttribute("href", "/pickup");
});

test("entrées and pasta: salad or soup is chosen, chicken or shrimp adds to the price, each way is its own line", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await page.goto("pickup");
  await page.getByRole("tab", { name: "Entrées" }).click();
  await page.getByRole("button", { name: "Add Chicken Marsala" }).click();
  const sheet = page.getByRole("dialog", { name: "Chicken Marsala" });
  await expect(sheet).toContainText("Comes with");
  // Escape closes it without adding anything
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("tab", { name: /^Entrées/ })).not.toContainText("1");

  await page.getByRole("button", { name: "Add Chicken Marsala" }).click();
  await sheet.getByRole("button", { name: "Add to order · $27.00" }).click();
  await expect(sheet.getByRole("alert")).toHaveText("Please choose house salad or soup.");
  await sheet.getByRole("radio", { name: "Soup" }).check();
  await expect(sheet.getByRole("alert")).toHaveCount(0);
  await sheet.getByRole("checkbox", { name: /Add shrimp/ }).check();
  await sheet.getByRole("button", { name: "More: How many Chicken Marsala" }).click();
  await sheet.getByRole("button", { name: "Add to order · $70.00" }).click(); // ($27 + $8) x 2
  await expect(sheet).toBeHidden();

  // The same dish another way is its own line
  await page.getByRole("button", { name: "Add another Chicken Marsala" }).click();
  await sheet.getByRole("radio", { name: "House salad" }).check();
  await sheet.getByRole("button", { name: "Add to order · $27.00" }).click();
  await expect(page.getByRole("tab", { name: /^Entrées/ })).toContainText("3");
  const summary = page.locator("aside").filter({ hasText: "Your order" });
  await expect(summary).toContainText("Soup · add shrimp");
  await expect(summary).toContainText("House salad");
  await expect(summary).toContainText("$97");

  // Each way has its own quantity under the dish; down to zero takes it out
  await page.getByRole("button", { name: "Fewer: Chicken Marsala, House salad, quantity" }).click();
  await expect(summary).not.toContainText("House salad");
  await expect(page.getByRole("tab", { name: /^Entrées/ })).toContainText("2");

  await page.getByRole("button", { name: "No tip", exact: true }).click();
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await place(page);
  await expect(page.getByRole("heading", { name: "Order P-1001 is in." })).toBeVisible();
  await expect(page.getByLabel("Kitchen ticket")).toContainText("Side: Soup");
  await expect(page.getByLabel("Kitchen ticket")).toContainText("+ Shrimp");
  const mail = await sentEmails();
  expect(mail[0].subject).toBe("TEST Pickup order P-1001: ASAP, about 4:30 PM today, $75.78");
  expect(mail[0].html).toContain("Soup · add shrimp");
  expect(mail[1].text).toContain("2 x Chicken Marsala (Soup · add shrimp): $70");
});
