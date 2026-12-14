/*
 * Delivery booked by hand on DoorDash's website (worker/src/deliveries.js): the owners choose it
 * and set their fees by distance, the customer pays the fee for their address (or, too far, asks
 * to be told when we deliver there), and the kitchen app has everything to copy into DoorDash's
 * page: Booked it (with what DoorDash charged and its tracking link, emailed to the customer),
 * and DoorDash cancelled it. The fake Photon (tests/server.mjs) puts any address downtown,
 * except Stallion Springs, about 10 miles out.
 */
import type { Page } from "@playwright/test";
import { test, expect, resetEmails, sentEmails, setNow, WORKER } from "./helpers";

const SITE = "http://localhost:8788";
const ADDRESS = "100 West Tehachapi Boulevard, Tehachapi, CA 93561";
const FAR = "27821 Stallion Springs Drive, Tehachapi, CA 93561";
const BOOKING = "https://www.doordash.com/merchant/orders?store_id=123#request-delivery";
const TRACK = "https://www.doordash.com/drive/portal/track/abc123";
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Kitchen app" }).getByRole("button", { name: new RegExp(`^${name}`) });
const saved = (page: Page, text: string | RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();

async function api(path: string, body?: unknown, token?: string) {
  const r = await fetch(WORKER + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", Origin: SITE, ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return r.json();
}
const ownerToken = async () => (await api("/kitchen/login", { pin: "975310", name: "Mom" })).token as string;

async function signIn(page: Page) {
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("PIN", { exact: true }).fill("975310");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Taking online orders")).toBeVisible();
}

/** $66 of food and an 18% tip, as in the pickup tests */
async function addDishes(page: Page) {
  await page.getByRole("tab", { name: "Pasta" }).click();
  await page.getByRole("button", { name: "Add Bolognese Lasagna" }).click();
  const sheet = page.getByRole("dialog", { name: "Bolognese Lasagna" });
  await sheet.getByRole("radio", { name: "Soup" }).check();
  await sheet.getByRole("button", { name: "More: How many Bolognese Lasagna" }).click();
  await sheet.getByRole("button", { name: /Add to order/ }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole("tab", { name: "Salads" }).click();
  await page.getByRole("button", { name: "Add Caesar Salad" }).click();
  await page.getByRole("button", { name: "18%", exact: true }).click();
}

test("booking by hand: the owners set fees by distance; the customer pays the fee for their address, or asks to be told when we deliver farther out", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await tab(page, "Settings").click();
  await page.getByRole("switch", { name: /Offer delivery on the pickup page/ }).click();
  await saved(page, "Turned on delivery by DoorDash");
  // The test Worker has DoorDash's keys, so it starts out booking automatically
  await expect(page.getByRole("radio", { name: /Automatically \(DoorDash's API\)/ })).toBeChecked();
  await page.getByRole("radio", { name: /By hand on DoorDash's website/ }).click();
  await saved(page, "Deliveries are booked by hand on DoorDash's website");
  await expect(page.getByRole("radio", { name: /By hand on DoorDash's website/ })).toBeChecked();
  await expect(page.getByText("Live delivery updates")).toHaveCount(0);

  // The fees: $8 up to 3 miles, $10 up to 5, $12 up to 7.5 to start with
  const fees = page.getByRole("form", { name: "Delivery fees" });
  await expect(fees.getByLabel("Fee up to 3 miles, dollars")).toHaveValue("8");
  await expect(fees.getByText("Farther than 7.5 miles: no delivery")).toBeVisible();
  await expect(fees.getByRole("button", { name: "Save delivery fees" })).toBeDisabled();
  await fees.getByLabel("Fee up to 3 miles, dollars").fill("7.99");
  await fees.getByLabel("Distance 3, miles").fill("8");
  await fees.getByLabel("DoorDash's booking page (optional)").fill("https://example.com/book");
  await fees.getByRole("button", { name: "Save delivery fees" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "That isn't a DoorDash link" })).toBeVisible();
  await fees.getByLabel("DoorDash's booking page (optional)").fill(BOOKING);
  await fees.getByRole("button", { name: "Save delivery fees" }).click();
  await saved(page, "Set delivery fees: $7.99 up to 3 mi, $10 up to 5 mi, $12 up to 8 mi");
  await expect(fees.getByRole("button", { name: "Save delivery fees" })).toBeDisabled();

  // The customer: downtown is the first fee
  await page.goto("pickup");
  await addDishes(page);
  const summary = page.locator("aside").filter({ hasText: "Your order" });
  await page.getByRole("radio", { name: /Delivery/ }).click();
  // No price while the address is being typed: only once it's finished (Enter, a pick from the list, or leaving the field)
  await page.locator("#p-address").fill(ADDRESS);
  await expect(page.locator("#p-address-price")).toHaveText("Choose your address from the list, or finish typing it, to see the delivery price.");
  await page.locator("#p-address").press("Enter");
  await expect(page.locator("#p-address-price")).toContainText("Delivery $7.99");
  await expect(summary).toContainText("$91.32");

  // Stallion Springs is too far: a friendly no, and they can ask to be told
  await page.locator("#p-address").fill(FAR);
  await page.locator("#p-address").press("Enter");
  await expect(page.locator("#p-address-price")).toContainText("Sorry, that's too far for delivery: we deliver up to 8 miles from the restaurant, and that address is about 10.2 miles away.");
  const ask = page.getByRole("group", { name: "Tell me when you deliver here" });
  await expect(ask).toContainText("Want to know when we deliver to you?");
  await ask.getByRole("button", { name: "Let me know" }).click();
  await expect(ask.getByRole("alert")).toHaveText("Please enter a valid email address.");
  await ask.getByLabel("Your email").fill("far@example.com");
  await ask.getByLabel("Your email").press("Enter");
  await expect(page.getByText("Thanks! We'll email you when we deliver to you.")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Order P-1001/ })).toHaveCount(0); // Enter didn't place the order
  expect((await sentEmails()).some((m) => m.to.includes("far@example.com"))).toBe(true); // the email list's confirmation
  await page.getByRole("button", { name: "Order for pickup" }).click();
  await expect(page.getByRole("radio", { name: /Pickup/ })).toBeChecked();

  // The owners see who asked
  await page.goto("kitchen");
  await tab(page, "Settings").click();
  const wishes = page.locator("details").filter({ hasText: "1 person too far away asked for delivery" });
  await wishes.locator("summary").click();
  await expect(wishes).toContainText(FAR);
  await expect(wishes).toContainText("10.2 mi");
  await expect(wishes).toContainText("far@example.com");
  page.once("dialog", (d) => d.accept());
  await wishes.getByRole("button", { name: "Clear the list" }).click();
  await saved(page, "Cleared the list of people who asked for delivery farther out");
  await expect(wishes).toHaveCount(0);
});

test("booking by hand: the order card has everything to copy into DoorDash, then Booked (the customer gets the tracking link) and DoorDash cancelled it", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: SITE });
  const token = await ownerToken();
  await api("/kitchen/action", { action: "delivery", on: true }, token);
  await api("/kitchen/action", { action: "delivery.mode", mode: "manual" }, token);
  await api("/kitchen/action", { action: "delivery.fees", fees: [{ upTo: 3, fee: 7.99 }, { upTo: 7.5, fee: 12 }], link: BOOKING }, token);

  // Ordered as the pickup page orders: the fee for the address first, then the order
  await page.goto("pickup");
  await addDishes(page);
  await page.getByRole("radio", { name: /Delivery/ }).click();
  await page.locator("#p-address").fill(ADDRESS);
  await page.locator("#p-instructions").fill("Gate 12");
  await expect(page.locator("#p-address-price")).toContainText("Delivery $7.99");
  await page.getByLabel("When should we have it ready?").selectOption("17:15");
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await page.getByRole("button", { name: /Place test order/ }).click();
  await expect(page.getByRole("heading", { name: "Order P-1001 is in." })).toBeVisible();
  await expect(page.getByRole("status").first()).toContainText(`A DoorDash driver brings it to ${ADDRESS}, arriving 5:25–5:40 PM`);
  await expect(page.getByRole("link", { name: /Track your delivery/ })).toHaveCount(0);
  const owners = (await sentEmails()).find((m) => m.to.includes("owners@example.com"))!;
  expect(owners.html).toContain("Book the DoorDash delivery by 4:50 PM");

  // The kitchen: book it by 4:50 PM, 25 minutes before it's ready
  await signIn(page);
  const card = page.getByRole("listitem").filter({ hasText: "P-1001" }).first();
  await expect(card).toContainText("0.1 mi");
  await expect(card).toContainText("Book it on DoorDash by 4:50 PM");
  const copy = async (label: string, value: string) => {
    await expect(card.locator(`dt:text-is("${label}") + dd`)).toHaveText(value);
    await card.getByRole("button", { name: `Copy the ${label.toLowerCase()}` }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(value);
  };
  await copy("First name", "Maria");
  await copy("Last name", "Lopez");
  await copy("Phone", "(661) 555-0100");
  await copy("Address", ADDRESS);
  await copy("Driver note", "Gate 12");
  await copy("Order subtotal", "66.00");
  await copy("Dasher tip", "11.88");
  await expect(card.getByRole("button", { name: "Copy the dasher tip" })).toContainText("Copied");
  await expect(card.getByRole("link", { name: "Open DoorDash" })).toHaveAttribute("href", BOOKING);

  // Booked: what DoorDash charged, and its tracking link for the customer
  await card.getByRole("button", { name: "Booked it" }).click();
  const form = card.getByRole("form", { name: "Booked P-1001 on DoorDash" });
  await expect(form).toContainText("The tracking link is emailed to Maria.");
  await form.getByRole("button", { name: "Not yet" }).click();
  await expect(form).toHaveCount(0);
  await card.getByRole("button", { name: "Booked it" }).click();
  await form.getByLabel("What DoorDash charged").fill("7.99");
  await form.getByLabel("DoorDash tracking link (optional)").fill(TRACK);
  await form.getByRole("button", { name: "Booked", exact: true }).click();
  await saved(page, "Booked P-1001's delivery on DoorDash ($7.99), and emailed the customer the tracking link");
  await expect(card).toContainText("Booked on DoorDash · $7.99 · drop-off about 5:27 PM");
  await expect(card.getByRole("link", { name: "Track" })).toHaveAttribute("href", TRACK);
  await expect(card).not.toContainText("Book it on DoorDash by");
  await expect(card.getByRole("button", { name: "Copy the phone" })).toHaveCount(0);
  const tracking = (await sentEmails()).find((m) => m.to.includes("maria@example.com") && /Track your Perfetto delivery/.test(m.subject))!;
  expect(tracking.subject).toBe("TEST: Track your Perfetto delivery P-1001");
  expect(tracking.text).toContain(TRACK);
  expect(tracking.text).toContain("should arrive 5:25–5:40 PM");

  // DoorDash cancelled it (no driver, say): back to book again, now
  page.once("dialog", (d) => d.accept());
  await card.getByRole("button", { name: "DoorDash cancelled it" }).click();
  await saved(page, "Marked P-1001's DoorDash delivery cancelled by DoorDash: to book again");
  await expect(card).toContainText("Book it on DoorDash now");
  await expect(card).toContainText("DoorDash cancelled it. Book it again, or call Maria.");
  await expect(card.getByRole("button", { name: "Booked it" })).toBeVisible();
});
