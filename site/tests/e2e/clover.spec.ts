/*
 * Live online ordering with Clover payments, against the test Worker's fake
 * Clover (tests/server.mjs): paying on Clover's page and coming back to the
 * order, coming back without paying, cancelling and refunding in the kitchen
 * app, the whole restaurant's sales on the Sales tab, the owners' Clover check,
 * and a catering payment link from the Catering tab, paid on Clover's page.
 */
import type { Page } from "@playwright/test";
import { WORKER, expect, openTab, resetEmails, sentEmails, setNow, test, sure } from "./helpers";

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
  await openTab(page, "Orders"); // the owners start on Home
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
  await card.getByRole("button", { name: "Cancel and refund" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("The money goes back to Maria Lopez's card. Call them to let them know.");
  await sure(page, "Cancel order P-1001 and refund $50.50?");
  await expect(page.getByRole("status").filter({ hasText: "Marked P-1001 cancelled and refunded $50.50 to the customer's card" })).toBeVisible();
  const c = await fakeClover();
  expect(c.calls.find((x: { path: string }) => x.path === "/v1/refunds").body).toEqual({ charge: "PAY1" });

  // The whole restaurant: the fake Clover's two checks today (the cancelled online order isn't counted),
  // next to the week before (one check on Nov 24)
  await openTab(page, "Sales");
  const totals = page.getByRole("region", { name: "Sales totals" });
  await expect(totals).toContainText("$70.00");
  await expect(totals).toContainText("+75% vs Tue, Nov 24"); // today, to start
  await page.getByRole("radio", { name: "Last 7 days" }).click();
  await expect(totals).toContainText("+75% vs Nov 18–24");
  await expect(totals).toContainText("In store $70.00");
  await expect(page.getByRole("img", { name: "In store $70.00 (100%)" })).toBeVisible();
  const kpi = (label: string) => totals.locator("div").filter({ has: page.getByText(label, { exact: true }) }).last();
  await expect(kpi("Checks")).toContainText("2");
  await expect(kpi("Average check")).toContainText("$35.00");
  await expect(kpi("Tips")).toContainText("$8.00");
  const section = (title: string) => page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await expect(section("Each day")).toContainText("Tue, Dec 1");
  await expect(section("Card and cash")).toContainText(/Card · 1 payment\s*\$62\.13/);
  await expect(section("Card and cash")).toContainText(/Cash · 1 payment\s*\$21\.65/);
  // The best sellers of those days; everything about what's selling is a tap away, for the same days
  await expect(section("Best sellers")).toContainText("Kids Spaghetti");

  // Refresh from Clover: the week shown is read again
  const reads = async () => (await fakeClover()).calls.filter((x: { path: string }) => x.path.endsWith("/payments")).length;
  const before = await reads();
  await expect(page.getByText(/^In-store sales from Clover, read at \d+:\d\d [AP]M\. Online orders are always up to date\.$/)).toBeVisible();
  await page.getByRole("button", { name: "Refresh from Clover" }).click();
  await expect.poll(reads).toBeGreaterThan(before);
  await expect(page.getByRole("button", { name: "Refresh from Clover" })).toBeEnabled();

  // What's selling (under Menu): the same days, food first, drinks a tap away, next to the week before
  await section("Best sellers").getByRole("button", { name: /^See what's selling/ }).click();
  await expect(page).toHaveURL(/#menu\/working$/);
  const change = page.getByRole("button", { name: /Change$/ }); // (a phone folds the choices behind it)
  await expect(page.getByRole("radiogroup", { name: "How to see it" })).toBeVisible();
  if (await change.count()) await change.click();
  await expect(page.getByRole("radio", { name: "Last 7 days" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("radiogroup", { name: "How to see it" }).getByRole("radio", { name: "Every dish" }).click();
  const best = page.getByRole("list", { name: "Best selling dishes" });
  await expect(best.getByRole("listitem").first()).toContainText("Kids Spaghetti");
  await expect(best).not.toContainText("Soda");
  const not = page.locator("section").filter({ has: page.getByRole("heading", { name: /^On the menu, not ordered/ }) });
  await expect(not).toContainText("Tiramisu");
  await expect(not).toContainText("Pesto Pasta");
  await page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Drinks" }).click();
  await expect(page.getByRole("list", { name: "Best selling drinks" })).toContainText("Soda");
  await expect(page.getByRole("list", { name: "Best selling drinks" })).not.toContainText("Kids Spaghetti");
  await page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Food" }).click();
  await page.getByLabel("Section").selectOption("Pasta");
  await expect(not).toContainText("Pesto Pasta");
  await expect(not).not.toContainText("Tiramisu");

  await openTab(page, "Settings", "Payments");
  await page.getByRole("button", { name: "Check the Clover connection" }).click();
  await expect(page.getByText("Connected to Perfetto Italian Restaurant")).toBeVisible();
  await expect(page.getByText("Tax rate: Sales Tax (8.25%)")).toBeVisible();
  await expect(page.getByText("The payment page opens (nothing was charged)")).toBeVisible();
  await expect(page.getByText("Payment notices are signed")).toBeVisible();
});

test("a catering payment link: the owners make and email one, the customer pays on Clover's page, it's marked paid and counts in Sales", async ({ page, context }) => {
  await resetEmails();
  await setNow(page);
  await fetch(WORKER + "/", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788" },
    body: JSON.stringify({ eventType: "Holiday party", date: "2026-12-19", guests: "24", fulfillment: "pickup", name: "Sam Reyes", phone: "661-555-0101", email: "sam@example.com", dishes: ["Tuscan Pasta", "Caesar Salad"], notes: "", website: "" }),
  });
  await signIn(page);
  await openTab(page, "Catering");
  const sam = page.getByRole("article", { name: "Holiday party for Sam Reyes" });
  await sam.getByRole("button", { name: "Make a payment link" }).click();
  await sam.getByLabel("Amount").fill("150");
  await sam.getByRole("button", { name: "Make link" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Made a payment link for a $150.00 deposit from Sam Reyes" })).toBeVisible();
  const links = page.getByRole("region", { name: "Payment links for Sam Reyes" });
  await expect(links).toContainText("Deposit $150.00");
  await expect(links).toContainText("Not paid yet");
  await links.getByRole("button", { name: "Email it to them" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("It goes to sam@example.com right away.");
  await sure(page, "Email this $150.00 payment link?");
  await expect(page.getByRole("status").filter({ hasText: "Emailed the payment link for a $150.00 deposit to Sam Reyes" })).toBeVisible();
  const mail = (await sentEmails()).at(-1)!;
  expect(mail.to).toEqual(["sam@example.com"]);
  expect(mail.subject).toBe("Deposit for your catering on Saturday, December 19");
  const url = /http:\/\/localhost:8788\/pay\?l=[\w-]+/.exec(mail.text)![0];
  await expect(links).toContainText(url);

  // The customer opens the link and pays
  const customer = await context.newPage();
  await customer.goto(url);
  await expect(customer.getByRole("heading", { name: "Hi Sam" })).toBeVisible();
  await expect(customer.getByText("Here's the deposit for your catering on Saturday, December 19.")).toBeVisible();
  await customer.getByRole("button", { name: "Pay $150.00" }).click();
  await expect(customer.getByText("1 × Deposit: catering on Sat, Dec 19: $150.00")).toBeVisible();
  await customer.getByRole("button", { name: "Pay" }).click();
  await expect(customer.getByRole("heading", { name: "Paid, thank you, Sam!" })).toBeVisible();
  await expect(customer.getByText("We received your deposit of $150.00 on December 1 for your catering on Saturday, December 19.")).toBeVisible();

  // The kitchen app: paid, and the new request is confirmed
  await page.reload();
  await openTab(page, "Catering");
  await expect(links).toContainText(/Paid Dec 1/);
  await expect(links).toContainText("Paid through links so far: $150.00");
  await expect(sam.getByRole("list", { name: "Where it stands" }).locator("[aria-current=step]")).toHaveText("Confirmed");

  // Sales: catering on top of the fake Clover's in-store day, and not an in-store sale
  await openTab(page, "Sales");
  const totals = page.getByRole("region", { name: "Sales totals" });
  await expect(totals).toContainText("Catering $150");
  await expect(totals).toContainText("In store $70.00");
  await expect(page.getByRole("img", { name: "In store $70.00 (32%), Catering $150 (68%)" })).toBeVisible();
  const section = (title: string) => page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await expect(section("Card and cash")).toContainText(/Catering \(card\) · 1 payment\s*\$150 /);
  await page.getByRole("radio", { name: "Last 7 days" }).click(); // (one day has no chart of its days)
  await expect(section("Each day")).toContainText("Catering $150.00");
});
