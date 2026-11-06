import { useState, type FormEvent } from 'react';
import { useClerk } from '@clerk/react';
import { useQueryClient } from '@tanstack/react-query';
import { usePunchKioskShift, usePunchKioskUnplannedAttendance, useVerifyKioskEmployee } from '@workspace/api-client-react';
import type { KioskEmployee, KioskShift, KioskVerifyResult } from '@workspace/api-client-react';
import { KeyRound, LogOut, ShieldCheck, Timer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { errorMessage, fmtDate } from '@/lib/hr';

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
  const punch = usePunchKioskShift();
  const unplannedPunch = usePunchKioskUnplannedAttendance();
  const [pin, setPin] = useState('');
  const [verified, setVerified] = useState<KioskVerifyResult | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const resetToPin = () => {
    setPin('');
    setVerified(null);
    setError('');
    setSuccess('');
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
  const exitKiosk = () => {
    queryClient.clear();
    setPin('');
    setVerified(null);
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
          </section>
        )}
        <p className="mt-4 text-center text-[11px] text-muted-foreground">Ako pogrešite ili zaboravite čekiranje, obratite se vlasniku ili menadžeru radi ispravke.</p>
      </div>
    </main>
  );
}
