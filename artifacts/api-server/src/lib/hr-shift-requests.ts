import { dateValid, HrError, type Data } from "./hr-store";

export type ShiftRequestType = "shift" | "off_day" | "vacation";
export type ShiftRequestStatus = "new" | "reviewed" | "approved" | "rejected" | "cancelled";
export type ShiftRequestCancellationOutcome =
  | "removed"
  | "preserved_started"
  | "preserved_changed"
  | "not_linked";

export function shiftRequestScheduleCancellationOutcome(
  requestId: string,
  entry?: Data,
): ShiftRequestCancellationOutcome {
  if (!entry) return "not_linked";
  if (entry.sourceShiftRequestId !== requestId) return "preserved_changed";
  if (entry.actualStart || entry.actualEnd ||
    (Array.isArray(entry.actualIntervals) && entry.actualIntervals.length > 0)) {
    return "preserved_started";
  }
  return "removed";
}

export function nextMonthLastDay(today: string): string {
  const [year, month] = today.split("-").map(Number);
  return new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
}

export function assertShiftRequestDateAllowed(date: string, today: string): void {
  if (!dateValid(date) || !dateValid(today)) {
    throw new HrError(400, "Izaberite ispravan datum želje.");
  }
  if (date < today || date > nextMonthLastDay(today)) {
    throw new HrError(400, "Želju možete uneti za današnji datum ili neki datum do kraja narednog meseca.");
  }
}

export function assertShiftRequestRangeAllowed(
  date: string,
  endDate: string | null,
  requestType: ShiftRequestType,
  today: string,
): void {
  assertShiftRequestDateAllowed(date, today);
  if (requestType === "vacation") {
    if (!endDate) throw new HrError(400, "Unesite i poslednji dan željenog odmora.");
    assertShiftRequestDateAllowed(endDate, today);
    if (endDate < date) throw new HrError(400, "Poslednji dan odmora ne može biti pre prvog.");
  } else if (endDate !== null) {
    throw new HrError(400, "Raspon datuma se koristi samo za želju za godišnji odmor.");
  }
}

export function kioskTeamWishes(requests: Data[], employeeId: string, today: string) {
  const lastAllowedDay = nextMonthLastDay(today);
  return requests
    .filter(request => request.kind === "shiftRequests" &&
      String(request.employeeId) !== employeeId &&
      request.status !== "rejected" && request.status !== "cancelled")
    .filter(request => String(request.date) <= lastAllowedDay && String(request.endDate ?? request.date) >= today)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .flatMap(request => {
      if (!["shift", "off_day", "vacation"].includes(String(request.requestType))) return [];
      return [{
        date: String(request.date),
        endDate: typeof request.endDate === "string" ? request.endDate : null,
        requestType: request.requestType as ShiftRequestType,
        shiftName: request.shiftName ? String(request.shiftName) : null,
        shiftCode: request.shiftCode ? String(request.shiftCode) : null,
      }];
    });
}

export function kioskShiftRequestView(request: Data) {
  return {
    id: String(request.id),
    date: String(request.date),
    endDate: typeof request.endDate === "string" ? request.endDate : null,
    requestType: request.requestType as ShiftRequestType,
    shiftTypeId: request.shiftTypeId ? String(request.shiftTypeId) : null,
    shiftName: request.shiftName ? String(request.shiftName) : null,
    shiftCode: request.shiftCode ? String(request.shiftCode) : null,
    note: String(request.note ?? ""),
    status: (["new", "reviewed", "approved", "rejected", "cancelled"].includes(String(request.status))
      ? request.status
      : "new") as ShiftRequestStatus,
    reviewNote: typeof request.reviewNote === "string" ? request.reviewNote : null,
    submittedAt: String(request.submittedAt),
    reviewedAt: typeof request.reviewedAt === "string" ? request.reviewedAt : null,
    cancelledAt: typeof request.cancelledAt === "string" ? request.cancelledAt : null,
    scheduleApplied: request.status === "approved" && Boolean(request.linkedScheduleId || request.linkedLeaveId),
    cancellationOutcome: request.cancellationOutcome ?? null,
  };
}

export function ownerShiftRequestView(request: Data, employees: Map<string, Data>, departments: Map<string, Data>) {
  const employee = employees.get(String(request.employeeId));
  const department = employee && departments.get(String(employee.departmentId));
  return {
    ...kioskShiftRequestView(request),
    employeeId: String(request.employeeId),
    employeeName: employee ? `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim() : "Bivši zaposleni",
    nickname: String(employee?.nickname ?? ""),
    departmentName: department ? String(department.name) : null,
    version: Number(request.version ?? 1),
  };
}
