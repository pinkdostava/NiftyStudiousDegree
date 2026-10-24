---
name: Schedule hours rule
description: User-defined policy for how saved restaurant shifts feed hours and payroll estimates.
---

Every saved work shift counts as worked for calculations, regardless of whether its date is past or future. Use entered actual times when available; otherwise use planned times plus additional planned minutes. Count the full span from start to end; breaks are not configured, displayed, or deducted anywhere in the application. Non-work shift types remain absence/off-day entries rather than worked hours.

**Why:** The owner explicitly wants the schedule to serve as the working record and calculation basis without requiring a separate actual-time entry for every shift, and expressly removed break handling from the whole application.

**How to apply:** Keep overtime, night-hour totals, workdays, payroll estimates, analytics, exports, and employee statements consistent with this rule. Do not use the calendar date alone to decide whether a shift counts. Do not reintroduce break fields, defaults, deductions, or output columns.
