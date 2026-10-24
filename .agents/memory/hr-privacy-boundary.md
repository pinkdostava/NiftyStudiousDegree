---
name: HR privacy boundary
description: The restaurant HR app's employee, contract, salary, and document data are private.
---

All employee, contract, salary, salary-change history, saved payroll calculations, bank-account, and document data must remain behind authorized sign-in and role checks; no HR record or private file may be publicly reachable. Bank-account numbers and compensation history are owner-only.

**Why:** The owner explicitly requested a private HR system with no public exposure of personal information; bank-account details are especially sensitive financial data.

**How to apply:** Keep authentication and role authorization on every HR API operation, omit bank-account numbers and compensation history/snapshots from non-owner responses, preserve private fields during non-owner edits, and use private storage plus authenticated download routes for employee documents. Persist HR records encrypted and keep saved payroll runs as historical snapshots rather than recalculating them in place.
