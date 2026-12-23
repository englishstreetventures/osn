---
"@cire/api": minor
"@cire/host": minor
"@tools/e2e": patch
---

Cire's starter checklist leads with the tasks a late couple may have missed.

When a wedding is close enough that the usual date of some starter tasks has passed, the dialog lists those tasks first, under "Check these first". None is ticked. One the couple ticks is added with no due date, so it never shows as overdue, and moving the wedding later or earlier never gives it one.

For API callers: `POST …/tasks/templates/:templateId` takes an optional `undated`, keys to add with no due date, beside `items`. A key in both is added once, with none. A body without it works as before.
