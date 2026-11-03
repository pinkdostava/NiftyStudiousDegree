import assert from "node:assert/strict";
import test from "node:test";
import { buildHrAssistantContext, resolveAssistantMonth } from "../src/lib/hr-assistant-context";

const employees = [
  { id: "emp-r", alias: "ZAPOSLENI_001", name: "Ratka Kovačević", nickname: "Ratka" },
  { id: "emp-m", alias: "ZAPOSLENI_002", name: "Milan Mikić", nickname: "Milan" },
];

const all = [
  { id: "dept-1", kind: "departments", name: "Proizvodnja", dailyRate: 0 },
  { id: "pos-1", kind: "positions", name: "Radnik", departmentId: "dept-1", hourlyRate: 0 },
  { id: "shift-1", kind: "shiftTypes", name: "Prva smena", category: "work", start: "08:00", end: "16:00" },
  { id: "emp-r", kind: "employees", firstName: "Ratka", lastName: "Kovačević", nickname: "Ratka",
    departmentId: "dept-1", positionId: "pos-1", status: "active", contractType: "fixed_term",
    contractDurationMonths: 12, bankAccount: "111-222",
    address: "Privatna adresa", salary: 110000, note: "Privatna napomena" },
  { id: "emp-m", kind: "employees", firstName: "Milan", lastName: "Mikić", nickname: "Milan",
    departmentId: "dept-1", status: "active", bankAccount: "999-888", salary: 80000 },
  { id: "pay-r", kind: "payrollPayments", employeeId: "emp-r", month: "2026-10", accountAmount: 50000 },
  { id: "pay-m", kind: "payrollPayments", employeeId: "emp-m", month: "2026-10", accountAmount: 40000 },
  { id: "doc-r", kind: "documents", employeeId: "emp-r", name: "Ugovor", category: "contract",
    notes: "Aktivan", objectPath: "/objects/uploads/private-file" },
  { id: "contract-r", kind: "contracts", employeeId: "emp-r", type: "fixed_term", endDate: "2027-01-01" },
  { id: "sheets", kind: "sheetSyncConfigs", spreadsheetUrl: "https://docs.google.com/spreadsheets/d/private" },
];

function contextFor(content: string, month = "2026-10", auditRecords: any[] = []) {
  return buildHrAssistantContext({
    month,
    messages: [{ role: "user", content }],
    all,
    schedule: [
      { id: "sched-r-oct", employeeId: "emp-r", date: "2026-10-01", shiftTypeId: "shift-1", plannedStart: "08:00", plannedEnd: "16:00" },
      { id: "sched-r-nov", employeeId: "emp-r", date: "2026-11-01", shiftTypeId: "shift-1", plannedStart: "08:00", plannedEnd: "16:00" },
      { id: "sched-m-oct", employeeId: "emp-m", date: "2026-10-01", shiftTypeId: "shift-1", plannedStart: "08:00", plannedEnd: "16:00" },
    ],
    rules: { currency: "RSD", dailyOvertimeHours: 8.5 },
    report: { month, totals: {}, previousTotals: {}, yearly: [], departmentTotals: [], rows: [], rules: "test" },
    employees,
    auditRecords,
  });
}

test("an employee query includes that employee's profile and related records only", () => {
  const context = contextFor("Prikaži sve podatke za Ratku");
  assert.equal(context.employees.length, 1);
  assert.equal(context.employees[0].employee, "ZAPOSLENI_001");
  assert.equal(context.employees[0].profile.bankAccount, "111-222");
  assert.equal(context.employees[0].profile.note, "Privatna napomena");
  assert.ok(context.records.some((record: any) => record.kind === "payrollPayments"));
  assert.ok(context.records.some((record: any) => record.kind === "contracts"));
  assert.ok(context.records.filter((record: any) => record.employeeId).every((record: any) =>
    record.employeeId === "ZAPOSLENI_001"));
  assert.equal(context.schedule.length, 1);
  assert.equal(context.schedule[0].employeeId, "ZAPOSLENI_001");
  const serialized = JSON.stringify(context);
  assert.doesNotMatch(serialized, /999-888|private-file|docs\/d\/private/);
});

test("cross-employee contract questions include relevant fields without unrelated bank details", () => {
  const context = contextFor("Ko ima ugovor na određeno?");
  assert.equal(context.employees.length, 2);
  assert.ok(context.employees.some(item => item.profile.contractType === "fixed_term"));
  assert.ok(context.employees.every(item => !("bankAccount" in item.profile)));
  assert.ok(context.records.some((record: any) => record.kind === "contracts"));
  assert.doesNotMatch(JSON.stringify(context), /bankAccount|111-222|999-888/);
});

test("the chosen month is the default schedule range", () => {
  const context = contextFor("Prikaži raspored za Ratku");
  assert.deepEqual(context.schedule.map(item => item.date), ["2026-10-01"]);
});

test("an explicit Serbian month overrides the picker month", () => {
  assert.equal(resolveAssistantMonth([{ role: "user", content: "Prikaži raspored za septembar 2026." }], "2026-10"), "2026-09");
});

test("employee history includes only changes linked to that employee", () => {
  const context = contextFor("Prikaži istoriju izmena za Ratku", "2026-10", [
    { employeeId: "emp-r", changedBy: "owner@example.com", changedAt: "2026-10-01T10:00:00Z", action: "Izmena" },
    { employeeId: "emp-m", changedBy: "manager@example.com", changedAt: "2026-10-02T10:00:00Z", action: "Izmena" },
  ]);
  assert.equal(context.recentChanges.length, 1);
  assert.equal(context.recentChanges[0].employeeId, "ZAPOSLENI_001");
});
