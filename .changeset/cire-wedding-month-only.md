---
"@cire/api": patch
"@cire/db": patch
"@cire/host": patch
---

Nothing changes on screen. Cire now sends and reads only your wedding's month,
and no longer passes an exact date beside it.

For developers: `@cire/db` stops declaring `weddings.wedding_date`; the column
and its triggers stay in the database.
