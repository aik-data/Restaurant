/*
 * Reservations (perfettotehachapi.com/reserve, and the kitchen app's Reservations tab).
 * ------------------------------------------------------------
 * The rules are in site/src/lib/reservations.js, shared with the Reserve page: each party
 * holds tables for its seated time (a 2-top 1 table for 1 hour 15 minutes ... an 8-top 2
 * tables for 2 hours), and a time is open while the tables held stay within the owners'
 * limit (4 to start; any one night can have its own) and fewer than 2 parties start then.
 *
 * Online booking is OFF until the owners turn it on in the kitchen app. Then guests book
 * up to 6 (bigger parties send a request the restaurant confirms or declines), from today
 * until 3 PM to 30 days out (the owners can change both). Each booking alerts the owners' phones and emails the
 * restaurant; the guest gets a confirmation with a link to see or cancel it, and a reminder
 * on the morning of (bookings made that day don't need one).
 * The kitchen app can add a reservation (a phone call) and change or cancel one. Past
 * the limits it asks first, and a booking added anyway is flagged with how far over it went.
 * The owners' view keeps a reservation log: each reservation that comes in (booked or cancelled
 * online, or added by the kitchen staff) is new to them, with a badge on the tab and a note on
 * the screen, until an owner taps Got it (or changes, confirms or declines it).
 *
 *   GET  /reservations/times?date&party  -> { on, dates, date, party, times, today, until, closures, ... }
 *   POST /reservations         { date, time, party, name, phone, email, notes, specials }
 *   GET  /reservations/manage?r&t        -> the guest's reservation (r: its id, t: its key)
 *   POST /reservations/cancel  { r, t }  -> the guest cancels it
 *   GET  /kitchen/reservations?date      -> a night's reservations, its timeline, the next two weeks
 *   POST /kitchen/reservations { action, ... } -> add, edit, status, confirm, decline;
 *                                           settings, night and seen (the owners)
 */
import { PERFETTO as DATA } from "../../site/src/lib/menu-data.js";
import { addDays, hoursOn, tehachapiNow, timeLabel, toHHMM, toMinutes } from "../../site/src/lib/pickup.js";
import {
  HOLDING, MAX_PARTY, MAX_TABLES, STEP, bookingDates, closedReason, fits, minutesText, openTimes, reservationSettings,
  seating, tablesOn, timeline, timesOn,
} from "../../site/src/lib/reservations.js";
import { addLog, database, getSettings, hasDatabase, recentSends, recordSend, setSetting } from "./store.js";
import { saveCustomer } from "./promos.js";
import { reservationBadges } from "./guests.js";
import { notify, inBackground } from "./push.js";
import { clean, oneLine, escapeHtml, layout, detailsTableHtml, sendEmail, senderFor, respond, nowFor, isEmail, isPhone, isDate, readJson, clientKey } from "./shared.js";

// Online bookings from one connection in an hour (each emails the restaurant and the guest)
export const RESERVATIONS_PER_HOUR = 6;
// The morning reminder goes out from this time (minutes past midnight) on the day
export const REMIND_AT = 10 * 60;
const STATUSES = ["booked", "requested", "seated", "noshow", "cancelled", "declined"];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const number = (r) => "R-" + (1000 + r.id);
const site = (env) => String(env.SITE_URL || "https://perfettotehachapi.com").replace(/\/+$/, "");
const inbox = (env) => String(env.CATERING_TO_EMAIL || DATA.info.orderEmail || "").split(",").map((s) => s.trim()).filter(Boolean);
const fromFor = (env) => senderFor(env, "reservation");
export const longDate = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
export const shortDate = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const guests = (n) => `${n} ${n === 1 ? "guest" : "guests"}`;
const tablesWord = (n) => `${n} ${n === 1 ? "table" : "tables"}`;
const at = (r) => `${shortDate(r.date)} at ${timeLabel(toMinutes(r.time))}`;
const manageLink = (env, r) => `${site(env)}/reservation?r=${r.id}&t=${r.token}`;

/** The settings with closures (holiday closures and special hours from the Hours tab) */
async function context(env) {
  const s = await getSettings(env);
  return { s, settings: reservationSettings(s.reservations), live: { closures: s.closures || [] }, schedule: DATA.info.schedule };
}

/* ---------- the database ---------- */

const row = (r) => r && ({ ...r, emailed: r.emailed == null ? null : !!r.emailed, confirmation_sent: r.confirmation_sent == null ? null : !!r.confirmation_sent });

/** Every reservation on a date (all statuses), by time */
export async function reservationsOn(env, date) {
  const d = await database(env);
  const { results } = await d.prepare("SELECT * FROM reservations WHERE date = ?1 ORDER BY time, id").bind(date).all();
  return results.map(row);
}

export async function getReservation(env, id) {
  if (!Number.isInteger(id) || id < 1) return null;
  const d = await database(env);
  return row(await d.prepare("SELECT * FROM reservations WHERE id = ?1").bind(id).first());
}

async function insertReservation(env, r) {
  const d = await database(env);
  const res = await d.prepare(
    "INSERT INTO reservations (date, time, party, tables, minutes, name, phone, email, notes, status, source, over, token, created_at, created_by, seen_at, seen_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)"
  ).bind(r.date, r.time, r.party, r.tables, r.minutes, r.name, r.phone, r.email, r.notes, r.status, r.source, r.over || "", r.token, r.created_at, r.created_by || "", r.seen_at || null, r.seen_by || "").run();
  return getReservation(env, Number(res.meta.last_row_id));
}

const FIELDS = new Set(["date", "time", "party", "tables", "minutes", "name", "phone", "email", "notes", "status", "over", "status_at", "status_by", "reminded_at", "emailed", "confirmation_sent", "seen_at", "seen_by"]);

async function setFields(env, id, fields) {
  const keys = Object.keys(fields).filter((k) => FIELDS.has(k));
  if (!keys.length) return;
  const d = await database(env);
  const vals = keys.map((k) => (typeof fields[k] === "boolean" ? (fields[k] ? 1 : 0) : fields[k]));
  await d.prepare(`UPDATE reservations SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(", ")} WHERE id = ?1`).bind(id, ...vals).run();
}

/** A long random key for the guest's link */
function randomKey() {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function sameText(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** "5 of 4 tables 6:00–7:15 PM; 3 parties starting at 6:00 PM" */
export function overText(f, limit, perStart, time) {
  const parts = [];
  if (f.tablesOver) parts.push(`${f.peak} of ${limit} tables ${timeLabel(f.from).replace(/ [AP]M$/, "")}–${timeLabel(f.to)}`);
  if (f.startsOver) parts.push(`${f.starting + 1} parties starting at ${timeLabel(toMinutes(time))} (limit ${perStart})`);
  return parts.join("; ");
}

/* ---------- emails ---------- */

function detailRows(r, { contact = false } = {}) {
  const end = toMinutes(r.time) + r.minutes;
  return [
    ["Reservation", number(r)],
    ["Date", longDate(r.date)],
    ["Time", timeLabel(toMinutes(r.time))],
    ["Party", guests(r.party)],
    ...(contact ? [["Name", r.name], ["Phone", r.phone || "—"], ["Email", r.email || "—"], ["Holds", `${tablesWord(r.tables)} until ${timeLabel(end)}`]] : []),
  ];
}

const notesHtml = (r) => (r.notes ? `<p style="margin:16px 0 0;"><strong>Notes:</strong> ${escapeHtml(r.notes)}</p>` : "");
const callUs = `<a href="${DATA.info.phoneHref}" style="color:#b8402f;">${escapeHtml(DATA.info.phone)}</a>`;
const signOff = `<p style="margin:16px 0 0;">Thank you,<br>The Perfetto family</p>`;
const button = (href, text) => `<p style="margin:20px 0 0;"><a href="${escapeHtml(href)}" style="display:inline-block;background:#7a1f1f;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:bold;">${escapeHtml(text)}</a></p>`;

/** To the restaurant: kind = "new" | "request" | "cancelled" */
export function restaurantMessage(env, r, kind) {
  const titles = {
    new: `New reservation ${number(r)}`,
    request: `Reservation request ${number(r)}: party of ${r.party}`,
    cancelled: `Cancelled: reservation ${number(r)}`,
  };
  const subject = {
    new: `Reservation ${number(r)}: ${at(r)}, ${guests(r.party)} (${r.name})`,
    request: `Reservation request ${number(r)}: party of ${r.party}, ${at(r)}. Confirm or decline in the app`,
    cancelled: `Cancelled: reservation ${number(r)}, ${at(r)}, ${guests(r.party)} (${r.name})`,
  }[kind];
  const lead = {
    new: "It's in the kitchen app's Reservations tab.",
    request: `A party of ${r.party} is bigger than guests can book online, so it's waiting for you: confirm or decline it in the kitchen app's Reservations tab. The guest is told you'll be in touch.`,
    cancelled: "The guest cancelled it online. Its tables are free again.",
  }[kind];
  const html = layout(titles[kind], `
    <p style="margin:0 0 16px;">${escapeHtml(lead)}</p>
    ${detailsTableHtml(detailRows(r, { contact: true }))}
    ${notesHtml(r)}
    <p style="margin:16px 0 0;font-size:14px;"><a href="${escapeHtml(site(env))}/kitchen#reservations" style="color:#7a1f1f;">Open the Reservations tab</a>${r.email ? `. Reply to this email to reach ${escapeHtml(r.name)}.` : ""}</p>
  `);
  const text = [titles[kind], "", lead, "", ...detailRows(r, { contact: true }).map(([k, v]) => `${k}: ${v}`), ...(r.notes ? ["", `Notes: ${r.notes}`] : []),
    "", `Reservations tab: ${site(env)}/kitchen#reservations`].join("\n");
  return { subject, html, text };
}

/** To the guest: kind = "booked" | "requested" | "confirmed" | "declined" | "cancelled" | "reminder" */
export function guestMessage(env, r, kind, note = "") {
  const first = r.name.split(" ")[0];
  const when = `${longDate(r.date)} at ${timeLabel(toMinutes(r.time))}`;
  const link = manageLink(env, r);
  const place = `${escapeHtml(DATA.info.name)}, ${escapeHtml(DATA.info.address)}, ${escapeHtml(DATA.info.city)}`;
  const copy = {
    booked: {
      subject: `Your table at Perfetto: ${shortDate(r.date)} at ${timeLabel(toMinutes(r.time))}, ${guests(r.party)}`,
      title: `You're booked, ${first}!`,
      lead: `We'll see you on ${when}, a table for ${r.party}.`,
      link: "See or cancel your reservation",
    },
    requested: {
      subject: `We got your reservation request: party of ${r.party}, ${shortDate(r.date)}`,
      title: `Thanks, ${first}! We got your request.`,
      lead: `You asked for a table for ${r.party} on ${when}. For a party this size we check the dining room first, so it isn't booked yet: we'll email or call you soon to confirm.`,
      link: "See or cancel your request",
    },
    confirmed: {
      subject: `Confirmed: your table at Perfetto, ${shortDate(r.date)} at ${timeLabel(toMinutes(r.time))}, ${guests(r.party)}`,
      title: `You're booked, ${first}!`,
      lead: `Good news: your table for ${r.party} on ${when} is confirmed.`,
      link: "See or cancel your reservation",
    },
    declined: {
      subject: `About your reservation request for ${shortDate(r.date)}`,
      title: `Sorry, ${first}`,
      lead: `We can't fit a party of ${r.party} on ${when}. Please call us and we'll find a time that works.`,
      link: "",
    },
    cancelled: {
      subject: `Cancelled: your reservation for ${shortDate(r.date)} at ${timeLabel(toMinutes(r.time))}`,
      title: "Your reservation is cancelled",
      lead: `Your table for ${r.party} on ${when} is cancelled. We hope to see you another time.`,
      link: "",
    },
    reminder: {
      subject: `See you tonight at ${timeLabel(toMinutes(r.time))}: your table at Perfetto`,
      title: `See you tonight, ${first}!`,
      lead: `A reminder of your table for ${r.party} tonight at ${timeLabel(toMinutes(r.time))}.`,
      link: "Can't make it? Cancel here",
    },
  }[kind];
  const html = layout(copy.title, `
    <p style="margin:0 0 16px;font-size:17px;"><strong>${escapeHtml(copy.lead)}</strong></p>
    ${note ? `<p style="margin:0 0 16px;white-space:pre-wrap;">${escapeHtml(note)}</p>` : ""}
    ${kind === "declined" || kind === "cancelled" ? "" : `<p style="margin:0 0 16px;">${place}</p>`}
    ${detailsTableHtml(detailRows(r))}
    ${kind === "declined" || kind === "cancelled" ? "" : notesHtml(r)}
    ${copy.link ? button(link, copy.link) : ""}
    <p style="margin:24px 0 0;">Questions or changes? Call us at ${callUs}${kind === "declined" || kind === "cancelled" ? "" : " or reply to this email"}.</p>
    ${signOff}
  `);
  const text = [copy.title, "", copy.lead, ...(note ? ["", note] : []), "", ...detailRows(r).map(([k, v]) => `${k}: ${v}`),
    ...(kind === "declined" || kind === "cancelled" ? [] : ["", `${DATA.info.name}, ${DATA.info.address}, ${DATA.info.city}`]),
    ...(copy.link ? ["", `${copy.link}: ${link}`] : []), "", `Questions? Call ${DATA.info.phone}.`, "", "The Perfetto family"].join("\n");
  return { subject: copy.subject, html, text };
}

/** Emails one; true if it went. Never throws. */
async function mail(env, to, replyTo, m) {
  const from = fromFor(env);
  if (!env.RESEND_API_KEY || !from || !to.length) return false;
  try {
    await sendEmail(env.RESEND_API_KEY, { from, to, ...(replyTo.length ? { reply_to: replyTo } : {}), ...m });
    return true;
  } catch (err) {
    console.error("A reservation email failed:", err.message);
    return false;
  }
}
const toGuest = (env, r, kind, note) => (r.email ? mail(env, [r.email], inbox(env), guestMessage(env, r, kind, note)) : Promise.resolve(false));
const toRestaurant = (env, r, kind) => mail(env, inbox(env), r.email ? [r.email] : [], restaurantMessage(env, r, kind));

/* ---------- the website ---------- */

const CLOSED_WORDS = {
  off: "We aren't taking reservations online right now. Walk-ins are always welcome.",
  range: "Please choose a date from the calendar.",
  closed: "We're closed that day. Please choose another date.",
  cutoff: (s) => `Online reservations for tonight close at ${timeLabel(toMinutes(s.cutoff)).replace(":00", "")}. Please choose another day.`,
};

/** What the Reserve page needs for a date and party size */
async function timesFor(env, url, now) {
  const { settings, live, schedule } = await context(env);
  if (!settings.on) return { on: false, phone: DATA.info.phone };
  const dates = bookingDates(settings, schedule, live, now);
  const asked = url.searchParams.get("date") || "";
  const date = dates.includes(asked) ? asked : dates[0] || "";
  const party = Math.min(MAX_PARTY, Math.max(1, Math.floor(Number(url.searchParams.get("party"))) || 2));
  const list = date ? await reservationsOn(env, date) : [];
  // The calendar shows the whole booking window: today to `days` out, with any holiday closures in it
  const today = tehachapiNow(now).date, until = addDays(today, settings.days);
  const closures = live.closures
    .filter((c) => c.type !== "hours" && c.start <= until && (c.end || c.start) >= today)
    .map((c) => ({ start: c.start, end: c.end || c.start, note: String(c.note || "") }));
  return {
    on: true, phone: DATA.info.phone, dates, date, party,
    times: date ? openTimes(list, date, party, settings, schedule, live, now) : [],
    maxOnline: settings.maxOnline, maxParty: MAX_PARTY, days: settings.days, cutoff: settings.cutoff, today, until, closures,
  };
}

/** The guest's reservation, if the link's key matches */
async function byLink(env, r, t) {
  const found = await getReservation(env, Math.floor(Number(r)));
  return found && t && sameText(found.token, t) ? found : null;
}

/** Can the guest still cancel it online? (Not once it has started.) */
function canCancel(r, now) {
  if (r.status !== "booked" && r.status !== "requested") return false;
  const t = tehachapiNow(now);
  return r.date > t.date || (r.date === t.date && toMinutes(r.time) > t.minutes);
}

const forGuest = (r, now) => ({
  number: number(r), status: r.status, date: r.date, dateLabel: longDate(r.date), time: r.time, timeLabel: timeLabel(toMinutes(r.time)),
  party: r.party, name: r.name, notes: r.notes, canCancel: canCancel(r, now), phone: DATA.info.phone,
});

async function book(request, env, origin, ctx, now) {
  const body = await readJson(request, 4000);
  if (!body || typeof body !== "object") return respond(400, { error: "Invalid request." }, origin);
  if (clean(body.website, 200)) return respond(200, { ok: true }, origin); // spam trap
  const { settings, live, schedule } = await context(env);
  const date = String(body.date || "");
  const time = String(body.time || "");
  const party = Number(body.party);
  const name = oneLine(clean(body.name, 100));
  const phone = oneLine(clean(body.phone, 40));
  const email = oneLine(clean(body.email, 200));
  const notes = oneLine(clean(body.notes, 300));
  if (!settings.on) return respond(400, { error: CLOSED_WORDS.off, off: true }, origin);
  if (!Number.isInteger(party) || party < 1 || party > MAX_PARTY) return respond(400, { error: `For a party bigger than ${MAX_PARTY}, please send us a private event request (perfettotehachapi.com/events).` }, origin);
  if (!isDate(date)) return respond(400, { error: "Please choose a date." }, origin);
  const why = closedReason(date, settings, schedule, live, now);
  if (why) return respond(400, { error: typeof CLOSED_WORDS[why] === "function" ? CLOSED_WORDS[why](settings) : CLOSED_WORDS[why] }, origin);
  if (!name) return respond(400, { error: "Please enter your name." }, origin);
  if (!isPhone(phone)) return respond(400, { error: "Please enter a phone number we can reach you at." }, origin);
  if (!isEmail(email)) return respond(400, { error: "Please enter a valid email address." }, origin);

  const list = await reservationsOn(env, date);
  const slot = openTimes(list, date, party, settings, schedule, live, now).find((x) => x.time === time);
  if (!slot) return respond(400, { error: "Please choose one of the times shown." }, origin);
  if (!slot.open) return respond(409, { error: "Sorry, that time just filled up. Please choose another one.", taken: true }, origin);
  // One reservation per guest a night (a second one is a change: they can cancel the first)
  const mine = list.find((r) => r.email.toLowerCase() === email.toLowerCase() && (r.status === "booked" || r.status === "requested"));
  if (mine) return respond(400, { error: `You already have a reservation that night at ${timeLabel(toMinutes(mine.time))}. To change it, cancel it with the link in your confirmation email and book again, or call us at ${DATA.info.phone}.` }, origin);

  const who = clientKey(request);
  if (who && (await recentSends(env, "reserve", who, 60)) >= RESERVATIONS_PER_HOUR) {
    return respond(429, { error: `You've made several reservations in the last hour. For more, please call us at ${DATA.info.phone}.` }, origin);
  }

  const asking = party > settings.maxOnline;
  const { tables, minutes } = seating(party);
  let r = await insertReservation(env, {
    date, time, party, tables, minutes, name, phone, email: email.toLowerCase(), notes,
    status: asking ? "requested" : "booked", source: "online", token: randomKey(), created_at: now.toISOString(), created_by: "",
  });
  // Two guests booking the last table at once: the earlier booking keeps it
  if (!asking) {
    const before = (await reservationsOn(env, date)).filter((x) => x.id < r.id);
    if (!fits(before, time, party, tablesOn(settings, date), settings.perStart).ok) {
      await (await database(env)).prepare("DELETE FROM reservations WHERE id = ?1").bind(r.id).run();
      return respond(409, { error: "Sorry, that time just filled up. Please choose another one.", taken: true }, origin);
    }
  }
  if (who) await recordSend(env, "reserve", who);

  // The customer list (and the email list if they ticked the box), an alert on the owners' phones, the emails
  try {
    await saveCustomer(env, { name, email, phone }, body.specials === true, now, "reservation");
  } catch (err) { console.error("Couldn't save the reservation's customer:", err.message); }
  const pushed = notify(env, {
    title: asking ? `Reservation request ${number(r)}: party of ${party}` : `New reservation ${number(r)}`,
    body: `${at(r)} · ${guests(party)} · ${name}${asking ? " · confirm or decline" : ""}`,
    tag: number(r),
    url: "#reservations",
  });
  const [emailed, confirmationSent] = await Promise.all([toRestaurant(env, r, asking ? "request" : "new"), toGuest(env, r, asking ? "requested" : "booked")]);
  await setFields(env, r.id, { emailed, confirmation_sent: confirmationSent });
  await inBackground(ctx, pushed);
  r = { ...r, emailed, confirmation_sent: confirmationSent };
  return respond(200, { ok: true, ...forGuest(r, now), confirmationSent, manage: manageLink(env, r).replace(site(env), "") }, origin);
}

async function cancelOnline(request, env, origin, ctx, now) {
  const body = (await readJson(request, 2000)) || {};
  const r = await byLink(env, body.r, String(body.t || ""));
  if (!r) return respond(404, { error: "We couldn't find that reservation. Please call us." }, origin);
  if (r.status === "cancelled") return respond(200, { ok: true, ...forGuest(r, now) }, origin);
  if (!canCancel(r, now)) return respond(400, { error: `This reservation can't be cancelled online anymore. Please call us at ${DATA.info.phone}.` }, origin);
  // New to the owners again: it shows in their reservation log as cancelled online
  await setFields(env, r.id, { status: "cancelled", status_at: now.toISOString(), status_by: "guest", seen_at: null, seen_by: "" });
  const done = { ...r, status: "cancelled" };
  await addLog(env, "Website", `${r.name} cancelled reservation ${number(r)} (${at(r)}, ${guests(r.party)}) online`);
  const pushed = notify(env, { title: `Cancelled: reservation ${number(r)}`, body: `${at(r)} · ${guests(r.party)} · ${r.name}`, tag: number(r), url: "#reservations" });
  await Promise.all([toRestaurant(env, done, "cancelled"), toGuest(env, done, "cancelled")]);
  await inBackground(ctx, pushed);
  return respond(200, { ok: true, ...forGuest(done, now) }, origin);
}

/** /reservations/... from the website, or null for another path */
export async function handleReservations(request, env, origin, path, ctx) {
  if (!path.startsWith("/reservations")) return null;
  if (!hasDatabase(env)) return respond(503, { error: `Online reservations aren't set up yet. Please call us at ${DATA.info.phone}.` }, origin);
  const now = nowFor(env);
  const url = new URL(request.url);
  if (path === "/reservations/times" && request.method === "GET") return respond(200, await timesFor(env, url, now), origin);
  if (path === "/reservations" && request.method === "POST") return book(request, env, origin, ctx, now);
  if (path === "/reservations/manage" && request.method === "GET") {
    const r = await byLink(env, url.searchParams.get("r"), url.searchParams.get("t") || "");
    if (!r) return respond(404, { error: "We couldn't find that reservation. Please call us." }, origin);
    return respond(200, forGuest(r, now), origin);
  }
  if (path === "/reservations/cancel" && request.method === "POST") return cancelOnline(request, env, origin, ctx, now);
  return respond(404, { error: "Not found" }, origin);
}

/* ---------- the kitchen app ---------- */

const pending = (r) => r.status === "requested";
const holding = (r) => HOLDING.includes(r.status);

/** A reservation as the app shows it (kitchen staff don't see email addresses, as with orders) */
function forApp(r, role) {
  const end = toMinutes(r.time) + r.minutes;
  const out = { ...r, number: number(r), label: timeLabel(toMinutes(r.time)), end: toHHMM(end), endLabel: timeLabel(end), hasEmail: !!r.email };
  delete out.token;
  if (role !== "owner") delete out.email;
  return out;
}

/**
 * The Reservations tab's summary in the app's state: is it on, tonight's count, requests waiting.
 * For the owners, also the reservations new to them (newest first, for the note on the screen),
 * how many, and the tab's badge: new ones and requests waiting, each counted once.
 */
export async function reservationSummary(env, settingsRaw, today, role) {
  const settings = reservationSettings(settingsRaw);
  const d = await database(env);
  const tonight = await d.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(party), 0) AS g FROM reservations WHERE date = ?1 AND status IN ('booked', 'seated')").bind(today).first();
  const asks = await d.prepare("SELECT COUNT(*) AS n FROM reservations WHERE date >= ?1 AND status = 'requested'").bind(today).first();
  const out = { on: settings.on, tonight: Number(tonight?.n || 0), guests: Number(tonight?.g || 0), requests: Number(asks?.n || 0) };
  if (role !== "owner") return out;
  const { results } = await d.prepare(`SELECT * FROM reservations WHERE seen_at IS NULL ORDER BY ${CAME_AT} DESC, id DESC LIMIT 20`).all();
  const counts = await d.prepare(
    "SELECT SUM(CASE WHEN seen_at IS NULL THEN 1 ELSE 0 END) AS fresh, COUNT(*) AS badge FROM reservations WHERE seen_at IS NULL OR (status = 'requested' AND date >= ?1)"
  ).bind(today).first();
  return { ...out, unseen: results.map((r) => news(row(r))), unseenCount: Number(counts?.fresh || 0), badge: Number(counts?.badge || 0) };
}

/* ---------- the owners' reservation log ---------- */

// The log shows the last two weeks (a new one stays until an owner taps Got it, however old)
const LOG_DAYS = 14;
const LOG_MAX = 40;
// When it came in: a guest's cancellation online comes in when they cancel
const CAME_AT = "(CASE WHEN status = 'cancelled' AND status_by = 'guest' THEN status_at ELSE created_at END)";

/** How a reservation came in: booked online (or a big party's request), added in the app (by whom), or cancelled online */
function came(r) {
  if (r.status === "cancelled" && r.status_by === "guest") return { kind: "cancelled", at: r.status_at || r.created_at, by: "" };
  return r.source === "online" ? { kind: "online", at: r.created_at, by: "" } : { kind: "added", at: r.created_at, by: r.created_by || "" };
}

/** A reservation new to the owners, with the words for the note on the screen */
function news(r) {
  const c = came(r);
  const what = `${r.name}, ${guests(r.party)}, ${at(r)}`;
  const text = c.kind === "cancelled" ? `Cancelled online: reservation ${number(r)} (${what})`
    : c.kind === "added" ? `${c.by || "The kitchen"} added reservation ${number(r)}: ${what}`
    : r.status === "requested" ? `Reservation request ${number(r)}: party of ${r.party}, ${at(r)} (${r.name})`
    : `New reservation ${number(r)}: ${what}`;
  return { id: r.id, number: number(r), kind: c.kind, at: c.at, text };
}

/** The log: the new ones first, then the last two weeks', each as it came in (newest first) */
async function reservationLog(env, now) {
  const d = await database(env);
  const since = new Date(now.getTime() - LOG_DAYS * 864e5).toISOString();
  const { results } = await d.prepare(
    `SELECT * FROM reservations WHERE seen_at IS NULL OR ${CAME_AT} >= ?1 ORDER BY (seen_at IS NULL) DESC, ${CAME_AT} DESC, id DESC LIMIT ?2`
  ).bind(since, LOG_MAX).all();
  return results.map((r) => ({ ...forApp(row(r), "owner"), came: came(r) }));
}

/** A night in the Reservations tab: its reservations, tables held through the evening, the next two weeks */
export async function reservationsScreen(env, role, date, now) {
  const { settings, live, schedule } = await context(env);
  const today = tehachapiNow(now).date;
  if (!isDate(date)) date = today;
  const list = await reservationsOn(env, date);
  const limit = tablesOn(settings, date);
  const hours = hoursOn(date, schedule, live);
  const times = timesOn(date, schedule, live);
  // The timeline runs from opening (or the first booking) to closing (or the last table's end)
  const starts = list.filter(holding).map((r) => toMinutes(r.time));
  const ends = list.filter(holding).map((r) => toMinutes(r.time) + r.minutes);
  const first = Math.min(hours ? toMinutes(hours.open) : 24 * 60, ...starts);
  const last = Math.max(hours ? toMinutes(hours.close) : 0, ...ends);
  const d = await database(env);
  const { results: ahead } = await d.prepare(
    "SELECT date, status, COUNT(*) AS n, SUM(party) AS g FROM reservations WHERE date >= ?1 AND date <= ?2 AND status IN ('booked', 'seated', 'requested') GROUP BY date, status"
  ).bind(today, addDays(today, 13)).all();
  const week = [];
  for (let i = 0; i < 14; i++) {
    const day = addDays(today, i);
    const rows = ahead.filter((x) => x.date === day);
    const sum = (f) => rows.filter(f).reduce((t, x) => t + Number(x.n), 0);
    week.push({
      date: day, closed: !hoursOn(day, schedule, live), limit: tablesOn(settings, day), own: day in settings.nights,
      parties: sum((x) => x.status !== "requested"),
      guests: rows.filter((x) => x.status !== "requested").reduce((t, x) => t + Number(x.g || 0), 0),
      requests: sum((x) => x.status === "requested"),
    });
  }
  const { results: asks } = await d.prepare("SELECT * FROM reservations WHERE date >= ?1 AND status = 'requested' ORDER BY date, time").bind(today).all();
  const kept = list.filter(holding);
  // Each guest's badge: which visit this is, a regular, their no-shows and online orders
  const badges = await reservationBadges(env, [...list, ...asks]);
  const withBadge = (r) => ({ ...forApp(r, role), guest: badges.get(r.id) || null });
  return {
    date, today,
    settings: { ...settings, nights: undefined },
    nights: settings.nights,
    limit,
    night: date in settings.nights ? settings.nights[date] : null,
    hours: hours ? { open: hours.open, close: hours.close, note: hours.note || "" } : null,
    times: times.map((m) => ({ time: toHHMM(m), label: timeLabel(m) })),
    list: list.map(withBadge),
    timeline: first < last ? timeline(list, first, last) : [],
    counts: {
      parties: kept.length, guests: kept.reduce((t, r) => t + r.party, 0),
      seated: list.filter((r) => r.status === "seated").length, noshow: list.filter((r) => r.status === "noshow").length,
      cancelled: list.filter((r) => r.status === "cancelled").length, over: kept.filter((r) => r.over).length,
    },
    week,
    requests: asks.map((r) => withBadge(row(r))),
    rules: [1, 2, 3, 4, 5, 6, 7, 8].map((p) => ({ party: p, ...seating(p), text: minutesText(seating(p).minutes) })),
    canOnline: !!(env.RESEND_API_KEY && fromFor(env)),
    // The owners' reservation log
    log: role === "owner" ? await reservationLog(env, now) : undefined,
  };
}

/** Thrown when a change would go past the limits and wasn't marked to go ahead anyway */
export class OverLimit extends Error {
  constructor(message, over) { super(message); this.over = over; }
}

/** Reads and checks a reservation's details from the app */
function readDetails(a, refuse, today) {
  const date = String(a.date || "");
  const time = String(a.time || "");
  const party = Number(a.party);
  const name = oneLine(clean(a.name, 100));
  const phone = oneLine(clean(a.phone, 40));
  const email = oneLine(clean(a.email, 200)).toLowerCase();
  const notes = oneLine(clean(a.notes, 300));
  if (!isDate(date)) refuse("Choose the date.");
  if (date < today) refuse("That date has passed.");
  if (date > addDays(today, 365)) refuse("Choose a date within the next year.");
  if (!HHMM.test(time) || toMinutes(time) % 5) refuse("Choose the time.");
  if (!Number.isInteger(party) || party < 1 || party > MAX_PARTY) refuse(`Enter a party of 1 to ${MAX_PARTY}.`);
  if (!name) refuse("Enter the guest's name.");
  if (phone && !isPhone(phone)) refuse("That phone number looks too short.");
  if (email && !isEmail(email)) refuse("That email address doesn't look right.");
  if (!phone && !email) refuse("Enter a phone number (or an email address) to reach the guest.");
  return { date, time, party, name, phone, email, notes };
}

/**
 * Checks a booking against the night's limits. Over them: without `override` it stops with
 * OverLimit (the app asks "Add anyway?"); with it, returns how far over it went, for the flag.
 */
async function checkLimits(env, settings, { date, time, party }, skipId, override) {
  const list = await reservationsOn(env, date);
  const limit = tablesOn(settings, date);
  const f = fits(list, time, party, limit, settings.perStart, skipId);
  if (f.ok) return "";
  const text = overText(f, limit, settings.perStart, time);
  if (!override) {
    const parts = [];
    if (f.tablesOver) parts.push(`it needs ${f.peak} tables from ${timeLabel(f.from)} to ${timeLabel(f.to)}, and the limit that night is ${limit}`);
    if (f.startsOver) parts.push(`${f.starting} ${f.starting === 1 ? "party already starts" : "parties already start"} at ${timeLabel(toMinutes(time))} (the limit is ${settings.perStart})`);
    throw new OverLimit(`That's over the limit: ${parts.join(", and ")}.`, { text, peak: f.peak, limit, from: f.from == null ? null : timeLabel(f.from), to: f.to == null ? null : timeLabel(f.to), starting: f.starting, perStart: settings.perStart, tablesOver: f.tablesOver, startsOver: f.startsOver });
  }
  return text;
}

const STATUS_WORDS = { booked: "booked", seated: "seated", noshow: "a no-show", cancelled: "cancelled" };

/**
 * A change from the Reservations tab. Kitchen staff can add, change, seat and cancel (they
 * answer the phone); the settings and a night's tables are the owners'. Returns the log's words.
 */
export async function reservationAction(env, { who, role }, a, refuse, now) {
  const { settings, live, schedule } = await context(env);
  const today = tehachapiNow(now).date;
  const log = async (text) => { await addLog(env, who, text); return text; };
  const owner = role === "owner";
  const find = async () => (await getReservation(env, Math.floor(Number(a.id)))) || refuse("That reservation wasn't found.");
  // An owner who adds, changes, confirms or declines one has seen it (the reservation log)
  const seen = (r) => (owner && !r?.seen_at ? { seen_at: now.toISOString(), seen_by: who } : {});

  switch (a.action) {
    case "add": {
      const det = readDetails(a, refuse, today);
      if (!hoursOn(det.date, schedule, live)) refuse(`We're closed on ${shortDate(det.date)} (the Hours tab). Change the hours first, or pick another day.`);
      const over = await checkLimits(env, settings, det, null, a.override === true);
      const { tables, minutes } = seating(det.party);
      const r = await insertReservation(env, {
        ...det, tables, minutes, status: "booked", source: "phone", over, token: randomKey(), created_at: now.toISOString(), created_by: who, ...seen(null),
      });
      let sent = false;
      if (r.email && a.confirm !== false) {
        sent = await toGuest(env, r, "booked");
        await setFields(env, r.id, { confirmation_sent: sent });
      }
      return log(`Added reservation ${number(r)}: ${r.name}, ${guests(r.party)}, ${at(r)}${over ? ` (over the limit: ${over})` : ""}${sent ? ", and emailed them" : r.email && a.confirm !== false ? ". The email didn't go out: call them" : ""}`);
    }
    case "edit": {
      const r = await find();
      const det = readDetails({ ...r, ...a }, refuse, today);
      const { tables, minutes } = seating(det.party);
      const moved = det.date !== r.date || det.time !== r.time || det.party !== r.party;
      if (moved && !hoursOn(det.date, schedule, live)) refuse(`We're closed on ${shortDate(det.date)} (the Hours tab). Pick another day.`);
      // Moved, a booking that holds tables is checked again where it's going (a request isn't, until it's confirmed)
      const over = moved && holding(r) ? await checkLimits(env, settings, det, r.id, a.override === true) : r.over;
      await setFields(env, r.id, { ...det, tables, minutes, over, reminded_at: moved ? null : r.reminded_at, ...seen(r) });
      const next = { ...r, ...det, tables, minutes };
      let sent = false;
      if (moved && next.email && a.confirm === true && holding(r)) sent = await toGuest(env, next, "booked");
      return log(`Changed reservation ${number(r)}: ${next.name}, ${guests(next.party)}, ${at(next)}${over && moved && holding(r) ? ` (over the limit: ${over})` : ""}${sent ? ", and emailed them the new time" : moved && next.email && a.confirm === true && holding(r) ? ". The email didn't go out: call them" : ""}`);
    }
    case "status": {
      const r = await find();
      const status = String(a.status);
      if (!STATUS_WORDS[status]) refuse("Choose booked, seated, no-show or cancelled.");
      if (r.status === "requested" || r.status === "declined") refuse("Confirm or decline the request first.");
      if (status === r.status) return log(`Reservation ${number(r)} is already ${STATUS_WORDS[status]}`);
      // Seated or a no-show only once the night has come (a tap on a night ahead is a slip)
      if ((status === "seated" || status === "noshow") && r.date > today) refuse(`It isn't ${shortDate(r.date)} yet. Mark them seated or a no-show that night.`);
      // Back from cancelled or no-show: it holds tables again, so it's checked again
      let over = r.over;
      if (HOLDING.includes(status) && !holding(r)) over = await checkLimits(env, settings, r, r.id, a.override === true);
      await setFields(env, r.id, { status, over, status_at: now.toISOString(), status_by: who, ...seen(r) });
      let sent = false;
      if (status === "cancelled" && a.tell === true && r.email) sent = await toGuest(env, { ...r, status }, "cancelled");
      return log(`Marked reservation ${number(r)} (${r.name}, ${at(r)}) ${STATUS_WORDS[status]}${sent ? " and emailed them" : status === "cancelled" && a.tell === true && r.email ? ". The email didn't go out: call them" : ""}`);
    }
    case "confirm": {
      const r = await find();
      if (r.status !== "requested") refuse("That request was already answered.");
      const over = await checkLimits(env, settings, r, r.id, a.override === true);
      await setFields(env, r.id, { status: "booked", over, status_at: now.toISOString(), status_by: who, ...seen(r) });
      const sent = r.email ? await toGuest(env, { ...r, status: "booked" }, "confirmed") : false;
      return log(`Confirmed ${r.name}'s request for ${guests(r.party)} (${number(r)}, ${at(r)})${over ? ` (over the limit: ${over})` : ""}${sent ? " and emailed them" : r.email ? ". The email didn't go out: call them" : ". No email: call them"}`);
    }
    case "decline": {
      const r = await find();
      if (r.status !== "requested") refuse("That request was already answered.");
      const note = clean(a.note, 500);
      await setFields(env, r.id, { status: "declined", status_at: now.toISOString(), status_by: who, ...seen(r) });
      const sent = r.email ? await toGuest(env, { ...r, status: "declined" }, "declined", note) : false;
      return log(`Declined ${r.name}'s request for ${guests(r.party)} (${number(r)}, ${at(r)})${sent ? " and emailed them" : r.email ? ". The email didn't go out: call them" : ". Call them to let them know"}`);
    }
    case "settings": {
      if (!owner) refuse("Only the owners can change the reservation settings.");
      const next = { ...settings };
      const whole = (v, min, max, what) => {
        const n = Number(v);
        if (!Number.isInteger(n) || n < min || n > max) refuse(`${what}: enter ${min} to ${max}.`);
        return n;
      };
      const words = [];
      if ("on" in a) { next.on = a.on === true; words.push(next.on ? "turned on online reservations" : "turned off online reservations"); }
      if ("tables" in a) { next.tables = whole(a.tables, 0, MAX_TABLES, "Tables"); words.push(`set reservations to ${tablesWord(next.tables)} at once`); }
      if ("perStart" in a) { next.perStart = whole(a.perStart, 1, MAX_TABLES, "Parties starting at the same time"); words.push(`allowed ${next.perStart} ${next.perStart === 1 ? "party" : "parties"} to start at the same time`); }
      if ("maxOnline" in a) { next.maxOnline = whole(a.maxOnline, 1, MAX_PARTY, "Biggest party online"); words.push(`let guests book up to ${next.maxOnline} online`); }
      if ("days" in a) { next.days = whole(a.days, 1, 90, "How far ahead"); words.push(`let guests book up to ${next.days} ${next.days === 1 ? "day" : "days"} ahead`); }
      if ("cutoff" in a) {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(a.cutoff))) refuse("Choose when booking for tonight closes.");
        next.cutoff = a.cutoff;
        words.push(`let guests book tonight until ${timeLabel(toMinutes(next.cutoff))}`);
      }
      if (!words.length) refuse("Nothing to change.");
      await setSetting(env, "reservations", { ...((await getSettings(env)).reservations || {}), on: next.on, tables: next.tables, perStart: next.perStart, maxOnline: next.maxOnline, days: next.days, cutoff: next.cutoff });
      const text = words.join(", ");
      return log(text[0].toUpperCase() + text.slice(1));
    }
    case "night": {
      if (!owner) refuse("Only the owners can change a night's tables.");
      const date = String(a.date || "");
      if (!isDate(date) || date < today) refuse("Choose tonight or a night ahead.");
      const raw = (await getSettings(env)).reservations || {};
      const nights = Object.fromEntries(Object.entries(settings.nights).filter(([d]) => d >= today && d !== date));
      if (a.tables == null || a.tables === "") {
        await setSetting(env, "reservations", { ...raw, nights });
        return log(`Set ${shortDate(date)} back to the usual ${tablesWord(settings.tables)} for reservations`);
      }
      const n = Number(a.tables);
      if (!Number.isInteger(n) || n < 0 || n > MAX_TABLES) refuse(`Tables: enter 0 to ${MAX_TABLES}.`);
      nights[date] = n;
      await setSetting(env, "reservations", { ...raw, nights });
      return log(`Set ${shortDate(date)} to ${tablesWord(n)} for reservations${n === 0 ? " (no more bookings that night)" : ""}`);
    }
    case "seen": {
      // The owners' reservation log: Got it, for one or for the new ones shown (not kept in the change log)
      if (!owner) refuse("Only the owners keep the reservation log.");
      const ids = [...new Set((Array.isArray(a.ids) ? a.ids : [a.id]).map((x) => Math.floor(Number(x))))].filter((x) => x > 0).slice(0, 100);
      if (!ids.length) refuse("Choose a reservation.");
      const d = await database(env);
      const list = JSON.stringify(ids);
      const { results } = await d.prepare("SELECT id, name FROM reservations WHERE seen_at IS NULL AND id IN (SELECT value FROM json_each(?1))").bind(list).all();
      if (!results.length) return "Already marked as seen";
      await d.prepare("UPDATE reservations SET seen_at = ?2, seen_by = ?3 WHERE seen_at IS NULL AND id IN (SELECT value FROM json_each(?1))").bind(list, now.toISOString(), who).run();
      return results.length === 1 ? `Marked reservation ${number(results[0])} (${results[0].name}) as seen` : `Marked ${results.length} reservations as seen`;
    }
    default:
      return refuse("Unknown change.");
  }
}

/* ---------- reminders and the nightly email ---------- */

/**
 * The morning reminder: from 10 AM, guests booked for tonight (with an email address, booked
 * before today) get one email. Run from the 15-minute schedule; returns how many went.
 */
export async function remindReservations(env, now) {
  if (!hasDatabase(env) || !env.RESEND_API_KEY || !fromFor(env)) return 0;
  const t = tehachapiNow(now);
  if (t.minutes < REMIND_AT) return 0;
  const d = await database(env);
  const { results } = await d.prepare("SELECT * FROM reservations WHERE date = ?1 AND status = 'booked' AND email != '' AND reminded_at IS NULL ORDER BY time LIMIT 25").bind(t.date).all();
  let sent = 0;
  for (const r of results.map(row)) {
    // Booked today, or already started: no reminder (marked, so it isn't looked at again)
    const late = toMinutes(r.time) <= t.minutes || tehachapiNow(new Date(r.created_at)).date >= t.date;
    if (!late && (await toGuest(env, r, "reminder"))) sent++;
    await setFields(env, r.id, { reminded_at: now.toISOString() });
  }
  return sent;
}

/** Tomorrow's reservations for the nightly email: { parties, guests, requests } */
export async function tomorrowReservations(env, today) {
  if (!hasDatabase(env)) return { parties: 0, guests: 0, requests: 0 };
  const d = await database(env);
  const r = await d.prepare(
    "SELECT SUM(CASE WHEN status = 'booked' THEN 1 ELSE 0 END) AS n, SUM(CASE WHEN status = 'booked' THEN party ELSE 0 END) AS g, SUM(CASE WHEN status = 'requested' THEN 1 ELSE 0 END) AS q FROM reservations WHERE date = ?1"
  ).bind(addDays(today, 1)).first();
  return { parties: Number(r?.n || 0), guests: Number(r?.g || 0), requests: Number(r?.q || 0) };
}

// exposed for tests
export const _internal = { STATUSES, STEP, number, canCancel, readDetails };
