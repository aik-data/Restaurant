/*
 * Menu > Print: menus, cards and signs on 8½ × 11, 8½ × 14 and 11 × 17 paper, filled in from the menu,
 * the specials and the hours; the PDF an iPad prints; setups kept under a name.
 */
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { WORKER, expect, openTab, resetEmails, setNow, sure, test } from "./helpers";

const paper = (page: Page) => page.locator(".pf-pages[data-ready]");
const pick = (page: Page, group: string, name: string | RegExp) => page.getByRole("radiogroup", { name: group, exact: true }).getByRole("radio", { name }).click();
const open = (page: Page, title: string) => page.locator("summary").filter({ hasText: title }).click();
/** Page sizes in a PDF, in inches */
const sizes = (pdf: Buffer) => [...pdf.toString("latin1").matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(m[1]) / 72, Number(m[2]) / 72]);

/** Nothing on the pages is cut off, or closer to the paper's edge than a printer can reach */
async function allOfItFits(page: Page) {
  await expect(paper(page)).toBeVisible();
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    for (const pg of document.querySelectorAll<HTMLElement>(".pf-pages .pf-page")) {
      const P = pg.getBoundingClientRect(), k = P.width / pg.offsetWidth, words = document.createTreeWalker(pg, NodeFilter.SHOW_TEXT), range = document.createRange();
      for (const el of pg.querySelectorAll<HTMLElement>(".pf-col, .pf-fit")) if (el.scrollHeight > el.clientHeight + 1) out.push("cut off: " + el.innerText.slice(-40));
      while (words.nextNode()) {
        if (!words.currentNode.textContent!.trim()) continue;
        range.selectNodeContents(words.currentNode);
        for (const r of range.getClientRects()) if (Math.min(r.left - P.left, P.right - r.right, r.top - P.top, P.bottom - r.bottom) < 0.24 * 96 * k) out.push("at the edge: " + words.currentNode.textContent);
      }
    }
    return out;
  });
  expect(bad).toEqual([]);
}

async function signIn(page: Page) {
  await resetEmails();
  await setNow(page);
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("PIN", { exact: true }).fill("975310");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("navigation", { name: "Kitchen app" })).toBeVisible();
}
async function owner(page: Page, ...actions: Record<string, unknown>[]) {
  const headers = { "Content-Type": "application/json", Origin: "http://localhost:8788" };
  const { token } = await (await fetch(WORKER + "/kitchen/login", { method: "POST", headers, body: JSON.stringify({ pin: "975310", name: "Dad" }) })).json();
  // Specials charge a Clover item: read the (fake) Clover menu first
  if (actions.some((a) => a.action === "special")) await fetch(WORKER + "/kitchen/menu", { method: "POST", headers: { ...headers, Authorization: `Bearer ${token}` }, body: JSON.stringify({ action: "sync" }) });
  for (const a of actions) expect((await fetch(WORKER + "/kitchen/action", { method: "POST", headers: { ...headers, Authorization: `Bearer ${token}` }, body: JSON.stringify(a) })).status, JSON.stringify(a)).toBe(200);
}

test("menus print on every size of paper, one side, both, or folded, with nothing cut off", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);
  await openTab(page, "Menu", "Print");
  await allOfItFits(page);
  for (const [name, w, h] of [["8½ × 11", 8.5, 11], ["8½ × 14", 8.5, 14], ["11 × 17", 11, 17]] as const) {
    await pick(page, "Paper size", name);
    await expect.poll(() => page.locator(".pf-pages[data-ready] .pf-page").evaluateAll((els) => els.map((el) => [(el as HTMLElement).offsetWidth / 96, (el as HTMLElement).offsetHeight / 96]))).toEqual([[w, h], [w, h]]);
    await allOfItFits(page);
  }
  // Folded in half: on its side, the cover on the right of the outside
  await pick(page, "Pages", "Folded in half");
  const outside = page.getByLabel("Outside (the cover is on the right)");
  await expect(outside.locator(".pf-cover")).toContainText("209 S Green St");
  await allOfItFits(page);
  await expect(page.getByText("flip on the short edge")).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save as PDF" }).click()]);
  expect(file.suggestedFilename()).toBe("Perfetto menu, 11x17.pdf");
  const pdf = readFileSync(await file.path());
  expect(sizes(pdf)).toEqual([[17, 11], [17, 11]]);
  expect(pdf.toString("latin1")).toContain("/DuplexFlipShortEdge");

  // Leaving things off: a section, a dish, the descriptions and the prices
  await pick(page, "Pages", "One side");
  await open(page, "What's on it");
  await page.getByRole("checkbox", { name: "Wine and Drinks" }).or(page.getByRole("checkbox", { name: "Drinks" })).or(page.getByRole("checkbox", { name: "Wine & Drinks" })).first().uncheck();
  await expect(paper(page)).not.toContainText("Pinot Grigio");
  await expect(paper(page)).toContainText("Bolognese Lasagna");
  await page.locator("summary").filter({ hasText: "dishes, Pasta" }).click();
  await page.getByRole("checkbox", { name: "Bolognese Lasagna" }).uncheck();
  await expect(paper(page)).not.toContainText("Bolognese Lasagna");
  await expect(paper(page)).toContainText("Lightly breaded chicken");
  await page.getByRole("switch", { name: /^Descriptions/ }).click();
  await expect(paper(page)).not.toContainText("Lightly breaded chicken");
  // Each look, and a title of their own
  await open(page, "How it looks");
  for (const look of ["Modern", "Trattoria"]) { await pick(page, "Style", new RegExp(look)); await expect(page.locator(`.pf-pages[data-ready] .pf-${look.toLowerCase()}`)).toHaveCount(1); await allOfItFits(page); }
  await open(page, "Its words");
  await page.getByLabel("Title", { exact: true }).fill("New Year's Eve 🎉");
  await expect(paper(page)).toContainText("NEW YEAR'S EVE"); // what the fonts can't print is left out
  await expect(paper(page)).not.toContainText("🎉");
  await allOfItFits(page);
  // Kept on this device, and it starts over only when asked to
  await page.reload();
  await expect(paper(page)).toContainText("NEW YEAR'S EVE");
  await page.getByRole("button", { name: "Start over with the usual look" }).click();
  await sure(page, "Start this one over?");
  await expect(paper(page)).not.toContainText("NEW YEAR'S EVE");
  await expect(paper(page)).toContainText("Bolognese Lasagna");
});

test("specials cards: four that fill the sheet, whatever is on them, for tonight or a night that's planned", async ({ page }) => {
  await signIn(page);
  await owner(page,
    { action: "special", name: "Eggplant Pomodoro Pasta", desc: "Hand-battered eggplant over our homemade pasta with fresh pomodoro sauce and basil.", price: 25, ref: "item:I-SPECIAL", sides: false, addOns: [] },
    { action: "special", name: "Vodka Sausage", desc: "Italian sausage and penne in a creamy vodka sauce, topped with Parmesan.", price: 28, ref: "item:I-SPECIAL", sides: false, addOns: [] },
    { action: "soup", name: "Minestrone" });
  await page.goto("kitchen#menu/specials");
  await page.reload();
  await page.getByRole("button", { name: "Print cards for the tables" }).click();
  const cards = page.locator(".pf-pages[data-ready] .pf-card");
  await expect(cards).toHaveCount(4);
  for (const words of ["Eggplant Pomodoro Pasta", "$25", "Vodka Sausage", "$28", "Tuesday, December 1", "Minestrone"]) await expect(cards.first()).toContainText(words);
  await allOfItFits(page);
  // Every size of card on every paper
  for (const size of ["Big cards", "Stand on the table", "A whole page", "Small cards"]) for (const p of ["11 × 17", "8½ × 11"]) {
    await pick(page, "Size", new RegExp(size));
    await pick(page, "Paper size", p);
    await expect(page.getByRole("radiogroup", { name: "Paper size" }).getByRole("radio", { name: p })).toBeChecked();
    await expect(page.getByRole("button", { name: "Save as PDF" })).toBeEnabled();
    await allOfItFits(page);
  }
  // One special on each card
  await page.getByRole("switch", { name: /One special on each/ }).click();
  await expect(cards.first()).not.toContainText("Vodka Sausage");
  await expect(cards.nth(1)).toContainText("Vodka Sausage");
  await allOfItFits(page);
});

test("a sign from today's hours, a code to scan, and what a computer's printer gets", async ({ page }) => {
  await signIn(page);
  await owner(page, { action: "closure.add", start: "2026-12-24", end: "2026-12-26", type: "closed" });
  await page.goto("kitchen#menu/print");
  await page.reload();
  await pick(page, "What to print", /A sign/);
  await expect(page.getByText("Type your sign's words, or start from one of the ideas.")).toBeVisible();
  await page.getByRole("button", { name: "Closed December 24" }).click();
  // Sunday and Monday they're closed anyway
  await expect(paper(page)).toContainText(/We're Closed.*Thursday, December 24\s+through Saturday, December 26\s+See you Tuesday, December 29 at 4:30 PM\./s);
  await open(page, "What's on it");
  await page.getByLabel("A code to scan with a phone").selectOption("pickup");
  await expect(paper(page)).toContainText("Scan to order pickup");
  await allOfItFits(page);
  await page.evaluate(() => { window.print = () => { document.documentElement.dataset.printed = document.querySelector("#print-pages style")!.textContent!; }; });
  await page.getByRole("region", { name: "Preview" }).getByRole("button", { name: "Print", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-printed", "@page { size: 8.5in 11in; margin: 0; }");
  // Only the sign, on one page of its exact size
  expect(sizes(await page.pdf({ preferCSSPageSize: true }))).toEqual([[8.5, 11]]);
});

test("a setup kept under a name is there for every device", async ({ page }) => {
  await signIn(page);
  await openTab(page, "Menu", "Print");
  await pick(page, "What to print", /Table cards/);
  await pick(page, "Size", /Stand on the table/);
  await page.getByRole("button", { name: "Save this setup for next time" }).click();
  await page.getByLabel("Name it").fill("Dessert tents");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const saved = page.getByRole("list", { name: "Your saved ones" });
  await expect(saved).toContainText("Dessert tents");
  await page.evaluate(() => localStorage.removeItem("pf-print")); // as another device
  await page.reload();
  await expect(page.getByRole("radio", { name: /Full menu/ })).toBeChecked();
  await saved.getByRole("button", { name: /^Dessert tents/ }).click();
  await expect(page.getByRole("radio", { name: /Stand on the table/ })).toBeChecked();
  await expect(page.locator(".pf-pages[data-ready] .pf-card[data-turn]")).toHaveCount(2);
  await saved.getByRole("button", { name: "Remove Dessert tents" }).click();
  await sure(page, "Remove “Dessert tents”?");
  await expect(saved).toHaveCount(0);
});

test.describe("on an iPad", () => {
  test.use({ hasTouch: true, viewport: { width: 820, height: 1180 }, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15" });
  test("Print hands over a PDF of the exact size, which Safari can't resize", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "maxTouchPoints", { get: () => 5 });
      navigator.canShare = () => true;
      navigator.share = async (x) => { const f = x!.files![0]; Object.assign(window, { shared: { name: f.name, type: f.type, tap: navigator.userActivation.isActive, text: new TextDecoder("latin1").decode(await f.arrayBuffer()) } }); };
    });
    await signIn(page);
    await owner(page, { action: "special", name: "Osso Buco", desc: "Braised veal shank.", price: 32, ref: "item:I-SPECIAL", sides: false, addOns: [] });
    await page.reload();
    await openTab(page, "Menu", "Specials");
    await page.getByRole("button", { name: "Print cards for the tables" }).click();
    await expect(page.locator(".pf-pages[data-ready] .pf-card")).toHaveCount(4);
    await expect(page.getByText("in the list that opens")).toBeVisible();
    await page.getByRole("region", { name: "Preview" }).getByRole("button", { name: "Print", exact: true }).click();
    await page.waitForFunction(() => "shared" in window);
    const got = await page.evaluate(() => (window as unknown as { shared: { name: string; type: string; tap: boolean; text: string } }).shared);
    expect(got).toMatchObject({ name: "Perfetto specials Tuesday, December 1, 8.5x11.pdf", type: "application/pdf", tap: true });
    expect(sizes(Buffer.from(got.text, "latin1"))).toEqual([[8.5, 11]]);
    expect(got.text).toContain("/PrintScaling /None");
  });
});

test("words are spaced the same where the browser only says where they are to the nearest pixel (Safari)", async ({ page }) => {
  await signIn(page);
  await page.goto("kitchen#menu/print");
  await pick(page, "What to print", /^Table cards/);
  await expect(paper(page)).toBeVisible();
  const words = async () => {
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save as PDF" }).click()]);
    // Each word: where it starts, and how its letters are spaced
    return [...readFileSync(await file.path()).toString("latin1").matchAll(/1 0 0 -1 ([\d.-]+) [\d.-]+ Tm \[(.*?)\] TJ/g)].map((m) => ({ x: Number(m[1]), gaps: [...m[2].matchAll(/>\s*(-?\d+)/g)].map((g) => Number(g[1])) }));
  };
  const exact = await words();
  await page.evaluate(() => {
    const real = Range.prototype.getClientRects, round = (r: DOMRect) => new DOMRect(Math.round(r.x), r.y, Math.round(r.right) - Math.round(r.x), r.height);
    Range.prototype.getClientRects = function () { return [...real.call(this)].map(round) as unknown as DOMRectList; };
    const whole = Range.prototype.getBoundingClientRect;
    Range.prototype.getBoundingClientRect = function () { return round(whole.call(this)); };
  });
  const rough = await words();
  expect(rough.length).toBe(exact.length);
  expect(exact.length).toBeGreaterThan(20);
  exact.forEach((w, i) => {
    expect(Math.abs(rough[i].x - w.x)).toBeLessThan(4); // the preview is smaller than the paper, so a pixel there is a few here
    w.gaps.forEach((g, j) => expect(Math.abs((rough[i].gaps[j] ?? 0) - g)).toBeLessThan(60)); // thousandths of the letters' size
  });
});
