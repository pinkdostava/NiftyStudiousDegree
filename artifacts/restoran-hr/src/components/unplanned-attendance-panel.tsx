import { useState } from 'react';
import { ArrowRight, Clock3 } from 'lucide-react';
import { Link } from 'wouter';
import type { UnplannedAttendanceReview } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DateInput } from '@/components/ui/date-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Panel, LoadingBlock, ErrorBlock, ConfirmButton } from '@/components/common';
import { useWs } from '@/components/app-shell';
import { useHrMutations, useUnplannedAttendance } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { errorMessage, fmtDate, fullName } from '@/lib/hr';
import { orderShiftTypes } from '@/components/sector-schedule';

function nextDate(date: string) {
  return new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

function ReviewItem({ item }: { item: UnplannedAttendanceReview }) {
  const ws = useWs();
  const { confirmUnplannedAttendance } = useHrMutations();
  const { toast } = useToast();
  const [shiftTypeId, setShiftTypeId] = useState(item.suggestedShiftTypeId ?? '');
  const [departmentId, setDepartmentId] = useState(item.departmentId ?? '');
  const [endTime, setEndTime] = useState('');
  const [endDate, setEndDate] = useState(item.date);
  const workShifts = orderShiftTypes(ws.shiftTypes).filter(shift => shift.category === 'work');
  const selectedShiftTypeId = shiftTypeId || item.suggestedShiftTypeId || workShifts[0]?.id || '';
  const employee = ws.employees.find(person => person.id === item.employeeId);
  const selectedDepartmentId = departmentId || employee?.departmentId || ws.departments[0]?.id || '';
  const hasExistingOffDay = item.existingEntryCategory === 'off';
  const matchingExistingWork = item.existingEntryCategory === 'work' &&
    item.existingShiftTypeId === selectedShiftTypeId &&
    item.existingDepartmentId === selectedDepartmentId;
  const needsAdditionalConfirmation = item.canAddAdditionalWork && !matchingExistingWork;
  const scheduleConflict = Boolean(item.existingEntryCategory && !hasExistingOffDay && !matchingExistingWork && !needsAdditionalConfirmation);
  const canConfirm = Boolean(item.actualEnd || endTime) && Boolean(selectedShiftTypeId && selectedDepartmentId) &&
    !scheduleConflict && workShifts.length > 0 && ws.departments.length > 0;

  const confirm = (additionalShiftConfirmed = false) => {
    if (!canConfirm || needsAdditionalConfirmation && !additionalShiftConfirmed) return;
    confirmUnplannedAttendance.mutate({
      id: item.id,
      data: {
        shiftTypeId: selectedShiftTypeId,
        departmentId: selectedDepartmentId,
        ...(needsAdditionalConfirmation ? { confirmMultiAssignment: true } : {}),
        ...(!item.actualEnd ? { actualEnd: endTime, actualEndDate: endDate } : {}),
      },
    }, {
      onSuccess: () => toast({ title: 'Smena potvrđena', description: `${fullName(employee)} · ${fmtDate(item.date)}` }),
    });
  };

  return (
    <li className="space-y-3 px-4 py-4" data-testid={`unplanned-attendance-${item.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium">{item.employeeName}{item.nickname ? ` · ${item.nickname}` : ''}</div>
          <div className="mt-1 text-xs text-muted-foreground">
            {fmtDate(item.date)} · stvarno {item.actualStart}–{item.actualEnd ?? 'odlazak nije unet'}
            {item.actualEndDate && item.actualEndDate !== item.date ? ` (${fmtDate(item.actualEndDate)})` : ''}
          </div>
          {item.suggestedShiftName
            ? <div className="mt-1 text-xs text-primary">Predlog programa: {item.suggestedShiftName} · {item.suggestedShiftCode}</div>
            : <div className="mt-1 text-xs text-amber-700">Predlog smene biće dostupan nakon evidentiranja odlaska.</div>}
        </div>
        {hasExistingOffDay && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800">Potvrda menja slobodan dan</span>}
        {scheduleConflict && <span className="rounded-full bg-destructive/10 px-2.5 py-1 text-[11px] font-medium text-destructive">Prvo razrešite postojeći raspored</span>}
      </div>

      {needsAdditionalConfirmation && (
        <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-3 text-xs text-amber-950" data-testid={`confirm-additional-unplanned-${item.id}`}>
          <p>{item.employeeName || fullName(employee)} već ima radnu smenu tog dana. Ovaj interval će biti sačuvan kao dodatna smena, bez menjanja prethodnih čekiranja. Planirano i stvarno vreme ne smeju da se preklapaju.</p>
          {item.existingEntryCategory === 'work' && item.existingShiftTypeId && item.existingDepartmentId && (
            <div className="space-y-2">
              <p>Ako je ovo samo povratak posle izlaska sa posla, povežite ga sa prethodnom smenom umesto pravljenja nove.</p>
              <Button type="button" variant="outline" size="sm" className="h-auto whitespace-normal py-2"
                onClick={() => {
                  setShiftTypeId(item.existingShiftTypeId!);
                  setDepartmentId(item.existingDepartmentId!);
                  confirmUnplannedAttendance.reset();
                }}
                data-testid={`button-link-existing-unplanned-${item.id}`}>
                Poveži kao povratak u prethodnu smenu
              </Button>
            </div>
          )}
        </div>
      )}

      {!item.actualEnd && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs font-medium">Stvarni odlazak
            <Input className="mt-1 h-9" type="time" value={endTime}
              onChange={event => {
                const value = event.target.value;
                setEndTime(value);
                if (value) setEndDate(current => current === item.date && value <= item.actualStart ? nextDate(item.date) : current);
              }}
              data-testid={`input-unplanned-end-time-${item.id}`} />
          </label>
          <label className="text-xs font-medium">Datum odlaska
            <DateInput className="mt-1 h-9" value={endDate} min={item.date} max={nextDate(item.date)}
              onChange={setEndDate} data-testid={`input-unplanned-end-date-${item.id}`} />
          </label>
          <p className="text-[11px] text-muted-foreground sm:col-span-2">Za smenu preko ponoći izaberite naredni datum. Uneti odlazak biće sačuvan u istoriji čekiranja.</p>
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="text-xs font-medium">Potvrđena smena
          <Select value={selectedShiftTypeId} onValueChange={setShiftTypeId}>
            <SelectTrigger className="mt-1 h-9" data-testid={`select-unplanned-shift-${item.id}`}><SelectValue placeholder="Izaberite smenu" /></SelectTrigger>
            <SelectContent>{workShifts.map(shift => <SelectItem key={shift.id} value={shift.id}>{shift.name} · {shift.code} · {shift.start}–{shift.end}</SelectItem>)}</SelectContent>
          </Select>
        </label>
        <label className="text-xs font-medium">Sektor
          <Select value={selectedDepartmentId} onValueChange={setDepartmentId}>
            <SelectTrigger className="mt-1 h-9" data-testid={`select-unplanned-department-${item.id}`}><SelectValue placeholder="Izaberite sektor" /></SelectTrigger>
            <SelectContent>{ws.departments.map(department => <SelectItem key={department.id} value={department.id}>{department.name}</SelectItem>)}</SelectContent>
          </Select>
        </label>
        {needsAdditionalConfirmation ? (
          <ConfirmButton
            title="Sačuvati dodatnu smenu istog dana?"
            description={<>Čekiranje za {item.employeeName} dana {fmtDate(item.date)} biće upisano kao dodatna smena. Prethodna smena i sva ranija čekiranja ostaju neizmenjeni. Preklapanje vremena nije dozvoljeno.</>}
            confirmLabel="Da, sačuvaj dodatnu smenu"
            destructive={false}
            onConfirm={() => confirm(true)}
            trigger={open => (
              <Button className="min-h-9" onClick={open} disabled={!canConfirm || confirmUnplannedAttendance.isPending}
                data-testid={`button-confirm-unplanned-${item.id}`}>
                {confirmUnplannedAttendance.isPending ? 'Čuvanje…' : 'Potvrdi dodatnu smenu'}
              </Button>
            )}
          />
        ) : (
          <Button className="min-h-9" onClick={() => confirm()} disabled={!canConfirm || confirmUnplannedAttendance.isPending}
            data-testid={`button-confirm-unplanned-${item.id}`}>
            {confirmUnplannedAttendance.isPending ? 'Čuvanje…' : item.actualEnd ? 'Potvrdi smenu' : 'Unesi odlazak i potvrdi'}
          </Button>
        )}
      </div>

      {confirmUnplannedAttendance.isError && (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          data-testid={`error-confirm-unplanned-${item.id}`}>
          Smena nije sačuvana: {errorMessage(confirmUnplannedAttendance.error)}
        </p>
      )}
      {scheduleConflict && <p className="text-xs text-destructive">Raspored za ovaj datum sadrži {item.existingEntryLabel ?? 'postojeći unos'}. Čekiranje neće biti povezano dok vlasnik ne razreši taj unos.</p>}
      {hasExistingOffDay && <p className="text-xs text-muted-foreground">Potvrda će zameniti samo unos slobodnog dana. Stvarna vremena čekiranja ostaju neizmenjena.</p>}
      {matchingExistingWork && <p className="text-xs text-muted-foreground">Ovaj period će se dodati postojećoj smeni bez prepisivanja ranijih čekiranja.</p>}
      {!workShifts.length && <p className="text-xs text-destructive">Nema podešene radne smene. Dodajte smenu u Podešavanjima.</p>}
      {!ws.departments.length && <p className="text-xs text-destructive">Nema sektora za dodelu.</p>}
    </li>
  );
}

export function UnplannedAttendancePanel() {
  const attendance = useUnplannedAttendance(true);
  const items = attendance.data ?? [];

  return (
    <Panel
      title={<span className="inline-flex items-center gap-1.5"><Clock3 className="h-4 w-4 text-primary" />Čekiranja van rasporeda{items.length ? ` (${items.length})` : ''}</span>}
      actions={<Link href="/schedule" className="inline-flex items-center gap-1 text-xs text-primary">Raspored <ArrowRight className="h-3 w-3" /></Link>}
      bodyClass="p-0"
    >
      {attendance.isLoading ? <div className="p-4"><LoadingBlock rows={2} /></div>
        : attendance.isError ? <div className="p-4"><ErrorBlock error={attendance.error} onRetry={() => attendance.refetch()} /></div>
          : items.length ? <ul className="divide-y">{items.map(item => <ReviewItem key={item.id} item={item} />)}</ul>
            : <p className="px-4 py-3 text-xs text-muted-foreground">Nema čekiranja van rasporeda za potvrdu.</p>}
    </Panel>
  );
}
