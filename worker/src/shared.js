/*
 * Helpers shared by the Worker's parts: catering orders and event requests
 * (index.js), pickup orders (pickup-orders.js) and the kitchen app (kitchen.js).
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";

export const RESEND_URL = "https://api.resend.com/emails";
export const TIME_ZONE = "America/Los_Angeles";

export function clean(value, max) {
  return String(value == null ? "" : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, max);
}

export const oneLine = (s) => s.replace(/\s+/g, " ");

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export const money = (n) => "$" + (Math.round(n * 100) % 100 !== 0
  ? n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  : Math.round(n).toLocaleString("en-US"));

export function todayInTehachapi(now = new Date()) {
  return now.toLocaleDateString("en-CA", { timeZone: TIME_ZONE }); // YYYY-MM-DD
}

/** "2026-12-19" -> "Saturday, December 19, 2026" */
export function formatDate(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

export function detailsTableHtml(rows) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:15px;margin:0 0 20px;">` +
    rows.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6b5e57;white-space:nowrap;vertical-align:top;">${escapeHtml(k)}</td><td style="padding:4px 0;">${escapeHtml(v)}</td></tr>`).join("") +
    `</table>`;
}

/**
 * Every email's frame: a plain letter (a small name at the top, the message,
 * the address at the bottom). Deliberately not a newsletter design (no
 * colored banner or boxed card): Gmail files designed, banner-topped emails
 * under Promotions, and these are personal replies to a customer's request.
 */
export function layout(title, inner) {
  return `<!doctype html><html><body style="margin:0;padding:0;">
<div style="max-width:600px;margin:0 auto;padding:24px 20px;font-family:Helvetica,Arial,sans-serif;font-size:15px;color:#2b211c;line-height:1.55;">
  <p style="margin:0 0 18px;font-family:Georgia,serif;font-style:italic;font-size:20px;color:#7a1f1f;">Perfetto</p>
  <h1 style="font-family:Georgia,serif;font-weight:normal;font-size:22px;line-height:1.3;margin:0 0 16px;">${escapeHtml(title)}</h1>
  ${inner}
  <p style="margin:28px 0 0;padding-top:12px;border-top:1px solid #eee3d1;font-size:12px;color:#6b5e57;">
    ${escapeHtml(DATA.info.name)} · ${escapeHtml(DATA.info.address)}, ${escapeHtml(DATA.info.city)} · ${escapeHtml(DATA.info.phone)}
  </p>
</div></body></html>`;
}

/**
 * Who an email is from, by what it's about, so each stands out in the inbox:
 * catering is CATERING_FROM_EMAIL; private events, pickup orders and promo
 * emails (offers, the email list), reservations and the hours sent to the accountant have their
 * own (EVENTS_FROM_EMAIL, PICKUP_FROM_EMAIL, PROMO_FROM_EMAIL, RESERVATIONS_FROM_EMAIL,
 * TIMESHEET_FROM_EMAIL), or else the same domain as the catering sender with their own name
 * (the owners' nightly sales email is "Perfetto Kitchen"):
 *   "Perfetto Catering <catering@perfettotehachapi.com>"
 *   -> "Perfetto Events <events@perfettotehachapi.com>"
 * (Any address on a domain verified in Resend can send; replies go to the
 * restaurant's inbox through reply_to.)
 */
export function senderFor(env, kind) {
  const base = env.CATERING_FROM_EMAIL || "";
  if (kind === "catering") return base;
  const own = { event: env.EVENTS_FROM_EMAIL, pickup: env.PICKUP_FROM_EMAIL, promo: env.PROMO_FROM_EMAIL, reservation: env.RESERVATIONS_FROM_EMAIL, timesheet: env.TIMESHEET_FROM_EMAIL }[kind];
  if (own) return own;
  const domain = (/@([^\s>]+)>?\s*$/.exec(base) || [])[1];
  if (!domain) return base;
  return {
    event: `Perfetto Events <events@${domain}>`, promo: `Perfetto <specials@${domain}>`, kitchen: `Perfetto Kitchen <kitchen@${domain}>`,
    reservation: `Perfetto Reservations <reservations@${domain}>`, timesheet: `Perfetto Timesheets <timesheets@${domain}>`,
  }[kind] || `Perfetto Pickup Orders <pickup@${domain}>`;
}

export async function sendEmail(apiKey, message) {
  const res = await fetch(RESEND_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(message),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Resend ${res.status}: ${detail.slice(0, 300)}`);
  }
  return res.json();
}

export function allowedOrigin(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
  return allowed.includes(origin) ? origin : "";
}

export function respond(status, body, origin) {
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store", Vary: "Origin" };
  if (origin) headers["Access-Control-Allow-Origin"] = origin;
  return new Response(JSON.stringify(body), { status, headers });
}

/** "Now", or a fixed moment for the browser tests (TEST_NOW is never set on Cloudflare) */
export const nowFor = (env) => (env.TEST_NOW ? new Date(env.TEST_NOW) : new Date());

export const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
export const isPhone = (s) => String(s).replace(/\D/g, "").length >= 7;

/** "2026-12-24", and a day that exists (not "2027-02-30", which Date.parse quietly turns into March 2) */
export function isDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T12:00:00Z");
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Who is sending, for the limits on orders and requests: the visitor's IP
 * address as Cloudflare reports it. An IPv6 address counts by its first half
 * (the network one home or phone gets). "" where there's no such header (local tests).
 */
export function clientKey(request) {
  const ip = (request.headers.get("CF-Connecting-IP") || "").trim().toLowerCase();
  if (!ip.includes(":") || ip.includes(".")) return ip; // IPv4 (also written inside IPv6, "::ffff:1.2.3.4"): the whole address
  const [head, tail] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/** Reads a JSON request body of at most maxBytes; returns null if it isn't JSON */
export async function readJson(request, maxBytes = 20000) {
  const raw = await request.text();
  if (raw.length > maxBytes) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
