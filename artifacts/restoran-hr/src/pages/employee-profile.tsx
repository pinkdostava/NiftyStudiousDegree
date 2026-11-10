import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useParams } from 'wouter';
import { ArrowLeft, Pencil, Phone, Mail, CalendarDays, Clock, Moon, Timer, Landmark, Camera, Printer, KeyRound } from 'lucide-react';
import { requestHrDocumentUpload } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useWs } from '@/components/app-shell';
import { PageHeader, Panel, Stat, MonthPicker, EmptyBlock, LoadingBlock, ErrorBlock, Dot } from '@/components/common';
import { EmployeeForm } from '@/components/employee-form';
import { EmployeePrintCard } from '@/components/employee-print-card';
import { EmployeeDossier } from '@/components/employee-dossier';
import { CalcTable } from '@/components/calc-drilldown';
import { useAnalytics } from '@/hooks/use-hr';
import { useHrMutations } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { can, currentMonth, employeeContractExpiry, FIXED_SALARY_HOUR_BASIS, fullName, initials, fmtDate, fmtDateTime, fmtHours, fmtMoney, fmtNum, leaveStatusLabel, leaveTypeLabel, dayCount, sanitaryRenewalDate } from '@/lib/hr';

export default function EmployeeProfile() {
  const params = useParams<{ id: string }>();
  const ws = useWs();
  const [month, setMonth] = useState(currentMonth());
  const [open, setOpen] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [attendancePin, setAttendancePin] = useState('');
  const [pinError, setPinError] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [photoPreviewOpen, setPhotoPreviewOpen] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const { saveRecord, deleteRecord, setAttendancePin: saveAttendancePin } = useHrMutations();
  const { toast } = useToast();
  const e = ws.employees.find((x) => x.id === params.id);
  const an = useAnalytics({ month, employeeId: params.id });
  const leaves = useMemo(() => ws.leaves.filter((l) => l.employeeId === params.id).sort((a, b) => b.startDate.localeCompare(a.startDate)), [ws.leaves, params.id]);
  const audit = useMemo(() => ws.audit.filter((a) => a.entityId === params.id).slice(0, 30), [ws.audit, params.id]);
  const adjustments = useMemo(() => ws.adjustments.filter((a) => a.employeeId === params.id).sort((a, b) => b.month.localeCompare(a.month)), [ws.adjustments, params.id]);
  const salaryHistory = useMemo(() => ws.salaryChanges.filter((change) => change.employeeId === params.id).sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth)), [ws.salaryChanges, params.id]);
  const skippedSlavas = useMemo(() => ws.slavaOverrides
    .filter((override) => override.employeeId === params.id)
    .sort((a, b) => b.date.localeCompare(a.date)), [ws.slavaOverrides, params.id]);
  const money = can.money(ws.role);
  const printProfile = () => {
    document.body.classList.add('print-employee-profile');
    window.addEventListener('afterprint', () => document.body.classList.remove('print-employee-profile'), { once: true });
    window.setTimeout(() => window.print(), 120);
  };
  const submitAttendancePin = (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(attendancePin)) {
      setPinError('PIN mora da sadrži tačno 6 cifara.');
      return;
    }
    setPinError('');
    saveAttendancePin.mutate({ id: params.id, data: { pin: attendancePin } }, {
      onSuccess: () => {
        setPinOpen(false);
        setAttendancePin('');
        toast({ title: 'PIN za čekiranje je sačuvan' });
      },
      onError: (error) => setPinError(error instanceof Error ? error.message : 'PIN nije sačuvan. Pokušajte ponovo.'),
    });
  };
  const restoreSlava = (id: string) => {
    deleteRecord.mutate({ kind: 'slavaOverrides', id }, {
      onSuccess: () => toast({ title: 'Dan slave je vraćen u raspored' }),
    });
  };
  useEffect(() => {
    setPhotoFailed(false);
    setPhotoError('');
  }, [params.id, e?.version]);

  if (!e) return <EmptyBlock title="Zaposleni nije pronađen" text="Možda je obrisan." action={<Link href="/employees" className="text-sm font-semibold text-primary">Nazad na listu</Link>} />;
  const dep = ws.departments.find((d) => d.id === e.departmentId);
  const pos = ws.positions.find((p) => p.id === e.positionId);
  const row = an.data?.rows.find((r) => r.employeeId === e.id);
  const [selectedYear, selectedMonth] = month.split('-').map(Number);
  const selectedMonthEnd = new Date(Date.UTC(selectedYear, selectedMonth, 0)).toISOString().slice(0, 10);
  const effectiveSalaryChange = salaryHistory.find(change => change.effectiveMonth <= month);
  const effectiveContract = ws.contracts.filter(contract => contract.employeeId === e.id && contract.status !== 'archived' && contract.status !== 'draft' &&
    contract.startDate <= selectedMonthEnd && (!contract.endDate || contract.endDate >= `${month}-01`))
    .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
  const payMode = effectiveSalaryChange?.payMode ?? effectiveContract?.payMode ?? e.payMode ?? (Number(e.salary ?? 0) > 0 ? 'fixed_monthly' : 'hourly');
  const displayedAmount = effectiveSalaryChange?.amount ?? effectiveContract?.agreedAmount ??
    (payMode === 'fixed_monthly' ? e.salary : Number(e.hourlyRate ?? 0) || Number(pos?.hourlyRate ?? 0));
  const displayedHourlyRate = payMode === 'fixed_monthly'
    ? Number(displayedAmount ?? 0) / FIXED_SALARY_HOUR_BASIS
    : Number(displayedAmount ?? 0);

  const uploadPhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    const contentType = extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg' : extension === 'png' ? 'image/png' : '';
    if (!contentType || file.type && file.type !== contentType) {
      setPhotoError('Izaberite JPG ili PNG fotografiju.');
      return;
    }
    if (file.size < 1 || file.size > 5 * 1024 * 1024) {
      setPhotoError('Fotografija mora biti manja od 5 MB.');
      return;
    }
    setPhotoBusy(true);
    setPhotoError('');
    try {
      const target = await requestHrDocumentUpload({ name: file.name, size: file.size, contentType });
      const uploaded = await fetch(target.uploadURL, { method: 'PUT', headers: { 'Content-Type': contentType }, body: file });
      if (!uploaded.ok) throw new Error(`Učitavanje fotografije nije uspelo (${uploaded.status}).`);
      await saveRecord.mutateAsync({
        kind: 'employees',
        data: {
          ...e,
          profilePhotoObjectPath: target.objectPath,
          profilePhotoMimeType: contentType,
          profilePhotoSizeBytes: file.size,
        },
      });
      setPhotoFailed(false);
      toast({ title: 'Fotografija zaposlenog je sačuvana' });
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : 'Fotografija nije sačuvana. Pokušajte ponovo.');
    } finally {
      setPhotoBusy(false);
    }
  };

  return (
    <div>
      <Link href="/employees" className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary" data-testid="link-back-employees"><ArrowLeft className="h-3.5 w-3.5" />Svi zaposleni</Link>
      <PageHeader eyebrow={dep?.name ?? 'Zaposleni'} title={fullName(e)}
        subtitle={<span className="inline-flex flex-wrap items-center gap-2">„{e.nickname}“ · {pos?.name ?? 'Bez pozicije'} <Badge variant={e.status === 'active' ? 'default' : 'secondary'}>{e.status === 'active' ? 'Aktivan' : e.status === 'former' ? 'Bivši zaposleni' : 'Arhiviran'}</Badge></span>}
        actions={<div className="no-print flex flex-wrap items-center gap-2">
          {money && <Button variant="outline" onClick={printProfile} data-testid="button-print-employee-profile"><Printer className="h-4 w-4 mr-1.5" />Štampa profila</Button>}
          {ws.role === 'owner' && <Button variant="outline" onClick={() => { setPinError(''); setAttendancePin(''); setPinOpen(true); }} data-testid="button-set-attendance-pin"><KeyRound className="h-4 w-4 mr-1.5" />{e.hasAttendancePin ? 'Promeni PIN' : 'Postavi PIN'}</Button>}
          {can.edit(ws.role) && <Button variant="outline" onClick={() => setOpen(true)} data-testid="button-edit-profile"><Pencil className="h-4 w-4 mr-1.5" />Izmeni</Button>}
          <MonthPicker value={month} onChange={setMonth} />
        </div>} />

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <div className="space-y-4">
          <Panel>
            <div className="flex items-center gap-3">
              <div className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-xl text-sm font-semibold text-white md:h-12 md:w-12" style={{ background: dep?.color || 'hsl(var(--primary))' }}>
                {can.edit(ws.role) && e.hasProfilePhoto && !photoFailed
                  ? <button type="button" className="h-full w-full cursor-zoom-in" onClick={() => setPhotoPreviewOpen(true)} aria-label={`Uvećaj fotografiju zaposlenog ${fullName(e)}`} data-testid="button-preview-employee-photo">
                      <img src={`/api/hr/employees/${encodeURIComponent(e.id)}/photo?v=${e.version}`} alt={`Fotografija zaposlenog ${fullName(e)}`} className="h-full w-full object-cover" onError={() => setPhotoFailed(true)} />
                    </button>
                  : initials(e)}
              </div>
              <div className="min-w-0 flex-1 text-sm">
                <div className="flex items-center gap-1.5 font-medium"><Dot color={dep?.color} />{dep?.name ?? '—'}</div>
                <div className="text-xs text-muted-foreground">{pos?.name ?? 'Bez pozicije'}</div>
                {can.edit(ws.role) && <>
                  <input ref={photoInputRef} type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" className="sr-only" onChange={uploadPhoto} data-testid="input-employee-photo" />
                  <Button type="button" variant="ghost" size="sm" className="mt-1 h-7 px-1.5 text-xs text-primary" disabled={photoBusy} onClick={() => photoInputRef.current?.click()} data-testid="button-upload-employee-photo">
                    <Camera className="mr-1 h-3.5 w-3.5" />{photoBusy ? 'Učitavanje…' : e.hasProfilePhoto ? 'Promeni fotografiju' : 'Dodaj fotografiju'}
                  </Button>
                  <div className="text-[10px] text-muted-foreground">JPG ili PNG · do 5 MB</div>
                  {photoError && <p role="alert" className="mt-1 text-xs text-destructive">{photoError}</p>}
                </>}
              </div>
            </div>
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex items-center gap-2"><Phone className="h-3.5 w-3.5 text-muted-foreground" />{e.phone || '—'}</div>
              <div className="flex items-center gap-2"><Mail className="h-3.5 w-3.5 text-muted-foreground" /><span className="truncate">{e.email || '—'}</span></div>
              <div className="flex items-center gap-2"><CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />Od {fmtDate(e.hiredAt)}{e.leftAt ? ` do ${fmtDate(e.leftAt)}` : ''}</div>
              <div className="flex items-center gap-2"><Clock className="h-3.5 w-3.5 text-muted-foreground" />Fond {e.monthlyHours} h mesečno</div>
              {ws.role === 'owner' && <div className="flex items-center gap-2"><KeyRound className="h-3.5 w-3.5 text-muted-foreground" />Čekiranje: {e.hasAttendancePin ? 'PIN je podešen' : 'PIN nije podešen'}</div>}
            </dl>
            <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-muted px-2.5 py-2"><div className="text-muted-foreground">Godišnji ({e.leaveYear ?? '—'})</div><div className="tnum font-semibold text-sm">{e.annualLeaveDays == null ? 'Nije uneto' : `${e.annualLeaveDays} d`}</div></div>
              <div className="rounded-lg bg-muted px-2.5 py-2"><div className="text-muted-foreground">Preostalo</div><div className="tnum font-semibold text-sm">{row?.leaveRemaining == null ? '—' : `${fmtNum(row.leaveRemaining)} d`}</div></div>
              {money && <>
                <div className="rounded-lg bg-muted px-2.5 py-2"><div className="text-muted-foreground">{payMode === 'fixed_monthly' ? 'Mesečna plata' : 'Direktna satnica'} · {month}</div><div className="tnum font-semibold text-sm">{fmtMoney(displayedAmount, ws.settings.currency)}{payMode === 'hourly' ? '/h' : '/mes'}</div>
                  {payMode === 'fixed_monthly' && <div className="mt-0.5 text-[10px] text-muted-foreground">26 radnih + 4 plaćena slobodna dana</div>}
                </div>
                <div className="rounded-lg bg-muted px-2.5 py-2"><div className="text-muted-foreground">{payMode === 'fixed_monthly' ? `Satnica (÷ ${fmtHours(240)})` : 'Satnica'}</div><div className="tnum font-semibold text-sm">{fmtMoney(displayedHourlyRate, ws.settings.currency)}/h</div></div>
                <div className="col-span-2 rounded-lg border bg-muted/60 px-2.5 py-2" data-testid="employee-bank-account">
                  <div className="flex items-center gap-1.5 text-muted-foreground"><Landmark className="h-3.5 w-3.5" />Broj računa u banci</div>
                  <div className="mt-1 break-all font-mono text-sm font-semibold">{e.bankAccount || 'Nije unet'}</div>
                </div>
              </>}
            </div>
            {e.note && <p className="mt-3 rounded-lg border px-2.5 py-2 text-xs text-muted-foreground">{e.note}</p>}
          </Panel>

          {money && (e.address || e.slavaName || e.slavaMonthDay || e.contractType === 'fixed_term' || e.sanitaryExamDate || skippedSlavas.length > 0) && <Panel title="Lični podaci · samo vlasnik">
            {e.address && <div className="text-sm"><div className="text-xs text-muted-foreground">Adresa</div><div>{e.address}</div></div>}
            {e.slavaName && e.slavaMonthDay && <div className="mt-3 text-sm"><div className="text-xs text-muted-foreground">Krsna slava</div><div>{e.slavaName} · {e.slavaMonthDay.slice(3, 5)}.{e.slavaMonthDay.slice(0, 2)}. svake godine</div></div>}
            {skippedSlavas.length > 0 && <div className="mt-3 rounded-lg border p-3" data-testid="employee-skipped-slavas">
              <div className="text-xs font-medium">Slave uklonjene iz pojedinačnih godina</div>
              <ul className="mt-2 space-y-2">
                {skippedSlavas.map((override) => <li key={override.id} className="flex items-center justify-between gap-3 text-xs">
                  <span>{fmtDate(override.date)} · nije korišćeno odsustvo</span>
                  <Button type="button" size="sm" variant="outline" onClick={() => restoreSlava(override.id)} disabled={deleteRecord.isPending}>Vrati</Button>
                </li>)}
              </ul>
            </div>}
            {e.contractType === 'fixed_term' && <div className="mt-3 text-sm"><div className="text-xs text-muted-foreground">Ugovor na određeno</div><div>{e.contractDurationMonths ?? '—'} meseci · sledeći očekivani istek {fmtDate(employeeContractExpiry(e))}</div><div className="mt-1 text-xs text-muted-foreground">{e.contractRenewalAnchorDate ? `Ciklus od poslednje promene · ${fmtDate(e.contractRenewalAnchorDate)}` : `Pretpostavljeno produžavanje od datuma zaposlenja · ${fmtDate(e.hiredAt)}`}</div></div>}
            {e.sanitaryExamDate && <div className="mt-3 text-sm"><div className="text-xs text-muted-foreground">Sanitarni pregled</div><div>Poslednji pregled unet {fmtDate(e.sanitaryExamDate)} · sledeći rok {fmtDate(sanitaryRenewalDate(e.sanitaryExamDate))}</div><div className="mt-1 text-xs text-muted-foreground">Rok se automatski pomera za 6 meseci kada dođe datum obnove. Unesite novi datum kada pregled bude obavljen.</div></div>}
          </Panel>}

          <Panel title="Odsustva" bodyClass="p-0">
            {leaves.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Nema evidentiranih odsustava.</p> : (
              <ul className="divide-y">{leaves.map((l) => (
                <li key={l.id} className="px-4 py-2 text-xs flex justify-between gap-2"><div><div className="font-medium">{leaveTypeLabel[l.type]}</div><div className="text-muted-foreground tnum">{fmtDate(l.startDate)} – {fmtDate(l.endDate)} · {dayCount(l.startDate, l.endDate)} d</div></div><Badge variant="outline">{leaveStatusLabel[l.status]}</Badge></li>
              ))}</ul>
            )}
          </Panel>
          <EmployeeDossier employee={e} />
          {money && adjustments.length > 0 && (
            <Panel title="Korekcije" bodyClass="p-0"><ul className="divide-y">{adjustments.map((a) => <li key={a.id} className="px-4 py-2 text-xs flex justify-between"><span>{a.month} · {a.label}</span><span className="tnum">{fmtMoney(a.amount, ws.settings.currency)}</span></li>)}</ul></Panel>
          )}
          {money && <Panel title="Istorija promena plate" bodyClass="p-0">
            {salaryHistory.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Nema posebnih unosa promene plate. Trenutna procena koristi važeći ugovor ili podatke profila.</p> :
              <ul className="divide-y">{salaryHistory.map(change => <li key={change.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                <div><div className="font-medium">Važi od {change.effectiveMonth}</div><div className="text-muted-foreground">{change.payMode === 'fixed_monthly' ? 'Mesečna plata' : 'Direktna satnica'}{change.note ? ` · ${change.note}` : ''}</div></div>
                <span className="tnum whitespace-nowrap font-semibold">{fmtMoney(change.amount, ws.settings.currency)}{change.payMode === 'fixed_monthly' ? '/mes' : '/h'}</span>
              </li>)}</ul>
            }
          </Panel>}
        </div>

        <div className="space-y-4">
          {an.isLoading ? <LoadingBlock rows={4} /> : an.isError ? <ErrorBlock error={an.error} onRetry={() => an.refetch()} /> : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
                <Stat label="Obračunato" value={fmtHours(row?.actualHours ?? 0)} hint={`plan ${fmtHours(row?.plannedHours ?? 0)}`} />
                <Stat label="Noćni rad · interno" value={fmtHours(row?.nightHours ?? 0)} hint={<span className="inline-flex items-center gap-1"><Moon className="h-3 w-3" />referentno {fmtHours(row?.legalNightHours ?? 0)} ({ws.settings.legalNightStart}–{ws.settings.legalNightEnd})</span>} />
                <Stat label="Prekovremeno" value={fmtHours(row?.overtimeHours ?? 0)} hint={<span className="inline-flex items-center gap-1"><Timer className="h-3 w-3" />preko {fmtHours(ws.settings.dailyOvertimeHours)} dnevno</span>} />
                <Stat label="Manjak do 8,5 h" value={fmtHours(row?.shortfallHours ?? 0)} hint="Zbir sati ispod dnevnog praga na odrađenim danima" />
                <Stat label={money ? 'Procena' : 'Radnih dana'} value={money ? fmtMoney(row?.estimatedPay, ws.settings.currency) : String(row?.workDays ?? 0)} hint={`odsustva ${(row?.vacationDays ?? 0) + (row?.sickDays ?? 0) + (row?.otherDays ?? 0) + (money ? (row?.slavaDays ?? 0) : 0)} d · GO plaćeno ${fmtHours(row?.vacationPaidHours ?? 0)}${money && row?.slavaDays ? ` · slava ${row.slavaDays} d, plaćeno ${fmtHours(row.slavaPaidHours)}` : ''}`} />
              </div>
              <Panel title="Računica po danima">
                {row ? <CalcTable row={row} currency={ws.settings.currency} showMoney={money} /> : <p className="text-xs text-muted-foreground">Nema podataka za ovaj mesec.</p>}
              </Panel>
            </>
          )}
          <Panel title="Istorija promena" bodyClass="p-0">
            {audit.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Nema zabeleženih promena.</p> : (
              <ul className="divide-y">{audit.map((a) => <li key={a.id} className="px-4 py-2 text-xs grid grid-cols-[110px_1fr] gap-2"><span className="tnum text-muted-foreground">{fmtDateTime(a.createdAt)}</span><span><span className="font-medium">{a.action}</span> · {a.actor}{a.detail ? ` · ${a.detail}` : ''}</span></li>)}</ul>
            )}
          </Panel>
        </div>
      </div>
      <EmployeeForm open={open} onOpenChange={setOpen} employee={e} />
      <Dialog open={photoPreviewOpen} onOpenChange={setPhotoPreviewOpen}>
        <DialogContent className="max-w-3xl border-0 bg-transparent p-2 shadow-none sm:rounded-xl" data-testid="dialog-employee-photo-preview">
          <DialogHeader className="sr-only">
            <DialogTitle>Fotografija zaposlenog: {fullName(e)}</DialogTitle>
            <DialogDescription>Uvećani prikaz fotografije zaposlenog.</DialogDescription>
          </DialogHeader>
          <img
            src={`/api/hr/employees/${encodeURIComponent(e.id)}/photo?v=${e.version}`}
            alt={`Uvećana fotografija zaposlenog ${fullName(e)}`}
            className="mx-auto max-h-[85dvh] w-auto max-w-full rounded-lg object-contain"
            data-testid="img-employee-photo-preview"
          />
        </DialogContent>
      </Dialog>
      <Dialog open={pinOpen} onOpenChange={setPinOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>PIN za čekiranje zaposlenog</DialogTitle>
            <DialogDescription>Unesite novi šestocifreni PIN. PIN se čuva kao zaštićen zapis i ne može se pregledati, samo promeniti.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitAttendancePin} className="space-y-3">
            <Input autoFocus type="password" inputMode="numeric" autoComplete="new-password" maxLength={6}
              value={attendancePin} onChange={(event) => setAttendancePin(event.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="6 cifara" data-testid="input-attendance-pin" />
            {pinError && <p className="text-xs text-destructive" role="alert">{pinError}</p>}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setPinOpen(false)}>Otkaži</Button>
              <Button type="submit" disabled={saveAttendancePin.isPending || attendancePin.length !== 6} data-testid="button-save-attendance-pin">
                {saveAttendancePin.isPending ? 'Čuvanje…' : 'Sačuvaj PIN'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {money && <section className="print-only employee-profile-print">
        <h1>Profil zaposlenog</h1>
        <EmployeePrintCard employee={e} includeHistory />
      </section>}
    </div>
  );
}
