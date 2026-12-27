/*
 * Clover: card payments for online pickup orders, and the restaurant's in-store sales.
 * ------------------------------------------------------------
 * Secrets, set in the Cloudflare dashboard (perfetto-catering → Settings →
 * Variables and Secrets), never in this repo:
 *   CLOVER_MERCHANT_ID     the restaurant's Clover merchant ID
 *   CLOVER_ECOMM_KEY       the private Ecommerce API token ("Hosted Checkout" type):
 *                          opens Clover's payment page and refunds a payment
 *   CLOVER_API_TOKEN       a merchant API token: reads the tax rate and payments,
 *                          names the order in Clover and prints it
 *   CLOVER_WEBHOOK_SECRET  the signing secret from Clover's Hosted Checkout settings,
 *                          which proves a payment notice came from Clover
 *
 * How a payment goes (pickup-orders.js):
 *   1. "Place order" asks Clover for a payment page (Hosted Checkout) with the
 *      dishes, the 8.25% tax and the tip; the customer pays there.
 *   2. Clover posts a payment notice to /clover/webhook. The Worker checks its
 *      signature and asks Clover about the payment itself, and only then saves
 *      the order, emails it and prints it on the restaurant's order printer.
 *      If the notice doesn't come (or its signature doesn't match), the Worker
 *      finds the payment among Clover's recent orders instead (findCheckoutPayment):
 *      while the customer waits on the page back from Clover, and every minute.
 *   3. Cancelling a paid order in the kitchen app refunds it.
 * An order with nothing to pay (a promo code covered it all) never goes to Clover's
 * payment page: the Worker makes the order in Clover itself (createFreeOrder) and
 * prints it, so it still reaches the order printer.
 *
 * Clover's addresses (CLOVER_API_BASE and CLOVER_ECOMM_BASE are only set by the tests).
 * Docs: docs.clover.com → Hosted Checkout, Ecommerce refunds, Print orders with the REST API.
 */
import { TIME_ZONE } from "./shared.js";
import { optionsText } from "../../site/src/lib/pickup.js";

const api = (env) => env.CLOVER_API_BASE || "https://api.clover.com";
const ecomm = (env) => env.CLOVER_ECOMM_BASE || "https://scl.clover.com";
const AGENT = "PerfettoWebsite/1.0";

/** Can the website take card payments? (The webhook secret is checked separately.) */
export const cloverReady = (env) => !!(env.CLOVER_MERCHANT_ID && env.CLOVER_ECOMM_KEY && env.CLOVER_API_TOKEN);

export class CloverError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

const cents = (n) => Math.round(Number(n || 0) * 100);

/** Clover's error text, short enough for a log line or the owners' screen */
async function errorText(res) {
  const raw = await res.text().catch(() => "");
  let msg = raw;
  try {
    const j = JSON.parse(raw);
    msg = j?.error?.message || j?.message || j?.error?.code || (typeof j?.error === "string" ? j.error : "") || raw;
  } catch { /* not JSON */ }
  return `Clover ${res.status}${msg ? `: ${String(msg).replace(/\s+/g, " ").slice(0, 160)}` : ""}`;
}

const RETRY_MS = 1000; // Clover asks apps to wait a second after "Too Many Requests"

/** The merchant API (orders, payments, tax rates, printing), with the merchant API token */
async function rest(env, method, path, body) {
  const send = () => fetch(`${api(env)}/v3/merchants/${encodeURIComponent(env.CLOVER_MERCHANT_ID)}${path}`, {
    method,
    headers: { Authorization: `Bearer ${env.CLOVER_API_TOKEN}`, Accept: "application/json", "User-Agent": AGENT, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let res = await send();
  // Clover limits how fast an app may ask ("Too Many Requests"): a read waits a moment and tries once more
  if (method === "GET" && (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504)) {
    const wait = Math.min(Number(res.headers.get("Retry-After")) * 1000 || RETRY_MS, 3000);
    await res.text().catch(() => "");
    await new Promise((r) => setTimeout(r, wait));
    res = await send();
  }
  if (!res.ok) throw new CloverError(await errorText(res), res.status);
  if (res.status === 204) return {};
  const text = await res.text();
  return text ? JSON.parse(text) : {};
}

/* ---------- the tax rate ---------- */

let taxCache = null; // { key, at, value }: Clover's tax rate, looked up once an hour
export const _clearTaxCache = () => { taxCache = null; }; // for the tests

/**
 * Clover's own tax rate matching the website's (8.25%): Hosted Checkout needs its
 * id on every taxed line. rate is a fraction (0.0825); Clover writes 8.25% as 825000.
 */
export async function taxRateFor(env, rate, now = Date.now()) {
  const want = Math.round(rate * 1e7);
  const key = `${env.CLOVER_MERCHANT_ID}:${want}`;
  if (taxCache && taxCache.key === key && now - taxCache.at < 3600e3) return taxCache.value;
  const list = (await rest(env, "GET", "/tax_rates?limit=100")).elements || [];
  const same = list.filter((t) => Number(t.rate) === want && !t.deletedTime);
  const t = same.find((x) => x.isDefault) || same[0];
  if (!t) throw new CloverError(`Clover has no ${(rate * 100).toFixed(2).replace(/\.?0+$/, "")}% tax rate. Add it in Clover under Setup, Taxes & Fees.`);
  const value = { id: t.id, name: t.name || "Sales tax", rate: want };
  taxCache = { key, at: now, value };
  return value;
}

/* ---------- the payment page ---------- */

const NOTE_MAX = 120; // a line's note in Clover

/**
 * A dish's note in Clover (it prints under the dish on the ticket): what comes with it,
 * and with a food allergy on the order, "ALLERGY" first on every dish, so the cook sees
 * it whichever dish they look at. The first dish has what the allergy is, when that fits
 * with what comes with it (the whole of it is in the order's note and its title says ALLERGY).
 */
export function lineNote(parts, allergy, first) {
  const join = (head) => [head, ...parts].filter(Boolean).join(" · ");
  if (!allergy) return join("").slice(0, NOTE_MAX);
  const full = join(`ALLERGY: ${allergy}`);
  return (first && full.length <= NOTE_MAX ? full : join("ALLERGY")).slice(0, NOTE_MAX);
}

/**
 * The order as Clover's payment page lists it. A promo discount comes off the dishes'
 * prices (Hosted Checkout has no discount line), shared out by price, so the food adds
 * up to exactly the discounted amount; the tax is worked out on that, as on the website.
 * The tip is its own line, untaxed. A food allergy (totals.allergy) is on every dish's note.
 */
export function checkoutLines(totals, tax, { gift = 0 } = {}) {
  const sub = cents(totals.subtotal);
  const promo = Math.min(cents(totals.discount), sub);
  // A gift card (giftcards.js giftSplit) pays for part of the food the same way, before tax
  const off = Math.min(promo + cents(gift), sub);
  const lines = totals.lines || totals.items; // pickupTotals' lines, or a saved order's items
  const out = [];
  let given = 0;
  lines.forEach((l, i) => {
    const amount = cents(l.amount);
    const share = !off ? 0 : i === lines.length - 1 ? off - given : Math.min(amount, Math.round((off * amount) / sub));
    given += share;
    const pay = amount - share;
    // Some of the dishes cost a cent more so the line adds up exactly
    const each = Math.floor(pay / l.qty);
    const extra = pay - each * l.qty;
    const note = lineNote([optionsText(l), promo ? "promo price" : "", gift ? "part paid by gift card" : ""], totals.allergy, i === 0);
    const item = (price, qty) => ({ name: String(l.name).slice(0, 120), price, unitQty: qty, ...(note ? { note } : {}), taxRates: [{ id: tax.id, name: tax.name, rate: tax.rate }] });
    if (extra) out.push(item(each + 1, extra));
    if (l.qty - extra && each > 0) out.push(item(each, l.qty - extra));
  });
  // Delivery by DoorDash or Uber: listed on its own, so it isn't taxed (deliveries.js); the tip is then the driver's
  const delivery = totals.delivery?.charge ?? totals.deliveryFee ?? 0;
  const dl = deliveryLines(totals.delivery);
  if (cents(delivery) > 0) out.push({ name: dl.delivery, price: cents(delivery), unitQty: 1, note: `${dl.by} delivery` });
  if (cents(totals.tip) > 0) out.push({ name: totals.delivery || cents(delivery) > 0 ? dl.tip : "Tip", price: cents(totals.tip), unitQty: 1, note: "Thank you!" });
  return out;
}

/**
 * Opens a Clover payment page for an order. Returns { href, sessionId, expires }.
 * redirect: { success, failure, cancel } links back to the website.
 */
export async function createCheckout(env, { name, email, phone }, lineItems, redirect) {
  const [first, ...rest] = String(name).trim().split(/\s+/);
  const res = await fetch(`${api(env)}/invoicingcheckoutservice/v1/checkouts`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.CLOVER_ECOMM_KEY}`,
      "X-Clover-Merchant-Id": env.CLOVER_MERCHANT_ID,
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": AGENT,
    },
    body: JSON.stringify({
      customer: { firstName: first.slice(0, 60), lastName: (rest.join(" ") || "-").slice(0, 60), email, phoneNumber: String(phone).replace(/\D/g, "").slice(-10) },
      shoppingCart: { lineItems },
      redirectUrls: redirect,
    }),
  });
  if (!res.ok) throw new CloverError(await errorText(res), res.status);
  const j = await res.json();
  if (!j.href || !j.checkoutSessionId) throw new CloverError("Clover didn't send a payment page.");
  return { href: j.href, sessionId: j.checkoutSessionId, expires: j.expirationTime || null };
}

/* ---------- payment notices ---------- */

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmacHex(keyBytes, text) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
}

function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Checks the Clover-Signature header ("t=1642599079,v1=<hex>"): an HMAC-SHA256 of
 * "<t>.<raw body>" with the signing secret. The secret is used as written (and, in
 * case Clover means it as base64, decoded too).
 */
export async function signatureOk(secret, header, raw) {
  if (!secret || !header) return false;
  const parts = Object.create(null);
  const sigs = [];
  for (const p of String(header).split(",")) {
    const i = p.indexOf("=");
    if (i < 0) continue;
    const k = p.slice(0, i).trim(), v = p.slice(i + 1).trim();
    if (k === "v1") sigs.push(v.toLowerCase());
    else parts[k] = v;
  }
  if (!parts.t || !sigs.length) return false;
  const text = `${parts.t}.${raw}`;
  const keys = [new TextEncoder().encode(secret)];
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(secret) && secret.length % 4 === 0) {
    try { keys.push(Uint8Array.from(atob(secret.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))); } catch { /* not base64 */ }
  }
  for (const k of keys) {
    const mac = await hmacHex(k, text);
    if (sigs.some((s) => sameText(s, mac))) return true;
  }
  return false;
}

/**
 * The notice's fields, whatever their capitals: { type, status, paymentId, sessionId, merchantId }.
 * Clover's example: Type PAYMENT, Status APPROVED, Id (the payment), MerchantId, Data (the checkout session).
 */
export function readNotice(body) {
  const get = (k) => {
    for (const [key, v] of Object.entries(body || {})) if (key.toLowerCase() === k) return v == null ? "" : String(v);
    return "";
  };
  return { type: get("type").toUpperCase(), status: get("status").toUpperCase(), paymentId: get("id"), sessionId: get("data"), merchantId: get("merchantid") };
}

/** A payment, with its Clover order, or null if Clover has no such payment */
export async function getPayment(env, id) {
  try {
    return await rest(env, "GET", `/payments/${encodeURIComponent(id)}?expand=order`);
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

/** A payment that went through (not declined, voided or refunded away) */
export const paymentWentThrough = (p) => !!p && !["FAIL", "VOIDED", "VOIDING", "VOID_REJECTED"].includes(String(p.result || "").toUpperCase());

/** What the customer paid, in cents, tip included */
export const paidCents = (p) => (Number(p?.amount) || 0) + (Number(p?.tipAmount) || 0);

/* ---------- finding a payment without Clover's notice ---------- */

/**
 * Orders in Clover created between two timestamps, with their dishes and payments, up to
 * 200 (the same filter the Sales tab reads in-store orders with). For finding an online order's payment when Clover's payment notice
 * didn't come: Clover has no way to look up a payment page's payment directly.
 */
export async function ordersBetween(env, from, to) {
  const q = `filter=${encodeURIComponent(`createdTime>=${from}`)}&filter=${encodeURIComponent(`createdTime<${to}`)}&expand=lineItems,payments&limit=200`;
  return (await rest(env, "GET", `/orders?${q}`)).elements || [];
}

const nameKey = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

/** The delivery's lines on Clover's payment page: "Delivery (Uber)" and "Driver tip", or DoorDash's and "Dasher tip" */
function deliveryLines(d) {
  const uber = d?.courier === "uber";
  return { by: uber ? "Uber" : "DoorDash", delivery: uber ? "Delivery (Uber)" : "Delivery (DoorDash)", tip: uber ? "Driver tip" : "Dasher tip" };
}

/**
 * Which Clover order paid for a waiting checkout. Clover's payment page makes an order of
 * the dishes the website sent it (checkoutLines): the same names, none from Clover's own
 * menu (orders rung up in the restaurant are), paid within a few cents of the total
 * (Clover works the tax out line by line), made after the checkout started.
 *   checkout: { created_at, order: { items, tip, total } }; orders: from ordersBetween;
 *   used: payment ids already taken (by an order, or by another checkout matched first).
 * Returns the payment ({ id, amount, ... }, its order's id as payment.order.id), or null.
 */
export function findCheckoutPayment(checkout, orders, used = new Set()) {
  const o = checkout.order || {};
  // A gift card paid for part of it: the card paid the rest, and dishes it paid for in full aren't on Clover's page
  const want = cents(o.gift ? o.gift.pay : o.total);
  const names = new Set((o.items || []).map((l) => nameKey(String(l.name).slice(0, 120))));
  const delivered = cents(o.delivery?.charge || 0) > 0;
  const dl = deliveryLines(o.delivery);
  if (delivered) names.add(nameKey(dl.delivery));
  if (cents(o.tip) > 0) names.add(delivered ? nameKey(dl.tip) : "tip");
  const from = Date.parse(checkout.created_at) - 2 * 60e3;
  const found = [];
  for (const order of orders || []) {
    const lines = order.lineItems?.elements || [];
    if (!lines.length || Number(order.createdTime) < from) continue;
    if (lines.some((li) => li.item?.id)) continue; // rung up from Clover's menu: an in-store check
    const got = new Set(lines.map((li) => nameKey(li.name)));
    if (o.gift ? [...got].some((n) => !names.has(n)) : got.size !== names.size || [...names].some((n) => !got.has(n))) continue;
    for (const p of order.payments?.elements || []) {
      if (!p?.id || used.has(p.id) || !paymentWentThrough(p)) continue;
      if (Math.abs(paidCents(p) - want) > 3) continue;
      found.push({ ...p, order: { ...(p.order || {}), id: order.id }, at: Number(p.createdTime) || Number(order.createdTime) || 0 });
    }
  }
  // The first one paid after the checkout started
  found.sort((a, b) => a.at - b.at);
  if (!found.length) return null;
  const { at: _at, ...payment } = found[0];
  return payment;
}

/* ---------- the order in Clover: its name and the printer ---------- */

/**
 * Names the Clover order (the order number, pickup time and customer show on its ticket),
 * and gives it the "Online pickup" order type when there is one (orderTypeId)
 */
export async function nameOrder(env, cloverOrderId, { title, note, orderTypeId }) {
  return rest(env, "POST", `/orders/${encodeURIComponent(cloverOrderId)}`, { title: title.slice(0, 127), note: note.slice(0, 500), ...(orderTypeId ? { orderType: { id: orderTypeId } } : {}) });
}

export const ONLINE_ORDER_TYPE = "Online pickup";

/**
 * The id of the restaurant's "Online pickup" order type in Clover (Setup, Order Types),
 * so online orders are labeled on the Clover screens and in its reports. Made if there's
 * none yet. A type named like "Online Pickup" or "Online order" is used as it is.
 */
export async function onlineOrderType(env) {
  const list = (await rest(env, "GET", "/order_types?limit=100")).elements || [];
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z]+/g, " ").trim();
  const found = list.find((t) => norm(t.label) === norm(ONLINE_ORDER_TYPE)) || list.find((t) => /\bonline\b/.test(norm(t.label)));
  if (found) return { id: found.id, label: found.label, made: false };
  const made = await rest(env, "POST", "/order_types", { label: ONLINE_ORDER_TYPE, taxable: true, isDefault: false, filterCategories: false, isHidden: false });
  return { id: made.id, label: made.label || ONLINE_ORDER_TYPE, made: true };
}

/**
 * Makes an order in Clover for an online order there was nothing to pay for: each dish
 * (one line per plate, with its side and extras in the note), the promo code as a
 * discount, and the total ($0). Named like a paid one (title, note, order type).
 * Returns its id. Clover's order API doesn't add up totals itself, so the total is set.
 * For an order a gift card paid for (giftcards.js): total is what the card pays (the
 * order's total by default), and lines adds lines after the dishes (the delivery).
 * With dishes: false it has only those lines (part of an order paid by a gift card).
 */
export async function createFreeOrder(env, order, { title, note, orderTypeId, discountName, total = order.total, lines = [], dishes = true }) {
  const made = await rest(env, "POST", "/orders", {
    state: "open", currency: "USD", total: cents(total), title: title.slice(0, 127), note: note.slice(0, 500),
    ...(orderTypeId ? { orderType: { id: orderTypeId } } : {}),
  });
  const id = encodeURIComponent(made.id);
  const items = [];
  if (dishes) {
    order.items.forEach((l, k) => {
      for (let i = 0; i < l.qty; i++) {
        const n = lineNote([optionsText(l)], order.allergy, k === 0 && i === 0);
        items.push({ name: String(l.name).slice(0, 120), price: cents(l.price), ...(n ? { note: n } : {}) });
      }
    });
  }
  for (const l of lines) items.push({ name: String(l.name).slice(0, 120), price: cents(l.price), ...(l.note ? { note: String(l.note).slice(0, NOTE_MAX) } : {}) });
  for (let i = 0; i < items.length; i += 100) await rest(env, "POST", `/orders/${id}/bulk_line_items`, { items: items.slice(i, i + 100) });
  const off = dishes ? cents(order.discount) : 0;
  if (off > 0) await rest(env, "POST", `/orders/${id}/discounts`, { name: (discountName || "Promo").slice(0, 60), amount: -off });
  await rest(env, "POST", `/orders/${id}`, { total: cents(total) });
  return made.id;
}

/* ---------- gift cards (giftcards.js) ---------- */

export const GIFT_TENDER = "Gift card";

/**
 * The restaurant's "Gift card" tender in Clover (Setup, Tenders): staff close a check paid
 * with a Perfetto gift card with it, and the website records what a card paid for online
 * with it. Made if there's none yet. Returns { id, label, made }.
 */
export async function giftTender(env) {
  const list = (await rest(env, "GET", "/tenders?limit=100")).elements || [];
  const found = list.find((t) => /\bgift\s*card\b/i.test(String(t.label || ""))) || list.find((t) => /\bgift\b/i.test(String(t.label || "")));
  if (found) return { id: found.id, label: found.label, made: false };
  const made = await rest(env, "POST", "/tenders", { label: GIFT_TENDER, labelKey: "com.perfettotehachapi.giftcard", enabled: true, visible: true, opensCashDrawer: false, supportsTipping: true });
  return { id: made.id, label: made.label || GIFT_TENDER, made: true };
}

/**
 * Records a gift card's payment on a Clover order, with the Gift card tender: Clover's
 * sales and tender reports then show what was paid by gift card. amount and tip in dollars.
 */
export async function recordGiftPayment(env, cloverOrderId, { tenderId, amount, tip = 0, ref }) {
  return rest(env, "POST", `/orders/${encodeURIComponent(cloverOrderId)}/payments`, {
    tender: { id: tenderId }, amount: cents(amount), ...(cents(tip) > 0 ? { tipAmount: cents(tip) } : {}),
    ...(ref ? { externalPaymentId: String(ref).slice(0, 32) } : {}), result: "SUCCESS",
  });
}

/**
 * The restaurant's own "Gift card" item in Clover's inventory: non-revenue (so a gift card
 * sold isn't counted as a sale twice: once sold, once spent), price entered at the register,
 * no tax. Found by name, or made; one that counts as revenue is switched to non-revenue.
 * Its id goes on the gift card line of Clover's payment page. { id, name, made, fixed, isRevenue }
 */
export async function giftCardItem(env) {
  const list = (await rest(env, "GET", `/items?filter=${encodeURIComponent("name=Gift card")}&limit=100`)).elements || [];
  const found = list.find((i) => /^\s*(perfetto\s+)?gift\s*cards?\s*$/i.test(String(i.name || "")) && !i.deleted);
  if (!found) {
    const made = await rest(env, "POST", "/items", { name: GIFT_TENDER, price: 0, priceType: "VARIABLE", isRevenue: false, defaultTaxRates: false, hidden: false });
    return { id: made.id, name: made.name || GIFT_TENDER, made: true, fixed: false, isRevenue: false };
  }
  if (found.isRevenue === false) return { id: found.id, name: found.name, made: false, fixed: false, isRevenue: false };
  try {
    await rest(env, "POST", `/items/${encodeURIComponent(found.id)}`, { isRevenue: false });
    return { id: found.id, name: found.name, made: false, fixed: true, isRevenue: false };
  } catch (err) {
    console.error("Couldn't make Clover's Gift card item non-revenue:", err.message);
    return { id: found.id, name: found.name, made: false, fixed: false, isRevenue: true };
  }
}

/**
 * Deletes an order in Clover, with what was recorded on it. Clover has no way to void a
 * payment made with a custom tender (the Gift card one), so a cancelled order's gift card
 * payment is taken out of Clover's reports by deleting the order made for it.
 */
export async function deleteOrder(env, cloverOrderId) {
  return rest(env, "DELETE", `/orders/${encodeURIComponent(cloverOrderId)}`);
}

/** Prints the order on the restaurant's order printer (set in Clover under Setup, Printers) */
export async function printOrder(env, cloverOrderId) {
  return rest(env, "POST", "/print_event", { orderRef: { id: cloverOrderId } });
}

/* ---------- the dining room (tables.js) ---------- */

/** Checks rung up since a timestamp, on the Flex or the register, with their dishes, extras and payments (up to 400, the newest first) */
export async function savedChecks(env, since) {
  const q = (offset) => `/orders?filter=${encodeURIComponent(`createdTime>=${since}`)}&expand=lineItems.modifications,payments&orderBy=${encodeURIComponent("createdTime DESC")}&limit=200&offset=${offset}`;
  const list = (await rest(env, "GET", q(0))).elements || [];
  if (list.length === 200) list.push(...((await rest(env, "GET", q(200))).elements || []));
  return list;
}

const CHECK = "expand=lineItems.taxRates,lineItems.discounts,lineItems.modifications,discounts,serviceCharge,payments";
/** One check with everything on it, or null when it isn't there anymore */
export async function getCheck(env, id) {
  try {
    return await rest(env, "GET", `/orders/${encodeURIComponent(id)}?${CHECK}`);
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}
export const setCheck = (env, id, fields) => rest(env, "POST", `/orders/${encodeURIComponent(id)}`, fields);

/**
 * A table's check, made in one call from Clover's own items: Clover works out its tax and total (an "atomic
 * order"), and it's open on every Clover device, to pay like any other. Returns it as Clover has it.
 */
export async function createCheck(env, { title, note, items }) {
  const made = await rest(env, "POST", "/atomic_order/orders", { orderCart: { currency: "USD", title: title.slice(0, 127), ...(note ? { note: note.slice(0, 500) } : {}), groupLineItems: false, lineItems: items } });
  if (!made.id) throw new CloverError("Clover didn't make the check");
  const o = await getCheck(env, made.id);
  if (!o) throw new CloverError("Clover didn't keep the check");
  // It only shows on the Flex while it's open, and by its name
  const fix = { ...(String(o.state || "").toLowerCase() !== "open" ? { state: "open" } : {}), ...(o.title !== title ? { title: title.slice(0, 127) } : {}) };
  if (Object.keys(fix).length) await setCheck(env, o.id, fix);
  return { ...o, ...fix };
}

/** Adds lines to an open check (up to 100, all or none). Its total is the caller's to set (checkTotal) */
export const addCheckLines = (env, id, items) => rest(env, "POST", `/orders/${encodeURIComponent(id)}/bulk_line_items`, { items });

/**
 * What a check comes to in cents, as Clover adds it up (docs.clover.com, Calculate order totals): each line
 * with its extras, less its discounts; less the check's discounts; the service charge; then each tax on
 * everything it's charged on together.
 */
export function checkTotal(o) {
  const list = (x) => x?.elements || (Array.isArray(x) ? x : []);
  const off = (amount, discounts) => {
    let left = amount;
    for (const d of list(discounts)) if (d.percentage) left -= Math.round((amount * d.percentage) / 100);
    for (const d of list(discounts)) if (!d.percentage && d.amount) left -= Math.abs(d.amount);
    return Math.max(0, left);
  };
  const lines = list(o.lineItems).filter((l) => !l.refunded && !l.exchanged).map((l) => {
    const each = (Number(l.price) || 0) + list(l.modifications).reduce((n, m) => n + (Number(m.amount) || 0), 0);
    return { amount: off(l.unitQty ? Math.round((each * l.unitQty) / 1000) : each, l.discounts), taxes: list(l.taxRates) };
  });
  const sub = lines.reduce((n, l) => n + l.amount, 0), after = off(sub, o.discounts), share = sub ? after / sub : 0;
  const charge = o.serviceCharge?.percentageDecimal ? Math.round((after * o.serviceCharge.percentageDecimal) / 1e6) : o.serviceCharge?.percentage ? Math.round((after * o.serviceCharge.percentage) / 100) : 0;
  const by = new Map();
  if (!o.taxRemoved) for (const l of lines) for (const t of l.taxes) if (t.rate) by.set(t.id, { rate: Number(t.rate), on: (by.get(t.id)?.on || 0) + l.amount * share });
  const tax = [...by.values()].reduce((n, t) => n + Math.round((t.on * t.rate) / 1e7), 0);
  return after + charge + tax;
}

/**
 * A ticket for the kitchen: an order of its own in Clover with only the dishes picked, at $0, to print
 * and then delete (tables.js tidyTickets), since Clover prints whole orders only. The check itself
 * isn't touched. items: [{ name, note }], one for each plate. Returns its id.
 */
export async function makeTicket(env, { title, note, items }) {
  const made = await rest(env, "POST", "/orders", { state: "open", currency: "USD", total: 0, title: title.slice(0, 127), note: note.slice(0, 500) });
  if (!made.id) throw new CloverError("Clover didn't make the ticket.");
  try {
    const lines = items.map((l) => ({ name: String(l.name).slice(0, 120), price: 0, ...(l.note ? { note: String(l.note).slice(0, NOTE_MAX) } : {}) }));
    for (let i = 0; i < lines.length; i += 100) await rest(env, "POST", `/orders/${encodeURIComponent(made.id)}/bulk_line_items`, { items: lines.slice(i, i + 100) });
  } catch (err) {
    await deleteOrder(env, made.id).catch(() => {});
    throw err;
  }
  return made.id;
}

/** How a print is doing: "CREATED", "PRINTING" or "FAILED"; "PRINTED" once Clover has let it go (it forgets a print that's done) */
export async function printState(env, eventId) {
  try {
    return String((await rest(env, "GET", `/print_event/${encodeURIComponent(eventId)}`)).state || "").toUpperCase();
  } catch (err) {
    if (err.status === 404) return "PRINTED";
    throw err;
  }
}

/* ---------- refunds ---------- */

/**
 * Refunds a payment in full. Returns { ok: true, id } or { ok: false, error }.
 * The same order is never refunded twice (Clover's Idempotency-Key). If Clover won't
 * refund it as a charge, it's refunded through its order.
 */
export async function refundPayment(env, { paymentId, cloverOrderId, key, amount }) {
  const headers = { Authorization: `Bearer ${env.CLOVER_ECOMM_KEY}`, "Content-Type": "application/json", Accept: "application/json", "User-Agent": AGENT, "Idempotency-Key": key };
  let error = "";
  try {
    // amount (cents): part of the charge; without it, all of it
    const res = await fetch(`${ecomm(env)}/v1/refunds`, { method: "POST", headers, body: JSON.stringify(amount ? { charge: paymentId, amount } : { charge: paymentId }) });
    if (res.ok) {
      const j = await res.json();
      if (String(j.status || "").toLowerCase() !== "failed") return { ok: true, id: String(j.id || "") };
      error = `Clover: ${j.failure_message || j.failure_code || "the refund failed"}`;
    } else error = await errorText(res);
    if (cloverOrderId && !amount) { // returning the order gives back all of it, so not for part
      const res2 = await fetch(`${ecomm(env)}/v1/orders/${encodeURIComponent(cloverOrderId)}/returns`, { method: "POST", headers: { ...headers, "Idempotency-Key": key + "-order" }, body: "{}" });
      if (res2.ok) {
        const j = await res2.json();
        return { ok: true, id: String(j.id || j.refund?.id || "") };
      }
      error += ` / ${await errorText(res2)}`;
    }
  } catch (err) {
    error = error || `Couldn't reach Clover (${err.message})`;
  }
  return { ok: false, error };
}

/* ---------- in-store sales, for the Sales tab ---------- */

const hourThere = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hour: "numeric", hourCycle: "h23" });
/** Midnight at the start of a date in Tehachapi, as a timestamp */
export function startOfDay(date) {
  const noon = Date.parse(date + "T12:00:00Z");
  const h = Number(hourThere.format(noon));
  return Date.parse(date + "T00:00:00Z") + (12 - h) * 3600e3;
}

const PAGE = 1000;

/**
 * Everything of one kind (payments, refunds, orders) created between two timestamps,
 * a page of 1000 at a time, up to maxPages. partial: there was more than that.
 */
async function everything(env, what, from, to, { expand = "", maxPages = 5 } = {}) {
  const out = [];
  for (let page = 0; page < maxPages; page++) {
    const q = `filter=${encodeURIComponent(`createdTime>=${from}`)}&filter=${encodeURIComponent(`createdTime<${to}`)}${expand ? `&expand=${expand}` : ""}&limit=${PAGE}&offset=${page * PAGE}`;
    const list = (await rest(env, "GET", `/${what}?${q}`)).elements || [];
    out.push(...list);
    if (list.length < PAGE) return { list: out, partial: false, calls: page + 1 };
  }
  return { list: out, partial: true, calls: maxPages };
}

/**
 * What Clover took between two timestamps, for the Sales tab (sales.js adds it up):
 * payments with how they were paid (card, cash...), refunds, and orders with their dishes.
 */
export async function storeWindow(env, from, to) {
  const [payments, refunds, orders] = await Promise.all([
    everything(env, "payments", from, to, { expand: "tender" }),
    everything(env, "refunds", from, to, { maxPages: 2 }),
    everything(env, "orders", from, to, { expand: "lineItems" }),
  ]);
  return {
    payments: payments.list, refunds: refunds.list, orders: orders.list,
    partial: payments.partial || refunds.partial || orders.partial,
    calls: payments.calls + refunds.calls + orders.calls,
  };
}

/** Ids of the orders (checks) rung up in Clover since a timestamp, up to 100 */
export async function recentOrders(env, since) {
  const list = (await rest(env, "GET", `/orders?filter=${encodeURIComponent(`createdTime>=${since}`)}&limit=100`)).elements || [];
  return list.map((o) => o.id);
}

/**
 * For the owners' settings: are the Clover keys saved, and do they work? Opens a
 * payment page for $1 that nobody pays (it expires in 15 minutes), which proves the
 * payment key, the merchant ID and the tax rate together.
 */
export async function checkClover(env, rate) {
  const out = {
    merchantId: !!env.CLOVER_MERCHANT_ID, ecommKey: !!env.CLOVER_ECOMM_KEY, apiToken: !!env.CLOVER_API_TOKEN, webhookSecret: !!env.CLOVER_WEBHOOK_SECRET,
    merchant: "", tax: "", payments: "", problems: [],
  };
  if (!out.merchantId) out.problems.push("The merchant ID (CLOVER_MERCHANT_ID) isn't saved in Cloudflare.");
  if (!out.apiToken) out.problems.push("The merchant API token (CLOVER_API_TOKEN) isn't saved in Cloudflare.");
  if (!out.ecommKey) out.problems.push("The payment key (CLOVER_ECOMM_KEY) isn't saved in Cloudflare.");
  if (!out.webhookSecret) out.problems.push("The payment notice secret (CLOVER_WEBHOOK_SECRET) isn't saved yet. Payments still work without it; save it once Clover gives it to you.");
  if (!out.merchantId) return out;
  let tax = null;
  if (out.apiToken) {
    try {
      const m = await rest(env, "GET", "");
      out.merchant = String(m.name || "");
      taxCache = null;
      tax = await taxRateFor(env, rate);
      out.tax = `${tax.name} (${(tax.rate / 1e5).toFixed(2)}%)`;
    } catch (err) {
      out.problems.push(err.status === 401 || err.status === 403 ? "Clover didn't accept the merchant API token or merchant ID." : err.message);
    }
  }
  if (out.ecommKey && tax) {
    try {
      await createCheckout(env, { name: "Connection Check", email: "check@perfettotehachapi.com", phone: "" }, [{ name: "Connection check (not charged)", price: 100, unitQty: 1, taxRates: [{ id: tax.id, name: tax.name, rate: tax.rate }] }], undefined);
      out.payments = "ok";
    } catch (err) {
      out.problems.push(err.status === 401 || err.status === 403 ? "Clover didn't accept the payment key (CLOVER_ECOMM_KEY)." : `The payment page didn't open: ${err.message}`);
    }
  }
  return out;
}

/* ---------- the menu in Clover, for the website's prices (menu.js) ---------- */

async function allPages(env, path) {
  const out = [];
  for (let page = 0; page < 10; page++) {
    const list = (await rest(env, "GET", `${path}${path.includes("?") ? "&" : "?"}limit=${PAGE}&offset=${page * PAGE}`)).elements || [];
    out.push(...list);
    if (list.length < PAGE) return out;
  }
  throw new CloverError("Clover's menu is bigger than the website can read (over 10,000 items).", 0);
}

/**
 * Every item and modifier on the Clover menu:
 * [{ ref: "item:<id>" | "modifier:<id>", kind, name, altName, price (cents), priceType, hidden, category, group }]
 * Needs the merchant API token's Inventory (read) permission.
 */
export async function cloverMenu(env) {
  const [items, groups] = await Promise.all([
    allPages(env, "/items?expand=categories"),
    allPages(env, "/modifier_groups?expand=modifiers"),
  ]);
  const text = (v, max = 120) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const out = [];
  for (const it of items) {
    if (!it?.id || it.deleted) continue;
    out.push({
      ref: `item:${it.id}`, kind: "item", name: text(it.name), altName: text(it.alternateName),
      price: Math.round(Number(it.price) || 0), priceType: text(it.priceType || "FIXED", 20).toUpperCase(), hidden: !!it.hidden,
      category: (it.categories?.elements || []).map((c) => text(c?.name, 60)).filter(Boolean).join(", "), group: "",
    });
  }
  for (const g of groups) {
    for (const m of g?.modifiers?.elements || []) {
      if (!m?.id) continue;
      out.push({ ref: `modifier:${m.id}`, kind: "modifier", name: text(m.name), altName: text(m.alternateName), price: Math.round(Number(m.price) || 0), priceType: "FIXED", hidden: false, category: "", group: text(g.name, 60) });
    }
  }
  return out;
}
