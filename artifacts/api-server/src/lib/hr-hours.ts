import type { Data } from "./hr-store";
import { SLAVA_PAID_HOURS, withSlavaSchedule } from "./hr-slava";
import { dailyWageDepartmentForEntry, dailyWageDepartmentsFrom } from "./hr-daily-wage";
import { actualPunchIntervals, closedPunchSpans } from "./hr-attendance-intervals";

export const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export function hoursToMinutes(value: unknown): number {
  const hours = Number(value);
  return Number.isFinite(hours) ? Math.round(hours * 60) : 0;
}
export function formatHourMentions(text: string): string {
  return text.replace(/(-?\d+(?:[.,]\d+)?)\s+(plaćenih sati|sati|sata|sat|h)\b/gi, (_match, raw: string, unit: string) => {
    const value = Number(raw.replace(',', '.'));
    if (!Number.isFinite(value)) return _match;
    const minutes = hoursToMinutes(value);
    const exactHours = minutes / 60;
    let hoursText = exactHours.toLocaleString('sr-Latn-RS', { maximumFractionDigits: 4, minimumFractionDigits: 0 });
    for (let digits = 1; digits <= 4; digits += 1) {
      const candidate = exactHours.toLocaleString('sr-Latn-RS', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
      if (Math.round(Number(candidate.replace(/\./g, '').replace(',', '.')) * 60) === minutes) {
        hoursText = candidate;
        break;
      }
    }
    return unit.toLowerCase() === 'h'
      ? `${hoursText} h (${minutes.toLocaleString('sr-Latn-RS', { maximumFractionDigits: 0 })} min)`
      : `${hoursText} ${unit} (${minutes.toLocaleString('sr-Latn-RS', { maximumFractionDigits: 0 })} min)`;
  });
}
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
function daysInMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}
function employedDaysBetween(employee: Data, fromDate: string, toDate: string) {
  const hireDate = String(employee.hiredAt ?? "");
  const leaveDate = String(employee.leftAt ?? "");
  const start = hireDate && hireDate > fromDate ? hireDate : fromDate;
  const end = leaveDate && leaveDate < toDate ? leaveDate : toDate;
  if (start > end) return 0;
  return Math.floor((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
}
function monthlyQuotaForEmployment(employee: Data, month: string, rules: Data, employeeSchedule: Data[], shifts: Map<string, Data>) {
  const baseQuota = Math.max(0, Math.round(Number(rules.monthlyOffDayQuota ?? 4)));
  const [year, monthNumber] = month.split("-").map(Number);
  const monthStart = `${month}-01`;
  const monthEnd = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
  const employedDays = employedDaysBetween(employee, monthStart, monthEnd);
  const employmentQuota = Math.round(baseQuota * employedDays / daysInMonth(month));
  const absenceDates = new Set(employeeSchedule
    .filter(entry => entry.date.startsWith(month) &&
      (!employee.hiredAt || entry.date >= employee.hiredAt) &&
      (!employee.leftAt || entry.date <= employee.leftAt) &&
      ["sick", "vacation"].includes(String(shifts.get(entry.shiftTypeId)?.category)))
    .map(entry => entry.date));
  const workdayShare = Math.max(0, FIXED_SALARY_WORK_DAYS - absenceDates.size) / FIXED_SALARY_WORK_DAYS;
  return Math.floor(employmentQuota * workdayShare);
}
function effectiveOffDayQuota(employee: Data, targetMonth: string, all: Data[], employeeSchedule: Data[], shifts: Map<string, Data>, rules: Data, fixedMonthly: boolean) {
  const baseQuota = Math.max(0, Math.round(Number(rules.monthlyOffDayQuota ?? 4)));
  if (!fixedMonthly) return baseQuota;
  const hireMonth = String(employee.hiredAt ?? "").slice(0, 7);
  const decisionByMonth = new Map(all
    .filter(r => r.kind === "offDayResolutions" && r.employeeId === employee.id)
    .map(r => [String(r.month), r]));
  const candidateMonths = [
    hireMonth,
    ...employeeSchedule.map(s => String(s.date ?? "").slice(0, 7)),
    ...[...decisionByMonth.keys()],
  ].filter(value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value) &&
    value < targetMonth && (!hireMonth || value >= hireMonth));
  let month = candidateMonths.length ? candidateMonths.sort()[0] : targetMonth;
  let carry = 0;
  while (month < targetMonth) {
    const carryIn = carry;
    const monthlyQuota = Math.max(0, monthlyQuotaForEmployment(employee, month, rules, employeeSchedule, shifts) + carryIn);
    const offDays = offDaysForMonth(employeeSchedule, shifts, month);
    const difference = monthlyQuota - offDays;
    const decision = decisionByMonth.get(month);
    if (decision) {
      if (difference > 0 && decision.policy === "carry_unused") carry = difference;
      else if (difference < 0 && decision.policy === "reduce_next_month") carry = difference;
      else if (decision.policy === "pending" && carryIn > 0) {
        const monthlyBase = monthlyQuotaForEmployment(employee, month, rules, employeeSchedule, shifts);
        carry = Math.max(0, carryIn - Math.max(0, offDays - monthlyBase));
      } else carry = 0;
    } else if (rules.extraOffDayPolicy === "reduce_next_month" && difference < 0) {
      carry = difference;
    } else if (carryIn > 0) {
      // Previously carried days remain available until used; baseline unused days expire unless carried explicitly.
      const monthlyBase = monthlyQuotaForEmployment(employee, month, rules, employeeSchedule, shifts);
      carry = Math.max(0, carryIn - Math.max(0, offDays - monthlyBase));
    } else {
      carry = 0;
    }
    month = nextMonth(month);
  }
  return Math.max(0, monthlyQuotaForEmployment(employee, targetMonth, rules, employeeSchedule, shifts) + carry);
}
function monthRows(month: string, all: Data[], schedule: Data[], rules: Data, role: string, departmentId?: string, employeeId?: string) {
  const [yearNumber, monthNumber] = month.split("-").map(Number);
  const monthStart = `${month}-01`;
  const monthEnd = new Date(Date.UTC(yearNumber, monthNumber, 0)).toISOString().slice(0, 10);
  const employees = all.filter(r => r.kind === "employees" &&
    (r.status !== "former" || !r.leftAt || String(r.leftAt).slice(0, 7) >= month) &&
    (!r.hiredAt || String(r.hiredAt) <= monthEnd) &&
    (!r.leftAt || String(r.leftAt) >= monthStart) &&
    (!departmentId || r.departmentId === departmentId || schedule.some(s => s.employeeId === r.id && s.date.startsWith(month) && (s.departmentId ?? r.departmentId) === departmentId)) &&
    (!employeeId || r.id === employeeId));
  const shifts = new Map(all.filter(r => r.kind === "shiftTypes").map(r => [r.id, r]));
  return employees.map(e => {
    const allEmployeeSchedule = schedule.filter(s => s.employeeId === e.id);
    const employeeSchedule = allEmployeeSchedule.filter(s => !departmentId || (s.departmentId ?? e.departmentId) === departmentId);
    const departmentById = new Map(all.filter(r => r.kind === "departments").map(department => [department.id, department]));
    const dailyWageDepartments = dailyWageDepartmentsFrom(all);
    const dailyWageDepartmentIdForEntry = (entry: Data): string | null => {
      const matchingDepartment = dailyWageDepartmentForEntry(entry, e, dailyWageDepartments, shifts.get(entry.shiftTypeId));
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
    const monthLength = daysInMonth(month);
    const employmentDaysInMonth = employedDaysBetween(e, monthStart, monthEnd);
    const employmentFraction = employmentDaysInMonth / monthLength;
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
        actualStart: s.actualStart, actualEnd: s.actualEnd, plannedHours: dailyWageShift ? 0 : h.planned, actualHours: dailyWageShift ? 0 : h.actual, nightHours: dailyWageShift ? 0 : h.night, legalNightHours: dailyWageShift ? 0 : h.legalNight, nightOverlapHours: dailyWageShift ? 0 : h.nightOverlap,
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
    const proratedMonthlyFundHours = monthlyFundHours * employmentFraction;
    row.monthlyFundHours = fixedMonthly ? round(proratedMonthlyFundHours) : monthlyFundHours;
    row.employmentDaysInMonth = employmentDaysInMonth;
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
    const fundHoursDifference = fixedMonthly ? round(row.paidHours - Number(row.monthlyFundHours ?? 0)) : 0;
    const fundShortfallHours = Math.max(0, -fundHoursDifference);
    row.fundShortfallHours = fixedMonthly ? fundShortfallHours : 0;
    const base = fixedMonthly ? salaryAmount * employmentFraction : payrollHours * rate;
    const rawHoursAdjustment = fixedMonthly ? round((payrollHours - proratedMonthlyFundHours) * rate) : 0;
    const hoursAdjustment = fixedMonthly
      ? Math.max(-Math.max(0, salaryAmount * employmentFraction), Math.min(0, rawHoursAdjustment))
      : 0;
    const internalPremium = Number(rules.nightPremiumPercent ?? 0);
    const legalFloor = Number(rules.legalNightPremiumFloorPercent ?? 0);
    const legalOnlyHours = Math.max(0, row.legalNightHours - internalLegalOverlapHours);
    const internalOnlyHours = Math.max(0, row.nightHours - internalLegalOverlapHours);
    const overlapPremium = rules.applyLegalPremiumFloor ? Math.max(internalPremium, legalFloor) : internalPremium;
    const legalOnlyPremium = rules.applyLegalPremiumFloor ? legalFloor : 0;
    const nightExtra = !fixedMonthly || contract?.nightPremiumIncludedInBase ? 0 : rate / 100 * (
      internalOnlyHours * internalPremium +
      internalLegalOverlapHours * overlapPremium +
      legalOnlyHours * legalOnlyPremium
    );
    // Monthly salary remains the full base; overtime adds its hourly value plus
    // the configured premium. Hourly employees already receive the base value
    // through their paid hours, so only monthly-paid employees get this extra.
    const overtimeBasePay = fixedMonthly ? payOvertimeHours * rate : 0;
    const overtimeExtra = fixedMonthly ? payOvertimeHours * rate * (rules.overtimePremiumPercent / 100) : 0;
    const netHoursAdjustment = hoursAdjustment + overtimeExtra;
    const employeeAdjustments = all.filter(r => r.kind === "adjustments" && r.employeeId === e.id && r.month === month);
    const adjustments = employeeAdjustments.reduce((a, r) => a + Number(r.amount ?? 0), 0);
    const bonus = employeeAdjustments.filter(r => r.adjustmentType === "bonus").reduce((a, r) => a + Math.max(0, Number(r.amount ?? 0)), 0);
    const fine = employeeAdjustments.filter(r => r.adjustmentType === "fine").reduce((a, r) => a + Math.abs(Number(r.amount ?? 0)), 0);
    const shortage = employeeAdjustments.filter(r => r.adjustmentType === "shortage").reduce((a, r) => a + Math.abs(Number(r.amount ?? 0)), 0);
    const executorDeduction = employeeAdjustments.filter(r => r.adjustmentType === "executor").reduce((a, r) => a + Math.abs(Number(r.amount ?? 0)), 0);
    const reckaDeduction = employeeAdjustments.filter(r => r.adjustmentType === "recka").reduce((a, r) => a + Math.abs(Number(r.amount ?? 0)), 0);
    const loanDetails = role === "owner" ? loanScheduleForMonth(all, e.id, month) : [];
    const loanDeduction = round(loanDetails.reduce((total, loan) => total + loan.scheduledInstallment, 0));
    const payment = all.find(r => r.kind === "payrollPayments" && r.employeeId === e.id && r.month === month);
    const bankPayment = Number(payment?.accountAmount ?? 0);
    const advancePayment = Number(payment?.advanceAmount ?? 0);
    const taxiAdvancePayment = Number(payment?.taxiAdvanceAmount ?? 0);
    const salaryTotal = round(base + netHoursAdjustment + overtimeBasePay + sickPaidAmount + nightExtra + adjustments + dailySectorWageTotal + offDayPayout - offDayDeduction - sickDayDeduction);
    const netPay = round(Math.max(0, salaryTotal - loanDeduction));
    const currentCashBaseDue = round(netPay - bankPayment - advancePayment + transportAllowance - taxiAdvancePayment);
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
      payMode: fixedMonthly
        ? employmentDaysInMonth < monthLength
          ? "mesečna plata · srazmerno danima zaposlenja"
          : "mesečna plata · 26 radnih dana + 4 plaćena slobodna dana"
        : "direktno uneta satnica",
      basePay: round(base), monthlySalary: round(salaryAmount), employmentDaysInMonth, hoursAdjustment: round(hoursAdjustment), netHoursAdjustment: round(netHoursAdjustment), hourlyRate: round(rate), nightPremium: round(nightExtra),
       sickPaidDays, sickDailyRate: FIXED_MONTHLY_SICK_DAY_PAY, sickPaidAmount, sickDayDeduction,
      overtimeBasePay: round(overtimeBasePay), overtimePay: round(overtimeExtra), adjustments: round(adjustments),
       offDayPayout, offDayDeduction,
        bonus: round(bonus), fine: round(fine), shortage: round(shortage), reckaDeduction: round(reckaDeduction), executorDeduction: round(executorDeduction),
      dailySectorWageTotal, dailySectorWages,
      loanDeduction, loanDetails, netPay,
       bankPayment: round(bankPayment), accountDate: payment?.accountDate ?? null,
       advancePayment: round(advancePayment), advanceDate: payment?.advanceDate ?? null,
        taxiAdvancePayment: round(taxiAdvancePayment), taxiAdvanceDate: payment?.taxiAdvanceDate ?? null,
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
      `Godišnji odmor: ${employeeVacationDays} dana; ne ulazi u odrađene, noćne ili prekovremene sate.`,
      role === "owner" ? `Slava: ${employeeSlavaDays} dana; ne ulazi u odrađene, noćne ni prekovremene sate.` : "",
      role === "owner" ? `Bolovanje: ${employeeSickDays} dana; ${fixedMonthly ? `${sickPaidDays} plaćenih dana × ${FIXED_MONTHLY_SICK_DAY_PAY} ${rules.currency}/dan = ${sickPaidAmount} ${rules.currency}` : "satnica: neplaćeno"}.` : "",
        `Dnevni prag je ${rules.dailyOvertimeHours} h: sati preko i ispod praga se sabiraju i međusobno prebijaju. Prekovremeni sati se mesečno plaćenima obračunavaju po satnici uz dodatak za prekovremeni; noćni rad donosi zaseban dodatak. Uneti stvarni početak i kraj imaju prednost nad planom.`,
      `Interni noćni period: ${rules.nightStart}–${rules.nightEnd} = ${row.nightHours} h; referentni period: ${rules.legalNightStart ?? "22:00"}–${rules.legalNightEnd ?? "06:00"} = ${row.legalNightHours} h.`,
         `Neto rezultat dnevnih odstupanja: prebijeni prekovremeni ${Math.max(0, netThresholdHours)} h; prebijeni manjak ${Math.max(0, -netThresholdHours)} h${departmentId ? " raspodeljeno po stvarnim satima u izabranom sektoru" : ""}. Detalj po danima prikazuje pojedinačna odstupanja.`,
       fixedMonthly
          ? `Satnica za preračun: mesečna plata ${salaryAmount} ÷ ${FIXED_SALARY_HOUR_BASIS} = ${round(rate)} ${rules.currency}/h; interni obračun koristi mesečni fond i unete smene.`
        : `Satnica je direktno uneta: ${round(rate)} ${rules.currency}/h; mesečna osnovica se ne koristi.`,
      fixedMonthly
          ? `${fundHoursDifference < 0 ? `Manjak prema fondu: ${fundShortfallHours} h` : "Nema manjka prema fondu"}. Odbitak za manjak je uključen u minuse obračuna${rawHoursAdjustment < -Math.max(0, salaryAmount * employmentFraction) ? " (odbitak je ograničen na visinu osnovice za ovaj period)" : ""}; višak fonda se ne isplaćuje zasebno.`
            : `Satni obračun prema unetoj satnici: ${round(base)} ${rules.currency}; za bolovanje i druga odsustva nema satnice.`,
      fixedMonthly && employmentDaysInMonth < monthLength
        ? `Radni odnos traje ${employmentDaysInMonth}/${monthLength} kalendarskih dana; mesečni fond je srazmerno umanjen na ${row.monthlyFundHours} h, a osnovica na ${round(salaryAmount * employmentFraction)} ${rules.currency}.`
        : "",
        role === "owner" && fixedMonthly ? `Naknada za bolovanje se obračunava odvojeno od manjka prema fondu: ${sickPaidDays} dana × ${FIXED_MONTHLY_SICK_DAY_PAY} ${rules.currency} = ${sickPaidAmount} ${rules.currency}.` : "",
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
       role === "owner" ? `Gotovina: osnovni iznos ${cashBaseDue} ${rules.currency} (neto posle rate − uplata preko računa − obična akontacija + prevoz − akontacija za taksi) + prenos iz prethodnog meseca ${cashCarryIn} ${rules.currency} = za isplatu ${cashPayment} ${rules.currency}. Obrok korišćen od firme (${mealDays} dana; informativna vrednost ${mealAllowance} ${rules.currency}) nije deo isplate. Stvarno dato na ruke: ${actualCashPaid == null ? "nije uneto" : `${actualCashPaid} ${rules.currency}`}; prenos za sledeći mesec: ${cashCarryOut == null ? "čeka unos stvarne gotovine" : `${cashCarryOut} ${rules.currency}`} (pozitivno = dug zaposlenom, negativno = preplata).` : "",
       role === "owner" ? `PROCENA, nije zvaničan obračun: osnovica ${round(base)} + vrednost prekovremenog rada ${round(overtimeBasePay)} + bonus za prekovremeni ${round(overtimeExtra)} + naknada bolovanja ${sickPaidAmount} − manjak sati prema fondu ${round(Math.abs(hoursAdjustment))} − umanjenje redovne vrednosti za bolovanje ${sickDayDeduction} + noćni bonus ${round(nightExtra)} (${contract?.nightPremiumIncludedInBase ? "već uračunat u osnovnu zaradu po ugovoru" : `interno ${internalPremium}%, referentni minimum ${legalFloor}% primenjen`}) + dodaci/odbitci ${round(adjustments)} + dnevnice po sektorima ${dailySectorWageTotal} + isplata slobodnih dana ${offDayPayout} − odbitak slobodnih dana ${offDayDeduction} = zarada ${row.estimatedPay} ${rules.currency}. Nagrada ${round(bonus)}, kazna ${round(fine)}, manjak robe ${round(shortage)}, Recka ${round(reckaDeduction)}, izvršitelj ${round(executorDeduction)}. Rate pozajmica ${loanDeduction}; neto posle rate ${netPay}. Prevoz: ${transportEligibleDays} taksi vožnji × ${round(transportRate)} ${rules.currency}/vožnja = ${round(transportAllowance)} ${rules.currency}, dodaje se gotovini. Obrok korišćen od firme: ${mealDays} dana, informativna vrednost ${round(mealAllowance)} ${rules.currency}; ne ulazi u zaradu ni isplatu. Preko računa ${round(bankPayment)}; gotovina za isplatu ${cashPayment} (${cashBaseDue} + prenos ${cashCarryIn}). Satnica ${round(rate)}. Model: ${fixedMonthly ? "osnovica mesečne plate; manjak fonda se odbija, višak fonda bez dnevnog prekovremenog se ne isplaćuje" : "satnica × ostvareni sati"}. Nisu uključeni porezi/doprinosi.` : "",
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
    rules: `Sati su u lokalnom vremenu restorana (Europe/Belgrade), uz prelazak ponoći. Planirani sati se računaju neposredno iz unetog početka i završetka smene. Ne poredi se trajanje sa standardnom dužinom tipa smene: zbir sati svih satnih radnih sektora po danu iznad praga ${rules.dailyOvertimeHours} h predstavlja prekovremeni rad, a sati ispod tog praga na odrađenom danu predstavljaju manjak; prekovremeni i manjak se međusobno prebijaju. Stvarno uneti početak i kraj imaju prednost nad planom. Svaka uneta radna smena računa se kao odrađena. Satnica mesečne plate se interno izvodi iz osnovice po modelu 30 × 8 = ${FIXED_SALARY_HOUR_BASIS}; izveštaji prikazuju planirane i odrađene sate. Slobodni dani su ručno evidentirane ćelije tipa „Slobodan dan”; vlasnik bira postupak po zaposlenom i mesecu samo za zaposlene na mesečnoj plati. Dnevnice iz sektora sa fiksnom dnevnicom se dodaju odvojeno, bez obračuna radnih, noćnih, prekovremenih ili manjka sati. Kod mesečne plate se godišnji odmor i slava obračunavaju prema internim pravilima, a bolovanje kao ${FIXED_MONTHLY_SICK_DAY_PAY} ${rules.currency} po danu. Kod satnice se bolovanje, slava, godišnji i druga odsustva ne plaćaju. Pravila su interna podešavanja vlasnika, ne zakonske norme.` };
}

function monthsBetween(fromDate: string, toDate: string): string[] {
  const [startYear, startMonth] = fromDate.slice(0, 7).split("-").map(Number);
  const [endYear, endMonth] = toDate.slice(0, 7).split("-").map(Number);
  const months: string[] = [];
  let year = startYear, month = startMonth;
  while (year < endYear || year === endYear && month <= endMonth) {
    months.push(`${year}-${String(month).padStart(2, "0")}`);
    month++;
    if (month > 12) { month = 1; year++; }
  }
  return months;
}

function daysIncludedInMonth(month: string, fromDate: string, toDate: string): number {
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const first = Math.max(1, fromDate.slice(0, 7) === month ? Number(fromDate.slice(8, 10)) : 1);
  const last = Math.min(lastDay, toDate.slice(0, 7) === month ? Number(toDate.slice(8, 10)) : lastDay);
  return Math.max(0, last - first + 1);
}

function employedDaysInSelectedMonth(employee: Data, month: string, fromDate: string, toDate: string) {
  const monthLength = daysInMonth(month);
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(monthLength).padStart(2, "0")}`;
  const start = fromDate > monthStart ? fromDate : monthStart;
  const end = toDate < monthEnd ? toDate : monthEnd;
  return employedDaysBetween(employee, start, end);
}

export function analyticsDateRange(
  fromDate: string,
  toDate: string,
  all: Data[],
  storedSchedule: Data[],
  rules: Data,
  role: string,
  departmentId?: string,
  employeeId?: string,
) {
  const months = monthsBetween(fromDate, toDate);
  const fullSchedule = withSlavaSchedule(all, storedSchedule, fromDate, toDate, role);
  const reports = months.map(month => ({
    month,
    rows: monthRows(month, all, fullSchedule, rules, role, departmentId, employeeId),
  }));
  const employeeIds = [...new Set(reports.flatMap(report => report.rows.map(row => String(row.employeeId))))];
  const employees = new Map(all.filter(record => record.kind === "employees").map(record => [record.id, record]));
  const rows = employeeIds.map(employeeIdForRow => {
    const monthRowsForEmployee = reports.flatMap(report => {
      const row = report.rows.find(item => item.employeeId === employeeIdForRow);
      return row ? [{ month: report.month, row }] : [];
    });
    const source = monthRowsForEmployee[0]?.row;
    if (!source) return null;
    const employee = employees.get(employeeIdForRow);
    const days = monthRowsForEmployee.flatMap(item => (item.row.days ?? []).filter((day: Data) => day.date >= fromDate && day.date <= toDate))
      .sort((a: Data, b: Data) => String(a.date).localeCompare(String(b.date)) || String(a.scheduleEntryId).localeCompare(String(b.scheduleEntryId)));
    const datesFor = (category: string) => new Set(days.filter((day: Data) => day.category === category).map((day: Data) => day.date));
    const sumDay = (key: string) => round(days.reduce((total: number, day: Data) => total + Number(day[key] ?? 0), 0));
    const workDates = datesFor("work");
    const offDates = datesFor("off");
    const vacationDates = datesFor("vacation");
    const sickDates = datesFor("sick");
    const otherDates = datesFor("other");
    const slavaDates = datesFor("slava");
    const rawOvertime = sumDay("overtimeHours");
    const rawShortfall = sumDay("shortfallHours");
    const netThresholdHours = round(rawOvertime - rawShortfall);
    let quota = 0;
    for (const item of monthRowsForEmployee) {
      const monthLength = new Date(Date.UTC(Number(item.month.slice(0, 4)), Number(item.month.slice(5, 7)), 0)).getUTCDate();
      quota += Number(item.row.offDayQuota ?? 0) * daysIncludedInMonth(item.month, fromDate, toDate) / monthLength;
    }
    const monthlyFundHours = round(monthRowsForEmployee.reduce((total, item) => {
      const b = item.row.payBreakdown as Data | null;
      if (!String(b?.payMode ?? "").startsWith("mesečna")) return total;
      const fund = Number(employee?.monthlyHours) > 0 ? Number(employee?.monthlyHours) : FIXED_SALARY_HOUR_BASIS;
      return total + fund * employedDaysInSelectedMonth(employee ?? {}, item.month, fromDate, toDate) / daysInMonth(item.month);
    }, 0));
    const selectedPaidHours = sumDay("paidHours");
    const hasFixedMonthlyPay = monthRowsForEmployee.some(item =>
      String((item.row.payBreakdown as Data | null)?.payMode ?? "").startsWith("mesečna"),
    );
    const monthlyFundShortfallHours = hasFixedMonthlyPay
      ? round(monthRowsForEmployee.reduce((total, item) => {
        const b = item.row.payBreakdown as Data | null;
        if (!String(b?.payMode ?? "").startsWith("mesečna")) return total;
        const selectedPaid = (item.row.days ?? []).filter((day: Data) => day.date >= fromDate && day.date <= toDate)
          .reduce((sum: number, day: Data) => sum + Number(day.paidHours ?? 0), 0);
        const fund = Number(employee?.monthlyHours) > 0 ? Number(employee?.monthlyHours) : FIXED_SALARY_HOUR_BASIS;
        const proratedFund = fund * employedDaysInSelectedMonth(employee ?? {}, item.month, fromDate, toDate) / daysInMonth(item.month);
        return total + Math.max(0, proratedFund - selectedPaid);
      }, 0))
      : 0;
    const row: Data = {
      ...source,
      plannedHours: sumDay("plannedHours"),
      paidHours: selectedPaidHours,
      actualHours: sumDay("actualHours"),
      nightHours: sumDay("nightHours"),
      legalNightHours: sumDay("legalNightHours"),
      overtimeHours: Math.max(0, netThresholdHours),
      shortfallHours: Math.max(0, -netThresholdHours),
      workDays: workDates.size,
      offDays: offDates.size,
      offDayQuota: Math.round(quota),
      monthlyFundHours,
      fundShortfallHours: monthlyFundShortfallHours,
      employmentDaysInMonth: monthRowsForEmployee.reduce(
        (total, item) => total + employedDaysInSelectedMonth(employee ?? {}, item.month, fromDate, toDate), 0,
      ),
      offDayExcess: Math.max(0, offDates.size - Math.round(quota)),
      vacationDays: vacationDates.size,
      vacationPaidHours: round(days.filter((day: Data) => day.category === "vacation").reduce((total: number, day: Data) => total + Number(day.paidHours ?? 0), 0)),
      sickDays: sickDates.size,
      otherDays: otherDates.size,
      slavaDays: slavaDates.size,
      slavaPaidHours: round(days.filter((day: Data) => day.category === "slava").reduce((total: number, day: Data) => total + Number(day.paidHours ?? 0), 0)),
      dailySectorWageTotal: 0,
      estimatedPay: null,
      days,
    };
    const latest = monthRowsForEmployee.at(-1)?.row;
    row.leaveRemaining = latest?.leaveRemaining ?? null;
    row.calculation = `Period ${fromDate}–${toDate}. Obuhvaćeni su samo smenski unosi u ovom intervalu. Prekovremeni i manjak po dnevnom pragu su prebijeni u okviru izabranog perioda. Kod mesečne plate prikazuje se manjak sati prema srazmernom fondu i odbija od osnovice; višak fonda se ne isplaćuje zasebno, a prekovremeni i noćni rad donose samo dodatak preko osnovice. Mesečne korekcije i isplate bez sopstvenog datuma uključuju se samo kada je izabran ceo mesec.`;

    if (role !== "owner" || !monthRowsForEmployee.some(item => item.row.payBreakdown)) {
      row.payBreakdown = null;
      return row;
    }
    if (departmentId && employee?.departmentId !== departmentId) {
      row.estimatedPay = null;
      row.payBreakdown = null;
      return row;
    }
    let basePay = 0, hoursAdjustment = 0, sickPaidAmount = 0, sickDayDeduction = 0;
    let nightPremium = 0, overtimeBasePay = 0, overtimePremium = 0, transportAllowance = 0, mealAllowance = 0, dailySectorWageTotal = 0;
    let adjustments = 0, bonus = 0, fine = 0, shortage = 0, reckaDeduction = 0, executorDeduction = 0;
    let offDayPayout = 0, offDayDeduction = 0, loanDeduction = 0, bankPayment = 0, advancePayment = 0, taxiAdvancePayment = 0;
    let cashCarryIn = 0, actualCashPaid = 0, hasActualCashPaid = false;
    let transportEligibleDays = 0, mealDays = 0, slavaPaidAmount = 0, sickPaidDays = 0;
    let rateWeightedTotal = 0, rateWeightHours = 0;
    const dailyWageGroups = new Map<string, Data>();
    const loanDetails: Data[] = [];
    const selectedAccountDates: string[] = [], selectedAdvanceDates: string[] = [], selectedTaxiAdvanceDates: string[] = [], selectedCashDates: string[] = [];
    for (const item of monthRowsForEmployee) {
      const b = item.row.payBreakdown as Data | null;
      if (!b) continue;
      const selectedDays = (item.row.days ?? []).filter((day: Data) => day.date >= fromDate && day.date <= toDate);
      const includedDays = daysIncludedInMonth(item.month, fromDate, toDate);
      const monthLength = daysInMonth(item.month);
      const employmentFraction = employedDaysInSelectedMonth(employee ?? {}, item.month, fromDate, toDate) / monthLength;
      const selectedPaidHours = selectedDays.reduce((total: number, day: Data) => total + Number(day.paidHours ?? 0), 0);
      const fixedMonthly = String(b.payMode ?? "").startsWith("mesečna");
      const monthlySalary = Number(b.monthlySalary ?? b.basePay ?? 0);
      const rate = fixedMonthly ? monthlySalary / FIXED_SALARY_HOUR_BASIS : Number(b.hourlyRate ?? 0);
      if (fixedMonthly) {
        const monthOvertimeHours = Math.max(0, round(
          selectedDays.reduce((total: number, day: Data) => total + Number(day.overtimeHours ?? 0), 0) -
          selectedDays.reduce((total: number, day: Data) => total + Number(day.shortfallHours ?? 0), 0),
        ));
        overtimeBasePay += round(monthOvertimeHours * rate);
        overtimePremium += round(monthOvertimeHours * rate * Number(rules.overtimePremiumPercent ?? 0) / 100);
      }
      rateWeightedTotal += rate * selectedPaidHours;
      rateWeightHours += selectedPaidHours;
      if (fixedMonthly) {
        const fundHours = Number(employee?.monthlyHours) > 0 ? Number(employee?.monthlyHours) : FIXED_SALARY_HOUR_BASIS;
        basePay += round(monthlySalary * employmentFraction);
         const rawHoursAdjustment = round((selectedPaidHours - fundHours * employmentFraction) * rate);
         hoursAdjustment += Math.max(-monthlySalary * employmentFraction, Math.min(0, rawHoursAdjustment));
      } else {
        basePay += round(selectedPaidHours * rate);
      }
      const selectedSickDays = new Set(selectedDays.filter((day: Data) => day.category === "sick").map((day: Data) => day.date)).size;
      if (fixedMonthly) sickPaidDays += selectedSickDays;
      sickPaidAmount += fixedMonthly ? selectedSickDays * Number(b.sickDailyRate ?? FIXED_MONTHLY_SICK_DAY_PAY) : 0;
      sickDayDeduction += fixedMonthly && Number(b.sickPaidDays ?? 0) > 0
        ? Number(b.sickDayDeduction ?? 0) / Number(b.sickPaidDays) * selectedSickDays : 0;
      const internalNight = selectedDays.reduce((total: number, day: Data) => total + Number(day.nightHours ?? 0), 0);
      const legalNight = selectedDays.reduce((total: number, day: Data) => total + Number(day.legalNightHours ?? 0), 0);
      const overlapNight = selectedDays.reduce((total: number, day: Data) => total + Number(day.nightOverlapHours ?? 0), 0);
      const internalOnly = Math.max(0, internalNight - overlapNight);
      const legalOnly = Math.max(0, legalNight - overlapNight);
      const internalPremium = Number(rules.nightPremiumPercent ?? 0);
      const legalFloor = Number(rules.legalNightPremiumFloorPercent ?? 0);
      const overlapPremium = rules.applyLegalPremiumFloor ? Math.max(internalPremium, legalFloor) : internalPremium;
      const legalOnlyPremium = rules.applyLegalPremiumFloor ? legalFloor : 0;
      if (fixedMonthly) {
        nightPremium += round(rate / 100 * (internalOnly * internalPremium + overlapNight * overlapPremium + legalOnly * legalOnlyPremium));
      }
      const selectedTaxiDates = new Set(selectedDays.filter((day: Data) => day.taxiRideEligible === true).map((day: Data) => day.date));
      transportEligibleDays += selectedTaxiDates.size;
      transportAllowance += round(selectedTaxiDates.size * Number(b.transportRate ?? 0));
      const selectedWorkDays = new Set(selectedDays.filter((day: Data) => day.category === "work").map((day: Data) => day.date)).size;
      const selectedMealDays = Number(b.mealDays ?? 0) > 0 ? selectedWorkDays : 0;
      mealDays += selectedMealDays;
      mealAllowance += round(selectedMealDays * Number(b.mealRate ?? 0));
      for (const sector of (b.dailySectorWages ?? []) as Data[]) {
        const dates = (sector.dates ?? []).filter((date: string) => date >= fromDate && date <= toDate);
        if (dates.length === 0) continue;
        const key = `${sector.departmentId}|${sector.dailyRate}`;
        const current = dailyWageGroups.get(key) ?? { ...sector, dates: [], days: 0, amount: 0 };
        current.dates = [...new Set([...(current.dates as string[]), ...dates])].sort();
        current.days = (current.dates as string[]).length;
        current.amount = round(Number(current.days) * Number(current.dailyRate));
        dailyWageGroups.set(key, current);
      }
      const monthIsComplete = includedDays === monthLength;
      if (monthIsComplete) {
        adjustments += Number(b.adjustments ?? 0);
        bonus += Number(b.bonus ?? 0);
        fine += Number(b.fine ?? 0);
        shortage += Number(b.shortage ?? 0);
        reckaDeduction += Number(b.reckaDeduction ?? 0);
        executorDeduction += Number(b.executorDeduction ?? 0);
        offDayPayout += Number(b.offDayPayout ?? 0);
        offDayDeduction += Number(b.offDayDeduction ?? 0);
        loanDeduction += Number(b.loanDeduction ?? 0);
        cashCarryIn += Number(b.cashCarryIn ?? 0);
        loanDetails.push(...(b.loanDetails ?? []));
      }
      const dateInPeriod = (date: unknown) => typeof date === "string" && date >= fromDate && date <= toDate;
      if (dateInPeriod(b.accountDate) || monthIsComplete && !b.accountDate) {
        bankPayment += Number(b.bankPayment ?? 0);
        if (dateInPeriod(b.accountDate)) selectedAccountDates.push(String(b.accountDate));
      }
      if (dateInPeriod(b.advanceDate) || monthIsComplete && !b.advanceDate) {
        advancePayment += Number(b.advancePayment ?? 0);
        if (dateInPeriod(b.advanceDate)) selectedAdvanceDates.push(String(b.advanceDate));
      }
      if (dateInPeriod(b.taxiAdvanceDate) || monthIsComplete && !b.taxiAdvanceDate) {
        taxiAdvancePayment += Number(b.taxiAdvancePayment ?? 0);
        if (dateInPeriod(b.taxiAdvanceDate)) selectedTaxiAdvanceDates.push(String(b.taxiAdvanceDate));
      }
      if (b.actualCashPaid != null && (dateInPeriod(b.actualCashPaidDate) || monthIsComplete && !b.actualCashPaidDate)) {
        actualCashPaid += Number(b.actualCashPaid);
        hasActualCashPaid = true;
        if (dateInPeriod(b.actualCashPaidDate)) selectedCashDates.push(String(b.actualCashPaidDate));
      }
      slavaPaidAmount += selectedDays.filter((day: Data) => day.category === "slava")
        .reduce((total: number, day: Data) => total + Number(day.paidHours ?? 0) * rate, 0);
    }
    const dailySectorWages = [...dailyWageGroups.values()];
    dailySectorWageTotal = round(dailySectorWages.reduce((total, sector) => total + Number(sector.amount ?? 0), 0));
    const periodRate = rateWeightHours > 0 ? rateWeightedTotal / rateWeightHours :
      Number((monthRowsForEmployee.at(-1)?.row.payBreakdown as Data | null)?.hourlyRate ?? 0);
    const overtimePay = round(overtimePremium);
    const netHoursAdjustment = round(hoursAdjustment + overtimePay);
    const salaryTotal = round(basePay + netHoursAdjustment + overtimeBasePay + sickPaidAmount - sickDayDeduction + nightPremium + adjustments + dailySectorWageTotal + offDayPayout - offDayDeduction);
    const netPay = round(Math.max(0, salaryTotal - loanDeduction));
    const cashBaseDue = round(netPay - bankPayment - advancePayment + transportAllowance - taxiAdvancePayment);
    const cashCarryOutValue = hasActualCashPaid ? round(cashBaseDue + cashCarryIn - actualCashPaid) : null;
    row.estimatedPay = round(salaryTotal);
    row.dailySectorWageTotal = dailySectorWageTotal;
    row.payBreakdown = {
      ...monthRowsForEmployee.at(-1)?.row.payBreakdown,
      basePay: round(basePay),
      monthlySalary: round(monthRowsForEmployee.reduce((total, item) => {
        const b = item.row.payBreakdown as Data | null;
        return total + Number(b?.monthlySalary ?? b?.basePay ?? 0);
      }, 0)),
      employmentDaysInMonth: row.employmentDaysInMonth,
      hoursAdjustment: round(hoursAdjustment),
      netHoursAdjustment: round(netHoursAdjustment),
      hourlyRate: round(periodRate),
      nightPremium: round(nightPremium),
      overtimeBasePay: round(overtimeBasePay),
      overtimePay: round(overtimePay),
      adjustments: round(adjustments),
      bonus: round(bonus),
      fine: round(fine),
      shortage: round(shortage),
      reckaDeduction: round(reckaDeduction),
      executorDeduction: round(executorDeduction),
      offDayPayout: round(offDayPayout),
      offDayDeduction: round(offDayDeduction),
      dailySectorWageTotal,
      dailySectorWages,
      loanDeduction: round(loanDeduction),
      loanDetails,
      netPay,
      sickPaidDays,
      sickPaidAmount: round(sickPaidAmount),
      sickDayDeduction: round(sickDayDeduction),
      transportEligibleDays,
      transportAllowance: round(transportAllowance),
      mealDays,
      mealAllowance: round(mealAllowance),
      bankPayment: round(bankPayment),
      accountDate: selectedAccountDates.length === 1 ? selectedAccountDates[0] : null,
      advancePayment: round(advancePayment),
      advanceDate: selectedAdvanceDates.length === 1 ? selectedAdvanceDates[0] : null,
      taxiAdvancePayment: round(taxiAdvancePayment),
      taxiAdvanceDate: selectedTaxiAdvanceDates.length === 1 ? selectedTaxiAdvanceDates[0] : null,
      actualCashPaid: hasActualCashPaid ? round(actualCashPaid) : null,
      actualCashPaidDate: selectedCashDates.length === 1 ? selectedCashDates[0] : null,
      cashBaseDue,
      cashCarryIn: round(cashCarryIn),
      cashPayment: round(Math.max(0, cashBaseDue + cashCarryIn)),
      cashCarryOut: cashCarryOutValue,
      total: round(salaryTotal),
      slavaDays: slavaDates.size,
      slavaPaidHours: row.slavaPaidHours,
      slavaPaidAmount: round(slavaPaidAmount),
      vacationDays: vacationDates.size,
      vacationPaidHours: row.vacationPaidHours,
    };
    row.calculation += ` Procena za period: ${row.payBreakdown.payMode}; mesečne stavke su raspoređene samo za cele mesece u izabranom opsegu.`;
    return row;
  }).filter((row): row is Data => Boolean(row));
  const totals = sum(rows);
  if (role !== "owner") delete totals.estimatedPay;
  const departments = all.filter(record => record.kind === "departments" && (!departmentId || record.id === departmentId));
  const departmentTotals = departments.map(department => {
    const group = rows.filter(row => row.departmentId === department.id);
    const result = sum(group);
    if (role !== "owner") delete result.estimatedPay;
    return { departmentId: department.id, name: department.name, ...result };
  });
  return {
    month: fromDate.slice(0, 7),
    rows,
    totals,
    previousTotals: sum([]),
    yearly: [],
    departmentTotals,
    rules: `Izabrani period ${fromDate}–${toDate}. Sati, odsustva, dnevnice i procena zarade računaju se samo iz datuma u opsegu. Mesečni iznos osnovice i fonda sati raspodeljeni su po izabranim kalendarskim danima. Mesečne korekcije, pozajmice i isplate bez datuma ulaze samo za mesece obuhvaćene u celosti. Obrok je informativan i ne ulazi u isplatu. Ostala obračunska pravila su ista kao u mesečnom izveštaju.`,
  };
}
