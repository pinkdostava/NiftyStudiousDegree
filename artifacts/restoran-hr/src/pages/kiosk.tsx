import { useState, type FormEvent } from 'react';
import { useClerk } from '@clerk/react';
import { useQueryClient } from '@tanstack/react-query';
import { useCancelKioskShiftRequest, useCreateKioskShiftRequest, usePunchKioskShift, usePunchKioskUnplannedAttendance, useVerifyKioskEmployee } from '@workspace/api-client-react';
import type { KioskEmployee, KioskShift, KioskShiftRequest, KioskShiftRequestInputRequestType, KioskTeamWish, KioskVerifyResult } from '@workspace/api-client-react';
import { CalendarDays, KeyRound, LogOut, RefreshCw, ShieldCheck, Timer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { errorMessage, fmtDate } from '@/lib/hr';
import { ConfirmButton } from '@/components/common';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

function employeeLabel(employee: KioskEmployee) {
  return `${employee.firstName} ${employee.lastName}`;
}

function shiftDayLabel(date: string) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Belgrade', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  return date === today ? 'Danas' : `Prethodni dan · ${fmtDate(date)}`;
}

function belgradeDateValue(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Belgrade', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function endOfNextMonth() {
  const [year, month] = belgradeDateValue().split('-').map(Number);
  return new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
}

function requestDateLabel(start: string, end: string | null) {
  return end && end !== start ? `${fmtDate(start)}–${fmtDate(end)}` : fmtDate(start);
}

const requestTypeLabel: Record<KioskShiftRequestInputRequestType, string> = {
  shift: 'Želim da radim određenu smenu',
  off_day: 'Želim slobodan dan',
  vacation: 'Želim godišnji odmor',
};

function RequestCard({ request, onCancel, busy }: {
  request: KioskShiftRequest;
  onCancel: (request: KioskShiftRequest) => void;
  busy: boolean;
}) {
  const statusLabel = request.status === 'cancelled'
    ? 'Otkazano'
    : request.status === 'approved'
    ? 'Vlasnik je odobrio'
    : request.status === 'rejected'
      ? 'Vlasnik je odbio'
      : request.status === 'reviewed'
        ? 'Vlasnik je pregledao'
        : 'Čeka odluku vlasnika';
  const statusClass = request.status === 'cancelled'
    ? 'bg-slate-100 text-slate-700'
    : request.status === 'approved'
    ? 'bg-emerald-100 text-emerald-900'
    : request.status === 'rejected'
      ? 'bg-rose-100 text-rose-900'
      : request.status === 'reviewed'
        ? 'bg-primary/10 text-primary'
        : 'bg-amber-100 text-amber-900';
  return (
    <article className="rounded-xl border bg-background/70 p-3" data-testid={`card-kiosk-request-${request.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="font-semibold" data-testid={`text-kiosk-request-date-${request.id}`}>{requestDateLabel(request.date, request.endDate)}</div>
          <div className="mt-0.5 text-sm text-muted-foreground" data-testid={`text-kiosk-request-type-${request.id}`}>
            {request.requestType === 'shift' ? `${request.shiftCode ? `${request.shiftCode} · ` : ''}${request.shiftName ?? 'Izabrana smena'}` : requestTypeLabel[request.requestType]}
          </div>
        </div>
        <span data-testid={`status-kiosk-request-${request.id}`} className={`rounded-full px-2.5 py-1 text-xs font-medium ${statusClass}`}>
          {statusLabel}
        </span>
      </div>
      {request.note && <p className="mt-2 whitespace-pre-wrap text-sm text-foreground/80">{request.note}</p>}
      {request.scheduleApplied && <p className="mt-2 text-xs font-medium text-emerald-800">Odobrena želja je uneta u raspored.</p>}
      {request.status === 'cancelled' && request.cancellationOutcome && (
        <p className="mt-2 text-xs text-muted-foreground">
          {request.cancellationOutcome === 'removed' ? 'Povezani neodrađeni unos je uklonjen iz rasporeda.'
            : request.cancellationOutcome === 'preserved_started' ? 'Smena je ostala u rasporedu jer je čekiranje već započeto.'
              : request.cancellationOutcome === 'preserved_changed' ? 'Unos je ostao u rasporedu jer je ručno izmenjen.'
                : 'Nije bilo povezanog unosa u rasporedu.'}
        </p>
      )}
      {request.reviewNote && (
        <div className="mt-2 rounded-lg bg-muted/70 px-3 py-2" data-testid={`text-kiosk-request-review-note-${request.id}`}>
          <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Napomena vlasnika</div>
          <p className="mt-1 whitespace-pre-wrap text-sm">{request.reviewNote}</p>
        </div>
      )}
      {request.status !== 'cancelled' && (
        <div className="mt-3 border-t pt-3">
          <ConfirmButton
            title="Otkazati ovu želju?"
            description={request.status === 'approved'
              ? 'Želja će biti otkazana, a vlasnik obavešten. Povezani unos koji nije počeo niti je ručno menjan biće uklonjen iz rasporeda; započet ili izmenjen unos ostaje.'
              : 'Želja će biti otkazana i vlasnik će dobiti obaveštenje.'}
            confirmLabel={busy ? 'Otkazivanje…' : 'Otkazati želju'}
            destructive={false}
            onConfirm={() => onCancel(request)}
            trigger={open => <Button type="button" variant="outline" size="sm" disabled={busy} onClick={open}
              data-testid={`button-cancel-kiosk-request-${request.id}`}>{busy ? 'Otkazivanje…' : 'Otkaži želju'}</Button>}
          />
        </div>
      )}
    </article>
  );
}

function teamWishLabel(wish: KioskTeamWish) {
  if (wish.requestType === 'shift') {
    return `Smena: ${wish.shiftCode ? `${wish.shiftCode} · ` : ''}${wish.shiftName ?? 'željena smena'}`;
  }
  return wish.requestType === 'off_day' ? 'Slobodan dan' : 'Godišnji odmor';
}

function TeamWishList({ wishes, startDate, endDate }: {
  wishes: KioskTeamWish[];
  startDate: string;
  endDate: string;
}) {
  const matching = wishes.filter(wish =>
    wish.date <= endDate && (wish.endDate ?? wish.date) >= startDate);
  const periodLabel = startDate === endDate
    ? fmtDate(startDate)
    : `${fmtDate(startDate)}–${fmtDate(endDate)}`;

  return (
    <section className="rounded-xl border bg-slate-50/80 p-3 sm:col-span-2" aria-labelledby="kiosk-team-wishes-title" data-testid="section-kiosk-team-wishes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id="kiosk-team-wishes-title" className="text-sm font-semibold">Želje drugih zaposlenih · bez imena</h4>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${matching.length ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800'}`} data-testid="text-kiosk-team-wish-match-count">
          {matching.length ? `${matching.length} za izabrani period` : 'Nema želja za period'}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Pregled za {periodLabel}. Prikazuju se samo datumi i vrste želja, bez imena i napomena; ovo nije potvrđen raspored.
      </p>
      {wishes.length ? (
        <ul className="mt-3 max-h-56 space-y-1.5 overflow-y-auto overscroll-contain pr-1" aria-label="Anonimne želje zaposlenih" data-testid="list-kiosk-team-wishes">
          {wishes.map((wish, index) => {
            const overlaps = wish.date <= endDate && (wish.endDate ?? wish.date) >= startDate;
            return (
              <li key={`${wish.date}-${wish.endDate ?? ''}-${wish.requestType}-${wish.shiftCode ?? ''}-${index}`}
                className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm ${overlaps ? 'border-amber-200 bg-amber-50' : 'bg-white'}`}
                data-testid={`item-kiosk-team-wish-${index}`}>
                <span className="font-medium tnum">{requestDateLabel(wish.date, wish.endDate)}</span>
                <span className="text-muted-foreground">{teamWishLabel(wish)}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-3 rounded-lg border border-dashed bg-white px-3 py-4 text-center text-sm text-muted-foreground" data-testid="empty-kiosk-team-wishes">
          Još nema unetih želja drugih zaposlenih za tekući i naredni mesec.
        </p>
      )}
    </section>
  );
}

function ShiftCard({ shift, onPunch, busy }: {
  shift: KioskShift;
  onPunch: (shift: KioskShift, action: 'start' | 'end') => void;
  busy: boolean;
}) {
  const periods = shift.actualIntervals ?? [];
  return (
    <article className="rounded-xl border bg-card p-4 shadow-sm" data-testid={`kiosk-shift-${shift.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-primary">{shiftDayLabel(shift.date)}</div>
          <h3 className="mt-1 font-semibold">{shift.departmentName} · {shift.shiftName} ({shift.shiftCode})</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Planirano <span className="tnum font-medium text-foreground">{shift.plannedStart}–{shift.plannedEnd}</span>
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {periods.length
              ? <span className="tnum font-medium text-foreground">
                  Evidentirano {periods.length} {periods.length === 1 ? 'radni interval' : 'radna intervala'}: {periods.map(period =>
                    `${period.startDate !== shift.date ? `${fmtDate(period.startDate)} ` : ''}${period.start}–${period.end ?? 'odlazak nije unet'}${period.endDate && period.endDate !== period.startDate ? ` (${fmtDate(period.endDate)})` : ''}`
                  ).join(' · ')}
                </span>
              : <span>Stvarno <span className="tnum font-medium text-foreground">Dolazak nije unet</span></span>}
          </p>
        </div>
        {shift.canClockIn
          ? <Button className="min-h-11" onClick={() => onPunch(shift, 'start')} disabled={busy} data-testid={`button-kiosk-in-${shift.id}`}>
              {periods.length ? 'Čekiraj povratak' : 'Čekiraj dolazak'}
            </Button>
          : shift.canClockOut
            ? <Button className="min-h-11" onClick={() => onPunch(shift, 'end')} disabled={busy} data-testid={`button-kiosk-out-${shift.id}`}>Čekiraj odlazak</Button>
            : <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">Nema dostupne radnje</span>}
      </div>
    </article>
  );
}

export default function KioskPage() {
  const { signOut } = useClerk();
  const queryClient = useQueryClient();
  const verify = useVerifyKioskEmployee();
  const createRequest = useCreateKioskShiftRequest();
  const cancelRequest = useCancelKioskShiftRequest();
  const punch = usePunchKioskShift();
  const unplannedPunch = usePunchKioskUnplannedAttendance();
  const [pin, setPin] = useState('');
  const [verified, setVerified] = useState<KioskVerifyResult | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [requestDate, setRequestDate] = useState(() => belgradeDateValue());
  const [requestEndDate, setRequestEndDate] = useState(() => belgradeDateValue());
  const [requestType, setRequestType] = useState<KioskShiftRequestInputRequestType>('shift');
  const [requestShiftId, setRequestShiftId] = useState('');
  const [requestNote, setRequestNote] = useState('');

  const resetRequestDraft = () => {
    setRequestDate(belgradeDateValue());
    setRequestEndDate(belgradeDateValue());
    setRequestType('shift');
    setRequestShiftId('');
    setRequestNote('');
  };
  const resetToPin = () => {
    setPin('');
    setVerified(null);
    setError('');
    setSuccess('');
    resetRequestDraft();
  };
  const verifyEmployee = (event: FormEvent) => {
    event.preventDefault();
    if (pin.length !== 6) return;
    setError('');
    setSuccess('');
    verify.mutate({ data: { pin } }, {
      onSuccess: (result) => setVerified(result),
      onError: (reason) => {
        setPin('');
        setError(errorMessage(reason));
      },
    });
  };
  const recordPunch = (shift: KioskShift, action: 'start' | 'end') => {
    if (!verified || pin.length !== 6) return;
    setError('');
    punch.mutate({ data: { employeeId: verified.employee.id, pin, entryId: shift.id, action } }, {
      onSuccess: (result) => {
        setSuccess(`${employeeLabel(verified.employee)} · ${result.departmentName}: ${action === 'start' ? `dolazak ${result.actualStart}` : `odlazak ${result.actualEnd}`}.`);
        setPin('');
        setVerified(null);
      },
      onError: (reason) => setError(errorMessage(reason)),
    });
  };
  const recordUnplannedPunch = (action: 'start' | 'end') => {
    if (!verified || pin.length !== 6) return;
    setError('');
    unplannedPunch.mutate({ data: { employeeId: verified.employee.id, pin, action } }, {
      onSuccess: (result) => {
        setSuccess(`${employeeLabel(verified.employee)} · čekiranje van rasporeda: ${action === 'start' ? `dolazak ${result.actualStart}` : `odlazak ${result.actualEnd}`}.`);
        setPin('');
        setVerified(null);
      },
      onError: (reason) => setError(errorMessage(reason)),
    });
  };
  const refreshKioskData = () => {
    if (!verified || pin.length !== 6) return;
    setError('');
    verify.mutate({ data: { pin } }, {
      onSuccess: result => {
        setVerified(result);
        setSuccess('Vaše želje i odluke vlasnika su osvežene.');
      },
      onError: reason => setError(errorMessage(reason)),
    });
  };
  const submitRequest = (event: FormEvent) => {
    event.preventDefault();
    if (!verified || pin.length !== 6) return;
    setError('');
    setSuccess('');
    createRequest.mutate({
      data: {
        employeeId: verified.employee.id,
        pin,
        date: requestDate,
        endDate: requestType === 'vacation' ? requestEndDate : null,
        requestType,
        shiftTypeId: requestType === 'shift' ? requestShiftId : null,
        note: requestNote.trim(),
      },
    }, {
      onSuccess: (created) => {
        setVerified(current => current ? {
          ...current,
          shiftRequests: [...current.shiftRequests, created].sort((a, b) =>
            a.date.localeCompare(b.date) || b.submittedAt.localeCompare(a.submittedAt)),
        } : current);
        setRequestDate(belgradeDateValue());
        setRequestEndDate(belgradeDateValue());
        setRequestType('shift');
        setRequestShiftId('');
        setRequestNote('');
        setSuccess('Vaša želja je poslata vlasniku. Ovo je informativni zahtev i ne menja raspored.');
      },
      onError: (reason) => setError(errorMessage(reason)),
    });
  };
  const withdrawRequest = (request: KioskShiftRequest) => {
    if (!verified || pin.length !== 6) return;
    setError('');
    setSuccess('');
    cancelRequest.mutate({
      id: request.id,
      data: { employeeId: verified.employee.id, pin },
    }, {
      onSuccess: cancelled => {
        setVerified(current => current ? {
          ...current,
          shiftRequests: current.shiftRequests.map(item => item.id === cancelled.id ? cancelled : item),
        } : current);
        setSuccess(cancelled.ownerNotified
          ? 'Želja je otkazana, a vlasnik je obavešten emailom.'
          : 'Želja je otkazana, ali email nije poslat. Obavestite vlasnika direktno.');
      },
      onError: reason => setError(errorMessage(reason)),
    });
  };
  const exitKiosk = () => {
    queryClient.clear();
    setPin('');
    setVerified(null);
    resetRequestDraft();
    void signOut({ redirectUrl: `${basePath}/sign-in` });
  };

  return (
    <main className="min-h-[100dvh] bg-slate-50 px-4 py-6 sm:px-8 sm:py-10">
      <div className="mx-auto max-w-3xl">
        <header className="mb-6 flex items-center justify-between gap-3 rounded-2xl border bg-white p-4 shadow-sm sm:p-5">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><Timer className="h-5 w-5" /></div>
            <div>
              <h1 className="font-display text-xl font-semibold sm:text-2xl">Dolazak i odlazak</h1>
              <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5" />Pristup samo za čekiranje · PIN se ne prikazuje</p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={exitKiosk} data-testid="button-kiosk-sign-out"><LogOut className="mr-1.5 h-4 w-4" />Odjava</Button>
        </header>

        {success && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800" role="status">{success}</div>}
        {error && <div className="mb-4 rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">{error}</div>}

        {!verified ? (
          <section className="rounded-2xl border bg-white p-4 shadow-sm sm:p-6">
            <div className="mb-4">
              <h2 className="font-semibold">Unesite svoj PIN</h2>
              <p className="mt-1 text-sm text-muted-foreground">Vaše ime i smene prikazaće se nakon provere PIN-a.</p>
            </div>
            <form onSubmit={verifyEmployee} className="mx-auto max-w-sm space-y-3">
              <label className="block text-sm font-medium" htmlFor="kiosk-pin"><KeyRound className="mr-1.5 inline h-4 w-4 text-primary" />Lični šestocifreni PIN</label>
              <Input id="kiosk-pin" type="password" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6}
                value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
                className="h-14 text-center font-mono text-2xl tracking-[0.6em]" placeholder="••••••" data-testid="input-kiosk-pin" />
              <Button type="submit" className="min-h-12 w-full" disabled={pin.length !== 6 || verify.isPending} data-testid="button-kiosk-verify">
                {verify.isPending ? 'Provera…' : 'Prikaži moje smene'}
              </Button>
              <p className="text-center text-xs text-muted-foreground">Ako nemate PIN ili ne radi, obratite se vlasniku.</p>
            </form>
          </section>
        ) : (
          <section className="rounded-2xl border bg-white p-4 shadow-sm sm:p-6">
            <div className="mb-5 flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div className="relative grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-xl bg-primary/10 text-lg font-semibold text-primary sm:h-[72px] sm:w-[72px]" aria-label={`Fotografija zaposlenog ${employeeLabel(verified.employee)}`}>
                  <span aria-hidden="true">{verified.employee.firstName.slice(0, 1)}{verified.employee.lastName.slice(0, 1)}</span>
                  {verified.employee.profilePhotoUrl && <img
                    src={verified.employee.profilePhotoUrl}
                    alt={`Fotografija zaposlenog ${employeeLabel(verified.employee)}`}
                    className="absolute inset-0 h-full w-full object-cover"
                    data-testid="img-kiosk-employee-photo"
                    onError={(event) => { event.currentTarget.hidden = true; }}
                  />}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold uppercase tracking-wide text-primary">Prepoznat zaposleni</div>
                  <h2 className="mt-1 font-display text-xl font-semibold">{employeeLabel(verified.employee)}</h2>
                  <p className="text-sm text-muted-foreground">Nadimak: {verified.employee.nickname}</p>
                </div>
              </div>
              <Button variant="ghost" onClick={resetToPin} data-testid="button-kiosk-change-employee">Nije moje ime</Button>
            </div>
            {verified.unplannedPunch && (
              <article className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-4" data-testid="kiosk-unplanned-punch">
                <div className="font-semibold text-amber-950">Čekiranje van rasporeda · {fmtDate(verified.unplannedPunch.date)}</div>
                <p className="mt-1 text-sm text-amber-900">
                  Stvarno {verified.unplannedPunch.actualStart}
                  {verified.unplannedPunch.actualEnd ? `–${verified.unplannedPunch.actualEnd}` : ' · odlazak nije unet'}
                </p>
                {verified.unplannedPunch.status === 'awaiting_confirmation'
                  ? <p className="mt-2 text-sm text-amber-900">Vlasnik treba da potvrdi sektor i predloženu smenu.</p>
                  : verified.unplannedPunch.canClockOut
                    ? <Button className="mt-3 min-h-11" onClick={() => recordUnplannedPunch('end')} disabled={unplannedPunch.isPending} data-testid="button-kiosk-unplanned-out">
                        {unplannedPunch.isPending ? 'Čuvanje…' : 'Čekiraj odlazak'}
                      </Button>
                    : <p className="mt-2 text-sm text-amber-900">Ovo čekiranje je starije od jednog dana. Obratite se vlasniku.</p>}
              </article>
            )}
            {verified.shifts.length === 0 && verified.canClockUnscheduled && (
              <div className="rounded-xl border border-dashed px-4 py-7 text-center">
                <p className="text-sm text-muted-foreground">
                  Nemate planiranu smenu. Ako ste pozvani na posao, evidentirajte {verified.unplannedPunch ? 'povratak' : 'stvarni dolazak'}.
                </p>
                <Button className="mt-4 min-h-12" onClick={() => recordUnplannedPunch('start')} disabled={unplannedPunch.isPending} data-testid="button-kiosk-unplanned-in">
                  {unplannedPunch.isPending ? 'Čuvanje…' : verified.unplannedPunch ? 'Čekiraj povratak van rasporeda' : 'Čekiraj dolazak van rasporeda'}
                </Button>
              </div>
            )}
            {verified.shifts.length === 0 && !verified.unplannedPunch && !verified.canClockUnscheduled && (
              <div className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                Nema dostupne smene za čekiranje. Ako ste zaboravili odlazak, obratite se vlasniku.
              </div>
            )}
            {verified.shifts.length > 0 && (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">Izaberite odgovarajuću radnju. Stvarno vreme će biti sačuvano uz planirano.</p>
                {verified.shifts.map(shift => <ShiftCard key={shift.id} shift={shift} onPunch={recordPunch} busy={punch.isPending} />)}
                {punch.isPending && <p className="text-xs text-muted-foreground">Čuvanje stvarnog vremena…</p>}
              </div>
            )}
            <div className="mt-6 border-t pt-5">
              <div className="mb-4 flex items-start gap-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><CalendarDays className="h-5 w-5" /></div>
                <div>
                  <h3 className="font-display text-lg font-semibold">Želja za budući raspored</h3>
                  <p className="mt-1 text-sm text-muted-foreground" data-testid="text-kiosk-request-disclaimer">
                    Vlasnik pregleda želju. Kada je odobri, smena ili odsustvo se unosi u raspored; želju možete otkazati i vlasnik će biti obavešten.
                  </p>
                </div>
              </div>
              <form onSubmit={submitRequest} className="grid gap-3 sm:grid-cols-2" data-testid="form-kiosk-shift-request">
                <div className="space-y-1.5">
                  <Label htmlFor="kiosk-request-date">{requestType === 'vacation' ? 'Odmor od' : 'Datum želje'}</Label>
                  <Input id="kiosk-request-date" type="date" value={requestDate} min={belgradeDateValue()} max={endOfNextMonth()}
                    onChange={event => {
                      const nextDate = event.target.value;
                      setRequestDate(nextDate);
                      if (requestEndDate < nextDate) setRequestEndDate(nextDate);
                    }} required data-testid="input-kiosk-request-date" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="kiosk-request-type">Vrsta želje</Label>
                  <Select value={requestType} onValueChange={value => {
                    const nextType = value as KioskShiftRequestInputRequestType;
                    setRequestType(nextType);
                    if (nextType === 'vacation' && requestEndDate < requestDate) setRequestEndDate(requestDate);
                  }}>
                    <SelectTrigger id="kiosk-request-type" className="min-h-10" data-testid="select-kiosk-request-type"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="shift">Određena smena</SelectItem>
                      <SelectItem value="off_day">Slobodan dan</SelectItem>
                      <SelectItem value="vacation">Godišnji odmor</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <TeamWishList
                  wishes={verified.teamWishes}
                  startDate={requestDate}
                  endDate={requestType === 'vacation' ? requestEndDate : requestDate}
                />
                {requestType === 'shift' && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="kiosk-request-shift">Željena smena</Label>
                    <Select value={requestShiftId} onValueChange={setRequestShiftId}>
                      <SelectTrigger id="kiosk-request-shift" className="min-h-10" data-testid="select-kiosk-request-shift">
                        <SelectValue placeholder="Izaberite sačuvanu smenu" />
                      </SelectTrigger>
                      <SelectContent>
                        {verified.shiftOptions.map(option => (
                          <SelectItem key={option.id} value={option.id}>{option.code} · {option.name} · {option.start}–{option.end}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {requestType === 'vacation' && (
                  <div className="space-y-1.5">
                    <Label htmlFor="kiosk-request-end-date">Odmor do</Label>
                    <Input id="kiosk-request-end-date" type="date" value={requestEndDate} min={requestDate} max={endOfNextMonth()}
                      onChange={event => setRequestEndDate(event.target.value)} required data-testid="input-kiosk-request-end-date" />
                  </div>
                )}
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="kiosk-request-note">Napomena <span className="font-normal text-muted-foreground">(opciono)</span></Label>
                  <Input id="kiosk-request-note" value={requestNote} maxLength={500} onChange={event => setRequestNote(event.target.value)}
                    placeholder="Dodajte kontekst za vlasnika" data-testid="input-kiosk-request-note" />
                </div>
                <div className="sm:col-span-2">
                  <Button type="submit" className="min-h-11 w-full sm:w-auto" disabled={createRequest.isPending || !requestDate || (requestType === 'shift' && !requestShiftId)} data-testid="button-kiosk-submit-request">
                    {createRequest.isPending ? 'Slanje…' : 'Pošalji želju'}
                  </Button>
                </div>
              </form>
              <div className="mt-6">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold">Vaše prethodne želje</h4>
                  <Button type="button" size="sm" variant="outline" onClick={refreshKioskData} disabled={verify.isPending}
                    data-testid="button-refresh-kiosk-requests">
                    <RefreshCw className={`mr-2 h-3.5 w-3.5 ${verify.isPending ? 'animate-spin' : ''}`} />
                    {verify.isPending ? 'Osvežavanje…' : 'Osveži odluke'}
                  </Button>
                </div>
                {verified.shiftRequests.length ? (
                  <div className="space-y-2" data-testid="list-kiosk-requests">
                    {verified.shiftRequests.map(request => <RequestCard key={request.id} request={request}
                      onCancel={withdrawRequest} busy={cancelRequest.isPending} />)}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed px-4 py-5 text-center text-sm text-muted-foreground" data-testid="empty-kiosk-requests">Još niste poslali želju za raspored.</div>
                )}
              </div>
            </div>
          </section>
        )}
        <p className="mt-4 text-center text-[11px] text-muted-foreground">Ako pogrešite ili zaboravite čekiranje, obratite se vlasniku ili menadžeru radi ispravke.</p>
      </div>
    </main>
  );
}
