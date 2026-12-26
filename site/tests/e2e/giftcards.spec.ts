/*
 * Gift cards against the test Worker (tests/server.mjs): buying one on /gift-cards (test mode,
 * and live on the fake Clover's page), the balance check, paying for a pickup order with one,
 * and the kitchen app's Gift cards tab (selling one at the counter, taking a check off one).
 */
import type { Page } from "@playwright/test";
import { WORKER, expect, openSection, openTab, placePickupOrder, resetEmails, sentEmails, setNow, sure as yes, test } from "./helpers";

const OWNER = "975310";
const live = () => fetch(WORKER + "/__mode", { method: "POST", body: JSON.stringify({ mode: "live" }) });
const codeIn = (text: string) => /PF-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(text)?.[0] ?? "";
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Kitchen app" }).getByRole("button", { name: new RegExp(`^${name}`) });

async function signIn(page: Page) {
  await page.goto("kitchen");
  await page.getByLabel("Your name").fill("Mom");
  await page.getByLabel("PIN", { exact: true }).fill(OWNER);
  await page.getByRole("button", { name: "Sign in" }).click();
  await openTab(page, "Orders"); // the owners start on Home
  await expect(page.getByText("Taking online orders")).toBeVisible();
}

test("the header and the home page lead to the gift cards", async ({ page }) => {
  await page.goto("");
  const home = page.locator("#gift-cards");
  await home.scrollIntoViewIfNeeded();
  await expect(home.getByRole("heading", { name: "Give dinner at Perfetto." })).toBeVisible();
  await expect(home.getByRole("link", { name: "Check a balance" })).toHaveAttribute("href", /gift-cards#balance$/);
  await page.evaluate(() => window.scrollTo(0, 0));
  // Phones: in the menu that opens from the header
  const phone = await page.getByRole("button", { name: "Open menu" }).isVisible();
  if (phone) await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("navigation", { name: phone ? "Mobile" : "Main" }).getByRole("link", { name: "Gift cards" }).click();
  await expect(page).toHaveURL(/gift-cards$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Gift cards");
});

test("buying a gift card for someone (test mode), then checking its balance", async ({ page }) => {
  await resetEmails();
  await page.goto("gift-cards");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Gift cards");
  await expect(page.getByText("Use it dining in, or for pickup orders on our website.")).toBeVisible();
  await page.getByRole("radio", { name: "$100" }).click();
  await page.getByLabel("Their name").fill("Luis Ruiz");
  await page.getByLabel("Their email").fill("luis@example.com");
  await page.getByLabel(/A message/).fill("Happy birthday!");
  await page.getByLabel("Your name").fill("Ana Ruiz");
  await page.getByLabel("Your email").fill("ana@example.com");
  await page.getByLabel("Email me Perfetto coupons and important updates (unsubscribe anytime)").check();
  await page.getByRole("button", { name: "Pay $100" }).click();
  await expect(page.getByRole("heading", { name: /Grazie/ })).toBeVisible();
  await expect(page.getByText(/is on its way to Luis Ruiz \(luis@example\.com\)/)).toBeVisible();

  const emails = await sentEmails();
  const card = emails.find((m) => m.to[0] === "luis@example.com")!;
  expect(card.subject).toMatch(/Ana sent you a Perfetto gift card/);
  expect(card.html).toContain("/email/gift-card.gif");
  expect(card.text).toContain("Pickup orders: enter it at checkout");
  expect(card.text).not.toMatch(/deliver/i); // delivery isn't on the live site yet
  const code = codeIn(card.text);
  expect(code).not.toBe("");
  expect(emails.find((m) => m.to[0] === "ana@example.com")?.subject).toMatch(/gift card for Luis Ruiz/);

  // The animation the email shows is on the site
  const gif = await page.request.get("email/gift-card.gif");
  expect(gif.status()).toBe(200);
  expect(gif.headers()["content-type"]).toContain("image/gif");

  await page.goto("gift-cards#balance");
  await page.getByLabel("Gift card code").fill(code.toLowerCase().replace(/-/g, " "));
  await page.getByRole("button", { name: "Check balance" }).click();
  await expect(page.getByText("$100.00")).toBeVisible();
  await page.getByLabel("Gift card code").fill("PF-2222-3333-4444");
  await page.getByRole("button", { name: "Check balance" }).click();
  await expect(page.getByRole("alert")).toContainText("couldn't find that gift card");
});

test("live: buying a gift card on Clover's page; the card is emailed once it's paid", async ({ page }) => {
  await resetEmails();
  await live();
  await page.goto("gift-cards");
  await page.getByRole("radio", { name: "Me", exact: true }).click();
  await page.getByRole("radio", { name: "Other" }).click();
  await page.getByRole("textbox", { name: /^Amount/ }).fill("35");
  await page.getByLabel("Your name").fill("Ana Ruiz");
  await page.getByLabel("Your email").fill("ana@example.com");
  await page.getByRole("button", { name: "Pay $35" }).click();
  await expect(page.getByRole("heading", { name: "Fake Clover checkout" })).toBeVisible();
  expect(await sentEmails()).toHaveLength(0);
  await page.getByRole("button", { name: "Pay" }).click();
  await expect(page.getByRole("heading", { name: /Grazie/ })).toBeVisible();
  await expect(page.getByText(/\$35 gift card is on its way to ana@example\.com/)).toBeVisible();
  await expect.poll(async () => (await sentEmails()).length).toBe(1);
});

test("kitchen: sell a card at the counter, pay for a pickup order with it, take a dine-in check off the rest", async ({ page }) => {
  await resetEmails();
  await live();
  await setNow(page);
  await signIn(page);
  await openTab(page, "Gift");
  await page.getByRole("button", { name: "$50", exact: true }).click();
  const sold = page.getByRole("button", { name: /Sold: make a \$50 card/ });
  await expect(sold).toBeDisabled(); // the customer's name first
  await page.getByLabel("Customer's name").fill("Maria Lopez");
  await sold.click();
  // Asked first; Go back changes nothing
  const sure = page.getByRole("dialog", { name: "Make a $50.00 gift card?" });
  await expect(sure).toContainText("A $50.00 card for Maria Lopez. Only if Clover already took the $50.00 payment");
  await sure.getByRole("button", { name: "Go back" }).click();
  await expect(sure).toBeHidden();
  await sold.click();
  await sure.getByRole("button", { name: "Yes, make it" }).click();
  await expect(sure).toBeHidden();
  const shown = page.locator(".select-all");
  await expect(shown).toHaveText(/PF-/);
  const code = (await shown.textContent())!.trim();
  // The card itself, to print and fold into an envelope: what it's worth, and its code
  await expect(page.getByRole("heading", { name: "The new gift card" })).toBeVisible();
  await page.evaluate(() => { window.print = () => { document.title = document.querySelector("#print-pages")?.textContent ?? ""; }; });
  await page.getByRole("button", { name: "Print the card" }).click();
  await expect(page).toHaveTitle(new RegExp(`\\$50.*${code}`));

  // A pickup order: one Caesar salad, no tip ($14 + $1.16 tax), all on the gift card
  await page.goto("pickup");
  await page.getByRole("tab", { name: "Salads" }).click();
  await page.getByRole("button", { name: "Add Caesar Salad" }).click();
  await page.getByRole("button", { name: "No tip", exact: true }).click();
  await page.getByLabel("When would you like it?").selectOption("17:15");
  await page.locator("#p-name").fill("Maria Lopez");
  await page.locator("#p-phone").fill("(661) 555-0100");
  await page.locator("#p-email").fill("maria@example.com");
  await page.getByRole("button", { name: "Have a gift card?" }).click();
  await page.locator("#p-gift").fill(code);
  await page.getByRole("button", { name: "Apply" }).last().click();
  await expect(page.getByText(/\$50\.00 on it\. It pays \$15\.16, and \$34\.84 stays on it/)).toBeVisible();
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.getByText("Paid with your gift card.")).toBeVisible();

  // Dining in: $30 and a $4.84 tip use the rest
  await page.goto("kitchen#gifts");
  // A wrong code just says so; the right one opens the card over the page
  await page.locator("#gc-code").fill("PF-2222-3333-4444");
  await page.getByRole("button", { name: "Look up" }).click();
  await expect(page.getByText("No gift card has that code. Check it and try again.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.locator("#gc-code").fill(code);
  await page.getByRole("button", { name: "Look up" }).click();
  const looked = page.getByRole("dialog", { name: `Gift card PF-…-${code.slice(-4)}` });
  await expect(looked.getByText("$34.84").first()).toBeVisible();
  await looked.locator("#gc-amount").fill("30");
  await looked.locator("#gc-tip").fill("4.84");
  await looked.getByRole("button", { name: "Take $34.84 off the card" }).click();
  await yes(page, "Take $34.84 off this gift card?");
  await expect(page.getByText(/Close the check on Clover with External Gift Card/)).toBeVisible();
  await expect(looked.getByText("$0.00").first()).toBeVisible();
  await looked.getByRole("button", { name: "Close" }).click();

  // A code tapped in Today's list opens its card over the page
  const last4 = code.slice(-4);
  const today = page.locator("section").filter({ has: page.getByRole("heading", { name: "Today" }) });
  await expect(today).toContainText("Starts fresh each day at midnight");
  await today.getByRole("button", { name: `Open gift card PF-…-${last4}` }).first().click();
  const popup = page.getByRole("dialog", { name: `Gift card PF-…-${last4}` });
  await expect(popup).toBeVisible();
  await expect(popup).toContainText("Dining in");
  await popup.getByRole("button", { name: "Close" }).click();
  await expect(popup).toBeHidden();
  // All activity: everything on every card, by kind
  await openSection(page, "All cards");
  const activity = page.locator("section").filter({ has: page.getByRole("heading", { name: "All activity" }) });
  await activity.getByRole("radio", { name: "Sold" }).click();
  await expect(activity.getByRole("radio", { name: "Sold" })).toHaveAttribute("aria-checked", "true");
  await expect(activity.getByRole("button", { name: `Open gift card PF-…-${last4}` })).toBeVisible();
  await expect(activity).not.toContainText("Dining in");
  // All gift cards, by the tile tapped: this one is used up
  const which = page.getByRole("group", { name: "Which cards" });
  const all = page.locator("section").filter({ has: page.getByRole("heading", { name: "All gift cards" }) });
  await expect(all.getByText(`PF-…-${last4}`)).toHaveCount(0);
  await which.getByRole("button", { name: /^Used up/ }).click();
  await expect(all.getByText(`PF-…-${last4}`)).toBeVisible();
  await all.getByLabel("Search gift cards").fill("maria");
  await all.getByRole("button", { name: "Search", exact: true }).click();
  await expect(all).toContainText("1 found for “maria”");
  await expect(all.getByText(`PF-…-${last4}`)).toBeVisible();
  await all.getByLabel("Search gift cards").fill("zzz");
  await all.getByRole("button", { name: "Search", exact: true }).click();
  await expect(all).toContainText("No gift cards match “zzz”.");
  // Sold and used, month by month
  await expect(page.locator("section").filter({ has: page.getByRole("heading", { name: "Sold and used" }) })).toContainText("$50");
  // Yesterday
  await openSection(page, "Use or sell");
  await today.getByRole("button", { name: "The day before" }).click();
  await expect(page.getByText("Nothing on gift cards that day.")).toBeVisible();
});

test("kitchen: void and refund a card bought online, after two confirmations", async ({ page }) => {
  await resetEmails();
  await page.goto("gift-cards");
  await page.getByRole("radio", { name: "$25" }).click();
  await page.getByRole("radio", { name: "Me", exact: true }).click();
  await page.getByLabel("Your name").fill("Ana Ruiz");
  await page.getByLabel("Your email").fill("ana@example.com");
  await page.getByRole("button", { name: "Pay $25" }).click();
  await expect(page.getByRole("heading", { name: /Grazie/ })).toBeVisible();
  const code = codeIn((await sentEmails()).find((m) => m.to[0] === "ana@example.com")!.text);

  // A fixed afternoon, like the other kitchen tests: signIn waits for "Taking online orders",
  // which isn't there after online ordering closes for the night
  await setNow(page);
  await signIn(page);
  await openTab(page, "Gift");
  await page.locator("#gc-code").fill(code);
  await page.getByRole("button", { name: "Look up" }).click();
  const card = page.getByRole("dialog", { name: `Gift card PF-…-${code.slice(-4)}` });
  await card.getByRole("button", { name: "Void and refund $25.00…" }).click();
  // First: why
  const first = page.getByRole("dialog", { name: `Refund gift card PF-…-${code.slice(-4)}?` });
  await expect(first).toContainText("the $25.00 left on it goes back to Ana Ruiz's card through Clover");
  await expect(first.getByRole("button", { name: "Next" })).toBeDisabled();
  await first.getByLabel("Why refund it?").fill("Bought by mistake");
  await first.getByRole("button", { name: "Next" }).click();
  // Then: are you sure (No keeps it)
  const sure = page.getByRole("dialog", { name: "Are you sure?" });
  await expect(sure).toContainText("Refund $25.00 to Ana Ruiz (ana@example.com) and void gift card");
  await expect(sure).toContainText("This can't be undone");
  await sure.getByRole("button", { name: "No, keep it" }).click();
  await expect(sure).toBeHidden();
  await expect(card).toContainText("left");
  await card.getByRole("button", { name: "Void and refund $25.00…" }).click();
  await first.getByLabel("Why refund it?").fill("Bought by mistake");
  await first.getByRole("button", { name: "Next" }).click();
  await sure.getByRole("button", { name: "Yes, refund $25.00" }).click();
  await expect(page.getByText(/Refunded \$25 to Ana Ruiz's card for gift card/)).toBeVisible();
  await expect(card).toContainText("refunded $25.00");
  await expect(card).toContainText("Refunded to their card");
  await expect(card.getByRole("button", { name: /Void and refund/ })).toHaveCount(0);
});

test("the owners' bonus offer: turned on in the kitchen app, shown on the gift card page, a bonus card with a $100 card", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await openTab(page, "Gift", "Bonus offer");
  const offer = page.locator("section").filter({ has: page.getByRole("heading", { name: "Bonus offer" }) });
  await offer.getByLabel("For every ($)").fill("100");
  await offer.getByLabel("Bonus ($)").fill("20");
  await offer.getByRole("button", { name: "Turn it on" }).click();
  await yes(page, "Turn on this bonus offer?");
  await expect(page.getByRole("status").filter({ hasText: "Gift card bonus on" })).toBeVisible();
  await expect(offer.getByRole("button", { name: "Turn it off" })).toBeVisible();

  await page.goto("gift-cards");
  await expect(page.getByText(/Bonus:.*get a \$20 bonus for every \$100/)).toBeVisible();
  await expect(page.getByText("Plus a $20 bonus card for you")).toHaveCount(0); // $50 is chosen
  await page.getByRole("radio", { name: "$100" }).click();
  await expect(page.getByText("Plus a $20 bonus card for you")).toBeVisible();
  await page.getByRole("radio", { name: "Me", exact: true }).click();
  await page.getByLabel("Your name").fill("Ana Ruiz");
  await page.getByLabel("Your email").fill("ana@example.com");
  await page.getByRole("button", { name: "Pay $100" }).click();
  await expect(page.getByText(/Plus a \$20 bonus card, just for you/)).toBeVisible();
  const bonus = (await sentEmails()).find((m) => /bonus card/.test(m.subject))!;
  expect(bonus.to).toEqual(["ana@example.com"]);
  expect(codeIn(bonus.text)).not.toBe("");
  expect(bonus.text).toContain("No expiration date and no fees");

  // Turned off: gone from the page
  await page.goto("kitchen");
  await openTab(page, "Gift", "Bonus offer");
  await page.locator("section").filter({ has: page.getByRole("heading", { name: "Bonus offer" }) }).getByRole("button", { name: "Turn it off" }).click();
  await yes(page, "Turn off the bonus offer?");
  await expect(page.getByRole("status").filter({ hasText: "Turned off the gift card bonus" })).toBeVisible();
  await page.goto("gift-cards");
  await expect(page.getByRole("heading", { name: "Choose an amount" })).toBeVisible();
  await expect(page.getByText(/Bonus:/)).toHaveCount(0);
});

test("a bonus for the email list: set in the kitchen app with the card's dates, shown only with the email's link, refused for another address", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await openTab(page, "Gift", "Bonus offer");
  const offer = page.locator("section").filter({ has: page.getByRole("heading", { name: "Bonus offer" }) });
  await offer.getByLabel("For every ($)").fill("50");
  await offer.getByLabel("Bonus ($)").fill("10");
  await expect(offer.getByText("$50 gets $10, $100 gets $20, $150 gets $30, on one bonus card.")).toBeVisible();
  await offer.getByLabel("Last day of the offer").fill("2026-12-24");
  await offer.getByLabel("First day").fill("2027-01-01");
  await offer.getByLabel("Expires after").fill("2027-01-31");
  await offer.getByRole("radio", { name: "Email list only" }).click();
  await offer.getByRole("button", { name: "Turn it on" }).click();
  await yes(page, "Turn on this bonus offer?");
  await expect(offer.getByText(/On for the email list: \$10\.00 bonus for every \$50\.00/)).toBeVisible();
  await expect(offer.getByText(/gift-cards\?offer=list/)).toBeVisible();

  await page.goto("gift-cards");
  await expect(page.getByRole("heading", { name: "Choose an amount" })).toBeVisible();
  await expect(page.getByText("For our email list:")).toHaveCount(0);
  await page.goto("gift-cards?offer=list");
  await expect(page.getByText(/For our email list:.*get a \$10 bonus for every \$50/)).toBeVisible();
  await expect(page.getByText(/can be used January 1, 2027 to January 31, 2027/)).toBeVisible();
  await page.getByRole("radio", { name: "$100" }).click();
  await expect(page.getByText("Plus a $20 bonus card for you")).toBeVisible();
  await page.getByRole("radio", { name: "Me", exact: true }).click();
  await page.getByLabel("Your name").fill("Stranger");
  await page.getByLabel("Your email").fill("stranger@example.com");
  await page.getByRole("button", { name: "Pay $100" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "isn't on it" })).toBeVisible();
  await page.getByRole("button", { name: "Buy it without the bonus" }).click();
  await expect(page.getByText("Grazie!")).toBeVisible();
  await expect(page.getByText(/bonus card, just for you/)).toHaveCount(0);
});

test("a pop-up confirms an email from inside the card's window, and stays until OK; a save's goes by itself", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await signIn(page);
  await openTab(page, "Gift");
  await page.getByLabel("Customer's name").fill("Ana Ruiz");
  await page.getByRole("button", { name: /Sold: make a \$50 card/ }).click();
  await page.getByRole("button", { name: "Yes, make it" }).click();
  const pop = page.getByRole("status").filter({ hasText: "Sold a $50" });
  await expect(pop.getByText("Saved", { exact: true })).toBeVisible();
  await pop.getByRole("button", { name: "OK, close this message" }).click();
  await expect(pop).toHaveCount(0);

  await page.getByRole("button", { name: /^Open gift card/ }).first().click();
  const card = page.getByRole("dialog");
  await card.getByLabel("Email address").fill("ana@example.com");
  await card.getByRole("button", { name: "Email it" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("The code goes to ana@example.com right away.");
  await page.keyboard.press("Escape"); // closes only the question: nothing is sent, and the card stays open
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Email it" }).click();
  await yes(page, "Email this gift card?");
  const sent = page.getByRole("status").filter({ hasText: "Email sent" });
  await expect(sent).toContainText("to ana@example.com");
  // In front of the open window: a tap where its button is reaches it (it was hidden behind before)
  const ok = sent.getByRole("button", { name: "OK, close this message" });
  await ok.click({ trial: true });
  await page.clock.runFor(30_000);
  await expect(sent).toBeVisible();
  await ok.click();
  await expect(sent).toHaveCount(0);
  await expect(card).toBeVisible();
});

test("resetting the bonus offer: a simple question, until people were emailed about one that's still on", async ({ page }) => {
  await resetEmails();
  await setNow(page);
  await placePickupOrder({ specials: true }); // Maria joins the email list
  await signIn(page);
  await openTab(page, "Gift", "Bonus offer");
  const offer = page.locator("section").filter({ has: page.getByRole("heading", { name: "Bonus offer" }) });
  const ask = page.getByRole("alertdialog");
  const reset = offer.getByRole("button", { name: "Reset the offer" });
  const turnOn = async () => {
    await offer.getByLabel("For every ($)").fill("100");
    await offer.getByLabel("Bonus ($)").fill("20");
    await offer.getByLabel("Last day of the offer").fill("2026-12-24");
    await offer.getByRole("button", { name: "Turn it on" }).click();
    await yes(page, "Turn on this bonus offer?");
    await expect(page.getByRole("status").filter({ hasText: "Gift card bonus on" })).toBeVisible();
  };
  await expect(reset).toHaveCount(0); // nothing to reset yet

  // On, but nobody was emailed: one plain question, and the form is back to the start
  await turnOn();
  await expect(offer).toContainText("No email has gone out about this offer.");
  await reset.click();
  await expect(ask.getByRole("checkbox")).toHaveCount(0);
  await yes(page, "Reset a bonus that's on now?");
  await expect(page.getByRole("status").filter({ hasText: "Reset the gift card bonus offer" })).toBeVisible();
  await expect(offer.getByLabel("Last day of the offer")).toHaveValue("");
  await expect(offer.getByLabel("For every ($)")).toHaveValue("50");
  await expect(reset).toHaveCount(0);

  // On again, and emailed: the question stays put, says who was promised it, and needs a tick
  await turnOn();
  await openTab(page, "Promos");
  await page.getByLabel("Subject").fill("A gift for you");
  await page.getByLabel("Message", { exact: true }).fill("Give Perfetto this year.");
  await page.getByRole("radio", { name: /Gift card bonus/ }).click();
  await page.getByRole("radio", { name: /Right now/ }).click();
  await page.getByRole("button", { name: /^Send/ }).last().click();
  await expect(ask).toContainText("With the gift card bonus.");
  await yes(page, "Email 1 person right now?");
  await expect(page.getByRole("status").filter({ hasText: /Sent "A gift for you" to 1 person/ })).toBeVisible();
  await page.getByRole("button", { name: "OK, close this message" }).click(); // about an email: it stays until OK
  await openTab(page, "Gift", "Bonus offer");
  await expect(offer).toContainText("Emailed to 1 person, last on");
  await reset.click();
  await expect(ask).toContainText("This changes a promotion that's running now. You emailed 1 person about the $20.00 bonus for every $100.00, good through Thu, Dec 24.");
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  await expect(ask).toBeVisible();
  const reallyYes = ask.getByRole("button", { name: "Yes, reset it" });
  await expect(reallyYes).toBeDisabled();
  await ask.getByRole("button", { name: "Keep the offer" }).click();
  await expect(offer).toContainText("On: $20.00 bonus for every $100.00");
  await reset.click();
  await ask.getByRole("checkbox").check();
  await reallyYes.click();
  await expect(page.getByRole("status").filter({ hasText: "Reset the gift card bonus offer (it was $20 for every $100, and still on)" })).toBeVisible();

  // One that's over, though emailed about: the plain question
  await turnOn();
  await setNow(page, "2026-12-26T01:00:00Z");
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(offer).toContainText("Ended Thu, Dec 24.");
  await reset.click();
  await yes(page, "Reset the bonus offer?");
  await expect(offer).toContainText("Off: gift cards are sold without a bonus.");
});
