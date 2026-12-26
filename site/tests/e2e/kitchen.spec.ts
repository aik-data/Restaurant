/*
 * The Perfetto Kitchen app (/kitchen): sign in, tonight's orders, sold out,
 * tonight's special, holiday hours, the home page notice and pausing orders,
 * and that the public pages follow each change. Order history, catering
 * requests, and notifications on the phone.
 */
import { WORKER, expect, openSection, openTab, placePickupOrder, resetEmails, sentEmails, setNow, test, openTile, sure } from "./helpers";
import type { Page } from "@playwright/test";

const STAFF = "246810";
const OWNER = "975310";
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Kitchen app" }).getByRole("button", { name: new RegExp(`^${name}`) });
const saved = (page: Page, text: string | RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();

/** Signs in with the owner PIN (everything), or the staff PIN (the kitchen view) */
async function signIn(page: Page, pin = OWNER) {
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill(pin === OWNER ? "Mom" : "Luis");
  await page.getByLabel("PIN", { exact: true }).fill(pin);
  await page.getByRole("button", { name: "Sign in" }).click();
  if (pin === OWNER) await openTab(page, "Orders");
  await expect(page.getByText("Taking online orders")).toBeVisible();
}

test("signing in: a wrong PIN is refused, the right one keeps the phone signed in", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await page.goto("kitchen");
  await expect(page).toHaveTitle("Perfetto Kitchen");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/kitchen.webmanifest");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("PIN", { exact: true }).fill("111111");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("That PIN isn't right.");

  await page.getByLabel("PIN", { exact: true }).fill(OWNER);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText(/^Good .+, Mom$/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/^Good .+, Mom$/)).toBeVisible();

  const manifest = await (await page.request.get("kitchen.webmanifest")).json();
  expect(manifest.start_url).toBe("/kitchen");
  expect(manifest.display).toBe("standalone");
});

test("a blip (the website's /api gets no answer for a moment, as while an update goes live): the app says so and recovers by itself", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  // The website's own reply when the order system doesn't answer (site/edge/index.js), for the next two looks
  let blips = 2;
  await page.route(WORKER + "/kitchen/state", (route) =>
    blips-- > 0
      ? route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "The order system can't be reached right now. Please call us.", unreachable: true }) })
      : route.continue()
  );
  await page.reload();
  const banner = page.getByRole("alert").filter({ hasText: "didn't answer" });
  await expect(banner).toHaveText("The kitchen server didn't answer just now. Try again in a moment.");
  await expect(page.getByText("Please call us")).toHaveCount(0); // that's for customers
  // Looks again after 3 seconds, then 6: back without anyone touching it, well before the 20-second refresh
  await expect(page.getByText("Taking online orders")).toBeVisible({ timeout: 15_000 });
  await expect(banner).toHaveCount(0);
});

test("tonight's orders: a new order shows up, then Ready and Picked up (no email to the customer)", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await expect(page.getByText("No online orders waiting.")).toBeVisible();

  expect((await placePickupOrder()).number).toBe("P-1001");
  await page.getByRole("button", { name: "Refresh" }).click();
  const card = page.getByRole("listitem").filter({ hasText: "P-1001" });
  await expect(card).toContainText("Maria Lopez");
  await expect(card).toContainText("5:15 PM");
  await expect(card).toContainText("Note: No croutons");
  await expect(card).toContainText("$83.33");
  await card.getByRole("button", { name: "Ticket" }).click();
  await expect(card.locator("pre")).toContainText("ONLINE PICKUP");

  await card.getByRole("button", { name: "Ready", exact: true }).click();
  await saved(page, "Marked P-1001 ready");
  expect(await sentEmails(), "only the two order emails, nothing for Ready").toHaveLength(2);
  await card.getByRole("button", { name: "Picked up" }).click();
  await saved(page, "Marked P-1001 picked up");
  await page.getByRole("radio", { name: /Done \(1\)/ }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "P-1001" })).toContainText("Picked up");
});

test("changes in the kitchen app show on the website: sold out, special, notice, holiday hours, pause", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);

  // Menu: one dish sold out tonight, one out of stock, and tonight's special
  await openTab(page, "Menu");
  await page.getByLabel("Bolognese Lasagna", { exact: true }).selectOption("tonight");
  await saved(page, "Marked Bolognese Lasagna sold out for tonight");
  await page.getByLabel("Caesar Salad", { exact: true }).selectOption("out");
  await saved(page, /Marked Caesar Salad out of stock/);
  const soldOutCard = page.locator("section").filter({ has: page.getByRole("heading", { name: "Print and sold out", exact: true }) });
  await expect(soldOutCard).toContainText("Sold out tonight: Bolognese Lasagna");
  await expect(soldOutCard).toContainText("Out of stock: Caesar Salad");
  // Tonight's special is priced by its item in Clover, comes with a salad or soup, and can have add-ons
  await openSection(page, "Clover");
  await page.getByRole("button", { name: "Refresh from Clover" }).click();
  await saved(page, /Refreshed the menu from Clover/);
  await openSection(page, "Specials");
  await page.getByRole("button", { name: "New special" }).click();
  const special = page.locator("section").filter({ has: page.getByRole("heading", { name: "New special", exact: true }) });
  await special.getByLabel("Dish", { exact: true }).fill("Osso Buco");
  await special.getByLabel(/Description/).fill("Braised veal shank, saffron risotto");
  await special.getByRole("button", { name: /^Osso Buco · Specials \$32/ }).click();
  await expect(special).toContainText("$32 from Clover (Osso Buco)");
  await expect(special.getByRole("switch", { name: "Comes with garlic bread and a house salad or soup" })).toHaveAttribute("aria-checked", "true");
  await expect(special.getByRole("switch", { name: /^Add chicken/ })).toHaveAttribute("aria-checked", "true");
  await special.getByRole("switch", { name: /^Add shrimp/ }).click();
  // It runs tonight only unless it's given a later last day
  await expect(special.getByLabel("Last day")).toHaveValue("2026-12-01");
  await expect(special).toContainText("Tonight only, once you run it.");
  await special.getByRole("button", { name: "Run it tonight" }).click();
  await saved(page, "Running Osso Buco tonight: $32 from Clover");
  const tonight = page.locator("section").filter({ has: page.getByRole("heading", { name: "Tonight's specials", exact: true }) });
  await expect(tonight).toContainText("Comes with garlic bread and a house salad or soup · add chicken");
  await expect(tonight).toContainText("Tonight only. Set a later day to keep it running.");
  await expect(tonight.getByRole("button", { name: /^Take off tonight ?: Osso Buco$/ })).toBeVisible();
  // Running through Friday: set on its card
  await expect(tonight.getByRole("button", { name: "Save Osso Buco's last day" })).toHaveCount(0);
  await tonight.getByLabel("Last day").fill("2026-12-04");
  await tonight.getByRole("button", { name: "Save Osso Buco's last day" }).click();
  await saved(page, "Running Osso Buco through Fri, Dec 4");
  await expect(tonight).toContainText("Tonight through Fri, Dec 4. It comes off by itself after that.");
  await expect(tonight.getByRole("button", { name: "Save Osso Buco's last day" })).toHaveCount(0);
  await expect(tonight.getByRole("button", { name: /^Take it off ?: Osso Buco$/ })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Friday, December 4: Osso Buco" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Saturday, December 5: no specials" })).toBeVisible();
  // ...and it's kept with the owners' specials for next time
  await expect(page.getByRole("list", { name: "Your specials" }).getByRole("listitem").filter({ hasText: "Osso Buco" })).toContainText("On tonight");

  // Hours: closed on Christmas
  await openTab(page, "Hours");
  await page.getByLabel("First day").fill("2026-12-25");
  await page.getByLabel(/What for/).fill("Christmas");
  await page.getByRole("button", { name: "Add closed day" }).click();
  await sure(page, "Close on Fri, Dec 25?");
  await saved(page, /Closed Fri, Dec 25/);

  // Website: the home page notice
  await openTab(page, "Settings", "Website notice");
  await page.getByLabel("Notice", { exact: true }).fill("Closed Christmas Day");
  await page.getByLabel("When tapped, go to").selectOption("#visit");
  await page.getByRole("button", { name: "Save notice" }).click();
  await saved(page, 'Set the home page notice: "Closed Christmas Day"');
  // ...and it's in the list of who changed what
  await openTab(page, "Settings", "Recent changes");
  await expect(page.getByRole("listitem").filter({ hasText: 'Set the home page notice: "Closed Christmas Day"' }).first()).toContainText("Mom");

  // The home page follows
  await page.goto("./");
  const notice = page.locator("[data-live-notice]");
  await expect(notice).toHaveText(/Closed Christmas Day/);
  await expect(notice.locator("a")).toHaveAttribute("href", "#visit");
  await expect(page.locator("[data-live-special]")).toContainText("Osso Buco");
  await expect(page.locator("[data-live-special]")).toContainText("$32");
  // ...as tonight's special: customers aren't told its last day
  await expect(page.locator("[data-live-special]")).toContainText("Tonight's special");
  await expect(page.locator("[data-live-special]")).not.toContainText(/Dec 4|through/i);
  await expect(page.locator("[data-live-hours]")).toContainText("Fri, Dec 25 · Christmas");
  await expect(page.locator("[data-live-hours]")).toContainText("Closed");
  // The menu: sold out tonight is still there as usual (come in for something else), out of stock is gone
  await page.locator("#menu").scrollIntoViewIfNeeded();
  await expect(page.locator('astro-island[component-url*="MenuBoard"]')).not.toHaveAttribute("ssr", /.*/);
  await page.getByRole("tab", { name: "Pasta" }).click();
  await expect(page.getByRole("tabpanel").getByRole("listitem").filter({ hasText: "Bolognese Lasagna" })).toContainText("$26");
  await expect(page.getByRole("tabpanel")).not.toContainText("Sold out");
  await page.getByRole("tab", { name: "Salads" }).click();
  await expect(page.getByRole("tabpanel")).not.toContainText("Caesar Salad");
  // So does the printed menu
  await page.goto("print-menu");
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeEnabled();
  await expect(page.getByLabel("The printed menu")).toContainText("Bolognese Lasagna");
  await expect(page.getByLabel("The printed menu")).not.toContainText("Caesar Salad");

  // The pickup page follows
  await page.goto("pickup");
  await expect(page.locator("#pm-special")).toContainText("Osso Buco");
  // Like an entrée: choose the salad or soup, and add chicken
  await page.getByRole("button", { name: "Add Osso Buco" }).click();
  const options = page.getByRole("dialog");
  await options.getByRole("radio", { name: "House salad" }).check();
  await options.getByRole("radio", { name: "Caesar", exact: true }).check();
  await options.getByRole("checkbox", { name: /Add chicken/ }).check();
  await options.getByRole("button", { name: /Add to order · \$39/ }).click();
  await expect(page.locator("aside").filter({ hasText: "Your order" })).toContainText("House salad · Caesar dressing · add chicken");
  await page.getByRole("tab", { name: /^Pasta/ }).click();
  await expect(page.getByRole("button", { name: "Add Bolognese Lasagna" })).toHaveCount(0);
  await expect(page.locator("#pm-pasta").getByText("Sold out", { exact: true })).toBeVisible();
  await expect(page.locator("[id^=pm-]").filter({ hasText: "Caesar Salad" })).toHaveCount(0); // out of stock

  // Pause online orders: the pickup page says to call
  await page.goto("kitchen#tonight");
  await page.getByRole("switch", { name: /Pause online orders tonight/ }).click();
  await sure(page, "Pause online orders?");
  await saved(page, "Paused online orders for tonight");
  await page.goto("pickup");
  const box = page.locator("[data-ordering-status]");
  await expect(box).toContainText("Online ordering is paused tonight");
  await expect(box.getByRole("link", { name: /Call \(661\) 822-1711/ })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Online ordering is paused tonight." })).toContainText("Please call us to order at (661) 822-1711.");
  await expect(page.getByRole("button", { name: /Place test order/ })).toBeDisabled();

  // ...and the home page leads with catering, even at 5 PM on a Tuesday
  await setNow(page, "2026-12-02T01:00:00Z");
  await page.goto("./");
  await expect(page.locator("html")).not.toHaveAttribute("data-focus", /.*/);
  await expect(page.locator("#hero").getByRole("link", { name: "Request catering" })).toBeVisible();
});

test("hours: a day that's already on the list can't be added twice", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await openTab(page, "Hours");
  await page.getByLabel("First day").fill("2026-12-24");
  await page.getByLabel("Last day").fill("2026-12-26");
  await page.getByRole("button", { name: "Add closed day" }).click();
  await sure(page, "Close Thu, Dec 24 to Sat, Dec 26?");
  await saved(page, /Closed Thu, Dec 24 to Sat, Dec 26/);

  await page.getByRole("radio", { name: "Different hours" }).click();
  await page.getByLabel("Date", { exact: true }).fill("2026-12-25");
  await page.getByRole("button", { name: "Add special hours" }).click();
  await expect(page.getByRole("alert")).toHaveText("Thu, Dec 24 to Sat, Dec 26 is already on the list as closed. Remove it first, then add the new one.");
  await expect(page.getByRole("listitem").filter({ hasText: "Dec 24" })).toHaveCount(1);
});

test("hours: the owners set when online pickup orders are taken, and the pickup page follows", async ({ page }) => {
  await resetEmails();
  await setNow(page); // Tuesday 3 PM
  await signIn(page);
  await openTab(page, "Hours");
  const card = page.locator("section").filter({ has: page.getByRole("heading", { name: "Online pickup orders" }) });
  await expect(card.getByLabel("Take orders until")).toHaveValue("19:30");
  await expect(card.getByTestId("pickup-hours-summary")).toContainText("Pickup from 4:30 PM. The last orders are ready about 8:00 PM");
  const save = card.getByRole("button", { name: "Save pickup hours" });
  await expect(save).toBeDisabled();
  // No online orders on Tuesdays, pickup from 5:00, orders until 7:00
  await card.getByText("Tue", { exact: true }).click();
  await card.getByLabel("First pickup").selectOption("17:00");
  await card.getByLabel("Take orders until").selectOption("19:00");
  await expect(card.getByTestId("pickup-hours-summary")).toContainText("The last orders are ready about 7:30 PM");
  await save.click();
  await saved(page, "Set online pickup hours: Wednesday – Saturday, pickup from 5:00 PM, orders until 7:00 PM (last pickups 7:30 PM)");
  await expect(save).toBeDisabled();

  await page.goto("pickup");
  const box = page.locator("[data-ordering-status]");
  await expect(box.locator("[data-os-title]")).toHaveText("Online ordering is closed today");
  await expect(box.locator("[data-os-detail]")).toHaveText("Opens again at midnight tonight, for pickup tomorrow (Wednesday) from 5:00 PM.");
  await expect(box).toContainText("Online ordering: Wednesday – Saturday · pickup 5:00 – 7:30 PM · order ahead any time that day, until 7:00 PM");
});

test("removing the home page notice hides it on the home page", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await page.goto("./");
  await expect(page.locator("[data-live-notice]")).toHaveText(/Now booking holiday parties/);
  await signIn(page);
  await openTab(page, "Settings", "Website notice");
  await page.getByRole("button", { name: "Remove" }).click();
  await sure(page, "Take the notice down?");
  await saved(page, "Removed the home page notice");
  await page.goto("./");
  await expect(page.locator("[data-live-notice]")).toBeHidden();
});

test("history: past orders with daily totals, search, and a spreadsheet file", async ({ page }) => {
  await resetEmails();
  // Two orders last Saturday (one cancelled later), one today
  await setNow(page, "2026-11-28T23:00:00Z");
  await placePickupOrder({ name: "Tom Baker", phone: "661-555-0177", items: [{ id: "chicken-marsala", qty: 2, side: "House salad", dressing: "Ranch", addOns: ["shrimp"] }] });
  await placePickupOrder({ name: "Ann Lee" });
  await setNow(page);
  await placePickupOrder();
  await signIn(page);
  await page.getByRole("listitem").filter({ hasText: "P-1003" }).waitFor();

  await openTab(page, "Sales", "Online orders");
  // Today to start; the week is a tap away
  await expect(page.getByRole("radio", { name: "Today" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("radio", { name: "Last 7 days" }).click();
  const totals = page.getByRole("region", { name: "Online totals" });
  await expect(totals).toContainText("Orders3");
  await expect(page.getByText("Includes only 3 test orders")).toBeVisible();
  await expect(page.getByRole("button", { name: /Tue, Dec 1/ })).toContainText("1 order");
  const sat = page.getByRole("button", { name: /Sat, Nov 28/ });
  await expect(sat).toContainText("2 orders");
  await sat.click();
  await expect(page.getByText("2 × Chicken Marsala (House salad · Ranch dressing · add shrimp)")).toBeVisible();

  await page.getByRole("searchbox", { name: "Search online orders" }).fill("5550177");
  await expect(totals).toContainText("Orders1");
  await expect(page.getByRole("button", { name: /Tue, Dec 1/ })).toHaveCount(0);

  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Spreadsheet" }).click()]);
  expect(file.suggestedFilename()).toBe("perfetto-pickup-orders-2026-11-25-to-2026-12-01.csv");
  const csv = await (await import("node:fs/promises")).readFile(await file.path(), "utf8");
  expect(csv.split("\r\n")[0]).toContain("Order,Pickup date,Pickup time");
  expect(csv).toContain("Tom Baker");
  expect(csv).toContain("2 x Chicken Marsala (House salad · Ranch dressing · add shrimp)");
});

test("recent changes: everything that was changed, narrowed by what it's about, who did it, or a word in it", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  const token = await page.evaluate(() => JSON.parse(localStorage.getItem("perfetto-kitchen-pass") || "{}").token as string);
  const act = (body: Record<string, unknown>) => fetch(WORKER + "/kitchen/action", { method: "POST", headers: { Authorization: "Bearer " + token, Origin: "http://localhost:8788", "Content-Type": "application/json" }, body: JSON.stringify(body) });
  for (let i = 0; i < 21; i++) { await act({ action: "stock", id: "bolognese-lasagna", stock: "tonight" }); await act({ action: "stock", id: "bolognese-lasagna", stock: "in" }); }
  await act({ action: "soup", name: "Minestrone" });
  await act({ action: "notice", text: "Closed Christmas Day", link: "" });

  await openTab(page, "Settings", "Recent changes");
  const log = page.locator("section").filter({ has: page.getByRole("heading", { name: "Recent changes" }) });
  const changes = log.getByRole("listitem");
  await expect(changes).toHaveCount(40);
  await expect(changes.first()).toContainText("Closed Christmas Day");
  await expect(changes.first()).toContainText("Mom");
  await expect(log).not.toContainText("Signed in"); // only when asked for
  await log.getByRole("button", { name: "Show older changes" }).click();
  await expect(changes).toHaveCount(44);
  await expect(log.getByRole("button", { name: "Show older changes" })).toHaveCount(0);

  await log.getByLabel("Find a change").fill("minestrone");
  await expect(changes).toHaveCount(1);
  await log.getByLabel("Find a change").fill("");
  await log.getByLabel("About").selectOption("Sign-ins");
  await expect(changes.first()).toContainText("Signed in");
  await expect(log).not.toContainText("Lasagna");
  await log.getByLabel("Who").selectOption("Mom");
  await expect(changes.first()).toContainText("Mom");
  await log.getByLabel("Find a change").fill("zzz");
  await expect(log).toContainText("Nothing like that in the changes.");
});

test("catering: requests from the website and jobs from a phone call move through their steps, and the calendar holds the fully booked days", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  const post = (body: Record<string, unknown>) => fetch(WORKER + "/", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788" }, body: JSON.stringify(body) });
  await post({ eventType: "Holiday party", date: "2026-12-19", guests: "24", fulfillment: "pickup", name: "Sam Reyes", phone: "661-555-0101", email: "sam@example.com", dishes: ["Tuscan Pasta", "Caesar Salad"], notes: "Office party", website: "" });
  await post({ kind: "event", eventType: "Rehearsal dinner", date: "2027-01-16", guests: 40, name: "Ana Cruz", phone: "661-555-0102", email: "ana@example.com", website: "" });
  await signIn(page);
  await expect(tab(page, (page.viewportSize()?.width ?? 0) < 1024 ? " ?More" : "Catering")).toContainText("2");

  await openTab(page, "Catering");
  const wide = (page.viewportSize()?.width ?? 0) > 1200; // the calendar, the list and the job that's open side by side
  const stands = page.getByRole("group", { name: "Where they stand" });
  await expect(stands.getByRole("button", { name: /^New/ })).toHaveText(/New\s*2\s*to answer/);
  const sam = page.getByRole("article", { name: "Holiday party for Sam Reyes" });
  const step = sam.getByRole("list", { name: "Where it stands" }).locator("[aria-current=step]");
  await expect(step).toHaveText("New");
  await expect(sam).toContainText("Sat, Dec 19");
  await expect(sam).toContainText("in 18 days · 24 guests");
  // Catering prices are off on the website: a request, with no estimate
  await expect(sam).toContainText(/Request Q-\d{8}-/);
  await expect(sam).not.toContainText(/Estimate|\$/);
  await expect(sam).toContainText("Office party"); // a new one is open already
  await expect(sam.getByRole("definition").filter({ hasText: "Tuscan Pasta, Caesar Salad" })).toBeVisible();
  await sam.getByRole("button", { name: "Confirmed with them" }).click();
  await saved(page, "Marked the catering request from Sam Reyes (Sat, Dec 19) confirmed");
  await expect(step).toHaveText("Confirmed");
  // Tapped too soon: back a step
  await sam.getByRole("button", { name: /^Undo/ }).click();
  await expect(step).toHaveText("New");
  await sam.getByRole("button", { name: "Confirmed with them" }).click();
  await expect(step).toHaveText("Confirmed");
  await sam.getByRole("button", { name: "Invoice sent" }).click();
  await saved(page, /invoiced/);
  await sam.getByRole("button", { name: "Paid", exact: true }).click();
  await saved(page, /paid/);
  // Done: off the list, under its own tile
  const done = stands.getByRole("button", { name: /^Done/ });
  await expect(done).toContainText("1");
  if (!wide) await expect(sam).toHaveCount(0);
  await done.click();
  await expect(step).toHaveText("Paid");
  await done.click(); // and back to what's coming up

  // A job from a phone call, written down here
  await page.getByRole("button", { name: "Add a job", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Add a catering job" });
  await form.getByLabel("Day", { exact: true }).fill("2026-12-12");
  await form.getByLabel("Time", { exact: true }).selectOption("12:00 PM");
  await form.getByLabel("Guests", { exact: true }).fill("18");
  await form.getByLabel("Price", { exact: true }).fill("486");
  await form.getByLabel("Name", { exact: true }).fill("Pat Hill");
  await form.getByLabel("Phone", { exact: true }).fill("661-555-0133");
  await form.getByLabel("What it's for").fill("Office lunch");
  await form.getByLabel(/^What to make/).fill("Three pans of lasagna");
  await form.getByRole("button", { name: "Add it" }).click();
  await expect(form).toHaveCount(0);
  await saved(page, /Pat Hill/);
  const pat = page.getByRole("article", { name: "Office lunch for Pat Hill" });
  // It opens by itself: beside the list on a computer, in view in it on a phone
  await expect(pat).toBeInViewport();
  await expect(pat).toContainText("Sat, Dec 12, 12:00 PM");
  await expect(pat).toContainText("$486.00");
  await expect(pat).toContainText("Added by Mom");
  // They call back: more guests
  await pat.getByRole("button", { name: "Change", exact: true }).click();
  const change = page.getByRole("dialog", { name: "Change Pat Hill's catering" });
  await change.getByLabel("Guests", { exact: true }).fill("22");
  await change.getByRole("button", { name: "Save changes" }).click();
  await expect(change).toHaveCount(0);
  await expect(pat).toContainText("22 guests");
  await expect(pat).toContainText("Changed by Mom");
  // The sheet for the kitchen: what to make, and no price
  await page.evaluate(() => { window.print = () => { document.title = document.querySelector("#print-sheet")?.textContent ?? ""; }; });
  await pat.getByRole("button", { name: /^Print/ }).click();
  await expect(page).toHaveTitle(/Saturday, December 12, 12:00 PM.*22 guests.*For Pat Hill.*Three pans of lasagna/);
  await expect(page).not.toHaveTitle(/\$|486/);
  expect(await sentEmails(), "none of it emails anybody").toHaveLength(4);

  // The calendar: a tap on a day shows its jobs, and marks it fully booked
  if (!wide) await page.getByRole("radiogroup", { name: "See them as" }).getByRole("radio", { name: "Calendar" }).click();
  await expect(page.getByRole("button", { name: "Saturday, December 12: Office lunch for Pat Hill, confirmed" })).toBeVisible();
  await page.getByRole("button", { name: "Thursday, December 24", exact: true }).click();
  const eve = page.getByRole("region", { name: "Thursday, December 24" });
  await expect(eve).toContainText("No catering or events yet.");
  await eve.getByRole("switch", { name: "Fully booked" }).click();
  await saved(page, "Marked catering fully booked on Thu, Dec 24");
  await expect(page.getByRole("button", { name: "Thursday, December 24: fully booked", exact: true })).toBeVisible();
  await eve.getByRole("button", { name: "Add a job this day" }).click();
  await expect(form.getByLabel("Day", { exact: true })).toHaveValue("2026-12-24");
  await form.getByRole("button", { name: "Never mind" }).click();
  await page.getByRole("button", { name: /^The next month/ }).click();
  await page.getByRole("button", { name: "Saturday, January 16: Rehearsal dinner for Ana Cruz, new" }).click();
  await expect(page.getByRole("region", { name: "Saturday, January 16" })).toContainText("40 guests");
  await openTab(page, "Hours");
  await expect(page.getByText("Catering: fully booked days")).toHaveCount(0);
});

test("notifications: turning them on, a test, and one for a new order (with a stand-in push service)", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  // The browser's push service is replaced with one on the test server, which records what it's sent.
  // (The test browser always reports notifications as blocked, so the permission is stood in for too.)
  await page.addInitScript(() => {
    let allowed = false;
    Object.defineProperty(Notification, "permission", { get: () => (allowed ? "granted" : "default") });
    Notification.requestPermission = async () => { allowed = true; return "granted"; };
    const b64 = (u8: Uint8Array) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    let sub: unknown = null;
    PushManager.prototype.subscribe = async function () {
      const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
      const keys = { p256dh: b64(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))), auth: b64(crypto.getRandomValues(new Uint8Array(16))) };
      const endpoint = "http://localhost:8787/fake-push/" + Math.random().toString(36).slice(2);
      sub = { endpoint, toJSON: () => ({ endpoint, keys }), unsubscribe: async () => { sub = null; return true; } };
      return sub as PushSubscription;
    };
    PushManager.prototype.getSubscription = async function () { return sub as PushSubscription | null; };
  });
  await signIn(page);
  await openTab(page, "Settings", "This device");
  const toggle = page.getByRole("switch", { name: /Notifications/ });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Send a test notification" }).click();
  await expect.poll(async () => (await (await fetch(WORKER + "/__pushes")).json()).length).toBe(1);

  await placePickupOrder();
  const pushes = await (await fetch(WORKER + "/__pushes")).json();
  expect(pushes).toHaveLength(2);
  expect(pushes[1].url).toMatch(/^http:\/\/localhost:8787\/fake-push\//);
  expect(pushes[1].bytes).toBeGreaterThan(100); // encrypted for the phone

  // Turned off: no more
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await placePickupOrder({ name: "Second Order" });
  expect(await (await fetch(WORKER + "/__pushes")).json()).toHaveLength(2);

  // Keep the screen on is remembered on the phone
  const awake = page.getByRole("switch", { name: /Keep the screen on/ });
  await awake.click();
  await expect(awake).toHaveAttribute("aria-checked", "true");
  await page.reload();
  await expect(page.getByRole("switch", { name: /Keep the screen on/ })).toHaveAttribute("aria-checked", "true");
});

test("kitchen view (staff PIN): orders without prices, sold out tonight, upcoming catering, and nothing of the owners'", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await placePickupOrder();
  const post = (body: Record<string, unknown>) => fetch(WORKER + "/", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788" }, body: JSON.stringify(body) });
  await post({ eventType: "Holiday party", date: "2026-12-19", guests: "24", fulfillment: "pickup", name: "Sam Reyes", phone: "661-555-0101", email: "sam@example.com", dishes: ["Tuscan Pasta", "Caesar Salad"], notes: "Office party", website: "" });
  await signIn(page, STAFF);

  // Orders, Reservations, Catering and the Timesheet: nothing of the owners'
  const nav = page.getByRole("navigation", { name: "Kitchen app" });
  await expect(nav.getByRole("button")).toHaveText([/^Orders/, /Reservations/, /^Catering/, /Gift cards/, /^Timesheet/]);
  // The order: what to cook and who it's for; no money, no cancelling
  const card = page.getByRole("listitem").filter({ hasText: "P-1001" });
  await expect(card).toContainText("Maria Lopez");
  await expect(card).toContainText("Soup");
  await expect(card).toContainText("Test: not charged"); // a real order says "Paid online · nothing to collect"
  await expect(card).not.toContainText("$");
  await expect(page.getByText(/^\d+ orders?$/)).toBeVisible();
  await card.getByRole("button", { name: "Ticket" }).click();
  await expect(card.locator("pre")).toContainText("Bolognese Lasagna");
  await expect(card.locator("pre")).not.toContainText("TOTAL");
  await expect(card.getByRole("button", { name: "Cancel order" })).toHaveCount(0);
  await expect(page.getByLabel("Most orders per 15 minutes")).toHaveCount(0);
  await card.getByRole("button", { name: "Ready", exact: true }).click();
  await saved(page, "Marked P-1001 ready");

  // Sold out tonight, and it shows on the pickup page
  await openTile(page, "Sold out tonight");
  await page.getByLabel("Find a dish").fill("caesar");
  await page.getByRole("switch", { name: /Caesar Salad/ }).click();
  await saved(page, "Marked Caesar Salad sold out for tonight");
  await expect(page.getByRole("switch", { name: /Caesar Salad/ }).first()).toContainText("Sold out tonight");
  await page.keyboard.press("Escape");
  await expect(page.locator("section").filter({ has: page.getByRole("heading", { name: "Sold out tonight" }) })).toContainText("Caesar Salad");

  // Tonight's soup: a new one is kept on the list, so a repeat is a tap
  const tile = page.locator("section").filter({ has: page.getByRole("heading", { name: "Soup of the day" }) });
  await expect(tile).toContainText("Not set");
  // A photo of a bowl of soup, so the tile is easy to spot (the same whatever the soup)
  const banner = tile.locator("img");
  await expect(banner).toHaveCount(1);
  await expect(banner).toHaveAttribute("alt", "");
  await banner.scrollIntoViewIfNeeded();
  await expect.poll(() => banner.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
  const soup = await openTile(page, "Soup of the day");
  await expect(soup).toContainText("Not set for tonight");
  await soup.getByLabel("New soup").fill("Minestrone");
  await soup.getByRole("button", { name: "Set" }).click();
  await saved(page, "Set tonight's soup: Minestrone");
  await soup.getByLabel("New soup").fill("Italian Wedding");
  await soup.getByLabel("New soup").press("Enter");
  await saved(page, "Set tonight's soup: Italian Wedding");
  await soup.getByRole("button", { name: "Minestrone", exact: true }).click();
  await saved(page, "Set tonight's soup: Minestrone");
  await expect(soup).toContainText("Tonight: Minestrone");
  await expect(soup.getByRole("button", { name: "Minestrone", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(soup.getByRole("list", { name: "Soups made before" }).getByRole("button")).toHaveText(["Minestrone", "Italian Wedding"]);
  // Edit the list: one taken off (tonight's stays)
  await soup.getByRole("button", { name: "Edit the list" }).click();
  await soup.getByRole("button", { name: "Take Italian Wedding off the list" }).click();
  await saved(page, "Took Italian Wedding off the soup list");
  await soup.getByRole("button", { name: "Done", exact: true }).first().click();
  await expect(soup.getByRole("list", { name: "Soups made before" }).getByRole("button")).toHaveText(["Minestrone"]);
  await expect(soup).toContainText("Tonight: Minestrone");
  await soup.getByRole("button", { name: "Done", exact: true }).click();
  await expect(tile).toContainText("Minestrone");
  await expect(banner).toHaveCount(1);
  // Staff's own settings: this device, and nothing else
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["On this device", "Signed in"]);
  await expect(page.getByRole("main")).toContainText("Luis (kitchen staff)");

  // Catering: what to make, no prices, quotes or status buttons
  await nav.getByRole("button", { name: /^Catering/ }).click();
  const sam = page.getByRole("listitem").filter({ hasText: "Sam Reyes" });
  await expect(sam).toContainText("Holiday party");
  await expect(sam).toContainText("Office party");
  await expect(sam).toContainText("Dishes they'd like");
  await expect(sam).toContainText("Tuscan Pasta, Caesar Salad");
  await expect(sam).not.toContainText("$");
  await expect(sam).not.toContainText(/Quote|Q-\d{8}/);
  await expect(sam).not.toContainText("sam@example.com");
  await expect(sam.getByRole("button", { name: /Confirmed with them|Decline/ })).toHaveCount(0);

  // The owners' parts aren't reachable with this pass, even asked for directly
  const pass = await page.evaluate(() => JSON.parse(localStorage.getItem("perfetto-kitchen-pass") || "{}").token as string);
  const history = await fetch(WORKER + "/kitchen/history", { headers: { Authorization: "Bearer " + pass, Origin: "http://localhost:8788" } });
  expect(history.status).toBe(403);
  for (const owners of ["kitchen/customers", "kitchen/customer?id=1", "kitchen/promos"]) {
    const r = await fetch(`${WORKER}/${owners}`, { headers: { Authorization: "Bearer " + pass, Origin: "http://localhost:8788" } });
    expect(r.status, owners).toBe(403);
  }
  const promo = await fetch(WORKER + "/kitchen/action", { method: "POST", headers: { Authorization: "Bearer " + pass, Origin: "http://localhost:8788", "Content-Type": "application/json" }, body: JSON.stringify({ action: "campaign.send", subject: "x", message: "y", audience: "all" }) });
  expect(promo.status).toBe(403);

  await page.goto("pickup");
  await expect(page.locator("#pm-salads").getByText("Sold out", { exact: true })).toBeVisible();
  // ...and the soup is tonight's on the pickup page
  await page.getByRole("tab", { name: /^Entrées/ }).click();
  await page.getByRole("button", { name: "Add Chicken Marsala" }).click();
  await expect(page.getByRole("dialog", { name: "Chicken Marsala" }).getByRole("radio", { name: "Soup · Minestrone" })).toBeVisible();
});

test("the owner view on the kitchen tablet: unlock with the owner PIN, then it locks again", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await placePickupOrder();
  await signIn(page, STAFF);
  const nav = page.getByRole("navigation", { name: "Kitchen app" });
  await page.getByRole("button", { name: "Owner" }).click();
  const dialog = page.getByRole("dialog", { name: "Owner view" });
  await dialog.getByLabel("Your name").fill("Mom");
  await dialog.getByLabel("Owner PIN").fill("246810");
  await dialog.getByRole("button", { name: "Unlock" }).click();
  await expect(dialog.getByRole("alert")).toContainText("That isn't the owner PIN.");
  await dialog.getByLabel("Owner PIN").fill(OWNER);
  await dialog.getByRole("button", { name: "Unlock" }).click();
  // No Timesheet tab: clocking in and out is on the kitchen view's
  await expect(page.getByText("Good afternoon, Mom")).toBeVisible();
  const phone = (page.viewportSize()?.width ?? 0) < 1024;
  await expect(nav.getByRole("button")).toHaveText(phone ? ["Home", /^Orders/, /Reservations/, "Sales", /More/]
    : ["Home", /^Orders/, /Reservations/, /^Catering/, "Sales", /^Gift cards/, "Promos", "Menu", "Hours", /^Employees/, "Settings"]);
  await openTab(page, "Orders");
  await expect(page.getByText(/Owner view, unlocked by Mom/)).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "P-1001" })).toContainText("$83.33");

  // The staff PIN can be changed here; then kitchen devices need the new one
  await openTab(page, "Settings", "Staff PIN");
  await page.getByLabel("New staff PIN").fill("4321");
  await page.getByRole("button", { name: "Change staff PIN" }).click();
  await sure(page, "Change the staff PIN?");
  await saved(page, /Changed the staff PIN/);

  // Lock: back to the kitchen view (and since the staff PIN changed, this tablet signs in again)
  await page.getByRole("button", { name: "Lock", exact: true }).click();
  await expect(page.getByLabel("PIN", { exact: true })).toBeVisible();
  await page.getByLabel("Your name").fill("Luis");
  await page.getByLabel("PIN", { exact: true }).fill("4321");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(nav.getByRole("button")).toHaveText([/^Orders/, /Reservations/, /^Catering/, /Gift cards/, /^Timesheet/]);
  await expect(page.getByRole("listitem").filter({ hasText: "P-1001" })).not.toContainText("$");

  // Locks by itself after 10 minutes without a tap
  await page.clock.install({ time: new Date("2026-12-01T23:00:00Z") });
  await page.reload();
  await page.getByRole("button", { name: "Owner" }).click();
  await dialog.getByLabel("Your name").fill("Mom");
  await dialog.getByLabel("Owner PIN").fill(OWNER);
  await dialog.getByRole("button", { name: "Unlock" }).click();
  await expect(nav.getByRole("button", { name: "Sales" })).toBeVisible();
  await page.clock.runFor(11 * 60_000);
  await expect(nav.getByRole("button", { name: "Sales" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Owner" })).toBeVisible();
});
