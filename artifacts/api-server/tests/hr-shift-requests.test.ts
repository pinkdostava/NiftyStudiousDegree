import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";

const { assertShiftRequestDateAllowed, assertShiftRequestRangeAllowed, kioskTeamWishes, nextMonthLastDay,
  kioskShiftRequestView, shiftRequestScheduleCancellationOutcome } =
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

test("shared kiosk wishes show only current colleague request details without identity or notes", () => {
  const wishes = kioskTeamWishes([
    { id: "self-secret", kind: "shiftRequests", employeeId: "employee-1", date: "2026-11-20", requestType: "shift", shiftName: "Večernja", shiftCode: "II", note: "private" },
    { id: "colleague-secret", kind: "shiftRequests", employeeId: "employee-2", date: "2026-11-21", endDate: "2026-11-22", requestType: "vacation", shiftName: null, shiftCode: null, note: "private", employeeName: "Private Name" },
    { kind: "shiftRequests", employeeId: "employee-5", date: "2026-11-23", requestType: "off_day", status: "rejected" },
    { kind: "shiftRequests", employeeId: "employee-6", date: "2026-11-24", requestType: "off_day", status: "cancelled" },
    { kind: "shiftRequests", employeeId: "employee-3", date: "2026-11-09", requestType: "off_day" },
    { kind: "shiftRequests", employeeId: "employee-4", date: "2027-01-01", requestType: "off_day" },
  ], "employee-1", "2026-11-10");

  assert.deepEqual(wishes, [{
    date: "2026-11-21",
    endDate: "2026-11-22",
    requestType: "vacation",
    shiftName: null,
    shiftCode: null,
  }]);
  assert.deepEqual(Object.keys(wishes[0]).sort(), ["date", "endDate", "requestType", "shiftCode", "shiftName"]);
});

test("approved schedule request is only removed when its linked shift is untouched and unstarted", () => {
  assert.equal(shiftRequestScheduleCancellationOutcome("request-1"), "not_linked");
  assert.equal(shiftRequestScheduleCancellationOutcome("request-1", {
    id: "cell-1", sourceShiftRequestId: "other-request",
  }), "preserved_changed");
  assert.equal(shiftRequestScheduleCancellationOutcome("request-1", {
    id: "cell-1", sourceShiftRequestId: "request-1", actualStart: "08:00",
  }), "preserved_started");
  assert.equal(shiftRequestScheduleCancellationOutcome("request-1", {
    id: "cell-1", sourceShiftRequestId: "request-1", actualIntervals: [{ start: "08:00" }],
  }), "preserved_started");
  assert.equal(shiftRequestScheduleCancellationOutcome("request-1", {
    id: "cell-1", sourceShiftRequestId: "request-1",
  }), "removed");
});

test("kiosk request view exposes cancellation and linked schedule status without PIN data", () => {
  const view = kioskShiftRequestView({
    id: "request-1", date: "2026-11-20", requestType: "shift", status: "cancelled",
    linkedScheduleId: "cell-1", cancellationOutcome: "removed", cancelledAt: "2026-11-10T10:00:00Z",
    pin: "123456",
  });
  assert.equal(view.status, "cancelled");
  assert.equal(view.scheduleApplied, false);
  assert.equal(view.cancellationOutcome, "removed");
  assert.equal(view.cancelledAt, "2026-11-10T10:00:00Z");
  assert.equal("pin" in view, false);
});
