---
name: Schedule hours rule
description: User-defined policy for how saved restaurant shifts feed hours and payroll estimates.
---

Every saved work shift counts as worked for calculations, regardless of whether its date is past or future. Use entered actual times when available; otherwise use planned times plus additional planned minutes minus any manual early-departure reduction. Actual times override both adjustments to avoid double counting. A manual reduction shortens the counted shift from its end and affects worked, night, overtime, taxi-eligibility, payroll, reports, and exports. Count the full span from start to end; breaks are not configured, displayed, or deducted anywhere in the application. Non-work shift types remain absence/off-day entries rather than worked hours.

**Why:** The owner explicitly wants the schedule to serve as the working record and calculation basis without requiring a separate actual-time entry for every shift, and asked for an explicit way to reduce a shift when someone leaves early. For manual scheduling requests, the owner wants the standard shift with the matching start time used, with any remaining time handled as extra work or a reduction. The owner also expressly removed break handling from the whole application.

**How to apply:** When the owner requests a work interval that differs from a standard shift, choose the configured shift whose start time matches the requested start, then represent the remaining time at the end as additional planned work or an early-departure reduction. Keep overtime, night-hour totals, workdays, payroll estimates, analytics, exports, and employee statements consistent with this rule. Store the manual early-departure reduction separately from additional planned time, and only apply it when actual start/end times are absent. Do not use the calendar date alone to decide whether a shift counts. Do not reintroduce break fields, defaults, deductions, or output columns.
