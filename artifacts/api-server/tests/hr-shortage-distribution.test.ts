import assert from "node:assert/strict";
import test from "node:test";
import { calculateShortageDistribution, shortageDistributionSignature } from "../src/lib/hr-shortage-distribution";

const rules = {
  nightStart: "22:00",
  nightEnd: "04:00",
  legalNightStart: "22:00",
  legalNightEnd: "06:00",
};

const records = [
  { id: "sector-a", kind: "departments", name: "Roštilj" },
  { id: "sector-b", kind: "departments", name: "Kuhinja" },
  { id: "e1", kind: "employees", firstName: "Ana", lastName: "Jedan", departmentId: "sector-a" },
  { id: "e2", kind: "employees", firstName: "Bojan", lastName: "Dva", departmentId: "sector-b" },
  { id: "e3", kind: "employees", firstName: "Ceca", lastName: "Tri", departmentId: "sector-a" },
  { id: "work", kind: "shiftTypes", category: "work", name: "Smena", start: "08:00", end: "16:00" },
  { id: "off", kind: "shiftTypes", category: "off", name: "Slobodan dan", start: "00:00", end: "00:00" },
];

test("allocates the monthly shortage by hours worked and rounds to cents without losing value", () => {
  const schedule = [
    { id: "s1", employeeId: "e1", date: "2026-10-01", shiftTypeId: "work", departmentId: "sector-a", plannedStart: "08:00", plannedEnd: "16:00" },
    { id: "s2", employeeId: "e2", date: "2026-10-01", shiftTypeId: "work", departmentId: "sector-a", plannedStart: "08:00", plannedEnd: "12:00" },
    { id: "s3", employeeId: "e2", date: "2026-10-02", shiftTypeId: "work", departmentId: "sector-b", plannedStart: "08:00", plannedEnd: "16:00" },
    { id: "s4", employeeId: "e3", date: "2026-10-01", shiftTypeId: "off", departmentId: "sector-a", plannedStart: "00:00", plannedEnd: "00:00" },
    { id: "s5", employeeId: "e1", date: "2026-09-30", shiftTypeId: "work", departmentId: "sector-a", plannedStart: "08:00", plannedEnd: "16:00" },
  ];

  const result = calculateShortageDistribution("2026-10", 100, ["sector-a"], ["e1", "e2"], records, schedule, rules);
  assert.deepEqual(result.map(item => [item.employeeId, item.hours, item.amount]), [
    ["e1", 8, 66.67],
    ["e2", 4, 33.33],
  ]);
  assert.equal(result.reduce((sum, item) => sum + item.amount, 0), 100);
});

test("uses the largest-remainder cent split deterministically", () => {
  const schedule = ["e1", "e2", "e3"].map((employeeId, index) => ({
    id: `s${index}`,
    employeeId,
    date: "2026-10-01",
    shiftTypeId: "work",
    departmentId: "sector-a",
    plannedStart: "08:00",
    plannedEnd: "09:00",
  }));
  const result = calculateShortageDistribution("2026-10", 0.1, ["sector-a"], ["e1", "e2", "e3"], records, schedule, rules);
  assert.deepEqual(result.map(item => item.amount), [0.04, 0.03, 0.03]);
  assert.equal(result.reduce((sum, item) => sum + item.amount, 0), 0.1);
});

test("rejects selected employees without recorded worked hours", () => {
  assert.throws(
    () => calculateShortageDistribution("2026-10", 50, ["sector-a"], ["e3"], records, [], rules),
    /nema evidentirane radne sate/,
  );
});

test("primary sector alone does not qualify an employee or include their hours", () => {
  assert.throws(
    () => calculateShortageDistribution("2026-10", 50, ["sector-b"], ["e2"], records, [
      { id: "s1", employeeId: "e2", date: "2026-10-01", shiftTypeId: "work", departmentId: "sector-a", plannedStart: "08:00", plannedEnd: "16:00" },
    ], rules),
    /nema evidentirane radne sate u izabranim sektorima/,
  );
});

test("counts one selected employee only once even if they worked in several selected sectors", () => {
  const schedule = [
    { id: "s1", employeeId: "e2", date: "2026-10-01", shiftTypeId: "work", departmentId: "sector-a", plannedStart: "08:00", plannedEnd: "12:00" },
    { id: "s2", employeeId: "e2", date: "2026-10-02", shiftTypeId: "work", departmentId: "sector-b", plannedStart: "08:00", plannedEnd: "12:00" },
  ];
  const result = calculateShortageDistribution("2026-10", 80, ["sector-a", "sector-b"], ["e2"], records, schedule, rules);
  assert.equal(result.length, 1);
  assert.equal(result[0].amount, 80);
  assert.equal(result[0].hours, 8);
});

test("uses a stable preview signature and changes it when the distribution changes", () => {
  const allocations = [
    { employeeId: "e1", employeeName: "Ana Jedan", hours: 8, amount: 66.67 },
    { employeeId: "e2", employeeName: "Bojan Dva", hours: 4, amount: 33.33 },
  ];
  const signature = shortageDistributionSignature("2026-10", 100, ["sector-a"], ["e1", "e2"], allocations);
  assert.equal(shortageDistributionSignature("2026-10", 100, ["sector-a"], ["e2", "e1"], [...allocations].reverse()), signature);
  assert.notEqual(
    shortageDistributionSignature("2026-10", 101, ["sector-a"], ["e1", "e2"], allocations),
    signature,
  );
});
