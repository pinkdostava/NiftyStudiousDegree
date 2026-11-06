import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { ArrowRight, Sun, Plane, ClipboardList, FileClock, AlertTriangle, Trash2 } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, AreaChart, Area } from 'recharts';
import { useWs } from '@/components/app-shell';
import type { Workspace } from '@workspace/api-client-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAnalytics, useAttendanceAlerts, useSchedule, useHrMutations } from '@/hooks/use-hr';
import { currentDate, currentMonth, employeeContractExpiry, fmtNum, fullName, monthLabel, num, fmtDate, leaveTypeLabel, fmtDateTime, monthNames, can, fmtMoney, sanitaryRenewalDate } from '@/lib/hr';
import { UnplannedAttendancePanel } from '@/components/unplanned-attendance-panel';
import { MonthPicker, PageHeader, Panel, Stat, LoadingBlock, ErrorBlock, Dot, EmptyBlock, ConfirmButton } from '@/components/common';
import { calculateLiveCost } from '@/lib/live-cost';

function previousMonth(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber - 2, 1)).toISOString().slice(0, 7);
}

function previousDate(date: string) {
  const yesterday = new Date(`${date}T12:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  return yesterday.toISOString().slice(0, 10);
}

function hasOpenAttendance(entry: { actualIntervals?: Array<{ end?: string | null }>; actualStart?: string | null; actualEnd?: string | null }) {
  const last = entry.actualIntervals?.at(-1);
  return last ? !last.end : Boolean(entry.actualStart && !entry.actualEnd);
}

function LiveCostStats({ workspace }: { workspace: Workspace }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 1_000);
    return () => window.clearInterval(interval);
  }, []);

  const today = currentDate();
  const month = today.slice(0, 7);
  const liveSchedule = useSchedule(month, true, 5_000);
  const isFirstDay = today.endsWith('-01');
  const priorSchedule = useSchedule(previousMonth(month), isFirstDay, 5_000);
  const entries = useMemo(() => [
    ...(liveSchedule.data ?? []),
    ...(isFirstDay ? (priorSchedule.data ?? []).filter(entry => entry.date === previousDate(today) && hasOpenAttendance(entry)) : []),
  ], [liveSchedule.data, priorSchedule.data, isFirstDay, today]);
  const ready = !liveSchedule.isLoading && !liveSchedule.isError && (!isFirstDay || !priorSchedule.isLoading && !priorSchedule.isError);
  const totals = useMemo(() => calculateLiveCost({
    now,
    month,
    employees: workspace.employees,
    departments: workspace.departments,
    positions: workspace.positions,
    salaryChanges: workspace.salaryChanges,
    contracts: workspace.contracts,
    shiftTypes: workspace.shiftTypes,
    schedule: entries,
    settings: workspace.settings,
  }), [now, month, entries, workspace]);

  return (
    <Panel title="Trošak zaposlenih · uživo" bodyClass="p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Stat label="Danas" value={ready ? fmtMoney(totals.today, workspace.settings.currency) : '—'}
          hint={ready ? 'Povećava se dok smena traje' : liveSchedule.isError ? 'Raspored nije učitan' : 'Učitavam raspored…'}
          testId="stat-live-cost-today" />
        <Stat label="Od početka meseca" value={ready ? fmtMoney(totals.monthToDate, workspace.settings.currency) : '—'}
          hint="Današnji iznos se ažurira svake sekunde" testId="stat-live-cost-month" />
      </div>
      <p className="mt-3 px-1 text-[11px] text-muted-foreground">
        Procena zarade po plaćenim satima, uz noćne i prekovremene dodatke i dnevnice. Uključuje plaćena odsustva; ne uključuje prevoz, odbitke ni jednokratne korekcije. Čekiranja sa servera se osvežavaju svakih pet sekundi.
      </p>
    </Panel>
  );
}

export default function Dashboard() {
  const ws = useWs();
  const [month, setMonth] = useState(currentMonth());
  const [departmentId, setDepartmentId] = useState('all');
  const money = can.money(ws.role);
  const an = useAnalytics({ month, ...(money && departmentId !== 'all' ? { departmentId } : {}) });
  const sched = useSchedule(currentMonth());
  const attendance = useAttendanceAlerts();
  const today = currentDate();
  const typeMap = useMemo(() => new Map(ws.shiftTypes.map((s) => [s.id, s])), [ws.shiftTypes]);
  const empMap = useMemo(() => new Map(ws.employees.map((e) => [e.id, e])), [ws.employees]);
  const depMap = useMemo(() => new Map(ws.departments.map((d) => [d.id, d])), [ws.departments]);
  const todays = useMemo(() => (sched.data ?? []).filter((s) => s.date.slice(0, 10) === today).sort((a, b) => (a.plannedStart ?? '').localeCompare(b.plannedStart ?? '')), [sched.data, today]);
  const pending = ws.leaves.filter((l) => l.status === 'pending');
  const away = ws.leaves.filter((l) => l.status === 'approved' && l.startDate <= today && l.endDate >= today);
  const { saveRecord, deleteAuditEntry } = useHrMutations();
  const [year, monthNumber] = month.split('-').map(Number);
  const daysInMonth = new Date(year, monthNumber, 0).getDate();
  const monthlyEstimate = an.data?.totals.estimatedPay == null
    ? (an.data?.rows ?? []).reduce((sum, row) => sum + (row.estimatedPay ?? 0), 0)
    : num(an.data.totals.estimatedPay);
  const dailyEstimate = monthlyEstimate / daysInMonth;
  const dailyMoney = Array.from({ length: daysInMonth }, (_, index) => ({
    day: index + 1,
    amount: dailyEstimate,
  }));
  const yearlyMoney = (an.data?.yearly ?? []).map((item) => ({
    name: monthNames[Number(String(item.month).slice(5, 7)) - 1]?.slice(0, 3) ?? String(item.month),
    amount: num(item.estimatedPay),
  }));
  const sectorMoney = (an.data?.departmentTotals ?? []).map((department) => ({
    name: String(department.name ?? ''),
    amount: num(department.estimatedPay),
  })).filter((department) => department.amount > 0);
  if (departmentId === 'all') {
    const assignedAmount = sectorMoney.reduce((sum, department) => sum + department.amount, 0);
    const unassignedAmount = Math.max(0, monthlyEstimate - assignedAmount);
    if (unassignedAmount > 0.01) sectorMoney.push({ name: 'Bez sektora', amount: unassignedAmount });
  }
  const expiryAlerts = useMemo(() => {
    const todayDate = new Date(`${today}T12:00:00`).getTime();
    const horizon = Math.max(...ws.settings.contractAlertDays, 0);
    const acknowledgements = new Map(ws.alertAcknowledgements.map(a => [`${a.entityType}:${a.entityId}`, a.acknowledgedUntil]));
    const recurringContractEmployeeIds = new Set(ws.employees
      .filter(employee => employee.status === 'active' && employee.contractType === 'fixed_term' && Number(employee.contractDurationMonths) > 0)
      .map(employee => employee.id));
    const candidates = [
      ...ws.contracts.filter(c => ['active', 'ended'].includes(c.status) && c.endDate && !recurringContractEmployeeIds.has(c.employeeId)).map(c => ({
        id: c.id, employeeId: c.employeeId, entityType: 'contract' as const, label: `Ugovor · ${c.contractNumber || 'bez broja'}`, expiresAt: c.endDate,
        acknowledgement: { entityType: 'contract' as const, entityId: c.id },
      })),
      ...ws.documents.filter(d => !d.archived && d.expiresAt).map(d => ({
        id: d.id, employeeId: d.employeeId, entityType: 'document' as const, label: `Dokument · ${d.name}`, expiresAt: d.expiresAt,
        acknowledgement: { entityType: 'document' as const, entityId: d.id },
      })),
      ...(ws.role === 'owner' ? ws.employees
        .filter(employee => employee.status === 'active' && employee.contractType === 'fixed_term')
        .map(employee => ({
          id: employee.id, employeeId: employee.id, entityType: 'employee_contract' as const,
          label: 'Ugovor na određeno', expiresAt: employeeContractExpiry(employee), acknowledgement: undefined,
        })).filter(item => item.expiresAt) : []),
      ...(ws.role === 'owner' ? ws.employees
        .filter(employee => employee.status === 'active' && employee.sanitaryExamDate)
        .map(employee => ({
          id: employee.id, employeeId: employee.id, entityType: 'sanitary' as const,
          label: 'Sanitarni pregled', expiresAt: sanitaryRenewalDate(employee.sanitaryExamDate), acknowledgement: undefined,
        })).filter(item => item.expiresAt) : []),
    ];
    return candidates.map(item => {
      const days = Math.ceil((new Date(`${item.expiresAt}T12:00:00`).getTime() - todayDate) / 86400000);
      return { ...item, days };
    }).filter(item => {
      const acknowledgedUntil = acknowledgements.get(`${item.entityType}:${item.id}`);
      return item.days <= horizon && (!acknowledgedUntil || acknowledgedUntil < today);
    }).sort((a, b) => a.days - b.days);
  }, [today, ws.contracts, ws.documents, ws.employees, ws.role, ws.alertAcknowledgements, ws.settings.contractAlertDays]);
  const acknowledgeAlert = (item: (typeof expiryAlerts)[number]) => {
    if (!item.acknowledgement) return;
    const old = ws.alertAcknowledgements.find(a => a.entityId === item.acknowledgement?.entityId && a.entityType === item.acknowledgement?.entityType);
    const until = new Date(); until.setDate(until.getDate() + 7);
    const data: Record<string, unknown> = {
      employeeId: item.employeeId, entityId: item.acknowledgement.entityId, entityType: item.acknowledgement.entityType,
      acknowledgedUntil: until.toISOString().slice(0, 10),
    };
    if (old) { data.id = old.id; data.version = old.version; }
    saveRecord.mutate({ kind: 'alertAcknowledgements', data });
  };
  const t = an.data?.totals ?? {};
  const greeting = new Date().getHours() < 12 ? 'Dobro jutro' : new Date().getHours() < 18 ? 'Dobar dan' : 'Dobro veče';

  return (
    <div>
      <PageHeader eyebrow={new Date().toLocaleDateString('sr-Latn-RS', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} title={`${greeting}, ${ws.settings.restaurantName || 'restoran'}`} subtitle={`Pregled za ${monthLabel(month)}`} actions={money && <>
        <MonthPicker value={month} onChange={setMonth} />
        <Select value={departmentId} onValueChange={setDepartmentId}>
          <SelectTrigger className="w-full sm:w-48" data-testid="select-dashboard-department"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Svi sektori</SelectItem>
            {ws.departments.map((department) => <SelectItem key={department.id} value={department.id}>{department.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </>} />
      {an.isLoading ? <LoadingBlock rows={3} /> : an.isError ? <ErrorBlock error={an.error} onRetry={() => an.refetch()} /> : (
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 mb-4">
          <Stat label="Aktivnih zaposlenih" value={ws.employees.filter((e) => e.status === 'active').length} hint={`${ws.departments.length} sektora`} testId="stat-active" />
          {money ? <>
            <Stat label="Mesečna procena zarada" value={fmtMoney(monthlyEstimate, ws.settings.currency)} hint="nije zvanični obračun" testId="stat-monthly-pay-estimate" />
            <Stat label="Dnevni deo procene" value={fmtMoney(dailyEstimate, ws.settings.currency)} hint={`${daysInMonth} kalendarskih dana · ravnomerna raspodela`} testId="stat-daily-pay-estimate" />
          </> : <Stat label="Odsustva u mesecu" value={`${fmtNum(num(t.vacationDays) + num(t.sickDays) + num(t.otherDays), 0)} d`} />}
        </div>
      )}
      {money && <div className="mb-4"><LiveCostStats workspace={ws} /></div>}

      {expiryAlerts.length > 0 && <Panel title={<span className="inline-flex items-center gap-1.5"><FileClock className="h-4 w-4 text-amber-600" />Ugovori, sanitarni pregledi i dokumenti za proveru ({expiryAlerts.length})</span>} bodyClass="p-0">
        <ul className="divide-y">{expiryAlerts.slice(0, 8).map(item => {
          const person = empMap.get(item.employeeId);
          return <li key={`${item.entityType}:${item.id}`} className="flex flex-wrap items-center gap-2 px-4 py-3 text-xs">
            <Link href={`/employees/${item.employeeId}`} className="min-w-0 flex-1 hover:text-primary">
              <span className="block truncate font-medium">{fullName(person)} · {item.label}</span>
              <span className="text-muted-foreground">{depMap.get(person?.departmentId ?? '')?.name ?? 'Bez sektora'} · {fmtDate(item.expiresAt)}</span>
            </Link>
            <Badge variant={item.days <= 7 ? 'destructive' : 'secondary'}>{item.days < 0 ? `Istekao pre ${Math.abs(item.days)} d` : item.days === 0 ? 'Ističe danas' : `Ističe za ${item.days} d`}</Badge>
            {item.entityType === 'contract' && <Link href={`/employees/${item.employeeId}`} className="rounded-md border px-2 py-1 text-[11px] hover:bg-muted">Otvori dosije</Link>}
            {item.acknowledgement && <Button variant="outline" size="sm" className="h-7" onClick={() => acknowledgeAlert(item)} disabled={saveRecord.isPending}>Potvrdi · 7 dana</Button>}
          </li>;
        })}</ul>
      </Panel>}

      <Panel
        title={<span className="inline-flex items-center gap-1.5"><AlertTriangle className="h-4 w-4 text-amber-600" />Dolazak i odlazak za proveru{attendance.data?.length ? ` (${attendance.data.length})` : ''}</span>}
        actions={<Link href="/schedule" className="text-xs text-primary inline-flex items-center gap-1">Raspored <ArrowRight className="h-3 w-3" /></Link>}
        bodyClass="p-0"
      >
        {attendance.isLoading ? <div className="p-4"><LoadingBlock rows={2} /></div>
          : attendance.isError ? <div className="p-4"><ErrorBlock error={attendance.error} onRetry={() => attendance.refetch()} /></div>
            : attendance.data?.length ? (
              <ul className="divide-y max-h-72 overflow-y-auto">
                {attendance.data.map(alert => (
                  <li key={`${alert.alertType}:${alert.id}`} className="flex flex-wrap items-center gap-2 px-4 py-3 text-xs">
                    <Link href="/schedule" className="min-w-0 flex-1 hover:text-primary">
                      <span className="block truncate font-medium">{alert.employeeName} · {alert.departmentName}</span>
                      <span className="text-muted-foreground">{alert.shiftName} · {alert.shiftCode} · {fmtDate(alert.dueDate)} u {alert.dueTime}</span>
                    </Link>
                    <Badge variant="destructive">{alert.alertType === 'arrival' ? 'Dolazak nije prijavljen' : 'Odlazak nije prijavljen'}</Badge>
                  </li>
                ))}
              </ul>
            ) : <p className="px-4 py-3 text-xs text-muted-foreground">Nema propuštenih dolazaka ni nezatvorenih odlazaka.</p>}
      </Panel>

      {ws.role === 'owner' && <UnplannedAttendancePanel />}

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title={<span className="inline-flex items-center gap-1.5"><Sun className="h-3.5 w-3.5 text-primary" />Danas u smeni</span>} actions={<Link href="/schedule" className="text-xs text-primary inline-flex items-center gap-1" data-testid="link-dashboard-schedule">Raspored <ArrowRight className="h-3 w-3" /></Link>} bodyClass="p-0">
          {sched.isLoading ? <div className="p-4"><LoadingBlock rows={3} /></div> : todays.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Za danas nema unetih smena.</p> : (
            <ul className="divide-y max-h-80 overflow-y-auto">{todays.map((s) => {
              const e = empMap.get(s.employeeId); const st = typeMap.get(s.shiftTypeId);
              return <li key={s.id} className="flex items-center gap-2 px-4 py-2 text-xs"><Dot color={depMap.get(e?.departmentId ?? '')?.color} /><span className="flex-1 truncate font-medium">{fullName(e)}</span><span className="tnum rounded px-1.5 py-0.5 font-semibold" style={{ background: `${st?.color}22`, color: st?.color }}>{st?.code}</span><span className="tnum text-muted-foreground w-20 text-right">{s.plannedStart ?? ''}–{s.plannedEnd ?? ''}</span></li>;
            })}</ul>
          )}
        </Panel>
        <Panel title={<span className="inline-flex items-center gap-1.5"><Plane className="h-3.5 w-3.5 text-primary" />Odsustva</span>} actions={<Link href="/leaves" className="text-xs text-primary inline-flex items-center gap-1" data-testid="link-dashboard-leaves">Sve <ArrowRight className="h-3 w-3" /></Link>} bodyClass="p-0">
          <div className="px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground border-b">Na čekanju ({pending.length})</div>
          <ul className="divide-y">{pending.slice(0, 5).map((l) => <li key={l.id} className="px-4 py-2 text-xs flex justify-between gap-2"><span className="truncate">{fullName(empMap.get(l.employeeId))}</span><span className="tnum text-muted-foreground">{fmtDate(l.startDate)}</span></li>)}
            {pending.length === 0 && <li className="px-4 py-2 text-xs text-muted-foreground">Nema zahteva.</li>}</ul>
          <div className="px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground border-y">Danas odsutni ({away.length})</div>
          <ul className="divide-y">{away.map((l) => <li key={l.id} className="px-4 py-2 text-xs flex justify-between"><span>{fullName(empMap.get(l.employeeId))}</span><span className="text-muted-foreground">{leaveTypeLabel[l.type]}</span></li>)}
            {away.length === 0 && <li className="px-4 py-2 text-xs text-muted-foreground">Svi su na raspolaganju.</li>}</ul>
        </Panel>
        <Panel title={<span className="inline-flex items-center gap-1.5"><ClipboardList className="h-3.5 w-3.5 text-primary" />Poslednje promene</span>} bodyClass="p-0">
          <ul className="divide-y max-h-80 overflow-y-auto">{ws.audit.slice(0, 10).map((a) => <li key={a.id} className="flex items-center gap-2 px-4 py-2 text-xs">
            <div className="min-w-0 flex-1">
              <div className="flex justify-between gap-2"><span className="truncate font-medium">{a.action} · {a.entity}</span><span className="tnum shrink-0 text-muted-foreground">{fmtDateTime(a.createdAt)}</span></div>
              <div className="text-muted-foreground truncate">{a.actor}{a.detail ? ` · ${a.detail}` : ''}</div>
            </div>
            {ws.role === 'owner' && <ConfirmButton
              title="Obrisati zapis iz istorije?"
              description={<>Ukloniće se samo zapis „{a.action} · {a.entity}“ iz istorije. Podaci u aplikaciji ostaju nepromenjeni.</>}
              confirmLabel="Obriši zapis"
              onConfirm={() => deleteAuditEntry.mutate({ id: a.id })}
              trigger={(open) => <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive" aria-label={`Obriši zapis promene: ${a.action} · ${a.entity}`} title="Obriši zapis iz istorije" disabled={deleteAuditEntry.isPending} onClick={open}><Trash2 className="h-3.5 w-3.5" /></Button>}
            />}
          </li>)}
            {ws.audit.length === 0 && <li className="px-4 py-3 text-xs text-muted-foreground">Još nema promena.</li>}</ul>
        </Panel>
      </div>

      {money && <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel title={`Dnevni deo procene · ${monthLabel(month)}`}>
          <p className="mb-3 text-[11px] text-muted-foreground">Mesečna procena podeljena ravnomerno na sve kalendarske dane. Ovo nije evidencija stvarnih dnevnih isplata.</p>
          {dailyMoney.length === 0 ? <EmptyBlock title="Nema podataka" /> : (
            <div className="h-64"><ResponsiveContainer width="100%" height="100%" debounce={0}><AreaChart data={dailyMoney} margin={{ left: -12, right: 8 }}>
              <defs><linearGradient id="dailyPayrollEstimate" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#0079F2" stopOpacity={0.38} /><stop offset="100%" stopColor="#0079F2" stopOpacity={0.04} /></linearGradient></defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="day" interval={Math.ceil(daysInMonth / 10)} tickFormatter={(day) => `${day}.`} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
              <YAxis tickFormatter={(value) => fmtNum(value, 0)} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
              <Tooltip formatter={(value) => fmtMoney(Number(value), ws.settings.currency)} labelFormatter={(day) => `${day}. ${month.slice(5, 7)}.`} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
              <Area type="linear" dataKey="amount" name="Dnevni deo procene" stroke="#0079F2" fill="url(#dailyPayrollEstimate)" strokeWidth={2} isAnimationActive={false} />
            </AreaChart></ResponsiveContainer></div>
          )}
        </Panel>
        <Panel title={`Mesečna procena po sektorima · ${monthLabel(month)}`}>
          <p className="mb-3 text-[11px] text-muted-foreground">Zarade su grupisane po osnovnom sektoru zaposlenog.</p>
          {sectorMoney.length === 0 ? <EmptyBlock title="Nema podataka" /> : (
            <div className="h-64"><ResponsiveContainer width="100%" height="100%" debounce={0}><BarChart data={sectorMoney} margin={{ left: -12, right: 8 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="name" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
              <YAxis tickFormatter={(value) => fmtNum(value, 0)} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
              <Tooltip formatter={(value) => fmtMoney(Number(value), ws.settings.currency)} contentStyle={{ borderRadius: 8, fontSize: 12 }} cursor={false} />
              <Bar dataKey="amount" name="Mesečna procena" fill="#0079F2" fillOpacity={0.8} activeBar={{ fillOpacity: 1 }} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            </BarChart></ResponsiveContainer></div>
          )}
        </Panel>
        <Panel title={`Mesečne procene · ${year}.`} className="lg:col-span-2">
          {yearlyMoney.length === 0 ? <EmptyBlock title="Nema godišnjih podataka" /> : (
            <div className="h-64"><ResponsiveContainer width="100%" height="100%" debounce={0}><AreaChart data={yearlyMoney} margin={{ left: -12, right: 8 }}>
              <defs><linearGradient id="yearlyPayrollEstimate" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#0079F2" stopOpacity={0.38} /><stop offset="100%" stopColor="#0079F2" stopOpacity={0.04} /></linearGradient></defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
              <YAxis tickFormatter={(value) => fmtNum(value, 0)} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
              <Tooltip formatter={(value) => fmtMoney(Number(value), ws.settings.currency)} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
              <Area type="linear" dataKey="amount" name="Mesečna procena" stroke="#0079F2" fill="url(#yearlyPayrollEstimate)" strokeWidth={2} isAnimationActive={false} />
            </AreaChart></ResponsiveContainer></div>
          )}
        </Panel>
      </div>}
    </div>
  );
}
