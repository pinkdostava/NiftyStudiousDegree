import assert from "node:assert/strict";
import test from "node:test";
import { attendanceAlerts } from "../src/lib/hr-attendance-alerts";
import type { Data } from "../src/lib/hr-store";

const all: Data[] = [
  { id: "e1", kind: "employees", firstName: "Nina", lastName: "Test", nickname: "Nina", status: "active", departmentId: "d1" },
  { id: "d1", kind: "departments", name: "Konobari" },
  { id: "work", kind: "shiftTypes", category: "work", code: "1", name: "Prva" },
];

test("upcoming arrival is not warned until its planned start", () => {
  const schedule: Data[] = [{
    id: "s1", employeeId: "e1", departmentId: "d1", shiftTypeId: "work", date: "2026-11-03",
    plannedStart: "08:00", plannedEnd: "16:30",
  }];

  assert.deepEqual(attendanceAlerts(all, schedule, new Date("2026-11-03T06:59:00Z")), []);
  assert.equal(attendanceAlerts(all, schedule, new Date("2026-11-03T07:00:00Z"))[0]?.alertType, "arrival");
});

test("open overnight shift warns at its adjusted planned end and clears after checkout", () => {
  const schedule: Data[] = [{
    id: "s2", employeeId: "e1", departmentId: "d1", shiftTypeId: "work", date: "2026-11-02",
    plannedStart: "16:30", plannedEnd: "01:30", extraPlannedMinutes: 30, actualStart: "16:25", actualEnd: null,
  }];

  assert.deepEqual(attendanceAlerts(all, schedule, new Date("2026-11-03T00:59:00Z")), []);
  const overdue = attendanceAlerts(all, schedule, new Date("2026-11-03T01:00:00Z"));
  assert.equal(overdue.length, 1);
  assert.equal(overdue[0]?.alertType, "departure");
  assert.equal(overdue[0]?.dueDate, "2026-11-03");
  assert.equal(overdue[0]?.dueTime, "02:00");

  assert.deepEqual(attendanceAlerts(all, [{ ...schedule[0], actualEnd: "02:07" }], new Date("2026-11-03T01:10:00Z")), []);
});

test("an open later interval still triggers a departure alert after a break", () => {
  const schedule: Data[] = [{
    id: "s3", employeeId: "e1", departmentId: "d1", shiftTypeId: "work", date: "2026-11-02",
    plannedStart: "16:30", plannedEnd: "02:00",
    actualStart: "16:30", actualEnd: null,
    actualIntervals: [
      { startDate: "2026-11-02", start: "16:30", endDate: "2026-11-02", end: "20:00" },
      { startDate: "2026-11-02", start: "21:00", endDate: null, end: null },
    ],
  }];
  const result = attendanceAlerts(all, schedule, new Date("2026-11-03T01:01:00Z"));
  assert.equal(result[0]?.alertType, "departure");
});

test("daily-wage sector shifts do not create missing arrival or departure alerts", () => {
  const dailyWageAll: Data[] = [
    ...all,
    { id: "d2", kind: "departments", name: "Ložači" },
    { id: "d3", kind: "departments", name: "Čišćenje lokala" },
    { id: "lozenje", kind: "shiftTypes", category: "work", code: "L", name: "Loženje" },
    { id: "ciscenje", kind: "shiftTypes", category: "work", code: "C", name: "Čišćenje lokala" },
  ];
  const schedule: Data[] = [
    { id: "daily-lozac", employeeId: "e1", departmentId: "d2", shiftTypeId: "work", date: "2026-11-03", plannedStart: "08:00", plannedEnd: "16:30" },
    { id: "daily-cleaning", employeeId: "e1", departmentId: "d3", shiftTypeId: "ciscenje", date: "2026-11-03", plannedStart: "05:00", plannedEnd: "09:00" },
    { id: "daily-alias", employeeId: "e1", departmentId: "d1", shiftTypeId: "lozenje", date: "2026-11-03", plannedStart: "03:00", plannedEnd: "07:00" },
    { id: "daily-open", employeeId: "e1", departmentId: "d3", shiftTypeId: "ciscenje", date: "2026-11-03", plannedStart: "05:00", plannedEnd: "09:00", actualStart: "05:00", actualEnd: null },
  ];

  assert.deepEqual(attendanceAlerts(dailyWageAll, schedule, new Date("2026-11-03T12:00:00Z")), []);
});
