/*
 * The full price catering order (catering prices on: the :8790 copy of the site, with the test
 * Worker's prices switched on): checks, the live estimate, sending, and the saved draft.
 * While prices are off the catering page is a simple request (catering-request.spec.ts).
 */
import { test, expect, inDays, resetEmails as reset, sentEmails, status, cateringPrices, PRICES } from "./helpers";

// Every reset here keeps catering prices on
const resetEmails = async () => { await reset(); await cateringPrices(true); };
test.beforeEach(async () => { await cateringPrices(true); });
test.afterAll(async () => { await reset(); });

const send = (page: import("@playwright/test").Page) => page.getByRole("button", { name: /Send quote request/ }).click();
const chip = (page: import("@playwright/test").Page, group: string, name: string | RegExp) => page.locator(`[data-group="${group}"]`).getByRole("radio", { name });

test("a full Classic Dinner order is checked, priced and emailed", async ({ page }) => {
  await resetEmails();
  await page.goto(PRICES + "order.html?package=dinner");
  await expect(page.locator("#pkg-dinner")).toHaveAttribute("aria-checked", "true");

  // Nothing filled in: the required fields light up
  await send(page);
  await expect(status(page)).toContainText("Please fill in the highlighted fields.");
  await expect(page.locator("[aria-invalid=true]")).toHaveCount(5);

  await page.locator("#f-eventType").click();
  await page.getByRole("option", { name: "Team dinner / banquet" }).click();
  await page.locator("#f-date").fill(inDays(9));
  await page.locator("#f-guests").fill("30");
  await page.locator("#f-time").fill("18:00");
  await chip(page, "pasta", "Tuscan Pasta").click();
  await chip(page, "entree", "Chicken Marsala").click();
  await page.locator("#f-name").fill("Test Person");
  await page.locator("#f-phone").fill("661-555-0100");
  await page.locator("#f-email").fill("test@example.com");

  // Salad missing: that group is flagged
  await send(page);
  await expect(status(page)).toContainText(/salad/i);
  await expect(page.locator('[data-group="salad"]')).toHaveClass(/border-l-tomato/);
  await chip(page, "salad", "Caesar Salad").click();
  await expect(page.locator('[data-group="salad"]')).not.toHaveClass(/border-l-tomato/);

  // A second entrée can't repeat the first
  await page.locator("#up-entree2").click();
  await expect(chip(page, "entree2", /Chicken Marsala/)).toBeDisabled();
  await chip(page, "entree2", "Chicken Parmesan").click();

  // Categories fold: the first is open, the others open with their heading
  await expect(page.getByRole("button", { name: /Pasta & Lasagna/ })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "More: Garlic Bread quantity" })).toBeHidden();
  await page.getByRole("button", { name: /Starters, Bread & Desserts/ }).click();
  await page.getByRole("button", { name: /^Drinks/ }).click();
  for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "More: Garlic Bread quantity" }).click();
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "More: Fresh Cinnamon Iced Tea quantity" }).click();
  await expect(page.getByRole("button", { name: /^Drinks/ })).toContainText("1 chosen");
  await page.locator("#ful-delivery").click();
  await page.locator("#f-address").fill("123 Main St, Tehachapi");
  await page.locator("#f-chafers").click();
  await page.locator("#f-notes").fill("Two vegetarians.");

  // 30 × $32 + 30 × $7 + $30 bread + $60 tea + 6 pans × $10 + $25 delivery
  await expect(page.locator("aside strong").first()).toHaveText("$1,345", { timeout: 10_000 });

  await send(page);
  // A thank-you screen, at the top of the page (not wherever the long form left off)
  const thanks = page.getByRole("heading", { name: "Thank you, Test!" });
  await expect(thanks).toBeInViewport();
  await expect(thanks).toBeFocused();
  await expect(page.getByRole("status").first()).toContainText("Your request was sent.");
  await expect(page.getByRole("status").first()).toContainText("test@example.com");
  await expect(page.locator("main")).toContainText("Team dinner / banquet");
  await expect(page.locator("main")).toContainText("$1,345");

  const mail = await sentEmails();
  expect(mail).toHaveLength(2);
  const owners = mail.find((m) => m.to[0] === "owners@example.com")!;
  expect(owners.subject).toMatch(/New catering request: Team dinner \/ banquet/);
  expect(owners.text).toContain("Estimated total: $1,345");
  expect(owners.reply_to).toBe("test@example.com");
  expect((owners as unknown as { attachments: { filename: string }[] }).attachments[0].filename).toMatch(/^Perfetto-quote-Q-\d{8}-[A-Z2-9]{4}\.pdf$/);
  expect(mail.find((m) => m.to[0] === "test@example.com")).toBeTruthy();

  // The form is cleared, and so is the saved draft
  await page.getByRole("button", { name: "Start another request" }).click();
  await expect(page.locator("#f-guests")).toHaveValue("20");
  await expect(page.locator("#pkg-none")).toHaveAttribute("aria-checked", "true");
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => localStorage.getItem("perfetto-catering-draft"))).toBeNull();
});

test("an order in progress survives a refresh, and Start over clears it", async ({ page }) => {
  await page.goto(PRICES + "order.html");
  await expect(page.getByText("We kept the order you started")).toHaveCount(0);
  await page.locator('label[for="pkg-lunch"]').click();
  await chip(page, "pasta", "Fettuccine Alfredo").click();
  await page.getByRole("button", { name: "More: Bolognese Lasagna full pans" }).click();
  await page.locator("#f-name").fill("Draft Person");
  await page.waitForTimeout(700); // the draft saves a moment after typing stops

  await page.reload();
  await expect(page.getByText("We kept the order you started earlier on this device.")).toBeVisible();
  await expect(page.locator("#f-name")).toHaveValue("Draft Person");
  await expect(page.locator("#pkg-lunch")).toHaveAttribute("aria-checked", "true");
  await expect(chip(page, "pasta", "Fettuccine Alfredo")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("spinbutton", { name: "Bolognese Lasagna full pans" })).toHaveValue("1");

  await page.getByRole("button", { name: "Start over" }).click();
  await expect(page.locator("#f-name")).toHaveValue("");
  await expect(page.locator("#pkg-none")).toHaveAttribute("aria-checked", "true");
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.getByText("We kept the order you started")).toHaveCount(0);
});

test("trays-only order, and dates too soon are refused", async ({ page }) => {
  await resetEmails();
  await page.goto(PRICES + "order.html");
  await page.locator("#f-eventType").click();
  await page.getByRole("option", { name: "Holiday party" }).click();
  await page.locator("#f-date").fill(inDays(0));
  await page.getByRole("button", { name: "More: Bolognese Lasagna full pans" }).click();
  await page.locator("#f-name").fill("Pat");
  await page.locator("#f-phone").fill("661-555-0100");
  await page.locator("#f-email").fill("pat@example.com");
  await send(page);
  await expect(page.locator("#f-date")).toHaveAttribute("aria-invalid", "true");

  await page.locator("#f-date").fill(inDays(4));
  await send(page);
  await expect(page.getByRole("heading", { name: "Thank you, Pat!" })).toBeInViewport();
  const mail = await sentEmails();
  expect(mail[0].text).toContain("Bolognese Lasagna");
});

test("boxed lunches: no more boxes than guests, and trying to add one more says why", async ({ page }) => {
  await page.goto(PRICES + "order.html?package=boxed");
  await expect(page.locator("#pkg-boxed")).toHaveAttribute("aria-checked", "true");
  const group = page.locator('[data-group="boxes"]');
  const more = (box: string) => page.getByRole("button", { name: `More: ${box} boxes` });
  const count = (box: string) => page.getByRole("spinbutton", { name: `${box} boxes` });

  // Fewer guests than the package minimum (8): up to 8 boxes
  await page.locator("#f-guests").fill("6");
  await count("Fettuccine Alfredo").fill("8");
  await expect(group).toContainText("8 of 8 boxes");
  await more("Pasta Bolognese").click();
  await expect(count("Pasta Bolognese")).toHaveValue("0");
  await expect(group).toContainText("That's all 8 boxes (the Boxed Lunches minimum is 8). To add more, raise the number of guests.");

  // 10 guests: room for 2 more, then the note again
  await page.locator("#f-guests").fill("10");
  await expect(group).toContainText("8 of 10 boxes");
  await expect(group).not.toContainText("That's all");
  await more("Pasta Bolognese").click();
  await more("Pasta Bolognese").click();
  await expect(group).toContainText("10 of 10 boxes");
  await more("Pasta Bolognese").click();
  await more("Fettuccine Alfredo").click();
  await expect(count("Pasta Bolognese")).toHaveValue("2");
  await expect(count("Fettuccine Alfredo")).toHaveValue("8");
  await expect(group).toContainText("That's all 10 boxes, one per guest.");
  // Typing a bigger number stops at what's left
  await count("Veggie Lasagna").fill("5");
  await expect(count("Veggie Lasagna")).toHaveValue("0");
  // Taking one off clears the note
  await page.getByRole("button", { name: "Fewer: Fettuccine Alfredo boxes" }).click();
  await expect(group).toContainText("9 of 10 boxes");
  await expect(group).not.toContainText("That's all");

  // Fewer guests than boxes already chosen: it says how many to take off
  await page.locator("#f-guests").fill("8");
  await expect(group).toContainText("9 of 8 boxes");
  await expect(group).toContainText("That's 9 boxes, but the order is for 8. Take 1 off, or raise the number of guests.");
  await expect(group).toHaveClass(/border-l-tomato/);
});
