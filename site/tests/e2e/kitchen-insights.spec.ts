/*
 * The owners' insight screens, on the sandbox's made-up sales (/__sample): tonight against a
 * usual night on Home, typed questions, a night's story, the year, what's selling, wages, the
 * promo email's preview; and the kitchen board, for staff too.
 */
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, openTab, placePickupOrder, resetEmails, setNow, test, WORKER } from "./helpers";

const NIGHT = "2026-12-02T02:20:00Z"; // Tuesday, December 1, 6:20 PM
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
  await expect(hero).toContainText("Heading for about $");
  await expect(hero).toContainText("Sample numbers");
  await expect(hero.getByRole("img", { name: /^Sales through the evening\. Tonight: \$/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "The week ahead" })).toBeVisible();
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
  for (let i = 0; i < 3; i++) await story.getByRole("button", { name: "Next" }).click();
  await story.getByRole("button", { name: "Done" }).click();
  await expect(story).toHaveCount(0);
});

test("asking a question gets the answer right there, and tasks still work", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: /^Ask a question/ }).click();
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
  await ask("What sells best?");
  await expect(answer).toContainText(/favorite in the last 4 weeks/);
  await answer.getByRole("button", { name: "See what's selling" }).click();
  await expect(find).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Catching on" })).toBeVisible();
  await expect(page).toHaveURL(/#menu\/working$/);
  await check(page, "What's selling");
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

test("wages next to sales, and a promo email previewed as it's typed", async ({ page }) => {
  await start(page);
  await openTab(page, "Employees");
  await expect(page.getByText("of every dollar in sales went to wages.")).toBeVisible();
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

test("the largest text fits on every insight screen", async ({ page }) => {
  await start(page);
  await expect(page.getByText("Good evening, Mom")).toBeVisible();
  await page.evaluate(() => localStorage.setItem("perfetto-kitchen-text", "largest"));
  for (const h of ["home", "history/year", "menu/working", "promos/emails", "tonight/board"]) {
    await page.goto("about:blank");
    await page.goto("kitchen#" + h);
    await expect(page.getByRole("heading", { name: { home: "The week ahead", "history/year": "Every night, by how busy it was", "menu/working": "Catching on", "promos/emails": "How it will look", "tonight/board": "Make next" }[h] })).toBeVisible();
    await check(page, h);
  }
});

test("without any sales yet, the screens say so plainly", async ({ page }) => {
  await start(page, false);
  await expect(page.getByRole("region", { name: "Tonight", exact: true })).toContainText("so far");
  await openTab(page, "Sales");
  await page.getByRole("radio", { name: "The year" }).click();
  await expect(page.getByText("Nothing sold yet.")).toBeVisible();
});
