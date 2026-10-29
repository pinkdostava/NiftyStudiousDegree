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
const offShift = {
  id: "shift-off",
  category: "off",
  code: "O",
};

function payrollFor({
  workedDays,
  sickDays = 1,
  payMode = "fixed_monthly",
  paymentDates,
  paymentAmounts,
  adjustmentAmount,
  shiftTimes = {},
  overtimePremiumPercent = 0,
}: {
  workedDays: number;
  sickDays?: number;
  payMode?: "fixed_monthly" | "hourly";
  shiftTimes?: Record<number, { start: string; end: string }>;
  overtimePremiumPercent?: number;
  paymentDates?: {
    accountDate?: string | null;
    advanceDate?: string | null;
    actualCashPaidDate?: string | null;
  };
  paymentAmounts?: {
    accountAmount: number;
    advanceAmount: number;
    actualCashPaid: number | null;
  };
  adjustmentAmount?: number;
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
    monthlyHours: 240,
  };
  const all = [
    employee,
    { ...workShift, kind: "shiftTypes" },
    { ...sickShift, kind: "shiftTypes" },
    { ...offShift, kind: "shiftTypes" },
    ...(paymentDates || paymentAmounts ? [{
      kind: "payrollPayments",
      employeeId: employee.id,
      month,
      accountAmount: paymentAmounts?.accountAmount ?? 0,
      advanceAmount: paymentAmounts?.advanceAmount ?? 0,
      actualCashPaid: paymentAmounts?.actualCashPaid ?? null,
      ...paymentDates,
    }] : []),
    ...(adjustmentAmount == null ? [] : [{
      kind: "adjustments",
      employeeId: employee.id,
      month,
      adjustmentType: "other",
      amount: adjustmentAmount,
    }]),
  ];
  const schedule = [
    ...Array.from({ length: workedDays }, (_, index) => {
      const time = shiftTimes[index] ?? { start: "08:00", end: "16:30" };
      return {
        id: `work-${index + 1}`,
        employeeId: employee.id,
        date: `${month}-${String(index + 1).padStart(2, "0")}`,
        shiftTypeId: workShift.id,
        plannedStart: time.start,
        plannedEnd: time.end,
      };
    }),
    ...Array.from({ length: sickDays }, (_, index) => ({
      id: `sick-${index + 1}`,
      employeeId: employee.id,
      date: `${month}-${String(workedDays + index + 1).padStart(2, "0")}`,
      shiftTypeId: sickShift.id,
      plannedStart: "00:00",
      plannedEnd: "00:00",
    })),
    ...Array.from({ length: 4 }, (_, index) => ({
      id: `off-${index + 1}`,
      employeeId: employee.id,
      date: `${month}-${String(workedDays + sickDays + index + 1).padStart(2, "0")}`,
      shiftTypeId: offShift.id,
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
    overtimePremiumPercent,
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

test("mesečna plata: bolovanje popunjava 8 sati fonda i zamenjuje redovnu dnevnu vrednost sa 1.500 RSD", () => {
  const { row, pay } = payrollFor({ workedDays: 25 });

  assert.equal(row.sickDays, 1);
  assert.equal(pay.sickPaidDays, 1);
  assert.equal(pay.sickPaidAmount, 1_500);
  assert.equal(pay.sickDayDeduction, 2_166.67);
  assert.equal(pay.hoursAdjustment, 0);
  assert.equal(row.estimatedPay, 64_333.33);
});

test("26 smena od 8,5 sati i četiri plaćena slobodna dana daju 240 plaćenih sati i osnovnu platu", () => {
  const { row, pay } = payrollFor({ workedDays: 26, sickDays: 0 });

  assert.equal(row.actualHours, 221);
  assert.equal(row.paidHours, 240);
  assert.equal(pay.hourlyRate, 270.83);
  assert.equal(pay.hoursAdjustment, 0);
  assert.equal(row.estimatedPay, 65_000);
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

test("preračun zadržava evidentirane uplate, akontaciju, gotovinu i korekcije", () => {
  const { row, pay } = payrollFor({
    workedDays: 26,
    sickDays: 0,
    paymentAmounts: { accountAmount: 30_000, advanceAmount: 5_000, actualCashPaid: 20_000 },
    adjustmentAmount: 2_500,
  });

  assert.equal(row.estimatedPay, 67_500);
  assert.equal(pay.bankPayment, 30_000);
  assert.equal(pay.advancePayment, 5_000);
  assert.equal(pay.actualCashPaid, 20_000);
  assert.equal(pay.adjustments, 2_500);
  assert.equal(pay.cashPayment, 32_500);
  assert.equal(pay.cashCarryOut, 12_500);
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
    monthlyHours: 240,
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
  assert.equal(pay.cashPayment, 300);
  assert.equal(pay.cashCarryOut, 300);
});

test("mesečna plata: bolovanje ne pravi odbitak, ali se dodatni manjak sati i dalje odbija", () => {
  const { row, pay } = payrollFor({ workedDays: 24 });

  assert.equal(pay.sickPaidDays, 1);
  assert.equal(pay.sickPaidAmount, 1_500);
  assert.equal(pay.sickDayDeduction, 2_166.67);
  assert.equal(pay.hoursAdjustment, -2_166.67);
  assert.equal(row.estimatedPay, 62_166.66);
});

test("mesečna plata: sati iznad fonda i dalje se plaćaju uz naknadu za bolovanje", () => {
  const { row, pay } = payrollFor({ workedDays: 26 });

  assert.equal(pay.sickPaidDays, 1);
  assert.equal(pay.sickPaidAmount, 1_500);
  assert.equal(pay.sickDayDeduction, 2_166.67);
  assert.equal(pay.hoursAdjustment, 2_166.67);
  assert.equal(row.estimatedPay, 66_500);
});

test("satnica: bolovanje se ne plaća niti ulazi u plaćene sate", () => {
  const { row, pay } = payrollFor({ workedDays: 25, payMode: "hourly" });

  assert.equal(row.sickDays, 1);
  assert.equal(pay.sickPaidDays, 0);
  assert.equal(pay.sickPaidAmount, 0);
  assert.equal(pay.sickDayDeduction, 0);
  assert.equal(row.estimatedPay, 80_000);
});

test("dnevni prag računa 16:30–02:00 kao 1 prekovremeni i 4 noćna sata", () => {
  const { row, pay } = payrollFor({
    workedDays: 26,
    sickDays: 0,
    overtimePremiumPercent: 9.89,
    shiftTimes: { 25: { start: "16:30", end: "02:00" } },
  });

  assert.equal(row.overtimeHours, 1);
  assert.equal(row.nightHours, 4);
  assert.equal(row.shortfallHours, 0);
  assert.equal(row.days.find(day => day.scheduleEntryId === "work-26")?.overtimeHours, 1);
  assert.ok(Math.abs(Number(pay.overtimePay) - (65_000 / 240 * 0.0989)) < 0.01);
});

test("sati ispod 8,5 računaju manjak i umanjuju mesečnu platu po satnici", () => {
  const { row, pay } = payrollFor({
    workedDays: 26,
    sickDays: 0,
    shiftTimes: { 25: { start: "08:00", end: "16:00" } },
  });

  assert.equal(row.overtimeHours, 0);
  assert.equal(row.shortfallHours, 0.5);
  assert.ok(Math.abs(Number(pay.hoursAdjustment) + (65_000 / 240 * 0.5)) < 0.01);
});

test("prekovremeni i manjak sati se međusobno prebijaju pre isplate dodatka", () => {
  const { row, pay } = payrollFor({
    workedDays: 26,
    sickDays: 0,
    overtimePremiumPercent: 9.89,
    shiftTimes: {
      0: { start: "08:00", end: "18:00" },
      1: { start: "08:00", end: "15:00" },
    },
  });

  assert.equal(row.actualHours, 221);
  assert.equal(row.overtimeHours, 0);
  assert.equal(row.shortfallHours, 0);
  assert.equal(row.days.find(day => day.scheduleEntryId === "work-1")?.overtimeHours, 1.5);
  assert.equal(row.days.find(day => day.scheduleEntryId === "work-2")?.shortfallHours, 1.5);
  assert.equal(pay.hoursAdjustment, 0);
  assert.equal(pay.overtimePay, 0);
});

test("sektor sa dnevnicom se plaća odvojeno i ne ulazi u sate, noćni rad ili manjak", () => {
  const employee = {
    id: "employee-daily-wage",
    kind: "employees",
    firstName: "Test",
    lastName: "Dnevnica",
    departmentId: "department-regular",
    positionId: "",
    hiredAt: "2026-01-01",
    status: "active",
    payMode: "hourly",
    salary: 0,
    hourlyRate: 400,
    monthlyHours: 240,
  };
  const dailyShift = { id: "shift-daily", kind: "shiftTypes", category: "work", code: "L", name: "Ložači 22:00–02:00" };
  const regularShift = { ...workShift, kind: "shiftTypes" };
  const schedule = [
    { id: "regular-work", employeeId: employee.id, date: `${month}-01`, shiftTypeId: regularShift.id, departmentId: "department-regular", plannedStart: "08:00", plannedEnd: "16:30" },
    { id: "daily-work", employeeId: employee.id, date: `${month}-01`, shiftTypeId: dailyShift.id, departmentId: "department-lozaci", plannedStart: "22:00", plannedEnd: "02:00" },
  ];
  const report = analytics(month, [
    employee,
    regularShift,
    dailyShift,
    { id: "department-regular", kind: "departments", name: "Kuhinja" },
    { id: "department-lozaci", kind: "departments", name: "Ložači", dailyRate: 3_500 },
  ], schedule, {
    nightStart: "22:00",
    nightEnd: "04:00",
    legalNightStart: "22:00",
    legalNightEnd: "06:00",
    dailyOvertimeHours: 8.5,
    overtimeMode: "daily",
    overtimePremiumPercent: 9.89,
    nightPremiumPercent: 10,
    applyLegalPremiumFloor: false,
    legalNightPremiumFloorPercent: 0,
    monthlyOffDayQuota: 4,
    extraOffDayPolicy: "review",
    mealRate: 0,
    currency: "RSD",
  }, "owner", undefined, employee.id);
  const row = report.rows[0];

  assert.equal(row?.plannedHours, 8.5);
  assert.equal(row?.actualHours, 8.5);
  assert.equal(row?.nightHours, 0);
  assert.equal(row?.overtimeHours, 0);
  assert.equal(row?.shortfallHours, 0);
  assert.equal(row?.workDays, 1);
  assert.equal(row?.payBreakdown?.dailySectorWageTotal, 3_500);
  assert.equal(row?.paidHours, 8);
  assert.equal(row?.estimatedPay, 6_700);
  const dailyDay = row?.days.find(day => day.scheduleEntryId === "daily-work");
  assert.equal(dailyDay?.actualHours, 0);
  assert.equal(dailyDay?.nightHours, 0);
  assert.equal(dailyDay?.overtimeHours, 0);
  assert.equal(dailyDay?.shortfallHours, 0);
});

test("smena nazvana Ložači koristi dnevnicu sektora i bez sektora na starom unosu", () => {
  const employee = {
    id: "employee-daily-shift",
    kind: "employees",
    firstName: "Test",
    lastName: "Ložači",
    departmentId: "department-regular",
    positionId: "",
    hiredAt: "2026-01-01",
    status: "active",
    payMode: "hourly",
    salary: 0,
    hourlyRate: 400,
    monthlyHours: 240,
  };
  const dailyShift = {
    id: "shift-lozaci",
    kind: "shiftTypes",
    category: "work",
    code: "L",
    name: "Ložači 22:00–02:00",
  };
  const report = analytics(month, [
    employee,
    dailyShift,
    { ...workShift, kind: "shiftTypes" },
    { id: "department-regular", kind: "departments", name: "Kuhinja" },
    { id: "department-lozaci", kind: "departments", name: "Ložači", dailyRate: 3_500 },
  ], [{
    id: "lozaci-shift",
    employeeId: employee.id,
    date: `${month}-01`,
    shiftTypeId: dailyShift.id,
    plannedStart: "22:00",
    plannedEnd: "02:00",
  }], {
    nightStart: "22:00",
    nightEnd: "04:00",
    legalNightStart: "22:00",
    legalNightEnd: "06:00",
    dailyOvertimeHours: 8.5,
    overtimeMode: "daily",
    overtimePremiumPercent: 9.89,
    nightPremiumPercent: 10,
    applyLegalPremiumFloor: false,
    legalNightPremiumFloorPercent: 0,
    monthlyOffDayQuota: 4,
    extraOffDayPolicy: "review",
    mealRate: 0,
    currency: "RSD",
  }, "owner", undefined, employee.id);
  const row = report.rows[0];

  assert.equal(row?.actualHours, 0);
  assert.equal(row?.paidHours, 0);
  assert.equal(row?.nightHours, 0);
  assert.equal(row?.overtimeHours, 0);
  assert.equal(row?.shortfallHours, 0);
  assert.equal(row?.payBreakdown?.dailySectorWageTotal, 3_500);
  assert.equal(row?.estimatedPay, 3_500);
  assert.equal(row?.payBreakdown?.dailySectorWages?.[0]?.departmentId, "department-lozaci");
});

test("tip smene vezan za Ložače plaća dnevnicu i kada raspored ostane u drugom sektoru", () => {
  const employee = {
    id: "employee-linked-daily-shift",
    kind: "employees",
    firstName: "Test",
    lastName: "Veza smene",
    departmentId: "department-regular",
    positionId: "",
    hiredAt: "2026-01-01",
    status: "active",
    payMode: "hourly",
    salary: 0,
    hourlyRate: 400,
    monthlyHours: 240,
  };
  const linkedShift = {
    id: "shift-linked-lozaci",
    kind: "shiftTypes",
    category: "work",
    code: "R",
    name: "Rana smena",
    dailyRateDepartmentId: "department-lozaci",
  };
  const scheduleEntry = {
    id: "linked-daily-work",
    employeeId: employee.id,
    date: `${month}-01`,
    shiftTypeId: linkedShift.id,
    departmentId: "department-regular",
    plannedStart: "03:00",
    plannedEnd: "07:00",
  };
  const all = [
    employee,
    linkedShift,
    { ...workShift, kind: "shiftTypes" },
    { id: "department-regular", kind: "departments", name: "Kuhinja" },
    { id: "department-lozaci", kind: "departments", name: "Ložači", dailyRate: 3_500 },
  ];
  const rules = {
    nightStart: "22:00",
    nightEnd: "04:00",
    legalNightStart: "22:00",
    legalNightEnd: "06:00",
    dailyOvertimeHours: 8.5,
    overtimeMode: "daily",
    overtimePremiumPercent: 9.89,
    nightPremiumPercent: 10,
    applyLegalPremiumFloor: false,
    legalNightPremiumFloorPercent: 0,
    monthlyOffDayQuota: 4,
    extraOffDayPolicy: "review",
    mealRate: 0,
    currency: "RSD",
  };
  const report = analytics(month, all, [scheduleEntry], rules, "owner", undefined, employee.id);
  const row = report.rows[0];

  assert.equal(row?.actualHours, 0);
  assert.equal(row?.paidHours, 0);
  assert.equal(row?.nightHours, 0);
  assert.equal(row?.overtimeHours, 0);
  assert.equal(row?.shortfallHours, 0);
  assert.equal(row?.payBreakdown?.dailySectorWageTotal, 3_500);
  assert.equal(row?.estimatedPay, 3_500);
  assert.equal(row?.days[0]?.departmentId, "department-regular");

  const filteredReport = analytics(month, all, [scheduleEntry], rules, "owner", "department-lozaci", employee.id);
  assert.equal(filteredReport.rows[0]?.dailySectorWageTotal, 3_500);
});

test("dnevni prag sabira smene iz više sektora pre raspodele prekovremenih sati", () => {
  const employee = {
    id: "employee-multi",
    kind: "employees",
    firstName: "Test",
    lastName: "Sektori",
    departmentId: "department-1",
    positionId: "",
    hiredAt: "2026-01-01",
    status: "active",
    payMode: "fixed_monthly",
    salary: 65_000,
    hourlyRate: 0,
    monthlyHours: 240,
  };
  const schedule = [
    { id: "multi-1", employeeId: employee.id, date: `${month}-01`, shiftTypeId: workShift.id, departmentId: "department-1", plannedStart: "06:00", plannedEnd: "12:00" },
    { id: "multi-2", employeeId: employee.id, date: `${month}-01`, shiftTypeId: workShift.id, departmentId: "department-2", plannedStart: "12:00", plannedEnd: "16:00" },
  ];
  const report = analytics(month, [
    employee,
    { ...workShift, kind: "shiftTypes" },
    { id: "department-1", kind: "departments", name: "Kuhinja" },
    { id: "department-2", kind: "departments", name: "Roštilj" },
  ], schedule, {
    nightStart: "22:00",
    nightEnd: "04:00",
    legalNightStart: "22:00",
    legalNightEnd: "06:00",
    dailyOvertimeHours: 8.5,
    overtimeMode: "daily",
    overtimePremiumPercent: 9.89,
    nightPremiumPercent: 0,
    applyLegalPremiumFloor: false,
    legalNightPremiumFloorPercent: 0,
    monthlyOffDayQuota: 4,
    extraOffDayPolicy: "review",
    mealRate: 0,
    currency: "RSD",
  }, "owner", undefined, employee.id);
  const row = report.rows[0];

  assert.equal(row?.actualHours, 10);
  assert.equal(row?.overtimeHours, 1.5);
  assert.equal(row?.shortfallHours, 0);
  assert.equal(row?.days.find(day => day.scheduleEntryId === "multi-1")?.overtimeHours, 0.9);
  assert.equal(row?.days.find(day => day.scheduleEntryId === "multi-2")?.overtimeHours, 0.6);
});

test("izolovani septembarski test za Nenada proverava 895 minuta manjka, 45 noćnih sati, loženje i četiri slobodna dana", () => {
  const testMonth = "2026-09";
  const employee = {
    id: "employee-nenad-isolated-test",
    kind: "employees",
    firstName: "Nenad",
    lastName: "TEST",
    departmentId: "department-kitchen",
    positionId: "",
    hiredAt: "2026-01-01",
    status: "active",
    payMode: "fixed_monthly",
    salary: 96_000,
    hourlyRate: 0,
    monthlyHours: 240,
  };
  const testWorkShift = { id: "shift-nenad-test-work", kind: "shiftTypes", category: "work", code: "R" };
  const testOffShift = { id: "shift-nenad-test-off", kind: "shiftTypes", category: "off", code: "O" };
  const testLozaciShift = {
    id: "shift-nenad-test-lozaci",
    kind: "shiftTypes",
    category: "work",
    code: "L",
    name: "Ložači 03:00–07:00",
    dailyRateDepartmentId: "department-lozaci",
  };
  const offDates = ["2026-09-05", "2026-09-12", "2026-09-19", "2026-09-26"];
  const nightDates = ["2026-09-01", "2026-09-03", "2026-09-06", "2026-09-08", "2026-09-10", "2026-09-14", "2026-09-16", "2026-09-20"];
  const workDates = Array.from({ length: 30 }, (_, index) => `2026-09-${String(index + 1).padStart(2, "0")}`)
    .filter(date => !offDates.includes(date));
  const dayDates = workDates.filter(date => !nightDates.includes(date));
  const schedule = workDates.map((date, index) => {
    const nightIndex = nightDates.indexOf(date);
    if (nightIndex >= 0) {
      return {
        id: `nenad-test-work-${date}`,
        employeeId: employee.id,
        date,
        shiftTypeId: testWorkShift.id,
        departmentId: "department-kitchen",
        plannedStart: "22:00",
        plannedEnd: nightIndex === nightDates.length - 1 ? "01:00" : "06:00",
      };
    }
    const dayIndex = dayDates.indexOf(date);
    return {
      id: `nenad-test-work-${date}`,
      employeeId: employee.id,
      date,
      shiftTypeId: testWorkShift.id,
      departmentId: "department-kitchen",
      plannedStart: "08:00",
      plannedEnd: dayIndex >= 16 ? "16:11" : "16:10",
    };
  });
  schedule.push(...offDates.map(date => ({
    id: `nenad-test-off-${date}`,
    employeeId: employee.id,
    date,
    shiftTypeId: testOffShift.id,
    departmentId: "department-kitchen",
    plannedStart: "00:00",
    plannedEnd: "00:00",
  })));
  schedule.push({
    id: "nenad-test-lozaci-2026-09-22",
    employeeId: employee.id,
    date: "2026-09-22",
    shiftTypeId: testLozaciShift.id,
    departmentId: "department-kitchen",
    plannedStart: "03:00",
    plannedEnd: "07:00",
  });

  const rules = {
    nightStart: "22:00",
    nightEnd: "04:00",
    legalNightStart: "22:00",
    legalNightEnd: "06:00",
    dailyOvertimeHours: 8.5,
    overtimeMode: "daily",
    overtimePremiumPercent: 9.89,
    nightPremiumPercent: 10,
    applyLegalPremiumFloor: false,
    legalNightPremiumFloorPercent: 0,
    monthlyOffDayQuota: 4,
    extraOffDayPolicy: "review",
    mealRate: 0,
    currency: "RSD",
  };
  const all = [
    employee,
    testWorkShift,
    testOffShift,
    testLozaciShift,
    { id: "department-kitchen", kind: "departments", name: "Kuhinja" },
    { id: "department-lozaci", kind: "departments", name: "Ložači", dailyRate: 5_000 },
  ];
  const row = analytics(testMonth, all, schedule, rules, "owner", undefined, employee.id).rows[0];

  assert.equal(row?.workDays, 26);
  assert.equal(row?.offDays, 4);
  assert.equal(row?.actualHours, 206.08);
  assert.equal(row?.nightHours, 45);
  assert.equal(row?.overtimeHours, 0);
  assert.equal(row?.shortfallHours, 14.92);
  assert.equal(row?.paidHours, 225.08);
  assert.equal(row?.dailySectorWageTotal, 5_000);
  assert.equal(row?.estimatedPay, 96_832);
  assert.equal(row?.days.find(day => day.scheduleEntryId === "nenad-test-lozaci-2026-09-22")?.actualHours, 0);
  assert.equal(row?.days.find(day => day.scheduleEntryId === "nenad-test-lozaci-2026-09-22")?.nightHours, 0);
});

test("smena Ložača ili čišćenja bez druge smene čuva mesečni fond bez sati, noćnog rada ili manjka", () => {
  const testMonth = "2026-09";
  const offDates = ["2026-09-05", "2026-09-12", "2026-09-19", "2026-09-26"];
  const specialDate = "2026-09-22";
  const regularDates = Array.from({ length: 30 }, (_, index) => `2026-09-${String(index + 1).padStart(2, "0")}`)
    .filter(date => !offDates.includes(date) && date !== specialDate);
  const rules = {
    nightStart: "22:00",
    nightEnd: "04:00",
    legalNightStart: "22:00",
    legalNightEnd: "06:00",
    dailyOvertimeHours: 8.5,
    overtimeMode: "daily",
    overtimePremiumPercent: 9.89,
    nightPremiumPercent: 10,
    applyLegalPremiumFloor: false,
    legalNightPremiumFloorPercent: 0,
    monthlyOffDayQuota: 4,
    extraOffDayPolicy: "review",
    mealRate: 0,
    currency: "RSD",
  };
  const dailyWageSectors = [
    { id: "department-lozaci", name: "Ložači", shiftName: "Ložači 03:00–07:00", start: "03:00", end: "07:00", dailyRate: 5_000 },
    { id: "department-cleaning", name: "Čišćenje lokala", shiftName: "Čišćenje lokala 05:00–09:00", start: "05:00", end: "09:00", dailyRate: 3_000 },
  ];

  for (const sector of dailyWageSectors) {
    const employee = {
      id: `employee-${sector.id}-monthly-test`,
      kind: "employees",
      firstName: "Test",
      lastName: "Mesečna plata",
      departmentId: "department-kitchen",
      positionId: "",
      hiredAt: "2026-01-01",
      status: "active",
      payMode: "fixed_monthly",
      salary: 96_000,
      hourlyRate: 0,
      monthlyHours: 240,
    };
    const regularShift = { id: `shift-${sector.id}-regular`, kind: "shiftTypes", category: "work", code: "R" };
    const offShiftType = { id: `shift-${sector.id}-off`, kind: "shiftTypes", category: "off", code: "O" };
    const dailyWageShift = {
      id: `shift-${sector.id}-daily`,
      kind: "shiftTypes",
      category: "work",
      code: "D",
      name: sector.shiftName,
      dailyRateDepartmentId: sector.id,
    };
    const schedule = [
      ...regularDates.map(date => ({
        id: `regular-${sector.id}-${date}`,
        employeeId: employee.id,
        date,
        shiftTypeId: regularShift.id,
        departmentId: "department-kitchen",
        plannedStart: "08:00",
        plannedEnd: "16:30",
      })),
      ...offDates.map(date => ({
        id: `off-${sector.id}-${date}`,
        employeeId: employee.id,
        date,
        shiftTypeId: offShiftType.id,
        departmentId: "department-kitchen",
        plannedStart: "00:00",
        plannedEnd: "00:00",
      })),
      {
        id: `daily-${sector.id}-${specialDate}`,
        employeeId: employee.id,
        date: specialDate,
        shiftTypeId: dailyWageShift.id,
        departmentId: "department-kitchen",
        plannedStart: sector.start,
        plannedEnd: sector.end,
      },
    ];
    const all = [
      employee,
      regularShift,
      offShiftType,
      dailyWageShift,
      { id: "department-kitchen", kind: "departments", name: "Kuhinja" },
      { id: sector.id, kind: "departments", name: sector.name, dailyRate: sector.dailyRate },
    ];
    const row = analytics(testMonth, all, schedule, rules, "owner", undefined, employee.id).rows[0];

    assert.equal(row?.workDays, 26);
    assert.equal(row?.offDays, 4);
    assert.equal(row?.actualHours, 212.5);
    assert.equal(row?.paidHours, 240);
    assert.equal(row?.nightHours, 0);
    assert.equal(row?.overtimeHours, 0);
    assert.equal(row?.shortfallHours, 0);
    assert.equal(row?.dailySectorWageTotal, sector.dailyRate);
    assert.equal(row?.estimatedPay, 96_000 + sector.dailyRate);
    const dailyWageDay = row?.days.find(day => day.scheduleEntryId === `daily-${sector.id}-${specialDate}`);
    assert.equal(dailyWageDay?.paidHours, 8);
    assert.equal(dailyWageDay?.actualHours, 0);
    assert.equal(dailyWageDay?.nightHours, 0);
    assert.equal(dailyWageDay?.overtimeHours, 0);
    assert.equal(dailyWageDay?.shortfallHours, 0);

    const hourlyEmployee = {
      ...employee,
      id: `employee-${sector.id}-hourly-test`,
      firstName: "Test",
      lastName: "Satnica",
      payMode: "hourly",
      salary: 0,
      hourlyRate: 400,
    };
    const hourlySchedule = schedule.map(entry => ({ ...entry, employeeId: hourlyEmployee.id }));
    const hourlyRow = analytics(testMonth, [hourlyEmployee, ...all.slice(1)], hourlySchedule, rules, "owner", undefined, hourlyEmployee.id).rows[0];
    assert.equal(hourlyRow?.paidHours, 200);
    assert.equal(hourlyRow?.dailySectorWageTotal, sector.dailyRate);
    assert.equal(hourlyRow?.estimatedPay, 80_000 + sector.dailyRate);
  }
});
