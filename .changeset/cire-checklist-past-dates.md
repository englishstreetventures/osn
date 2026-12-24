---
"@cire/api": patch
"@cire/host": patch
"@tools/e2e": patch
---

A starter task no longer gets a due date that has already passed when the couple choose their wedding month, add a first event or move the wedding. It is left with no date, and gets one if the wedding later moves far enough away. A task that was already overdue keeps its date until the wedding moves. Adding tasks from the starter checklist first checks that the wedding has not moved since the dialog opened, and shows the new dates to check when it has. A task somebody else removed in the meantime is not added back, and the keyboard stays on Add throughout.
