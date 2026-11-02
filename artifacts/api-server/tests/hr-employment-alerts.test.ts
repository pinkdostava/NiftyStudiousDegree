import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";

const [{ recordSchemas }, { redact }, dateHelpers] = await Promise.all([
  import("../src/lib/hr-validation.ts"),
  import("../src/routes/hr-records.ts"),
  import("../../restoran-hr/src/lib/hr.ts"),
]);

const employeeInput = {
  firstName: "Ana",
  lastName: "Test",
  nickname: "Ana",
  departmentId: "department-1",
  hiredAt: "2026-01-31",
  contractType: "fixed_term",
  contractDurationMonths: 6,
  sanitaryExamDate: "2026-01-31",
};

test("fixed-term employee records require a positive contract duration", () => {
  assert.equal(recordSchemas.employees.safeParse(employeeInput).success, true);
  assert.equal(recordSchemas.employees.safeParse({ ...employeeInput, contractDurationMonths: 0 }).success, false);
});

test("sanitary exam date must be a real calendar date", () => {
  assert.equal(recordSchemas.employees.safeParse(employeeInput).success, true);
  assert.equal(recordSchemas.employees.safeParse({ ...employeeInput, sanitaryExamDate: "2026-02-30" }).success, false);
});

test("contract and sanitary dates are returned to the owner only", () => {
  const record = { ...employeeInput, id: "employee-1", kind: "employees", version: 1 };
  const [owner] = redact([record], "owner");
  const [manager] = redact([record], "manager");
  const [viewer] = redact([record], "viewer");

  assert.equal(owner.contractDurationMonths, 6);
  assert.equal(owner.sanitaryExamDate, "2026-01-31");
  for (const nonOwner of [manager, viewer]) {
    assert.equal("contractDurationMonths" in nonOwner, false);
    assert.equal("sanitaryExamDate" in nonOwner, false);
  }
});

test("renewal dates clamp to the last day in shorter calendar months", () => {
  assert.equal(dateHelpers.addCalendarMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(dateHelpers.employeeContractExpiry(employeeInput), "2026-07-31");
  assert.equal(dateHelpers.sanitaryRenewalDate("2026-08-31"), "2027-02-28");
});
