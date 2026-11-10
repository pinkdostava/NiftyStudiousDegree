import { useEffect, useState, type FormEvent } from 'react';
import type { Employee } from '@workspace/api-client-react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { DateInput } from '@/components/ui/date-input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Field } from '@/components/common';
import { useWs } from '@/components/app-shell';
import { useHrMutations } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { can, convertPayAmount, currentMonth, employeeContractExpiry, errorMessage, fmtDate, fmtHoursText, sanitaryRenewalDate, type PayMode } from '@/lib/hr';

type FormState = {
  firstName: string; lastName: string; nickname: string; phone: string; email: string; address: string; slavaName: string; slavaMonthDay: string; bankAccount: string;
  departmentId: string; positionId: string; status: Employee['status']; hiredAt: string; leftAt: string;
  contractDurationMonths: string; contractRenewalAnchorDate: string; sanitaryExamDate: string;
  monthlyHours: string; weeklyHours: string; payMode: 'fixed_monthly' | 'hourly'; contractType: NonNullable<Employee['contractType']>;
  salary: string; hourlyRate: string; salaryEffectiveMonth: string; transportAmount: string; transportEffectiveMonth: string;
  annualLeaveDays: string; leaveYear: string; mealEligible: boolean; note: string;
};

function todayInBelgrade() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Belgrade', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

function toForm(e?: Employee | null): FormState {
  return {
    firstName: e?.firstName ?? '', lastName: e?.lastName ?? '', nickname: e?.nickname ?? '', phone: e?.phone ?? '', email: e?.email ?? '',
    address: e?.address ?? '', slavaName: e?.slavaName ?? '', slavaMonthDay: e?.slavaMonthDay ?? '',
    bankAccount: e?.bankAccount ?? '',
    departmentId: e?.departmentId ?? '', positionId: e?.positionId ?? '', status: e?.status ?? 'active',
    hiredAt: e?.hiredAt ?? new Date().toISOString().slice(0, 10), leftAt: e?.leftAt ?? '',
    contractDurationMonths: String(e?.contractDurationMonths ?? ''), contractRenewalAnchorDate: e?.contractRenewalAnchorDate ?? '', sanitaryExamDate: e?.sanitaryExamDate ?? '',
    monthlyHours: e?.monthlyHours != null ? String(e.monthlyHours) : '240', weeklyHours: String(e?.weeklyHours ?? 0),
    payMode: e?.payMode ?? (e ? (Number(e.salary ?? 0) > 0 ? 'fixed_monthly' : 'hourly') : 'fixed_monthly'), contractType: e?.contractType ?? 'other',
    salary: e?.salary != null ? String(e.salary) : e ? '' : '65000', hourlyRate: e?.hourlyRate != null ? String(e.hourlyRate) : '',
    salaryEffectiveMonth: currentMonth(), transportAmount: '0', transportEffectiveMonth: currentMonth(),
    annualLeaveDays: e?.annualLeaveDays != null ? String(e.annualLeaveDays) : '', leaveYear: String(e?.leaveYear ?? new Date().getFullYear()),
    mealEligible: e?.mealEligible ?? true, note: e?.note ?? '',
  };
}

export function EmployeeForm({ open, onOpenChange, onStatusSaved, employee }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onStatusSaved?: (status: Employee['status']) => void;
  employee?: Employee | null;
}) {
  const ws = useWs();
  const { saveRecord } = useHrMutations();
  const { toast } = useToast();
  const [f, setF] = useState<FormState>(toForm(employee));
  const [payBaseline, setPayBaseline] = useState<{ payMode: FormState['payMode']; amount: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const money = can.money(ws.role);
  const owner = ws.role === 'owner';

  useEffect(() => {
    if (!open) return;
    const form = toForm(employee);
    const period = currentMonth();
    if (employee) {
      const latestChange = ws.salaryChanges
        .filter(change => change.employeeId === employee.id && change.effectiveMonth <= period)
        .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))[0];
      const contract = ws.contracts
        .filter(item => item.employeeId === employee.id && item.status !== 'archived' && item.status !== 'draft' &&
          item.startDate.slice(0, 7) <= period && (!item.endDate || item.endDate.slice(0, 7) >= period))
        .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
      const payMode = latestChange?.payMode ?? contract?.payMode ?? employee.payMode ?? (Number(employee.salary ?? 0) > 0 ? 'fixed_monthly' : 'hourly');
      const positionRate = ws.positions.find(position => position.id === employee.positionId)?.hourlyRate ?? 0;
      const amount = latestChange?.amount ?? contract?.agreedAmount ??
        (payMode === 'fixed_monthly' ? Number(employee.salary ?? 0) : Number(employee.hourlyRate ?? 0) || Number(positionRate));
      const transportChange = ws.transportChanges
        .filter(change => change.employeeId === employee.id && change.effectiveMonth <= period)
        .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))[0];
      form.payMode = payMode;
      form.salary = String(amount);
      form.salaryEffectiveMonth = period;
      form.transportAmount = String(transportChange?.amount ?? 0);
      form.transportEffectiveMonth = period;
      setPayBaseline({ payMode, amount });
    } else {
      form.salaryEffectiveMonth = period;
      setPayBaseline(null);
    }
    setF(form);
    setErr(null);
  }, [open, employee, ws.positions, ws.salaryChanges, ws.contracts, ws.transportChanges]);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));
  const setTransportMonth = (effectiveMonth: string) => {
    const transportChange = employee
      ? ws.transportChanges.filter(change => change.employeeId === employee.id && change.effectiveMonth <= effectiveMonth)
        .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))[0]
      : undefined;
    setF(p => ({ ...p, transportEffectiveMonth: effectiveMonth, transportAmount: String(transportChange?.amount ?? 0) }));
  };
  const setPayMode = (mode: PayMode) => {
    if (mode === f.payMode) return;
    if (employee) set('salary', convertPayAmount(f.salary, f.payMode, mode));
    else if (mode === 'hourly' && !f.hourlyRate.trim()) set('hourlyRate', convertPayAmount(f.salary, 'fixed_monthly', 'hourly'));
    set('payMode', mode);
  };
  const positions = ws.positions.filter((p) => !f.departmentId || p.departmentId === f.departmentId);
  const employeeTransportHistory = employee
    ? ws.transportChanges.filter(change => change.employeeId === employee.id).sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))
    : [];

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!f.firstName.trim() || !f.lastName.trim()) return setErr('Ime i prezime su obavezni.');
    if (!f.departmentId) return setErr('Izaberite sektor.');
    if (!f.nickname.trim()) return setErr('Nadimak je obavezan (koristi se za uparivanje sa tabelama).');
    if (owner && Boolean(f.slavaName.trim()) !== Boolean(f.slavaMonthDay)) return setErr('Unesite i naziv slave i njen datum.');
    if (f.status === 'former' && !f.leftAt) return setErr('Unesite datum poslednjeg radnog dana za bivšeg zaposlenog.');
    if (f.monthlyHours.trim() === '') return setErr('Unesite ugovoreni mesečni fond sati.');
    if (owner && f.contractType === 'fixed_term' &&
      (!Number.isInteger(Number(f.contractDurationMonths)) || Number(f.contractDurationMonths) < 1 || Number(f.contractDurationMonths) > 1200)) {
      return setErr('Za ugovor na određeno unesite trajanje od 1 do 1200 meseci.');
    }
    if (owner && f.contractRenewalAnchorDate && f.contractRenewalAnchorDate < f.hiredAt) {
      return setErr('Datum poslednjeg produženja ili izmene ne može biti pre datuma zaposlenja.');
    }
    if (employee && money && (f.salary.trim() === '' || !Number.isFinite(Number(f.salary)) || Number(f.salary) < 0)) {
      return setErr('Unesite važeću platu ili satnicu.');
    }
    const transportAmount = f.transportAmount.trim() === '' ? 0 : Number(f.transportAmount);
    if (money && (!Number.isFinite(transportAmount) || transportAmount < 0 ||
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(f.transportEffectiveMonth))) {
      return setErr('Unesite ispravan mesečni iznos prevoza i mesec od kog važi.');
    }
    const data: Record<string, unknown> = {
      firstName: f.firstName.trim(), lastName: f.lastName.trim(), nickname: f.nickname.trim(), phone: f.phone.trim(), email: f.email.trim(),
      departmentId: f.departmentId, positionId: f.positionId, status: f.status, hiredAt: f.hiredAt, leftAt: f.leftAt,
      monthlyHours: Number(f.monthlyHours) || 0,
      annualLeaveDays: f.annualLeaveDays.trim() === '' ? null : Number(f.annualLeaveDays),
      leaveYear: Number(f.leaveYear) || new Date().getFullYear(), mealEligible: f.mealEligible, note: f.note,
    };
    if (owner) {
      data.address = f.address.trim();
      data.slavaName = f.slavaName.trim();
      data.slavaMonthDay = f.slavaMonthDay;
      data.sanitaryExamDate = f.sanitaryExamDate;
    }
    let salaryChange: Record<string, unknown> | undefined;
    let transportChange: Record<string, unknown> | undefined;
    if (money) {
      data.contractType = f.contractType;
      data.contractDurationMonths = f.contractType === 'fixed_term' ? Number(f.contractDurationMonths) : 0;
      data.contractRenewalAnchorDate = f.contractType === 'fixed_term' ? f.contractRenewalAnchorDate : '';
      data.weeklyHours = Number(f.weeklyHours) || 0;
      data.bankAccount = f.bankAccount.trim();
      if (employee) {
        const amount = Number(f.salary);
        if (payBaseline && (f.payMode !== payBaseline.payMode || amount !== payBaseline.amount)) {
          const existingMonthChange = ws.salaryChanges.find(change =>
            change.employeeId === employee.id && change.effectiveMonth === f.salaryEffectiveMonth);
          salaryChange = {
            employeeId: employee.id, effectiveMonth: f.salaryEffectiveMonth,
            payMode: f.payMode, amount, note: '',
            ...(existingMonthChange ? { id: existingMonthChange.id, version: existingMonthChange.version } : {}),
          };
        }
      } else {
        // On creation, retain an initial compensation baseline on the employee record.
        data.payMode = f.payMode;
        data.salary = f.salary.trim() === '' ? 0 : Number(f.salary);
        data.hourlyRate = f.hourlyRate.trim() === '' ? 0 : Number(f.hourlyRate);
      }
      if (employee) {
        const activeTransport = ws.transportChanges
          .filter(change => change.employeeId === employee.id && change.effectiveMonth <= f.transportEffectiveMonth)
          .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))[0];
        if (transportAmount !== Number(activeTransport?.amount ?? 0)) {
          const existingTransportChange = ws.transportChanges.find(change =>
            change.employeeId === employee.id && change.effectiveMonth === f.transportEffectiveMonth);
          transportChange = {
            effectiveMonth: f.transportEffectiveMonth, amount: transportAmount, note: '',
            ...(existingTransportChange ? { id: existingTransportChange.id, version: existingTransportChange.version } : {}),
          };
        }
      } else if (transportAmount > 0) {
        transportChange = { effectiveMonth: f.transportEffectiveMonth, amount: transportAmount, note: '' };
      }
    }
    if (employee) { data.id = employee.id; data.version = employee.version; }
    if (salaryChange) data.salaryChange = salaryChange;
    if (transportChange) data.transportChange = transportChange;
    saveRecord.mutate({ kind: 'employees', data }, {
      onSuccess: () => {
        onStatusSaved?.(f.status);
        toast({ title: employee && employee.status !== f.status && f.status === 'former'
          ? 'Zaposleni premešten u Bivše'
          : employee ? 'Zaposleni ažuriran' : 'Zaposleni dodat' });
        onOpenChange(false);
      },
      onError: (e) => setErr(errorMessage(e)),
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">{employee ? 'Izmena zaposlenog' : 'Novi zaposleni'}</DialogTitle>
          <DialogDescription>Podaci su privatni i vidljivi samo ovlašćenim korisnicima.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" data-testid="form-employee">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Ime *"><Input value={f.firstName} onChange={(e) => set('firstName', e.target.value)} data-testid="input-first-name" /></Field>
            <Field label="Prezime *"><Input value={f.lastName} onChange={(e) => set('lastName', e.target.value)} data-testid="input-last-name" /></Field>
            <Field label="Nadimak *" hint="Za uvoz iz tabela"><Input value={f.nickname} onChange={(e) => set('nickname', e.target.value)} data-testid="input-nickname" /></Field>
            <Field label="Telefon"><Input value={f.phone} onChange={(e) => set('phone', e.target.value)} data-testid="input-phone" /></Field>
            <Field label="E-pošta" className="sm:col-span-2"><Input type="email" value={f.email} onChange={(e) => set('email', e.target.value)} data-testid="input-email" /></Field>
          </div>
          {owner && <div className="grid gap-3 rounded-lg border bg-muted/20 p-3 sm:grid-cols-3">
            <Field label="Adresa zaposlenog" className="sm:col-span-3">
              <Input value={f.address} maxLength={500} autoComplete="street-address" onChange={(e) => set('address', e.target.value)} data-testid="input-employee-address" />
            </Field>
            <Field label="Krsna slava">
              <Input value={f.slavaName} maxLength={160} onChange={(e) => set('slavaName', e.target.value)} data-testid="input-employee-slava-name" />
            </Field>
            <Field label="Datum slave" hint="Ponavlja se svake godine; godina se ne čuva.">
              <DateInput value={f.slavaMonthDay ? `2000-${f.slavaMonthDay}` : ''} onChange={(value) => set('slavaMonthDay', value ? value.slice(5) : '')} data-testid="input-employee-slava-date" />
            </Field>
            <Field label="Datum sanitarnog pregleda" hint="Pri obnovi ažurirajte datum; pregled važi 6 meseci." className="sm:col-span-2">
              <DateInput value={f.sanitaryExamDate} onChange={(value) => set('sanitaryExamDate', value)} data-testid="input-sanitary-exam-date" />
            </Field>
            <p className="self-end pb-2 text-[11px] text-muted-foreground">Adresa, slava i sanitarni pregled vidljivi su samo vlasniku. Slava se u rasporedu prikazuje kao plaćeno odsustvo.</p>
            {f.sanitaryExamDate && <div className="sm:col-span-3 rounded-md border bg-background px-3 py-2 text-xs" data-testid="text-sanitary-next-date">
              Sledeći rok za sanitarni pregled: <b>{fmtDate(sanitaryRenewalDate(f.sanitaryExamDate))}</b>. Kada rok prođe, sledeći se automatski pomera za 6 meseci; datum poslednjeg unetog pregleda ostaje sačuvan.
            </div>}
          </div>}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Sektor *">
              <Select value={f.departmentId} onValueChange={(v) => { set('departmentId', v); set('positionId', ''); }}>
                <SelectTrigger data-testid="select-department"><SelectValue placeholder="Izaberite" /></SelectTrigger>
                <SelectContent>{ws.departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Pozicija">
              <Select value={f.positionId || 'none'} onValueChange={(v) => set('positionId', v === 'none' ? '' : v)}>
                <SelectTrigger data-testid="select-position"><SelectValue placeholder="Izaberite" /></SelectTrigger>
                <SelectContent><SelectItem value="none">Bez pozicije</SelectItem>{positions.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Status">
              <Select value={f.status} onValueChange={(v) => {
                const next = v as Employee['status'];
                setF(previous => ({
                  ...previous,
                  status: next,
                  leftAt: next === 'former'
                    ? previous.leftAt || todayInBelgrade()
                    : next === 'active' && previous.status !== 'active' ? '' : previous.leftAt,
                }));
              }}>
                <SelectTrigger data-testid="select-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Aktivan</SelectItem>
                  <SelectItem value="inactive">Arhiviran</SelectItem>
                  <SelectItem value="former">Bivši zaposleni</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Datum zaposlenja"><DateInput value={f.hiredAt} onChange={(value) => set('hiredAt', value)} data-testid="input-hired-at" /></Field>
            <Field label="Datum poslednjeg radnog dana"><DateInput value={f.leftAt} onChange={(value) => set('leftAt', value)} data-testid="input-left-at" /></Field>
            <Field label="Mesečni fond sati" hint="Podrazumevano 240 h (30 dana × 8 plaćenih sati)."><Input type="number" min={0} value={f.monthlyHours} onChange={(e) => set('monthlyHours', e.target.value)} data-testid="input-monthly-hours" /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Dani godišnjeg" hint="Prazno = nije definisano" className="sm:col-span-2"><Input type="number" min={0} value={f.annualLeaveDays} onChange={(e) => set('annualLeaveDays', e.target.value)} placeholder="Nije uneto" data-testid="input-annual-leave" /></Field>
            <Field label="Za godinu" className="sm:col-span-2"><Input type="number" value={f.leaveYear} onChange={(e) => set('leaveYear', e.target.value)} data-testid="input-leave-year" /></Field>
            <label className="sm:col-span-4 flex items-start gap-2 rounded-md border px-3 py-2 text-xs">
              <input type="checkbox" checked={f.mealEligible} onChange={(e) => set('mealEligible', e.target.checked)} className="mt-0.5 accent-primary" data-testid="checkbox-meal-eligible" />
              <span><b>Ostvaruje pravo na obrok</b><span className="mt-0.5 block text-muted-foreground">Ako je uključeno, obrok se evidentira kao korišćenje od firme, ali se ne dodaje zaradi ni isplati.</span></span>
            </label>
            {money && <>
              <Field label="Način obračuna zarade"><Select value={f.payMode} onValueChange={(v) => setPayMode(v as PayMode)}><SelectTrigger data-testid="select-pay-mode"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="fixed_monthly">Mesečna plata</SelectItem><SelectItem value="hourly">Samo satnica</SelectItem></SelectContent></Select></Field>
              <Field label="Vrsta ugovora"><Select value={f.contractType} onValueChange={(v) => set('contractType', v as FormState['contractType'])}><SelectTrigger data-testid="select-employee-contract-type"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="indefinite">Na neodređeno</SelectItem><SelectItem value="fixed_term">Na određeno</SelectItem><SelectItem value="temporary">Privremeni i povremeni poslovi</SelectItem><SelectItem value="student">Studentska zadruga</SelectItem><SelectItem value="other">Drugo</SelectItem></SelectContent></Select></Field>
              {f.contractType === 'fixed_term' && <>
                <Field label="Trajanje ugovora (meseci) *">
                  <Input type="number" min={1} max={1200} step={1} required value={f.contractDurationMonths} onChange={(e) => set('contractDurationMonths', e.target.value)} data-testid="input-contract-duration-months" />
                </Field>
                <Field label="Datum poslednjeg produženja ili izmene" hint="Ostavite prazno da se rok računa u ciklusima od datuma zaposlenja. Unesite datum kada se uslovi ili trajanje ugovora promene.">
                  <DateInput value={f.contractRenewalAnchorDate} onChange={(value) => set('contractRenewalAnchorDate', value)} data-testid="input-contract-renewal-anchor-date" />
                </Field>
                <Field label="Očekivani istek ugovora">
                  <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm" data-testid="text-contract-expiry">
                    {Number(f.contractDurationMonths) > 0
                      ? fmtDate(employeeContractExpiry({ hiredAt: f.hiredAt, contractType: f.contractType, contractDurationMonths: Number(f.contractDurationMonths), contractRenewalAnchorDate: f.contractRenewalAnchorDate }))
                      : 'Unesite trajanje ugovora'}
                  </div>
                </Field>
              </>}
              <Field label="Ugovoreni nedeljni fond (h)"><Input type="number" min={0} max={168} step="0.5" value={f.weeklyHours} onChange={(e) => set('weeklyHours', e.target.value)} data-testid="input-weekly-hours" /></Field>
              {employee
                ? <>
                    <Field label={`${f.payMode === 'fixed_monthly' ? 'Mesečna plata' : 'Satnica po satu'} · najnovija važeća`} hint={fmtHoursText(`${f.payMode === 'fixed_monthly' ? 'Pokriva 30 dana; satnica = plata ÷ 240 h.' : 'Direktno uneta satnica; mesečna osnovica se ne koristi.'} Promena modela automatski preračuna iznos po osnovi od 240 h; proverite ga pre čuvanja.`)} className="sm:col-span-2"><Input type="number" min={0} step="0.01" value={f.salary} onChange={(e) => set('salary', e.target.value)} data-testid="input-salary" /></Field>
                    <Field label="Promena važi od"><Input type="month" required value={f.salaryEffectiveMonth} onChange={(e) => set('salaryEffectiveMonth', e.target.value)} data-testid="input-salary-effective-month" /></Field>
                  </>
                : <>
                    <Field label={`Početna mesečna plata (${ws.settings.currency})`} hint={fmtHoursText('Podrazumevano 65.000 RSD. Satnica za preračun = plata ÷ 240 h (30 × 8).')} className="sm:col-span-2"><Input type="number" min={0} value={f.salary} onChange={(e) => set('salary', e.target.value)} disabled={f.payMode !== 'fixed_monthly'} data-testid="input-salary" /></Field>
                    <Field label={`Početna satnica (${ws.settings.currency}/h)`} hint="Unesite direktnu satnicu ako se zaposleni obračunava samo po satu. Prazno = satnica pozicije." className="sm:col-span-2"><Input type="number" min={0} step="0.01" value={f.hourlyRate} onChange={(e) => set('hourlyRate', e.target.value)} disabled={f.payMode !== 'hourly'} data-testid="input-hourly-rate" /></Field>
                  </>}
              <Field label={`Cena jedne vožnje taksijem (${ws.settings.currency})`} hint="Sistem je množi sa brojem dana kada se smena završava posle 22:00 ili do 06:00 sledećeg jutra. Računa se jedna vožnja po zaposlenom i danu." className="sm:col-span-2">
                <Input type="number" min={0} step="0.01" value={f.transportAmount} onChange={(e) => set('transportAmount', e.target.value)} data-testid="input-transport-amount" />
              </Field>
              <Field label="Cena važi od meseca" hint="Cena po vožnji se prenosi u naredne mesece dok je ne promenite." className="sm:col-span-2">
                <Input type="month" required value={f.transportEffectiveMonth} onChange={(e) => setTransportMonth(e.target.value)} data-testid="input-transport-effective-month" />
              </Field>
              {employeeTransportHistory.length > 0 && <div className="sm:col-span-4 rounded-md border px-3 py-2">
                <details>
                  <summary className="cursor-pointer text-xs font-medium">Istorija prevoza ({employeeTransportHistory.length})</summary>
                  <ul className="mt-2 max-h-28 divide-y overflow-y-auto">
                    {employeeTransportHistory.map(change => <li key={change.id} className="flex items-center gap-2 py-1.5 text-xs">
                      <span className="flex-1">Važi od {change.effectiveMonth}</span>
                      <span className="tnum font-medium">{change.amount.toLocaleString('sr-RS')} {ws.settings.currency}/vožnja</span>
                      <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-[11px]"
                        onClick={() => setF(p => ({ ...p, transportEffectiveMonth: change.effectiveMonth, transportAmount: String(change.amount) }))}>
                        Učitaj
                      </Button>
                    </li>)}
                  </ul>
                </details>
              </div>}
              <Field label="Broj računa u banci" hint="Poverljiv podatak, vidljiv samo vlasniku. Unesite kao tekst; početne nule se čuvaju." className="sm:col-span-4">
                <Input type="text" inputMode="text" autoComplete="off" spellCheck={false} maxLength={64} value={f.bankAccount} onChange={(e) => set('bankAccount', e.target.value)} data-testid="input-bank-account" />
              </Field>
            </>}
          </div>
          <Field label="Napomena"><Textarea rows={2} value={f.note} onChange={(e) => set('note', e.target.value)} data-testid="input-note" /></Field>
          {err && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive" data-testid="text-form-error">{err}</div>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button>
            <Button type="submit" disabled={saveRecord.isPending} data-testid="button-save-employee">{saveRecord.isPending ? 'Čuvanje…' : 'Sačuvaj'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
