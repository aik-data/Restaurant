import { test as base, expect, type Page } from "@playwright/test";

/** The preview password's fingerprint (public/js/gate.js) */
export const GATE_HASH = "0e19043089483fb7c44938112a6d9dc8ce9cb8264bb3d794fe2eb225c573a61a";
export const PREVIEW = "http://localhost:8789/"; // build with no email backend: forms in preview mode
export const WORKER = "http://localhost:8787";

/**
 * Every test starts past the password screen, with the intro and prototype notice already seen,
 * and without the home page's email pop-up (its own tests turn it on: test.use({ listPopup: true }))
 */
export const test = base.extend<{ listPopup: boolean }>({
  listPopup: [false, { option: true }],
  page: async ({ page, listPopup }, use) => {
    await page.addInitScript(({ hash, popup }) => {
      if (location.hostname !== "localhost") return; // not inside the Google map frame
      localStorage.setItem("perfetto-preview-ok", hash);
      localStorage.setItem("perfetto-proto-dismissed", "1");
      sessionStorage.setItem("pf-intro", "1");
      if (!popup) localStorage.setItem("pf-list-pop", "joined");
    }, { hash: GATE_HASH, popup: listPopup });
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
