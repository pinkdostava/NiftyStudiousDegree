import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";

const { redact } = await import("../src/routes/hr-records.ts");

test("workspace responses preserve every employee status", () => {
  for (const status of ["active", "inactive", "former"]) {
    const [employee] = redact([{
      id: `employee-${status}`,
      kind: "employees",
      status,
      hiredAt: "2026-01-01",
      leftAt: status === "former" ? "2026-10-26" : "",
    }], "owner");

    assert.equal(employee.status, status);
  }
});
