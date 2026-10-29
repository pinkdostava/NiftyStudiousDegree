---
name: Schedule import safety
description: Owner-approved approach for importing schedules from files.
---

For schedule imports, match only existing employee profiles. Skip unknown names and employee/date groups with conflicting or ambiguous assignments instead of guessing. Preserve blank dates as unassigned, and check overnight intervals against the following day. Report skipped entries and reasons.

**Why:** the owner chose a safe import approach for a previous monthly schedule, and schedule entries feed hours and payroll calculations.

**How to apply:** compare the target month with saved records before importing, avoid overwriting existing cells, and add only clear entries. Keep simultaneous, cross-sector assignments only when their actual time intervals do not overlap.

When imported work times do not exactly match a saved shift, assign the nearest existing work shift by start and end times while preserving the exact imported interval on the schedule entry. Prefer exact matches first; use the sheet's shift label to break ties.

**Why:** the owner wants a recognizable saved shift code without changing the schedule's actual source times.

**How to apply:** compare the imported entry's own time (including a person-specific override) to saved shift start/end times; choose the closest candidate, but store the original start/end unchanged.

For schedules entered by the owner through Replit/chat commands, select an existing offered shift type that covers the requested interval; do not create a new shift type during schedule entry. Keep the requested work times on the schedule entry. For a 22:00–02:00 request, choose one of the existing third shifts that covers that period; if none fits, ask before proceeding.

**Why:** the owner wants command-based schedule entries to reuse the configured shifts rather than adding duplicate shift types.

**How to apply:** check the current shift list before entering a schedule command, choose the matching existing shift type, and preserve the time range the owner requested. Never add a shift type as a side effect of a schedule entry.

For historical corrections, the owner may add past schedule entries before an employee's hire date without changing the employee profile. These entries count toward hours and payroll. Keep future entries before the hire date and all entries after the recorded departure date blocked.

**Why:** the owner needs to correct past schedules while preserving employment dates, and every saved shift affects calculations.

**How to apply:** enforce the exception in both the schedule form and API, only for owners and past dates; retain the departure-date check.
