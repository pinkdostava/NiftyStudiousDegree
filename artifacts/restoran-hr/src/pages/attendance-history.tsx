import { useEffect, useState } from 'react';
import { Clock3, RotateCcw } from 'lucide-react';
import type { AttendanceHistoryItem } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DateInput } from '@/components/ui/date-input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useWs } from '@/components/app-shell';
import { EmptyBlock, ErrorBlock, Field, LoadingBlock, PageHeader, Panel } from '@/components/common';
import { SearchableSelect } from '@/components/searchable-select';
import { useAttendanceHistory } from '@/hooks/use-hr';
import { fmtDate, fullName } from '@/lib/hr';

const PAGE_SIZE = 100;

const statusLabels: Record<AttendanceHistoryItem['status'], string> = {
  not_checked_in: 'Bez čekiranja',
  open: 'Čeka odlazak',
  completed: 'Završeno',
  awaiting_confirmation: 'Čeka potvrdu vlasnika',
};

const statusStyles: Record<AttendanceHistoryItem['status'], string> = {
  not_checked_in: 'bg-muted text-muted-foreground',
  open: 'bg-amber-100 text-amber-800',
  completed: 'bg-emerald-100 text-emerald-800',
  awaiting_confirmation: 'bg-blue-100 text-blue-800',
};

export default function AttendanceHistoryPage() {
  const ws = useWs();
  const [employeeId, setEmployeeId] = useState('all');
  const [date, setDate] = useState('');
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<AttendanceHistoryItem[]>([]);
  const query = useAttendanceHistory({
    ...(employeeId !== 'all' ? { employeeId } : {}),
    ...(date ? { date } : {}),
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
    setDate('');
  };

  const loadMore = () => setOffset(current => current + PAGE_SIZE);

  return (
    <div>
      <PageHeader
        eyebrow="Evidencija rada"
        title="Čekiranja"
        subtitle="Pregled planiranih smena i stvarnih dolazaka i odlazaka za sve zaposlene."
      />

      <Panel className="mb-4" bodyClass="p-3">
        <div className="grid gap-3 sm:grid-cols-[minmax(220px,1fr)_minmax(180px,230px)_auto] sm:items-end">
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
          <Field label="Datum">
            <DateInput
              value={date}
              onChange={(value) => { setRows([]); setOffset(0); setDate(value); }}
              data-testid="input-attendance-date"
            />
          </Field>
          <Button variant="outline" onClick={resetFilters} className="w-full sm:w-auto" data-testid="button-reset-attendance-filters">
            <RotateCcw className="mr-1.5 h-4 w-4" />Poništi filtere
          </Button>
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
          text="Izaberite zaposlenog ili datum, ili poništite filtere da pregledate celu istoriju."
        />
      ) : (
        <Panel title="Evidencija dolazaka i odlazaka" bodyClass="p-0">
          <div className="overflow-x-auto">
            <Table data-testid="table-attendance-history">
              <TableHeader>
                <TableRow>
                  <TableHead>Datum</TableHead>
                  <TableHead>Zaposleni</TableHead>
                  <TableHead>Sektor</TableHead>
                  <TableHead>Smena / plan</TableHead>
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
                    <TableCell className="min-w-28">{item.departmentName ?? '—'}</TableCell>
                    <TableCell className="min-w-40">
                      {item.shiftName ? (
                        <>
                          <div className="font-medium">{item.shiftCode ? `${item.shiftCode} · ` : ''}{item.shiftName}</div>
                          <div className="text-[11px] text-muted-foreground tnum">{item.plannedStart ?? '—'}–{item.plannedEnd ?? '—'}</div>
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
  );
}
