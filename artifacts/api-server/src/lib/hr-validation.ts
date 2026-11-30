import { z } from "zod";
import { HrError, dateValid, monthValid, type Data } from "./hr-store";
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Vreme mora biti HH:mm");
const day = z.string().refine(dateValid, "Neispravan datum");
const month = z.string().refine(monthValid, "Neispravan mesec");
const name = z.string().trim().min(1).max(160);
const money = z.coerce.number().finite().min(0).max(1e10);
export function supportsDepartmentDailyRate(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const normalized = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase("sr-Latn");
  return normalized === "lozaci" || normalized === "ciscenje lokala";
}
const base = { id: z.string().optional(), version: z.number().int().positive().optional() };
export const recordSchemas: Record<string, z.ZodTypeAny> = {
  employees: z.object({ ...base, firstName: name, lastName: name, nickname: name,
    phone: z.string().max(80).default(""), email: z.string().max(250).refine(s => !s || z.string().email().safeParse(s).success, "Neispravan email").default(""),
    address: z.string().trim().max(500).default(""),
    slavaName: z.string().trim().max(160).default(""),
    slavaMonthDay: z.string().max(5).default("").refine(value => {
      if (!value) return true;
      if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(value)) return false;
      const date = new Date(`2000-${value}T12:00:00Z`);
      return !Number.isNaN(date.getTime()) && date.toISOString().slice(5, 10) === value;
    }, "Unesite ispravan datum slave.").default(""),
    bankAccount: z.string().trim().max(64).default(""),
    profilePhotoObjectPath: z.union([
      z.string().regex(/^\/objects\/uploads\/[a-f0-9-]{36}$/i),
      z.literal(""),
    ]).default(""),
    profilePhotoMimeType: z.union([z.enum(["image/jpeg", "image/png"]), z.literal("")]).default(""),
    profilePhotoSizeBytes: z.coerce.number().int().min(0).max(5 * 1024 * 1024).default(0),
    departmentId: name, positionId: z.string().trim().max(160).default(""), status: z.enum(["active", "inactive", "former"]).default("active"),
    hiredAt: day, leftAt: z.union([day, z.literal("")]).default(""),
    contractDurationMonths: z.coerce.number().int().min(0).max(1200).default(0),
    contractRenewalAnchorDate: z.union([day, z.literal("")]).default(""),
    sanitaryExamDate: z.union([day, z.literal("")]).default(""),
      monthlyHours: z.coerce.number().min(0).max(744).default(240), salary: money.optional(), hourlyRate: money.optional(),
    weeklyHours: z.coerce.number().min(0).max(168).default(0),
    payMode: z.enum(["fixed_monthly", "hourly"]).optional(),
    contractType: z.enum(["indefinite", "fixed_term", "temporary", "student", "other"]).optional(),
    annualLeaveDays: z.coerce.number().min(0).max(366).nullable().default(null),
    leaveYear: z.coerce.number().int().min(2000).max(2200).default(new Date().getFullYear()),
    mealEligible: z.boolean().default(true),
    note: z.string().max(20000).default(""),
  }).superRefine((employee, ctx) => {
    if (Boolean(employee.slavaName) !== Boolean(employee.slavaMonthDay)) {
      ctx.addIssue({ code: "custom", message: "Unesite i naziv slave i njen datum.", path: ["slavaMonthDay"] });
    }
    if (employee.status === "former" && !employee.leftAt) {
      ctx.addIssue({ code: "custom", message: "Za bivšeg zaposlenog unesite datum poslednjeg radnog dana.", path: ["leftAt"] });
    }
    if (employee.contractType === "fixed_term" && employee.contractDurationMonths < 1) {
      ctx.addIssue({ code: "custom", message: "Za ugovor na određeno unesite trajanje od najmanje jednog meseca.", path: ["contractDurationMonths"] });
    }
    if (employee.contractRenewalAnchorDate && employee.contractRenewalAnchorDate < employee.hiredAt) {
      ctx.addIssue({ code: "custom", message: "Datum poslednjeg produženja ili izmene ne može biti pre datuma zaposlenja.", path: ["contractRenewalAnchorDate"] });
    }
    const hasPhotoPath = Boolean(employee.profilePhotoObjectPath);
    if (hasPhotoPath !== Boolean(employee.profilePhotoMimeType) ||
      hasPhotoPath !== (employee.profilePhotoSizeBytes > 0)) {
      ctx.addIssue({ code: "custom", message: "Podaci fotografije nisu potpuni.", path: ["profilePhotoObjectPath"] });
    }
  }),
  departments: z.object({ ...base, name, color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#3b82f6"), dailyRate: money.default(0) }),
  positions: z.object({ ...base, name, departmentId: name, hourlyRate: money.default(0) }),
  shiftTypes: z.object({ ...base, name, code: z.string().trim().min(1).max(12), color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    category: z.enum(["work", "off", "vacation", "sick", "other", "slava"]), start: time, end: time }),
  leaves: z.object({ ...base, employeeId: name, type: z.enum(["vacation", "sick", "other"]), startDate: day, endDate: day,
    status: z.enum(["pending", "approved", "rejected"]), note: z.string().max(20000).default("") }),
  adjustments: z.object({ ...base, employeeId: name, month, label: name,
    amount: z.coerce.number().finite().min(-1e10).max(1e10),
    adjustmentType: z.enum(["bonus", "fine", "shortage", "executor", "recka", "other"]).default("other"),
    distributionId: z.string().uuid().optional(),
    distributionHours: z.coerce.number().finite().min(0).optional(),
    distributionSignature: z.string().length(64).optional(),
  }).transform(r => ({
    ...r,
    amount: r.adjustmentType === "bonus" ? Math.abs(r.amount)
      : r.adjustmentType === "fine" || r.adjustmentType === "shortage" || r.adjustmentType === "executor" || r.adjustmentType === "recka" ? -Math.abs(r.amount) : r.amount,
  })),
  offDayResolutions: z.object({ ...base, employeeId: name, month,
    policy: z.enum(["pending", "carry_unused", "pay_unused", "deduct_excess", "reduce_next_month"]),
  }),
  slavaOverrides: z.object({ ...base, employeeId: name, date: day }),
  payrollPayments: z.object({ ...base, employeeId: name, month, accountAmount: money, advanceAmount: money.default(0),
    accountDate: z.preprocess(value => value === "" ? null : value, z.union([z.null(), day]).optional()),
    advanceDate: z.preprocess(value => value === "" ? null : value, z.union([z.null(), day]).optional()),
    taxiAdvanceAmount: money.default(0),
    taxiAdvanceDate: z.preprocess(value => value === "" ? null : value, z.union([z.null(), day]).optional()),
    actualCashPaid: z.preprocess(value => value === "" ? null : value, z.union([z.null(), money]).optional()),
    actualCashPaidDate: z.preprocess(value => value === "" ? null : value, z.union([z.null(), day]).optional()),
    note: z.string().max(20000).default("") }),
  employeeLoans: z.object({ ...base, employeeId: name, principal: money.min(0.01, "Iznos pozajmice mora biti najmanje 0,01 RSD."),
    startMonth: month, months: z.coerce.number().int().min(1).max(120), note: z.string().max(20000).default("") }),
  members: z.object({ ...base, email: z.string().trim().toLowerCase().email(), role: z.enum(["owner", "manager", "viewer", "kiosk"]) }),
  contracts: z.object({ ...base, employeeId: name,
    type: z.enum(["indefinite", "fixed_term", "temporary", "student", "other"]),
    customTypeName: z.string().max(240).default(""),
    status: z.enum(["draft", "active", "ended", "archived"]).default("draft"),
    startDate: day, endDate: z.union([day, z.literal("")]).default(""),
    contractDurationMonths: z.coerce.number().int().min(0).max(1200).default(0),
    contractNumber: z.string().max(120).default(""), documentId: z.string().max(160).default(""),
    note: z.string().max(20000).default(""), payMode: z.enum(["fixed_monthly", "hourly"]),
    agreedAmount: money.default(0), weeklyHours: z.coerce.number().min(0).max(168).default(0),
    cooperativeName: z.string().max(240).default(""), cooperativeContact: z.string().max(240).default(""),
    cooperativeNumber: z.string().max(120).default(""), nightPremiumIncludedInBase: z.boolean().default(false),
  }).refine(r => !r.endDate || r.endDate >= r.startDate, { message: "Datum završetka ne može biti pre početka.", path: ["endDate"] }),
  salaryChanges: z.object({ ...base, employeeId: name, effectiveMonth: month,
    payMode: z.enum(["fixed_monthly", "hourly"]), amount: money, note: z.string().max(20000).default("") }),
  transportChanges: z.object({ ...base, employeeId: name, effectiveMonth: month,
    amount: money, note: z.string().max(20000).default("") }),
  documents: z.object({ ...base, employeeId: name, name: z.string().trim().min(1).max(240),
    category: z.enum(["contract", "amendment", "identity", "registration", "sanitary", "certificate", "vacation_decision", "medical", "training", "other"]),
    mimeType: z.string().min(1).max(120), sizeBytes: z.coerce.number().int().min(1).max(26214400),
    uploadedAt: z.string().datetime(), expiresAt: z.union([day, z.literal("")]).default(""),
    notes: z.string().max(20000).default(""), archived: z.boolean().default(false),
    objectPath: z.string().regex(/^\/objects\/uploads\/[a-f0-9-]{36}$/i),
  }),
  alertAcknowledgements: z.object({ ...base, employeeId: name, entityId: name,
    entityType: z.enum(["contract", "document"]), acknowledgedUntil: day }),
  sheetSyncConfigs: z.object({ ...base,
    spreadsheetUrl: z.string().url().max(2048).refine(value => value.startsWith("https://docs.google.com/spreadsheets/d/"), "Unesite Google Sheets link."),
    spreadsheetId: z.string().min(10).max(160).regex(/^[A-Za-z0-9_-]+$/),
    spreadsheetTitle: z.string().max(240).default(""), tabTitle: z.string().max(240),
    nicknameMappings: z.record(z.string().max(160), z.string().max(160)).default({}),
    lastSyncAt: z.union([z.string().datetime(), z.literal("")]).default(""),
    lastSyncStatus: z.enum(["idle", "connected", "synced", "error"]).default("idle"),
    lastSyncSummary: z.string().max(5000).default(""),
    scheduleImportBatches: z.array(z.object({
      id: z.string().uuid(), importedAt: z.string().datetime(),
      spreadsheetTitle: z.string().max(240), tabTitle: z.string().max(240),
      importedCount: z.number().int().min(1), firstDate: day, lastDate: day,
    })).default([]),
  }),
};
export function validateRecord(kind: string, input: Data) {
  const schema = recordSchemas[kind];
  if (!schema) throw new HrError(400, "Nepoznata vrsta podatka.");
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HrError(400, parsed.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; "));
  return parsed.data as Data;
}
export const ruleSchema = z.object({
  restaurantName: name, setupComplete: z.boolean(), nightStart: time, nightEnd: time,
  legalNightStart: time, legalNightEnd: time,
  legalNightPremiumFloorPercent: z.number().min(0).max(1000),
  applyLegalPremiumFloor: z.boolean(),
  contractAlertDays: z.array(z.number().int().min(0).max(365)).min(1).max(20),
  overtimeMode: z.literal("daily"), dailyOvertimeHours: z.number().min(0).max(24),
  nightPremiumPercent: z.number().min(0).max(1000), overtimePremiumPercent: z.number().min(0).max(1000),
  monthlyOffDayQuota: z.number().int().min(0).max(31),
  extraOffDayPolicy: z.enum(["review", "unpaid", "reduce_next_month"]),
  mealRate: money,
  workDays: z.array(z.number().int().min(0).max(6)).min(1).max(7), currency: z.string().regex(/^[A-Z]{3}$/),
}).refine(s => s.nightStart !== s.nightEnd, "Početak i kraj internog noćnog perioda ne smeju biti isti.")
  .refine(s => s.legalNightStart !== s.legalNightEnd, "Početak i kraj referentnog noćnog perioda ne smeju biti isti.");
