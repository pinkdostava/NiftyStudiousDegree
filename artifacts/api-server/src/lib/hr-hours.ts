import type { Data } from "./hr-store";
import { SLAVA_PAID_HOURS, withSlavaSchedule } from "./hr-slava";
import { supportsDepartmentDailyRate } from "./hr-validation";
import { actualPunchIntervals, closedPunchSpans } from "./hr-attendance-intervals";

export const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const FIXED_SALARY_CALENDAR_DAYS = 30;
const FIXED_SALARY_WORK_DAYS = 26;
const FIXED_SALARY_HOURS_PER_DAY = 8;
const FIXED_SALARY_UNPAID_DAILY_MINUTES = 30;
const FIXED_SALARY_HOUR_BASIS = FIXED_SALARY_CALENDAR_DAYS * FIXED_SALARY_HOURS_PER_DAY;
const FIXED_MONTHLY_SICK_DAY_PAY = 1500;
export function minutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}
export function duration(start: string, end: string): number {
  const a = minutes(start), b = minutes(end);
  return b > a ? b - a : b + 1440 - a;
}
function taxiRideQualifiesByEnd(end: string, extraMinutes = 0): boolean {
  const endMinute = ((minutes(end) + extraMinutes) % 1440 + 1440) % 1440;
  return endMinute > minutes("22:00") || endMinute <= minutes("06:00");
}
export function interval(e: Data, actual = false): [number, number] | null {
  if (actual) {
    const spans = closedPunchSpans(e);
    if (!spans.length) return null;
    return [spans[0][0], spans.at(-1)![1]];
  }
  const a = actual ? e.actualStart : e.plannedStart;
  const b = actual ? e.actualEnd : e.plannedEnd;
  if (!a || !b) return null;
  const base = Date.parse(`${e.date}T00:00:00Z`) / 60000;
  const adjustment = Number(e.extraPlannedMinutes ?? 0) - Number(e.reducedWorkMinutes ?? 0);
  return [base + minutes(a), base + minutes(a) + duration(a, b) + adjustment];
}
export function overlap(a: [number, number], b: [number, number]): boolean {
  return a[0] < b[1] && b[0] < a[1];
}
function nightMinutesInSpan(start: string, span: number, windowStart: string, windowEnd: string) {
  const nightA = minutes(windowStart), nightB = minutes(windowEnd);
  let total = 0;
  for (let i = 0; i < span; i++) {
    const t = (minutes(start) + i) % 1440;
    if (nightA < nightB ? t >= nightA && t < nightB : t >= nightA || t < nightB) total++;
  }
  return total;
}
function nightWindowContains(time: number, windowStart: string, windowEnd: string) {
  const start = minutes(windowStart), end = minutes(windowEnd);
  return start < end ? time >= start && time < end : time >= start || time < end;
}
function nightWindowOverlapMinutes(start: string, span: number, aStart: string, aEnd: string, bStart: string, bEnd: string) {
  let total = 0;
  for (let i = 0; i < span; i++) {
    const time = (minutes(start) + i) % 1440;
    if (nightWindowContains(time, aStart, aEnd) && nightWindowContains(time, bStart, bEnd)) total++;
  }
  return total;
}
export function hours(e: Data, shift: Data, rules: Data) {
  if (shift.category !== "work") return { planned: 0, actual: 0, night: 0, legalNight: 0, nightOverlap: 0, taxiRideEligible: false, actualEntered: false };
  const extraPlannedMinutes = Number(e.extraPlannedMinutes ?? 0);
  const reducedWorkMinutes = Number(e.reducedWorkMinutes ?? 0);
  const plannedSpanMinutes = duration(e.plannedStart, e.plannedEnd) + extraPlannedMinutes - reducedWorkMinutes;
  const planned = plannedSpanMinutes / 60;
  const punchIntervals = actualPunchIntervals(e);
  const finalPunch = punchIntervals.at(-1);
  const actualEntered = Boolean(punchIntervals.length && finalPunch?.end && finalPunch.endDate);
  const actualSpans = actualEntered ? closedPunchSpans(e) : [];
  const countedStart = actualEntered ? punchIntervals[0].start : e.plannedStart;
  const countedEnd = actualEntered ? finalPunch!.end! : e.plannedEnd;
  const countedExtraMinutes = actualEntered ? 0 : extraPlannedMinutes;
  const countedReductionMinutes = actualEntered ? 0 : reducedWorkMinutes;
  const plannedCountedSpan = duration(countedStart, countedEnd) + countedExtraMinutes - countedReductionMinutes;
  const actualMinutes = actualEntered
    ? actualSpans.reduce((total, [start, end]) => total + end - start, 0)
    : plannedCountedSpan;
  const nightMinutes = actualEntered
    ? actualSpans.reduce((total, [start, end]) => {
      const startDate = new Date(start * 60_000).toISOString();
      return total + nightMinutesInSpan(startDate.slice(11, 16), end - start, rules.nightStart, rules.nightEnd);
    }, 0)
    : nightMinutesInSpan(countedStart, plannedCountedSpan, rules.nightStart, rules.nightEnd);
  const legalNightMinutes = actualEntered
    ? actualSpans.reduce((total, [start, end]) => {
      const startDate = new Date(start * 60_000).toISOString();
      return total + nightMinutesInSpan(startDate.slice(11, 16), end - start, rules.legalNightStart ?? "22:00", rules.legalNightEnd ?? "06:00");
    }, 0)
    : nightMinutesInSpan(countedStart, plannedCountedSpan, rules.legalNightStart ?? "22:00", rules.legalNightEnd ?? "06:00");
  const overlapMinutes = actualEntered
    ? actualSpans.reduce((total, [start, end]) => {
      const startDate = new Date(start * 60_000).toISOString();
      return total + nightWindowOverlapMinutes(startDate.slice(11, 16), end - start, rules.nightStart, rules.nightEnd, rules.legalNightStart ?? "22:00", rules.legalNightEnd ?? "06:00");
    }, 0)
    : nightWindowOverlapMinutes(countedStart, plannedCountedSpan, rules.nightStart, rules.nightEnd, rules.legalNightStart ?? "22:00", rules.legalNightEnd ?? "06:00");
  const taxiRideEligible = actualEntered
    ? punchIntervals.some(punch => punch.end ? taxiRideQualifiesByEnd(punch.end) : false)
    : taxiRideQualifiesByEnd(countedEnd, countedExtraMinutes - countedReductionMinutes);
  return { planned: round(planned), actual: round(actualMinutes / 60),
    night: round(nightMinutes / 60),
    legalNight: round(legalNightMinutes / 60),
    nightOverlap: round(overlapMinutes / 60),
    taxiRideEligible, actualEntered,
    countedStart, countedEnd, countedExtraMinutes,
    actualEndDate: actualEntered ? finalPunch!.endDate : null,
    actualIntervals: punchIntervals,
    hoursSource: actualEntered ? "stvarno" : countedExtraMinutes || countedReductionMinutes ? "plan sa korekcijom" : "plan" };
}
const metricKeys = ["plannedHours", "paidHours", "shortfallHours", "actualHours", "nightHours", "legalNightHours", "overtimeHours", "workDays", "offDays", "offDayExcess", "vacationDays", "vacationPaidHours", "sickDays", "otherDays", "slavaDays", "slavaPaidHours", "dailySectorWageTotal", "estimatedPay"];
function sum(rows: Data[]) {
  const out: Data = { employees: rows.length };
  for (const key of metricKeys) out[key] = round(rows.reduce((a, r) => a + (r[key] ?? 0), 0));
  return out;
}
function cashCarryForMonth(all: Data[], employeeId: string, month: string) {
  const reconciled = all
    .filter(r => r.kind === "payrollPayments" && r.employeeId === employeeId &&
      r.month < month && r.actualCashPaid != null && typeof r.cashBaseDue === "number" && Number.isFinite(r.cashBaseDue))
    .sort((a, b) => a.month.localeCompare(b.month));
  return round(reconciled.reduce(
    (carry, r) => carry + Number(r.cashBaseDue) - Number(r.actualCashPaid), 0,
  ));
}
function loanInstallment(principal: number, months: number, installmentIndex: number) {
  const regularInstallment = round(principal / months);
  return installmentIndex === months - 1
    ? round(principal - regularInstallment * (months - 1))
    : regularInstallment;
}
function loanScheduleForMonth(all: Data[], employeeId: string, month: string) {
  const [currentYear, currentMonth] = month.split("-").map(Number);
  const currentIndex = currentYear * 12 + currentMonth - 1;
  return all.filter(r => r.kind === "employeeLoans" && r.employeeId === employeeId)
    .map(loan => {
      const principal = round(Number(loan.principal ?? 0));
      const months = Number(loan.months ?? 0);
      const [startYear, startMonth] = String(loan.startMonth ?? "").split("-").map(Number);
      const startIndex = startYear * 12 + startMonth - 1;
      const elapsed = currentIndex - startIndex;
      const installmentNumber = Math.max(0, Math.min(months, elapsed + 1));
      const scheduledInstallment = elapsed >= 0 && elapsed < months
        ? loanInstallment(principal, months, elapsed)
        : 0;
      let paidBySchedule = 0;
      for (let i = 0; i < installmentNumber; i++) paidBySchedule += loanInstallment(principal, months, i);
      return {
        loanId: loan.id,
        principal,
        startMonth: loan.startMonth,
        months,
        installmentNumber,
        scheduledInstallment: round(scheduledInstallment),
        remainingBalance: round(Math.max(0, principal - paidBySchedule)),
        note: loan.note ?? "",
      };
    });
}
function nextMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber, 1)).toISOString().slice(0, 7);
}
function offDaysForMonth(schedule: Data[], shifts: Map<string, Data>, month: string) {
  return new Set(schedule
    .filter(s => s.date.startsWith(month) && shifts.get(s.shiftTypeId)?.category === "off")
    .map(s => s.date)).size;
}
function effectiveOffDayQuota(employee: Data, targetMonth: string, all: Data[], employeeSchedule: Data[], shifts: Map<string, Data>, rules: Data, fixedMonthly: boolean) {
  const baseQuota = Math.max(0, Math.round(Number(rules.monthlyOffDayQuota ?? 4)));
  if (!fixedMonthly) return baseQuota;
  const decisionByMonth = new Map(all
    .filter(r => r.kind === "offDayResolutions" && r.employeeId === employee.id)
    .map(r => [String(r.month), r]));
  const candidateMonths = [
    String(employee.hiredAt ?? "").slice(0, 7),
    ...employeeSchedule.map(s => String(s.date ?? "").slice(0, 7)),
    ...[...decisionByMonth.keys()],
  ].filter(value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value < targetMonth);
  let month = candidateMonths.length ? candidateMonths.sort()[0] : targetMonth;
  let carry = 0;
  while (month < targetMonth) {
    const carryIn = carry;
    const monthlyQuota = Math.max(0, baseQuota + carryIn);
    const offDays = offDaysForMonth(employeeSchedule, shifts, month);
    const difference = monthlyQuota - offDays;
    const decision = decisionByMonth.get(month);
    if (decision) {
      if (difference > 0 && decision.policy === "carry_unused") carry = difference;
      else if (difference < 0 && decision.policy === "reduce_next_month") carry = difference;
      else if (decision.policy === "pending" && carryIn > 0) {
        carry = Math.max(0, carryIn - Math.max(0, offDays - baseQuota));
      } else carry = 0;
    } else if (rules.extraOffDayPolicy === "reduce_next_month" && difference < 0) {
      carry = difference;
    } else if (carryIn > 0) {
      // Previously carried days remain available until used; baseline unused days expire unless carried explicitly.
      carry = Math.max(0, carryIn - Math.max(0, offDays - baseQuota));
    } else {
      carry = 0;
    }
    month = nextMonth(month);
  }
  return Math.max(0, baseQuota + carry);
}
function monthRows(month: string, all: Data[], schedule: Data[], rules: Data, role: string, departmentId?: string, employeeId?: string) {
  const employees = all.filter(r => r.kind === "employees" &&
    (r.status !== "former" || !r.leftAt || String(r.leftAt).slice(0, 7) >= month) &&
    (!departmentId || r.departmentId === departmentId || schedule.some(s => s.employeeId === r.id && s.date.startsWith(month) && (s.departmentId ?? r.departmentId) === departmentId)) &&
    (!employeeId || r.id === employeeId));
  const shifts = new Map(all.filter(r => r.kind === "shiftTypes").map(r => [r.id, r]));
  return employees.map(e => {
    const allEmployeeSchedule = schedule.filter(s => s.employeeId === e.id);
    const employeeSchedule = allEmployeeSchedule.filter(s => !departmentId || (s.departmentId ?? e.departmentId) === departmentId);
    const departmentById = new Map(all.filter(r => r.kind === "departments").map(department => [department.id, department]));
    const dailyWageDepartments = [...departmentById.values()]
      .filter(department => supportsDepartmentDailyRate(department.name));
    const dailyWageDepartmentIds = new Set(dailyWageDepartments.map(department => String(department.id)));
    const normalizeName = (value: unknown) => String(value ?? "").normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase("sr-Latn");
    const dailyWageDepartmentIdForEntry = (entry: Data): string | null => {
      const assignedDepartmentId = String(entry.departmentId ?? e.departmentId);
      if (dailyWageDepartmentIds.has(assignedDepartmentId)) return assignedDepartmentId;
      const shiftName = normalizeName(shifts.get(entry.shiftTypeId)?.name);
      const shiftCode = normalizeName(shifts.get(entry.shiftTypeId)?.code);
      const shiftLabel = `${shiftName} ${shiftCode}`.trim();
      const matchingDepartment = dailyWageDepartments.find(department => {
        const departmentName = normalizeName(department.name);
        const directMatch = shiftName === departmentName || shiftName.startsWith(`${departmentName} `);
        const lozenjeAlias = departmentName === "lozaci" && shiftLabel.includes("loz");
        const cleaningAlias = departmentName === "ciscenje lokala" && shiftLabel.includes("cisc");
        return directMatch || lozenjeAlias || cleaningAlias;
      });
      return matchingDepartment ? String(matchingDepartment.id) : null;
    };
    const isDailyWageEntry = (entry: Data) => dailyWageDepartmentIdForEntry(entry) !== null;
    const dailyWageDatesByDepartment = new Map<string, Set<string>>();
    if (role === "owner") {
      for (const entry of employeeSchedule.filter(s => s.date.startsWith(month))) {
        if (shifts.get(entry.shiftTypeId)?.category !== "work") continue;
        const sectorId = dailyWageDepartmentIdForEntry(entry);
        if (!sectorId) continue;
        const dates = dailyWageDatesByDepartment.get(sectorId) ?? new Set<string>();
        dates.add(entry.date);
        dailyWageDatesByDepartment.set(sectorId, dates);
      }
    }
    const dailySectorWages = [...dailyWageDatesByDepartment.entries()]
      .map(([sectorId, dates]) => {
        const sector = departmentById.get(sectorId);
        const dailyRate = round(Math.max(0, Number(sector?.dailyRate ?? 0)));
        return {
          departmentId: sectorId,
          departmentName: String(sector?.name ?? "Nepoznat sektor"),
          days: dates.size,
          dailyRate,
          amount: round(dates.size * dailyRate),
          dates: [...dates].sort(),
        };
      })
      .sort((a, b) => a.departmentName.localeCompare(b.departmentName, "sr-Latn"));
    const dailySectorWageTotal = role === "owner"
      ? round(dailySectorWages.reduce((total, item) => total + item.amount, 0))
      : 0;
    const [yearNumber, monthNumber] = month.split("-").map(Number);
    const monthStart = `${month}-01`;
    const monthEnd = new Date(Date.UTC(yearNumber, monthNumber, 0)).toISOString().slice(0, 10);
    const contract = all.filter(r => r.kind === "contracts" && r.employeeId === e.id &&
      r.status !== "archived" && r.status !== "draft" &&
      r.startDate <= monthEnd && (!r.endDate || r.endDate >= monthStart))
      .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
    const salaryChange = all.filter(r => r.kind === "salaryChanges" && r.employeeId === e.id && r.effectiveMonth <= month)
      .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))[0];
    const payMode = salaryChange?.payMode ?? contract?.payMode ?? e.payMode ?? (e.salary > 0 ? "fixed_monthly" : "hourly");
    const fixedMonthly = payMode === "fixed_monthly";
    const dayCount = (period: string) => offDaysForMonth(allEmployeeSchedule, shifts, period);
    const baseOffDayQuota = Math.max(0, Math.round(Number(rules.monthlyOffDayQuota ?? 4)));
    const effectiveQuota = effectiveOffDayQuota(e, month, all, allEmployeeSchedule, shifts, rules, fixedMonthly);
    const days: Data[] = [];
    let internalLegalOverlapHours = 0;
    const actualHoursByDate = new Map<string, number>();
    const actualHoursByDateDepartment = new Map<string, number>();
    for (const s of allEmployeeSchedule.filter(s => s.date.startsWith(month) && !isDailyWageEntry(s))) {
      const shift = shifts.get(s.shiftTypeId);
      if (shift?.category !== "work") continue;
      const h = hours(s, shift, rules);
      if (!departmentId || (s.departmentId ?? e.departmentId) === departmentId) internalLegalOverlapHours += h.nightOverlap;
      actualHoursByDate.set(s.date, (actualHoursByDate.get(s.date) ?? 0) + h.actual);
      const sectorId = s.departmentId ?? e.departmentId;
      const key = `${s.date}|${sectorId}`;
      actualHoursByDateDepartment.set(key, (actualHoursByDateDepartment.get(key) ?? 0) + h.actual);
    }
    const row: Data = { employeeId: e.id, name: `${e.firstName} ${e.lastName}`, departmentId: departmentId ?? e.departmentId,
      plannedHours: 0, paidHours: 0, shortfallHours: 0, actualHours: 0, nightHours: 0, legalNightHours: 0, overtimeHours: 0, workDays: 0, offDays: 0, offDayExcess: 0,
      dailySectorWageTotal, offDayPaymentEligible: false,
      offDayQuota: effectiveQuota, vacationDays: 0, vacationPaidHours: 0, sickDays: 0, otherDays: 0, slavaDays: 0, slavaPaidHours: 0 };
    const transportChange = all.filter(r => r.kind === "transportChanges" && r.employeeId === e.id && r.effectiveMonth <= month)
      .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))[0];
    const transportRate = Math.max(0, Number(transportChange?.amount ?? 0));
    const transportEligibleDates = new Set<string>();
    const actualWorkDates = new Set<string>();
    const vacationPaidDates = new Set<string>();
    const sickDates = new Set<string>();
    const slavaDates = new Set<string>();
    for (const s of employeeSchedule.filter(s => s.date.startsWith(month))) {
      const shift = shifts.get(s.shiftTypeId);
      if (!shift) continue;
      const h = hours(s, shift, rules);
      if (h.taxiRideEligible) transportEligibleDates.add(s.date);
      const dailyWageDepartmentId = shift.category === "work" ? dailyWageDepartmentIdForEntry(s) : null;
      const dailyWageShift = dailyWageDepartmentId !== null;
      if (!dailyWageShift) {
        row.plannedHours += h.planned;
        row.actualHours += h.actual; row.nightHours += h.night; row.legalNightHours += h.legalNight;
      }
      if (shift.category === "work") {
        actualWorkDates.add(s.date);
      } else if (shift.category === "vacation") {
        if (!vacationPaidDates.has(s.date)) {
          vacationPaidDates.add(s.date);
          row.vacationDays++;
          if (fixedMonthly) row.vacationPaidHours += FIXED_SALARY_HOURS_PER_DAY;
        }
      } else if (shift.category === "slava") {
        if (role === "owner") {
          if (!slavaDates.has(s.date)) {
            slavaDates.add(s.date);
            row.slavaDays++;
            if (fixedMonthly) row.slavaPaidHours += SLAVA_PAID_HOURS;
          }
        } else {
          row.otherDays++;
        }
      } else if (shift.category === "sick") {
        if (!sickDates.has(s.date)) {
          sickDates.add(s.date);
          row.sickDays++;
        }
      } else {
        const key: Record<string, string> = { off: "offDays", vacation: "vacationDays", sick: "sickDays", other: "otherDays" };
        row[key[shift.category]]++;
      }
      const scheduleDepartmentId = s.departmentId ?? e.departmentId;
      const dailyHours = actualHoursByDate.get(s.date) ?? 0;
      const dailyOvertime = Math.max(0, dailyHours - Number(rules.dailyOvertimeHours ?? 8.5));
      const dailyShortfall = Math.max(0, Number(rules.dailyOvertimeHours ?? 8.5) - dailyHours);
      const dailyShare = shift.category === "work" && !dailyWageShift && dailyHours > 0 ? h.actual / dailyHours : 0;
      const hiddenSlava = shift.category === "slava" && role !== "owner";
      const paidHours = dailyWageShift
        ? 0
        : shift.category === "work"
          ? (dailyHours ? Math.max(0, dailyHours - FIXED_SALARY_UNPAID_DAILY_MINUTES / 60) * h.actual / dailyHours : 0)
          : fixedMonthly && (["off", "vacation", "sick"].includes(shift.category) || shift.category === "slava" && role === "owner")
            ? FIXED_SALARY_HOURS_PER_DAY
            : 0;
      days.push({ scheduleEntryId: s.id, date: s.date, code: hiddenSlava ? "PO" : shift.code, category: hiddenSlava ? "other" : shift.category,
        department: all.find(r => r.kind === "departments" && r.id === scheduleDepartmentId)?.name ?? "",
        departmentId: scheduleDepartmentId,
        plannedStart: s.plannedStart, plannedEnd: s.plannedEnd,
        actualStart: s.actualStart, actualEnd: s.actualEnd, plannedHours: dailyWageShift ? 0 : h.planned, actualHours: dailyWageShift ? 0 : h.actual, nightHours: dailyWageShift ? 0 : h.night,
        overtimeHours: round(dailyOvertime * dailyShare), shortfallHours: round(dailyShortfall * dailyShare),
         paidHours: round(paidHours),
         actualIntervals: h.actualIntervals,
        autoGenerated: s.autoGenerated === true,
        taxiRideEligible: h.taxiRideEligible,
        countedStart: h.countedStart, countedEnd: h.countedEnd,
        hoursSource: h.hoursSource, actualEntered: h.actualEntered });
    }
    row.workDays = actualWorkDates.size;
    const transportEligibleDays = transportEligibleDates.size;
    const employeeSlavaDays = role === "owner"
      ? new Set(allEmployeeSchedule.filter(s => s.date.startsWith(month) && shifts.get(s.shiftTypeId)?.category === "slava").map(s => s.date)).size
      : 0;
    const employeeSlavaPaidHours = fixedMonthly ? employeeSlavaDays * SLAVA_PAID_HOURS : 0;
    const employeeVacationDays = new Set(allEmployeeSchedule
      .filter(s => s.date.startsWith(month) && shifts.get(s.shiftTypeId)?.category === "vacation")
      .map(s => s.date)).size;
    const employeeVacationPaidHours = fixedMonthly ? employeeVacationDays * FIXED_SALARY_HOURS_PER_DAY : 0;
    const employeeSickDays = new Set(allEmployeeSchedule
      .filter(s => s.date.startsWith(month) && shifts.get(s.shiftTypeId)?.category === "sick")
      .map(s => s.date)).size;
    const employeeOffDays = new Set(allEmployeeSchedule
      .filter(s => s.date.startsWith(month) && shifts.get(s.shiftTypeId)?.category === "off")
      .map(s => s.date)).size;
    const sickPaidDays = fixedMonthly ? employeeSickDays : 0;
    const sickPaidAmount = round(sickPaidDays * FIXED_MONTHLY_SICK_DAY_PAY);
    const transportAllowance = round(transportRate * transportEligibleDays);
    const mealRate = Math.max(0, Number(rules.mealRate ?? 0));
    const mealDays = e.mealEligible === false ? 0 : actualWorkDates.size;
    const mealAllowance = round(mealRate * mealDays);
    const monthlyFundHours = Number(e.monthlyHours) > 0
      ? Number(e.monthlyHours)
      : FIXED_SALARY_HOUR_BASIS;
    const sumDailyThresholdHours = (kind: "overtime" | "shortfall") =>
      [...actualHoursByDate.entries()].reduce((sum, [date, dailyHours]) => {
        const difference = kind === "overtime"
          ? Math.max(0, dailyHours - Number(rules.dailyOvertimeHours ?? 8.5))
          : Math.max(0, Number(rules.dailyOvertimeHours ?? 8.5) - dailyHours);
        if (!departmentId) return sum + difference;
        const sectorHours = actualHoursByDateDepartment.get(`${date}|${departmentId}`) ?? 0;
        return sum + (dailyHours ? difference * sectorHours / dailyHours : 0);
      }, 0);
    // Offset short days against overtime days before reporting or paying a net
    // difference. The per-day breakdown below still retains each day's raw value.
    const netThresholdHours = round(sumDailyThresholdHours("overtime") - sumDailyThresholdHours("shortfall"));
    row.overtimeHours = Math.max(0, netThresholdHours);
    row.shortfallHours = Math.max(0, -netThresholdHours);
    const payOvertimeHours = row.overtimeHours;
    row.offDayExcess = (!departmentId || departmentId === e.departmentId) ? Math.max(0, dayCount(month) - effectiveQuota) : 0;
    for (const k of metricKeys) if (row[k] != null) row[k] = round(row[k]);
    const vacationUsed = new Set(schedule.filter(s => s.employeeId === e.id && s.date.startsWith(month.slice(0, 4)) && shifts.get(s.shiftTypeId)?.category === "vacation").map(s => s.date)).size;
    row.leaveRemaining = e.annualLeaveDays == null || e.leaveYear !== Number(month.slice(0, 4)) ? null : e.annualLeaveDays - vacationUsed;
    const pos = all.find(r => r.id === e.positionId && r.kind === "positions");
    const salaryAmount = salaryChange
      ? (salaryChange.payMode === "fixed_monthly" ? salaryChange.amount : 0)
      : contract ? (contract.payMode === "fixed_monthly" ? contract.agreedAmount : 0) : e.salary;
    const hourlyAmount = salaryChange
      ? (salaryChange.payMode === "hourly" ? salaryChange.amount : 0)
      : contract ? (contract.payMode === "hourly" ? contract.agreedAmount : 0) : e.hourlyRate;
    const rate = hourlyAmount > 0 ? hourlyAmount :
      fixedMonthly && salaryAmount > 0 ? salaryAmount / FIXED_SALARY_HOUR_BASIS : pos?.hourlyRate || 0;
    const sickDayDeduction = fixedMonthly
      ? round(sickPaidDays * salaryAmount / FIXED_SALARY_CALENDAR_DAYS)
      : 0;
    const offDayDifference = effectiveQuota - dayCount(month);
    const offDayResolution = all.find(r => r.kind === "offDayResolutions" && r.employeeId === e.id && r.month === month);
    const offDayPaymentEligible = role === "owner" && fixedMonthly && salaryAmount > 0 &&
      (!departmentId || departmentId === e.departmentId);
    const offDayDailyValue = offDayPaymentEligible ? salaryAmount / FIXED_SALARY_WORK_DAYS : 0;
    const offDayPayoutDays = offDayPaymentEligible && offDayDifference > 0 && offDayResolution?.policy === "pay_unused"
      ? offDayDifference : 0;
    const offDayDeductionDays = offDayPaymentEligible && offDayDifference < 0 && offDayResolution?.policy === "deduct_excess"
      ? Math.abs(offDayDifference) : 0;
    const offDayPayout = round(offDayPayoutDays * offDayDailyValue);
    const offDayDeduction = round(offDayDeductionDays * offDayDailyValue);
    row.offDayPaymentEligible = offDayPaymentEligible;
    const paidOffDayHours = fixedMonthly ? employeeOffDays * FIXED_SALARY_HOURS_PER_DAY : 0;
    const sickPaidHours = fixedMonthly ? sickPaidDays * FIXED_SALARY_HOURS_PER_DAY : 0;
    const payActualHours = [...actualHoursByDate.values()].reduce((sum, dailyHours) =>
      sum + Math.max(0, dailyHours - FIXED_SALARY_UNPAID_DAILY_MINUTES / 60), 0);
    const payrollHours = payActualHours + paidOffDayHours + employeeSlavaPaidHours + employeeVacationPaidHours + sickPaidHours;
    row.paidHours = round(payrollHours);
    const base = fixedMonthly ? salaryAmount : payrollHours * rate;
    const rawHoursAdjustment = fixedMonthly ? round((payrollHours - monthlyFundHours) * rate) : 0;
    const hoursAdjustment = fixedMonthly
      ? Math.max(-Math.max(0, salaryAmount), rawHoursAdjustment)
      : 0;
    const internalPremium = Number(rules.nightPremiumPercent ?? 0);
    const legalFloor = Number(rules.legalNightPremiumFloorPercent ?? 0);
    const legalOnlyHours = Math.max(0, row.legalNightHours - internalLegalOverlapHours);
    const internalOnlyHours = Math.max(0, row.nightHours - internalLegalOverlapHours);
    const overlapPremium = rules.applyLegalPremiumFloor ? Math.max(internalPremium, legalFloor) : internalPremium;
    const legalOnlyPremium = rules.applyLegalPremiumFloor ? legalFloor : 0;
    const nightExtra = contract?.nightPremiumIncludedInBase ? 0 : rate / 100 * (
      internalOnlyHours * internalPremium +
      internalLegalOverlapHours * overlapPremium +
      legalOnlyHours * legalOnlyPremium
    );
    // The base hours are already covered by the monthly-vs-plan adjustment or hourly total; overtime adds only the configured premium.
    const overtimeExtra = payOvertimeHours * rate * (rules.overtimePremiumPercent / 100);
    const netHoursAdjustment = hoursAdjustment + overtimeExtra;
    const employeeAdjustments = all.filter(r => r.kind === "adjustments" && r.employeeId === e.id && r.month === month);
    const adjustments = employeeAdjustments.reduce((a, r) => a + Number(r.amount ?? 0), 0);
    const bonus = employeeAdjustments.filter(r => r.adjustmentType === "bonus").reduce((a, r) => a + Math.max(0, Number(r.amount ?? 0)), 0);
    const fine = employeeAdjustments.filter(r => r.adjustmentType === "fine").reduce((a, r) => a + Math.abs(Number(r.amount ?? 0)), 0);
    const shortage = employeeAdjustments.filter(r => r.adjustmentType === "shortage").reduce((a, r) => a + Math.abs(Number(r.amount ?? 0)), 0);
    const executorDeduction = employeeAdjustments.filter(r => r.adjustmentType === "executor").reduce((a, r) => a + Math.abs(Number(r.amount ?? 0)), 0);
    const loanDetails = role === "owner" ? loanScheduleForMonth(all, e.id, month) : [];
    const loanDeduction = round(loanDetails.reduce((total, loan) => total + loan.scheduledInstallment, 0));
    const payment = all.find(r => r.kind === "payrollPayments" && r.employeeId === e.id && r.month === month);
    const bankPayment = Number(payment?.accountAmount ?? 0);
    const advancePayment = Number(payment?.advanceAmount ?? 0);
    const salaryTotal = round(base + netHoursAdjustment + sickPaidAmount + nightExtra + adjustments + dailySectorWageTotal + offDayPayout - offDayDeduction - sickDayDeduction);
    const netPay = round(Math.max(0, salaryTotal - loanDeduction));
    const currentCashBaseDue = round(netPay - bankPayment - advancePayment + transportAllowance);
    const cashCarryIn = cashCarryForMonth(all, e.id, month);
    const actualCashPaid = payment?.actualCashPaid == null ? null : Number(payment.actualCashPaid);
    // Recompute the current month's payout from current salary, deductions, and transport.
    // A saved payout snapshot may predate a later transport-rate update.
    const cashBaseDue = currentCashBaseDue;
    const cashBeforeFloor = round(cashBaseDue + cashCarryIn);
    const cashPayment = round(Math.max(0, cashBeforeFloor));
    const cashCarryOut = actualCashPaid === null ? null : round(cashBeforeFloor - actualCashPaid);
    row.estimatedPay = role === "owner" && (!departmentId || departmentId === e.departmentId)
      ? salaryTotal : null;
    row.payBreakdown = row.estimatedPay == null ? null : {
      payMode: fixedMonthly ? "mesečna plata · 26 radnih dana + 4 plaćena slobodna dana" : "direktno uneta satnica",
      basePay: round(base), hoursAdjustment: round(hoursAdjustment), netHoursAdjustment: round(netHoursAdjustment), hourlyRate: round(rate), nightPremium: round(nightExtra),
       sickPaidDays, sickDailyRate: FIXED_MONTHLY_SICK_DAY_PAY, sickPaidAmount, sickDayDeduction,
      overtimePay: round(overtimeExtra), adjustments: round(adjustments),
       offDayPayout, offDayDeduction,
      bonus: round(bonus), fine: round(fine), shortage: round(shortage), executorDeduction: round(executorDeduction),
      dailySectorWageTotal, dailySectorWages,
      loanDeduction, loanDetails, netPay,
       bankPayment: round(bankPayment), accountDate: payment?.accountDate ?? null,
       advancePayment: round(advancePayment), advanceDate: payment?.advanceDate ?? null,
       actualCashPaidDate: payment?.actualCashPaidDate ?? null, transportRate: round(transportRate),
      transportEligibleDays, transportAllowance: round(transportAllowance),
      transportEffectiveMonth: transportChange?.effectiveMonth ?? null,
      mealRate: round(mealRate), mealDays, mealAllowance,
      cashBaseDue, cashCarryIn, actualCashPaid, cashCarryOut,
      vacationDays: employeeVacationDays, vacationPaidHours: round(employeeVacationPaidHours),
      slavaDays: employeeSlavaDays, slavaPaidHours: round(employeeSlavaPaidHours),
      slavaPaidAmount: round(employeeSlavaPaidHours * rate),
      cashPayment, total: row.estimatedPay,
      salaryEffectiveMonth: salaryChange?.effectiveMonth ?? null,
      salarySource: salaryChange ? "istorija promena plate" : contract ? "ugovor" : "profil zaposlenog",
    };
    row.calculation = [
      `Planirano: ${row.plannedHours} h po unetim vremenima smena. Nema poređenja sa standardnim trajanjem tipa smene.`,
      `Obračunato: uneto stvarno vreme ako postoji; u suprotnom planirano vreme, dodatni minuti i umanjenje ranijeg odlaska. Svaka uneta radna smena računa se kao radni dan.`,
      `Godišnji odmor: ${employeeVacationDays} dana; ${fixedMonthly ? `${round(employeeVacationPaidHours)} plaćenih sati po osnovi od ${FIXED_SALARY_HOURS_PER_DAY} h/dan` : "satnica: neplaćeno"}; ne ulazi u odrađene, noćne ili prekovremene sate.`,
      role === "owner" ? `Slava: ${employeeSlavaDays} dana; ${fixedMonthly ? `${round(employeeSlavaPaidHours)} plaćenih sati po osnovi od ${SLAVA_PAID_HOURS} h/dan` : "satnica: neplaćeno"}; ne ulazi u odrađene, noćne ni prekovremene sate.` : "",
      role === "owner" ? `Bolovanje: ${employeeSickDays} dana; ${fixedMonthly ? `${sickPaidDays} plaćenih dana × ${FIXED_MONTHLY_SICK_DAY_PAY} ${rules.currency}/dan = ${sickPaidAmount} ${rules.currency}` : "satnica: neplaćeno"}.` : "",
        `Dnevni prag je ${rules.dailyOvertimeHours} h: sati preko i ispod praga se sabiraju, a zatim međusobno prebijaju. Prikazuje se i obračunava samo neto prekovremeni rad ili neto manjak. Uneti stvarni početak i kraj imaju prednost nad planom.`,
      `Interni noćni period: ${rules.nightStart}–${rules.nightEnd} = ${row.nightHours} h; referentni period: ${rules.legalNightStart ?? "22:00"}–${rules.legalNightEnd ?? "06:00"} = ${row.legalNightHours} h.`,
         `Neto rezultat dnevnih odstupanja: prebijeni prekovremeni ${row.overtimeHours} h; prebijeni manjak ${row.shortfallHours} h${departmentId ? " raspodeljeno po stvarnim satima u izabranom sektoru" : ""}. Detalj po danima prikazuje pojedinačna odstupanja.`,
       fixedMonthly
         ? `Satnica za preračun: mesečna plata ${salaryAmount} ÷ (${FIXED_SALARY_CALENDAR_DAYS} dana × ${FIXED_SALARY_HOURS_PER_DAY} plaćenih sati = ${FIXED_SALARY_HOUR_BASIS} h) = ${round(rate)} ${rules.currency}/h. Smena od 8,5 sati daje 8 plaćenih sati; svaki evidentirani slobodan dan mesečno plaćenog zaposlenog nosi ${FIXED_SALARY_HOURS_PER_DAY} plaćenih sati.`
        : `Satnica je direktno uneta: ${round(rate)} ${rules.currency}/h; mesečna osnovica se ne koristi.`,
      fixedMonthly
          ? `Korekcija mesečne plate prema fondu: (${round(payActualHours)} plaćenih radnih + ${round(paidOffDayHours)} plaćenih slobodnih + ${round(employeeVacationPaidHours)} plaćeni godišnji + ${round(employeeSlavaPaidHours)} plaćena slava + ${round(sickPaidHours)} sati bolovanja − ${monthlyFundHours} ugovoreno) h × ${round(rate)} ${rules.currency}/h = ${round(hoursAdjustment)} ${rules.currency}${rawHoursAdjustment < -Math.max(0, salaryAmount) ? " (odbitak je ograničen na visinu mesečne osnovice)" : ""}.`
           : `Satni obračun: (${round(payActualHours)} plaćenih sati rada) h × ${round(rate)} ${rules.currency}/h = ${round(base)} ${rules.currency}; za bolovanje i druga odsustva nema satnice.`,
       role === "owner" && fixedMonthly ? `Naknada za bolovanje se obračunava odvojeno od korekcije sati: ${sickPaidDays} dana × ${FIXED_MONTHLY_SICK_DAY_PAY} ${rules.currency} = ${sickPaidAmount} ${rules.currency}.` : "",
      `Prekovremeni dodatak: ${round(payOvertimeHours)} h × ${round(rate)} ${rules.currency}/h × ${rules.overtimePremiumPercent}% = ${round(overtimeExtra)} ${rules.currency}; osnovna vrednost tih sati obračunata je kroz satnu korekciju ili satni model.`,
       `Slobodni dani: ${row.offDays} evidentirano; osnovna kvota ${baseOffDayQuota}, primenjena kvota za ${month} ${effectiveQuota}; preko kvote ${row.offDayExcess}.`,
        role === "owner" && offDayPayoutDays > 0
          ? `Isplata za ${offDayPayoutDays} neiskorišćenih slobodnih dana: mesečna plata ${salaryAmount} ÷ ${FIXED_SALARY_WORK_DAYS} × ${offDayPayoutDays} = ${offDayPayout} ${rules.currency}.`
         : role === "owner" && offDayDeductionDays > 0
          ? `Odbitak za ${offDayDeductionDays} dana preko kvote: mesečna plata ${salaryAmount} ÷ ${FIXED_SALARY_WORK_DAYS} × ${offDayDeductionDays} = ${offDayDeduction} ${rules.currency}.`
           : role === "owner" && !fixedMonthly && offDayResolution?.policy !== "pending" && (offDayResolution?.policy === "pay_unused" || offDayResolution?.policy === "deduct_excess")
             ? "Novčana korekcija slobodnih dana se ne primenjuje na satničare."
             : "",
       row.offDayExcess && (!offDayResolution || offDayResolution.policy === "pending") && rules.extraOffDayPolicy === "unpaid"
         ? `Višak je označen kao neplaćen, ali nije automatski pretvoren u novčani odbitak. Izaberite postupak za ovaj mesec ili unesite provereni iznos kao korekciju zarade.`
         : "",
       row.offDayExcess && (!offDayResolution || offDayResolution.policy === "pending") && rules.extraOffDayPolicy === "review"
         ? `Prekoračenje slobodnih dana čeka odluku vlasnika; plata nije automatski menjana.`
         : "",
      role === "owner" ? `Broj taksi vožnji: jedna po zaposlenom i danu kada se smena završava posle 22:00 ili do 06:00 narednog dana, uključujući smenu 22:00–06:00. U obračunskom listu su označeni dani koji ispunjavaju pravilo.` : "",
      role === "owner" && dailySectorWages.length
        ? `Dnevnice sektora: ${dailySectorWages.map(item => `${item.departmentName}: ${item.days} dana × ${item.dailyRate} ${rules.currency} = ${item.amount} ${rules.currency} (${item.dates.join(", ")})`).join("; ")}. Dodato uz redovnu zaradu: ${dailySectorWageTotal} ${rules.currency}.`
        : "",
      role === "owner" ? `Pozajmice: planirani odbitak za ${month} je ${loanDeduction} ${rules.currency}; neto zarada nakon rata je ${netPay} ${rules.currency}. Preostali dug prikazan je po ugovorenom planu otplate.` : "",
       role === "owner" ? `Gotovina: osnovni iznos ${cashBaseDue} ${rules.currency} (neto posle rate − uplata preko računa − akontacija + prevoz) + prenos iz prethodnog meseca ${cashCarryIn} ${rules.currency} = za isplatu ${cashPayment} ${rules.currency}. Obrok korišćen od firme (${mealDays} dana; informativna vrednost ${mealAllowance} ${rules.currency}) nije deo isplate. Stvarno dato na ruke: ${actualCashPaid == null ? "nije uneto" : `${actualCashPaid} ${rules.currency}`}; prenos za sledeći mesec: ${cashCarryOut == null ? "čeka unos stvarne gotovine" : `${cashCarryOut} ${rules.currency}`} (pozitivno = dug zaposlenom, negativno = preplata).` : "",
       role === "owner" ? `PROCENA, nije zvaničan obračun: osnovica ${round(base)} + neto korekcija sati ${round(netHoursAdjustment)} + naknada bolovanja ${sickPaidAmount} − umanjenje redovne vrednosti za bolovanje ${sickDayDeduction} + noćni dodatak ${round(nightExtra)} (${contract?.nightPremiumIncludedInBase ? "već uračunat u osnovnu zaradu po ugovoru" : `interno ${internalPremium}%, referentni minimum ${legalFloor}% primenjen`}) + dodaci/odbitci ${round(adjustments)} + dnevnice po sektorima ${dailySectorWageTotal} + isplata slobodnih dana ${offDayPayout} − odbitak slobodnih dana ${offDayDeduction} = zarada ${row.estimatedPay} ${rules.currency}. Nagrada ${round(bonus)}, kazna ${round(fine)}, manjak ${round(shortage)}, izvršitelj ${round(executorDeduction)}. Rate pozajmica ${loanDeduction}; neto posle rate ${netPay}. Prevoz: ${transportEligibleDays} taksi vožnji × ${round(transportRate)} ${rules.currency}/vožnja = ${round(transportAllowance)} ${rules.currency}, dodaje se gotovini. Obrok korišćen od firme: ${mealDays} dana, informativna vrednost ${round(mealAllowance)} ${rules.currency}; ne ulazi u zaradu ni isplatu. Preko računa ${round(bankPayment)}; gotovina za isplatu ${cashPayment} (${cashBaseDue} + prenos ${cashCarryIn}). Satnica ${round(rate)}. Model: ${fixedMonthly ? "mesečna plata korigovana prema ostvarenom fondu sati" : "satnica × ostvareni sati"}. Nisu uključeni porezi/doprinosi.` : "",
    ].filter(Boolean).join("\n");
    row.days = days;
    return row;
  });
}
export function analytics(month: string, all: Data[], schedule: Data[], rules: Data, role: string, departmentId?: string, employeeId?: string) {
  const [y, m] = month.split("-").map(Number);
  const previous = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const scheduleWithSlava = withSlavaSchedule(all, schedule, `${previous}-01`, `${y}-12-31`, role);
  const rows = monthRows(month, all, scheduleWithSlava, rules, role, departmentId, employeeId);
  const totals = sum(rows), previousTotals = sum(monthRows(previous, all, scheduleWithSlava, rules, role, departmentId, employeeId));
  if (role !== "owner") { delete totals.estimatedPay; delete previousTotals.estimatedPay; }
  const yearly = Array.from({ length: 12 }, (_, i) => {
    const month = `${y}-${String(i + 1).padStart(2, "0")}`;
    const t = sum(monthRows(month, all, scheduleWithSlava, rules, role, departmentId, employeeId));
    if (role !== "owner") delete t.estimatedPay;
    return { month, ...t };
  });
  const departmentTotals = all.filter(r => r.kind === "departments" && (!departmentId || r.id === departmentId)).map(d => {
    const t = sum(monthRows(month, all, scheduleWithSlava, rules, role, d.id, employeeId));
    if (role !== "owner") delete t.estimatedPay;
    return { departmentId: d.id, name: d.name, ...t };
  });
  return { month, rows, totals, previousTotals, yearly, departmentTotals,
      rules: `Sati su u lokalnom vremenu restorana (Europe/Belgrade), uz prelazak ponoći. Planirani sati se računaju neposredno iz unetog početka i završetka smene. Ne poredi se trajanje sa standardnom dužinom tipa smene: zbir sati svih satnih radnih sektora po danu iznad praga ${rules.dailyOvertimeHours} h predstavlja prekovremeni rad, a sati ispod tog praga na odrađenom danu predstavljaju manjak; prekovremeni i manjak se međusobno prebijaju. Stvarno uneti početak i kraj imaju prednost nad planom. Svaka uneta radna smena računa se kao odrađena. Mesečna satnica je osnovna plata ÷ 30 dana ÷ 8 plaćenih sati = plata ÷ ${FIXED_SALARY_HOUR_BASIS}; svaka radna smena nosi obračunate sate umanjene za 0,5 h, a svaki evidentirani slobodan dan mesečno plaćenog zaposlenog nosi ${FIXED_SALARY_HOURS_PER_DAY} plaćenih sati. Slobodni dani su ručno evidentirane ćelije tipa „Slobodan dan”; vlasnik bira postupak po zaposlenom i mesecu samo za zaposlene na mesečnoj plati. Dnevnice iz sektora sa fiksnom dnevnicom se dodaju odvojeno, bez plaćenih, noćnih, prekovremenih ili manjka sati. Kod mesečne plate, godišnji i slava se plaćaju kao ${FIXED_SALARY_HOURS_PER_DAY} sati po danu, a bolovanje kao ${FIXED_MONTHLY_SICK_DAY_PAY} ${rules.currency} po danu. Kod satnice se ne plaćaju bolovanje, slava, godišnji ni druga odsustva. Plaćena odsustva ne ulaze u odrađene, noćne, prekovremene ili taksi sate. Pravila su interna podešavanja vlasnika, ne zakonske norme.` };
}
