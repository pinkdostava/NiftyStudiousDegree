import { Router, type IRouter } from "express";
import { ReplitConnectors } from "@replit/connectors-sdk";
import { InspectSheetBody, SyncSheetBody, InspectSheetResponse } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { owner } from "../middlewares/hr-auth";
import { atomic, records, audit, HrError, monthValid, seal, type Data } from "../lib/hr-store";
import { saveCell } from "../lib/hr-schedule";

const router: IRouter = Router();
const connectors = new ReplitConnectors();
const normalize = (s: string) => s.trim().toLocaleLowerCase("sr-Latn");
function spreadsheetId(value: string) {
  const id = value.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/)?.[1] || value.trim();
  if (!/^[a-zA-Z0-9_-]{10,200}$/.test(id)) throw new HrError(400, "Unesite Google Sheets URL ili ispravan ID dokumenta.");
  return id;
}
async function google(path: string): Promise<any> {
  const response = await connectors.proxy("google-sheet", path, { method: "GET" });
  if (!response.ok) {
    if ([401, 403].includes(response.status)) throw new HrError(502, "Google pristup nije odobren ili je istekao. Ponovo povežite Google nalog i proverite dozvole za dokument.");
    if (response.status === 404) throw new HrError(404, "Google dokument nije pronađen ili nije dostupan povezanom nalogu.");
    if (response.status === 429) throw new HrError(429, "Google ograničenje broja zahteva. Pokušajte kasnije.");
    throw new HrError(502, "Google Sheets trenutno nije dostupan. Izvor nije promenjen.");
  }
  return response.json();
}
async function inspect(input: Data) {
  const id = spreadsheetId(input.spreadsheetId);
  const meta = await google(`/v4/spreadsheets/${id}?fields=properties(title),sheets(properties(title))`);
  const tabs: string[] = meta.sheets.map((s: any) => s.properties.title);
  let values: string[][] = [];
  if (input.tab) {
    if (!tabs.includes(input.tab)) throw new HrError(400, "Izabrani tab ne postoji.");
    // Bound reads to a restaurant-sized document; never fetch all sheets.
    const range = `'${input.tab.replace(/'/g, "''")}'!A1:AZ500`;
    const data = await google(`/v4/spreadsheets/${id}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`);
    values = (data.values ?? []).map((row: unknown[]) => row.map(v => String(v ?? "")));
  }
  const employees = await records(undefined, "employees");
  const known = new Set(employees.map(e => normalize(e.nickname)));
  const headerRow = input.headerRow ?? 1, nicknameColumn = input.nicknameColumn ?? 1;
  if (headerRow < 1 || headerRow > 499 || nicknameColumn < 1 || nicknameColumn > 52 || (input.firstDayColumn ?? 2) > 52) throw new HrError(400, "Podesite red/kolonu u okviru A1:AZ500.");
  const names = values.slice(headerRow).map(row => row[nicknameColumn - 1]?.trim() || "").filter(Boolean);
  const unknownNicknames = [...new Set(names)].filter(n => !known.has(normalize(n)) && !input.mappings?.[n]);
  return { title: meta.properties.title, tabs, values, unknownNicknames };
}
router.post("/sheets/inspect", async (req, res) => {
  owner(req);
  const input = InspectSheetBody.parse(req.body);
  res.json(InspectSheetResponse.parse(await inspect(input)));
});
function dateFromHeader(value: string, month: string): string | null {
  let n: number | undefined;
  const s = value?.trim() ?? "";
  if (/^\d{1,2}\.?$/.test(s)) n = Number(s.replace(".", ""));
  else if (/^\d{4}-\d{2}-\d{2}$/.test(s) && s.startsWith(month)) n = Number(s.slice(8));
  else {
    const match = s.match(/^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?\.?$/);
    if (match && Number(match[2]) === Number(month.slice(5)) && (!match[3] || match[3] === month.slice(0, 4))) n = Number(match[1]);
  }
  if (!n || n < 1 || n > new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate()) return null;
  return `${month}-${String(n).padStart(2, "0")}`;
}
router.post("/sheets/sync", async (req, res) => {
  owner(req);
  const input = SyncSheetBody.parse(req.body);
  if (!input.tab || !monthValid(input.month)) throw new HrError(400, "Izaberite tab i ciljni mesec.");
  const preview = await inspect(input);
  const config = { ...input, spreadsheetId: spreadsheetId(input.spreadsheetId) };
  const result = await atomic(async c => {
    const all = await records(c), employees = all.filter(r => r.kind === "employees"), shifts = all.filter(r => r.kind === "shiftTypes");
    const headerIndex = (input.headerRow ?? 1) - 1, nickIndex = (input.nicknameColumn ?? 1) - 1, firstDayIndex = (input.firstDayColumn ?? 2) - 1;
    const header = preview.values[headerIndex];
    if (!header) throw new HrError(400, "Red zaglavlja nije pronađen.");
    const issues: string[] = [];
    let count = 0;
    for (let i = headerIndex + 1; i < preview.values.length; i++) {
      const row = preview.values[i], nickname = row[nickIndex]?.trim();
      if (!nickname) {
        if (row.some(Boolean)) issues.push(`Red ${i + 1}: nedostaje nadimak; preskočen.`);
        continue;
      }
      const mapped = input.mappings?.[nickname];
      const employee = mapped ? employees.find(e => e.id === mapped) : employees.find(e => normalize(e.nickname) === normalize(nickname));
      if (!employee) { issues.push(`Red ${i + 1}: nepoznat zaposleni „${nickname}“. Povežite nadimak sa profilom.`); continue; }
      for (let j = firstDayIndex; j < Math.min(row.length, firstDayIndex + 31); j++) {
        const code = row[j]?.trim();
        if (!code) continue;
        const date = dateFromHeader(header[j], input.month!);
        if (!date) { issues.push(`Red ${i + 1}, kolona ${j + 1}: datum „${header[j] ?? ""}“ nije prepoznat.`); continue; }
        const shiftId = input.codeMappings?.[code];
        const shift = shiftId ? shifts.find(s => s.id === shiftId) : shifts.find(s => normalize(s.code) === normalize(code));
        if (!shift) { issues.push(`${nickname}, ${date}: nepoznata šifra „${code}“.`); continue; }
        await c.query("SAVEPOINT sheets_cell");
        try {
          await saveCell(c, { employeeId: employee.id, date, shiftTypeId: shift.id }, req.hr.userId, { importOnly: true });
          count++;
          await c.query("RELEASE SAVEPOINT sheets_cell");
        } catch (e) {
          await c.query("ROLLBACK TO SAVEPOINT sheets_cell");
          if (!(e instanceof HrError)) throw e;
          issues.push(`${nickname}, ${date}: ${e.message}`);
        }
      }
    }
    const status = { ...config, title: preview.title, lastSync: new Date().toISOString(),
      status: issues.length ? "Završeno uz preskočene ćelije" : "Sinhronizovano", issues, imported: count, mode: "read-only" };
    await c.query("INSERT INTO hr_settings(id,data) VALUES('sheets',$1) ON CONFLICT(id) DO UPDATE SET data=$1", [{ sealed: seal(status) }]);
    await audit(c, req.hr.userId, "Uvoz Sheets", "sheets", config.spreadsheetId, null, { count, issueCount: issues.length, mode: "read-only" });
    return { message: `Uvezeno ${count} ćelija. Izvorni Google dokument nije menjan.`, count, issues };
  });
  res.json(result);
});
export default router;
