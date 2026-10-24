---
name: HR privacy boundary
description: The restaurant HR app's employee, contract, salary, and document data are private.
---

All employee, contract, salary, salary-change history, saved payroll calculations, bank-account, home-address, Slava, and document data must remain behind authorized sign-in and role checks; no HR record or private file may be publicly reachable. Bank-account numbers, compensation history, home addresses, and Slava name/date are owner-only. Non-owner schedule views should show only a generic paid-absence label for a Slava day.

**Why:** The owner explicitly requested a private HR system with no public exposure of personal information; bank-account details are especially sensitive financial data, and home addresses and religious observance details are also highly sensitive.

**How to apply:** Keep authentication and role authorization on every HR API operation, omit bank-account numbers, compensation history/snapshots, home addresses, and Slava details from non-owner responses, preserve private fields during non-owner edits, and use private storage plus authenticated download routes for employee documents. Persist HR records encrypted and keep saved payroll runs as historical snapshots rather than recalculating them in place.
