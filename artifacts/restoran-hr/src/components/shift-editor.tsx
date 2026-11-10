import { useEffect, useState, type FormEvent } from 'react';
import { Trash2, AlertTriangle } from 'lucide-react';
import type { Employee, ScheduleEntry } from '@workspace/api-client-react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Field, ConfirmButton } from '@/components/common';
import { SearchableSelect } from '@/components/searchable-select';
import { useWs } from '@/components/app-shell';
import { useHrMutations } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { categoryLabel, currentDate, errorMessage, errorStatus, fmtDate, fmtHours, fmtMoney, fmtNum, fullName, weekday, weekdayShort } from '@/lib/hr';
import { orderShiftTypes } from '@/components/sector-schedule';
import { effectivePlannedEnd, nightHoursInWindow, shiftDurationMinutes } from '@/lib/shift-hours';

export type CellTarget = {
  employee?: Employee;
  date: string;
  entry?: ScheduleEntry;
  departmentId?: string;
  shiftTypeId?: string;
  entriesForDay?: ScheduleEntry[];
};

export function ShiftEditor({ target, onClose, readOnly }: { target: CellTarget | null; onClose: () => void; readOnly: boolean }) {
  const ws = useWs();
  const { saveSchedule, deleteSchedule, saveRecord } = useHrMutations();
  const { toast } = useToast();
  const [employeeId, setEmployeeId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [departmentSelectionExplicit, setDepartmentSelectionExplicit] = useState(false);
  const [shiftTypeId, setShiftTypeId] = useState('');
  const [ps, setPs] = useState('');
  const [pe, setPe] = useState('');
  const [hasActual, setHasActual] = useState(false);
  const [as, setAs] = useState('');
  const [ae, setAe] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<{ msg: string; conflict: boolean } | null>(null);
  const [confirmMultiAssignment, setConfirmMultiAssignment] = useState(false);

  useEffect(() => {
    if (!target) return;
    const en = target.entry;
    const initialTypeId = en?.shiftTypeId ?? target.shiftTypeId ?? '';
    const initialType = ws.shiftTypes.find((s) => s.id === initialTypeId);
    setEmployeeId(target.employee?.id ?? '');
    setDepartmentId(en?.departmentId ?? target.departmentId ?? target.employee?.departmentId ?? '');
    setDepartmentSelectionExplicit(Boolean(
      en?.departmentId && en.departmentId !== target.employee?.departmentId ||
      !en && !target.employee && target.departmentId
    ));
    setShiftTypeId(initialTypeId);
    setPs(en?.plannedStart ?? initialType?.start ?? '');
    setPe(en?.plannedStart && en?.plannedEnd
      ? effectivePlannedEnd(en)
      : en?.plannedEnd ?? initialType?.end ?? '');
    setHasActual(!!(en?.actualStart || en?.actualEnd));
    setAs(en?.actualStart ?? ''); setAe(en?.actualEnd ?? '');
    setNote(en?.note ?? ''); setErr(null); setConfirmMultiAssignment(false);
  }, [target, ws.shiftTypes]);

  const assignedEmployee = target?.employee ?? ws.employees.find((e) => e.id === employeeId);
  const selectedDepartmentId = departmentId || target?.entry?.departmentId || target?.departmentId || assignedEmployee?.departmentId || '';
  const targetDepartment = ws.departments.find((d) => d.id === selectedDepartmentId);
  const today = currentDate();
  const historicalOwnerEdit = !!target?.date && target.date < today && ws.role === 'owner';
  const employeeOptions = ws.employees.filter((e) =>
    (e.status === 'active' || !!target?.date && target.date < today) &&
    (historicalOwnerEdit || e.hiredAt <= (target?.date ?? '')) &&
    (!e.leftAt || e.leftAt >= (target?.date ?? '')));
  const employeePickerOptions = employeeOptions.map((e) => {
    const departmentName = ws.departments.find((d) => d.id === e.departmentId)?.name ?? 'bez sektora';
    return {
      value: e.id,
      label: `${fullName(e)}${e.nickname ? ` · ${e.nickname}` : ''}`,
      searchText: `${fullName(e)} ${e.nickname ?? ''} ${departmentName}`,
      description: departmentName,
    };
  });
  const st = ws.shiftTypes.find((s) => s.id === shiftTypeId);
  const normalizeDepartmentName = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('sr-Latn');
  const isDailyWageSector = (departmentId?: string) => {
    const department = ws.departments.find(item => item.id === departmentId);
    if (!department) return false;
    const normalized = normalizeDepartmentName(department.name);
    return normalized === 'lozaci' || normalized === 'ciscenje lokala';
  };
  const dailyWageDepartmentForShift = (shift?: typeof st) => {
    if (shift?.category !== 'work') return undefined;
    const shiftName = normalizeDepartmentName(shift.name);
    const shiftLabel = `${shiftName} ${normalizeDepartmentName(shift.code)}`;
    return ws.departments.find((department) => {
      if (!isDailyWageSector(department.id)) return false;
      const departmentName = normalizeDepartmentName(department.name);
      return shiftName === departmentName || shiftName.startsWith(`${departmentName} `)
        || departmentName === 'lozaci' && shiftLabel.includes('loz')
        || departmentName === 'ciscenje lokala' && shiftLabel.includes('cisc');
    });
  };
  const dailyWageDepartmentForAssignment = (shift?: typeof st, departmentId?: string) =>
    (isDailyWageSector(departmentId) ? ws.departments.find((department) => department.id === departmentId) : undefined)
      ?? dailyWageDepartmentForShift(shift);
  const dailyWageDepartment = isDailyWageSector(selectedDepartmentId)
    ? ws.departments.find((department) => department.id === selectedDepartmentId)
    : departmentSelectionExplicit ? undefined : dailyWageDepartmentForShift(st);
  const effectiveDepartmentId = dailyWageDepartment?.id ?? selectedDepartmentId ?? targetDepartment?.id ?? assignedEmployee?.departmentId;
  const pickType = (id: string) => {
    setConfirmMultiAssignment(false);
    setShiftTypeId(id);
    const t = ws.shiftTypes.find((s) => s.id === id);
    if (t) { setPs(t.start || ''); setPe(t.end || ''); }
  };
  const currentEmployeeId = target?.employee?.id ?? employeeId;
  const otherSameDayEntries = (target?.entriesForDay ?? []).filter((entry) =>
    entry.employeeId === currentEmployeeId && entry.id !== target?.entry?.id);
  const blockedByOtherCategory = otherSameDayEntries.some((entry) =>
    ws.shiftTypes.find((shift) => shift.id === entry.shiftTypeId)?.category !== 'work' || st?.category !== 'work');
  const existingAssignmentSummary = otherSameDayEntries.map((entry) => {
    const sector = ws.departments.find((d) => d.id === (entry.departmentId ?? ws.employees.find((e) => e.id === entry.employeeId)?.departmentId));
    const shift = ws.shiftTypes.find((s) => s.id === entry.shiftTypeId);
    return [sector?.name, shift?.name].filter(Boolean).join(' · ');
  }).filter(Boolean).join(', ');
  const overnight = ps && pe && pe <= ps && st?.category === 'work';
  const actualOvernight = hasActual && as && ae && ae <= as;
  const currentStart = hasActual && as && ae ? as : ps;
  const currentEnd = hasActual && as && ae ? ae : pe;
  const countedWorkIntervals = [
    ...(st?.category === 'work' && !dailyWageDepartment && currentStart && currentEnd
      ? [{ start: currentStart, end: currentEnd }] : []),
    ...otherSameDayEntries.flatMap(entry => {
      const otherShift = ws.shiftTypes.find(shift => shift.id === entry.shiftTypeId);
      if (otherShift?.category !== 'work') return [];
      const otherDepartmentId = entry.departmentId ?? ws.employees.find(employee => employee.id === entry.employeeId)?.departmentId;
      if (dailyWageDepartmentForAssignment(otherShift, otherDepartmentId)) return [];
      const start = entry.actualStart && entry.actualEnd ? entry.actualStart : entry.plannedStart;
      const end = entry.actualStart && entry.actualEnd
        ? entry.actualEnd
        : effectivePlannedEnd(entry);
      return start && end ? [{ start, end }] : [];
    }),
  ];
  const dailyHours = countedWorkIntervals.reduce((total, interval) =>
    total + shiftDurationMinutes(interval.start, interval.end) / 60, 0);
  const dailyThreshold = Number(ws.settings.dailyOvertimeHours ?? 8.5);
  const dailyOvertime = Math.max(0, dailyHours - dailyThreshold);
  const dailyShortfall = dailyHours > 0 ? Math.max(0, dailyThreshold - dailyHours) : 0;
  const dailyNightHours = countedWorkIntervals.reduce((total, interval) =>
    total + nightHoursInWindow(
      interval.start, interval.end,
      ws.settings.nightStart ?? '22:00', ws.settings.nightEnd ?? '04:00',
    ), 0);

  const performSave = (confirmed: boolean) => {
    if (!target) return;
    if (!target.employee && !employeeId) return setErr({ msg: 'Izaberite zaposlenog.', conflict: false });
    if (!shiftTypeId) return setErr({ msg: 'Izaberite tip smene.', conflict: false });
    if (hasActual && !as) return setErr({ msg: 'Za ostvareno vreme unesite početak smene.', conflict: false });
    if (otherSameDayEntries.length && blockedByOtherCategory) {
      return setErr({ msg: 'Slobodan dan ili odsustvo ne može da postoji uz drugu dodelu istog dana.', conflict: true });
    }
    saveSchedule.mutate({
      data: {
        ...(target.entry ? { id: target.entry.id, version: target.entry.version } : {}),
        employeeId: target.employee?.id ?? employeeId, date: target.date, shiftTypeId,
         departmentId: effectiveDepartmentId,
        plannedStart: ps || undefined, plannedEnd: pe || undefined,
        extraPlannedMinutes: 0,
        reducedWorkMinutes: 0,
        ...(confirmed ? { confirmMultiAssignment: true } : {}),
        actualStart: hasActual ? as : null, actualEnd: hasActual ? ae : null,
        note,
      },
    }, {
      onSuccess: () => { toast({ title: 'Smena sačuvana' }); onClose(); },
      onError: (e) => {
        const msg = errorMessage(e);
        if (errorStatus(e) === 409 && msg.includes('već ima planiranu smenu tog dana')) {
          setErr(null); setConfirmMultiAssignment(true); return;
        }
        setErr({ msg, conflict: errorStatus(e) === 409 });
      },
    });
  };
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!target) return;
    if (!target.employee && !employeeId) return setErr({ msg: 'Izaberite zaposlenog.', conflict: false });
    if (!shiftTypeId) return setErr({ msg: 'Izaberite tip smene.', conflict: false });
    if (hasActual && (!as || !ae)) return setErr({ msg: 'Za ostvareno vreme unesite i početak i kraj, ili isključite evidenciju.', conflict: false });
    if (otherSameDayEntries.length && blockedByOtherCategory) {
      return setErr({ msg: 'Slobodan dan ili odsustvo ne može da postoji uz drugu dodelu istog dana.', conflict: true });
    }
    if (!target.entry && otherSameDayEntries.length) {
      setErr(null);
      setConfirmMultiAssignment(true);
      return;
    }
    performSave(false);
  };

  const clear = () => {
    if (!target?.entry) return;
    deleteSchedule.mutate({ id: target.entry.id }, { onSuccess: () => { toast({ title: 'Polje očišćeno' }); onClose(); }, onError: (e) => setErr({ msg: errorMessage(e), conflict: errorStatus(e) === 409 }) });
  };
  const skipSlava = () => {
    const employee = target?.employee ?? assignedEmployee;
    if (!target?.entry?.autoGenerated || !employee) return;
    saveRecord.mutate({
      kind: 'slavaOverrides',
      data: { employeeId: employee.id, date: target.date },
    }, {
      onSuccess: () => {
        toast({ title: 'Dan slave je uklonjen iz ovogodišnjeg rasporeda' });
        onClose();
      },
    });
  };

  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">{target ? assignedEmployee ? fullName(assignedEmployee) : 'Nova dodela smene' : ''}</DialogTitle>
          <DialogDescription>{target ? `${weekdayShort[weekday(target.date)]}, ${fmtDate(target.date)}` : ''}{targetDepartment ? ` · ${targetDepartment.name}` : ''} {target?.entry?.autoGenerated ? (ws.role === 'owner' ? '· slava iz profila; datum se menja u profilu zaposlenog' : '· automatsko plaćeno odsustvo') : target?.entry ? '· postojeća dodela' : '· nova dodela'}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" data-testid="form-shift">
          {target?.entry?.autoGenerated && ws.role === 'owner' && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
              Ovo je automatski upisan dan slave. Možete ga ukloniti samo za ovu godinu; datum slave u profilu ostaje nepromenjen.
            </div>
          )}
          <fieldset disabled={readOnly || !!target?.entry?.autoGenerated} className="space-y-4">
            {target && !target.employee && !target.entry && (
              <Field label="Zaposleni">
                <SearchableSelect
                  value={employeeId}
                  onValueChange={(value) => {
                    setEmployeeId(value);
                    if (!target?.entry?.departmentId && !target?.departmentId) {
                      setDepartmentId(ws.employees.find((employee) => employee.id === value)?.departmentId ?? '');
                      setDepartmentSelectionExplicit(false);
                    }
                    setConfirmMultiAssignment(false);
                  }}
                  options={employeePickerOptions}
                  placeholder="Izaberite zaposlenog"
                  searchPlaceholder="Pretraži ime ili nadimak…"
                  emptyText="Nema zaposlenog koji odgovara pretrazi."
                  disabled={employeeOptions.length === 0}
                  testId="select-schedule-employee"
                  inputTestId="input-search-schedule-employee"
                />
                <span className="mt-1 block text-xs text-muted-foreground">
                  {employeeOptions.length === 0
                    ? 'Nijedan profil nema period zaposlenja koji obuhvata ovaj datum. Proverite datume zaposlenja i odlaska.'
                    : historicalOwnerEdit
                    ? 'Vlasnik može da unese istorijsku smenu i pre datuma zaposlenja; datum u profilu ostaje nepromenjen. Datumi posle odlaska nisu dozvoljeni.'
                    : 'Za raniji datum možete izabrati i bivšeg zaposlenog koji je tada bio u periodu zaposlenja. Ako već ima drugu smenu tog dana, tražiće se potvrda.'}
                </span>
              </Field>
            )}
            <Field label="Tip smene">
              <SearchableSelect
                value={shiftTypeId}
                onValueChange={pickType}
                options={orderShiftTypes(ws.shiftTypes).map((shift) => ({
                  value: shift.id,
                  label: `${shift.code} · ${shift.name}`,
                  searchText: `${shift.code} ${shift.name} ${categoryLabel[shift.category]} ${shift.start} ${shift.end}`,
                  description: `${shift.start}–${shift.end} · ${categoryLabel[shift.category]}`,
                  disabled: ws.role !== 'owner' && shift.id === 'shift-slava',
                }))}
                placeholder="Izaberite tip smene"
                searchPlaceholder="Pretraži šifru ili naziv smene…"
                emptyText="Nema smene koja odgovara pretrazi."
                disabled={ws.shiftTypes.length === 0}
                testId="select-shift-type"
                inputTestId="input-search-shift-type"
              />
            </Field>
            <Field label="Sektor za ovu smenu">
              <SearchableSelect
                value={selectedDepartmentId}
                onValueChange={(value) => {
                  setDepartmentId(value);
                  setDepartmentSelectionExplicit(true);
                }}
                options={ws.departments.map((department) => ({
                  value: department.id,
                  label: department.name,
                  searchText: department.name,
                }))}
                placeholder="Izaberite sektor"
                searchPlaceholder="Pretraži sektore…"
                emptyText="Nema sektora koji odgovara pretrazi."
                disabled={ws.departments.length === 0}
                testId="select-schedule-department"
                inputTestId="input-search-schedule-department"
              />
              <span className="mt-1 block text-xs text-muted-foreground">
                Ovaj izbor važi samo za ovu dodelu i ne menja primarni sektor zaposlenog.
              </span>
            </Field>
            {ws.shiftTypes.length === 0 && <p className="text-xs text-amber-700">Nema definisanih tipova smena. Dodajte ih u Podešavanjima.</p>}
            <div className="rounded-lg border p-3 space-y-3">
              <div className="text-xs font-semibold">Planirano</div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Od"><Input type="time" value={ps} onChange={(e) => setPs(e.target.value)} data-testid="input-planned-start" /></Field>
                <Field label="Do"><Input type="time" value={pe} onChange={(e) => setPe(e.target.value)} data-testid="input-planned-end" /></Field>
              </div>
              {st?.category === 'work' && countedWorkIntervals.length > 0 && (
                <p className="rounded-md bg-muted px-3 py-2 text-xs tnum" aria-live="polite" data-testid="daily-hours-breakdown">
                  Dnevni zbir: {fmtHours(dailyHours)} · prekovremeno: {fmtHours(dailyOvertime)} · noćno: {fmtHours(dailyNightHours)}
                  {dailyShortfall > 0 ? ` · manjak do ${fmtHours(dailyThreshold)}: ${fmtHours(dailyShortfall)}` : ''}
                </p>
              )}
              {st?.category === 'work' && dailyWageDepartment && (
                <p className="rounded-md bg-orange-50 px-3 py-2 text-xs text-orange-900" data-testid="daily-wage-assignment">
                  Ova dodela se obračunava samo kao dnevnica sektora {dailyWageDepartment.name}: {fmtMoney(dailyWageDepartment.dailyRate ?? 0, ws.settings.currency)} po danu. Sati smene ne ulaze u satni obračun.
                </p>
              )}
              {overnight && <p className="text-[11px] text-primary">Smena prelazi ponoć, završava se narednog dana.</p>}
            </div>
            <div className="rounded-lg border p-3 space-y-3">
              <div className="flex items-center justify-between">
                <div><div className="text-xs font-semibold">Stvarno vreme</div><div className="text-[11px] text-muted-foreground">Obračun koristi stvarno vreme kada unesete početak i kraj smene.</div></div>
                <Switch checked={hasActual} onCheckedChange={setHasActual} data-testid="switch-actual" />
              </div>
              {hasActual && (
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Od"><Input type="time" value={as} onChange={(e) => setAs(e.target.value)} data-testid="input-actual-start" /></Field>
                  <Field label="Do"><Input type="time" value={ae} onChange={(e) => setAe(e.target.value)} data-testid="input-actual-end" /></Field>
                </div>
              )}
              {actualOvernight && <p className="text-[11px] text-primary">Ostvareno vreme prelazi ponoć.</p>}
            </div>
            <Field label="Napomena"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} data-testid="input-shift-note" /></Field>
          </fieldset>
          {confirmMultiAssignment && !blockedByOtherCategory && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-3 text-xs text-amber-950" data-testid="confirm-multi-assignment">
              <div className="font-semibold">Zaposleni već ima drugu smenu tog dana{existingAssignmentSummary ? `: ${existingAssignmentSummary}` : '.'}</div>
              <p className="mt-1">
                Dodatne planirane smene istog dana mogu da se preklapaju uz vašu potvrdu. Stvarna čekiranja i dalje ne smeju da se preklapaju.
                Ako je ovo samo izlazak i povratak u istoj smeni, koristite „Čekiraj odlazak“ pa „Čekiraj povratak“ na istoj smeni — vreme odsustva se tada ne računa kao rad.
                Dok stvarna vremena nisu evidentirana, obračun koristi planirano trajanje svake dodele.
              </p>
              <div className="mt-2 flex justify-end gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setConfirmMultiAssignment(false)}>Nazad</Button>
                <Button type="button" size="sm" onClick={() => performSave(true)} disabled={saveSchedule.isPending} data-testid="button-confirm-multi-assignment">
                  {saveSchedule.isPending ? 'Čuvanje…' : 'Da, potvrdi dodatnu smenu'}
                </Button>
              </div>
            </div>
          )}
          {err && (
            <div className={`rounded-md px-3 py-2 text-xs flex gap-2 ${err.conflict ? 'bg-amber-50 text-amber-900 border border-amber-200' : 'bg-destructive/10 text-destructive'}`} data-testid="text-shift-error">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <div>{err.msg}{err.conflict && <div className="mt-1">Vaše izmene nisu upisane preko tuđih. Ako je polje vezano za odobreno odsustvo, izmenite ga u Odsustvima. Inače zatvorite prozor (podaci su osveženi) i otvorite polje ponovo.</div>}</div>
            </div>
          )}
          <DialogFooter className="gap-2 sm:justify-between">
            {target?.entry?.autoGenerated && ws.role === 'owner' ? (
              <ConfirmButton
                title="Ukloniti slavu iz ovogodišnjeg rasporeda?"
                description={<>Plaćena slava za <b>{assignedEmployee ? fullName(assignedEmployee) : 'zaposlenog'}</b> na datum <b>{target.date}</b> biće uklonjena iz rasporeda i obračuna za ovu godinu. Datum slave u profilu ostaje sačuvan i pojaviće se naredne godine.</>}
                confirmLabel={saveRecord.isPending ? 'Uklanjanje…' : 'Ukloni ovaj dan'}
                onConfirm={skipSlava}
                trigger={(o) => <Button type="button" variant="outline" className="text-destructive" onClick={o} disabled={saveRecord.isPending} data-testid="button-remove-slava"><Trash2 className="h-4 w-4 mr-1.5" />Ukloni ovaj dan slave</Button>}
              />
            ) : target?.entry && !readOnly ? (
              <ConfirmButton title="Očistiti polje?" description="Ova dodela smene biće obrisana." confirmLabel="Očisti" onConfirm={clear}
                trigger={(o) => <Button type="button" variant="outline" className="text-destructive" onClick={o} data-testid="button-clear-cell"><Trash2 className="h-4 w-4 mr-1.5" />Očisti polje</Button>} />
            ) : <span />}
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>{readOnly ? 'Zatvori' : 'Otkaži'}</Button>
              {!readOnly && !target?.entry?.autoGenerated && <Button type="submit" disabled={saveSchedule.isPending || (!target?.employee && !employeeId) || confirmMultiAssignment} data-testid="button-save-shift">{saveSchedule.isPending ? 'Čuvanje…' : 'Sačuvaj'}</Button>}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
