import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import { GetScheduleQueryParams, GetScheduleResponse, GetWorkspaceResponse, GetAttendanceAlertsResponse, GetAttendanceHistoryQueryParams, GetAttendanceHistoryResponse, SaveScheduleBody, SaveScheduleResponse, CopyScheduleBody, GetAnalyticsQueryParams, GetAnalyticsResponse, SavePayrollRunBody } from "@workspace/api-zod";
import { hrAuth } from "../middlewares/hr-auth";
import { owner } from "../middlewares/hr-auth";
import { atomic, records, entries, settings, defaultSettings, monthValid, dateValid, HrError, audit, putRecord, type Data } from "../lib/hr-store";
import { analytics } from "../lib/hr-hours";
import { attendanceAlerts } from "../lib/hr-attendance-alerts";
import { buildAttendanceHistory } from "../lib/hr-attendance-history";
import { savePayrollRun } from "../lib/hr-payroll-runs";
import { saveCell } from "../lib/hr-schedule";
import { SLAVA_SHIFT_ID, withSlavaSchedule } from "../lib/hr-slava";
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
router.get("/attendance-history", async (req, res): Promise<void> => {
  const filters = GetAttendanceHistoryQueryParams.parse(req.query);
  if (filters.date && !dateValid(filters.date)) throw new HrError(400, "Izaberite ispravan datum.");
  const [all, schedule, unplanned] = await Promise.all([
    records(),
    entries(),
    records(undefined, "unplannedAttendance"),
  ]);
  const result = buildAttendanceHistory(all, schedule, unplanned, filters);
  res.setHeader("Cache-Control", "no-store, private");
  res.json(GetAttendanceHistoryResponse.parse(result));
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
  if (!monthValid(input.month)) throw new HrError(400, "Neispravan mesec.");
  // A repeatable-read snapshot keeps analytics internally consistent during writes.
  const c = await pool.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const result = analytics(input.month, await records(c), await entries(c), await settings(c), req.hr.role, input.departmentId, input.employeeId);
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
export default router;
