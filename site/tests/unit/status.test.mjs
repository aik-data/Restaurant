/*
 * The live "Open now / Closed" line (src/lib/status.ts), at fixed moments in
 * Tehachapi time. Run with: npm run test:unit
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { openStatus } from "../../src/lib/status.ts";

const schedule = { days: [2, 3, 4, 5, 6], open: "16:30", close: "20:00", timeZone: "America/Los_Angeles", closed: [] };
// December 2026 is Pacific Standard Time (UTC-8)
const at = (local) => new Date(local + "-08:00");

test("before opening on an open day", () => {
  assert.deepEqual(openStatus(schedule, at("2026-12-01T15:00")), { state: "soon", text: "Opening tonight at 4:30 pm" }); // Tuesday
});
test("during dinner", () => {
  assert.deepEqual(openStatus(schedule, at("2026-12-04T18:15")), { state: "open", text: "Open now · until 8 pm" });
});
test("after closing, open tomorrow", () => {
  assert.equal(openStatus(schedule, at("2026-12-02T20:30")).text, "Closed for tonight · back tomorrow at 4:30 pm");
});
test("Saturday night: back Tuesday", () => {
  assert.equal(openStatus(schedule, at("2026-12-05T21:00")).text, "Closed for tonight · back Tuesday at 4:30 pm");
});
test("Sunday and Monday are closed", () => {
  assert.equal(openStatus(schedule, at("2026-12-06T12:00")).text, "Closed today · back Tuesday at 4:30 pm");
  assert.equal(openStatus(schedule, at("2026-12-07T18:00")).text, "Closed today · back tomorrow at 4:30 pm");
});
test("holiday closures are skipped", () => {
  const holidays = { ...schedule, closed: ["2026-12-24", "2026-12-25", "2026-12-26"] };
  assert.equal(openStatus(holidays, at("2026-12-24T17:00")).state, "closed");
  assert.equal(openStatus(holidays, at("2026-12-23T21:00")).text, "Closed for tonight · back Tuesday at 4:30 pm");
});
test("a long closure names the date", () => {
  const vacation = { ...schedule, closed: ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-15", "2026-12-16"] };
  assert.equal(openStatus(vacation, at("2026-12-05T21:00")).text, "Closed for tonight · back Thursday, December 17 at 4:30 pm");
});
test("special hours from the kitchen app", () => {
  const s = { ...schedule, hours: { "2026-12-24": { open: "16:30", close: "18:00" }, "2026-12-28": { open: "12:00", close: "15:00" } } };
  assert.equal(openStatus(s, at("2026-12-24T17:00")).text, "Open now · until 6 pm");
  assert.equal(openStatus(s, at("2026-12-24T18:30")).text, "Closed for tonight · back tomorrow at 4:30 pm");
  assert.equal(openStatus(s, at("2026-12-27T12:00")).text, "Closed today · back tomorrow at 12 pm", "a special Monday opening");
});
