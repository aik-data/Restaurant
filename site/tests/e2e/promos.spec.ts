/*
 * Customers, the email list and personal promo codes: the thank-you code after
 * a first order and using it at checkout, joining the email list (with its
 * welcome code) and leaving it, and the owners' Promos tab in the kitchen app
 * (promo emails, the welcome and thank-you offers, codes used or not, customers).
 */
import type { Page } from "@playwright/test";
import { WORKER, expect, openTab, placePickupOrder, resetEmails, sentEmails, setNow, test, sure } from "./helpers";

const OWNER = "975310";
const ORIGIN = { "Content-Type": "application/json", Origin: "http://localhost:8788" };
const saved = (page: Page, text: string | RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();
const CODE = /PF-[A-Z0-9]{4}-[A-Z0-9]{4}/;

/** The Worker's 15-minute schedule: sends the promo emails that are due */
const cron = () => fetch(WORKER + "/__cron", { method: "POST" });
const checkCode = async (code: string, email: string) =>
  (await fetch(WORKER + "/pickup/promo", { method: "POST", headers: ORIGIN, body: JSON.stringify({ code, email, items: [{ id: "caesar-salad", qty: 3 }] }) })).json();

/** The kitchen app's Promos tab, signing in with the owner PIN first if this browser isn't signed in yet */
async function ownerPromos(page: Page, signIn = true) {
  await page.goto("kitchen");
  if (signIn) {
    await page.getByLabel("Your name").fill("Mom");
    await page.getByLabel("PIN", { exact: true }).fill(OWNER);
    await page.getByRole("button", { name: "Sign in" }).click();
  }
  await openTab(page, "Promos");
  await expect(page.getByRole("radiogroup", { name: "Show" })).toBeVisible();
}
const show = (page: Page, view: string) => page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: view }).click();

async function addDish(page: Page, name: string, side = "Soup") {
  await page.getByRole("button", { name: `Add ${name}` }).click();
  const sheet = page.getByRole("dialog", { name });
  await sheet.getByRole("radio", { name: side }).check();
  await sheet.getByRole("button", { name: /Add to order/ }).click();
  await expect(sheet).toBeHidden();
}

test("a first order gets a thank-you code a day later; it takes $5 off the next order of $30+, once, for that email only", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  const first = await placePickupOrder({ specials: true });
  expect(first.thanks).toMatchObject({ amount: 5, min: 30, days: 14 });
  await cron();
  expect((await sentEmails()).filter((m) => /\$5 off/.test(m.subject)), "not yet: it goes a day later").toHaveLength(0);

  await setNow(page, "2026-12-02T23:05:00Z"); // Wednesday 3:05 PM
  await cron();
  const thanks = (await sentEmails()).filter((m) => /\$5 off/.test(m.subject));
  expect(thanks).toHaveLength(1);
  expect(thanks[0].subject).toBe("TEST: Thanks, Maria! Here's $5 off your next pickup order");
  expect(thanks[0].to).toEqual(["maria@example.com"]);
  expect(thanks[0].text).toContain("Wednesday, December 16"); // the last day, spelled out
  const code = CODE.exec(thanks[0].text)![0];
  await cron();
  expect((await sentEmails()).filter((m) => /\$5 off/.test(m.subject)), "only once").toHaveLength(1);

  // Someone else can't use it
  const other = await checkCode(code, "friend@example.com");
  expect(other.error).toMatch(/only with the email address it was sent to/);

  // The link in the email fills in the code; it's checked once the email address is in
  await page.goto(`pickup?code=${code}`);
  await expect(page.getByText(/first online order|\$5 off your next/i)).toHaveCount(0); // the offer isn't advertised
  await expect(page.locator("#p-promo")).toHaveValue(code);
  await page.getByRole("tab", { name: "Pasta" }).click();
  await addDish(page, "Bolognese Lasagna");
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  const summary = page.locator("aside").filter({ hasText: "Your order" });
  await expect(summary.getByRole("status").filter({ hasText: code })).toContainText(`${code}: $5 off a pickup order of $30 or more. Good through Wednesday, December 16.`);
  await expect(summary).toContainText("Add $4.00 more to use it.");
  await page.getByRole("button", { name: /Place test order/ }).click();
  await expect(page.locator("form [role=status]").last()).toContainText("Your promo code is for orders of $30 or more. Add $4.00 more, or remove the code.");

  await page.getByRole("tab", { name: "Salads" }).click();
  await page.getByRole("button", { name: "Add Caesar Salad" }).click();
  await expect(summary).toContainText(`Promo ${code}`);
  await expect(summary).toContainText("−$5");
  await page.getByRole("button", { name: /Place test order/ }).click();
  await expect(page.getByRole("heading", { name: "Order P-1002 is in." })).toBeVisible();
  await expect(page.getByRole("status").first()).not.toContainText("first online order"); // not a first order
  const kitchenMail = (await sentEmails()).find((m) => /Pickup order P-1002/.test(m.subject))!;
  expect(kitchenMail.html).toContain(`Promo code ${code}`);

  // Used: it doesn't work again
  expect((await checkCode(code, "maria@example.com")).error).toBe("That promo code has already been used.");
});

test("joining the email list: the footer form, the link to confirm with the welcome code, and the /join page", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await page.goto("");
  const footer = page.getByRole("form", { name: "Join our email list" });
  await footer.scrollIntoViewIfNeeded();
  await expect(page.locator("astro-island").filter({ has: footer })).not.toHaveAttribute("ssr"); // the form is ready
  await expect(footer).toContainText("New here? Join for $5 off your first pickup order of $30 or more.");
  await footer.getByRole("button", { name: "Join" }).click();
  await expect(footer.getByRole("alert")).toHaveText("Please enter a valid email address.");
  await footer.getByLabel("Email").fill("lucy@example.com");
  await footer.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Almost done" })).toContainText("tap the link to confirm, and your $5 off code comes right after");

  const mail = await sentEmails();
  expect(mail).toHaveLength(1);
  expect(mail[0].to).toEqual(["lucy@example.com"]);
  const link = /http:\/\/localhost:8788\/email\?a=confirm[^\s"<)]+/.exec(mail[0].text)![0];
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "You're on the list!" })).toBeVisible();

  // The welcome code: on the page, and by email right away
  const box = page.getByLabel("Your welcome code");
  await expect(box).toContainText("$5 off a pickup order of $30 or more");
  await expect(box).toContainText("Good through Thursday, December 31");
  const welcome = (await sentEmails()).filter((m) => m.to[0] === "lucy@example.com").at(-1)!;
  expect(welcome.subject).toBe("Welcome to Perfetto! Here's $5 off your first order");
  const code = CODE.exec(welcome.text)![0];
  await expect(box).toContainText(code);
  await page.getByRole("link", { name: "Order pickup with your code" }).click();
  await expect(page).toHaveURL(new RegExp(`/pickup\\?code=${code}$`));
  await expect(page.getByLabel("Promo code")).toHaveValue(code);
  expect((await checkCode(code, "lucy@example.com")).discount).toBe(5);

  // The /join page, with a first name
  await page.goto("join");
  await expect(page.getByText("Welcome gift:")).toBeVisible();
  await expect(page.getByText("join and we'll email you a code for $5 off your first pickup order of $30 or more, good for 30 days.")).toBeVisible();
  await page.getByLabel("First name").fill("Rosa");
  await page.locator("#join-email").fill("rosa@example.com");
  await page.getByRole("button", { name: "Join the list" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Almost done" })).toBeVisible();
  const rosa = (await sentEmails()).at(-1)!;
  await page.goto(/http:\/\/localhost:8788\/email\?a=confirm[^\s"<)]+/.exec(rosa.text)![0]);
  await expect(page.getByRole("heading", { name: "You're on the list, Rosa!" })).toBeVisible();

  // A made-up link doesn't work
  await page.goto("email?a=confirm&c=1&t=madeup");
  await expect(page.getByRole("heading", { name: "That didn't work" })).toBeVisible();
});

test("owners: a promo email with a personal code for each person, scheduled for the next closed day, and unsubscribing", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await placePickupOrder({ specials: true });
  await placePickupOrder({ specials: true, name: "Sam Reyes", email: "sam@example.com", phone: "(661) 555-0101", pickupTime: "17:30" });
  await placePickupOrder({ name: "Ann Lee", email: "ann@example.com", phone: "(661) 555-0102", pickupTime: "17:45" }); // didn't tick "Email me Perfetto coupons"
  await ownerPromos(page);

  const everyone = page.getByRole("radio", { name: /Everyone on the list/ });
  await expect(everyone).toBeChecked();
  await expect(page.locator("label").filter({ has: everyone })).toContainText("2");
  await page.getByLabel("Subject").fill("Soup's on");
  await page.getByLabel("Message").fill("Our minestrone is back this week.\n\nSee you soon!");
  await page.getByRole("button", { name: "Tue", exact: true }).click(); // not on Tuesdays
  await expect(page.locator("p").filter({ hasText: /2 people.*each with their own code: \$5 off a pickup order of \$30 or more, good for 14 days after it's sent, on Wednesdays, Thursdays, Fridays and Saturdays/ })).toBeVisible();

  // Every email asks first: "Cancel" sends nothing
  await page.getByRole("button", { name: "Send me a test" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  expect((await sentEmails()).filter((m) => m.subject.includes("Soup's on"))).toHaveLength(0);
  await page.getByRole("button", { name: "Send me a test" }).click();
  await sure(page, "Send yourself a test?");
  await saved(page, `Sent a test of "Soup's on" to the restaurant's inbox`);
  const test1 = (await sentEmails()).filter((m) => m.subject.includes("Soup's on"));
  expect(test1).toHaveLength(1);
  expect(test1[0].text).toContain("PF-TEST-0000");

  await page.getByRole("button", { name: "Schedule for Sunday" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("“Soup's on” goes to: Everyone on the list. Each gets their own code.");
  await sure(page, "Email 2 people on Sunday, December 6, 10 AM?");
  await saved(page, /Scheduled "Soup's on" for Sunday, December 6 at 10 AM, to 2 people, each with their own code/);
  await expect(page.getByLabel("Subject")).toHaveValue(""); // the draft starts over
  const row = page.getByRole("listitem").filter({ hasText: "Soup's on" });
  await expect(row).toContainText("Scheduled for Sun, Dec 6, 10:00 AM · Everyone on the list");
  expect((await sentEmails()).filter((m) => m.subject === "Soup's on")).toHaveLength(0);

  // Sunday 10 AM: one email each, each with its own code
  await setNow(page, "2026-12-06T18:05:00Z");
  await cron();
  const sent = (await sentEmails()).filter((m) => m.subject === "Soup's on");
  expect(sent.map((m) => m.to[0]).sort()).toEqual(["maria@example.com", "sam@example.com"]);
  const codes = sent.map((m) => CODE.exec(m.text)![0]);
  expect(new Set(codes).size).toBe(2);
  expect(sent[0].text).toContain("Wednesdays, Thursdays, Fridays and Saturdays");
  expect(sent[0].text).toContain("Sunday, December 20"); // good for 14 days from Sunday
  const maria = sent.find((m) => m.to[0] === "maria@example.com")!;
  const headers = (maria as unknown as { headers: Record<string, string> }).headers;
  expect(headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");

  await page.reload();
  await expect(page.getByRole("radiogroup", { name: "Show" })).toBeVisible();
  await expect(row).toContainText("Sent to 2 · Everyone on the list");
  await expect(row).toContainText("$5 off codes · 0 used");

  // Sam unsubscribes with the link in the email (it asks first)
  const sam = sent.find((m) => m.to[0] === "sam@example.com")!;
  await page.goto(/http:\/\/localhost:8788\/email\?a=unsubscribe[^\s"<)]+/.exec(sam.text)![0]);
  await expect(page.getByRole("heading", { name: "Unsubscribe from Perfetto emails?" })).toBeVisible();
  await page.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(page.getByRole("heading", { name: "You're unsubscribed" })).toBeVisible();
  // Maria with her mail program's one-click unsubscribe (a POST to the link in the header)
  const oneClick = new URL(/<([^>]+)>/.exec(headers["List-Unsubscribe"])![1]);
  const r = await fetch(WORKER + oneClick.pathname.replace(/^\/api/, "") + oneClick.search, { method: "POST", body: "List-Unsubscribe=One-Click" });
  expect(r.status).toBe(200);

  await ownerPromos(page, false);
  await expect(page.locator("label").filter({ has: page.getByRole("radio", { name: /Everyone on the list/ }) })).toContainText("0");
  await show(page, "Customers");
  await page.getByRole("radio", { name: "Unsubscribed" }).click();
  await expect(page.getByRole("button", { name: /Sam Reyes/ })).toContainText("Unsubscribed");
  await expect(page.getByRole("button", { name: /Maria Lopez/ })).toContainText("Unsubscribed");
});

test("owners: the thank-you offer, every code, and customers (a code for one person, a sign-up link, taking someone off)", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await placePickupOrder({ specials: true });
  await placePickupOrder({ name: "Ann Lee", email: "ann@example.com", phone: "(661) 555-0102", pickupTime: "17:45" });
  await setNow(page, "2026-12-02T23:05:00Z"); // Wednesday: the thank-you codes went out
  await cron();
  const mariaCode = CODE.exec((await sentEmails()).find((m) => m.to[0] === "maria@example.com" && /\$5 off/.test(m.subject))!.text)![0];
  await ownerPromos(page);

  // The thank-you offer: what it is, and how it's doing
  await show(page, "Offers");
  const thanksCard = page.locator("section").filter({ has: page.getByRole("heading", { name: "Thank-you code after a first order" }) });
  const toggle = page.getByRole("switch", { name: /Send the thank-you code/ });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(toggle).toContainText("$5 off orders of $30+, good for 14 days, sent 24 hours after the order");
  await expect(thanksCard.getByRole("definition").first()).toHaveText("2"); // sent: Maria and Ann
  await thanksCard.getByLabel("Dollars off").fill("7");
  await thanksCard.getByRole("button", { name: "Save" }).click();
  await saved(page, /thank-you/i);
  await expect(toggle).toContainText("$7 off orders of $30+");
  await toggle.click();
  await sure(page, "Turn off the thank-you code?");
  await saved(page, /thank-you/i);
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await sure(page, "Turn on the thank-you code?");
  await saved(page, /thank-you/i);

  // The welcome code for joining the list: change it, and the website says so
  const welcomeCard = page.locator("section").filter({ has: page.getByRole("heading", { name: "Welcome code for joining the email list" }) });
  const welcomeToggle = page.getByRole("switch", { name: /Send the welcome code/ });
  await expect(welcomeToggle).toContainText("On: $5 off a first order of $30+, good for 30 days");
  await welcomeCard.getByLabel("Dollars off").fill("6");
  await welcomeCard.getByRole("button", { name: "Save" }).click();
  await saved(page, "Set the welcome code for joining the email list: $6 off a pickup order of $30 or more on a first online order, good for 30 days");
  await expect(welcomeToggle).toContainText("On: $6 off a first order of $30+");
  expect((await (await fetch(WORKER + "/status")).json()).welcome).toEqual({ amount: 6, min: 30, days: 30 });
  await welcomeToggle.click();
  await sure(page, "Turn off the welcome code?");
  await saved(page, "Turned off the welcome code for joining the email list");
  expect((await (await fetch(WORKER + "/status")).json()).welcome).toBeNull();
  await welcomeToggle.click();
  await sure(page, "Turn on the welcome code?");
  await saved(page, /Set the welcome code/);

  // Every code: find one, cancel it (a code ends on its date: there's no extending it)
  await thanksCard.getByRole("button", { name: "See thank-you codes" }).click();
  await expect(page.getByLabel("From")).toHaveValue("thanks");
  await expect(page.getByRole("list", { name: "Codes" }).getByRole("listitem")).toHaveCount(2);
  await page.getByLabel("Search codes").fill("maria");
  const code = page.getByRole("listitem").filter({ hasText: mariaCode });
  await expect(code).toContainText("Not used yet");
  await expect(code).toContainText("$5 off a pickup order of $30 or more · Thank-you · test");
  await expect(code).toContainText("Good through Wed, Dec 16");
  await expect(code.getByRole("button", { name: /Extend/ })).toHaveCount(0);
  await code.getByRole("button", { name: "Cancel code" }).click();
  await sure(page, `Cancel ${mariaCode}?`);
  await saved(page, `Cancelled promo code ${mariaCode}`);
  await expect(code).toContainText("Cancelled");
  expect((await checkCode(mariaCode, "maria@example.com")).error).toMatch(/was cancelled/);

  // Used or not: Ann uses hers, and the list says so, with the order
  const annCode = CODE.exec((await sentEmails()).find((m) => m.to[0] === "ann@example.com" && /\$5 off/.test(m.subject))!.text)![0];
  const annOrder = await placePickupOrder({ name: "Ann Lee", email: "ann@example.com", phone: "(661) 555-0102", pickupTime: "18:00", promo: annCode });
  await page.getByLabel("Search codes").fill("");
  const which = page.getByRole("radiogroup", { name: "Which codes" });
  await which.getByRole("radio", { name: /^Used/ }).click();
  await expect(which.getByRole("radio", { name: /^Used/ })).toHaveAttribute("aria-checked", "true");
  await expect(which.getByRole("radio", { name: /^Used/ })).toContainText("1");
  const used = page.getByRole("list", { name: "Codes" }).getByRole("listitem");
  await expect(used).toHaveCount(1);
  await expect(used).toContainText(annCode);
  await expect(used).toContainText("Used");
  await expect(used).toContainText(`Used on ${annOrder.number} (pickup Wed, Dec 2): $5.00 off a $${annOrder.total.toFixed(2)} order`);
  await expect(used.getByRole("button", { name: "Cancel code" })).toHaveCount(0);
  await which.getByRole("radio", { name: /^Expired or cancelled/ }).click();
  await expect(page.getByRole("list", { name: "Codes" }).getByRole("listitem")).toHaveText([new RegExp(mariaCode)]);
  await which.getByRole("radio", { name: /^Not used yet/ }).click();
  await expect(page.getByText("No codes match.")).toBeVisible();

  // Customers
  await show(page, "Customers");
  await expect(page.getByRole("definition").first()).toHaveText("2");
  const ann = page.getByRole("button", { name: /Ann Lee/ });
  await expect(ann).toContainText("2 orders"); // the second with her thank-you code
  await expect(ann).toContainText("Not on list");
  await ann.click();
  await expect(page.getByText("Gets the thank-you code after a first order, not your promo emails.")).toBeVisible();
  // Her numbers, then everything she's done, newest first
  await expect(page.locator("dl").filter({ hasText: "Spent online" })).toContainText(/Online orders\s*2/);
  await expect(page.locator("dl").filter({ hasText: "Spent online" })).toContainText(/Visits\s*0/);
  await expect(page.locator("dl").filter({ hasText: "Last order" })).toContainText(/Codes\s*Used 1 of \d · saved \$5\.00/);
  const history = page.getByRole("list", { name: "History" });
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await expect(history.getByRole("listitem").first()).toContainText(`Online pickup order · ${annOrder.number} · code −$5.00`);
  await page.getByRole("button", { name: "Make a code for Ann" }).click();
  // 25% off, but never more than $10 off one order
  await page.getByRole("radio", { name: "% off" }).click();
  await page.getByLabel("Percent off").fill("25");
  await page.getByLabel("Most off ($)").fill("10");
  await expect(page.getByText("On a $60 order: $10 off instead of $15.")).toBeVisible();
  await page.getByLabel("Note in the email (optional)").fill("Sorry about the wait on Friday.");
  await expect(page.getByText("25% off a pickup order, up to $10 off, good for 30 days after it's sent. Works once, only with ann@example.com.")).toBeVisible();
  await page.getByRole("button", { name: "Make the code" }).click();
  await sure(page, "Make this code and email it?");
  await saved(page, /Made promo code PF-.+ for Ann Lee: 25% off a pickup order \(up to \$10 off\), good through Friday, January 1 \(emailed\)/);
  const gift = (await sentEmails()).at(-1)!;
  expect(gift.to).toEqual(["ann@example.com"]);
  expect(gift.text).toContain("Sorry about the wait on Friday.");
  expect(gift.text).toContain("25% off a pickup order (up to $10 off)");
  await expect(page.getByRole("listitem").filter({ hasText: CODE.exec(gift.text)![0] }).last()).toContainText("Made by Mom");

  await page.getByRole("button", { name: "Email them a sign-up link" }).click();
  await sure(page, "Email a sign-up link?");
  await saved(page, "Emailed Ann Lee a link to join the email list");
  expect((await sentEmails()).at(-1)!.to).toEqual(["ann@example.com"]);

  const maria = page.getByRole("button", { name: /Maria Lopez/ });
  await maria.click();
  await page.getByRole("button", { name: "Take off the list" }).click();
  await sure(page, "Take Maria Lopez off the email list?");
  await saved(page, "Took Maria Lopez off the email list and offers");
  await expect(maria).toContainText("Unsubscribed");

  // A spreadsheet of everyone
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Download/ }).click();
  expect((await download).suggestedFilename()).toBe("perfetto-customers-2026-12-02.csv");

  // A code for someone who called and isn't in Customers yet
  await page.getByRole("button", { name: "Code for any email" }).click();
  const anyone = page.getByRole("form", { name: "A code for any email" });
  await anyone.getByRole("button", { name: "Make the code" }).click();
  await expect(anyone.getByRole("alert")).toHaveText("Type their email address: the code only works with it.");
  await anyone.getByLabel("Their email").fill("Pat@Example.com");
  await anyone.getByLabel("Their name (optional)").fill("Pat Kim");
  await expect(anyone).toContainText("Works once, only with pat@example.com. They aren't added to the email list.");
  await anyone.getByRole("button", { name: "Make the code" }).click();
  await sure(page, "Make this code and email it?");
  await saved(page, /Made promo code PF-.+ for Pat Kim: \$10 off a pickup order, good through .+ \(emailed\)/);
  expect((await sentEmails()).at(-1)!.to).toEqual(["pat@example.com"]);
  const pat = page.getByRole("button", { name: /Pat Kim/ });
  await expect(pat).toContainText("No online orders yet");
  await expect(pat).toContainText("Not on list");

  // Signed up, no order yet: not Pat (not on the list), not Ann or Maria (they ordered)
  await page.getByRole("radio", { name: "Not ordered yet" }).click();
  await expect(page.getByText("Signed up for the email list but haven't placed an online pickup order yet.")).toBeVisible();
  await expect(pat).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Ann Lee/ })).toHaveCount(0);
});
