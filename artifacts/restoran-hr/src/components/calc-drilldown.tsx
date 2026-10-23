import { useMemo } from 'react';
import type { HourRow } from '@workspace/api-client-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { fmtNum, fmtMoney, fmtDate } from '@/lib/hr';

const KEY_LABELS: Record<string, string> = {
  date: 'Datum', department: 'Sektor', code: 'Šifra', shift: 'Smena', shiftType: 'Smena', category: 'Kategorija', planned: 'Plan h', plannedHours: 'Plan h',
  extraPlannedHours: 'Dodatno planirano h',
  actualOnly: 'Neplanirana smena',
  actual: 'Ostvareno h', actualHours: 'Ostvareno h', night: 'Noćno h', nightHours: 'Noćno h', overtime: 'Prekov. h', overtimeHours: 'Prekov. h',
  plannedStart: 'Plan od', plannedEnd: 'Plan do', actualStart: 'Od', actualEnd: 'Do', breakMinutes: 'Pauza min', actualBreakMinutes: 'Stv. pauza',
  pay: 'Iznos', estimatedPay: 'Iznos', formula: 'Računica', calculation: 'Računica', note: 'Napomena',
};

function cell(k: string, v: unknown, currency: string, showMoney: boolean): string {
  if (v === null || v === undefined || v === '') return '—';
  if (k === 'date' && typeof v === 'string') return fmtDate(v);
  if (/pay|amount/i.test(k)) return showMoney && typeof v === 'number' ? fmtMoney(v, currency) : '•••';
  if (typeof v === 'number') return fmtNum(v, 2);
  if (typeof v === 'boolean') return v ? 'da' : 'ne';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function CalcTable({ row, currency, showMoney }: { row: HourRow; currency: string; showMoney: boolean }) {
  const keys = useMemo(() => {
    const set = new Set<string>();
    row.days.forEach((d) => Object.keys(d).forEach((k) => set.add(k)));
    const arr = Array.from(set).filter((k) => !/id$/i.test(k) && (showMoney || !/pay|amount|rate/i.test(k)));
    return arr.sort((a, b) => (a === 'date' ? -1 : b === 'date' ? 1 : 0));
  }, [row.days, showMoney]);
  return (
    <div className="space-y-3">
      <pre className="whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 text-[11.5px] leading-relaxed tnum" data-testid="text-calculation">{showMoney ? row.calculation : row.calculation.replace(/\d[\d.,\s]*\s*(RSD|EUR|din)/gi, '••• $1')}</pre>
      {row.days.length === 0 ? <p className="text-xs text-muted-foreground">Nema unetih dana za ovaj mesec.</p> : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-xs">
            <thead className="bg-muted/60"><tr>{keys.map((k) => <th key={k} className="px-2 py-1.5 text-left font-semibold whitespace-nowrap">{KEY_LABELS[k] ?? k}</th>)}</tr></thead>
            <tbody className="divide-y">
              {row.days.map((d, i) => <tr key={i} className="hover:bg-accent/30">{keys.map((k) => <td key={k} className="px-2 py-1 tnum whitespace-nowrap">{cell(k, d[k], currency, showMoney)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function CalcDialog({ row, onClose, currency, showMoney }: { row: HourRow | null; onClose: () => void; currency: string; showMoney: boolean }) {
  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">Računica: {row?.name}</DialogTitle>
          <DialogDescription>Svaki dan sa ulaznim vremenima i izvedenim satima. Procena prema pravilima iz Podešavanja, nije zvanični obračun.</DialogDescription>
        </DialogHeader>
        {row && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
              {[['Plan', row.plannedHours], ['Dodatno planirano', row.plannedExtraHours], ['Ostvareno', row.actualHours], ['Noćno', row.nightHours], ['Prekovremeno', row.overtimeHours], ['Radnih dana', row.workDays]].map(([l, v]) => (
                <div key={l as string} className="rounded-lg border px-2.5 py-1.5"><div className="text-muted-foreground">{l}</div><div className="tnum text-sm font-semibold">{fmtNum(v as number, 2)}</div></div>
              ))}
            </div>
            <CalcTable row={row} currency={currency} showMoney={showMoney} />
            {showMoney && <div className="text-right text-sm">Procenjeni iznos: <span className="tnum font-semibold">{fmtMoney(row.estimatedPay, currency)}</span></div>}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
