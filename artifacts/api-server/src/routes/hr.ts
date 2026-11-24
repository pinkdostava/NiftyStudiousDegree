import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { GetScheduleQueryParams, GetScheduleResponse, GetWorkspaceResponse, GetAttendanceAlertsResponse, GetAttendanceCoverageAlertsQueryParams, GetAttendanceCoverageAlertsResponse, GetAttendanceHistoryQueryParams, GetAttendanceHistoryResponse, SaveScheduleBody, SaveScheduleResponse, CopyScheduleBody, GetAnalyticsQueryParams, GetAnalyticsResponse, SavePayrollRunBody, DistributeShortageBody, DistributeShortageResponse, GetShiftRequestsQueryParams, GetShiftRequestsResponse, ReviewShiftRequestParams, ReviewShiftRequestBody, ReviewShiftRequestResponse } from "@workspace/api-zod";
import { hrAuth } from "../middlewares/hr-auth";
import { owner } from "../middlewares/hr-auth";
import { atomic, records, entries, settings, defaultSettings, monthValid, dateValid, HrError, audit, putRecord, type Data } from "../lib/hr-store";
import { analytics, analyticsDateRange, round } from "../lib/hr-hours";
import { calculateShortageDistribution, shortageDistributionSignature } from "../lib/hr-shortage-distribution";
import { attendanceAlerts } from "../lib/hr-attendance-alerts";
import { attendanceCoverageAlerts } from "../lib/hr-attendance-coverage";
import { buildAttendanceHistory } from "../lib/hr-attendance-history";
import { savePayrollRun } from "../lib/hr-payroll-runs";
import { saveCell, applyLeave } from "../lib/hr-schedule";
import { SLAVA_SHIFT_ID, withSlavaSchedule } from "../lib/hr-slava";
import { ownerShiftRequestView } from "../lib/hr-shift-requests";
import recordRoutes from "./hr-records";
import utilityRoutes from "./hr-utilities";
import dossierRoutes from "./hr-dossier";
import sheetsRoutes from "./hr-sheets";
import kioskRoutes from "./hr-kiosk";

const router: IRouter = Router();
router.use(hrAuth);
router.get("/workspace", async (req, res, next) => {
  if (req.hr.role !== "kiosk") { next(); return; }
  const empty: Data = {
    role: "kiosk",
    settings: defaultSettings,
    employees: [], departments: [], positions: [], shiftTypes: [], leaves: [],
    adjustments: [], payrollPayments: [], employeeLoans: [], offDayResolutions: [], slavaOverrides: [],
    members: [], contracts: [], documents: [], alertAcknowledgements: [],
    sheetSyncConfigs: [], salaryChanges: [], transportChanges: [], payrollRuns: [], audit: [],
  };
  res.json(GetWorkspaceResponse.parse(empty));
});
router.use(kioskRoutes);
router.use((req, res, next) => {
  if (req.hr.role === "kiosk") {
    res.status(403).json({ error: "Ovaj nalog može da koristi samo čekiranje dolaska i odlaska." });
    return;
  }
  next();
});
router.use(recordRoutes);
router.use(utilityRoutes);
router.use(dossierRoutes);
router.use(sheetsRoutes);

router.get("/attendance-alerts", async (req, res): Promise<void> => {
  const result = attendanceAlerts(await records(), await entries());
  res.setHeader("Cache-Control", "no-store, private");
  res.json(GetAttendanceAlertsResponse.parse(result));
});
router.get("/attendance-coverage-alerts", async (req, res): Promise<void> => {
  const filters = GetAttendanceCoverageAlertsQueryParams.parse(req.query);
  if (!dateValid(filters.fromDate) || !dateValid(filters.toDate) || filters.fromDate > filters.toDate) {
    throw new HrError(400, "Izaberite ispravan raspon datuma.");
  }
  const [all, storedSchedule, unplanned] = await Promise.all([
    records(),
    entries(),
    records(undefined, "unplannedAttendance"),
  ]);
  const schedule = withSlavaSchedule(all, storedSchedule, filters.fromDate, filters.toDate, req.hr.role, true);
  const result = attendanceCoverageAlerts(all, schedule, unplanned, filters.fromDate, filters.toDate);
  res.setHeader("Cache-Control", "no-store, private");
  res.json(GetAttendanceCoverageAlertsResponse.parse(result));
});
router.get("/attendance-history", async (req, res): Promise<void> => {
  const filters = GetAttendanceHistoryQueryParams.parse(req.query);
  if (filters.date && !dateValid(filters.date)) throw new HrError(400, "Izaberite ispravan datum.");
  if ((filters.fromDate && !dateValid(filters.fromDate)) || (filters.toDate && !dateValid(filters.toDate))) {
    throw new HrError(400, "Izaberite ispravan raspon datuma.");
  }
  if (filters.fromDate && filters.toDate && filters.fromDate > filters.toDate) {
    throw new HrError(400, "Datum „Od“ ne može biti posle datuma „Do“.");
  }
  const [all, storedSchedule, unplanned] = await Promise.all([
    records(),
    entries(),
    records(undefined, "unplannedAttendance"),
  ]);
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const startDate = filters.date ?? filters.fromDate ??
    `${(filters.toDate ?? today).slice(0, 4)}-01-01`;
  const endDate = filters.date ?? filters.toDate ?? today;
  if (startDate > endDate) throw new HrError(400, "Datum „Od“ ne može biti posle datuma „Do“.");
  const schedule = withSlavaSchedule(all, storedSchedule, startDate, endDate, req.hr.role, true);
  const result = buildAttendanceHistory(all, schedule, unplanned, filters.date
    ? filters
    : { ...filters, fromDate: startDate, toDate: endDate });
  res.setHeader("Cache-Control", "no-store, private");
  res.json(GetAttendanceHistoryResponse.parse(result));
});
router.get("/shift-requests", async (req, res): Promise<void> => {
  owner(req);
  const filters = GetShiftRequestsQueryParams.parse(req.query);
  if (filters.month && !monthValid(filters.month)) throw new HrError(400, "Izaberite ispravan mesec.");
  const monthStart = filters.month ? `${filters.month}-01` : undefined;
  const monthEnd = filters.month
    ? new Date(Date.UTC(Number(filters.month.slice(0, 4)), Number(filters.month.slice(5, 7)), 0)).toISOString().slice(0, 10)
    : undefined;
  const all = await records();
  const employees = new Map(all.filter(record => record.kind === "employees").map(employee => [employee.id, employee]));
  const departments = new Map(all.filter(record => record.kind === "departments").map(department => [department.id, department]));
  const result = all.filter(record => record.kind === "shiftRequests" &&
      (!filters.month || String(record.date) <= monthEnd! && String(record.endDate ?? record.date) >= monthStart!) &&
      (!filters.status || record.status === filters.status))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) ||
      String(a.submittedAt).localeCompare(String(b.submittedAt)))
    .map(request => ownerShiftRequestView(request, employees, departments));
  res.setHeader("Cache-Control", "no-store, private");
  res.json(GetShiftRequestsResponse.parse(result));
});
router.post("/shift-requests/:id/review", async (req, res): Promise<void> => {
  owner(req);
  const { id } = ReviewShiftRequestParams.parse(req.params);
  const input = ReviewShiftRequestBody.parse(req.body);
  const reviewNote = input.note.trim();
  if (!reviewNote) throw new HrError(400, "Unesite napomenu uz odluku.");
  const result = await atomic(async c => {
    const all = await records(c);
    const request = all.find(record => record.kind === "shiftRequests" && record.id === id);
    if (!request) throw new HrError(404, "Želja za raspored nije pronađena.");
    if (request.status === "approved" || request.status === "rejected" || request.status === "cancelled") {
      throw new HrError(409, "Za ovu želju je odluka već doneta.");
    }
    const employee = all.find(record => record.kind === "employees" && record.id === request.employeeId);
    if (!employee) throw new HrError(409, "Zaposleni povezan sa željom nije pronađen.");
    let linkedScheduleId: string | null = null;
    let linkedLeaveId: string | null = null;
    if (input.status === "approved") {
      if (request.requestType === "shift") {
        if (!request.shiftTypeId) throw new HrError(409, "Želji nedostaje izabrana smena.");
        const savedCell = await saveCell(c, {
          employeeId: employee.id,
          date: request.date,
          shiftTypeId: request.shiftTypeId,
          departmentId: employee.departmentId,
        }, req.hr.userId, { shiftRequestId: request.id });
        linkedScheduleId = savedCell.id;
      } else if (request.requestType === "off_day") {
        const offShift = all.find(record => record.kind === "shiftTypes" && record.category === "off");
        if (!offShift) throw new HrError(409, "Podesite tip smene za slobodan dan pre odobravanja želje.");
        const savedCell = await saveCell(c, {
          employeeId: employee.id,
          date: request.date,
          shiftTypeId: offShift.id,
          departmentId: employee.departmentId,
        }, req.hr.userId, { shiftRequestId: request.id });
        linkedScheduleId = savedCell.id;
      } else if (request.requestType === "vacation") {
        const leave = await putRecord(c, "leaves", {
          id: randomUUID(),
          employeeId: employee.id,
          type: "vacation",
          startDate: request.date,
          endDate: request.endDate,
          status: "approved",
          note: request.note ?? "",
          sourceShiftRequestId: request.id,
        });
        await applyLeave(c, leave, req.hr.userId, [...all, { ...leave, kind: "leaves" }], await settings(c), {
          shiftRequestId: request.id,
        });
        linkedLeaveId = leave.id;
      } else {
        throw new HrError(400, "Nepoznata vrsta želje.");
      }
    }
    let saved = request;
    saved = await putRecord(c, "shiftRequests", {
      ...request,
      status: input.status,
      reviewNote,
      reviewedAt: new Date().toISOString(),
      reviewedBy: req.hr.userId,
      ...(input.status === "approved" ? { linkedScheduleId, linkedLeaveId } : {}),
    });
    await audit(c, req.hr.userId, input.status === "approved" ? "Odobrena želja za raspored" : "Odbijena želja za raspored",
      "shiftRequests", saved.id,
      { status: request.status, reviewNote: request.reviewNote ?? null },
      { status: saved.status, reviewNote: saved.reviewNote, reviewedAt: saved.reviewedAt,
        linkedScheduleId: saved.linkedScheduleId ?? null, linkedLeaveId: saved.linkedLeaveId ?? null });
    const employees = new Map(all.filter(record => record.kind === "employees").map(employee => [employee.id, employee]));
    const departments = new Map(all.filter(record => record.kind === "departments").map(department => [department.id, department]));
    return ownerShiftRequestView(saved, employees, departments);
  });
  res.setHeader("Cache-Control", "no-store, private");
  res.json(ReviewShiftRequestResponse.parse(result));
});
router.get("/schedule", async (req, res) => {
  const { month } = GetScheduleQueryParams.parse(req.query);
  if (!monthValid(month)) throw new HrError(400, "Neispravan mesec.");
  const all = await records();
  const data = await entries();
  const [year, monthNumber] = month.split("-").map(Number);
  const endDate = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
  const schedule = withSlavaSchedule(all, data, `${month}-01`, endDate, req.hr.role);
  res.json(GetScheduleResponse.parse(schedule.filter(s => s.date.startsWith(month))));
});
router.post("/schedule", async (req, res) => {
  const input = SaveScheduleBody.parse(req.body);
  if (input.shiftTypeId === SLAVA_SHIFT_ID && req.hr.role !== "owner") {
    throw new HrError(403, "Samo vlasnik može da dodeljuje ili menja plaćeno odsustvo za slavu.");
  }
  const result = await atomic(c => saveCell(c, input, req.hr.userId, {
    allowHistoricalBeforeHireDate: req.hr.role === "owner",
  }));
  res.json(SaveScheduleResponse.parse(result));
});
router.delete("/schedule/:id", async (req, res) => {
  await atomic(async c => {
    const data = await entries(c);
    const old = data.find(s => s.id === req.params.id);
    if (!old) throw new HrError(404, "Smena ne postoji.");
    if (old.sourceLeaveId) throw new HrError(409, "Izmenite ili obrišite zahtev za odsustvo kome ova ćelija pripada.");
    const version = req.get("If-Match");
    if (version && Number(version) !== old.version) throw new HrError(409, "Smena je u međuvremenu promenjena.");
    await c.query("DELETE FROM hr_schedule WHERE id=$1", [old.id]);
    await audit(c, req.hr.userId, "Brisanje", "schedule", old.id, old, null);
  });
  res.json({ message: "Smena je obrisana." });
});
router.post("/schedule/copy", async (req, res) => {
  const input = CopyScheduleBody.parse(req.body);
  if (!monthValid(input.sourceMonth) || !monthValid(input.targetMonth) ||
    input.sourceMonth === input.targetMonth && !input.sourceEmployeeId) throw new HrError(400, "Izaberite različite mesece ili izvor drugog zaposlenog.");
  const result = await atomic(async c => {
    const all = await records(c), schedule = await entries(c), issues: string[] = [];
    let count = 0;
    const batches = new Map<string, { employeeId: string; date: string; cells: Data[] }>();
    const sourceCells = schedule.filter(s => s.date.startsWith(input.sourceMonth) &&
      (!input.sourceEmployeeId || s.employeeId === input.sourceEmployeeId) &&
      (!input.employeeId || input.sourceEmployeeId || s.employeeId === input.employeeId));
    for (const cell of sourceCells) {
      const date = input.targetMonth + cell.date.slice(7);
      const employeeId = input.sourceEmployeeId && input.employeeId ? input.employeeId : cell.employeeId;
      const key = `${employeeId}|${date}`;
      const batch = batches.get(key) ?? { employeeId, date, cells: [] as Data[] };
      batch.cells.push(cell);
      batches.set(key, batch);
    }
    for (const batch of batches.values()) {
      if (schedule.some(s => s.employeeId === batch.employeeId && s.date === batch.date)) {
        issues.push(`${batch.date}: postojeći raspored nije prepisan.`);
        continue;
      }
      for (const cell of batch.cells) {
        if (cell.sourceLeaveId) { issues.push(`${batch.date}: odobreno odsustvo se ne kopira.`); continue; }
        const shift = all.find(r => r.kind === "shiftTypes" && r.id === cell.shiftTypeId);
        if (shift?.category === "vacation" || shift?.category === "sick" || shift?.category === "other" || shift?.category === "slava") {
          issues.push(`${batch.date}: odsustva se ne kopiraju.`); continue;
        }
        await c.query("SAVEPOINT copy_cell");
        try {
          await saveCell(c, { employeeId: batch.employeeId, date: batch.date, shiftTypeId: cell.shiftTypeId,
            departmentId: cell.departmentId, plannedStart: cell.plannedStart, plannedEnd: cell.plannedEnd,
            extraPlannedMinutes: cell.extraPlannedMinutes, reducedWorkMinutes: cell.reducedWorkMinutes, note: "",
            confirmMultiAssignment: true }, req.hr.userId);
          count++;
          await c.query("RELEASE SAVEPOINT copy_cell");
        } catch (e) {
          await c.query("ROLLBACK TO SAVEPOINT copy_cell");
          if (!(e instanceof HrError)) throw e;
          issues.push(`${batch.date}: ${e.message}`);
        }
      }
    }
    return { message: `Kopirano ${count} smena. Postojeće ćelije i odsustva nisu prepisani.`, count, issues };
  });
  res.json(result);
});
router.get("/analytics", async (req, res) => {
  const input = GetAnalyticsQueryParams.parse(req.query);
  const fromDate = input.fromDate;
  const toDate = input.toDate;
  const hasDateRange = Boolean(fromDate || toDate);
  if (hasDateRange && (!fromDate || !toDate || !dateValid(fromDate) || !dateValid(toDate) || fromDate > toDate)) {
    throw new HrError(400, "Izaberite ispravan period od–do.");
  }
  if (!monthValid(input.month)) throw new HrError(400, "Neispravan mesec.");
  // A repeatable-read snapshot keeps analytics internally consistent during writes.
  const c = await pool.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const [all, schedule, rules] = await Promise.all([records(c), entries(c), settings(c)]);
    const result = hasDateRange
      ? analyticsDateRange(fromDate!, toDate!, all, schedule, rules, req.hr.role, input.departmentId, input.employeeId)
      : analytics(input.month, all, schedule, rules, req.hr.role, input.departmentId, input.employeeId);
    await c.query("COMMIT");
    res.json(GetAnalyticsResponse.parse(result));
  } catch (e) { await c.query("ROLLBACK"); throw e; }
  finally { c.release(); }
});
router.post("/payroll-runs", async (req, res) => {
  owner(req);
  const input = SavePayrollRunBody.parse(req.body) as { month: string; basedOnRunId?: string | null };
  const saved = await atomic(c => savePayrollRun(c, input.month, input.basedOnRunId, req.hr.userId));
  res.setHeader("Cache-Control", "no-store, private");
  res.json(saved);
});
router.post("/shortage-distributions", async (req, res): Promise<void> => {
  owner(req);
  const input = DistributeShortageBody.parse(req.body);
  if (!monthValid(input.month)) throw new HrError(400, "Izaberite ispravan mesec.");
  if (!Number.isFinite(input.totalAmount) || input.totalAmount <= 0) throw new HrError(400, "Unesite ukupan manjak veći od nule.");
  if (input.commit && !input.distributionId) throw new HrError(400, "Nedostaje oznaka raspodele. Ponovite pregled.");

  if (!input.commit) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const [all, schedule, rules] = await Promise.all([records(c), entries(c), settings(c)]);
      const allocations = calculateShortageDistribution(input.month, input.totalAmount, input.departmentIds, input.employeeIds, all, schedule, rules);
      const signature = shortageDistributionSignature(input.month, input.totalAmount, input.departmentIds, input.employeeIds, allocations);
      await c.query("COMMIT");
      res.json(DistributeShortageResponse.parse({
        message: "Pregled raspodele je spreman.",
        saved: false,
        count: allocations.filter(item => item.amount > 0).length,
        totalAmount: round(allocations.reduce((sum, item) => sum + item.amount, 0)),
        signature,
        allocations,
      }));
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
    return;
  }
  if (!input.previewSignature) throw new HrError(400, "Ponovo prikažite raspodelu pre upisa.");

  const result = await atomic(async c => {
    const all = await records(c);
    const existing = all.filter(item => item.kind === "adjustments" && item.distributionId === input.distributionId);
    if (existing.length) {
      const employees = new Map(all.filter(item => item.kind === "employees").map(employee => [employee.id, employee]));
      const allocations = existing.map(item => {
        const employee = employees.get(item.employeeId);
        return {
          employeeId: item.employeeId,
          employeeName: employee ? `${employee.firstName} ${employee.lastName}`.trim() : "Zaposleni",
          hours: Number(item.distributionHours ?? 0),
          amount: Math.abs(Number(item.amount ?? 0)),
        };
      });
      return {
        message: "Ova raspodela je već upisana.",
        saved: true,
        count: allocations.filter(item => item.amount > 0).length,
        totalAmount: round(allocations.reduce((sum, item) => sum + item.amount, 0)),
        signature: String(existing[0].distributionSignature ?? input.previewSignature),
        allocations,
      };
    }

    const [schedule, rules] = await Promise.all([entries(c), settings(c)]);
    const allocations = calculateShortageDistribution(input.month, input.totalAmount, input.departmentIds, input.employeeIds, all, schedule, rules);
    const signature = shortageDistributionSignature(input.month, input.totalAmount, input.departmentIds, input.employeeIds, allocations);
    if (signature !== input.previewSignature) {
      throw new HrError(409, "Raspored ili izbor se promenio od pregleda. Ponovo prikažite raspodelu i proverite iznose.");
    }
    const label = `Robni manjak · raspodela za ${input.month}`;
    for (const allocation of allocations.filter(item => item.amount > 0)) {
      const adjustment = await putRecord(c, "adjustments", {
        employeeId: allocation.employeeId,
        month: input.month,
        label,
        amount: -allocation.amount,
        adjustmentType: "shortage",
        distributionId: input.distributionId,
        distributionHours: allocation.hours,
        distributionSignature: signature,
      });
      await audit(c, req.hr.userId, "Raspodela robnog manjka", "adjustments", adjustment.id, null, adjustment);
    }
    return {
      message: `Robni manjak je raspodeljen na ${allocations.filter(item => item.amount > 0).length} zaposlenih.`,
      saved: true,
      count: allocations.filter(item => item.amount > 0).length,
      totalAmount: round(allocations.reduce((sum, item) => sum + item.amount, 0)),
      signature,
      allocations,
    };
  });
  res.json(DistributeShortageResponse.parse(result));
});
export default router;
