/*
 * Live online ordering with Clover payments, against the test Worker's fake
 * Clover (tests/server.mjs): paying on Clover's page and coming back to the
 * order, coming back without paying, cancelling and refunding in the kitchen
 * app, the whole restaurant's sales on the Sales tab, and the owners' Clover check.
 */
import type { Page } from "@playwright/test";
import { test, expect, resetEmails, sentEmails, setNow, WORKER } from "./helpers";

const OWNER = "975310";
const live = () => fetch(WORKER + "/__mode", { method: "POST", body: JSON.stringify({ mode: "live" }) });
const fakeClover = async () => (await fetch(WORKER + "/__clover")).json();
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Kitchen app" }).getByRole("button", { name: new RegExp(`^${name}`) });

async function addDish(page: Page, name: string, side = "Soup") {
  await page.getByRole("button", { name: `Add ${name}` }).click();
  const sheet = page.getByRole("dialog", { name });
  await sheet.getByRole("radio", { name: side }).check();
  await sheet.getByRole("button", { name: /Add to order/ }).click();
  await expect(sheet).toBeHidden();
}

/** Lasagna and a Caesar salad, 18% tip, for 5:15 PM: $50.50 */
async function fillOrder(page: Page) {
  await page.getByRole("tab", { name: "Pasta" }).click();
  await addDish(page, "Bolognese Lasagna");
  await page.getByRole("tab", { name: "Salads" }).click();
  await page.getByRole("button", { name: "Add Caesar Salad" }).click();
  await page.getByRole("button", { name: "18%", exact: true }).click();
  await page.getByLabel("When would you like it?").selectOption("17:15");
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
}

async function signIn(page: Page) {
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("PIN", { exact: true }).fill(OWNER);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Taking online orders")).toBeVisible();
}

test("paying on Clover's page: back on the website the order is confirmed, emailed and in the kitchen app", async ({ page }) => {
  await resetEmails();
  await live();
  await setNow(page);
  await page.goto("pickup");
  await expect(page.getByText("Test mode:")).toHaveCount(0);
  await fillOrder(page);
  await expect(page.getByText("You'll pay on Clover's secure page")).toBeVisible();
  await page.getByRole("button", { name: "Pay $50.50" }).click();

  // Clover's page (the fake one) lists the order; nothing reaches the restaurant until it's paid
  await expect(page.getByRole("heading", { name: "Fake Clover checkout" })).toBeVisible();
  await expect(page.getByText("1 × Bolognese Lasagna: $26.00")).toBeVisible();
  await expect(page.getByText(/Tip: \$7\.20/)).toBeVisible();
  expect(await sentEmails()).toHaveLength(0);
  await page.getByRole("button", { name: "Pay" }).click();

  // Back on the website
  await expect(page.getByRole("heading", { name: "Order P-1001 is in." })).toBeVisible();
  await expect(page.getByText("Paid $50.50 by card.")).toBeVisible();
  await expect(page.getByText("We emailed your confirmation to maria@example.com.")).toBeVisible();
  await expect(page.getByText("What prints in the kitchen")).toHaveCount(0);
  expect(new URL(page.url()).search).toBe("");
  const sent = await sentEmails();
  expect(sent.map((m) => m.subject)).toEqual([
    "Pickup order P-1001: 5:15 PM today, $50.50",
    "Your Perfetto pickup order P-1001: ready at 5:15 PM",
  ]);
  const c = await fakeClover();
  expect(c.calls.some((x: { path: string }) => x.path.endsWith("/print_event"))).toBe(true);

  // A reload doesn't bring the cart back
  await page.goto("pickup");
  await expect(page.getByRole("button", { name: /^Pay \$0/ })).toBeVisible();
});

test("coming back from Clover without paying: nothing is placed and the order is still there", async ({ page }) => {
  await resetEmails();
  await live();
  await setNow(page);
  await page.goto("pickup");
  await fillOrder(page);
  await page.getByRole("button", { name: "Pay $50.50" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();

  await expect(page.getByText("Your payment wasn't finished, so your order wasn't placed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay $50.50" })).toBeVisible();
  await expect(page.getByRole("button", { name: "18%", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(new URL(page.url()).search).toBe("");
  expect(await sentEmails()).toHaveLength(0);
  // The pickup time isn't held for the unpaid try
  const st = await (await fetch(WORKER + "/status", { headers: { Origin: "http://localhost:8788" } })).json();
  expect(st.counts["17:15"]).toBeUndefined();
});

test("the owners cancel a paid order and it's refunded; the Sales tab adds in-store sales; Settings checks Clover", async ({ page }) => {
  await resetEmails();
  await live();
  await setNow(page);
  await page.goto("pickup");
  await fillOrder(page);
  await page.getByRole("button", { name: "Pay $50.50" }).click();
  await page.getByRole("button", { name: "Pay" }).click();
  await expect(page.getByRole("heading", { name: "Order P-1001 is in." })).toBeVisible();

  await signIn(page);
  const card = page.getByRole("listitem").filter({ hasText: "P-1001" }).last();
  await expect(card).toContainText("Paid online");
  await card.getByRole("button", { name: "Ticket" }).click();
  page.once("dialog", (d) => { expect(d.message()).toBe("Cancel order P-1001 for Maria Lopez and refund $50.50 to their card? Call the customer to let them know."); d.accept(); });
  await card.getByRole("button", { name: "Cancel and refund" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Marked P-1001 cancelled and refunded $50.50 to the customer's card" })).toBeVisible();
  const c = await fakeClover();
  expect(c.calls.find((x: { path: string }) => x.path === "/v1/refunds").body).toEqual({ charge: "PAY1" });

  // The whole restaurant: the fake Clover's two checks today (the cancelled online order isn't counted),
  // next to the week before (one check on Nov 24)
  await tab(page, "Sales").click();
  const totals = page.getByRole("region", { name: "Sales totals" });
  await expect(totals).toContainText("$70.00");
  await expect(totals).toContainText("+75% vs Nov 18–24");
  await expect(totals).toContainText("In store $70.00");
  await expect(page.getByRole("img", { name: "In store $70.00 (100%), online $0.00 (0%)" })).toBeVisible();
  const kpi = (label: string) => totals.locator("div").filter({ has: page.getByText(label, { exact: true }) }).last();
  await expect(kpi("Checks")).toContainText("2");
  await expect(kpi("Average check")).toContainText("$35.00");
  await expect(kpi("Tips")).toContainText("$8.00");
  const section = (title: string) => page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await expect(section("Each day")).toContainText("Tue, Dec 1");
  await expect(section("Card and cash")).toContainText(/Card · 1 payment\s*\$62\.13/);
  await expect(section("Card and cash")).toContainText(/Cash · 1 payment\s*\$21\.65/);
  await expect(section("Most ordered").getByRole("listitem").first()).toContainText("Kids Spaghetti");
  await section("Busiest times").getByRole("button", { name: /^Tuesdays:/ }).click();
  await expect(section("Busiest times")).toContainText("Tuesdays: $70.00 on average");

  await tab(page, "Settings").click();
  await page.getByRole("button", { name: "Check the Clover connection" }).click();
  await expect(page.getByText("Connected to Perfetto Italian Restaurant")).toBeVisible();
  await expect(page.getByText("Tax rate: Sales Tax (8.25%)")).toBeVisible();
  await expect(page.getByText("The payment page opens (nothing was charged)")).toBeVisible();
  await expect(page.getByText("Payment notices are signed")).toBeVisible();
});
