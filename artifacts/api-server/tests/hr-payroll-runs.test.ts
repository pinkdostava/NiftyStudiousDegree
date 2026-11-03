import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.SESSION_SECRET ??= "payroll-run-test-secret";

const { HrError, defaultSettings, seal, unseal } = await import("../src/lib/hr-store.ts");
const { savePayrollRun } = await import("../src/lib/hr-payroll-runs.ts");

type StoredRecord = { id: string; kind: string; payload: string; version: number };

class MemoryClient {
  records: StoredRecord[] = [];
  schedule: { id: string; employee_id: string; date: string; shift_type_id: string; payload: string; version: number }[] = [];
  auditEntries: unknown[][] = [];
  settingsData = { ...defaultSettings };

  addRecord(kind: string, data: Record<string, unknown>) {
    this.records.push({
      id: String(data.id),
      kind,
      payload: seal(data),
      version: 1,
    });
  }

  async query(sql: string, values: unknown[] = []): Promise<{ rows: any[]; rowCount: number }> {
    const statement = sql.trim().replace(/\s+/g, " ").toLowerCase();
    if (statement === "select * from hr_records") {
      return { rows: this.records.map(({ id, kind, payload, version }) => ({ id, kind, payload, version })), rowCount: this.records.length };
    }
    if (statement.startsWith("select id,employee_id,date::text as date,shift_type_id,payload,version from hr_schedule")) {
      return { rows: this.schedule, rowCount: this.schedule.length };
    }
    if (statement === "select data from hr_settings where id='main'") {
      return { rows: [{ data: this.settingsData }], rowCount: 1 };
    }
    if (statement === "select version from hr_records where id=$1 and kind=$2") {
      const found = this.records.find(record => record.id === values[0] && record.kind === values[1]);
      return { rows: found ? [{ version: found.version }] : [], rowCount: found ? 1 : 0 };
    }
    if (statement.startsWith("insert into hr_records")) {
      const [id, kind, payload, version] = values as [string, string, string, number];
      const existing = this.records.find(record => record.id === id);
      if (existing) Object.assign(existing, { kind, payload, version });
      else this.records.push({ id, kind, payload, version });
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith("insert into hr_audit")) {
      this.auditEntries.push(values);
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in in-memory test database: ${sql}`);
  }

  savedRuns(month: string) {
    return this.records
      .filter(record => record.kind === "payrollRuns" && unseal(record.payload).month === month)
      .map(record => ({ record, data: unseal(record.payload) }));
  }

  updateEmployeeSalary(employeeId: string, salary: number) {
    const record = this.records.find(item => item.id === employeeId && item.kind === "employees");
    assert.ok(record);
    const employee = unseal(record.payload);
    employee.salary = salary;
    record.payload = seal(employee);
    record.version += 1;
  }
}

function makeClient() {
  const client = new MemoryClient();
  client.addRecord("employees", {
    id: "employee-1",
    firstName: "Test",
    lastName: "Zaposleni",
    departmentId: "department-1",
    positionId: "",
    hiredAt: "2026-01-01",
    status: "active",
    payMode: "fixed_monthly",
    salary: 65_000,
    hourlyRate: 0,
    monthlyHours: 240,
    weeklyHours: 40,
    mealEligible: true,
  });
  client.addRecord("departments", { id: "department-1", name: "Kuhinja", dailyRate: 0 });
  client.addRecord("shiftTypes", { id: "shift-work", category: "work", code: "R" });
  client.addRecord("shiftTypes", { id: "shift-off", category: "off", code: "S" });
  client.addRecord("payrollPayments", {
    id: "payment-1",
    employeeId: "employee-1",
    month: "2026-10",
    accountAmount: 30_000,
    accountDate: "2026-10-05",
    advanceAmount: 5_000,
    advanceDate: "2026-10-15",
    actualCashPaid: 20_000,
    actualCashPaidDate: "2026-10-31",
    note: "Uplata evidentirana",
  });
  client.schedule = Array.from({ length: 30 }, (_, index) => {
    const date = `2026-10-${String(index + 1).padStart(2, "0")}`;
    const id = `schedule-${index + 1}`;
    const isWorkDay = index < 26;
    const shiftTypeId = isWorkDay ? "shift-work" : "shift-off";
    return {
      id,
      employee_id: "employee-1",
      date,
      shift_type_id: shiftTypeId,
      payload: seal({
        employeeId: "employee-1",
        date,
        shiftTypeId,
        plannedStart: isWorkDay ? "08:00" : "00:00",
        plannedEnd: isWorkDay ? "16:30" : "00:00",
      }),
      version: 1,
    };
  });
  return client;
}

test("odbija čuvanje pregleda zasnovanog na zastareloj verziji obračuna", async () => {
  const client = makeClient();
  const first = await savePayrollRun(client as any, "2026-10", null, "owner-1");
  const beforeRuns = client.savedRuns("2026-10");
  const paymentBefore = { ...client.records.find(record => record.kind === "payrollPayments")! };

  await assert.rejects(
    savePayrollRun(client as any, "2026-10", null, "owner-1"),
    (error: unknown) => error instanceof HrError && error.status === 409,
  );

  assert.equal(first.id, beforeRuns[0].record.id);
  assert.equal(client.savedRuns("2026-10").length, 1);
  assert.deepEqual(client.records.find(record => record.kind === "payrollPayments"), paymentBefore);
});

test("ponovljeno čuvanje dodaje verziju i čuva raniji snimak i evidentirane uplate", async () => {
  const client = makeClient();
  const first = await savePayrollRun(client as any, "2026-10", null, "owner-1");
  const firstRecordBefore = { ...client.records.find(record => record.id === first.id)! };
  const paymentBefore = { ...client.records.find(record => record.kind === "payrollPayments")! };

  client.updateEmployeeSalary("employee-1", 70_000);
  const second = await savePayrollRun(client as any, "2026-10", first.id, "owner-1");
  const savedRuns = client.savedRuns("2026-10");

  assert.equal(savedRuns.length, 2);
  assert.equal(second.id === first.id, false);
  assert.equal(second.sequence, 2);
  assert.equal(second.supersedesRunId, first.id);
  assert.equal(savedRuns.find(run => run.record.id === first.id)?.data.rows[0].estimatedPay, 65_000);
  assert.equal(second.rows[0].estimatedPay, 70_000);
  assert.deepEqual(client.records.find(record => record.id === first.id), firstRecordBefore);
  assert.deepEqual(client.records.find(record => record.kind === "payrollPayments"), paymentBefore);
  assert.deepEqual(
    savedRuns.map(run => run.data.sequence).sort(),
    [1, 2],
  );
});
