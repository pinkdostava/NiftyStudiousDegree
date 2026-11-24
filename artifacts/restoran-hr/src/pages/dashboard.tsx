import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { ArrowRight, Sun, Plane, ClipboardList, FileClock, AlertTriangle, Trash2 } from 'lucide-react';
import { useWs } from '@/components/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAttendanceAlerts, useAttendanceCoverageAlerts, useSchedule, useHrMutations } from '@/hooks/use-hr';
import { currentDate, currentMonth, employeeContractExpiry, fullName, fmtDate, leaveTypeLabel, fmtDateTime, can, fmtMoney, sanitaryRenewalDate } from '@/lib/hr';
import { UnplannedAttendancePanel } from '@/components/unplanned-attendance-panel';
import { PageHeader, Panel, LoadingBlock, ErrorBlock, Dot, ConfirmButton } from '@/components/common';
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

function dateOffset(date: string, days: number) {
  const result = new Date(`${date}T12:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

function hasOpenAttendance(entry: { actualIntervals?: Array<{ end?: string | null }>; actualStart?: string | null; actualEnd?: string | null }) {
  const last = entry.actualIntervals?.at(-1);
  return last ? !last.end : Boolean(entry.actualStart && !entry.actualEnd);
}

type ActualEntry = {
  date: string;
  actualStart?: string | null;
  actualEnd?: string | null;
  actualEndDate?: string | null;
  actualIntervals?: Array<{
    start: string;
    startDate?: string | null;
    end?: string | null;
    endDate?: string | null;
  }>;
};

function actualTimeSummary(entries: ActualEntry[]) {
  const arrivals: string[] = [];
  const departures: string[] = [];
  const displayTime = (time: string, date: string | null | undefined, shiftDate: string) =>
    date && date !== shiftDate ? `${time} (${fmtDate(date)})` : time;

  for (const entry of entries) {
    const intervals = entry.actualIntervals ?? [];
    if (intervals.length) {
      for (const interval of intervals) {
        if (interval.start) arrivals.push(displayTime(interval.start, interval.startDate, entry.date));
        if (interval.end) departures.push(displayTime(interval.end, interval.endDate, entry.date));
        else if (interval.start) departures.push('nije unet');
      }
    } else if (entry.actualStart || entry.actualEnd) {
      if (entry.actualStart) arrivals.push(displayTime(entry.actualStart, entry.date, entry.date));
      if (entry.actualEnd) departures.push(displayTime(entry.actualEnd, entry.actualEndDate, entry.date));
      else if (entry.actualStart) departures.push('nije unet');
    }
  }

  return {
    arrivals: [...new Set(arrivals)].join(', ') || 'nije prijavljen',
    departures: [...new Set(departures)].join(', ') || 'nije unet',
  };
}

export default function Dashboard() {
  const ws = useWs();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 1_000);
    return () => window.clearInterval(interval);
  }, []);

  const month = currentMonth();
  const today = currentDate();
  const money = can.money(ws.role);
  const isFirstDay = today.endsWith('-01');
  const sched = useSchedule(month, true, 5_000);
  const priorSchedule = useSchedule(previousMonth(month), isFirstDay, 5_000);
  const attendance = useAttendanceAlerts();
  const coverageAlerts = useAttendanceCoverageAlerts(dateOffset(today, -7), previousDate(today));
  const typeMap = useMemo(() => new Map(ws.shiftTypes.map((s) => [s.id, s])), [ws.shiftTypes]);
  const empMap = useMemo(() => new Map(ws.employees.map((e) => [e.id, e])), [ws.employees]);
  const depMap = useMemo(() => new Map(ws.departments.map((d) => [d.id, d])), [ws.departments]);
  const scheduleEntries = useMemo(() => [
    ...(sched.data ?? []),
    ...(isFirstDay ? priorSchedule.data ?? [] : []),
  ], [sched.data, priorSchedule.data, isFirstDay]);
  const todays = useMemo(() => scheduleEntries
    .filter(entry => entry.date.slice(0, 10) === today ||
      entry.date.slice(0, 10) === previousDate(today) && hasOpenAttendance(entry))
    .sort((a, b) => (a.plannedStart ?? '').localeCompare(b.plannedStart ?? '')),
  [scheduleEntries, today]);
  const todayGroups = useMemo(() => {
    const grouped = new Map<string, { employeeId: string; entries: typeof todays }>();
    for (const entry of todays) {
      const group = grouped.get(entry.employeeId) ?? { employeeId: entry.employeeId, entries: [] };
      group.entries.push(entry);
      grouped.set(entry.employeeId, group);
    }
    return [...grouped.values()]
      .map(group => ({ employee: empMap.get(group.employeeId), entries: group.entries }))
      .filter((group): group is { employee: NonNullable<typeof group.employee>; entries: typeof todays } => Boolean(group.employee))
      .sort((a, b) => fullName(a.employee).localeCompare(fullName(b.employee), 'sr-Latn'));
  }, [todays, empMap]);
  const costReady = !sched.isLoading && !sched.isError &&
    (!isFirstDay || !priorSchedule.isLoading && !priorSchedule.isError);
  const costs = useMemo(() => {
    if (!money || !costReady) return null;
    return calculateLiveCost({
      now,
      month,
      employees: ws.employees,
      departments: ws.departments,
      positions: ws.positions,
      salaryChanges: ws.salaryChanges,
      transportChanges: ws.transportChanges,
      contracts: ws.contracts,
      shiftTypes: ws.shiftTypes,
      schedule: scheduleEntries,
      settings: ws.settings,
    });
  }, [money, costReady, now, month, ws, scheduleEntries]);
  const todayCostSummary = useMemo(() => {
    if (!costs) return null;
    const summary = { wages: 0, transport: 0, meal: 0, total: 0 };
    for (const { employee } of todayGroups) {
      const daily = costs.todayByEmployee[employee.id];
      if (!daily) continue;
      summary.wages += daily.wages;
      summary.transport += daily.transport;
      summary.meal += daily.meal;
      summary.total += daily.total;
    }
    return summary;
  }, [costs, todayGroups]);
  const pending = ws.leaves.filter((l) => l.status === 'pending');
  const away = ws.leaves.filter((l) => l.status === 'approved' && l.startDate <= today && l.endDate >= today);
  const { saveRecord, deleteAuditEntry } = useHrMutations();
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
  const greeting = new Date().getHours() < 12 ? 'Dobro jutro' : new Date().getHours() < 18 ? 'Dobar dan' : 'Dobro veče';

  return (
    <div>
      <PageHeader eyebrow={new Date().toLocaleDateString('sr-Latn-RS', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        title={`${greeting}, ${ws.settings.restaurantName || 'restoran'}`} subtitle="Današnji raspored i stvarna vremena." />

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

      <Panel
        title={<span className="inline-flex items-center gap-1.5"><AlertTriangle className="h-4 w-4 text-amber-600" />Nedostaje evidencija za prethodnih 7 dana{coverageAlerts.data?.length ? ` (${coverageAlerts.data.length})` : ''}</span>}
        actions={<Link href="/attendance" className="text-xs text-primary inline-flex items-center gap-1">Čekiranja <ArrowRight className="h-3 w-3" /></Link>}
        bodyClass="p-0"
      >
        {coverageAlerts.isLoading ? <div className="p-4"><LoadingBlock rows={2} /></div>
          : coverageAlerts.isError ? <div className="p-4"><ErrorBlock error={coverageAlerts.error} onRetry={() => coverageAlerts.refetch()} /></div>
            : coverageAlerts.data?.length ? (
              <ul className="divide-y max-h-72 overflow-y-auto">
                {coverageAlerts.data.map(alert => (
                  <li key={alert.employeeId} className="flex flex-wrap items-center gap-2 px-4 py-3 text-xs">
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/schedule?assignEmployeeId=${encodeURIComponent(alert.employeeId)}&assignDate=${alert.missingDates[0]}`}
                        className="block truncate font-medium hover:text-primary"
                      >
                        {alert.employeeName} · {alert.departmentName}
                      </Link>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-muted-foreground">
                        <span>Bez rasporeda ili čekiranja:</span>
                        {alert.missingDates.map(date => (
                          <Link
                            key={date}
                            href={`/schedule?assignEmployeeId=${encodeURIComponent(alert.employeeId)}&assignDate=${date}`}
                            className="rounded border bg-background px-1.5 py-0.5 text-foreground hover:border-primary hover:text-primary"
                          >
                            {fmtDate(date)}
                          </Link>
                        ))}
                      </div>
                    </div>
                    <Badge variant="destructive">{alert.missingDates.length} {alert.missingDates.length === 1 ? 'dan' : 'dana'}</Badge>
                  </li>
                ))}
              </ul>
            ) : <p className="px-4 py-3 text-xs text-muted-foreground">Nema prethodnih dana bez čekiranja, smene, slobodnog dana ili evidentiranog odsustva.</p>}
      </Panel>

      {ws.role === 'owner' && <UnplannedAttendancePanel />}

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title={<span className="inline-flex items-center gap-1.5"><Sun className="h-3.5 w-3.5 text-primary" />Danas u smeni</span>} actions={<Link href="/schedule" className="text-xs text-primary inline-flex items-center gap-1" data-testid="link-dashboard-schedule">Raspored <ArrowRight className="h-3 w-3" /></Link>} bodyClass="p-0">
          {money && todayCostSummary && todayGroups.length > 0 && <div className="grid grid-cols-2 gap-3 border-b bg-muted/30 px-4 py-3 sm:grid-cols-4">
            <div><div className="text-[10px] text-muted-foreground">Zarade / dnevnice</div><div className="tnum text-xs font-semibold">{fmtMoney(todayCostSummary.wages, ws.settings.currency)}</div></div>
            <div><div className="text-[10px] text-muted-foreground">Taksi</div><div className="tnum text-xs font-semibold">{fmtMoney(todayCostSummary.transport, ws.settings.currency)}</div></div>
            <div><div className="text-[10px] text-muted-foreground">Hrana · info</div><div className="tnum text-xs font-semibold">{fmtMoney(todayCostSummary.meal, ws.settings.currency)}</div></div>
            <div><div className="text-[10px] text-muted-foreground">Ukupno</div><div className="tnum text-xs font-semibold text-primary">{fmtMoney(todayCostSummary.total, ws.settings.currency)}</div></div>
          </div>}
          {sched.isLoading ? <div className="p-4"><LoadingBlock rows={3} /></div>
            : sched.isError ? <div className="p-4"><ErrorBlock error={sched.error} onRetry={() => sched.refetch()} /></div>
              : todayGroups.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Za danas nema unetih smena.</p> : (
                <ul className="divide-y max-h-[34rem] overflow-y-auto">{todayGroups.map(({ employee, entries }) => {
                  const dailyCost = costs?.todayByEmployee[employee.id];
                  const actual = actualTimeSummary(entries);
                  const shifts = entries.map(entry => {
                    const shift = typeMap.get(entry.shiftTypeId);
                    const department = depMap.get(entry.departmentId ?? employee.departmentId)?.name;
                    const start = entry.plannedStart ?? shift?.start;
                    const end = entry.plannedEnd ?? shift?.end;
                    return [department, shift?.code, start && end ? `${start}–${end}` : null].filter(Boolean).join(' · ');
                  });
                  return (
                    <li key={employee.id} className="px-4 py-3 text-xs">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Dot color={depMap.get(employee.departmentId)?.color} />
                        <span className="min-w-0 flex-1 truncate font-semibold">{fullName(employee)}</span>
                        {money && <span className="tnum shrink-0 font-semibold text-primary">Trošak danas: {dailyCost ? fmtMoney(dailyCost.total, ws.settings.currency) : costReady ? fmtMoney(0, ws.settings.currency) : '—'}</span>}
                      </div>
                      <div className="ml-3.5 mt-1 text-muted-foreground">{shifts.join(' / ')}</div>
                      <div className="ml-3.5 mt-1">
                        Dolasci: <span className="tnum">{actual.arrivals}</span>
                        <span className="mx-1.5 text-muted-foreground">·</span>
                        Odlasci: <span className="tnum">{actual.departures}</span>
                      </div>
                      {money && dailyCost && <div className="ml-3.5 mt-1 flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
                        <span>Zarada: <span className="tnum">{fmtMoney(dailyCost.wages, ws.settings.currency)}</span></span>
                        {dailyCost.transport > 0 && <span>Taksi: <span className="tnum">{fmtMoney(dailyCost.transport, ws.settings.currency)}</span></span>}
                        {dailyCost.meal > 0 && <span>Obrok · info: <span className="tnum">{fmtMoney(dailyCost.meal, ws.settings.currency)}</span></span>}
                      </div>}
                    </li>
                  );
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

    </div>
  );
}
