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
  contractRenewalAnchorDate: "",
  sanitaryExamDate: "2026-01-31",
};

test("fixed-term employee records require a positive contract duration", () => {
  assert.equal(recordSchemas.employees.safeParse(employeeInput).success, true);
  assert.equal(recordSchemas.employees.safeParse({ ...employeeInput, contractDurationMonths: 0 }).success, false);
  assert.equal(recordSchemas.employees.safeParse({ ...employeeInput, contractRenewalAnchorDate: "2025-12-31" }).success, false);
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
  assert.equal(owner.contractRenewalAnchorDate, "");
  assert.equal(owner.sanitaryExamDate, "2026-01-31");
  for (const nonOwner of [manager, viewer]) {
    assert.equal("contractDurationMonths" in nonOwner, false);
    assert.equal("contractRenewalAnchorDate" in nonOwner, false);
    assert.equal("sanitaryExamDate" in nonOwner, false);
  }
});

test("contract warnings find the next renewal date from the hire-date cycle", () => {
  assert.equal(dateHelpers.employeeContractExpiry(employeeInput, "2026-06-30"), "2026-07-31");
  assert.equal(dateHelpers.employeeContractExpiry(employeeInput, "2026-08-01"), "2027-01-31");
});

test("a changed contract restarts the renewal cycle from its new date", () => {
  assert.equal(dateHelpers.employeeContractExpiry({
    ...employeeInput,
    contractRenewalAnchorDate: "2026-08-15",
  }, "2026-11-02"), "2027-02-15");
});

test("renewal dates clamp to the last day in shorter calendar months", () => {
  assert.equal(dateHelpers.addCalendarMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(dateHelpers.employeeContractExpiry(employeeInput, "2026-05-01"), "2026-07-31");
  assert.equal(dateHelpers.sanitaryRenewalDate("2026-08-31"), "2027-02-28");
});

test("sanitary renewal advances by six-month cycles when the due date arrives", () => {
  assert.equal(dateHelpers.sanitaryRenewalDate("2026-08-31", "2027-02-27"), "2027-02-28");
  assert.equal(dateHelpers.sanitaryRenewalDate("2026-08-31", "2027-02-28"), "2027-08-31");
  assert.equal(dateHelpers.sanitaryRenewalDate("2026-01-15", "2027-06-20"), "2027-07-15");
});
