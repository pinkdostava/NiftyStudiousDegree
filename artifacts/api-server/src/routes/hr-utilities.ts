import { Router, type IRouter } from "express";
import ExcelJS from "exceljs";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { ManageDemoBody, ExportHrQueryParams } from "@workspace/api-zod";
import { owner } from "../middlewares/hr-auth";
import { atomic, audit, entries, records, settings, putRecord, monthValid, dateValid, HrError, unseal, type Data } from "../lib/hr-store";
import { analytics, analyticsDateRange, formatHourMentions, hours, hoursToMinutes } from "../lib/hr-hours";
import { filterExportSchedule } from "../lib/hr-export-filters";
import { saveCell } from "../lib/hr-schedule";
import { withSlavaSchedule } from "../lib/hr-slava";

const router: IRouter = Router();
router.post("/demo", async (req, res) => {
  owner(req);
  const { action } = ManageDemoBody.parse(req.body);
  await atomic(async c => {
    const all = await records(c);
    if (action === "delete") {
      const ids = new Set(all.filter(r => r.demo).map(r => r.id));
      if (all.some(r => !r.demo && (ids.has(r.departmentId) || ids.has(r.positionId) || ids.has(r.employeeId)))) throw new HrError(409, "Stvarni podaci koriste DEMO sektore/pozicije. Najpre ih premestite.");
      const schedule = await entries(c);
      for (const row of schedule.filter(s => ids.has(s.employeeId))) {
        await c.query("DELETE FROM hr_schedule WHERE id=$1", [row.id]);
        await audit(c, req.hr.userId, "Brisanje DEMO", "schedule", row.id, row, null);
      }
      for (const r of all.filter(r => ids.has(r.id))) {
        await c.query("DELETE FROM hr_records WHERE id=$1", [r.id]);
        await audit(c, req.hr.userId, "Brisanje DEMO", r.kind, r.id, r, null);
      }
    } else {
      if (all.some(r => r.demo)) throw new HrError(409, "DEMO podaci već postoje.");
      const depts = [];
      for (const [name, color] of [["DEMO Kuhinja", "#f59e0b"], ["DEMO Sala", "#3b82f6"], ["DEMO Bar", "#8b5cf6"]]) {
        const dept = await putRecord(c, "departments", { name, color, demo: true }); depts.push(dept);
      }
      const positions = [];
      for (let i = 0; i < 3; i++) positions.push(await putRecord(c, "positions", { name: ["DEMO Kuvar", "DEMO Konobar", "DEMO Barmen"][i], departmentId: depts[i].id, hourlyRate: 400, demo: true }));
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const month = today.slice(0, 7), year = Number(today.slice(0, 4));
      const demoNames = [["Ana", "Primer"], ["Marko", "Primer"], ["Jelena", "Primer"], ["Ivan", "Primer"], ["Mila", "Primer"], ["Luka", "Primer"]];
      for (let i = 0; i < demoNames.length; i++) {
        const employee = await putRecord(c, "employees", { firstName: demoNames[i][0], lastName: `${demoNames[i][1]} (DEMO)`, nickname: `DEMO-${i + 1}`,
          departmentId: depts[i % 3].id, positionId: positions[i % 3].id, hiredAt: `${year}-01-01`, leftAt: "", phone: "", email: "",
          status: "active", monthlyHours: 240, salary: 0, hourlyRate: 400, annualLeaveDays: 20, leaveYear: year,
          note: "Isključivo demonstracioni profil — nije stvarni zaposleni.", demo: true });
        for (let d = 1; d <= Math.min(14, new Date(year, Number(month.slice(5)), 0).getDate()); d++) {
          const off = d % 7 === 0;
          const shift = all.find(r => r.kind === "shiftTypes" && r.category === (off ? "off" : "work"));
          if (shift) await saveCell(c, { employeeId: employee.id, date: `${month}-${String(d).padStart(2, "0")}`, shiftTypeId: shift.id,
            ...(off ? {} : { actualStart: shift.start, actualEnd: shift.end }) }, req.hr.userId);
        }
        await audit(c, req.hr.userId, "DEMO unos", "employees", employee.id, null, employee);
      }
    }
  });
  res.json({ message: action === "create" ? "Dodati su jasno označeni DEMO podaci." : "DEMO podaci su obrisani. Stvarni podaci nisu menjani." });
});

const cleanText = (value: unknown) => {
  const text = String(value ?? "");
  return /^[\s]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text) ? `'${text}` : text;
};
router.get("/export", async (req, res) => {
  const { format = "csv", month = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit" }).format(new Date()), fromDate, toDate, departmentId, employeeId } = ExportHrQueryParams.parse(req.query);
  const hasDateRange = Boolean(fromDate || toDate);
  if (hasDateRange && (!fromDate || !toDate || !dateValid(fromDate) || !dateValid(toDate) || fromDate > toDate)) {
    throw new HrError(400, "Izaberite ispravan period od–do.");
  }
  if (!monthValid(month)) throw new HrError(400, "Neispravan mesec.");
  if (format === "json") owner(req);
  const all = await records(), storedSchedule = await entries(), rules = await settings();
  if (format !== "json" && departmentId && !all.some(record => record.kind === "departments" && record.id === departmentId)) {
    throw new HrError(400, "Izabrani sektor ne postoji.");
  }
  if (format !== "json" && employeeId && !all.some(record => record.kind === "employees" && record.id === employeeId)) {
    throw new HrError(400, "Izabrani zaposleni ne postoji.");
  }
  const selectedDepartmentId = format === "json" ? undefined : departmentId;
  const selectedEmployeeId = format === "json" ? undefined : employeeId;
  const [year, monthNumber] = month.split("-").map(Number);
  const endDate = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
  const periodStart = fromDate ?? `${month}-01`;
  const periodEnd = toDate ?? endDate;
  const selectedSchedule = filterExportSchedule(
    withSlavaSchedule(all, storedSchedule, periodStart, periodEnd, req.hr.role),
    all,
    { fromDate: periodStart, toDate: periodEnd, departmentId: selectedDepartmentId, employeeId: selectedEmployeeId },
  );
  const report = hasDateRange
    ? analyticsDateRange(fromDate!, toDate!, all, storedSchedule, rules, req.hr.role, selectedDepartmentId, selectedEmployeeId)
    : analytics(month, all, storedSchedule, rules, req.hr.role, selectedDepartmentId, selectedEmployeeId);
  const reportEmployeeIds = new Set(report.rows.map(row => String(row.employeeId)));
  const schedule = format === "json"
    ? selectedSchedule
    : selectedSchedule.filter(entry => reportEmployeeIds.has(String(entry.employeeId)));
  const filename = hasDateRange
    ? `restoran-hr-${fromDate}-do-${toDate}.${format}`
    : `restoran-hr-${month}.${format}`;
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "no-store, private");
  await atomic(c => audit(c, req.hr.userId, "Izvoz", "export", randomUUID(), null, {
    format, month, ...(hasDateRange ? { fromDate, toDate } : {}),
    ...(selectedDepartmentId ? { departmentId: selectedDepartmentId } : {}),
    ...(selectedEmployeeId ? { employeeId: selectedEmployeeId } : {}),
  }));
  if (format === "json") {
    const a = await pool.query("SELECT * FROM hr_audit ORDER BY created_at");
    res.type("application/json").send(JSON.stringify({ schemaVersion: 1, exportedAt: new Date().toISOString(),
      notice: "POVERLJIVO: sadrži lične i platne podatke. Čuvajte na zaštićenom mestu.",
      settings: rules, records: all, schedule,
      audit: a.rows.map(r => ({ ...r, payload: unseal(r.payload) })) }, null, 2));
    return;
  }
  const headers = ["Zaposleni", "Sektor u izveštaju", "Planirano sati", "Planirano minuti", "Manjak do dnevnog praga 8,5 h", "Manjak do dnevnog praga 8,5 h (min)", "Odrađeno sati", "Odrađeno minuti", "Fond za period sati", "Fond za period minuti", "Noćni sati", "Noćni minuti", "Prekovremeni sati", "Prekovremeni minuti", "Radni dani", "Slobodni dani", "Kvota slobodnih dana", "Slobodni preko kvote", "Godišnji dani", "Bolovanje dani", "Druga odsustva"];
  if (req.hr.role === "owner") headers.push("Slava dani");
  headers.push("Preostalo odmora");
  if (req.hr.role === "owner") headers.push(
     "Model zarade", "Plaćeno bolovanje (dani)", `Naknada bolovanja (${rules.currency})`,
     `Osnovica (${rules.currency})`, "Manjak sati prema fondu (sati)", "Manjak sati prema fondu (minuti)", `Odbitak za manjak sati (${rules.currency})`, `Satnica (${rules.currency})`,
     `Noćni dodatak (${rules.currency})`, `Prekovremeni rad (${rules.currency})`, `Dodatak za prekovremeni rad (${rules.currency})`,
    `Nagrada (${rules.currency})`, `Kazna (${rules.currency})`, `Manjak (${rules.currency})`, `Recka (${rules.currency})`,
    "Dnevnički dani po sektorima", "Dnevnice po sektorima", `Dnevnice ukupno (${rules.currency})`,
    `Odbitak rate pozajmice (${rules.currency})`, `Neto zarada posle rate (${rules.currency})`, "Pozajmice po planu",
    "Taksi vožnje — noćni dani", `Cena jedne vožnje (${rules.currency})`, `Prevoz ukupno (${rules.currency})`,
     "Dani korišćenja obroka od firme", `Informativna vrednost obroka po danu (${rules.currency})`, `Informativna vrednost obroka korišćenog od firme (${rules.currency}) — nije isplata`,
     `Korekcije neto (${rules.currency})`, `Isplaćeno preko računa (${rules.currency})`, `Akontacija (${rules.currency})`,
     `Akontacija za taksi (${rules.currency})`, "Datum akontacije za taksi",
    `Prenos iz prethodnog meseca (${rules.currency})`, `Gotovina za isplatu (${rules.currency})`,
    `Stvarno dato na ruke (${rules.currency})`, `Prenos za sledeći mesec (${rules.currency})`,
    `PROCENA ukupno (${rules.currency}) — nije zvanični obračun`
  );
  const values = report.rows.map(r => {
    const row = [r.name, all.find(d => d.id === r.departmentId)?.name || "",
      r.plannedHours, hoursToMinutes(r.plannedHours),
      r.shortfallHours, hoursToMinutes(r.shortfallHours),
      r.actualHours, hoursToMinutes(r.actualHours),
      r.monthlyFundHours ?? "", hoursToMinutes(r.monthlyFundHours),
      r.nightHours, hoursToMinutes(r.nightHours),
      r.overtimeHours, hoursToMinutes(r.overtimeHours),
      r.workDays, r.offDays, r.offDayQuota, r.offDayExcess, r.vacationDays, r.sickDays, r.otherDays];
    if (req.hr.role === "owner") row.push(r.slavaDays);
    row.push(r.leaveRemaining ?? "Nije podešeno");
    if (req.hr.role === "owner") {
      const pay = r.payBreakdown;
      const isFixedMonthly = String(pay?.payMode ?? "").startsWith("mesečna plata");
      const fundShortfallHours = isFixedMonthly
        ? Number(r.fundShortfallHours ?? Math.max(0, Math.round((Number(r.monthlyFundHours ?? 0) - Number(r.paidHours ?? 0) + Number.EPSILON) * 100) / 100))
        : null;
      const fundShortfallDeduction = Math.max(0, -Number(pay?.hoursAdjustment ?? 0));
      row.push(pay?.payMode ?? "", pay?.sickPaidDays ?? 0, pay?.sickPaidAmount ?? 0,
        pay?.basePay ?? "", fundShortfallHours ?? "", fundShortfallHours == null ? "" : hoursToMinutes(fundShortfallHours), fundShortfallDeduction, pay?.hourlyRate ?? "", pay?.nightPremium ?? "",
        pay?.overtimeBasePay ?? 0, pay?.overtimePay ?? 0,
        pay?.bonus ?? "", pay?.fine ?? "", pay?.shortage ?? "", pay?.reckaDeduction ?? 0,
          (pay?.dailySectorWages ?? []).reduce((sum: number, item: Data) => sum + Number(item.days ?? 0), 0),
          (pay?.dailySectorWages ?? []).map((item: Data) => `${item.departmentName}: ${item.days} dana × ${item.dailyRate} ${rules.currency} = ${item.amount} ${rules.currency}`).join(" | "),
          pay?.dailySectorWageTotal ?? 0,
         pay?.loanDeduction ?? 0, pay?.netPay ?? r.estimatedPay ?? "",
         (pay?.loanDetails ?? []).map((loan: Data) => `${loan.startMonth}: ${loan.scheduledInstallment} ${rules.currency} (${loan.installmentNumber}/${loan.months}; saldo ${loan.remainingBalance})`).join(" | "),
        pay?.transportEligibleDays ?? 0, pay?.transportRate ?? 0, pay?.transportAllowance ?? 0,
         pay?.mealDays ?? r.workDays, pay?.mealRate ?? rules.mealRate ?? 0, pay?.mealAllowance ?? 0,
          pay?.adjustments ?? "", pay?.bankPayment ?? "", pay?.advancePayment ?? 0,
          pay?.taxiAdvancePayment ?? 0, pay?.taxiAdvanceDate ?? "",
          pay?.cashCarryIn ?? 0, pay?.cashPayment ?? "",
        pay?.actualCashPaid ?? "", pay?.cashCarryOut ?? "", r.estimatedPay);
    }
    return row;
  });
  if (format === "csv") {
    const escape = (v: unknown) => `"${(typeof v === "number" ? String(v) : cleanText(v)).replace(/"/g, '""')}"`;
    res.type("text/csv; charset=utf-8").send("\uFEFF" + [headers, ...values].map(r => r.map(escape).join(";")).join("\r\n"));
    return;
  }
  const workbook = new ExcelJS.Workbook();
  const summary = workbook.addWorksheet(hasDateRange ? "Pregled perioda" : "Mesečni pregled");
  summary.addRow(headers); values.forEach(r => summary.addRow(r.map(v => typeof v === "number" ? v : cleanText(v))));
  summary.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  summary.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2563EB" } };
  summary.columns.forEach(c => { c.width = 23; });
  const detail = workbook.addWorksheet("Raspored i stvarna vremena");
   detail.addRow(["Zaposleni", "Datum", "Sektor smene", "Šifra", "Plan početak", "Plan kraj", "Prekovremeni sati", "Prekovremeni minuti", "Manjak do dnevnog praga 8,5 h", "Manjak do dnevnog praga 8,5 h (min)", "Stvarni početak", "Stvarni kraj", "Svi stvarni intervali", "Obračun od", "Obračun do", "Izvor obračuna", "Odrađeno sati", "Odrađeno minuti", "Noćni sati", "Noćni minuti"]);
   schedule.forEach(s => {
    const e = all.find(e => e.id === s.employeeId), shift = all.find(t => t.id === s.shiftTypeId);
    const department = all.find(d => d.id === (s.departmentId ?? e?.departmentId));
    const calculated = shift?.category === "work" ? hours(s, shift, rules) : null;
      const detailDay = (report.rows.find(row => row.employeeId === s.employeeId)?.days ?? [])
        .find((day: Data) => day.scheduleEntryId === s.id);
      const actualIntervalsText = (calculated?.actualIntervals ?? []).map((period: Data) =>
        `${period.startDate} ${period.start}–${period.end ?? "odlazak nije unet"}${period.endDate && period.endDate !== period.startDate ? ` (${period.endDate})` : ""}`
      ).join("; ");
      const dailyOvertime = Number(detailDay?.overtimeHours ?? 0);
      const dailyShortfall = Number(detailDay?.shortfallHours ?? 0);
    const displayCode = req.hr.role !== "owner" && shift?.category === "slava" ? "PO" : shift?.code ?? "";
    detail.addRow([`${e?.firstName ?? ""} ${e?.lastName ?? ""}`, s.date, department?.name ?? "", displayCode, s.plannedStart, s.plannedEnd,
        dailyOvertime, hoursToMinutes(dailyOvertime),
        dailyShortfall, hoursToMinutes(dailyShortfall),
       s.actualStart ?? "", s.actualEnd ?? "", actualIntervalsText,
      calculated?.countedStart ?? "", calculated?.countedEnd ?? "", calculated?.hoursSource ?? "",
         Number(detailDay?.actualHours ?? calculated?.actual ?? 0), hoursToMinutes(detailDay?.actualHours ?? calculated?.actual ?? 0),
        Number(detailDay?.nightHours ?? calculated?.night ?? 0), hoursToMinutes(detailDay?.nightHours ?? calculated?.night ?? 0)]
       .map(v => typeof v === "number" ? v : cleanText(v)));
  });
  detail.columns.forEach(c => { c.width = 22; });
  const methodology = workbook.addWorksheet("Pravila računice");
   methodology.addRow([formatHourMentions(report.rules)]);
   report.rows.forEach(r => methodology.addRow([cleanText(r.name), formatHourMentions(cleanText(r.calculation))]));
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(Buffer.from(await workbook.xlsx.writeBuffer()));
});
export default router;
