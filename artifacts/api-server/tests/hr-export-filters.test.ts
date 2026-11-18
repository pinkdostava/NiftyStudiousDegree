import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";

const { filterExportSchedule } = await import("../src/lib/hr-export-filters.ts");
const { analyticsDateRange } = await import("../src/lib/hr-hours.ts");

const all = [
  { id: "d1", kind: "departments", name: "Primarni sektor" },
  { id: "d2", kind: "departments", name: "Izabrani sektor" },
  { id: "e1", kind: "employees", firstName: "Ana", lastName: "Primer", departmentId: "d1", hiredAt: "2026-11-01", status: "active", payMode: "hourly", hourlyRate: 400, salary: 0, monthlyHours: 240 },
  { id: "e2", kind: "employees", firstName: "Milan", lastName: "Primer", departmentId: "d2", hiredAt: "2026-11-01", status: "active", payMode: "hourly", hourlyRate: 400, salary: 0, monthlyHours: 240 },
  { id: "work", kind: "shiftTypes", category: "work", code: "I", name: "Prva smena", start: "08:00", end: "16:30" },
];

const schedule = [
  { id: "e1-d2-1", employeeId: "e1", departmentId: "d2", date: "2026-11-01", shiftTypeId: "work", plannedStart: "08:00", plannedEnd: "16:30" },
  { id: "e1-d1-2", employeeId: "e1", departmentId: "d1", date: "2026-11-02", shiftTypeId: "work", plannedStart: "08:00", plannedEnd: "16:30" },
  { id: "e2-d2-1", employeeId: "e2", departmentId: "d2", date: "2026-11-01", shiftTypeId: "work", plannedStart: "08:00", plannedEnd: "16:30" },
  { id: "e1-d2-outside", employeeId: "e1", departmentId: "d2", date: "2026-11-03", shiftTypeId: "work", plannedStart: "08:00", plannedEnd: "16:30" },
];

const rules = {
  nightStart: "22:00",
  nightEnd: "04:00",
  legalNightStart: "22:00",
  legalNightEnd: "06:00",
  dailyOvertimeHours: 8.5,
  overtimePremiumPercent: 9.89,
  nightPremiumPercent: 10,
  applyLegalPremiumFloor: false,
  legalNightPremiumFloorPercent: 0,
  monthlyOffDayQuota: 4,
  extraOffDayPolicy: "review",
  mealRate: 0,
  currency: "RSD",
};

test("detailed export uses date, sector, and employee filters together", () => {
  const selected = filterExportSchedule(schedule, all, {
    fromDate: "2026-11-01",
    toDate: "2026-11-02",
    departmentId: "d2",
    employeeId: "e1",
  });
  assert.deepEqual(selected.map(entry => entry.id), ["e1-d2-1"]);
});

test("detailed export keeps all employees in a selected sector inside the date range", () => {
  const selected = filterExportSchedule(schedule, all, {
    fromDate: "2026-11-01",
    toDate: "2026-11-02",
    departmentId: "d2",
  });
  assert.deepEqual(selected.map(entry => entry.id), ["e1-d2-1", "e2-d2-1"]);
});

test("detailed export without a sector filter includes all sectors but only selected dates", () => {
  const selected = filterExportSchedule(schedule, all, {
    fromDate: "2026-11-01",
    toDate: "2026-11-02",
  });
  assert.deepEqual(selected.map(entry => entry.id), ["e1-d2-1", "e1-d1-2", "e2-d2-1"]);
});

test("detailed export for one employee includes their work in every sector", () => {
  const selected = filterExportSchedule(schedule, all, {
    fromDate: "2026-11-01",
    toDate: "2026-11-02",
    employeeId: "e1",
  });
  assert.deepEqual(selected.map(entry => entry.id), ["e1-d2-1", "e1-d1-2"]);
});

test("summary analytics uses the same sector and employee filters as the detailed export", () => {
  const report = analyticsDateRange(
    "2026-11-01",
    "2026-11-02",
    all,
    schedule,
    rules,
    "owner",
    "d2",
    "e1",
  );
  assert.deepEqual(report.rows.map(row => row.employeeId), ["e1"]);
  assert.deepEqual(report.rows[0]?.days.map((day: { scheduleEntryId: string; departmentId: string }) => ({
    id: day.scheduleEntryId,
    departmentId: day.departmentId,
  })), [{ id: "e1-d2-1", departmentId: "d2" }]);
});

test("summary analytics for one employee includes only that employee across sectors", () => {
  const report = analyticsDateRange(
    "2026-11-01",
    "2026-11-02",
    all,
    schedule,
    rules,
    "owner",
    undefined,
    "e1",
  );
  assert.deepEqual(report.rows.map(row => row.employeeId), ["e1"]);
  assert.deepEqual(report.rows[0]?.days.map((day: { scheduleEntryId: string }) => day.scheduleEntryId), ["e1-d2-1", "e1-d1-2"]);
});

test("night hours in the report and export detail follow the same filters", () => {
  const nightShift = { id: "night", kind: "shiftTypes", category: "work", code: "N", name: "Noćna", start: "20:00", end: "23:00" };
  const allWithNight = [...all, nightShift];
  const scheduleWithNight = [
    ...schedule,
    { id: "e1-d2-night", employeeId: "e1", departmentId: "d2", date: "2026-11-01", shiftTypeId: "night", plannedStart: "20:00", plannedEnd: "23:00" },
    { id: "e1-d1-night", employeeId: "e1", departmentId: "d1", date: "2026-11-01", shiftTypeId: "night", plannedStart: "20:00", plannedEnd: "23:00" },
  ];
  const filters = { fromDate: "2026-11-01", toDate: "2026-11-01", departmentId: "d2", employeeId: "e1" };
  const detailEntries = filterExportSchedule(scheduleWithNight, allWithNight, filters);
  const report = analyticsDateRange(
    filters.fromDate,
    filters.toDate,
    allWithNight,
    scheduleWithNight,
    rules,
    "owner",
    filters.departmentId,
    filters.employeeId,
  );

  assert.deepEqual(detailEntries.map(entry => entry.id), ["e1-d2-1", "e1-d2-night"]);
  assert.equal(report.rows[0]?.nightHours, 1);
  assert.deepEqual(
    report.rows[0]?.days.map((day: { scheduleEntryId: string; nightHours: number }) => [day.scheduleEntryId, day.nightHours]),
    [["e1-d2-1", 0], ["e1-d2-night", 1]],
  );
});
