import { test as base, expect, type Page } from "@playwright/test";

export const PREVIEW = "http://localhost:8789/"; // build with no email backend: forms in preview mode
export const WORKER = "http://localhost:8787";
export const PRICES = "http://localhost:8790/"; // build with catering prices on: the full price catering menu and order
/** Catering prices on or off in the test Worker (resetEmails puts menu-data.js's setting back) */
export async function cateringPrices(on: boolean) {
  await fetch(WORKER + "/__catering", { method: "POST", body: JSON.stringify({ prices: on }) });
}

/**
 * Every test starts with the intro already seen,
 * and without the home page's email pop-up (its own tests turn it on: test.use({ listPopup: true }))
 */
export const test = base.extend<{ listPopup: boolean }>({
  listPopup: [false, { option: true }],
  page: async ({ page, listPopup }, use) => {
    await page.addInitScript(({ popup }) => {
      if (location.hostname !== "localhost") return; // not inside the Google map frame
      sessionStorage.setItem("pf-intro", "1");
      if (!popup) localStorage.setItem("pf-list-pop", "joined");
    }, { popup: listPopup });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      // only this site's own pages count (not the embedded Google map)
      if (m.type() === "error" && m.location().url.startsWith("http://localhost") && !/Failed to load resource/.test(m.text())) errors.push(m.text());
    });
    await use(page);
    expect(errors, "no errors in the browser console").toEqual([]);
  },
});
export { expect };

/** YYYY-MM-DD, n days from today */
export function inDays(n: number) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Emails the test Worker would have sent */
export async function sentEmails(): Promise<{ to: string[]; subject: string; html: string; text: string; reply_to: string | string[] }[]> {
  return (await fetch(WORKER + "/__sent")).json();
}
export async function resetEmails() {
  await fetch(WORKER + "/__reset", { method: "POST" });
}

/** Scroll the whole page so every island loads and every reveal plays */
export async function scrollThrough(page: Page) {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < height; y += 500) {
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(1200);
}

export const status = (page: Page) => page.locator("form [role=status]").last();

/** Tuesday, December 1, 2026, 3 PM in Tehachapi: before dinner, so every pickup time tonight is open */
export const TUESDAY_3PM = "2026-12-01T23:00:00Z";

/** Fix "now" for both the page and the test Worker, so pickup times are the same every run */
export async function setNow(page: Page, iso = TUESDAY_3PM) {
  await page.clock.setFixedTime(new Date(iso));
  await fetch(WORKER + "/__now", { method: "POST", body: JSON.stringify({ now: iso }) });
}

/** A pickup order sent straight to the test Worker, as the pickup page would */
export async function placePickupOrder(extra: Record<string, unknown> = {}) {
  const r = await fetch(WORKER + "/pickup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:8788" },
    body: JSON.stringify({
      items: [{ id: "bolognese-lasagna", qty: 2, side: "Soup" }, { id: "caesar-salad", qty: 1 }],
      pickupTime: "17:15", name: "Maria Lopez", phone: "(661) 555-0100", email: "maria@example.com",
      notes: "No croutons", tip: { kind: "percent", value: 18 }, website: "", ...extra,
    }),
  });
  return r.json();
}

/**
 * Opens a tab of the kitchen app as a person would, and a section of it. On a phone the owners' tabs
 * that aren't along the bottom are under More.
 */
export async function openTab(page: Page, name: string, section?: string) {
  const nav = page.getByRole("navigation", { name: "Kitchen app" });
  await expect(nav).toBeVisible();
  const label = new RegExp(`(^| )${name}`);
  const there = nav.getByRole("button", { name: label });
  const more = nav.getByRole("button", { name: /^More/ });
  await expect(there.or(more).first()).toBeVisible(); // the tabs change when the owner view opens or locks
  if (await there.count()) await there.click();
  else {
    await more.click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: label }).first().click();
  }
  if (!section) return;
  if (name === "Settings") {
    const all = page.getByRole("button", { name: "All settings" });
    if (await all.count()) await all.click();
    await page.getByRole("list", { name: "Settings" }).getByRole("button", { name: new RegExp("^" + section) }).click();
  } else await openSection(page, section);
}
/** A section of the tab that's open: "Specials" on Menu (the sections come first on the page) */
export const openSection = (page: Page, section: string) => page.getByRole("main").getByRole("radio", { name: new RegExp("^" + section) }).first().click();

/** Answers yes to the app's "are you sure?" pop-up, after checking its title */
export async function sure(page: Page, title: string | RegExp) {
  const box = page.getByRole("alertdialog");
  await expect(box.getByRole("heading")).toHaveText(title);
  await box.getByRole("button").last().click();
  await expect(box).toHaveCount(0);
}
/** Orders: opens one of its tiles ("Soup of the day", "Sold out tonight", "Ready time") */
export async function openTile(page: Page, title: string) {
  await page.getByRole("button", { name: "Change: " + title }).click();
  return page.getByRole("dialog");
}
