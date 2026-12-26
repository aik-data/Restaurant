/*
 * Reservations: off until the owners turn them on in the kitchen app; then guests book on
 * /reserve and can cancel with the link in their email. The kitchen app adds phone bookings,
 * asks before going over the tables limit, and flags one added anyway.
 */
import { WORKER, expect, openSection, openTab, resetEmails, sentEmails, setNow, test, sure } from "./helpers";
import type { Page } from "@playwright/test";

const STAFF = "246810";
const OWNER = "975310";
const reservationsTab = (page: Page) => page.getByRole("navigation", { name: "Kitchen app" }).getByRole("button", { name: /Reservations/ });
const saved = (page: Page, text: string | RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();

async function signIn(page: Page, pin = OWNER) {
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill(pin === OWNER ? "Mom" : "Luis");
  await page.getByLabel("PIN", { exact: true }).fill(pin);
  await page.getByRole("button", { name: "Sign in" }).click();
  if (pin === OWNER) await openTab(page, "Orders");
  await expect(page.getByText("Taking online orders")).toBeVisible();
}

test("reservations start off: the Reserve page says walk-ins are welcome (no call to reserve), and there's no Reserve link", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await page.goto("reserve");
  await expect(page.getByRole("heading", { name: "Online reservations are paused" })).toBeVisible();
  await expect(page.getByText("Walk-ins are always welcome.")).toBeVisible();
  await expect(page.locator('main a[href^="tel:"]')).toHaveCount(0);
  await page.goto("");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reserve" })).toBeHidden();
});

test("the owners turn reservations on; a guest books a table, then cancels it", async ({ page, isMobile }, info) => {
  await resetEmails();
  await setNow(page); // Tuesday 3 PM: tonight is closed online, so the first day is Wednesday
  await signIn(page);
  await openTab(page, "Settings", "Reservations");
  await page.getByRole("switch", { name: /Guests can book on the website/ }).click();
  await sure(page, "Turn on online booking?");
  await saved(page, "Turned on online reservations");
  await openTab(page, "Reservations");

  await page.goto("reserve");
  const desktop = info.project.name === "desktop" && !isMobile;
  if (desktop) await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reserve" })).toBeVisible();
  // A month calendar: the first open day is chosen; tonight (past 3 PM) and closed days can't be picked
  await expect(page.getByRole("group", { name: "December 2026" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Wednesday, December 2", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Tuesday, December 1", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sunday, December 6", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Thursday, December 31", exact: true })).toBeVisible(); // the whole 30 days
  await expect(page.getByText("Tables open up 30 days ahead.")).toBeVisible();
  await expect(page.locator('main a[href^="tel:"]')).toHaveCount(0);
  await page.getByRole("group", { name: "Party size" }).getByRole("button", { name: "4", exact: true }).click();
  await page.getByRole("group", { name: "Time" }).getByRole("button", { name: "6:00 PM" }).click();
  await page.locator("#r-name").fill("Ana Rossi");
  await page.locator("#r-phone").fill("(661) 555-0101");
  await page.locator("#r-email").fill("ana@example.com");
  await page.locator("#r-notes").fill("Anniversary");
  await page.locator("form").getByRole("button", { name: "Reserve", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You're booked." })).toBeVisible();
  await expect(page.getByText("Wednesday, December 2 at 6:00 PM")).toBeVisible();

  const mail = await sentEmails();
  expect(mail.find((m) => m.to.includes("owners@example.com"))?.subject).toMatch(/^Reservation R-1001: Wed, Dec 2 at 6:00 PM, 4 guests \(Ana Rossi\)/);
  expect(mail.find((m) => m.to.includes("ana@example.com"))?.subject).toMatch(/^Your table at Perfetto/);

  // The link in the email: see it, then cancel it
  await page.getByRole("link", { name: "See or cancel your reservation" }).click();
  await expect(page.getByText(/Confirmed · R-1001/)).toBeVisible();
  await expect(page.getByText("Anniversary")).toBeVisible();
  await page.getByRole("button", { name: "Cancel my reservation" }).click();
  await page.getByRole("button", { name: "Yes, cancel it" }).click();
  await expect(page.getByRole("heading", { name: "This reservation is cancelled" })).toBeVisible();
  expect((await sentEmails()).some((m) => /^Cancelled: reservation R-1001/.test(m.subject))).toBe(true);
});

test("new reservations: the owners get a note and a number on the tab, see it in the log, and tap Got it; a cancellation online comes in too", async ({ page }) => {
  await resetEmails();
  await setNow(page); // Tuesday 3 PM
  await signIn(page);
  await openTab(page, "Settings", "Reservations");
  await page.getByRole("switch", { name: /Guests can book on the website/ }).click();
  await sure(page, "Turn on online booking?");
  await saved(page, "Turned on online reservations");
  await openTab(page, "Reservations");
  // Nothing has come in: the log is at the side (below the night on a phone)
  const log = page.locator("section").filter({ has: page.getByRole("heading", { name: "Reservation log" }) });
  await expect(log).toContainText("None in the last two weeks");
  await expect(reservationsTab(page)).not.toHaveAccessibleName(/new/);

  // A guest books on the website (as the Reserve page would)
  const booked = await fetch(WORKER + "/reservations", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788" },
    body: JSON.stringify({ date: "2026-12-08", time: "18:00", party: 4, name: "Alex Moreno", phone: "(661) 555-0110", email: "alex@example.com", notes: "Window table", website: "" }),
  }).then((r) => r.json());
  expect(booked.number).toBe("R-1001");
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("status").filter({ hasText: "New reservation R-1001: Alex Moreno, 4 guests, Tue, Dec 8 at 6:00 PM" })).toBeVisible();
  await expect(reservationsTab(page)).toHaveAccessibleName(/1 new/);
  // The Orders tab (where the app opens) says so too: a tap goes to the Reservations tab
  await openTab(page, "Orders");
  await page.getByRole("button", { name: /^1 new reservation New reservation R-1001: Alex Moreno/ }).click();
  // At the top of the tab, with when it came in
  const fresh = page.locator("section").filter({ has: page.getByRole("heading", { name: "New reservations (1)" }) });
  await expect(fresh).toContainText("Booked online");
  await expect(fresh).toContainText("Today 3:00 PM");
  await expect(fresh).toContainText("Tue, Dec 8 at 6:00 PM");
  await expect(fresh).toContainText("Window table");
  await expect(log).toHaveCount(0);

  // Its night, then Got it
  await fresh.getByRole("button", { name: /^See the night/ }).click();
  await expect(page.getByRole("heading", { name: "Tuesday, December 8", exact: true })).toBeVisible();
  await expect(page.locator("section").filter({ has: page.getByRole("heading", { name: "The book" }) })).toContainText("Alex Moreno · 4 guests");
  await fresh.getByRole("button", { name: "Got it (R-1001, Alex Moreno)" }).click();
  await saved(page, "Marked reservation R-1001 (Alex Moreno) as seen");
  await expect(fresh).toHaveCount(0);
  await expect(reservationsTab(page)).not.toHaveAccessibleName(/new/);
  await expect(log).toContainText("Alex Moreno · 4 guests · Tue, Dec 8 at 6:00 PM");
  await expect(log).toContainText("Booked online Today 3:00 PM · R-1001 · seen by Mom");

  // The guest cancels with the link in their email: it comes in again
  const t = new URLSearchParams(booked.manage.split("?")[1]).get("t");
  const cancelled = await fetch(WORKER + "/reservations/cancel", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788" }, body: JSON.stringify({ r: 1, t }),
  });
  expect(cancelled.status).toBe(200);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Cancelled online: reservation R-1001 (Alex Moreno, 4 guests, Tue, Dec 8 at 6:00 PM)" })).toBeVisible();
  await expect(reservationsTab(page)).toHaveAccessibleName(/1 new/);
  await expect(fresh).toContainText("Cancelled online");
  await expect(fresh.getByRole("button", { name: /^See the night/ })).toBeVisible();
  await fresh.getByRole("button", { name: "Got it (R-1001, Alex Moreno)" }).click();
  await saved(page, "Marked reservation R-1001 (Alex Moreno) as seen");
  await expect(log).toContainText("Cancelled online Today 3:00 PM · R-1001 · seen by Mom");
  await openTab(page, "Orders");
  await expect(page.getByText("Taking online orders")).toBeVisible();
  await expect(page.getByRole("button", { name: /new reservation/ })).toHaveCount(0);
});

test("the kitchen adds phone bookings, asks before going over the limit, and flags one added anyway", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page, STAFF); // kitchen staff answer the phone too
  await openTab(page, "Reservations");
  await expect(page.getByText("Online booking is off: phone only")).toBeVisible();
  await expect(page.getByRole("switch", { name: /Guests can book/ })).toHaveCount(0); // the owners' settings
  await page.getByRole("button", { name: /^Wednesday, December 2/ }).click();
  await expect(page.getByRole("heading", { name: "Tomorrow" })).toBeVisible();

  const add = async (time: string, name: string) => {
    await page.getByRole("button", { name: "Add reservation" }).first().click();
    const form = page.getByRole("dialog", { name: "Add a reservation" });
    await form.locator("#rf-time").selectOption(time);
    for (let i = 2; i < 8; i++) await form.getByRole("button", { name: "More: Guests" }).click();
    await expect(form.getByText("Holds 2 tables for 2 hr")).toBeVisible();
    await form.locator("#rf-name").fill(name);
    await form.locator("#rf-phone").fill("661-555-0110");
    await form.getByRole("button", { name: "Add reservation" }).click();
  };
  await add("18:00", "Rossi");
  await saved(page, /Added reservation R-1001: Rossi, 8 guests, Wed, Dec 2 at 6:00 PM/);
  // Who's coming: Rossi hasn't been seated with us before
  await expect(page.locator("li").filter({ hasText: "Rossi · 8 guests" }).getByRole("list", { name: "Guest history" })).toHaveText("First visit");
  await add("18:30", "Bianchi");
  await saved(page, /Added reservation R-1002/);
  // 2 + 2 tables fill the 4: a third 8-top asks first
  await add("19:00", "Verdi");
  const over = page.getByRole("dialog", { name: "Over the limit" });
  await expect(over).toContainText("it needs 6 tables from 7:00 PM to 8:00 PM, and the limit that night is 4");
  await over.getByRole("button", { name: "Add anyway" }).click();
  await saved(page, /over the limit: 6 of 4 tables 7:00–8:00 PM/);
  await expect(page.getByText("Over the limit: 6 of 4 tables 7:00–8:00 PM", { exact: true })).toBeVisible();
  await expect(page.getByText("1 reservation was added over the limit")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tables through the evening" })).toBeVisible();

  // Seated or a no-show only that night: not yet
  const rossi = page.locator("li").filter({ hasText: "Rossi · 8 guests" });
  await expect(rossi.getByRole("button", { name: "Change" })).toBeVisible();
  await expect(rossi.getByRole("button", { name: "Seated" })).toHaveCount(0);
  await expect(rossi.getByRole("button", { name: "No-show" })).toHaveCount(0);

  // Wednesday night: seated, and back
  await setNow(page, "2026-12-03T02:00:00Z"); // Wednesday 6:00 PM
  await page.reload();
  await openTab(page, "Reservations");
  await expect(page.getByRole("heading", { name: "Tonight" })).toBeVisible();
  await rossi.getByRole("button", { name: "Seated" }).click();
  await saved(page, /Marked reservation R-1001 \(Rossi, Wed, Dec 2 at 6:00 PM\) seated/);
  await expect(rossi.getByRole("button", { name: "Undo seated" })).toBeVisible();
});

test("closing a night that has reservations: the app says who's booked, and the night shows it until they're cancelled", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await openTab(page, "Reservations");
  await page.getByRole("button", { name: /^Wednesday, December 2/ }).click();
  await page.getByRole("button", { name: "Add reservation" }).first().click();
  const form = page.getByRole("dialog", { name: "Add a reservation" });
  await form.locator("#rf-time").selectOption("18:00");
  await form.locator("#rf-name").fill("Rossi");
  await form.locator("#rf-phone").fill("661-555-0110");
  await form.getByRole("button", { name: "Add reservation" }).click();
  await saved(page, /Added reservation R-1001: Rossi, 2 guests, Wed, Dec 2 at 6:00 PM/);

  // Closed Wednesday after all
  await openTab(page, "Hours");
  await page.getByLabel("First day").fill("2026-12-02");
  await page.getByRole("button", { name: "Add closed day" }).click();
  await sure(page, "Close on Wed, Dec 2?");
  await saved(page, "Closed Wed, Dec 2. A reservation is booked then: R-1001 (Rossi, 6:00 PM). Change or cancel it in the Reservations tab so the guests know.");

  await openTab(page, "Reservations");
  const wed = page.getByRole("button", { name: /^Wednesday, December 2/ });
  await expect(wed).toHaveAccessibleName(/closed, but 1 res still booked/);
  await wed.click();
  await expect(page.getByRole("alert")).toHaveText("We're closed this night (the Hours tab), but 1 reservation is still booked. Cancel it below (they're emailed that it's cancelled), or change the hours.");
  const rossi = page.locator("li").filter({ hasText: "Rossi · 2 guests" });
  await rossi.getByRole("button", { name: "Cancel…" }).click();
  await page.getByRole("dialog", { name: /^Cancel Rossi/ }).getByRole("button", { name: "Yes, cancel it" }).click();
  await saved(page, /Marked reservation R-1001 \(Rossi, Wed, Dec 2 at 6:00 PM\) cancelled/);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(wed).toHaveAccessibleName(/closed$/);
});

test("the reservation settings, under Settings: the usual limits saved together, and one night's own number of tables", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await openTab(page, "Reservations");
  await page.getByRole("button", { name: "Change tables or booking" }).click(); // the way there from the book
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Settings/);

  const usual = page.locator("section").filter({ has: page.getByRole("heading", { name: "The usual limits" }) });
  const save = usual.getByRole("button", { name: "Save changes" });
  await expect(save).toBeDisabled();
  await usual.getByRole("button", { name: "More: Tables at once" }).click();
  await usual.getByLabel("How far ahead can guests book?").selectOption({ label: "60 days" });
  await usual.getByLabel("When does booking for tonight close?").selectOption({ label: "5:00 PM" });
  await expect(usual).toContainText("Not saved yet");
  await save.click();
  await saved(page, "Set reservations to 5 tables at once, let guests book up to 60 days ahead, let guests book tonight until 5:00 PM");
  await expect(usual).not.toContainText("Not saved yet");

  // One night that's different: in the list until it's put back
  const nights = page.locator("section").filter({ has: page.getByRole("heading", { name: "Nights that are different" }) });
  await expect(nights).toContainText("None: every night has the usual 5 tables.");
  await nights.getByRole("button", { name: "Change one night" }).click();
  const one = page.getByRole("dialog", { name: "Change one night" });
  await one.getByLabel("Which night?").fill("2026-12-05");
  await expect(one).toContainText("Saturday, December 5: nobody is booked yet.");
  await one.getByRole("spinbutton", { name: "Tables this night" }).fill("2");
  await one.getByRole("button", { name: "Save this night" }).click();
  await saved(page, "Set Sat, Dec 5 to 2 tables for reservations");
  await expect(nights.getByRole("listitem")).toHaveText(/Sat, Dec 5: 2 tables/);
  await nights.getByRole("button", { name: "Back to the usual for Sat, Dec 5" }).click();
  await expect(nights).toContainText("None: every night has the usual 5 tables.");
});
