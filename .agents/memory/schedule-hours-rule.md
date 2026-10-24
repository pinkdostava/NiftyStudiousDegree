---
name: Schedule hours rule
description: User-defined policy for how saved restaurant shifts feed hours and payroll estimates.
---

Every saved work shift counts as worked for calculations, regardless of whether its date is past or future. Use entered actual times when available; otherwise use planned times plus additional planned minutes, minus the break configured on the shift type. The daily schedule entry must not ask for separate planned or actual break minutes. Non-work shift types remain absence/off-day entries rather than worked hours.

**Why:** The owner explicitly wants the schedule to serve as the working record and calculation basis without requiring a separate actual-time entry for every shift, and does not want break fields in individual shift entry.

**How to apply:** Keep overtime, night-hour totals, workdays, payroll estimates, analytics, exports, and employee statements consistent with this rule. Do not use the calendar date alone to decide whether a shift counts. Keep standard break configuration at the shift-type level; do not add a per-entry break input.
