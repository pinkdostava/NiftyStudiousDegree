---
name: HR privacy boundary
description: The restaurant HR app's employee, contract, salary, and document data are private.
---

All employee, contract, salary, salary-change history, saved payroll calculations, bank-account, home-address, Slava, sanitary-exam, and document data must remain behind authorized sign-in and role checks; no HR record or private file may be publicly reachable. Bank-account numbers, compensation history, home addresses, Slava name/date, contract duration, and sanitary-exam dates are owner-only. Non-owner schedule views should show only a generic paid-absence label for a Slava day.

The owner asked to remove the AI assistant from this application. Do not reintroduce AI access to HR data unless the owner asks for it again.

Workers use a shared attendance tablet with a dedicated kiosk-only account and individual PINs. Do not show an employee roster before PIN entry; identify the employee from a unique PIN and show their name only after verification. Kiosk access must expose only minimal attendance data, never the HR workspace or payroll data. Store PINs as salted hashes and never return them to the client.

**Why:** The owner explicitly requested a private HR system with no public exposure of personal information; bank-account details are especially sensitive financial data, and home addresses, religious observance details, and health-related dates are also sensitive. The owner asked to remove the AI assistant and chose a shared tablet with personal PINs, with names revealed only after PIN verification.

**How to apply:** Keep authentication and role authorization on every HR API operation, restrict kiosk accounts to PIN verification and attendance endpoints, enforce unique PINs, and never return a roster before authentication. Keep bank-account numbers, compensation history/snapshots, home addresses, Slava details, contract durations, and sanitary-exam dates out of non-owner responses; preserve private fields during non-owner edits; and use private storage plus authenticated download routes for employee documents. Do not add an AI assistant or send HR data to an AI provider unless the owner explicitly asks again. Persist HR records encrypted and keep saved payroll runs as historical snapshots rather than recalculating them in place.
