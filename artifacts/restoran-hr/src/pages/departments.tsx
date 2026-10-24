import { useEffect, useState, type FormEvent } from 'react';
import { Plus, Pencil, Trash2, Layers, Briefcase } from 'lucide-react';
import type { Department, Position } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWs } from '@/components/app-shell';
import { PageHeader, EmptyBlock, ConfirmButton, Field, ReadOnlyNote } from '@/components/common';
import { useHrMutations } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { can, errorMessage, fmtMoney } from '@/lib/hr';

const SWATCHES = ['#1f56d6', '#0e8fb8', '#14866d', '#c27c0e', '#c2410c', '#9d3b8f', '#5b5bd6', '#4b5563'];

function supportsDailyRate(name: string) {
  const normalized = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('sr-Latn');
  return normalized === 'lozaci' || normalized === 'ciscenje lokala';
}

function DeptDialog({ open, onOpenChange, dept }: { open: boolean; onOpenChange: (o: boolean) => void; dept: Department | null }) {
  const ws = useWs();
  const { saveRecord } = useHrMutations();
  const money = can.money(ws.role);
  const [name, setName] = useState('');
  const [color, setColor] = useState(SWATCHES[0]);
  const [dailyRate, setDailyRate] = useState('0');
  const [err, setErr] = useState<string | null>(null);
  const dailyRateAllowed = supportsDailyRate(name);
  useEffect(() => { if (open) { setName(dept?.name ?? ''); setColor(dept?.color ?? SWATCHES[0]); setDailyRate(String(dept?.dailyRate ?? 0)); setErr(null); } }, [open, dept]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setErr('Naziv je obavezan.');
    const data: Record<string, unknown> = { name: name.trim(), color };
    if (money && dailyRateAllowed) data.dailyRate = Number(dailyRate) || 0;
    if (dept) { data.id = dept.id; data.version = dept.version; }
    saveRecord.mutate({ kind: 'departments', data }, { onSuccess: () => onOpenChange(false), onError: (x) => setErr(errorMessage(x)) });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="font-display">{dept ? 'Izmena sektora' : 'Novi sektor'}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-4" data-testid="form-department">
          <Field label="Naziv sektora"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="npr. Kuhinja, Sala, Šank" data-testid="input-department-name" /></Field>
          <Field label="Boja">
            <div className="flex flex-wrap items-center gap-2">
              {SWATCHES.map((s) => <button type="button" key={s} onClick={() => setColor(s)} className={`h-7 w-7 rounded-md ring-offset-2 transition-transform hover:scale-110 ${color === s ? 'ring-2 ring-primary' : ''}`} style={{ background: s }} aria-label={s} data-testid={`button-swatch-${s.slice(1)}`} />)}
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-7 w-10 rounded border bg-transparent" data-testid="input-department-color" />
            </div>
          </Field>
          {money && dailyRateAllowed && <Field label={`Dnevnica po radnom danu (${ws.settings.currency})`}>
            <Input type="number" min={0} step="0.01" value={dailyRate} onChange={(e) => setDailyRate(e.target.value)} data-testid="input-department-daily-rate" />
            <p className="mt-1 text-xs text-muted-foreground">Za svaki kalendarski dan sa radnom smenom u ovom sektoru računa se jedna dnevnica po zaposlenom. Dodaje se uz redovnu platu.</p>
          </Field>}
          {err && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</div>}
          <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button><Button type="submit" disabled={saveRecord.isPending} data-testid="button-save-department">Sačuvaj</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PosDialog({ open, onOpenChange, pos, defaultDept }: { open: boolean; onOpenChange: (o: boolean) => void; pos: Position | null; defaultDept: string }) {
  const ws = useWs();
  const { saveRecord } = useHrMutations();
  const money = can.money(ws.role);
  const [name, setName] = useState('');
  const [dep, setDep] = useState('');
  const [rate, setRate] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setName(pos?.name ?? ''); setDep(pos?.departmentId ?? defaultDept); setRate(pos ? String(pos.hourlyRate ?? '') : ''); setErr(null); } }, [open, pos, defaultDept]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !dep) return setErr('Naziv i sektor su obavezni.');
    const data: Record<string, unknown> = { name: name.trim(), departmentId: dep };
    if (money) data.hourlyRate = Number(rate) || 0;
    if (pos) { data.id = pos.id; data.version = pos.version; }
    saveRecord.mutate({ kind: 'positions', data }, { onSuccess: () => onOpenChange(false), onError: (x) => setErr(errorMessage(x)) });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="font-display">{pos ? 'Izmena pozicije' : 'Nova pozicija'}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-4" data-testid="form-position">
          <Field label="Naziv pozicije"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="npr. Kuvar, Konobar" data-testid="input-position-name" /></Field>
          <Field label="Sektor">
            <Select value={dep} onValueChange={setDep}><SelectTrigger data-testid="select-position-department"><SelectValue placeholder="Izaberite" /></SelectTrigger>
              <SelectContent>{ws.departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent></Select>
          </Field>
          {money && <Field label={`Satnica (${ws.settings.currency})`}><Input type="number" min={0} value={rate} onChange={(e) => setRate(e.target.value)} data-testid="input-position-rate" /></Field>}
          {err && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</div>}
          <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button><Button type="submit" disabled={saveRecord.isPending} data-testid="button-save-position">Sačuvaj</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function DepartmentsPage() {
  const ws = useWs();
  const { deleteRecord } = useHrMutations();
  const { toast } = useToast();
  const editable = can.edit(ws.role);
  const money = can.money(ws.role);
  const [dOpen, setDOpen] = useState(false);
  const [dEdit, setDEdit] = useState<Department | null>(null);
  const [pOpen, setPOpen] = useState(false);
  const [pEdit, setPEdit] = useState<Position | null>(null);
  const [pDept, setPDept] = useState('');

  const del = (kind: 'departments' | 'positions', id: string) => deleteRecord.mutate({ kind, id }, { onSuccess: () => toast({ title: 'Obrisano' }) });

  return (
    <div>
      <PageHeader eyebrow="Organizacija" title="Sektori i pozicije" subtitle="Sektori su fleksibilni: kreirajte ih prema načinu na koji vaš restoran zaista radi."
        actions={editable && <Button onClick={() => { setDEdit(null); setDOpen(true); }} data-testid="button-add-department"><Plus className="h-4 w-4 mr-1.5" />Novi sektor</Button>} />
      {!editable && <ReadOnlyNote />}
      {ws.departments.length === 0 ? (
        <EmptyBlock icon={<Layers className="h-5 w-5" />} title="Još nema sektora" text="Dodajte sektore poput Kuhinje, Sale ili Šanka, pa zatim pozicije unutar njih." action={editable && <Button size="sm" onClick={() => { setDEdit(null); setDOpen(true); }}>Dodaj sektor</Button>} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {ws.departments.map((d, i) => {
            const positions = ws.positions.filter((p) => p.departmentId === d.id);
            const staff = ws.employees.filter((e) => e.departmentId === d.id && e.status === 'active').length;
            return (
              <section key={d.id} className="rounded-xl border bg-card shadow-sm overflow-hidden rise" style={{ animationDelay: `${i * 40}ms` }} data-testid={`card-department-${d.id}`}>
                <div className="h-1" style={{ background: d.color }} />
                <div className="flex items-start justify-between gap-2 px-4 pt-3 pb-2">
                   <div><h3 className="font-display text-lg font-semibold">{d.name}</h3><p className="text-xs text-muted-foreground tnum">{staff} aktivnih · {positions.length} pozicija</p>
                       {money && supportsDailyRate(d.name) && <p className="mt-1 text-xs font-medium text-orange-800">Dnevnica: {fmtMoney(d.dailyRate ?? 0, ws.settings.currency)} / dan</p>}
                   </div>
                  {editable && <div className="flex">
                    <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => { setDEdit(d); setDOpen(true); }} data-testid={`button-edit-department-${d.id}`}><Pencil className="h-3.5 w-3.5" /></Button>
                    <ConfirmButton title={`Obrisati sektor ${d.name}?`} description="Sektor koji ima zaposlene ili pozicije ne može se obrisati. Prvo ih premestite." onConfirm={() => del('departments', d.id)}
                      trigger={(o) => <Button size="icon" variant="ghost" className="h-8 w-8 hover:text-destructive" onClick={o} data-testid={`button-delete-department-${d.id}`}><Trash2 className="h-3.5 w-3.5" /></Button>} />
                  </div>}
                </div>
                <ul className="divide-y border-t">
                  {positions.map((p) => (
                    <li key={p.id} className="group flex items-center justify-between gap-2 px-4 py-2 text-sm" data-testid={`row-position-${p.id}`}>
                      <span className="flex items-center gap-2"><Briefcase className="h-3.5 w-3.5 text-muted-foreground" />{p.name}</span>
                      <span className="flex items-center gap-1">
                        {money && <span className="tnum text-xs text-muted-foreground mr-1">{fmtMoney(p.hourlyRate, ws.settings.currency)}/h</span>}
                        {editable && <>
                          <Button size="icon" variant="ghost" className="h-7 w-7 opacity-60 group-hover:opacity-100" onClick={() => { setPEdit(p); setPOpen(true); }} data-testid={`button-edit-position-${p.id}`}><Pencil className="h-3 w-3" /></Button>
                          <ConfirmButton title={`Obrisati poziciju ${p.name}?`} description="Pozicija koju koriste zaposleni ne može se obrisati." onConfirm={() => del('positions', p.id)}
                            trigger={(o) => <Button size="icon" variant="ghost" className="h-7 w-7 opacity-60 group-hover:opacity-100 hover:text-destructive" onClick={o} data-testid={`button-delete-position-${p.id}`}><Trash2 className="h-3 w-3" /></Button>} />
                        </>}
                      </span>
                    </li>
                  ))}
                  {positions.length === 0 && <li className="px-4 py-3 text-xs text-muted-foreground">Nema pozicija.</li>}
                </ul>
                {editable && <button className="w-full border-t px-4 py-2 text-left text-xs font-medium text-primary hover:bg-accent/50" onClick={() => { setPEdit(null); setPDept(d.id); setPOpen(true); }} data-testid={`button-add-position-${d.id}`}>+ Dodaj poziciju</button>}
              </section>
            );
          })}
        </div>
      )}
      <DeptDialog open={dOpen} onOpenChange={setDOpen} dept={dEdit} />
      <PosDialog open={pOpen} onOpenChange={setPOpen} pos={pEdit} defaultDept={pDept} />
    </div>
  );
}
