---
name: Google Sheets schedule boundary
description: The user's preference for using Google Sheets with the restaurant schedule.
---

Use the app's native schedule for ongoing edits. Do not enable persistent Google Sheets synchronization unless the user explicitly asks. When the user supplies a Sheet and asks to populate a month, treat it as a one-time read-only import, leave the source unchanged, and skip unknown employees and conflicting dates.

**Why:** The user asked to stop using a connected Sheet for ongoing scheduling, then later provided Sheets as sources for specific monthly imports.

**How to apply:** Interpret a newly shared Sheet as a one-time import only when the user asks to use its schedule; never create or update a sync configuration as part of that import.
