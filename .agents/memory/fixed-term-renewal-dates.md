---
name: Fixed-term contract renewal dates
description: How the HR app predicts upcoming fixed-term contract renewals.
---

For active employees on fixed-term contracts, predict the next renewal by repeating the configured contract duration from the hire date, assuming every earlier contract was renewed. If the contract changes, the owner enters the new contract's effective date as the renewal anchor; future cycles then run from that date. Keep the hire date unchanged.

**Why:** The owner wants upcoming renewals estimated without manually entering every prior renewal, while retaining a way to reset the cycle when an actual contract change happens.

**How to apply:** Use this cycle for dashboard renewal alerts and the employee profile's expected expiry. Keep the renewal anchor owner-only and preserve it during edits that do not include that field.
