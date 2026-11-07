import assert from "node:assert/strict";
import test from "node:test";
import { actualPunchDurationMinutes, canAddAdditionalWorkEntry, canPunchEntryToday, canStartUnplannedAttendance, suggestedShiftForPunch } from "../src/lib/hr-unplanned-attendance";
import type { Data } from "../src/lib/hr-store";

const shifts: Data[] = [
  { id: "evening", kind: "shiftTypes", category: "work", name: "Druga smena", code: "2", start: "16:30", end: "01:00" },
  { id: "late", kind: "shiftTypes", category: "work", name: "Treća smena", code: "3", start: "18:30", end: "03:00" },
];

test("suggests the nearest saved shift while retaining the real punched interval", () => {
  const actualStart = "18:25";
  const actualEnd = "03:22";
  const suggestion = suggestedShiftForPunch(actualStart, actualEnd, shifts);

  assert.equal(suggestion?.id, "late");
  assert.equal(actualStart, "18:25");
  assert.equal(actualEnd, "03:22");
});

test("validates same-day and overnight punch duration using both calendar dates", () => {
  assert.equal(actualPunchDurationMinutes("2026-11-03", "08:00", "2026-11-03", "16:30"), 510);
  assert.equal(actualPunchDurationMinutes("2026-11-03", "18:25", "2026-11-04", "03:22"), 537);
  assert.equal(actualPunchDurationMinutes("2026-11-03", "18:25", "2026-11-03", "03:22"), null);
  assert.equal(actualPunchDurationMinutes("2026-11-03", "08:00", "2026-11-05", "08:01"), null);
});

test("a completed overnight shift cannot be selected again on its end date", () => {
  const completed: Data = {
    id: "overnight-yesterday",
    employeeId: "e1",
    date: "2026-11-03",
    plannedStart: "18:30",
    plannedEnd: "03:00",
    actualIntervals: [{
      startDate: "2026-11-03",
      start: "18:30",
      endDate: "2026-11-04",
      end: "03:00",
    }],
  };
  const stillOpen: Data = {
    ...completed,
    actualIntervals: [{
      startDate: "2026-11-03",
      start: "18:30",
      endDate: null,
      end: null,
    }],
  };
  const nextShift: Data = {
    id: "overnight-today",
    employeeId: "e1",
    date: "2026-11-04",
    plannedStart: "18:30",
    plannedEnd: "03:00",
  };

  assert.equal(canPunchEntryToday(completed, "2026-11-04", "18:30"), false);
  assert.equal(canPunchEntryToday(stillOpen, "2026-11-04", "02:00"), true);
  assert.equal(canPunchEntryToday(nextShift, "2026-11-04", "18:30"), true);
});

test("allows an off-day punch but not a scheduled or already-open shift", () => {
  const offShift: Data = { id: "off", kind: "shiftTypes", category: "off", name: "Slobodan dan" };
  const offEntry: Data = { id: "off-entry", employeeId: "e1", date: "2026-11-03", shiftTypeId: "off" };
  assert.equal(canStartUnplannedAttendance("e1", "2026-11-03", [...shifts, offShift], [offEntry], []), true);

  const workEntry: Data = { id: "work-entry", employeeId: "e1", date: "2026-11-03", shiftTypeId: "late" };
  assert.equal(canStartUnplannedAttendance("e1", "2026-11-03", shifts, [workEntry], []), false);
  const sickShift: Data = { id: "sick", kind: "shiftTypes", category: "sick", name: "Bolovanje" };
  const sickEntry: Data = { id: "sick-entry", employeeId: "e1", date: "2026-11-03", shiftTypeId: "sick" };
  assert.equal(canStartUnplannedAttendance("e1", "2026-11-03", [...shifts, sickShift], [sickEntry], []), false);
  assert.equal(canStartUnplannedAttendance("e1", "2026-11-03", shifts, [], [
    { id: "open", employeeId: "e1", date: "2026-11-03", actualStart: "18:25", actualEnd: null },
  ]), false);
});

test("allows a second unscheduled interval while an earlier completed interval awaits approval", () => {
  const completedPending = [{
    id: "first", employeeId: "e1", date: "2026-11-03",
    actualStart: "08:00", actualEnd: "12:00", actualEndDate: "2026-11-03",
    confirmedScheduleId: null,
  }];
  assert.equal(canStartUnplannedAttendance("e1", "2026-11-03", shifts, [], completedPending), true);
  assert.equal(canStartUnplannedAttendance("e1", "2026-11-03", shifts, [], [
    ...completedPending,
    { id: "open", employeeId: "e1", date: "2026-11-03", actualStart: "13:00", actualEnd: null, confirmedScheduleId: null },
  ]), false);
});

test("permits an explicitly confirmed additional same-day shift only when existing entries are all work", () => {
  const firstWork: Data = { id: "first-entry", employeeId: "e1", date: "2026-11-03", shiftTypeId: "evening" };
  const secondWork: Data = { id: "second-entry", employeeId: "e1", date: "2026-11-03", shiftTypeId: "late" };
  const offShift: Data = { id: "off", kind: "shiftTypes", category: "off", name: "Slobodan dan" };
  const offEntry: Data = { id: "off-entry", employeeId: "e1", date: "2026-11-03", shiftTypeId: "off" };

  assert.equal(canAddAdditionalWorkEntry([firstWork], shifts), true);
  assert.equal(canAddAdditionalWorkEntry([firstWork, secondWork], shifts), true);
  assert.equal(canAddAdditionalWorkEntry([offEntry], [...shifts, offShift]), false);
  assert.equal(canAddAdditionalWorkEntry([], shifts), false);
});
