---
name: HR privacy boundary
description: The restaurant HR app's employee, contract, salary, and document data are private.
---

All employee, contract, salary, salary-change history, saved payroll calculations, bank-account, home-address, Slava, sanitary-exam, and document data must remain behind authorized sign-in and role checks; no HR record or private file may be publicly reachable. Bank-account numbers, compensation history, home addresses, Slava name/date, contract duration, and sanitary-exam dates are owner-only. Non-owner schedule views should show only a generic paid-absence label for a Slava day.

The owner explicitly approved the owner-only AI assistant using relevant employee and HR records, including sensitive fields, when needed to answer a question. Do not send unrelated HR records, authentication credentials, API keys, or private file contents.

**Why:** The owner explicitly requested a private HR system with no public exposure of personal information; bank-account details are especially sensitive financial data, and home addresses, religious observance details, and health-related dates are also sensitive. The owner separately approved sending relevant sensitive records to the owner-only AI assistant.

**How to apply:** Keep authentication and role authorization on every HR API operation, omit bank-account numbers, compensation history/snapshots, home addresses, Slava details, contract durations, and sanitary-exam dates from non-owner responses, preserve private fields during non-owner edits, and use private storage plus authenticated download routes for employee documents. The AI path is owner-only and may send only question-relevant records under the owner's explicit approval; never send credentials or private file contents. Persist HR records encrypted and keep saved payroll runs as historical snapshots rather than recalculating them in place.
