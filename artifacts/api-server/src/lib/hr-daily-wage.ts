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
  const assignedDepartmentId = String(entry.departmentId ?? employee.departmentId ?? "");
  const assignedDepartment = dailyWageDepartments.find(department => String(department.id) === assignedDepartmentId);
  if (assignedDepartment) return assignedDepartment;

  const shiftName = normalizeName(shift?.name);
  const shiftLabel = `${shiftName} ${normalizeName(shift?.code)}`.trim();
  return dailyWageDepartments.find(department => {
    const departmentName = normalizeName(department.name);
    const directMatch = shiftName === departmentName || shiftName.startsWith(`${departmentName} `);
    const lozenjeAlias = departmentName === "lozaci" && shiftLabel.includes("loz");
    const cleaningAlias = departmentName === "ciscenje lokala" && shiftLabel.includes("cisc");
    return directMatch || lozenjeAlias || cleaningAlias;
  }) ?? null;
}

export function dailyWageDepartmentsFrom(all: Data[]) {
  return all.filter(record => record.kind === "departments" && supportsDepartmentDailyRate(record.name));
}
