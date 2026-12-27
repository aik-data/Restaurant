/*
 * The dining room: the map of the real tables, printing what's saved on the Flex (a fake Clover, server.mjs),
 * what needs doing beside it, pushing the middle tables together, and the owners' settings for it.
 */
import { checks, clover, fine, kitchen, later, open, panel, room, start, table, todo } from "./floor-helpers";
import { expect, openTab, sure, test, WORKER } from "./helpers";

test("a server's table, from saved on the Flex to paid and free again: tap it, print it, they pay, the next guests sit down", async ({ page }) => {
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
  await expect(p).toContainText(/Not for the kitchen\s*1 House Wine Glass/);
  await expect(p.getByRole("checkbox", { name: /House Wine Glass/ })).toHaveCount(0);
  await p.getByRole("button", { name: "Print some of these too" }).click();
  await expect(p.getByRole("checkbox", { name: /House Wine Glass/ })).not.toBeChecked();
  await p.getByRole("checkbox", { name: /Bolognese Lasagna/ }).click();
  await p.getByRole("button", { name: /^Print 1/ }).click();
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "print"); // the lasagna still waits
  await expect(page.getByRole("status")).toContainText("Table 4: sent to the kitchen");
  await expect(p.getByRole("heading", { name: "Table 4" })).toBeFocused();
  const sent = (await clover()).filter((c) => c.method === "POST");
  expect(sent.find((c) => c.body?.title?.startsWith("TABLE 4"))?.body?.title).toMatch(/ALLERGY/);
  expect(sent.find((c) => c.path.endsWith("/bulk_line_items"))?.body?.items?.map((i) => i.name)).toEqual(["Chicken Marsala"]);
  expect(sent.filter((c) => c.path.endsWith("/print_event"))).toHaveLength(1);
  await p.getByRole("button", { name: /^Print 1/ }).click();
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "sent");
  await page.keyboard.press("Escape");
  await expect(p).toHaveCount(0);

  // Nobody marks anything ready or served: there's nothing to do for it until they've paid
  await kitchen(page);
  await expect(todo(page)).toContainText("Nothing right now");
  await expect(room(page).getByRole("button", { name: /ready|served/i })).toHaveCount(0);
  await kitchen(page, false);
  await checks({ paid: ["A"] });
  await later(page, 2);
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "paid");
  await expect(table(page, "Table 4")).toHaveAccessibleName(/^Table 4: Paid/);
  await table(page, "Table 4").click();
  await expect(p.getByRole("button", { name: "Table is free" })).toBeVisible();
  await p.getByRole("button", { name: "Seat 3", exact: true }).click();
  await expect(table(page, "Table 4")).toHaveAccessibleName(/seated, 3 guests/i);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Close the dining room" }).click();
  await expect(room(page)).toHaveCount(0);
});

test("a paid table is free again by itself, and an order nobody finished with has no timer on it", async ({ page }) => {
  await start(page);
  await checks({ checks: [{ id: "A", title: "Table 9", lines: ["Chicken Marsala"] }] });
  await later(page, 1);
  await open(page);
  await table(page, "Table 9").click();
  await panel(page).getByRole("button", { name: /^Print 1/ }).click();
  await later(page, 50);
  await expect(table(page, "Table 9")).toHaveAttribute("data-state", "sent");
  await expect(table(page, "Table 9")).toHaveAccessibleName("Table 9: Ordered");
  await checks({ paid: ["A"] });
  await later(page, 51);
  await expect(table(page, "Table 9")).toHaveAttribute("data-state", "paid");
  await later(page, 62);
  await expect(table(page, "Table 9")).toHaveAttribute("data-state", "free");
});

test("drinks in but no entrées: the table says so, and one tap takes them; or they're not having any", async ({ page }) => {
  await start(page, { menu: true });
  await checks({ checks: [{ id: "A", title: "4", lines: ["Fresh Iced Tea", "House Wine Glass"] }, { id: "B", title: "2", lines: ["Goat Cheese Bruschetta"] }, { id: "C", title: "9", lines: ["Tiramisu"] }] });
  await later(page, 1);
  await open(page);
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "next");
  await expect(table(page, "Table 4")).toHaveAccessibleName(/^Table 4: Entrées next/);
  await expect(table(page, "Table 2")).toHaveAttribute("data-state", "print"); // the appetizer goes to the kitchen first
  // The list beside the map, or on a phone a tap away, does each thing with one button
  await kitchen(page);
  const job = (words: RegExp) => todo(page).getByRole("listitem").filter({ hasText: words });
  await expect(todo(page).getByRole("listitem").first()).toContainText("New order");
  // Its entrées are next as well, before and after the appetizer prints
  await expect(job(/Table 2/)).toHaveText([/New order/, /Entrées next · appetizers in at/]);
  await job(/Table 2/).getByRole("button", { name: /^Print 1/ }).click();
  await expect(job(/Table 2/)).toHaveText([/Entrées next · appetizers in at/]);
  await expect(job(/Table 4/)).toContainText("Entrées next · drinks in at");
  await expect(job(/Table 4/)).toContainText("1 Fresh Iced Tea, 1 House Wine Glass");
  await job(/Table 4/).getByRole("button", { name: /^Take the entrées/ }).click();
  const pad = page.getByRole("dialog", { name: "Order for Table 4" });
  await expect(pad.getByRole("tab", { name: "Entrées", exact: true })).toHaveAttribute("aria-selected", "true");
  await pad.getByRole("button", { name: "Close" }).click();
  await panel(page).getByRole("button", { name: "No entrées" }).click();
  await expect(panel(page).getByRole("button", { name: "Add to the order" })).toBeVisible();
  await page.keyboard.press("Escape");
  await kitchen(page, false);
  await expect(table(page, "Table 4")).toHaveAttribute("data-state", "sent");
  await expect(table(page, "Table 2")).toHaveAttribute("data-state", "next");
});

test("what a server gets asked is beside the map: the soup, what's sold out, and who's coming in", async ({ page }) => {
  await start(page, { menu: true });
  const call = async (path: string, body: unknown, token = "") => (await fetch(WORKER + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json();
  const { token } = await call("/kitchen/login", { pin: "246810", name: "Leo" });
  await call("/kitchen/action", { action: "soldOut.tonight", id: "chicken-marsala", value: true }, token);
  await page.reload();
  await open(page);
  await kitchen(page);
  const tonight = room(page).getByRole("region", { name: "Tonight" });
  await expect(tonight).toContainText(/Soup\s*Minestrone/);
  await expect(tonight).toContainText(/Sold out\s*Chicken Marsala/);
  await expect(tonight).toContainText("No more reservations tonight");
});

test("how long guests have been seated shows until their order is in", async ({ page }) => {
  await start(page, { menu: true });
  await open(page);
  await table(page, "Table 4").click();
  await panel(page).getByRole("button", { name: "Seat 3", exact: true }).click();
  await expect(panel(page)).toContainText(/3 guests · since 7:00 · just now/);
  await later(page, 12);
  await expect(panel(page)).toContainText(/since 7:00 · 12 min/);
  await page.keyboard.press("Escape");
  await kitchen(page);
  await expect(todo(page).getByRole("listitem")).toContainText(/Table 4\s*3 guests, seated at 7:00 · 12 min/);
  await checks({ checks: [{ id: "A", title: "4", lines: ["Fresh Iced Tea"] }] });
  await later(page, 13);
  await expect(todo(page).getByRole("listitem")).toContainText("Entrées next · drinks in at 7:12");
  await kitchen(page, false);
  await table(page, "Table 4").click();
  await expect(panel(page)).toContainText("3 guests · since 7:00");
  await expect(panel(page)).not.toContainText(/\d min/);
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

test("the room is a still picture: nothing in it moves, and it's drawn again when a table changes", async ({ page }) => {
  await start(page);
  await open(page);
  const picture = () => page.locator("[data-room] canvas").evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const moving = () => room(page).evaluate((el) => el.getAnimations({ subtree: true }).length);
  // The room is really drawn: not one flat color
  expect(await page.locator("[data-room] canvas").evaluate((c: HTMLCanvasElement) => { const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data, seen = new Set<number>(); for (let i = 0; i < d.length; i += 4001 * 4) seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]); return seen.size; })).toBeGreaterThan(25);
  const empty = await picture();
  await table(page, "Table 6").click();
  await panel(page).getByRole("button", { name: "Seat 2" }).click();
  await expect(table(page, "Table 6")).toHaveAttribute("data-state", "seated");
  const seated = await picture();
  expect(seated).not.toBe(empty);
  expect(await moving()).toBe(0);
  await page.waitForTimeout(700);
  expect(await picture()).toBe(seated);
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
  await page.getByRole("radio", { name: "15 min" }).click();
  await expect(page.getByRole("radio", { name: "15 min" })).toBeChecked();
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
    await open(page);
    await page.waitForTimeout(900);
    await fine(page, "the map");
    await table(page, "Table 4").click();
    await page.waitForTimeout(700);
    await fine(page, "a table");
    await panel(page).getByRole("button", { name: "Allergy or note" }).click();
    await expect(panel(page).getByLabel(/^Allergy/)).toBeFocused();
    await fine(page, "its allergy and note");
    await page.keyboard.press("Escape");
    for (const [name, what] of [["Table 10", "a table with only drinks"], ["Tables 8 + 9", "a big table's order"]]) {
      await table(page, name).click();
      await page.waitForTimeout(700);
      await fine(page, what);
      await page.keyboard.press("Escape");
    }
    await table(page, "Table 6").click();
    await expect(panel(page).getByRole("button", { name: "Table is free" })).toBeVisible();
    await page.waitForTimeout(700);
    await fine(page, "a paid table");
    // On a tablet or computer what's open is the larger part, and the map beside (or above) it the smaller
    if (width >= 700) {
      const map = (await page.locator("[data-room=on]").boundingBox())!, open = (await panel(page).boundingBox())!;
      expect(open.width).toBeGreaterThan(map.width * 1.3);
      expect(width > height ? open.x >= map.x + map.width : open.y >= map.y + map.height, "side by side, not over the map").toBe(true);
    }
    await page.keyboard.press("Escape");
    if (width < 700) { await kitchen(page); await page.waitForTimeout(1700); await fine(page, "what needs doing"); }
  });
}
