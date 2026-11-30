import type { Data } from "./hr-store";
import { supportsDepartmentDailyRate } from "./hr-validation";

function normalizeName(value: unknown) {
  return String(value ?? "").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase("sr-Latn");
}

export function dailyWageDepartmentForEntry(
  entry: Data,
  employee: Data,
  dailyWageDepartments: Data[],
  shift?: Data,
): Data | null {
  const entryDepartmentId = String(entry.departmentId ?? "");
  const employeeDepartment = dailyWageDepartments.find(department =>
    String(department.id) === String(employee.departmentId ?? ""));
  const assignedDepartment = entryDepartmentId
    ? dailyWageDepartments.find(department => String(department.id) === entryDepartmentId)
    : null;

  // A named daily-wage shift identifies the work being paid. This must win
  // when an older assignment still carries the employee's primary department.
  const shiftName = normalizeName(shift?.name);
  const shiftLabel = `${shiftName} ${normalizeName(shift?.code)}`.trim();
  const shiftDepartment = dailyWageDepartments.find(department => {
    const departmentName = normalizeName(department.name);
    const directMatch = shiftName === departmentName || shiftName.startsWith(`${departmentName} `);
    const lozenjeAlias = departmentName === "lozaci" && shiftLabel.includes("loz");
    const cleaningAlias = departmentName === "ciscenje lokala" && shiftLabel.includes("cisc");
    return directMatch || lozenjeAlias || cleaningAlias;
  });
  if (shiftDepartment) return shiftDepartment;
  if (assignedDepartment) return assignedDepartment;

  // Old schedule entries may not store their assigned sector. In that case,
  // prefer the shift's explicit daily-wage purpose over the employee's primary
  // sector so two daily-wage shifts on one date can map to different sectors.
  return entryDepartmentId ? null : employeeDepartment ?? null;
}

export function dailyWageDepartmentsFrom(all: Data[]) {
  return all.filter(record => record.kind === "departments" && supportsDepartmentDailyRate(record.name));
}
