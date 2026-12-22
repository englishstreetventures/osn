---
"@cire/api": patch
"@cire/db": patch
---

A household code an owner replaced stays replaced after a restore of the database. `families.code_changed_at` holds when a code was last replaced; a new code for one household, and a re-mint, each leave a record outside the database once written, or when the write failed. The replay after a restore gives a household whose restored code is older than its record a new code, shown as not yet sent, and moves the wedding to the re-mint's style. One person can give households new codes 10 times a minute. The unused script that re-minted legacy codes is gone.
