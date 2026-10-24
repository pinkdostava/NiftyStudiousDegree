import type { Data } from "./hr-store";

export const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export function minutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}
export function duration(start: string, end: string): number {
  const a = minutes(start), b = minutes(end);
  return b > a ? b - a : b + 1440 - a;
}
export function interval(e: Data, actual = false): [number, number] | null {
  const a = actual ? e.actualStart : e.plannedStart;
  const b = actual ? e.actualEnd : e.plannedEnd;
  if (!a || !b) return null;
  const base = Date.parse(`${e.date}T00:00:00Z`) / 60000;
  const extra = actual ? 0 : Number(e.extraPlannedMinutes ?? 0);
  return [base + minutes(a), base + minutes(a) + duration(a, b) + extra];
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
  if (shift.category !== "work") return { planned: 0, actual: 0, night: 0, legalNight: 0, nightOverlap: 0, breakMinutes: 0, actualEntered: false };
  const extraPlannedMinutes = Number(e.extraPlannedMinutes ?? 0);
  const planned = (duration(e.plannedStart, e.plannedEnd) - e.breakMinutes + extraPlannedMinutes) / 60;
  const actualEntered = Boolean(e.actualStart && e.actualEnd);
  const countedStart = actualEntered ? e.actualStart : e.plannedStart;
  const countedEnd = actualEntered ? e.actualEnd : e.plannedEnd;
  const countedExtraMinutes = actualEntered ? 0 : extraPlannedMinutes;
  const span = duration(countedStart, countedEnd) + countedExtraMinutes;
  const breakMinutes = actualEntered ? (e.actualBreakMinutes ?? e.breakMinutes) : e.breakMinutes;
  const nightMinutes = nightMinutesInSpan(countedStart, span, rules.nightStart, rules.nightEnd);
  const legalNightMinutes = nightMinutesInSpan(countedStart, span, rules.legalNightStart ?? "22:00", rules.legalNightEnd ?? "06:00");
  const overlapMinutes = nightWindowOverlapMinutes(countedStart, span, rules.nightStart, rules.nightEnd, rules.legalNightStart ?? "22:00", rules.legalNightEnd ?? "06:00");
  // Break placement is unknown; allocate break pro-rata between night and day.
  return { planned: round(planned), actual: round((span - breakMinutes) / 60),
    night: round(nightMinutes * (span - breakMinutes) / span / 60),
    legalNight: round(legalNightMinutes * (span - breakMinutes) / span / 60),
    nightOverlap: round(overlapMinutes * (span - breakMinutes) / span / 60), breakMinutes, actualEntered,
    countedStart, countedEnd, countedExtraMinutes, hoursSource: actualEntered ? "stvarno" : "plan" };
}
const metricKeys = ["plannedHours", "plannedExtraHours", "actualHours", "nightHours", "legalNightHours", "overtimeHours", "workDays", "offDays", "offDayExcess", "vacationDays", "sickDays", "otherDays", "estimatedPay"];
function sum(rows: Data[]) {
  const out: Data = { employees: rows.length };
  for (const key of metricKeys) out[key] = round(rows.reduce((a, r) => a + (r[key] ?? 0), 0));
  return out;
}
function employeeRoles(e: Data): Data[] {
  return Array.isArray(e.roleAssignments) && e.roleAssignments.length
    ? e.roleAssignments
    : [{ id: `legacy:${e.departmentId}:${e.positionId ?? ""}`, departmentId: e.departmentId,
        positionId: e.positionId ?? "", payMode: e.payMode ?? (e.salary > 0 ? "fixed_monthly" : "hourly"),
        salary: e.salary ?? 0, hourlyRate: e.hourlyRate ?? 0 }];
}
function scheduleRoleId(s: Data, e: Data, roles: Data[]) {
  if (s.roleAssignmentId && roles.some(r => r.id === s.roleAssignmentId)) return s.roleAssignmentId;
  const departmentId = s.departmentId ?? e.departmentId;
  return roles.find(r => r.departmentId === departmentId && r.positionId === (e.positionId ?? ""))?.id
    ?? roles.find(r => r.departmentId === departmentId)?.id ?? roles[0]?.id;
}
function monthRows(month: string, all: Data[], schedule: Data[], rules: Data, role: string, departmentId?: string, employeeId?: string) {
  const employees = all.filter(r => r.kind === "employees" &&
    (!departmentId || employeeRoles(r).some(a => a.departmentId === departmentId) ||
      schedule.some(s => s.employeeId === r.id && s.date.startsWith(month) && (s.departmentId ?? r.departmentId) === departmentId)) &&
    (!employeeId || r.id === employeeId));
  const shifts = new Map(all.filter(r => r.kind === "shiftTypes").map(r => [r.id, r]));
  return employees.map(e => {
    const allEmployeeSchedule = schedule.filter(s => s.employeeId === e.id);
    const employeeSchedule = allEmployeeSchedule.filter(s => !departmentId || (s.departmentId ?? e.departmentId) === departmentId);
    const dayCount = (period: string) => allEmployeeSchedule.filter(s => s.date.startsWith(period) && shifts.get(s.shiftTypeId)?.category === "off").length;
    const quota = Number(rules.monthlyOffDayQuota ?? 4);
    let effectiveQuota = quota;
    if (rules.extraOffDayPolicy === "reduce_next_month") {
      const [year, monthNumber] = month.split("-").map(Number);
      const previousMonth = new Date(Date.UTC(year, monthNumber - 2, 1)).toISOString().slice(0, 7);
      const twoMonthsAgo = new Date(Date.UTC(year, monthNumber - 3, 1)).toISOString().slice(0, 7);
      const previousQuota = Math.max(0, quota - Math.max(0, dayCount(twoMonthsAgo) - quota));
      const previousExcess = Math.max(0, dayCount(previousMonth) - previousQuota);
      effectiveQuota = Math.max(0, quota - previousExcess);
    }
    const days: Data[] = [];
    const roleAssignments = employeeRoles(e);
    const roleStats = new Map<string, { actual: number; night: number; legalNight: number; nightOverlap: number; entries: number }>();
    const actualHoursByDate = new Map<string, number>();
    const actualHoursByDateRole = new Map<string, number>();
    for (const s of allEmployeeSchedule.filter(s => s.date.startsWith(month))) {
      const shift = shifts.get(s.shiftTypeId);
      if (shift?.category !== "work") continue;
      const h = hours(s, shift, rules);
      actualHoursByDate.set(s.date, (actualHoursByDate.get(s.date) ?? 0) + h.actual);
      const roleId = scheduleRoleId(s, e, roleAssignments);
      if (roleId) {
        const current = roleStats.get(roleId) ?? { actual: 0, night: 0, legalNight: 0, nightOverlap: 0, entries: 0 };
        current.actual += h.actual; current.night += h.night; current.legalNight += h.legalNight;
        current.nightOverlap += h.nightOverlap; current.entries++;
        roleStats.set(roleId, current);
        const key = `${s.date}|${roleId}`;
        actualHoursByDateRole.set(key, (actualHoursByDateRole.get(key) ?? 0) + h.actual);
      }
    }
    const row: Data = { employeeId: e.id, name: `${e.firstName} ${e.lastName}`, departmentId: departmentId ?? e.departmentId,
      plannedHours: 0, plannedExtraHours: 0, actualHours: 0, nightHours: 0, legalNightHours: 0, overtimeHours: 0, workDays: 0, offDays: 0, offDayExcess: 0,
      offDayQuota: effectiveQuota, vacationDays: 0, sickDays: 0, otherDays: 0 };
    const [yearNumber, monthNumber] = month.split("-").map(Number);
    const monthStart = `${month}-01`;
    const monthEnd = new Date(Date.UTC(yearNumber, monthNumber, 0)).toISOString().slice(0, 10);
    const contract = all.filter(r => r.kind === "contracts" && r.employeeId === e.id &&
      r.status !== "archived" && r.status !== "draft" &&
      r.startDate <= monthEnd && (!r.endDate || r.endDate >= monthStart))
      .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
    const actualWorkDates = new Set<string>();
    for (const s of employeeSchedule.filter(s => s.date.startsWith(month))) {
      const shift = shifts.get(s.shiftTypeId);
      if (!shift) continue;
      const h = hours(s, shift, rules);
      const extraPlannedHours = shift.category === "work" ? Number(s.extraPlannedMinutes ?? 0) / 60 : 0;
      row.plannedHours += h.planned; row.plannedExtraHours += extraPlannedHours; row.actualHours += h.actual; row.nightHours += h.night; row.legalNightHours += h.legalNight;
      if (shift.category === "work") {
        actualWorkDates.add(s.date);
      } else {
        const key: Record<string, string> = { off: "offDays", vacation: "vacationDays", sick: "sickDays", other: "otherDays" };
        row[key[shift.category]]++;
      }
      const scheduleDepartmentId = s.departmentId ?? e.departmentId;
      const roleId = scheduleRoleId(s, e, roleAssignments);
      const assignedRole = roleAssignments.find(r => r.id === roleId);
      days.push({ date: s.date, code: shift.code, category: shift.category,
        department: all.find(r => r.kind === "departments" && r.id === scheduleDepartmentId)?.name ?? "",
        departmentId: scheduleDepartmentId,
        position: all.find(r => r.kind === "positions" && r.id === assignedRole?.positionId)?.name ?? "",
        roleAssignmentId: roleId ?? "",
        plannedStart: s.plannedStart, plannedEnd: s.plannedEnd, extraPlannedHours,
        actualStart: s.actualStart, actualEnd: s.actualEnd, plannedHours: h.planned, actualHours: h.actual, nightHours: h.night,
        countedStart: h.countedStart, countedEnd: h.countedEnd, countedExtraMinutes: h.countedExtraMinutes,
        hoursSource: h.hoursSource, breakMinutes: h.breakMinutes, actualEntered: h.actualEntered });
    }
    row.workDays = actualWorkDates.size;
    if (rules.overtimeMode === "daily") {
      row.overtimeHours = round([...actualHoursByDate.entries()].reduce((sum, [date, dailyHours]) => {
        const excess = Math.max(0, dailyHours - rules.dailyOvertimeHours);
        const eligibleRoleIds = new Set(roleAssignments.filter(r => !departmentId || r.departmentId === departmentId).map(r => r.id));
        const eligibleHours = [...actualHoursByDateRole.entries()].filter(([key, hours]) => key.startsWith(`${date}|`) &&
          eligibleRoleIds.has(key.slice(date.length + 1))).reduce((total, [, hours]) => total + hours, 0);
        return sum + (dailyHours ? excess * eligibleHours / dailyHours : 0);
      }, 0));
    }
    row.offDayExcess = (!departmentId || departmentId === e.departmentId) ? Math.max(0, dayCount(month) - effectiveQuota) : 0;
    if (rules.overtimeMode === "monthly") {
      const totalActual = [...actualHoursByDate.values()].reduce((sum, value) => sum + value, 0);
      const employeeExcess = Math.max(0, totalActual - e.monthlyHours);
      row.overtimeHours = round(employeeExcess * (totalActual ? row.actualHours / totalActual : 0));
    }
    for (const k of metricKeys) if (row[k] != null) row[k] = round(row[k]);
    const vacationUsed = schedule.filter(s => s.employeeId === e.id && s.date.startsWith(month.slice(0, 4)) && shifts.get(s.shiftTypeId)?.category === "vacation").length;
    row.leaveRemaining = e.annualLeaveDays == null || e.leaveYear !== Number(month.slice(0, 4)) ? null : e.annualLeaveDays - vacationUsed;
    const overtimeByRole = new Map<string, number>();
    if (rules.overtimeMode === "daily") {
      for (const [key, roleHours] of actualHoursByDateRole) {
        const splitAt = key.indexOf("|");
        const date = key.slice(0, splitAt), roleId = key.slice(splitAt + 1);
        const dailyHours = actualHoursByDate.get(date) ?? 0;
        const excess = Math.max(0, dailyHours - rules.dailyOvertimeHours);
        overtimeByRole.set(roleId, (overtimeByRole.get(roleId) ?? 0) + (dailyHours ? excess * roleHours / dailyHours : 0));
      }
    }
    const payRoles = roleAssignments.filter(r => !departmentId || r.departmentId === departmentId)
      .map(assignment => {
        const stats = roleStats.get(assignment.id) ?? { actual: 0, night: 0, legalNight: 0, nightOverlap: 0, entries: 0 };
        const position = all.find(r => r.kind === "positions" && r.id === assignment.positionId);
        const hasRolePay = Array.isArray(e.roleAssignments) && e.roleAssignments.some((r: Data) => r.id === assignment.id);
        const payMode = hasRolePay ? assignment.payMode ?? "hourly"
          : contract?.payMode ?? assignment.payMode ?? e.payMode ?? (e.salary > 0 ? "fixed_monthly" : "hourly");
        const fixedMonthly = payMode === "fixed_monthly";
        const salaryAmount = hasRolePay ? Number(assignment.salary ?? 0)
          : contract ? (contract.payMode === "fixed_monthly" ? contract.agreedAmount : 0) : Number(assignment.salary ?? e.salary ?? 0);
        const hourlyAmount = hasRolePay ? Number(assignment.hourlyRate ?? 0)
          : contract ? (contract.payMode === "hourly" ? contract.agreedAmount : 0) : Number(assignment.hourlyRate ?? e.hourlyRate ?? 0);
        const rate = hourlyAmount > 0 ? hourlyAmount :
          salaryAmount > 0 && e.monthlyHours > 0 ? salaryAmount / e.monthlyHours :
          salaryAmount > 0 && contract?.weeklyHours > 0 ? salaryAmount / (contract.weeklyHours * 52 / 12) : position?.hourlyRate || 0;
        const base = fixedMonthly ? (stats.entries > 0 ? salaryAmount : 0) : stats.actual * rate;
        const nightExtra = contract?.nightPremiumIncludedInBase && !hasRolePay ? 0 : rate / 100 * (
          Math.max(0, stats.night - stats.nightOverlap) * Number(rules.nightPremiumPercent ?? 0) +
          stats.nightOverlap * (rules.applyLegalPremiumFloor
            ? Math.max(Number(rules.nightPremiumPercent ?? 0), Number(rules.legalNightPremiumFloorPercent ?? 0))
            : Number(rules.nightPremiumPercent ?? 0)) +
          Math.max(0, stats.legalNight - stats.nightOverlap) * (rules.applyLegalPremiumFloor ? Number(rules.legalNightPremiumFloorPercent ?? 0) : 0)
        );
        const overtimeHours = overtimeByRole.get(assignment.id) ?? 0;
        const overtimePay = overtimeHours * rate * ((fixedMonthly ? 1 : 0) + rules.overtimePremiumPercent / 100);
        return { assignment, stats, payMode, fixedMonthly, salaryAmount, rate, base, nightExtra, overtimeHours, overtimePay };
      });
    const base = round(payRoles.reduce((total, r) => total + r.base, 0));
    const rateWeight = payRoles.reduce((total, r) => total + r.stats.actual, 0);
    const rate = rateWeight ? round(payRoles.reduce((total, r) => total + r.rate * r.stats.actual, 0) / rateWeight) : 0;
    const nightExtra = round(payRoles.reduce((total, r) => total + r.nightExtra, 0));
    const overtimeExtra = round(payRoles.reduce((total, r) => total + r.overtimePay, 0));
    const adjustments = all.filter(r => r.kind === "adjustments" && r.employeeId === e.id && r.month === month).reduce((a, r) => a + r.amount, 0);
    const roleAdjustments = !departmentId || departmentId === e.departmentId ? adjustments : 0;
    row.estimatedPay = role === "owner" && (!departmentId || payRoles.length > 0)
      ? round(base + nightExtra + overtimeExtra + roleAdjustments) : null;
    row.payBreakdown = row.estimatedPay == null ? null : {
      payMode: "obračun po angažmanu",
      basePay: round(base), hourlyRate: round(rate), nightPremium: round(nightExtra),
      overtimePay: round(overtimeExtra), adjustments: round(roleAdjustments), total: row.estimatedPay,
    };
    row.calculation = [
      `Plan: trajanje smena umanjeno za pauze i uvećano za ${round(row.plannedExtraHours)} h dodatnog planiranog vremena = ${row.plannedHours} h.`,
      `Obračunato: uneto stvarno vreme ako postoji; u suprotnom planirano vreme i dodatni minuti, umanjeni za pauzu = ${row.actualHours} h. Svaka uneta radna smena računa se kao radni dan.`,
      `Interni noćni period: ${rules.nightStart}–${rules.nightEnd} = ${row.nightHours} h; referentni period: ${rules.legalNightStart ?? "22:00"}–${rules.legalNightEnd ?? "06:00"} = ${row.legalNightHours} h. Pauza se srazmerno raspodeljuje.`,
      rules.overtimeMode === "monthly"
        ? `Prekovremeno: max(0, ukupni sati zaposlenog − ${e.monthlyHours}) = ${row.overtimeHours} h${departmentId ? " raspodeljeno po stvarnim satima u izabranom sektoru" : ""}.`
        : `Prekovremeno: dnevni zbir max(0, sati − ${rules.dailyOvertimeHours}) = ${row.overtimeHours} h${departmentId ? " raspodeljeno po stvarnim satima u izabranom sektoru" : ""}.`,
      `Slobodni dani: ${row.offDays} evidentirano; kvota za ${month} je ${effectiveQuota}${rules.extraOffDayPolicy === "reduce_next_month" && effectiveQuota !== quota ? ` (osnovna kvota ${quota}, umanjena zbog prethodnog meseca)` : ""}; preko kvote ${row.offDayExcess}.`,
      row.offDayExcess && rules.extraOffDayPolicy === "unpaid" ? `Višak je označen kao neplaćen, ali nije automatski pretvoren u novčani odbitak. Unesite provereni iznos kao korekciju zarade.` : "",
      row.offDayExcess && rules.extraOffDayPolicy === "review" ? `Prekoračenje slobodnih dana čeka ručnu odluku vlasnika; plata nije automatski menjana.` : "",
      role === "owner" ? `PROCENA po pozicijama, nije zvaničan obračun: ${payRoles.map(r => {
        const department = all.find(x => x.kind === "departments" && x.id === r.assignment.departmentId)?.name ?? "Sektor";
        const position = all.find(x => x.kind === "positions" && x.id === r.assignment.positionId)?.name ?? "Bez pozicije";
        return `${department} / ${position}: ${r.fixedMonthly ? `puna mesečna plata ${round(r.base)} za odrađenu poziciju` : `${round(r.stats.actual)} h × ${round(r.rate)} = ${round(r.base)}`}; noćni dodatak ${round(r.nightExtra)}; prekovremeni ${round(r.overtimePay)}`;
      }).join(" · ")}. Pravilo fiksne plate: puna plata za svaku poziciju na kojoj je zaposleni radio u mesecu. Dodaci/odbitci ${round(roleAdjustments)} = ukupno ${row.estimatedPay} ${rules.currency}. Nisu uključeni porezi/doprinosi.` : "",
    ].filter(Boolean).join("\n");
    row.days = days;
    return row;
  });
}
export function analytics(month: string, all: Data[], schedule: Data[], rules: Data, role: string, departmentId?: string, employeeId?: string) {
  const rows = monthRows(month, all, schedule, rules, role, departmentId, employeeId);
  const [y, m] = month.split("-").map(Number);
  const previous = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const totals = sum(rows), previousTotals = sum(monthRows(previous, all, schedule, rules, role, departmentId, employeeId));
  if (role !== "owner") { delete totals.estimatedPay; delete previousTotals.estimatedPay; }
  const yearly = Array.from({ length: 12 }, (_, i) => {
    const month = `${y}-${String(i + 1).padStart(2, "0")}`;
    const t = sum(monthRows(month, all, schedule, rules, role, departmentId, employeeId));
    if (role !== "owner") delete t.estimatedPay;
    return { month, ...t };
  });
  const departmentTotals = all.filter(r => r.kind === "departments" && (!departmentId || r.id === departmentId)).map(d => {
    const t = sum(monthRows(month, all, schedule, rules, role, d.id, employeeId));
    if (role !== "owner") delete t.estimatedPay;
    return { departmentId: d.id, name: d.name, ...t };
  });
  return { month, rows, totals, previousTotals, yearly, departmentTotals,
    rules: "Sati su u lokalnom vremenu restorana (Europe/Belgrade), uz prelazak ponoći. Pauze se odbijaju od ukupnih sati i srazmerno od noćnih. Ako postoje stvarna vremena, ona se koriste; u suprotnom se obračunava planirano vreme i dodatni minuti. Svaka uneta radna smena računa se kao odrađena. Slobodni dani su ručno evidentirane ćelije tipa „Slobodan dan”; prekoračenja kvote se prikazuju odvojeno. Neplaćeni dani sami ne menjaju platu; vlasnik unosi potvrđeni odbitak kao korekciju. Pravila su interna podešavanja vlasnika, ne zakonske norme." };
}
