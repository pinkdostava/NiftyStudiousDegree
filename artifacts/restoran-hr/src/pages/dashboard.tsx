import { useMemo } from 'react';
import { Link } from 'wouter';
import { ArrowRight, Sun, Plane, ClipboardList } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, AreaChart, Area } from 'recharts';
import { useWs } from '@/components/app-shell';
import { PageHeader, Panel, Stat, LoadingBlock, ErrorBlock, Dot, EmptyBlock } from '@/components/common';
import { useAnalytics, useSchedule } from '@/hooks/use-hr';
import { currentMonth, fmtNum, fullName, monthLabel, num, fmtDate, leaveTypeLabel, fmtDateTime, monthNames, can, fmtMoney } from '@/lib/hr';

function pct(cur: number, prev: number): number | null {
  if (!prev) return null;
  return ((cur - prev) / prev) * 100;
}

export default function Dashboard() {
  const ws = useWs();
  const month = currentMonth();
  const an = useAnalytics({ month });
  const sched = useSchedule(month);
  const today = new Date().toISOString().slice(0, 10);
  const typeMap = useMemo(() => new Map(ws.shiftTypes.map((s) => [s.id, s])), [ws.shiftTypes]);
  const empMap = useMemo(() => new Map(ws.employees.map((e) => [e.id, e])), [ws.employees]);
  const depMap = useMemo(() => new Map(ws.departments.map((d) => [d.id, d])), [ws.departments]);
  const todays = useMemo(() => (sched.data ?? []).filter((s) => s.date.slice(0, 10) === today).sort((a, b) => (a.plannedStart ?? '').localeCompare(b.plannedStart ?? '')), [sched.data, today]);
  const pending = ws.leaves.filter((l) => l.status === 'pending');
  const away = ws.leaves.filter((l) => l.status === 'approved' && l.startDate <= today && l.endDate >= today);
  const t = an.data?.totals ?? {}; const p = an.data?.previousTotals ?? {};
  const yearly = (an.data?.yearly ?? []).map((y) => ({ name: monthNames[Number(String(y.month).slice(5, 7)) - 1]?.slice(0, 3) ?? String(y.month), Plan: num(y.plannedHours), Ostvareno: num(y.actualHours) }));
  const deps = (an.data?.departmentTotals ?? []).map((d) => ({ name: String(d.name ?? ''), Ostvareno: num(d.actualHours), Plan: num(d.plannedHours) }));
  const greeting = new Date().getHours() < 12 ? 'Dobro jutro' : new Date().getHours() < 18 ? 'Dobar dan' : 'Dobro veče';

  return (
    <div>
      <PageHeader eyebrow={new Date().toLocaleDateString('sr-Latn-RS', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} title={`${greeting}, ${ws.settings.restaurantName || 'restoran'}`} subtitle={`Pregled za ${monthLabel(month)}`} />
      {an.isLoading ? <LoadingBlock rows={3} /> : an.isError ? <ErrorBlock error={an.error} onRetry={() => an.refetch()} /> : (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
          <Stat label="Aktivnih zaposlenih" value={ws.employees.filter((e) => e.status === 'active').length} hint={`${ws.departments.length} sektora`} testId="stat-active" />
          <Stat label="Ostvareni sati" value={fmtNum(num(t.actualHours))} delta={pct(num(t.actualHours), num(p.actualHours))} hint={`plan ${fmtNum(num(t.plannedHours))}`} testId="stat-actual" />
          <Stat label="Noćni rad" value={`${fmtNum(num(t.nightHours))} h`} delta={pct(num(t.nightHours), num(p.nightHours))} />
          <Stat label="Prekovremeno" value={`${fmtNum(num(t.overtimeHours))} h`} delta={pct(num(t.overtimeHours), num(p.overtimeHours))} />
          {can.money(ws.role) ? <Stat label="Procena zarada" value={fmtMoney(num(t.estimatedPay) || an.data?.rows.reduce((s, r) => s + (r.estimatedPay ?? 0), 0), ws.settings.currency)} hint="nije zvanični obračun" />
            : <Stat label="Odsustva u mesecu" value={`${fmtNum(num(t.vacationDays) + num(t.sickDays) + num(t.otherDays), 0)} d`} />}
        </div>
      )}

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
          <ul className="divide-y max-h-80 overflow-y-auto">{ws.audit.slice(0, 10).map((a) => <li key={a.id} className="px-4 py-2 text-xs"><div className="flex justify-between gap-2"><span className="font-medium">{a.action} · {a.entity}</span><span className="tnum text-muted-foreground">{fmtDateTime(a.createdAt)}</span></div><div className="text-muted-foreground truncate">{a.actor}{a.detail ? ` · ${a.detail}` : ''}</div></li>)}
            {ws.audit.length === 0 && <li className="px-4 py-3 text-xs text-muted-foreground">Još nema promena.</li>}</ul>
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Sati po sektorima, tekući mesec">
          {deps.length === 0 ? <EmptyBlock title="Nema podataka" /> : (
            <div className="h-64"><ResponsiveContainer><BarChart data={deps} margin={{ left: -16 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" /><YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
              <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} />
              <Bar dataKey="Plan" fill="hsl(var(--chart-1) / 0.25)" radius={[4, 4, 0, 0]} /><Bar dataKey="Ostvareno" fill="hsl(var(--chart-1))" radius={[4, 4, 0, 0]} />
            </BarChart></ResponsiveContainer></div>
          )}
        </Panel>
        <Panel title="Godišnji tok sati">
          {yearly.length === 0 ? <EmptyBlock title="Nema podataka" /> : (
            <div className="h-64"><ResponsiveContainer><AreaChart data={yearly} margin={{ left: -16 }}>
              <defs><linearGradient id="gA" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="hsl(var(--chart-1))" stopOpacity={0.3} /><stop offset="100%" stopColor="hsl(var(--chart-1))" stopOpacity={0} /></linearGradient></defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" /><YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
              <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} />
              <Area dataKey="Plan" stroke="hsl(var(--chart-2))" fill="none" strokeDasharray="4 3" /><Area dataKey="Ostvareno" stroke="hsl(var(--chart-1))" fill="url(#gA)" strokeWidth={2} />
            </AreaChart></ResponsiveContainer></div>
          )}
        </Panel>
      </div>
    </div>
  );
}
