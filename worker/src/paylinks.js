/*
 * Catering payment links.
 * ------------------------------------------------------------
 * From the kitchen app's Catering tab, the owners make a link for a deposit or
 * the full amount of a catering order or event, and send it to the customer
 * (copied into a text, or emailed from the app). The link is
 * perfettotehachapi.com/pay?l=<code>: the page shows what it's for, and "Pay"
 * opens a Clover payment page (a fresh one each time, since they run out; the
 * same one again within 10 minutes). Clover's payment notice (/clover/webhook,
 * pickup-orders.js) marks the link paid, moves the request along (a deposit
 * confirms a new request; the full amount marks it paid), notes it in the
 * change log and tells the owners' phones. Payments count on the Sales tab as
 * Catering. A link can be turned off until it's paid.
 *
 *   GET  /pay/link?l=<code>   what the link is for, and whether it's paid (the /pay page)
 *   POST /pay/link { l }      -> { url }: the Clover payment page to go to
 */
import { localDay } from "./sales.js";
import { cloverReady, createCheckout, getPayment, paymentWentThrough } from "./clover.js";
import { notify, inBackground } from "./push.js";
import { addLinkSession, addLog, getPayLink, getRequest, insertPayLink, markPayLinkPaid, payLinkBySession, recentLinkSession, setPayLinkFields, setRequestStatus } from "./store.js";
import { escapeHtml, layout, money, respond, sendEmail, senderFor } from "./shared.js";

const site = (env) => String(env.SITE_URL || "https://perfettotehachapi.com").replace(/\/+$/, "");
const shortDate = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const longDate = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const cents = (n) => Math.round(Number(n || 0) * 100);
const dollars = (n) => "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "";
const what = (r) => (r.kind === "event" ? "private event" : "catering");

export const linkUrl = (env, id) => `${site(env)}/pay?l=${encodeURIComponent(id)}`;
export const MAX_LINK = 20000;

/** "a $200.00 deposit", "the full $1,240.00" */
export const linkWords = (l) => (l.kind === "deposit" ? `a ${dollars(l.amount)} deposit` : `the full ${dollars(l.amount)}`);

/** A new link's code: 18 random bytes, URL-safe */
function newCode() {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Makes a link for a request: { kind: "deposit" | "full", amount } (checked by the caller) */
export async function makePayLink(env, who, request, { kind, amount }) {
  return insertPayLink(env, { id: newCode(), request_id: request.id, kind, amount: Math.round(amount * 100) / 100, created_by: who });
}

/** A link as the owners see it on the Catering tab */
export const linkForOwners = (env, l) => ({
  id: l.id, kind: l.kind, amount: l.amount, status: l.status, url: linkUrl(env, l.id),
  created_at: l.created_at, created_by: l.created_by, paid: l.paid, paid_at: l.paid_at, emailed_at: l.emailed_at,
});

/** Emails the link to the customer (from the catering or events address; replies go to the restaurant) */
export async function emailPayLink(env, l, r) {
  if (!env.RESEND_API_KEY || !env.CATERING_FROM_EMAIL) throw new Error("Email isn't set up yet.");
  const url = linkUrl(env, l.id);
  const forWhat = `your ${what(r)} on ${longDate(r.event_date)}`;
  const subject = l.kind === "deposit" ? `Deposit for ${forWhat.replace(/^your /, "your ")}` : `Payment for ${forWhat}`;
  const html = layout(l.kind === "deposit" ? "Your deposit" : "Your payment", [
    `<p style="margin:0 0 14px;">Hi ${escapeHtml(firstName(r.name))},</p>`,
    `<p style="margin:0 0 14px;">Here's the link to pay ${escapeHtml(linkWords(l))} for ${escapeHtml(forWhat)}${r.title ? ` (${escapeHtml(r.title)})` : ""}.</p>`,
    `<p style="margin:0 0 18px;"><a href="${escapeHtml(url)}" style="display:inline-block;background:#2b211c;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold;">Pay ${escapeHtml(dollars(l.amount))}</a></p>`,
    `<p style="margin:0 0 14px;">It opens a secure Clover payment page, the same system we use at the restaurant. Questions? Just reply to this email or call us.</p>`,
    `<p style="margin:0;">Thank you!<br>Perfetto</p>`,
  ].join(""));
  const text = `Hi ${firstName(r.name)},\n\nHere's the link to pay ${linkWords(l)} for ${forWhat}${r.title ? ` (${r.title})` : ""}:\n${url}\n\nIt opens a secure Clover payment page. Questions? Just reply to this email or call us.\n\nThank you!\nPerfetto`;
  await sendEmail(env.RESEND_API_KEY, {
    from: senderFor(env, r.kind === "event" ? "event" : "catering"),
    to: [r.email], ...(env.CATERING_TO_EMAIL ? { reply_to: env.CATERING_TO_EMAIL } : {}),
    subject, html, text,
  });
  await setPayLinkFields(env, l.id, { emailed_at: new Date().toISOString() });
}

/* ---------- the /pay page ---------- */

/** What the customer's page shows: no last name, email or phone */
function forCustomer(l, r) {
  return {
    status: l.status, kind: l.kind, amount: l.amount, paidAt: l.paid_at || null,
    what: what(r), title: r.title || "", date: r.event_date, name: firstName(r.name),
  };
}

export async function handlePayLink(request, env, origin, now) {
  const url = new URL(request.url);
  let code = url.searchParams.get("l") || "";
  let body = null;
  if (request.method === "POST") {
    try { body = await request.json(); } catch { body = null; }
    code = String(body?.l || "");
  } else if (request.method !== "GET") return respond(405, { error: "Method not allowed" }, origin);
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(code)) return respond(404, { error: "This payment link isn't right. Please use the link we sent you, or call us." }, origin);
  const l = await getPayLink(env, code);
  const r = l && (await getRequest(env, l.request_id));
  if (!l || !r) return respond(404, { error: "This payment link isn't right. Please use the link we sent you, or call us." }, origin);
  if (request.method === "GET") return respond(200, forCustomer(l, r), origin);

  if (l.status === "paid") return respond(409, { error: "This was already paid. Thank you!", ...forCustomer(l, r) }, origin);
  if (l.status !== "open") return respond(410, { error: "This payment link was turned off. Please call us.", ...forCustomer(l, r) }, origin);
  if (!cloverReady(env)) return respond(503, { error: "Card payments aren't working just now. Please call us." }, origin);
  // The same payment page again if one was opened in the last few minutes
  const recent = await recentLinkSession(env, l.id, now);
  if (recent) return respond(200, { url: recent.href }, origin);
  const back = linkUrl(env, l.id);
  try {
    const page = await createCheckout(env, { name: r.name, email: r.email, phone: r.phone }, [{
      name: `${l.kind === "deposit" ? "Deposit" : "Payment"}: ${what(r)} on ${shortDate(r.event_date)}`.slice(0, 120),
      price: cents(l.amount), unitQty: 1,
      ...(r.title ? { note: String(r.title).slice(0, 120) } : {}),
    }], { success: back + "&paid=1", failure: back + "&failed=1", cancel: back });
    await addLinkSession(env, page.sessionId, l.id, page.href, now);
    return respond(200, { url: page.href }, origin);
  } catch (err) {
    console.error("Couldn't open a Clover payment page for a payment link:", err.message);
    return respond(502, { error: "We couldn't open the payment page just now. Please try again in a minute, or call us." }, origin);
  }
}

/* ---------- Clover's payment notice ---------- */

/**
 * The payment notice for a link's payment page (from handleCloverWebhook, after the
 * signature and merchant checks). Returns [status, text] for Clover.
 */
export async function linkPaymentNotice(env, ctx, sessionId, n, signed, now) {
  const l = await payLinkBySession(env, sessionId);
  if (!l) return null;
  if (l.status === "paid") return [200, "Already done"];
  if (!n.paymentId) return [400, "No payment"];
  let payment = null;
  if (env.CLOVER_API_TOKEN && env.CLOVER_MERCHANT_ID) {
    try {
      payment = await getPayment(env, n.paymentId);
      if (payment === null && !signed) return [400, "No such payment"];
    } catch (err) {
      console.error("Couldn't check the payment with Clover:", err.message);
      if (!signed) return [503, "Couldn't check the payment"];
    }
  } else if (!signed) return [503, "Can't check the payment"];
  if (payment && !paymentWentThrough(payment)) return [200, "Payment didn't go through"];

  const paid = payment ? (Number(payment.amount) || 0) / 100 : l.amount;
  const ok = await markPayLinkPaid(env, l.id, {
    payment_id: n.paymentId, clover_order_id: payment?.order?.id || null, paid,
    paid_at: now.toISOString(), paid_date: localDay(now.getTime()).date,
  });
  if (!ok) return [200, "Already done"];
  const r = await getRequest(env, l.request_id);
  if (r) {
    if (l.kind === "full" && r.status !== "paid") await setRequestStatus(env, r.id, "paid");
    else if (l.kind === "deposit" && r.status === "new") await setRequestStatus(env, r.id, "confirmed");
    const words = `${l.kind === "deposit" ? "Deposit" : "Payment"} of ${money(paid)} paid by ${r.name} for their ${what(r)} (${shortDate(r.event_date)})`;
    await addLog(env, "Clover", words);
    await inBackground(ctx, notify(env, { title: l.kind === "deposit" ? "Catering deposit paid" : "Catering paid", body: words, tag: `paylink-${l.id}`, url: "#catering" }));
  }
  if (payment && cents(paid) !== cents(l.amount)) console.error(`A payment link for ${dollars(l.amount)} was paid ${dollars(paid)}`);
  return [200, "OK"];
}
