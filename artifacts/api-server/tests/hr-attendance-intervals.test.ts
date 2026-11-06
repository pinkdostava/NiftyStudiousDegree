import assert from "node:assert/strict";
import test from "node:test";
import { hours } from "../src/lib/hr-hours";
import {
  appendPunchEnd,
  appendPunchStart,
  actualPunchSpans,
  hasOpenPunch,
  mergePunchIntervals,
  punchSummaryFields,
} from "../src/lib/hr-attendance-intervals";
import type { Data } from "../src/lib/hr-store";

const rules: Data = {
  nightStart: "22:00",
  nightEnd: "04:00",
  legalNightStart: "22:00",
  legalNightEnd: "06:00",
};
const shift: Data = { category: "work", start: "16:30", end: "02:00" };

test("sums multiple actual intervals without counting the time away", () => {
  const entry: Data = {
    date: "2026-11-02",
    plannedStart: "16:30",
    plannedEnd: "02:00",
    actualStart: "16:30",
    actualEnd: "02:00",
    actualEndDate: "2026-11-03",
    actualIntervals: [
      { startDate: "2026-11-02", start: "16:30", endDate: "2026-11-02", end: "20:00" },
      { startDate: "2026-11-02", start: "21:00", endDate: "2026-11-03", end: "02:00" },
    ],
  };
  const result = hours(entry, shift, rules);
  assert.equal(result.actualEntered, true);
  assert.equal(result.actual, 8.5);
  assert.equal(result.night, 4);
  assert.equal(result.legalNight, 4);
  assert.equal(result.taxiRideEligible, true);
});

test("an open interval remains open and can be ended after a midnight crossing", () => {
  const first = appendPunchStart({ date: "2026-11-02" }, "2026-11-02", "23:30");
  assert.equal(hasOpenPunch({ date: "2026-11-02", actualIntervals: first }), true);
  const closed = appendPunchEnd({ date: "2026-11-02", actualIntervals: first }, "2026-11-03", "01:00");
  assert.equal(closed[0]?.endDate, "2026-11-03");
  assert.equal(hasOpenPunch({ date: "2026-11-02", actualIntervals: closed }), false);

  const second = appendPunchStart({ date: "2026-11-02", actualIntervals: closed }, "2026-11-03", "01:30");
  const summary = punchSummaryFields(second);
  assert.equal(summary.actualStart, "23:30");
  assert.equal(summary.actualEnd, null);
  assert.equal(hasOpenPunch({ date: "2026-11-02", ...summary }), true);
});

test("an open actual interval occupies time for overlap validation", () => {
  const spans = actualPunchSpans({
    date: "2026-11-02",
    actualIntervals: [{ startDate: "2026-11-02", start: "15:00", endDate: null, end: null }],
  });
  assert.equal(spans.length, 1);
  assert.ok(spans[0][1] > spans[0][0]);
});

test("rejects overlapping return intervals", () => {
  const existing = [{ startDate: "2026-11-02", start: "08:00", endDate: "2026-11-02", end: "12:00" }];
  assert.throws(() => mergePunchIntervals(existing, {
    startDate: "2026-11-02", start: "11:30", endDate: "2026-11-02", end: "13:00",
  }), /preklapaju/);
});
