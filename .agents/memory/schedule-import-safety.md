---
name: Schedule import safety
description: Owner-approved approach for importing schedules from files.
---

For schedule imports, match only existing employee profiles. Skip unknown names and employee/date groups with conflicting or ambiguous assignments instead of guessing. Preserve blank dates as unassigned, and check overnight intervals against the following day. Report skipped entries and reasons.

**Why:** the owner chose a safe import approach for a previous monthly schedule, and schedule entries feed hours and payroll calculations.

**How to apply:** compare the target month with saved records before importing, avoid overwriting existing cells, and add only clear entries. Keep simultaneous, cross-sector assignments only when their actual time intervals do not overlap.

For historical corrections, the owner may add past schedule entries before an employee's hire date without changing the employee profile. These entries count toward hours and payroll. Keep future entries before the hire date and all entries after the recorded departure date blocked.

**Why:** the owner needs to correct past schedules while preserving employment dates, and every saved shift affects calculations.

**How to apply:** enforce the exception in both the schedule form and API, only for owners and past dates; retain the departure-date check.
