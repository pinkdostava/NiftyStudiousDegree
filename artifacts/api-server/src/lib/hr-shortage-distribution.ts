import type { Data } from "./hr-store";
import { HrError } from "./hr-store";
import { hours, round } from "./hr-hours";
import { createHash } from "node:crypto";

export type ShortageAllocation = {
  employeeId: string;
  employeeName: string;
  hours: number;
  amount: number;
};

export function shortageDistributionSignature(
  month: string,
  totalAmount: number,
  departmentIds: string[],
  employeeIds: string[],
  allocations: ShortageAllocation[],
): string {
  const canonical = {
    month,
    totalAmount: round(totalAmount),
    departmentIds: [...departmentIds].sort(),
    employeeIds: [...employeeIds].sort(),
    allocations: [...allocations]
      .sort((a, b) => a.employeeId.localeCompare(b.employeeId))
      .map(item => [item.employeeId, item.hours, item.amount]),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function calculateShortageDistribution(
  month: string,
  totalAmount: number,
  departmentIds: string[],
  employeeIds: string[],
  all: Data[],
  schedule: Data[],
  rules: Data,
): ShortageAllocation[] {
  const departments = new Set(all.filter(item => item.kind === "departments").map(item => item.id));
  const selectedDepartments = new Set(departmentIds);
  if (selectedDepartments.size !== departmentIds.length || departmentIds.some(id => !departments.has(id))) {
    throw new HrError(400, "Izaberite postojeće sektore bez duplikata.");
  }
  const selectedEmployees = new Set(employeeIds);
  if (!employeeIds.length || selectedEmployees.size !== employeeIds.length) {
    throw new HrError(400, "Izaberite najmanje jednog zaposlenog i uklonite duplikate.");
  }
  const amountCents = Math.round((totalAmount + Number.EPSILON) * 100);
  if (!Number.isFinite(totalAmount) || amountCents <= 0) {
    throw new HrError(400, "Unesite ukupan manjak veći od nule.");
  }

  const employeeById = new Map(all.filter(item => item.kind === "employees").map(employee => [employee.id, employee]));
  const shifts = new Map(all.filter(item => item.kind === "shiftTypes").map(shift => [shift.id, shift]));
  const hoursByEmployee = new Map<string, number>();
  const workedSectorsByEmployee = new Map<string, Set<string>>();
  for (const entry of schedule) {
    if (!String(entry.date).startsWith(month)) continue;
    const shift = shifts.get(entry.shiftTypeId);
    if (shift?.category !== "work") continue;
    const employee = employeeById.get(entry.employeeId);
    if (!employee) continue;
    const workedHours = hours(entry, shift, rules).actual;
    if (workedHours <= 0) continue;
    hoursByEmployee.set(entry.employeeId, (hoursByEmployee.get(entry.employeeId) ?? 0) + workedHours);
    const sectorId = entry.departmentId || employee.departmentId;
    if (sectorId) {
      const sectors = workedSectorsByEmployee.get(entry.employeeId) ?? new Set<string>();
      sectors.add(sectorId);
      workedSectorsByEmployee.set(entry.employeeId, sectors);
    }
  }

  const allocations = employeeIds.map(employeeId => {
    const employee = employeeById.get(employeeId);
    if (!employee) throw new HrError(400, "Jedan od izabranih zaposlenih više ne postoji.");
    const hasSelectedSector = selectedDepartments.has(employee.departmentId) ||
      [...(workedSectorsByEmployee.get(employeeId) ?? [])].some(id => selectedDepartments.has(id));
    if (!hasSelectedSector) {
      throw new HrError(400, "Svaki izabrani zaposleni mora pripadati izabranom sektoru ili imati radnu smenu u njemu.");
    }
    const workedHours = round(hoursByEmployee.get(employeeId) ?? 0);
    if (workedHours <= 0) {
      throw new HrError(400, `${employee.firstName} ${employee.lastName} nema evidentirane radne sate u ovom mesecu.`);
    }
    return {
      employeeId,
      employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
      hours: workedHours,
    };
  }).sort((a, b) => a.employeeId.localeCompare(b.employeeId));

  const totalHours = allocations.reduce((sum, item) => sum + item.hours, 0);
  const shares = allocations.map(item => {
    const exactCents = amountCents * item.hours / totalHours;
    const cents = Math.floor(exactCents);
    return { ...item, cents, remainder: exactCents - cents };
  });
  let remainingCents = amountCents - shares.reduce((sum, item) => sum + item.cents, 0);
  const remainderOrder = [...shares].sort((a, b) => b.remainder - a.remainder || a.employeeId.localeCompare(b.employeeId));
  for (let index = 0; remainingCents > 0; index++, remainingCents--) {
    remainderOrder[index % remainderOrder.length].cents += 1;
  }
  return shares.map(({ employeeId, employeeName, hours: workedHours, cents }) => ({
    employeeId,
    employeeName,
    hours: workedHours,
    amount: cents / 100,
  }));
}
