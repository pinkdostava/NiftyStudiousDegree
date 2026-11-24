import assert from "node:assert/strict";
import test from "node:test";
import { attendanceCoverageAlerts } from "../src/lib/hr-attendance-coverage";
import type { Data } from "../src/lib/hr-store";

const all: Data[] = [
  { id: "e1", kind: "employees", firstName: "Nina", lastName: "Test", nickname: "Nina", status: "active", departmentId: "d1", hiredAt: "2026-11-01", leftAt: "" },
  { id: "e2", kind: "employees", firstName: "Ratka", lastName: "Test", nickname: "Ratka", status: "active", departmentId: "d1", hiredAt: "2026-11-03", leftAt: "" },
  { id: "e3", kind: "employees", firstName: "Bivši", lastName: "Radnik", nickname: "Bivši", status: "former", departmentId: "d1", hiredAt: "2026-11-01", leftAt: "2026-11-04" },
  { id: "d1", kind: "departments", name: "Konobari" },
  { id: "approved-leave", kind: "leaves", employeeId: "e1", status: "approved", startDate: "2026-11-03", endDate: "2026-11-03" },
];

test("alerts only for active employees with no schedule, punch, or approved absence", () => {
  const schedule: Data[] = [
    { id: "shift", employeeId: "e1", date: "2026-11-02", shiftTypeId: "work" },
    { id: "off", employeeId: "e1", date: "2026-11-04", shiftTypeId: "off" },
    { id: "sick", employeeId: "e2", date: "2026-11-04", shiftTypeId: "sick" },
  ];
  const unplanned: Data[] = [
    { id: "punch", employeeId: "e2", date: "2026-11-03", actualStart: "09:00", actualEnd: "17:00" },
  ];

  const result = attendanceCoverageAlerts(all, schedule, unplanned, "2026-11-02", "2026-11-05");
  assert.deepEqual(result, [
    {
      employeeId: "e1",
      employeeName: "Nina Test",
      departmentName: "Konobari",
      missingDates: ["2026-11-05"],
    },
    {
      employeeId: "e2",
      employeeName: "Ratka Test",
      departmentName: "Konobari",
      missingDates: ["2026-11-05"],
    },
  ]);
});

test("does not alert before hire date or after a last workday", () => {
  const result = attendanceCoverageAlerts(all, [], [], "2026-11-01", "2026-11-05");
  assert.deepEqual(result.map(item => [item.employeeId, item.missingDates]), [
    ["e1", ["2026-11-01", "2026-11-02", "2026-11-04", "2026-11-05"]],
    ["e2", ["2026-11-03", "2026-11-04", "2026-11-05"]],
  ]);
});
