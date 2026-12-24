---
"@cire/host": minor
"@cire/api": patch
"@tools/e2e": patch
---

The checklist sorts tasks by when they are due: overdue, the next 30 days, no date yet, then a closed line for each later month. A strip of names narrows it to one person's tasks, and two people of one name show their handles. On a wide screen the tasks per month up to the wedding stand beside the list, and a task's details open there. Ticking a task keeps the keyboard focus on it. Tasks no longer have drag handles, and `PATCH /tasks/reorder` is gone from cire-api.
