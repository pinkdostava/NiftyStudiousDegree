---
name: Workflow port conflicts
description: Resolve API workflow startup failures caused by an already-running server on its configured port.
---

When the API workflow fails with `EADDRINUSE` but the configured port still answers requests, identify the listening process and confirm it belongs to this app before stopping it. Keep the configured artifact workflow and port; restart that workflow once the stale process has exited.

**Why:** A stale API node process remained bound to the app's port after a workflow restart, so a new server could not start even though the old one still answered HTTP requests.

**How to apply:** Check the workflow log, test the expected localhost port, and inspect the process command line. Stop only a confirmed old process for this app; do not invent a second workflow or change port settings to work around the collision.
