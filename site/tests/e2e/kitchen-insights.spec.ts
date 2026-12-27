/*
 * The owners' insight screens, on the sandbox's made-up sales (/__sample): tonight against a
 * usual night on Home, a night's story, typed questions, what's selling (at a glance, as a map,
 * every dish, and a dish's own page), the year, the busy times, what's on Home, the promo email's
 * preview; and the kitchen board, for staff too.
 */
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, openTab, placePickupOrder, resetEmails, setNow, test, WORKER } from "./helpers";

const NIGHT = "2026-12-02T02:20:00Z"; // Tuesday, December 1, 6:20 PM
const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;
const post = (path: string, body: object) => fetch(WORKER + path, { method: "POST", body: JSON.stringify(body) });

async function start(page: Page, sample = true, pin = "975310") {
  await setNow(page, NIGHT);
  if (sample) await post("/__sample", { on: true });
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("PIN", { exact: true }).fill(pin);
  await page.getByRole("button", { name: "Sign in" }).click();
}
async function check(page: Page, where: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${where} fits the screen`).toBeLessThanOrEqual(0);
  // Once the cards have finished rising in (halfway, their words are see-through)
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  const { violations } = await new AxeBuilder({ page: page as never }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).disableRules(["region"]).analyze();
  expect(violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")})`)).toEqual([]);
}

test.beforeEach(async () => { await resetEmails(); });

test("Home: tonight against a usual night, then last night's story", async ({ page }) => {
  await start(page);
  const hero = page.getByRole("region", { name: "Tonight", exact: true });
  await expect(hero).toContainText(/(ahead of|behind) a usual Tuesday|Right on track for a Tuesday/);
  await expect(hero).toContainText("Sample numbers");
  await expect(hero.getByRole("img", { name: /^Sales through the evening\. Tonight: \$/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sales, last 7 days" })).toBeVisible();
  // Only what has happened: no guess at how tonight or the week ends, no question bar, nobody's shifts or wages
  const home = page.getByRole("main");
  await expect(home).not.toContainText(/heading for|week ahead|expect|on the clock|working now|wages/i);
  await expect(home.getByRole("button", { name: /ask/i })).toHaveCount(0);
  await check(page, "Home");

  await hero.getByRole("button", { name: "Saturday's story" }).click();
  const story = page.getByRole("dialog", { name: "The story of Saturday, November 28" });
  await expect(story).toContainText(/usual Saturday/);
  await check(page, "A story");
  await story.getByRole("button", { name: "Next" }).click();
  await expect(story).toContainText("Star of the night");
  await page.keyboard.press("ArrowRight");
  await expect(story).toContainText("Busiest hour");
  await story.getByRole("button", { name: "Back" }).click();
  await expect(story).toContainText("Star of the night");
  for (let i = 0; i < 2; i++) await story.getByRole("button", { name: "Next" }).click();
  await expect(story).toContainText(/Served\d+ checks/);
  await story.getByRole("button", { name: "Done" }).click();
  await expect(story).toHaveCount(0);
});

test("asking a question gets the answer right there, and tasks still work", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "Find anything" }).click();
  const find = page.getByRole("dialog", { name: "Find anything" });
  const answer = find.getByRole("region", { name: "Answer" });
  await find.getByRole("button", { name: "How did we do last week?" }).click();
  await expect(answer).toContainText(/You made \$[\d,]+ last week\./);
  await check(page, "An answer");
  await answer.getByRole("button", { name: "What was our best night?" }).click();
  await expect(answer).toContainText(/The best night in the last year/);
  await expect(answer.getByRole("button", { name: "See that night's story" })).toBeVisible();

  const ask = (q: string) => find.getByLabel("What do you want to do?").fill(q);
  await ask("who's coming tonight");
  await expect(answer).toContainText("No reservations tonight yet.");
  await ask("whos working");
  await expect(answer).toContainText("Nobody is clocked in right now.");
  // What hasn't happened yet isn't guessed at
  await ask("how busy will next week be?");
  await expect(answer).toContainText("Nobody can know that yet.");
  await ask("What sells best?");
  await expect(answer).toContainText(/favorite in the last 4 weeks/);
  await answer.getByRole("button", { name: "See what's selling" }).click();
  await expect(find).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Catching on" })).toBeVisible();
  await expect(page).toHaveURL(/#menu\/working$/);
  // One dish: its own page
  await page.getByRole("button", { name: "Find anything" }).click();
  await ask("how many rigatoni did we sell last month");
  await answer.getByRole("button", { name: "See this dish's page" }).click();
  await expect(page.getByRole("dialog", { name: "Rigatoni", exact: true })).toContainText("Last four weeks");
});

test("what's selling: from Sales for the same dates, at a glance, as a map and every dish, then one dish's page", async ({ page }) => {
  await start(page);
  await openTab(page, "Sales");
  await page.getByRole("radio", { name: "Last 7 days" }).click();
  const best = page.locator("section").filter({ has: page.getByRole("heading", { name: "Best sellers", exact: true }) });
  await expect(best.getByRole("listitem")).toHaveCount(3);
  await best.getByRole("button", { name: "See what's selling" }).click();
  await expect(page).toHaveURL(/#menu\/working$/);

  // The same dates; on a phone the choices are folded under one line
  const main = page.getByRole("main");
  const choose = async () => { if (phone(page)) await main.getByRole("button", { name: /Change$/ }).click(); };
  const chosen = async () => { if (phone(page)) await main.getByRole("button", { name: /Done$/ }).click(); };
  await choose();
  await expect(main.getByRole("radio", { name: "Last 7 days" })).toBeChecked();
  await main.getByRole("radio", { name: "Last 4 weeks" }).click();
  await chosen();
  const totals = main.getByRole("region", { name: "Totals" });
  await expect(totals).toContainText(/Dishes sold[\d,]+/);
  await expect(totals).toContainText(/Money from them\$[\d,]+/);
  await expect(totals).toContainText(/Ordered online\d+%/);
  await expect(totals).toContainText(/On the menu, and sold\d+ of \d+/);
  for (const h of ["The favorites", "Catching on", "Slipping", "Hardly ordered"]) await expect(main.getByRole("heading", { name: h })).toBeVisible();
  await check(page, "What's selling");

  // Drinks only, then one night of the week: fewer of them
  const sold = async () => Number((await totals.innerText()).match(/sold\s+([\d,]+)/i)![1].replace(/,/g, ""));
  await choose();
  await main.getByRole("radio", { name: "Drinks" }).click();
  await expect(totals).toContainText("Drinks sold");
  await main.getByRole("radio", { name: "Food", exact: true }).click();
  await expect(totals).toContainText("Dishes sold");
  const every = await sold();
  await main.getByLabel("Which nights").selectOption("Fridays only");
  await expect.poll(sold).toBeLessThan(every);
  await main.getByLabel("Which nights").selectOption("Every night");
  await expect.poll(sold).toBe(every);
  await chosen();

  // The map: a tile for each dish, by how many or by money
  await main.getByRole("radio", { name: "Menu map" }).click();
  await expect(main.getByRole("heading", { name: "The menu, by what it sold" })).toBeVisible();
  await expect(main.getByRole("button", { name: /^Rigatoni/ })).toBeVisible();
  await main.getByRole("radio", { name: "Money" }).click();
  await expect(main.getByRole("button", { name: /^Rigatoni.*\$/ })).toBeVisible();
  await check(page, "The menu map");

  // Every dish, most ordered first; or by name
  await main.getByRole("radio", { name: "Every dish" }).click();
  const list = main.getByRole("list", { name: "Best selling dishes" });
  await expect(list.getByRole("listitem")).toHaveCount(12);
  await main.getByLabel("Sort by").selectOption("A to Z");
  await main.getByRole("button", { name: /^Show all \d+$/ }).click();
  const names = await list.getByRole("button").evaluateAll((all) => all.map((b) => b.querySelector(".font-semibold")!.textContent!));
  expect(names.length).toBeGreaterThan(12);
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  await check(page, "Every dish");

  // A dish: its own page, and sold out for tonight right from there
  await list.getByRole("button", { name: /^Rigatoni/ }).click();
  const dish = page.getByRole("dialog", { name: "Rigatoni", exact: true });
  await expect(dish).toContainText(/Last four weeks[\d,]+ sold/);
  for (const h of ["Each week", "The nights it sells", "Ordered with it"]) await expect(dish.getByRole("heading", { name: h })).toBeVisible();
  await check(page, "A dish's page");
  await dish.getByRole("button", { name: "Sold out tonight" }).click();
  await expect(dish).toContainText("Sold out tonight. It's back by itself tomorrow.");
  await dish.getByRole("button", { name: "Put it back for tonight" }).click();
  await expect(dish.getByRole("button", { name: "Sold out tonight" })).toBeVisible();
  // Its best night opens over it
  await dish.getByRole("button", { name: /^Its best night/ }).click();
  await expect(page.getByRole("dialog", { name: /^The story of / })).toContainText("The night");
  await page.keyboard.press("Escape");
  await dish.getByRole("button", { name: "Change it on the menu" }).click();
  await expect(page).toHaveURL(/#menu\/dishes$/);
  await expect(page.locator("[data-dish-editor]")).toBeVisible();
});

test("busy times: each hour of each night, the busiest one marked", async ({ page }) => {
  await start(page);
  await openTab(page, "Sales", "Busy times");
  await expect(page.getByRole("main")).toContainText(/Your busiest hour(Friday|Saturday)s, /);
  await expect(page.getByRole("table")).toContainText(/Friday.*\$/);
  await expect(page.getByRole("caption")).toHaveText(/over \d+ nights/);
  const nights = async () => Number((await page.getByRole("caption").innerText()).match(/over (\d+) nights/)![1]);
  const before = await nights();
  await page.getByRole("radio", { name: "Last 12 months" }).click();
  await expect.poll(nights).toBeGreaterThan(before);
  await check(page, "Busy times");
});

test("what's on Home: parts and quick buttons chosen on this device, and back to how it came", async ({ page }) => {
  await start(page);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Best sellers, last 7 days" })).toBeVisible();
  await main.getByRole("button", { name: "Choose what's on Home" }).click();
  await expect(page).toHaveURL(/#home\/setup$/);
  const setup = page.getByRole("dialog", { name: "What's on Home" });
  await setup.getByRole("switch", { name: "Best sellers" }).click();
  await setup.getByRole("checkbox", { name: "Door list" }).click();
  await setup.getByRole("checkbox", { name: "Gift cards" }).click();
  await check(page, "What's on Home");
  await setup.getByRole("button", { name: "Done" }).click();
  await expect(page).toHaveURL(/#home$/);
  // Kept on this device
  await page.reload();
  const quick = page.locator("section").filter({ has: page.getByRole("heading", { name: "Quick buttons" }) });
  await expect(quick.getByRole("button", { name: "Door list" })).toBeVisible();
  await expect(quick.getByRole("button", { name: "Gift cards" })).toHaveCount(0);
  await expect(main.getByRole("heading", { name: "Sales, last 7 days" })).toBeVisible();
  await expect(main.getByRole("heading", { name: "Best sellers, last 7 days" })).toHaveCount(0);
  await expect(main.getByRole("heading", { name: /^Needs you/ })).toBeVisible();
  await quick.getByRole("button", { name: "Door list" }).click();
  await expect(page.getByRole("dialog", { name: "Door list" })).toBeVisible();
  await page.getByRole("button", { name: "Close the door list" }).click();

  await openTab(page, "Home");
  await main.getByRole("button", { name: "Choose what's on Home" }).click();
  await setup.getByRole("button", { name: "Back to how it came" }).click();
  await setup.getByRole("button", { name: "Done" }).click();
  await expect(main.getByRole("heading", { name: "Best sellers, last 7 days" })).toBeVisible();
  await expect(quick.getByRole("button", { name: "Gift cards" })).toBeVisible();
});

test("the year: a night opens its story", async ({ page }) => {
  await start(page);
  await openTab(page, "Sales");
  await page.getByRole("radio", { name: "The year" }).click();
  await expect(page.getByRole("region", { name: "Records" })).toContainText("Best night");
  await check(page, "The year");
  await page.getByRole("button", { name: /^Friday, November 13: \$/ }).click();
  await expect(page.getByRole("dialog", { name: "The story of Friday, November 13" })).toContainText("The night");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a promo email previewed as it's typed", async ({ page }) => {
  await start(page);
  await openTab(page, "Promos");
  await page.getByRole("button", { name: /^We miss you/ }).click();
  await expect(page.getByLabel("Subject")).toHaveValue("We've missed you");
  const preview = page.getByRole("region", { name: "Email preview" });
  await expect(preview).toContainText("$5 off");
  await page.getByLabel("Subject").fill("Lasagna night");
  await expect(preview).toContainText("Lasagna night");
  // Another idea asks before it replaces what's written
  await page.getByRole("button", { name: /^Share some news/ }).click();
  await page.getByRole("button", { name: "Keep mine" }).click();
  await expect(page.getByLabel("Subject")).toHaveValue("Lasagna night");
  await check(page, "Promos");
});

test("the kitchen board, for staff: make it, undo, hand it over", async ({ page }) => {
  // Ordered at 3 PM for 5:15; it's 6:20 now
  await setNow(page);
  await placePickupOrder();
  await start(page, false, "246810");
  await page.getByRole("button", { name: "Kitchen board" }).click();
  const board = page.getByRole("dialog", { name: "Kitchen board" });
  await expect(page).toHaveURL(/#tonight\/board$/);
  await expect(board).toContainText("1 to make");
  await expect(board).toContainText("1 hr 5 min late");
  await expect(board).not.toContainText("$");
  await check(page, "The board");
  await board.getByRole("button", { name: /^Ready ?: Maria Lopez$/ }).click();
  await expect(board).toContainText("0 to make");
  await expect(board).toContainText("Maria Lopez (P-1001) is ready.");
  await expect(board.getByRole("button", { name: "Undo" })).toHaveCount(0); // back to make: the owners only
  await board.getByRole("button", { name: /^Picked up ?: Maria Lopez$/ }).click();
  await expect(board).toContainText("Nothing waiting.");
  await board.getByRole("button", { name: "Undo" }).click();
  await expect(board).toContainText("1 ready");
  // Reloaded, the tablet is still on the board
  await page.reload();
  await expect(board).toBeVisible();
  await board.getByRole("button", { name: "Close the board" }).click();
  await expect(board).toHaveCount(0);
});

test("the kitchen board, for the owners: Ready can be undone too", async ({ page }) => {
  await setNow(page);
  await placePickupOrder();
  await start(page, false);
  await openTab(page, "Orders");
  await page.getByRole("button", { name: "Kitchen board" }).click();
  const board = page.getByRole("dialog", { name: "Kitchen board" });
  await board.getByRole("button", { name: /^Ready ?: Maria Lopez$/ }).click();
  await expect(board).toContainText("0 to make");
  await board.getByRole("button", { name: "Undo" }).click();
  await expect(board).toContainText("1 to make");
});

test("the largest text: the layout makes room for it, and it fits on every insight screen", async ({ page }) => {
  await start(page);
  await expect(page.getByText("Good evening, Mom")).toBeVisible();
  const room = () => page.evaluate(() => document.documentElement.dataset.room);
  expect(await room()).toBe(phone(page) ? "" : "sm md lg xl");
  await page.evaluate(() => localStorage.setItem("perfetto-kitchen-text", "largest"));
  const heading = { home: "Best sellers, last 7 days", "history/year": "Every night, by how busy it was", "history/busy": "When you're busy", "menu/working": "Catching on", "promos/emails": "How it will look", "tonight/board": "Make next" };
  for (const [h, name] of Object.entries(heading)) {
    await page.goto("about:blank");
    await page.goto("kitchen#" + h);
    await expect(page.getByRole("heading", { name })).toBeVisible();
    // 22 px text on this screen holds what 17 px text does on one 1,114 px wide
    expect(await room()).toBe(phone(page) ? "" : "sm md lg");
    await check(page, h);
  }
});

test("without any sales yet, the screens say so plainly", async ({ page }) => {
  await start(page, false);
  await expect(page.getByRole("region", { name: "Tonight", exact: true })).toContainText("so far");
  await openTab(page, "Sales");
  await page.getByRole("radio", { name: "The year" }).click();
  await expect(page.getByText("Nothing sold yet.")).toBeVisible();
  await page.getByRole("radio", { name: "Busy times" }).click();
  await expect(page.getByText("Nothing sold yet.")).toBeVisible();
});
