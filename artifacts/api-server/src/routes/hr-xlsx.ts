import { Router, type IRouter } from "express";
import ExcelJS from "exceljs";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { atomic, audit, entries, HrError, monthValid, putRecord, records, type Data } from "../lib/hr-store";
import { saveCell } from "../lib/hr-schedule";
import { interval, overlap } from "../lib/hr-hours";
import { validateRecord } from "../lib/hr-validation";
import { belgradeToday, employeeHasSlavaOn } from "../lib/hr-slava";
import { owner } from "../middlewares/hr-auth";

const router: IRouter = Router();
const monthNames = ["januar", "februar", "mart", "april", "maj", "jun", "jul", "avgust", "septembar", "oktobar", "novembar", "decembar"];
const uploadSchema = z.object({
  month: z.string().refine(monthValid, "Izaberite ispravan mesec."),
  workbookBase64: z.string().min(100).max(900_000),
});
const importSchema = uploadSchema.extend({
  confirmMultiAssignment: z.boolean(),
  confirmEmployeeChanges: z.boolean(),
});

function normalized(value: unknown) {
  return String(value ?? "").trim().toLocaleLowerCase("sr-Latn")
    .replace(/[đ]/g, "dj").normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/\s+/g, " ");
}
function cellValue(cell: ExcelJS.Cell): unknown {
  const value = cell.value;
  if (value && typeof value === "object") {
    if ("text" in value) return value.text;
    if ("result" in value) return value.result;
    if ("richText" in value) return value.richText.map((part: { text: string }) => part.text).join("");
  }
  return value;
}
function text(value: unknown) { return value == null ? "" : String(value).trim(); }
function dateValue(value: unknown, month: string): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const raw = text(value);
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const full = raw.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (full) return `${full[3]}-${full[2].padStart(2, "0")}-${full[1].padStart(2, "0")}`;
  const dayOnly = raw.match(/^(\d{1,2})[./]?$/);
  if (dayOnly) return `${month}-${dayOnly[1].padStart(2, "0")}`;
  return "";
}
function timeValue(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${String(value.getUTCHours()).padStart(2, "0")}:${String(value.getUTCMinutes()).padStart(2, "0")}`;
  }
  if (typeof value === "number" && value >= 0 && value < 1) {
    const minutes = Math.round(value * 1440) % 1440;
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  }
  return text(value);
}
function numberValue(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const number = Number(String(value).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(number) ? number : undefined;
}
function listCell(value: unknown) {
  return text(value).split(/[;,\n]+/).map(item => item.trim()).filter(Boolean);
}
function headerShift(shift: Data) { return `${shift.code} · ${shift.name} (${shift.start}–${shift.end})`; }
function shiftsInOrder(shifts: Data[]) {
  const priority: Record<string, number> = { work: 0, off: 1, sick: 2, vacation: 3, other: 4, slava: 5 };
  return [...shifts].sort((a, b) => (priority[a.category] ?? 9) - (priority[b.category] ?? 9) ||
    (a.category === "work" ? String(a.start).localeCompare(String(b.start)) : 0) ||
    String(a.name).localeCompare(String(b.name), "sr"));
}
function safeSheetName(value: string, used: Set<string>) {
  const base = (value.replace(/[\\/*?:[\]]/g, " ").trim() || "Sektor").slice(0, 31);
  let name = base, n = 2;
  while (used.has(name.toLocaleLowerCase("sr-Latn"))) name = `${base.slice(0, 27)} ${n++}`;
  used.add(name.toLocaleLowerCase("sr-Latn"));
  return name;
}
function titleStyle(sheet: ExcelJS.Worksheet, lastColumn: number) {
  const row = sheet.getRow(1);
  row.height = 30;
  row.eachCell(cell => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF174EA6" } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: sheet.rowCount, column: lastColumn } };
  sheet.views = [{ state: "frozen", ySplit: 1, xSplit: 1 }];
}
function latestChange(all: Data[], kind: string, employeeId: string, month: string) {
  return all.filter(item => item.kind === kind && item.employeeId === employeeId && item.effectiveMonth <= month)
    .sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth)).at(-1);
}

router.get("/xlsx/template", async (req, res): Promise<void> => {
  owner(req);
  const month = String(req.query.month ?? "");
  if (!monthValid(month)) throw new HrError(400, "Izaberite ispravan mesec.");
  const all = await records();
  const departments = all.filter(item => item.kind === "departments").sort((a, b) => a.name.localeCompare(b.name, "sr"));
  const positions = all.filter(item => item.kind === "positions");
  const shifts = shiftsInOrder(all.filter(item => item.kind === "shiftTypes"));
  const employees = all.filter(item => item.kind === "employees").sort((a, b) => a.lastName.localeCompare(b.lastName, "sr"));
  const year = Number(month.slice(0, 4)), monthNumber = Number(month.slice(5, 7));
  const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Restoran HR";
  workbook.subject = `Privatni obrazac za zaposlene i raspored ${month}`;
  workbook.created = new Date();

  const guide = workbook.addWorksheet("Uputstvo");
  guide.columns = [{ width: 30 }, { width: 100 }];
  guide.addRows([
    ["PRIVATNO · RESTORAN HR", "Excel obrazac za bazu zaposlenih i mesečni raspored"],
    ["Mesec rasporeda", month],
    ["Kako popuniti", "U listu Zaposleni uređujte profile; za smene otvorite list odgovarajućeg sektora."],
    ["Unos smena", "U ćeliju smene upišite nadimak zaposlenog. Više ljudi razdvojite tačka-zarezom."],
    ["Odsustva", "Kolone za slobodan dan, bolovanje, godišnji odmor, drugo odsustvo i slavu nalaze se na kraju svakog sektorskog lista."],
    ["Dodatna vremena", "Po želji popunite Dodatna vremena. Vreme upisujte kao HH:mm; dodatno i umanjeno vreme su minuti."],
    ["Zaposleni", "Nadimak je ključ za povezivanje sa rasporedom. Postojeće profile prepoznaje skriveni ID ili nadimak."],
    ["Nova osoba", "Za novog zaposlenog popunite nadimak, ime, prezime, sektor i datum zaposlenja. Plata i satnica su odvojene kolone."],
    ["Prazna polja", "Kod postojećeg zaposlenog prazno opciono polje ne briše vrednost koja je već u programu."],
    ["Uvoz", "U programu izaberite isti mesec, pregledajte nalaz, pa tek onda potvrdite uvoz. Postojeće ćelije rasporeda se ne prepisuju."],
    ["Poverljivost", "Datoteka sadrži lične i platne podatke. Čuvajte je na zaštićenom mestu i ne šaljite neovlašćenim osobama."],
  ]);
  guide.getRow(1).height = 34;
  guide.getColumn(1).font = { bold: true, color: { argb: "FF174EA6" } };
  guide.getColumn(2).alignment = { wrapText: true, vertical: "top" };
  guide.getColumn(2).width = 100;
  guide.views = [{ state: "frozen", ySplit: 1 }];

  const employeeSheet = workbook.addWorksheet("Zaposleni");
  const employeeHeaders = ["ID profila", "Nadimak", "Ime", "Prezime", "Sektor", "Radno mesto", "Status", "Zaposlen od", "Datum odlaska", "Fond sati / mesec", "Nedeljni fond sati", "Model zarade", "Iznos plate ili satnice", "Telefon", "Email", "Adresa", "Broj računa", "Slava", "Datum slave (MM-DD)", "Dani godišnjeg", "Godina odmora", "Cena taksi vožnje", "Interna napomena"];
  employeeSheet.addRow(employeeHeaders);
  for (const employee of employees) {
    const dep = departments.find(item => item.id === employee.departmentId);
    const position = positions.find(item => item.id === employee.positionId);
    const pay = latestChange(all, "salaryChanges", employee.id, month);
    const payMode = pay?.payMode ?? employee.payMode ?? (Number(employee.salary ?? 0) > 0 ? "fixed_monthly" : "hourly");
    const payAmount = Number(pay?.amount ?? (payMode === "hourly" ? employee.hourlyRate : employee.salary) ?? 0);
    const transport = latestChange(all, "transportChanges", employee.id, month);
    employeeSheet.addRow([
      employee.id, employee.nickname, employee.firstName, employee.lastName, dep?.name ?? "", position?.name ?? "",
      employee.status === "inactive" ? "Arhiviran" : "Aktivan", employee.hiredAt ?? "", employee.leftAt ?? "",
      employee.monthlyHours ?? 221, employee.weeklyHours ?? 0, payMode === "hourly" ? "Satnica" : "Mesečna", payAmount,
      employee.phone ?? "", employee.email ?? "", employee.address ?? "", employee.bankAccount ?? "",
      employee.slavaName ?? "", employee.slavaMonthDay ?? "", employee.annualLeaveDays ?? "",
      employee.leaveYear ?? year, transport?.amount ?? "", employee.note ?? "",
    ]);
  }
  for (let i = 0; i < 15; i++) employeeSheet.addRow(["", "", "", "", "", "", "Aktivan", "", "", 221, 0, "Mesečna", 65000, "", "", "", "", "", "", 10, year, "", ""]);
  employeeSheet.getColumn(1).hidden = true;
  employeeSheet.columns.forEach((column, index) => { column.width = index === 0 ? 4 : Math.max(15, Math.min(28, employeeHeaders[index].length + 3)); });
  employeeSheet.getColumn(2).width = 18;
  employeeSheet.getColumn(13).numFmt = '#,##0.00';
  employeeSheet.getColumn(22).numFmt = '#,##0.00';
  employeeSheet.getColumn(23).width = 36;
  titleStyle(employeeSheet, employeeHeaders.length);

  const reference = workbook.addWorksheet("Sektori i smene");
  reference.addRow(["ID", "Sektor", "ID smene", "Šifra", "Naziv smene", "Kategorija", "Početak", "Kraj"]);
  for (const department of departments) {
    const rows = shifts.length ? shifts.map(shift => ["", department.name, shift.id, shift.code, shift.name, shift.category, shift.start, shift.end]) : [["", department.name, "", "", "", "", "", ""]];
    rows.forEach((row, index) => { if (index === 0) row[0] = department.id; reference.addRow(row); });
  }
  reference.getColumn(1).hidden = true;
  reference.getColumn(3).hidden = true;
  reference.columns = [{ width: 4 }, { width: 22 }, { width: 4 }, { width: 12 }, { width: 30 }, { width: 15 }, { width: 12 }, { width: 12 }];
  titleStyle(reference, 8);

  const correction = workbook.addWorksheet("Dodatna vremena");
  correction.addRow(["Datum", "Nadimak", "Sektor", "Smena / odsustvo", "Dodatno vreme (min)", "Umanjeno vreme (min)", "Stvarni početak", "Stvarni završetak", "Napomena"]);
  for (let i = 0; i < 100; i++) correction.addRow([]);
  correction.columns = [{ width: 15 }, { width: 18 }, { width: 22 }, { width: 30 }, { width: 22 }, { width: 22 }, { width: 18 }, { width: 18 }, { width: 36 }];
  titleStyle(correction, 9);

  const usedNames = new Set(["uputstvo", "zaposleni", "sektori i smene", "dodatna vremena"]);
  for (const department of departments) {
    const sheet = workbook.addWorksheet(safeSheetName(department.name, usedNames));
    sheet.addRow([`Datum / ${department.name}`, ...shifts.map(headerShift)]);
    for (let day = 1; day <= days; day++) {
      const row = sheet.addRow([new Date(Date.UTC(year, monthNumber - 1, day)), ...shifts.map(() => "")]);
      row.getCell(1).numFmt = "dd.mm.yyyy";
      row.height = 27;
      row.getCell(1).font = { bold: true, color: { argb: "FF334155" } };
      for (let col = 2; col <= shifts.length + 1; col++) {
        const shift = shifts[col - 2];
        row.getCell(col).fill = {
          type: "pattern", pattern: "solid",
          fgColor: { argb: shift.category === "work" ? "FFF8FAFC" : shift.category === "off" ? "FFE2E8F0" :
            shift.category === "sick" ? "FFFEE2E2" : shift.category === "vacation" ? "FFDCFCE7" :
              shift.category === "slava" ? "FFCCFBF1" : "FFFCE7F3" },
        };
        row.getCell(col).alignment = { wrapText: true, vertical: "middle" };
      }
    }
    sheet.getColumn(1).width = 17;
    for (let col = 2; col <= shifts.length + 1; col++) sheet.getColumn(col).width = 23;
    titleStyle(sheet, shifts.length + 1);
  }

  const bytes = await workbook.xlsx.writeBuffer();
  const filename = `restoran-hr-sablon-${month}.xlsx`;
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(Buffer.from(bytes));
});

async function parseWorkbook(month: string, base64: string, all: Data[], schedule: Data[]) {
  if (!monthValid(month)) throw new HrError(400, "Izaberite ispravan mesec.");
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > 650_000) throw new HrError(413, "Excel datoteka je prevelika. Koristite obrazac preuzet iz aplikacije.");
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(bytes as never); }
  catch { throw new HrError(400, "Datoteka nije ispravan Excel .xlsx obrazac."); }
  const guide = workbook.getWorksheet("Uputstvo");
  if (text(cellValue(guide?.getCell("B2") as ExcelJS.Cell)) !== month) {
    throw new HrError(400, "Mesec u obrascu se ne poklapa sa izabranim mesecom u aplikaciji. Preuzmite obrazac za taj mesec.");
  }
  const departments = all.filter(item => item.kind === "departments");
  const positions = all.filter(item => item.kind === "positions");
  const shifts = all.filter(item => item.kind === "shiftTypes");
  const employees = all.filter(item => item.kind === "employees");
  const issues: string[] = [];
  const unknownNames = new Set<string>();
  const conflicts: string[] = [];
  const existingCells: string[] = [];
  const employeeOps: Array<{ existing?: Data; profile: Data; nickname: string; displayName: string; payMode: string; payAmount: number; transportAmount?: number; changed: string[]; profileChanged: string[] }> = [];
  const employeeSheet = workbook.getWorksheet("Zaposleni");
  if (!employeeSheet) throw new HrError(422, "U obrascu nedostaje list „Zaposleni“.");
  const employeeHeaderMap = new Map<string, number>();
  employeeSheet.getRow(1).eachCell((cell, col) => employeeHeaderMap.set(normalized(cellValue(cell)), col));
  const col = (name: string) => employeeHeaderMap.get(normalized(name)) ?? 0;
  const valueAt = (row: ExcelJS.Row, name: string) => col(name) ? cellValue(row.getCell(col(name))) : undefined;
  const seenEmployeeKeys = new Set<string>();
  const employeeFields = ["nickname", "firstName", "lastName", "departmentId", "positionId", "status", "hiredAt", "leftAt", "monthlyHours", "weeklyHours", "phone", "email", "address", "bankAccount", "slavaName", "slavaMonthDay", "annualLeaveDays", "leaveYear", "note"];
  for (let rowIndex = 2; rowIndex <= employeeSheet.rowCount; rowIndex++) {
    const row = employeeSheet.getRow(rowIndex);
    const rawId = text(valueAt(row, "ID profila"));
    const nickname = text(valueAt(row, "Nadimak"));
    const firstName = text(valueAt(row, "Ime"));
    const lastName = text(valueAt(row, "Prezime"));
    const departmentName = text(valueAt(row, "Sektor"));
    if (![rawId, nickname, firstName, lastName, departmentName].some(Boolean)) continue;
    const existingById = rawId ? employees.find(item => item.id === rawId) : undefined;
    if (rawId && !existingById) { issues.push(`List Zaposleni, red ${rowIndex}: ID profila nije poznat.`); continue; }
    const existing = existingById ?? employees.find(item => normalized(item.nickname) === normalized(nickname));
    const key = existing?.id ?? `new:${normalized(nickname)}`;
    if (!nickname || !firstName || !lastName || !departmentName || !text(valueAt(row, "Zaposlen od")) && !existing?.hiredAt) {
      issues.push(`List Zaposleni, red ${rowIndex}: popunite nadimak, ime, prezime, sektor i datum zaposlenja.`);
      continue;
    }
    if (seenEmployeeKeys.has(key)) { issues.push(`List Zaposleni, red ${rowIndex}: zaposleni je unet više puta.`); continue; }
    seenEmployeeKeys.add(key);
    const department = departments.find(item => normalized(item.name) === normalized(departmentName));
    if (!department) { issues.push(`List Zaposleni, red ${rowIndex}: sektor „${departmentName}“ ne postoji u aplikaciji.`); continue; }
    const positionName = text(valueAt(row, "Radno mesto"));
    const position = positionName ? positions.find(item => item.departmentId === department.id && normalized(item.name) === normalized(positionName)) : undefined;
    if (positionName && !position) { issues.push(`List Zaposleni, red ${rowIndex}: radno mesto „${positionName}“ nije podešeno za sektor „${departmentName}“.`); continue; }
    const retainedPosition = !positionName && existing?.positionId
      ? positions.find(item => item.id === existing.positionId && item.departmentId === department.id)
      : undefined;
    if (!positionName && existing?.positionId && !retainedPosition) {
      issues.push(`List Zaposleni, red ${rowIndex}: izabrani sektor ne odgovara postojećem radnom mestu; unesite novu poziciju ili je prvo izmenite u programu.`);
      continue;
    }
    const hiredAt = dateValue(valueAt(row, "Zaposlen od"), month) || existing?.hiredAt || "";
    const leftAt = dateValue(valueAt(row, "Datum odlaska"), month) || existing?.leftAt || "";
    if (!hiredAt || leftAt && leftAt < hiredAt) { issues.push(`List Zaposleni, red ${rowIndex}: proverite datum zaposlenja i odlaska.`); continue; }
    const statusRaw = normalized(valueAt(row, "Status"));
    const status = statusRaw
      ? ["arhiviran", "neaktivan", "inactive"].includes(statusRaw) ? "inactive" : "active"
      : existing?.status ?? "active";
    const payRaw = normalized(valueAt(row, "Model zarade"));
    const priorPay = latestChange(all, "salaryChanges", existing?.id ?? "", month);
    const payMode = payRaw
      ? ["satnica", "po satu", "hourly"].includes(payRaw) ? "hourly" : "fixed_monthly"
      : priorPay?.payMode ?? existing?.payMode ?? (Number(existing?.salary ?? 0) > 0 ? "fixed_monthly" : "hourly");
    const rawPay = numberValue(valueAt(row, "Iznos plate ili satnice"));
    const oldPayMode = priorPay?.payMode ?? existing?.payMode ?? (Number(existing?.salary ?? 0) > 0 ? "fixed_monthly" : "hourly");
    const oldPayAmount = Number(priorPay?.amount ?? (oldPayMode === "hourly" ? existing?.hourlyRate : existing?.salary) ?? 0);
    const payAmount = rawPay ?? (existing ? oldPayAmount : payMode === "fixed_monthly" ? 65000 : 0);
    if (payAmount < 0 || payMode === "hourly" && rawPay == null && !existing) { issues.push(`List Zaposleni, red ${rowIndex}: unesite važeću platu ili satnicu.`); continue; }
    const profileData: Data = {
      ...(existing ?? {}), id: existing?.id, version: existing?.version,
      nickname, firstName, lastName, departmentId: department.id, positionId: position?.id ?? retainedPosition?.id ?? "",
      status, hiredAt, leftAt,
      monthlyHours: numberValue(valueAt(row, "Fond sati / mesec")) ?? existing?.monthlyHours ?? 221,
      weeklyHours: numberValue(valueAt(row, "Nedeljni fond sati")) ?? existing?.weeklyHours ?? 0,
      phone: text(valueAt(row, "Telefon")) || existing?.phone || "",
      email: text(valueAt(row, "Email")) || existing?.email || "",
      address: text(valueAt(row, "Adresa")) || existing?.address || "",
      bankAccount: text(valueAt(row, "Broj računa")) || existing?.bankAccount || "",
      slavaName: text(valueAt(row, "Slava")) || existing?.slavaName || "",
      slavaMonthDay: text(valueAt(row, "Datum slave (MM-DD)")) || existing?.slavaMonthDay || "",
      annualLeaveDays: numberValue(valueAt(row, "Dani godišnjeg")) ?? existing?.annualLeaveDays ?? 10,
      leaveYear: numberValue(valueAt(row, "Godina odmora")) ?? existing?.leaveYear ?? Number(month.slice(0, 4)),
      note: text(valueAt(row, "Interna napomena")) || existing?.note || "",
      ...(existing ? {} : { payMode, salary: payMode === "fixed_monthly" ? payAmount : 0, hourlyRate: payMode === "hourly" ? payAmount : 0 }),
    };
    let validated: Data;
    try { validated = validateRecord("employees", profileData); }
    catch (error) { issues.push(`List Zaposleni, red ${rowIndex}: ${error instanceof Error ? error.message : "Neispravni podaci."}`); continue; }
    if (existing && schedule.some(item => item.employeeId === existing.id &&
      (item.date < validated.hiredAt || validated.leftAt && item.date > validated.leftAt))) {
      issues.push(`List Zaposleni, red ${rowIndex}: novi datumi zaposlenja/odlaska bi ostavili postojeću smenu van perioda zaposlenja.`);
      continue;
    }
    if (existing) {
      const slavaConflict = schedule.some(item => item.employeeId === existing.id && item.date >= belgradeToday() &&
        employeeHasSlavaOn(validated, item.date) && shifts.find(shift => shift.id === item.shiftTypeId)?.category !== "slava");
      if (slavaConflict) {
        issues.push(`List Zaposleni, red ${rowIndex}: promena datuma slave se preklapa sa postojećom budućom smenom.`);
        continue;
      }
    }
    if (all.some(item => item.kind === "employees" && item.id !== existing?.id && normalized(item.nickname) === normalized(nickname))) {
      issues.push(`List Zaposleni, red ${rowIndex}: nadimak „${nickname}“ je već dodeljen drugom zaposlenom.`); continue;
    }
    const profileChanged = existing ? employeeFields.filter(field => JSON.stringify(existing[field] ?? "") !== JSON.stringify(validated[field] ?? "")) : [];
    const changed = [...profileChanged];
    const transportAmount = numberValue(valueAt(row, "Cena taksi vožnje"));
    if (transportAmount != null && transportAmount < 0) { issues.push(`List Zaposleni, red ${rowIndex}: cena taksi vožnje ne može biti negativna.`); continue; }
    if (existing && (payMode !== oldPayMode || (rawPay != null && payAmount !== oldPayAmount))) changed.push("plata");
    if (existing && transportAmount != null && transportAmount !== Number(latestChange(all, "transportChanges", existing.id, month)?.amount ?? 0)) changed.push("prevoz");
    employeeOps.push({ existing, profile: validated, nickname, displayName: `${firstName} ${lastName}`.trim(), payMode, payAmount, transportAmount, changed, profileChanged });
  }

  const employeeMap = new Map<string, Data>();
  for (const employee of employees) {
    employeeMap.set(normalized(employee.nickname), employee);
    employeeMap.set(normalized(`${employee.firstName} ${employee.lastName}`), employee);
  }
  for (const op of employeeOps) {
    const ref = op.existing ?? { ...op.profile, id: `new:${normalized(op.nickname)}` };
    employeeMap.set(normalized(op.nickname), ref);
    employeeMap.set(normalized(`${op.profile.firstName} ${op.profile.lastName}`), ref);
  }
  const scheduleRows: Data[] = [];
  const groupCounts = new Map<string, Data[]>();
  const departmentsByName = new Map(departments.map(item => [normalized(item.name), item]));
  for (const sheet of workbook.worksheets) {
    if (["uputstvo", "zaposleni", "sektori i smene", "dodatna vremena"].includes(normalized(sheet.name))) continue;
    const sectorLabel = text(cellValue(sheet.getCell(1, 1))).replace(/^datum\s*\/\s*/i, "").trim();
    if (!sectorLabel) continue;
    const department = departmentsByName.get(normalized(sectorLabel));
    if (!department) { issues.push(`List „${sheet.name}“: sektor „${sectorLabel}“ ne postoji u aplikaciji.`); continue; }
    for (let column = 2; column <= sheet.getRow(1).cellCount; column++) {
      const header = text(cellValue(sheet.getCell(1, column)));
      if (!header) continue;
      const shift = shifts.find(item => normalized(header) === normalized(headerShift(item)));
      if (!shift) { issues.push(`List „${sheet.name}“: smena „${header}“ nije prepoznata. Preuzmite svež obrazac iz aplikacije.`); continue; }
      for (let rowIndex = 2; rowIndex <= sheet.rowCount; rowIndex++) {
        const row = sheet.getRow(rowIndex);
        const date = dateValue(cellValue(row.getCell(1)), month);
        const cellNames = listCell(cellValue(row.getCell(column)));
        if (!date && cellNames.length) { issues.push(`List „${sheet.name}“, red ${rowIndex}: datum nije ispravan.`); continue; }
        if (!date || !cellNames.length) continue;
        if (!date.startsWith(`${month}-`)) { issues.push(`List „${sheet.name}“, red ${rowIndex}: datum ${date} nije u izabranom mesecu.`); continue; }
        for (const name of cellNames) {
          const employee = employeeMap.get(normalized(name));
          if (!employee) { unknownNames.add(name); continue; }
          if (shift.category === "slava" && employeeHasSlavaOn(employee, date)) continue;
          const item: Data = {
            employeeId: employee.id, employeeNickname: employee.nickname, employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
            date, departmentId: department.id, departmentName: department.name, shiftTypeId: shift.id, shiftCode: shift.code,
            shiftLabel: shift.name, category: shift.category,
            plannedStart: shift.category === "work" ? shift.start : "00:00",
            plannedEnd: shift.category === "work" ? shift.end : "00:00",
            extraPlannedMinutes: 0, reducedWorkMinutes: 0, note: "",
          };
          scheduleRows.push(item);
          const key = `${employee.id}:${date}`;
          groupCounts.set(key, [...(groupCounts.get(key) ?? []), item]);
        }
      }
    }
  }
  for (const [key, group] of groupCounts) {
    if (group.length > 1) conflicts.push(`${group[0].employeeName} · ${group[0].date}: ${group.map(item => `${item.departmentName} / ${item.shiftCode}`).join(" + ")}`);
    const [employeeId, date] = key.split(":");
    if (schedule.some(item => item.employeeId === employeeId && item.date === date)) {
      existingCells.push(`${group[0].employeeName} · ${date}`);
    }
    const workEntries = group.filter(item => item.category === "work");
    for (let first = 0; first < workEntries.length; first++) {
      const a = interval(workEntries[first], false);
      if (!a) continue;
      for (let second = first + 1; second < workEntries.length; second++) {
        const b = interval(workEntries[second], false);
        if (b && overlap(a, b)) issues.push(`${group[0].employeeName} · ${date}: planirane smene se vremenski preklapaju.`);
      }
    }
    if (!schedule.some(item => item.employeeId === employeeId && item.date === date)) {
      for (const planned of workEntries) {
        const plannedInterval = interval(planned, false);
        const collision = schedule.find(item => {
          if (item.employeeId !== employeeId) return false;
          const type = shifts.find(shift => shift.id === item.shiftTypeId);
          const oldInterval = type?.category === "work" ? interval(item, false) : null;
          return !!plannedInterval && !!oldInterval && overlap(plannedInterval, oldInterval);
        });
        if (collision) issues.push(`${planned.employeeName} · ${planned.date}: smena se preklapa sa postojećim unosom ${collision.date}.`);
      }
    }
  }

  const correctionSheet = workbook.getWorksheet("Dodatna vremena");
  if (correctionSheet) {
    const headers = new Map<string, number>();
    correctionSheet.getRow(1).eachCell((cell, index) => headers.set(normalized(cellValue(cell)), index));
    const field = (row: ExcelJS.Row, name: string) => {
      const index = headers.get(normalized(name));
      return index ? cellValue(row.getCell(index)) : undefined;
    };
    const seenCorrections = new Set<string>();
    for (let rowIndex = 2; rowIndex <= correctionSheet.rowCount; rowIndex++) {
      const row = correctionSheet.getRow(rowIndex);
      const name = text(field(row, "Nadimak"));
      if (!name) continue;
      const employee = employeeMap.get(normalized(name));
      const date = dateValue(field(row, "Datum"), month);
      const department = departmentsByName.get(normalized(field(row, "Sektor")));
      const shiftName = text(field(row, "Smena / odsustvo"));
      const shift = shifts.find(item => normalized(shiftName) === normalized(headerShift(item)) || normalized(shiftName) === normalized(item.name) || normalized(shiftName) === normalized(item.code));
      if (!employee) { unknownNames.add(name); continue; }
      if (!date || !date.startsWith(`${month}-`) || !department || !shift) { issues.push(`Dodatna vremena, red ${rowIndex}: proverite datum, sektor i smenu.`); continue; }
      const target = scheduleRows.find(item => item.employeeId === employee.id && item.date === date && item.departmentId === department.id && item.shiftTypeId === shift.id);
      if (!target) { issues.push(`Dodatna vremena, red ${rowIndex}: u rasporedu ne postoji odgovarajuća ćelija za ${name}, ${date}.`); continue; }
      const correctionKey = `${employee.id}:${date}:${shift.id}:${department.id}`;
      if (seenCorrections.has(correctionKey)) { issues.push(`Dodatna vremena, red ${rowIndex}: korekcija za smenu je uneta više puta.`); continue; }
      seenCorrections.add(correctionKey);
      target.extraPlannedMinutes = numberValue(field(row, "Dodatno vreme (min)")) ?? 0;
      target.reducedWorkMinutes = numberValue(field(row, "Umanjeno vreme (min)")) ?? 0;
      target.actualStart = timeValue(field(row, "Stvarni početak")) || null;
      target.actualEnd = timeValue(field(row, "Stvarni završetak")) || null;
      target.note = text(field(row, "Napomena"));
      if (target.category !== "work" && (target.extraPlannedMinutes || target.reducedWorkMinutes || target.actualStart || target.actualEnd)) {
        issues.push(`Dodatna vremena, red ${rowIndex}: korekcije vremena mogu se upisati samo za radnu smenu.`);
      }
      if (target.extraPlannedMinutes < 0 || target.reducedWorkMinutes < 0) issues.push(`Dodatna vremena, red ${rowIndex}: minute ne mogu biti negativne.`);
    }
  }

  const employeesToCreate = employeeOps.filter(item => !item.existing).map(item => ({
    nickname: item.nickname, name: item.displayName, department: departments.find(dep => dep.id === item.profile.departmentId)?.name ?? "",
  }));
  const employeesToUpdate = employeeOps.filter(item => item.existing && item.changed.length > 0).map(item => ({
    nickname: item.nickname, name: item.displayName, changed: item.changed,
  }));
  const hasEmployeeWork = employeesToCreate.length > 0 || employeesToUpdate.length > 0;
  return {
    employeeOps, scheduleRows, employeesToCreate, employeesToUpdate,
    entries: scheduleRows.map(item => ({
      date: item.date, nickname: item.employeeNickname, name: item.employeeName, department: item.departmentName,
      shift: item.shiftCode, start: item.plannedStart, end: item.plannedEnd,
    })),
    unknownNames: [...unknownNames], issues, conflicts, existingCells,
    canImport: issues.length === 0 && (scheduleRows.length > 0 || hasEmployeeWork),
  };
}

async function readUpload(body: unknown) {
  const parsed = uploadSchema.safeParse(body);
  if (!parsed.success) throw new HrError(400, "Datoteka ili izabrani mesec nisu ispravni.");
  return parsed.data;
}

router.post("/xlsx/preview", async (req, res): Promise<void> => {
  owner(req);
  const input = await readUpload(req.body);
  const result = await parseWorkbook(input.month, input.workbookBase64, await records(), await entries());
  res.setHeader("Cache-Control", "no-store, private");
  res.json({
    employeesToCreate: result.employeesToCreate, employeesToUpdate: result.employeesToUpdate,
    entries: result.entries, unknownNames: result.unknownNames, issues: result.issues,
    conflicts: result.conflicts, existingCells: result.existingCells, canImport: result.canImport,
  });
});

router.post("/xlsx/import", async (req, res): Promise<void> => {
  owner(req);
  const parsed = importSchema.safeParse(req.body);
  if (!parsed.success) throw new HrError(400, "Potvrdite uvoz i proverite izabrani mesec.");
  const input = parsed.data;
  const result = await atomic(async c => {
    let all = await records(c);
    let schedule = await entries(c);
    let parsedFile = await parseWorkbook(input.month, input.workbookBase64, all, schedule);
    if (parsedFile.issues.length) throw new HrError(422, `Uvoz je zaustavljen. Ispravite greške u obrascu: ${parsedFile.issues.slice(0, 4).join(" · ")}`);
    if (!parsedFile.canImport) throw new HrError(422, "U obrascu nema ispravnih zaposlenih ni smena za uvoz.");
    if (parsedFile.conflicts.length && !input.confirmMultiAssignment) throw new HrError(409, "Potvrdite da zaposleni zaista radi više smena istog dana.");
    if (parsedFile.employeesToUpdate.length && !input.confirmEmployeeChanges) throw new HrError(409, "Potvrdite izmene postojećih profila zaposlenih.");

    let employeesCreated = 0, employeesUpdated = 0;
    for (const op of parsedFile.employeeOps) {
      const before = op.existing;
      const saved = !before || op.profileChanged.length ? await putRecord(c, "employees", op.profile) : before;
      if (!before || op.profileChanged.length) {
        await audit(c, req.hr.userId, before ? "Izmena iz Excel-a" : "Unos iz Excel-a", "employees", saved.id, before ?? null, saved);
      }

      if (before && (op.payMode !== (latestChange(all, "salaryChanges", before.id, input.month)?.payMode ?? before.payMode) ||
        op.payAmount !== Number(latestChange(all, "salaryChanges", before.id, input.month)?.amount ??
          ((latestChange(all, "salaryChanges", before.id, input.month)?.payMode ?? before.payMode) === "hourly" ? before.hourlyRate : before.salary) ?? 0))) {
        const current = all.find(item => item.kind === "salaryChanges" && item.employeeId === before.id && item.effectiveMonth === input.month);
        const changeInput = validateRecord("salaryChanges", {
          ...(current ?? {}), employeeId: before.id, effectiveMonth: input.month, payMode: op.payMode, amount: op.payAmount,
          note: "Uvezeno iz Excel obrasca",
        });
        const change = await putRecord(c, "salaryChanges", changeInput);
        await audit(c, req.hr.userId, current ? "Izmena plate iz Excel-a" : "Promena plate iz Excel-a", "salaryChanges", change.id, current ?? null, change);
      }
      if (op.transportAmount != null) {
        const currentTransport = latestChange(all, "transportChanges", saved.id, input.month);
        if (op.transportAmount !== Number(currentTransport?.amount ?? 0)) {
          const current = all.find(item => item.kind === "transportChanges" && item.employeeId === saved.id && item.effectiveMonth === input.month);
          const changeInput = validateRecord("transportChanges", {
            ...(current ?? {}), employeeId: saved.id, effectiveMonth: input.month,
            amount: op.transportAmount, note: "Uvezeno iz Excel obrasca",
          });
          const change = await putRecord(c, "transportChanges", changeInput);
          await audit(c, req.hr.userId, "Izmena prevoza iz Excel-a", "transportChanges", change.id, current ?? null, change);
        }
      }
      if (before) { if (op.changed.length) employeesUpdated++; }
      else employeesCreated++;
    }

    all = await records(c);
    schedule = await entries(c);
    parsedFile = await parseWorkbook(input.month, input.workbookBase64, all, schedule);
    if (parsedFile.issues.length) throw new HrError(422, `Uvoz smena je zaustavljen: ${parsedFile.issues.slice(0, 4).join(" · ")}`);
    if (parsedFile.conflicts.length && !input.confirmMultiAssignment) throw new HrError(409, "Potvrdite dodatne smene.");
    const existingDays = new Set(schedule.map(item => `${item.employeeId}:${item.date}`));
    let importedEntries = 0, skippedEntries = 0;
    const warnings: string[] = [];
    for (const item of parsedFile.scheduleRows) {
      const dayKey = `${item.employeeId}:${item.date}`;
      if (existingDays.has(dayKey)) { skippedEntries++; continue; }
      await c.query("SAVEPOINT xlsx_schedule_cell");
      try {
        await saveCell(c, {
          employeeId: item.employeeId, date: item.date, departmentId: item.departmentId, shiftTypeId: item.shiftTypeId,
          plannedStart: item.plannedStart, plannedEnd: item.plannedEnd, extraPlannedMinutes: item.extraPlannedMinutes,
          reducedWorkMinutes: item.reducedWorkMinutes, actualStart: item.actualStart, actualEnd: item.actualEnd,
          note: item.note, confirmMultiAssignment: input.confirmMultiAssignment,
        }, req.hr.userId, { importOnly: false, allowHistoricalBeforeHireDate: true });
        importedEntries++;
        await c.query("RELEASE SAVEPOINT xlsx_schedule_cell");
      } catch (error) {
        await c.query("ROLLBACK TO SAVEPOINT xlsx_schedule_cell");
        await c.query("RELEASE SAVEPOINT xlsx_schedule_cell");
        skippedEntries++;
        if (!(error instanceof HrError)) throw error;
        warnings.push(`${item.employeeName} · ${item.date}: ${error.message}`);
      }
    }
    const message = `Uvezeno ${employeesCreated} novih zaposlenih, ažurirano ${employeesUpdated} profila i dodato ${importedEntries} smena. Preskočeno smena: ${skippedEntries}.`;
    await audit(c, req.hr.userId, "Uvoz Excel rasporeda", "schedule", randomUUID(), null, {
      month: input.month, employeesCreated, employeesUpdated, importedEntries, skippedEntries,
    });
    return { employeesCreated, employeesUpdated, importedEntries, skippedEntries, message, warnings };
  });
  res.setHeader("Cache-Control", "no-store, private");
  res.json(result);
});

export default router;
