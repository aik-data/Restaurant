/*
 * The timesheet: the owners add employees with their own 4-digit PINs and hourly rates (Employees
 * tab); everyone clocks in and out with theirs in the kitchen view's Timesheet tab, to the minute,
 * and sees their own hours there (My hours); the owners see each pay period's hours and pay
 * (every day, its hours and the running total), fix a forgotten clock-out, and email the pay
 * period to their accountant with the spreadsheet attached.
 */
import { readFile } from "node:fs/promises";
import { WORKER, expect, openTab, resetEmails, sentEmails, setNow, test } from "./helpers";
import type { Page } from "@playwright/test";

const STAFF = "246810";
const OWNER = "975310";
const nav = (page: Page) => page.getByRole("navigation", { name: "Kitchen app" });
const tab = (page: Page, name: string) => nav(page).getByRole("button", { name: new RegExp("^" + name) });
const saved = (page: Page, text: string | RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();
/** A card on the screen, by its title */
const card = (page: Page, title: string) => page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
/** A time in Tehachapi in December 2026 (Pacific standard time, UTC-8) */
const pst = (day: number, hhmm: string) => new Date(Date.UTC(2026, 11, day, Number(hhmm.slice(0, 2)) + 8, Number(hhmm.slice(3)))).toISOString();

async function signIn(page: Page, pin = OWNER) {
  await page.evaluate(() => localStorage.removeItem("perfetto-kitchen-pass")).catch(() => {});
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill(pin === OWNER ? "Mom" : "Luis");
  await page.getByLabel("PIN", { exact: true }).fill(pin);
  await page.getByRole("button", { name: "Sign in" }).click();
  if (pin === OWNER) await openTab(page, "Orders");
  await expect(tab(page, "Orders")).toBeVisible();
}

/** Straight to the test Worker, as the app would (to set up employees and shifts quickly) */
async function api(path: string, body: unknown, token?: string) {
  const r = await fetch(WORKER + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:8788", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`${path}: ${data.error}`);
  return data;
}
async function addEmployees(list: [string, string, string?][]) {
  const owner = (await api("/kitchen/login", { pin: OWNER, name: "Mom" })).token;
  for (const [name, pin, rate] of list) await api("/kitchen/employees", { action: "employee.add", name, pin, rate }, owner);
}
/** Clock in or out at a time (the Worker's clock only) */
async function punch(at: string, kind: "in" | "out", pin: string) {
  await fetch(WORKER + "/__now", { method: "POST", body: JSON.stringify({ now: at }) });
  const staff = (await api("/kitchen/login", { pin: STAFF, name: "Luis" })).token;
  return api("/kitchen/timesheet", { kind, pin }, staff);
}

test("the owners add employees with their own PINs; staff get the Timesheet tab, not the Employees tab", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  // No employees yet: the kitchen's Timesheet tab says who adds them
  await signIn(page, STAFF);
  await openTab(page, "Timesheet");
  await expect(page.getByText("Nobody is on the timesheet yet")).toBeVisible();
  await expect(page.getByText("The owners add each employee and their own 4-digit PIN in the owner view's Employees tab.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Clock in" })).toHaveCount(0);

  // The owners: Employees, and no Timesheet tab (clocking in and out is the kitchen's)
  await signIn(page);
  await expect(nav(page).getByRole("button", { name: /^Orders/ })).toBeVisible();
  await expect(tab(page, "Timesheet")).toHaveCount(0);
  await openTab(page, "Employees");
  await expect(page.getByText("No employees yet.")).toBeVisible();

  await page.getByRole("button", { name: "Add an employee" }).click();
  const dialog = page.getByRole("dialog", { name: "Add an employee" });
  await expect(page.locator("#emp-name")).toBeFocused();
  await page.locator("#emp-name").fill("Maria Lopez");
  await page.locator("#emp-pin").fill("48a2");
  await expect(page.locator("#emp-pin")).toHaveValue("482"); // numbers only
  await dialog.getByRole("button", { name: "Add employee" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("A PIN is 4 numbers, like 4821.");
  await page.locator("#emp-pin").fill("4821");
  await dialog.getByRole("button", { name: "Add employee" }).click();
  await saved(page, /Maria Lopez/);
  await expect(dialog).toHaveCount(0);

  // Someone else can't have the same PIN; "Make one up" picks a free one
  await page.getByRole("button", { name: "Add an employee" }).click();
  await page.locator("#emp-name").fill("Luis Garcia");
  await page.locator("#emp-pin").fill("4821");
  await page.getByRole("dialog").getByRole("button", { name: "Add employee" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText("Maria Lopez already has that PIN. Each employee needs their own.");
  await page.getByRole("button", { name: "Make one up" }).click();
  await expect(page.locator("#emp-pin")).toHaveValue(/^\d{4}$/);
  await expect(page.locator("#emp-pin")).not.toHaveValue("4821");
  await page.getByRole("dialog").getByRole("button", { name: "Add employee" }).click();
  await saved(page, /Luis Garcia/);

  // PINs are hidden until asked for
  const people = card(page, "Employees");
  await expect(people.getByRole("listitem").filter({ hasText: "Maria Lopez" })).toContainText("PIN ••••");
  await expect(people.getByText("4821")).toHaveCount(0);
  await people.getByRole("button", { name: "Show Maria Lopez's PIN" }).click();
  await expect(people.getByText("4821")).toBeVisible();

  // A name and PIN can change
  await people.getByRole("button", { name: "Change Luis Garcia" }).click();
  await page.locator("#emp-name").fill("Luis G.");
  await page.locator("#emp-pin").fill("7305");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await saved(page, /Luis G\./);
  await people.getByRole("button", { name: "Show Luis G.'s PIN" }).click();
  await expect(people.getByText("7305")).toBeVisible();

  // Opened straight on the Employees tab: marked in the tabs (on a phone it's under More)
  await page.goto("kitchen#employees");
  await expect(page.getByRole("heading", { name: "Hours" })).toBeVisible();
  await expect(nav(page).locator("[aria-current=page]")).toHaveText((page.viewportSize()?.width ?? 0) < 1024 ? /More/ : /^Employees/);
  await expect(nav(page).locator("[aria-current=page]")).toBeInViewport({ ratio: 1 });

  // The kitchen staff: Timesheet, but no Employees tab
  await signIn(page, STAFF);
  await expect(nav(page).getByRole("button")).toHaveText([/^Orders/, /Reservations/, /^Catering/, /Gift cards/, /^Timesheet/]);
  await openTab(page, "Timesheet");
  await expect(page.getByRole("button", { name: "Clock in" })).toBeVisible();
  await expect(page.getByText("Nobody is clocked in right now.")).toBeVisible();
});

test("staff clock in and out with their PIN, to the minute; the owners see the day's hours", async ({ page }) => {
  await resetEmails();
  await setNow(page, "2026-12-01T23:58:30Z"); // Tuesday 3:58 PM (and 30 seconds)
  await addEmployees([["Maria Lopez", "4821"], ["Luis Garcia", "7305"]]);
  await signIn(page, STAFF);
  await openTab(page, "Timesheet");

  // Clock in on the keypad
  await page.getByRole("button", { name: "Clock in" }).click();
  const pad = page.getByRole("dialog", { name: "Clock in" });
  await expect(pad.getByText("Type your 4-digit PIN.")).toBeVisible();
  for (const d of "4821") await pad.getByRole("button", { name: d, exact: true }).click();
  const done = page.getByRole("dialog", { name: "Clocked in" });
  await expect(done).toContainText("Maria Lopez");
  await expect(done).toContainText("3:58 PM");
  await done.getByRole("button", { name: "Done" }).click();
  await expect(card(page, "On the clock now")).toContainText(/Maria Lopez\s*since 3:58 PM/);

  // A wrong PIN, and clocking in twice, say so (typed on a keyboard this time)
  await page.getByRole("button", { name: "Clock in" }).click();
  await page.keyboard.type("1111");
  await expect(pad.getByRole("alert")).toHaveText("That PIN isn't right. Try again, or ask the owners for yours.");
  await page.keyboard.type("4821");
  await expect(pad.getByRole("alert")).toContainText("you're already clocked in (since 3:58 PM)");
  await page.keyboard.press("Escape");
  await expect(pad).toHaveCount(0);
  // Luis can't clock out before clocking in
  await page.getByRole("button", { name: "Clock out" }).click();
  await page.keyboard.type("7305");
  await expect(page.getByRole("dialog", { name: "Clock out" }).getByRole("alert")).toContainText("you aren't clocked in");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

  // Clock out at 9:12 PM (and 10 seconds): 5 h 14 min
  await setNow(page, "2026-12-02T05:12:10Z");
  await page.getByRole("button", { name: "Clock out" }).click();
  await page.keyboard.type("4821");
  const out = page.getByRole("dialog", { name: "Clocked out" });
  await expect(out).toContainText("Maria Lopez");
  await expect(out).toContainText("3:58 PM – 9:12 PM · 5 h 14 min");
  await out.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Nobody is clocked in right now.")).toBeVisible();

  // The owners' report
  await signIn(page);
  await openTab(page, "Employees");
  await expect(page.getByRole("heading", { name: "Dec 1–15, 2026" })).toBeVisible();
  const maria = page.getByRole("region", { name: "Maria Lopez" });
  await expect(maria).toContainText("5.23 h");
  await expect(maria).toContainText("5 h 14 min");
  await expect(maria.getByRole("listitem")).toHaveCount(1);
  await expect(maria.getByRole("listitem")).toContainText(/Tue, Dec 1\s*.*3:58 PM – 9:12 PM/);
  await expect(page.getByText("No hours: Luis Garcia")).toBeVisible();
});

test("a forgotten clock-out: the employee can still clock in, and the owners fix it", async ({ page }) => {
  await resetEmails();
  await addEmployees([["Ana Rossi", "1597"]]);
  await punch(pst(1, "16:00"), "in", "1597"); // and never clocks out
  await setNow(page, pst(2, "18:30")); // the next evening

  await signIn(page, STAFF);
  await openTab(page, "Timesheet");
  await expect(page.getByText("Nobody is clocked in right now.")).toBeVisible(); // a forgotten clock-out isn't "on the clock"
  await page.getByRole("button", { name: "Clock in" }).click();
  await page.keyboard.type("1597");
  const done = page.getByRole("dialog", { name: "Clocked in" });
  await expect(done).toContainText("Ana Rossi");
  await expect(done).toContainText("Your clock-in on Tue, Dec 1 at 4:00 PM has no clock-out. Tell the owners when you left that day.");
  await done.getByRole("button", { name: "Done" }).click();

  await signIn(page);
  // On the tab (on a phone, counted on More), and in what needs them on Home
  await expect(nav(page).getByRole("button", { name: (page.viewportSize()?.width ?? 0) < 1024 ? /^More\s*1 new$/ : /^Employees\s*1 to fix$/ })).toBeVisible();
  await openTab(page, "Home");
  await expect(page.getByText("Someone forgot to clock out", { exact: true })).toBeVisible();
  await openTab(page, "Employees");
  await expect(page.getByText("Ana Rossi clocked in Tue, Dec 1 at 4:00 PM and didn't clock out.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Ana Rossi" })).toContainText("4:00 PM – no clock-out");
  await page.getByRole("button", { name: "Fix Ana Rossi's shift on Tue, Dec 1" }).click();

  const dialog = page.getByRole("dialog", { name: "Ana Rossi's shift" });
  await expect(dialog).toContainText("No clock-out: add the time they left.");
  await expect(page.locator("#sh-in")).toHaveValue("16:00");
  await page.locator("#sh-out").fill("00:30"); // after midnight: the next day
  await expect(dialog).toContainText("8 h 30 min (8.50 h), ending the next day");
  await dialog.getByRole("button", { name: "Save" }).click();
  await saved(page, /Ana Rossi/);
  await expect(dialog).toHaveCount(0);

  await expect(page.getByRole("heading", { name: "Forgotten clock-outs" })).toHaveCount(0);
  await expect(nav(page).getByRole("button", { name: /to fix/ })).toHaveCount(0);
  const ana = page.getByRole("region", { name: "Ana Rossi" });
  await expect(ana).toContainText("8.50 h");
  await expect(ana).toContainText("4:00 PM – 12:30 AM (next day)");
  await expect(ana).toContainText("Changed by Mom");
  await expect(ana).toContainText("over 8 h");
  await expect(ana).toContainText("6:30 PM – on the clock"); // tonight's shift, not counted yet
});

test("the owners email a pay period to their accountant, with the spreadsheet attached", async ({ page }) => {
  await resetEmails();
  await addEmployees([["Maria Lopez", "4821"]]);
  await punch(pst(1, "15:58"), "in", "4821");
  await punch(pst(1, "21:12"), "out", "4821");
  await setNow(page, pst(16, "10:00")); // the 16th: a new pay period
  await signIn(page);
  await openTab(page, "Employees");
  await expect(page.getByRole("heading", { name: "Dec 16–31, 2026" })).toBeVisible();
  await expect(page.getByText("No hours in this pay period yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "The pay period after" })).toBeDisabled();
  await page.getByRole("button", { name: "The pay period before" }).click();
  await expect(page.getByRole("heading", { name: "Dec 1–15, 2026" })).toBeVisible();
  await expect(page.getByText("Over", { exact: true })).toBeVisible();

  // A shift written down on paper, added here
  await page.getByRole("button", { name: "Add a shift", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add a shift" });
  await expect(page.locator("#sh-who")).toHaveValue(/\d+/);
  await page.locator("#sh-date").fill("2026-12-03");
  await page.locator("#sh-in").fill("16:00");
  await page.locator("#sh-out").fill("21:30");
  await expect(add).toContainText("5 h 30 min (5.50 h)");
  await add.getByRole("button", { name: "Add shift" }).click();
  await saved(page, /Maria Lopez/);
  const maria = page.getByRole("region", { name: "Maria Lopez" });
  await expect(maria).toContainText("10.73 h"); // 5 h 14 min + 5 h 30 min
  await expect(maria).toContainText("Added by Mom");

  // The accountant's email, then send
  const send = page.getByRole("button", { name: /^Email Dec 1.15, 2026 to them/ });
  await expect(send).toBeDisabled();
  await page.locator("#acct-email").fill("books@example");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.locator("#acct-email").fill("books@example.com");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await saved(page, /books@example\.com/);
  await send.click();
  const confirm = page.getByRole("dialog", { name: "Email the hours" });
  await expect(confirm).toContainText("December 1–15, 2026");
  await expect(confirm).toContainText("books@example.com");
  await confirm.getByRole("button", { name: "Send" }).click();
  await saved(page, /Emailed/);
  await expect(page.getByText(/Emailed to books@example\.com on Dec 16/)).toBeVisible();

  type Mail = { to: string[]; cc?: string[]; subject: string; attachments?: { filename: string; content: string }[] };
  const mail = ((await sentEmails()) as Mail[]).find((m) => m.to.includes("books@example.com"));
  expect(mail?.subject).toBe("Perfetto hours: Dec 1–15, 2026");
  expect(mail?.cc).toContain("owners@example.com");
  expect(mail?.attachments?.[0].filename).toBe("perfetto-hours-2026-12-01-to-2026-12-15.csv");
  const csv = Buffer.from(mail!.attachments![0].content, "base64").toString("utf8");
  expect(csv).toContain("Maria Lopez,2026-12-01,3:58 PM,9:12 PM,5.23,");
  expect(csv).toContain("Maria Lopez,Total,,,10.73,");

  // The same spreadsheet downloads here
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download the spreadsheet" }).click()]);
  expect(download.suggestedFilename()).toBe("perfetto-hours-2026-12-01-to-2026-12-15.csv");
  const file = await readFile(await download.path(), "utf8");
  expect(file.startsWith("﻿Employee,Date,Clock in,Clock out,Hours,Note")).toBe(true);
  expect(file).toContain("Everyone,Total,,,10.73,");
});

test("hourly rates: set in each employee's Change dialog; pay in the summary, for each person and in the accountant's email; a raise leaves earlier pay periods alone", async ({ page }) => {
  await resetEmails();
  await addEmployees([["Maria Lopez", "4821"], ["Luis Garcia", "7305"]]);
  await punch(pst(1, "15:58"), "in", "4821");
  await punch(pst(1, "21:12"), "out", "4821"); // 5 h 14 min
  await setNow(page, pst(2, "10:00"));
  await signIn(page);
  await openTab(page, "Employees");
  const pay = page.locator("dl > div").filter({ has: page.getByText("Pay", { exact: true }) });
  await expect(pay).toContainText("—");
  await expect(pay).toContainText("no hourly rates yet");

  // From her hours: "Add an hourly rate" opens her Change dialog, on the rate
  const maria = page.getByRole("region", { name: "Maria Lopez" });
  await maria.getByRole("button", { name: "Add an hourly rate for Maria Lopez" }).click();
  const dialog = page.getByRole("dialog", { name: "Change Maria Lopez" });
  await expect(page.locator("#emp-rate")).toBeFocused();
  await page.locator("#emp-rate").fill("600");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Type the hourly rate in dollars, like 18.50 (up to $500).");
  await page.locator("#emp-rate").fill("$18.5x");
  await expect(page.locator("#emp-rate")).toHaveValue("18.5"); // numbers and a dot only
  await dialog.getByRole("button", { name: "Save" }).click();
  await saved(page, "Set Maria Lopez's hourly rate to $18.50");
  await expect(dialog).toHaveCount(0);

  // 5 h 14 min × $18.50 = $96.82
  await expect(maria).toContainText("$18.50 an hour");
  await expect(maria).toContainText("Pay: $96.82");
  await expect(pay).toContainText("$96.82");
  await expect(pay).toContainText("hours × rate");
  const people = card(page, "Employees");
  await expect(people.getByRole("listitem").filter({ hasText: "Maria Lopez" })).toContainText("$18.50 an hour");
  await expect(people.getByRole("listitem").filter({ hasText: "Luis Garcia" })).toContainText("no hourly rate");

  // Luis worked too, with no rate: the pay total says it leaves him out
  await punch(pst(2, "16:00"), "in", "7305");
  await punch(pst(2, "20:00"), "out", "7305");
  await setNow(page, pst(2, "21:00"));
  await page.reload();
  await expect(pay).toContainText("1 person with no rate");
  await expect(page.getByRole("region", { name: "Luis Garcia" }).getByRole("button", { name: "Add an hourly rate for Luis Garcia" })).toBeVisible();

  // The accountant's email: the pay, and who has no rate
  await page.locator("#acct-email").fill("books@example.com");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await saved(page, /books@example\.com/);
  await page.getByRole("button", { name: /^Email Dec 1.15, 2026 to them/ }).click();
  const confirm = page.getByRole("dialog", { name: "Email the hours" });
  await expect(confirm).toContainText("$96.82 pay");
  await expect(confirm).toContainText("No hourly rate for Luis Garcia, so the pay total leaves out those hours.");
  await confirm.getByRole("button", { name: "Send" }).click();
  await saved(page, /Emailed/);
  type Mail = { to: string[]; subject: string; html: string; attachments?: { filename: string; content: string }[] };
  const mail = ((await sentEmails()) as Mail[]).find((m) => m.to.includes("books@example.com"));
  expect(mail?.html).toContain("$96.82");
  const csv = Buffer.from(mail!.attachments![0].content, "base64").toString("utf8");
  expect(csv.startsWith("﻿Employee,Date,Clock in,Clock out,Hours,Rate,Pay,Note")).toBe(true);
  expect(csv).toContain("Maria Lopez,2026-12-01,3:58 PM,9:12 PM,5.23,18.50,,");
  expect(csv).toContain("Maria Lopez,Total,,,5.23,18.50,96.82,");

  // A raise on the 16th: this pay period on, or every one?
  await setNow(page, pst(16, "10:00"));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Dec 16–31, 2026" })).toBeVisible();
  await people.getByRole("button", { name: "Change Maria Lopez" }).click();
  await page.locator("#emp-rate").fill("19.25");
  const scope = dialog.getByRole("group", { name: "Use $19.25 for" });
  await expect(scope.getByRole("radio", { name: /Hours from Wed, Dec 16 on/ })).toBeChecked();
  await expect(scope).toContainText("This pay period (Dec 16–31, 2026) and after. Earlier pay periods keep $18.50.");
  await dialog.getByRole("button", { name: "Save" }).click();
  await saved(page, "Changed Maria Lopez's hourly rate from $18.50 to $19.25, starting with Dec 16–31, 2026");
  await expect(people.getByRole("listitem").filter({ hasText: "Maria Lopez" })).toContainText("$19.25 an hour");
  await page.getByRole("button", { name: "The pay period before" }).click();
  await expect(page.getByRole("heading", { name: "Dec 1–15, 2026" })).toBeVisible();
  await expect(maria).toContainText("$18.50 an hour");
  await expect(maria).toContainText("Pay: $96.82");

  // In January, a wrong rate fixed for every pay period: earlier pay changes too, and the accountant should get it again
  await setNow(page, "2027-01-02T18:00:00Z");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Jan 1–15, 2027" })).toBeVisible();
  await people.getByRole("button", { name: "Change Maria Lopez" }).click();
  await page.locator("#emp-rate").fill("20");
  await dialog.getByRole("group", { name: "Use $20.00 for" }).getByRole("radio", { name: /Every pay period/ }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await saved(page, "Changed Maria Lopez's hourly rate from $19.25 to $20.00, for every pay period");
  await page.getByRole("button", { name: "The pay period before" }).click();
  await expect(page.getByRole("heading", { name: "Dec 16–31, 2026" })).toBeVisible();
  await page.getByRole("button", { name: "The pay period before" }).click();
  await expect(page.getByRole("heading", { name: "Dec 1–15, 2026" })).toBeVisible();
  await expect(maria).toContainText("$20.00 an hour");
  await expect(maria).toContainText("Pay: $104.67"); // 314 min × $20 / 60
  await expect(page.getByText("Hours or pay changed since then: send it again.")).toBeVisible();
});

test("my hours: an employee taps My hours and their PIN, and sees their own shifts for this pay period and the last, with no pay", async ({ page }) => {
  await resetEmails();
  await addEmployees([["Maria Lopez", "4821", "18.50"], ["Luis Garcia", "7305"]]);
  await punch(new Date(Date.UTC(2026, 10, 20, 24)).toISOString(), "in", "4821"); // Nov 20, 4 PM in Tehachapi
  await punch(new Date(Date.UTC(2026, 10, 21, 5)).toISOString(), "out", "4821"); // ...to 9 PM
  await punch(pst(1, "15:58"), "in", "4821");
  await punch(pst(1, "21:12"), "out", "4821");
  await punch(pst(2, "16:00"), "in", "4821"); // on the clock now
  await punch(pst(2, "16:05"), "in", "7305");
  await setNow(page, pst(2, "17:30"));
  await signIn(page, STAFF);
  await openTab(page, "Timesheet");

  await page.getByRole("button", { name: "My hours" }).click();
  const pad = page.getByRole("dialog", { name: "My hours" });
  await expect(pad.getByText("Type your 4-digit PIN.")).toBeVisible();
  await page.keyboard.type("1111");
  await expect(pad.getByRole("alert")).toHaveText("That PIN isn't right. Try again, or ask the owners for yours.");
  for (const d of "4821") await pad.getByRole("button", { name: d, exact: true }).click();

  const mine = page.getByRole("dialog", { name: "Maria Lopez's hours" });
  await expect(mine.getByRole("button", { name: "Done" })).toBeFocused();
  const now = mine.getByRole("region", { name: /This pay period/ });
  await expect(now).toContainText("Dec 1–15, 2026, so far");
  await expect(now).toContainText("5.23 h");
  await expect(now.getByRole("listitem")).toHaveText([/Tue, Dec 1\s*3:58 PM – 9:12 PM\s*5\.23 h/, /Wed, Dec 2\s*4:00 PM – on the clock\s*0\.00 h/]);
  const last = mine.getByRole("region", { name: /Last pay period/ });
  await expect(last).toContainText("Nov 16–30, 2026");
  await expect(last).toContainText("5.00 h");
  await expect(last.getByRole("listitem")).toHaveText([/Fri, Nov 20\s*4:00 PM – 9:00 PM\s*5\.00 h/]);
  await expect(mine).not.toContainText("$");
  await expect(mine).not.toContainText("Luis");
  await mine.getByRole("button", { name: "Done" }).click();
  await expect(mine).toHaveCount(0);

  // Luis has no shifts last pay period
  await page.getByRole("button", { name: "My hours" }).click();
  await page.keyboard.type("7305");
  const his = page.getByRole("dialog", { name: "Luis Garcia's hours" });
  await expect(his.getByRole("region", { name: /Last pay period/ })).toContainText("No shifts.");
  await page.keyboard.press("Escape");
  await expect(his).toHaveCount(0);

  // The owner view unlocked from the Timesheet tab opens on Home
  await page.getByRole("button", { name: "Owner" }).click();
  const unlock = page.getByRole("dialog", { name: "Owner view" });
  await unlock.getByLabel("Your name").fill("Mom");
  await unlock.getByLabel("Owner PIN").fill(OWNER);
  await unlock.getByRole("button", { name: "Unlock" }).click();
  await expect(tab(page, "Home")).toHaveAttribute("aria-current", "page");
  // Locked again: back on the Timesheet tab
  await page.getByRole("button", { name: "Lock", exact: true }).click();
  await expect(page.getByRole("button", { name: "My hours" })).toBeVisible();
});
