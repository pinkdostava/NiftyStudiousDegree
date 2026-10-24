import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Plus, Trash2, Pencil, Lock, Info, Calculator } from 'lucide-react';
import type { Adjustment, HourRow } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWs } from '@/components/app-shell';
import { PageHeader, Panel, MonthPicker, LoadingBlock, ErrorBlock, EmptyBlock, Stat, ConfirmButton, Field } from '@/components/common';
import { CalcDialog } from '@/components/calc-drilldown';
import { useAnalytics, useHrMutations } from '@/hooks/use-hr';
import { can, currentMonth, errorMessage, fmtMoney, fmtNum, fullName, monthLabel, num } from '@/lib/hr';

function AdjDialog({ open, onOpenChange, adj, month }: { open: boolean; onOpenChange: (o: boolean) => void; adj: Adjustment | null; month: string }) {
  const ws = useWs();
  const { saveRecord } = useHrMutations();
  const [employeeId, setEmp] = useState('');
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [m, setM] = useState(month);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setEmp(adj?.employeeId ?? ''); setLabel(adj?.label ?? ''); setAmount(adj ? String(adj.amount) : ''); setM(adj?.month ?? month); setErr(null); } }, [open, adj, month]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!employeeId || !label.trim() || amount === '' || Number.isNaN(Number(amount))) return setErr('Popunite zaposlenog, opis i iznos.');
    const data: Record<string, unknown> = { employeeId, label: label.trim(), amount: Number(amount), month: m };
    if (adj) { data.id = adj.id; data.version = adj.version; }
    saveRecord.mutate({ kind: 'adjustments', data }, { onSuccess: () => onOpenChange(false), onError: (x) => setErr(errorMessage(x)) });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="font-display">{adj ? 'Izmena korekcije' : 'Nova korekcija'}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-3" data-testid="form-adjustment">
          <Field label="Zaposleni"><Select value={employeeId} onValueChange={setEmp}><SelectTrigger data-testid="select-adjustment-employee"><SelectValue placeholder="Izaberite" /></SelectTrigger>
            <SelectContent>{ws.employees.map((e) => <SelectItem key={e.id} value={e.id}>{fullName(e)}</SelectItem>)}</SelectContent></Select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Mesec"><Input type="month" value={m} onChange={(e) => setM(e.target.value)} data-testid="input-adjustment-month" /></Field>
            <Field label={`Iznos (${ws.settings.currency})`} hint="Negativno = umanjenje"><Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="input-adjustment-amount" /></Field>
          </div>
          <Field label="Opis"><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="npr. Bonus za vikend, akontacija" data-testid="input-adjustment-label" /></Field>
          {err && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</div>}
          <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button><Button type="submit" disabled={saveRecord.isPending} data-testid="button-save-adjustment">Sačuvaj</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function PayrollPage() {
  const ws = useWs();
  const [month, setMonth] = useState(currentMonth());
  const [calc, setCalc] = useState<HourRow | null>(null);
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Adjustment | null>(null);
  const { deleteRecord } = useHrMutations();
  const owner = can.money(ws.role);
  const an = useAnalytics({ month });
  const adjs = useMemo(() => ws.adjustments.filter((a) => a.month === month), [ws.adjustments, month]);
  const empMap = useMemo(() => new Map(ws.employees.map((e) => [e.id, e])), [ws.employees]);

  if (!owner) {
    return (
      <div>
        <PageHeader eyebrow="Plate" title="Procena zarada" />
        <EmptyBlock icon={<Lock className="h-5 w-5" />} title="Iznosi zarada su vidljivi samo vlasniku" text="Sate i dane po zaposlenom možete videti u Izveštajima i Rasporedu." />
      </div>
    );
  }
  const cur = ws.settings.currency;
  const totalPay = an.data?.rows.reduce((s, r) => s + (r.estimatedPay ?? 0), 0) ?? 0;
  const totalAdj = adjs.reduce((s, a) => s + a.amount, 0);

  return (
    <div>
      <PageHeader eyebrow="Plate" title="Procena zarada" subtitle={`${monthLabel(month)}. Interna procena na osnovu ostvarenih sati i pravila; ne predstavlja zvanični obračun zarade niti poreski dokument.`}
        actions={<><MonthPicker value={month} onChange={setMonth} /><Button onClick={() => { setEdit(null); setOpen(true); }} data-testid="button-add-adjustment"><Plus className="h-4 w-4 mr-1.5" />Korekcija</Button></>} />
      <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"><Info className="h-4 w-4 shrink-0" />Za zvaničan obračun plata i doprinosa konsultujte knjigovođu. Ovde su prikazane samo orijentacione vrednosti radi planiranja.</div>
      {an.isLoading ? <LoadingBlock /> : an.isError ? <ErrorBlock error={an.error} onRetry={() => an.refetch()} /> : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
            <Stat label="Procena ukupno" value={fmtMoney(totalPay, cur)} testId="stat-total-pay" />
            <Stat label="Od toga korekcije" value={fmtMoney(totalAdj, cur)} hint={`${adjs.length} stavki`} />
            <Stat label="Obračunato sati" value={fmtNum(num(an.data?.totals.actualHours))} />
            <Stat label="Noćni rad (interno / referentno)" value={`${fmtNum(num(an.data?.totals.nightHours))} / ${fmtNum(num(an.data?.totals.legalNightHours))} h`} hint={`${ws.settings.nightStart}–${ws.settings.nightEnd} / ${ws.settings.legalNightStart}–${ws.settings.legalNightEnd}`} />
            <Stat label="Slobodni / preko kvote" value={`${fmtNum(num(an.data?.totals.offDays), 0)} / ${fmtNum(num(an.data?.totals.offDayExcess), 0)}`} hint={`Kvota ${ws.settings.monthlyOffDayQuota} dana po zaposlenom`} />
          </div>
          {ws.settings.extraOffDayPolicy === 'unpaid' && num(an.data?.totals.offDayExcess) > 0 && <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Dani preko kvote su označeni kao neplaćeni, ali nisu automatski pretvoreni u novčani odbitak. Vlasnik treba da proveri iznos i unese ga kao korekciju.</div>}
          <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
            <Panel title="Po zaposlenom" bodyClass="p-0">
              {an.data && an.data.rows.length === 0 ? <div className="p-4"><EmptyBlock title="Nema podataka za ovaj mesec" /></div> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-[11px] uppercase tracking-wider text-muted-foreground"><tr>
                      <th className="px-4 py-2 text-left">Zaposleni</th><th className="px-2 py-2 text-right">Obračunato h</th><th className="px-2 py-2 text-right">Noć. int. / ref.</th><th className="px-2 py-2 text-right">Prekov.</th><th className="px-2 py-2 text-right">Slob. / kvota</th><th className="px-2 py-2 text-right">Procena</th><th className="px-4 py-2" />
                    </tr></thead>
                    <tbody className="divide-y">
                      {an.data?.rows.map((r) => (
                        <tr key={r.employeeId} className="hover:bg-accent/30" data-testid={`row-pay-${r.employeeId}`}>
                          <td className="px-4 py-2 font-medium">{r.name}</td>
                          <td className="px-2 py-2 text-right tnum">{fmtNum(r.actualHours)}</td>
                          <td className="px-2 py-2 text-right tnum" title={`Interno ${ws.settings.nightStart}–${ws.settings.nightEnd}; referentno ${ws.settings.legalNightStart}–${ws.settings.legalNightEnd}`}>{fmtNum(r.nightHours)} / {fmtNum(r.legalNightHours)}</td>
                          <td className="px-2 py-2 text-right tnum">{fmtNum(r.overtimeHours)}</td>
                          <td className="px-2 py-2 text-right tnum" title={r.offDayExcess ? `${r.offDayExcess} dana preko kvote` : undefined}>{fmtNum(r.offDays, 0)} / {fmtNum(r.offDayQuota, 0)}{r.offDayExcess > 0 && <span className="ml-1 text-amber-700">(+{r.offDayExcess})</span>}</td>
                          <td className="px-2 py-2 text-right tnum font-semibold">{fmtMoney(r.estimatedPay, cur)}</td>
                          <td className="px-4 py-2 text-right"><Button size="sm" variant="ghost" className="h-7 text-primary" onClick={() => setCalc(r)} data-testid={`button-calc-${r.employeeId}`}><Calculator className="h-3.5 w-3.5 mr-1" />Obračunski list</Button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
            <Panel title={`Korekcije · ${monthLabel(month)}`} bodyClass="p-0">
              {adjs.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Nema korekcija za ovaj mesec.</p> : (
                <ul className="divide-y">{adjs.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 px-4 py-2 text-xs" data-testid={`row-adjustment-${a.id}`}>
                    <div className="flex-1 min-w-0"><div className="font-medium truncate">{fullName(empMap.get(a.employeeId))}</div><div className="text-muted-foreground truncate">{a.label}</div></div>
                    <span className={`tnum font-semibold ${a.amount < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{a.amount > 0 ? '+' : ''}{fmtMoney(a.amount, cur)}</span>
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => { setEdit(a); setOpen(true); }} data-testid={`button-edit-adjustment-${a.id}`}><Pencil className="h-3 w-3" /></Button>
                    <ConfirmButton title="Obrisati korekciju?" description={a.label} onConfirm={() => deleteRecord.mutate({ kind: 'adjustments', id: a.id })}
                      trigger={(o) => <Button size="icon" variant="ghost" className="h-7 w-7 hover:text-destructive" onClick={o} data-testid={`button-delete-adjustment-${a.id}`}><Trash2 className="h-3 w-3" /></Button>} />
                  </li>
                ))}</ul>
              )}
            </Panel>
          </div>
          {an.data?.rules && <p className="mt-4 text-[11px] text-muted-foreground whitespace-pre-wrap">Pravila: {an.data.rules}</p>}
        </>
      )}
      <CalcDialog
        row={calc}
        onClose={() => setCalc(null)}
        currency={cur}
        showMoney
        period={month}
        employee={calc ? (() => {
          const e = ws.employees.find((item) => item.id === calc.employeeId);
          const roles = e?.roleAssignments?.length ? e.roleAssignments : e ? [{ departmentId: e.departmentId, positionId: e.positionId }] : [];
          return e ? {
            nickname: e.nickname,
            department: [...new Set(roles.map((r) => ws.departments.find((d) => d.id === r.departmentId)?.name).filter(Boolean))].join(', '),
            position: roles.map((r) => ws.positions.find((p) => p.id === r.positionId)?.name ?? 'Bez pozicije').join(', '),
            hiredAt: e.hiredAt,
            contractType: e.contractType,
            monthlyHours: e.monthlyHours,
          } : undefined;
        })() : undefined}
        adjustments={adjs.filter((a) => a.employeeId === calc?.employeeId).map((a) => ({ id: a.id, label: a.label, amount: a.amount }))}
      />
      <AdjDialog open={open} onOpenChange={setOpen} adj={edit} month={month} />
    </div>
  );
}
