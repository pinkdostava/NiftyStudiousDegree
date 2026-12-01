import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Printer } from 'lucide-react';
import type { HourRow } from '@workspace/api-client-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { fmtNum, fmtHours, fmtHoursText, fmtMoney, fmtDate, fundHoursDifference, fundHoursDifferenceLabel, monthLabel } from '@/lib/hr';

const KEY_LABELS: Record<string, string> = {
  date: 'Datum', department: 'Sektor', code: 'Šifra / odsustvo', shift: 'Smena', shiftType: 'Smena', category: 'Kategorija', planned: 'Plan h', plannedHours: 'Plan h',
  actual: 'Odrađeno h', actualHours: 'Odrađeno h', night: 'Noćno h', nightHours: 'Noćno h', overtime: 'Prekov. h', overtimeHours: 'Prekov. h',
  shortfallHours: 'Manjak po dnevnom pragu',
  plannedStart: 'Plan od', plannedEnd: 'Plan do', actualStart: 'Stvarno od', actualEnd: 'Stvarno do',
  countedStart: 'Obračun od', countedEnd: 'Obračun do',
  hoursSource: 'Izvor sati', actualEntered: 'Stvarno vreme uneto', taxiRideEligible: 'Taksi vožnja se računa',
  pay: 'Iznos', estimatedPay: 'Iznos', formula: 'Računica', calculation: 'Računica', note: 'Napomena',
};

function cell(k: string, v: unknown, currency: string, showMoney: boolean): string {
  if (v === null || v === undefined || v === '') return '—';
  if (k === 'date' && typeof v === 'string') return fmtDate(v);
  if (/pay|amount/i.test(k)) return showMoney && typeof v === 'number' ? fmtMoney(v, currency) : '•••';
  if (typeof v === 'number' && /(?:hours|Hours)$|^(planned|actual|night|overtime|shortfall)$/i.test(k)) return fmtHours(v);
  if (typeof v === 'number') return fmtNum(v, 2);
  if (typeof v === 'boolean') return v ? 'da' : 'ne';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function CalcTable({ row, currency, showMoney }: {
  row: HourRow;
  currency: string;
  showMoney: boolean;
}) {
  const keys = useMemo(() => {
    const set = new Set<string>();
    row.days.forEach((d) => Object.keys(d).forEach((k) => set.add(k)));
    const arr = Array.from(set).filter((k) => !/id$/i.test(k) &&
      k !== 'paidHours' &&
      (showMoney || !/pay|amount|rate/i.test(k)));
    return arr.sort((a, b) => (a === 'date' ? -1 : b === 'date' ? 1 : 0));
  }, [row.days, showMoney]);
  return (
    <div className="space-y-3">
      <pre className="whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 text-[11.5px] leading-relaxed tnum" data-testid="text-calculation">{fmtHoursText(showMoney ? row.calculation : row.calculation.replace(/\d[\d.,\s]*\s*(RSD|EUR|din)/gi, '••• $1'))}</pre>
      {row.days.length === 0 ? <p className="text-xs text-muted-foreground">Nema unetih dana za ovaj mesec.</p> : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-xs">
            <thead className="bg-muted/60"><tr>{keys.map((k) => <th key={k} className="px-2 py-1.5 text-left font-semibold whitespace-nowrap">{KEY_LABELS[k] ?? k}</th>)}</tr></thead>
            <tbody className="divide-y">
              {row.days.map((d, i) => <tr key={i} className="hover:bg-accent/30">{keys.map((k) => <td key={k} className="px-2 py-1 tnum whitespace-nowrap">{cell(k, d[k], currency, showMoney)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

type EmployeeStatementInfo = {
  nickname?: string;
  department?: string;
  position?: string;
  hiredAt?: string;
  contractType?: string;
  monthlyHours?: number;
};

type StatementAdjustment = { id: string; label: string; amount: number; adjustmentType?: string };

type MoneySideLine = { label: string; amount: number; detail?: string };

function MoneyBreakdown({ row, currency, monthlyOffDayQuota }: {
  row: HourRow;
  currency: string;
  monthlyOffDayQuota: number;
}) {
  const b = row.payBreakdown;
  if (!b) return null;
  const pluses: MoneySideLine[] = [];
  const minuses: MoneySideLine[] = [];
  const numeric = (value: unknown) => Number(value ?? 0) || 0;
  const add = (lines: MoneySideLine[], label: string, value: unknown, detail?: string) => {
    const amount = Math.abs(numeric(value));
    if (amount > 0.009) lines.push({ label, amount, detail });
  };
  const addPlus = (label: string, value: unknown, detail?: string) => add(pluses, label, value, detail);
  const addMinus = (label: string, value: unknown, detail?: string) => add(minuses, label, value, detail);

  const hoursAdjustment = numeric(b.hoursAdjustment);
  const overtimePay = numeric(b.overtimePay ?? (numeric(b.netHoursAdjustment) - hoursAdjustment));
  const fundDifference = b.payMode?.startsWith('mesečna plata')
    ? fundHoursDifference(row.paidHours, row.monthlyFundHours)
    : null;
  const fundDifferenceLine = fundDifference == null
    ? 'Razlika prema fondu'
    : `${fundHoursDifferenceLabel(fundDifference)} · ${fmtHours(Math.abs(fundDifference))}`;
  const bonus = Math.max(0, numeric(b.bonus));
  const fine = Math.abs(numeric(b.fine));
  const shortage = Math.abs(numeric(b.shortage));
  const reckaDeduction = Math.abs(numeric(b.reckaDeduction));
  const executor = Math.abs(numeric(b.executorDeduction));
  const otherAdjustments = numeric(b.adjustments) - (bonus - fine - shortage - reckaDeduction - executor);
  const cashCarryIn = numeric(b.cashCarryIn);
  const overtimeBasePay = Math.max(0, row.overtimeHours) * numeric(b.hourlyRate);
  const overtimeTotalPay = overtimeBasePay + overtimePay;
  const regularBasePay = numeric(b.basePay) - overtimeBasePay;

  if (regularBasePay >= 0) addPlus('Osnovica bez prekovremenog rada', regularBasePay);
  else addMinus('Osnovica bez prekovremenog rada', regularBasePay);
  addPlus('Prekovremeni rad', overtimeTotalPay);
  if (hoursAdjustment > 0) addPlus(fundDifferenceLine, hoursAdjustment);
  addPlus('Naknada bolovanja', b.sickPaidAmount);
  addPlus('Noćni rad', b.nightPremium);
  addPlus('Nagrada', bonus);
  addPlus('Isplata slobodnih dana', b.offDayPayout);
  (b.dailySectorWages ?? []).forEach(item => addPlus(`Dnevnica · ${item.departmentName}`, item.amount));
  addPlus('Taksi prevoz · uz gotovinu', b.transportAllowance);
  if (otherAdjustments > 0) addPlus('Ostale stavke', otherAdjustments);
  if (cashCarryIn > 0) addPlus('Novčani prenos iz prethodnog meseca', cashCarryIn);

  if (hoursAdjustment < 0) addMinus(fundDifferenceLine, hoursAdjustment);
  addMinus('Bolovanje · umanjenje redovne dnevne vrednosti', b.sickDayDeduction);
  addMinus('Manjak', shortage);
  addMinus('Recka', reckaDeduction);
  addMinus('Kazna', fine);
  addMinus('Rate pozajmice', b.loanDeduction);
  addMinus('Izvršitelj', executor);
  addMinus('Slobodni dani preko kvote', b.offDayDeduction);
  addMinus('Isplaćeno preko računa', b.bankPayment, b.accountDate ? `Datum uplate: ${fmtDate(b.accountDate)}` : undefined);
  addMinus('Akontacija isplaćena tokom meseca', b.advancePayment, b.advanceDate ? `Datum akontacije: ${fmtDate(b.advanceDate)}` : undefined);
  addMinus('Akontacija za taksi', b.taxiAdvancePayment, b.taxiAdvanceDate ? `Datum akontacije: ${fmtDate(b.taxiAdvanceDate)}` : undefined);
  if (otherAdjustments < 0) addMinus('Ostale stavke', otherAdjustments);
  if (cashCarryIn < 0) addMinus('Preplata preneta iz prethodnog meseca', cashCarryIn);

  const plusTotal = pluses.reduce((sum, line) => sum + line.amount, 0);
  const minusTotal = minuses.reduce((sum, line) => sum + line.amount, 0);
  const difference = plusTotal - minusTotal;
  const carriedDays = Math.max(0, row.offDayQuota - monthlyOffDayQuota);
  const reducedQuotaDays = Math.max(0, monthlyOffDayQuota - row.offDayQuota);

  const sideTable = (title: string, lines: MoneySideLine[], total: number, sign: '+' | '−') => (
    <section className="overflow-hidden rounded-lg border">
      <h3 className="border-b bg-muted/50 px-3 py-2 text-sm font-semibold">{title}</h3>
      <table className="w-full text-xs">
        <tbody className="divide-y">
          {lines.length === 0
            ? <tr><td className="px-3 py-2 text-muted-foreground">Nema stavki</td><td className="px-3 py-2 text-right">—</td></tr>
            : lines.map((line, index) => <tr key={`${line.label}-${index}`}>
              <td className="px-3 py-2">
                <div>{line.label}</div>
                {line.detail && <div className="mt-0.5 text-[10px] text-muted-foreground">{line.detail}</div>}
              </td>
              <td className="px-3 py-2 text-right tnum whitespace-nowrap">{sign} {fmtMoney(line.amount, currency)}</td>
            </tr>)}
        </tbody>
        <tfoot className="border-t bg-muted/30 font-semibold">
          <tr><td className="px-3 py-2">Ukupno {title.toLocaleLowerCase('sr-Latn')}</td><td className="px-3 py-2 text-right tnum whitespace-nowrap">{fmtMoney(total, currency)}</td></tr>
        </tfoot>
      </table>
    </section>
  );

  return (
    <div className="space-y-3">
      {row.overtimeHours > 0 && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">
          <div className="font-semibold">Prekovremeni rad · {fmtHours(row.overtimeHours)} · {fmtMoney(overtimeTotalPay, currency)}</div>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {sideTable('Plusevi', pluses, plusTotal, '+')}
        {sideTable('Minusi', minuses, minusTotal, '−')}
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="rounded-lg border px-3 py-2 text-xs"><span className="text-muted-foreground">Razlika · plusevi − minusi</span><b className="mt-1 block tnum text-sm">{fmtMoney(difference, currency)}</b></div>
        <div className="rounded-lg border px-3 py-2 text-xs"><span className="text-muted-foreground">Očekivana gotovina za isplatu</span><b className="mt-1 block tnum text-sm">{fmtMoney(b.cashPayment ?? difference, currency)}</b></div>
        <div className="rounded-lg border px-3 py-2 text-xs"><span className="text-muted-foreground">Obrok · informativno, nije isplata</span><b className="mt-1 block tnum text-sm">{fmtMoney(b.mealAllowance ?? 0, currency)}</b></div>
      </div>
      {numeric(b.slavaPaidAmount) > 0 && <p className="text-xs text-muted-foreground">Slava · {fmtMoney(b.slavaPaidAmount, currency)} (već je uključena u osnovicu)</p>}
      {(carriedDays > 0 || reducedQuotaDays > 0) && <p className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
        Preneti slobodni dani: {carriedDays > 0 ? `+${fmtNum(carriedDays, 0)} dana` : '0 dana'} · Umanjenje kvote zbog prenetih dana: {reducedQuotaDays > 0 ? `−${fmtNum(reducedQuotaDays, 0)} dana` : '0 dana'}. Dani su prikazani informativno i nisu deo novčanog zbira.
      </p>}
      <div className="grid gap-2 sm:grid-cols-2 text-xs">
        <div className="rounded-lg border px-3 py-2"><span className="text-muted-foreground">Stvarno dato na ruke</span><b className="mt-1 block tnum">{b.actualCashPaid == null ? 'Nije uneto' : fmtMoney(b.actualCashPaid, currency)}</b>
          {b.actualCashPaidDate && <div className="mt-0.5 text-[10px] text-muted-foreground">Datum isplate: {fmtDate(b.actualCashPaidDate)}</div>}
        </div>
        <div className="rounded-lg border px-3 py-2"><span className="text-muted-foreground">Prenos za sledeći mesec</span><b className="mt-1 block tnum">{b.cashCarryOut == null ? 'Nije usklađeno' : fmtMoney(b.cashCarryOut, currency)}</b></div>
      </div>
    </div>
  );
}

export function CalcDialog({ row, onClose, currency, showMoney, period, employee, monthlyOffDayQuota = 4, adjustments = [] }: {
  row: HourRow | null;
  onClose: () => void;
  currency: string;
  showMoney: boolean;
  period?: string;
  employee?: EmployeeStatementInfo;
  monthlyOffDayQuota?: number;
  adjustments?: StatementAdjustment[];
}) {
  const print = () => {
    document.body.classList.add('print-payslip');
    const clean = () => document.body.classList.remove('print-payslip');
    window.addEventListener('afterprint', clean, { once: true });
    window.setTimeout(() => window.print(), 120);
    window.setTimeout(clean, 2500);
  };
  const printSheet = row && typeof document !== 'undefined' ? createPortal(
    <section className="print-only payslip-print">
      <h1>{showMoney ? 'Interni obračunski list zarade' : 'Pregled radnih sati'}</h1>
      <p className="payslip-subtitle">{period ? monthLabel(period) : ''} · {showMoney ? 'Procena, nije zvaničan obračun zarade' : 'Podaci o rasporedu i satima'}</p>
      <div className="payslip-identity">
        <div><b>Zaposleni</b><br />{row.name}{employee?.nickname ? ` (${employee.nickname})` : ''}</div>
        <div><b>Sektor / radno mesto</b><br />{employee?.department || '—'} / {employee?.position || '—'}</div>
        <div><b>Datum zaposlenja</b><br />{employee?.hiredAt ? fmtDate(employee.hiredAt) : '—'}</div>
        <div><b>Ugovor / fond</b><br />{employee?.contractType || '—'}{employee?.monthlyHours != null ? ` · ${fmtHours(employee.monthlyHours)} mesečno` : ''}</div>
      </div>
      <div className="payslip-metrics">
        {[
          ['Planirano sati', fmtHours(row.plannedHours)], ['Odrađeno sati', fmtHours(row.actualHours)],
          ['Manjak po dnevnom pragu', fmtHours(row.shortfallHours)], ['Noćni sati', fmtHours(row.nightHours)],
          ['Prekovremeni sati', fmtHours(row.overtimeHours)], ['Radni dani', row.workDays],
          ['Slobodni dani', row.offDays], ['Kvota slobodnih', row.offDayQuota],
           ...(showMoney && row.payBreakdown?.payMode?.startsWith('mesečna plata')
             ? ([
               ['Fond za mesec', fmtHours(row.monthlyFundHours)],
               [fundHoursDifferenceLabel(fundHoursDifference(row.paidHours, row.monthlyFundHours)), fmtHours(Math.abs(fundHoursDifference(row.paidHours, row.monthlyFundHours)))],
             ] as [string, string][])
             : []),
          ['Godišnji', row.vacationDays], ['Bolovanje', row.sickDays],
          ...(showMoney ? ([['Slava', `${fmtNum(row.payBreakdown?.slavaDays ?? row.slavaDays ?? 0, 0)} dana`]] as [string, string][]) : []),
          ['Druga odsustva', row.otherDays], ['GO preostalo', row.leaveRemaining ?? 'Nije podešeno'],
        ].map(([label, value]) => <div key={String(label)}><span>{label}</span><b>{typeof value === 'number' ? fmtNum(value, 2) : value}</b></div>)}
      </div>
      {showMoney && row.payBreakdown && (
        <div className="payslip-pay">
          <h2>Procena zarade · {row.payBreakdown.payMode}</h2>
          <MoneyBreakdown row={row} currency={currency} monthlyOffDayQuota={monthlyOffDayQuota} />
        </div>
      )}
      <p className="payslip-footer">Generisano iz evidencije rasporeda · {new Date().toLocaleDateString('sr-Latn-RS')}</p>
    </section>,
    document.body,
  ) : null;

  return (
    <>
      <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-5xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-display">{showMoney ? 'Obračunski list' : 'Obračun sati'}: {row?.name}</DialogTitle>
            <DialogDescription>{period ? monthLabel(period) : ''} · {showMoney ? 'Interna procena, nije zvaničan obračun zarade.' : 'Pregled planiranih i obračunatih sati.'}</DialogDescription>
          </DialogHeader>
          {row && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2 text-xs">
                {[
                  ['Plan', fmtHours(row.plannedHours)], ['Odrađeno', fmtHours(row.actualHours)], ['Noćno', fmtHours(row.nightHours)],
                  ['Prekovremeno', fmtHours(row.overtimeHours)], ['Manjak po dnevnom pragu', fmtHours(row.shortfallHours)], ['Radnih dana', row.workDays], ['Slobodnih', row.offDays],
                   ...(showMoney && row.payBreakdown?.payMode?.startsWith('mesečna plata')
                     ? ([
                       ['Fond za mesec', fmtHours(row.monthlyFundHours)],
                       [fundHoursDifferenceLabel(fundHoursDifference(row.paidHours, row.monthlyFundHours)), fmtHours(Math.abs(fundHoursDifference(row.paidHours, row.monthlyFundHours)))],
                     ] as [string, string][])
                     : []),
                  ['Godišnji', row.vacationDays], ['Bolovanje', row.sickDays], ['Druga odsustva', row.otherDays],
                  ...(showMoney ? ([['Slava', `${fmtNum(row.payBreakdown?.slavaDays ?? row.slavaDays ?? 0, 0)} d`]] as [string, string][]) : []),
                  ['GO preostalo', row.leaveRemaining ?? 'Nije podešeno'],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-lg border px-2.5 py-1.5"><div className="text-muted-foreground">{label}</div><div className="tnum text-sm font-semibold">{typeof value === 'number' ? fmtNum(value, 2) : value}</div></div>
                ))}
              </div>
              {showMoney && row.payBreakdown && <div className="rounded-lg border bg-muted/30 p-3 text-xs">
                <div className="mb-2 font-semibold">Procena zarade · {row.payBreakdown.payMode}</div>
                <MoneyBreakdown row={row} currency={currency} monthlyOffDayQuota={monthlyOffDayQuota} />
                {adjustments.length > 0 && <ul className="mt-2 border-t pt-2">{adjustments.map((a) => <li key={a.id} className="flex justify-between gap-2"><span>{({ bonus: 'Nagrada', fine: 'Kazna', shortage: 'Manjak', executor: 'Izvršitelj', recka: 'Recka', other: 'Ostalo' } as Record<string, string>)[a.adjustmentType ?? 'other']} · {a.label}</span><span className="tnum">{fmtMoney(a.amount, currency)}</span></li>)}</ul>}
              </div>}
              {showMoney ? (
                <details className="rounded-lg border px-3 py-2">
                  <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Prikaži detaljnu računicu i pregled po danima</summary>
                  <div className="pt-3"><CalcTable row={row} currency={currency} showMoney={showMoney} /></div>
                </details>
              ) : <CalcTable row={row} currency={currency} showMoney={showMoney} />}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">{showMoney ? 'Detaljna računica je dostupna na zahtev.' : 'Prikazana je računica po danima.'}</p>
                <Button variant="outline" onClick={print}><Printer className="mr-1.5 h-4 w-4" />Štampaj {showMoney ? 'obračunski list' : 'pregled'}</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      {printSheet}
    </>
  );
}
