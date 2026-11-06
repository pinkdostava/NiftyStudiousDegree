import assert from "node:assert/strict";
import test from "node:test";
import { buildAttendanceHistory } from "../src/lib/hr-attendance-history";
import type { Data } from "../src/lib/hr-store";

const employees: Data[] = [
  { id: "e1", kind: "employees", firstName: "Đina", lastName: "Nikolić", nickname: "Dina", departmentId: "d1" },
  { id: "e2", kind: "employees", firstName: "Ratka", lastName: "Kocić", nickname: "Ratka", departmentId: "d1" },
  { id: "d1", kind: "departments", name: "Roštilj" },
  { id: "work", kind: "shiftTypes", category: "work", name: "Treća smena", code: "III", start: "18:30", end: "03:00" },
  { id: "off", kind: "shiftTypes", category: "off", name: "Slobodan dan", code: "S" },
];

const schedule: Data[] = [
  {
    id: "s1", employeeId: "e1", date: "2026-11-04", shiftTypeId: "work", departmentId: "d1",
    plannedStart: "18:30", plannedEnd: "03:00", actualStart: "18:25", actualEnd: "03:22",
  },
  {
    id: "s2", employeeId: "e2", date: "2026-11-03", shiftTypeId: "work", departmentId: "d1",
    plannedStart: "18:30", plannedEnd: "03:00", actualStart: null, actualEnd: null,
  },
  { id: "s3", employeeId: "e1", date: "2026-11-02", shiftTypeId: "off", departmentId: "d1" },
];

const unplanned: Data[] = [
  { id: "confirmed", employeeId: "e1", date: "2026-11-04", actualStart: "18:25", actualEnd: "03:22", confirmedScheduleId: "s1" },
  { id: "pending", employeeId: "e1", date: "2026-11-05", actualStart: "18:25", actualEnd: null, departmentId: "d1" },
];

test("history shows scheduled and unplanned check-ins without duplicating confirmed punches", () => {
  const result = buildAttendanceHistory(employees, schedule, unplanned);
  assert.equal(result.total, 3);
  assert.deepEqual(result.items.map(item => item.id), ["unplanned:pending", "s1", "s2"]);
  assert.equal(result.items[1].actualEndDate, "2026-11-05");
  assert.equal(result.items[2].status, "not_checked_in");
  assert.equal(result.items[0].status, "open");
  assert.equal(result.items.some(item => item.id === "s3"), false);
});

test("history filters by employee and date and paginates", () => {
  const filtered = buildAttendanceHistory(employees, schedule, unplanned, {
    employeeId: "e1",
    date: "2026-11-04",
    limit: 1,
  });
  assert.equal(filtered.total, 1);
  assert.equal(filtered.items[0].employeeName, "Đina Nikolić");

  const page = buildAttendanceHistory(employees, schedule, unplanned, { limit: 1, offset: 1 });
  assert.equal(page.total, 3);
  assert.equal(page.items.length, 1);
});

test("history shows every arrival and departure interval for a scheduled shift", () => {
  const result = buildAttendanceHistory(employees, [{
    id: "split", employeeId: "e1", date: "2026-11-06", shiftTypeId: "work", departmentId: "d1",
    plannedStart: "08:00", plannedEnd: "17:00", actualStart: "08:05", actualEnd: "17:10",
    actualEndDate: "2026-11-06",
    actualIntervals: [
      { startDate: "2026-11-06", start: "08:05", endDate: "2026-11-06", end: "12:00" },
      { startDate: "2026-11-06", start: "13:00", endDate: "2026-11-06", end: "17:10" },
    ],
  }], []);
  assert.equal(result.items[0]?.status, "completed");
  assert.deepEqual(result.items[0]?.actualIntervals.map(interval => [interval.start, interval.end]), [
    ["08:05", "12:00"],
    ["13:00", "17:10"],
  ]);
});
