/*
 * Gift cards: the rules the website and the Worker share (worker/src/giftcards.js).
 * ------------------------------------------------------------
 * A card's code is "PF-" and 12 characters in groups of 4 (PF-7KQ9-M2XD-W4HT):
 * 60 random bits, from letters and digits that can't be mistaken for each other
 * (no 0/O or 1/I). Typed in any case, with or without the dashes or the "PF".
 */

/** The amounts offered on the gift card page; any whole amount from MIN to MAX also works */
export const GIFT_AMOUNTS = [25, 50, 100];
export const GIFT_MIN = 10;
export const GIFT_MAX = 500;
/** California: a card with less than $10 left can be cashed out on request */
export const CASH_OUT_UNDER = 10;
/** How far ahead a gift can be scheduled to arrive */
export const SEND_DAYS_MAX = 365;

export const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // 32: five bits each

/** "pf 7kq9-m2xd w4ht" -> "PF-7KQ9-M2XD-W4HT"; "" if it can't be a code */
export function normalizeCode(raw) {
  let s = String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (s.length === 14 && s.startsWith("PF")) s = s.slice(2);
  if (s.length !== 12 || [...s].some((c) => !CODE_ALPHABET.includes(c))) return "";
  return `PF-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

/** The end of a code, for receipts and the kitchen app: "PF-…-W4HT" */
export const codeEnd = (code) => `PF-…-${String(code).slice(-4)}`;

/** A whole-dollar amount a card can be bought for, or null */
export function giftAmount(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= GIFT_MIN && n <= GIFT_MAX ? n : null;
}

const cents = (n) => Math.round(Number(n || 0) * 100);

/**
 * How a gift card's balance pays for an online order (pickupTotals' totals; rate: the
 * tax rate as a fraction). Returns null with no balance, or
 *   { gift, food, tax, pay, covers }   in dollars:
 *   gift   what comes off the card
 *   food   the part of the food (after any promo) it pays for, before tax
 *   tax    the tax on that part
 *   pay    what's left for the customer's card
 *   covers "all"   the card pays for everything (tip and delivery too): nothing to pay
 *          "food"  the food and tax; the tip and delivery go on the customer's card
 *          "part"  part of the food: the rest of the food, its tax, tip and delivery go on the card
 * The card pays for food the way a promo does, before tax (the tax on what it pays for
 * comes off the card too), so what's charged to the customer's card adds up the same as
 * the order would without it.
 */
export function giftSplit(totals, balance, rate) {
  const B = cents(balance), T = cents(totals.total), F = cents(totals.subtotal) - cents(totals.discount), tax = cents(totals.tax);
  if (!(B > 0) || !(T > 0)) return null;
  if (B >= T) return { gift: T / 100, food: F / 100, tax: tax / 100, pay: 0, covers: "all" };
  if (B >= F + tax) return { gift: (F + tax) / 100, food: F / 100, tax: tax / 100, pay: (T - F - tax) / 100, covers: "food" };
  const taxOn = (x) => Math.round(x * rate);
  let x = Math.min(F, Math.floor(B / (1 + rate)));
  while (x > 0 && x + taxOn(x) > B) x--;
  while (x + 1 < F && x + 1 + taxOn(x + 1) <= B) x++;
  if (x <= 0) return null;
  const g = x + taxOn(x);
  return { gift: g / 100, food: x / 100, tax: (g - x) / 100, pay: (T - g) / 100, covers: "part" };
}

/** The fine print, on the gift card page and in its email (California: no expiry or fees; cash only where the law requires) */
export const GIFT_TERMS = "No expiration date and no fees. Not redeemable for cash except as required by law. Keep the code safe: anyone who has it can use it. Lost the email? We can find your card by your name or email.";

/** The owners' bonus offer ("for every $50, get a $10 bonus card"): its limits */
export const BONUS_SPEND_MIN = 25;
export const BONUS_MAX = 100;
/** The gift card page's link in promo emails (?offer=list): it shows an offer that's only for the email list */
export const LIST_OFFER = "list";

/**
 * The bonus card a purchase gets: the offer { on, spend, bonus, until } (until: the last day,
 * "" for none), the card's amount and today's date. Every full `spend` earns `bonus`, on one
 * bonus card: at $10 for every $50, $100 gets $20 and $120 gets $20. 0 when it doesn't qualify.
 */
export function bonusFor(offer, amount, today) {
  if (!offer || !offer.on || !(offer.bonus > 0) || !(offer.spend > 0)) return 0;
  if (offer.until && today > offer.until) return 0;
  return Math.floor(Number(amount) / offer.spend) * offer.bonus;
}

const dateWords = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** When a card with dates works: "January 1, 2027 to January 31, 2027"; "" for one without dates */
export function goodDates(from, through) {
  if (from && through) return `${dateWords(from)} to ${dateWords(through)}`;
  return through ? `through ${dateWords(through)}` : from ? `from ${dateWords(from)} on` : "";
}

/** Why a card with dates (a bonus card: only free cards have them) can't be used that day; "" if it can */
export function outsideDates(from, through, day) {
  if (from && day < from) return `This bonus card can be used starting ${dateWords(from)}.`;
  if (through && day > through) return `This bonus card expired on ${dateWords(through)}.`;
  return "";
}

/** The fine print on a bonus card with a last day (a free card may expire; one that's paid for can't) */
export const BONUS_TERMS = "A free bonus card, given with a gift card purchase. It can't be used after its expiration date and isn't redeemable for cash. The gift card you bought never expires. Keep the code safe: anyone who has it can use it.";
