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
import { categoryLabel, errorMessage, errorStatus, fmtDate, fullName, weekday, weekdayShort } from '@/lib/hr';

export type CellTarget = {
  employee?: Employee;
  date: string;
  entry?: ScheduleEntry;
  departmentId?: string;
  shiftTypeId?: string;
  assignedEmployeeIds?: string[];
};

export function ShiftEditor({ target, onClose, readOnly }: { target: CellTarget | null; onClose: () => void; readOnly: boolean }) {
  const ws = useWs();
  const { saveSchedule, deleteSchedule } = useHrMutations();
  const { toast } = useToast();
  const [employeeId, setEmployeeId] = useState('');
  const [shiftTypeId, setShiftTypeId] = useState('');
  const [ps, setPs] = useState('');
  const [pe, setPe] = useState('');
  const [brk, setBrk] = useState('0');
  const [hasActual, setHasActual] = useState(false);
  const [as, setAs] = useState('');
  const [ae, setAe] = useState('');
  const [abrk, setAbrk] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<{ msg: string; conflict: boolean } | null>(null);

  useEffect(() => {
    if (!target) return;
    const en = target.entry;
    const initialTypeId = en?.shiftTypeId ?? target.shiftTypeId ?? '';
    const initialType = ws.shiftTypes.find((s) => s.id === initialTypeId);
    setEmployeeId(target.employee?.id ?? '');
    setShiftTypeId(initialTypeId);
    setPs(en?.plannedStart ?? initialType?.start ?? ''); setPe(en?.plannedEnd ?? initialType?.end ?? ''); setBrk(String(en?.breakMinutes ?? initialType?.breakMinutes ?? 0));
    setHasActual(!!(en?.actualStart || en?.actualEnd));
    setAs(en?.actualStart ?? ''); setAe(en?.actualEnd ?? ''); setAbrk(en?.actualBreakMinutes != null ? String(en.actualBreakMinutes) : '');
    setNote(en?.note ?? ''); setErr(null);
  }, [target, ws.shiftTypes]);

  const assignedEmployee = target?.employee ?? ws.employees.find((e) => e.id === employeeId);
  const employeeOptions = target?.departmentId
    ? ws.employees.filter((e) => e.status === 'active' && e.departmentId === target.departmentId &&
      !target.assignedEmployeeIds?.includes(e.id) &&
      e.hiredAt <= target.date && (!e.leftAt || e.leftAt >= target.date))
    : [];
  const st = ws.shiftTypes.find((s) => s.id === shiftTypeId);
  const pickType = (id: string) => {
    setShiftTypeId(id);
    const t = ws.shiftTypes.find((s) => s.id === id);
    if (t) { setPs(t.start || ''); setPe(t.end || ''); setBrk(String(t.breakMinutes ?? 0)); }
  };
  const overnight = ps && pe && pe <= ps && st?.category === 'work';
  const actualOvernight = hasActual && as && ae && ae <= as;

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!target) return;
    if (!target.employee && !employeeId) return setErr({ msg: 'Izaberite zaposlenog.', conflict: false });
    if (!shiftTypeId) return setErr({ msg: 'Izaberite tip smene.', conflict: false });
    if (hasActual && (!as || !ae)) return setErr({ msg: 'Za ostvareno vreme unesite i početak i kraj, ili isključite evidenciju.', conflict: false });
    saveSchedule.mutate({
      data: {
        employeeId: target.employee?.id ?? employeeId, date: target.date, shiftTypeId,
        plannedStart: ps || undefined, plannedEnd: pe || undefined, breakMinutes: Number(brk) || 0,
        actualStart: hasActual ? as : null, actualEnd: hasActual ? ae : null,
        actualBreakMinutes: hasActual && abrk !== '' ? Number(abrk) : null,
        note, ...(target.entry ? { version: target.entry.version } : {}),
      },
    }, {
      onSuccess: () => { toast({ title: 'Smena sačuvana' }); onClose(); },
      onError: (e) => setErr({ msg: errorMessage(e), conflict: errorStatus(e) === 409 }),
    });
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
          <DialogDescription>{target ? `${weekdayShort[weekday(target.date)]}, ${fmtDate(target.date)}` : ''} {target?.entry ? '· postojeći unos' : '· prazno polje'}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" data-testid="form-shift">
          <fieldset disabled={readOnly} className="space-y-4">
            {target && !target.employee && !target.entry && (
              <Field label="Zaposleni">
                <Select value={employeeId} onValueChange={setEmployeeId}>
                  <SelectTrigger disabled={employeeOptions.length === 0} data-testid="select-schedule-employee"><SelectValue placeholder="Izaberite zaposlenog" /></SelectTrigger>
                  <SelectContent>
                    {employeeOptions.map((e) => <SelectItem key={e.id} value={e.id}>{fullName(e)}{e.nickname ? ` · ${e.nickname}` : ''}</SelectItem>)}
                  </SelectContent>
                </Select>
                {employeeOptions.length === 0 && <span className="mt-1 block text-xs text-muted-foreground">Nema slobodnih zaposlenih u ovom sektoru za izabrani dan. Zaposleni sa već unetom smenom nisu ponuđeni.</span>}
              </Field>
            )}
            <Field label="Tip smene">
              <Select value={shiftTypeId} onValueChange={pickType}>
                <SelectTrigger data-testid="select-shift-type"><SelectValue placeholder="Izaberite tip" /></SelectTrigger>
                <SelectContent>{ws.shiftTypes.map((s) => <SelectItem key={s.id} value={s.id}><span className="flex items-center gap-2"><Dot color={s.color} /><span className="tnum text-xs w-8">{s.code}</span>{s.name} <span className="text-muted-foreground text-xs">· {categoryLabel[s.category]}</span></span></SelectItem>)}</SelectContent>
              </Select>
            </Field>
            {ws.shiftTypes.length === 0 && <p className="text-xs text-amber-700">Nema definisanih tipova smena. Dodajte ih u Podešavanjima.</p>}
            <div className="rounded-lg border p-3 space-y-3">
              <div className="text-xs font-semibold">Planirano</div>
              <div className="grid grid-cols-3 gap-2">
                <Field label="Od"><Input type="time" value={ps} onChange={(e) => setPs(e.target.value)} data-testid="input-planned-start" /></Field>
                <Field label="Do"><Input type="time" value={pe} onChange={(e) => setPe(e.target.value)} data-testid="input-planned-end" /></Field>
                <Field label="Pauza (min)"><Input type="number" min={0} value={brk} onChange={(e) => setBrk(e.target.value)} data-testid="input-break" /></Field>
              </div>
              {overnight && <p className="text-[11px] text-primary">Smena prelazi ponoć, završava se narednog dana.</p>}
            </div>
            <div className="rounded-lg border p-3 space-y-3">
              <div className="flex items-center justify-between">
                <div><div className="text-xs font-semibold">Ostvareno</div><div className="text-[11px] text-muted-foreground">Ne izvodi se iz plana. Unosi se samo stvarno vreme.</div></div>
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
          {err && (
            <div className={`rounded-md px-3 py-2 text-xs flex gap-2 ${err.conflict ? 'bg-amber-50 text-amber-900 border border-amber-200' : 'bg-destructive/10 text-destructive'}`} data-testid="text-shift-error">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <div>{err.msg}{err.conflict && <div className="mt-1">Vaše izmene nisu upisane preko tuđih. Ako je polje vezano za odobreno odsustvo, izmenite ga u Odsustvima. Inače zatvorite prozor (podaci su osveženi) i otvorite polje ponovo.</div>}</div>
            </div>
          )}
          <DialogFooter className="gap-2 sm:justify-between">
            {target?.entry && !readOnly ? (
              <ConfirmButton title="Očistiti polje?" description="Unos za ovaj dan biće obrisan." confirmLabel="Očisti" onConfirm={clear}
                trigger={(o) => <Button type="button" variant="outline" className="text-destructive" onClick={o} data-testid="button-clear-cell"><Trash2 className="h-4 w-4 mr-1.5" />Očisti polje</Button>} />
            ) : <span />}
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>{readOnly ? 'Zatvori' : 'Otkaži'}</Button>
              {!readOnly && <Button type="submit" disabled={saveSchedule.isPending || (!target?.employee && !employeeId)} data-testid="button-save-shift">{saveSchedule.isPending ? 'Čuvanje…' : 'Sačuvaj'}</Button>}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
