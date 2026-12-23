---
"@cire/api": patch
"@cire/db": patch
---

The seating, RSVP, guest question, task, budget and FAQ tables hold their times as `Temporal.Instant`, through the `instant` column. A stored time keeps its value, and so do the answers and exports made from it.

- A stored time that cannot be read counts as 1970, so one bad row leaves the rest of the budget and task exports whole.
- These columns take a `Temporal.Instant` or null, and throw for anything else.
