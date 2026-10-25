import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Printer } from 'lucide-react';
import type { HourRow } from '@workspace/api-client-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { fmtNum, fmtMoney, fmtDate, monthLabel } from '@/lib/hr';

const KEY_LABELS: Record<string, string> = {
  date: 'Datum', department: 'Sektor', code: 'Šifra / odsustvo', shift: 'Smena', shiftType: 'Smena', category: 'Kategorija', planned: 'Plan h', plannedHours: 'Plan h',
  extraPlannedHours: 'Dodatno planirano h',
  actual: 'Obračunato h', actualHours: 'Obračunato h', night: 'Noćno h', nightHours: 'Noćno h', overtime: 'Prekov. h', overtimeHours: 'Prekov. h',
  plannedStart: 'Plan od', plannedEnd: 'Plan do', actualStart: 'Stvarno od', actualEnd: 'Stvarno do',
  countedStart: 'Obračun od', countedEnd: 'Obračun do', countedExtraMinutes: 'Dodatno obračunato min',
  reducedWorkHours: 'Umanjenje uneto h', countedReductionHours: 'Umanjenje primenjeno h',
  hoursSource: 'Izvor sati', actualEntered: 'Stvarno vreme uneto', taxiRideEligible: 'Taksi vožnja se računa',
  pay: 'Iznos', estimatedPay: 'Iznos', formula: 'Računica', calculation: 'Računica', note: 'Napomena',
};

function cell(k: string, v: unknown, currency: string, showMoney: boolean): string {
  if (v === null || v === undefined || v === '') return '—';
  if (k === 'date' && typeof v === 'string') return fmtDate(v);
  if (/pay|amount/i.test(k)) return showMoney && typeof v === 'number' ? fmtMoney(v, currency) : '•••';
  if (typeof v === 'number') return fmtNum(v, 2);
  if (typeof v === 'boolean') return v ? 'da' : 'ne';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function CalcTable({ row, currency, showMoney }: { row: HourRow; currency: string; showMoney: boolean }) {
  const keys = useMemo(() => {
    const set = new Set<string>();
    row.days.forEach((d) => Object.keys(d).forEach((k) => set.add(k)));
    const arr = Array.from(set).filter((k) => !/id$/i.test(k) && (showMoney || !/pay|amount|rate/i.test(k)));
    return arr.sort((a, b) => (a === 'date' ? -1 : b === 'date' ? 1 : 0));
  }, [row.days, showMoney]);
  return (
    <div className="space-y-3">
      <pre className="whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 text-[11.5px] leading-relaxed tnum" data-testid="text-calculation">{showMoney ? row.calculation : row.calculation.replace(/\d[\d.,\s]*\s*(RSD|EUR|din)/gi, '••• $1')}</pre>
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

export function CalcDialog({ row, onClose, currency, showMoney, period, employee, adjustments = [] }: {
  row: HourRow | null;
  onClose: () => void;
  currency: string;
  showMoney: boolean;
  period?: string;
  employee?: EmployeeStatementInfo;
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
        <div><b>Ugovor / fond</b><br />{employee?.contractType || '—'}{employee?.monthlyHours != null ? ` · ${fmtNum(employee.monthlyHours)} h mesečno` : ''}</div>
      </div>
      <div className="payslip-metrics">
        {[
          ['Planirano sati', row.plannedHours], ['Dodatno planirano', row.plannedExtraHours],
          ['Obračunato sati', row.actualHours], ['Noćni sati', row.nightHours],
          ['Prekovremeni sati', row.overtimeHours], ['Radni dani', row.workDays],
          ['Slobodni dani', row.offDays], ['Kvota slobodnih', row.offDayQuota],
          ['Godišnji', row.vacationDays], ['Bolovanje', row.sickDays],
          ...(showMoney ? ([['Slava', `${fmtNum(row.payBreakdown?.slavaDays ?? row.slavaDays ?? 0, 0)} dana · ${fmtNum(row.payBreakdown?.slavaPaidHours ?? row.slavaPaidHours ?? 0)} plaćenih sati`]] as [string, string][]) : []),
          ['Druga odsustva', row.otherDays], ['GO preostalo', row.leaveRemaining ?? 'Nije podešeno'],
        ].map(([label, value]) => <div key={String(label)}><span>{label}</span><b>{typeof value === 'number' ? fmtNum(value, 2) : value}</b></div>)}
      </div>
      {showMoney && row.payBreakdown && (
        <div className="payslip-pay">
          <h2>Procena zarade · {row.payBreakdown.payMode}</h2>
          <table><tbody>
            <tr><td>Osnovica</td><td>{fmtMoney(row.payBreakdown.basePay, currency)}</td></tr>
            <tr><td>Korekcija sati (ostvareno − fond)</td><td>{fmtMoney(row.payBreakdown.hoursAdjustment ?? 0, currency)}</td></tr>
            <tr><td>Satnica za obračun</td><td>{fmtMoney(row.payBreakdown.hourlyRate, currency)}</td></tr>
            <tr><td>Slava · plaćanje prema modelu zarade</td><td>{fmtNum(row.payBreakdown.slavaDays ?? 0, 0)} dana × {fmtNum(row.payBreakdown.slavaPaidHours ?? 0)} h × {fmtMoney(row.payBreakdown.hourlyRate, currency)}/h = {fmtMoney(row.payBreakdown.slavaPaidAmount ?? 0, currency)}; već uključeno u obračun</td></tr>
            <tr><td>Naknada za bolovanje</td><td>{fmtNum(row.payBreakdown.sickPaidDays ?? 0, 0)} plaćenih dana × {fmtMoney(row.payBreakdown.sickDailyRate ?? 1500, currency)}/dan = {fmtMoney(row.payBreakdown.sickPaidAmount ?? 0, currency)}</td></tr>
            <tr><td>Noćni dodatak</td><td>{fmtMoney(row.payBreakdown.nightPremium, currency)}</td></tr>
            <tr><td>Dodatak za prekovremeni rad</td><td>{fmtMoney(row.payBreakdown.overtimePay, currency)}</td></tr>
            <tr><td>Nagrada</td><td>{fmtMoney(row.payBreakdown.bonus ?? 0, currency)}</td></tr>
            <tr><td>Kazna</td><td>{fmtMoney(row.payBreakdown.fine ?? 0, currency)}</td></tr>
            <tr><td>Manjak</td><td>{fmtMoney(row.payBreakdown.shortage ?? 0, currency)}</td></tr>
            <tr><td>Korekcije ukupno</td><td>{fmtMoney(row.payBreakdown.adjustments, currency)}</td></tr>
            <tr><td>Dnevnice po sektorima · ukupno</td><td>{fmtMoney(row.payBreakdown.dailySectorWageTotal ?? 0, currency)}</td></tr>
            {(row.payBreakdown.dailySectorWages ?? []).map(item => <tr key={item.departmentId}>
              <td>Dnevnica · {item.departmentName}</td>
              <td>{item.days} dana × {fmtMoney(item.dailyRate, currency)} = {fmtMoney(item.amount, currency)} · {item.dates.map(date => fmtDate(date)).join(', ')}</td>
            </tr>)}
            <tr><td>Odbitak rate pozajmice po planu</td><td>{fmtMoney(row.payBreakdown.loanDeduction ?? 0, currency)}</td></tr>
            <tr className="payslip-total"><td>Neto zarada nakon rate</td><td>{fmtMoney(row.payBreakdown.netPay ?? row.payBreakdown.total, currency)}</td></tr>
            {(row.payBreakdown.loanDetails ?? []).map(loan => <tr key={loan.loanId}>
              <td>Pozajmica · rata {loan.installmentNumber}/{loan.months}</td>
              <td>{fmtMoney(loan.scheduledInstallment, currency)} · preostalo po planu {fmtMoney(loan.remainingBalance, currency)}</td>
            </tr>)}
            <tr><td>Taksi prevoz (dani × cena po vožnji)</td><td>{fmtNum(row.payBreakdown.transportEligibleDays ?? 0, 0)} dana × {fmtMoney(row.payBreakdown.transportRate ?? 0, currency)}/vožnja = {fmtMoney(row.payBreakdown.transportAllowance ?? 0, currency)}</td></tr>
            {adjustments.map((a) => <tr key={a.id}><td>{({ bonus: 'Nagrada', fine: 'Kazna', shortage: 'Manjak', executor: 'Izvršitelj', other: 'Ostalo' } as Record<string, string>)[a.adjustmentType ?? 'other']} · {a.label}</td><td>{fmtMoney(a.amount, currency)}</td></tr>)}
            <tr><td>Isplaćeno preko računa</td><td>{fmtMoney(row.payBreakdown.bankPayment ?? 0, currency)}</td></tr>
            <tr><td>Prenos iz prethodnog meseca</td><td>{fmtMoney(row.payBreakdown.cashCarryIn ?? 0, currency)}</td></tr>
            <tr><td>Očekivana gotovina (zarada + prevoz + prenos)</td><td>{fmtMoney(row.payBreakdown.cashPayment ?? row.payBreakdown.total, currency)}</td></tr>
            <tr><td>Stvarno dato na ruke</td><td>{row.payBreakdown.actualCashPaid == null ? 'Nije uneto' : fmtMoney(row.payBreakdown.actualCashPaid, currency)}</td></tr>
            <tr><td>Prenos za sledeći mesec (plus dug · minus preplata)</td><td>{row.payBreakdown.cashCarryOut == null ? 'Nije usklađeno' : fmtMoney(row.payBreakdown.cashCarryOut, currency)}</td></tr>
            <tr className="payslip-total"><td>Procena zarade (bez prevoza)</td><td>{fmtMoney(row.payBreakdown.total, currency)}</td></tr>
          </tbody></table>
          <p>U procenu nisu uključeni porezi i doprinosi. Proverite ugovor, pravila i korekcije pre bilo kakvog zvaničnog obračuna.</p>
        </div>
      )}
      <h2 className="payslip-days-title">Dnevni pregled i računica</h2>
      <CalcTable row={row} currency={currency} showMoney={showMoney} />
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
            <DialogDescription>{period ? monthLabel(period) : ''} · Planirana smena računa se kao odrađena kada nije uneto posebno stvarno vreme. Procena nije zvaničan obračun.</DialogDescription>
          </DialogHeader>
          {row && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-2 text-xs">
                {[
                  ['Plan', row.plannedHours], ['Obračunato', row.actualHours], ['Noćno', row.nightHours],
                  ['Prekovremeno', row.overtimeHours], ['Radnih dana', row.workDays], ['Slobodnih', row.offDays],
                  ['Godišnji', row.vacationDays], ['Bolovanje', row.sickDays], ['Druga odsustva', row.otherDays],
                  ...(showMoney ? ([['Slava', `${fmtNum(row.payBreakdown?.slavaDays ?? row.slavaDays ?? 0, 0)} d · ${fmtNum(row.payBreakdown?.slavaPaidHours ?? row.slavaPaidHours ?? 0)} h`]] as [string, string][]) : []),
                  ['GO preostalo', row.leaveRemaining ?? 'Nije podešeno'],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-lg border px-2.5 py-1.5"><div className="text-muted-foreground">{label}</div><div className="tnum text-sm font-semibold">{typeof value === 'number' ? fmtNum(value, 2) : value}</div></div>
                ))}
              </div>
              {showMoney && row.payBreakdown && <div className="rounded-lg border bg-muted/30 p-3 text-xs">
                <div className="mb-2 font-semibold">Procena zarade · {row.payBreakdown.payMode}</div>
                <div className="grid gap-2 sm:grid-cols-3">
                  <div>Osnovica <b className="block tnum">{fmtMoney(row.payBreakdown.basePay, currency)}</b></div>
                  <div>Korekcija sati (ostvareno − fond) <b className="block tnum">{fmtMoney(row.payBreakdown.hoursAdjustment ?? 0, currency)}</b></div>
                  <div>Satnica <b className="block tnum">{fmtMoney(row.payBreakdown.hourlyRate, currency)}</b></div>
                  <div>Slava · plaćanje prema modelu zarade <b className="block tnum">{fmtNum(row.payBreakdown.slavaDays ?? 0, 0)} dana × {fmtNum(row.payBreakdown.slavaPaidHours ?? 0)} h = {fmtMoney(row.payBreakdown.slavaPaidAmount ?? 0, currency)}</b></div>
                  <div>Naknada za bolovanje <b className="block tnum">{fmtNum(row.payBreakdown.sickPaidDays ?? 0, 0)} plaćenih dana × {fmtMoney(row.payBreakdown.sickDailyRate ?? 1500, currency)}/dan = {fmtMoney(row.payBreakdown.sickPaidAmount ?? 0, currency)}</b></div>
                  <div>Noćni dodatak <b className="block tnum">{fmtMoney(row.payBreakdown.nightPremium, currency)}</b></div>
                  <div>Dodatak za prekovremene <b className="block tnum">{fmtMoney(row.payBreakdown.overtimePay, currency)}</b></div>
                  <div>Nagrada <b className="block tnum">{fmtMoney(row.payBreakdown.bonus ?? 0, currency)}</b></div>
                  <div>Kazna <b className="block tnum">{fmtMoney(row.payBreakdown.fine ?? 0, currency)}</b></div>
                  <div>Manjak <b className="block tnum">{fmtMoney(row.payBreakdown.shortage ?? 0, currency)}</b></div>
                  <div>Odbitak izvršitelja <b className="block tnum">{fmtMoney(row.payBreakdown.executorDeduction ?? 0, currency)}</b></div>
                  <div>Korekcije ukupno <b className="block tnum">{fmtMoney(row.payBreakdown.adjustments, currency)}</b></div>
                   <div>Dnevnice po sektorima · ukupno <b className="block tnum">{fmtMoney(row.payBreakdown.dailySectorWageTotal ?? 0, currency)}</b></div>
                   {(row.payBreakdown.dailySectorWages ?? []).map(item => <div key={item.departmentId}>
                     Dnevnica · {item.departmentName}
                     <b className="block tnum">{item.days} dana × {fmtMoney(item.dailyRate, currency)} = {fmtMoney(item.amount, currency)} · {item.dates.map(date => fmtDate(date)).join(', ')}</b>
                   </div>)}
                   <div>Odbitak rate pozajmice po planu <b className="block tnum">{fmtMoney(row.payBreakdown.loanDeduction ?? 0, currency)}</b></div>
                   <div>Neto zarada nakon rate <b className="block tnum">{fmtMoney(row.payBreakdown.netPay ?? row.payBreakdown.total, currency)}</b></div>
                   {(row.payBreakdown.loanDetails ?? []).map(loan => <div key={loan.loanId}>
                     Pozajmica · rata {loan.installmentNumber}/{loan.months}
                     <b className="block tnum">{fmtMoney(loan.scheduledInstallment, currency)} · preostalo po planu {fmtMoney(loan.remainingBalance, currency)}</b>
                   </div>)}
                  <div>Taksi prevoz (noćni dani × cena po vožnji) <b className="block tnum">{fmtNum(row.payBreakdown.transportEligibleDays ?? 0, 0)} dana × {fmtMoney(row.payBreakdown.transportRate ?? 0, currency)}/vožnja = {fmtMoney(row.payBreakdown.transportAllowance ?? 0, currency)}</b></div>
                   <div>Isplaćeno preko računa <b className="block tnum">{fmtMoney(row.payBreakdown.bankPayment ?? 0, currency)}</b></div>
                   <div>Prenos iz prethodnog meseca <b className="block tnum">{fmtMoney(row.payBreakdown.cashCarryIn ?? 0, currency)}</b></div>
                   <div>Očekivana gotovina (zarada + prevoz + prenos) <b className="block tnum">{fmtMoney(row.payBreakdown.cashPayment ?? row.payBreakdown.total, currency)}</b></div>
                   <div>Stvarno dato na ruke <b className="block tnum">{row.payBreakdown.actualCashPaid == null ? 'Nije uneto' : fmtMoney(row.payBreakdown.actualCashPaid, currency)}</b></div>
                   <div>Prenos za sledeći mesec (plus dug · minus preplata) <b className="block tnum">{row.payBreakdown.cashCarryOut == null ? 'Nije usklađeno' : fmtMoney(row.payBreakdown.cashCarryOut, currency)}</b></div>
                  <div>Procena zarade (bez prevoza) <b className="block tnum">{fmtMoney(row.payBreakdown.total, currency)}</b></div>
                </div>
                {adjustments.length > 0 && <ul className="mt-2 border-t pt-2">{adjustments.map((a) => <li key={a.id} className="flex justify-between gap-2"><span>{({ bonus: 'Nagrada', fine: 'Kazna', shortage: 'Manjak', executor: 'Izvršitelj', other: 'Ostalo' } as Record<string, string>)[a.adjustmentType ?? 'other']} · {a.label}</span><span className="tnum">{fmtMoney(a.amount, currency)}</span></li>)}</ul>}
              </div>}
              <CalcTable row={row} currency={currency} showMoney={showMoney} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">Računica po danima i podešena pravila su prikazani iznad.</p>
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
