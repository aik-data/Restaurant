/*
 * The dining room: the map of the real tables, printing what's saved on the Flex (a fake Clover, server.mjs),
 * the kitchen's tickets beside it, pushing the middle tables together, and the owners' settings for it.
 */
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, openTab, resetEmails, setNow, sure, test, WORKER } from "./helpers";

const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 700;
const room = (page: Page) => page.getByRole("dialog", { name: "Dining room" });
const table = (page: Page, name: string) => room(page).getByRole("button", { name: new RegExp(`^${name.replace("+", "\\+")}:`) });
const panel = (page: Page) => page.getByRole("region", { name: "The table you tapped" });
const checks = (body: Record<string, unknown>) => fetch(WORKER + "/__clover/checks", { method: "POST", body: JSON.stringify(body) });
const clover = async () => (await (await fetch(WORKER + "/__clover")).json()).calls as { method: string; path: string; body: { title?: string; items?: { name: string }[] } | null }[];
/** Minutes on: the page's clock and the Worker's, so Clover is read again */
const later = (page: Page, min: number) => setNow(page, new Date(Date.parse("2026-12-02T03:00:00Z") + min * 60e3).toISOString());

async function start(page: Page, { on = true, pin = "246810", sample = false } = {}) {
  await resetEmails();
  await setNow(page, "2026-12-02T03:00:00Z");
  if (sample) await fetch(WORKER + "/__sample", { method: "POST", body: JSON.stringify({ on: true }) });
  const call = async (path: string, body: unknown, token = "") => (await fetch(WORKER + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788", ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })).json();
  const { token } = await call("/kitchen/login", { pin: "975310", name: "Mom" });
  if (on && !sample) await call("/kitchen/tables", { action: "settings", on: true }, token);
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill("Ana");
  await page.getByLabel("PIN", { exact: true }).fill(pin);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("navigation", { name: "Kitchen app" })).toBeVisible();
}
async function open(page: Page) {
  await page.getByRole("button", { name: /^Dining room/ }).click();
  await expect(table(page, "Table 4")).toBeVisible();
  await expect(page.locator("[data-room=on]")).toBeVisible();
}
/** The kitchen's side: beside or under the map, or on a phone a tap away */
const kitchen = async (page: Page, show = true) => { if (!wide(page)) await room(page).getByRole("radio", { name: show ? /^Kitchen/ : /^Tables/ }).click(); };

test("a server's table, from saved on the Flex to paid: tap it, print it, the kitchen makes it, it goes out", async ({ page }) => {
  await start(page);
  await open(page);
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "free");
  await checks({ checks: [{ id: "A", title: "4", lines: ["Chicken Marsala", "Bolognese Lasagna", "House Wine Glass"], minutes: 1, note: "shellfish allergy" }] });
  await later(page, 1);
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "print");
  await expect(table(page, "Table 4")).toHaveAccessibleName(/order waiting to be printed/);
  await table(page, "Table 4").click();
  const p = panel(page);
  await expect(p.getByRole("checkbox", { name: /Chicken Marsala/ })).toBeChecked();
  await expect(p.getByRole("checkbox", { name: /House Wine Glass/ })).not.toBeChecked();
  await p.getByRole("checkbox", { name: /Bolognese Lasagna/ }).click();
  await p.getByRole("button", { name: /^Print 1/ }).click();
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "print"); // the lasagna still waits
  const sent = (await clover()).filter((c) => c.method === "POST");
  expect(sent.find((c) => c.body?.title?.startsWith("TABLE 4"))?.body?.title).toMatch(/ALLERGY/);
  expect(sent.find((c) => c.path.endsWith("/bulk_line_items"))?.body?.items?.map((i) => i.name)).toEqual(["Chicken Marsala"]);
  expect(sent.filter((c) => c.path.endsWith("/print_event"))).toHaveLength(1);
  await p.getByRole("button", { name: /^Print 1/ }).click();
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "cooking");
  await page.keyboard.press("Escape");
  await expect(p).toHaveCount(0);

  await kitchen(page);
  for (let i = 0; i < 2; i++) await room(page).getByRole("button", { name: /^Ready ?: Table 4/ }).first().click();
  for (let i = 0; i < 2; i++) await room(page).getByRole("button", { name: /^Served ?: Table 4/ }).first().click();
  await kitchen(page, false);
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "served");
  await later(page, 30);
  await checks({ paid: ["A"] });
  await later(page, 31);
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "free");
  await page.getByRole("button", { name: "Close the dining room" }).click();
  await expect(room(page)).toHaveCount(0);
});

test("food that takes too long turns red with its minutes", async ({ page }) => {
  await start(page);
  await checks({ checks: [{ id: "A", title: "Table 9", lines: ["Chicken Marsala"] }] });
  await later(page, 1);
  await open(page);
  await table(page, "Table 9").click();
  await panel(page).getByRole("button", { name: /^Print 1/ }).click();
  await expect(table(page, "Table 9")).toHaveAttribute("data-state", "cooking");
  await later(page, 23);
  await expect(table(page, "Table 9")).toHaveAttribute("data-state", "late");
  await expect(table(page, "Table 9")).toHaveAccessibleName(/22 min, taking long/);
});

test("the middle tables pushed together for 8, and apart after", async ({ page }) => {
  await start(page);
  await open(page);
  await table(page, "Table 10").click();
  await panel(page).getByRole("button", { name: "Push together with 11" }).click();
  await expect(table(page, "Tables 10 + 11")).toBeVisible();
  await panel(page).getByRole("button", { name: "Seat 8" }).click();
  await expect(table(page, "Tables 10 + 11")).toHaveAccessibleName(/seated, 8 guests/i);
  await expect(panel(page).getByRole("button", { name: "Move apart" })).toHaveCount(0);
  await panel(page).getByRole("button", { name: "They left" }).click();
  await panel(page).getByRole("button", { name: "Move apart" }).click();
  await expect(table(page, "Table 11")).toHaveAttribute("data-state", "free");
});

test("an order with no table asks which one; a party moves to a free table", async ({ page }) => {
  await start(page);
  await checks({ checks: [{ id: "A", title: "", lines: ["Chicken Marsala"] }] });
  await later(page, 1);
  await open(page);
  const asks = room(page).getByRole("list", { name: "Orders with no table" });
  await expect(asks).toContainText("Which table?");
  await asks.getByRole("button", { name: "Tap its table" }).click();
  await table(page, "Table 7").click();
  await expect(table(page, "Table 7")).toHaveAttribute("data-state", "print");
  await expect(asks).toHaveCount(0);
  await panel(page).getByRole("button", { name: "Move to another table" }).click();
  await table(page, "Table 2").click();
  await expect(table(page, "Table 2")).toHaveAttribute("data-state", "print");
  await expect(table(page, "Table 7")).toHaveAttribute("data-state", "free");
});

test("with motion turned off, the room is drawn and works the same", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page);
  await open(page);
  // The room is really drawn: not one flat color
  expect(await page.locator("[data-room] canvas").evaluate((c: HTMLCanvasElement) => { const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data, seen = new Set<number>(); for (let i = 0; i < d.length; i += 4001 * 4) seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]); return seen.size; })).toBeGreaterThan(25);
  await table(page, "Table 6").click();
  await panel(page).getByRole("button", { name: "Seat 2" }).click();
  await expect(table(page, "Table 6")).toHaveAttribute("data-state", "seated");
});

test("if the pictures don't load, the tables still work", async ({ page }) => {
  await page.route(/\/(room|tall)\.[\w-]+\.webp/, (r) => r.abort());
  await start(page);
  await page.getByRole("button", { name: /^Dining room/ }).click();
  await expect(page.locator("[data-room=no]")).toBeVisible();
  await table(page, "Table 6").click();
  await expect(panel(page).getByRole("button", { name: "Seat 2" })).toBeVisible();
});

test("owners turn it on in Settings, say which one is the Flex, and choose what prints", async ({ page }) => {
  await start(page, { on: false, pin: "975310" });
  await checks({ checks: [{ id: "A", title: "4", lines: ["Chicken Marsala"], device: "FLEX-1" }, { id: "B", title: "5", lines: ["Bolognese Lasagna"], device: "POS-1" }] });
  await openTab(page, "Orders");
  await expect(page.getByRole("button", { name: /^Dining room/ })).toHaveCount(0);
  await openTab(page, "Settings", "Dining room");
  await page.getByRole("switch", { name: /Show the dining room/ }).click();
  await sure(page, "Turn on the dining room?");
  await expect(page.getByRole("switch", { name: /Show the dining room/ })).toBeChecked();
  const flex = page.getByRole("listitem").filter({ hasText: "Chicken Marsala" });
  await flex.getByRole("button", { name: "That's the Flex" }).click();
  await expect(page.getByText(/Your Flex is set/)).toBeVisible();
  await page.getByRole("radio", { name: "30 min" }).click();
  await expect(page.getByRole("radio", { name: "30 min" })).toBeChecked();
  await openTab(page, "Orders");
  await open(page);
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "print");
  await expect(table(page, "Table 5")).not.toHaveAttribute("data-state", "print"); // the register printed its own
});

test("owners arrange the tables: by dragging, with the arrows, a new number and more seats", async ({ page }) => {
  await start(page, { pin: "975310" });
  await openTab(page, "Settings", "Dining room");
  await page.getByRole("button", { name: "Arrange the tables" }).click();
  const box = page.getByRole("dialog", { name: "Arrange the tables" });
  await expect(page.locator("[data-room=on]")).toBeVisible();
  await expect(box.getByRole("button", { name: "Save" })).toBeDisabled();
  const eight = box.getByRole("button", { name: /^Table 8,/ }), was = (await eight.boundingBox())!;
  await page.mouse.move(was.x + was.width / 2, was.y + was.height / 2);
  await page.mouse.down();
  await page.mouse.move(was.x + was.width / 2 + was.width * 0.6, was.y + was.height / 2, { steps: 5 });
  await page.mouse.up();
  const now = (await eight.boundingBox())!;
  expect(now.x - was.x).toBeGreaterThan(was.width * 0.4);
  await box.getByRole("button", { name: "Move table 8 left" }).click();
  await expect.poll(async () => (await eight.boundingBox())!.x).toBeLessThan(now.x);
  await box.getByLabel("Table number").fill("4");
  await expect(box.getByRole("alert")).toContainText("Another table has that number");
  await expect(box.getByRole("button", { name: "Save" })).toBeDisabled();
  await box.getByLabel("Table number").fill("12");
  await box.getByRole("button", { name: "One seat more" }).click();
  await box.getByRole("button", { name: "Save" }).click();
  await expect(box).toHaveCount(0);
  await openTab(page, "Orders");
  await page.getByRole("button", { name: /^Dining room/ }).click();
  await expect(table(page, "Table 12")).toBeVisible();
  await expect(table(page, "Table 8")).toHaveCount(0);
});

for (const [name, width, height, text] of [["a computer", 1440, 900, "normal"], ["an iPad on its side", 1180, 820, "normal"], ["an iPad upright", 820, 1180, "largest"], ["a small tablet", 1024, 768, "largest"], ["a phone", 390, 844, "normal"], ["a small phone, largest text", 360, 640, "largest"]] as const) {
  test(`the dining room on ${name}: fits, reads, and passes the accessibility checks`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "sets its own size");
    await page.setViewportSize({ width, height });
    await page.addInitScript((t) => localStorage.setItem("perfetto-kitchen-text", t), text);
    await start(page, { sample: true });
    const check = async (where: string) => {
      const out = await page.evaluate(() => {
        const wide = document.documentElement.scrollWidth - innerWidth;
        const cut = [...document.querySelectorAll<HTMLElement>("[role=dialog] button, [role=dialog] h2, [role=dialog] h3")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < -1 || r.right > innerWidth + 1); }).map((e) => e.textContent);
        const small = [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.width < 40 || r.height < 40); }).map((e) => e.textContent);
        return { wide, cut, small };
      });
      expect(out, where).toEqual({ wide: 0, cut: [], small: [] });
      const { violations } = await new AxeBuilder({ page: page as never }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).disableRules(["region"]).analyze();
      expect(violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")})`)).toEqual([]);
    };
    await open(page);
    await page.waitForTimeout(900);
    await check("the map");
    await table(page, "Table 4").click();
    await page.waitForTimeout(700);
    await check("a table");
    await page.keyboard.press("Escape");
    if (width < 700) { await kitchen(page); await page.waitForTimeout(1700); await check("the kitchen"); }
  });
}
