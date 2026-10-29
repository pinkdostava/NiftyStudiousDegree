import type { Data } from "./hr-store";

function normalize(value: unknown) {
  return String(value ?? "").trim().toLocaleLowerCase("sr-Latn")
    .replace(/[đ]/g, "dj")
    .normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ");
}

function clockMinutes(value: unknown): number | null {
  const match = String(value ?? "").match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function circularDistance(a: number, b: number) {
  const difference = Math.abs(a - b);
  return Math.min(difference, 1440 - difference);
}

function bestLabelMatch(candidates: Data[], label: string) {
  const normalizedLabel = normalize(label);
  return candidates.find(shift =>
    normalize(shift.name) && normalizedLabel.includes(normalize(shift.name)) ||
    String(shift.code ?? "").length > 1 && normalizedLabel.includes(normalize(shift.code)),
  );
}

/**
 * Select the exact saved shift when available; otherwise choose the shift
 * closest to the imported start/end while leaving the imported times intact.
 */
export function matchingShiftType(
  category: string,
  time: { start: string; end: string } | null | undefined,
  label: string,
  shiftTypes: Data[],
) {
  const candidates = shiftTypes.filter(shift => shift.category === category);
  if (category !== "work" || !time) return candidates[0];

  const exact = candidates.filter(shift => shift.start === time.start && shift.end === time.end);
  if (exact.length) return bestLabelMatch(exact, label) ?? exact[0];

  const importedStart = clockMinutes(time.start);
  const importedEnd = clockMinutes(time.end);
  if (importedStart === null || importedEnd === null) return candidates[0];

  const ranked = candidates.flatMap((shift, index) => {
    const start = clockMinutes(shift.start);
    const end = clockMinutes(shift.end);
    if (start === null || end === null) return [];
    return [{
      shift,
      index,
      distance: circularDistance(importedStart, start) + circularDistance(importedEnd, end),
    }];
  });
  if (!ranked.length) return candidates[0];

  const closestDistance = Math.min(...ranked.map(item => item.distance));
  const closest = ranked.filter(item => item.distance === closestDistance);
  const labelMatch = bestLabelMatch(closest.map(item => item.shift), label);
  return labelMatch ?? closest[0]?.shift ?? candidates[0];
}
