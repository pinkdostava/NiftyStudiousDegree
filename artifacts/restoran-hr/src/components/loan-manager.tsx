import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { Employee, EmployeeLoan, HourRow } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ConfirmButton, EmptyBlock, Field, Panel } from '@/components/common';
import { SearchableSelect } from '@/components/searchable-select';
import { useWs } from '@/components/app-shell';
import { useHrMutations } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { errorMessage, fmtMoney, fullName, monthLabel } from '@/lib/hr';

type LoanLine = NonNullable<NonNullable<HourRow['payBreakdown']>['loanDetails']>[number];

function monthlyInstallment(principal: number, months: number) {
  return Math.round((principal / months + Number.EPSILON) * 100) / 100;
}

function LoanDialog({ open, onOpenChange, loan, month, employees, currency }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  loan: EmployeeLoan | null;
  month: string;
  employees: Employee[];
  currency: string;
}) {
  const { saveRecord } = useHrMutations();
  const { toast } = useToast();
  const [employeeId, setEmployeeId] = useState('');
  const [principal, setPrincipal] = useState('');
  const [startMonth, setStartMonth] = useState(month);
  const [months, setMonths] = useState('1');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setEmployeeId(loan?.employeeId ?? employees.find(employee => employee.status === 'active')?.id ?? '');
    setPrincipal(loan ? String(loan.principal) : '');
    setStartMonth(loan?.startMonth ?? month);
    setMonths(loan ? String(loan.months) : '1');
    setNote(loan?.note ?? '');
    setError('');
  }, [open, loan, month, employees]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const amount = Number(principal);
    const duration = Number(months);
    if (!employeeId || !Number.isFinite(amount) || amount <= 0 ||
      !Number.isInteger(duration) || duration < 1 || duration > 120 ||
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(startMonth)) {
      setError('Izaberite zaposlenog i mesec i unesite ispravan iznos i broj meseci (1–120).');
      return;
    }
    const data: Record<string, unknown> = {
      employeeId, principal: amount, startMonth, months: duration, note: note.trim(),
    };
    if (loan) {
      data.id = loan.id;
      data.version = loan.version;
    }
    saveRecord.mutate({ kind: 'employeeLoans', data }, {
      onSuccess: () => {
        onOpenChange(false);
        toast({ title: loan ? 'Pozajmica je ažurirana' : 'Pozajmica je evidentirana' });
      },
      onError: e => setError(errorMessage(e)),
    });
  };

  const amount = Number(principal);
  const duration = Number(months);
  const installment = amount > 0 && duration > 0 ? monthlyInstallment(amount, duration) : 0;

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-md">
      <DialogHeader>
        <DialogTitle>{loan ? 'Izmena pozajmice' : 'Nova pozajmica zaposlenom'}</DialogTitle>
      </DialogHeader>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Zaposleni">
          <SearchableSelect
            value={employeeId}
            onValueChange={setEmployeeId}
            placeholder="Izaberite zaposlenog"
            searchPlaceholder="Pretraži ime ili nadimak…"
            options={employees.filter(employee => employee.status === 'active' || employee.id === loan?.employeeId).map(employee => ({
              value: employee.id,
              label: `${fullName(employee)}${employee.nickname ? ` · ${employee.nickname}` : ''}`,
              searchText: `${fullName(employee)} ${employee.nickname ?? ''}`,
            }))}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Iznos pozajmice (${currency})`}>
            <Input type="number" min="0.01" step="0.01" required value={principal}
              onChange={event => setPrincipal(event.target.value)} />
          </Field>
          <Field label="Broj meseci">
            <Input type="number" min="1" max="120" step="1" required value={months}
              onChange={event => setMonths(event.target.value)} />
          </Field>
        </div>
        <Field label="Prva rata od meseca">
          <Input type="month" required value={startMonth} onChange={event => setStartMonth(event.target.value)} />
        </Field>
        {installment > 0 && duration > 0 && <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs">
          Mesečna rata po planu: <b className="tnum">{fmtMoney(installment, currency)}</b>.
          Poslednja rata se prilagođava za razliku nastalu zaokruživanjem.
        </div>}
        <Field label="Napomena (opciono)">
          <Input maxLength={20000} value={note} onChange={event => setNote(event.target.value)}
            placeholder="Razlog ili dogovor o pozajmici" />
        </Field>
        <p className="rounded-md bg-blue-50 px-3 py-2 text-xs text-blue-950">
          Rata se automatski odbija od procenjene zarade u svakom izabranom mesecu. Preostali dug prikazuje se prema planu otplate.
        </p>
        {error && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button>
          <Button type="submit" disabled={saveRecord.isPending}>{saveRecord.isPending ? 'Čuvam…' : 'Sačuvaj pozajmicu'}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

export function LoanManager({ month, loans, employees, rows, currency }: {
  month: string;
  loans: EmployeeLoan[];
  employees: Employee[];
  rows: HourRow[];
  currency: string;
}) {
  const { deleteRecord } = useHrMutations();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<EmployeeLoan | null>(null);
  const details = useMemo(() => {
    const map = new Map<string, LoanLine>();
    for (const row of rows) {
      for (const line of row.payBreakdown?.loanDetails ?? []) map.set(line.loanId, line);
    }
    return map;
  }, [rows]);
  const employeeById = useMemo(() => new Map(employees.map(employee => [employee.id, employee])), [employees]);
  const sortedLoans = useMemo(() => [...loans].sort((a, b) =>
    b.startMonth.localeCompare(a.startMonth) || fullName(employeeById.get(a.employeeId)).localeCompare(fullName(employeeById.get(b.employeeId)), 'sr'),
  ), [loans, employeeById]);
  const hasActiveEmployees = employees.some(employee => employee.status === 'active');

  const openNew = () => {
    setEditing(null);
    setOpen(true);
  };

  return <>
    <Panel title={`Pozajmice zaposlenima · ${monthLabel(month)}`}
      actions={<Button size="sm" onClick={openNew} disabled={!hasActiveEmployees} data-testid="button-add-employee-loan">
        <Plus className="mr-1 h-3.5 w-3.5" />Nova pozajmica
      </Button>}>
      {sortedLoans.length === 0 ? <EmptyBlock title="Nema evidentiranih pozajmica"
        text="Unesite iznos, mesec početka i broj meseci; rata će se automatski prikazati u obračunu plata." /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-2 py-2 text-left">Zaposleni</th>
                <th className="px-2 py-2 text-right">Iznos</th>
                <th className="px-2 py-2 text-left">Početak</th>
                <th className="px-2 py-2 text-right">Plan</th>
                <th className="px-2 py-2 text-right">Rata ovog meseca (plan)</th>
                <th className="px-2 py-2 text-right">Preostalo po planu</th>
                <th className="px-2 py-2 text-left">Status / napomena</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {sortedLoans.map(loan => {
                const detail = details.get(loan.id);
                const row = rows.find(item => item.employeeId === loan.employeeId);
                const started = loan.startMonth <= month;
                const finished = started && (detail?.remainingBalance ?? loan.principal) <= 0;
                const overSalary = (row?.payBreakdown?.loanDeduction ?? 0) > (row?.estimatedPay ?? 0);
                const status = !started
                  ? `Počinje ${monthLabel(loan.startMonth)}`
                  : finished
                    ? 'Otplata po planu završena'
                    : detail?.scheduledInstallment
                      ? `Rata ${detail.installmentNumber}/${loan.months}`
                      : 'U toku';
                return <tr key={loan.id} data-testid={`row-employee-loan-${loan.id}`}>
                  <td className="px-2 py-2 font-medium">{fullName(employeeById.get(loan.employeeId))}</td>
                  <td className="px-2 py-2 text-right tnum">{fmtMoney(loan.principal, currency)}</td>
                  <td className="px-2 py-2">{monthLabel(loan.startMonth)}</td>
                  <td className="px-2 py-2 text-right tnum">{loan.months} mes.</td>
                  <td className="px-2 py-2 text-right tnum font-medium">{fmtMoney(detail?.scheduledInstallment ?? 0, currency)}</td>
                  <td className="px-2 py-2 text-right tnum">{fmtMoney(detail?.remainingBalance ?? loan.principal, currency)}</td>
                  <td className="px-2 py-2 text-xs">
                    <div>{status}</div>
                    {overSalary && <div className="text-amber-700">Rata je veća od procenjene zarade.</div>}
                    {loan.note && <div className="text-muted-foreground">{loan.note}</div>}
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex justify-end gap-1">
                      <Button size="icon" variant="ghost" className="h-7 w-7" title="Izmeni pozajmicu"
                        onClick={() => { setEditing(loan); setOpen(true); }} data-testid={`button-edit-employee-loan-${loan.id}`}>
                        <Pencil className="h-3 w-3" />
                      </Button>
                      <ConfirmButton title="Obrisati pozajmicu?"
                        description={`${fullName(employeeById.get(loan.employeeId))} · ${fmtMoney(loan.principal, currency)}. Živi obračuni će se ponovo izračunati; sačuvani obračuni ostaju nepromenjeni.`}
                        onConfirm={() => deleteRecord.mutate({ kind: 'employeeLoans', id: loan.id })}
                        trigger={confirm => <Button size="icon" variant="ghost" className="h-7 w-7 hover:text-destructive"
                          onClick={confirm} title="Obriši pozajmicu" data-testid={`button-delete-employee-loan-${loan.id}`}>
                          <Trash2 className="h-3 w-3" />
                        </Button>} />
                    </div>
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
    <LoanDialog open={open} onOpenChange={setOpen} loan={editing} month={month} employees={employees} currency={currency} />
  </>;
}
