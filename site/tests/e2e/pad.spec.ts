/*
 * The order pad: a server takes a table's order on the tablet. It's saved as the table's check in (a fake)
 * Clover, and only the kitchen's part prints.
 */
import type { Page } from "@playwright/test";
import { checks, clover, fine, kitchen, later, open, panel, room, start, table } from "./floor-helpers";
import { expect, openTab, test, WORKER } from "./helpers";

const pad = (page: Page) => page.getByRole("dialog", { name: /^Order for/ });
const dish = (page: Page, name: string) => pad(page).getByRole("tabpanel").getByRole("button", { name: new RegExp(`^${name}`) });
const sheet = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const section = (page: Page, name: string) => pad(page).getByRole("tab", { name, exact: true }).click();
const orders = async () => (await (await fetch(WORKER + "/__clover")).json()).store.orders as { id: string; title: string; note: string; total: number; lineItems: { elements: { name: string; price: number; note?: string; printed?: boolean }[] } }[];
const check4 = async () => (await orders()).filter((o) => o.title === "Table 4");

async function seat(page: Page, name = "Table 4", n = 2) {
  await table(page, name).click();
  await panel(page).getByRole("button", { name: `Seat ${n}`, exact: true }).click();
  await panel(page).getByRole("button", { name: "Take the order" }).click();
  await expect(pad(page).getByRole("tab", { name: "Drinks" })).toBeVisible();
  await section(page, "Drinks");
}
async function marsala(page: Page, side: "salad" | "soup") {
  await section(page, "Entrées");
  await dish(page, "Chicken Marsala").click();
  const s = sheet(page, "Chicken Marsala");
  await expect(s.getByRole("button", { name: "Pick the salad or soup" })).toBeDisabled();
  if (side === "salad") {
    await s.getByRole("radio", { name: "House salad" }).click();
    await expect(s.getByRole("button", { name: "Pick the dressing" })).toBeDisabled();
    await s.getByRole("radio", { name: "Ranch" }).click();
    await s.getByRole("button", { name: "No onions" }).click();
  } else await s.getByRole("radio", { name: "Soup (Minestrone)" }).click();
  await s.getByRole("button", { name: "Add to the order" }).click();
  await expect(s).toHaveCount(0);
}

test("seat, take the order, read it back, send: the check and the kitchen's ticket; then dessert, then paid", async ({ page }) => {
  await start(page, { menu: true });
  await open(page);
  await seat(page);
  await dish(page, "Fresh Iced Tea").click();
  await dish(page, "Fresh Iced Tea").click();
  await expect(dish(page, "Fresh Iced Tea")).toContainText("2");
  await marsala(page, "salad");
  await marsala(page, "soup");
  await section(page, "Salads");
  await dish(page, "Caesar Salad").click();
  await pad(page).getByRole("button", { name: "Read it back (5)" }).click();
  const all = pad(page).getByRole("region", { name: "The order" });
  // One list for the whole table, appetizers first and drinks last: what's for the kitchen can be held, the rest is only on the check
  await expect(all.getByRole("checkbox")).toHaveCount(3);
  await expect(all.getByRole("listitem")).toHaveText([/1 Caesar Salad/, /1 Chicken Marsala.*House salad, Ranch · No onions$/, /1 Chicken Marsala.*Soup \(Minestrone\)$/, /2 Fresh Iced Tea/]);
  await expect(pad(page)).not.toContainText("Guest");
  await pad(page).getByRole("textbox", { name: /^Allergy/ }).fill("shellfish");
  await pad(page).getByRole("button", { name: "Send to the kitchen" }).click();
  await expect(pad(page)).toHaveCount(0);
  await expect(panel(page).getByRole("status")).toContainText("ALLERGY: shellfish");
  await expect(panel(page).getByRole("status")).not.toContainText("Ranch");
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "sent");

  const [check, ...rest] = await check4();
  expect(rest).toHaveLength(0);
  expect(check.lineItems.elements.map((l) => [l.name, l.price, l.printed])).toEqual([["Caesar Salad", 1400, true], ["Chicken Marsala", 2800, true], ["Chicken Marsala", 2800, true], ["Fresh Iced Tea", 400, true], ["Fresh Iced Tea", 400, true]]);
  const sent = (await clover()).filter((c) => c.method === "POST");
  expect(sent.find((c) => c.body?.title?.startsWith("TABLE 4"))?.body?.title).toMatch(/ALLERGY/);
  expect(sent.filter((c) => c.path.endsWith("/print_event"))).toHaveLength(1);
  expect(sent.filter((c) => c.path.endsWith("/bulk_line_items")).flatMap((c) => c.body?.items?.map((i) => i.name))).toEqual(["Caesar Salad", "Chicken Marsala", "Chicken Marsala"]);

  await expect(panel(page).getByRole("listitem").filter({ hasText: "Fresh Iced Tea" })).toBeVisible();
  await panel(page).getByRole("button", { name: "Add to the order" }).click();
  await section(page, "Desserts");
  await dish(page, "Tiramisu").click();
  await pad(page).getByRole("button", { name: "Read it back (1)" }).click();
  await expect(pad(page).getByText("Nothing here prints in the kitchen.")).toBeVisible();
  await pad(page).getByRole("button", { name: "Save to their check" }).click();
  await expect(pad(page)).toHaveCount(0);
  await expect(panel(page).getByRole("listitem").filter({ hasText: "Tiramisu" })).toBeVisible();
  const [after, ...others] = await check4();
  expect(others).toHaveLength(0);
  expect(after.total).toBe(Math.round((1400 + 400 * 2 + 2800 * 2 + 900) * 1.0825));
  expect((await clover()).filter((c) => c.path.endsWith("/print_event"))).toHaveLength(1);

  await later(page, 40);
  await checks({ paid: [after.id] });
  await later(page, 41);
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "paid");
  await expect(panel(page)).toContainText(/They paid at .* free again by itself at/);
  await panel(page).getByRole("button", { name: "Table is free" }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "free");
});

test("the order waits on the device: closed, reloaded, moved to another table, then sent", async ({ page }) => {
  await start(page, { menu: true });
  await open(page);
  await seat(page);
  await dish(page, "Fresh Iced Tea").click();
  await marsala(page, "salad");
  await pad(page).getByRole("button", { name: "Finish later" }).click();
  await expect(panel(page).getByRole("button", { name: "Finish the order (2)" })).toBeVisible();
  await page.reload(); // the dining room is still open
  await expect(page.locator("[data-room=on]")).toBeVisible();
  await table(page, "Table 4").click();
  await panel(page).getByRole("button", { name: "Move to another table" }).click();
  await table(page, "Table 2").click();
  await panel(page).getByRole("button", { name: "Finish the order (2)" }).click();
  await pad(page).getByRole("button", { name: "Read it back (2)" }).click();
  await pad(page).getByRole("button", { name: "Send to the kitchen" }).click();
  await expect(table(page, "Table 2")).toHaveAttribute("data-state", "sent");
  expect((await orders()).filter((o) => /^Table/.test(o.title)).map((o) => o.title)).toEqual(["Table 2"]);
});

test("the Wi-Fi drops as it's sent: nothing is lost, and trying again makes one check", async ({ page }) => {
  await start(page, { menu: true });
  await open(page);
  await seat(page);
  await marsala(page, "soup");
  await pad(page).getByRole("button", { name: /^Read it back/ }).click();
  // It reaches the order system, but the answer never comes back
  let lost = false;
  await page.route("**/kitchen/tables", async (r) => {
    if (r.request().method() === "POST" && !lost) { lost = true; await r.fetch(); return r.abort(); }
    return r.continue();
  });
  await pad(page).getByRole("button", { name: "Send to the kitchen" }).click();
  await expect(page.getByText(/Can't reach the kitchen server/).first()).toBeVisible();
  await expect(pad(page)).toBeVisible();
  await expect(pad(page).getByRole("button", { name: /^(Send to the kitchen|Save to their check)$/ })).toBeEnabled();
  await pad(page).getByRole("button", { name: /^(Send to the kitchen|Save to their check)$/ }).click();
  await expect(pad(page)).toHaveCount(0);
  expect(await check4()).toHaveLength(1);
  expect((await clover()).filter((c) => c.path.endsWith("/print_event"))).toHaveLength(1);
});

test("appetizers first: the dinners are held and print with a tap; a line can be changed and taken off; a dish can be found", async ({ page }) => {
  await start(page, { menu: true });
  await open(page);
  await seat(page);
  await marsala(page, "salad");
  await section(page, "Salads");
  await dish(page, "Caesar Salad").click();
  await pad(page).getByLabel("Find a dish").fill("tira");
  await dish(page, "Tiramisu").click();
  if (!(await pad(page).getByRole("complementary", { name: "The order" }).count())) await pad(page).getByRole("button", { name: "See order" }).click();
  await pad(page).getByRole("button", { name: "One less Tiramisu" }).click();
  await expect(pad(page).getByRole("button", { name: /^Tiramisu\s?, change it/ })).toHaveCount(0);
  await pad(page).getByRole("button", { name: /^Chicken Marsala\s?, change it/ }).click();
  await sheet(page, "Chicken Marsala").getByRole("radio", { name: "None" }).click();
  await sheet(page, "Chicken Marsala").getByRole("button", { name: "Save" }).click();
  await expect(pad(page)).toContainText("No salad or soup");
  await pad(page).getByRole("button", { name: "Read it back (2)" }).click();
  await pad(page).getByRole("radio", { name: "Appetizers first" }).click();
  await expect(pad(page).getByRole("checkbox", { name: /Chicken Marsala/ })).not.toBeChecked();
  await pad(page).getByRole("button", { name: "Send to the kitchen" }).click();
  await expect(panel(page).getByRole("status")).toContainText("Caesar Salad");
  await expect(panel(page).getByRole("status")).not.toContainText("Marsala");
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "print");
  await panel(page).getByRole("button", { name: "Print 1 item" }).click();
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "sent");
});

test("a dish that's sold out can't be tapped, and one that sold out meanwhile has to come off", async ({ page }) => {
  await start(page, { menu: true });
  await open(page);
  await seat(page);
  await marsala(page, "soup");
  await pad(page).getByRole("button", { name: "Finish later" }).click();
  const call = async (path: string, body: unknown, token = "") => (await fetch(WORKER + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json();
  const { token } = await call("/kitchen/login", { pin: "246810", name: "Leo" });
  await call("/kitchen/action", { action: "soldOut.tonight", id: "chicken-marsala", value: true }, token);
  await panel(page).getByRole("button", { name: "Finish the order (1)" }).click();
  await section(page, "Entrées");
  await expect(dish(page, "Chicken Marsala")).toBeDisabled();
  await expect(pad(page).getByRole("alert")).toContainText("Fix the dish in red");
  await expect(pad(page).getByRole("button", { name: /^Read it back/ })).toBeDisabled();
});

test("the same dish made the same way counts up; a different way is its own line", async ({ page }) => {
  await start(page, { menu: true });
  await open(page);
  await seat(page);
  await marsala(page, "salad");
  await marsala(page, "salad");
  await marsala(page, "soup");
  await pad(page).getByRole("button", { name: "Read it back (3)" }).click();
  await expect(pad(page).getByRole("region", { name: "The order" }).getByRole("listitem")).toHaveText([/2 Chicken Marsala.*Ranch/, /1 Chicken Marsala.*Soup/]);
});

test("marked sold out in the Menu tab: it turns off on a pad that's open, and comes back", async ({ page, browser }) => {
  await start(page, { menu: true });
  await open(page);
  await seat(page);
  await section(page, "Entrées");
  await expect(dish(page, "Chicken Marsala")).toBeEnabled();
  const other = await browser.newContext({ baseURL: "http://localhost:8788/" }), owner = await other.newPage();
  await owner.goto("kitchen");
  await owner.getByLabel("Your name").fill("Mom");
  await owner.getByLabel("PIN", { exact: true }).fill("975310");
  await owner.getByRole("button", { name: "Sign in" }).click();
  await openTab(owner, "Menu");
  await owner.getByRole("combobox", { name: "Chicken Marsala", exact: true }).selectOption("tonight");
  await expect(dish(page, "Chicken Marsala")).toBeDisabled({ timeout: 15000 });
  await expect(dish(page, "Chicken Marsala")).toContainText("Sold out");
  await owner.getByRole("combobox", { name: "Chicken Marsala", exact: true }).selectOption("in");
  await expect(dish(page, "Chicken Marsala")).toBeEnabled({ timeout: 15000 });
  // One that's only in Clover, not on the website
  await owner.getByText(/^Only on the servers' order pad/).click();
  const only = owner.getByRole("listitem").filter({ hasText: "Pesto Pasta" });
  await only.getByRole("combobox").selectOption("tonight");
  await section(page, "Pasta");
  await expect(dish(page, "Pesto Pasta")).toBeDisabled({ timeout: 15000 });
  await other.close();
});

test("owners say if the salads, soup and desserts print in the kitchen", async ({ page }) => {
  await start(page, { menu: true, pin: "975310" });
  await openTab(page, "Settings", "Dining room");
  await page.getByRole("radiogroup", { name: "Desserts" }).getByRole("radio", { name: "Prints", exact: true }).click();
  await expect(page.getByRole("radiogroup", { name: "Desserts" }).getByRole("radio", { name: "Prints", exact: true })).toBeChecked();
  await openTab(page, "Orders");
  await open(page);
  await seat(page);
  await section(page, "Desserts");
  await dish(page, "Tiramisu").click();
  await pad(page).getByRole("button", { name: "Read it back (1)" }).click();
  await expect(pad(page).getByRole("checkbox", { name: /Tiramisu/ })).toBeChecked();
});

for (const [name, width, height, text] of [["a computer", 1440, 900, "normal"], ["an iPad on its side", 1180, 820, "normal"], ["an iPad on its side, largest text", 1180, 820, "largest"], ["an iPad upright", 820, 1180, "large"], ["a phone", 390, 844, "normal"], ["a small phone, largest text", 360, 640, "largest"]] as const) {
  test(`the order pad on ${name}: fits, reads, and passes the accessibility checks`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "sets its own size");
    await page.setViewportSize({ width, height });
    await page.addInitScript((t) => localStorage.setItem("perfetto-kitchen-text", t), text);
    await start(page, { menu: true });
    await open(page);
    await seat(page);
    await dish(page, "Fresh Iced Tea").click();
    await fine(page, "the menu");
    await section(page, "Entrées");
    await dish(page, "Chicken Marsala").click();
    await page.waitForTimeout(500);
    await fine(page, "a dish");
    await page.keyboard.press("Escape");
    await expect(sheet(page, "Chicken Marsala")).toHaveCount(0);
    await expect(pad(page)).toBeVisible();
    await marsala(page, "salad");
    const see = pad(page).getByRole("button", { name: "See order" });
    if (await see.count()) { await see.click(); await fine(page, "the order"); }
    await pad(page).getByRole("button", { name: /^Read it back/ }).click();
    await fine(page, "reading it back");
    await pad(page).getByRole("button", { name: "Send to the kitchen" }).click();
    await expect(panel(page).getByRole("button", { name: "Add to the order" })).toBeVisible();
    await page.waitForTimeout(600);
    await fine(page, "the table after");
    await page.keyboard.press("Escape");
    await kitchen(page);
    await page.waitForTimeout(1700);
    await expect(room(page).getByRole("region", { name: "Sent to the kitchen" })).toContainText("Table 4");
    await fine(page, "beside the kitchen's tickets");
  });
}
