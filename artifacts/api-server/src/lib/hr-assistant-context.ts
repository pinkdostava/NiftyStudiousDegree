import type { Data } from "./hr-store";
import { anonymizeEmployeeNames } from "./hr-assistant-privacy";

export type AssistantEmployee = {
  id: string;
  alias: string;
  name: string;
  nickname: string;
};

const ALWAYS_AVAILABLE = new Set(["departments", "positions", "shiftTypes"]);
const SENSITIVE_KEYS = new Set([
  "id", "version", "objectPath", "profilePhotoObjectPath", "profilePhotoMimeType",
  "profilePhotoSizeBytes", "spreadsheetUrl", "spreadsheetId", "lastSyncSummary",
  "documentId", "supersedesRunId", "entityId", "actor", "userId",
]);
const NAME_KEYS = new Set(["firstName", "lastName", "nickname"]);
const SHEETS_KIND = "sheetSyncConfigs";
const MONTH_SCOPED_KINDS = new Set(["adjustments", "payrollPayments", "offDayResolutions", "payrollRuns"]);

function normalized(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("sr-Latn");
}

function contains(text: string, pattern: RegExp) {
  return pattern.test(normalized(text));
}

export function resolveAssistantMonth(messages: { role: string; content: string }[], fallbackMonth: string) {
  const text = normalized(messages.filter(message => message.role === "user").map(message => message.content).join("\n"));
  const yearMonth = text.match(/\b(20\d{2})-(0[1-9]|1[0-2])\b/);
  if (yearMonth) return `${yearMonth[1]}-${yearMonth[2]}`;
  const numericMonth = text.match(/\b(0?[1-9]|1[0-2])[./](20\d{2})\b/);
  if (numericMonth) return `${numericMonth[2]}-${numericMonth[1].padStart(2, "0")}`;
  const monthNames = ["januar", "februar", "mart", "april", "maj", "jun", "jul", "avgust", "septembar", "oktobar", "novembar", "decembar"];
  for (const monthMessage of messages.filter(message => message.role === "user").reverse()) {
    const normalizedMessage = normalized(monthMessage.content);
    for (let index = 0; index < monthNames.length; index++) {
      const match = normalizedMessage.match(new RegExp(`\\b${monthNames[index]}\\b(?:\\s+(20\\d{2}))?`));
      if (match) return `${match[1] ?? fallbackMonth.slice(0, 4)}-${String(index + 1).padStart(2, "0")}`;
    }
  }
  return fallbackMonth;
}

export function assistantQueryNeedsHistory(messages: { role: string; content: string }[]) {
  const text = messages.filter(message => message.role === "user").map(message => message.content).join("\n");
  return contains(text, /(istorij|prethodn|ranije|promen|izmen|svih mesec|od pocetka|celokupna istorija|sve informacije|svi podaci|sve podatke)/);
}

function cleanValue(
  value: unknown,
  key: string,
  aliasesById: Map<string, AssistantEmployee>,
  departmentsById: Map<string, string>,
  positionsById: Map<string, string>,
  shiftsById: Map<string, string>,
): unknown {
  if (SENSITIVE_KEYS.has(key) || NAME_KEYS.has(key) ||
    /^(api.?key|token|secret|password|session|authorization)$/i.test(key)) return undefined;
  if (Array.isArray(value)) {
    return value.map(item => cleanValue(item, "", aliasesById, departmentsById, positionsById, shiftsById))
      .filter(item => item !== undefined);
  }
  if (!value || typeof value !== "object") {
    if (typeof value !== "string") return value;
    if (key === "employeeId") return aliasesById.get(value)?.alias ?? "NEPOZNAT_ZAPOSLENI";
    if (key === "departmentId") return departmentsById.get(value) ?? value;
    if (key === "positionId") return positionsById.get(value) ?? value;
    if (key === "shiftTypeId") return shiftsById.get(value) ?? value;
    return value;
  }
  const output: Data = {};
  for (const [childKey, childValue] of Object.entries(value as Data)) {
    const clean = cleanValue(childValue, childKey, aliasesById, departmentsById, positionsById, shiftsById);
    if (clean !== undefined) output[childKey] = clean;
  }
  return output;
}

function employeeFields(employee: Data, query: string, includeAll: boolean) {
  if (includeAll) return { ...employee };
  const fields = new Set<string>(["firstName", "lastName", "nickname", "departmentId", "status"]);
  if (contains(query, /(plata|plate|zarad|satnic|fond|isplat|obracun|obračun|racun|račun|bank|pozajm|prevoz|taksi|dnevn|obrok)/)) {
    ["salary", "hourlyRate", "payMode", "monthlyHours", "mealEligible"].forEach(field => fields.add(field));
  }
  if (contains(query, /(ugovor|zaposlen|zaposlio|zaposlila|istek|sanitarn|pregled)/)) {
    ["hiredAt", "leftAt", "contractType", "contractDurationMonths", "contractRenewalAnchorDate",
      "sanitaryExamDate", "weeklyHours"].forEach(field => fields.add(field));
  }
  if (contains(query, /(odmor|bolov|odsustv|slobodn|slava)/)) {
    ["annualLeaveDays", "leaveYear", "slavaName", "slavaMonthDay"].forEach(field => fields.add(field));
  }
  if (contains(query, /(telefon|email|e-mail|adresa|racun|račun|bank|napomen|kontakt)/)) {
    ["phone", "email", "address", "bankAccount", "note", "slavaName", "slavaMonthDay"].forEach(field => fields.add(field));
  }
  return Object.fromEntries([...fields].filter(field => field in employee).map(field => [field, employee[field]]));
}

export function buildHrAssistantContext(input: {
  month: string;
  messages: { role: string; content: string }[];
  all: Data[];
  schedule: Data[];
  rules: Data;
  report: Data;
  employees: AssistantEmployee[];
  auditRecords?: Data[];
}) {
  const userQuery = input.messages.filter(message => message.role === "user").map(message => message.content).join("\n");
  const broad = contains(userQuery, /(sve informacije|svi podaci|sve podatke|cela evidencija|celu bazu|ceo program|sve iz programa|sve sto postoji|sve što postoji)/);
  const payrollQuery = contains(userQuery, /(plata|plate|zarad|obracun|obračun|isplat|akont|pozajm|manjak|nagrada|kazn|izvrsitelj|izvršitelj|prevoz|taksi|obrok|dnevnic|satnic)/);
  const scheduleQuery = contains(userQuery, /(raspored|smena|smene|smeni|radnih dana|odrad|nocni|noćni|prekovrem|slobodan|odmor|bolov|odsustv)/);
  const contractQuery = contains(userQuery, /(ugovor|istek|obnov|sanitarn|pregled|dokument|slava)/);
  const employeeQuery = contains(userQuery, /(zaposlen|radnik|profil|ime|nadimak|telefon|email|e-mail|adresa|racun|račun|bank|napomen|kontakt|spisak|lista)/);
  const accessQuery = contains(userQuery, /(pristup|korisnik|nalog|menadzer|menadzer|vlasnik|uloge|ovlascen|ovlašćen)/);
  const settingsQuery = contains(userQuery, /(podesav|pravilo|sektor|pozic|tip smen|radni dan|fond sati|satnica)/);
  const historyQuery = contains(userQuery, /(istorij|prethodn|ranije|promen|izmen|svih mesec|od pocetka|celokupna istorija)/);
  const annualQuery = contains(userQuery, /(celu godinu|cele godine|godisnj|godišnj|za godinu|godina 20\d{2})/) ||
    /\b20\d{2}\b/.test(userQuery);
  const explicitMonth = /\b20\d{2}-\d{2}\b|\b(?:0?[1-9]|1[0-2])[./]20\d{2}\b/.test(userQuery) ||
    /(januar|februar|mart|april|maj|jun|jul|avgust|septembar|oktobar|novembar|decembar)/.test(normalized(userQuery));
  const selectedMonth = resolveAssistantMonth(input.messages, input.month);
  const selectedYear = selectedMonth.slice(0, 4);
  const scheduleYear = /\b20\d{2}\b/.exec(userQuery)?.[0] ?? selectedYear;
  const annualSchedule = annualQuery && (!explicitMonth || /(celu godinu|cele godine|godisnj|godišnj|za godinu)/.test(normalized(userQuery)));
  const fullEmployeeList = broad || contains(userQuery, /(svi zaposleni|svih zaposlenih|sve zaposlene|spisak zaposlen|lista zaposlen|koliko zaposlenih)/);

  const safeQuery = anonymizeEmployeeNames(userQuery, input.employees.flatMap(employee => [
    { name: employee.name, alias: employee.alias },
    ...(employee.nickname ? [{ name: employee.nickname, alias: employee.alias }] : []),
  ]));
  const matchedEmployees = input.employees.filter(employee =>
    new RegExp(`\\b${employee.alias}\\b`, "i").test(safeQuery));
  const hasNamedEmployee = matchedEmployees.length > 0;
  const queryNeedsPeople = broad || historyQuery || fullEmployeeList || hasNamedEmployee ||
    payrollQuery || scheduleQuery || contractQuery || employeeQuery;
  const selectedEmployees = hasNamedEmployee
    ? matchedEmployees
    : queryNeedsPeople ? input.employees : [];
  const selectedIds = new Set(selectedEmployees.map(employee => employee.id));
  const allEmployeeDetails = broad || hasNamedEmployee;

  const departmentRows = input.all.filter(record => record.kind === "departments");
  const positionRows = input.all.filter(record => record.kind === "positions");
  const shiftRows = input.all.filter(record => record.kind === "shiftTypes");
  const departmentsById = new Map(departmentRows.map(record => [record.id, String(record.name ?? "")]));
  const positionsById = new Map(positionRows.map(record => [record.id, String(record.name ?? "")]));
  const shiftsById = new Map(shiftRows.map(record => [record.id, String(record.name ?? "")]));
  const aliasesById = new Map(input.employees.map(employee => [employee.id, employee]));
  const availableKinds = new Set(ALWAYS_AVAILABLE);

  if (broad || historyQuery || hasNamedEmployee) {
    for (const record of input.all) if (record.kind !== SHEETS_KIND) availableKinds.add(record.kind);
  } else {
    if (payrollQuery) ["adjustments", "payrollPayments", "employeeLoans", "offDayResolutions", "salaryChanges",
      "transportChanges", "payrollRuns"].forEach(kind => availableKinds.add(kind));
    if (scheduleQuery) ["leaves", "offDayResolutions"].forEach(kind => availableKinds.add(kind));
    if (contractQuery) ["contracts", "documents", "alertAcknowledgements"].forEach(kind => availableKinds.add(kind));
    if (accessQuery) availableKinds.add("members");
    if (settingsQuery) ["departments", "positions", "shiftTypes"].forEach(kind => availableKinds.add(kind));
  }

  const selectedRecords = input.all.filter(record => {
    if (record.kind === "employees" || record.kind === SHEETS_KIND || !availableKinds.has(record.kind)) return false;
    if (record.employeeId && selectedIds.size && !selectedIds.has(record.employeeId)) return false;
    if (record.employeeId && !selectedIds.size) return false;
    if (MONTH_SCOPED_KINDS.has(record.kind) && !historyQuery && record.month !== selectedMonth) return false;
    if (record.kind === "leaves" && !historyQuery &&
      (record.endDate < `${selectedMonth}-01` || record.startDate > `${selectedMonth}-31`)) return false;
    return true;
  });
  const auditRecords = (input.auditRecords ?? []).filter(record => {
    if (!broad && !historyQuery) return false;
    if (!hasNamedEmployee || broad) return true;
    return typeof record.employeeId === "string" && selectedIds.has(record.employeeId);
  }).slice(0, 100);

  const employees = selectedEmployees.map(employeeRef => {
    const source = input.all.find(record => record.kind === "employees" && record.id === employeeRef.id);
    if (!source) return { employee: employeeRef.alias, profile: {} };
    const profile = employeeFields(source, userQuery, allEmployeeDetails);
    return {
      employee: employeeRef.alias,
      employeeName: employeeRef.name,
      employeeNickname: employeeRef.nickname,
      profile: cleanValue(profile, "", aliasesById, departmentsById, positionsById, shiftsById),
      hasProfilePhoto: Boolean(source.profilePhotoObjectPath),
    };
  });

  let scheduleRecords: Data[] = [];
  let scheduleWindow = `${selectedMonth}`;
  if (scheduleQuery || broad || hasNamedEmployee) {
    scheduleWindow = historyQuery ? "celokupna istorija"
      : annualSchedule ? `godina ${scheduleYear}` : selectedMonth;
    scheduleRecords = input.schedule.filter(entry => {
      if (selectedIds.size && !selectedIds.has(entry.employeeId)) return false;
      if (!selectedIds.size && !queryNeedsPeople) return false;
      if (!historyQuery && !annualSchedule && !String(entry.date).startsWith(selectedMonth)) return false;
      if (annualSchedule && !String(entry.date).startsWith(scheduleYear)) return false;
      return true;
    }).map(entry => cleanValue(entry, "", aliasesById, departmentsById, positionsById, shiftsById) as Data);
  }

  const monthlyAnalytics = payrollQuery || scheduleQuery || broad ? {
    month: selectedMonth,
    totals: input.report.totals,
    previousMonthTotals: input.report.previousTotals,
    yearly: input.report.yearly,
    departments: (input.report.departmentTotals ?? []).map((department: Data) => ({
      sector: department.name,
      metrics: Object.fromEntries(Object.entries(department).filter(([key, value]) =>
        !["departmentId", "name"].includes(key) && typeof value === "number")),
    })),
    employees: (input.report.rows ?? [])
      .filter((row: Data) => !hasNamedEmployee || selectedIds.has(row.employeeId))
      .map((row: Data) => ({
      employee: aliasesById.get(row.employeeId)?.alias ?? "NEPOZNAT_ZAPOSLENI",
      sector: departmentsById.get(row.departmentId) ?? "Bez sektora",
      metrics: Object.fromEntries(Object.entries(row).filter(([key, value]) =>
        !["employeeId", "name", "departmentId", "days", "details", "payBreakdown", "debug"].includes(key) && typeof value === "number")),
      payroll: cleanValue(row.payBreakdown ?? {}, "", aliasesById, departmentsById, positionsById, shiftsById),
    })),
    calculationRules: input.report.rules,
  } : undefined;

  return {
    selectedMonth: input.month,
    currency: input.rules.currency,
    settings: broad || settingsQuery ? cleanValue(input.rules, "", aliasesById, departmentsById, positionsById, shiftsById) : undefined,
    sectors: departmentRows.map(record => cleanValue(record, "", aliasesById, departmentsById, positionsById, shiftsById)),
    positions: positionRows.map(record => cleanValue(record, "", aliasesById, departmentsById, positionsById, shiftsById)),
    shiftTypes: shiftRows.map(record => cleanValue(record, "", aliasesById, departmentsById, positionsById, shiftsById)),
    employees,
    records: selectedRecords.map(record => {
      let source = record;
      if (record.kind === "payrollRuns" && hasNamedEmployee && Array.isArray(record.rows)) {
        source = { ...record, rows: record.rows.filter((row: Data) => selectedIds.has(row.employeeId)) };
        delete source.totals;
      }
      return cleanValue(source, "", aliasesById, departmentsById, positionsById, shiftsById);
    }),
    recentChanges: auditRecords.map(record => cleanValue(record, "", aliasesById, departmentsById, positionsById, shiftsById)),
    scheduleWindow,
    schedule: scheduleRecords,
    monthlyAnalytics,
    limitations: {
      googleSheets: "Google Sheets nije izvor rasporeda u ovoj aplikaciji i nije uključen u AI kontekst.",
      uploadedFiles: "Dostupni su podaci o dokumentima iz evidencije; sadržaj privatnih fajlova i fotografije ne šalju se niti se pretražuju.",
      edits: "Asistent daje samo informacije i ne menja podatke u aplikaciji.",
    },
  };
}
