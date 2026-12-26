/*
 * The nightly sales email to the owners.
 * ------------------------------------------------------------
 * At 10 p.m. in Tehachapi (the first run of the Worker's 15-minute schedule
 * after it), the day's sales go to the restaurant's inbox (CATERING_TO_EMAIL):
 * in store, online and catering payment links (sales.js), next to the same day last week, how it was
 * paid, what sold most, the busiest hour, tomorrow's reservations, and anything that needs a look:
 * paid online orders that didn't print, refunds that didn't go through, order
 * emails that didn't arrive, anyone still clocked in and forgotten clock-outs (timesheet.js),
 * and gift cards that don't match Clover (giftcards.js).
 * Sent once a day ("nightlySent" setting); skipped on a day with no sales
 * (a closed day) and when the owners turn it off in the kitchen app (Settings,
 * the "nightlyEmail" setting). The owners can also send today's right away.
 */
import { tehachapiNow, timeLabel, toMinutes } from "../../site/src/lib/pickup.js";
import { salesReport } from "./sales.js";
import { getSettings, ordersOn, setSetting } from "./store.js";
import { tomorrowReservations } from "./reservations.js";
import { timesheetNotes } from "./timesheet.js";
import { giftNightNotes } from "./giftcards.js";
import { escapeHtml, layout, money, sendEmail, senderFor } from "./shared.js";

export const NIGHTLY_AT = 22 * 60; // 10 p.m.

const site = (env) => String(env.SITE_URL || "https://perfettotehachapi.com").replace(/\/+$/, "");
const longDate = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const shortDate = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const cents = (n) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const hourText = (h) => (h === 0 ? "12 a.m." : h < 12 ? `${h} a.m.` : h === 12 ? "noon" : `${h - 12} p.m.`);

/** "+12%" or "" when there's nothing to compare with */
function change(now, before) {
  if (!before) return "";
  const pct = Math.round(((now - before) / Math.abs(before)) * 100);
  return `${pct > 0 ? "+" : ""}${pct}%`;
}

/** The day's online orders that need a look */
export function needsALook(orders) {
  const out = [];
  for (const o of orders) {
    const who = `${o.number} (${o.name}, ${timeLabel(toMinutes(o.pickup_time))})`;
    if (o.status === "cancelled") {
      if (o.refund_error) out.push(`${who} was cancelled but the refund didn't go through: refund it on the Clover device.`);
      continue;
    }
    if (o.printed && o.printed !== "sent") out.push(`${who} didn't print on the order printer.`);
    if (o.emailed === false) out.push(`${who}: the order email didn't reach the restaurant's inbox.`);
  }
  return out;
}

/** The email: { subject, html, text } */
export function nightlyMessage(env, r, issues, tomorrow = null, gifts = "") {
  const n = r.now, b = r.before;
  const vs = shortDate(r.compare.from);
  const busiest = [...r.hours].sort((x, y) => y.store + y.online - (x.store + x.online))[0];
  const rows = [
    ["Sales", `${cents(n.sales)}${change(n.sales, b.sales) ? ` (${change(n.sales, b.sales)} vs ${vs})` : ""}`],
    ...(r.clover ? [["In store", `${cents(n.store.sales)} · ${plural(n.store.checks, "check")}`]] : []),
    ["Online", `${cents(n.online.sales)} · ${plural(n.online.orders, "order")}`],
    ...(n.catering?.payments ? [["Catering", `${cents(n.catering.sales)} · ${plural(n.catering.payments, "payment")} by link`]] : []),
    ["Average check", n.checks ? cents(n.average) : "—"],
    ["Tips", cents(n.tips)],
    ["Sales tax", cents(n.tax)],
    ...(n.refunds ? [["Refunds", "−" + cents(n.refunds)]] : []),
    ["Taken in", cents(n.taken)],
    ...(gifts ? [["Gift cards", gifts]] : []),
  ];
  const paid = r.tenders.map((t) => `${t.name} ${cents(t.amount)}`);
  const dishes = r.dishes.filter((d) => d.kind === "food").slice(0, 5).map((d) => `${d.name}: ${d.store + d.online}`);
  const notes = [
    ...(r.sample ? ["The in-store numbers are made up, for the sandbox."] : []),
    ...(r.error ? [`In-store sales are missing: ${r.error}`] : []),
    ...(!r.clover ? ["In-store sales aren't included until the Clover keys are saved."] : []),
  ];
  // Tomorrow's reservations, and big-party requests still waiting for an answer
  const booked = tomorrow && (tomorrow.parties || tomorrow.requests)
    ? [tomorrow.parties ? `${plural(tomorrow.parties, "reservation")}, ${plural(tomorrow.guests, "guest")}` : "", tomorrow.requests ? `${plural(tomorrow.requests, "request")} to answer` : ""].filter(Boolean).join(" · ")
    : "";
  const subject = `${longDate(r.from)}: ${money(n.sales)} in sales`;
  const table = `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:15px;margin:0 0 20px;">` +
    rows.map(([k, v], i) => `<tr><td style="padding:4px 16px 4px 0;color:#6b5e57;white-space:nowrap;">${escapeHtml(k)}</td><td style="padding:4px 0;${i === 0 ? "font-weight:bold;" : ""}">${escapeHtml(v)}</td></tr>`).join("") + `</table>`;
  const para = (label, text) => `<p style="margin:0 0 12px;"><strong>${escapeHtml(label)}</strong> ${escapeHtml(text)}</p>`;
  const html = layout(subject, [
    table,
    paid.length ? para("How it was paid:", paid.join(" · ")) : "",
    dishes.length ? para("Most ordered:", dishes.join(" · ")) : "",
    busiest ? para("Busiest hour:", `${hourText(busiest.hour)} (${cents(busiest.store + busiest.online)})`) : "",
    booked ? para("Tomorrow:", booked) : "",
    issues.length ? `<p style="margin:20px 0 6px;"><strong>Needs a look</strong></p><ul style="margin:0 0 16px;padding-left:20px;">${issues.map((x) => `<li style="margin:0 0 4px;">${escapeHtml(x)}</li>`).join("")}</ul>` : "",
    notes.map((x) => `<p style="margin:0 0 12px;color:#6b5e57;">${escapeHtml(x)}</p>`).join(""),
    `<p style="margin:16px 0 0;">More in the kitchen app's Sales tab: <a href="${escapeHtml(site(env))}/kitchen#history" style="color:#7a1f1f;">${escapeHtml(site(env).replace(/^https?:\/\//, ""))}/kitchen</a></p>`,
    `<p style="margin:12px 0 0;font-size:13px;color:#6b5e57;">Sales are food and drink before tax and tips. This email comes every night at 10; turn it off in the kitchen app under Settings.</p>`,
  ].join(""));
  const text = [
    subject, "",
    ...rows.map(([k, v]) => `${k}: ${v}`), "",
    ...(paid.length ? [`How it was paid: ${paid.join(", ")}`] : []),
    ...(dishes.length ? [`Most ordered: ${dishes.join(", ")}`] : []),
    ...(busiest ? [`Busiest hour: ${hourText(busiest.hour)} (${cents(busiest.store + busiest.online)})`] : []),
    ...(booked ? [`Tomorrow: ${booked}`] : []),
    ...(issues.length ? ["", "Needs a look:", ...issues.map((x) => `- ${x}`)] : []),
    ...(notes.length ? ["", ...notes] : []),
    "", `More in the kitchen app: ${site(env)}/kitchen#history`,
  ].join("\n");
  return { subject, html, text };
}

/**
 * Sends today's email if it's time (or right away with `now: true`).
 * Returns { sent, reason }.
 */
export async function nightlyEmail(env, at, { now: rightAway = false } = {}) {
  if (!env.RESEND_API_KEY || !env.CATERING_TO_EMAIL || !env.CATERING_FROM_EMAIL) return { sent: false, reason: "Email isn't set up yet." };
  const t = tehachapiNow(at);
  const s = await getSettings(env);
  if (!rightAway) {
    if (s.nightlyEmail === false) return { sent: false, reason: "off" };
    if (t.minutes < NIGHTLY_AT) return { sent: false, reason: "not yet" };
    if (s.nightlySent?.date === t.date) return { sent: false, reason: "already sent" };
  }
  const report = await salesReport(env, t.date, t.date, at);
  const issues = needsALook(await ordersOn(env, t.date));
  if (!rightAway && !report.now.sales && !report.now.checks && !issues.length) {
    await setSetting(env, "nightlySent", { date: t.date, skipped: "no sales" });
    return { sent: false, reason: "no sales" };
  }
  let tomorrow = null;
  try { tomorrow = await tomorrowReservations(env, t.date); } catch (err) { console.error("Couldn't count tomorrow's reservations:", err.message); }
  // Anyone still clocked in, and forgotten clock-outs (not a reason to send on a day without sales)
  let clock = [];
  try { clock = await timesheetNotes(env, at); } catch (err) { console.error("Couldn't read the timesheet:", err.message); }
  // Gift cards: the day's, and anything that doesn't match Clover (giftcards.js)
  let gifts = { line: "", issues: [] };
  try { gifts = await giftNightNotes(env, t.date, report); } catch (err) { console.error("Couldn't check the gift cards:", err.message); }
  const m = nightlyMessage(env, report, [...issues, ...gifts.issues, ...clock], tomorrow, gifts.line);
  await sendEmail(env.RESEND_API_KEY, { from: senderFor(env, "kitchen"), to: [env.CATERING_TO_EMAIL], subject: m.subject, html: m.html, text: m.text });
  if (!rightAway) await setSetting(env, "nightlySent", { date: t.date, at: at.toISOString() });
  return { sent: true, reason: "" };
}
