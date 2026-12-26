/*
 * Catering while prices are off (cateringPrices: false in menu-data.js, until the owners confirm
 * them): the home page's catering section has no prices, and the catering page is a simple
 * request. The full price menu and order are covered with prices on (order.spec.ts, :8790).
 */
import { test, expect, inDays, resetEmails, sentEmails, status } from "./helpers";

const money = /\$\s?\d/;

test("the home page's catering section shows what we cater, with no prices", async ({ page }) => {
  await page.goto("");
  const catering = page.locator("#catering");
  await catering.scrollIntoViewIfNeeded();
  // Short at first; the dishes and the details are one tap away
  const dishes = catering.getByRole("heading", { name: /What we cater/ });
  await expect(dishes).toBeHidden();
  await catering.getByText("See what we cater").click();
  await expect(dishes).toBeVisible();
  await expect(catering).toContainText("Bolognese Lasagna");
  await expect(catering).toContainText("Chicken Marsala");
  await expect(catering).not.toContainText(/per person|Per-person packages|estimate/i);
  expect(await catering.innerText()).not.toMatch(money);
  await expect(catering.getByRole("link", { name: /Order (Classic|Office|Boxed)/ })).toHaveCount(0);
  await expect(catering.getByRole("link", { name: /Request catering/ }).first()).toHaveAttribute("href", /\/order$/);
});

test("a Catering link opens the whole catering section, and Show less folds it again", async ({ page }) => {
  await page.goto("");
  const catering = page.locator("#catering");
  const dishes = catering.getByRole("heading", { name: /What we cater/ });
  await expect(dishes).toBeHidden();
  await page.getByRole("contentinfo").getByRole("link", { name: "Catering", exact: true }).click();
  await expect(dishes).toBeVisible();
  await catering.getByText("Show less").click();
  await expect(dishes).toBeHidden();
  await page.goto("privacy.html");
  await page.goto("#catering");
  await expect(dishes).toBeVisible();
});

test("a catering request: the event, the dishes they'd like and contact info, with no prices; the emails have none either", async ({ page }) => {
  await resetEmails();
  await page.goto("order");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Request catering");
  expect(await page.locator("main").innerText()).not.toMatch(money);

  // Nothing filled in: the required fields light up
  await page.getByRole("button", { name: /Send request/ }).click();
  await expect(status(page)).toContainText("Please fill in the highlighted fields.");
  for (const id of ["f-eventType", "f-date", "f-guests", "f-name", "f-phone", "f-email"]) await expect(page.locator("#" + id)).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("[aria-invalid=true]")).toHaveCount(6);
  for (const id of ["f-time", "f-notes"]) await expect(page.locator("#" + id)).not.toHaveAttribute("aria-invalid", "true");

  await page.locator("#f-eventType").click();
  await page.getByRole("option", { name: "Holiday party" }).click();
  await page.locator("#f-date").fill(inDays(10));
  await page.locator("#f-guests").fill("40");
  await page.locator("#f-time").fill("18:00");
  await page.getByRole("group", { name: "Pasta & Lasagna" }).getByRole("button", { name: "Bolognese Lasagna" }).click();
  const marsala = page.getByRole("group", { name: "Entrées" }).getByRole("button", { name: "Chicken Marsala" });
  await marsala.click();
  await expect(marsala).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("group", { name: "Salads" }).getByRole("button", { name: "Caesar Salad" }).click();
  await page.getByRole("radio", { name: /^Delivery/ }).click();
  await page.locator("#f-address").fill("100 Main St, Tehachapi");
  await page.locator("#f-name").fill("Sam Reyes");
  await page.locator("#f-phone").fill("661-555-0101");
  await page.locator("#f-email").fill("sam@example.com");
  await page.locator("#f-notes").fill("Buffet style, 5 vegetarians");
  const summary = page.locator("aside").filter({ hasText: "Your request" });
  await expect(summary).toContainText("Bolognese Lasagna, Chicken Marsala, Caesar Salad");
  expect(await summary.innerText()).not.toMatch(money);

  await page.getByRole("button", { name: /Send request/ }).click();
  await expect(page.getByRole("heading", { name: "Thank you, Sam!" })).toBeVisible();
  await expect(page.getByText("We'll call or email you within one business day to plan your menu and give you a price.")).toBeVisible();
  await expect(page.locator("main")).toContainText("Bolognese Lasagna, Chicken Marsala, Caesar Salad");

  const mail = await sentEmails();
  expect(mail).toHaveLength(2);
  const owners = mail.find((m) => m.to.includes("owners@example.com"))!;
  expect(owners.subject).toMatch(/^New catering request: Holiday party, .+, 40 guests \(Q-\d{8}-[A-Z2-9]{4}\)$/);
  for (const m of mail) {
    expect(m.text).toContain("Chicken Marsala");
    expect(m.text).toContain("Delivery to 100 Main St, Tehachapi");
    expect(m.text).not.toMatch(money);
    expect(m.text).not.toMatch(/Estimated total|quote/i);
    expect((m as { attachments?: unknown }).attachments).toBeUndefined();
  }
});

test("catering prices off: the header and hero say Request catering", async ({ page }, info) => {
  await page.goto("events");
  // The header's button, whether it shows now or not: while online ordering is open (other tests move
  // the test Worker's clock) "Order pickup" stands in its place
  if (info.project.name === "desktop") await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Request catering", includeHidden: true })).toHaveAttribute("href", /\/order$/);
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Request catering" })).toHaveAttribute("href", /\/order$/);
});
