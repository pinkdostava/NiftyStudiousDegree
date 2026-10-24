import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Plus, Check, X, Pencil, Trash2, Plane, Search } from 'lucide-react';
import type { Leave, LeaveStatus, LeaveType } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWs } from '@/components/app-shell';
import { PageHeader, Panel, EmptyBlock, ConfirmButton, Field, ReadOnlyNote } from '@/components/common';
import { normalizeSearchText, SearchableSelect } from '@/components/searchable-select';
import { useHrMutations, useAnalytics } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { can, currentMonth, dayCount, errorMessage, errorStatus, fmtDate, fmtNum, fullName, leaveStatusLabel, leaveTypeLabel } from '@/lib/hr';
import { cn } from '@/lib/utils';

function leaveError(x: unknown): string {
  const m = errorMessage(x);
  return errorStatus(x) === 409 ? `${m} Odobreno odsustvo upisuje dane u raspored; ako je neki radni dan već zauzet, prvo očistite to polje u Rasporedu. Za godišnji mora biti uneto pravo na dane i odgovarajuća godina kod zaposlenog.` : m;
}

const statusTone: Record<LeaveStatus, string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  approved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  rejected: 'bg-rose-50 text-rose-800 border-rose-200',
};

function LeaveDialog({ open, onOpenChange, leave }: { open: boolean; onOpenChange: (o: boolean) => void; leave: Leave | null }) {
  const ws = useWs();
  const { saveRecord } = useHrMutations();
  const today = new Date().toISOString().slice(0, 10);
  const [employeeId, setEmp] = useState('');
  const [type, setType] = useState<LeaveType>('vacation');
  const [startDate, setStart] = useState(today);
  const [endDate, setEnd] = useState(today);
  const [status, setStatus] = useState<LeaveStatus>('pending');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setEmp(leave?.employeeId ?? ''); setType(leave?.type ?? 'vacation'); setStart(leave?.startDate ?? today); setEnd(leave?.endDate ?? today);
    setStatus(leave?.status ?? 'pending'); setNote(leave?.note ?? ''); setErr(null);
  }, [open, leave, today]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!employeeId) return setErr('Izaberite zaposlenog.');
    if (endDate < startDate) return setErr('Kraj ne može biti pre početka.');
    const data: Record<string, unknown> = { employeeId, type, startDate, endDate, status, note };
    if (leave) { data.id = leave.id; data.version = leave.version; }
    saveRecord.mutate({ kind: 'leaves', data }, { onSuccess: () => onOpenChange(false), onError: (x) => setErr(leaveError(x)) });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="font-display">{leave ? 'Izmena zahteva' : 'Novi zahtev za odsustvo'}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-3" data-testid="form-leave">
          <Field label="Zaposleni">
            <SearchableSelect
              value={employeeId}
              onValueChange={setEmp}
              placeholder="Izaberite zaposlenog"
              searchPlaceholder="Pretraži ime ili nadimak…"
              testId="select-leave-employee"
              inputTestId="input-search-leave-employee"
              options={ws.employees
                .filter((e) => e.status === 'active' || e.id === employeeId)
                .map((e) => {
                  const department = ws.departments.find((d) => d.id === e.departmentId)?.name ?? 'Bez sektora';
                  return {
                    value: e.id,
                    label: fullName(e),
                    searchText: `${fullName(e)} ${e.nickname ?? ''} ${department}`,
                    description: e.nickname ? `${e.nickname} · ${department}` : department,
                  };
                })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Vrsta"><Select value={type} onValueChange={(v) => setType(v as LeaveType)}><SelectTrigger data-testid="select-leave-type"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(leaveTypeLabel) as LeaveType[]).map((t) => <SelectItem key={t} value={t}>{leaveTypeLabel[t]}</SelectItem>)}</SelectContent></Select></Field>
            <Field label="Status"><Select value={status} onValueChange={(v) => setStatus(v as LeaveStatus)}><SelectTrigger data-testid="select-leave-status"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(leaveStatusLabel) as LeaveStatus[]).map((t) => <SelectItem key={t} value={t}>{leaveStatusLabel[t]}</SelectItem>)}</SelectContent></Select></Field>
            <Field label="Od"><Input type="date" value={startDate} onChange={(e) => setStart(e.target.value)} data-testid="input-leave-start" /></Field>
            <Field label="Do"><Input type="date" value={endDate} onChange={(e) => setEnd(e.target.value)} data-testid="input-leave-end" /></Field>
          </div>
          <p className="text-xs text-muted-foreground tnum">Kalendarskih dana: {dayCount(startDate, endDate)}</p>
          <Field label="Napomena"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} data-testid="input-leave-note" /></Field>
          {err && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</div>}
          <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button><Button type="submit" disabled={saveRecord.isPending} data-testid="button-save-leave">Sačuvaj</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function LeavesPage() {
  const ws = useWs();
  const { saveRecord, deleteRecord } = useHrMutations();
  const { toast } = useToast();
  const editable = can.edit(ws.role);
  const [tab, setTab] = useState<'pending' | 'all'>('pending');
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Leave | null>(null);
  const [balanceSearch, setBalanceSearch] = useState('');
  const an = useAnalytics({ month: currentMonth() });
  const empMap = useMemo(() => new Map(ws.employees.map((e) => [e.id, e])), [ws.employees]);
  const list = useMemo(() => ws.leaves.filter((l) => tab === 'all' || l.status === 'pending').sort((a, b) => b.startDate.localeCompare(a.startDate)), [ws.leaves, tab]);
  const pendingCount = ws.leaves.filter((l) => l.status === 'pending').length;

  const setStatus = (l: Leave, status: LeaveStatus) => saveRecord.mutate({ kind: 'leaves', data: { ...l, status } }, { onSuccess: () => toast({ title: `Zahtev: ${leaveStatusLabel[status].toLowerCase()}` }), onError: (x) => toast({ title: 'Status nije promenjen', description: leaveError(x), variant: 'destructive' }) });

  const balances = useMemo(() => ws.employees.filter((e) => e.status === 'active').map((e) => {
    const used = ws.leaves.filter((l) => l.employeeId === e.id && l.type === 'vacation' && l.status === 'approved' && l.startDate.startsWith(String(e.leaveYear ?? new Date().getFullYear()))).reduce((s, l) => s + dayCount(l.startDate, l.endDate), 0);
    const row = an.data?.rows.find((r) => r.employeeId === e.id);
    return { e, used, remaining: row?.leaveRemaining ?? null };
  }), [ws.employees, ws.leaves, an.data]);
  const visibleBalances = useMemo(() => {
    const query = normalizeSearchText(balanceSearch);
    return balances.filter(({ e }) => !query || normalizeSearchText(`${fullName(e)} ${e.nickname ?? ''}`).includes(query));
  }, [balances, balanceSearch]);

  return (
    <div>
      <PageHeader eyebrow="Odsustva" title="Godišnji odmori i bolovanja" subtitle="Zahtevi, odobravanje i stanje dana. Pravo na godišnji odmor se nikad ne pretpostavlja, unosi se po zaposlenom. Odobreno odsustvo se automatski upisuje u raspored za radne dane."
        actions={editable && <Button onClick={() => { setEdit(null); setOpen(true); }} data-testid="button-add-leave"><Plus className="h-4 w-4 mr-1.5" />Novi zahtev</Button>} />
      {!editable && <ReadOnlyNote />}
      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div>
          <Tabs value={tab} onValueChange={(v) => setTab(v as 'pending' | 'all')} className="mb-3">
            <TabsList><TabsTrigger value="pending" data-testid="tab-leaves-pending">Na čekanju <span className="ml-1.5 tnum rounded bg-primary/10 px-1 text-primary">{pendingCount}</span></TabsTrigger><TabsTrigger value="all" data-testid="tab-leaves-all">Istorija</TabsTrigger></TabsList>
          </Tabs>
          {list.length === 0 ? <EmptyBlock icon={<Plane className="h-5 w-5" />} title={tab === 'pending' ? 'Nema zahteva na čekanju' : 'Nema evidentiranih odsustava'} /> : (
            <ul className="space-y-2">
              {list.map((l) => {
                const e = empMap.get(l.employeeId);
                return (
                  <li key={l.id} className="rounded-xl border bg-card px-4 py-3 shadow-sm flex flex-col sm:flex-row sm:items-center gap-3" data-testid={`row-leave-${l.id}`}>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap"><span className="font-medium text-sm">{fullName(e)}</span><span className={cn('rounded-md border px-1.5 py-0.5 text-[11px] font-medium', statusTone[l.status])}>{leaveStatusLabel[l.status]}</span></div>
                      <div className="text-xs text-muted-foreground tnum">{leaveTypeLabel[l.type]} · {fmtDate(l.startDate)} – {fmtDate(l.endDate)} · {dayCount(l.startDate, l.endDate)} d{l.note ? ` · ${l.note}` : ''}</div>
                    </div>
                    {editable && <div className="flex gap-1">
                      {l.status !== 'approved' && <Button size="sm" variant="outline" className="h-8 text-emerald-700" onClick={() => setStatus(l, 'approved')} data-testid={`button-approve-leave-${l.id}`}><Check className="h-3.5 w-3.5 mr-1" />Odobri</Button>}
                      {l.status !== 'rejected' && <Button size="sm" variant="outline" className="h-8 text-rose-700" onClick={() => setStatus(l, 'rejected')} data-testid={`button-reject-leave-${l.id}`}><X className="h-3.5 w-3.5 mr-1" />Odbij</Button>}
                      <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => { setEdit(l); setOpen(true); }} data-testid={`button-edit-leave-${l.id}`}><Pencil className="h-3.5 w-3.5" /></Button>
                      <ConfirmButton title="Obrisati zahtev?" description="Zahtev za odsustvo biće trajno obrisan." onConfirm={() => deleteRecord.mutate({ kind: 'leaves', id: l.id })}
                        trigger={(o) => <Button size="icon" variant="ghost" className="h-8 w-8 hover:text-destructive" onClick={o} data-testid={`button-delete-leave-${l.id}`}><Trash2 className="h-3.5 w-3.5" /></Button>} />
                    </div>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <Panel title="Stanje godišnjeg odmora" bodyClass="p-0">
          <div className="border-b p-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={balanceSearch} onChange={(e) => setBalanceSearch(e.target.value)} placeholder="Pretraži zaposlene…" className="h-9 pl-8" aria-label="Pretraži stanje godišnjeg odmora po zaposlenom" data-testid="input-search-leave-balances" />
            </div>
          </div>
          <div className="grid grid-cols-[1fr_56px_56px_64px] gap-2 border-b bg-muted/50 px-4 py-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground"><span>Zaposleni</span><span className="text-right">Pravo</span><span className="text-right">Isk.</span><span className="text-right">Ostalo</span></div>
          <ul className="divide-y max-h-[520px] overflow-y-auto">
            {visibleBalances.map(({ e, used, remaining }) => (
              <li key={e.id} className="grid grid-cols-[1fr_56px_56px_64px] gap-2 px-4 py-1.5 text-xs tnum" data-testid={`row-balance-${e.id}`}>
                <span className="truncate font-sans">{fullName(e)}</span>
                <span className="text-right">{e.annualLeaveDays == null ? <span className="text-muted-foreground">nije uneto</span> : e.annualLeaveDays}</span>
                <span className="text-right">{used}</span>
                <span className={cn('text-right font-semibold', remaining != null && remaining < 0 && 'text-destructive')}>{remaining == null ? '—' : fmtNum(remaining)}</span>
              </li>
            ))}
            {visibleBalances.length === 0 && <li className="px-4 py-4 text-center text-xs text-muted-foreground">Nema zaposlenih koji odgovaraju pretrazi.</li>}
          </ul>
          <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">Preostalo prema obračunu servera; iskorišćeno = odobreni godišnji u godini prava.</p>
        </Panel>
      </div>
      <LeaveDialog open={open} onOpenChange={setOpen} leave={edit} />
    </div>
  );
}
