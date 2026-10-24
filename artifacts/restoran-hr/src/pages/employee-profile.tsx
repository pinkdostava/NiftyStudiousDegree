import { useMemo, useState } from 'react';
import { Link, useParams } from 'wouter';
import { ArrowLeft, Pencil, Phone, Mail, CalendarDays, Clock, Moon, Timer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useWs } from '@/components/app-shell';
import { PageHeader, Panel, Stat, MonthPicker, EmptyBlock, LoadingBlock, ErrorBlock, Dot } from '@/components/common';
import { EmployeeForm } from '@/components/employee-form';
import { EmployeeDossier } from '@/components/employee-dossier';
import { CalcTable } from '@/components/calc-drilldown';
import { useAnalytics } from '@/hooks/use-hr';
import { can, currentMonth, fullName, initials, fmtDate, fmtDateTime, fmtMoney, fmtNum, leaveStatusLabel, leaveTypeLabel, dayCount } from '@/lib/hr';

export default function EmployeeProfile() {
  const params = useParams<{ id: string }>();
  const ws = useWs();
  const [month, setMonth] = useState(currentMonth());
  const [open, setOpen] = useState(false);
  const e = ws.employees.find((x) => x.id === params.id);
  const an = useAnalytics({ month, employeeId: params.id });
  const leaves = useMemo(() => ws.leaves.filter((l) => l.employeeId === params.id).sort((a, b) => b.startDate.localeCompare(a.startDate)), [ws.leaves, params.id]);
  const audit = useMemo(() => ws.audit.filter((a) => a.entityId === params.id).slice(0, 30), [ws.audit, params.id]);
  const adjustments = useMemo(() => ws.adjustments.filter((a) => a.employeeId === params.id).sort((a, b) => b.month.localeCompare(a.month)), [ws.adjustments, params.id]);
  const money = can.money(ws.role);

  if (!e) return <EmptyBlock title="Zaposleni nije pronađen" text="Možda je obrisan." action={<Link href="/employees" className="text-sm font-semibold text-primary">Nazad na listu</Link>} />;
  const dep = ws.departments.find((d) => d.id === e.departmentId);
  const roleAssignments = e.roleAssignments?.length ? e.roleAssignments : [{
    id: `legacy:${e.departmentId}:${e.positionId}`, departmentId: e.departmentId, positionId: e.positionId,
    payMode: e.payMode ?? 'hourly', salary: e.salary ?? 0, hourlyRate: e.hourlyRate ?? 0,
  }];
  const row = an.data?.rows.find((r) => r.employeeId === e.id);

  return (
    <div>
      <Link href="/employees" className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary" data-testid="link-back-employees"><ArrowLeft className="h-3.5 w-3.5" />Svi zaposleni</Link>
      <PageHeader eyebrow={dep?.name ?? 'Zaposleni'} title={fullName(e)}
        subtitle={<span className="inline-flex flex-wrap items-center gap-2">„{e.nickname}“ · {roleAssignments.map((r) => ws.positions.find((p) => p.id === r.positionId)?.name ?? 'Bez pozicije').join(', ')} <Badge variant={e.status === 'active' ? 'default' : 'secondary'}>{e.status === 'active' ? 'Aktivan' : 'Arhiviran'}</Badge></span>}
        actions={<>{can.edit(ws.role) && <Button variant="outline" onClick={() => setOpen(true)} data-testid="button-edit-profile"><Pencil className="h-4 w-4 mr-1.5" />Izmeni</Button>}<MonthPicker value={month} onChange={setMonth} /></>} />

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <div className="space-y-4">
          <Panel>
            <div className="flex items-center gap-3">
              <div className="grid h-12 w-12 place-items-center rounded-xl text-sm font-semibold text-white" style={{ background: dep?.color || 'hsl(var(--primary))' }}>{initials(e)}</div>
              <div className="text-sm"><div className="font-medium">Radni angažmani</div><div className="text-xs text-muted-foreground">{roleAssignments.length} pozicija</div></div>
            </div>
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex items-center gap-2"><Phone className="h-3.5 w-3.5 text-muted-foreground" />{e.phone || '—'}</div>
              <div className="flex items-center gap-2"><Mail className="h-3.5 w-3.5 text-muted-foreground" /><span className="truncate">{e.email || '—'}</span></div>
              <div className="flex items-center gap-2"><CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />Od {fmtDate(e.hiredAt)}{e.leftAt ? ` do ${fmtDate(e.leftAt)}` : ''}</div>
              <div className="flex items-center gap-2"><Clock className="h-3.5 w-3.5 text-muted-foreground" />Fond {e.monthlyHours} h mesečno</div>
            </dl>
            <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-muted px-2.5 py-2"><div className="text-muted-foreground">Godišnji ({e.leaveYear ?? '—'})</div><div className="tnum font-semibold text-sm">{e.annualLeaveDays == null ? 'Nije uneto' : `${e.annualLeaveDays} d`}</div></div>
              <div className="rounded-lg bg-muted px-2.5 py-2"><div className="text-muted-foreground">Preostalo</div><div className="tnum font-semibold text-sm">{row?.leaveRemaining == null ? '—' : `${fmtNum(row.leaveRemaining)} d`}</div></div>
            </div>
            <ul className="mt-3 divide-y rounded-lg border">
              {roleAssignments.map((r) => {
                const roleDepartment = ws.departments.find((d) => d.id === r.departmentId);
                const rolePosition = ws.positions.find((p) => p.id === r.positionId);
                return <li key={r.id} className="px-2.5 py-2 text-xs">
                  <div className="flex items-center gap-1.5 font-medium"><Dot color={roleDepartment?.color} />{roleDepartment?.name ?? '—'} · {rolePosition?.name ?? 'Bez pozicije'}</div>
                  {money && <div className="mt-1 text-muted-foreground">{r.payMode === 'fixed_monthly'
                    ? `Fiksna plata: ${fmtMoney(r.salary, ws.settings.currency)}`
                    : `Satnica: ${fmtMoney(r.hourlyRate || rolePosition?.hourlyRate, ws.settings.currency)}`}</div>}
                </li>;
              })}
            </ul>
            {e.note && <p className="mt-3 rounded-lg border px-2.5 py-2 text-xs text-muted-foreground">{e.note}</p>}
          </Panel>

          <Panel title="Odsustva" bodyClass="p-0">
            {leaves.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Nema evidentiranih odsustava.</p> : (
              <ul className="divide-y">{leaves.map((l) => (
                <li key={l.id} className="px-4 py-2 text-xs flex justify-between gap-2"><div><div className="font-medium">{leaveTypeLabel[l.type]}</div><div className="text-muted-foreground tnum">{fmtDate(l.startDate)} – {fmtDate(l.endDate)} · {dayCount(l.startDate, l.endDate)} d</div></div><Badge variant="outline">{leaveStatusLabel[l.status]}</Badge></li>
              ))}</ul>
            )}
          </Panel>
          <EmployeeDossier employee={e} />
          {money && adjustments.length > 0 && (
            <Panel title="Korekcije" bodyClass="p-0"><ul className="divide-y">{adjustments.map((a) => <li key={a.id} className="px-4 py-2 text-xs flex justify-between"><span>{a.month} · {a.label}</span><span className="tnum">{fmtMoney(a.amount, ws.settings.currency)}</span></li>)}</ul></Panel>
          )}
        </div>

        <div className="space-y-4">
          {an.isLoading ? <LoadingBlock rows={4} /> : an.isError ? <ErrorBlock error={an.error} onRetry={() => an.refetch()} /> : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Stat label="Obračunato" value={`${fmtNum(row?.actualHours ?? 0)} h`} hint={`plan ${fmtNum(row?.plannedHours ?? 0)} h`} />
                <Stat label="Noćni rad · interno" value={`${fmtNum(row?.nightHours ?? 0)} h`} hint={<span className="inline-flex items-center gap-1"><Moon className="h-3 w-3" />referentno {fmtNum(row?.legalNightHours ?? 0)} h ({ws.settings.legalNightStart}–{ws.settings.legalNightEnd})</span>} />
                <Stat label="Prekovremeno" value={`${fmtNum(row?.overtimeHours ?? 0)} h`} hint={<span className="inline-flex items-center gap-1"><Timer className="h-3 w-3" />{ws.settings.overtimeMode === 'daily' ? 'dnevno' : 'mesečno'}</span>} />
                <Stat label={money ? 'Procena' : 'Radnih dana'} value={money ? fmtMoney(row?.estimatedPay, ws.settings.currency) : String(row?.workDays ?? 0)} hint={`odsustva ${(row?.vacationDays ?? 0) + (row?.sickDays ?? 0) + (row?.otherDays ?? 0)} d`} />
              </div>
              <Panel title="Računica po danima">
                {row ? <CalcTable row={row} currency={ws.settings.currency} showMoney={money} /> : <p className="text-xs text-muted-foreground">Nema podataka za ovaj mesec.</p>}
              </Panel>
            </>
          )}
          <Panel title="Istorija promena" bodyClass="p-0">
            {audit.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Nema zabeleženih promena.</p> : (
              <ul className="divide-y">{audit.map((a) => <li key={a.id} className="px-4 py-2 text-xs grid grid-cols-[110px_1fr] gap-2"><span className="tnum text-muted-foreground">{fmtDateTime(a.createdAt)}</span><span><span className="font-medium">{a.action}</span> · {a.actor}{a.detail ? ` · ${a.detail}` : ''}</span></li>)}</ul>
            )}
          </Panel>
        </div>
      </div>
      <EmployeeForm open={open} onOpenChange={setOpen} employee={e} />
    </div>
  );
}
