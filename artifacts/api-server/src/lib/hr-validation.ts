import { z } from "zod";
import { HrError, dateValid, monthValid, type Data } from "./hr-store";
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Vreme mora biti HH:mm");
const day = z.string().refine(dateValid, "Neispravan datum");
const month = z.string().refine(monthValid, "Neispravan mesec");
const name = z.string().trim().min(1).max(160);
const money = z.coerce.number().finite().min(0).max(1e10);
const base = { id: z.string().optional(), version: z.number().int().positive().optional() };
export const recordSchemas: Record<string, z.ZodTypeAny> = {
  employees: z.object({ ...base, firstName: name, lastName: name, nickname: name,
    phone: z.string().max(80).default(""), email: z.string().max(250).refine(s => !s || z.string().email().safeParse(s).success, "Neispravan email").default(""),
    departmentId: name, positionId: z.string().trim().max(160).default(""), status: z.enum(["active", "inactive"]).default("active"),
    hiredAt: day, leftAt: z.union([day, z.literal("")]).default(""),
    monthlyHours: z.coerce.number().min(0).max(744), salary: money.optional(), hourlyRate: money.optional(),
    annualLeaveDays: z.coerce.number().min(0).max(366).nullable().default(null),
    leaveYear: z.coerce.number().int().min(2000).max(2200).default(new Date().getFullYear()),
    note: z.string().max(20000).default(""),
  }),
  departments: z.object({ ...base, name, color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#3b82f6") }),
  positions: z.object({ ...base, name, departmentId: name, hourlyRate: money.default(0) }),
  shiftTypes: z.object({ ...base, name, code: z.string().trim().min(1).max(12), color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    category: z.enum(["work", "off", "vacation", "sick", "other"]), start: time, end: time, breakMinutes: z.coerce.number().int().min(0).max(1439) }),
  leaves: z.object({ ...base, employeeId: name, type: z.enum(["vacation", "sick", "other"]), startDate: day, endDate: day,
    status: z.enum(["pending", "approved", "rejected"]), note: z.string().max(20000).default("") }),
  adjustments: z.object({ ...base, employeeId: name, month, label: name, amount: z.coerce.number().finite().min(-1e10).max(1e10) }),
  members: z.object({ ...base, email: z.string().trim().toLowerCase().email(), role: z.enum(["owner", "manager", "viewer"]) }),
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
  overtimeMode: z.enum(["monthly", "daily"]), dailyOvertimeHours: z.number().min(0).max(24),
  nightPremiumPercent: z.number().min(0).max(1000), overtimePremiumPercent: z.number().min(0).max(1000),
  monthlyOffDayQuota: z.number().int().min(0).max(31),
  extraOffDayPolicy: z.enum(["review", "unpaid", "reduce_next_month"]),
  workDays: z.array(z.number().int().min(0).max(6)).min(1).max(7), currency: z.string().regex(/^[A-Z]{3}$/),
}).refine(s => s.nightStart !== s.nightEnd, "Početak i kraj noćnog perioda ne smeju biti isti.");
