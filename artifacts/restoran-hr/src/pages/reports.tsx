import { useMemo, useState } from 'react';
import { Download, Printer, FileJson, FileSpreadsheet, FileText } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend, LineChart, Line } from 'recharts';
import type { HourRow } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWs } from '@/components/app-shell';
import { PageHeader, Panel, Stat, MonthPicker, LoadingBlock, ErrorBlock, EmptyBlock } from '@/components/common';
import { CalcDialog } from '@/components/calc-drilldown';
import { SearchableSelect } from '@/components/searchable-select';
import { useAnalytics, useSchedule } from '@/hooks/use-hr';
import { can, currentMonth, exportUrl, fmtMoney, fmtNum, fullName, monthLabel, monthNames, num, shiftMonth } from '@/lib/hr';

function delta(c: number, p: number) { return p ? ((c - p) / p) * 100 : null; }

export default function ReportsPage() {
  const ws = useWs();
  const [month, setMonth] = useState(currentMonth());
  const [dep, setDep] = useState('all');
  const [emp, setEmp] = useState('all');
  const [calc, setCalc] = useState<HourRow | null>(null);
  const money = can.money(ws.role);
  const an = useAnalytics({ month, ...(dep !== 'all' ? { departmentId: dep } : {}), ...(emp !== 'all' ? { employeeId: emp } : {}) });
  const schedule = useSchedule(month);
  const scheduledInDepartment = new Set((schedule.data ?? [])
    .filter((entry) => dep !== 'all' && (entry.departmentId ?? ws.employees.find((e) => e.id === entry.employeeId)?.departmentId) === dep)
    .map((entry) => entry.employeeId));
  const t = an.data?.totals ?? {}; const p = an.data?.previousTotals ?? {};
  const yearly = useMemo(() => (an.data?.yearly ?? []).map((y) => ({ name: monthNames[Number(String(y.month).slice(5, 7)) - 1]?.slice(0, 3) ?? String(y.month), Obračunato: num(y.actualHours), Plan: num(y.plannedHours), 'Višak prema smeni': num(y.plannedExtraHours), 'Manjak prema smeni': num(y.reducedWorkHours), Noćno: num(y.nightHours), Prekovremeno: num(y.overtimeHours) })), [an.data]);
  const transportSummary = useMemo(() => {
    const byDepartment = new Map<string, number>();
    let amount = 0;
    let days = 0;
    for (const row of an.data?.rows ?? []) {
      const breakdown = row.payBreakdown;
      if (!breakdown) continue;
      const rowAmount = num(breakdown.transportAllowance);
      amount += rowAmount;
      days += num(breakdown.transportEligibleDays);
      const departmentId = ws.employees.find((employee) => employee.id === row.employeeId)?.departmentId;
      if (departmentId) byDepartment.set(departmentId, (byDepartment.get(departmentId) ?? 0) + rowAmount);
    }
    return { amount, days, byDepartment };
  }, [an.data?.rows, ws.employees]);
  const mealSummary = useMemo(() => {
    const byDepartment = new Map<string, number>();
    let amount = 0;
    let days = 0;
    for (const row of an.data?.rows ?? []) {
      const breakdown = row.payBreakdown;
      if (!breakdown) continue;
      const rowAmount = num(breakdown.mealAllowance);
      amount += rowAmount;
      days += num(breakdown.mealDays ?? row.workDays);
      const departmentId = ws.employees.find((employee) => employee.id === row.employeeId)?.departmentId;
      if (departmentId) byDepartment.set(departmentId, (byDepartment.get(departmentId) ?? 0) + rowAmount);
    }
    return { amount, days, byDepartment };
  }, [an.data?.rows, ws.employees]);
  const sectorWageSummary = useMemo(() => {
    const byDepartment = new Map<string, { name: string; days: number; amount: number; dailyRate: number }>();
    let amount = 0;
    for (const row of an.data?.rows ?? []) {
      for (const item of row.payBreakdown?.dailySectorWages ?? []) {
        const current = byDepartment.get(item.departmentId) ?? {
          name: item.departmentName,
          days: 0,
          amount: 0,
          dailyRate: num(item.dailyRate),
        };
        current.days += num(item.days);
        current.amount += num(item.amount);
        current.dailyRate = num(item.dailyRate);
        byDepartment.set(item.departmentId, current);
        amount += num(item.amount);
      }
    }
    const hint = [...byDepartment.values()]
      .map((item) => `${item.name}: ${fmtNum(item.days, 0)} dana × ${fmtMoney(item.dailyRate, ws.settings.currency)} = ${fmtMoney(item.amount, ws.settings.currency)}`)
      .join(' · ') || 'Nema dnevnica u izabranom mesecu.';
    return { amount, hint };
  }, [an.data?.rows, ws.settings.currency]);
  const compare = [
    { name: 'Plan', Prethodni: num(p.plannedHours), Tekući: num(t.plannedHours) },
    { name: 'Višak prema standardnoj smeni', Prethodni: num(p.plannedExtraHours), Tekući: num(t.plannedExtraHours) },
    { name: 'Manjak prema standardnoj smeni', Prethodni: num(p.reducedWorkHours), Tekući: num(t.reducedWorkHours) },
    { name: 'Obračunato', Prethodni: num(p.actualHours), Tekući: num(t.actualHours) },
    { name: 'Noćno', Prethodni: num(p.nightHours), Tekući: num(t.nightHours) },
    { name: 'Prekov.', Prethodni: num(p.overtimeHours), Tekući: num(t.overtimeHours) },
  ];
  const download = (f: 'csv' | 'xlsx' | 'json') => { window.location.href = exportUrl(f, month); };

  return (
    <div>
      <PageHeader eyebrow="Analitika" title="Izveštaji" subtitle={`${monthLabel(month)} u poređenju sa ${monthLabel(shiftMonth(month, -1))}. Svaki broj ima računicu po danima.`}
        actions={<>
          <MonthPicker value={month} onChange={setMonth} />
          <Button variant="outline" size="sm" onClick={() => download('csv')} data-testid="button-export-csv"><FileText className="h-4 w-4 mr-1" />CSV</Button>
          <Button variant="outline" size="sm" onClick={() => download('xlsx')} data-testid="button-export-xlsx"><FileSpreadsheet className="h-4 w-4 mr-1" />XLSX</Button>
          <Button variant="outline" size="sm" onClick={() => window.print()} data-testid="button-print"><Printer className="h-4 w-4 mr-1" />Štampa</Button>
          {can.settings(ws.role) && <Button variant="outline" size="sm" onClick={() => download('json')} title="Kompletna rezervna kopija" data-testid="button-export-json"><FileJson className="h-4 w-4 mr-1" />Rezervna kopija</Button>}
        </>} />
      <div className="mb-4 flex flex-col sm:flex-row gap-2 no-print">
        <Select value={dep} onValueChange={(v) => { setDep(v); setEmp('all'); }}><SelectTrigger className="sm:w-52" data-testid="select-report-department"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Svi sektori</SelectItem>{ws.departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent></Select>
          <SearchableSelect
            value={emp}
            onValueChange={setEmp}
            className="sm:w-60"
            placeholder="Svi zaposleni"
            searchPlaceholder="Pretraži ime ili nadimak…"
            testId="select-report-employee"
            inputTestId="input-search-report-employee"
            options={[
              { value: 'all', label: 'Svi zaposleni' },
              ...ws.employees
                .filter((e) => dep === 'all' || e.departmentId === dep || scheduledInDepartment.has(e.id))
                .map((e) => ({
                  value: e.id,
                  label: fullName(e),
                  searchText: `${fullName(e)} ${e.nickname ?? ''}`,
                  description: e.nickname ? `Nadimak: ${e.nickname}` : undefined,
                })),
            ]}
          />
        <span className="text-[11px] text-muted-foreground self-center sm:ml-auto inline-flex items-center gap-1"><Download className="h-3 w-3" />Izvoz sadrži podatke prema vašoj ulozi.</span>
      </div>

      {an.isLoading ? <LoadingBlock /> : an.isError ? <ErrorBlock error={an.error} onRetry={() => an.refetch()} /> : !an.data ? null : (
        <>
          <div className={`grid grid-cols-2 md:grid-cols-4 ${money ? 'xl:grid-cols-11' : 'xl:grid-cols-8'} gap-3 mb-4`}>
            <Stat label="Zaposlenih" value={fmtNum(num(t.employees), 0)} />
            <Stat label="Plan h" value={fmtNum(num(t.plannedHours))} delta={delta(num(t.plannedHours), num(p.plannedHours))} />
            <Stat label="Višak prema standardnoj smeni h" value={fmtNum(num(t.plannedExtraHours))} delta={delta(num(t.plannedExtraHours), num(p.plannedExtraHours))} hint="Planirano trajanje iznad standardne dužine izabrane smene" />
            <Stat label="Manjak prema standardnoj smeni h" value={fmtNum(num(t.reducedWorkHours))} delta={delta(num(t.reducedWorkHours), num(p.reducedWorkHours))} hint="Planirano trajanje ispod standardne dužine izabrane smene" />
            <Stat label="Obračunato h" value={fmtNum(num(t.actualHours))} delta={delta(num(t.actualHours), num(p.actualHours))} />
            <Stat label="Noćno h" value={fmtNum(num(t.nightHours))} delta={delta(num(t.nightHours), num(p.nightHours))} />
            <Stat label="Prekovremeno h" value={fmtNum(num(t.overtimeHours))} delta={delta(num(t.overtimeHours), num(p.overtimeHours))} />
            <Stat label="Odsustva d" value={fmtNum(num(t.vacationDays) + num(t.sickDays) + num(t.otherDays) + (money ? num(t.slavaDays) : 0), 0)} hint={money ? `GO ${fmtNum(num(t.vacationDays), 0)} d / ${fmtNum(num(t.vacationPaidHours))} h plaćeno · bol. ${fmtNum(num(t.sickDays), 0)} · slava ${fmtNum(num(t.slavaDays), 0)} d / ${fmtNum(num(t.slavaPaidHours))} h plaćeno` : `GO ${fmtNum(num(t.vacationDays), 0)} · bol. ${fmtNum(num(t.sickDays), 0)}`} />
            <Stat label="Slobodni / preko kvote" value={`${fmtNum(num(t.offDays), 0)} / ${fmtNum(num(t.offDayExcess), 0)}`} hint={`Kvota ${ws.settings.monthlyOffDayQuota} po zaposlenom`} />
            {money && <Stat label="Taksi prevoz" value={fmtMoney(transportSummary.amount, ws.settings.currency)} hint={`${fmtNum(transportSummary.days, 0)} kvalifikujućih dana / vožnji`} />}
            {money && <Stat label="Obrok korišćen od firme" value={fmtMoney(mealSummary.amount, ws.settings.currency)} hint={`${fmtNum(mealSummary.days, 0)} dana · informativna vrednost, nije isplata`} />}
            {money && <Stat label="Dnevnice po sektorima" value={fmtMoney(sectorWageSummary.amount, ws.settings.currency)} hint={sectorWageSummary.hint} />}
          </div>
          <div className="grid gap-4 lg:grid-cols-2 mb-4">
            <Panel title="Mesec prema prethodnom">
              <div className="h-60"><ResponsiveContainer><BarChart data={compare} margin={{ left: -16 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} /><Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="Prethodni" fill="hsl(var(--chart-2) / 0.45)" radius={[4, 4, 0, 0]} /><Bar dataKey="Tekući" fill="hsl(var(--chart-1))" radius={[4, 4, 0, 0]} />
              </BarChart></ResponsiveContainer></div>
            </Panel>
            <Panel title={`Godina ${month.slice(0, 4)}.`}>
              {yearly.length === 0 ? <EmptyBlock title="Nema godišnjih podataka" /> : (
                <div className="h-60"><ResponsiveContainer><LineChart data={yearly} margin={{ left: -16 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} />
                  <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} /><Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line dataKey="Plan" stroke="hsl(var(--chart-2))" strokeDasharray="4 3" dot={false} /><Line dataKey="Višak prema smeni" stroke="hsl(var(--chart-3))" strokeDasharray="3 3" dot={false} /><Line dataKey="Manjak prema smeni" stroke="hsl(var(--chart-4))" strokeDasharray="3 3" dot={false} /><Line dataKey="Obračunato" stroke="hsl(var(--chart-1))" strokeWidth={2} dot={{ r: 2 }} />
                  <Line dataKey="Noćno" stroke="hsl(var(--chart-5))" dot={false} /><Line dataKey="Prekovremeno" stroke="hsl(var(--chart-4))" dot={false} />
                </LineChart></ResponsiveContainer></div>
              )}
            </Panel>
          </div>

          <Panel title="Po sektorima" className="mb-4" bodyClass="p-0">
            <p className="px-4 pt-3 text-[11px] text-muted-foreground">Sati i odsustva se grupišu po sektoru konkretne smene. Procena plate, taksi prevoz i korišćenje obroka prikazuju se uz osnovni sektor zaposlenog; obrok je informativan i ne ulazi u isplatu.</p>
            <div className="overflow-x-auto"><table className="w-full text-sm">
               <thead className="bg-muted/50 text-[11px] uppercase tracking-wider text-muted-foreground"><tr><th className="px-4 py-2 text-left">Sektor rasporeda</th><th className="px-2 py-2 text-right">Plan</th><th className="px-2 py-2 text-right">Višak prema smeni</th><th className="px-2 py-2 text-right">Manjak prema smeni</th><th className="px-2 py-2 text-right">Obračunato</th><th className="px-2 py-2 text-right">Noćno</th><th className="px-2 py-2 text-right">Prekov.</th><th className="px-2 py-2 text-right">Slob.</th><th className="px-2 py-2 text-right">GO d / h</th><th className="px-2 py-2 text-right">Bol.</th>{money && <><th className="px-2 py-2 text-right">Slava d / h</th><th className="px-2 py-2 text-right">Taksi prevoz</th><th className="px-2 py-2 text-right">Obrok · info</th><th className="px-4 py-2 text-right">Procena*</th></>}</tr></thead>
              <tbody className="divide-y">{an.data.departmentTotals.map((d, i) => (
                    <tr key={String(d.departmentId ?? i)}><td className="px-4 py-2 font-medium">{String(d.name ?? '')}</td><td className="px-2 text-right tnum">{fmtNum(num(d.plannedHours))}</td><td className="px-2 text-right tnum">{fmtNum(num(d.plannedExtraHours))}</td><td className="px-2 text-right tnum">{fmtNum(num(d.reducedWorkHours))}</td><td className="px-2 text-right tnum">{fmtNum(num(d.actualHours))}</td><td className="px-2 text-right tnum">{fmtNum(num(d.nightHours))}</td><td className="px-2 text-right tnum">{fmtNum(num(d.overtimeHours))}</td><td className="px-2 text-right tnum">{fmtNum(num(d.offDays), 0)}</td><td className="px-2 text-right tnum">{fmtNum(num(d.vacationDays), 0)} / {fmtNum(num(d.vacationPaidHours))} h</td><td className="px-2 text-right tnum">{fmtNum(num(d.sickDays), 0)}</td>{money && <><td className="px-2 text-right tnum">{fmtNum(num(d.slavaDays), 0)} / {fmtNum(num(d.slavaPaidHours))}</td><td className="px-2 text-right tnum">{fmtMoney(transportSummary.byDepartment.get(String(d.departmentId ?? '')) ?? 0, ws.settings.currency)}</td><td className="px-2 text-right tnum">{fmtMoney(mealSummary.byDepartment.get(String(d.departmentId ?? '')) ?? 0, ws.settings.currency)}</td><td className="px-4 text-right tnum">{fmtMoney(d.estimatedPay == null ? null : num(d.estimatedPay), ws.settings.currency)}</td></>}</tr>
              ))}</tbody>
            </table></div>
          </Panel>

          <Panel title="Po zaposlenom" bodyClass="p-0">
            {an.data.rows.length === 0 ? <div className="p-4"><EmptyBlock title="Nema redova za izabrane filtere" /></div> : (
              <div className="overflow-x-auto"><table className="w-full text-sm">
                <thead className="bg-muted/50 text-[11px] uppercase tracking-wider text-muted-foreground"><tr>
                  <th className="px-4 py-2 text-left">Zaposleni</th><th className="px-2 text-right">Plan</th><th className="px-2 text-right">Višak prema smeni</th><th className="px-2 text-right">Manjak prema smeni</th><th className="px-2 text-right">Obrač.</th><th className="px-2 text-right">Noćno</th><th className="px-2 text-right">Prekov.</th><th className="px-2 text-right">Rad d</th><th className="px-2 text-right">Slob. / kvota</th><th className="px-2 text-right">GO d / h</th><th className="px-2 text-right">Bol.</th><th className="px-2 text-right">Ost.</th>{money && <th className="px-2 text-right">Slava d / h</th>}<th className="px-2 text-right">GO preost.</th>{money && <><th className="px-2 text-right">Taksi prevoz</th><th className="px-2 text-right">Obrok · info</th><th className="px-2 text-right">Procena</th></>}<th className="px-4 no-print" />
                </tr></thead>
                <tbody className="divide-y">{an.data.rows.map((r) => (
                  <tr key={r.employeeId} className="hover:bg-accent/30" data-testid={`row-report-${r.employeeId}`}>
                    <td className="px-4 py-1.5 font-medium whitespace-nowrap">{r.name}</td>
                    {[r.plannedHours, r.plannedExtraHours, r.reducedWorkHours, r.actualHours, r.nightHours, r.overtimeHours].map((v, i) => <td key={i} className="px-2 text-right tnum">{fmtNum(v)}</td>)}
                    {[r.workDays].map((v, i) => <td key={i} className="px-2 text-right tnum text-muted-foreground">{fmtNum(v, 0)}</td>)}
                    <td className="px-2 text-right tnum text-muted-foreground" title={r.offDayExcess ? `${r.offDayExcess} slobodnih dana preko kvote` : undefined}>{fmtNum(r.offDays, 0)} / {fmtNum(r.offDayQuota, 0)}{r.offDayExcess > 0 && <span className="ml-1 text-amber-700">(+{r.offDayExcess})</span>}</td>
                    <td className="px-2 text-right tnum text-muted-foreground">{fmtNum(r.vacationDays, 0)} / {fmtNum(r.vacationPaidHours)} h</td>
                    {[r.sickDays, r.otherDays].map((v, i) => <td key={i} className="px-2 text-right tnum text-muted-foreground">{fmtNum(v, 0)}</td>)}
                    {money && <td className="px-2 text-right tnum">{fmtNum(r.slavaDays, 0)} / {fmtNum(r.slavaPaidHours)} h</td>}
                    <td className="px-2 text-right tnum">{r.leaveRemaining == null ? '—' : fmtNum(r.leaveRemaining)}</td>
                    {money && <td className="px-2 text-right tnum">
                      {r.payBreakdown ? <>
                        <span className="font-semibold">{fmtMoney(r.payBreakdown.transportAllowance ?? 0, ws.settings.currency)}</span>
                        <div className="text-[10px] text-muted-foreground">{fmtNum(r.payBreakdown.transportEligibleDays ?? 0, 0)} × {fmtMoney(r.payBreakdown.transportRate ?? 0, ws.settings.currency)}/vožnja</div>
                      </> : '—'}
                    </td>}
                    {money && <td className="px-2 text-right tnum">
                      {r.payBreakdown ? <>
                        <span className="font-semibold">{fmtMoney(r.payBreakdown.mealAllowance ?? 0, ws.settings.currency)}</span>
                        <div className="text-[10px] text-muted-foreground">{fmtNum(r.payBreakdown.mealDays ?? r.workDays, 0)} × {fmtMoney(r.payBreakdown.mealRate ?? ws.settings.mealRate, ws.settings.currency)}</div>
                      </> : '—'}
                    </td>}
                    {money && <td className="px-2 text-right tnum font-semibold">{fmtMoney(r.estimatedPay, ws.settings.currency)}</td>}
                    <td className="px-4 text-right no-print"><Button size="sm" variant="ghost" className="h-7 text-primary" aria-label="Otvori obračunski list" title="Obračunski list" onClick={() => setCalc(r)} data-testid={`button-report-calc-${r.employeeId}`}><FileText className="h-3.5 w-3.5" /></Button></td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </Panel>
          {an.data.rules && <p className="mt-3 text-[11px] text-muted-foreground whitespace-pre-wrap">Primenjena pravila: {an.data.rules}</p>}
        </>
      )}
      <CalcDialog
        row={calc}
        onClose={() => setCalc(null)}
        currency={ws.settings.currency}
        showMoney={money}
        period={month}
        employee={calc ? (() => {
          const e = ws.employees.find((item) => item.id === calc.employeeId);
          return e ? {
            nickname: e.nickname,
            department: ws.departments.find((d) => d.id === e.departmentId)?.name,
            position: ws.positions.find((p) => p.id === e.positionId)?.name,
            hiredAt: e.hiredAt,
            contractType: e.contractType,
            monthlyHours: e.monthlyHours,
          } : undefined;
        })() : undefined}
        adjustments={money ? ws.adjustments.filter((a) => a.employeeId === calc?.employeeId && a.month === month).map((a) => ({ id: a.id, label: a.label, amount: a.amount })) : []}
      />
    </div>
  );
}
