import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { Plus, Search, Pencil, Archive, ArchiveRestore, Trash2, Users, UserX, Printer } from 'lucide-react';
import type { Employee } from '@workspace/api-client-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWs } from '@/components/app-shell';
import { normalizeSearchText } from '@/components/searchable-select';
import { PageHeader, EmptyBlock, ConfirmButton, Dot, ReadOnlyNote } from '@/components/common';
import { EmployeeForm } from '@/components/employee-form';
import { EmployeePrintCard } from '@/components/employee-print-card';
import { useHrMutations } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { can, currentMonth, fullName, initials, fmtDate, fmtMoney } from '@/lib/hr';

export default function EmployeesPage() {
  const ws = useWs();
  const { saveRecord, deleteRecord } = useHrMutations();
  const { toast } = useToast();
  const [q, setQ] = useState('');
  const [dep, setDep] = useState('all');
  const [contractType, setContractType] = useState<Employee['contractType'] | 'all'>('all');
  const [status, setStatus] = useState<Employee['status'] | 'all'>('active');
  const [editing, setEditing] = useState<Employee | null>(null);
  const [open, setOpen] = useState(false);
  const editable = can.edit(ws.role);
  const money = can.money(ws.role);
  const payrollMonth = currentMonth();
  const contractTypeLabels: Record<NonNullable<Employee['contractType']>, string> = {
    indefinite: 'Na neodređeno',
    fixed_term: 'Na određeno',
    temporary: 'Privremeni i povremeni poslovi',
    student: 'Studentska zadruga',
    other: 'Drugo',
  };

  const depMap = useMemo(() => new Map(ws.departments.map((d) => [d.id, d])), [ws.departments]);
  const posMap = useMemo(() => new Map(ws.positions.map((p) => [p.id, p])), [ws.positions]);
  const currentPayMap = useMemo(() => {
    const changes = ws.salaryChanges
      .filter((change) => change.effectiveMonth <= payrollMonth)
      .sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth));
    return new Map(changes.map((change) => [change.employeeId, change]));
  }, [ws.salaryChanges, payrollMonth]);
  const list = useMemo(() => {
    const s = normalizeSearchText(q);
    return ws.employees
      .filter((e) => status === 'all' || e.status === status)
      .filter((e) => dep === 'all' || e.departmentId === dep)
      .filter((e) => contractType === 'all' || (e.contractType ?? 'other') === contractType)
      .filter((e) => !s || normalizeSearchText(`${e.firstName} ${e.lastName} ${e.nickname} ${e.phone ?? ''} ${e.email ?? ''}`).includes(s))
      .sort((a, b) => a.lastName.localeCompare(b.lastName, 'sr'));
  }, [ws.employees, q, dep, contractType, status]);

  const toggleArchive = (e: Employee) => {
    const next = e.status === 'active' ? 'inactive' : 'active';
    const { salary, hourlyRate, ...rest } = e;
    const base: Record<string, unknown> = money ? { ...rest, ...(salary != null ? { salary } : {}), ...(hourlyRate != null ? { hourlyRate } : {}) } : rest;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    saveRecord.mutate({ kind: 'employees', data: { ...base, status: next, leftAt: next === 'inactive' ? e.leftAt || today : '' } },
      { onSuccess: () => toast({ title: next === 'inactive' ? 'Zaposleni arhiviran' : 'Zaposleni vraćen u aktivne' }) });
  };

  const markFormer = (e: Employee) => {
    const { salary, hourlyRate, ...rest } = e;
    const base: Record<string, unknown> = money ? { ...rest, ...(salary != null ? { salary } : {}), ...(hourlyRate != null ? { hourlyRate } : {}) } : rest;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    saveRecord.mutate({ kind: 'employees', data: { ...base, status: 'former', leftAt: e.leftAt || today } },
      { onSuccess: () => { setStatus('former'); toast({ title: 'Zaposleni je premešten u bivše' }); } });
  };

  const activeCount = ws.employees.filter((e) => e.status === 'active').length;
  const formerCount = ws.employees.filter((e) => e.status === 'former').length;
  const archivedCount = ws.employees.filter((e) => e.status === 'inactive').length;
  const printEmployees = useMemo(() => [...ws.employees].sort((a, b) =>
    a.lastName.localeCompare(b.lastName, 'sr') || a.firstName.localeCompare(b.firstName, 'sr')),
  [ws.employees]);
  const printAllEmployees = () => {
    document.body.classList.add('print-employee-directory');
    window.addEventListener('afterprint', () => document.body.classList.remove('print-employee-directory'), { once: true });
    window.setTimeout(() => window.print(), 120);
  };

  return (
    <div>
      <PageHeader eyebrow="Osoblje" title="Zaposleni" subtitle={`${activeCount} aktivnih · ${formerCount} bivših · ${archivedCount} arhiviranih. Istorija zaposlenih ostaje sačuvana.`}
        actions={<div className="flex flex-wrap items-center gap-2">
          {money && <Button variant="outline" onClick={printAllEmployees} data-testid="button-print-all-employees"><Printer className="h-4 w-4 mr-1.5" />Štampa svih</Button>}
          {editable && <Button onClick={() => { setEditing(null); setOpen(true); }} disabled={ws.departments.length === 0} data-testid="button-add-employee"><Plus className="h-4 w-4 mr-1.5" />Novi zaposleni</Button>}
        </div>} />
      {!editable && <ReadOnlyNote />}
      {editable && ws.departments.length === 0 && <div className="mb-4 rounded-lg border bg-accent/60 px-3 py-2 text-xs">Prvo dodajte bar jedan sektor u <Link href="/departments" className="font-semibold underline">Sektorima</Link>.</div>}

      <div className="mb-3 flex flex-col gap-2 xl:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Pretraga po imenu, nadimku, telefonu…" className="pl-8" data-testid="input-search-employees" />
        </div>
        <Select value={dep} onValueChange={setDep}>
          <SelectTrigger className="w-full xl:w-48" data-testid="select-filter-department"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Svi sektori</SelectItem>{ws.departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={contractType} onValueChange={(value) => setContractType(value as Employee['contractType'] | 'all')}>
          <SelectTrigger className="w-full xl:w-64" data-testid="select-filter-contract-type"><SelectValue placeholder="Sve vrste ugovora" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Sve vrste ugovora</SelectItem>
            {Object.entries(contractTypeLabels).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label} ({ws.employees.filter(employee => (employee.contractType ?? 'other') === value).length})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Grupe zaposlenih">
        {[
          { value: 'active' as const, label: `Aktivni (${activeCount})` },
          { value: 'former' as const, label: `Bivši (${formerCount})` },
          { value: 'inactive' as const, label: `Arhivirani (${archivedCount})` },
          { value: 'all' as const, label: `Svi (${ws.employees.length})` },
        ].map(tab => <Button key={tab.value} type="button" role="tab" aria-selected={status === tab.value}
          variant={status === tab.value ? 'default' : 'outline'} size="sm" onClick={() => setStatus(tab.value)}>
          {tab.label}
        </Button>)}
      </div>

      {list.length === 0 ? (
        <EmptyBlock icon={<Users className="h-5 w-5" />} title={ws.employees.length ? 'Nema rezultata za zadate filtere' : 'Još nema zaposlenih'} text={ws.employees.length ? 'Promenite pretragu ili filter.' : 'Dodajte prvog zaposlenog ili učitajte demo podatke u Podešavanjima.'} />
      ) : (
        <div className="rounded-xl border bg-card shadow-sm overflow-hidden">
          <div className="hidden md:grid grid-cols-[2fr_1.2fr_1.2fr_1fr_0.9fr_auto] gap-3 border-b bg-muted/50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <span>Zaposleni</span><span>Sektor / pozicija</span><span>Kontakt</span><span>Zaposlen od</span><span>{money ? 'Zarada' : 'Fond sati'}</span><span className="w-[104px]" />
          </div>
          <ul className="divide-y">
            {list.map((e) => {
              const d = depMap.get(e.departmentId);
              const payChange = currentPayMap.get(e.id);
              const payMode = payChange?.payMode ?? e.payMode ?? (Number(e.salary ?? 0) > 0 ? 'fixed_monthly' : 'hourly');
              const payAmount = payMode === 'fixed_monthly'
                ? Number(payChange?.amount ?? e.salary ?? 0)
                : Number(payChange?.amount ?? e.hourlyRate ?? 0) || Number(posMap.get(e.positionId)?.hourlyRate ?? 0);
              return (
                <li key={e.id} className="group grid grid-cols-[1fr_auto] md:grid-cols-[2fr_1.2fr_1.2fr_1fr_0.9fr_auto] items-center gap-3 px-4 py-2.5 hover:bg-accent/30 transition-colors" data-testid={`row-employee-${e.id}`}>
                  <Link href={`/employees/${e.id}`} className="flex items-center gap-3 min-w-0" data-testid={`link-employee-${e.id}`}>
                    <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-xs font-semibold text-white" style={{ background: d?.color || 'hsl(var(--primary))' }}>{initials(e)}</div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium group-hover:text-primary">{fullName(e)} {e.demo && <Badge variant="outline" className="ml-1 text-[10px] py-0">demo</Badge>}</div>
                      <div className="truncate text-xs text-muted-foreground">„{e.nickname}“ {e.status === 'former'
                        ? <span className="text-slate-600">· bivši</span>
                        : e.status === 'inactive' ? <span className="text-amber-700">· arhiviran</span> : null}</div>
                    </div>
                  </Link>
                  <div className="hidden md:block min-w-0 text-sm"><div className="flex items-center gap-1.5 truncate"><Dot color={d?.color} />{d?.name ?? '—'}</div><div className="text-xs text-muted-foreground truncate">{posMap.get(e.positionId)?.name ?? 'Bez pozicije'}</div></div>
                  <div className="hidden md:block min-w-0 text-xs text-muted-foreground"><div className="truncate">{e.phone || '—'}</div><div className="truncate">{e.email || ''}</div></div>
                  <div className="hidden md:block tnum text-xs">{fmtDate(e.hiredAt)}</div>
                  <div className="hidden md:block tnum text-xs" title={money ? payMode === 'fixed_monthly' ? 'Mesečna plata' : 'Satnica po satu' : undefined}>
                    {money ? <>{fmtMoney(payAmount, ws.settings.currency)} <span className="text-muted-foreground">{payMode === 'fixed_monthly' ? '/mes' : '/h'}</span></> : `${e.monthlyHours} h`}
                  </div>
                  <div className="flex justify-end gap-0.5 w-[144px]">
                    {editable && <>
                      <Button size="icon" variant="ghost" className="h-8 w-8" title="Izmeni" onClick={() => { setEditing(e); setOpen(true); }} data-testid={`button-edit-employee-${e.id}`}><Pencil className="h-3.5 w-3.5" /></Button>
                      {e.status !== 'former' && <Button size="icon" variant="ghost" className="h-8 w-8" title={e.status === 'active' ? 'Arhiviraj' : 'Vrati'} onClick={() => toggleArchive(e)} data-testid={`button-archive-employee-${e.id}`}>{e.status === 'active' ? <Archive className="h-3.5 w-3.5" /> : <ArchiveRestore className="h-3.5 w-3.5" />}</Button>}
                      {e.status !== 'former' && <ConfirmButton title="Označiti zaposlenog kao bivšeg?"
                        description={<>Zaposleni će biti premešten u odeljak „Bivši“, uklonjen iz aktivnih izbora i prestaće da dobija automatske datume slave. Njegovi raniji podaci i raspored ostaju sačuvani.</>}
                        onConfirm={() => markFormer(e)}
                        trigger={confirm => <Button size="icon" variant="ghost" className="h-8 w-8" title="Označi kao bivšeg" onClick={confirm} data-testid={`button-mark-former-${e.id}`}><UserX className="h-3.5 w-3.5" /></Button>} />}
                      <ConfirmButton title="Trajno obrisati zaposlenog?" description={<>Brisanje {fullName(e)} nije moguće ako postoje smene, odsustva ili korekcije. U tom slučaju koristite arhiviranje.</>}
                        onConfirm={() => deleteRecord.mutate({ kind: 'employees', id: e.id }, { onSuccess: () => toast({ title: 'Zaposleni obrisan' }) })}
                        trigger={(o) => <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive" title="Obriši" onClick={o} data-testid={`button-delete-employee-${e.id}`}><Trash2 className="h-3.5 w-3.5" /></Button>} />
                    </>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <EmployeeForm open={open} onOpenChange={setOpen} employee={editing}
        onStatusSaved={(savedStatus) => { if (editing && savedStatus !== editing.status) setStatus(savedStatus); }} />
      {money && <section className="print-only employee-directory-print">
        <h1>Spisak svih zaposlenih</h1>
        <p>{printEmployees.length} zaposlenih · svi statusi · štampano {new Intl.DateTimeFormat('sr-Latn-RS', { dateStyle: 'long' }).format(new Date())}</p>
        {printEmployees.map(employee => <EmployeePrintCard key={employee.id} employee={employee} />)}
      </section>}
    </div>
  );
}
