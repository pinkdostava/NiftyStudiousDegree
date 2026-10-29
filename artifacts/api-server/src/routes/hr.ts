import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import { GetScheduleQueryParams, GetScheduleResponse, SaveScheduleBody, SaveScheduleResponse, CopyScheduleBody, GetAnalyticsQueryParams, GetAnalyticsResponse, SavePayrollRunBody, SavePayrollRunResponse } from "@workspace/api-zod";
import { hrAuth } from "../middlewares/hr-auth";
import { owner } from "../middlewares/hr-auth";
import { atomic, records, entries, settings, monthValid, HrError, audit, putRecord, type Data } from "../lib/hr-store";
import { analytics } from "../lib/hr-hours";
import { saveCell } from "../lib/hr-schedule";
import { SLAVA_SHIFT_ID, withSlavaSchedule } from "../lib/hr-slava";
import recordRoutes from "./hr-records";
import utilityRoutes from "./hr-utilities";
import dossierRoutes from "./hr-dossier";
import sheetsRoutes from "./hr-sheets";

const router: IRouter = Router();
router.use(hrAuth);
router.use(recordRoutes);
router.use(utilityRoutes);
router.use(dossierRoutes);
router.use(sheetsRoutes);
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
  const input = SavePayrollRunBody.parse(req.body);
  const { month } = input;
  if (!monthValid(month)) throw new HrError(400, "Neispravan mesec.");
  const saved = await atomic(async c => {
    const all = await records(c);
    const monthRuns = all
      .filter(r => r.kind === "payrollRuns" && r.month === month)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.id).localeCompare(String(b.id)));
    const latestRun = monthRuns.at(-1);
    if (input.basedOnRunId !== undefined && input.basedOnRunId !== (latestRun?.id ?? null)) {
      throw new HrError(409, "Sačuvani obračun je promenjen od pregleda. Osvežite mesec i pregledajte razlike ponovo.");
    }
    const report = analytics(month, all, await entries(c), await settings(c), "owner");
    const payoutTotals = report.rows.reduce((sum, row) => {
      const pay = row.payBreakdown;
      if (!pay) return sum;
      sum.bankPayment += pay.bankPayment;
       sum.advancePayment += pay.advancePayment ?? 0;
      sum.transportAllowance += pay.transportAllowance ?? 0;
      sum.mealAllowance += pay.mealAllowance ?? 0;
      sum.cashPayment += pay.cashPayment ?? 0;
      sum.cashCarryIn += pay.cashCarryIn ?? 0;
      sum.actualCashPaid += pay.actualCashPaid ?? 0;
      sum.cashCarryOut += pay.cashCarryOut ?? 0;
      sum.cashReconciledEmployees += pay.actualCashPaid == null ? 0 : 1;
      sum.loanDeduction += pay.loanDeduction ?? 0;
      sum.netPay += pay.netPay ?? pay.total ?? 0;
      sum.bonus += pay.bonus;
      sum.fine += pay.fine;
      sum.shortage += pay.shortage;
      return sum;
    }, { bankPayment: 0, advancePayment: 0, cashPayment: 0, cashCarryIn: 0, actualCashPaid: 0, cashCarryOut: 0,
      cashReconciledEmployees: 0, transportAllowance: 0, mealAllowance: 0, loanDeduction: 0, netPay: 0, bonus: 0, fine: 0, shortage: 0 });
    const run = await putRecord(c, "payrollRuns", {
      month, createdAt: new Date().toISOString(), currency: (await settings(c)).currency,
      totals: { ...report.totals, ...payoutTotals }, rows: report.rows,
      sequence: monthRuns.length + 1, supersedesRunId: latestRun?.id ?? null,
    });
    await audit(c, req.hr.userId, "Sačuvan obračun", "payrollRuns", run.id, latestRun ?? null,
      { month, sequence: run.sequence, supersedesRunId: run.supersedesRunId, employeeCount: report.rows.length });
    return run;
  });
  res.setHeader("Cache-Control", "no-store, private");
  res.json(SavePayrollRunResponse.parse(saved));
});
export default router;
