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

export function nightHoursInWindow(start: string, end: string, windowStart: string, windowEnd: string) {
  const span = shiftDurationMinutes(start, end);
  const nightStart = clockMinutes(windowStart);
  const nightEnd = clockMinutes(windowEnd);
  let count = 0;
  for (let minute = 0; minute < span; minute++) {
    const time = (clockMinutes(start) + minute) % 1440;
    const inWindow = nightStart < nightEnd
      ? time >= nightStart && time < nightEnd
      : time >= nightStart || time < nightEnd;
    if (inWindow) count++;
  }
  return Math.round(count / 60 * 100) / 100;
}
