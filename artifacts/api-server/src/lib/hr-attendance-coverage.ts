import type { AttendanceCoverageAlert } from "@workspace/api-zod";
import type { Data } from "./hr-store";
import { actualPunchIntervals } from "./hr-attendance-intervals";

function datesBetween(fromDate: string, toDate: string) {
  const dates: string[] = [];
  const cursor = new Date(`${fromDate}T12:00:00Z`);
  const end = new Date(`${toDate}T12:00:00Z`);
  while (cursor <= end) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

export function attendanceCoverageAlerts(
  all: Data[],
  schedule: Data[],
  unplanned: Data[],
  fromDate: string,
  toDate: string,
): AttendanceCoverageAlert[] {
  const employees = all.filter(record => record.kind === "employees" && record.status === "active");
  const departments = new Map(all.filter(record => record.kind === "departments").map(record => [record.id, record]));
  const scheduledDates = new Map<string, Set<string>>();
  for (const entry of schedule) {
    if (entry.date < fromDate || entry.date > toDate) continue;
    const dates = scheduledDates.get(entry.employeeId) ?? new Set<string>();
    dates.add(entry.date);
    scheduledDates.set(entry.employeeId, dates);
  }

  const checkedInDates = new Map<string, Set<string>>();
  for (const event of unplanned) {
    if (event.date < fromDate || event.date > toDate || !actualPunchIntervals(event).length) continue;
    const dates = checkedInDates.get(event.employeeId) ?? new Set<string>();
    dates.add(event.date);
    checkedInDates.set(event.employeeId, dates);
  }

  const approvedLeaveDates = new Map<string, Set<string>>();
  const datesInPeriod = datesBetween(fromDate, toDate);
  for (const leave of all) {
    if (leave.kind !== "leaves" || leave.status !== "approved") continue;
    const dates = approvedLeaveDates.get(leave.employeeId) ?? new Set<string>();
    for (const date of datesInPeriod) {
      if (date >= leave.startDate && date <= leave.endDate) dates.add(date);
    }
    approvedLeaveDates.set(leave.employeeId, dates);
  }

  const alerts: AttendanceCoverageAlert[] = [];
  for (const employee of employees) {
    const hiredAt = String(employee.hiredAt ?? "");
    const leftAt = String(employee.leftAt ?? "");
    const scheduled = scheduledDates.get(employee.id);
    const checkedIn = checkedInDates.get(employee.id);
    const leaveDates = approvedLeaveDates.get(employee.id);
    const missingDates = datesInPeriod.filter(date =>
      (!hiredAt || date >= hiredAt) &&
      (!leftAt || date <= leftAt) &&
      !scheduled?.has(date) &&
      !checkedIn?.has(date) &&
      !leaveDates?.has(date));
    if (missingDates.length === 0) continue;

    const department = departments.get(employee.departmentId);
    alerts.push({
      employeeId: employee.id,
      employeeName: `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim() || employee.nickname || "Zaposleni",
      departmentName: department?.name ?? "Bez sektora",
      missingDates,
    });
  }

  return alerts.sort((a, b) => a.employeeName.localeCompare(b.employeeName, "sr-Latn"));
}
