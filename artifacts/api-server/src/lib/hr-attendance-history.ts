import type { AttendanceHistoryItem, AttendanceHistoryPage, GetAttendanceHistoryParams } from "@workspace/api-zod";
import type { Data } from "./hr-store";
import { actualPunchIntervals, hasOpenPunch } from "./hr-attendance-intervals";

export function buildAttendanceHistory(
  all: Data[],
  schedule: Data[],
  unplanned: Data[],
  filters: GetAttendanceHistoryParams = {},
): AttendanceHistoryPage {
  const employees = new Map(all.filter(record => record.kind === "employees").map(employee => [employee.id, employee]));
  const departments = new Map(all.filter(record => record.kind === "departments").map(department => [department.id, department]));
  const shiftTypes = new Map(all.filter(record => record.kind === "shiftTypes").map(shift => [shift.id, shift]));
  const dateFilter = filters.date;
  const fromDate = filters.fromDate;
  const toDate = filters.toDate;
  const employeeFilter = filters.employeeId;
  const departmentFilter = filters.departmentId;
  const contractFilter = filters.contractType;
  const matches = (employeeId: string, date: string, departmentId?: string | null) => {
    const employee = employees.get(employeeId);
    return Boolean(employee) &&
      (!employeeFilter || employeeFilter === employeeId) &&
      (!dateFilter || dateFilter === date) &&
      (!fromDate || date >= fromDate) &&
      (!toDate || date <= toDate) &&
      (!departmentFilter || departmentFilter === (departmentId ?? employee?.departmentId)) &&
      (!contractFilter || contractFilter === (employee?.contractType ?? "other"));
  };
  const rows: AttendanceHistoryItem[] = [];
  const scheduleIds = new Set(schedule.map(entry => entry.id));

  for (const entry of schedule) {
    const employee = employees.get(entry.employeeId);
    const shift = shiftTypes.get(entry.shiftTypeId);
    if (!employee || !shift || !matches(entry.employeeId, entry.date, entry.departmentId)) continue;

    const isWork = shift.category === "work";
    const actualIntervals = isWork ? actualPunchIntervals(entry) : [];
    const actualStart = actualIntervals[0]?.start ?? null;
    const lastInterval = actualIntervals.at(-1);
    const actualEnd = lastInterval?.end ?? null;
    const actualEndDate = lastInterval?.endDate ?? null;
    rows.push({
      id: entry.id,
      employeeId: employee.id,
      employeeName: `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim() || employee.nickname || "Zaposleni",
      nickname: employee.nickname || null,
      departmentName: departments.get(entry.departmentId ?? employee.departmentId)?.name ?? null,
      date: entry.date,
      shiftName: shift.name ?? null,
      shiftCode: shift.code ?? null,
      plannedStart: entry.plannedStart ?? shift.start ?? null,
      plannedEnd: entry.plannedEnd ?? shift.end ?? null,
      actualStart,
      actualEnd,
      actualEndDate,
      actualIntervals,
      status: !isWork ? "not_required" : !actualIntervals.length ? "not_checked_in" : hasOpenPunch(entry) ? "open" : "completed",
      source: "schedule",
      shiftCategory: shift.category,
      contractType: employee.contractType ?? "other",
    });
  }

  for (const event of unplanned) {
    if (event.confirmedScheduleId && scheduleIds.has(event.confirmedScheduleId)) continue;
    const employee = employees.get(event.employeeId);
    if (!employee || !matches(event.employeeId, event.date, event.departmentId)) continue;
    const actualIntervals = actualPunchIntervals(event);
    const lastInterval = actualIntervals.at(-1);
    rows.push({
      id: `unplanned:${event.id}`,
      employeeId: employee.id,
      employeeName: `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim() || employee.nickname || "Zaposleni",
      nickname: employee.nickname || null,
      departmentName: departments.get(event.departmentId ?? employee.departmentId)?.name ?? null,
      date: event.date,
      shiftName: null,
      shiftCode: null,
      plannedStart: null,
      plannedEnd: null,
      actualStart: actualIntervals[0]?.start ?? null,
      actualEnd: lastInterval?.end ?? null,
      actualEndDate: lastInterval?.endDate ?? null,
      actualIntervals,
      status: event.confirmedScheduleId ? "completed" : event.actualEnd ? "awaiting_confirmation" : "open",
      source: "unplanned",
      shiftCategory: "work",
      contractType: employee.contractType ?? "other",
    });
  }

  rows.sort((a, b) =>
    b.date.localeCompare(a.date) ||
    (b.actualStart ?? "").localeCompare(a.actualStart ?? "") ||
    a.employeeName.localeCompare(b.employeeName, "sr-Latn"));
  const total = rows.length;
  const offset = Math.max(0, Math.floor(filters.offset ?? 0));
  const limit = Math.min(200, Math.max(1, Math.floor(filters.limit ?? 100)));
  return { items: rows.slice(offset, offset + limit), total, offset, limit };
}
