import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Plus, Trash2, Pencil, Lock, Info, Calculator, Save } from 'lucide-react';
import type { Adjustment, HourRow, PayrollRun, SalaryChange, TransportChange } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWs } from '@/components/app-shell';
import { PageHeader, Panel, MonthPicker, LoadingBlock, ErrorBlock, EmptyBlock, Stat, ConfirmButton, Field } from '@/components/common';
import { CalcDialog } from '@/components/calc-drilldown';
import { useAnalytics, useHrMutations } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { can, convertPayAmount, currentMonth, errorMessage, fmtDateTime, fmtMoney, fmtNum, fullName, monthLabel, num, type PayMode } from '@/lib/hr';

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
    setEmployeeId(change?.employeeId ?? ws.employees[0]?.id ?? '');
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
        <Field label="Zaposleni"><Select value={employeeId} onValueChange={setEmployeeId}><SelectTrigger><SelectValue placeholder="Izaberite zaposlenog" /></SelectTrigger>
          <SelectContent>{ws.employees.map(e => <SelectItem key={e.id} value={e.id}>{fullName(e)} · „{e.nickname}“</SelectItem>)}</SelectContent></Select></Field>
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
          hint={`${payMode === 'fixed_monthly' ? 'Satnica za dodatke se računa kao plata ÷ 221 h (26 × 8,5 h).' : 'Direktno uneta satnica; mesečna osnovica se ne koristi.'} Promena modela automatski preračuna iznos po osnovi od 221 h; proverite pre čuvanja.`}>
          <Input type="number" min={0} step="0.01" required value={amount} onChange={e => setAmount(e.target.value)} />
        </Field>
        <Field label="Napomena (opciono)"><Input value={note} maxLength={20000} onChange={e => setNote(e.target.value)} placeholder="Razlog ili interna napomena" /></Field>
        <p className="rounded-md bg-blue-50 px-3 py-2 text-xs text-blue-900">{payMode === 'fixed_monthly'
          ? 'Mesečna plata pokriva 26 radnih dana i 4 plaćena slobodna dana. Satnica za dodatke računa se kao plata ÷ 221 h (26 × 8,5 h).'
          : 'Unosi se direktna satnica po satu; mesečna osnovica se ne koristi.'} Iznos važi od izabranog meseca i prenosi se dalje dok ne unesete novu promenu.</p>
        {error && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>}
        <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button><Button type="submit" disabled={saveRecord.isPending}>Sačuvaj promenu</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

function TransportChangeDialog({ open, onOpenChange, change, month, initialEmployeeId, initialAmount }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  change: TransportChange | null;
  month: string;
  initialEmployeeId: string;
  initialAmount: number;
}) {
  const ws = useWs();
  const { saveRecord } = useHrMutations();
  const [employeeId, setEmployeeId] = useState('');
  const [effectiveMonth, setEffectiveMonth] = useState(month);
  const [amount, setAmount] = useState('0');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    setEmployeeId(change?.employeeId ?? initialEmployeeId);
    setEffectiveMonth(change?.effectiveMonth ?? month);
    setAmount(String(change?.amount ?? initialAmount));
    setNote(change?.note ?? '');
    setError('');
  }, [open, change, month, initialEmployeeId, initialAmount]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!employeeId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(effectiveMonth) ||
      amount === '' || !Number.isFinite(Number(amount)) || Number(amount) < 0) {
      setError('Izaberite zaposlenog i mesec i unesite ispravan mesečni iznos prevoza.');
      return;
    }
    const data: Record<string, unknown> = {
      employeeId, effectiveMonth, amount: Number(amount), note: note.trim(),
    };
    if (change) { data.id = change.id; data.version = change.version; }
    saveRecord.mutate({ kind: 'transportChanges', data }, {
      onSuccess: () => onOpenChange(false),
      onError: e => setError(errorMessage(e)),
    });
  };
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-md">
      <DialogHeader><DialogTitle>{change ? 'Izmena iznosa za prevoz' : 'Mesečni iznos za prevoz'}</DialogTitle></DialogHeader>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Zaposleni"><Select value={employeeId} onValueChange={setEmployeeId}><SelectTrigger><SelectValue placeholder="Izaberite zaposlenog" /></SelectTrigger>
          <SelectContent>{ws.employees.map(e => <SelectItem key={e.id} value={e.id}>{fullName(e)} · „{e.nickname}“</SelectItem>)}</SelectContent></Select></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Važi od meseca"><Input type="month" required value={effectiveMonth} onChange={e => setEffectiveMonth(e.target.value)} /></Field>
          <Field label={`Mesečni prevoz (${ws.settings.currency})`}><Input type="number" min={0} step="0.01" required value={amount} onChange={e => setAmount(e.target.value)} /></Field>
        </div>
        <Field label="Napomena (opciono)"><Input value={note} maxLength={20000} onChange={e => setNote(e.target.value)} placeholder="Interna napomena" /></Field>
        <p className="rounded-md bg-blue-50 px-3 py-2 text-xs text-blue-900">
          Iznos se prikazuje odvojeno od zarade i dodaje uz gotovinsku isplatu. Važi od izabranog meseca i prenosi se dalje dok ne unesete novu promenu. Sačuvani raniji obračuni ostaju nepromenjeni.
        </p>
        {error && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>}
        <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button><Button type="submit" disabled={saveRecord.isPending}>Sačuvaj prevoz</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

function PayrollRunDialog({ run, onClose }: { run: PayrollRun | null; onClose: () => void }) {
  return <Dialog open={Boolean(run)} onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] max-w-4xl overflow-y-auto">
      <DialogHeader><DialogTitle>Sačuvani obračun · {run?.month}</DialogTitle>
        <p className="text-xs text-muted-foreground">Sačuvano {run ? fmtDateTime(String(run.createdAt)) : ''} · Ovo je nepromenljiva verzija procene.</p>
      </DialogHeader>
      {run && <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-[11px] uppercase text-muted-foreground"><tr>
            <th className="px-3 py-2 text-left">Zaposleni</th><th className="px-2 py-2 text-right">Sati</th><th className="px-2 py-2 text-right">Noćni</th><th className="px-2 py-2 text-right">Prekovremeni</th><th className="px-2 py-2 text-right">Korekcija sati</th><th className="px-2 py-2 text-right">Nagrada</th><th className="px-2 py-2 text-right">Kazna</th><th className="px-2 py-2 text-right">Manjak</th><th className="px-2 py-2 text-right">Prevoz</th><th className="px-2 py-2 text-right">Preko računa</th><th className="px-2 py-2 text-right">Gotovina</th><th className="px-3 py-2 text-right">Procena zarade</th>
          </tr></thead><tbody className="divide-y">{run.rows.map(row => <tr key={row.employeeId}>
            <td className="px-3 py-2">{row.name}</td><td className="px-2 py-2 text-right tnum">{fmtNum(row.actualHours)}</td>
            <td className="px-2 py-2 text-right tnum">{fmtNum(row.nightHours)}</td><td className="px-2 py-2 text-right tnum">{fmtNum(row.overtimeHours)}</td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.hoursAdjustment ?? 0, run.currency)}</td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.bonus ?? 0, run.currency)}</td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.fine ?? 0, run.currency)}</td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.shortage ?? 0, run.currency)}</td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.transportAllowance ?? 0, run.currency)}</td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.bankPayment ?? 0, run.currency)}</td>
            <td className="px-2 py-2 text-right tnum">{fmtMoney(row.payBreakdown?.cashPayment ?? row.estimatedPay, run.currency)}</td>
            <td className="px-3 py-2 text-right tnum font-medium">{fmtMoney(row.estimatedPay, run.currency)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      <DialogFooter><Button onClick={onClose}>Zatvori</Button></DialogFooter>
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
  const [adjustmentType, setAdjustmentType] = useState<'bonus' | 'fine' | 'shortage' | 'other'>('other');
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
    const data: Record<string, unknown> = { employeeId, label: label.trim(), amount: Number(amount), adjustmentType, month: m };
    if (adj) { data.id = adj.id; data.version = adj.version; }
    saveRecord.mutate({ kind: 'adjustments', data }, { onSuccess: () => onOpenChange(false), onError: (x) => setErr(errorMessage(x)) });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="font-display">{adj ? 'Izmena stavke obračuna' : 'Nagrada, kazna ili manjak'}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-3" data-testid="form-adjustment">
          <Field label="Zaposleni"><Select value={employeeId} onValueChange={setEmp}><SelectTrigger data-testid="select-adjustment-employee"><SelectValue placeholder="Izaberite" /></SelectTrigger>
            <SelectContent>{ws.employees.map((e) => <SelectItem key={e.id} value={e.id}>{fullName(e)}</SelectItem>)}</SelectContent></Select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Vrsta stavke"><Select value={adjustmentType} onValueChange={v => setAdjustmentType(v as typeof adjustmentType)}><SelectTrigger data-testid="select-adjustment-type"><SelectValue /></SelectTrigger><SelectContent>
              <SelectItem value="bonus">Nagrada · uvećava</SelectItem><SelectItem value="fine">Kazna · umanjuje</SelectItem><SelectItem value="shortage">Manjak · umanjuje</SelectItem><SelectItem value="other">Ostala korekcija</SelectItem>
            </SelectContent></Select></Field>
            <Field label="Mesec"><Input type="month" value={m} onChange={(e) => setM(e.target.value)} data-testid="input-adjustment-month" /></Field>
            <Field label={`Iznos (${ws.settings.currency})`} hint={adjustmentType === 'other' ? 'Ostala korekcija može biti plus ili minus.' : 'Unesite iznos kao pozitivan broj.'} className="col-span-2"><Input type="number" step="0.01" min={adjustmentType === 'other' ? undefined : 0} value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="input-adjustment-amount" /></Field>
          </div>
          <Field label="Opis"><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="npr. Bonus za vikend, akontacija" data-testid="input-adjustment-label" /></Field>
          {err && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</div>}
          <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button><Button type="submit" disabled={saveRecord.isPending} data-testid="button-save-adjustment">Sačuvaj</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function PayrollPage() {
  const ws = useWs();
  const [month, setMonth] = useState(currentMonth());
  const [calc, setCalc] = useState<HourRow | null>(null);
  const [bankAmounts, setBankAmounts] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Adjustment | null>(null);
  const [adjustmentEmployeeId, setAdjustmentEmployeeId] = useState('');
  const [salaryDialogOpen, setSalaryDialogOpen] = useState(false);
  const [salaryEdit, setSalaryEdit] = useState<SalaryChange | null>(null);
  const [transportDialogOpen, setTransportDialogOpen] = useState(false);
  const [transportEdit, setTransportEdit] = useState<TransportChange | null>(null);
  const [transportEmployeeId, setTransportEmployeeId] = useState('');
  const [transportInitialAmount, setTransportInitialAmount] = useState(0);
  const [payrollRunPreview, setPayrollRunPreview] = useState<PayrollRun | null>(null);
  const { deleteRecord, savePayrollRun, saveRecord } = useHrMutations();
  const { toast } = useToast();
  const owner = can.money(ws.role);
  const an = useAnalytics({ month });
  const adjs = useMemo(() => ws.adjustments.filter((a) => a.month === month), [ws.adjustments, month]);
  const empMap = useMemo(() => new Map(ws.employees.map((e) => [e.id, e])), [ws.employees]);
  const salaryChanges = useMemo(() => [...ws.salaryChanges].sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth)), [ws.salaryChanges]);
  const transportChanges = useMemo(() => [...ws.transportChanges].sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth)), [ws.transportChanges]);
  const payrollRuns = useMemo(() => [...ws.payrollRuns].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))), [ws.payrollRuns]);
  const payments = useMemo(() => ws.payrollPayments.filter(p => p.month === month), [ws.payrollPayments, month]);
  const paymentFor = (employeeId: string) => payments.find(p => p.employeeId === employeeId);
  const bankFieldKey = (employeeId: string) => `${month}:${employeeId}`;

  if (!owner) {
    return (
      <div>
        <PageHeader eyebrow="Plate" title="Procena zarada" />
        <EmptyBlock icon={<Lock className="h-5 w-5" />} title="Iznosi zarada su vidljivi samo vlasniku" text="Sate i dane po zaposlenom možete videti u Izveštajima i Rasporedu." />
      </div>
    );
  }
  const cur = ws.settings.currency;
  const totalPay = an.data?.rows.reduce((s, r) => s + (r.estimatedPay ?? 0), 0) ?? 0;
  const totalAdj = adjs.reduce((s, a) => s + a.amount, 0);
  const totalBank = an.data?.rows.reduce((s, r) => s + (r.payBreakdown?.bankPayment ?? 0), 0) ?? 0;
  const totalCash = an.data?.rows.reduce((s, r) => s + (r.payBreakdown?.cashPayment ?? 0), 0) ?? 0;
  const totalTransport = an.data?.rows.reduce((s, r) => s + (r.payBreakdown?.transportAllowance ?? 0), 0) ?? 0;
  const transportFor = (employeeId: string) => transportChanges.find(change => change.employeeId === employeeId && change.effectiveMonth <= month);
  const openTransportChange = (employeeId = '', selectedChange?: TransportChange) => {
    const change = selectedChange ?? transportChanges.find(item => item.employeeId === employeeId && item.effectiveMonth === month) ?? null;
    const current = employeeId ? transportFor(employeeId) : undefined;
    setTransportEdit(change);
    setTransportEmployeeId(employeeId);
    setTransportInitialAmount(change?.amount ?? current?.amount ?? 0);
    setTransportDialogOpen(true);
  };
  const saveAccountPayment = (row: HourRow) => {
    const existing = paymentFor(row.employeeId);
    const raw = bankAmounts[bankFieldKey(row.employeeId)] ?? String(existing?.accountAmount ?? 0);
    const amount = Number(raw);
    const total = Number(row.estimatedPay ?? 0);
    if (!Number.isFinite(amount) || amount < 0) {
      toast({ title: 'Unesite važeći iznos isplate preko računa.', variant: 'destructive' });
      return;
    }
    if (amount > total) {
      toast({ title: 'Iznos preko računa ne može biti veći od ukupne procene.', variant: 'destructive' });
      return;
    }
    const data: Record<string, unknown> = { employeeId: row.employeeId, month, accountAmount: amount, note: '' };
    if (existing) { data.id = existing.id; data.version = existing.version; }
    saveRecord.mutate({ kind: 'payrollPayments', data }, {
      onSuccess: () => toast({ title: 'Isplata preko računa sačuvana' }),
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
        actions={<><MonthPicker value={month} onChange={setMonth} /><Button variant="outline" onClick={() => savePayrollRun.mutate({ data: { month } }, { onSuccess: setPayrollRunPreview })} disabled={savePayrollRun.isPending} data-testid="button-save-payroll-run"><Calculator className="h-4 w-4 mr-1.5" />{savePayrollRun.isPending ? 'Čuvam…' : 'Sačuvaj obračun'}</Button><Button onClick={() => openNewAdjustment()} data-testid="button-add-adjustment"><Plus className="h-4 w-4 mr-1.5" />Nagrada / kazna / manjak</Button></>} />
       <div className="mb-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">Mesečna plata pokriva 26 radnih dana i 4 plaćena slobodna dana. Satnica za dodatke = mesečna plata ÷ 221 h (26 × 8,5 h). Kod mesečne plate ostvareni sati se porede sa ugovorenim mesečnim fondom; manjak umanjuje, a višak uvećava platu po toj satnici. Prekovremeni procenat prikazuje se posebno. Kod modela „Samo satnica“ koristi se direktno uneti iznos po satu.</div>
      <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"><Info className="h-4 w-4 shrink-0" />Za zvaničan obračun plata i doprinosa konsultujte knjigovođu. Ovde su prikazane samo orijentacione vrednosti radi planiranja.</div>
      {an.isLoading ? <LoadingBlock /> : an.isError ? <ErrorBlock error={an.error} onRetry={() => an.refetch()} /> : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3 mb-4">
            <Stat label="Procena ukupno" value={fmtMoney(totalPay, cur)} testId="stat-total-pay" />
            <Stat label="Korekcije neto" value={fmtMoney(totalAdj, cur)} hint={`${adjs.length} stavki`} />
            <Stat label="Preko računa" value={fmtMoney(totalBank, cur)} />
            <Stat label="Prevoz (odvojeno)" value={fmtMoney(totalTransport, cur)} />
            <Stat label="Za isplatu u gotovini" value={fmtMoney(totalCash, cur)} hint="Zarada − preko računa + prevoz" />
            <Stat label="Obračunato sati" value={fmtNum(num(an.data?.totals.actualHours))} />
            <Stat label="Noćni rad (interno / referentno)" value={`${fmtNum(num(an.data?.totals.nightHours))} / ${fmtNum(num(an.data?.totals.legalNightHours))} h`} hint={`${ws.settings.nightStart}–${ws.settings.nightEnd} / ${ws.settings.legalNightStart}–${ws.settings.legalNightEnd}`} />
            <Stat label="Slobodni / preko kvote" value={`${fmtNum(num(an.data?.totals.offDays), 0)} / ${fmtNum(num(an.data?.totals.offDayExcess), 0)}`} hint={`Kvota ${ws.settings.monthlyOffDayQuota} dana po zaposlenom`} />
          </div>
          {ws.settings.extraOffDayPolicy === 'unpaid' && num(an.data?.totals.offDayExcess) > 0 && <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Dani preko kvote su označeni kao neplaćeni, ali nisu automatski pretvoreni u novčani odbitak. Vlasnik treba da proveri iznos i unese ga kao korekciju.</div>}
          <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
            <Panel title="Po zaposlenom" bodyClass="p-0">
              {an.data && an.data.rows.length === 0 ? <div className="p-4"><EmptyBlock title="Nema podataka za ovaj mesec" /></div> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-[11px] uppercase tracking-wider text-muted-foreground"><tr>
                      <th className="px-4 py-2 text-left">Zaposleni</th><th className="px-2 py-2 text-right">Obračunato h</th><th className="px-2 py-2 text-right">Noć. int. / ref.</th><th className="px-2 py-2 text-right">Prekov.</th><th className="px-2 py-2 text-right">Slob. / kvota</th><th className="px-2 py-2 text-right">Zarada</th><th className="px-2 py-2 text-right">Prevoz</th><th className="px-2 py-2 text-right">Preko računa</th><th className="px-2 py-2 text-right">Za gotovinu</th><th className="px-4 py-2" />
                    </tr></thead>
                    <tbody className="divide-y">
                      {an.data?.rows.map((r) => {
                        const savedPayment = paymentFor(r.employeeId);
                        const fieldKey = bankFieldKey(r.employeeId);
                        const value = bankAmounts[fieldKey] ?? String(savedPayment?.accountAmount ?? 0);
                        const bank = Number(value);
                        const transport = Number(r.payBreakdown?.transportAllowance ?? 0);
                        const cash = Number(r.estimatedPay ?? 0) - (Number.isFinite(bank) ? bank : 0) + transport;
                        return <tr key={r.employeeId} className="hover:bg-accent/30" data-testid={`row-pay-${r.employeeId}`}>
                            <td className="px-4 py-2 font-medium">{r.name}
                              <div><Button size="sm" variant="ghost" className="mt-1 h-6 px-1.5 text-[10px] text-primary" onClick={() => openNewAdjustment(r.employeeId)}
                                data-testid={`button-add-employee-adjustment-${r.employeeId}`}><Plus className="mr-1 h-3 w-3" />Dodaj nagradu / kaznu / manjak</Button></div>
                            {r.payBreakdown && <div className="mt-0.5 text-[10px] font-normal text-muted-foreground">
                              Korekcija sati {fmtMoney(r.payBreakdown.hoursAdjustment ?? 0, cur)} · Nagrada {fmtMoney(r.payBreakdown.bonus, cur)} · Kazna {fmtMoney(r.payBreakdown.fine, cur)} · Manjak {fmtMoney(r.payBreakdown.shortage, cur)}
                            </div>}
                          </td>
                          <td className="px-2 py-2 text-right tnum">{fmtNum(r.actualHours)}</td>
                          <td className="px-2 py-2 text-right tnum" title={`Interno ${ws.settings.nightStart}–${ws.settings.nightEnd}; referentno ${ws.settings.legalNightStart}–${ws.settings.legalNightEnd}`}>{fmtNum(r.nightHours)} / {fmtNum(r.legalNightHours)}</td>
                          <td className="px-2 py-2 text-right tnum">{fmtNum(r.overtimeHours)}</td>
                          <td className="px-2 py-2 text-right tnum" title={r.offDayExcess ? `${r.offDayExcess} dana preko kvote` : undefined}>{fmtNum(r.offDays, 0)} / {fmtNum(r.offDayQuota, 0)}{r.offDayExcess > 0 && <span className="ml-1 text-amber-700">(+{r.offDayExcess})</span>}</td>
                          <td className="px-2 py-2 text-right tnum font-semibold">{fmtMoney(r.estimatedPay, cur)}</td>
                          <td className="px-2 py-2 text-right tnum">{fmtMoney(transport, cur)}</td>
                          <td className="px-2 py-2 text-right">
                            <div className="flex min-w-40 items-center justify-end gap-1">
                              <Input aria-label={`Isplata preko računa za ${r.name}`} className="h-8 w-28 text-right tnum" type="number" min={0} step="0.01" value={value}
                                onChange={e => setBankAmounts(prev => ({ ...prev, [fieldKey]: e.target.value }))} />
                              <Button size="icon" variant="outline" className="h-8 w-8 shrink-0" aria-label={`Sačuvaj isplatu za ${r.name}`} title="Sačuvaj isplatu preko računa" disabled={saveRecord.isPending}
                                onClick={() => saveAccountPayment(r)}><Save className="h-3.5 w-3.5" /></Button>
                            </div>
                          </td>
                          <td className={`px-2 py-2 text-right tnum font-semibold ${cash < 0 ? 'text-destructive' : ''}`}>
                            {fmtMoney(cash, cur)}
                          </td>
                          <td className="px-4 py-2 text-right"><Button size="sm" variant="ghost" className="h-7 text-primary" onClick={() => setCalc(r)} data-testid={`button-calc-${r.employeeId}`}><Calculator className="h-3.5 w-3.5 mr-1" />Obračunski list</Button></td>
                        </tr>;
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
            <Panel title={`Nagrade, kazne i manjkovi · ${monthLabel(month)}`} bodyClass="p-0">
              {adjs.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Nema unetih nagrada, kazni, manjkova ni drugih stavki za ovaj mesec.</p> : (
                <ul className="divide-y">{adjs.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 px-4 py-2 text-xs" data-testid={`row-adjustment-${a.id}`}>
                    <div className="flex-1 min-w-0"><div className="font-medium truncate">{fullName(empMap.get(a.employeeId))}</div><div className="text-muted-foreground truncate">{({ bonus: 'Nagrada', fine: 'Kazna', shortage: 'Manjak', other: 'Ostalo' } as Record<string, string>)[a.adjustmentType ?? 'other']} · {a.label}</div></div>
                    <span className={`tnum font-semibold ${a.amount < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{a.amount > 0 ? '+' : ''}{fmtMoney(a.amount, cur)}</span>
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => { setEdit(a); setOpen(true); }} data-testid={`button-edit-adjustment-${a.id}`}><Pencil className="h-3 w-3" /></Button>
                    <ConfirmButton title="Obrisati korekciju?" description={a.label} onConfirm={() => deleteRecord.mutate({ kind: 'adjustments', id: a.id })}
                      trigger={(o) => <Button size="icon" variant="ghost" className="h-7 w-7 hover:text-destructive" onClick={o} data-testid={`button-delete-adjustment-${a.id}`}><Trash2 className="h-3 w-3" /></Button>} />
                  </li>
                ))}</ul>
              )}
            </Panel>
          </div>
          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <Panel title="Istorija promena plata" bodyClass="p-0" actions={<Button size="sm" variant="outline" onClick={() => { setSalaryEdit(null); setSalaryDialogOpen(true); }} data-testid="button-add-salary-change"><Plus className="mr-1 h-3.5 w-3.5" />Promena plate</Button>}>
              {salaryChanges.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Još nema unetih promena. Prva promena određuje iznos od izabranog meseca nadalje; prethodni meseci koriste postojeći ugovor ili podatke profila.</p> : (
                <ul className="divide-y">{salaryChanges.map(change => <li key={change.id} className="flex items-center gap-2 px-4 py-2.5 text-xs" data-testid={`row-salary-change-${change.id}`}>
                  <div className="min-w-0 flex-1"><div className="truncate font-medium">{fullName(empMap.get(change.employeeId))} · od {monthLabel(change.effectiveMonth)}</div>
                    <div className="truncate text-muted-foreground">{change.payMode === 'fixed_monthly' ? 'Mesečna plata · satnica za dodatke = plata / 221 h' : 'Samo satnica · direktno unet iznos'}{change.note ? ` · ${change.note}` : ''}</div></div>
                  <span className="tnum whitespace-nowrap font-semibold">{fmtMoney(change.amount, cur)}</span>
                  <Button size="icon" variant="ghost" className="h-7 w-7" title="Izmeni" onClick={() => { setSalaryEdit(change); setSalaryDialogOpen(true); }}><Pencil className="h-3 w-3" /></Button>
                  <ConfirmButton title="Obrisati promenu plate?" description={`${fullName(empMap.get(change.employeeId))} · ${monthLabel(change.effectiveMonth)}`} onConfirm={() => deleteRecord.mutate({ kind: 'salaryChanges', id: change.id })}
                    trigger={openConfirm => <Button size="icon" variant="ghost" className="h-7 w-7 hover:text-destructive" onClick={openConfirm} title="Obriši"><Trash2 className="h-3 w-3" /></Button>} />
                </li>)}</ul>
              )}
            </Panel>
            <Panel title="Sačuvani obračuni" bodyClass="p-0">
              {payrollRuns.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Ovde će biti arhiviran obračun kada izaberete „Sačuvaj obračun“. Svako novo čuvanje pravi novu verziju i ne menja prethodnu.</p> : (
                <ul className="divide-y">{payrollRuns.map(run => <li key={run.id} className="flex items-center gap-3 px-4 py-2.5 text-xs">
                  <div className="min-w-0 flex-1"><div className="font-medium">{monthLabel(run.month)} · {run.rows.length} zaposlenih</div><div className="text-muted-foreground">Sačuvano {fmtDateTime(String(run.createdAt))}</div></div>
                  <span className="tnum font-semibold">{fmtMoney(run.totals.estimatedPay, run.currency)}</span>
                  <Button size="sm" variant="outline" onClick={() => setPayrollRunPreview(run)}>Pregled</Button>
                </li>)}</ul>
              )}
            </Panel>
          </div>
          <div className="mt-4">
            <Panel title={`Prevoz po zaposlenom · ${monthLabel(month)}`} bodyClass="p-0"
              actions={<Button size="sm" variant="outline" onClick={() => openTransportChange()} data-testid="button-add-transport-change"><Plus className="mr-1 h-3.5 w-3.5" />Unesi prevoz</Button>}>
              <p className="border-b bg-blue-50 px-4 py-2 text-xs text-blue-950">
                Prevoz je odvojen od zarade i dodaje se gotovinskoj isplati. Iznos važi od izabranog meseca nadalje, sve dok ne unesete novu promenu.
              </p>
              {ws.employees.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Nema unetih zaposlenih.</p> : (
                <ul className="divide-y">{ws.employees.map(employee => {
                  const active = transportFor(employee.id);
                  return <li key={employee.id} className="flex items-center gap-3 px-4 py-2.5 text-xs" data-testid={`row-transport-${employee.id}`}>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{fullName(employee)}</div>
                      <div className="text-muted-foreground">{active ? `Važi od ${monthLabel(active.effectiveMonth)}` : 'Nije podešeno za ovaj mesec'}</div>
                    </div>
                    <span className="tnum whitespace-nowrap font-semibold">{active ? fmtMoney(active.amount, cur) : 'Nije podešeno'}</span>
                    <Button size="sm" variant="outline" onClick={() => openTransportChange(employee.id)}
                      data-testid={`button-edit-transport-${employee.id}`}>{active ? 'Promeni' : 'Unesi'}</Button>
                  </li>;
                })}</ul>
              )}
              {transportChanges.length > 0 && <div className="border-t">
                <h3 className="px-4 py-2 text-xs font-semibold text-muted-foreground">Istorija promena iznosa</h3>
                <ul className="divide-y">{transportChanges.map(change => <li key={change.id} className="flex items-center gap-2 px-4 py-2 text-xs" data-testid={`row-transport-change-${change.id}`}>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{fullName(empMap.get(change.employeeId))} · od {monthLabel(change.effectiveMonth)}</div>
                    {change.note && <div className="truncate text-muted-foreground">{change.note}</div>}
                  </div>
                  <span className="tnum whitespace-nowrap font-semibold">{fmtMoney(change.amount, cur)}</span>
                  <Button size="icon" variant="ghost" className="h-7 w-7" title="Izmeni" onClick={() => openTransportChange(change.employeeId, change)}
                    data-testid={`button-edit-transport-change-${change.id}`}><Pencil className="h-3 w-3" /></Button>
                  <ConfirmButton title="Obrisati promenu prevoza?"
                    description={`Brisanje menja iznos koji važi od ${monthLabel(change.effectiveMonth)} do sledeće promene. Sačuvani obračuni ostaju nepromenjeni.`}
                    onConfirm={() => deleteRecord.mutate({ kind: 'transportChanges', id: change.id })}
                    trigger={openConfirm => <Button size="icon" variant="ghost" className="h-7 w-7 hover:text-destructive" onClick={openConfirm}
                      data-testid={`button-delete-transport-change-${change.id}`}><Trash2 className="h-3 w-3" /></Button>} />
                </li>)}</ul>
              </div>}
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
      <SalaryChangeDialog open={salaryDialogOpen} onOpenChange={setSalaryDialogOpen} change={salaryEdit} month={month} />
      <TransportChangeDialog open={transportDialogOpen} onOpenChange={setTransportDialogOpen} change={transportEdit} month={month}
        initialEmployeeId={transportEmployeeId} initialAmount={transportInitialAmount} />
      <PayrollRunDialog run={payrollRunPreview} onClose={() => setPayrollRunPreview(null)} />
    </div>
  );
}
