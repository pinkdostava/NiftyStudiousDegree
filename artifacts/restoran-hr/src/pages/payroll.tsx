import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Plus, Trash2, Pencil, Lock, Info, Calculator, Save } from 'lucide-react';
import type { Adjustment, HourRow, PayrollRun, SalaryChange, ScheduleEntry, ShortageDistributionResult } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { DateInput } from '@/components/ui/date-input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWs } from '@/components/app-shell';
import { PageHeader, Panel, MonthPicker, LoadingBlock, ErrorBlock, EmptyBlock, Stat, ConfirmButton, Field } from '@/components/common';
import { CalcDialog } from '@/components/calc-drilldown';
import { LoanManager } from '@/components/loan-manager';
import { normalizeSearchText, SearchableSelect } from '@/components/searchable-select';
import { useAnalytics, useHrMutations, useSchedule, useShortageDistribution } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { can, convertPayAmount, currentMonth, errorMessage, fmtDateTime, fmtHours, fmtHoursText, fmtMoney, fmtNum, fundHoursDifference, fundHoursDifferenceLabel, fullName, monthLabel, num, type PayMode } from '@/lib/hr';

type OffDayPolicy = 'pending' | 'carry_unused' | 'pay_unused' | 'deduct_excess' | 'reduce_next_month';

function monthlyFundDifference(row: Pick<HourRow, 'paidHours' | 'monthlyFundHours' | 'payBreakdown'>): number | null {
  if (!row.payBreakdown?.payMode?.startsWith('mesečna plata')) return null;
  const difference = fundHoursDifference(row.paidHours, row.monthlyFundHours);
  return difference < 0 ? difference : null;
}

function payrollShortfallHours(row: Pick<HourRow, 'paidHours' | 'monthlyFundHours' | 'shortfallHours' | 'fundShortfallHours' | 'payBreakdown'>): number {
  if (!row.payBreakdown?.payMode?.startsWith('mesečna plata')) return Number(row.shortfallHours ?? 0);
  return Number(row.fundShortfallHours ?? Math.max(0, -fundHoursDifference(row.paidHours, row.monthlyFundHours)));
}

function paymentDateLabel(date?: string | null) {
  return date ? `${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}` : '';
}

function SalaryChangeDialog({ open, onOpenChange, change, month }: {
  open: boolean; onOpenChange: (open: boolean) => void; change: SalaryChange | null; month: string;
}) {
  const ws = useWs();
  const { saveRecord } = useHrMutations();
  const [employeeId, setEmployeeId] = useState('');
  const [effectiveMonth, setEffectiveMonth] = useState(month);
  const [payMode, setPayMode] = useState<'fixed_monthly' | 'hourly'>('fixed_monthly');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    setEmployeeId(change?.employeeId ?? ws.employees.find(employee => employee.status === 'active')?.id ?? '');
    setEffectiveMonth(change?.effectiveMonth ?? month);
    setPayMode(change?.payMode ?? 'fixed_monthly');
    setAmount(change ? String(change.amount) : '');
    setNote(change?.note ?? '');
    setError('');
  }, [open, change, month, ws.employees]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!employeeId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(effectiveMonth) || amount === '' || !Number.isFinite(Number(amount)) || Number(amount) < 0) {
      setError('Izaberite zaposlenog i mesec i unesite ispravan iznos plate.');
      return;
    }
    const data: Record<string, unknown> = { employeeId, effectiveMonth, payMode, amount: Number(amount), note: note.trim() };
    if (change) { data.id = change.id; data.version = change.version; }
    saveRecord.mutate({ kind: 'salaryChanges', data }, {
      onSuccess: () => onOpenChange(false),
      onError: e => setError(errorMessage(e)),
    });
  };
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-md">
      <DialogHeader><DialogTitle>{change ? 'Izmena promene plate' : 'Nova promena plate'}</DialogTitle></DialogHeader>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Zaposleni">
          <SearchableSelect
            value={employeeId}
            onValueChange={setEmployeeId}
            placeholder="Izaberite zaposlenog"
            searchPlaceholder="Pretraži ime ili nadimak…"
            testId="select-salary-change-employee"
            options={ws.employees.filter(e => e.status === 'active' || e.id === employeeId).map(e => ({
              value: e.id,
              label: `${fullName(e)}${e.nickname ? ` · ${e.nickname}` : ''}`,
              searchText: `${fullName(e)} ${e.nickname ?? ''}`,
            }))}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Važi od meseca"><Input type="month" required value={effectiveMonth} onChange={e => setEffectiveMonth(e.target.value)} /></Field>
          <Field label="Način obračuna"><Select value={payMode} onValueChange={v => {
            const next = v as PayMode;
            setAmount(previous => convertPayAmount(previous, payMode, next));
            setPayMode(next);
          }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
            <SelectItem value="fixed_monthly">Mesečna plata</SelectItem><SelectItem value="hourly">Samo satnica</SelectItem>
          </SelectContent></Select></Field>
        </div>
        <Field label={payMode === 'fixed_monthly' ? `Mesečna plata (${ws.settings.currency})` : `Satnica (${ws.settings.currency}/h)`}
          hint={fmtHoursText(`${payMode === 'fixed_monthly' ? 'Satnica se računa kao plata ÷ 240 h (30 × 8).' : 'Direktno uneta satnica; mesečna osnovica se ne koristi.'} Promena modela automatski preračuna iznos po osnovi od 240 h; proverite pre čuvanja.`)}>
          <Input type="number" min={0} step="0.01" required value={amount} onChange={e => setAmount(e.target.value)} />
        </Field>
        <Field label="Napomena (opciono)"><Input value={note} maxLength={20000} onChange={e => setNote(e.target.value)} placeholder="Razlog ili interna napomena" /></Field>
        <p className="rounded-md bg-blue-50 px-3 py-2 text-xs text-blue-900">{fmtHoursText(`${payMode === 'fixed_monthly'
          ? 'Mesečna plata se preračunava po osnovi od 30 dana × 8 sati = 240 sati. Standardna smena traje 8,5 sati.'
          : 'Unosi se direktna satnica po satu; mesečna osnovica se ne koristi.'} Iznos važi od izabranog meseca i prenosi se dalje dok ne unesete novu promenu.`)}</p>
        {error && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>}
        <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button><Button type="submit" disabled={saveRecord.isPending}>Sačuvaj promenu</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

function PayrollRunDialog({ run, onClose }: { run: PayrollRun | null; onClose: () => void }) {
  return <Dialog open={Boolean(run)} onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] max-w-4xl overflow-y-auto">
      <DialogHeader><DialogTitle>Sačuvani obračun · {run?.month}</DialogTitle>
        <p className="text-xs text-muted-foreground">Sačuvano {run ? fmtDateTime(String(run.createdAt)) : ''}{run?.sequence ? ` · Verzija ${run.sequence}` : ''} · Ovo je nepromenljiva verzija procene.</p>
      </DialogHeader>
      {run && <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-[11px] uppercase text-muted-foreground"><tr>
            <th className="px-3 py-2 text-left">Zaposleni</th><th className="px-2 py-2 text-right">Odrađeno h</th><th className="px-2 py-2 text-right">Noćni</th><th className="px-2 py-2 text-right">Prekovremeni</th><th className="px-2 py-2 text-right">Manjak sati</th><th className="px-2 py-2 text-right">Nagrada</th><th className="px-2 py-2 text-right">Kazna</th><th className="px-2 py-2 text-right">Manjak robe</th><th className="px-2 py-2 text-right">Recka</th><th className="px-2 py-2 text-right">Izvršitelj</th><th className="px-2 py-2 text-right">Rate pozajmica</th><th className="px-2 py-2 text-right">Taksi prevoz</th><th className="px-2 py-2 text-right">Obrok · informativno</th><th className="px-2 py-2 text-right">Preko računa</th><th className="px-2 py-2 text-right">Akontacija</th><th className="px-2 py-2 text-right">Akontacija taksi</th><th className="px-2 py-2 text-right">Gotovina</th><th className="px-3 py-2 text-right">Procena zarade</th>
          </tr></thead><tbody className="divide-y">{run.rows.map(row => <tr key={row.employeeId}>
            <td className="px-3 py-2">{row.name}</td><td className="px-2 py-2 text-right tnum whitespace-nowrap">{fmtHours(row.actualHours)}</td>
            <td className="px-2 py-2 text-right tnum whitespace-nowrap">{fmtHours(row.nightHours)}
              {Number(row.payBreakdown?.nightPremium ?? 0) > 0 && <div className="text-[10px] font-normal text-muted-foreground">dodatak {fmtMoney(Number(row.payBreakdown?.nightPremium ?? 0), run.currency)}</div>}
            </td><td className="px-2 py-2 text-right tnum whitespace-nowrap">
              {row.overtimeHours > 0 ? <>
                {fmtHours(row.overtimeHours)}
                <div className="text-[10px] font-normal text-muted-foreground">
                  {row.payBreakdown?.overtimeBasePay == null
                    ? `bonus ${fmtMoney(Number(row.payBreakdown?.overtimePay ?? 0), run.currency)}`
                    : `rad ${fmtMoney(Number(row.payBreakdown.overtimeBasePay), run.currency)} · bonus ${fmtMoney(Number(row.payBreakdown.overtimePay ?? 0), run.currency)}`}
                </div>
              </> : '—'}
            </td>
            <td className="px-2 py-2 text-right tnum whitespace-nowrap">{payrollShortfallHours(row) > 0 ? fmtHours(payrollShortfallHours(row)) : '—'}</td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.bonus ?? 0, run.currency)}</td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.fine ?? 0, run.currency)}</td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.shortage ?? 0, run.currency)}</td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.reckaDeduction ?? 0, run.currency)}</td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.executorDeduction ?? 0, run.currency)}</td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.loanDeduction ?? 0, run.currency)}</td>
            <td className="px-2 py-2 text-right tnum">
              {fmtMoney(row.payBreakdown?.transportAllowance ?? 0, run.currency)}
              {row.payBreakdown?.transportRate != null && <div className="text-[10px] font-normal text-muted-foreground">
                {fmtNum(row.payBreakdown.transportEligibleDays ?? 0, 0)} × {fmtMoney(row.payBreakdown.transportRate, run.currency)}/vožnja
              </div>}
            </td>
            <td className="px-2 py-2 text-right tnum">
              {fmtMoney(row.payBreakdown?.mealAllowance ?? 0, run.currency)}
              <div className="text-[10px] font-normal text-muted-foreground">
                {fmtNum(row.payBreakdown?.mealDays ?? row.workDays, 0)} × {fmtMoney(row.payBreakdown?.mealRate ?? 0, run.currency)}
              </div>
            </td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.bankPayment ?? 0, run.currency)}
              {row.payBreakdown?.accountDate && <div className="text-[10px] text-muted-foreground">Datum: {paymentDateLabel(row.payBreakdown.accountDate)}</div>}
            </td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.advancePayment ?? 0, run.currency)}
              {row.payBreakdown?.advanceDate && <div className="text-[10px] text-muted-foreground">Datum: {paymentDateLabel(row.payBreakdown.advanceDate)}</div>}
            </td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.taxiAdvancePayment ?? 0, run.currency)}
              {row.payBreakdown?.taxiAdvanceDate && <div className="text-[10px] text-muted-foreground">Datum: {paymentDateLabel(row.payBreakdown.taxiAdvanceDate)}</div>}
            </td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.cashPayment ?? row.estimatedPay, run.currency)}
              <div className="text-[10px] text-muted-foreground">dato {row.payBreakdown?.actualCashPaid == null ? 'nije uneto' : fmtMoney(row.payBreakdown.actualCashPaid, run.currency)}</div>
              {row.payBreakdown?.actualCashPaidDate && <div className="text-[10px] text-muted-foreground">Datum: {paymentDateLabel(row.payBreakdown.actualCashPaidDate)}</div>}
              <div className="text-[10px] text-muted-foreground">prenos {row.payBreakdown?.cashCarryOut == null ? '—' : fmtMoney(row.payBreakdown.cashCarryOut, run.currency)}</div>
            </td>
            <td className="px-3 py-2 text-right tnum font-medium">{fmtMoney(row.estimatedPay, run.currency)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      <DialogFooter><Button onClick={onClose}>Zatvori</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

type PayrollRunDraft = {
  month: string;
  previous: PayrollRun | null;
  rows: HourRow[];
  currency: string;
};

const payrollComparisonMetrics = [
  { key: 'actualHours', label: 'Odrađeno sati', unit: 'hours' },
  { key: 'overtimeHours', label: 'Prekovremeni sati', unit: 'hours' },
  { key: 'shortfallHours', label: 'Manjak sati', unit: 'hours' },
  { key: 'estimatedPay', label: 'Procena zarade', unit: 'money' },
  { key: 'adjustments', label: 'Stavke korekcija', unit: 'money' },
  { key: 'reckaDeduction', label: 'Recka', unit: 'money' },
  { key: 'bankPayment', label: 'Preko računa', unit: 'money' },
  { key: 'advancePayment', label: 'Akontacija', unit: 'money' },
  { key: 'taxiAdvancePayment', label: 'Akontacija taksi', unit: 'money' },
  { key: 'actualCashPaid', label: 'Stvarno data gotovina', unit: 'money' },
] as const;

function comparisonValue(row: HourRow | undefined, key: typeof payrollComparisonMetrics[number]['key']) {
  if (!row) return null;
  if (key === 'shortfallHours') return payrollShortfallHours(row);
  if (key === 'actualHours' || key === 'overtimeHours' || key === 'estimatedPay') {
    return row[key] == null ? null : Number(row[key]);
  }
  const value = row.payBreakdown?.[key];
  return value == null ? null : Number(value);
}

function PayrollRunCompareDialog({ draft, saving, onClose, onConfirm }: {
  draft: PayrollRunDraft | null;
  saving: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const rows = useMemo(() => {
    if (!draft) return [];
    const previousByEmployee = new Map((draft.previous?.rows ?? []).map(row => [row.employeeId, row]));
    const nextByEmployee = new Map(draft.rows.map(row => [row.employeeId, row]));
    const employeeIds = [...new Set([...previousByEmployee.keys(), ...nextByEmployee.keys()])];
    return employeeIds.map(id => ({
      id,
      name: nextByEmployee.get(id)?.name ?? previousByEmployee.get(id)?.name ?? 'Zaposleni',
      previous: previousByEmployee.get(id),
      next: nextByEmployee.get(id),
    })).sort((a, b) => a.name.localeCompare(b.name, 'sr-Latn'));
  }, [draft]);
  const format = (value: number | null, unit: 'hours' | 'money', currency: string) =>
    value == null ? '—' : unit === 'money' ? fmtMoney(value, currency) : fmtHours(value);
  const totalsFor = (source: 'previous' | 'next', key: typeof payrollComparisonMetrics[number]['key']) => {
    const values = rows.map(row => comparisonValue(row[source], key));
    if (key === 'actualCashPaid' && !values.some(value => value != null)) return null;
    return values.reduce<number>((sum, value) => sum + Number(value ?? 0), 0);
  };

  return <Dialog open={Boolean(draft)} onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] max-w-6xl overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Pregled nove verzije · {draft?.month}</DialogTitle>
        <p className="text-xs text-muted-foreground">
          {draft?.previous
            ? `Poređenje sa sačuvanom verzijom ${draft.previous.sequence ?? 'prethodnom'} · ${fmtDateTime(String(draft.previous.createdAt))}.`
            : 'Još nema sačuvane verzije za ovaj mesec.'}
          {' '}Nova verzija koristi današnji obračun po dnevnom pragu od 8,5 sati. Prethodni snimak ostaje nepromenjen.
        </p>
      </DialogHeader>
      <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">
        Evidentirane uplate preko računa, akontacije, stvarno data gotovina i stavke korekcija ostaju u postojećim unosima i biće prikazane u novom snimku. Proverite prikazane razlike pre čuvanja.
      </div>
      {draft && <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[1150px] text-xs">
          <thead className="bg-muted/50 text-[10px] uppercase text-muted-foreground">
            <tr>
              <th className="sticky left-0 bg-muted/50 px-3 py-2 text-left">Zaposleni</th>
              {payrollComparisonMetrics.map(metric => <th key={metric.key} className="px-2 py-2 text-right">{metric.label}<div className="normal-case">staro → novo · razlika</div></th>)}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map(employee => <tr key={employee.id}>
              <td className="sticky left-0 bg-background px-3 py-2 font-medium">{employee.name}</td>
              {payrollComparisonMetrics.map(metric => {
                const previous = comparisonValue(employee.previous, metric.key);
                const next = comparisonValue(employee.next, metric.key);
                const delta = previous == null || next == null ? null : next - previous;
                return <td key={metric.key} className="whitespace-nowrap px-2 py-2 text-right tnum">
                  {format(previous, metric.unit, draft.currency)} → {format(next, metric.unit, draft.currency)}
                  <div className={delta == null || delta === 0 ? 'text-[10px] text-muted-foreground' : `text-[10px] ${delta > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {delta == null ? 'razlika —' : `razlika ${delta > 0 ? '+' : ''}${format(delta, metric.unit, draft.currency)}`}
                  </div>
                </td>;
              })}
            </tr>)}
            <tr className="bg-muted/30 font-semibold">
              <td className="sticky left-0 bg-muted/30 px-3 py-2">Ukupno</td>
              {payrollComparisonMetrics.map(metric => {
                const previous = totalsFor('previous', metric.key);
                const next = totalsFor('next', metric.key);
                const delta = previous == null || next == null ? null : next - previous;
                return <td key={metric.key} className="whitespace-nowrap px-2 py-2 text-right tnum">
                  {format(previous, metric.unit, draft.currency)} → {format(next, metric.unit, draft.currency)}
                  <div className="text-[10px] text-muted-foreground">{delta == null ? 'razlika —' : `razlika ${delta > 0 ? '+' : ''}${format(delta, metric.unit, draft.currency)}`}</div>
                </td>;
              })}
            </tr>
          </tbody>
        </table>
      </div>}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>Otkaži</Button>
        <Button type="button" onClick={onConfirm} disabled={saving} data-testid="button-confirm-payroll-version">
          {saving ? 'Čuvam…' : 'Sačuvaj novu verziju'}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function AdjDialog({ open, onOpenChange, adj, month, initialEmployeeId }: {
  open: boolean; onOpenChange: (o: boolean) => void; adj: Adjustment | null; month: string; initialEmployeeId: string;
}) {
  const ws = useWs();
  const { saveRecord } = useHrMutations();
  const [employeeId, setEmp] = useState('');
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [adjustmentType, setAdjustmentType] = useState<'bonus' | 'fine' | 'shortage' | 'executor' | 'recka' | 'other'>('other');
  const [m, setM] = useState(month);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) {
    const kind = adj?.adjustmentType ?? 'other';
    setEmp(adj?.employeeId ?? initialEmployeeId); setLabel(adj?.label ?? '');
    setAmount(adj ? String(kind === 'other' ? adj.amount : Math.abs(adj.amount)) : '');
    setAdjustmentType(kind); setM(adj?.month ?? month); setErr(null);
  } }, [open, adj, month, initialEmployeeId]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!employeeId || !label.trim() || amount === '' || Number.isNaN(Number(amount))) return setErr('Popunite zaposlenog, opis i iznos.');
    if (adjustmentType !== 'other' && Number(amount) < 0) return setErr('Unesite pozitivan iznos; vrsta korekcije određuje da li se dodaje ili oduzima.');
    const data: Record<string, unknown> = {
      employeeId, label: label.trim(), amount: Number(amount), adjustmentType, month: m,
      ...(adj?.distributionId ? { distributionId: adj.distributionId } : {}),
      ...(adj?.distributionHours != null ? { distributionHours: adj.distributionHours } : {}),
      ...(adj?.distributionSignature ? { distributionSignature: adj.distributionSignature } : {}),
    };
    if (adj) { data.id = adj.id; data.version = adj.version; }
    saveRecord.mutate({ kind: 'adjustments', data }, { onSuccess: () => onOpenChange(false), onError: (x) => setErr(errorMessage(x)) });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="font-display">{adj ? 'Izmena stavke obračuna' : 'Nova stavka obračuna'}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-3" data-testid="form-adjustment">
          <Field label="Zaposleni">
            <SearchableSelect
              value={employeeId}
              onValueChange={setEmp}
              placeholder="Izaberite zaposlenog"
              searchPlaceholder="Pretraži ime ili nadimak…"
              testId="select-adjustment-employee"
              inputTestId="input-search-adjustment-employee"
              options={ws.employees.filter((e) => e.status === 'active' || e.id === employeeId).map((e) => ({
                value: e.id,
                label: fullName(e),
                searchText: `${fullName(e)} ${e.nickname ?? ''}`,
              }))}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Vrsta stavke"><Select value={adjustmentType} onValueChange={v => setAdjustmentType(v as typeof adjustmentType)}><SelectTrigger data-testid="select-adjustment-type"><SelectValue /></SelectTrigger><SelectContent>
              <SelectItem value="bonus">Nagrada · uvećava</SelectItem><SelectItem value="fine">Kazna · umanjuje</SelectItem><SelectItem value="shortage">Manjak · umanjuje</SelectItem><SelectItem value="executor">Izvršitelj · umanjuje</SelectItem><SelectItem value="recka">Recka · umanjuje</SelectItem><SelectItem value="other">Ostala korekcija</SelectItem>
            </SelectContent></Select></Field>
            <Field label="Mesec"><Input type="month" value={m} onChange={(e) => setM(e.target.value)} data-testid="input-adjustment-month" /></Field>
            <Field label={`Iznos (${ws.settings.currency})`} hint={adjustmentType === 'other' ? 'Ostala korekcija može biti plus ili minus.' : 'Unesite iznos kao pozitivan broj.'} className="col-span-2"><Input type="number" step="0.01" min={adjustmentType === 'other' ? undefined : 0} value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="input-adjustment-amount" /></Field>
          </div>
          <Field label="Opis"><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="npr. Bonus za vikend, manjak inventara" data-testid="input-adjustment-label" /></Field>
          {err && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</div>}
          <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button><Button type="submit" disabled={saveRecord.isPending} data-testid="button-save-adjustment">Sačuvaj</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function workedHoursForDistribution(entry: ScheduleEntry): number {
  const intervals = entry.actualIntervals ?? [];
  const lastPunch = intervals.at(-1);
  const hasCompleteActual = Boolean(intervals.length && lastPunch?.end && lastPunch.endDate);
  if (hasCompleteActual) {
    const workedMinutes = intervals.reduce((total, interval) => {
      if (!interval.end || !interval.endDate) return total;
      const start = Date.parse(`${interval.startDate}T${interval.start}:00Z`);
      const end = Date.parse(`${interval.endDate}T${interval.end}:00Z`);
      return Number.isFinite(start) && Number.isFinite(end) && end > start ? total + (end - start) / 60_000 : total;
    }, 0);
    return workedMinutes / 60;
  }
  const hasLegacyActual = !intervals.length && Boolean(entry.actualStart && entry.actualEnd);
  const hasActual = hasCompleteActual || hasLegacyActual;
  const start = hasLegacyActual ? entry.actualStart : entry.plannedStart;
  const end = hasLegacyActual ? entry.actualEnd : entry.plannedEnd;
  if (!start || !end) return 0;
  const toMinutes = (time: string) => {
    const [hour, minute] = time.split(':').map(Number);
    return hour * 60 + minute;
  };
  const startMinutes = toMinutes(start);
  const endMinutes = toMinutes(end);
  let totalMinutes = endMinutes > startMinutes ? endMinutes - startMinutes : endMinutes + 1440 - startMinutes;
  if (hasLegacyActual && entry.actualEndDate && entry.actualEndDate !== entry.date) {
    const startStamp = Date.parse(`${entry.date}T${start}:00Z`);
    const endStamp = Date.parse(`${entry.actualEndDate}T${end}:00Z`);
    if (Number.isFinite(startStamp) && Number.isFinite(endStamp) && endStamp > startStamp) {
      totalMinutes = (endStamp - startStamp) / 60_000;
    }
  }
  if (!hasActual) totalMinutes += Number(entry.extraPlannedMinutes ?? 0) - Number(entry.reducedWorkMinutes ?? 0);
  return Math.max(0, totalMinutes / 60);
}

function ShortageDistributionDialog({ open, onOpenChange, month }: {
  open: boolean; onOpenChange: (open: boolean) => void; month: string;
}) {
  const ws = useWs();
  const schedule = useSchedule(month, open);
  const distribution = useShortageDistribution();
  const [totalAmount, setTotalAmount] = useState('');
  const [departmentIds, setDepartmentIds] = useState<string[]>([]);
  const [employeeIds, setEmployeeIds] = useState<string[]>([]);
  const [preview, setPreview] = useState<ShortageDistributionResult | null>(null);
  const [distributionId, setDistributionId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setTotalAmount('');
    setDepartmentIds([]);
    setEmployeeIds([]);
    setPreview(null);
    setDistributionId(crypto.randomUUID());
    setError('');
  }, [open, month]);

  const employeeWork = useMemo(() => {
    const hoursByEmployeeAndSector = new Map<string, Map<string, number>>();
    const employeeMap = new Map(ws.employees.map(employee => [employee.id, employee]));
    const shiftMap = new Map(ws.shiftTypes.map(shift => [shift.id, shift]));
    for (const entry of schedule.data ?? []) {
      if (!String(entry.date).startsWith(month) || shiftMap.get(entry.shiftTypeId)?.category !== 'work') continue;
      const employee = employeeMap.get(entry.employeeId);
      if (!employee) continue;
      const hours = workedHoursForDistribution(entry);
      if (hours <= 0) continue;
      const sectorId = entry.departmentId || employee.departmentId;
      if (!sectorId) continue;
      const sectorHours = hoursByEmployeeAndSector.get(entry.employeeId) ?? new Map<string, number>();
      sectorHours.set(sectorId, (sectorHours.get(sectorId) ?? 0) + hours);
      hoursByEmployeeAndSector.set(entry.employeeId, sectorHours);
    }
    return { hoursByEmployeeAndSector };
  }, [schedule.data, ws.employees, ws.shiftTypes, month]);

  const candidates = useMemo(() => {
    const selected = new Set(departmentIds);
    return ws.employees
      .map(employee => ({
        employee,
        hours: Number([...selected]
          .reduce((sum, id) => sum + (employeeWork.hoursByEmployeeAndSector.get(employee.id)?.get(id) ?? 0), 0)
          .toFixed(2)),
        sectors: ws.departments
          .filter(department => selected.has(department.id) &&
            (employeeWork.hoursByEmployeeAndSector.get(employee.id)?.get(department.id) ?? 0) > 0)
          .map(department => department.name),
      }))
      .filter(candidate => candidate.hours > 0)
      .sort((a, b) => fullName(a.employee).localeCompare(fullName(b.employee), 'sr-Latn'));
  }, [departmentIds, employeeWork, ws.employees, ws.departments]);
  const candidateKey = candidates.map(item => `${item.employee.id}:${item.hours}`).join('|');

  useEffect(() => {
    setEmployeeIds(candidates.filter(item => item.hours > 0).map(item => item.employee.id));
  }, [candidateKey]);

  const clearPreview = () => {
    setPreview(null);
    setError('');
  };
  const toggleDepartment = (id: string) => {
    clearPreview();
    setDepartmentIds(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
  };
  const toggleEmployee = (id: string) => {
    clearPreview();
    setEmployeeIds(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
  };
  const setAmount = (value: string) => {
    setTotalAmount(value);
    clearPreview();
  };
  const selectedEmployees = candidates.filter(item => employeeIds.includes(item.employee.id) && item.hours > 0);
  const requestPreview = () => {
    setError('');
    const amount = Number(totalAmount);
    if (!Number.isFinite(amount) || amount <= 0) return setError('Unesite ukupan manjak veći od nule.');
    if (!departmentIds.length) return setError('Izaberite najmanje jedan sektor.');
    if (!selectedEmployees.length) return setError('Izaberite najmanje jednog zaposlenog sa radnim satima u mesecu.');
    const requestId = distributionId || crypto.randomUUID();
    setDistributionId(requestId);
    distribution.mutate({
      data: {
        month,
        totalAmount: amount,
        departmentIds,
        employeeIds: selectedEmployees.map(item => item.employee.id),
        commit: false,
        distributionId: requestId,
      },
    }, {
      onSuccess: result => {
        setPreview(result);
      },
      onError: value => setError(errorMessage(value)),
    });
  };
  const confirmDistribution = () => {
    if (!preview || !distributionId) return;
    distribution.mutate({
      data: {
        month,
        totalAmount: Number(totalAmount),
        departmentIds,
        employeeIds: selectedEmployees.map(item => item.employee.id),
        commit: true,
        distributionId,
        previewSignature: preview.signature,
      },
    }, {
      onSuccess: result => {
        if (result.saved) onOpenChange(false);
      },
      onError: value => setError(errorMessage(value)),
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Raspodela robnog manjka</DialogTitle>
          <DialogDescription>
            Unesite ukupan iznos za {monthLabel(month)}. Raspodela se računa prema satima koje su izabrani zaposleni stvarno radili u izabranim sektorima.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label={`Ukupan robni manjak (${ws.settings.currency})`}>
            <Input type="number" min="0.01" step="0.01" value={totalAmount} onChange={event => setAmount(event.target.value)} data-testid="input-shortage-total" />
          </Field>
          <div>
            <div className="mb-2 text-xs font-medium">Sektori koji obuhvataju manjak</div>
            <div className="max-h-36 overflow-y-auto rounded-md border p-2">
              {ws.departments.length === 0 ? <p className="p-2 text-xs text-muted-foreground">Nema unetih sektora.</p> :
                ws.departments.map(department => (
                  <label key={department.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted/60">
                    <Checkbox checked={departmentIds.includes(department.id)} onCheckedChange={() => toggleDepartment(department.id)} />
                    <span>{department.name}</span>
                  </label>
                ))}
            </div>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="text-xs font-medium">Zaposleni koji će učestvovati</div>
              {candidates.length > 0 && <div className="flex gap-2">
                <button type="button" className="text-xs text-primary hover:underline" onClick={() => { clearPreview(); setEmployeeIds(candidates.filter(item => item.hours > 0).map(item => item.employee.id)); }}>Označi sve</button>
                <button type="button" className="text-xs text-primary hover:underline" onClick={() => { clearPreview(); setEmployeeIds([]); }}>Poništi izbor</button>
              </div>}
            </div>
            {!departmentIds.length ? <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">Prvo izaberite sektor.</p>
              : schedule.isLoading ? <p className="rounded-md border p-3 text-xs text-muted-foreground">Učitavam raspored za mesec…</p>
                : schedule.isError ? <p className="rounded-md border border-destructive/40 p-3 text-xs text-destructive">Raspored nije učitan. Zatvorite i ponovo otvorite prozor ili osvežite podatke.</p>
                  : candidates.length === 0 ? <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">Nema zaposlenih u izabranim sektorima.</p>
                    : <div className="max-h-64 overflow-y-auto rounded-md border">
                      {candidates.map(({ employee, hours, sectors }) => (
                        <label key={employee.id} className={`flex items-center gap-3 border-b p-2.5 text-sm last:border-b-0 ${hours > 0 ? 'cursor-pointer hover:bg-muted/50' : 'opacity-55'}`}>
                          <Checkbox checked={employeeIds.includes(employee.id)} disabled={hours <= 0}
                            onCheckedChange={() => toggleEmployee(employee.id)} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{fullName(employee)}{employee.nickname ? ` · ${employee.nickname}` : ''}</span>
                            <span className="block truncate text-[11px] text-muted-foreground">{sectors.join(', ') || ws.departments.find(item => item.id === employee.departmentId)?.name}</span>
                          </span>
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{fmtHours(hours)}{hours <= 0 ? ' · bez sati' : ''}</span>
                        </label>
                      ))}
                    </div>}
          </div>
          <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">
            U obračun ulaze samo radni sati u izabranim sektorima, prema stvarnom vremenu kada je uneto, inače prema planu. Primarni sektor sam po sebi ne uključuje zaposlenog; mora imati smenu u izabranom sektoru. Uključeni su i sati u sektorima sa dnevnicom. Odsustva i slobodni dani se ne računaju.
          </p>
          {preview && <div className="overflow-hidden rounded-md border">
            <div className="flex items-center justify-between bg-muted/50 px-3 py-2 text-xs font-semibold">
              <span>Pregled raspodele</span><span>{fmtMoney(preview.totalAmount, ws.settings.currency)} ukupno</span>
            </div>
            <div className="max-h-52 overflow-y-auto divide-y">
              {preview.allocations.map(item => <div key={item.employeeId} className="flex justify-between gap-3 px-3 py-2 text-xs">
                <span className="min-w-0 truncate">{item.employeeName} · {fmtHours(item.hours)}</span>
                <span className="shrink-0 font-semibold tabular-nums">{fmtMoney(item.amount, ws.settings.currency)}</span>
              </div>)}
            </div>
          </div>}
          {error && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={distribution.isPending}>Otkaži</Button>
            {!preview
              ? <Button type="button" onClick={requestPreview} disabled={distribution.isPending || schedule.isLoading || !departmentIds.length || !selectedEmployees.length}>
                {distribution.isPending ? 'Računam…' : 'Prikaži raspodelu'}
              </Button>
              : <Button type="button" onClick={confirmDistribution} disabled={distribution.isPending}>
                {distribution.isPending ? 'Upisujem…' : 'Potvrdi i upiši odbitke'}
              </Button>}
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function PayrollPage() {
  const ws = useWs();
  const [month, setMonth] = useState(currentMonth());
  const [calc, setCalc] = useState<HourRow | null>(null);
  const [bankAmounts, setBankAmounts] = useState<Record<string, string>>({});
  const [advanceAmounts, setAdvanceAmounts] = useState<Record<string, string>>({});
  const [taxiAdvanceAmounts, setTaxiAdvanceAmounts] = useState<Record<string, string>>({});
  const [cashAmounts, setCashAmounts] = useState<Record<string, string>>({});
  const [paymentDates, setPaymentDates] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Adjustment | null>(null);
  const [adjustmentEmployeeId, setAdjustmentEmployeeId] = useState('');
  const [salaryDialogOpen, setSalaryDialogOpen] = useState(false);
  const [shortageDistributionOpen, setShortageDistributionOpen] = useState(false);
  const [salaryEdit, setSalaryEdit] = useState<SalaryChange | null>(null);
  const [payrollRunPreview, setPayrollRunPreview] = useState<PayrollRun | null>(null);
  const [payrollRunDraft, setPayrollRunDraft] = useState<PayrollRunDraft | null>(null);
  const [pendingPayrollRun, setPendingPayrollRun] = useState<PayrollRun | null>(null);
  const [payrollReviewLoading, setPayrollReviewLoading] = useState(false);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const { deleteRecord, savePayrollRun, saveRecord } = useHrMutations();
  const { toast } = useToast();
  const owner = can.money(ws.role);
  const an = useAnalytics({ month });
  const adjs = useMemo(() => ws.adjustments.filter((a) => a.month === month), [ws.adjustments, month]);
  const empMap = useMemo(() => new Map(ws.employees.map((e) => [e.id, e])), [ws.employees]);
  const payrollRows = useMemo(() => {
    const query = normalizeSearchText(employeeSearch);
    return (an.data?.rows ?? []).filter((row) => {
      const employee = empMap.get(row.employeeId);
      return !query || normalizeSearchText(`${row.name} ${fullName(employee)} ${employee?.nickname ?? ''}`).includes(query);
    });
  }, [an.data?.rows, empMap, employeeSearch]);
  const salaryChanges = useMemo(() => [...ws.salaryChanges].sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth)), [ws.salaryChanges]);
  const payrollRuns = useMemo(() => [...ws.payrollRuns].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))), [ws.payrollRuns]);
  const payrollRunVersions = useMemo(() => {
    const byMonth = new Map<string, PayrollRun[]>();
    for (const run of payrollRuns) byMonth.set(run.month, [...(byMonth.get(run.month) ?? []), run]);
    const latest = new Map<string, PayrollRun>();
    const sequence = new Map<string, number>();
    for (const [runMonth, runs] of byMonth) {
      const chronological = [...runs].sort((a, b) =>
        String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id));
      latest.set(runMonth, chronological.at(-1)!);
      chronological.forEach((run, index) => sequence.set(run.id, run.sequence ?? index + 1));
    }
    return { latest, sequence };
  }, [payrollRuns]);
  const payments = useMemo(() => ws.payrollPayments.filter(p => p.month === month), [ws.payrollPayments, month]);
  const paymentFor = (employeeId: string) => payments.find(p => p.employeeId === employeeId);
  const bankFieldKey = (employeeId: string) => `${month}:${employeeId}`;
  const cashFieldKey = (employeeId: string) => `${month}:${employeeId}`;
  const paymentDateKey = (employeeId: string, field: 'accountDate' | 'advanceDate' | 'taxiAdvanceDate' | 'actualCashPaidDate') => `${month}:${employeeId}:${field}`;
  const paymentDateValue = (employeeId: string, field: 'accountDate' | 'advanceDate' | 'taxiAdvanceDate' | 'actualCashPaidDate', saved?: string | null) =>
    paymentDates[paymentDateKey(employeeId, field)] ?? saved?.slice(0, 10) ?? '';

  useEffect(() => {
    if (!pendingPayrollRun || month !== pendingPayrollRun.month) return;
    if (an.isError) {
      setPendingPayrollRun(null);
      toast({ title: 'Obračun nije osvežen', description: errorMessage(an.error), variant: 'destructive' });
      return;
    }
    if (an.isLoading || an.isFetching || !an.data || an.data.month !== pendingPayrollRun.month) return;
    setPayrollRunDraft({
      month: pendingPayrollRun.month,
      previous: pendingPayrollRun,
      rows: an.data.rows,
      currency: ws.settings.currency,
    });
    setPendingPayrollRun(null);
  }, [pendingPayrollRun, month, an.isError, an.error, an.isLoading, an.isFetching, an.data, ws.settings.currency, toast]);

  if (!owner) {
    return (
      <div>
        <PageHeader eyebrow="Plate" title="Procena zarada" />
        <EmptyBlock icon={<Lock className="h-5 w-5" />} title="Iznosi zarada su vidljivi samo vlasniku" text="Sate i dane po zaposlenom možete videti u Izveštajima i Rasporedu." />
      </div>
    );
  }
  const cur = ws.settings.currency;
  const openPayrollRunReview = async (previous?: PayrollRun | null) => {
    const requestedMonth = month;
    setPayrollReviewLoading(true);
    try {
      const refreshed = await an.refetch();
      if (month !== requestedMonth) return;
      if (refreshed.isError || !refreshed.data || refreshed.data.month !== requestedMonth) {
        toast({ title: 'Obračun nije osvežen', description: refreshed.error ? errorMessage(refreshed.error) : 'Ponovite pregled obračuna.', variant: 'destructive' });
        return;
      }
      setPayrollRunDraft({
        month: requestedMonth,
        previous: previous === undefined ? payrollRunVersions.latest.get(requestedMonth) ?? null : previous,
        rows: refreshed.data.rows,
        currency: cur,
      });
    } finally {
      setPayrollReviewLoading(false);
    }
  };
  const startPayrollRecalculation = (run: PayrollRun) => {
    if (run.month === month) {
      void openPayrollRunReview(run);
      return;
    }
    setPendingPayrollRun(run);
    setMonth(run.month);
  };
  const confirmPayrollRun = () => {
    if (!payrollRunDraft) return;
    savePayrollRun.mutate({
      data: { month: payrollRunDraft.month, basedOnRunId: payrollRunDraft.previous?.id ?? null },
    }, {
      onSuccess: run => {
        setPayrollRunDraft(null);
        setPayrollRunPreview(run);
      },
      onError: error => {
        setPayrollRunDraft(null);
        toast({ title: 'Nova verzija nije sačuvana', description: errorMessage(error), variant: 'destructive' });
      },
    });
  };
  const totalPay = an.data?.rows.reduce((s, r) => s + (r.estimatedPay ?? 0), 0) ?? 0;
  const totalAdj = adjs.reduce((s, a) => s + a.amount, 0);
  const totalBank = an.data?.rows.reduce((s, r) => s + (r.payBreakdown?.bankPayment ?? 0), 0) ?? 0;
  const totalCash = an.data?.rows.reduce((s, r) => s + (r.payBreakdown?.cashPayment ?? 0), 0) ?? 0;
  const totalAdvance = an.data?.rows.reduce((s, r) => s + (r.payBreakdown?.advancePayment ?? 0), 0) ?? 0;
  const totalTaxiAdvance = an.data?.rows.reduce((s, r) => s + (r.payBreakdown?.taxiAdvancePayment ?? 0), 0) ?? 0;
  const totalTransport = an.data?.rows.reduce((s, r) => s + (r.payBreakdown?.transportAllowance ?? 0), 0) ?? 0;
  const totalMeal = an.data?.rows.reduce((s, r) => s + (r.payBreakdown?.mealAllowance ?? 0), 0) ?? 0;
  const dailyWageRows = (an.data?.rows ?? []).flatMap(row =>
    (row.payBreakdown?.dailySectorWages ?? []).map(item => ({
      key: `${row.employeeId}:${item.departmentId}`,
      employeeId: row.employeeId,
      employeeName: row.name,
      ...item,
    })),
  );
  const totalDailySectorWages = dailyWageRows.reduce((sum, item) => sum + item.amount, 0);
  const totalLoanDeduction = an.data?.rows.reduce((s, r) => s + (r.payBreakdown?.loanDeduction ?? 0), 0) ?? 0;
  const totalOffDayPayout = an.data?.rows.reduce((s, r) => s + (r.payBreakdown?.offDayPayout ?? 0), 0) ?? 0;
  const totalOffDayDeduction = an.data?.rows.reduce((s, r) => s + (r.payBreakdown?.offDayDeduction ?? 0), 0) ?? 0;
  const monthlyPayOffDayRows = (an.data?.rows ?? []).filter(r => r.payBreakdown?.payMode?.startsWith('mesečna plata') === true);
  const hasMonthlyPayOffDayRows = monthlyPayOffDayRows.length > 0;
  const hasUnpaidMonthlyOffDayExcess = monthlyPayOffDayRows.some(r => r.offDayExcess > 0);
  const totalNetPay = an.data?.rows.reduce((s, r) => s + (r.payBreakdown?.netPay ?? r.estimatedPay ?? 0), 0) ?? 0;
  const reconciledCashRows = an.data?.rows.filter(r => r.payBreakdown?.actualCashPaid != null) ?? [];
  const totalActualCash = reconciledCashRows.reduce((sum, r) => sum + Number(r.payBreakdown?.actualCashPaid ?? 0), 0);
  const totalCarryOut = reconciledCashRows.reduce((sum, r) => sum + Number(r.payBreakdown?.cashCarryOut ?? 0), 0);
  const savePayment = (row: HourRow) => {
    const existing = paymentFor(row.employeeId);
    const fieldKey = bankFieldKey(row.employeeId);
    const raw = bankAmounts[fieldKey] ?? String(existing?.accountAmount ?? 0);
    const amount = Number(raw);
    const advanceRaw = advanceAmounts[fieldKey] ?? String(existing?.advanceAmount ?? 0);
    const advanceAmount = Number(advanceRaw);
    const taxiAdvanceRaw = taxiAdvanceAmounts[fieldKey] ?? String(existing?.taxiAdvanceAmount ?? 0);
    const taxiAdvanceAmount = Number(taxiAdvanceRaw);
    const cashRaw = cashAmounts[cashFieldKey(row.employeeId)] ?? (existing?.actualCashPaid == null ? '' : String(existing.actualCashPaid));
    const actualCashPaid = cashRaw.trim() === '' ? null : Number(cashRaw);
    const accountDate = paymentDateValue(row.employeeId, 'accountDate', existing?.accountDate);
    const advanceDate = paymentDateValue(row.employeeId, 'advanceDate', existing?.advanceDate);
    const taxiAdvanceDate = paymentDateValue(row.employeeId, 'taxiAdvanceDate', existing?.taxiAdvanceDate);
    const actualCashPaidDate = paymentDateValue(row.employeeId, 'actualCashPaidDate', existing?.actualCashPaidDate);
    const total = Number(row.payBreakdown?.netPay ?? row.estimatedPay ?? 0);
    const transportAllowance = Number(row.payBreakdown?.transportAllowance ?? 0);
    if (!Number.isFinite(amount) || amount < 0) {
      toast({ title: 'Unesite važeći iznos isplate preko računa.', variant: 'destructive' });
      return;
    }
    if (!Number.isFinite(advanceAmount) || advanceAmount < 0) {
      toast({ title: 'Unesite važeći iznos akontacije.', variant: 'destructive' });
      return;
    }
    if (!Number.isFinite(taxiAdvanceAmount) || taxiAdvanceAmount < 0) {
      toast({ title: 'Unesite važeći iznos akontacije za taksi.', variant: 'destructive' });
      return;
    }
    if (amount + advanceAmount > total) {
      toast({ title: 'Uplata preko računa i akontacija zajedno ne mogu biti veće od procene nakon odbitka rate pozajmice.', variant: 'destructive' });
      return;
    }
    if (amount + advanceAmount + taxiAdvanceAmount > total + transportAllowance) {
      toast({ title: 'Uplate i akontacije ne mogu biti veće od procene zarade i taksi prevoza.', variant: 'destructive' });
      return;
    }
    if (actualCashPaid !== null && (!Number.isFinite(actualCashPaid) || actualCashPaid < 0)) {
      toast({ title: 'Unesite važeći iznos stvarno date gotovine.', variant: 'destructive' });
      return;
    }
    const data: Record<string, unknown> = {
      employeeId: row.employeeId, month, accountAmount: amount, accountDate: accountDate || null,
      advanceAmount, advanceDate: advanceDate || null, taxiAdvanceAmount, taxiAdvanceDate: taxiAdvanceDate || null, actualCashPaid,
      actualCashPaidDate: actualCashPaidDate || null, note: '',
    };
    if (existing) { data.id = existing.id; data.version = existing.version; }
    saveRecord.mutate({ kind: 'payrollPayments', data }, {
      onSuccess: () => toast({ title: 'Isplate i prenos su sačuvani' }),
      onError: e => toast({ title: errorMessage(e), variant: 'destructive' }),
    });
  };
  const saveOffDayPolicy = (employeeId: string, policy: OffDayPolicy) => {
    const existing = ws.offDayResolutions.find(r => r.employeeId === employeeId && r.month === month);
    const data: Record<string, unknown> = { employeeId, month, policy };
    if (existing) { data.id = existing.id; data.version = existing.version; }
    saveRecord.mutate({ kind: 'offDayResolutions', data }, {
      onSuccess: () => toast({ title: 'Odluka o slobodnim danima je sačuvana' }),
      onError: e => toast({ title: errorMessage(e), variant: 'destructive' }),
    });
  };
  const openNewAdjustment = (employeeId = '') => {
    setEdit(null);
    setAdjustmentEmployeeId(employeeId);
    setOpen(true);
  };

  return (
    <div>
      <PageHeader eyebrow="Plate" title="Procena zarada" subtitle={`${monthLabel(month)}. Interna procena na osnovu ostvarenih sati i pravila; ne predstavlja zvanični obračun zarade niti poreski dokument.`}
        actions={<><MonthPicker value={month} onChange={setMonth} /><Button variant="outline" onClick={() => setShortageDistributionOpen(true)} data-testid="button-distribute-shortage">Raspodeli robni manjak</Button><Button variant="outline" onClick={() => void openPayrollRunReview()} disabled={savePayrollRun.isPending || payrollReviewLoading || an.isLoading || an.isFetching || !an.data} data-testid="button-save-payroll-run"><Calculator className="h-4 w-4 mr-1.5" />{payrollReviewLoading ? 'Osvežavam…' : 'Pregled i nova verzija'}</Button><Button onClick={() => openNewAdjustment()} data-testid="button-add-adjustment"><Plus className="h-4 w-4 mr-1.5" />Dodaj stavku obračuna</Button></>} />
        <div className="mb-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">{fmtHoursText('Mesečna osnovica se preračunava prema obračunskom fondu od 240 sati. Prekovremeni rad i manjak ispod 8,5 sati prebijaju se u neto iznos.')}</div>
      <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"><Info className="h-4 w-4 shrink-0" />Za zvaničan obračun plata i doprinosa konsultujte knjigovođu. Ovde su prikazane samo orijentacione vrednosti radi planiranja.</div>
      {an.isLoading ? <LoadingBlock /> : an.isError ? <ErrorBlock error={an.error} onRetry={() => an.refetch()} /> : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3 mb-4">
            <Stat label="Procena ukupno" value={fmtMoney(totalPay, cur)} testId="stat-total-pay" />
            <Stat label="Korekcije neto" value={fmtMoney(totalAdj, cur)} />
            <Stat label="Preko računa" value={fmtMoney(totalBank, cur)} />
            <Stat label="Akontacije" value={fmtMoney(totalAdvance, cur)} hint="Isplaćeno tokom meseca; odbija se od preostale isplate." />
            <Stat label="Akontacije za taksi" value={fmtMoney(totalTaxiAdvance, cur)} hint="Odbijaju se od gotovine za isplatu." />
            <Stat label="Prevoz (odvojeno)" value={fmtMoney(totalTransport, cur)} hint="Podešava se u profilu zaposlenog." />
             <Stat label="Obrok korišćen od firme" value={fmtMoney(totalMeal, cur)} hint="Informativna vrednost, nije isplata." />
              <Stat label="Gotovina za isplatu" value={fmtMoney(totalCash, cur)} hint="Zarada − preko računa − akontacije + prevoz + prethodni prenos" />
          </div>
        <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">
          Prenos, isplata ili odbitak slobodnih dana podešava se samo za zaposlene na mesečnoj plati. Kod satnice se primenjuje osnovna mesečna kvota, bez prenosa, isplate ili odbitka.
       </div>
       <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Stat label="Stvarno dato na ruke" value={reconciledCashRows.length ? fmtMoney(totalActualCash, cur) : '—'}
              hint={reconciledCashRows.length ? 'Prema unetim isplatama.' : 'Nema unetih isplata.'} />
            <Stat label="Prenos za sledeći mesec" value={reconciledCashRows.length ? fmtMoney(totalCarryOut, cur) : '—'}
              hint="Pozitivno: dug zaposlenom · negativno: preplata" />
            <Stat label="Rate pozajmica po planu" value={fmtMoney(totalLoanDeduction, cur)} />
              {hasMonthlyPayOffDayRows && <Stat label="Isplata neiskorišćenih slobodnih dana" value={fmtMoney(totalOffDayPayout, cur)} />}
              {hasMonthlyPayOffDayRows && <Stat label="Odbitak za višak slobodnih dana" value={fmtMoney(totalOffDayDeduction, cur)} />}
              <Stat label="Neto posle rata" value={fmtMoney(totalNetPay, cur)} hint="Pre uplata, akontacija i taksi prevoza" />
          </div>
           {ws.settings.extraOffDayPolicy === 'unpaid' && hasUnpaidMonthlyOffDayExcess && <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Dani preko kvote kod zaposlenih na mesečnoj plati su označeni kao neplaćeni, ali nisu automatski pretvoreni u novčani odbitak. Vlasnik treba da proveri iznos i unese ga kao korekciju.</div>}
           <div className="mb-4">
             <Panel title="Zaposleni u sektorima sa dnevnicom" bodyClass="p-0"
               actions={<span className="text-xs font-semibold text-orange-800">Ukupno: {fmtMoney(totalDailySectorWages, cur)}</span>}>
               <p className="border-b px-4 py-2 text-[11px] text-muted-foreground">Prikazani su zaposleni raspoređeni u sektorima sa dnevnicom tokom izabranog meseca. Iznosi su već uračunati u procenu zarade.</p>
               {dailyWageRows.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Nema zaposlenih sa smenama u sektorima sa dnevnicom za ovaj mesec.</p> : <div className="overflow-x-auto">
                 <table className="w-full text-sm">
                   <thead className="bg-muted/50 text-[11px] uppercase tracking-wider text-muted-foreground"><tr>
                     <th className="px-4 py-2 text-left">Zaposleni</th><th className="px-2 py-2 text-left">Sektor</th><th className="px-2 py-2 text-right">Dani</th><th className="px-2 py-2 text-left">Datumi</th><th className="px-2 py-2 text-right">Dnevnica / dan</th><th className="px-4 py-2 text-right">Ukupno</th>
                   </tr></thead>
                   <tbody className="divide-y">{dailyWageRows.map(item => <tr key={item.key} className="hover:bg-accent/30">
                     <td className="px-4 py-2 font-medium">{item.employeeName}</td><td className="px-2 py-2">{item.departmentName}</td><td className="px-2 py-2 text-right tnum">{fmtNum(item.days, 0)}</td>
                     <td className="px-2 py-2 text-xs text-muted-foreground">{item.dates.join(', ')}</td><td className="px-2 py-2 text-right tnum">{fmtMoney(item.dailyRate, cur)}</td><td className="px-4 py-2 text-right tnum font-semibold">{fmtMoney(item.amount, cur)}</td>
                   </tr>)}</tbody>
                 </table>
               </div>}
             </Panel>
           </div>
          <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
            <Panel title="Po zaposlenom" bodyClass="p-0">
              {an.data && an.data.rows.length === 0 ? <div className="p-4"><EmptyBlock title="Nema podataka za ovaj mesec" /></div> : (
                <>
                  <div className="border-b p-3">
                    <Input value={employeeSearch} onChange={(e) => setEmployeeSearch(e.target.value)} placeholder="Pretraži zaposlenog po imenu ili nadimku…" aria-label="Pretraži zaposlene u obračunu plata" data-testid="input-search-payroll-employees" />
                    <p className="mt-1 text-[10px] text-muted-foreground">Prikazani redovi se filtriraju; zbirni iznosi iznad obuhvataju sve zaposlene.</p>
                  </div>
                  {payrollRows.length === 0 ? <p className="p-4 text-center text-xs text-muted-foreground">Nema zaposlenih koji odgovaraju pretrazi.</p> : <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-[11px] uppercase tracking-wider text-muted-foreground"><tr>
                       <th className="px-4 py-2 text-left">Zaposleni</th><th className="px-2 py-2 text-right">Odrađeno h</th><th className="px-2 py-2 text-right">Noć. int. / ref.</th><th className="px-2 py-2 text-right">Prekov.</th><th className="px-2 py-2 text-right">Manjak sati</th><th className="px-2 py-2 text-right">Slob. / kvota</th><th className="px-2 py-2 text-right">Zarada · rata / neto</th><th className="px-2 py-2 text-right">Prevoz</th><th className="px-2 py-2 text-right">Obrok · info</th><th className="px-2 py-2 text-right">Preko računa</th><th className="px-2 py-2 text-right">Akontacija</th><th className="px-2 py-2 text-right">Akontacija taksi</th><th className="px-2 py-2 text-right">Gotovina za isplatu</th><th className="px-2 py-2 text-right">Stvarno dato</th><th className="px-2 py-2 text-right">Prenos dalje</th><th className="px-4 py-2" />
                    </tr></thead>
                    <tbody className="divide-y">
                      {payrollRows.map((r) => {
                        const savedPayment = paymentFor(r.employeeId);
                        const fieldKey = bankFieldKey(r.employeeId);
                        const value = bankAmounts[fieldKey] ?? String(savedPayment?.accountAmount ?? 0);
                        const advanceValue = advanceAmounts[fieldKey] ?? String(savedPayment?.advanceAmount ?? 0);
                        const taxiAdvanceValue = taxiAdvanceAmounts[fieldKey] ?? String(savedPayment?.taxiAdvanceAmount ?? 0);
                        const cashKey = cashFieldKey(r.employeeId);
                        const cashValue = cashAmounts[cashKey] ?? (savedPayment?.actualCashPaid == null ? '' : String(savedPayment.actualCashPaid));
                        const accountDate = paymentDateValue(r.employeeId, 'accountDate', savedPayment?.accountDate);
                        const advanceDate = paymentDateValue(r.employeeId, 'advanceDate', savedPayment?.advanceDate);
                        const taxiAdvanceDate = paymentDateValue(r.employeeId, 'taxiAdvanceDate', savedPayment?.taxiAdvanceDate);
                        const actualCashPaidDate = paymentDateValue(r.employeeId, 'actualCashPaidDate', savedPayment?.actualCashPaidDate);
                        const bank = Number(value);
                        const advance = Number(advanceValue);
                        const taxiAdvance = Number(taxiAdvanceValue);
                        const transport = Number(r.payBreakdown?.transportAllowance ?? 0);
                        const carryIn = Number(r.payBreakdown?.cashCarryIn ?? 0);
                        const currentBaseCash = Number(r.payBreakdown?.netPay ?? r.estimatedPay ?? 0) - (Number.isFinite(bank) ? bank : 0) - (Number.isFinite(advance) ? advance : 0) + transport - (Number.isFinite(taxiAdvance) ? taxiAdvance : 0);
                        const cashBeforeFloor = currentBaseCash + carryIn;
                        const cashDue = Math.max(0, cashBeforeFloor);
                        const parsedCash = cashValue.trim() === '' ? null : Number(cashValue);
                        const carryOut = parsedCash === null || !Number.isFinite(parsedCash)
                          ? r.payBreakdown?.cashCarryOut ?? null
                          : Math.round((cashBeforeFloor - parsedCash + Number.EPSILON) * 100) / 100;
                        const offDayDifference = r.offDayQuota - r.offDays;
                        const monthlyPay = r.payBreakdown?.payMode?.startsWith('mesečna plata') === true;
                        const fundDifference = monthlyFundDifference(r);
                        const employeeDepartmentId = empMap.get(r.employeeId)?.departmentId ?? r.departmentId;
                        const primaryDepartmentHasDailyRate = ws.departments.some(department =>
                          department.id === employeeDepartmentId && Number(department.dailyRate ?? 0) > 0,
                        );
                        const hasDailyWageSector = primaryDepartmentHasDailyRate || (r.payBreakdown?.dailySectorWages?.length ?? 0) > 0;
                        const offDayResolution = ws.offDayResolutions.find(item => item.employeeId === r.employeeId && item.month === month);
                        const offDayOptions: { value: OffDayPolicy; label: string }[] = offDayDifference > 0
                          ? [
                              { value: 'carry_unused', label: 'Preneti u sledeći mesec' },
                              ...(r.offDayPaymentEligible ? [{ value: 'pay_unused' as const, label: 'Isplatiti dan(e)' }] : []),
                            ]
                          : [
                              ...(r.offDayPaymentEligible ? [{ value: 'deduct_excess' as const, label: 'Odbiti od plate' }] : []),
                              { value: 'reduce_next_month', label: 'Smanjiti kvotu sledećeg meseca' },
                            ];
                        const globalDefault: OffDayPolicy | undefined = offDayDifference < 0 && ws.settings.extraOffDayPolicy === 'reduce_next_month'
                          ? 'reduce_next_month' : undefined;
                        const selectedOffDayPolicy = (offDayResolution?.policy as OffDayPolicy | undefined) ?? globalDefault;
                        const policyIsValid = selectedOffDayPolicy === 'pending' || offDayOptions.some(option => option.value === selectedOffDayPolicy);
                        const shownOffDayPolicy = policyIsValid ? selectedOffDayPolicy : undefined;
                        const offDayResolutionText = shownOffDayPolicy === 'carry_unused'
                          ? `${offDayDifference} dan(a) se prenosi u sledeći mesec.`
                          : shownOffDayPolicy === 'pay_unused'
                            ? `Isplata: ${fmtMoney(r.payBreakdown?.offDayPayout ?? 0, cur)}`
                            : shownOffDayPolicy === 'deduct_excess'
                              ? `Odbitak: ${fmtMoney(r.payBreakdown?.offDayDeduction ?? 0, cur)}`
                              : shownOffDayPolicy === 'reduce_next_month'
                                ? `Kvota sledećeg meseca se smanjuje za ${Math.abs(offDayDifference)} dan(a).`
                                : shownOffDayPolicy === 'pending'
                                  ? 'Bez prenosa i novčane korekcije.'
                                  : 'Izaberite postupak.';
                        return <tr key={r.employeeId} className="hover:bg-accent/30" data-testid={`row-pay-${r.employeeId}`}>
                            <td className="px-4 py-2 font-medium">{r.name}
                              <div><Button size="sm" variant="ghost" className="mt-1 h-6 px-1.5 text-[10px] text-primary" onClick={() => openNewAdjustment(r.employeeId)}
                                data-testid={`button-add-employee-adjustment-${r.employeeId}`}><Plus className="mr-1 h-3 w-3" />Dodaj stavku obračuna</Button></div>
                            {r.payBreakdown && <div className="hidden">
                              {fundDifference != null && <>{fundHoursDifferenceLabel(fundDifference)}: {fmtHours(Math.abs(fundDifference))} · </>}{r.overtimeHours > 0 ? `Prekovremeni rad ${fmtMoney(Math.max(0, r.overtimeHours) * Number(r.payBreakdown.hourlyRate ?? 0) + Number(r.payBreakdown.overtimePay ?? 0), cur)} · ` : ''}Nagrada {fmtMoney(r.payBreakdown.bonus, cur)} · Kazna {fmtMoney(r.payBreakdown.fine, cur)} · Manjak {fmtMoney(r.payBreakdown.shortage, cur)} · Recka {fmtMoney(r.payBreakdown.reckaDeduction ?? 0, cur)} · Izvršitelj {fmtMoney(r.payBreakdown.executorDeduction ?? 0, cur)}
                            </div>}
                          </td>
                          <td className="px-2 py-2 text-right tnum whitespace-nowrap">{fmtHours(r.actualHours)}
                            {monthlyPay && <div className="text-[10px] font-normal text-muted-foreground">fond {fmtHours(r.monthlyFundHours)}</div>}
                          </td>
                          <td className="px-2 py-2 text-right tnum whitespace-nowrap" title={`Interno ${ws.settings.nightStart}–${ws.settings.nightEnd}; referentno ${ws.settings.legalNightStart}–${ws.settings.legalNightEnd}`}>{fmtHours(r.nightHours)} / {fmtHours(r.legalNightHours)}
                            {Number(r.payBreakdown?.nightPremium ?? 0) > 0 && <div className="text-[10px] font-normal text-muted-foreground">dodatak {fmtMoney(r.payBreakdown?.nightPremium, cur)}</div>}
                          </td>
                           <td className="px-2 py-2 text-right tnum">
                              {r.overtimeHours > 0 ? fmtHours(r.overtimeHours) : '—'}
                              {r.overtimeHours > 0 && (Number(r.payBreakdown?.overtimeBasePay ?? 0) > 0 || Number(r.payBreakdown?.overtimePay ?? 0) > 0) && <div className="text-[10px] font-normal text-muted-foreground">
                                rad {fmtMoney(r.payBreakdown?.overtimeBasePay ?? 0, cur)} · bonus {fmtMoney(r.payBreakdown?.overtimePay, cur)}
                             </div>}
                          </td>
                            <td className="px-2 py-2 text-right tnum whitespace-nowrap">{payrollShortfallHours(r) > 0 ? fmtHours(payrollShortfallHours(r)) : '—'}
                              {Number(r.payBreakdown?.hoursAdjustment ?? 0) < 0 && <div className="text-[10px] font-normal text-muted-foreground">odbitak {fmtMoney(r.payBreakdown?.hoursAdjustment, cur)}</div>}
                            </td>
                           <td className="min-w-48 px-2 py-2 text-right tnum" title={r.offDayExcess ? `${r.offDayExcess} dana preko kvote` : undefined}>
                             {fmtNum(r.offDays, 0)} / {fmtNum(r.offDayQuota, 0)}{r.offDayExcess > 0 && <span className="ml-1 text-amber-700">(+{r.offDayExcess})</span>}
                              {offDayDifference !== 0 && monthlyPay && !hasDailyWageSector && <div className="mt-1 space-y-1 text-left">
                               <Select value={shownOffDayPolicy ?? ''} onValueChange={value => saveOffDayPolicy(r.employeeId, value as OffDayPolicy)} disabled={saveRecord.isPending}>
                                 <SelectTrigger className="h-8 text-[11px]" aria-label={`Postupak za slobodne dane: ${r.name}`} data-testid={`select-offday-policy-${r.employeeId}`}><SelectValue placeholder="Izaberite postupak" /></SelectTrigger>
                                 <SelectContent>
                                   <SelectItem value="pending">Bez odluke / bez korekcije</SelectItem>
                                   {offDayOptions.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                                 </SelectContent>
                               </Select>
                               <div className="text-[10px] font-normal leading-tight text-muted-foreground">{offDayResolutionText}</div>
                             </div>}
                           </td>
                          <td className="px-2 py-2 text-right tnum font-semibold">
                            {fmtMoney(r.estimatedPay, cur)}
                            <div className={`text-[10px] font-normal ${Number(r.payBreakdown?.loanDeduction ?? 0) > Number(r.estimatedPay ?? 0) ? 'text-amber-700' : 'text-muted-foreground'}`}>
                              rata po planu {fmtMoney(r.payBreakdown?.loanDeduction ?? 0, cur)} · neto {fmtMoney(r.payBreakdown?.netPay ?? r.estimatedPay ?? 0, cur)}
                            </div>
                            {!!r.payBreakdown?.dailySectorWages?.length && <div className="text-[10px] font-normal text-orange-800">
                              Dnevnice {r.payBreakdown.dailySectorWages.map(item => `${item.departmentName}: ${item.days} × ${fmtMoney(item.dailyRate, cur)}`).join(' · ')} · ukupno {fmtMoney(r.payBreakdown.dailySectorWageTotal, cur)}
                            </div>}
                          </td>
                          <td className="px-2 py-2 text-right tnum">
                            {fmtMoney(transport, cur)}
                            {r.payBreakdown && <div className="text-[10px] text-muted-foreground">
                              {fmtNum(r.payBreakdown.transportEligibleDays ?? 0, 0)} × {fmtMoney(r.payBreakdown.transportRate ?? 0, cur)}/vožnja
                            </div>}
                          </td>
                          <td className="px-2 py-2 text-right tnum">
                            {fmtMoney(r.payBreakdown?.mealAllowance ?? 0, cur)}
                            {r.payBreakdown && <div className="text-[10px] text-muted-foreground">
                              {fmtNum(r.payBreakdown.mealDays ?? r.workDays, 0)} dana · informativno
                            </div>}
                          </td>
                          <td className="px-2 py-2 text-right">
                             <div className="ml-auto flex min-w-36 flex-col items-end gap-1">
                               <Input aria-label={`Isplata preko računa za ${r.name}`} className="h-8 w-32 text-right tnum" type="number" min={0} step="0.01" value={value}
                                onChange={e => setBankAmounts(prev => ({ ...prev, [fieldKey]: e.target.value }))} />
                               <label className="flex w-32 flex-col gap-0.5 text-left text-[10px] text-muted-foreground">Datum uplate
                                 <DateInput aria-label={`Datum uplate preko računa za ${r.name}`} className="h-8 w-32 px-1.5 text-xs" value={accountDate}
                                    onChange={value => setPaymentDates(prev => ({ ...prev, [paymentDateKey(r.employeeId, 'accountDate')]: value }))} data-testid={`input-bank-payment-date-${r.employeeId}`} />
                               </label>
                            </div>
                          </td>
                          <td className="px-2 py-2 text-right">
                             <div className="ml-auto flex min-w-36 flex-col items-end gap-1">
                               <Input aria-label={`Akontacija isplaćena tokom meseca za ${r.name}`} className="h-8 w-32 text-right tnum" type="number" min={0} step="0.01" value={advanceValue}
                                 onChange={e => setAdvanceAmounts(prev => ({ ...prev, [fieldKey]: e.target.value }))} />
                               <label className="flex w-32 flex-col gap-0.5 text-left text-[10px] text-muted-foreground">Datum akontacije
                                 <DateInput aria-label={`Datum akontacije za ${r.name}`} className="h-8 w-32 px-1.5 text-xs" value={advanceDate}
                                    onChange={value => setPaymentDates(prev => ({ ...prev, [paymentDateKey(r.employeeId, 'advanceDate')]: value }))} data-testid={`input-advance-payment-date-${r.employeeId}`} />
                               </label>
                             </div>
                          </td>
                           <td className="px-2 py-2 text-right">
                              <div className="ml-auto flex min-w-36 flex-col items-end gap-1">
                                <Input aria-label={`Akontacija za taksi za ${r.name}`} className="h-8 w-32 text-right tnum" type="number" min={0} step="0.01" value={taxiAdvanceValue}
                                  onChange={e => setTaxiAdvanceAmounts(prev => ({ ...prev, [fieldKey]: e.target.value }))} />
                                <label className="flex w-32 flex-col gap-0.5 text-left text-[10px] text-muted-foreground">Datum akontacije taksi
                                  <DateInput aria-label={`Datum akontacije za taksi za ${r.name}`} className="h-8 w-32 px-1.5 text-xs" value={taxiAdvanceDate}
                                     onChange={value => setPaymentDates(prev => ({ ...prev, [paymentDateKey(r.employeeId, 'taxiAdvanceDate')]: value }))} data-testid={`input-taxi-advance-payment-date-${r.employeeId}`} />
                                </label>
                              </div>
                           </td>
                          <td className="px-2 py-2 text-right tnum font-semibold">
                            {fmtMoney(cashDue, cur)}
                            <div className="text-[10px] font-normal text-muted-foreground">prenos {fmtMoney(carryIn, cur)}</div>
                          </td>
                          <td className="px-2 py-2 text-right">
                             <div className="ml-auto flex min-w-44 items-end justify-end gap-1">
                               <div className="flex min-w-36 flex-col items-end gap-1">
                                 <Input aria-label={`Stvarno data gotovina za ${r.name}`} className="h-8 w-32 text-right tnum" type="number" min={0} step="0.01" value={cashValue}
                                   onChange={e => setCashAmounts(prev => ({ ...prev, [cashKey]: e.target.value }))} placeholder="Unesite iznos" />
                                 <label className="flex w-32 flex-col gap-0.5 text-left text-[10px] text-muted-foreground">Datum isplate
                                    <DateInput aria-label={`Datum stvarne isplate u gotovini za ${r.name}`} className="h-8 w-32 px-1.5 text-xs" value={actualCashPaidDate}
                                      onChange={value => setPaymentDates(prev => ({ ...prev, [paymentDateKey(r.employeeId, 'actualCashPaidDate')]: value }))} data-testid={`input-cash-payment-date-${r.employeeId}`} />
                                 </label>
                               </div>
                               <Button size="icon" variant="outline" className="mb-0.5 h-8 w-8 shrink-0" aria-label={`Sačuvaj isplate za ${r.name}`} title="Sačuvaj iznose i datume isplata" disabled={saveRecord.isPending}
                                 onClick={() => savePayment(r)}><Save className="h-3.5 w-3.5" /></Button>
                            </div>
                          </td>
                          <td className={`px-2 py-2 text-right tnum font-semibold ${carryOut != null && carryOut !== 0 ? carryOut > 0 ? 'text-amber-700' : 'text-blue-700' : 'text-muted-foreground'}`}>
                            {carryOut == null ? 'Nije uneto' : fmtMoney(carryOut, cur)}
                          </td>
                          <td className="px-4 py-2 text-right"><Button size="sm" variant="ghost" className="h-7 text-primary" onClick={() => setCalc(r)} data-testid={`button-calc-${r.employeeId}`}><Calculator className="h-3.5 w-3.5 mr-1" />Obračunski list</Button></td>
                        </tr>;
                      })}
                    </tbody>
                  </table>
                  </div>}
                </>
              )}
            </Panel>
            <Panel title={`Nagrade, kazne i odbici · ${monthLabel(month)}`} bodyClass="p-0">
              {adjs.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Nema unetih nagrada, kazni, odbitaka ni drugih stavki za ovaj mesec.</p> : (
                <ul className="divide-y">{adjs.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 px-4 py-2 text-xs" data-testid={`row-adjustment-${a.id}`}>
                    <div className="flex-1 min-w-0"><div className="font-medium truncate">{fullName(empMap.get(a.employeeId))}</div><div className="text-muted-foreground truncate">{({ bonus: 'Nagrada', fine: 'Kazna', shortage: 'Manjak', executor: 'Izvršitelj', recka: 'Recka', other: 'Ostalo' } as Record<string, string>)[a.adjustmentType ?? 'other']} · {a.label}</div></div>
                    <span className={`tnum font-semibold ${a.amount < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{a.amount > 0 ? '+' : ''}{fmtMoney(a.amount, cur)}</span>
                    <Button size="sm" variant="outline" className="h-7 shrink-0 px-2 text-[11px]" aria-label={`Ispravi stavku: ${a.label}`} title="Ispravi stavku obračuna" onClick={() => { setEdit(a); setOpen(true); }} data-testid={`button-edit-adjustment-${a.id}`}><Pencil className="mr-1 h-3 w-3" />Ispravi</Button>
                    <ConfirmButton title="Obrisati korekciju?" description={a.label} onConfirm={() => deleteRecord.mutate({ kind: 'adjustments', id: a.id })}
                      trigger={(o) => <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0 hover:text-destructive" aria-label={`Obriši stavku: ${a.label}`} title="Obriši stavku obračuna" onClick={o} data-testid={`button-delete-adjustment-${a.id}`}><Trash2 className="h-3 w-3" /></Button>} />
                  </li>
                ))}</ul>
              )}
            </Panel>
          </div>
          <div className="mt-4">
            <LoanManager month={month} loans={ws.employeeLoans ?? []} employees={ws.employees}
              rows={an.data?.rows ?? []} currency={cur} />
          </div>
          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <Panel title="Istorija promena plata" bodyClass="p-0" actions={<Button size="sm" variant="outline" onClick={() => { setSalaryEdit(null); setSalaryDialogOpen(true); }} data-testid="button-add-salary-change"><Plus className="mr-1 h-3.5 w-3.5" />Promena plate</Button>}>
              {salaryChanges.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Još nema unetih promena. Prva promena određuje iznos od izabranog meseca nadalje; prethodni meseci koriste postojeći ugovor ili podatke profila.</p> : (
                <ul className="divide-y">{salaryChanges.map(change => <li key={change.id} className="flex items-center gap-2 px-4 py-2.5 text-xs" data-testid={`row-salary-change-${change.id}`}>
                  <div className="min-w-0 flex-1"><div className="truncate font-medium">{fullName(empMap.get(change.employeeId))} · od {monthLabel(change.effectiveMonth)}</div>
                    <div className="truncate text-muted-foreground">{fmtHoursText(change.payMode === 'fixed_monthly' ? 'Mesečna plata · satnica = plata / 240 h' : 'Samo satnica · direktno unet iznos')}{change.note ? ` · ${change.note}` : ''}</div></div>
                  <span className="tnum whitespace-nowrap font-semibold">{fmtMoney(change.amount, cur)}</span>
                  <Button size="icon" variant="ghost" className="h-7 w-7" title="Izmeni" onClick={() => { setSalaryEdit(change); setSalaryDialogOpen(true); }}><Pencil className="h-3 w-3" /></Button>
                  <ConfirmButton title="Obrisati promenu plate?" description={`${fullName(empMap.get(change.employeeId))} · ${monthLabel(change.effectiveMonth)}`} onConfirm={() => deleteRecord.mutate({ kind: 'salaryChanges', id: change.id })}
                    trigger={openConfirm => <Button size="icon" variant="ghost" className="h-7 w-7 hover:text-destructive" onClick={openConfirm} title="Obriši"><Trash2 className="h-3 w-3" /></Button>} />
                </li>)}</ul>
              )}
            </Panel>
            <Panel title="Sačuvani obračuni" bodyClass="p-0">
              {payrollRuns.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Ovde će biti arhiviran obračun nakon pregleda razlika. Svaka nova verzija čuva se odvojeno i ne menja prethodni snimak.</p> : (
                <ul className="divide-y">{payrollRuns.map(run => <li key={run.id} className="flex items-center gap-3 px-4 py-2.5 text-xs">
                   <div className="min-w-0 flex-1"><div className="font-medium">{monthLabel(run.month)} · Verzija {payrollRunVersions.sequence.get(run.id) ?? '—'}</div><div className="text-muted-foreground">Sačuvano {fmtDateTime(String(run.createdAt))}</div></div>
                  <span className="tnum font-semibold">{fmtMoney(run.totals.estimatedPay, run.currency)}</span>
                  <Button size="sm" variant="outline" onClick={() => setPayrollRunPreview(run)}>Pregled</Button>
                  {payrollRunVersions.latest.get(run.month)?.id === run.id && <Button size="sm" onClick={() => startPayrollRecalculation(run)} disabled={an.isFetching || payrollReviewLoading || savePayrollRun.isPending} data-testid={`button-recalculate-payroll-${run.month}`}>Nova verzija</Button>}
                </li>)}</ul>
              )}
            </Panel>
          </div>
          {an.data?.rules && <p className="mt-4 text-[11px] text-muted-foreground whitespace-pre-wrap">Pravila: {an.data.rules}</p>}
        </>
      )}
      <CalcDialog
        row={calc}
        onClose={() => setCalc(null)}
        currency={cur}
        showMoney
        period={month}
        monthlyOffDayQuota={ws.settings.monthlyOffDayQuota}
        employee={calc ? (() => {
          const e = ws.employees.find((item) => item.id === calc.employeeId);
          return e ? {
            nickname: e.nickname,
            department: ws.departments.find((d) => d.id === e.departmentId)?.name,
            position: ws.positions.find((p) => p.id === e.positionId)?.name,
            hiredAt: e.hiredAt,
            contractType: e.contractType,
            monthlyHours: e.monthlyHours,
          } : undefined;
        })() : undefined}
        adjustments={adjs.filter((a) => a.employeeId === calc?.employeeId).map((a) => ({ id: a.id, label: a.label, amount: a.amount, adjustmentType: a.adjustmentType ?? 'other' }))}
      />
      <AdjDialog open={open} onOpenChange={setOpen} adj={edit} month={month} initialEmployeeId={adjustmentEmployeeId} />
      <ShortageDistributionDialog open={shortageDistributionOpen} onOpenChange={setShortageDistributionOpen} month={month} />
      <SalaryChangeDialog open={salaryDialogOpen} onOpenChange={setSalaryDialogOpen} change={salaryEdit} month={month} />
      <PayrollRunDialog run={payrollRunPreview} onClose={() => setPayrollRunPreview(null)} />
      <PayrollRunCompareDialog draft={payrollRunDraft} saving={savePayrollRun.isPending} onClose={() => setPayrollRunDraft(null)} onConfirm={confirmPayrollRun} />
    </div>
  );
}
