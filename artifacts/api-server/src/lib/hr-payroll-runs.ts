import { SavePayrollRunResponse } from "@workspace/api-zod";
import { analytics } from "./hr-hours";
import { HrError, audit, entries, monthValid, putRecord, records, settings, type Client } from "./hr-store";

export async function savePayrollRun(
  c: Client,
  month: string,
  basedOnRunId: string | null | undefined,
  userId: string,
) {
  if (!monthValid(month)) throw new HrError(400, "Neispravan mesec.");

  const all = await records(c);
  const monthRuns = all
    .filter(r => r.kind === "payrollRuns" && r.month === month)
    .sort((a, b) => Number(a.sequence ?? 0) - Number(b.sequence ?? 0) ||
      String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.id).localeCompare(String(b.id)));
  const latestRun = monthRuns.at(-1);
  if (basedOnRunId !== undefined && basedOnRunId !== (latestRun?.id ?? null)) {
    throw new HrError(409, "Sačuvani obračun je promenjen od pregleda. Osvežite mesec i pregledajte razlike ponovo.");
  }

  const report = analytics(month, all, await entries(c), await settings(c), "owner");
  const payoutTotals = report.rows.reduce((sum, row) => {
    const pay = row.payBreakdown;
    if (!pay) return sum;
    sum.bankPayment += pay.bankPayment;
    sum.advancePayment += pay.advancePayment ?? 0;
    sum.transportAllowance += pay.transportAllowance ?? 0;
    sum.mealAllowance += pay.mealAllowance ?? 0;
    sum.cashPayment += pay.cashPayment ?? 0;
    sum.cashCarryIn += pay.cashCarryIn ?? 0;
    sum.actualCashPaid += pay.actualCashPaid ?? 0;
    sum.cashCarryOut += pay.cashCarryOut ?? 0;
    sum.cashReconciledEmployees += pay.actualCashPaid == null ? 0 : 1;
    sum.loanDeduction += pay.loanDeduction ?? 0;
    sum.netPay += pay.netPay ?? pay.total ?? 0;
    sum.bonus += pay.bonus;
    sum.fine += pay.fine;
    sum.shortage += pay.shortage;
    sum.reckaDeduction += pay.reckaDeduction ?? 0;
    return sum;
  }, { bankPayment: 0, advancePayment: 0, cashPayment: 0, cashCarryIn: 0, actualCashPaid: 0, cashCarryOut: 0,
    cashReconciledEmployees: 0, transportAllowance: 0, mealAllowance: 0, loanDeduction: 0, netPay: 0, bonus: 0, fine: 0, shortage: 0, reckaDeduction: 0 });

  const run = await putRecord(c, "payrollRuns", {
    month, createdAt: new Date().toISOString(), currency: (await settings(c)).currency,
    totals: { ...report.totals, ...payoutTotals }, rows: report.rows,
    sequence: monthRuns.length + 1, supersedesRunId: latestRun?.id ?? null,
  });
  await audit(c, userId, "Sačuvan obračun", "payrollRuns", run.id, latestRun ?? null,
    { month, sequence: run.sequence, supersedesRunId: run.supersedesRunId, employeeCount: report.rows.length });
  return SavePayrollRunResponse.parse(run);
}
