/*
 * What the kitchen app works out from every night's sales (GET /kitchen/insights,
 * worker/src/insights.js): how tonight compares with a usual one, the records, the year,
 * when it's busy, which dishes are catching on, and the answers to typed questions.
 *
 * Only what happened: nothing here guesses at a night still to come. It's all arithmetic,
 * done on the phone or computer itself: no AI service, and nothing is sent anywhere. Pure
 * functions, tested in tests/unit/insights.test.mjs.
 *
 * A day: { date, store, online, catering, checks, tips, hours: { 17: 412.5 } }.
 * Days without any sales (closed) aren't in the list.
 */
import { addDays } from "./pickup.js";

/* ---------- words and dates ---------- */

export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const dollars = (n) => (n < 0 ? "-$" : "$") + Math.abs(Math.round(n)).toLocaleString("en-US");
export const weekdayOf = (ymd) => new Date(ymd + "T12:00:00Z").getUTCDay();
const plural = (n, one, many = one + "s") => `${Math.round(n).toLocaleString("en-US")} ${Math.round(n) === 1 ? one : many}`;
const monthDay = (ymd) => `${MONTHS[Number(ymd.slice(5, 7)) - 1]} ${Number(ymd.slice(8))}`;
/** "Saturday, December 19", with the year when it isn't this one */
export const dayName = (ymd, today) => `${DAYS[weekdayOf(ymd)]}, ${monthDay(ymd)}${today && ymd.slice(0, 4) !== today.slice(0, 4) ? ", " + ymd.slice(0, 4) : ""}`;
/** 17 -> "5 PM" */
export const hourName = (h) => `${((h + 11) % 12) + 1} ${h < 12 ? "AM" : "PM"}`;
/** 17 -> "5 to 6 PM" */
export const hourSpan = (h) => `${((h + 11) % 12) + 1} to ${hourName(h + 1)}`;
const lastOfMonth = (ymd) => { const [y, m] = ymd.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const firstOfMonth = (ymd) => ymd.slice(0, 8) + "01";
const isDate = (s) => /^\d{4}-\d\d-\d\d$/.test(s) && new Date(s + "T12:00:00Z").toISOString().slice(0, 10) === s;

/* ---------- the numbers ---------- */

/** A day's dinner sales: in store and online (what a night is compared by; a catering payment can land on any day) */
export const dinner = (d) => (d ? d.store + d.online : 0);
/** Everything a day took in, as on the Sales tab: with catering payments */
export const total = (d) => dinner(d) + (d?.catering || 0);
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
function median(list) {
  const s = [...list].sort((a, b) => a - b), m = s.length >> 1;
  return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** The value `part` of the way (0 to 1) from the lowest to the highest */
function quantile(list, part) {
  const s = [...list].sort((a, b) => a - b), at = (s.length - 1) * part, lo = Math.floor(at);
  return !s.length ? 0 : s[lo] + ((s[lo + 1] ?? s[lo]) - s[lo]) * (at - lo);
}

/** The same weekday's last few nights with sales before a date (the ones a night is compared with) */
const alike = (days, date, count = 8) => days.filter((d) => d.date < date && d.date >= addDays(date, -84) && weekdayOf(d.date) === weekdayOf(date) && dinner(d) > 0).slice(-count);

/** A usual night like this one: { nights, sales, low, high }, or null with fewer than three to go by */
export function usualNight(days, date) {
  const list = alike(days, date).map(dinner);
  if (list.length < 3) return null;
  return { nights: list.length, sales: median(list), low: quantile(list, 0.2), high: quantile(list, 0.8) };
}

/** Sales by a minute of the evening, from sales by hour (an hour's sales spread evenly over it; soFar: the hour going on now has only got to there) */
function runningAt(hours, minute, opens, soFar = Infinity) {
  let n = 0;
  for (const [h, c] of Object.entries(hours)) {
    const from = Math.max(Number(h) * 60, Number(h) === Math.floor(opens / 60) ? opens : 0), to = Math.max(from + 1, Math.min((Number(h) + 1) * 60, soFar));
    n += c * Math.min(1, Math.max(0, (minute - from) / (to - from)));
  }
  return n;
}

/**
 * Tonight against a usual night: the usual evening's line (with the range most nights fall in),
 * tonight's own line so far, and that in words, with what the last night like it made.
 * minute: minutes since midnight; hours: { open, close } "16:30" (null: closed today).
 */
export function tonight(data, minute, hours) {
  const today = data.days.find((d) => d.date === data.today) || null;
  const sales = dinner(today);
  const like = alike(data.days, data.today);
  const usual = usualNight(data.days, data.today);
  const name = DAYS[weekdayOf(data.today)];
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  if (!hours) return { phase: "closed", sales, usual, name, line: [], now: null, headline: "Closed today", detail: "" };
  const opens = toMin(hours.open), closes = toMin(hours.close);
  // Checks close for a while after the doors do
  const ends = Math.min(24 * 60, closes + 60);
  const phase = minute < opens ? "before" : minute < ends ? "open" : "after";
  const at = Math.min(Math.max(minute, opens), ends);
  const line = [];
  for (let m = opens; m <= ends; m += 30) {
    const each = like.map((d) => runningAt(d.hours, m, opens));
    line.push({ minute: m, usual: usual ? median(each) : null, low: usual ? quantile(each, 0.2) : null, high: usual ? quantile(each, 0.8) : null, sales: phase !== "before" && m <= at ? (m === ends ? sales : Math.min(sales, runningAt(today?.hours || {}, m, opens, at))) : null });
  }
  const now = phase === "before" ? null : { minute: at, sales };
  const byNow = usual ? median(like.map((d) => runningAt(d.hours, at, opens))) : 0;
  const ahead = phase === "before" ? 0 : sales - (phase === "after" && usual ? usual.sales : byNow);
  const base = phase === "after" && usual ? usual.sales : byNow;
  const busiest = usual ? Object.entries(like.reduce((o, d) => { for (const [h, c] of Object.entries(d.hours)) o[h] = (o[h] || 0) + c; return o; }, {})).sort((a, b) => b[1] - a[1])[0] : null;
  const same = base > 0 && Math.abs(ahead) < base * 0.06;
  // The last night like this one, when it was last week's (after a holiday it can be longer ago)
  const last = like.at(-1), lastMade = last ? `${last.date === addDays(data.today, -7) ? "Last " + name : dayName(last.date, data.today)} made ${dollars(dinner(last))}` : "";
  let headline, detail = "";
  if (phase === "before") {
    headline = lastMade || "Ready for tonight";
    detail = usual && busiest ? `The busiest time on a ${name} is usually ${hourSpan(Number(busiest[0]))}.` : "";
  } else if (!usual) {
    headline = `${dollars(sales)} so far`;
    detail = `Once there are three ${name}s to go by, tonight is compared with a usual one here.`;
  } else if (phase === "open") {
    headline = base < usual.sales * 0.05 ? "The evening is just starting" : same ? `Right on track for a ${name}` : `${dollars(Math.abs(ahead))} ${ahead > 0 ? "ahead of" : "behind"} a usual ${name}`;
    detail = `${lastMade} by the end of the night.`;
  } else {
    headline = same ? `A usual ${name}` : `${dollars(Math.abs(ahead))} ${ahead > 0 ? "better than" : "under"} a usual ${name}`;
    detail = `${lastMade}.`;
  }
  return { phase, sales, usual, name, line, now, ahead, same, headline, detail };
}
const roundTo = (n, step) => Math.round(n / step) * step;

/** Best nights ever (of the last 400 days), and by month: what the year's screen shows on top */
export function records(days, today) {
  const nights = days.filter((d) => dinner(d) > 0 && d.date < today);
  if (!nights.length) return null;
  const best = nights.reduce((a, b) => (dinner(b) > dinner(a) ? b : a));
  const months = new Map();
  for (const d of days) { const m = d.date.slice(0, 7); months.set(m, (months.get(m) || 0) + total(d)); }
  const whole = [...months].filter(([m]) => m < today.slice(0, 7) && m > nights[0].date.slice(0, 7));
  const bestMonth = whole.length ? whole.reduce((a, b) => (b[1] > a[1] ? b : a)) : null;
  // Nights in a row that beat a usual one, up to last night
  let streak = 0;
  for (const d of [...nights].reverse()) { const u = usualNight(days, d.date); if (u && dinner(d) > u.sales) streak++; else break; }
  const byDay = DAYS.map((name, day) => ({ day, name, average: 0, nights: nights.filter((d) => weekdayOf(d.date) === day) })).filter((x) => x.nights.length > 2);
  for (const x of byDay) x.average = sum(x.nights, dinner) / x.nights.length;
  return { best: { date: best.date, sales: dinner(best) }, bestMonth: bestMonth && { month: bestMonth[0], sales: bestMonth[1] }, streak, bestDay: byDay.sort((a, b) => b.average - a.average)[0] || null };
}

/** The last 12 months for the year's calendar, newest first: { month, name, sales, cells: [null | { date, sales, level }] } (level 0 closed, 1 to 5 busier) */
export function yearCalendar(days, today, count = 12) {
  const by = new Map(days.map((d) => [d.date, d]));
  const all = days.filter((d) => d.date < today && dinner(d) > 0).map(dinner);
  const cuts = [0.2, 0.4, 0.6, 0.8].map((p) => quantile(all, p));
  const out = [];
  let first = firstOfMonth(today);
  for (let i = 0; i < count; i++) {
    const last = lastOfMonth(first), cells = Array(weekdayOf(first)).fill(null);
    for (let d = first; d <= last; d = addDays(d, 1)) {
      const n = dinner(by.get(d));
      cells.push({ date: d, sales: n, future: d > today, level: n > 0 ? 1 + cuts.filter((c) => n > c).length : 0 });
    }
    out.push({ month: first.slice(0, 7), name: `${MONTHS[Number(first.slice(5, 7)) - 1]} ${first.slice(0, 4)}`, sales: sum(days.filter((d) => d.date >= first && d.date <= last), total), cells });
    first = firstOfMonth(addDays(first, -1));
  }
  return { months: out, cuts };
}

/**
 * When it's busy: what each hour of each weekday brings in on average, over the nights open from one
 * date to another: { nights, hours: [17, 18, ...], days: [{ day, name, nights, average, by: { 17: 412 } }],
 * top: the busiest hour { day, name, hour, sales }, best: the best day }, or null with no nights.
 */
export function busyTimes(days, from, to) {
  const list = days.filter((d) => d.date >= from && d.date <= to && dinner(d) > 0), seen = new Set();
  const out = DAYS.map((name, day) => {
    const nights = list.filter((d) => weekdayOf(d.date) === day), by = {};
    for (const d of nights) for (const [h, c] of Object.entries(d.hours)) if (c > 0) { by[h] = (by[h] || 0) + c / nights.length; seen.add(Number(h)); }
    return { day, name, nights: nights.length, average: nights.length ? sum(nights, dinner) / nights.length : 0, by };
  }).filter((x) => x.nights);
  if (!seen.size) return null;
  const top = out.flatMap((d) => Object.entries(d.by).map(([h, sales]) => ({ day: d.day, name: d.name, hour: Number(h), sales }))).reduce((a, b) => (b.sales > a.sales ? b : a));
  return { nights: list.length, hours: [...seen].sort((a, b) => a - b), days: out, top, best: out.reduce((a, b) => (b.average > a.average ? b : a)) };
}

/* ---------- which dishes are working ---------- */

/**
 * What sold, next to the stretch it's compared with (a /kitchen/sales answer): food, drinks or
 * everything ("all"), and one section of the menu or all of it. Every dish with its counts and
 * money; the favorites, the ones catching on, the ones slipping, and the ones hardly ordered.
 * change: how many more or fewer sold than before (0.25: a quarter more), null when too few sold
 * before to say. Catching on and slipping are also measured by share of everything sold, so a
 * slow month doesn't make every dish look worse.
 */
export function menuCoach(sales, { kind = "food", section = "" } = {}) {
  const wanted = (d) => (kind === "all" || (d.kind || "food") === kind) && (!section || d.section === section);
  const list = sales.dishes.filter(wanted).map((d) => ({
    name: d.name, id: d.id || null, section: d.section || "", kind: d.kind || "food", store: d.store, online: d.online, qty: d.store + d.online, amount: d.amount,
    before: d.before || 0, beforeAmount: d.beforeAmount || 0, change: d.before >= 5 ? (d.store + d.online) / d.before - 1 : null,
  }));
  // While Clover's days are still being read, a dish that hasn't sold yet may only not be counted yet
  const unsold = sales.unread ? [] : (sales.unsold || []).filter(wanted).map((d) => ({ name: d.name, section: d.section || "", kind: d.kind || "food", before: d.before || 0, beforeAmount: d.beforeAmount || 0, site: !!d.site }));
  const add = (f, g) => sum(list, f) + (g ? sum(unsold, g) : 0);
  const qty = add((d) => d.qty), before = add((d) => d.before, (d) => d.before);
  const scale = before > 0 && qty > 0 ? qty / before : 1;
  const share = (d) => (d.before >= 5 ? d.qty / (d.before * scale) - 1 : 0);
  const rising = list.filter((d) => share(d) >= 0.25 && d.change > 0 && d.qty - d.before * scale >= 5).sort((a, b) => share(b) - share(a)).slice(0, 4);
  const falling = list.filter((d) => share(d) <= -0.25 && d.change < 0 && d.before * scale - d.qty >= 5).sort((a, b) => share(a) - share(b)).slice(0, 4);
  const quiet = [
    ...unsold.filter((d) => d.site).map((d) => ({ ...d, id: null, store: 0, online: 0, qty: 0, amount: 0, change: null })),
    ...list.filter((d) => d.qty > 0 && d.qty <= Math.max(3, qty * 0.004) && !falling.includes(d)).reverse(),
  ].slice(0, 6);
  const sold = list.filter((d) => d.id).length;
  return {
    list, unsold, qty, before, amount: add((d) => d.amount), beforeAmount: add((d) => d.beforeAmount, (d) => d.beforeAmount), online: add((d) => d.online),
    sold, offered: sold + unsold.filter((d) => d.site).length, stars: list.slice(0, 5), rising, falling, quiet,
  };
}

/* ---------- a night's story ---------- */

/**
 * What a night's story says, a card at a time: [{ id, kicker, big, text }].
 * data: the insights; sales: that day's /kitchen/sales; guests: { parties, guests } or null.
 */
export function nightStory(data, date, sales, guests) {
  const day = data.days.find((d) => d.date === date);
  const cards = [];
  if (!day || !total(day)) return cards;
  const u = usualNight(data.days, date), name = DAYS[weekdayOf(date)], n = dinner(day);
  const nights = data.days.filter((d) => d.date <= date && dinner(d) > 0);
  const rank = nights.filter((d) => dinner(d) > n).length + 1;
  const part = u ? n / u.sales - 1 : 0;
  cards.push({
    id: "sales", kicker: date === data.today ? "Tonight so far" : "The night", big: dollars(n),
    text: !u ? `From ${plural(day.checks, "check")}.` : Math.abs(part) < 0.06 ? `About what a usual ${name} brings in.` : `${Math.round(Math.abs(part) * 100)}% ${part > 0 ? "more" : "less"} than a usual ${name}.`,
    note: rank <= 5 && nights.length >= 30 ? (rank === 1 ? "Your best night on record!" : `Your number ${rank} night of the last ${nights.length}.`) : "", usual: u ? u.sales : null, value: n,
  });
  const top = (sales?.dishes || []).filter((d) => (d.kind || "food") === "food").slice(0, 3).map((d) => ({ name: d.name, qty: d.store + d.online }));
  if (top.length) cards.push({ id: "dish", kicker: "Star of the night", big: top[0].name, text: `${plural(top[0].qty, "order")}.`, note: top.length > 1 ? `Then ${top.slice(1).map((d) => `${d.name} (${d.qty})`).join(" and ")}.` : "" });
  const hour = Object.entries(day.hours).sort((a, b) => b[1] - a[1])[0];
  if (hour) cards.push({ id: "hour", kicker: "Busiest hour", big: hourSpan(Number(hour[0])), text: `${dollars(hour[1])} in one hour.`, note: "", hours: day.hours });
  cards.push({
    id: "guests", kicker: "Served", big: plural(day.checks, "check"), text: `About ${dollars(n / Math.max(1, day.checks))} each, and ${dollars(day.tips)} in tips.`,
    note: guests?.parties ? `${plural(guests.parties, "reservation")}, ${plural(guests.guests, "guest")}.` : "",
  });
  return cards;
}

/* ---------- questions in plain words ---------- */

const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, "").replace(/[^a-z0-9$/ -]+/g, " ").replace(/\s+/g, " ").trim();
const MONTH_RE = MONTHS.map((m) => m.toLowerCase()).map((m) => (m === "may" ? m : `${m}|${m === "september" ? "sept|sep" : m.slice(0, 3)}`)).join("|");
const monthNumber = (w) => MONTHS.findIndex((m) => m.toLowerCase().startsWith(w.slice(0, 3))) + 1;
const DAY_RE = "sundays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?";

/**
 * The days a question is about: { from, to, label, only (a weekday), future } or null.
 * A month or a weekday on its own is the last one there was.
 */
export function readDates(question, today) {
  const q = norm(question);
  const year = Number(today.slice(0, 4));
  const day = (d, label) => ({ from: d, to: d, label: label || `on ${dayName(d, today)}`, one: true, future: d > today });
  const span = (from, to, label) => ({ from, to: to > today && from <= today ? today : to, label, future: from > today });
  const wd = new RegExp(`\\b(last |this |next |past |coming )?(${DAY_RE})\\b`).exec(q);
  const only = wd && wd[2].endsWith("days") && !/^(last|this|next|coming) $/.test(wd[1] || "") ? DAYS.findIndex((d) => d.toLowerCase() === wd[2].slice(0, -1)) : null;
  const withOnly = (r) => (r && only != null ? { ...r, only, one: false, label: `on ${DAYS[only]}s ${r.label}` } : r);
  let m;
  // An exact date: December 12, Dec 12 2025, 12/12
  if ((m = new RegExp(`\\b(${MONTH_RE})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:\\s+(20\\d\\d))?`).exec(q)) || (m = /\b(\d{1,2})\/(\d{1,2})(?:\/(20\d\d))?\b/.exec(q))) {
    const mm = /^\d/.test(m[1]) ? Number(m[1]) : monthNumber(m[1]);
    const make = (y) => `${y}-${String(mm).padStart(2, "0")}-${String(m[2]).padStart(2, "0")}`;
    let d = make(m[3] || year);
    if (!m[3] && d > today && !/\b(will|next|coming|expect|going to be)\b/.test(q)) d = make(year - 1);
    if (isDate(d)) return day(d);
  }
  if (/\b(last night|yesterday)\b/.test(q)) return day(addDays(today, -1), /last night/.test(q) ? "last night" : "yesterday");
  if (/\btomorrow\b/.test(q)) return day(addDays(today, 1), "tomorrow");
  if (/\b(today|tonight|right now|so far)\b/.test(q) && !/\b(week|month|year)\b/.test(q)) return day(today, /today/.test(q) ? "today" : "tonight");
  if ((m = /\b(?:last|past) (\d{1,3}) (day|night|week|month)s?\b/.exec(q))) {
    const n = Number(m[1]) * (m[2] === "week" ? 7 : m[2] === "month" ? 30 : 1);
    return withOnly(span(addDays(today, -Math.max(1, Math.min(400, n)) + 1), today, `in the last ${m[1]} ${m[2]}${m[1] === "1" ? "" : "s"}`));
  }
  const monday = addDays(today, -((weekdayOf(today) + 6) % 7));
  if (/\bthis week\b/.test(q)) return withOnly(span(monday, addDays(monday, 6), "this week"));
  if (/\bnext week\b/.test(q)) return withOnly(span(addDays(monday, 7), addDays(monday, 13), "next week"));
  if (/\b(last|past) week\b/.test(q)) return withOnly(span(addDays(monday, -7), addDays(monday, -1), "last week"));
  if (/\bthis month\b/.test(q)) return withOnly(span(firstOfMonth(today), lastOfMonth(today), "this month"));
  if (/\b(last|past) month\b/.test(q)) { const e = addDays(firstOfMonth(today), -1); return withOnly(span(firstOfMonth(e), e, "last month")); }
  if (/\bthis year\b/.test(q)) return withOnly(span(`${year}-01-01`, `${year}-12-31`, "this year"));
  if (/\b(last|past) year\b/.test(q)) return withOnly(span(`${year - 1}-01-01`, `${year - 1}-12-31`, "last year"));
  if ((m = new RegExp(`\\b(${MONTH_RE})\\b(?:\\s+(20\\d\\d))?`).exec(q)) && !(m[1] === "may" && !/\b(in|last|this|of|for|during) may\b/.test(q) && q !== "may") && !(m[1] === "mar" || m[1] === "sun")) {
    const mm = monthNumber(m[1]);
    let y = m[2] ? Number(m[2]) : year;
    if (!m[2] && `${y}-${String(mm).padStart(2, "0")}-01` > today) y--;
    const first = `${y}-${String(mm).padStart(2, "0")}-01`;
    return withOnly(span(first, lastOfMonth(first), `in ${MONTHS[mm - 1]}${y !== year ? " " + y : ""}`));
  }
  if (wd && only == null) {
    const n = DAYS.findIndex((d) => wd[2].startsWith(d.toLowerCase()));
    const back = (weekdayOf(today) - n + 7) % 7, ahead = (n - weekdayOf(today) + 7) % 7;
    const forward = /^(next|this|coming) $/.test(wd[1] || "") || /\b(will|expect|coming|going to be|book|reserv)/.test(q);
    const d = forward ? addDays(today, ahead || (wd[1] === "next " ? 7 : 0)) : addDays(today, -(back || (/^last|^past/.test(wd[1] || "") ? 7 : 0)));
    return day(d);
  }
  if (only != null) return withOnly(span(addDays(today, -83), today, "in the last 12 weeks"));
  return null;
}

const TOPICS = [
  ["who", /\b(whos|who is|who are|anyone|how many (people|guests|reservations|tables))\b.*\b(coming|booked|reserv\w*|guests|tables|people|tonight|tomorrow)\b|\breservations?\b/],
  ["working", /\b(whos|who is|who are|anyone)\b.*\b(working|here|on the clock|clocked)\b/],
  ["ahead", /\b(will|expect\w*|forecast|predict\w*|going to be|how busy|should (i|we))\b|\bnext (week|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b|\bcoming (week|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/],
  ["busy", /\bwhen\b.*\b(busy|busiest|slow|slowest|quiet|quietest)\b/],
  ["hour", /\b(what time|hours?)\b|\bbusiest (time|hour)\b/],
  ["gifts", /\bgift ?cards?\b/],
  ["wages", /\b(wages?|labor|labour|payroll|staff cost|paid (the )?staff|cost of staff)\b/],
  ["tips", /\btips?\b/],
  ["average", /\b(average|usual|typical|normal|usually)\b/],
  ["quiet", /\b(isnt|not|doesnt|dont|arent|worst|least|slowest|unpopular)\b.*\b(sell\w*|order\w*|dish\w*|popular|menu|item)\b/],
  ["dishes", /\b(best|top|most|whats|what is|popular|favou?rites?)\b.*\b(sell\w*|dish\w*|popular|order\w*|item\w*|food|favou?rites?|eat\w*)\b|\b(sell\w*|order\w*)\b.*\b(best|most|well)\b|\bbest ?sellers?\b|\bpopular\b/],
  ["best", /\b(best|busiest|biggest|record|highest|top)\b/],
  ["worst", /\b(worst|slowest|quietest|lowest|slow)\b/],
  ["online", /\b(online|website|pickup|takeout|to go)\b/],
  ["catering", /\bcatering\b/],
  ["checks", /\b(checks?|customers?|tables|tickets?)\b/],
  ["sales", /\b(sales?|sell|sold|make|made|money|revenue|earn\w*|take in|took in|do|did|doing|go|went|going|much|total|compare\w*|versus|vs|night)\b/],
];

/** Words in a question that can't be part of a dish's name */
const NOT_DISH = new Set(("how many much did we sell sold sales of the a an in on for last this next past week month year day days night nights today tonight yesterday tomorrow and or to is are was were do does it our my us have has had get got order orders ordered number count total what whats when who whos were at by from with selling sells " +
  DAYS.join(" ") + " " + DAYS.map((d) => d + "s").join(" ") + " " + MONTHS.join(" ") + " jan feb mar apr jun jul aug sep sept oct nov dec").toLowerCase().split(" "));

/** The dishes a question names: { label, names } ("lasagnas" is every lasagna on the menu; the closest names win), or null */
export function findDish(question, names) {
  const stem = (w) => w.replace(/ies$/, "y").replace(/(s|es)$/, "");
  const asked = norm(question).split(/[ /-]+/).filter((w) => w.length > 2 && !NOT_DISH.has(w) && !/^\d+$/.test(w)).map(stem);
  let best = [], most = 0, said = [];
  for (const name of names) {
    const words = norm(name).split(/[ /-]+/).filter((w) => w.length > 2).map(stem);
    const hit = asked.filter((w) => words.some((x) => x === w || (w.length > 4 && x.startsWith(w)) || (x.length > 4 && w.startsWith(x))));
    if (hit.length > most) { best = [name]; most = hit.length; said = hit; } else if (hit.length && hit.length === most) best.push(name);
  }
  return best.length ? { label: best.length > 1 ? said.join(" ") : best[0], names: best } : null;
}

/**
 * What a question asks for: { topic, dates, dish, other (dates to compare with), need } or null when it
 * isn't a question about the restaurant's numbers. need: what else to load before answering
 * ("sales" for those dates' dishes, "reservations", "clock").
 */
export function understand(question, today, dishNames = []) {
  const q = norm(question);
  if (q.length < 3) return null;
  // Two stretches: "compare november and october", "this month vs last month"
  const two = /^(?:compare )?(.+?) (?:vs|versus|against|compared (?:to|with)|and|to|with) (.+)$/.exec(q);
  if (two && /\b(compare\w*|vs|versus|against)\b/.test(q)) {
    const a = readDates(two[1], today), b = readDates(two[2], today);
    if (a && b && (a.from !== b.from || a.to !== b.to) && !a.future && !b.future) {
      // "This month vs last month", part way through: like for like, the same days of last month
      const fair = /^this /.test(a.label) && a.to === today && b.label === a.label.replace("this", "last");
      return { topic: "sales", dates: a, other: fair ? null : b, dish: "", need: "" };
    }
  }
  const dates = readDates(q, today);
  const looksAsked = /\?\s*$/.test(question.trim()) || /^(how|what|whats|when|who|whos|which|did|do|are|is|was|were|will|compare|show|tell|best|worst|busiest|slowest|top|average)\b/.test(q);
  let topic = (TOPICS.find(([, re]) => re.test(q)) || [""])[0];
  const dish = ["", "sales", "best", "checks", "ahead", "average"].includes(topic) || topic === "dishes" ? findDish(q, dishNames) : null;
  if (dish && (/\b(how many|sold|sell|sells|orders?|much)\b/.test(q) || !dates || topic === "")) {
    if (!looksAsked && !dates) return null; // "lasagna" on its own is looking for the dish, not its sales
    const d = dates && !dates.future ? dates : { from: addDays(today, -29), to: today, label: "in the last 30 days" };
    return { topic: "dish", dates: d, dish, need: "sales" };
  }
  if (topic === "wages") return null; // not an answer yet: the things to do on Employees come up instead
  if (!topic && dates && (looksAsked || dates)) topic = dates.future ? "ahead" : "sales";
  if (!topic || (!looksAsked && !dates)) return null;
  if (dates?.future && !["who", "ahead"].includes(topic)) topic = "ahead";
  const month = { from: firstOfMonth(today), to: today, label: "this month" };
  const four = { from: addDays(today, -27), to: today, label: "in the last 4 weeks" };
  const long = { from: addDays(today, -364), to: today, label: "in the last year" };
  if (topic === "working") return { topic, dates: null, dish: "", need: "clock" };
  if (topic === "gifts") return { topic, dates: { from: today, to: today, label: "today" }, dish: "", need: "sales" };
  if (topic === "who") return { topic, dates: dates || { from: today, to: today, label: "tonight", one: true }, dish: "", need: "reservations" };
  if (topic === "ahead") return { topic, dates: dates || { from: addDays(today, 1), to: addDays(today, 7), label: "in the next 7 days", future: true }, dish: "", need: dates?.one ? "reservations" : "" };
  if (topic === "dishes" || topic === "quiet") return { topic, dates: dates || four, dish: "", need: "sales" };
  if (topic === "hour") return { topic, dates: dates || four, dish: "", need: "" };
  if (topic === "busy") return { topic, dates: dates && !dates.one ? dates : { from: addDays(today, -84), to: today, label: "in the last 12 weeks" }, dish: "", need: "" };
  if (topic === "average" && dates?.one) return { topic, dates: { from: addDays(today, -83), to: today, only: weekdayOf(dates.from), label: `on ${DAYS[weekdayOf(dates.from)]}s in the last 12 weeks` }, dish: "", need: "" };
  if (topic === "average") return { topic, dates: dates || { from: addDays(today, -83), to: today, label: "in the last 12 weeks" }, dish: "", need: "" };
  if (topic === "best" || topic === "worst") return { topic, dates: dates && !dates.one ? dates : long, dish: "", need: "" };
  if (!dates && topic === "sales" && !looksAsked) return null;
  return { topic, dates: dates || (topic === "sales" ? { from: today, to: today, label: "today", one: true } : month), dish: "", need: "" };
}

/** The days of a stretch, with a weekday picked out if the question did */
const within = (days, r) => days.filter((d) => d.date >= r.from && d.date <= r.to && (r.only == null || weekdayOf(d.date) === r.only));

/** The stretch before, as long: what "up" and "down" are measured against */
function before(r, today) {
  if (r.from.slice(8) === "01" && r.from.slice(0, 7) === r.to.slice(0, 7)) {
    const last = addDays(r.from, -1), first = firstOfMonth(last);
    const to = r.to === lastOfMonth(r.to) ? last : [first.slice(0, 8) + r.to.slice(8), last].sort()[0];
    return { from: first, to, only: r.only, label: `${to === last ? "" : "the same days of "}${MONTHS[Number(first.slice(5, 7)) - 1]}` };
  }
  const len = Math.round((Date.parse(r.to) - Date.parse(r.from)) / 864e5) + 1, shift = Math.ceil(len / 7) * 7;
  return { from: addDays(r.from, -shift), to: addDays(r.to, -shift), only: r.only, label: r.label === "this week" ? "the same days last week" : r.label === "last week" ? "the week before" : `the ${plural(len, "day")} before` };
}

const upDown = (now, was) => (was > 0 ? (Math.abs(now / was - 1) < 0.015 ? "about the same as" : `${Math.round(Math.abs(now / was - 1) * 100)}% ${now > was ? "more" : "less"} than`) : "");
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The answer: { say (the big sentence), detail, bars: [{ label, value, text, strong }], go: [tab, section, words], more: [questions] }.
 * extra: { sales, reservations, clock } as asked for by `need`; openOn: is the restaurant open on a day?
 */
export function answer(ask, data, extra = {}, openOn = (d) => !!d) {
  const { days, today } = data;
  const r = ask.dates;
  const list = r ? within(days, r) : [];
  const first = days[0]?.date;
  const out = (say, detail = "", rest = {}) => ({ say, detail, bars: [], go: null, more: [], ...rest });
  const sales = ["history", "overview", "Open Sales"];
  const short = (ymd) => `${DAYS[weekdayOf(ymd)].slice(0, 3)} ${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8))}`;
  const partial = r && first && r.from < first && r.to >= first && !r.one ? ` Sales here go back to ${dayName(first, today)}.` : "";
  const none = () => {
    if (first && r.to < first) return out("That's further back than the sales here go.", `They start on ${dayName(first, today)}.`);
    if (r.one && !openOn(r.from)) return out(`We were closed ${r.label}.`, "", { more: ["How did we do last week?"] });
    return out(`No sales ${r.label}${r.to === today && r.one ? " yet" : ""}.`, r.one ? "" : partial.trim(), { more: ["How did we do last week?", "What's our best day?"] });
  };

  if (ask.topic === "working") {
    const on = extra.clock?.onClock || [];
    return on.length ? out(`${plural(on.length, "person is", "people are")} working now.`, on.map((p) => `${p.name}, since ${p.since}`).join(". ") + ".", { go: ["employees", "", "Open Employees"] }) : out("Nobody is clocked in right now.", "", { go: ["employees", "", "Open Employees"] });
  }
  if (ask.topic === "who") {
    const people = (extra.reservations?.list || []).filter((x) => ["booked", "seated"].includes(x.status));
    const guests = sum(people, (x) => x.party), go = ["reservations", "book", "Open Reservations"];
    if (r.from < today) return out("Past reservations are in the book.", "Open Reservations and pick the day.", { go });
    if (!people.length) return out(`No reservations ${r.label} yet.`, "", { go });
    return out(`${plural(people.length, "reservation")} ${r.label}, ${plural(guests, "guest")}.`, "", { list: people.slice(0, 12).map((x) => ({ label: x.label, text: `${x.name}, ${plural(x.party, "guest")}` })), go, more: [`What's an average ${DAYS[weekdayOf(r.from)]}?`] });
  }
  if (ask.topic === "gifts") {
    const g = extra.sales?.gifts?.outstanding;
    return g ? out(`${dollars(g.balance)} is still on gift cards.`, `On ${plural(g.cards, "card")} customers haven't finished using.`, { go: ["gifts", "all", "See every card"] }) : out("Couldn't look up the gift cards just now.");
  }
  // A day still to come: nobody knows, so who has booked, and what the last ones like it made
  if (ask.topic === "ahead") {
    if (!r.one) {
      const week = days.filter((d) => d.date >= addDays(today, -7) && d.date < today && dinner(d) > 0);
      return out("Nobody can know that yet.", week.length ? `The last 7 days made ${dollars(sum(week, dinner))}.` : "", { bars: week.map((d) => ({ label: short(d.date), value: dinner(d) })), go: ["reservations", "book", "Open Reservations"], more: ["Who's coming tonight?", "When are we busiest?"] });
    }
    if (!openOn(r.from)) return out(`We're closed ${r.label}.`);
    const name = DAYS[weekdayOf(r.from)], past = alike(days, r.from).slice(-4);
    const people = (extra.reservations?.list || []).filter((x) => ["booked", "seated"].includes(x.status));
    const booked = people.length ? `${plural(people.length, "reservation")} so far ${r.label}, ${plural(sum(people, (x) => x.party), "guest")}.` : `No reservations ${r.label} yet.`;
    if (!past.length) return out(booked, "", { go: ["reservations", "book", "Open Reservations"] });
    return out(booked, `${past.length === 1 ? `The last ${name}` : `The last ${past.length} ${name}s`} made ${past.length === 1 ? dollars(dinner(past[0])) : "this much"}.`, { bars: past.map((d) => ({ label: short(d.date), value: dinner(d) })), go: ["reservations", "book", "Open Reservations"], more: [`What sells best on ${name}s?`] });
  }
  if (ask.topic === "dish") {
    const list = (extra.sales?.dishes || []).filter((x) => ask.dish.names.includes(x.name)).map((x) => ({ name: x.name, qty: x.store + x.online, before: x.before || 0, amount: x.amount }));
    const qty = sum(list, (x) => x.qty), was = sum(list, (x) => x.before), label = ask.dish.label;
    const go = ["menu", "working", "See what's selling"];
    if (!qty) return out(`No ${label} sold ${r.label}.`, partial.trim(), { go });
    return out(`${qty.toLocaleString("en-US")} ${label} ${r.label}.`, `That's ${dollars(sum(list, (x) => x.amount))}.${was ? ` It was ${was.toLocaleString("en-US")} in the stretch before.` : ""}${partial}`, { bars: list.length > 1 ? list.slice(0, 6).map((x, i) => ({ label: x.name, value: x.qty, text: String(x.qty), strong: !i })) : was ? [{ label: "Before", value: was, text: String(was) }, { label: "Now", value: qty, text: String(qty), strong: true }] : [], go, more: ["What sells best?", "What isn't selling?"] });
  }
  if (ask.topic === "dishes") {
    const top = (extra.sales?.dishes || []).filter((d) => (d.kind || "food") === "food").slice(0, 6).map((d) => ({ name: d.name, qty: d.store + d.online }));
    if (!top.length) return none();
    return out(`${top[0].name} ${/s$/.test(top[0].name) ? "are" : "is"} the favorite ${r.label}.`, `${plural(top[0].qty, "order")}${top[1] ? `, then ${top[1].name} with ${top[1].qty}` : ""}.${partial}`, { bars: top.map((d, i) => ({ label: d.name, value: d.qty, text: String(d.qty), strong: !i })), go: ["menu", "working", "See what's selling"], more: ["What isn't selling?"] });
  }
  if (ask.topic === "quiet") {
    const c = extra.sales ? menuCoach(extra.sales) : { quiet: [] };
    if (!c.quiet.length) return out(`Everything on the menu sold ${r.label}.`);
    return out(`${c.quiet[0].name} sold the least ${r.label}.`, "These hardly moved:", { list: c.quiet.map((d) => ({ label: d.qty ? `${d.qty} sold` : "None", text: d.name })), go: ["menu", "working", "See what's selling"], more: ["What sells best?"] });
  }
  if (!list.length) return none();
  const nights = list.filter((d) => dinner(d) > 0);
  if (ask.topic === "best" || ask.topic === "worst") {
    const done = nights.filter((d) => d.date < today);
    const order = (done.length ? done : nights).sort((a, b) => (ask.topic === "best" ? dinner(b) - dinner(a) : dinner(a) - dinner(b))).slice(0, 5);
    if (!order.length) return none();
    return out(`${dayName(order[0].date, today)}: ${dollars(dinner(order[0]))}.`, `The ${ask.topic === "best" ? "best" : "slowest"} night ${r.label}, from ${plural(order[0].checks, "check")}.${partial}`, { bars: order.map((d, i) => ({ label: short(d.date), value: dinner(d), strong: !i })), story: order[0].date, go: ["history", "year", "See the whole year"], more: [ask.topic === "best" ? "What was our slowest night?" : "What was our best night?", "What's our busiest hour?"] });
  }
  if (ask.topic === "busy") {
    const b = busyTimes(days, r.from, r.to);
    if (!b) return none();
    return out(`${b.top.name}s from ${hourSpan(b.top.hour)}.`, `About ${dollars(b.top.sales)} in that hour, more than any other ${r.label}.${partial}`, { bars: b.days.map((d) => ({ label: d.name.slice(0, 3), value: d.average, strong: d.day === b.best.day })), go: ["history", "busy", "See every hour"], more: ["What was our best night?"] });
  }
  if (ask.topic === "hour") {
    const by = {};
    for (const d of nights) for (const [h, c] of Object.entries(d.hours)) by[h] = (by[h] || 0) + c / nights.length;
    const hours = Object.entries(by).map(([h, c]) => ({ h: Number(h), c })).sort((a, b) => a.h - b.h);
    if (!hours.length) return none();
    const top = hours.reduce((a, b) => (b.c > a.c ? b : a));
    return out(`${cap(hourSpan(top.h))} is the busiest ${r.label}.`, r.one ? `${dollars(top.c)} in that hour.` : `About ${dollars(top.c)} in that hour on a usual night.`, { bars: hours.map((x) => ({ label: hourName(x.h), value: x.c, strong: x === top })), go: r.one ? sales : ["history", "busy", "See every hour"] });
  }
  if (ask.topic === "average") {
    const done = nights.filter((d) => d.date < today);
    if (!done.length) return none();
    const avg = sum(done, dinner) / done.length;
    const by = DAYS.map((name, i) => ({ name, l: done.filter((d) => weekdayOf(d.date) === i) })).filter((x) => x.l.length).map((x) => ({ label: x.name.slice(0, 3), value: sum(x.l, dinner) / x.l.length }));
    const top = by.reduce((a, b) => (b.value > a.value ? b : a));
    return out(r.only != null ? `${dollars(avg)} on an average ${DAYS[r.only]}.` : `${dollars(avg)} on an average night ${r.label}.`, `From ${r.only != null ? `the last ${done.length}` : plural(done.length, "night")}. The average check is ${dollars(sum(done, dinner) / Math.max(1, sum(done, (d) => d.checks)))}.${partial}`, { bars: by.length > 1 ? by.map((b) => ({ ...b, strong: b === top })) : [], go: sales });
  }

  // Sales, or a part of them: this stretch next to a usual day, or the stretch before
  const part = {
    sales: [total, dollars, (n) => `You made ${dollars(n)}`], tips: [(d) => d.tips, dollars, (n) => `${dollars(n)} in tips`], online: [(d) => d.online, dollars, (n) => `${dollars(n)} in online orders`],
    catering: [(d) => d.catering, dollars, (n) => `${dollars(n)} in catering payments`], checks: [(d) => d.checks, (n) => String(Math.round(n)), (n) => plural(n, "check")],
  }[ask.topic];
  const [f, show, phrase] = part;
  const n = sum(list, f);
  const so = ask.topic === "sales" && r.to === today && !/^in the last/.test(r.label) ? " so far" : "";
  const say = `${phrase(n)}${so} ${r.label}.`;
  if (r.one && ask.topic === "sales") {
    const u = usualNight(days, r.from), name = DAYS[weekdayOf(r.from)];
    const d = list[0];
    const more = r.from === today ? ["How did we do last week?", "Who's coming tonight?"] : ["What sold best last week?", "What was our best night?"];
    if (!u) return out(say, `From ${plural(d.checks, "check")}.`, { story: r.from, go: sales, more });
    const c = r.from === today ? `A usual ${name} makes about ${dollars(roundTo(u.sales, 50))} by the end of the night.` : `That's ${upDown(dinner(d), u.sales)} a usual ${name}.`;
    return out(say, `${c} ${plural(d.checks, "check")}, ${dollars(d.tips)} in tips.`, { bars: [{ label: `Usual ${name.slice(0, 3)}`, value: u.sales }, { label: r.from === today ? "Today" : short(r.from), value: dinner(d), strong: true }], story: r.from, go: sales, more });
  }
  const other = ask.other || (r.one ? null : before(r, today));
  const was = other && (!first || other.from >= first) ? sum(within(days, other), f) : 0;
  if (!was) return out(say, `From ${plural(nights.length, "night")} open.${partial}`, { bars: list.length > 1 && list.length <= 7 ? list.map((d) => ({ label: short(d.date), value: f(d), text: show(f(d)) })) : [], go: sales });
  const label = (x) => cap(x.label.replace(/^(in|on) /, ""));
  return out(say, `That's ${upDown(n, was)} ${other.label.replace(/^in /, "")} (${show(was)}).${partial}`, { bars: [{ label: label(other), value: was, text: show(was) }, { label: label(r), value: n, text: show(n), strong: true }], go: sales, more: ["What was our best night?", "What sells best?"].slice(0, ask.topic === "sales" ? 2 : 1) });
}

/** Questions to start from */
export const EXAMPLES = ["How did we do last week?", "What sells best?", "Who's coming tonight?", "What was our best night?", "When are we busiest?", "Compare this month and last month"];
