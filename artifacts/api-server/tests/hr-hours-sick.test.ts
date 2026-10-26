import assert from "node:assert/strict";
import test from "node:test";

// The payroll module imports the shared database package, but these tests use
// fixtures only and never open a database connection.
process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";

const { analytics } = await import("../src/lib/hr-hours.ts");

const month = "2026-10";
const workShift = {
  id: "shift-work",
  category: "work",
  code: "R",
};
const sickShift = {
  id: "shift-sick",
  category: "sick",
  code: "B",
};

function payrollFor({
  workedDays,
  sickDays = 1,
  payMode = "fixed_monthly",
  paymentDates,
}: {
  workedDays: number;
  sickDays?: number;
  payMode?: "fixed_monthly" | "hourly";
  paymentDates?: {
    accountDate?: string | null;
    advanceDate?: string | null;
    actualCashPaidDate?: string | null;
  };
}) {
  const employee = {
    id: "employee-1",
    kind: "employees",
    firstName: "Test",
    lastName: "Zaposleni",
    departmentId: "department-1",
    positionId: "",
    hiredAt: "2026-01-01",
    status: "active",
    payMode,
    salary: payMode === "fixed_monthly" ? 65_000 : 0,
    hourlyRate: payMode === "hourly" ? 400 : 0,
    monthlyHours: 221,
  };
  const all = [
    employee,
    { ...workShift, kind: "shiftTypes" },
    { ...sickShift, kind: "shiftTypes" },
    ...(paymentDates ? [{
      kind: "payrollPayments",
      employeeId: employee.id,
      month,
      accountAmount: 0,
      advanceAmount: 0,
      actualCashPaid: null,
      ...paymentDates,
    }] : []),
  ];
  const schedule = [
    ...Array.from({ length: workedDays }, (_, index) => ({
      id: `work-${index + 1}`,
      employeeId: employee.id,
      date: `${month}-${String(index + 1).padStart(2, "0")}`,
      shiftTypeId: workShift.id,
      plannedStart: "08:00",
      plannedEnd: "16:30",
    })),
    ...Array.from({ length: sickDays }, (_, index) => ({
      id: `sick-${index + 1}`,
      employeeId: employee.id,
      date: `${month}-${String(workedDays + index + 1).padStart(2, "0")}`,
      shiftTypeId: sickShift.id,
      plannedStart: "00:00",
      plannedEnd: "00:00",
    })),
  ];
  const rules = {
    nightStart: "22:00",
    nightEnd: "04:00",
    legalNightStart: "22:00",
    legalNightEnd: "06:00",
    dailyOvertimeHours: 8.5,
    overtimeMode: "daily",
    overtimePremiumPercent: 0,
    nightPremiumPercent: 0,
    applyLegalPremiumFloor: false,
    legalNightPremiumFloorPercent: 0,
    monthlyOffDayQuota: 4,
    extraOffDayPolicy: "review",
    mealRate: 0,
    currency: "RSD",
  };
  const report = analytics(month, all, schedule, rules, "owner", undefined, employee.id);
  const row = report.rows[0];

  assert.ok(row, "expected payroll row for the fixture employee");
  assert.ok(row.payBreakdown, "expected owner payroll breakdown");
  return { row, pay: row.payBreakdown };
}

test("mesečna plata: bolovanje popunjava 8,5 sati fonda i zamenjuje redovnu dnevnicu sa 1.500 RSD", () => {
  const { row, pay } = payrollFor({ workedDays: 25 });

  assert.equal(row.sickDays, 1);
  assert.equal(pay.sickPaidDays, 1);
  assert.equal(pay.sickPaidAmount, 1_500);
  assert.equal(pay.sickDayDeduction, 2_500);
  assert.equal(pay.hoursAdjustment, 0);
  assert.equal(row.estimatedPay, 64_000);
});

test("datumi isplata se pojavljuju u obračunskom snimku", () => {
  const { pay } = payrollFor({
    workedDays: 0,
    sickDays: 0,
    paymentDates: {
      accountDate: "2026-10-05",
      advanceDate: "2026-10-15",
      actualCashPaidDate: "2026-10-31",
    },
  });

  assert.equal(pay.accountDate, "2026-10-05");
  assert.equal(pay.advanceDate, "2026-10-15");
  assert.equal(pay.actualCashPaidDate, "2026-10-31");
});

test("naknadno uneta cena taksija ulazi u gotovinu i prenos i kada je isplata već evidentirana", () => {
  const employee = {
    id: "employee-transport",
    kind: "employees",
    firstName: "Test",
    lastName: "Prevoz",
    departmentId: "department-1",
    positionId: "",
    hiredAt: "2026-01-01",
    status: "active",
    payMode: "hourly",
    salary: 0,
    hourlyRate: 400,
    monthlyHours: 221,
  };
  const nightShift = { id: "shift-night", kind: "shiftTypes", category: "work", code: "N" };
  const schedule = [{
    id: "night-work",
    employeeId: employee.id,
    date: `${month}-01`,
    shiftTypeId: nightShift.id,
    plannedStart: "22:00",
    plannedEnd: "06:00",
  }];
  const all = [
    employee,
    nightShift,
    {
      kind: "transportChanges",
      employeeId: employee.id,
      effectiveMonth: month,
      amount: 500,
    },
    {
      kind: "payrollPayments",
      employeeId: employee.id,
      month,
      accountAmount: 3_200,
      advanceAmount: 0,
      actualCashPaid: 0,
      cashBaseDue: 0,
    },
  ];
  const report = analytics(month, all, schedule, {
    nightStart: "22:00",
    nightEnd: "04:00",
    legalNightStart: "22:00",
    legalNightEnd: "06:00",
    dailyOvertimeHours: 8.5,
    overtimeMode: "daily",
    overtimePremiumPercent: 0,
    nightPremiumPercent: 0,
    applyLegalPremiumFloor: false,
    legalNightPremiumFloorPercent: 0,
    monthlyOffDayQuota: 4,
    extraOffDayPolicy: "review",
    mealRate: 0,
    currency: "RSD",
  }, "owner", undefined, employee.id);
  const pay = report.rows[0]?.payBreakdown;

  assert.ok(pay);
  assert.equal(pay.transportAllowance, 500);
  assert.equal(pay.cashPayment, 500);
  assert.equal(pay.cashCarryOut, 500);
});

test("mesečna plata: bolovanje ne pravi odbitak, ali se dodatni manjak sati i dalje odbija", () => {
  const { row, pay } = payrollFor({ workedDays: 24 });

  assert.equal(pay.sickPaidDays, 1);
  assert.equal(pay.sickPaidAmount, 1_500);
  assert.equal(pay.sickDayDeduction, 2_500);
  assert.equal(pay.hoursAdjustment, -2_500);
  assert.equal(row.estimatedPay, 61_500);
});

test("mesečna plata: sati iznad fonda i dalje se plaćaju uz naknadu za bolovanje", () => {
  const { row, pay } = payrollFor({ workedDays: 26 });

  assert.equal(pay.sickPaidDays, 1);
  assert.equal(pay.sickPaidAmount, 1_500);
  assert.equal(pay.sickDayDeduction, 2_500);
  assert.equal(pay.hoursAdjustment, 2_500);
  assert.equal(row.estimatedPay, 66_500);
});

test("satnica: bolovanje se ne plaća niti ulazi u plaćene sate", () => {
  const { row, pay } = payrollFor({ workedDays: 25, payMode: "hourly" });

  assert.equal(row.sickDays, 1);
  assert.equal(pay.sickPaidDays, 0);
  assert.equal(pay.sickPaidAmount, 0);
  assert.equal(pay.sickDayDeduction, 0);
  assert.equal(row.estimatedPay, 85_000);
});
