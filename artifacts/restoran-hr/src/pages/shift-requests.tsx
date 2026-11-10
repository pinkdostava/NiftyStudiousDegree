import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Check, ClipboardList, Search } from 'lucide-react';
import { getGetShiftRequestsQueryKey, useGetShiftRequests, useReviewShiftRequest } from '@workspace/api-client-react';
import type { GetShiftRequestsParams, ShiftRequest } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, Panel } from '@/components/common';
import { useWs } from '@/components/app-shell';
import { errorMessage, fmtDate } from '@/lib/hr';

type StatusFilter = 'all' | 'new' | 'reviewed';

const requestTypeLabels = {
  shift: 'Željena smena',
  off_day: 'Slobodan dan',
  vacation: 'Godišnji odmor',
} as const;

function submittedAtLabel(value: string) {
  return new Intl.DateTimeFormat('sr-Latn-RS', {
    timeZone: 'Europe/Belgrade',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

function requestDateLabel(start: string, end: string | null) {
  return end && end !== start ? `${fmtDate(start)}–${fmtDate(end)}` : fmtDate(start);
}

function RequestItem({ request, onReview, busy }: {
  request: ShiftRequest;
  onReview: (request: ShiftRequest) => void;
  busy: boolean;
}) {
  const preference = request.requestType === 'shift'
    ? `${request.shiftCode ? `${request.shiftCode} · ` : ''}${request.shiftName ?? 'Smena'}`
    : requestTypeLabels[request.requestType];

  return (
    <article className="rounded-xl border bg-card p-4 shadow-sm transition-colors hover:border-primary/30" data-testid={`card-shift-request-${request.id}`}>
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary" data-testid={`status-shift-request-${request.id}`}>
              {request.status === 'new' ? 'Novo' : 'Pregledano'}
            </span>
            <span className="text-xs text-muted-foreground" data-testid={`text-shift-request-submitted-${request.id}`}>
              Poslato {submittedAtLabel(request.submittedAt)}
            </span>
          </div>
          <div className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_0.8fr_1fr]">
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Zaposleni</div>
              <div className="mt-0.5 truncate font-semibold" data-testid={`text-shift-request-employee-${request.id}`}>{request.employeeName}</div>
              {request.nickname && <div className="text-xs text-muted-foreground" data-testid={`text-shift-request-nickname-${request.id}`}>Nadimak: {request.nickname}</div>}
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Primarni sektor</div>
              <div className="mt-0.5 text-sm" data-testid={`text-shift-request-sector-${request.id}`}>{request.departmentName ?? 'Nije naveden'}</div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Datum želje</div>
              <div className="mt-0.5 font-medium tnum" data-testid={`text-shift-request-date-${request.id}`}>{requestDateLabel(request.date, request.endDate)}</div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Vrsta želje</div>
              <div className="mt-0.5 text-sm font-medium" data-testid={`text-shift-request-type-${request.id}`}>{preference}</div>
            </div>
          </div>
          {request.note && (
            <div className="mt-3 rounded-lg bg-muted/70 px-3 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Napomena</div>
              <p className="mt-1 whitespace-pre-wrap text-sm" data-testid={`text-shift-request-note-${request.id}`}>{request.note}</p>
            </div>
          )}
          {request.reviewedAt && (
            <div className="mt-2 text-xs text-muted-foreground" data-testid={`text-shift-request-reviewed-at-${request.id}`}>
              Pregledano {submittedAtLabel(request.reviewedAt)}
            </div>
          )}
        </div>
        {request.status === 'new' && (
          <Button variant="outline" className="min-h-10 w-full shrink-0 md:w-auto" onClick={() => onReview(request)} disabled={busy}
            data-testid={`button-review-shift-request-${request.id}`}>
            <Check className="mr-2 h-4 w-4" />{busy ? 'Čuvanje…' : 'Označi pregledano'}
          </Button>
        )}
      </div>
    </article>
  );
}

export default function ShiftRequestsPage() {
  const ws = useWs();
  const queryClient = useQueryClient();
  const [month, setMonth] = useState('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [reviewingId, setReviewingId] = useState('');
  const review = useReviewShiftRequest();
  const params: GetShiftRequestsParams = {
    ...(month !== 'all' ? { month } : {}),
    ...(status !== 'all' ? { status } : {}),
  };
  const query = useGetShiftRequests(params, {
    query: {
      queryKey: getGetShiftRequestsQueryKey(params),
      enabled: ws.role === 'owner',
      refetchOnWindowFocus: true,
      refetchInterval: 60_000,
    },
  });
  const rows = (query.data ?? []).filter(item => {
    const searchText = `${item.employeeName} ${item.nickname ?? ''} ${item.departmentName ?? ''}`.toLocaleLowerCase('sr-Latn');
    return searchText.includes(search.trim().toLocaleLowerCase('sr-Latn'));
  }).sort((a, b) => a.date.localeCompare(b.date) || b.submittedAt.localeCompare(a.submittedAt));

  const markReviewed = (item: ShiftRequest) => {
    setActionError('');
    setNotice('');
    setReviewingId(item.id);
    review.mutate({ id: item.id }, {
      onSuccess: () => {
        setNotice(`Želja zaposlenog ${item.employeeName} označena je kao pregledana.`);
        void queryClient.invalidateQueries({ queryKey: getGetShiftRequestsQueryKey() });
      },
      onError: error => setActionError(errorMessage(error)),
      onSettled: () => setReviewingId(''),
    });
  };

  if (ws.role !== 'owner') {
    return (
      <div>
        <PageHeader eyebrow="Raspored" title="Želje za smene" subtitle="Pregled preferencija zaposlenih." />
        <EmptyBlock title="Pristup je dostupan samo vlasniku" text="Samo vlasnik restorana može da pregleda i označi želje zaposlenih." icon={<ClipboardList className="h-5 w-5" />} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Planiranje"
        title="Želje za smene"
        subtitle="Pregled preferencija koje su zaposleni poslali putem tableta za čekiranje."
      />
      <div className="mb-4 flex items-start gap-3 rounded-xl border border-primary/20 bg-accent/60 px-4 py-3 text-sm text-accent-foreground" data-testid="text-shift-request-disclaimer">
        <CalendarDays className="mt-0.5 h-4 w-4 shrink-0" />
        <p><strong>Informativno:</strong> „Pregledano” potvrđuje samo da ste videli želju. To nije odobrenje i ne upisuje ništa u raspored.</p>
      </div>

      <Panel className="mb-4" bodyClass="p-3">
        <div className="grid gap-3 md:grid-cols-[minmax(220px,1fr)_180px_190px] md:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="shift-request-search">Pretraga zaposlenih</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input id="shift-request-search" value={search} onChange={event => setSearch(event.target.value)} className="pl-9"
                placeholder="Ime, nadimak ili sektor" data-testid="input-search-shift-requests" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="shift-request-month">Period</Label>
            <Input id="shift-request-month" type="month" value={month === 'all' ? '' : month}
              onChange={event => setMonth(event.target.value || 'all')} data-testid="input-month-shift-requests" />
            {month !== 'all' && <button type="button" onClick={() => setMonth('all')} className="text-xs font-medium text-primary underline-offset-4 hover:underline" data-testid="button-clear-shift-request-month">Prikaži sve mesece</button>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="shift-request-status">Status</Label>
            <Select value={status} onValueChange={value => setStatus(value as StatusFilter)}>
              <SelectTrigger id="shift-request-status" data-testid="select-shift-request-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Svi statusi</SelectItem>
                <SelectItem value="new">Novo</SelectItem>
                <SelectItem value="reviewed">Pregledano</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </Panel>

      {notice && <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status" data-testid="status-shift-request-action">{notice}</div>}
      {actionError && <div className="mb-4 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert" data-testid="error-shift-request-action">{actionError}</div>}

      {query.isError && !query.data ? (
        <ErrorBlock error={query.error} onRetry={() => query.refetch()} />
      ) : query.isLoading ? (
        <LoadingBlock rows={5} />
      ) : rows.length === 0 ? (
        <EmptyBlock
          title={search || month !== 'all' || status !== 'all' ? 'Nema želja za izabrane filtere' : 'Još nema želja za raspored'}
          text={search || month !== 'all' || status !== 'all' ? 'Pokušajte sa drugim periodom, statusom ili tekstom pretrage.' : 'Kada zaposleni pošalju želju sa tableta, ovde će se pojaviti za pregled.'}
          icon={<ClipboardList className="h-5 w-5" />}
        />
      ) : (
        <Panel title={`Primljene želje · ${rows.length}`} bodyClass="space-y-3 p-3 sm:p-4">
          {query.isFetching && <div className="text-xs text-muted-foreground" role="status" data-testid="status-refresh-shift-requests">Osvežavanje podataka…</div>}
          {rows.map(item => (
            <RequestItem key={item.id} request={item} onReview={markReviewed} busy={reviewingId === item.id} />
          ))}
        </Panel>
      )}
    </div>
  );
}
