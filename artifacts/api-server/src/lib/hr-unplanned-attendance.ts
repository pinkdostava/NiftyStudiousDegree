import type { Data } from "./hr-store";
import { matchingShiftType } from "./hr-shift-matching";
import { hasOpenPunch, intervalStamp } from "./hr-attendance-intervals";

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function actualPunchDurationMinutes(
  startDate: unknown,
  actualStart: unknown,
  endDate: unknown,
  actualEnd: unknown,
) {
  if (typeof startDate !== "string" || !DATE_PATTERN.test(startDate) ||
      typeof endDate !== "string" || !DATE_PATTERN.test(endDate) ||
      typeof actualStart !== "string" || !TIME_PATTERN.test(actualStart) ||
      typeof actualEnd !== "string" || !TIME_PATTERN.test(actualEnd)) return null;

  const start = Date.parse(`${startDate}T${actualStart}:00Z`);
  const end = Date.parse(`${endDate}T${actualEnd}:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const duration = (end - start) / 60_000;
  return duration > 0 && duration <= 1440 && actualStart !== actualEnd ? duration : null;
}

function previousDay(date: string) {
  return new Date(Date.parse(`${date}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

function overnightEntry(entry: Data) {
  return Boolean(entry.plannedStart && entry.plannedEnd && entry.plannedEnd <= entry.plannedStart);
}

export function canPunchEntryToday(entry: Data, today: string, time: string) {
  if (entry.date === today) return true;
  if (entry.date !== previousDay(today) || !overnightEntry(entry) || !hasOpenPunch(entry)) return false;
  const plannedStart = intervalStamp(entry.date, entry.plannedStart);
  const now = intervalStamp(today, time);
  return now >= plannedStart && now - plannedStart <= 1440;
}

export function canAddAdditionalWorkEntry(dayEntries: Data[], all: Data[]) {
  return dayEntries.length > 0 && dayEntries.every(entry =>
    all.some(record => record.kind === "shiftTypes" && record.id === entry.shiftTypeId && record.category === "work"));
}

export function canStartUnplannedAttendance(employeeId: string, today: string, all: Data[], schedule: Data[], events: Data[]) {
  const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const isWorkEntry = (entry: Data) => all.some(record =>
    record.kind === "shiftTypes" && record.id === entry.shiftTypeId && record.category === "work");
  const shiftCategory = (entry: Data) =>
    all.find(record => record.kind === "shiftTypes" && record.id === entry.shiftTypeId)?.category;
  const hasScheduledWork = schedule.some(entry =>
    entry.employeeId === employeeId && entry.date === today && isWorkEntry(entry));
  const hasProtectedAbsence = schedule.some(entry =>
    entry.employeeId === employeeId && entry.date === today && shiftCategory(entry) !== "work" && shiftCategory(entry) !== "off");
  const hasOpenScheduledShift = schedule.some(entry =>
    entry.employeeId === employeeId && entry.date >= yesterday && entry.date <= today &&
    hasOpenPunch(entry) && isWorkEntry(entry));
  const hasPendingUnplanned = events.some(event =>
    event.employeeId === employeeId && !event.confirmedScheduleId &&
    !event.actualEnd);
  return !hasScheduledWork && !hasProtectedAbsence && !hasOpenScheduledShift && !hasPendingUnplanned;
}

export function suggestedShiftForPunch(actualStart: string, actualEnd: string, shiftTypes: Data[]) {
  return matchingShiftType("work", { start: actualStart, end: actualEnd }, "", shiftTypes);
}
