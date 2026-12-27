/* The kitchen app's confirmation pop-up (site/src/lib/kitchen-notice.js): what its title says happened */
import { test } from "node:test";
import assert from "node:assert/strict";
import { savedNotice } from "../../src/lib/kitchen-notice.js";

test("the pop-up says an email went out only when it did", () => {
  const title = (t) => savedNotice(t).title;
  for (const t of [
    "Emailed gift card PF-…-W4HT to ana@example.com", 'Sent "Soup\'s on" to 12 people', 'Sent a test of "Hi" to the restaurant\'s inbox',
    "Added reservation R-1001: Ana, 4 guests, and emailed them", "Emailed the December 1–15 hours to books@example.com",
    "Made promo code PF-AAAA-BBBB for Ana: $5 off (emailed)", "Sold a $50 gift card at the counter PF-…-W4HT to Ana. Emailed to ana@example.com.",
  ]) assert.equal(title(t), "Email sent", t);
  assert.equal(title('Scheduled "Hi" for Sunday, December 27 at 10 AM, to 3 people'), "Email scheduled");
  for (const t of ['Sent "Hi" to 3 people (they go out after the dinner rush)', 'Sent "Hi" to 90 people (85 sent, the rest go out as the daily email limit allows)', "Made promo code X for Ana (emails after the dinner rush)", 'Sent "Hi" to 3 people (0 sent so far)'])
    assert.equal(title(t), "Email waiting to go out", t);
  assert.equal(title("Confirmed Ana's request. The email didn't go out: call them"), "Saved, but the email didn't go out");
  for (const t of ["", "Set tonight's soup to Minestrone", 'Set the notice "We emailed everyone"', "Made promo code X for Ana (not emailed: read it to them)", 'Stopped "Emailed" (3 not sent)'])
    assert.equal(title(t), "Saved", t);
  assert.deepEqual(savedNotice("Tables 8 + 9: sent to the kitchen"), { title: "Tables 8 + 9: sent to the kitchen", text: "", email: false, warn: false });
});
