import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Plus, Pencil, Trash2, Database, ShieldCheck } from 'lucide-react';
import type { Member, MemberRole, ShiftType, ShiftTypeCategory } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWs } from '@/components/app-shell';
import { PageHeader, Panel, Field, ConfirmButton, Dot } from '@/components/common';
import { RulesForm } from '@/components/rules-form';
import { useHrMutations } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { can, categoryLabel, errorMessage, fmtDateTime, roleLabel } from '@/lib/hr';

function ShiftDialog({ open, onOpenChange, st }: { open: boolean; onOpenChange: (o: boolean) => void; st: ShiftType | null }) {
  const { saveRecord } = useHrMutations();
  const ws = useWs();
  const money = can.money(ws.role);
  const dailyRateDepartments = ws.departments.filter((department) => {
    const name = department.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('sr-Latn');
    return name === 'lozaci' || name === 'ciscenje lokala';
  });
  const [f, setF] = useState({ name: '', code: '', color: '#1f56d6', category: 'work' as ShiftTypeCategory, start: '08:00', end: '16:00', dailyRateDepartmentId: '' });
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const normalizedShiftName = st?.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('sr-Latn') ?? '';
    const inferredDepartment = dailyRateDepartments.find((department) => normalizedShiftName.includes(
      department.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('sr-Latn'),
    ));
    setErr(null);
    setF(st
      ? { name: st.name, code: st.code, color: st.color, category: st.category, start: st.start, end: st.end, dailyRateDepartmentId: st.dailyRateDepartmentId || inferredDepartment?.id || '' }
      : { name: '', code: '', color: '#1f56d6', category: 'work', start: '08:00', end: '16:00', dailyRateDepartmentId: '' });
  }, [open, st, ws.departments]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!f.name.trim() || !f.code.trim()) return setErr('Naziv i šifra su obavezni.');
    const data: Record<string, unknown> = { ...f, name: f.name.trim(), code: f.code.trim() };
    if (st) { data.id = st.id; data.version = st.version; }
    saveRecord.mutate({ kind: 'shiftTypes', data }, { onSuccess: () => onOpenChange(false), onError: (x) => setErr(errorMessage(x)) });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="font-display">{st ? 'Izmena tipa smene' : 'Novi tip smene'}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-3" data-testid="form-shift-type">
          <div className="grid grid-cols-[1fr_90px_56px] gap-2">
            <Field label="Naziv"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="input-shift-type-name" /></Field>
            <Field label="Šifra"><Input value={f.code} maxLength={4} onChange={(e) => setF({ ...f, code: e.target.value })} data-testid="input-shift-type-code" /></Field>
            <Field label="Boja"><input type="color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} className="h-9 w-full rounded border" data-testid="input-shift-type-color" /></Field>
          </div>
          <Field label="Kategorija"><Select value={f.category} onValueChange={(v) => setF({ ...f, category: v as ShiftTypeCategory })}><SelectTrigger data-testid="select-shift-type-category"><SelectValue /></SelectTrigger>
            <SelectContent>{(Object.keys(categoryLabel) as ShiftTypeCategory[]).map((c) => <SelectItem key={c} value={c}>{categoryLabel[c]}</SelectItem>)}</SelectContent></Select></Field>
          {money && <Field label="Dnevnica ove smene">
            <Select value={f.dailyRateDepartmentId || '__none__'} disabled={f.category !== 'work'} onValueChange={(value) => setF({ ...f, dailyRateDepartmentId: value === '__none__' ? '' : value })}>
              <SelectTrigger data-testid="select-shift-daily-rate"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Bez dnevnice · redovni obračun</SelectItem>
                {dailyRateDepartments.map((department) => <SelectItem key={department.id} value={department.id}>
                  {department.name} · {Number(department.dailyRate ?? 0) > 0 ? `${department.dailyRate} ${ws.settings.currency}/dan` : 'cena nije podešena'}
                </SelectItem>)}
              </SelectContent>
            </Select>
            <p className="mt-1 text-[11px] text-muted-foreground">Smena može biti dodeljena u drugom sektoru; dnevnica dolazi iz izabranog sektora i ne obračunavaju se noćni ni prekovremeni sati.</p>
          </Field>}
          <div className="grid grid-cols-2 gap-2">
            <Field label="Početak"><Input type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} data-testid="input-shift-type-start" /></Field>
            <Field label="Kraj"><Input type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} data-testid="input-shift-type-end" /></Field>
          </div>
          {err && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</div>}
          <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button><Button type="submit" disabled={saveRecord.isPending} data-testid="button-save-shift-type">Sačuvaj</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MemberDialog({ open, onOpenChange, m }: { open: boolean; onOpenChange: (o: boolean) => void; m: Member | null }) {
  const { saveRecord } = useHrMutations();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('manager');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setEmail(m?.email ?? ''); setRole(m?.role ?? 'manager'); setErr(null); } }, [open, m]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErr('Unesite ispravnu e-poštu.');
    const data: Record<string, unknown> = { email: email.trim().toLowerCase(), role };
    if (m) { data.id = m.id; data.version = m.version; }
    saveRecord.mutate({ kind: 'members', data }, { onSuccess: () => onOpenChange(false), onError: (x) => setErr(errorMessage(x)) });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="font-display">{m ? 'Izmena pristupa' : 'Dodaj korisnika'}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-3" data-testid="form-member">
          <Field label="E-pošta naloga" hint="Korisnik se prijavljuje ovom adresom."><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="input-member-email" /></Field>
          <Field label="Uloga"><Select value={role} onValueChange={(v) => setRole(v as MemberRole)}><SelectTrigger data-testid="select-member-role"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="owner">Vlasnik · sve</SelectItem><SelectItem value="manager">Menadžer · bez zarada i podešavanja</SelectItem><SelectItem value="viewer">Pregled · samo čitanje</SelectItem></SelectContent></Select></Field>
          {err && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</div>}
          <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button><Button type="submit" disabled={saveRecord.isPending} data-testid="button-save-member">Sačuvaj</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DemoControls() {
  const ws = useWs();
  const { manageDemo } = useHrMutations();
  const { toast } = useToast();
  const demoCount = ws.employees.filter((e) => e.demo).length;
  const run = (action: 'create' | 'delete') => manageDemo.mutate({ data: { action } }, { onSuccess: (r) => toast({ title: r.message }) });
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-3">
      <div className="flex-1 text-xs text-muted-foreground">Demo podaci su označeni oznakom „demo“ i služe samo za probu. Trenutno demo zaposlenih: <span className="tnum font-semibold text-foreground">{demoCount}</span>.</div>
      <Button variant="outline" onClick={() => run('create')} disabled={manageDemo.isPending} data-testid="button-demo-create"><Database className="h-4 w-4 mr-1.5" />Napravi demo podatke</Button>
      <ConfirmButton title="Obrisati sve demo podatke?" description="Biće uklonjeni svi zapisi označeni kao demo, uključujući njihove smene i odsustva. Vaši stvarni podaci ostaju netaknuti." confirmLabel="Obriši demo"
        onConfirm={() => run('delete')} trigger={(o) => <Button variant="outline" className="text-destructive" onClick={o} disabled={manageDemo.isPending || demoCount === 0} data-testid="button-demo-delete"><Trash2 className="h-4 w-4 mr-1.5" />Obriši demo</Button>} />
    </div>
  );
}

export default function SettingsPage() {
  const ws = useWs();
  const { deleteRecord } = useHrMutations();
  const owner = can.settings(ws.role);
  const editable = owner;
  const [sOpen, setSOpen] = useState(false);
  const [sEdit, setSEdit] = useState<ShiftType | null>(null);
  const [mOpen, setMOpen] = useState(false);
  const [mEdit, setMEdit] = useState<Member | null>(null);
  const [auditQ, setAuditQ] = useState('');
  const audit = useMemo(() => { const q = auditQ.toLowerCase(); return ws.audit.filter((a) => !q || `${a.action} ${a.entity} ${a.actor} ${a.detail}`.toLowerCase().includes(q)); }, [ws.audit, auditQ]);

  return (
    <div>
      <PageHeader eyebrow="Sistem" title="Podešavanja" subtitle="Pravila obračuna, tipovi smena, pristup i dnevnik promena." />
      <Tabs defaultValue={owner ? 'rules' : 'shifts'}>
        <TabsList className="mb-4 flex-wrap h-auto">
          <TabsTrigger value="rules" data-testid="tab-settings-rules">Pravila</TabsTrigger>
          <TabsTrigger value="shifts" data-testid="tab-settings-shifts">Tipovi smena</TabsTrigger>
          {owner && <TabsTrigger value="members" data-testid="tab-settings-members">Korisnici i uloge</TabsTrigger>}
          {owner && <TabsTrigger value="data" data-testid="tab-settings-data">Podaci</TabsTrigger>}
          <TabsTrigger value="audit" data-testid="tab-settings-audit">Dnevnik</TabsTrigger>
        </TabsList>
        <TabsContent value="rules"><Panel className="max-w-3xl">{!owner && <p className="mb-3 text-xs text-muted-foreground">Pravila može menjati samo vlasnik.</p>}<RulesForm settings={ws.settings} disabled={!owner} /></Panel></TabsContent>
        <TabsContent value="shifts">
          <Panel title="Tipovi smena" actions={editable && <Button size="sm" onClick={() => { setSEdit(null); setSOpen(true); }} data-testid="button-add-shift-type"><Plus className="h-3.5 w-3.5 mr-1" />Dodaj</Button>} bodyClass="p-0">
            <ul className="divide-y">{ws.shiftTypes.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-4 py-2 text-sm" data-testid={`row-shift-type-${s.id}`}>
                <span className="tnum grid h-7 w-10 place-items-center rounded-md text-xs font-semibold" style={{ background: `${s.color}22`, color: s.color }}>{s.code}</span>
                <span className="flex-1 font-medium">{s.name}
                  {s.dailyRateDepartmentId && <span className="ml-2 text-[10px] font-normal text-orange-800">Dnevnica · {ws.departments.find((department) => department.id === s.dailyRateDepartmentId)?.name ?? 'nepoznat sektor'}</span>}
                </span>
                <span className="text-xs text-muted-foreground w-24">{categoryLabel[s.category]}</span>
                <span className="tnum text-xs w-28 text-right">{s.category === 'work' ? `${s.start}–${s.end}` : '—'}</span>
                {editable && s.id !== 'shift-slava' && <>
                  <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => { setSEdit(s); setSOpen(true); }} data-testid={`button-edit-shift-type-${s.id}`}><Pencil className="h-3 w-3" /></Button>
                  <ConfirmButton title={`Obrisati ${s.name}?`} description="Tip smene koji se koristi u rasporedu ne može se obrisati." onConfirm={() => deleteRecord.mutate({ kind: 'shiftTypes', id: s.id })}
                    trigger={(o) => <Button size="icon" variant="ghost" className="h-7 w-7 hover:text-destructive" onClick={o} data-testid={`button-delete-shift-type-${s.id}`}><Trash2 className="h-3 w-3" /></Button>} />
                </>}
              </li>
            ))}{ws.shiftTypes.length === 0 && <li className="px-4 py-3 text-xs text-muted-foreground">Nema tipova smena.</li>}</ul>
          </Panel>
        </TabsContent>
        {owner && <TabsContent value="members">
          <Panel title={<span className="inline-flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5 text-primary" />Ovlašćeni nalozi</span>} actions={<Button size="sm" onClick={() => { setMEdit(null); setMOpen(true); }} data-testid="button-add-member"><Plus className="h-3.5 w-3.5 mr-1" />Dodaj</Button>} bodyClass="p-0">
            <ul className="divide-y">{ws.members.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-4 py-2 text-sm" data-testid={`row-member-${m.id}`}>
                <Dot color={m.role === 'owner' ? 'hsl(var(--primary))' : m.role === 'manager' ? 'hsl(var(--chart-2))' : 'hsl(var(--muted-foreground))'} />
                <span className="flex-1 truncate">{m.email}</span><span className="text-xs text-muted-foreground">{roleLabel[m.role]}</span>
                <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => { setMEdit(m); setMOpen(true); }} data-testid={`button-edit-member-${m.id}`}><Pencil className="h-3 w-3" /></Button>
                <ConfirmButton title="Ukloniti pristup?" description={`${m.email} više neće moći da vidi podatke.`} confirmLabel="Ukloni" onConfirm={() => deleteRecord.mutate({ kind: 'members', id: m.id })}
                  trigger={(o) => <Button size="icon" variant="ghost" className="h-7 w-7 hover:text-destructive" onClick={o} data-testid={`button-delete-member-${m.id}`}><Trash2 className="h-3 w-3" /></Button>} />
              </li>
            ))}</ul>
          </Panel>
        </TabsContent>}
        {owner && <TabsContent value="data"><Panel title="Demo podaci" className="max-w-3xl"><DemoControls /></Panel></TabsContent>}
        <TabsContent value="audit">
          <Panel title="Dnevnik promena" actions={<Input value={auditQ} onChange={(e) => setAuditQ(e.target.value)} placeholder="Filter" className="h-8 w-48" data-testid="input-audit-filter" />} bodyClass="p-0">
            <ul className="divide-y max-h-[600px] overflow-y-auto">{audit.map((a) => (
              <li key={a.id} className="grid grid-cols-[120px_1fr] md:grid-cols-[140px_120px_1fr_200px] gap-2 px-4 py-1.5 text-xs">
                <span className="tnum text-muted-foreground">{fmtDateTime(a.createdAt)}</span><span className="font-medium">{a.action} · {a.entity}</span>
                <span className="text-muted-foreground truncate col-span-2 md:col-span-1">{a.detail}</span><span className="truncate text-muted-foreground hidden md:block">{a.actor}</span>
              </li>
            ))}{audit.length === 0 && <li className="px-4 py-3 text-xs text-muted-foreground">Nema zapisa.</li>}</ul>
          </Panel>
        </TabsContent>
      </Tabs>
      <ShiftDialog open={sOpen} onOpenChange={setSOpen} st={sEdit} />
      <MemberDialog open={mOpen} onOpenChange={setMOpen} m={mEdit} />
    </div>
  );
}
