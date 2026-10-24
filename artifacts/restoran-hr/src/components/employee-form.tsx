import { useEffect, useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Employee, EmployeeRoleAssignment } from '@workspace/api-client-react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Field } from '@/components/common';
import { useWs } from '@/components/app-shell';
import { useHrMutations } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { can, errorMessage } from '@/lib/hr';

type FormState = {
  firstName: string; lastName: string; nickname: string; phone: string; email: string;
  roles: Array<{ id: string; departmentId: string; positionId: string; payMode: 'fixed_monthly' | 'hourly'; salary: string; hourlyRate: string }>;
  status: 'active' | 'inactive'; hiredAt: string; leftAt: string;
  monthlyHours: string; weeklyHours: string; contractType: NonNullable<Employee['contractType']>;
  annualLeaveDays: string; leaveYear: string; note: string;
};

const newRoleId = () => globalThis.crypto?.randomUUID?.() ?? `role-${Date.now()}-${Math.random().toString(36).slice(2)}`;
function toForm(e?: Employee | null): FormState {
  const existingRoles = e?.roleAssignments?.length ? e.roleAssignments : e ? [{
    id: `legacy:${e.departmentId}:${e.positionId ?? ''}`, departmentId: e.departmentId, positionId: e.positionId ?? '',
    payMode: e.payMode ?? (Number(e.salary) > 0 ? 'fixed_monthly' : 'hourly'), salary: e.salary ?? 0, hourlyRate: e.hourlyRate ?? 0,
  } as EmployeeRoleAssignment] : [];
  return {
    firstName: e?.firstName ?? '', lastName: e?.lastName ?? '', nickname: e?.nickname ?? '', phone: e?.phone ?? '', email: e?.email ?? '',
    roles: existingRoles.map((r) => ({ id: r.id, departmentId: r.departmentId, positionId: r.positionId ?? '',
      payMode: r.payMode, salary: String(r.salary ?? 0), hourlyRate: String(r.hourlyRate ?? 0) })),
    status: e?.status ?? 'active',
    hiredAt: e?.hiredAt ?? new Date().toISOString().slice(0, 10), leftAt: e?.leftAt ?? '',
    monthlyHours: e?.monthlyHours != null ? String(e.monthlyHours) : '', weeklyHours: String(e?.weeklyHours ?? 0),
    contractType: e?.contractType ?? 'other',
    annualLeaveDays: e?.annualLeaveDays != null ? String(e.annualLeaveDays) : '', leaveYear: String(e?.leaveYear ?? new Date().getFullYear()), note: e?.note ?? '',
  };
}

export function EmployeeForm({ open, onOpenChange, employee }: { open: boolean; onOpenChange: (o: boolean) => void; employee?: Employee | null }) {
  const ws = useWs();
  const { saveRecord } = useHrMutations();
  const { toast } = useToast();
  const [f, setF] = useState<FormState>(toForm(employee));
  const [err, setErr] = useState<string | null>(null);
  const money = can.money(ws.role);

  useEffect(() => {
    if (open) {
      const next = toForm(employee);
      if (!next.roles.length && ws.departments.length) next.roles = [{ id: newRoleId(), departmentId: ws.departments[0].id,
        positionId: '', payMode: 'hourly', salary: '0', hourlyRate: '0' }];
      setF(next); setErr(null);
    }
  }, [open, employee, ws.departments]);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));
  const updateRole = (index: number, patch: Partial<FormState['roles'][number]>) => setF((p) => ({
    ...p, roles: p.roles.map((r, i) => i === index ? { ...r, ...patch } : r),
  }));
  const addRole = () => setF((p) => ({ ...p, roles: [...p.roles, {
    id: newRoleId(), departmentId: ws.departments[0]?.id ?? '', positionId: '', payMode: 'hourly', salary: '0', hourlyRate: '0',
  }] }));

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!f.firstName.trim() || !f.lastName.trim()) return setErr('Ime i prezime su obavezni.');
    if (!f.roles.length) return setErr('Dodajte bar jedan radni angažman.');
    if (f.roles.some((r) => !r.departmentId)) return setErr('Izaberite sektor za svaki angažman.');
    if (!f.nickname.trim()) return setErr('Nadimak je obavezan (koristi se za uparivanje sa tabelama).');
    if (f.monthlyHours.trim() === '') return setErr('Unesite ugovoreni mesečni fond sati.');
    const roles = f.roles.map((r) => ({
      id: r.id, departmentId: r.departmentId, positionId: r.positionId,
      ...(money ? { payMode: r.payMode, salary: r.payMode === 'fixed_monthly' ? Number(r.salary) || 0 : 0,
        hourlyRate: r.payMode === 'hourly' ? Number(r.hourlyRate) || 0 : 0 } : {}),
    }));
    const data: Record<string, unknown> = {
      firstName: f.firstName.trim(), lastName: f.lastName.trim(), nickname: f.nickname.trim(), phone: f.phone.trim(), email: f.email.trim(),
      departmentId: roles[0].departmentId, positionId: roles[0].positionId, roleAssignments: roles,
      status: f.status, hiredAt: f.hiredAt, leftAt: f.leftAt,
      monthlyHours: Number(f.monthlyHours) || 0,
      annualLeaveDays: f.annualLeaveDays.trim() === '' ? null : Number(f.annualLeaveDays),
      leaveYear: Number(f.leaveYear) || new Date().getFullYear(), note: f.note,
    };
    if (money) {
      data.payMode = f.roles[0].payMode;
      data.contractType = f.contractType;
      data.weeklyHours = Number(f.weeklyHours) || 0;
      data.salary = f.roles[0].payMode === 'fixed_monthly' ? Number(f.roles[0].salary) || 0 : 0;
      data.hourlyRate = f.roles[0].payMode === 'hourly' ? Number(f.roles[0].hourlyRate) || 0 : 0;
    }
    if (employee) { data.id = employee.id; data.version = employee.version; }
    saveRecord.mutate({ kind: 'employees', data }, {
      onSuccess: () => { toast({ title: employee ? 'Zaposleni ažuriran' : 'Zaposleni dodat' }); onOpenChange(false); },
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
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div><h3 className="text-sm font-semibold">Sektori i pozicije</h3><p className="text-xs text-muted-foreground">Dodajte svaki angažman; izbor u rasporedu određuje obračun za tu smenu.</p></div>
              <Button type="button" size="sm" variant="outline" onClick={addRole}><Plus className="mr-1.5 h-4 w-4" />Dodaj poziciju</Button>
            </div>
            {f.roles.map((role, index) => {
              const positions = ws.positions.filter((p) => p.departmentId === role.departmentId);
              return <div key={role.id} className="rounded-lg border p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold">Angažman {index + 1}{index === 0 ? ' · primarni' : ''}</span>
                  {f.roles.length > 1 && <Button type="button" size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground" aria-label="Ukloni poziciju" onClick={() => set('roles', f.roles.filter((_, i) => i !== index))}><Trash2 className="h-3.5 w-3.5" /></Button>}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Sektor *">
                    <Select value={role.departmentId} onValueChange={(v) => updateRole(index, { departmentId: v, positionId: '' })}>
                      <SelectTrigger data-testid={`select-role-department-${index}`}><SelectValue placeholder="Izaberite" /></SelectTrigger>
                      <SelectContent>{ws.departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                  <Field label="Pozicija">
                    <Select value={role.positionId || 'none'} onValueChange={(v) => updateRole(index, { positionId: v === 'none' ? '' : v })}>
                      <SelectTrigger data-testid={`select-role-position-${index}`}><SelectValue placeholder="Izaberite" /></SelectTrigger>
                      <SelectContent><SelectItem value="none">Bez pozicije</SelectItem>{positions.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                  {money && <>
                    <Field label="Model isplate">
                      <Select value={role.payMode} onValueChange={(v) => updateRole(index, { payMode: v as FormState['roles'][number]['payMode'] })}>
                        <SelectTrigger data-testid={`select-role-pay-mode-${index}`}><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="fixed_monthly">Fiksna mesečna zarada</SelectItem><SelectItem value="hourly">Po satu</SelectItem></SelectContent>
                      </Select>
                    </Field>
                    {role.payMode === 'fixed_monthly'
                      ? <Field label={`Mesečna plata (${ws.settings.currency})`}><Input type="number" min={0} value={role.salary} onChange={(e) => updateRole(index, { salary: e.target.value })} data-testid={`input-role-salary-${index}`} /></Field>
                      : <Field label={`Satnica (${ws.settings.currency})`} hint="Prazno ili 0 koristi satnicu pozicije"><Input type="number" min={0} value={role.hourlyRate} onChange={(e) => updateRole(index, { hourlyRate: e.target.value })} data-testid={`input-role-hourly-rate-${index}`} /></Field>}
                  </>}
                </div>
              </div>;
            })}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Status">
              <Select value={f.status} onValueChange={(v) => set('status', v as 'active' | 'inactive')}>
                <SelectTrigger data-testid="select-status"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="active">Aktivan</SelectItem><SelectItem value="inactive">Neaktivan (arhiviran)</SelectItem></SelectContent>
              </Select>
            </Field>
            <Field label="Datum zaposlenja"><Input type="date" value={f.hiredAt} onChange={(e) => set('hiredAt', e.target.value)} data-testid="input-hired-at" /></Field>
            <Field label="Datum odlaska"><Input type="date" value={f.leftAt} onChange={(e) => set('leftAt', e.target.value)} data-testid="input-left-at" /></Field>
            <Field label="Mesečni fond sati"><Input type="number" min={0} value={f.monthlyHours} onChange={(e) => set('monthlyHours', e.target.value)} data-testid="input-monthly-hours" /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Dani godišnjeg" hint="Prazno = nije definisano" className="sm:col-span-2"><Input type="number" min={0} value={f.annualLeaveDays} onChange={(e) => set('annualLeaveDays', e.target.value)} placeholder="Nije uneto" data-testid="input-annual-leave" /></Field>
            <Field label="Za godinu" className="sm:col-span-2"><Input type="number" value={f.leaveYear} onChange={(e) => set('leaveYear', e.target.value)} data-testid="input-leave-year" /></Field>
            {money && <>
              <Field label="Vrsta ugovora"><Select value={f.contractType} onValueChange={(v) => set('contractType', v as FormState['contractType'])}><SelectTrigger data-testid="select-employee-contract-type"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="indefinite">Na neodređeno</SelectItem><SelectItem value="fixed_term">Na određeno</SelectItem><SelectItem value="temporary">Privremeni i povremeni poslovi</SelectItem><SelectItem value="student">Studentska zadruga</SelectItem><SelectItem value="other">Drugo</SelectItem></SelectContent></Select></Field>
              <Field label="Ugovoreni nedeljni fond (h)"><Input type="number" min={0} max={168} step="0.5" value={f.weeklyHours} onChange={(e) => set('weeklyHours', e.target.value)} data-testid="input-weekly-hours" /></Field>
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
