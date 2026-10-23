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
  return [base + minutes(a), base + minutes(a) + duration(a, b)];
}
export function overlap(a: [number, number], b: [number, number]): boolean {
  return a[0] < b[1] && b[0] < a[1];
}
export function hours(e: Data, shift: Data, rules: Data) {
  if (shift.category !== "work") return { planned: 0, actual: 0, night: 0, breakMinutes: 0, actualEntered: false };
  const planned = (duration(e.plannedStart, e.plannedEnd) - e.breakMinutes) / 60;
  if (!e.actualStart || !e.actualEnd) return { planned: round(planned), actual: 0, night: 0, breakMinutes: 0, actualEntered: false };
  const span = duration(e.actualStart, e.actualEnd);
  const breakMinutes = e.actualBreakMinutes ?? e.breakMinutes;
  const nightA = minutes(rules.nightStart), nightB = minutes(rules.nightEnd);
  let nightMinutes = 0;
  for (let i = 0; i < span; i++) {
    const t = (minutes(e.actualStart) + i) % 1440;
    if (nightA < nightB ? t >= nightA && t < nightB : t >= nightA || t < nightB) nightMinutes++;
  }
  // Break placement is unknown; allocate break pro-rata between night and day.
  return { planned: round(planned), actual: round((span - breakMinutes) / 60),
    night: round(nightMinutes * (span - breakMinutes) / span / 60), breakMinutes, actualEntered: true };
}
const metricKeys = ["plannedHours", "actualHours", "nightHours", "overtimeHours", "workDays", "offDays", "offDayExcess", "vacationDays", "sickDays", "otherDays", "estimatedPay"];
function sum(rows: Data[]) {
  const out: Data = { employees: rows.length };
  for (const key of metricKeys) out[key] = round(rows.reduce((a, r) => a + (r[key] ?? 0), 0));
  return out;
}
function monthRows(month: string, all: Data[], schedule: Data[], rules: Data, role: string, departmentId?: string, employeeId?: string) {
  const employees = all.filter(r => r.kind === "employees" && (!departmentId || r.departmentId === departmentId) && (!employeeId || r.id === employeeId));
  const shifts = new Map(all.filter(r => r.kind === "shiftTypes").map(r => [r.id, r]));
  return employees.map(e => {
    const employeeSchedule = schedule.filter(s => s.employeeId === e.id);
    const dayCount = (period: string) => employeeSchedule.filter(s => s.date.startsWith(period) && shifts.get(s.shiftTypeId)?.category === "off").length;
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
    const row: Data = { employeeId: e.id, name: `${e.firstName} ${e.lastName}`, departmentId: e.departmentId,
      plannedHours: 0, actualHours: 0, nightHours: 0, overtimeHours: 0, workDays: 0, offDays: 0, offDayExcess: 0,
      offDayQuota: effectiveQuota, vacationDays: 0, sickDays: 0, otherDays: 0 };
    for (const s of employeeSchedule.filter(s => s.date.startsWith(month))) {
      const shift = shifts.get(s.shiftTypeId);
      if (!shift) continue;
      const h = hours(s, shift, rules);
      row.plannedHours += h.planned; row.actualHours += h.actual; row.nightHours += h.night;
      if (shift.category === "work") {
        row.workDays += Number(h.actualEntered);
        if (rules.overtimeMode === "daily") row.overtimeHours += Math.max(0, h.actual - rules.dailyOvertimeHours);
      } else {
        const key: Record<string, string> = { off: "offDays", vacation: "vacationDays", sick: "sickDays", other: "otherDays" };
        row[key[shift.category]]++;
      }
      days.push({ date: s.date, code: shift.code, category: shift.category, plannedStart: s.plannedStart, plannedEnd: s.plannedEnd,
        actualStart: s.actualStart, actualEnd: s.actualEnd, plannedHours: h.planned, actualHours: h.actual, nightHours: h.night,
        breakMinutes: h.breakMinutes, actualEntered: h.actualEntered });
    }
    row.offDayExcess = Math.max(0, row.offDays - effectiveQuota);
    if (rules.overtimeMode === "monthly") row.overtimeHours = Math.max(0, row.actualHours - e.monthlyHours);
    for (const k of metricKeys) if (row[k] != null) row[k] = round(row[k]);
    const vacationUsed = schedule.filter(s => s.employeeId === e.id && s.date.startsWith(month.slice(0, 4)) && shifts.get(s.shiftTypeId)?.category === "vacation").length;
    row.leaveRemaining = e.annualLeaveDays == null || e.leaveYear !== Number(month.slice(0, 4)) ? null : e.annualLeaveDays - vacationUsed;
    const pos = all.find(r => r.id === e.positionId && r.kind === "positions");
    const rate = e.hourlyRate > 0 ? e.hourlyRate : e.salary > 0 && e.monthlyHours > 0 ? e.salary / e.monthlyHours : pos?.hourlyRate || 0;
    const base = e.salary > 0 ? e.salary : row.actualHours * rate;
    const nightExtra = row.nightHours * rate * rules.nightPremiumPercent / 100;
    // Fixed salary covers the agreed fund; extra hours receive their base plus premium.
    const overtimeExtra = row.overtimeHours * rate * ((e.salary > 0 ? 1 : 0) + rules.overtimePremiumPercent / 100);
    const adjustments = all.filter(r => r.kind === "adjustments" && r.employeeId === e.id && r.month === month).reduce((a, r) => a + r.amount, 0);
    row.estimatedPay = role === "owner" ? round(base + nightExtra + overtimeExtra + adjustments) : null;
    row.calculation = [
      `Plan: zbir trajanja planiranih smena umanjen za pauze = ${row.plannedHours} h.`,
      `Stvarno: samo uneta stvarna vremena, umanjena za pauze = ${row.actualHours} h. Radni dani: samo smene sa stvarnim vremenima.`,
      `Noć: ${rules.nightStart}–${rules.nightEnd}; pauza srazmerno raspodeljena na dnevne i noćne minute = ${row.nightHours} h.`,
      rules.overtimeMode === "monthly" ? `Prekovremeno: max(0, ${row.actualHours} − ${e.monthlyHours}) = ${row.overtimeHours} h.` :
        `Prekovremeno: zbir max(0, sati dana − ${rules.dailyOvertimeHours}) = ${row.overtimeHours} h.`,
      `Slobodni dani: ${row.offDays} evidentirano; kvota za ${month} je ${effectiveQuota}${rules.extraOffDayPolicy === "reduce_next_month" && effectiveQuota !== quota ? ` (osnovna kvota ${quota}, umanjena zbog prethodnog meseca)` : ""}; preko kvote ${row.offDayExcess}.`,
      row.offDayExcess && rules.extraOffDayPolicy === "unpaid" ? `Višak je označen kao neplaćen, ali nije automatski pretvoren u novčani odbitak. Unesite provereni iznos kao korekciju zarade.` : "",
      row.offDayExcess && rules.extraOffDayPolicy === "review" ? `Prekoračenje slobodnih dana čeka ručnu odluku vlasnika; plata nije automatski menjana.` : "",
      role === "owner" ? `PROCENA, nije zvaničan obračun: osnovica ${round(base)} + noćni dodatak ${round(nightExtra)} + prekovremeni ${round(overtimeExtra)} + dodaci/odbici ${round(adjustments)} = ${row.estimatedPay} ${rules.currency}. Satnica ${round(rate)}. Fiksna osnovica se ne umanjuje automatski za odsustva; korekciju unesite kao odbitak. Nisu uključeni porezi/doprinosi.` : "",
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
    const t = sum(rows.filter(r => r.departmentId === d.id));
    if (role !== "owner") delete t.estimatedPay;
    return { departmentId: d.id, name: d.name, ...t };
  });
  return { month, rows, totals, previousTotals, yearly, departmentTotals,
    rules: "Sati su u lokalnom vremenu restorana (Europe/Belgrade), uz prelazak ponoći. Pauze se odbijaju od ukupnih sati i srazmerno od noćnih. Stvarni sati se nikada ne pretpostavljaju iz plana. Slobodni dani su ručno evidentirane ćelije tipa „Slobodan dan”; prekoračenja kvote se prikazuju odvojeno. Neplaćeni dani sami ne menjaju platu; vlasnik unosi potvrđeni odbitak kao korekciju. Pravila su interna podešavanja vlasnika, ne zakonske norme." };
}
