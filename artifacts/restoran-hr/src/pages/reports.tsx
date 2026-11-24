import { useMemo, useState } from 'react';
import { Download, Printer, FileJson, FileSpreadsheet, FileText } from 'lucide-react';
import type { HourRow } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { DateInput } from '@/components/ui/date-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWs } from '@/components/app-shell';
import { PageHeader, Panel, Stat, LoadingBlock, ErrorBlock, EmptyBlock } from '@/components/common';
import { CalcDialog } from '@/components/calc-drilldown';
import { SearchableSelect } from '@/components/searchable-select';
import { useAnalytics } from '@/hooks/use-hr';
import { can, currentDate, currentMonth, exportUrl, fmtDate, fmtHours, fmtMoney, fmtNum, fullName, num } from '@/lib/hr';

export default function ReportsPage() {
  const ws = useWs();
  const [fromDate, setFromDate] = useState(`${currentMonth()}-01`);
  const [toDate, setToDate] = useState(currentDate());
  const [dep, setDep] = useState('all');
  const [emp, setEmp] = useState('all');
  const [calc, setCalc] = useState<HourRow | null>(null);
  const money = can.money(ws.role);
  const month = /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate.slice(0, 7) : currentMonth();
  const validPeriod = /^\d{4}-\d{2}-\d{2}$/.test(fromDate) && /^\d{4}-\d{2}-\d{2}$/.test(toDate) && fromDate <= toDate;
  const an = useAnalytics({
    month,
    fromDate,
    toDate,
    ...(dep !== 'all' ? { departmentId: dep } : {}),
    ...(emp !== 'all' ? { employeeId: emp } : {}),
  });
  const scheduledInDepartment = new Set((an.data?.rows ?? [])
    .filter((row) => dep !== 'all' && row.days.some((day) => day.departmentId === dep))
    .map((row) => row.employeeId));
  const t = an.data?.totals ?? {};
  const transportSummary = useMemo(() => {
    const byDepartment = new Map<string, number>();
    let amount = 0;
    for (const row of an.data?.rows ?? []) {
      const breakdown = row.payBreakdown;
      if (!breakdown) continue;
      const rowAmount = num(breakdown.transportAllowance);
      amount += rowAmount;
      const departmentId = ws.employees.find((employee) => employee.id === row.employeeId)?.departmentId;
      if (departmentId) byDepartment.set(departmentId, (byDepartment.get(departmentId) ?? 0) + rowAmount);
    }
    return { amount, byDepartment };
  }, [an.data?.rows, ws.employees]);
  const mealSummary = useMemo(() => {
    const byDepartment = new Map<string, number>();
    let amount = 0;
    for (const row of an.data?.rows ?? []) {
      const breakdown = row.payBreakdown;
      if (!breakdown) continue;
      const rowAmount = num(breakdown.mealAllowance);
      amount += rowAmount;
      const departmentId = ws.employees.find((employee) => employee.id === row.employeeId)?.departmentId;
      if (departmentId) byDepartment.set(departmentId, (byDepartment.get(departmentId) ?? 0) + rowAmount);
    }
    return { amount, byDepartment };
  }, [an.data?.rows, ws.employees]);
  const sectorWageSummary = useMemo(() => {
    const byDepartment = new Map<string, { name: string; amount: number }>();
    let amount = 0;
    for (const row of an.data?.rows ?? []) {
      for (const item of row.payBreakdown?.dailySectorWages ?? []) {
        const current = byDepartment.get(item.departmentId) ?? {
          name: item.departmentName,
          amount: 0,
        };
        current.amount += num(item.amount);
        byDepartment.set(item.departmentId, current);
        amount += num(item.amount);
      }
    }
    const hint = [...byDepartment.values()]
      .map((item) => `${item.name}: ${fmtMoney(item.amount, ws.settings.currency)}`)
      .join(' · ') || 'Nema dnevnica u izabranom periodu.';
    return { amount, hint };
  }, [an.data?.rows, ws.settings.currency]);
  const download = (f: 'csv' | 'xlsx' | 'json') => {
    if (!validPeriod) return;
    window.location.href = exportUrl(
      f,
      month,
      f === 'json' ? undefined : fromDate,
      f === 'json' ? undefined : toDate,
      f === 'json' || dep === 'all' ? undefined : dep,
      f === 'json' || emp === 'all' ? undefined : emp,
    );
  };

  return (
    <div>
      <PageHeader eyebrow="Analitika" title="Izveštaji" subtitle={validPeriod ? `Pregled za ${fmtDate(fromDate)}–${fmtDate(toDate)}, po izabranim filterima.` : 'Izaberite ispravan period od–do.'}
        actions={<>
          <Button variant="outline" size="sm" onClick={() => download('csv')} disabled={!validPeriod} data-testid="button-export-csv"><FileText className="h-4 w-4 mr-1" />CSV</Button>
          <Button variant="outline" size="sm" onClick={() => download('xlsx')} disabled={!validPeriod} data-testid="button-export-xlsx"><FileSpreadsheet className="h-4 w-4 mr-1" />XLSX</Button>
          <Button variant="outline" size="sm" onClick={() => window.print()} data-testid="button-print"><Printer className="h-4 w-4 mr-1" />Štampa</Button>
          {can.settings(ws.role) && <Button variant="outline" size="sm" onClick={() => download('json')} title="Kompletna rezervna kopija" data-testid="button-export-json"><FileJson className="h-4 w-4 mr-1" />Rezervna kopija</Button>}
        </>} />
      <div className="mb-4 flex flex-col sm:flex-row gap-2 no-print">
        <label className="flex items-center gap-2 text-xs"><span className="shrink-0">Od</span><DateInput value={fromDate} onChange={setFromDate} max={toDate || undefined} className="h-9 sm:w-36" aria-label="Datum od" data-testid="input-report-from-date" /></label>
        <label className="flex items-center gap-2 text-xs"><span className="shrink-0">Do</span><DateInput value={toDate} onChange={setToDate} min={fromDate || undefined} className="h-9 sm:w-36" aria-label="Datum do" data-testid="input-report-to-date" /></label>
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

      {!validPeriod ? <div className="mb-4 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">Proverite da li su oba datuma ispravna i da li je datum „Od“ pre datuma „Do“.</div>
        : an.isLoading ? <LoadingBlock /> : an.isError ? <ErrorBlock error={an.error} onRetry={() => an.refetch()} /> : !an.data ? null : (
        <>
          <p className="mb-3 text-[11px] text-muted-foreground">Obračun obuhvata samo izabrane datume. Mesečne korekcije, rate i isplate bez datuma uključuju se samo kada je izabran ceo mesec.</p>
          {money && <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
            <Stat label="Procena zarada" value={fmtMoney(num(t.estimatedPay), ws.settings.currency)} />
            <Stat label="Taksi prevoz" value={fmtMoney(transportSummary.amount, ws.settings.currency)} />
            <Stat label="Obrok korišćen od firme" value={fmtMoney(mealSummary.amount, ws.settings.currency)} hint="Informativna vrednost · nije deo isplate" />
            <Stat label="Dnevnice po sektorima" value={fmtMoney(sectorWageSummary.amount, ws.settings.currency)} hint={sectorWageSummary.hint} />
          </div>}

          {money && <Panel title="Finansije po sektoru" className="mb-4" bodyClass="p-0">
            <p className="px-4 pt-3 text-[11px] text-muted-foreground">Procena plate, taksi prevoz i korišćenje obroka prikazuju se uz osnovni sektor zaposlenog; obrok je informativan i ne ulazi u isplatu.</p>
            <div className="overflow-x-auto"><table className="w-full text-sm">
               <thead className="bg-muted/50 text-[11px] uppercase tracking-wider text-muted-foreground"><tr><th className="px-4 py-2 text-left">Sektor</th><th className="px-2 py-2 text-right">Taksi prevoz</th><th className="px-2 py-2 text-right">Obrok · info</th><th className="px-4 py-2 text-right">Procena zarada</th></tr></thead>
              <tbody className="divide-y">{an.data.departmentTotals.map((d, i) => (
                      <tr key={String(d.departmentId ?? i)}><td className="px-4 py-2 font-medium">{String(d.name ?? '')}</td><td className="px-2 text-right tnum">{fmtMoney(transportSummary.byDepartment.get(String(d.departmentId ?? '')) ?? 0, ws.settings.currency)}</td><td className="px-2 text-right tnum">{fmtMoney(mealSummary.byDepartment.get(String(d.departmentId ?? '')) ?? 0, ws.settings.currency)}</td><td className="px-4 text-right tnum">{fmtMoney(d.estimatedPay == null ? null : num(d.estimatedPay), ws.settings.currency)}</td></tr>
              ))}</tbody>
            </table></div>
          </Panel>}

          <Panel title="Po zaposlenom" bodyClass="p-0">
            {an.data.rows.length === 0 ? <div className="p-4"><EmptyBlock title="Nema redova za izabrane filtere" /></div> : (
              <div className="overflow-x-auto"><table className="w-full text-sm">
                <thead className="bg-muted/50 text-[11px] uppercase tracking-wider text-muted-foreground"><tr>
                    <th className="px-4 py-2 text-left">Zaposleni</th><th className="px-2 text-right">Plan</th><th className="px-2 text-right">Manjak do 8,5 h</th><th className="px-2 text-right">Odrađeno</th><th className="px-2 text-right">Noćno</th><th className="px-2 text-right">Prekov.</th><th className="px-2 text-right">Rad d</th><th className="px-2 text-right">Slob. / kvota</th><th className="px-2 text-right">GO d</th><th className="px-2 text-right">Bol.</th><th className="px-2 text-right">Ost.</th>{money && <th className="px-2 text-right">Slava d</th>}<th className="px-2 text-right">GO preost.</th>{money && <><th className="px-2 text-right">Taksi prevoz</th><th className="px-2 text-right">Obrok · info</th><th className="px-2 text-right">Procena</th></>}<th className="px-4 no-print" />
                </tr></thead>
                <tbody className="divide-y">{an.data.rows.map((r) => (
                  <tr key={r.employeeId} className="hover:bg-accent/30" data-testid={`row-report-${r.employeeId}`}>
                    <td className="px-4 py-1.5 font-medium whitespace-nowrap">{r.name}</td>
                    {[r.plannedHours, r.shortfallHours, r.actualHours, r.nightHours, r.overtimeHours].map((v, i) => <td key={i} className="px-2 text-right tnum whitespace-nowrap">
                      {fmtHours(v)}
                      {i === 2 && r.payBreakdown?.payMode?.startsWith('mesečna plata') && <div className="text-[10px] text-muted-foreground">fond {fmtHours(r.monthlyFundHours)}</div>}
                    </td>)}
                    {[r.workDays].map((v, i) => <td key={i} className="px-2 text-right tnum text-muted-foreground">{fmtNum(v, 0)}</td>)}
                    <td className="px-2 text-right tnum text-muted-foreground" title={r.offDayExcess ? `${r.offDayExcess} slobodnih dana preko kvote` : undefined}>{fmtNum(r.offDays, 0)} / {fmtNum(r.offDayQuota, 0)}{r.offDayExcess > 0 && <span className="ml-1 text-amber-700">(+{r.offDayExcess})</span>}</td>
                    <td className="px-2 text-right tnum text-muted-foreground">{fmtNum(r.vacationDays, 0)}</td>
                    {[r.sickDays, r.otherDays].map((v, i) => <td key={i} className="px-2 text-right tnum text-muted-foreground">{fmtNum(v, 0)}</td>)}
                    {money && <td className="px-2 text-right tnum">{fmtNum(r.slavaDays, 0)}</td>}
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
        period={`${fmtDate(fromDate)}–${fmtDate(toDate)}`}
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
        adjustments={money ? ws.adjustments.filter((a) => {
          if (a.employeeId !== calc?.employeeId || a.month < fromDate.slice(0, 7) || a.month > toDate.slice(0, 7)) return false;
          const [year, monthNumber] = a.month.split('-').map(Number);
          const monthEnd = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
          return fromDate <= `${a.month}-01` && toDate >= monthEnd;
        }).map((a) => ({ id: a.id, label: a.label, amount: a.amount })) : []}
      />
    </div>
  );
}
