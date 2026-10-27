import { Router, type IRouter } from "express";
import { ReplitConnectors } from "@replit/connectors-sdk";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { atomic, audit, entries, HrError, putRecord, records, type Data } from "../lib/hr-store";
import { saveCell } from "../lib/hr-schedule";
import { owner } from "../middlewares/hr-auth";

const router: IRouter = Router();
const connectors = new ReplitConnectors();
const importBody = z.object({
  spreadsheetUrl: z.string().url(),
  tabTitle: z.string().trim().min(1).max(240),
  nicknameMappings: z.record(z.string(), z.string()).default({}),
  confirmConflicts: z.boolean().default(false),
});
const monthNames: Record<string, number> = {
  januar: 1, јануар: 1, februar: 2, фебруар: 2, mart: 3, март: 3,
  april: 4, април: 4, maj: 5, мај: 5, jun: 6, јун: 6,
  jul: 7, јул: 7, avgust: 8, август: 8, septembar: 9, септембар: 9,
  oktobar: 10, октобар: 10, novembar: 11, новембар: 11, decembar: 12, децембар: 12,
};

function spreadsheetId(url: string) {
  const match = url.match(/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  if (!match) throw new HrError(400, "Link mora biti Google Sheets adresa.");
  return match[1];
}
function normalize(value: string) {
  return value.trim().toLocaleLowerCase("sr-Latn")
    .replace(/[đ]/g, "dj")
    .normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ");
}
function parseMonth(tabTitle: string) {
  const lower = tabTitle.toLocaleLowerCase("sr-Latn");
  const year = Number(lower.match(/\b(20\d{2})\b/)?.[1]);
  const monthWord = lower.split(/\s+/).find(part => monthNames[part] != null);
  if (!year || !monthWord) return null;
  return { year, month: monthNames[monthWord] };
}
function cellDate(value: unknown, tabTitle: string) {
  const text = String(value ?? "");
  const day = Number(text.match(/\b(\d{1,2})\./)?.[1] ?? text.match(/^\s*(\d{1,2})\s*$/)?.[1]);
  const parsedMonth = parseMonth(tabTitle);
  if (!day || !parsedMonth || day > 31) return "";
  return `${parsedMonth.year}-${String(parsedMonth.month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
function timeValue(hourText: string, minuteText?: string) {
  const hour = Number(hourText), minute = Number(minuteText ?? 0);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}
function parseShiftHeader(header: string) {
  const parts = [...header.matchAll(/(\d{1,2})(?:[.:](\d{1,2}))?/g)];
  if (parts.length < 2) return null;
  const start = timeValue(parts[0][1], parts[0][2]);
  const end = timeValue(parts.at(-1)![1], parts.at(-1)![2]);
  return start && end && start !== end ? { start, end } : null;
}
function matchingShiftType(category: string, time: { start: string; end: string } | null | undefined, label: string, shiftTypes: Data[]) {
  const candidates = shiftTypes.filter(shift => shift.category === category);
  if (category !== "work" || !time) return candidates[0];
  const sameTime = candidates.filter(shift => shift.start === time.start && shift.end === time.end);
  if (sameTime.length <= 1) return sameTime[0];
  const normalizedLabel = normalize(label);
  const namedMatch = sameTime.find(shift =>
    normalizedLabel.includes(normalize(shift.name)) ||
    (String(shift.code).length > 1 && normalizedLabel.includes(normalize(shift.code))),
  );
  return namedMatch ?? sameTime[0];
}
function parseStatus(raw: string, defaultCategory: string) {
  const text = normalize(raw);
  if (/\b(odmor|godisnji|vacation)\b/.test(text)) return { category: "vacation", note: "Odmor (uvoz iz Google Sheets)" };
  if (/\b(bolovanje|sick)\b/.test(text)) return { category: "sick", note: "Bolovanje (uvoz iz Google Sheets)" };
  if (/\b(slava|drugo odsustvo)\b/.test(text)) return { category: "other", note: "Drugo odsustvo (uvoz iz Google Sheets)" };
  if (/\b(slobodan dan|slobodan)\b/.test(text)) return { category: "off", note: "Slobodan dan (uvoz iz Google Sheets)" };
  return { category: defaultCategory, note: "Uvezeno iz Google Sheets" };
}
function parsePersonToken(raw: string) {
  const matches = [...raw.matchAll(/(\d{1,2})(?:[.:](\d{1,2}))?/g)];
  let override: { start: string; end: string } | undefined;
  if (matches.length >= 2) {
    const start = timeValue(matches[0][1], matches[0][2]);
    const end = timeValue(matches.at(-1)![1], matches.at(-1)![2]);
    if (start && end && start !== end) override = { start, end };
  }
  const name = raw
    .replace(/(?:\d{1,2}(?:[.:]\d{1,2})?\s*-\s*)+\d{1,2}(?:[.:]\d{1,2})?/g, " ")
    .replace(/\b(odmor|godisnji|bolovanje|slava|sick|vacation|slobodan dan|slobodan)\b/gi, " ")
    .replace(/\s+/g, " ").trim();
  return { name, override };
}
function asNameMap(all: Data[], nicknameMappings: Record<string, string>) {
  const map = new Map<string, string>();
  for (const employee of all.filter(r => r.kind === "employees")) {
    map.set(normalize(employee.nickname), employee.id);
    map.set(normalize(`${employee.firstName} ${employee.lastName}`), employee.id);
  }
  for (const [name, employeeId] of Object.entries(nicknameMappings)) map.set(normalize(name), employeeId);
  return map;
}
function parseSheet(values: string[][], tabTitle: string, all: Data[], schedule: Data[], nicknameMappings: Record<string, string>) {
  const entriesOut: Data[] = [];
  const unknown = new Map<string, { rawName: string; normalizedName: string }>();
  const issues: string[] = [];
  const headerRow = values.findIndex(row => row.some(cell => /^datum\s*\/\s*/i.test(String(cell ?? "").trim())));
  if (headerRow < 0) throw new HrError(422, "Nije pronađen red zaglavlja sa kolonama „Datum/sektor“.");
  const headers = values[headerRow];
  const starts = headers.map((value, index) => /^datum\s*\/\s*/i.test(String(value ?? "").trim()) ? index : -1).filter(index => index >= 0);
  const employeesById = new Map(all.filter(r => r.kind === "employees").map(r => [r.id, r]));
  const departments = all.filter(r => r.kind === "departments");
  const shiftTypes = all.filter(r => r.kind === "shiftTypes");
  const nameMap = asNameMap(all, nicknameMappings);

  for (let block = 0; block < starts.length; block++) {
    const dateCol = starts[block];
    const endCol = starts[block + 1] ?? headers.length;
    const sectorLabel = String(headers[dateCol] ?? "").replace(/^datum\s*\/\s*/i, "").trim();
    const department = departments.find(d => normalize(d.name) === normalize(sectorLabel));
    if (!department) { issues.push(`Sektor „${sectorLabel}“ ne postoji u aplikaciji.`); continue; }
    for (let col = dateCol + 1; col < endCol; col++) {
      const shiftLabel = String(headers[col] ?? "").trim();
      if (!shiftLabel) continue;
      const headerCategory = /slobodan\s+dan/i.test(shiftLabel) ? "off" : "work";
      const headerTime = headerCategory === "work" ? parseShiftHeader(shiftLabel) : undefined;
      if (headerCategory === "work" && !headerTime) {
        issues.push(`Ne mogu da pročitam vreme smene „${shiftLabel}“ u sektoru ${sectorLabel}.`);
        continue;
      }
      for (let rowIndex = headerRow + 1; rowIndex < values.length; rowIndex++) {
        const row = values[rowIndex] ?? [];
        const date = cellDate(row[dateCol], tabTitle);
        const cell = String(row[col] ?? "").trim();
        if (!date || !cell) continue;
        for (const rawToken of cell.split(/[,;]/).map(x => x.trim()).filter(Boolean)) {
          const status = parseStatus(rawToken, headerCategory);
          const person = parsePersonToken(rawToken);
          const employeeId = nameMap.get(normalize(person.name));
          if (!employeeId) {
            const key = normalize(person.name);
            unknown.set(key, { rawName: person.name || rawToken, normalizedName: key });
            continue;
          }
          const category = status.category;
           const time = category === "work" ? person.override ?? headerTime : undefined;
           // Resolve the saved shift from the sheet column's scheduled time, not
           // merely from the "work" category. Person-specific time edits remain
           // on plannedStart/plannedEnd but do not collapse every entry onto the
           // first configured work shift.
           const shiftType = matchingShiftType(category, headerTime, shiftLabel, shiftTypes);
          if (!shiftType) {
             issues.push(category === "work"
               ? `Ne postoji sačuvana smena ${headerTime?.start ?? ""}–${headerTime?.end ?? ""} za „${shiftLabel}“ (${person.name}, ${date}); stavka nije uvezena.`
               : `Nedostaje šifra smene za kategoriju „${category}“ (${person.name}, ${date}).`);
            continue;
          }
          entriesOut.push({
            date, employeeId, employeeName: employeesById.get(employeeId)?.nickname ?? person.name,
            departmentId: department.id, departmentName: department.name, shiftTypeId: shiftType.id,
            shiftCode: time ? `${time.start}–${time.end}` : shiftType.code, category, shiftLabel,
            plannedStart: time?.start ?? "00:00", plannedEnd: time?.end ?? "00:00",
            note: status.note,
          });
        }
      }
    }
  }
  const groupCounts = new Map<string, Data[]>();
  for (const entry of entriesOut) {
    const key = `${entry.employeeId}:${entry.date}`;
    groupCounts.set(key, [...(groupCounts.get(key) ?? []), entry]);
  }
  const conflicts: Data[] = [];
  for (const [key, group] of groupCounts) {
    if (group.length > 1) conflicts.push({
      key, employeeId: group[0].employeeId, employeeName: group[0].employeeName,
      date: group[0].date, reason: "Zaposleni je upisan na više mesta istog dana.",
      assignments: group.map(e => `${e.departmentName} · ${e.shiftCode} ${e.plannedStart}–${e.plannedEnd}`),
    });
  }
  for (const entry of entriesOut) {
    const existing = schedule.filter(s => s.employeeId === entry.employeeId && s.date === entry.date);
    if (existing.length && !existing.some(s => s.departmentId === entry.departmentId && s.shiftTypeId === entry.shiftTypeId && s.plannedStart === entry.plannedStart && s.plannedEnd === entry.plannedEnd)) {
      conflicts.push({
        key: `existing:${entry.employeeId}:${entry.date}`, employeeId: entry.employeeId, employeeName: entry.employeeName,
        date: entry.date, reason: "U aplikaciji već postoji druga dodela tog dana.",
        assignments: [`${entry.departmentName} · ${entry.shiftCode} ${entry.plannedStart}–${entry.plannedEnd}`, ...existing.map(s => {
          const dep = departments.find(d => d.id === (s.departmentId ?? employeesById.get(entry.employeeId)?.departmentId));
          const shift = shiftTypes.find(st => st.id === s.shiftTypeId);
          return `${dep?.name ?? "Sektor"} · ${shift?.code ?? "?"} ${s.plannedStart}–${s.plannedEnd}`;
        })],
      });
    }
  }
  return { entries: entriesOut, unknownNames: [...unknown.values()], conflicts, issues, totalEntries: entriesOut.length };
}

async function sheetsRequest(path: string) {
  let response: Response;
  try { response = await connectors.proxy("google-sheet", path, { method: "GET" }); }
  catch { throw new HrError(502, "Google Sheets veza trenutno nije dostupna. Proverite povezani nalog u Replit podešavanjima."); }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new HrError(502, "Google nalog nema pristup ovoj tabeli ili je veza istekla.");
    if (response.status === 404) throw new HrError(404, "Tabela ili izabrani tab nisu pronađeni.");
    throw new HrError(502, `Google Sheets je vratio grešku (${response.status}).`);
  }
  return response.json() as Promise<Data>;
}
async function spreadsheetMetadata(url: string): Promise<{ spreadsheetId: string; spreadsheetTitle: string; tabs: Array<{ sheetId: number; title: string }> }> {
  const id = spreadsheetId(url);
  const fields = encodeURIComponent("properties(title),sheets.properties(sheetId,title,index)");
  const data = await sheetsRequest(`/v4/spreadsheets/${id}?fields=${fields}`);
  return {
    spreadsheetId: id,
    spreadsheetTitle: String(data.properties?.title ?? ""),
    tabs: (data.sheets ?? []).map((sheet: Data) => ({
      sheetId: Number(sheet.properties?.sheetId), title: String(sheet.properties?.title ?? ""),
    })),
  };
}
async function preview(url: string, tabTitle: string, nicknameMappings: Record<string, string>) {
  const metadata = await spreadsheetMetadata(url);
  if (!metadata.tabs.some(tab => tab.title === tabTitle)) throw new HrError(404, "Izabrani tab ne postoji u tabeli.");
  const range = encodeURIComponent(`'${tabTitle.replace(/'/g, "''")}'!A1:AZ500`);
  const raw = await sheetsRequest(`/v4/spreadsheets/${metadata.spreadsheetId}/values/${range}?valueRenderOption=FORMATTED_VALUE`);
  const values: string[][] = (raw.values ?? []).map((row: unknown[]) => row.map(cell => String(cell ?? "")));
  const all = await records();
  const schedule = await entries();
  return { ...metadata, tabTitle, ...parseSheet(values, tabTitle, all, schedule, nicknameMappings) };
}

router.get("/sheets/metadata", async (req, res) => {
  owner(req);
  const url = String(req.query.spreadsheetUrl ?? "");
  if (!url) throw new HrError(400, "Unesite link do Google Sheets tabele.");
  res.json(await spreadsheetMetadata(url));
});

router.get("/sheets/preview", async (req, res) => {
  owner(req);
  const url = String(req.query.spreadsheetUrl ?? "");
  const tabTitle = String(req.query.tabTitle ?? "");
  if (!url || !tabTitle) throw new HrError(400, "Izaberite tabelu i tab.");
  const saved = (await records()).find(r => r.kind === "sheetSyncConfigs" && r.spreadsheetId === spreadsheetId(url));
  res.json(await preview(url, tabTitle, saved?.nicknameMappings ?? {}));
});

router.post("/sheets/import", async (req, res) => {
  owner(req);
  const parsed = importBody.safeParse(req.body);
  if (!parsed.success) throw new HrError(400, "Podaci za uvoz nisu ispravni.");
  const input = parsed.data;
  const employeeIds = new Set((await records()).filter(r => r.kind === "employees").map(r => r.id));
  if (Object.values(input.nicknameMappings).some(employeeId => !employeeIds.has(employeeId))) {
    throw new HrError(400, "Mapiranje mora da pokazuje na postojeće profile zaposlenih.");
  }
  const data = await preview(input.spreadsheetUrl, input.tabTitle, input.nicknameMappings);
  if (data.conflicts.length && !input.confirmConflicts) throw new HrError(409, "Pregled sadrži višestruke ili postojeće dodele. Potvrdite uvoz samo ako je to namerno.");

  const skippedNames = data.unknownNames.map((x: Data) => x.rawName);
  const conflicts: string[] = [];
  let imported = 0, skipped = 0;
  const importBatchId = randomUUID();
  const result = await atomic(async c => {
    const existingConfig = (await records(c, "sheetSyncConfigs"))[0];
    const all = await records(c);
    const currentSchedule = await entries(c);
    for (const entry of data.entries) {
      const same = currentSchedule.filter(s => s.employeeId === entry.employeeId && s.date === entry.date);
      if (same.some(s => s.departmentId === entry.departmentId && s.plannedStart === entry.plannedStart && s.plannedEnd === entry.plannedEnd &&
        all.find(r => r.kind === "shiftTypes" && r.id === s.shiftTypeId)?.category === entry.category)) {
        skipped++;
        continue;
      }
      if (same.length && (!input.confirmConflicts || same.some(s => all.find(r => r.kind === "shiftTypes" && r.id === s.shiftTypeId)?.category !== "work") || entry.category !== "work")) {
        skipped++;
        conflicts.push(`${entry.employeeName} · ${entry.date}: postojeći slobodan dan, odsustvo ili smena nije prepisana.`);
        continue;
      }
      try {
        const saved = await saveCell(c, {
          employeeId: entry.employeeId, date: entry.date, departmentId: entry.departmentId,
          shiftTypeId: entry.shiftTypeId, plannedStart: entry.plannedStart, plannedEnd: entry.plannedEnd,
          note: entry.note,
          confirmMultiAssignment: same.length > 0 && input.confirmConflicts,
        }, req.hr.userId, { importBatchId });
        currentSchedule.push(saved);
        imported++;
      } catch (error) {
        skipped++;
        conflicts.push(`${entry.employeeName} · ${entry.date}: ${error instanceof Error ? error.message : "unos nije sačuvan"}`);
      }
    }
    const lastSyncAt = new Date().toISOString();
    const importedDates = data.entries.map((entry: Data) => String(entry.date)).sort();
    const scheduleImportBatches = [
      ...(existingConfig?.scheduleImportBatches ?? []),
      ...(imported > 0 ? [{
        id: importBatchId, importedAt: lastSyncAt, spreadsheetTitle: data.spreadsheetTitle,
        tabTitle: input.tabTitle, importedCount: imported,
        firstDate: importedDates[0], lastDate: importedDates.at(-1),
      }] : []),
    ];
    const config: Data = {
      ...(existingConfig ?? {}), spreadsheetUrl: input.spreadsheetUrl, spreadsheetId: data.spreadsheetId,
      spreadsheetTitle: data.spreadsheetTitle, tabTitle: input.tabTitle,
      nicknameMappings: input.nicknameMappings, lastSyncAt, lastSyncStatus: "synced",
      lastSyncSummary: `Uvezeno ${imported}; preskočeno ${skipped}; nepoznata imena ${skippedNames.length}; konflikti ${conflicts.length}.`,
      scheduleImportBatches,
      id: existingConfig?.id ?? "google-sheet-main",
    };
    const savedConfig = await putRecord(c, "sheetSyncConfigs", config);
    await audit(c, req.hr.userId, "Uvoz rasporeda (samo čitanje)", "google-sheets", savedConfig.id, existingConfig, savedConfig);
    return {
      imported, skipped, unknownNames: skippedNames, conflicts, lastSyncAt,
      message: savedConfig.lastSyncSummary, importBatchId: imported > 0 ? importBatchId : null,
    };
  });
  res.json(result);
});

const legacyImportNotes = new Set([
  "Uvezeno iz Google Sheets",
  "Slobodan dan (uvoz iz Google Sheets)",
  "Odmor (uvoz iz Google Sheets)",
  "Bolovanje (uvoz iz Google Sheets)",
  "Drugo odsustvo (uvoz iz Google Sheets)",
]);
function isLegacyImportedEntry(entry: Data) {
  return !entry.sourceImportBatchId && legacyImportNotes.has(String(entry.note ?? ""));
}

router.get("/sheets/legacy-import", async (req, res) => {
  owner(req);
  const imported = (await entries()).filter(isLegacyImportedEntry);
  const dates = imported.map(entry => String(entry.date)).sort();
  res.json({
    count: imported.length,
    firstDate: dates[0] ?? null,
    lastDate: dates.at(-1) ?? null,
  });
});

router.delete("/sheets/legacy-import", async (req, res) => {
  owner(req);
  const result = await atomic(async c => {
    const imported = (await entries(c)).filter(isLegacyImportedEntry);
    for (const entry of imported) {
      await c.query("DELETE FROM hr_schedule WHERE id=$1", [entry.id]);
    }
    await audit(c, req.hr.userId, "Poništavanje starog uvoza rasporeda", "schedule-import", "legacy",
      { deletedEntries: imported.length }, null);
    return imported.length;
  });
  res.json({
    deleted: result,
    message: result
      ? `Stari uvoz je poništen. Uklonjeno je ${result} označenih stavki rasporeda.`
      : "Nema starih uvezenih stavki za uklanjanje.",
  });
});

router.delete("/sheets/import/:batchId", async (req, res): Promise<void> => {
  owner(req);
  const parsed = z.string().uuid().safeParse(req.params.batchId);
  if (!parsed.success) throw new HrError(400, "Neispravan uvoz rasporeda.");
  const batchId = parsed.data;
  const result = await atomic(async c => {
    const config = (await records(c, "sheetSyncConfigs"))[0];
    const batches: Data[] = config?.scheduleImportBatches ?? [];
    const batch = batches.find(item => item.id === batchId);
    if (!batch) throw new HrError(404, "Ovaj uvezeni raspored više nije dostupan za poništavanje.");

    const importedEntries = (await entries(c)).filter(entry => entry.sourceImportBatchId === batchId);
    for (const entry of importedEntries) {
      await c.query("DELETE FROM hr_schedule WHERE id=$1", [entry.id]);
    }
    await audit(c, req.hr.userId, "Poništavanje uvoza rasporeda", "schedule-import", batchId,
      { batch, deletedEntries: importedEntries.length }, null);

    const savedConfig = await putRecord(c, "sheetSyncConfigs", {
      ...config, scheduleImportBatches: batches.filter(item => item.id !== batchId),
    });
    return {
      deleted: importedEntries.length,
      message: importedEntries.length
        ? `Uvoz „${batch.tabTitle}“ je poništen. Iz rasporeda je uklonjeno ${importedEntries.length} stavki.`
        : `Uvoz „${batch.tabTitle}“ je zatvoren; njegove stavke su već pojedinačno izmenjene ili obrisane.`,
      config: savedConfig,
    };
  });
  res.json({ deleted: result.deleted, message: result.message });
});

export default router;
