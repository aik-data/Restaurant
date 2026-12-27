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

/** Adds a reservation as the app would, without going through its form */
async function book(page: Page, r: Record<string, unknown>) {
  const token = await page.evaluate(() => JSON.parse(localStorage.getItem("perfetto-kitchen-pass") || "{}").token as string);
  const res = await fetch(WORKER + "/kitchen/reservations", {
    method: "POST", headers: { Authorization: "Bearer " + token, Origin: "http://localhost:8788", "Content-Type": "application/json" },
    body: JSON.stringify({ action: "add", phone: "661-555-0110", ...r }),
  });
  expect(res.status).toBe(200);
}

test("the evening on one board: free tables at each half hour, a tap adds a reservation then, and a party opens with what can be done", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await openTab(page, "Reservations");
  await page.getByRole("button", { name: /^Wednesday, December 2/ }).click();
  const board = page.locator("section").filter({ has: page.getByRole("heading", { name: "Tables through the evening" }) });
  const at = (time: string) => board.getByRole("button", { name: new RegExp(`^${time}`) });
  await expect(at("6:00 PM")).toHaveAccessibleName("6:00 PM: 4 free tables. Add a reservation");
  // The time that's tapped is the reservation's
  await at("6:30 PM").click();
  const form = page.getByRole("dialog", { name: "Add a reservation" });
  await expect(form.locator("#rf-time")).toHaveValue("18:30");
  await form.locator("#rf-party").fill("7");
  await form.locator("#rf-name").fill("Rossi");
  await form.locator("#rf-phone").fill("661-555-0110");
  await form.getByRole("button", { name: "Add reservation" }).click();
  await saved(page, /Added reservation R-1001: Rossi, 7 guests, Wed, Dec 2 at 6:30 PM/);
  await expect(at("6:30 PM")).toHaveAccessibleName(/2 free tables\. Add a reservation$/);
  await expect(at("5:00 PM")).toHaveAccessibleName(/4 free tables\. Add a reservation$/);
  await book(page, { date: "2026-12-02", time: "18:30", party: 8, name: "Bianchi" });
  await page.getByRole("button", { name: "Refresh" }).click(); // stays on the night that's showing
  await expect(at("6:30 PM")).toHaveAccessibleName(/Full ?\. Add a reservation$/);

  if ((page.viewportSize()?.width ?? 0) < 800) {
    // A phone has the evening as a list: who's there, half hour by half hour
    await expect(at("7:00 PM")).toHaveAccessibleName(/^7:00 PM: Rossi, Bianchi ?\. Full/);
    return;
  }
  // Each party is a bar over its tables for as long as it stays: a tap opens it
  await board.getByRole("button", { name: /^Rossi 6:30 PM to 8:30 PM · 7 guests ?, 2 tables/ }).click();
  const party = page.getByRole("dialog", { name: "Rossi" });
  await expect(party).toContainText("7 guests, 6:30 PM to 8:30 PM");
  await expect(party.getByRole("list", { name: "Guest history" })).toBeVisible();
  await party.getByRole("button", { name: "Change" }).click();
  const edit = page.getByRole("dialog", { name: "Change R-1001" });
  await edit.locator("#rf-time").selectOption("17:00");
  await edit.getByRole("button", { name: /^Save/ }).click();
  await expect(edit).toHaveCount(0);
  await expect(board.getByRole("button", { name: /^Rossi 5:00 PM to 7:00 PM/ })).toBeVisible();
  // A free spot in a row is a time too
  await board.getByRole("button", { name: /^Rossi/ }).hover(); // in view
  const spot = (await at("7:30 PM").boundingBox())!, bar = (await board.getByRole("button", { name: /^Rossi/ }).boundingBox())!;
  await page.mouse.click(spot.x + 6, bar.y + 12);
  await expect(form.locator("#rf-time")).toHaveValue("19:30");
});

test("the door list: who's still to come and how late they are, one tap when they walk in, and Undo", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page, STAFF);
  await book(page, { date: "2026-12-02", time: "18:00", party: 4, name: "Rossi", notes: "Window table" });
  await book(page, { date: "2026-12-02", time: "18:30", party: 2, name: "Bianchi" });
  await openTab(page, "Reservations");
  await setNow(page, "2026-12-03T02:10:00Z"); // Wednesday 6:10 PM
  await page.reload();
  await page.getByRole("button", { name: "Door list" }).click();
  await expect(page).toHaveURL(/#reservations\/door$/);
  const door = page.getByRole("dialog", { name: "Door list" });
  const card = (name: string) => door.getByRole("listitem").filter({ hasText: name });
  const section = (title: string) => door.getByRole("region", { name: title });
  await expect(door).toContainText("2 to come · 0 here");
  await expect(card("Rossi")).toContainText("10 min late");
  await expect(card("Rossi")).toContainText("“Window table”");
  await expect(card("Bianchi")).toContainText("in 20 min");
  await expect(section("Still to come").getByRole("listitem").filter({ hasText: "guests" }).first()).toContainText("Rossi"); // soonest first

  await door.getByRole("button", { name: /^They're here ?: Rossi$/ }).click();
  await expect(door).toContainText("1 to come · 1 here");
  await expect(section("At their tables")).toContainText("Rossi");
  await expect(door.getByRole("status")).toContainText("Rossi is here.");
  // The wrong button: back as it was
  await door.getByRole("status").getByRole("button", { name: /^Undo/ }).click();
  await expect(door).toContainText("2 to come · 0 here");
  await door.getByRole("button", { name: /^No-show ?: Bianchi$/ }).click();
  await expect(section("Didn't come")).toContainText("Bianchi, 6:30 PM");
  await door.getByRole("button", { name: /^They're here ?: Rossi$/ }).click();
  await expect(section("Still to come")).toContainText("Everyone is here.");
  await door.getByRole("button", { name: /^Close/ }).click();
  await expect(door).toHaveCount(0);
  await expect(page).toHaveURL(/#reservations\/book$/);
  await expect(page.locator("li").filter({ hasText: "Rossi · 4 guests" })).toContainText("Seated");
});

test("a party too big to book by itself is a request: in one place, off the board's count until it's confirmed", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await openTab(page, "Settings", "Reservations");
  await page.getByRole("switch", { name: /Guests can book on the website/ }).click();
  await sure(page, "Turn on online booking?");
  await saved(page, "Turned on online reservations");
  const asked = await fetch(WORKER + "/reservations", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:8788" },
    body: JSON.stringify({ date: "2026-12-04", time: "18:00", party: 10, name: "Dana Moreno", phone: "(661) 555-0110", email: "dana@example.com", notes: "", website: "" }),
  });
  expect(asked.status).toBe(200);
  await openTab(page, "Reservations");
  const requests = page.locator("section").filter({ has: page.getByRole("heading", { name: "Requests to answer (1)" }) });
  await expect(requests).toContainText("Dana Moreno · party of 10");
  await expect(page.getByRole("heading", { name: /^New reservations/ })).toHaveCount(0); // not listed twice
  await requests.getByRole("button", { name: /^See the night/ }).click();
  const board = page.locator("section").filter({ has: page.getByRole("heading", { name: "Tables through the evening" }) });
  const at = (time: string) => board.getByRole("button", { name: new RegExp(`^${time}`) });
  await expect(at("6:00 PM")).toHaveAccessibleName(/4 free tables/); // nothing's held yet
  if ((page.viewportSize()?.width ?? 0) > 800) await expect(board.getByRole("button", { name: /^Dana Moreno/ })).toHaveAccessibleName(/asked for, not confirmed$/);

  await requests.getByRole("button", { name: /^Confirm/ }).click();
  await expect(page.getByRole("alertdialog")).toContainText("emails them that they're booked");
  await sure(page, "Confirm Dana Moreno's party of 10?");
  await expect(requests).toHaveCount(0);
  await expect(at("6:00 PM")).toHaveAccessibleName(/1 free table\./);
  expect((await sentEmails()).at(-1)!.to).toEqual(["dana@example.com"]);
});
