import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";

const { assertShiftRequestDateAllowed, assertShiftRequestRangeAllowed, nextMonthLastDay } =
  await import("../src/lib/hr-shift-requests.ts");
const { redact } = await import("../src/routes/hr-records.ts");

test("employee wishes can be entered from today through the end of next month", () => {
  assert.equal(nextMonthLastDay("2026-11-10"), "2026-12-31");
  assert.doesNotThrow(() => assertShiftRequestDateAllowed("2026-11-10", "2026-11-10"));
  assert.doesNotThrow(() => assertShiftRequestDateAllowed("2026-12-31", "2026-11-10"));
  assert.throws(() => assertShiftRequestDateAllowed("2026-11-09", "2026-11-10"), /današnji datum/);
  assert.throws(() => assertShiftRequestDateAllowed("2027-01-01", "2026-11-10"), /narednog meseca/);
  assert.throws(() => assertShiftRequestDateAllowed("2026-11-31", "2026-11-10"), /ispravan datum/);
});

test("next month boundary handles December and leap-year February", () => {
  assert.equal(nextMonthLastDay("2026-12-31"), "2027-01-31");
  assert.equal(nextMonthLastDay("2028-01-31"), "2028-02-29");
});

test("planned vacation wishes can span days but never leave the allowed two-month window", () => {
  assert.doesNotThrow(() => assertShiftRequestRangeAllowed("2026-11-28", "2026-12-03", "vacation", "2026-11-10"));
  assert.throws(() => assertShiftRequestRangeAllowed("2026-11-28", null, "vacation", "2026-11-10"), /poslednji dan/);
  assert.throws(() => assertShiftRequestRangeAllowed("2026-11-28", "2026-11-27", "vacation", "2026-11-10"), /ne može biti pre/);
  assert.throws(() => assertShiftRequestRangeAllowed("2026-12-30", "2027-01-01", "vacation", "2026-11-10"), /narednog meseca/);
  assert.throws(() => assertShiftRequestRangeAllowed("2026-11-28", "2026-11-29", "off_day", "2026-11-10"), /samo za želju/);
});

test("schedule wishes are excluded from non-owner HR workspace records", () => {
  const request = { id: "request-1", kind: "shiftRequests", employeeId: "employee-1", date: "2026-11-20", version: 1 };
  assert.equal(redact([request], "owner").length, 1);
  assert.deepEqual(redact([request], "manager"), []);
  assert.deepEqual(redact([request], "viewer"), []);
});
