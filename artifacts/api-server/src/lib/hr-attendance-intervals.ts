import type { Data } from "./hr-store";

export type ActualPunchInterval = {
  startDate: string;
  start: string;
  endDate: string | null;
  end: string | null;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function nextCalendarDay(date: string) {
  return new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

function validDate(value: unknown): value is string {
  return typeof value === "string" && DATE_PATTERN.test(value) && Number.isFinite(Date.parse(`${value}T12:00:00Z`));
}

function validTime(value: unknown): value is string {
  return typeof value === "string" && TIME_PATTERN.test(value);
}

export function actualPunchIntervals(entry: Data): ActualPunchInterval[] {
  if (Array.isArray(entry.actualIntervals) && entry.actualIntervals.length) {
    const result: ActualPunchInterval[] = [];
    for (const raw of entry.actualIntervals) {
      if (!raw || typeof raw !== "object") continue;
      const startDate = validDate(raw.startDate) ? raw.startDate : validDate(entry.date) ? entry.date : null;
      if (!startDate || !validTime(raw.start)) continue;
      const end = validTime(raw.end) ? raw.end : null;
      const endDate = end
        ? validDate(raw.endDate)
          ? raw.endDate
          : raw.end <= raw.start ? nextCalendarDay(startDate) : startDate
        : null;
      result.push({ startDate, start: raw.start, endDate, end });
    }
    if (result.length) return result;
  }

  if (!validDate(entry.date) || !validTime(entry.actualStart)) return [];
  const end = validTime(entry.actualEnd) ? entry.actualEnd : null;
  const endDate = end
    ? validDate(entry.actualEndDate)
      ? entry.actualEndDate
      : end <= entry.actualStart ? nextCalendarDay(entry.date) : entry.date
    : null;
  return [{ startDate: entry.date, start: entry.actualStart, endDate, end }];
}

export function hasOpenPunch(entry: Data) {
  const intervals = actualPunchIntervals(entry);
  return intervals.length > 0 && (!intervals.at(-1)?.end || !intervals.at(-1)?.endDate);
}

export function intervalStamp(date: string, time: string) {
  return Date.parse(`${date}T${time}:00Z`) / 60_000;
}

export function appendPunchStart(entry: Data, date: string, time: string): ActualPunchInterval[] {
  const intervals = actualPunchIntervals(entry);
  if (intervals.length && hasOpenPunch(entry)) throw new Error("Već postoji otvoren dolazak.");
  const previous = intervals.at(-1);
  if (previous?.end && previous.endDate && intervalStamp(date, time) <= intervalStamp(previous.endDate, previous.end)) {
    throw new Error("Novi dolazak mora biti posle prethodnog odlaska.");
  }
  return [...intervals, { startDate: date, start: time, endDate: null, end: null }];
}

export function appendPunchEnd(entry: Data, date: string, time: string): ActualPunchInterval[] {
  const intervals = actualPunchIntervals(entry);
  const last = intervals.at(-1);
  if (!last || last.end || !last.startDate) throw new Error("Nema otvorenog dolaska.");
  const endStamp = intervalStamp(date, time);
  const startStamp = intervalStamp(last.startDate, last.start);
  if (!Number.isFinite(endStamp) || endStamp <= startStamp || endStamp - startStamp > 1440) {
    throw new Error("Odlazak mora biti posle dolaska, u rasponu od najviše 24 sata.");
  }
  return intervals.map((interval, index) => index === intervals.length - 1
    ? { ...interval, endDate: date, end: time }
    : interval);
}

export function closedPunchSpans(entry: Data): Array<[number, number]> {
  return actualPunchIntervals(entry).flatMap(interval => {
    if (!interval.end || !interval.endDate) return [];
    const start = intervalStamp(interval.startDate, interval.start);
    const end = intervalStamp(interval.endDate, interval.end);
    return Number.isFinite(start) && Number.isFinite(end) && end > start ? [[start, end] as [number, number]] : [];
  });
}

export function actualPunchSpans(entry: Data): Array<[number, number]> {
  return actualPunchIntervals(entry).flatMap(interval => {
    const start = intervalStamp(interval.startDate, interval.start);
    const end = interval.end && interval.endDate ? intervalStamp(interval.endDate, interval.end) : Infinity;
    return Number.isFinite(start) && end > start ? [[start, end] as [number, number]] : [];
  });
}

export function punchSummaryFields(intervals: ActualPunchInterval[]) {
  const first = intervals[0];
  const last = intervals.at(-1);
  return {
    actualStart: first?.start ?? null,
    actualEnd: last?.end ?? null,
    actualEndDate: last?.endDate ?? null,
    actualIntervals: intervals,
  };
}

export function mergePunchIntervals(existing: ActualPunchInterval[], added: ActualPunchInterval) {
  const next = [...existing, added].sort((a, b) =>
    intervalStamp(a.startDate, a.start) - intervalStamp(b.startDate, b.start));
  const spans = next.map(interval => [
    intervalStamp(interval.startDate, interval.start),
    interval.end && interval.endDate ? intervalStamp(interval.endDate, interval.end) : Infinity,
  ] as [number, number]);
  for (let i = 1; i < spans.length; i++) {
    if (spans[i - 1][1] > spans[i][0]) throw new Error("Vremena čekiranja se preklapaju.");
  }
  return next;
}
