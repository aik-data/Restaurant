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

export function todayInTehachapi() {
  return new Date().toLocaleDateString("en-CA", { timeZone: TIME_ZONE }); // YYYY-MM-DD
}

export function detailsTableHtml(rows) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:15px;margin:0 0 20px;">` +
    rows.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6b5e57;white-space:nowrap;vertical-align:top;">${escapeHtml(k)}</td><td style="padding:4px 0;">${escapeHtml(v)}</td></tr>`).join("") +
    `</table>`;
}

export function layout(title, inner) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f7f1e6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f1e6;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;font-family:Helvetica,Arial,sans-serif;color:#2b211c;line-height:1.5;">
<tr><td style="background:#7a1f1f;padding:20px 28px;">
  <div style="font-family:Georgia,serif;font-style:italic;font-weight:bold;font-size:26px;color:#ffffff;">Perfetto</div>
  <div style="font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#f3d9a4;">Italian Restaurant · Tehachapi</div>
</td></tr>
<tr><td style="padding:28px;">
  <h1 style="font-family:Georgia,serif;font-weight:normal;font-size:24px;margin:0 0 16px;">${escapeHtml(title)}</h1>
  ${inner}
</td></tr>
<tr><td style="padding:16px 28px;background:#fcf9f3;font-size:12px;color:#6b5e57;">
  ${escapeHtml(DATA.info.name)} · ${escapeHtml(DATA.info.address)}, ${escapeHtml(DATA.info.city)} · ${escapeHtml(DATA.info.phone)}
</td></tr>
</table>
</td></tr></table></body></html>`;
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
