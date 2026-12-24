---
"@cire/api": patch
"@tools/e2e": patch
---

A starter task no longer gets a due date that has already passed when the couple choose their wedding month, add a first event or move the wedding. It is left with no date, and gets one if the wedding later moves far enough away. A task that was already overdue keeps its date until the wedding moves.
