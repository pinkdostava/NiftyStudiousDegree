import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import { GetScheduleQueryParams, GetScheduleResponse, SaveScheduleBody, SaveScheduleResponse, CopyScheduleBody, GetAnalyticsQueryParams, GetAnalyticsResponse } from "@workspace/api-zod";
import { hrAuth } from "../middlewares/hr-auth";
import { atomic, records, entries, settings, monthValid, HrError, audit } from "../lib/hr-store";
import { analytics } from "../lib/hr-hours";
import { saveCell } from "../lib/hr-schedule";
import recordRoutes from "./hr-records";
import sheetRoutes from "./hr-sheets";
import utilityRoutes from "./hr-utilities";

const router: IRouter = Router();
router.use(hrAuth);
router.use(recordRoutes);
router.use(sheetRoutes);
router.use(utilityRoutes);
router.get("/schedule", async (req, res) => {
  const { month } = GetScheduleQueryParams.parse(req.query);
  if (!monthValid(month)) throw new HrError(400, "Neispravan mesec.");
  const data = await entries();
  res.json(GetScheduleResponse.parse(data.filter(s => s.date.startsWith(month))));
});
router.post("/schedule", async (req, res) => {
  const input = SaveScheduleBody.parse(req.body);
  const result = await atomic(c => saveCell(c, input, req.hr.userId));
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
    for (const cell of schedule.filter(s => s.date.startsWith(input.sourceMonth) && (!input.sourceEmployeeId || s.employeeId === input.sourceEmployeeId) && (!input.employeeId || input.sourceEmployeeId || s.employeeId === input.employeeId))) {
      if (cell.sourceLeaveId) { issues.push(`${cell.date}: odobreno odsustvo se ne kopira.`); continue; }
      const shift = all.find(r => r.kind === "shiftTypes" && r.id === cell.shiftTypeId);
      if (shift?.category === "vacation" || shift?.category === "sick" || shift?.category === "other") { issues.push(`${cell.date}: odsustva se ne kopiraju.`); continue; }
      const date = input.targetMonth + cell.date.slice(7);
      const employeeId = input.sourceEmployeeId && input.employeeId ? input.employeeId : cell.employeeId;
      await c.query("SAVEPOINT copy_cell");
      try {
        await saveCell(c, { employeeId, date, shiftTypeId: cell.shiftTypeId,
          plannedStart: cell.plannedStart, plannedEnd: cell.plannedEnd, breakMinutes: cell.breakMinutes, note: "" }, req.hr.userId, { importOnly: true });
        count++;
        await c.query("RELEASE SAVEPOINT copy_cell");
      } catch (e) {
        await c.query("ROLLBACK TO SAVEPOINT copy_cell");
        if (!(e instanceof HrError)) throw e;
        issues.push(`${date}: ${e.message}`);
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
export default router;
