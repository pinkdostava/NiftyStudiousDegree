import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import {
  VerifyKioskEmployeeBody,
  VerifyKioskEmployeeResponse,
  PunchKioskShiftBody,
  PunchKioskShiftResponse,
  PunchKioskUnplannedAttendanceBody,
  PunchKioskUnplannedAttendanceResponse,
  GetUnplannedAttendanceResponse,
  ConfirmUnplannedAttendanceParams,
  ConfirmUnplannedAttendanceBody,
  ConfirmUnplannedAttendanceResponse,
  CreateKioskShiftRequestBody,
  CreateKioskShiftRequestResponse,
  CancelKioskShiftRequestParams,
  CancelKioskShiftRequestBody,
  CancelKioskShiftRequestResponse,
  SetEmployeeAttendancePinParams,
  SetEmployeeAttendancePinBody,
  SetEmployeeAttendancePinResponse,
} from "@workspace/api-zod";
import { atomic, records, entries, putRecord, audit, seal, settings, HrError, dateValid, type Data } from "../lib/hr-store";
import { createAttendancePinCredential, findAttendancePinMatches, matchesAttendancePin } from "../lib/hr-kiosk-pin";
import { owner } from "../middlewares/hr-auth";
import { saveCell, applyLeave } from "../lib/hr-schedule";
import { actualPunchDurationMinutes, canAddAdditionalWorkEntry, canPunchEntryToday, canStartUnplannedAttendance, suggestedShiftForPunch } from "../lib/hr-unplanned-attendance";
import { employeeHasSlavaOn } from "../lib/hr-slava";
import { actualPunchIntervals, appendPunchEnd, appendPunchStart, hasOpenPunch, mergePunchIntervals, punchSummaryFields } from "../lib/hr-attendance-intervals";
import { privateObjectFile } from "../lib/hr-object-storage";
import { createKioskPhotoToken, verifyKioskPhotoToken } from "../lib/hr-kiosk-photo";
import { sendAttendanceNotifications, sendShiftRequestNotifications, sendShiftRequestCancellationNotifications, type AttendanceEmailEvent, GmailNotificationError } from "../lib/hr-email-notifications";
import { assertShiftRequestRangeAllowed, kioskShiftRequestView, kioskTeamWishes, shiftRequestScheduleCancellationOutcome } from "../lib/hr-shift-requests";

const router: IRouter = Router();
const PIN_WINDOW_MS = 15 * 60 * 1000;
const PIN_FAILURE_LIMIT = 20;
const PIN_FAILURES = new Map<string, { count: number; until: number }>();

function kioskPhotoToken(employeeId: string) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new HrError(500, "Nedostaje bezbednosno podešavanje za fotografije.");
  return createKioskPhotoToken(employeeId, secret);
}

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

function nextDay(date: string) {
  return new Date(Date.parse(`${date}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
}

function isWorkEntry(entry: Data, all: Data[]) {
  return all.some(record => record.kind === "shiftTypes" && record.id === entry.shiftTypeId && record.category === "work");
}

function kioskEmployee(employee: Data) {
  return {
    id: employee.id,
    firstName: employee.firstName,
    lastName: employee.lastName,
    nickname: employee.nickname,
    profilePhotoUrl: employee.profilePhotoObjectPath
      ? `/api/hr/kiosk/photo/${encodeURIComponent(employee.id)}/${kioskPhotoToken(employee.id)}`
      : null,
  };
}

function kioskShifts(employeeId: string, today: string, nowTime: string, all: Data[], schedule: Data[], unplanned: Data[]) {
  const yesterday = previousDay(today);
  const open = schedule.filter(entry =>
    entry.employeeId === employeeId && entry.date >= yesterday && entry.date <= today &&
    hasOpenPunch(entry) &&
    all.some(record => record.kind === "shiftTypes" && record.id === entry.shiftTypeId && record.category === "work"));
  const openUnplanned = unplanned.some(event =>
    event.employeeId === employeeId && !event.confirmedScheduleId && !event.actualEnd);
  return schedule
    .filter(entry => {
      if (entry.employeeId !== employeeId) return false;
      const shift = all.find(record => record.kind === "shiftTypes" && record.id === entry.shiftTypeId);
      if (shift?.category !== "work") return false;
      return canPunchEntryToday(entry, today, nowTime) ||
        entry.date === yesterday && hasOpenPunch(entry) && open.some(item => item.id === entry.id);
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
        actualIntervals: actualPunchIntervals(entry),
        canClockIn: canPunchEntryToday(entry, today, nowTime) &&
          !hasOpenPunch(entry) && open.length === 0 && !openUnplanned,
        canClockOut: entryIsOpen,
      };
    });
}

function kioskUnplannedPunch(employeeId: string, today: string, events: Data[]) {
  const yesterday = previousDay(today);
  const mine = events.filter(event => event.employeeId === employeeId && !event.confirmedScheduleId);
  const open = mine.filter(event => !event.actualEnd)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.actualStart).localeCompare(String(a.actualStart)))[0];
  if (open) {
    return {
      id: open.id,
      date: open.date,
      actualStart: open.actualStart,
      actualEnd: null,
      actualEndDate: null,
      status: "open",
      canClockOut: open.date === today || open.date === yesterday,
    };
  }
  const waiting = mine.filter(event => event.actualEnd &&
    (event.date === today || event.actualEndDate === today))
    .sort((a, b) => String(b.actualEndDate ?? b.date).localeCompare(String(a.actualEndDate ?? a.date)) ||
      String(b.actualStart).localeCompare(String(a.actualStart)))[0];
  if (!waiting) return null;
  return {
    id: waiting.id,
    date: waiting.date,
    actualStart: waiting.actualStart,
    actualEnd: waiting.actualEnd,
    actualEndDate: waiting.actualEndDate ?? null,
    status: "awaiting_confirmation",
    canClockOut: false,
  };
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
  const all = await records();
  const schedule = await entries();
  const unplanned = await records(undefined, "unplannedAttendance");
  const shifts = kioskShifts(employee.id, now.date, now.time, all, schedule, unplanned);
  const openUnplanned = kioskUnplannedPunch(employee.id, now.date, unplanned);
  const shiftRequests = all
    .filter(record => record.kind === "shiftRequests")
    .filter(request => request.employeeId === employee.id)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) ||
      String(b.submittedAt).localeCompare(String(a.submittedAt)))
    .map(kioskShiftRequestView);
  const teamWishes = kioskTeamWishes(all, employee.id, now.date);
  const shiftOptions = all
    .filter(record => record.kind === "shiftTypes" && record.category === "work")
    .sort((a, b) => {
      const rank = (shift: Data) => {
        const label = `${shift.code ?? ""} ${shift.name ?? ""}`.normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "").toLowerCase();
        if (/^(?:i\b|1(?:\.|$)|.*\bprv)/.test(label)) return 0;
        if (/^(?:ii\b|2(?:\.|$)|.*\bdrug)/.test(label)) return 1;
        if (/^(?:iii\b|3(?:\.|$)|.*\btrec)/.test(label)) return 2;
        return 3;
      };
      return rank(a) - rank(b) ||
        String(a.start ?? "").localeCompare(String(b.start ?? "")) ||
        String(a.name ?? "").localeCompare(String(b.name ?? ""), "sr-Latn");
    })
    .map(shift => ({
      id: String(shift.id),
      name: String(shift.name),
      code: String(shift.code),
      start: String(shift.start),
      end: String(shift.end),
    }));
  const result = {
    employee: kioskEmployee(employee),
    shifts,
    shiftOptions,
    shiftRequests,
    teamWishes,
    canClockUnscheduled: shifts.length === 0 && canStartUnplannedAttendance(employee.id, now.date, all, schedule, unplanned),
    unplannedPunch: openUnplanned,
  };
  res.setHeader("Cache-Control", "no-store, private");
  res.json(VerifyKioskEmployeeResponse.parse(result));
});

router.post("/kiosk/shift-requests", async (req, res): Promise<void> => {
  if (req.hr.role !== "kiosk") throw new HrError(403, "Samo nalog za čekiranje može da šalje želje za raspored.");
  const input = CreateKioskShiftRequestBody.parse(req.body);
  const result = await atomic(async c => {
    const employee = await verifyEmployee(req.hr.userId, input.employeeId, input.pin, c);
    const today = belgradeNow().date;
    assertShiftRequestRangeAllowed(input.date, input.endDate, input.requestType, today);
    const all = await records(c);
    const shift = input.requestType === "shift"
      ? all.find(record => record.kind === "shiftTypes" && record.id === input.shiftTypeId && record.category === "work")
      : undefined;
    if (input.requestType === "shift" && !shift) {
      throw new HrError(400, "Izaberite važeću radnu smenu.");
    }
    if (input.requestType !== "shift" && input.shiftTypeId !== null) {
      throw new HrError(400, "Smena se bira samo za želju za radnom smenom.");
    }
    const request = await putRecord(c, "shiftRequests", {
      id: randomUUID(),
      employeeId: employee.id,
      date: input.date,
      endDate: input.endDate,
      requestType: input.requestType,
      shiftTypeId: shift?.id ?? null,
      shiftName: shift?.name ?? null,
      shiftCode: shift?.code ?? null,
      note: input.note.trim(),
      status: "new",
      submittedAt: new Date().toISOString(),
      reviewedAt: null,
      reviewedBy: null,
      cancelledAt: null,
      cancellationOutcome: null,
    });
    await audit(c, req.hr.userId, "Poslata želja za raspored", "shiftRequests", request.id, null, {
      employeeId: employee.id, date: request.date, requestType: request.requestType,
    });
    return {
      response: kioskShiftRequestView(request),
      notification: {
        recipients: all
          .filter(record => record.kind === "members" && record.role === "owner" && typeof record.email === "string")
          .map(record => record.email as string),
        employeeName: `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim() || employee.nickname || "Zaposleni",
        requestType: input.requestType,
        date: input.date,
        endDate: input.endDate,
        shiftName: shift?.name ?? null,
        shiftCode: shift?.code ?? null,
      },
    };
  });
  try {
    await sendShiftRequestNotifications(result.notification);
  } catch (error) {
    req.log.warn({ status: error instanceof GmailNotificationError ? error.status : undefined },
      "Could not send Gmail shift request notification");
  }
  res.setHeader("Cache-Control", "no-store, private");
  res.json(CreateKioskShiftRequestResponse.parse(result.response));
});

router.post("/kiosk/shift-requests/:id/cancel", async (req, res): Promise<void> => {
  if (req.hr.role !== "kiosk") throw new HrError(403, "Samo nalog za čekiranje može da otkaže želju za raspored.");
  const { id } = CancelKioskShiftRequestParams.parse(req.params);
  const input = CancelKioskShiftRequestBody.parse(req.body);
  const result = await atomic(async c => {
    const employee = await verifyEmployee(req.hr.userId, input.employeeId, input.pin, c);
    const all = await records(c);
    const request = all.find(record =>
      record.kind === "shiftRequests" && record.id === id && record.employeeId === employee.id);
    if (!request) throw new HrError(404, "Vaša želja nije pronađena.");
    if (request.status === "cancelled") throw new HrError(409, "Ova želja je već otkazana.");

    let outcome: "removed" | "preserved_started" | "preserved_changed" | "not_linked" = "not_linked";
    if (request.status === "approved" && request.linkedScheduleId) {
      const linked = (await entries(c)).find(entry => entry.id === request.linkedScheduleId);
      outcome = shiftRequestScheduleCancellationOutcome(request.id, linked);
      if (linked && outcome === "removed") {
        await c.query("DELETE FROM hr_schedule WHERE id=$1", [linked.id]);
        await audit(c, req.hr.userId, "Uklanjanje otkazane želje iz rasporeda", "schedule", linked.id, linked, null);
      }
    } else if (request.status === "approved" && request.linkedLeaveId) {
      const leave = all.find(record =>
        record.kind === "leaves" && record.id === request.linkedLeaveId);
      if (leave && leave.sourceShiftRequestId === request.id) {
        const leaveCells = (await entries(c)).filter(entry => entry.sourceLeaveId === leave.id);
        const changedCell = leaveCells.some(entry => entry.sourceShiftRequestId !== request.id);
        const startedCell = leaveCells.some(entry =>
          entry.actualStart || entry.actualEnd ||
          (Array.isArray(entry.actualIntervals) && entry.actualIntervals.length > 0));
        if (changedCell) {
          outcome = "preserved_changed";
        } else if (startedCell) {
          outcome = "preserved_started";
        } else {
          const rules = await settings(c);
          await applyLeave(c, { ...leave, status: "cancelled" }, req.hr.userId, all, rules, {
            shiftRequestId: request.id,
          });
          await c.query("DELETE FROM hr_records WHERE id=$1 AND kind='leaves'", [leave.id]);
          await audit(c, req.hr.userId, "Uklanjanje otkazanog odmora", "leaves", leave.id, leave, null);
          outcome = "removed";
        }
      } else if (leave) {
        outcome = "preserved_changed";
      }
    }

    const cancelled = await putRecord(c, "shiftRequests", {
      ...request,
      status: "cancelled",
      cancelledAt: new Date().toISOString(),
      cancelledBy: req.hr.userId,
      cancellationOutcome: outcome,
    });
    await audit(c, req.hr.userId, "Zaposleni otkazao želju za raspored", "shiftRequests", cancelled.id,
      { status: request.status, linkedScheduleId: request.linkedScheduleId ?? null, linkedLeaveId: request.linkedLeaveId ?? null },
      { status: cancelled.status, cancelledAt: cancelled.cancelledAt, cancellationOutcome: outcome });
    return {
      response: kioskShiftRequestView(cancelled),
      notification: {
        recipients: all
          .filter(record => record.kind === "members" && record.role === "owner" && typeof record.email === "string")
          .map(record => record.email as string),
        employeeName: `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim() || employee.nickname || "Zaposleni",
        requestType: request.requestType,
        date: String(request.date),
        endDate: typeof request.endDate === "string" ? request.endDate : null,
        shiftName: request.shiftName ?? null,
        shiftCode: request.shiftCode ?? null,
        cancellationOutcome: outcome,
      },
    };
  });
  let ownerNotified = false;
  try {
    ownerNotified = await sendShiftRequestCancellationNotifications(result.notification);
  } catch (error) {
    req.log.warn({ status: error instanceof GmailNotificationError ? error.status : undefined },
      "Could not send Gmail shift request cancellation notification");
  }
  res.setHeader("Cache-Control", "no-store, private");
  res.json(CancelKioskShiftRequestResponse.parse({ ...result.response, ownerNotified }));
});

router.get("/kiosk/photo/:employeeId/:token", async (req, res) => {
  if (req.hr.role !== "kiosk") throw new HrError(403, "Samo nalog za čekiranje može da prikaže fotografiju.");
  const secret = process.env.SESSION_SECRET;
  if (!secret || !verifyKioskPhotoToken(req.params.employeeId, req.params.token, secret)) {
    throw new HrError(403, "Veza za fotografiju je istekla. Ponovo unesite PIN.");
  }
  const employee = (await records(undefined, "employees")).find(record =>
    record.id === req.params.employeeId && record.status === "active");
  if (!employee?.profilePhotoObjectPath ||
    !["image/jpeg", "image/png"].includes(String(employee.profilePhotoMimeType))) {
    throw new HrError(404, "Fotografija zaposlenog nije pronađena.");
  }
  const file = privateObjectFile(employee.profilePhotoObjectPath);
  const [exists] = await file.exists();
  if (!exists) throw new HrError(404, "Fotografija zaposlenog nije pronađena.");
  const [metadata] = await file.getMetadata();
  if (String(metadata.contentType ?? "") !== employee.profilePhotoMimeType ||
    Number(metadata.size) !== Number(employee.profilePhotoSizeBytes)) {
    throw new HrError(404, "Fotografija zaposlenog nije dostupna.");
  }
  res.setHeader("Content-Type", employee.profilePhotoMimeType);
  res.setHeader("Content-Disposition", "inline");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  file.createReadStream().on("error", error => {
    if (!res.headersSent) res.status(500);
    res.end();
    req.log.error({ err: error }, "Kiosk employee photo stream failed");
  }).pipe(res);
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
      if (!canPunchEntryToday(entry, now.date, now.time)) throw new HrError(409, "Dolazak može da se čekira samo za važeću današnju smenu.");
      if (hasOpenPunch(entry)) throw new HrError(409, "Za ovu smenu već postoji otvoren dolazak.");
      const openShift = schedule.find(item =>
        item.employeeId === employee.id && item.id !== entry.id &&
        item.date >= previous && item.date <= now.date && hasOpenPunch(item) &&
        all.some(record => record.kind === "shiftTypes" && record.id === item.shiftTypeId && record.category === "work"));
      if (openShift) throw new HrError(409, "Prvo evidentirajte odlazak sa prethodne smene.");
      const openUnplanned = (await records(c, "unplannedAttendance")).some(event =>
        event.employeeId === employee.id && !event.confirmedScheduleId && !event.actualEnd);
      if (openUnplanned) throw new HrError(409, "Prvo evidentirajte odlazak van rasporeda.");
    } else {
      const last = actualPunchIntervals(entry).at(-1);
      if (!last || last.end || entry.date < previous || entry.date > now.date) {
        throw new HrError(409, "Za ovu smenu nema otvorenog čekiranja.");
      }
      if (!actualPunchDurationMinutes(last.startDate, last.start, now.date, now.time)) {
        throw new HrError(409, "Vreme odlaska mora biti posle dolaska i najviše 24 sata kasnije.");
      }
    }

    let intervals;
    try {
      intervals = input.action === "start"
        ? appendPunchStart(entry, now.date, now.time)
        : appendPunchEnd(entry, now.date, now.time);
    } catch (error) {
      throw new HrError(409, error instanceof Error ? error.message : "Neispravno vreme čekiranja.");
    }
    const before = { actualStart: entry.actualStart ?? null, actualEnd: entry.actualEnd ?? null, actualIntervals: actualPunchIntervals(entry) };
    const updated = { ...entry, ...punchSummaryFields(intervals) };
    const changed = await c.query(
      "UPDATE hr_schedule SET payload=$2,version=version+1 WHERE id=$1 AND version=$3",
      [entry.id, seal(updated), entry.version],
    );
    if (!changed.rowCount) throw new HrError(409, "Smena je promenjena. Ponovo unesite PIN i pokušajte ponovo.");
    await audit(c, req.hr.userId, input.action === "start" ? "Čekiran dolazak" : "Čekiran odlazak",
      "schedule", entry.id, before, { actualStart: updated.actualStart, actualEnd: updated.actualEnd, actualIntervals: updated.actualIntervals });
    const departmentId = entry.departmentId ?? employee.departmentId;
    const department = all.find(record => record.kind === "departments" && record.id === departmentId);
    const recipients = all
      .filter(record => record.kind === "members" && record.role === "owner" && typeof record.email === "string")
      .map(record => record.email as string);
    return {
      response: {
        action: input.action,
        date: entry.date,
        departmentName: department?.name ?? "Sektor",
        shiftCode: shift.code,
        shiftName: shift.name,
        plannedStart: entry.plannedStart,
        plannedEnd: entry.plannedEnd,
        actualStart: updated.actualStart,
        actualEnd: updated.actualEnd,
      },
      notification: {
        recipients,
        employeeName: `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim() || employee.nickname || "Zaposleni",
        action: input.action,
        date: now.date,
        time: now.time,
        departmentName: department?.name ?? "Sektor",
        shiftCode: shift.code,
        shiftName: shift.name,
        plannedStart: entry.plannedStart,
        plannedEnd: entry.plannedEnd,
      } satisfies AttendanceEmailEvent,
    };
  });
  try {
    await sendAttendanceNotifications(result.notification);
  } catch (error) {
    req.log.warn({ status: error instanceof GmailNotificationError ? error.status : undefined },
      "Could not send Gmail attendance notification");
  }
  res.setHeader("Cache-Control", "no-store, private");
  res.json(PunchKioskShiftResponse.parse(result.response));
});

router.post("/kiosk/unplanned-punch", async (req, res): Promise<void> => {
  if (req.hr.role !== "kiosk") throw new HrError(403, "Samo kiosk nalog može da evidentira dolazak i odlazak.");
  const input = PunchKioskUnplannedAttendanceBody.parse(req.body);
  const result = await atomic(async c => {
    const employee = await verifyEmployee(req.hr.userId, input.employeeId, input.pin, c);
    const now = belgradeNow();
    const all = await records(c);
    const schedule = await entries(c);
    const events = await records(c, "unplannedAttendance");
    const mine = events.filter(event => event.employeeId === employee.id && !event.confirmedScheduleId);

    if (input.action === "start") {
      if (schedule.some(entry => entry.employeeId === employee.id && entry.date === now.date && isWorkEntry(entry, all))) {
        throw new HrError(409, "Za danas već postoji planirana radna smena. Čekirajte dolazak u toj smeni.");
      }
      if (schedule.some(entry => entry.employeeId === employee.id && entry.date === now.date &&
        !isWorkEntry(entry, all) && all.some(record => record.kind === "shiftTypes" && record.id === entry.shiftTypeId && record.category !== "off"))) {
        throw new HrError(409, "Za danas postoji evidentirano odsustvo. Obratite se vlasniku pre čekiranja.");
      }
      if (schedule.some(entry =>
        entry.employeeId === employee.id && entry.date >= previousDay(now.date) && entry.date <= now.date &&
        hasOpenPunch(entry) && isWorkEntry(entry, all))) {
        throw new HrError(409, "Prvo evidentirajte odlazak sa prethodne smene.");
      }
      if (mine.some(event => !event.actualEnd)) {
        throw new HrError(409, "Već postoji otvoreno čekiranje. Prvo evidentirajte odlazak.");
      }
      const event = await putRecord(c, "unplannedAttendance", {
        id: randomUUID(),
        employeeId: employee.id,
        date: now.date,
        actualStart: now.time,
        actualEnd: null,
        actualEndDate: null,
        confirmedScheduleId: null,
      });
      await audit(c, req.hr.userId, "Dolazak van rasporeda", "unplannedAttendance", event.id, null, {
        employeeId: employee.id, date: event.date, actualStart: event.actualStart,
      });
      const recipients = all
        .filter(record => record.kind === "members" && record.role === "owner" && typeof record.email === "string")
        .map(record => record.email as string);
      return {
        response: { action: input.action, date: event.date, actualStart: event.actualStart, actualEnd: null, actualEndDate: null },
        notification: {
          recipients,
          employeeName: `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim() || employee.nickname || "Zaposleni",
          action: input.action,
          date: now.date,
          time: now.time,
        } satisfies AttendanceEmailEvent,
      };
    }

    const open = mine.filter(event => !event.actualEnd && event.date >= previousDay(now.date) && event.date <= now.date)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
    if (!open) throw new HrError(409, "Nema otvorenog čekiranja van rasporeda za danas ili prethodni dan.");
    if (now.date !== open.date && now.date !== nextDay(open.date)) {
      throw new HrError(409, "Ovo čekiranje je starije od jednog dana. Obratite se vlasniku.");
    }
    if (actualPunchDurationMinutes(open.date, open.actualStart, now.date, now.time) === null) {
      throw new HrError(409, "Vreme odlaska nije ispravno za ovu smenu. Obratite se vlasniku.");
    }
    const updated = await putRecord(c, "unplannedAttendance", {
      ...open, actualEnd: now.time, actualEndDate: now.date,
    });
    await audit(c, req.hr.userId, "Odlazak van rasporeda", "unplannedAttendance", updated.id,
      { actualStart: open.actualStart, actualEnd: null },
      { actualStart: updated.actualStart, actualEnd: updated.actualEnd, actualEndDate: updated.actualEndDate });
    const recipients = all
      .filter(record => record.kind === "members" && record.role === "owner" && typeof record.email === "string")
      .map(record => record.email as string);
    return {
      response: {
        action: input.action, date: updated.date, actualStart: updated.actualStart,
        actualEnd: updated.actualEnd, actualEndDate: updated.actualEndDate,
      },
      notification: {
        recipients,
        employeeName: `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim() || employee.nickname || "Zaposleni",
        action: input.action,
        date: now.date,
        time: now.time,
      } satisfies AttendanceEmailEvent,
    };
  });
  try {
    await sendAttendanceNotifications(result.notification);
  } catch (error) {
    req.log.warn({ status: error instanceof GmailNotificationError ? error.status : undefined },
      "Could not send Gmail attendance notification");
  }
  res.setHeader("Cache-Control", "no-store, private");
  res.json(PunchKioskUnplannedAttendanceResponse.parse(result.response));
});

router.get("/attendance/unplanned", async (req, res): Promise<void> => {
  owner(req);
  const all = await records();
  const schedule = await entries();
  const employees = new Map(all.filter(record => record.kind === "employees").map(employee => [employee.id, employee]));
  const shifts = all.filter(record => record.kind === "shiftTypes" && record.category === "work");
  const result = (await records(undefined, "unplannedAttendance"))
    .filter(event => !event.confirmedScheduleId)
    .map(event => {
      const employee = employees.get(event.employeeId);
      const suggestion = event.actualEnd ? suggestedShiftForPunch(event.actualStart, event.actualEnd, shifts) : undefined;
      const dayEntries = schedule.filter(entry => entry.employeeId === event.employeeId && entry.date === event.date);
      const suggestedEntry = dayEntries.find(entry =>
        entry.shiftTypeId === suggestion?.id &&
        (entry.departmentId ?? employee?.departmentId) === (event.departmentId ?? employee?.departmentId));
      const sameDepartmentEntries = dayEntries.filter(entry =>
        (entry.departmentId ?? employee?.departmentId) === (event.departmentId ?? employee?.departmentId));
      const existing = suggestedEntry ?? (sameDepartmentEntries.length === 1
        ? sameDepartmentEntries[0]
        : dayEntries.length === 1 ? dayEntries[0] : undefined);
      const existingShift = existing && all.find(record => record.kind === "shiftTypes" && record.id === existing.shiftTypeId);
      const hasSlava = Boolean(employee && employeeHasSlavaOn(employee, event.date));
      const existingCategory = hasSlava ? "slava" : existing && existingShift?.category === "work"
        ? "work"
        : dayEntries.length > 1 ? "multiple" : existingShift?.category ?? null;
      return {
        id: event.id,
        employeeId: event.employeeId,
        employeeName: `${employee?.firstName ?? ""} ${employee?.lastName ?? ""}`.trim(),
        nickname: employee?.nickname ?? "",
        date: event.date,
        actualStart: event.actualStart,
        actualEnd: event.actualEnd ?? null,
        actualEndDate: event.actualEndDate ?? null,
        departmentId: event.departmentId ?? employee?.departmentId ?? null,
        suggestedShiftTypeId: suggestion?.id ?? null,
        suggestedShiftName: suggestion?.name ?? null,
        suggestedShiftCode: suggestion?.code ?? null,
        existingEntryId: existing?.id ?? null,
        existingShiftTypeId: existing?.shiftTypeId ?? null,
        existingDepartmentId: existing ? existing.departmentId ?? employee?.departmentId ?? null : null,
        existingEntryCategory: existingCategory,
        existingEntryLabel: hasSlava ? "Slava · plaćeno odsustvo" : dayEntries.length > 1 ? "Više unosa u rasporedu" : existingShift?.name ?? null,
        canAddAdditionalWork: canAddAdditionalWorkEntry(dayEntries, all),
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.actualStart.localeCompare(b.actualStart));
  res.setHeader("Cache-Control", "no-store, private");
  res.json(GetUnplannedAttendanceResponse.parse(result));
});

router.post("/attendance/unplanned/:id/confirm", async (req, res): Promise<void> => {
  owner(req);
  const { id } = ConfirmUnplannedAttendanceParams.parse(req.params);
  const input = ConfirmUnplannedAttendanceBody.parse(req.body);
  const result = await atomic(async c => {
    const event = (await records(c, "unplannedAttendance")).find(record => record.id === id);
    if (!event) throw new HrError(404, "Čekiranje van rasporeda nije pronađeno.");
    if (event.confirmedScheduleId) throw new HrError(409, "Ovo čekiranje je već potvrđeno.");
    const actualEnd = event.actualEnd ?? input.actualEnd;
    const actualEndDate = event.actualEndDate ?? input.actualEndDate;
    if (!actualEnd || !actualEndDate) throw new HrError(400, "Unesite stvarno vreme i datum odlaska pre potvrde.");
    if (event.actualEnd && (input.actualEnd || input.actualEndDate)) {
      throw new HrError(409, "Sačuvano vreme odlaska se ne može prepisati potvrdom.");
    }
    if (!dateValid(actualEndDate) || actualEndDate > belgradeNow().date ||
        actualPunchDurationMinutes(event.date, event.actualStart, actualEndDate, actualEnd) === null) {
      throw new HrError(400, "Datum i vreme odlaska moraju biti u okviru smene do 24 sata.");
    }

    const all = await records(c);
    const employee = all.find(record => record.kind === "employees" && record.id === event.employeeId);
    const shift = all.find(record => record.kind === "shiftTypes" && record.id === input.shiftTypeId);
    if (!employee || !shift || shift.category !== "work") throw new HrError(400, "Izaberite postojeću radnu smenu.");
    if (!shift.start || !shift.end) throw new HrError(400, "Izabrana smena nema podešeno planirano vreme.");
    if (!all.some(record => record.kind === "departments" && record.id === input.departmentId)) {
      throw new HrError(400, "Izaberite postojeći sektor.");
    }

    const dayEntries = (await entries(c)).filter(entry => entry.employeeId === employee.id && entry.date === event.date);
    const departmentMatches = (entry: Data) => (entry.departmentId ?? employee.departmentId) === input.departmentId;
    const existingWork = dayEntries.find(entry =>
      entry.shiftTypeId === shift.id && departmentMatches(entry) && isWorkEntry(entry, all));
    let replacedOff: Data | undefined;
    if (dayEntries.length && !existingWork) {
      if (dayEntries.length === 1) {
        const existingShift = all.find(record => record.kind === "shiftTypes" && record.id === dayEntries[0].shiftTypeId);
        if (existingShift?.category === "off" && !dayEntries[0].sourceLeaveId) replacedOff = dayEntries[0];
      }
      const addAsAdditionalWork = input.confirmMultiAssignment === true && canAddAdditionalWorkEntry(dayEntries, all);
      if (!replacedOff && !addAsAdditionalWork) {
        if (canAddAdditionalWorkEntry(dayEntries, all)) {
          throw new HrError(409, "Potvrdite da čekirani period treba dodati kao dodatnu smenu istog dana.");
        }
        throw new HrError(409, "Za ovaj datum već postoji druga smena ili odsustvo. Izaberite postojeću smenu ili razrešite raspored pre potvrde.");
      }
    }
    const addedInterval = { startDate: event.date, start: event.actualStart, endDate: actualEndDate, end: actualEnd };
    let actualIntervals;
    try {
      actualIntervals = mergePunchIntervals(
        existingWork ? actualPunchIntervals(existingWork) : [],
        addedInterval,
      );
    } catch (error) {
      throw new HrError(409, error instanceof Error ? error.message : "Vremena čekiranja se preklapaju.");
    }
    const summary = punchSummaryFields(actualIntervals);
    const target = existingWork ?? replacedOff;
    const saved = await saveCell(c, {
      ...(target ? { id: target.id, version: target.version } : {}),
      employeeId: employee.id,
      date: event.date,
      shiftTypeId: shift.id,
      departmentId: input.departmentId,
      plannedStart: existingWork?.plannedStart ?? shift.start,
      plannedEnd: existingWork?.plannedEnd ?? shift.end,
      extraPlannedMinutes: existingWork?.extraPlannedMinutes ?? 0,
      reducedWorkMinutes: existingWork?.reducedWorkMinutes ?? 0,
      actualStart: summary.actualStart,
      actualEnd: summary.actualEnd,
      actualEndDate: summary.actualEndDate,
      actualIntervals,
      ...(dayEntries.length && !existingWork && !replacedOff ? { confirmMultiAssignment: true } : {}),
      note: existingWork?.note ?? "Potvrđeno iz čekiranja van rasporeda",
    }, req.hr.userId, { allowHistoricalBeforeHireDate: true });

    const updatedEvent = await putRecord(c, "unplannedAttendance", {
      ...event,
      actualEnd,
      actualEndDate,
      confirmedScheduleId: saved.id,
      confirmedAt: new Date().toISOString(),
      confirmedBy: req.hr.userId,
    });
    await audit(c, req.hr.userId, "Potvrđeno čekiranje van rasporeda", "unplannedAttendance", updatedEvent.id,
      { confirmedScheduleId: null, actualStart: event.actualStart, actualEnd: event.actualEnd ?? null },
      { confirmedScheduleId: saved.id, shiftTypeId: shift.id, departmentId: input.departmentId, actualStart: event.actualStart, actualEnd });
    return saved;
  });
  res.json(ConfirmUnplannedAttendanceResponse.parse(result));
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
