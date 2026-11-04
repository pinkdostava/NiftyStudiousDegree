import type { AttendanceHistoryItem, AttendanceHistoryPage, GetAttendanceHistoryParams } from "@workspace/api-zod";
import type { Data } from "./hr-store";

function addDay(date: string) {
  return new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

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
  const employeeFilter = filters.employeeId;
  const matches = (employeeId: string, date: string) =>
    (!employeeFilter || employeeFilter === employeeId) && (!dateFilter || dateFilter === date);
  const rows: AttendanceHistoryItem[] = [];
  const scheduleIds = new Set(schedule.map(entry => entry.id));

  for (const entry of schedule) {
    const employee = employees.get(entry.employeeId);
    const shift = shiftTypes.get(entry.shiftTypeId);
    if (!employee || shift?.category !== "work" || !matches(entry.employeeId, entry.date)) continue;

    const actualStart = entry.actualStart ?? null;
    const actualEnd = entry.actualEnd ?? null;
    const actualEndDate = actualEnd && actualStart
      ? (actualEnd <= actualStart ? addDay(entry.date) : entry.date)
      : null;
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
      status: !actualStart ? "not_checked_in" : actualEnd ? "completed" : "open",
      source: "schedule",
    });
  }

  for (const event of unplanned) {
    if (event.confirmedScheduleId && scheduleIds.has(event.confirmedScheduleId)) continue;
    const employee = employees.get(event.employeeId);
    if (!employee || !matches(event.employeeId, event.date)) continue;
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
      actualStart: event.actualStart ?? null,
      actualEnd: event.actualEnd ?? null,
      actualEndDate: event.actualEndDate ?? null,
      status: event.confirmedScheduleId ? "completed" : event.actualEnd ? "awaiting_confirmation" : "open",
      source: "unplanned",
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
