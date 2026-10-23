---
name: HR privacy boundary
description: The restaurant HR app's employee, contract, salary, and document data are private.
---

All employee, contract, salary, and document data must remain behind authorized sign-in and role checks; no HR record or private file may be publicly reachable.

**Why:** The owner explicitly requested a private HR system with no public exposure of personal information.

**How to apply:** Keep authentication and role authorization on every HR API operation, and use private storage plus authenticated download routes for employee documents.
