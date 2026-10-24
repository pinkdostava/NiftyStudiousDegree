import { useEffect, useState, type FormEvent } from 'react';
import { Trash2, AlertTriangle } from 'lucide-react';
import type { Employee, ScheduleEntry } from '@workspace/api-client-react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Field, ConfirmButton, Dot } from '@/components/common';
import { useWs } from '@/components/app-shell';
import { useHrMutations } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { categoryLabel, currentDate, errorMessage, errorStatus, fmtDate, fullName, weekday, weekdayShort } from '@/lib/hr';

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
  const { saveSchedule, deleteSchedule } = useHrMutations();
  const { toast } = useToast();
  const [employeeId, setEmployeeId] = useState('');
  const [shiftTypeId, setShiftTypeId] = useState('');
  const [roleAssignmentId, setRoleAssignmentId] = useState('');
  const [ps, setPs] = useState('');
  const [pe, setPe] = useState('');
  const [brk, setBrk] = useState('0');
  const [extraPlannedHours, setExtraPlannedHours] = useState('0');
  const [hasActual, setHasActual] = useState(false);
  const [as, setAs] = useState('');
  const [ae, setAe] = useState('');
  const [abrk, setAbrk] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<{ msg: string; conflict: boolean } | null>(null);
  const [confirmMultiAssignment, setConfirmMultiAssignment] = useState(false);

  useEffect(() => {
    if (!target) return;
    const en = target.entry;
    const initialTypeId = en?.shiftTypeId ?? target.shiftTypeId ?? '';
    const initialType = ws.shiftTypes.find((s) => s.id === initialTypeId);
    const initialEmployee = target.employee ?? ws.employees.find((e) => e.id === (target.entry?.employeeId ?? employeeId));
    const sectorId = target.departmentId ?? en?.departmentId ?? target.employee?.departmentId ?? '';
    setEmployeeId(target.employee?.id ?? '');
    setShiftTypeId(initialTypeId);
    setRoleAssignmentId(en?.roleAssignmentId ?? initialEmployee?.roleAssignments?.find((r) => r.departmentId === sectorId)?.id ?? '');
    setPs(en?.plannedStart ?? initialType?.start ?? ''); setPe(en?.plannedEnd ?? initialType?.end ?? ''); setBrk(String(en?.breakMinutes ?? initialType?.breakMinutes ?? 0));
    setExtraPlannedHours(String((en?.extraPlannedMinutes ?? 0) / 60));
    setHasActual(!!(en?.actualStart || en?.actualEnd));
    setAs(en?.actualStart ?? ''); setAe(en?.actualEnd ?? ''); setAbrk(en?.actualBreakMinutes != null ? String(en.actualBreakMinutes) : '');
    setNote(en?.note ?? ''); setErr(null); setConfirmMultiAssignment(false);
  }, [target, ws.shiftTypes, ws.employees]);

  const assignedEmployee = target?.employee ?? ws.employees.find((e) => e.id === employeeId);
  const targetDepartment = ws.departments.find((d) => d.id === (target?.departmentId ?? target?.entry?.departmentId ?? target?.employee?.departmentId));
  const targetDepartmentId = target?.departmentId ?? target?.entry?.departmentId ?? target?.employee?.departmentId ?? '';
  const roleOptions = (assignedEmployee?.roleAssignments ?? []).filter((r) => r.departmentId === targetDepartmentId);
  const today = currentDate();
  const employeeOptions = ws.employees.filter((e) =>
    (e.status === 'active' || !!target?.date && target.date < today) &&
    e.hiredAt <= (target?.date ?? '') && (!e.leftAt || e.leftAt >= (target?.date ?? '')));
  const st = ws.shiftTypes.find((s) => s.id === shiftTypeId);
  const pickType = (id: string) => {
    setConfirmMultiAssignment(false);
    setShiftTypeId(id);
    const t = ws.shiftTypes.find((s) => s.id === id);
    if (t?.category !== 'work') setRoleAssignmentId('');
    else if (!roleAssignmentId && roleOptions.length === 1) setRoleAssignmentId(roleOptions[0].id);
    if (t) { setPs(t.start || ''); setPe(t.end || ''); setBrk(String(t.breakMinutes ?? 0)); }
    if (t?.category !== 'work') setExtraPlannedHours('0');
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

  const performSave = (confirmed: boolean) => {
    if (!target) return;
    if (!target.employee && !employeeId) return setErr({ msg: 'Izaberite zaposlenog.', conflict: false });
    if (!shiftTypeId) return setErr({ msg: 'Izaberite tip smene.', conflict: false });
    if (st?.category === 'work' && !roleAssignmentId) return setErr({ msg: 'Izaberite poziciju za ovu smenu.', conflict: false });
    if (hasActual && (!as || !ae)) return setErr({ msg: 'Za ostvareno vreme unesite i početak i kraj, ili isključite evidenciju.', conflict: false });
    if (otherSameDayEntries.length && blockedByOtherCategory) {
      return setErr({ msg: 'Slobodan dan ili odsustvo ne može da postoji uz drugu dodelu istog dana.', conflict: true });
    }
    saveSchedule.mutate({
      data: {
        ...(target.entry ? { id: target.entry.id, version: target.entry.version } : {}),
        employeeId: target.employee?.id ?? employeeId, date: target.date, shiftTypeId,
        departmentId: target.departmentId ?? target.entry?.departmentId ?? target.employee?.departmentId,
        ...(st?.category === 'work' ? { roleAssignmentId } : {}),
        plannedStart: ps || undefined, plannedEnd: pe || undefined, breakMinutes: Number(brk) || 0,
        extraPlannedMinutes: st?.category === 'work' ? Math.round((Number(extraPlannedHours) || 0) * 60) : 0,
        ...(confirmed ? { confirmMultiAssignment: true } : {}),
        actualStart: hasActual ? as : null, actualEnd: hasActual ? ae : null,
        actualBreakMinutes: hasActual && abrk !== '' ? Number(abrk) : null,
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
    if (st?.category === 'work' && !roleAssignmentId) return setErr({ msg: 'Izaberite poziciju za ovu smenu.', conflict: false });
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

  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">{target ? assignedEmployee ? fullName(assignedEmployee) : 'Nova dodela smene' : ''}</DialogTitle>
          <DialogDescription>{target ? `${weekdayShort[weekday(target.date)]}, ${fmtDate(target.date)}` : ''}{targetDepartment ? ` · ${targetDepartment.name}` : ''} {target?.entry ? '· postojeća dodela' : '· nova dodela'}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" data-testid="form-shift">
          <fieldset disabled={readOnly} className="space-y-4">
            {target && !target.employee && !target.entry && (
              <Field label="Zaposleni">
                <Select value={employeeId} onValueChange={(value) => {
                  setEmployeeId(value); setConfirmMultiAssignment(false);
                  const selected = ws.employees.find((e) => e.id === value);
                  setRoleAssignmentId(selected?.roleAssignments?.find((r) => r.departmentId === targetDepartmentId)?.id ?? '');
                }}>
                  <SelectTrigger disabled={employeeOptions.length === 0} data-testid="select-schedule-employee"><SelectValue placeholder="Izaberite zaposlenog" /></SelectTrigger>
                  <SelectContent>
                    {employeeOptions.filter((e) => e.roleAssignments?.some((r) => r.departmentId === targetDepartmentId)).map((e) => <SelectItem key={e.id} value={e.id}>{fullName(e)}{e.nickname ? ` · ${e.nickname}` : ''} · {ws.departments.find((d) => d.id === e.departmentId)?.name ?? 'bez sektora'}</SelectItem>)}
                  </SelectContent>
                </Select>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {employeeOptions.length === 0
                    ? 'Nema zaposlenog sa angažmanom u ovom sektoru za izabrani datum. Dodajte sektor na profilu zaposlenog ili proverite datume zaposlenja.'
                    : 'Lista prikazuje zaposlene koji imaju angažman u izabranom sektoru. Ako već imaju drugu smenu tog dana, tražiće se potvrda.'}
                </span>
              </Field>
            )}
            <Field label="Tip smene">
              <Select value={shiftTypeId} onValueChange={pickType}>
                <SelectTrigger data-testid="select-shift-type"><SelectValue placeholder="Izaberite tip" /></SelectTrigger>
                <SelectContent>{ws.shiftTypes.map((s) => <SelectItem key={s.id} value={s.id}><span className="flex items-center gap-2"><Dot color={s.color} /><span className="tnum text-xs w-8">{s.code}</span>{s.name} <span className="text-muted-foreground text-xs">· {categoryLabel[s.category]}</span></span></SelectItem>)}</SelectContent>
              </Select>
            </Field>
            {ws.shiftTypes.length === 0 && <p className="text-xs text-amber-700">Nema definisanih tipova smena. Dodajte ih u Podešavanjima.</p>}
            {st?.category === 'work' && (
              <Field label="Pozicija u smeni *">
                <Select value={roleAssignmentId} onValueChange={setRoleAssignmentId}>
                  <SelectTrigger data-testid="select-schedule-position"><SelectValue placeholder="Izaberite poziciju" /></SelectTrigger>
                  <SelectContent>{roleOptions.map((r) => {
                    const pos = ws.positions.find((p) => p.id === r.positionId);
                    return <SelectItem key={r.id} value={r.id}>{pos?.name ?? 'Bez pozicije'}{roleOptions.length > 1 ? ` · ${ws.departments.find((d) => d.id === r.departmentId)?.name ?? ''}` : ''}</SelectItem>;
                  })}</SelectContent>
                </Select>
                {roleOptions.length === 0 && <span className="mt-1 block text-xs text-amber-700">Zaposlenom prvo dodajte ovaj sektor i poziciju u profilu.</span>}
              </Field>
            )}
            <div className="rounded-lg border p-3 space-y-3">
              <div className="text-xs font-semibold">Planirano</div>
              <div className="grid grid-cols-3 gap-2">
                <Field label="Od"><Input type="time" value={ps} onChange={(e) => setPs(e.target.value)} data-testid="input-planned-start" /></Field>
                <Field label="Do"><Input type="time" value={pe} onChange={(e) => setPe(e.target.value)} data-testid="input-planned-end" /></Field>
                <Field label="Pauza (min)"><Input type="number" min={0} value={brk} onChange={(e) => setBrk(e.target.value)} data-testid="input-break" /></Field>
              </div>
              {st?.category === 'work' && (
                <div>
                  <Field label="Dodatno planirano vreme (sati)">
                    <Input type="number" min={0} max={24} step={0.5} value={extraPlannedHours}
                      onChange={(e) => setExtraPlannedHours(e.target.value)} data-testid="input-extra-planned-hours" />
                  </Field>
                  <p className="mt-1 text-[11px] text-muted-foreground">Dodaje se na kraj smene. Ako nema unetog stvarnog vremena, uključuje se u obračun kao odrađeno.</p>
                </div>
              )}
              {overnight && <p className="text-[11px] text-primary">Smena prelazi ponoć, završava se narednog dana.</p>}
            </div>
            <div className="rounded-lg border p-3 space-y-3">
              <div className="flex items-center justify-between">
                <div><div className="text-xs font-semibold">Stvarno vreme</div><div className="text-[11px] text-muted-foreground">Kada unesete stvarno vreme, ono zamenjuje plan u obračunu. Ako ga ne unesete, računa se plan.</div></div>
                <Switch checked={hasActual} onCheckedChange={setHasActual} data-testid="switch-actual" />
              </div>
              {hasActual && (
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Od"><Input type="time" value={as} onChange={(e) => setAs(e.target.value)} data-testid="input-actual-start" /></Field>
                  <Field label="Do"><Input type="time" value={ae} onChange={(e) => setAe(e.target.value)} data-testid="input-actual-end" /></Field>
                  <Field label="Pauza (min)"><Input type="number" min={0} value={abrk} onChange={(e) => setAbrk(e.target.value)} placeholder="kao plan" data-testid="input-actual-break" /></Field>
                </div>
              )}
              {actualOvernight && <p className="text-[11px] text-primary">Ostvareno vreme prelazi ponoć.</p>}
            </div>
            <Field label="Napomena"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} data-testid="input-shift-note" /></Field>
          </fieldset>
          {confirmMultiAssignment && !blockedByOtherCategory && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-3 text-xs text-amber-950" data-testid="confirm-multi-assignment">
              <div className="font-semibold">Zaposleni već ima drugu smenu tog dana{existingAssignmentSummary ? `: ${existingAssignmentSummary}` : '.'}</div>
              <p className="mt-1">Da li ste sigurni da mu dodelite dodatnu smenu? Planirana vremena ne smeju da se preklapaju.</p>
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
            {target?.entry && !readOnly ? (
              <ConfirmButton title="Očistiti polje?" description="Ova dodela smene biće obrisana." confirmLabel="Očisti" onConfirm={clear}
                trigger={(o) => <Button type="button" variant="outline" className="text-destructive" onClick={o} data-testid="button-clear-cell"><Trash2 className="h-4 w-4 mr-1.5" />Očisti polje</Button>} />
            ) : <span />}
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>{readOnly ? 'Zatvori' : 'Otkaži'}</Button>
              {!readOnly && <Button type="submit" disabled={saveSchedule.isPending || (!target?.employee && !employeeId) || confirmMultiAssignment} data-testid="button-save-shift">{saveSchedule.isPending ? 'Čuvanje…' : 'Sačuvaj'}</Button>}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
