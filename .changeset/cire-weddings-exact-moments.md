---
"@cire/api": patch
"@cire/db": patch
"@tools/oxlint-house": patch
---

Hold every wedding, host, household, guest, event and invite time as an exact moment (`Temporal.Instant`), and move the last `Date` calls in `cire/api` and `cire/db` to Temporal. What a row stores does not change.
