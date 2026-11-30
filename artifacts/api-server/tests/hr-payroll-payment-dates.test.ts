import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";

const { validateRecord } = await import("../src/lib/hr-validation.ts");

test("obračunska uplata prihvata odvojene datume računa, akontacija i gotovine", () => {
  const payment = validateRecord("payrollPayments", {
    employeeId: "employee-1",
    month: "2026-10",
    accountAmount: 25000,
    accountDate: "2026-10-05",
    advanceAmount: 5000,
    advanceDate: "2026-10-15",
    taxiAdvanceAmount: 1500,
    taxiAdvanceDate: "2026-10-20",
    actualCashPaid: 30000,
    actualCashPaidDate: "2026-10-31",
    note: "",
  });

  assert.equal(payment.accountDate, "2026-10-05");
  assert.equal(payment.advanceDate, "2026-10-15");
  assert.equal(payment.taxiAdvanceAmount, 1500);
  assert.equal(payment.taxiAdvanceDate, "2026-10-20");
  assert.equal(payment.actualCashPaidDate, "2026-10-31");
});

test("prazan datum se tretira kao neupisan, a neispravan kalendarski datum se odbija", () => {
  const payment = validateRecord("payrollPayments", {
    employeeId: "employee-1",
    month: "2026-10",
    accountAmount: 0,
    accountDate: "",
    advanceAmount: 0,
    advanceDate: null,
    taxiAdvanceAmount: 0,
    taxiAdvanceDate: "",
    actualCashPaid: null,
    actualCashPaidDate: "",
    note: "",
  });

  assert.equal(payment.accountDate, null);
  assert.equal(payment.advanceDate, null);
  assert.equal(payment.taxiAdvanceDate, null);
  assert.equal(payment.actualCashPaidDate, null);

  assert.throws(() => validateRecord("payrollPayments", {
    employeeId: "employee-1",
    month: "2026-10",
    accountAmount: 0,
    accountDate: "2026-02-30",
    note: "",
  }), /Neispravan datum/);
});
