/*
 * Getting around the kitchen app with a finger: every screen scrolls to its end, the page behind a pop-up
 * holds still and scrolls again after, and the phone's Back arrow goes back a screen.
 */
import type { Page } from "@playwright/test";
import { WORKER, expect, openSection, openTab, setNow, test } from "./helpers";

const SCREENS = {
  owner: ["home", "tonight", "reservations", "catering", "catering/calendar", "history", "history/year", "history/busy", "history/orders", "gifts", "gifts/all", "gifts/bonus", "promos", "menu", "menu/specials", "menu/pad", "menu/working", "menu/limited", "menu/print", "menu/clover", "hours", "employees", "website", "website/device", "website/notice", "website/reservations", "website/delivery", "website/payments", "website/access", "website/log"],
  staff: ["tonight", "reservations", "catering", "gifts", "timesheet", "website"],
};
async function start(page: Page, role: keyof typeof SCREENS, at: string) {
  await setNow(page);
  const pass = await (await fetch(WORKER + "/kitchen/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788" }, body: JSON.stringify(role === "owner" ? { pin: "975310", name: "Mom" } : { pin: "246810", name: "Ana" }) })).json();
  await page.goto("404.html");
  await page.evaluate((p) => localStorage.setItem("perfetto-kitchen-pass", JSON.stringify(p)), pass);
  await page.goto("kitchen#" + at);
  await expect(page.getByRole("navigation", { name: "Kitchen app" })).toBeVisible();
}
/** A finger drawn up the middle of the screen (the mouse wheel on a computer) */
async function swipe(page: Page, touch: boolean) {
  const { width, height } = page.viewportSize()!;
  if (!touch) { await page.mouse.move(width / 2, height / 2); await page.mouse.wheel(0, height); return; }
  const cdp = await page.context().newCDPSession(page), x = width / 2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: height * 0.7 }] });
  for (let y = height * 0.7 - 20; y > height * 0.25; y -= 40) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}
const top = (page: Page) => page.evaluate(() => Math.round(scrollY));

for (const role of ["owner", "staff"] as const) {
  test(`${role}: every screen scrolls`, async ({ page, hasTouch }) => {
    test.setTimeout(120_000);
    await start(page, role, SCREENS[role][0]);
    for (const at of SCREENS[role]) {
      // By a link, with the app already open
      await page.evaluate((h) => { location.hash = h; }, at);
      await expect(page.locator("main h2, main li button").first(), at).toBeVisible();
      if (at === "menu/print") await expect(page.locator(".pf-pages[data-ready]")).toBeVisible();
      const more = await page.evaluate(() => { scrollTo(0, 0); return document.documentElement.scrollHeight - innerHeight; });
      if (more < 20) continue;
      await swipe(page, !!hasTouch);
      await expect.poll(() => top(page), at).toBeGreaterThan(5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${at}: wider than the screen`).toBeLessThanOrEqual(0);
    }
  });
}

test("the page behind a pop-up holds still, and scrolls again once it's closed", async ({ page, hasTouch }) => {
  await start(page, "owner", "menu/print");
  await expect(page.locator(".pf-pages[data-ready]")).toBeVisible();
  // The page up close, then back
  await page.getByRole("button", { name: "Look closer" }).first().click();
  await expect(page.getByRole("dialog", { name: "The page, up close" })).toBeVisible();
  const at = await top(page);
  await swipe(page, !!hasTouch);
  await page.waitForTimeout(300);
  expect(await top(page)).toBe(at);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.evaluate(() => scrollTo(0, 0));
  await swipe(page, !!hasTouch);
  await expect.poll(() => top(page)).toBeGreaterThan(5);

  await openTab(page, "Reservations");
  await page.getByRole("button", { name: /Add a reservation/ }).first().click();
  await expect(page.getByRole("dialog", { name: "Add a reservation" })).toBeVisible();
  const was = await top(page);
  await swipe(page, !!hasTouch);
  await page.waitForTimeout(300);
  expect(await top(page)).toBe(was);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await swipe(page, !!hasTouch);
  await expect.poll(() => top(page)).toBeGreaterThan(5);
});

test("Back goes to the last screen, and closes what's open over one", async ({ page }) => {
  await start(page, "owner", "home");
  await openTab(page, "Menu", "Specials");
  await openSection(page, "Print");
  await expect(page.locator(".pf-pages[data-ready]")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("main").getByRole("radio", { name: "Specials", exact: true }).first()).toBeChecked();
  // A window open over the screen: only it closes
  await page.getByRole("button", { name: "Find anything" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/#menu\/specials$/);
  await expect(page.getByRole("main").getByRole("radio", { name: "Specials", exact: true }).first()).toBeChecked();
  // The board has its own place in the address: Back takes it down, and doesn't put it up again
  await page.evaluate(() => { location.hash = "menu/board"; });
  await expect(page.getByRole("dialog", { name: "Specials board" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/#menu\/specials$/);
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(/#home$/);
  await expect(page.getByRole("heading", { name: "Home", level: 1 })).toBeVisible();
});

test("the page never shows above the top bar (an iPhone draws the strip under its clock)", async ({ page }) => {
  for (const role of ["owner", "staff"] as const) {
    await start(page, role, role === "owner" ? "home" : "website");
    await expect(page.locator("main h2").first()).toBeVisible();
    // As on an iPhone, whose clock sits over the page: the bar a little down, the page scrolled under it
    await page.locator("header").first().evaluate((el) => { el.style.top = "120px"; document.documentElement.style.scrollBehavior = "auto"; });
    const strip = async (y: number) => { await page.evaluate((to) => scrollTo(0, to), y); return page.screenshot({ clip: { x: (await page.locator("header").first().boundingBox())!.x, y: 0, width: 300, height: 118 }, animations: "disabled" }); };
    const at = await strip(150);
    for (const y of [220, 290, 360]) expect((await strip(y)).equals(at), `${role}: something shows above the bar, scrolled to ${y}`).toBe(true);
  }
});
