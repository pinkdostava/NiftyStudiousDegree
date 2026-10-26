type ShiftTime = {
  category?: string;
  start?: string;
  end?: string;
};

type PlannedTime = {
  plannedStart?: string | null;
  plannedEnd?: string | null;
  extraPlannedMinutes?: number | null;
  reducedWorkMinutes?: number | null;
};

function clockMinutes(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export function shiftDurationMinutes(start: string, end: string) {
  const startMinutes = clockMinutes(start);
  const endMinutes = clockMinutes(end);
  return endMinutes > startMinutes ? endMinutes - startMinutes : endMinutes + 1440 - startMinutes;
}

export function effectivePlannedEnd({ plannedStart, plannedEnd, extraPlannedMinutes = 0, reducedWorkMinutes = 0 }: PlannedTime) {
  if (!plannedStart || !plannedEnd) return plannedEnd ?? '';
  const effectiveSpan = shiftDurationMinutes(plannedStart, plannedEnd)
    + Number(extraPlannedMinutes ?? 0) - Number(reducedWorkMinutes ?? 0);
  if (effectiveSpan <= 0 || effectiveSpan > 1440) return plannedEnd;
  const end = (clockMinutes(plannedStart) + effectiveSpan) % 1440;
  return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
}

export function plannedShiftDeltaHours(entry: PlannedTime, shift: ShiftTime): number | null {
  if (shift.category !== 'work' || !shift.start || !shift.end) return null;
  const start = entry.plannedStart ?? shift.start;
  const end = entry.plannedEnd ?? shift.end;
  const plannedSpan = shiftDurationMinutes(start, end)
    + Number(entry.extraPlannedMinutes ?? 0) - Number(entry.reducedWorkMinutes ?? 0);
  const standardSpan = shiftDurationMinutes(shift.start, shift.end);
  return Math.round((plannedSpan - standardSpan) / 60 * 100) / 100;
}
