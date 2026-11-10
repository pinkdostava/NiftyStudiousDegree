import { Router, type IRouter } from "express";
import { AskHrAssistantBody, AskHrAssistantResponse } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { analytics, analyticsDateRange } from "../lib/hr-hours";
import { entries, monthValid, dateValid, records, settings, HrError, type Data } from "../lib/hr-store";
import { withSlavaSchedule } from "../lib/hr-slava";
import {
  appHelpAnswer,
  assistantSystemPrompt,
  assistantTools,
  isLegalOrTaxQuestion,
  isManagerMoneyQuestion,
  legalOrTaxRefusal,
  managerMoneyRefusal,
  type AssistantToolDefinition,
} from "../lib/hr-assistant";

const router: IRouter = Router();

const requestsByUser = new Map<string, number[]>();
const MAX_REQUESTS_PER_MINUTE = 12;
const MAX_TOOL_ROUNDS = 4;
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL?.trim() || "claude-sonnet-4-6";

type AssistantRole = "owner" | "manager";
type ToolInput = Record<string, unknown>;
type PeriodResult = { month?: string; fromDate?: string; toDate?: string; label?: string; error?: string };

function isPeriodError(period: PeriodResult): period is { error: string } {
  return typeof period.error === "string";
}

function belgradeDate(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(date);
}

function normalize(value: unknown): string {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .trim().toLocaleLowerCase("sr-Latn").replace(/\s+/g, " ");
}

function displayName(employee: Data): string {
  const name = `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim();
  return employee.demo === true ? `DEMO · ${name}` : name;
}

function resolveEmployee(all: Data[], rawName: unknown) {
  if (typeof rawName !== "string" || !rawName.trim()) return { ids: undefined as Set<string> | undefined };
  const query = normalize(rawName);
  const employees = all.filter(record => record.kind === "employees");
  const exact = employees.filter(employee =>
    normalize(`${employee.firstName ?? ""} ${employee.lastName ?? ""}`) === query ||
    normalize(employee.nickname) === query);
  if (exact.length === 1) return { ids: new Set([String(exact[0].id)]) };
  if (exact.length > 1) return { error: "Ime ili nadimak nije jedinstven.", candidates: exact.slice(0, 6).map(displayName) };
  const partial = employees.filter(employee =>
    normalize(`${employee.firstName ?? ""} ${employee.lastName ?? ""}`).includes(query) ||
    normalize(employee.nickname).includes(query));
  if (partial.length === 1) return { ids: new Set([String(partial[0].id)]) };
  if (partial.length > 1) return { error: "Pronađeno je više osoba; navedi puno ime ili jedinstveni nadimak.", candidates: partial.slice(0, 6).map(displayName) };
  return { error: "Zaposleni nije pronađen u evidenciji.", candidates: [] as string[] };
}

function resolveDepartment(all: Data[], rawName: unknown) {
  if (typeof rawName !== "string" || !rawName.trim()) return { id: undefined as string | undefined };
  const query = normalize(rawName);
  const departments = all.filter(record => record.kind === "departments");
  const exact = departments.filter(department => normalize(department.name) === query);
  if (exact.length === 1) return { id: String(exact[0].id) };
  const partial = departments.filter(department => normalize(department.name).includes(query));
  if (partial.length === 1) return { id: String(partial[0].id) };
  return {
    error: exact.length || partial.length ? "Naziv sektora nije jedinstven." : "Sektor nije pronađen.",
    candidates: (exact.length ? exact : partial).slice(0, 8).map(department => String(department.name)),
  };
}

function selectedPeriod(input: ToolInput, today: string, maxDays: number) {
  const month = typeof input.month === "string" ? input.month : undefined;
  const fromDate = typeof input.fromDate === "string" ? input.fromDate : undefined;
  const toDate = typeof input.toDate === "string" ? input.toDate : undefined;
  if (month && (fromDate || toDate)) return { error: "Koristi ili mesec ili raspon datuma, ne oba." };
  if (month) {
    if (!monthValid(month)) return { error: "Mesec nije ispravan; koristi GGGG-MM." };
    const [year, monthNumber] = month.split("-").map(Number);
    return {
      month,
      fromDate: `${month}-01`,
      toDate: new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10),
      label: month,
    };
  }
  if (!fromDate && !toDate) {
    const currentMonth = today.slice(0, 7);
    return selectedPeriod({ month: currentMonth }, today, maxDays);
  }
  if (!fromDate || !toDate || !dateValid(fromDate) || !dateValid(toDate) || fromDate > toDate) {
    return { error: "Raspon mora imati ispravne datume Od i Do u formatu GGGG-MM-DD." };
  }
  const days = (Date.parse(`${toDate}T12:00:00Z`) - Date.parse(`${fromDate}T12:00:00Z`)) / 86_400_000 + 1;
  if (days > maxDays) return { error: `Period može obuhvatiti najviše ${maxDays} dana.` };
  return { fromDate, toDate, label: `${fromDate}–${toDate}` };
}

function projectMetrics(row: Data, keys: string[]): Data {
  const result: Data = {};
  for (const key of keys) result[key] = row[key] ?? null;
  return result;
}

const metricFields: Record<string, string[]> = {
  hours: ["plannedHours", "actualHours", "paidHours", "nightHours", "overtimeHours", "shortfallHours", "workDays"],
  leave: ["offDays", "offDayQuota", "offDayExcess", "vacationDays", "leaveRemaining", "sickDays", "otherDays", "slavaDays"],
  overview: ["plannedHours", "actualHours", "nightHours", "overtimeHours", "shortfallHours", "workDays", "offDays", "vacationDays", "sickDays", "otherDays"],
};

async function repeatableHrData() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const [all, storedSchedule, rules] = await Promise.all([
      records(client), entries(client), settings(client),
    ]);
    await client.query("COMMIT");
    return { all, storedSchedule, rules };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function querySchedule(input: ToolInput, role: AssistantRole): Promise<Data> {
  const today = belgradeDate();
  const requestedDate = typeof input.date === "string" ? input.date : undefined;
  const period = requestedDate
    ? dateValid(requestedDate)
      ? { fromDate: requestedDate, toDate: requestedDate, label: requestedDate }
      : { error: "Datum nije ispravan; koristi GGGG-MM-DD." }
    : !input.fromDate && !input.toDate
      ? { fromDate: today, toDate: today, label: today }
      : selectedPeriod(input, today, 31);
  if (isPeriodError(period)) return period;
  const { all, storedSchedule } = await repeatableHrData();
  const employeeFilter = resolveEmployee(all, input.employeeName);
  if (employeeFilter.error) return { period: period.label, ...employeeFilter };
  const departmentFilter = resolveDepartment(all, input.departmentName);
  if (departmentFilter.error) return { period: period.label, ...departmentFilter };
  const employees = new Map(all.filter(record => record.kind === "employees").map(employee => [String(employee.id), employee]));
  const departments = new Map(all.filter(record => record.kind === "departments").map(department => [String(department.id), String(department.name)]));
  const shifts = new Map(all.filter(record => record.kind === "shiftTypes").map(shift => [String(shift.id), shift]));
  const schedule = withSlavaSchedule(all, storedSchedule, period.fromDate!, period.toDate!, role);
  const rows = schedule
    .filter(entry => entry.date >= period.fromDate! && entry.date <= period.toDate!)
    .filter(entry => !employeeFilter.ids || employeeFilter.ids.has(String(entry.employeeId)))
    .filter(entry => !departmentFilter.id || (entry.departmentId ?? employees.get(String(entry.employeeId))?.departmentId) === departmentFilter.id)
    .map(entry => {
      const employee = employees.get(String(entry.employeeId));
      const shift = shifts.get(String(entry.shiftTypeId));
      const departmentId = String(entry.departmentId ?? employee?.departmentId ?? "");
      const actualIntervals = Array.isArray(entry.actualIntervals)
        ? entry.actualIntervals.map((interval: Data) => ({
          startDate: interval.startDate ?? entry.date,
          start: interval.start ?? null,
          endDate: interval.endDate ?? null,
          end: interval.end ?? null,
        }))
        : [];
      return {
        date: entry.date,
        employee: employee ? displayName(employee) : "Zaposleni bez aktivnog profila",
        demo: employee?.demo === true,
        sector: departments.get(departmentId) ?? "Sektor nije naveden",
        shift: shift ? `${shift.code ?? ""} · ${shift.name ?? ""}`.trim() : "Nepoznata smena",
        category: shift?.category ?? "unknown",
        plannedStart: entry.plannedStart ?? shift?.start ?? null,
        plannedEnd: entry.plannedEnd ?? shift?.end ?? null,
        actualStart: entry.actualStart ?? null,
        actualEnd: entry.actualEnd ?? null,
        actualEndDate: entry.actualEndDate ?? null,
        actualIntervals,
      };
    })
    .sort((a: Data, b: Data) => String(a.date).localeCompare(String(b.date)) ||
      String(a.sector).localeCompare(String(b.sector), "sr-Latn") ||
      String(a.employee).localeCompare(String(b.employee), "sr-Latn"));
  return {
    period: period.label,
    scope: input.departmentName ? `Sektor: ${String(input.departmentName)}` : input.employeeName ? `Zaposleni: ${String(input.employeeName)}` : "Svi zaposleni i sektori",
    entries: rows,
    entryCount: rows.length,
    demoIncluded: rows.some((row: Data) => row.demo),
  };
}

async function queryAnalytics(input: ToolInput, role: AssistantRole): Promise<Data> {
  const period = selectedPeriod(input, belgradeDate(), 366);
  if (isPeriodError(period)) return period;
  const topic = typeof input.topic === "string" ? input.topic : "";
  if (!(topic in metricFields) && topic !== "sectors") return { period: period.label, error: "Izaberi podržanu temu: hours, leave, sectors ili overview." };
  const { all, storedSchedule, rules } = await repeatableHrData();
  const employeeFilter = resolveEmployee(all, input.employeeName);
  if (employeeFilter.error) return { period: period.label, ...employeeFilter };
  const departmentFilter = resolveDepartment(all, input.departmentName);
  if (departmentFilter.error) return { period: period.label, ...departmentFilter };
  const employeeId = employeeFilter.ids ? [...employeeFilter.ids][0] : undefined;
  const departmentId = departmentFilter.id;
  const result = period.month
    ? analytics(period.month, all, storedSchedule, rules, role, departmentId, employeeId)
    : analyticsDateRange(period.fromDate!, period.toDate!, all, storedSchedule, rules, role, departmentId, employeeId);
  const employees = new Map(all.filter(record => record.kind === "employees").map(employee => [String(employee.id), employee]));
  const departmentNames = new Map(all.filter(record => record.kind === "departments").map(department => [String(department.id), String(department.name)]));
  const fields = (metricFields[topic] ?? []).filter(key => role === "owner" || key !== "slavaDays");
  const rows: Data[] = (result.rows ?? []).map((row: Data) => {
    const employee = employees.get(String(row.employeeId));
    return {
      employee: employee ? displayName(employee) : row.name,
      demo: employee?.demo === true,
      sector: departmentNames.get(String(row.departmentId)) ?? "Sektor nije naveden",
      ...projectMetrics(row, fields),
    };
  });
  const totals = topic === "sectors" ? undefined : projectMetrics(result.totals ?? {}, fields);
  const sectors = (result.departmentTotals ?? []).map((sector: Data) => ({
    sector: sector.name,
    ...projectMetrics(sector, fields.filter(key => key !== "leaveRemaining")),
  }));
  const demoIncluded = employeeId
    ? employees.get(employeeId)?.demo === true
    : rows.some((row: Data) => row.demo);
  const scheduleEntryCount = (result.rows ?? []).reduce((count: number, row: Data) =>
    count + (Array.isArray(row.days) ? row.days.length : 0), 0);
  return {
    period: period.label,
    scope: input.departmentName ? `Sektor: ${String(input.departmentName)}` : input.employeeName ? `Zaposleni: ${rows[0]?.employee ?? String(input.employeeName)}` : "Svi zaposleni",
    topic,
    ...(topic === "sectors" ? { sectors } : { totals }),
    ...(employeeId
      ? { employee: rows[0] ?? null }
      : ["hours", "leave"].includes(topic) ? { employees: rows } : {}),
    ...(topic === "overview" && !employeeId ? { sectors } : {}),
    ...(topic === "leave" && employeeId && rows[0]?.leaveRemaining == null
      ? { leaveBalanceStatus: "Preostali godišnji odmor nije podešen za ovu godinu." }
      : {}),
    ...(employeeId && !rows.length ? { noRecords: true } : {}),
    ...(scheduleEntryCount === 0 ? { noScheduleEntries: true } : {}),
    demoIncluded,
  };
}

const payrollTotalFields = ["estimatedPay", "dailySectorWageTotal"];
const payrollComponentFields = [
  "basePay", "hoursAdjustment", "netHoursAdjustment", "nightPremium", "overtimePay",
  "bonus", "fine", "shortage", "executorDeduction", "dailySectorWageTotal",
  "sickPaidAmount", "offDayPayout", "offDayDeduction", "loanDeduction", "netPay", "estimatedPay",
];
const payrollPaymentFields = [
  "bankPayment", "accountDate", "advancePayment", "advanceDate", "cashPayment",
  "actualCashPaid", "actualCashPaidDate", "cashCarryIn", "cashCarryOut",
  "transportAllowance", "transportEligibleDays",
];

function payrollDetailScope(question: string): "total" | "components" | "payments" {
  const value = normalize(question);
  if (/isplat|preko racuna|na ruke|akontacij|gotovin|stvarno dat|prenos|uplati|datum.*uplat/.test(value)) return "payments";
  if (/od cega|stavk|osnovic|prekovremen|nocn|manjak|nagrad|kazn|pozajm|izvrsitelj|dnevnic|odbit|dodatak|razloz|korekcij/.test(value)) return "components";
  return "total";
}

async function queryPayroll(input: ToolInput, question: string): Promise<Data> {
  const period = selectedPeriod(input, belgradeDate(), 366);
  if (isPeriodError(period)) return period;
  const { all, storedSchedule, rules } = await repeatableHrData();
  const employeeFilter = resolveEmployee(all, input.employeeName);
  if (employeeFilter.error) return { period: period.label, ...employeeFilter };
  const departmentFilter = resolveDepartment(all, input.departmentName);
  if (departmentFilter.error) return { period: period.label, ...departmentFilter };
  const employeeId = employeeFilter.ids ? [...employeeFilter.ids][0] : undefined;
  const result = period.month
    ? analytics(period.month, all, storedSchedule, rules, "owner", departmentFilter.id, employeeId)
    : analyticsDateRange(period.fromDate!, period.toDate!, all, storedSchedule, rules, "owner", departmentFilter.id, employeeId);
  const employees = new Map(all.filter(record => record.kind === "employees").map(employee => [String(employee.id), employee]));
  const details = payrollDetailScope(question);
  const fields = details === "components" ? payrollComponentFields : details === "payments" ? payrollPaymentFields : payrollTotalFields;
  const rows = (result.rows ?? []).map((row: Data) => {
    const employee = employees.get(String(row.employeeId));
    const pay = row.payBreakdown ?? {};
    return {
      employee: employee ? displayName(employee) : row.name,
      demo: employee?.demo === true,
      ...projectMetrics(row, details === "total" ? ["estimatedPay"] : ["estimatedPay"]),
      pay: projectMetrics(pay, fields.filter(key => key !== "estimatedPay")),
    };
  });
  const demoIncluded = employeeId
    ? employees.get(employeeId)?.demo === true
    : rows.some((row: Data) => row.demo);
  const departmentTotals = (result.departmentTotals ?? []).map((sector: Data) => ({
    sector: sector.name,
    estimatedPay: sector.estimatedPay ?? 0,
  }));
  return {
    period: period.label,
    scope: input.departmentName ? `Sektor: ${String(input.departmentName)}` : input.employeeName ? `Zaposleni: ${rows[0]?.employee ?? String(input.employeeName)}` : "Svi zaposleni",
    classification: "Interna procena aplikacije, nije zvanični obračun.",
    details,
    ...(employeeId ? { employee: rows[0] ?? null } : { totalEstimatedPay: result.totals?.estimatedPay ?? 0, departmentTotals }),
    demoIncluded,
    currency: rules.currency ?? "RSD",
  };
}

function toolDefinitions(role: AssistantRole): AssistantToolDefinition[] {
  return assistantTools(role);
}

async function executeTool(name: string, input: ToolInput, role: AssistantRole, question: string): Promise<Data> {
  if (name === "get_schedule") return querySchedule(input, role);
  if (name === "get_analytics") return queryAnalytics(input, role);
  if (name === "get_payroll_estimate" && role === "owner" && isManagerMoneyQuestion(question)) {
    return queryPayroll(input, question);
  }
  if (name === "get_payroll_estimate") {
    return { error: "Za ovo pitanje nije potreban podatak o zaradi; koristi alat za sate, odsustva ili raspored." };
  }
  if (name === "get_app_help") return { help: appHelpAnswer(String(input.topic ?? "")) };
  return { error: "Ovaj serverski alat nije dostupan za vašu ulogu." };
}

function recordRequest(userId: string): boolean {
  const now = Date.now();
  const recent = (requestsByUser.get(userId) ?? []).filter(timestamp => now - timestamp < 60_000);
  if (recent.length >= MAX_REQUESTS_PER_MINUTE) {
    requestsByUser.set(userId, recent);
    return false;
  }
  recent.push(now);
  requestsByUser.set(userId, recent);
  if (requestsByUser.size > 1000) {
    for (const [id, timestamps] of requestsByUser) {
      if (!timestamps.some(timestamp => now - timestamp < 60_000)) requestsByUser.delete(id);
    }
  }
  return true;
}

async function claudeMessage(
  apiKey: string,
  system: string,
  messages: Data[],
  tools: AssistantToolDefinition[],
  toolChoice: Data,
): Promise<Data> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: 2048,
      system,
      messages,
      tools,
      tool_choice: toolChoice,
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new HrError(502, "Claude nije prihvatio podešeni API ključ. Vlasnik treba da proveri ANTHROPIC_API_KEY u Secrets.");
    if (response.status === 429) throw new HrError(503, "Claude je trenutno zauzet. Sačekajte malo pa pokušajte ponovo.");
    throw new HrError(502, "Claude trenutno nije dostupan. Pokušajte ponovo.");
  }
  return await response.json() as Data;
}

function answerText(response: Data): string {
  return Array.isArray(response.content)
    ? response.content.filter((block: Data) => block.type === "text").map((block: Data) => String(block.text ?? "")).join("\n").trim()
    : "";
}

function collectPeriod(value: unknown, periods: Set<string>) {
  if (!value || typeof value !== "object") return;
  const period = (value as Data).period;
  if (typeof period === "string" && period) periods.add(period);
}

router.post("/assistant", async (req, res): Promise<void> => {
  if (req.hr.role !== "owner" && req.hr.role !== "manager") {
    throw new HrError(403, "AI asistent je dostupan samo vlasniku i menadžeru.");
  }
  const role = req.hr.role as AssistantRole;
  const input = AskHrAssistantBody.parse(req.body);
  const question = input.question.trim();
  if (!question) throw new HrError(400, "Unesite pitanje.");
  if (!recordRequest(req.hr.userId)) throw new HrError(429, "Poslali ste više pitanja za kratko vreme. Sačekajte minut.");

  if (isLegalOrTaxQuestion(question)) {
    res.setHeader("Cache-Control", "no-store, private");
    res.json(AskHrAssistantResponse.parse({ answer: legalOrTaxRefusal(), period: null }));
    return;
  }
  if (role === "manager" && isManagerMoneyQuestion(question)) {
    const response = AskHrAssistantResponse.parse({ answer: managerMoneyRefusal(), period: null });
    res.setHeader("Cache-Control", "no-store, private");
    res.json(response);
    return;
  }
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new HrError(503, "Asistent nije konfigurisan. Vlasnik treba da doda ANTHROPIC_API_KEY u Secrets.");

  const tools = toolDefinitions(role);
  const periods = new Set<string>();
  const previousQuestion = typeof input.previousQuestion === "string" ? input.previousQuestion.trim() : "";
  const userContent = previousQuestion
    ? `Prethodno korisničko pitanje (samo za razumevanje nastavka, proveri podatke ponovo): ${previousQuestion.slice(0, 1000)}\n\nNovo pitanje: ${question}`
    : question;
  const messages: Data[] = [{ role: "user", content: userContent }];
  const systemPrompt = assistantSystemPrompt(role, belgradeDate());
  let response: Data | undefined;
  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    response = await claudeMessage(
      apiKey,
      systemPrompt,
      messages,
      tools,
      round === 0 ? { type: "any" } : { type: "auto" },
    );
    const toolUses = Array.isArray(response.content)
      ? response.content.filter((block: Data) => block.type === "tool_use")
      : [];
    if (!toolUses.length) break;
    messages.push({ role: "assistant", content: response.content });
    const results = [];
    for (const call of toolUses) {
      let result: Data;
      try {
        result = await executeTool(String(call.name), call.input as ToolInput, role, question);
      } catch {
        result = { error: "Serverski pregled podataka nije uspeo; podaci nisu promenjeni. Pokušajte ponovo." };
      }
      collectPeriod(result, periods);
      results.push({
        type: "tool_result",
        tool_use_id: call.id,
        content: JSON.stringify(result),
      });
    }
    messages.push({ role: "user", content: results });
  }
  if (response?.stop_reason === "tool_use") {
    response = await claudeMessage(apiKey, systemPrompt, messages, [], { type: "none" });
  }

  let answer = answerText(response ?? {});
  if (!answer) throw new HrError(502, "Asistent nije vratio odgovor. Pokušajte ponovo.");
  const usedPeriod = [...periods].join("; ") || null;
  if (periods.size > 0 && !/\b(20\d{2}|period|mesec|meseca|datuma)\b/i.test(answer)) {
    answer = `${answer}\n\nPeriod: ${usedPeriod}.`;
  }
  if (/\b(plate|plata|zarada|satnica|isplat|procena|obračun|obracun)\b/i.test(question) &&
    role === "owner" && !/interna procena|nije zvanični obračun/i.test(answer)) {
    answer += "\n\nOvo je interna procena aplikacije, nije zvanični obračun.";
  }
  res.setHeader("Cache-Control", "no-store, private");
  res.json(AskHrAssistantResponse.parse({ answer, period: usedPeriod }));
});

export default router;
