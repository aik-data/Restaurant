/*
 * The owners' Home screen in the kitchen app: what needs them now, in plain
 * words, from what the app already knows (/kitchen/state), and tonight's orders
 * and reservations as one list by time. Plain functions, so they're tested on
 * their own (tests/unit/kitchen-home.test.mjs).
 */
import { timeLabel, toMinutes } from "./pickup.js";

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const day = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const pickupTime = (o) => timeLabel(toMinutes(o.pickup_time));

/** "Good morning", "Good afternoon" or "Good evening", by the clock in Tehachapi (minutes since midnight) */
export const greeting = (minutes) => (minutes < 12 * 60 ? "Good morning" : minutes < 17 * 60 ? "Good afternoon" : "Good evening");

/** Still to be made or handed over */
export const openOrders = (state) => state.orders.filter((o) => o.status === "new" || o.status === "ready");

const deliveryWaits = (o) => o.status !== "cancelled" && o.status !== "picked_up" && ["to_book", "needs_ok", "failed"].includes(o.delivery?.status);
const refundFailed = (o) => o.status === "cancelled" && !!o.refund_error;
const didntPrint = (o) => o.status === "new" && !!o.printed && o.printed !== "sent";

/**
 * What needs an owner, most pressing first:
 * { id, tone: "urgent" | "todo" | "info", title, detail, button, go: [tab, section?] | null, action? }
 * go: where the button leads; action: what it does right there instead (POST kitchen/action), or
 * "soup" to open tonight's soup.
 */
export function needsYou(state) {
  const out = [];
  const add = (id, tone, title, detail, button, go, action) => out.push({ id, tone, title, detail, button, go, ...(action ? { action } : {}) });

  for (const o of state.orders.filter(deliveryWaits)) {
    add(`delivery-${o.id}`, "urgent", `Book the driver for ${o.name}`, `Order ${o.number} is a delivery for ${pickupTime(o)}, and it has no driver yet.`, "Book it", ["tonight"]);
  }
  for (const o of state.orders.filter(refundFailed)) {
    add(`refund-${o.id}`, "urgent", `${o.name}'s refund didn't go through`, `Order ${o.number} was cancelled. Refund it on the Clover device, under Transactions.`, "See the order", ["tonight"]);
  }
  for (const o of state.orders.filter(didntPrint)) {
    add(`print-${o.id}`, "urgent", `${o.name}'s order didn't print`, `Make sure the kitchen has order ${o.number}, for ${pickupTime(o)}.`, "See the order", ["tonight"]);
  }
  if (state.live.paused) add("paused", "urgent", "Online orders are paused", "Customers can't order on the website tonight. It turns back on by itself tomorrow.", "Turn back on", null, { action: "pause", value: false });

  const fresh = state.orders.filter((o) => o.status === "new");
  if (fresh.length) {
    const next = [...fresh].sort((a, b) => toMinutes(a.pickup_time) - toMinutes(b.pickup_time))[0];
    add("orders", "todo", `${plural(fresh.length, "online order")} to make`, `Next: ${next.name} at ${pickupTime(next)}.`, "See orders", ["tonight"]);
  }

  for (const r of state.requests.filter((x) => x.status === "new")) {
    add(`request-${r.id}`, "todo", `${r.name} is asking about ${r.kind === "event" ? "a private event" : "catering"}`, `${r.guests} guests on ${day(r.event_date)}. Call or email them back.`, "Answer", ["catering"]);
  }

  const asks = state.reservations?.requests ?? 0;
  if (asks) add("big-parties", "todo", asks === 1 ? "A big party wants a table" : `${asks} big parties want tables`, "They're waiting for a yes or no.", "Answer", ["reservations", "book"]);

  const missing = state.timesheet?.missing ?? 0;
  if (missing) add("clock-outs", "todo", missing === 1 ? "Someone forgot to clock out" : `${missing} people forgot to clock out`, "Their hours don't count until you add the time they left.", "Fix it", ["employees"]);

  // Requests waiting are already above, so they aren't also "new reservations"
  const news = (state.reservations?.unseen ?? []).filter((n) => !/request/i.test(n.text));
  const count = Math.max(news.length, (state.reservations?.unseenCount ?? 0) - ((state.reservations?.unseen?.length ?? 0) - news.length));
  if (count) add("new-reservations", "info", plural(count, "new reservation"), news[0]?.text ?? "Booked since you last looked.", "See", ["reservations", "book"]);

  if (state.slots.open && !state.soups?.tonight) add("soup", "info", "Tonight's soup isn't set", "The website just says “soup” until you pick one.", "Pick the soup", null, "soup");
  return out;
}

/** Tonight's orders still open and tables still to come, by time: { key, minutes, time, name, what, kind, late } */
export function comingUp(state, reservations, nowMinutes) {
  const orders = openOrders(state).map((o) => ({
    key: `o${o.id}`, kind: o.delivery ? "delivery" : "pickup", minutes: toMinutes(o.pickup_time), time: pickupTime(o), name: o.name,
    what: `${o.delivery ? "Delivery" : "Pickup"} ${o.number}${o.status === "ready" ? ", ready" : ""}`, late: o.status === "new" && toMinutes(o.pickup_time) < nowMinutes,
  }));
  const tables = reservations.filter((r) => r.status === "booked").map((r) => ({
    key: `r${r.id}`, kind: "table", minutes: toMinutes(r.time), time: r.label, name: r.name, what: `Table for ${r.party}${r.notes ? `: ${r.notes}` : ""}`, late: false,
  }));
  return [...orders, ...tables].sort((a, b) => a.minutes - b.minutes || a.name.localeCompare(b.name));
}

/** The next catering job or private event still to come (declined ones left out): { request, more: how many after it }, or null */
export function nextCatering(state) {
  const ahead = state.requests.filter((r) => r.status !== "declined" && r.event_date >= state.today).sort((a, b) => a.event_date.localeCompare(b.event_date) || a.id - b.id);
  return ahead.length ? { request: ahead[0], more: ahead.length - 1 } : null;
}

/* ---------- the kitchen board ---------- */

/** How long an order has left: { tone: "calm" | "soon" | "late", text: "in 25 min" }. Soon: under 15 minutes to go */
export function boardTime(order, nowMinutes) {
  const left = toMinutes(order.pickup_time) - nowMinutes;
  const span = (n) => (n < 60 ? `${n} min` : `${Math.floor(n / 60)} hr${n % 60 ? ` ${n % 60} min` : ""}`);
  if (left < 0) return { tone: "late", text: `${span(-left)} late` };
  return { tone: left < 15 ? "soon" : "calm", text: left === 0 ? "due now" : `in ${span(left)}` };
}

/** How many of each dish are still to make over every new order, most first */
export function prepList(orders) {
  const by = new Map();
  for (const o of orders) if (o.status === "new") for (const l of o.items) by.set(l.name, (by.get(l.name) || 0) + (Number(l.qty) || 0));
  return [...by].map(([name, qty]) => ({ name, qty })).sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
}
