/*
 * Delivery by Uber Direct (against the fake Uber in tests/server.mjs): the owners choose Uber
 * in Settings, the pickup page says Uber with Uber's price, the order is booked with Uber, the
 * kitchen app follows it, and cancelling the order cancels Uber's delivery.
 */
import type { Page } from "@playwright/test";
import { WORKER, expect, openTab, resetEmails, setNow, test, sure } from "./helpers";

const ADDRESS = "100 W Tehachapi Blvd, Tehachapi, CA 93561";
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

test("a tip over what Uber takes at booking: the delivery is still booked, and the rest is added once the driver leaves", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await openTab(page, "Settings", "Delivery");
  await page.getByRole("switch", { name: /Offer delivery on the pickup page/ }).click();
  await sure(page, "Turn on delivery?");
  await saved(page, "Turned on delivery by DoorDash");
  await page.getByRole("radio", { name: /Automatically \(Uber Direct\)/ }).click();
  await saved(page, "Deliveries are booked with Uber automatically");
  const send = async (path: string, body: object) => (await fetch(WORKER + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788" }, body: JSON.stringify(body) })).json();
  const what = { address: ADDRESS, instructions: "", items: [{ id: "caesar-salad", qty: 1 }], tip: { kind: "amount", value: 6.6 }, deliverAt: "asap" };
  const { quote } = await send("/pickup/delivery", what);
  const placed = await send("/pickup", { ...what, fulfillment: "delivery", deliveryQuote: quote, name: "Maria Lopez", phone: "(661) 555-0100", email: "maria@example.com", notes: "", website: "" });
  expect(placed.delivery.booked, JSON.stringify(placed)).toBe(true);
  await page.goto("kitchen#tonight");
  await page.reload();
  const card = page.getByRole("listitem").filter({ hasText: "P-1001" }).first();
  await expect(card).toContainText("Looking for a driver");
  await expect(card).toContainText("Uber has $5.00 of the $6.60 tip, the most it takes at booking. The other $1.60 is added once the driver leaves with the food.");
  await expect(card.getByRole("button", { name: "Book with Uber" })).toHaveCount(0);
  // The driver leaves with the food: Uber is told the whole tip
  await fetch(WORKER + "/__uber", { method: "POST", body: JSON.stringify({ status: "dropoff" }) });
  await setNow(page, "2026-12-01T23:05:00Z"); // the app asks Uber every couple of minutes
  await expect.poll(async () => {
    await page.getByRole("button", { name: "Refresh" }).click();
    return (await (await fetch(WORKER + "/__uber")).json()).filter((c: { body?: { tip_by_customer?: number } }) => c.body?.tip_by_customer).map((c: { body: { tip_by_customer: number } }) => c.body.tip_by_customer);
  }).toEqual([660]);
});

test("addresses come up with every letter typed, from the phone itself; a street alone asks for its number", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  const pass = await (await fetch(WORKER + "/kitchen/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788" }, body: JSON.stringify({ pin: "975310", name: "Mom" }) })).json();
  for (const body of [{ action: "delivery.mode", mode: "uber" }, { action: "delivery", on: true }]) await fetch(WORKER + "/kitchen/action", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788", Authorization: "Bearer " + pass.token }, body: JSON.stringify(body) });
  await page.goto("pickup");
  await page.getByRole("tab", { name: "Salads" }).click();
  await page.getByRole("button", { name: "Add Caesar Salad" }).click();
  await page.getByRole("radio", { name: /Delivery/ }).click();
  const field = page.locator("#p-address"), list = page.getByRole("listbox", { name: "Suggested addresses" }), options = list.getByRole("option");
  await field.click();
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  // One letter at a time: the right house stays on the list from the street's first letter
  await field.pressSequentially("20020 ");
  await expect(options.first()).toBeVisible();
  for (const letter of "sears dr") {
    await field.press(letter === " " ? "Space" : letter);
    await expect(options.filter({ hasText: "20020 Sears Dr, Tehachapi, CA 93561" })).toBeVisible({ timeout: 250 });
  }
  await expect(options).toHaveCount(1);
  expect(asked, "nothing was asked of the server while typing").toEqual([]);
  // A slip of the finger still finds it
  await field.fill("20020 saers");
  await expect(options.first()).toHaveText("20020 Sears Dr, Tehachapi, CA 93561");
  // The street alone: tapping it leaves room for the number, typed in front
  await field.fill("sears");
  await expect(options.first()).toContainText("Tap, then add the house number");
  await options.first().click();
  await expect(page.locator("#p-address-price")).not.toContainText("$");
  await expect(field).toBeFocused();
  await page.keyboard.type("20020");
  await expect(field).toHaveValue(/^ ?20020 Sears Dr, Tehachapi, CA 93561$/);
  await expect(list).toHaveCount(0);
  await expect(page.locator("#p-address-price")).toContainText("Delivery $12.00"); // the address is whole: priced without another tap
  // A number that isn't on the list can still be used, with a word about it; typed and left, one house is written out in full
  await field.fill("20099 sears dr");
  await expect(options.first()).toContainText("This house number isn't on our list: please check it");
  await field.fill("209 green st");
  await field.press("Tab");
  await expect(field).toHaveValue("209 S Green St, Tehachapi, CA 93561");
});
