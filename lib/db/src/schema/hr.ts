import { pgTable, text, integer, jsonb, timestamp, uniqueIndex, index, date } from "drizzle-orm/pg-core";

// Sensitive record payloads are authenticated ciphertext, never plaintext JSON.
export const hrRecords = pgTable("hr_records", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  payload: text("payload").notNull(),
  version: integer("version").notNull().default(1),
}, t => [index("hr_records_kind_idx").on(t.kind)]);

export const hrSettings = pgTable("hr_settings", {
  id: text("id").primaryKey(),
  data: jsonb("data").notNull(),
});

export const hrSchedule = pgTable("hr_schedule", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull().references(() => hrRecords.id),
  date: date("date", { mode: "string" }).notNull(),
  shiftTypeId: text("shift_type_id").notNull().references(() => hrRecords.id),
  payload: text("payload").notNull(),
  version: integer("version").notNull().default(1),
}, t => [uniqueIndex("hr_schedule_employee_day_uq").on(t.employeeId, t.date), index("hr_schedule_date_idx").on(t.date)]);

export const hrAudit = pgTable("hr_audit", {
  id: text("id").primaryKey(),
  actor: text("actor").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entity_id").notNull(),
  action: text("action").notNull(),
  payload: text("payload").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
