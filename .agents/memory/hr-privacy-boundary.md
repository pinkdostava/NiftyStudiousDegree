---
name: HR privacy boundary
description: The restaurant HR app's employee, contract, salary, and document data are private.
---

All employee, contract, salary, salary-change history, saved payroll calculations, bank-account, and document data must remain behind authorized sign-in and role checks; no HR record or private file may be publicly reachable. Bank-account numbers and compensation history are owner-only.

The in-app AI assistant may send the user's current prompt to OpenAI, but must not automatically send the employee roster, schedule database, payroll, bank accounts, contact details, internal notes, contracts, or documents. Do not persist assistant conversations, and never write an AI suggestion without the user's explicit confirmation.

**Why:** The owner explicitly requested a private HR system with no public exposure of personal information; bank-account details are especially sensitive financial data.

**Why:** The owner asked for an AI assistant in a private HR system. AI assistance should not broaden the existing access boundary or silently commit unverified changes.

**How to apply:** Keep authentication and role authorization on every HR API operation, omit bank-account numbers and compensation history/snapshots from non-owner responses, preserve private fields during non-owner edits, and use private storage plus authenticated download routes for employee documents. Send only the user's prompt and non-sensitive sector/shift configuration to the AI provider. Keep conversations ephemeral, validate proposed actions against current records, and require confirmation before writes. Persist HR records encrypted and keep saved payroll runs as historical snapshots rather than recalculating them in place.
