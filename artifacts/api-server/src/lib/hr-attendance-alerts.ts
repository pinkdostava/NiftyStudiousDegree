import type { Data } from "./hr-store";
import { interval } from "./hr-hours";
import { actualPunchIntervals, hasOpenPunch } from "./hr-attendance-intervals";
import { dailyWageDepartmentForEntry, dailyWageDepartmentsFrom } from "./hr-daily-wage";

function belgradeParts(now: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Belgrade",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    time: `${part("hour")}:${part("minute")}`,
  };
}

function localMinute(date: string, time: string) {
  return Date.parse(`${date}T${time}:00Z`) / 60_000;
}

function localMinuteParts(value: number) {
  const stamp = new Date(value * 60_000).toISOString();
  return { date: stamp.slice(0, 10), time: stamp.slice(11, 16) };
}

export function attendanceAlerts(all: Data[], schedule: Data[], now = new Date()) {
  const today = belgradeParts(now);
  const nowMinute = localMinute(today.date, today.time);
  const employees = new Map(all.filter(row => row.kind === "employees").map(row => [row.id, row]));
  const departments = new Map(all.filter(row => row.kind === "departments").map(row => [row.id, row]));
  const shifts = new Map(all.filter(row => row.kind === "shiftTypes").map(row => [row.id, row]));
  const dailyWageDepartments = dailyWageDepartmentsFrom(all);
  const alerts: Data[] = [];

  for (const entry of schedule) {
    const employee = employees.get(entry.employeeId);
    const shift = shifts.get(entry.shiftTypeId);
    if (!employee || shift?.category !== "work" || !entry.plannedStart || !entry.plannedEnd) continue;
    if (dailyWageDepartmentForEntry(entry, employee, dailyWageDepartments, shift)) continue;
    const punches = actualPunchIntervals(entry);

    if (employee.status === "active" && entry.date === today.date && !punches.length &&
      localMinute(entry.date, entry.plannedStart) <= nowMinute) {
      const department = departments.get(entry.departmentId ?? employee.departmentId);
      alerts.push({
        id: entry.id,
        employeeId: employee.id,
        employeeName: `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim(),
        nickname: employee.nickname ?? "",
        departmentName: department?.name ?? "Sektor",
        shiftDate: entry.date,
        alertType: "arrival",
        dueDate: entry.date,
        dueTime: entry.plannedStart,
        shiftCode: shift.code ?? "",
        shiftName: shift.name ?? "",
        plannedStart: entry.plannedStart,
        plannedEnd: entry.plannedEnd,
        actualStart: punches[0]?.start ?? null,
      });
    }

    if (hasOpenPunch(entry)) {
      const planned = interval(entry, false);
      if (!planned || planned[1] > nowMinute) continue;
      const due = localMinuteParts(planned[1]);
      const department = departments.get(entry.departmentId ?? employee.departmentId);
      alerts.push({
        id: entry.id,
        employeeId: employee.id,
        employeeName: `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim(),
        nickname: employee.nickname ?? "",
        departmentName: department?.name ?? "Sektor",
        shiftDate: entry.date,
        alertType: "departure",
        dueDate: due.date,
        dueTime: due.time,
        shiftCode: shift.code ?? "",
        shiftName: shift.name ?? "",
        plannedStart: entry.plannedStart,
        plannedEnd: entry.plannedEnd,
        actualStart: punches[0]?.start ?? null,
      });
    }
  }

  return alerts.sort((a, b) =>
    `${a.dueDate}T${a.dueTime}`.localeCompare(`${b.dueDate}T${b.dueTime}`) ||
    String(a.employeeName).localeCompare(String(b.employeeName), "sr-Latn"));
}
