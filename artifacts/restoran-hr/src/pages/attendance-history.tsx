import { useEffect, useState } from 'react';
import { Clock3, Download, Printer, RotateCcw } from 'lucide-react';
import { getAttendanceHistory, type AttendanceHistoryItem, type Employee } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DateInput } from '@/components/ui/date-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useWs } from '@/components/app-shell';
import { EmptyBlock, ErrorBlock, Field, LoadingBlock, PageHeader, Panel } from '@/components/common';
import { SearchableSelect } from '@/components/searchable-select';
import { useAttendanceHistory } from '@/hooks/use-hr';
import { categoryLabel, errorMessage, fmtDate, fullName } from '@/lib/hr';

const PAGE_SIZE = 100;

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

const statusLabels: Record<AttendanceHistoryItem['status'], string> = {
  not_required: 'Nije potrebno čekiranje',
  not_checked_in: 'Bez čekiranja',
  open: 'Čeka odlazak',
  completed: 'Završeno',
  awaiting_confirmation: 'Čeka potvrdu vlasnika',
};

const statusStyles: Record<AttendanceHistoryItem['status'], string> = {
  not_required: 'bg-muted text-muted-foreground',
  not_checked_in: 'bg-muted text-muted-foreground',
  open: 'bg-amber-100 text-amber-800',
  completed: 'bg-emerald-100 text-emerald-800',
  awaiting_confirmation: 'bg-blue-100 text-blue-800',
};

const contractTypeLabels: Record<NonNullable<Employee['contractType']>, string> = {
  indefinite: 'Na neodređeno',
  fixed_term: 'Na određeno',
  temporary: 'Privremeni i povremeni poslovi',
  student: 'Studentska zadruga',
  other: 'Drugo',
};

function actualStarts(item: AttendanceHistoryItem) {
  return item.actualIntervals.map(period =>
    `${period.startDate !== item.date ? `${fmtDate(period.startDate)} ` : ''}${period.start}`,
  ).join(' · ');
}

function actualDepartures(item: AttendanceHistoryItem) {
  return item.actualIntervals.map(period => period.end
    ? `${period.endDate && period.endDate !== period.startDate ? `${fmtDate(period.endDate)} ` : ''}${period.end}`
    : 'Odlazak nije unet',
  ).join(' · ');
}

export default function AttendanceHistoryPage() {
  const ws = useWs();
  const [employeeId, setEmployeeId] = useState('all');
  const [departmentId, setDepartmentId] = useState('all');
  const [contractType, setContractType] = useState<NonNullable<Employee['contractType']> | 'all'>('all');
  const [fromDate, setFromDate] = useState(() => `${localToday().slice(0, 4)}-01-01`);
  const [toDate, setToDate] = useState(localToday);
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<AttendanceHistoryItem[]>([]);
  const [printRows, setPrintRows] = useState<AttendanceHistoryItem[]>([]);
  const [busy, setBusy] = useState<'csv' | 'print' | null>(null);
  const [actionError, setActionError] = useState('');
  const filters = {
    ...(employeeId !== 'all' ? { employeeId } : {}),
    ...(departmentId !== 'all' ? { departmentId } : {}),
    ...(contractType !== 'all' ? { contractType: contractType as NonNullable<Employee['contractType']> } : {}),
    ...(fromDate ? { fromDate } : {}),
    ...(toDate ? { toDate } : {}),
  };
  const query = useAttendanceHistory({
    ...filters,
    offset,
    limit: PAGE_SIZE,
  });

  useEffect(() => {
    if (!query.data) return;
    setRows(current => {
      if (offset === 0) return query.data.items;
      const merged = new Map(current.map(item => [item.id, item]));
      for (const item of query.data.items) merged.set(item.id, item);
      return [...merged.values()];
    });
  }, [query.data, offset]);

  const employeeOptions = [
    { value: 'all', label: `Svi zaposleni (${ws.employees.length})` },
    ...[...ws.employees]
      .sort((a, b) => fullName(a).localeCompare(fullName(b), 'sr-Latn'))
      .map(employee => ({
        value: employee.id,
        label: fullName(employee),
        searchText: `${fullName(employee)} ${employee.nickname ?? ''}`,
        description: employee.nickname ? `Nadimak: ${employee.nickname}` : undefined,
      })),
  ];

  const resetFilters = () => {
    setRows([]);
    setOffset(0);
    setEmployeeId('all');
    setDepartmentId('all');
    setContractType('all');
    setFromDate(`${localToday().slice(0, 4)}-01-01`);
    setToDate(localToday());
    setActionError('');
  };

  const loadMore = () => setOffset(current => current + PAGE_SIZE);

  const fetchAllRows = async () => {
    const all: AttendanceHistoryItem[] = [];
    let pageOffset = 0;
    let total = Number.POSITIVE_INFINITY;
    while (pageOffset < total) {
      const page = await getAttendanceHistory({ ...filters, offset: pageOffset, limit: 200 });
      all.push(...page.items);
      total = page.total;
      if (!page.items.length) break;
      pageOffset += page.items.length;
    }
    return all;
  };

  const exportCsv = async () => {
    setBusy('csv');
    setActionError('');
    try {
      const all = await fetchAllRows();
      const headers = ['Datum', 'Zaposleni', 'Nadimak', 'Vrsta ugovora', 'Sektor', 'Vrsta unosa', 'Smena / odsustvo', 'Plan', 'Dolazak', 'Odlazak', 'Stanje', 'Izvor'];
      const values = all.map(item => [
        fmtDate(item.date),
        item.employeeName,
        item.nickname ?? '',
        contractTypeLabels[item.contractType],
        item.departmentName ?? '',
        categoryLabel[item.shiftCategory],
        item.shiftName ?? (item.source === 'unplanned' ? 'Rad van rasporeda' : ''),
        item.shiftCategory === 'work' ? `${item.plannedStart ?? '—'}–${item.plannedEnd ?? '—'}` : '',
        actualStarts(item),
        actualDepartures(item),
        statusLabels[item.status],
        item.source === 'unplanned' ? 'Van rasporeda' : 'Po rasporedu',
      ]);
      const csvCell = (value: string) => {
        const safe = /^[\s]*[=+\-@]/.test(value) ? `'${value}` : value;
        return `"${safe.replace(/"/g, '""')}"`;
      };
      const content = '\uFEFF' + [headers, ...values].map(line => line.map(csvCell).join(';')).join('\r\n');
      const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
       link.download = `cekiranja-${fromDate || 'od-pocetka'}-${toDate || 'do-danas'}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const printAll = async () => {
    setBusy('print');
    setActionError('');
    try {
      const all = await fetchAllRows();
      setPrintRows(all);
      document.body.classList.add('print-attendance-history');
      window.addEventListener('afterprint', () => {
        document.body.classList.remove('print-attendance-history');
        setPrintRows([]);
      }, { once: true });
      window.setTimeout(() => window.print(), 120);
    } catch (error) {
      setActionError(errorMessage(error));
      document.body.classList.remove('print-attendance-history');
    } finally {
      setBusy(null);
    }
  };

  const filterSummary = [
    employeeId === 'all' ? 'Svi zaposleni' : employeeOptions.find(option => option.value === employeeId)?.label,
    departmentId === 'all' ? 'Svi sektori' : ws.departments.find(department => department.id === departmentId)?.name,
    contractType === 'all' ? 'Sve vrste ugovora' : contractTypeLabels[contractType],
    fromDate || toDate
      ? `${fromDate ? fmtDate(fromDate) : 'Od početka'} – ${toDate ? fmtDate(toDate) : 'do danas'}`
      : 'Ova godina do danas',
  ].filter(Boolean).join(' · ');

  return (
    <>
    <div className="attendance-history-screen">
      <PageHeader
        eyebrow="Evidencija rada"
        title="Čekiranja"
        subtitle="Pregled smena, slobodnih dana, odsustava i stvarnih čekiranja."
      />

      <Panel className="mb-4" bodyClass="p-3">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(210px,1.4fr)_minmax(150px,1fr)_minmax(165px,1fr)_minmax(145px,0.8fr)_minmax(145px,0.8fr)_auto] xl:items-end">
          <Field label="Zaposleni">
            <SearchableSelect
              value={employeeId}
              onValueChange={(value) => { setRows([]); setOffset(0); setEmployeeId(value); }}
              options={employeeOptions}
              placeholder="Svi zaposleni"
              searchPlaceholder="Pretraži ime ili nadimak…"
              testId="select-attendance-employee"
              inputTestId="input-search-attendance-employee"
            />
          </Field>
          <Field label="Sektor">
            <Select value={departmentId} onValueChange={(value) => { setRows([]); setOffset(0); setDepartmentId(value); }}>
              <SelectTrigger data-testid="select-attendance-department"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Svi sektori</SelectItem>
                {ws.departments.map(department => <SelectItem key={department.id} value={department.id}>{department.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Vrsta ugovora">
            <Select value={contractType} onValueChange={(value) => { setRows([]); setOffset(0); setContractType(value as NonNullable<Employee['contractType']> | 'all'); }}>
              <SelectTrigger data-testid="select-attendance-contract"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Sve vrste ugovora</SelectItem>
                {Object.entries(contractTypeLabels).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Od datuma">
            <DateInput
              value={fromDate}
              onChange={(value) => { setRows([]); setOffset(0); setFromDate(value); }}
              data-testid="input-attendance-from-date"
              max={toDate || undefined}
            />
          </Field>
          <Field label="Do datuma">
            <DateInput
              value={toDate}
              onChange={(value) => { setRows([]); setOffset(0); setToDate(value); }}
              data-testid="input-attendance-to-date"
              min={fromDate || undefined}
            />
          </Field>
          <Button variant="outline" onClick={resetFilters} className="w-full sm:w-auto" data-testid="button-reset-attendance-filters">
            <RotateCcw className="mr-1.5 h-4 w-4" />Poništi filtere
          </Button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={exportCsv} disabled={busy !== null} data-testid="button-export-attendance-csv">
            <Download className="mr-1.5 h-4 w-4" />{busy === 'csv' ? 'Priprema CSV-a…' : 'Izvezi CSV'}
          </Button>
          <Button variant="outline" onClick={printAll} disabled={busy !== null} data-testid="button-print-attendance">
            <Printer className="mr-1.5 h-4 w-4" />{busy === 'print' ? 'Priprema štampe…' : 'Štampaj'}
          </Button>
          {actionError && <span role="alert" className="text-xs text-destructive">{actionError}</span>}
        </div>
      </Panel>

      {query.isError && rows.length === 0 ? (
        <ErrorBlock error={query.error} onRetry={() => query.refetch()} />
      ) : query.isLoading && rows.length === 0 ? (
        <LoadingBlock rows={8} />
      ) : rows.length === 0 ? (
        <EmptyBlock
          icon={<Clock3 className="h-5 w-5" />}
          title="Nema evidencije za izabrane filtere"
          text="Izaberite zaposlenog, sektor, ugovor ili raspon datuma. Podrazumevano se prikazuje ova godina do danas."
        />
      ) : (
        <Panel title="Evidencija smena, odsustava i čekiranja" bodyClass="p-0">
          <div className="overflow-x-auto">
            <Table data-testid="table-attendance-history">
              <TableHeader>
                <TableRow>
                  <TableHead>Datum</TableHead>
                  <TableHead>Zaposleni</TableHead>
                  <TableHead>Ugovor</TableHead>
                  <TableHead>Sektor</TableHead>
                  <TableHead>Vrsta unosa</TableHead>
                  <TableHead>Smena / odsustvo</TableHead>
                  <TableHead>Dolazak</TableHead>
                  <TableHead>Odlazak</TableHead>
                  <TableHead>Stanje</TableHead>
                  <TableHead>Izvor</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((item) => (
                  <TableRow key={item.id} data-testid={`row-attendance-${item.id}`}>
                    <TableCell className="whitespace-nowrap tnum">{fmtDate(item.date)}</TableCell>
                    <TableCell className="min-w-40">
                      <div className="font-medium">{item.employeeName}</div>
                      {item.nickname && item.nickname !== item.employeeName && (
                        <div className="text-[11px] text-muted-foreground">Nadimak: {item.nickname}</div>
                      )}
                    </TableCell>
                    <TableCell className="min-w-32">{contractTypeLabels[item.contractType]}</TableCell>
                    <TableCell className="min-w-28">{item.departmentName ?? '—'}</TableCell>
                    <TableCell className="min-w-28">{categoryLabel[item.shiftCategory]}</TableCell>
                    <TableCell className="min-w-40">
                      {item.shiftName ? (
                        <>
                          <div className="font-medium">{item.shiftCode ? `${item.shiftCode} · ` : ''}{item.shiftName}</div>
                          {item.shiftCategory === 'work' && <div className="text-[11px] text-muted-foreground tnum">{item.plannedStart ?? '—'}–{item.plannedEnd ?? '—'}</div>}
                        </>
                      ) : <span className="text-muted-foreground">Nije unapred planirana</span>}
                    </TableCell>
                    <TableCell className="min-w-28 tnum font-medium">
                      {item.actualIntervals.length
                        ? <div className="space-y-0.5">{item.actualIntervals.map((period, index) => (
                            <div key={`${period.startDate}-${period.start}-${index}`}>
                              {period.startDate !== item.date ? `${fmtDate(period.startDate)} ` : ''}{period.start}
                            </div>
                          ))}</div>
                        : '—'}
                    </TableCell>
                    <TableCell className="min-w-28 tnum font-medium">
                      {item.actualIntervals.length
                        ? <div className="space-y-0.5">{item.actualIntervals.map((period, index) => (
                            <div key={`${period.startDate}-${period.start}-${index}`}>
                              {period.end
                                ? <>{period.end}{period.endDate && period.endDate !== period.startDate && <span className="ml-1 text-[10px] text-muted-foreground">({fmtDate(period.endDate)})</span>}</>
                                : 'odlazak nije unet'}
                            </div>
                          ))}</div>
                        : '—'}
                    </TableCell>
                    <TableCell>
                      <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-1 text-[10px] font-medium ${statusStyles[item.status]}`}>
                        {statusLabels[item.status]}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {item.source === 'unplanned' ? 'Van rasporeda' : 'Po rasporedu'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex flex-col gap-2 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground tnum">
              Prikazano {rows.length} od {query.data?.total ?? rows.length} unosa
            </p>
            {query.isError && <div className="text-xs text-destructive">Nije uspelo učitavanje sledeće stranice.</div>}
            {query.data && rows.length < query.data.total && (
              <Button variant="outline" size="sm" onClick={loadMore} disabled={query.isFetching} data-testid="button-load-more-attendance">
                {query.isFetching ? 'Učitavanje…' : 'Učitaj još'}
              </Button>
            )}
          </div>
        </Panel>
      )}
    </div>
    <section className="print-only attendance-history-print" aria-hidden="true">
      <h1>Čekiranja — smene, slobodni dani i odsustva</h1>
      <p>{filterSummary} · {printRows.length} unosa · štampano {new Intl.DateTimeFormat('sr-Latn-RS', { dateStyle: 'long' }).format(new Date())}</p>
      <table>
        <thead><tr>
          <th>Datum</th><th>Zaposleni</th><th>Ugovor</th><th>Sektor</th><th>Vrsta unosa</th><th>Smena / odsustvo</th>
          <th>Dolazak</th><th>Odlazak</th><th>Stanje</th><th>Izvor</th>
        </tr></thead>
        <tbody>{printRows.map(item => (
          <tr key={item.id}>
            <td>{fmtDate(item.date)}</td>
            <td>{item.employeeName}{item.nickname && item.nickname !== item.employeeName ? ` · ${item.nickname}` : ''}</td>
            <td>{contractTypeLabels[item.contractType]}</td>
            <td>{item.departmentName ?? '—'}</td>
            <td>{categoryLabel[item.shiftCategory]}</td>
            <td>{item.shiftName ?? (item.source === 'unplanned' ? 'Rad van rasporeda' : '—')}{item.shiftCategory === 'work' && item.plannedStart ? ` · ${item.plannedStart}–${item.plannedEnd ?? '—'}` : ''}</td>
            <td>{actualStarts(item) || '—'}</td>
            <td>{actualDepartures(item) || '—'}</td>
            <td>{statusLabels[item.status]}</td>
            <td>{item.source === 'unplanned' ? 'Van rasporeda' : 'Po rasporedu'}</td>
          </tr>
        ))}</tbody>
      </table>
    </section>
    </>
  );
}
