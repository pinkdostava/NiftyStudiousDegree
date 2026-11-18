import type { Data } from "./hr-store";

export type HrExportFilters = {
  fromDate: string;
  toDate: string;
  departmentId?: string;
  employeeId?: string;
};

export function filterExportSchedule(schedule: Data[], all: Data[], filters: HrExportFilters): Data[] {
  const employees = new Map(
    all.filter(record => record.kind === "employees").map(employee => [employee.id, employee]),
  );
  return schedule.filter(entry => {
    if (entry.date < filters.fromDate || entry.date > filters.toDate) return false;
    if (filters.employeeId && entry.employeeId !== filters.employeeId) return false;
    if (filters.departmentId) {
      const employee = employees.get(entry.employeeId);
      if ((entry.departmentId ?? employee?.departmentId) !== filters.departmentId) return false;
    }
    return true;
  });
}
