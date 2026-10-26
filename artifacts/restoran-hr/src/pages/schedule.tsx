import { useMemo, useState, type FormEvent } from 'react';
import { Search, Copy, CalendarRange, Download, Printer } from 'lucide-react';
import type { ScheduleEntry, ActionResult } from '@workspace/api-client-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWs } from '@/components/app-shell';
import { PageHeader, MonthPicker, LoadingBlock, ErrorBlock, EmptyBlock, Field, Dot, ReadOnlyNote } from '@/components/common';
import { ShiftEditor, type CellTarget } from '@/components/shift-editor';
import { normalizeSearchText, SearchableSelect } from '@/components/searchable-select';
import { orderShiftTypes, SectorSchedule } from '@/components/sector-schedule';
import { useSchedule, useAnalytics, useHrMutations } from '@/hooks/use-hr';
import { can, currentDate, currentMonth, daysInMonth, weekday, weekdayShort, fmtNum, monthNames, num, shiftMonth, errorMessage, fullName, monthLabel } from '@/lib/hr';
import { plannedShiftDeltaHours } from '@/lib/shift-hours';
import { cn } from '@/lib/utils';

function CopyDialog({ open, onOpenChange, month }: { open: boolean; onOpenChange: (o: boolean) => void; month: string }) {
  const ws = useWs();
  const { copySchedule } = useHrMutations();
  const [mode, setMode] = useState<'month' | 'employee'>('month');
  const [src, setSrc] = useState(shiftMonth(month, -1));
  const [dst, setDst] = useState(month);
  const [srcEmp, setSrcEmp] = useState('');
  const [dstEmp, setDstEmp] = useState('');
  const [result, setResult] = useState<ActionResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const active = ws.employees.filter((e) => e.status === 'active');
  const employeeOptions = active.map((e) => ({
    value: e.id,
    label: `${fullName(e)}${e.nickname ? ` · ${e.nickname}` : ''}`,
    searchText: `${fullName(e)} ${e.nickname ?? ''} ${ws.departments.find((d) => d.id === e.departmentId)?.name ?? ''}`,
    description: ws.departments.find((d) => d.id === e.departmentId)?.name,
  }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setErr(null); setResult(null);
    if (mode === 'employee' && (!srcEmp || !dstEmp)) return setErr('Izaberite oba zaposlena.');
    copySchedule.mutate({ data: { sourceMonth: src, targetMonth: dst, ...(mode === 'employee' ? { sourceEmployeeId: srcEmp, employeeId: dstEmp } : {}) } },
      { onSuccess: (r) => setResult(r), onError: (x) => setErr(errorMessage(x)) });
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setResult(null); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display">Kopiranje rasporeda</DialogTitle>
          <DialogDescription>Kopira se samo planirano vreme, i to isključivo u prazna polja. Postojeći unosi se nikad ne prepisuju.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" data-testid="form-copy">
          <Tabs value={mode} onValueChange={(v) => setMode(v as 'month' | 'employee')}>
            <TabsList className="grid grid-cols-2"><TabsTrigger value="month" data-testid="tab-copy-month">Ceo mesec</TabsTrigger><TabsTrigger value="employee" data-testid="tab-copy-employee">Jedan zaposleni</TabsTrigger></TabsList>
          </Tabs>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Iz meseca"><Input type="month" value={src} onChange={(e) => setSrc(e.target.value)} data-testid="input-copy-source" /></Field>
            <Field label="U mesec"><Input type="month" value={dst} onChange={(e) => setDst(e.target.value)} data-testid="input-copy-target" /></Field>
          </div>
          {mode === 'employee' && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Raspored zaposlenog">
                <SearchableSelect
                  value={srcEmp}
                  onValueChange={(v) => { setSrcEmp(v); if (!dstEmp) setDstEmp(v); }}
                  options={employeeOptions}
                  placeholder="Izaberite izvor"
                  searchPlaceholder="Pretraži ime ili nadimak…"
                  testId="select-copy-source-employee"
                  inputTestId="input-search-copy-source-employee"
                />
              </Field>
              <Field label="Primeni na">
                <SearchableSelect
                  value={dstEmp}
                  onValueChange={setDstEmp}
                  options={employeeOptions}
                  placeholder="Izaberite zaposlenog"
                  searchPlaceholder="Pretraži ime ili nadimak…"
                  testId="select-copy-target-employee"
                  inputTestId="input-search-copy-target-employee"
                />
              </Field>
            </div>
          )}
          {err && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</div>}
          {result && (
            <div className="rounded-md border bg-accent/50 px-3 py-2 text-xs" data-testid="text-copy-result">
              <div className="font-semibold">{result.message}</div>
              {result.count !== undefined && <div className="tnum">Kopirano: {result.count}</div>}
              {result.issues && result.issues.length > 0 && <ul className="mt-1 max-h-32 overflow-y-auto list-disc pl-4 text-muted-foreground">{result.issues.map((i, k) => <li key={k}>{i}</li>)}</ul>}
            </div>
          )}
          <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Zatvori</Button><Button type="submit" disabled={copySchedule.isPending} data-testid="button-run-copy">{copySchedule.isPending ? 'Kopiranje…' : 'Kopiraj u prazna polja'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function YearView({ month, onPick }: { month: string; onPick: (m: string) => void }) {
  const ws = useWs();
  const an = useAnalytics({ month });
  const year = Number(month.slice(0, 4));
  if (an.isLoading) return <LoadingBlock rows={8} />;
  if (an.isError) return <ErrorBlock error={an.error} onRetry={() => an.refetch()} />;
  const yearly = an.data?.yearly ?? [];
  const max = Math.max(1, ...yearly.map((y) => num(y.actualHours)), ...yearly.map((y) => num(y.plannedHours)));
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Select value={String(year)} onValueChange={(v) => onPick(`${v}-${month.slice(5)}`)}>
          <SelectTrigger className="w-32" data-testid="select-year"><SelectValue /></SelectTrigger>
          <SelectContent>{Array.from({ length: 7 }, (_, i) => new Date().getFullYear() - 4 + i).map((y) => <SelectItem key={y} value={String(y)}>{y}.</SelectItem>)}</SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground">Kliknite mesec da otvorite matricu.</span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {monthNames.map((name, i) => {
          const m = `${year}-${String(i + 1).padStart(2, '0')}`;
          const y = yearly.find((r) => String(r.month).slice(0, 7) === m);
          const p = num(y?.plannedHours); const a = num(y?.actualHours);
          return (
            <button key={m} onClick={() => onPick(m)} className={cn('rounded-xl border bg-card p-3 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/40', m === month && 'ring-2 ring-primary/40')} data-testid={`button-year-month-${m}`}>
              <div className="flex justify-between text-sm font-semibold"><span>{name}</span><span className="tnum text-xs text-muted-foreground">{ws.settings.currency && ''}{fmtNum(a)} h</span></div>
              <div className="mt-2 space-y-1">
                <div className="h-1.5 rounded bg-muted"><div className="h-full rounded bg-primary/30" style={{ width: `${(p / max) * 100}%` }} /></div>
                <div className="h-1.5 rounded bg-muted"><div className="h-full rounded bg-primary" style={{ width: `${(a / max) * 100}%` }} /></div>
              </div>
               <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground tnum"><span>plan {fmtNum(p)} · višak {fmtNum(num(y?.plannedExtraHours))} · manjak {fmtNum(num(y?.reducedWorkHours))}</span><span>noć {fmtNum(num(y?.nightHours))} · prek. {fmtNum(num(y?.overtimeHours))}</span></div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function SchedulePage() {
  const ws = useWs();
  const [month, setMonth] = useState(currentMonth());
  const [view, setView] = useState<'month' | 'year'>('month');
  const [layout, setLayout] = useState<'sector' | 'employee'>('sector');
  const [q, setQ] = useState('');
  const [dep, setDep] = useState('all');
  const [target, setTarget] = useState<CellTarget | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const sched = useSchedule(month);
  const an = useAnalytics({ month, ...(dep !== 'all' ? { departmentId: dep } : {}) });
  const editable = can.edit(ws.role);

  const days = useMemo(() => daysInMonth(month), [month]);
  const typeMap = useMemo(() => new Map(ws.shiftTypes.map((s) => [s.id, s])), [ws.shiftTypes]);
  const orderedShiftTypes = useMemo(() => orderShiftTypes(ws.shiftTypes), [ws.shiftTypes]);
  const depMap = useMemo(() => new Map(ws.departments.map((d) => [d.id, d])), [ws.departments]);
  const employeeMap = useMemo(() => new Map(ws.employees.map((e) => [e.id, e])), [ws.employees]);
  const scheduleLines = useMemo(() => (sched.data ?? [])
    .filter((entry) => entry.date.startsWith(month))
    .filter((entry) => dep === 'all' || (entry.departmentId ?? employeeMap.get(entry.employeeId)?.departmentId) === dep)
    .map((entry) => {
      const employee = employeeMap.get(entry.employeeId);
      const departmentId = entry.departmentId ?? employee?.departmentId;
      return { entry, employee, department: depMap.get(departmentId ?? ''), shift: typeMap.get(entry.shiftTypeId) };
    })
    .sort((a, b) => a.entry.date.localeCompare(b.entry.date) ||
      (a.department?.name ?? '').localeCompare(b.department?.name ?? '', 'sr') ||
      (a.shift?.code ?? '').localeCompare(b.shift?.code ?? '', 'sr') ||
      fullName(a.employee).localeCompare(fullName(b.employee), 'sr')),
  [sched.data, month, dep, employeeMap, depMap, typeMap]);
  const staffScheduleLines = useMemo(() => scheduleLines
    .filter(({ employee, shift }) => Boolean(employee && shift?.category === 'work'))
    .sort((a, b) => a.entry.date.localeCompare(b.entry.date) ||
      (a.department?.name ?? '').localeCompare(b.department?.name ?? '', 'sr') ||
      (a.entry.plannedStart ?? '').localeCompare(b.entry.plannedStart ?? '') ||
      fullName(a.employee).localeCompare(fullName(b.employee), 'sr')),
  [scheduleLines]);
  const exportScheduleCsv = () => {
    const quote = (value: unknown) => {
      let text = String(value ?? '');
      if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const rows = [
      ['Datum', 'Dan', 'Sektor', 'Zaposleni', 'Nadimak', 'Smena / odsustvo', 'Kategorija', 'Plan od', 'Plan do', 'Višak sati prema smeni', 'Manjak sati prema smeni', 'Stvarno od', 'Stvarno do', 'Napomena'],
      ...scheduleLines.map(({ entry, employee, department, shift }) => {
        const delta = shift ? plannedShiftDeltaHours(entry, shift) ?? 0 : 0;
        return [
        entry.date.slice(0, 10),
        weekdayShort[weekday(entry.date.slice(0, 10))],
        department?.name ?? '',
        fullName(employee),
        employee?.nickname ?? '',
        shift?.name ?? shift?.code ?? '',
        shift?.category ?? '',
        entry.plannedStart ?? '',
        entry.plannedEnd ?? '',
        Math.max(0, delta),
        Math.max(0, -delta),
        entry.actualStart ?? '',
        entry.actualEnd ?? '',
        entry.note ?? '',
        ];
      }),
    ];
    const blob = new Blob([`\uFEFF${rows.map((row) => row.map(quote).join(';')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const sectorSlug = dep === 'all' ? 'svi-sektori' : (ws.departments.find((d) => d.id === dep)?.name ?? 'sektor').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    link.href = url;
    link.download = `raspored-${month}-${sectorSlug}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const printSchedule = () => {
    document.body.classList.add('print-schedule');
    const clean = () => document.body.classList.remove('print-schedule');
    window.addEventListener('afterprint', clean, { once: true });
    window.setTimeout(() => window.print(), 120);
    window.setTimeout(clean, 2500);
  };
  const printStaffSchedule = () => {
    document.body.classList.add('print-staff-schedule');
    const clean = () => document.body.classList.remove('print-staff-schedule');
    window.addEventListener('afterprint', clean, { once: true });
    window.setTimeout(() => window.print(), 120);
    window.setTimeout(clean, 2500);
  };
  const cellMap = useMemo(() => {
    const m = new Map<string, ScheduleEntry[]>();
    (sched.data ?? []).forEach((entry) => {
      const key = `${entry.employeeId}|${entry.date.slice(0, 10)}`;
      m.set(key, [...(m.get(key) ?? []), entry]);
    });
    return m;
  }, [sched.data]);
  const rowMap = useMemo(() => new Map((an.data?.rows ?? []).map((r) => [r.employeeId, r])), [an.data]);
  const emps = useMemo(() => {
    const s = normalizeSearchText(q);
    const monthStart = `${month}-01`;
    const todayDate = currentDate();
    return ws.employees
      .filter((e) => e.status === 'active' ||
        days.some((d) => d < todayDate && e.hiredAt <= d && (!e.leftAt || e.leftAt >= d)) ||
        days.some((d) => cellMap.has(`${e.id}|${d}`)))
      .filter((e) => dep === 'all' || e.departmentId === dep || days.some((day) =>
        (cellMap.get(`${e.id}|${day}`) ?? []).some((entry) => (entry.departmentId ?? e.departmentId) === dep)))
      .filter((e) => !s || normalizeSearchText(`${e.firstName} ${e.lastName} ${e.nickname}`).includes(s))
      .sort((a, b) => (a.departmentId + a.lastName).localeCompare(b.departmentId + b.lastName, 'sr'));
  }, [ws.employees, q, dep, month, days, cellMap]);
  const today = currentDate();

  return (
    <div>
      <div className="schedule-screen no-print">
      <PageHeader eyebrow="Smene" title="Raspored" subtitle={`${monthLabel(month)} · dani su u redovima, a sektori i njihove smene u kolonama. Možete izabrati i prikaz po zaposlenima.`}
        actions={<>
          <Tabs value={view} onValueChange={(v) => setView(v as 'month' | 'year')}><TabsList><TabsTrigger value="month" data-testid="tab-view-month">Mesec</TabsTrigger><TabsTrigger value="year" data-testid="tab-view-year">Godina</TabsTrigger></TabsList></Tabs>
          <MonthPicker value={month} onChange={setMonth} />
          <Button variant="outline" size="sm" onClick={exportScheduleCsv} data-testid="button-export-schedule"><Download className="mr-1 h-4 w-4" />CSV</Button>
          <Button variant="outline" size="sm" onClick={printSchedule} data-testid="button-print-schedule"><Printer className="mr-1 h-4 w-4" />Štampa</Button>
          <Button variant="outline" size="sm" onClick={printStaffSchedule} data-testid="button-print-staff-schedule"><Printer className="mr-1 h-4 w-4" />Štampa za zaposlene</Button>
          {editable && <Button variant="outline" onClick={() => setCopyOpen(true)} data-testid="button-open-copy"><Copy className="h-4 w-4 mr-1.5" />Kopiraj</Button>}
        </>} />
      {!editable && <ReadOnlyNote />}

      {view === 'year' ? <YearView month={month} onPick={(m) => { setMonth(m); setView('month'); }} /> : (
        <>
          <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <Tabs value={layout} onValueChange={(v) => setLayout(v as 'sector' | 'employee')}>
              <TabsList><TabsTrigger value="sector" data-testid="tab-layout-sector">Sektori i smene</TabsTrigger><TabsTrigger value="employee" data-testid="tab-layout-employee">Zaposleni × dan</TabsTrigger></TabsList>
            </Tabs>
            <div className="relative sm:w-64"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Pretraga zaposlenih" className="pl-8" data-testid="input-search-schedule" /></div>
            <Select value={dep} onValueChange={setDep}><SelectTrigger className="sm:w-48" data-testid="select-schedule-department"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">Svi sektori</SelectItem>{ws.departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent></Select>
            {layout === 'employee' && <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground sm:ml-auto">
              {orderedShiftTypes.map((s) => <span key={s.id} className="inline-flex items-center gap-1"><Dot color={s.color} className="h-2 w-2" /><b className="tnum">{s.code}</b> {s.name}</span>)}
            </div>}
          </div>

          {sched.isLoading ? <LoadingBlock rows={10} /> : sched.isError ? <ErrorBlock error={sched.error} onRetry={() => sched.refetch()} /> : layout === 'sector' ? (
            ws.employees.length === 0
              ? <EmptyBlock icon={<CalendarRange className="h-5 w-5" />} title="Nema zaposlenih za raspored" text="Dodajte zaposlene pre dodele smena." />
              : <div className="space-y-2">
                  {an.data && <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg border bg-card px-3 py-2 text-[11px] text-muted-foreground tnum" data-testid="sector-schedule-summary">
                    <span><b className="text-foreground">Sati</b> {fmtNum(num(an.data.totals.actualHours))} obrač. / {fmtNum(num(an.data.totals.plannedHours))} plan.</span>
                    <span>Višak prema standardnoj smeni {fmtNum(num(an.data.totals.plannedExtraHours))} h</span>
                    <span>Manjak prema standardnoj smeni {fmtNum(num(an.data.totals.reducedWorkHours))} h</span>
                    <span>Noćno {fmtNum(num(an.data.totals.nightHours))} h</span>
                    <span>Prekovremeno {fmtNum(num(an.data.totals.overtimeHours))} h</span>
                    <span>Slobodni {fmtNum(num(an.data.totals.offDays), 0)}</span>
                    <span>Godišnji {fmtNum(num(an.data.totals.vacationDays), 0)} · bolovanje {fmtNum(num(an.data.totals.sickDays), 0)}</span>
                    {ws.role === 'owner' && <span>Plaćena slava {fmtNum(num(an.data.totals.slavaDays), 0)} d · {fmtNum(num(an.data.totals.slavaPaidHours))} h</span>}
                  </div>}
                  <SectorSchedule
                    days={days}
                    departments={ws.departments}
                    employees={ws.employees}
                    shiftTypes={orderedShiftTypes}
                    entries={sched.data ?? []}
                    departmentId={dep}
                    query={q}
                    today={today}
                    workDays={ws.settings.workDays}
                    editable={editable}
                    canAssignSlava={ws.role === 'owner'}
                    onEdit={(entry, employee) => setTarget({
                      employee, date: entry.date.slice(0, 10), entry,
                      departmentId: entry.departmentId ?? employee.departmentId,
                      entriesForDay: (sched.data ?? []).filter((item) => item.date.slice(0, 10) === entry.date.slice(0, 10)),
                    })}
                    onAdd={(date, departmentId, shiftTypeId, entriesForDay) => setTarget({ date, departmentId, shiftTypeId, entriesForDay })}
                  />
                </div>
          ) : emps.length === 0 ? (
            <EmptyBlock icon={<CalendarRange className="h-5 w-5" />} title="Nema zaposlenih za prikaz" text="Dodajte zaposlene ili promenite filter." />
          ) : (
            <div className="rounded-xl border bg-card shadow-sm overflow-auto max-h-[calc(100dvh-240px)]" data-testid="grid-schedule">
              <table className="border-separate border-spacing-0 text-xs">
                <thead className="sticky top-0 z-20">
                  <tr>
                    <th className="sticky left-0 z-30 bg-muted border-b border-r px-3 py-2 text-left font-semibold min-w-[170px]">Zaposleni</th>
                    {days.map((d) => {
                      const wd = weekday(d); const off = !ws.settings.workDays.includes(wd);
                      return <th key={d} className={cn('border-b px-0 py-1 font-medium min-w-[38px] text-center', off ? 'bg-secondary' : 'bg-muted', d === today && 'text-primary')}>
                        <div className="tnum text-[12px]">{Number(d.slice(8))}</div><div className="text-[9.5px] text-muted-foreground">{weekdayShort[wd]}</div></th>;
                    })}
                    <th className="sticky right-0 z-30 bg-muted border-b border-l px-2 py-2 text-right font-semibold min-w-[112px]">Obrač. / plan</th>
                  </tr>
                </thead>
                <tbody>
                  {emps.map((e) => {
                    const r = rowMap.get(e.id); const d = depMap.get(e.departmentId);
                    return (
                      <tr key={e.id} className="group">
                        <td className="sticky left-0 z-10 bg-card group-hover:bg-accent border-b border-r px-3 py-1.5">
                          <div className="flex items-center gap-1.5"><Dot color={d?.color} className="h-2 w-2" /><span className="font-medium truncate max-w-[140px]">{e.firstName} {e.lastName}</span></div>
                          <div className="text-[10.5px] text-muted-foreground pl-3.5">{e.nickname}</div>
                        </td>
                        {days.map((day) => {
                          const cellEntries = cellMap.get(`${e.id}|${day}`) ?? [];
                          const entriesForDay = (sched.data ?? []).filter((entry) => entry.date.slice(0, 10) === day);
                          const off = !ws.settings.workDays.includes(weekday(day));
                          return (
                            <td key={day} className={cn('border-b p-0.5', off && 'bg-secondary/50')}>
                              <div className="flex min-w-[34px] flex-col gap-0.5">
                                {cellEntries.map((en, index) => {
                                  const t = typeMap.get(en.shiftTypeId);
                                  const hasActual = !!(en.actualStart && en.actualEnd);
                                  const plannedDelta = t ? plannedShiftDeltaHours(en, t) ?? 0 : 0;
                                  const plannedDeltaText = plannedDelta > 0
                                    ? ` · +${fmtNum(plannedDelta)} h viška`
                                    : plannedDelta < 0
                                    ? ` · −${fmtNum(Math.abs(plannedDelta))} h manjka`
                                    : '';
                                  return (
                                    <button key={en.id} type="button" onClick={() => setTarget({
                                      employee: e, date: day, entry: en, departmentId: en.departmentId ?? e.departmentId, entriesForDay,
                                    })}
                                      title={`${t?.name ?? ''} ${en.plannedStart ?? ''}–${en.plannedEnd ?? ''}${plannedDeltaText}${hasActual ? ` · ostv. ${en.actualStart}–${en.actualEnd}` : ''}${en.note ? ` · ${en.note}` : ''}`}
                                      className="relative h-7 w-full rounded-md text-[10px] font-semibold tnum transition-all hover:shadow focus:outline-none focus:ring-2 focus:ring-primary"
                                      style={{ background: `${t?.color ?? '#94a3b8'}22`, color: t?.color ?? undefined, boxShadow: `inset 0 0 0 1px ${t?.color ?? '#94a3b8'}55` }}
                                      data-testid={index === 0 ? `cell-${e.id}-${day}` : `cell-${e.id}-${day}-${en.id}`}>
                                      {t?.code ?? '?'}
                                      {plannedDelta !== 0 && <span className="ml-0.5 text-[8px]">{plannedDelta > 0 ? '+' : '−'}{fmtNum(Math.abs(plannedDelta))}</span>}
                                      {hasActual && <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-emerald-500" />}
                                      {en.note && <span className="absolute left-0.5 bottom-0.5 h-1 w-1 rounded-full bg-amber-500" />}
                                    </button>
                                  );
                                })}
                                {editable && !cellEntries.some((entry) => entry.autoGenerated) && (
                                  <button type="button" onClick={() => setTarget({
                                    employee: e, date: day, departmentId: e.departmentId, entriesForDay,
                                  })}
                                    aria-label={`Dodaj smenu: ${fullName(e)}, ${day}`}
                                    className={cn('h-5 w-full rounded border border-dashed text-[10px] text-muted-foreground/70 hover:border-primary/50 hover:bg-primary/5 hover:text-primary', !cellEntries.length && 'h-8 border-transparent')}
                                    data-testid={`button-add-cell-${e.id}-${day}`}>+</button>
                                )}
                              </div>
                            </td>
                          );
                        })}
                          <td className="sticky right-0 z-10 bg-card group-hover:bg-accent border-b border-l px-2 py-1.5 text-right tnum">
                          {an.isLoading ? <span className="text-muted-foreground">…</span> : <><div className="font-semibold">{fmtNum(r?.actualHours ?? 0)}</div><div className="text-[10.5px] text-muted-foreground">/ {fmtNum(r?.plannedHours ?? 0)} h</div>
                            <div className={cn('text-[9.5px]', num(r?.offDayExcess) > 0 && 'font-semibold text-amber-700')}>S {fmtNum(num(r?.offDays), 0)}/{fmtNum(r?.offDayQuota ?? ws.settings.monthlyOffDayQuota, 0)}{num(r?.offDayExcess) > 0 && ` · +${fmtNum(num(r?.offDayExcess), 0)}`}</div></>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="sticky bottom-0 z-20">
                  <tr><td className="sticky left-0 z-30 bg-muted border-t border-r px-3 py-2 font-semibold">Ukupno</td>
                    <td colSpan={days.length} className="bg-muted border-t px-3 py-2 text-[11px] text-muted-foreground tnum">
                     {an.data && <>noćno {fmtNum(num(an.data.totals.nightHours))} h · prekovremeno {fmtNum(num(an.data.totals.overtimeHours))} h · višak prema smeni {fmtNum(num(an.data.totals.plannedExtraHours))} h · manjak prema smeni {fmtNum(num(an.data.totals.reducedWorkHours))} h · godišnji {fmtNum(num(an.data.totals.vacationDays), 0)} d · bolovanje {fmtNum(num(an.data.totals.sickDays), 0)} d · zelena tačka = uneto stvarno vreme (u suprotnom se obračunava plan)</>}
                    </td>
                    <td className="sticky right-0 z-30 bg-muted border-t border-l px-2 py-2 text-right tnum font-semibold">{an.data ? `${fmtNum(num(an.data.totals.actualHours))} / ${fmtNum(num(an.data.totals.plannedHours))}` : '…'}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </>
      )}
      <ShiftEditor target={target} onClose={() => setTarget(null)} readOnly={!editable || !!target?.entry?.autoGenerated} />
      <CopyDialog open={copyOpen} onOpenChange={setCopyOpen} month={month} />
      </div>
      <section className="print-only schedule-print">
        <h1>Raspored rada</h1>
        <p>{monthLabel(month)} · {dep === 'all' ? 'Svi sektori' : ws.departments.find((d) => d.id === dep)?.name ?? 'Sektor'}</p>
        {scheduleLines.length === 0 ? <p>Nema unosa za izabrani period i sektor.</p> : (
          <table>
           <thead><tr><th>Datum</th><th>Dan</th><th>Sektor</th><th>Zaposleni</th><th>Nadimak</th><th>Smena / odsustvo</th><th>Plan</th><th>Višak prema smeni</th><th>Manjak prema smeni</th><th>Stvarno vreme</th><th>Napomena</th></tr></thead>
            <tbody>{scheduleLines.map(({ entry, employee, department, shift }) => {
              const date = entry.date.slice(0, 10);
              const delta = shift ? plannedShiftDeltaHours(entry, shift) ?? 0 : 0;
              return <tr key={entry.id}>
                <td>{date}</td><td>{weekdayShort[weekday(date)]}</td><td>{department?.name ?? '—'}</td>
                <td>{fullName(employee)}</td><td>{employee?.nickname ?? '—'}</td>
                <td>{shift?.name ?? shift?.code ?? '—'}</td>
                <td>{entry.plannedStart ?? '—'}–{entry.plannedEnd ?? '—'}</td>
                <td>{delta > 0 ? `${fmtNum(delta)} h` : '—'}</td>
                <td>{delta < 0 ? `${fmtNum(Math.abs(delta))} h` : '—'}</td>
                <td>{entry.actualStart && entry.actualEnd ? `${entry.actualStart}–${entry.actualEnd}` : 'Nije posebno uneto'}</td>
                <td>{entry.note ?? ''}</td>
              </tr>;
            })}</tbody>
          </table>
        )}
        <footer>Izvoz štampe iz evidencije rasporeda · {new Date().toLocaleDateString('sr-Latn-RS')}</footer>
      </section>
      <section className="print-only staff-schedule-print">
        <h1>Raspored smena za zaposlene</h1>
        <p>{monthLabel(month)} · {dep === 'all' ? 'Svi sektori' : ws.departments.find((d) => d.id === dep)?.name ?? 'Sektor'} · prikazane su samo popunjene radne smene</p>
        {staffScheduleLines.length === 0 ? <p>Nema popunjenih radnih smena za izabrani period i sektor.</p> : (
          <table>
            <thead><tr><th>Datum</th><th>Dan</th><th>Sektor</th><th>Smena</th><th>Planirano vreme</th><th>Zaposleni</th></tr></thead>
            <tbody>{staffScheduleLines.map(({ entry, employee, department, shift }) => {
              const date = entry.date.slice(0, 10);
              const delta = shift ? plannedShiftDeltaHours(entry, shift) ?? 0 : 0;
              const modifiers = [
                delta > 0 ? `+${fmtNum(delta)} h viška` : '',
                delta < 0 ? `−${fmtNum(Math.abs(delta))} h manjka` : '',
              ].filter(Boolean);
              return <tr key={entry.id}>
                <td>{date}</td><td>{weekdayShort[weekday(date)]}</td><td>{department?.name ?? '—'}</td>
                <td>{shift ? `${shift.code} · ${shift.name}` : '—'}</td>
                <td>{entry.plannedStart && entry.plannedEnd ? `${entry.plannedStart}–${entry.plannedEnd}` : 'Vreme nije podešeno'}{modifiers.length ? ` (${modifiers.join(', ')})` : ''}</td>
                <td>{fullName(employee)}</td>
              </tr>;
            })}</tbody>
          </table>
        )}
        <footer>Raspored smena za zaposlene · {new Date().toLocaleDateString('sr-Latn-RS')}</footer>
      </section>
    </div>
  );
}
