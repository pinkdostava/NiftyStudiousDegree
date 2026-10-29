import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { pool, type PoolClient } from "@workspace/db";

export type Data = Record<string, any>;
export type Client = PoolClient;
export class HrError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
function encryptionKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required for HR encryption");
  return createHash("sha256").update("restoran-hr:v1:").update(secret).digest();
}
export function seal(data: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const content = Buffer.concat([cipher.update(JSON.stringify(data), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), content].map(x => x.toString("base64")).join(".");
}
export function unseal(payload: string): Data {
  const [iv, tag, content] = payload.split(".").map(x => Buffer.from(x, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(content), decipher.final()]).toString("utf8"));
}
export async function atomic<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    // All mutations (including imports) share this database-level lock. No lost
    // updates, duplicate nickname races or cross-process overlap races.
    await c.query("SELECT pg_advisory_xact_lock(824651)");
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (e) { await c.query("ROLLBACK"); throw e; }
  finally { c.release(); }
}
export async function records(c: Pick<Client, "query"> = pool, kind?: string): Promise<Data[]> {
  const r = kind
    ? await c.query("SELECT * FROM hr_records WHERE kind=$1", [kind])
    : await c.query("SELECT * FROM hr_records");
  return r.rows.map(r => ({ ...unseal(r.payload), id: r.id, kind: r.kind, version: r.version }));
}
export async function entries(c: Pick<Client, "query"> = pool): Promise<Data[]> {
  const r = await c.query("SELECT id,employee_id,date::text AS date,shift_type_id,payload,version FROM hr_schedule ORDER BY date,employee_id");
  return r.rows.map(r => ({ ...unseal(r.payload), id: r.id, employeeId: r.employee_id, date: r.date, shiftTypeId: r.shift_type_id, version: r.version }));
}
export async function settings(c: Pick<Client, "query"> = pool): Promise<Data> {
  const r = await c.query("SELECT data FROM hr_settings WHERE id='main'");
  return { ...defaultSettings, ...(r.rows[0]?.data ?? {}) };
}
export const defaultSettings = {
  restaurantName: "Moj restoran", setupComplete: false,
  nightStart: "22:00", nightEnd: "04:00",
  legalNightStart: "22:00", legalNightEnd: "06:00",
   legalNightPremiumFloorPercent: 0, applyLegalPremiumFloor: false,
  overtimeApprovalRequired: true,
  contractAlertDays: [60, 30, 15, 7, 0],
  overtimeMode: "daily",
   dailyOvertimeHours: 8.5, nightPremiumPercent: 10, overtimePremiumPercent: 9.89,
  monthlyOffDayQuota: 4, extraOffDayPolicy: "review",
  workDays: [1, 2, 3, 4, 5], currency: "RSD", mealRate: 0,
};
export const defaultShifts = [
  { id: "shift-1", name: "Prva smena", code: "I", color: "#3b82f6", category: "work", start: "08:00", end: "16:00" },
  { id: "shift-2", name: "Druga smena", code: "II", color: "#8b5cf6", category: "work", start: "16:00", end: "00:00" },
  { id: "shift-3", name: "Treća smena", code: "III", color: "#f59e0b", category: "work", start: "00:00", end: "08:00" },
  { id: "shift-off", name: "Slobodan dan", code: "S", color: "#94a3b8", category: "off", start: "00:00", end: "00:00" },
  { id: "shift-vacation", name: "Godišnji odmor", code: "GO", color: "#10b981", category: "vacation", start: "00:00", end: "00:00" },
  { id: "shift-sick", name: "Bolovanje", code: "B", color: "#ef4444", category: "sick", start: "00:00", end: "00:00" },
  { id: "shift-other", name: "Drugo odsustvo", code: "O", color: "#ec4899", category: "other", start: "00:00", end: "00:00" },
  { id: "shift-slava", name: "Slava · plaćeno odsustvo", code: "SL", color: "#0f766e", category: "slava", start: "00:00", end: "00:00" },
];
export async function initializeHr() {
  await atomic(async c => {
    const existing = await c.query("SELECT id FROM hr_settings WHERE id='main'");
    if (!existing.rowCount) {
      await c.query("INSERT INTO hr_settings(id,data) VALUES('main',$1)", [defaultSettings]);
      for (const s of defaultShifts) await putRecord(c, "shiftTypes", s);
    }
    const slavaShift = await c.query("SELECT id FROM hr_records WHERE id='shift-slava' AND kind='shiftTypes'");
    if (!slavaShift.rowCount) {
      await putRecord(c, "shiftTypes", defaultShifts.find(s => s.id === "shift-slava")!);
    }
    const overtimeMigration = await c.query("SELECT id FROM hr_settings WHERE id='migration-daily-overtime-85'");
    if (!overtimeMigration.rowCount) {
      const main = await c.query("SELECT data FROM hr_settings WHERE id='main'");
      if (main.rowCount && Number(main.rows[0].data?.dailyOvertimeHours ?? 8) === 8) {
        await c.query("UPDATE hr_settings SET data=jsonb_set(data,'{dailyOvertimeHours}','8.5'::jsonb,true) WHERE id='main'");
      }
      await c.query("INSERT INTO hr_settings(id,data) VALUES('migration-daily-overtime-85',$1)", [{}]);
    }
    const nightMigration = await c.query("SELECT id FROM hr_settings WHERE id='migration-internal-night-window-22-04'");
    if (!nightMigration.rowCount) {
      await c.query(
        "UPDATE hr_settings SET data=data || jsonb_build_object('nightStart','22:00','nightEnd','04:00','legalNightStart',COALESCE(data->>'legalNightStart','22:00'),'legalNightEnd',COALESCE(data->>'legalNightEnd','06:00')) WHERE id='main' AND data->>'nightStart'='22:00' AND data->>'nightEnd'='06:00'",
      );
      await c.query("INSERT INTO hr_settings(id,data) VALUES('migration-internal-night-window-22-04',$1)", [{}]);
    }
    const overtimeModeMigration = await c.query("SELECT id FROM hr_settings WHERE id='migration-daily-overtime-only'");
    if (!overtimeModeMigration.rowCount) {
      await c.query("UPDATE hr_settings SET data=jsonb_set(data,'{overtimeMode}','\"daily\"'::jsonb,true) WHERE id='main' AND data->>'overtimeMode'='monthly'");
      await c.query("INSERT INTO hr_settings(id,data) VALUES('migration-daily-overtime-only',$1)", [{}]);
    }
    const legalPremiumMigration = await c.query("SELECT id FROM hr_settings WHERE id='migration-premium-floors-26'");
    if (!legalPremiumMigration.rowCount) {
      await c.query(`UPDATE hr_settings SET data =
        jsonb_set(
          jsonb_set(
            jsonb_set(data, '{applyLegalPremiumFloor}', 'true'::jsonb, true),
            '{legalNightPremiumFloorPercent}',
            to_jsonb(GREATEST(COALESCE((data->>'legalNightPremiumFloorPercent')::numeric, 26), 26)), true
          ),
          '{overtimePremiumPercent}',
          to_jsonb(GREATEST(COALESCE((data->>'overtimePremiumPercent')::numeric, 26), 26)), true
        ) WHERE id='main'`);
      await c.query("INSERT INTO hr_settings(id,data) VALUES('migration-premium-floors-26',$1)", [{}]);
    }
    const ownerPremiumRatesMigration = await c.query("SELECT id FROM hr_settings WHERE id='migration-owner-premium-rates-10-989'");
    if (!ownerPremiumRatesMigration.rowCount) {
      await c.query(`UPDATE hr_settings SET data =
        jsonb_set(
          jsonb_set(
            jsonb_set(
              jsonb_set(data, '{nightPremiumPercent}', '10'::jsonb, true),
              '{overtimePremiumPercent}', '9.89'::jsonb, true
            ),
            '{legalNightPremiumFloorPercent}', '0'::jsonb, true
          ),
          '{applyLegalPremiumFloor}', 'false'::jsonb, true
        ) WHERE id='main'`);
      await c.query("INSERT INTO hr_settings(id,data) VALUES('migration-owner-premium-rates-10-989',$1)", [{}]);
    }
    const startingPayMigration = await c.query("SELECT id FROM hr_settings WHERE id='migration-starting-salary-65000'");
    if (!startingPayMigration.rowCount) {
      const employees = await records(c, "employees");
      let updatedEmployees = 0;
      for (const employee of employees.filter(r => r.demo !== true)) {
        const updated = await putRecord(c, "employees", {
          ...employee,
          payMode: "fixed_monthly",
          salary: 65000,
        });
        await audit(c, "system", "Početna plata", "employees", updated.id, employee, updated);
        updatedEmployees++;
      }
      await c.query("INSERT INTO hr_settings(id,data) VALUES('migration-starting-salary-65000',$1)", [{ updatedEmployees }]);
    }
    const monthlyHoursMigration = await c.query("SELECT id FROM hr_settings WHERE id='migration-monthly-hours-221'");
    if (!monthlyHoursMigration.rowCount) {
      const employees = await records(c, "employees");
      let updatedEmployees = 0;
      for (const employee of employees) {
        if (Number(employee.monthlyHours) === 221) continue;
        const updated = await putRecord(c, "employees", { ...employee, monthlyHours: 221 });
        await audit(c, "system", "Mesečni fond sati", "employees", updated.id, employee, updated);
        updatedEmployees++;
      }
      await c.query("INSERT INTO hr_settings(id,data) VALUES('migration-monthly-hours-221',$1)", [{ updatedEmployees }]);
    }
    const monthlyHours240Migration = await c.query("SELECT id FROM hr_settings WHERE id='migration-monthly-hours-240-paid-basis'");
    if (!monthlyHours240Migration.rowCount) {
      const employees = await records(c, "employees");
      let updatedEmployees = 0;
      for (const employee of employees) {
        if (Number(employee.monthlyHours) !== 221) continue;
        const updated = await putRecord(c, "employees", { ...employee, monthlyHours: 240 });
        await audit(c, "system", "Promena fonda plaćenih sati", "employees", updated.id, employee, updated);
        updatedEmployees++;
      }
      await c.query("INSERT INTO hr_settings(id,data) VALUES('migration-monthly-hours-240-paid-basis',$1)", [{ updatedEmployees }]);
    }
    const lozaciSectorMigration = await c.query("SELECT id FROM hr_settings WHERE id='migration-lozaci-sector-daily-rate'");
    if (!lozaciSectorMigration.rowCount) {
      const departments = await records(c, "departments");
      const normalizedName = (value: unknown) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
      if (!departments.some(department => normalizedName(department.name) === "lozaci")) {
        const department = await putRecord(c, "departments", { name: "Ložači", color: "#c2410c", dailyRate: 0 });
        await audit(c, "system", "Dodavanje sektora", "departments", department.id, null, department);
      }
      await c.query("INSERT INTO hr_settings(id,data) VALUES('migration-lozaci-sector-daily-rate',$1)", [{}]);
    }
    const ownerEmail = process.env.HR_OWNER_EMAIL?.trim().toLowerCase();
    if (!ownerEmail) throw new Error("HR_OWNER_EMAIL is required");
    await c.query("INSERT INTO hr_records(id,kind,payload,version) VALUES($1,'members',$2,1) ON CONFLICT(id) DO NOTHING",
      ["bootstrap-owner", seal({ email: ownerEmail, role: "owner" })]);
  });
}
export async function putRecord(c: Client, kind: string, data: Data): Promise<Data> {
  const id = data.id || randomUUID();
  const old = await c.query("SELECT version FROM hr_records WHERE id=$1 AND kind=$2", [id, kind]);
  if (data.id && !old.rowCount) {
    // Internal initial records may carry stable IDs; external callers check first.
  }
  const version = old.rowCount ? old.rows[0].version + 1 : 1;
  if (old.rowCount && data.version !== old.rows[0].version) throw new HrError(409, "Podatak je izmenjen u drugoj sesiji. Osvežite prikaz.");
  const result: Data = { ...data, id, version };
  delete result.kind;
  await c.query("INSERT INTO hr_records(id,kind,payload,version) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET payload=$3,version=$4",
    [id, kind, seal(result), version]);
  return result;
}
export async function audit(c: Client, actor: string, action: string, entity: string, entityId: string, before: unknown, after: unknown) {
  await c.query("INSERT INTO hr_audit(id,actor,entity,entity_id,action,payload) VALUES($1,$2,$3,$4,$5,$6)",
    [randomUUID(), actor, entity, entityId, action, seal({ before, after })]);
}
export function dateValid(d: unknown): d is string {
  return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;
}
export function monthValid(m: unknown): m is string { return typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m); }
export function daysBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = Date.parse(`${start}T12:00:00Z`); d <= Date.parse(`${end}T12:00:00Z`); d += 86400000) out.push(new Date(d).toISOString().slice(0, 10));
  return out;
}
