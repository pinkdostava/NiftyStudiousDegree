import assert from "node:assert/strict";
import test from "node:test";

// The payroll module imports the shared database package, but these tests use
// fixtures only and never open a database connection.
process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";

const { analytics, analyticsDateRange } = await import("../src/lib/hr-hours.ts");
const { matchingShiftType } = await import("../src/lib/hr-shift-matching.ts");
const { recordSchemas } = await import("../src/lib/hr-validation.ts");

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
const vacationShift = {
  id: "shift-vacation",
  category: "vacation",
  code: "GO",
};
const offShift = {
  id: "shift-off",
  category: "off",
  code: "O",
};

test("uvoz bira najbližu smenu, ali zadržava izvorno vreme", () => {
  const importedTime = { start: "13:30", end: "22:00" };
  const selected = matchingShiftType("work", importedTime, "13:30–22:00", [
    { id: "shift-2-1", category: "work", code: "2.1", name: "Druga smena 2.1", start: "13:00", end: "22:00" },
    { id: "shift-2-0", category: "work", code: "2.0", name: "Druga smena 2.0", start: "14:00", end: "22:30" },
    { id: "shift-night", category: "work", code: "3.0", name: "Treća smena", start: "16:30", end: "01:00" },
  ]);

  assert.equal(selected?.id, "shift-2-1");
  assert.deepEqual(importedTime, { start: "13:30", end: "22:00" });
});

test("uvoz daje prednost tačnom vremenu i pravilno poredi smene preko ponoći", () => {
  const exact = matchingShiftType("work", { start: "13:30", end: "22:00" }, "2.0", [
    { id: "near", category: "work", code: "2.1", name: "Druga smena", start: "13:00", end: "22:00" },
    { id: "exact", category: "work", code: "2.0", name: "Druga smena", start: "13:30", end: "22:00" },
  ]);
  const overnight = matchingShiftType("work", { start: "22:00", end: "02:00" }, "", [
    { id: "far", category: "work", code: "3.0", name: "Treća", start: "20:00", end: "03:00" },
    { id: "close", category: "work", code: "3.1", name: "Treća", start: "22:30", end: "02:30" },
  ]);

  assert.equal(exact?.id, "exact");
  assert.equal(overnight?.id, "close");
});

function payrollFor({
  workedDays,
  sickDays = 1,
  vacationDays = 0,
  payMode = "fixed_monthly",
  paymentDates,
  paymentAmounts,
  adjustmentAmount,
  shiftTimes = {},
  overtimePremiumPercent = 0,
  nightPremiumPercent = 0,
}: {
  workedDays: number;
  sickDays?: number;
  vacationDays?: number;
  payMode?: "fixed_monthly" | "hourly";
  shiftTimes?: Record<number, { start: string; end: string }>;
  overtimePremiumPercent?: number;
  nightPremiumPercent?: number;
  paymentDates?: {
    accountDate?: string | null;
    advanceDate?: string | null;
    taxiAdvanceDate?: string | null;
    actualCashPaidDate?: string | null;
  };
  paymentAmounts?: {
    accountAmount: number;
    advanceAmount: number;
    taxiAdvanceAmount?: number;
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
    { ...vacationShift, kind: "shiftTypes" },
    { ...offShift, kind: "shiftTypes" },
    ...(paymentDates || paymentAmounts ? [{
      kind: "payrollPayments",
      employeeId: employee.id,
      month,
      accountAmount: paymentAmounts?.accountAmount ?? 0,
      advanceAmount: paymentAmounts?.advanceAmount ?? 0,
      taxiAdvanceAmount: paymentAmounts?.taxiAdvanceAmount ?? 0,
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
    ...Array.from({ length: vacationDays }, (_, index) => ({
      id: `vacation-${index + 1}`,
      employeeId: employee.id,
      date: `${month}-${String(workedDays + sickDays + index + 1).padStart(2, "0")}`,
      shiftTypeId: vacationShift.id,
      plannedStart: "00:00",
      plannedEnd: "00:00",
    })),
    ...Array.from({ length: 4 }, (_, index) => ({
      id: `off-${index + 1}`,
      employeeId: employee.id,
      date: `${month}-${String(workedDays + sickDays + vacationDays + index + 1).padStart(2, "0")}`,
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
    nightPremiumPercent,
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
  return { row, pay: row.payBreakdown, all, schedule, rules };
}

test("bolovanje i godišnji srazmerno smanjuju kvotu mesečnom zaposlenom, ali ne satničaru", () => {
  const monthly = payrollFor({ workedDays: 20, sickDays: 1, vacationDays: 1 });
  assert.equal(monthly.row.offDayQuota, 3);
  assert.equal(monthly.row.sickDays, 1);
  assert.equal(monthly.row.vacationDays, 1);

  const hourly = payrollFor({ workedDays: 20, sickDays: 1, vacationDays: 1, payMode: "hourly" });
  assert.equal(hourly.row.offDayQuota, 4);
});

test("Recka se čuva kao odbitak i umanjuje mesečnu procenu zarade", () => {
  const { row: baseline, all, schedule, rules } = payrollFor({ workedDays: 26, sickDays: 0 });
  const recka = recordSchemas.adjustments.parse({
    employeeId: "employee-1",
    month,
    label: "Recka za mesec",
    amount: 1_250,
    adjustmentType: "recka",
  });
  assert.equal(recka.amount, -1_250);

  const report = analytics(month, [...all, { ...recka, id: "recka-1", kind: "adjustments" }], schedule, rules, "owner", undefined, "employee-1");
  const row = report.rows[0];
  assert.ok(row);
  assert.equal(row.estimatedPay, baseline.estimatedPay - 1_250);
  assert.equal(row.payBreakdown?.adjustments, -1_250);
  assert.equal(row.payBreakdown?.reckaDeduction, 1_250);

  const rangeReport = analyticsDateRange(
    "2026-10-01",
    "2026-10-31",
    [...all, { ...recka, id: "recka-1", kind: "adjustments" }],
    schedule,
    rules,
    "owner",
    undefined,
    "employee-1",
  );
  assert.equal(rangeReport.rows[0]?.estimatedPay, baseline.estimatedPay - 1_250);
  assert.equal(rangeReport.rows[0]?.payBreakdown?.reckaDeduction, 1_250);
});

test("izveštaj po intervalu uključuje samo izabrane datume i srazmernu mesečnu osnovicu", () => {
  const { all, schedule, rules } = payrollFor({ workedDays: 26, sickDays: 1 });
  const report = analyticsDateRange("2026-10-01", "2026-10-02", all, schedule, rules, "owner", undefined, "employee-1");
  const row = report.rows[0];

  assert.ok(row);
  assert.equal(row.days.length, 2);
  assert.equal(row.workDays, 2);
  assert.equal(row.plannedHours, 17);
  assert.equal(row.actualHours, 17);
  assert.equal(row.paidHours, 16);
  assert.equal(row.sickDays, 0);
  assert.equal(row.estimatedPay, 4_193.55);
  assert.equal(row.shortfallHours, 0);
  assert.equal(row.fundShortfallHours, 0);
});

test("izbor celog meseca daje isti obračun kao mesečni izveštaj", () => {
  const { all, schedule, rules, row: monthlyRow } = payrollFor({ workedDays: 26, sickDays: 1 });
  const periodReport = analyticsDateRange("2026-10-01", "2026-10-31", all, schedule, rules, "owner", undefined, "employee-1");

  assert.equal(periodReport.rows[0]?.estimatedPay, monthlyRow.estimatedPay);
  assert.equal(periodReport.rows[0]?.actualHours, monthlyRow.actualHours);
  assert.equal(periodReport.rows[0]?.paidHours, monthlyRow.paidHours);
});

test("period koji prelazi u novi mesec obuhvata samo dane između datuma", () => {
  const { all, schedule, rules } = payrollFor({ workedDays: 26, sickDays: 1 });
  schedule.push({
    id: "work-november-1",
    employeeId: "employee-1",
    date: "2026-11-01",
    shiftTypeId: workShift.id,
    plannedStart: "08:00",
    plannedEnd: "16:30",
  });
  const report = analyticsDateRange("2026-10-31", "2026-11-01", all, schedule, rules, "owner", undefined, "employee-1");
  const row = report.rows[0];

  assert.ok(row);
  assert.deepEqual(row.days.map((day: { date: string }) => day.date), ["2026-10-31", "2026-11-01"]);
  assert.equal(row.offDays, 1);
  assert.equal(row.workDays, 1);
  assert.equal(row.plannedHours, 8.5);
});

test("satničaru se u periodu plaćaju samo sati iz izabranih smena", () => {
  const { all, schedule, rules } = payrollFor({ workedDays: 26, sickDays: 0, payMode: "hourly" });
  const report = analyticsDateRange("2026-10-01", "2026-10-01", all, schedule, rules, "owner", undefined, "employee-1");
  const row = report.rows[0];

  assert.ok(row);
  assert.equal(row.days.length, 1);
  assert.equal(row.paidHours, 8);
  assert.equal(row.estimatedPay, 3_200);
});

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

test("zaposlenje od 5. novembra srazmerno smanjuje kvotu, fond sati i osnovicu", () => {
  const employee = {
    id: "employee-midmonth",
    kind: "employees",
    firstName: "Test",
    lastName: "Početak usred meseca",
    departmentId: "department-1",
    hiredAt: "2026-11-05",
    leftAt: "",
    status: "active",
    payMode: "fixed_monthly",
    salary: 65_000,
    monthlyHours: 240,
  };
  const work = { ...workShift, kind: "shiftTypes" };
  const off = { ...offShift, kind: "shiftTypes" };
  const schedule = [
    ...Array.from({ length: 23 }, (_, index) => ({
      id: `midmonth-work-${index + 1}`,
      employeeId: employee.id,
      date: `2026-11-${String(index + 5).padStart(2, "0")}`,
      shiftTypeId: work.id,
      plannedStart: "08:00",
      plannedEnd: "16:30",
    })),
    ...[28, 29, 30].map(day => ({
      id: `midmonth-off-${day}`,
      employeeId: employee.id,
      date: `2026-11-${day}`,
      shiftTypeId: off.id,
      plannedStart: "00:00",
      plannedEnd: "00:00",
    })),
  ];
  const all = [employee, work, off];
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

  const report = analytics("2026-11", all, schedule, rules, "owner", undefined, employee.id);
  const row = report.rows[0];

  assert.ok(row);
  assert.equal(row.employmentDaysInMonth, 26);
  assert.equal(row.monthlyFundHours, 208);
  assert.equal(row.offDayQuota, 3);
  assert.equal(row.offDays, 3);
  assert.equal(row.offDayExcess, 0);
  assert.equal(row.paidHours, 208);
  assert.equal(row.payBreakdown?.basePay, 56_333.33);
  assert.equal(row.payBreakdown?.hoursAdjustment, 0);
  assert.equal(row.estimatedPay, 56_333.33);

  const partial = analyticsDateRange("2026-11-05", "2026-11-10", all, schedule, rules, "owner", undefined, employee.id).rows[0];
  assert.ok(partial);
  assert.equal(partial.employmentDaysInMonth, 6);
  assert.equal(partial.monthlyFundHours, 48);
  assert.equal(partial.estimatedPay, 13_000);

  const nextMonth = analytics("2026-12", all, schedule, rules, "owner", undefined, employee.id).rows[0];
  assert.ok(nextMonth);
  assert.equal(nextMonth.monthlyFundHours, 240);
  assert.equal(nextMonth.offDayQuota, 4);
});

test("datumi isplata se pojavljuju u obračunskom snimku", () => {
  const { pay } = payrollFor({
    workedDays: 0,
    sickDays: 0,
    paymentDates: {
      accountDate: "2026-10-05",
      advanceDate: "2026-10-15",
      taxiAdvanceDate: "2026-10-20",
      actualCashPaidDate: "2026-10-31",
    },
  });

  assert.equal(pay.accountDate, "2026-10-05");
  assert.equal(pay.advanceDate, "2026-10-15");
  assert.equal(pay.taxiAdvanceDate, "2026-10-20");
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
      taxiAdvanceAmount: 200,
      taxiAdvanceDate: "2026-10-20",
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
  assert.equal(pay.taxiAdvancePayment, 200);
  assert.equal(pay.taxiAdvanceDate, "2026-10-20");
  assert.equal(pay.cashPayment, 100);
  assert.equal(pay.cashCarryOut, 100);
  const dateRangePay = analyticsDateRange(
    "2026-10-20", "2026-10-20", all, schedule, {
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
    }, "owner", undefined, employee.id,
  ).rows[0]?.payBreakdown;
  assert.equal(dateRangePay?.taxiAdvancePayment, 200);
  assert.equal(dateRangePay?.taxiAdvanceDate, "2026-10-20");
});

test("mesečna plata: bolovanje ne pravi odbitak, ali se dodatni manjak sati i dalje odbija", () => {
  const { row, pay } = payrollFor({ workedDays: 24 });

  assert.equal(pay.sickPaidDays, 1);
  assert.equal(pay.sickPaidAmount, 1_500);
  assert.equal(pay.sickDayDeduction, 2_166.67);
  assert.equal(pay.hoursAdjustment, -2_166.67);
  assert.equal(row.fundShortfallHours, 8);
  assert.equal(row.estimatedPay, 62_166.66);
});

test("mesečna plata: višak fonda bez dnevnog prekovremenog se ne isplaćuje", () => {
  const { row, pay, all, schedule, rules } = payrollFor({ workedDays: 26 });

  assert.equal(pay.sickPaidDays, 1);
  assert.equal(pay.sickPaidAmount, 1_500);
  assert.equal(pay.sickDayDeduction, 2_166.67);
  assert.equal(pay.hoursAdjustment, 0);
  assert.equal(row.shortfallHours, 0);
  assert.equal(row.estimatedPay, 64_333.33);

  const range = analyticsDateRange(`${month}-01`, `${month}-31`, all, schedule, rules, "owner", undefined, "employee-1").rows[0];
  assert.equal(range?.payBreakdown?.hoursAdjustment, 0);
  assert.equal(range?.estimatedPay, 64_333.33);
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
    nightPremiumPercent: 10,
    shiftTimes: { 25: { start: "16:30", end: "02:00" } },
  });

  assert.equal(row.overtimeHours, 1);
  assert.equal(row.nightHours, 4);
  assert.equal(row.shortfallHours, 0);
  assert.equal(row.days.find(day => day.scheduleEntryId === "work-26")?.overtimeHours, 1);
  assert.ok(Math.abs(Number(pay.overtimeBasePay) - (65_000 / 240)) < 0.01);
  assert.ok(Math.abs(Number(pay.overtimePay) - (65_000 / 240 * 0.0989)) < 0.01);
  assert.ok(Math.abs(Number(pay.nightPremium) - (65_000 / 240 * 4 * 0.10)) < 0.01);
  assert.equal(pay.hoursAdjustment, 0);
  assert.ok(Math.abs(Number(row.estimatedPay) - (65_000 + 65_000 / 240 * (1 + 0.0989 + 4 * 0.10))) < 0.01);
});

test("satničarima se plaćaju sati, ali ne i dodaci za prekovremeni ili noćni rad", () => {
  const hourly = payrollFor({
    workedDays: 1,
    sickDays: 0,
    payMode: "hourly",
    overtimePremiumPercent: 50,
    nightPremiumPercent: 10,
    shiftTimes: { 0: { start: "18:00", end: "04:00" } },
  });

  assert.equal(hourly.row.actualHours, 10);
  assert.equal(hourly.row.overtimeHours, 1.5);
  assert.equal(hourly.row.nightHours, 6);
  assert.equal(hourly.pay.overtimePay, 0);
  assert.equal(hourly.pay.overtimeBasePay, 0);
  assert.equal(hourly.pay.nightPremium, 0);
  assert.equal(hourly.row.estimatedPay, 3_800);

  const range = analyticsDateRange(
    `${month}-01`, `${month}-01`, hourly.all, hourly.schedule, hourly.rules, "owner", undefined, "employee-1",
  ).rows[0];
  assert.equal(range?.payBreakdown?.overtimePay, 0);
  assert.equal(range?.payBreakdown?.nightPremium, 0);
});

test("mesečnim zaposlenima se i dalje obračunavaju dodaci za prekovremeni i noćni rad", () => {
  const monthly = payrollFor({
    workedDays: 1,
    sickDays: 0,
    overtimePremiumPercent: 50,
    nightPremiumPercent: 10,
    shiftTimes: { 0: { start: "18:00", end: "04:00" } },
  });

  assert.ok(Number(monthly.pay.overtimePay) > 0);
  assert.ok(Number(monthly.pay.overtimeBasePay) > 0);
  assert.ok(Number(monthly.pay.nightPremium) > 0);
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
  const dailyShift = { id: "shift-daily", kind: "shiftTypes", category: "work", code: "L" };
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

test("dve dnevničke smene u različitim sektorima na isti dan obračunavaju obe dnevnice", () => {
  const employee = {
    id: "employee-two-daily-wages",
    kind: "employees",
    firstName: "Test",
    lastName: "Dve dnevnice",
    departmentId: "department-lozaci",
    positionId: "",
    hiredAt: "2026-01-01",
    status: "active",
    payMode: "hourly",
    salary: 0,
    hourlyRate: 400,
    monthlyHours: 240,
  };
  const lozaciShift = { id: "shift-lozaci", kind: "shiftTypes", category: "work", code: "L", name: "Loženje" };
  const cleaningShift = { id: "shift-cleaning-daily", kind: "shiftTypes", category: "work", code: "CL", name: "Čišćenje lokala" };
  const schedule = [
    { id: "lozaci-same-day", employeeId: employee.id, date: `${month}-01`, shiftTypeId: lozaciShift.id, departmentId: "department-lozaci", plannedStart: "03:00", plannedEnd: "07:00" },
    // Some existing rows preserve the employee's primary department here even
    // when the named shift is for a different daily-wage sector.
    { id: "cleaning-same-day", employeeId: employee.id, date: `${month}-01`, shiftTypeId: cleaningShift.id, departmentId: "department-lozaci", plannedStart: "05:00", plannedEnd: "09:00" },
  ];
  const report = analytics(month, [
    employee,
    lozaciShift,
    cleaningShift,
    { id: "department-regular", kind: "departments", name: "Konobari" },
    { id: "department-lozaci", kind: "departments", name: "Ložači", dailyRate: 3_500 },
    { id: "department-cleaning", kind: "departments", name: "Čišćenje lokala", dailyRate: 2_500 },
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

  assert.equal(row?.payBreakdown?.dailySectorWageTotal, 6_000);
  assert.deepEqual(
    (row?.payBreakdown?.dailySectorWages ?? []).map(item => item.departmentId).sort(),
    ["department-cleaning", "department-lozaci"],
  );
  assert.equal(row?.estimatedPay, 6_000);
  assert.equal(row?.actualHours, 0);
  assert.equal(row?.nightHours, 0);
});

test("smena nazvana Ložači koristi dnevnicu sektora i kada je uneta u drugi sektor", () => {
  const employee = {
    id: "employee-named-daily-shift",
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
  const dailyShift = { id: "shift-lozaci-name", kind: "shiftTypes", category: "work", code: "L", name: "Ložači", start: "22:00", end: "02:00" };
  const schedule = [{
    id: "named-daily-work",
    employeeId: employee.id,
    date: `${month}-01`,
    shiftTypeId: dailyShift.id,
    departmentId: "department-regular",
    plannedStart: "22:00",
    plannedEnd: "02:00",
  }];
  const report = analytics(month, [
    employee,
    dailyShift,
    { id: "department-regular", kind: "departments", name: "Roštilj", dailyRate: 0 },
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

  assert.equal(row?.actualHours, 0);
  assert.equal(row?.paidHours, 0);
  assert.equal(row?.nightHours, 0);
  assert.equal(row?.payBreakdown?.dailySectorWageTotal, 3_500);
  assert.equal(row?.estimatedPay, 3_500);
});

test("smena nazvana Loženje isključuje noćne i ostale sate za radnika iz drugog sektora", () => {
  const employee = {
    id: "employee-lozenje-alias",
    kind: "employees",
    firstName: "Test",
    lastName: "Loženje",
    departmentId: "department-regular",
    positionId: "",
    hiredAt: "2026-01-01",
    status: "active",
    payMode: "hourly",
    salary: 0,
    hourlyRate: 400,
    monthlyHours: 240,
  };
  const lozenjeShift = {
    id: "shift-lozenje-alias",
    kind: "shiftTypes",
    category: "work",
    code: "T22000200",
    name: "Loženje 22:00–02:00",
  };
  const schedule = [{
    id: "lozenje-alias-entry",
    employeeId: employee.id,
    date: `${month}-01`,
    shiftTypeId: lozenjeShift.id,
    departmentId: "department-regular",
    plannedStart: "22:00",
    plannedEnd: "02:00",
  }];
  const report = analytics(month, [
    employee,
    lozenjeShift,
    { id: "department-regular", kind: "departments", name: "Roštilj", dailyRate: 0 },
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
  const day = row?.days.find(item => item.scheduleEntryId === "lozenje-alias-entry");

  assert.equal(row?.actualHours, 0);
  assert.equal(row?.paidHours, 0);
  assert.equal(row?.nightHours, 0);
  assert.equal(row?.legalNightHours, 0);
  assert.equal(row?.overtimeHours, 0);
  assert.equal(row?.shortfallHours, 0);
  assert.equal(row?.payBreakdown?.dailySectorWageTotal, 3_500);
  assert.equal(day?.actualHours, 0);
  assert.equal(day?.nightHours, 0);
});

test("dodela sektoru Čišćenje lokala isključuje sate iz mesečne plate i obračunava samo dnevnicu", () => {
  const employee = {
    id: "employee-cleaning",
    kind: "employees",
    firstName: "Test",
    lastName: "Čišćenje",
    departmentId: "department-regular",
    positionId: "",
    hiredAt: "2026-01-01",
    status: "active",
    payMode: "fixed_monthly",
    salary: 65_000,
    hourlyRate: 0,
    monthlyHours: 240,
  };
  const regularShift = { ...workShift, kind: "shiftTypes" };
  const cleaningShift = { id: "shift-cleaning", kind: "shiftTypes", category: "work", code: "CL", name: "Smena za čišćenje", start: "05:00", end: "09:00" };
  const schedule = [
    ...Array.from({ length: 25 }, (_, index) => ({
      id: `regular-${index + 1}`,
      employeeId: employee.id,
      date: `${month}-${String(index + 1).padStart(2, "0")}`,
      shiftTypeId: regularShift.id,
      departmentId: "department-regular",
      plannedStart: "08:00",
      plannedEnd: "16:30",
    })),
    {
      id: "cleaning-work",
      employeeId: employee.id,
      date: `${month}-26`,
      shiftTypeId: cleaningShift.id,
      departmentId: "department-cleaning",
      plannedStart: "05:00",
      plannedEnd: "09:00",
    },
    ...Array.from({ length: 4 }, (_, index) => ({
      id: `cleaning-off-${index + 1}`,
      employeeId: employee.id,
      date: `${month}-${String(index + 27).padStart(2, "0")}`,
      shiftTypeId: offShift.id,
      departmentId: "department-regular",
      plannedStart: "00:00",
      plannedEnd: "00:00",
    })),
  ];
  const report = analytics(month, [
    employee,
    regularShift,
    cleaningShift,
    { ...offShift, kind: "shiftTypes" },
    { id: "department-regular", kind: "departments", name: "Roštilj", dailyRate: 0 },
    { id: "department-cleaning", kind: "departments", name: "Čišćenje lokala", dailyRate: 3_500 },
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
  const cleaningDay = row?.days.find(day => day.scheduleEntryId === "cleaning-work");

  assert.equal(row?.actualHours, 212.5);
  assert.equal(row?.paidHours, 232);
  assert.equal(row?.payBreakdown?.hoursAdjustment, -2_166.67);
  assert.equal(row?.payBreakdown?.dailySectorWageTotal, 3_500);
  assert.equal(row?.estimatedPay, 66_333.33);
  assert.equal(cleaningDay?.actualHours, 0);
  assert.equal(cleaningDay?.paidHours, 0);
  assert.equal(cleaningDay?.nightHours, 0);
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
