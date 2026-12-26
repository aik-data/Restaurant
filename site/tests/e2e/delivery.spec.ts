/*
 * Delivery by DoorDash (test mode, against the fake DoorDash in tests/server.mjs): the owners'
 * switch, DoorDash's price on the pickup page, the order and its confirmation, a free-delivery
 * code, and the kitchen app following the driver (DoorDash's notices, its own checks, cancelling).
 */
import type { Page } from "@playwright/test";
import { TUESDAY_3PM, WORKER, expect, openTab, resetEmails, sentEmails, setNow, status, test, sure } from "./helpers";

const SITE = "http://localhost:8788";
const ADDRESS = "100 West Tehachapi Boulevard, Tehachapi, CA 93561";
const place = (page: Page) => page.getByRole("button", { name: /Place test order/ }).click();
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Kitchen app" }).getByRole("button", { name: new RegExp(`^${name}`) });

/** The test Worker, as the website or the kitchen app calls it */
async function api(path: string, body?: unknown, token?: string) {
  const r = await fetch(WORKER + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", Origin: SITE, ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return r.json();
}
const ownerToken = async () => (await api("/kitchen/login", { pin: "975310", name: "Mom" })).token as string;
const deliveryOn = async () => api("/kitchen/action", { action: "delivery", on: true }, await ownerToken());
/** A delivery order placed as the pickup page places it: DoorDash's price first, then the order */
async function placeDelivery() {
  const items = [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }];
  const tip = { kind: "percent", value: 18 };
  const q = await api("/pickup/delivery", { address: ADDRESS, instructions: "Gate 12", items, tip, pickupTime: "17:15" });
  return api("/pickup", {
    items, tip, pickupTime: "17:15", name: "Maria Lopez", phone: "(661) 555-0100", email: "maria@example.com", notes: "", website: "",
    fulfillment: "delivery", address: ADDRESS, instructions: "Gate 12", deliveryQuote: q.quote,
  });
}

async function signIn(page: Page) {
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("PIN", { exact: true }).fill("975310");
  await page.getByRole("button", { name: "Sign in" }).click();
  await openTab(page, "Orders"); // the owners start on Home
  await expect(page.getByText("Taking online orders")).toBeVisible();
}

/** The same dishes as the pickup tests: $66 of food, an 18% tip */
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

test("delivery: the owners turn it on, the customer sees DoorDash's price for their address and pays it with the order", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  // Off until the owners turn it on: just pickup
  await page.goto("pickup");
  await expect(page.getByRole("button", { name: "Add Caesar Salad" })).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: "Pickup or delivery" })).toHaveCount(0);

  // The owners' switch, and where DoorDash should send its notices
  await signIn(page);
  await openTab(page, "Settings", "Delivery");
  await page.getByRole("switch", { name: /Offer delivery on the pickup page/ }).click();
  await sure(page, "Turn on delivery?");
  await expect(page.getByRole("status").filter({ hasText: "Turned on delivery by DoorDash" })).toBeVisible();
  await expect(page.getByText("Live delivery updates")).toBeVisible();
  await expect(page.locator("code").filter({ hasText: "/api/doordash/webhook" })).toHaveText(`${SITE}/api/doordash/webhook`);
  await expect(page.locator("code").filter({ hasText: /^pfdd_/ })).toBeVisible();

  await page.goto("pickup");
  await addDishes(page);
  const summary = page.locator("aside").filter({ hasText: "Your order" });
  await expect(summary).toContainText("$83.33");
  await page.getByRole("radio", { name: /Delivery/ }).click();
  await expect(page.getByText("Enter your address to see the delivery price.")).toBeVisible();
  await page.locator("#p-address").fill(ADDRESS);
  await page.locator("#p-instructions").fill("Gate 12");
  // DoorDash's $9.75, rounded up to the dollar
  await expect(page.locator("#p-address-price")).toContainText("Delivery $10.00");
  await expect(summary).toContainText("Delivery (DoorDash)");
  await expect(summary).toContainText("$93.33");
  await expect(summary).toContainText("Dasher tip (18%)");
  await expect(page.getByText("Tip your driver")).toBeVisible();

  // They pick when it arrives; the kitchen's time is worked back from the drive (5:15 for 0.1 mi)
  await page.getByLabel("When would you like it delivered?").selectOption("17:30");
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await place(page);

  const done = page.getByRole("status").first();
  await expect(page.getByRole("heading", { name: "Order P-1001 is in." })).toBeVisible();
  await expect(done).toContainText("Delivery order placed (test)");
  await expect(done).toContainText(`A DoorDash driver brings it to ${ADDRESS}, arriving around 5:30 PM`);
  await expect(page.getByRole("link", { name: /Track your delivery/ })).toHaveAttribute("href", /__doordash\/track\/PF-Q-/);
  await expect(page.getByLabel("Kitchen ticket")).toContainText("DOORDASH DELIVERY");
  await expect(page.getByLabel("Kitchen ticket")).toContainText("Deliver to:");
  await expect(page.getByLabel("Kitchen ticket")).toContainText("Note: Gate 12");

  const mail = await sentEmails();
  expect(mail.find((m) => m.to.includes("owners@example.com"))?.subject).toMatch(/Delivery order P-1001/);
  expect(mail.find((m) => m.to.includes("maria@example.com"))?.subject).toBe("TEST: Your Perfetto delivery order P-1001: arriving around 5:30 PM");
});

test("delivery with a free-delivery code: it waits for delivery to be chosen, then the delivery is free", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await deliveryOn();
  const gift = await api("/kitchen/action", { action: "code.gift", email: "maria@example.com", offer: { type: "delivery", value: 0, min: 50, validDays: 30 } }, await ownerToken());
  const code = /PF-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(gift.done)![0];

  await page.goto("pickup");
  await addDishes(page);
  await page.locator("#p-email").fill("maria@example.com");
  await page.getByRole("button", { name: "Have a promo code?" }).click();
  await page.locator("#p-promo").fill(code);
  await page.getByRole("button", { name: "Apply" }).click();
  const summary = page.locator("aside").filter({ hasText: "Your order" });
  await expect(summary).toContainText("Free delivery on an order of $50 or more");
  await expect(summary).toContainText("Choose delivery above to use it.");
  await page.getByLabel("When would you like it?").selectOption("17:15");
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await place(page);
  await expect(status(page)).toContainText("Your code is for free delivery. Choose delivery above to use it, or remove the code.");

  await page.getByRole("radio", { name: /Delivery/ }).click();
  await page.locator("#p-address").fill(ADDRESS);
  await page.locator("#p-address").press("Enter");
  await expect(page.locator("#p-address-price")).toContainText("Delivery $10.00");
  await expect(summary.locator("s")).toHaveText("$10.00");
  await expect(summary).toContainText("Free");
  await expect(summary).toContainText("$83.33"); // the same as pickup
  await expect(summary).not.toContainText("Choose delivery above");
  await place(page);
  await expect(page.getByRole("heading", { name: "Order P-1001 is in." })).toBeVisible();
  await expect(page.getByLabel("Kitchen ticket")).toContainText("FREE");
  const receipt = page.locator("dl").filter({ hasText: "Delivery (DoorDash)" });
  await expect(receipt).toContainText("Free");
});

test("the kitchen app follows the driver: DoorDash's notices and its own checks; cancelling the order cancels the delivery", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await deliveryOn();
  const placed = await placeDelivery();
  expect(placed.delivery.booked).toBe(true);
  const token = await ownerToken();
  const st = await api("/kitchen/state", undefined, token);
  const id = st.orders[0].delivery.id as string;
  const key = st.doordashWebhook.key as string;

  await signIn(page);
  const card = page.getByRole("listitem").filter({ hasText: "P-1001" }).first();
  await expect(card).toContainText("DELIVERY");
  await expect(card).toContainText("DoorDash delivery");
  await expect(card).toContainText(ADDRESS);
  await expect(card).toContainText("Note: Gate 12");
  await expect(card).toContainText("Looking for a driver");
  await expect(card.getByRole("link", { name: /Track/ })).toBeVisible();

  // DoorDash's notice: a driver took it
  const r = await fetch(WORKER + "/doordash/webhook", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: key },
    body: JSON.stringify({ event_name: "DASHER_CONFIRMED", external_delivery_id: id, dasher_name: "Sam", pickup_time_estimated: "2026-12-02T01:10:00Z" }),
  });
  expect(r.status).toBe(200);
  await page.reload();
  await expect(card).toContainText("Driver assigned · Sam");
  await expect(card).toContainText("here about 5:10 PM");

  // No notice this time: a few minutes on, the app asks DoorDash itself, and the driver has the food
  await fetch(WORKER + "/__doordash", { method: "POST", body: JSON.stringify({ status: "picked_up", dasher: "Sam" }) });
  await setNow(page, new Date(Date.parse(TUESDAY_3PM) + 3 * 60e3).toISOString());
  await page.reload();
  // The order is picked up, as "Driver took it" would mark it: it's with tonight's done orders
  await page.getByRole("radio", { name: "Done (1)" }).click();
  await expect(card).toContainText("Picked up by the driver");
  await expect(card.getByText("Picked up", { exact: true })).toBeVisible();

  // Cancelled (brought back to the list first, as the owners can): DoorDash is asked to cancel it
  await card.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("radio", { name: /^To do/ }).click();
  await card.getByRole("button", { name: "Ticket" }).click();
  await card.getByRole("button", { name: "Cancel order" }).click();
  await sure(page, "Cancel order P-1001?");
  await expect(page.getByRole("status").filter({ hasText: /cancelled the DoorDash delivery/ })).toBeVisible();
  const asked = await (await fetch(WORKER + "/__doordash")).json();
  expect(asked.some((c: { method: string; path: string }) => c.method === "PUT" && c.path === `/drive/v2/deliveries/${id}/cancel`)).toBe(true);
});

test("owners: a promo email can give free delivery (only once delivery is on), from orders of $50 or more by default", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  const promos = async () => {
    await openTab(page, "Promos");
    await expect(page.getByRole("radiogroup", { name: "Show" })).toBeVisible();
  };
  await promos();
  const codeKind = page.getByRole("radiogroup", { name: "Personal code" });
  await expect(codeKind.getByRole("radio", { name: "$ off" })).toBeVisible();
  await expect(codeKind.getByRole("radio", { name: "Free delivery" })).toHaveCount(0);

  await deliveryOn();
  await page.reload();
  await promos();
  await codeKind.getByRole("radio", { name: "Free delivery" }).click();
  await expect(page.getByLabel("Dollars off")).toHaveCount(0);
  await expect(page.getByLabel("Free on orders of ($)")).toHaveValue("50");
  await expect(page.getByText(/restaurant pays DoorDash/)).toBeVisible();
  await page.getByLabel("Free on orders of ($)").fill("40");
  await expect(page.locator("p").filter({ hasText: /each with their own code: Free delivery on an order of \$40 or more, good for 14 days/ })).toBeVisible();
  await page.getByLabel("Subject").fill("Free delivery this week");
  await page.getByLabel("Message").fill("We deliver now!");
  await page.getByRole("button", { name: "Send me a test" }).click();
  await sure(page, "Send yourself a test?");
  await expect(page.getByRole("status").filter({ hasText: /Sent a test of "Free delivery this week"/ })).toBeVisible();
  const mail = (await sentEmails()).find((m) => m.subject.includes("Free delivery this week"))!;
  expect(mail.text).toContain("Free delivery on an order of $40 or more");
  expect(mail.text).toContain("on a delivery order placed online");
  expect(mail.html).toContain("Order delivery");

  // A free-delivery code for one customer, too
  await page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Customers" }).click();
  await page.getByRole("button", { name: "Code for any email" }).click();
  const form = page.getByRole("form", { name: "A code for any email" });
  await form.getByRole("radio", { name: "Free delivery" }).click();
  await form.getByLabel("Their email").fill("maria@example.com");
  await form.getByRole("button", { name: "Make the code" }).click();
  await sure(page, /^Make this code/);
  await expect(page.getByRole("status").filter({ hasText: /Made promo code PF-\w{4}-\w{4} for maria@example.com: Free delivery on an order of \$50 or more/ })).toBeVisible();
});
