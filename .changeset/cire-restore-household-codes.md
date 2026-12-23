---
"@cire/api": patch
"@cire/db": patch
"@cire/host": patch
---

A household code an owner replaced stays replaced after a restore of the database. `families.code_changed_at` holds when a code was last replaced; a new code for one household, and a re-mint, each leave a record outside the database once written, or when the write failed. The replay after a restore gives a household whose restored code is older than its record a new code, shown as not yet sent, and moves the wedding to the re-mint's style. One profile can give households new codes 10 times a minute in each Worker instance. A sign-in, a "sent" mark, an "opened" mark and a new code each take effect only on the code they were made for, and the later of two re-mints decides every household's code and the wedding's style. Copying a household's message in the portal says so when that household has a new code, and shows the new one. Removes the unused script that re-minted legacy codes. The database refuses a code style or a household kind outside the values cire writes.
