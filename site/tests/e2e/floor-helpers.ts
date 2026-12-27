/* Shared by the dining room's tests (floor.spec.ts) and the order pad's (pad.spec.ts) */
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, resetEmails, setNow, WORKER } from "./helpers";

export const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 700;
export const room = (page: Page) => page.getByRole("dialog", { name: "Dining room" });
export const table = (page: Page, name: string) => room(page).getByRole("button", { name: new RegExp(`^${name.replace("+", "\\+")}:`) });
export const panel = (page: Page) => page.getByRole("region", { name: "The table you tapped" });
export const checks = (body: Record<string, unknown>) => fetch(WORKER + "/__clover/checks", { method: "POST", body: JSON.stringify(body) });
export const clover = async () => (await (await fetch(WORKER + "/__clover")).json()).calls as { method: string; path: string; body: { title?: string; items?: { name: string }[] } | null }[];
/** Minutes on: the page's clock and the Worker's, so Clover is read again */
export const later = (page: Page, min: number) => setNow(page, new Date(Date.parse("2026-12-02T03:00:00Z") + min * 60e3).toISOString());

export async function start(page: Page, { on = true, pin = "246810", sample = false, menu = false } = {}) {
  await resetEmails();
  await setNow(page, "2026-12-02T03:00:00Z");
  if (sample) await fetch(WORKER + "/__sample", { method: "POST", body: JSON.stringify({ on: true }) });
  const call = async (path: string, body: unknown, token = "") => (await fetch(WORKER + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788", ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })).json();
  const { token } = await call("/kitchen/login", { pin: "975310", name: "Mom" });
  if (on && !sample) await call("/kitchen/tables", { action: "settings", on: true }, token);
  if (menu) {
    await fetch(WORKER + "/__clover/menu", { method: "POST", body: JSON.stringify({ add: { "Fresh Iced Tea": 400, "House Wine Glass": 800 } }) });
    await call("/kitchen/menu", { action: "sync" }, token);
    await call("/kitchen/action", { action: "soup", name: "Minestrone" }, token);
  }
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill("Ana");
  await page.getByLabel("PIN", { exact: true }).fill(pin);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("navigation", { name: "Kitchen app" })).toBeVisible();
}
export async function open(page: Page) {
  await page.getByRole("button", { name: /^Dining room/ }).click();
  await expect(table(page, "Table 4")).toBeVisible();
  await expect(page.locator("[data-room=on]")).toBeVisible();
}
/** What needs doing: beside or under the map, or on a phone a tap away */
export const todo = (page: Page) => room(page).getByRole("region", { name: "What needs doing" });
export const kitchen = async (page: Page, show = true) => { if (!wide(page)) await room(page).getByRole("radio", { name: show ? /^To do/ : /^Tables/ }).click(); };

/** What's open fits the screen, is big enough to tap, and passes the accessibility checks. data-slides: a row that's meant to run off the side */
export async function fine(page: Page, where: string) {
  const out = await page.evaluate(() => {
    const wide = document.documentElement.scrollWidth - innerWidth;
    const cut = [...document.querySelectorAll<HTMLElement>("[role=dialog] button, [role=dialog] h2, [role=dialog] h3")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && !e.closest("[data-slides]") && (r.left < -1 || r.right > innerWidth + 1); }).map((e) => e.textContent);
    const small = [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.width < 40 || r.height < 40); }).map((e) => e.textContent);
    return { wide, cut, small };
  });
  expect(out, where).toEqual({ wide: 0, cut: [], small: [] });
  const { violations } = await new AxeBuilder({ page: page as never }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).disableRules(["region"]).analyze();
  expect(violations.map((v) => `${where}: ${v.id} (${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")})`)).toEqual([]);
}
