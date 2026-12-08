---
"@osn/api": patch
---

App enrolments: two joins at once for one account and app open one row, not two, and a leave closes every open row of the account in that app. A leave while the account's deletion is pending stays in force after a cancel, and the leave counter counts the rows a leave closed.
