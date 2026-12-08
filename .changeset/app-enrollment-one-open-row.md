---
"@osn/api": patch
"@osn/db": patch
---

App enrolments: an account holds at most one open row per app. A migration closes all but the earliest open row of each account and app, then makes `app_enrollments_active_idx` a partial unique index; two joins at once open one row, and a leave closes every open row of the account in that app. A leave while the account's deletion is pending stays in force after a cancel, and the leave counter counts the rows a leave closed.
