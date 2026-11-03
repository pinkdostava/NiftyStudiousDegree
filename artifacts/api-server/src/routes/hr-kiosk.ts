import { Router, type IRouter } from "express";
import {
  VerifyKioskEmployeeBody,
  VerifyKioskEmployeeResponse,
  PunchKioskShiftBody,
  PunchKioskShiftResponse,
  SetEmployeeAttendancePinParams,
  SetEmployeeAttendancePinBody,
  SetEmployeeAttendancePinResponse,
} from "@workspace/api-zod";
import { atomic, records, entries, putRecord, audit, seal, HrError, type Data } from "../lib/hr-store";
import { createAttendancePinCredential, findAttendancePinMatches, matchesAttendancePin } from "../lib/hr-kiosk-pin";
import { owner } from "../middlewares/hr-auth";

const router: IRouter = Router();
const PIN_WINDOW_MS = 15 * 60 * 1000;
const PIN_FAILURE_LIMIT = 20;
const PIN_FAILURES = new Map<string, { count: number; until: number }>();

function assertPinAttempts(kioskUserId: string) {
  const now = Date.now();
  const current = PIN_FAILURES.get(kioskUserId);
  if (current && current.until > now && current.count >= PIN_FAILURE_LIMIT) {
    throw new HrError(429, "Previše pogrešnih PIN pokušaja. Pokušajte ponovo za 15 minuta.");
  }
  if (!current || current.until <= now) PIN_FAILURES.delete(kioskUserId);
}

function recordPinFailure(kioskUserId: string) {
  if (PIN_FAILURES.size > 500) {
    const now = Date.now();
    for (const [key, value] of PIN_FAILURES) if (value.until <= now) PIN_FAILURES.delete(key);
    if (PIN_FAILURES.size > 1000) PIN_FAILURES.clear();
  }
  const current = PIN_FAILURES.get(kioskUserId);
  const now = Date.now();
  if (!current || current.until <= now) {
    PIN_FAILURES.set(kioskUserId, { count: 1, until: now + PIN_WINDOW_MS });
  } else {
    current.count++;
  }
}

function clearPinFailures(kioskUserId: string) {
  PIN_FAILURES.delete(kioskUserId);
}

async function verifyEmployee(kioskUserId: string, employeeId: string, pin: string, client?: Parameters<typeof records>[0]) {
  assertPinAttempts(kioskUserId);
  const employee = (await records(client, "employees")).find(record => record.id === employeeId);
  if (!employee || employee.status !== "active" || !await matchesAttendancePin(employee, pin)) {
    recordPinFailure(kioskUserId);
    throw new HrError(403, "PIN nije ispravan ili zaposleni nije aktivan.");
  }
  clearPinFailures(kioskUserId);
  return employee;
}

function belgradeNow(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Belgrade",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    time: `${part("hour")}:${part("minute")}`,
  };
}

function previousDay(date: string) {
  return new Date(Date.parse(`${date}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
}

function kioskEmployee(employee: Data) {
  return {
    id: employee.id,
    firstName: employee.firstName,
    lastName: employee.lastName,
    nickname: employee.nickname,
  };
}

function kioskShifts(employeeId: string, today: string, all: Data[], schedule: Data[]) {
  const yesterday = previousDay(today);
  const open = schedule.filter(entry =>
    entry.employeeId === employeeId && entry.date >= yesterday && entry.date <= today &&
    Boolean(entry.actualStart) && !entry.actualEnd &&
    all.some(record => record.kind === "shiftTypes" && record.id === entry.shiftTypeId && record.category === "work"));
  return schedule
    .filter(entry => {
      if (entry.employeeId !== employeeId) return false;
      const shift = all.find(record => record.kind === "shiftTypes" && record.id === entry.shiftTypeId);
      if (shift?.category !== "work") return false;
      return entry.date === today || entry.date === yesterday && open.some(item => item.id === entry.id);
    })
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.plannedStart).localeCompare(String(b.plannedStart)))
    .map(entry => {
      const shift = all.find(record => record.kind === "shiftTypes" && record.id === entry.shiftTypeId)!;
      const departmentId = entry.departmentId ?? all.find(record => record.kind === "employees" && record.id === employeeId)?.departmentId;
      const department = all.find(record => record.kind === "departments" && record.id === departmentId);
      const entryIsOpen = open.some(item => item.id === entry.id);
      return {
        id: entry.id,
        date: entry.date,
        departmentName: department?.name ?? "Sektor",
        shiftCode: shift.code,
        shiftName: shift.name,
        plannedStart: entry.plannedStart,
        plannedEnd: entry.plannedEnd,
        actualStart: entry.actualStart ?? null,
        actualEnd: entry.actualEnd ?? null,
        canClockIn: entry.date === today && !entry.actualStart && !entry.actualEnd && open.length === 0,
        canClockOut: entryIsOpen,
      };
    });
}

router.post("/kiosk/verify", async (req, res): Promise<void> => {
  if (req.hr.role !== "kiosk") throw new HrError(403, "Samo kiosk nalog može da koristi čekiranje.");
  const input = VerifyKioskEmployeeBody.parse(req.body);
  assertPinAttempts(req.hr.userId);
  const activeEmployees = (await records(undefined, "employees")).filter(employee => employee.status === "active");
  const matches = await findAttendancePinMatches(activeEmployees, input.pin);
  if (matches.length !== 1) {
    recordPinFailure(req.hr.userId);
    throw new HrError(matches.length > 1 ? 409 : 403,
      matches.length > 1 ? "Ovaj PIN je dodeljen više zaposlenih. Obratite se vlasniku." : "PIN nije ispravan.");
  }
  const employee = matches[0];
  clearPinFailures(req.hr.userId);
  const now = belgradeNow();
  const result = {
    employee: kioskEmployee(employee),
    shifts: kioskShifts(employee.id, now.date, await records(), await entries()),
  };
  res.setHeader("Cache-Control", "no-store, private");
  res.json(VerifyKioskEmployeeResponse.parse(result));
});

router.post("/kiosk/punch", async (req, res): Promise<void> => {
  if (req.hr.role !== "kiosk") throw new HrError(403, "Samo kiosk nalog može da evidentira dolazak i odlazak.");
  const input = PunchKioskShiftBody.parse(req.body);
  const result = await atomic(async c => {
    const employee = await verifyEmployee(req.hr.userId, input.employeeId, input.pin, c);
    const now = belgradeNow();
    const all = await records(c);
    const schedule = await entries(c);
    const entry = schedule.find(item => item.id === input.entryId && item.employeeId === employee.id);
    if (!entry) throw new HrError(404, "Planirana smena nije pronađena.");
    const shift = all.find(record => record.kind === "shiftTypes" && record.id === entry.shiftTypeId);
    if (shift?.category !== "work") throw new HrError(409, "Čekiranje je dostupno samo za radnu smenu.");

    const previous = previousDay(now.date);
    if (input.action === "start") {
      if (entry.date !== now.date) throw new HrError(409, "Dolazak može da se čekira samo za današnju planiranu smenu.");
      if (entry.actualStart || entry.actualEnd) throw new HrError(409, "Dolazak za ovu smenu je već evidentiran.");
      const openShift = schedule.find(item =>
        item.employeeId === employee.id && item.id !== entry.id &&
        item.date >= previous && item.date <= now.date && item.actualStart && !item.actualEnd &&
        all.some(record => record.kind === "shiftTypes" && record.id === item.shiftTypeId && record.category === "work"));
      if (openShift) throw new HrError(409, "Prvo evidentirajte odlazak sa prethodne smene.");
    } else {
      if (!entry.actualStart || entry.actualEnd || entry.date < previous || entry.date > now.date) {
        throw new HrError(409, "Za ovu smenu nema otvorenog čekiranja.");
      }
      if (entry.actualStart === now.time) throw new HrError(409, "Vreme odlaska ne može biti isto kao vreme dolaska.");
    }

    const before = { actualStart: entry.actualStart ?? null, actualEnd: entry.actualEnd ?? null };
    const updated = {
      ...entry,
      actualStart: input.action === "start" ? now.time : entry.actualStart,
      actualEnd: input.action === "end" ? now.time : entry.actualEnd ?? null,
    };
    await c.query(
      "UPDATE hr_schedule SET payload=$2,version=version+1 WHERE id=$1 AND version=$3",
      [entry.id, seal(updated), entry.version],
    );
    await audit(c, req.hr.userId, input.action === "start" ? "Čekiran dolazak" : "Čekiran odlazak",
      "schedule", entry.id, before, { actualStart: updated.actualStart, actualEnd: updated.actualEnd });
    const departmentId = entry.departmentId ?? employee.departmentId;
    const department = all.find(record => record.kind === "departments" && record.id === departmentId);
    return {
      action: input.action,
      date: entry.date,
      departmentName: department?.name ?? "Sektor",
      shiftCode: shift.code,
      shiftName: shift.name,
      plannedStart: entry.plannedStart,
      plannedEnd: entry.plannedEnd,
      actualStart: updated.actualStart,
      actualEnd: updated.actualEnd,
    };
  });
  res.setHeader("Cache-Control", "no-store, private");
  res.json(PunchKioskShiftResponse.parse(result));
});

router.put("/employees/:id/attendance-pin", async (req, res): Promise<void> => {
  owner(req);
  const params = SetEmployeeAttendancePinParams.parse(req.params);
  const input = SetEmployeeAttendancePinBody.parse(req.body);
  const saved = await atomic(async c => {
    const employee = (await records(c, "employees")).find(record => record.id === params.id);
    if (!employee) throw new HrError(404, "Zaposleni nije pronađen.");
    const duplicatePin = await findAttendancePinMatches(
      (await records(c, "employees")).filter(candidate => candidate.id !== employee.id),
      input.pin,
    );
    if (duplicatePin.length) throw new HrError(409, "Ovaj PIN je već dodeljen drugom zaposlenom.");
    const credential = await createAttendancePinCredential(input.pin);
    const updated = await putRecord(c, "employees", {
      ...employee,
      ...credential,
    });
    await audit(c, req.hr.userId, employee.attendancePinHash ? "Promena PIN-a za čekiranje" : "Postavljen PIN za čekiranje",
      "employees", employee.id, { hasAttendancePin: Boolean(employee.attendancePinHash) }, { hasAttendancePin: true });
    return { employeeId: updated.id, hasPin: true };
  });
  res.json(SetEmployeeAttendancePinResponse.parse(saved));
});

export default router;
