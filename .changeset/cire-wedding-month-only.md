---
"@cire/api": patch
"@cire/db": patch
"@cire/host": patch
---

The wedding's month is the only form of its date. The settings route and the
starter preview answer no `weddingDate`, a `weddingDate` in a settings body is
ignored, and the portal neither sends nor reads it. `@cire/db` no longer
declares `weddings.wedding_date`; the column and its two triggers stay in the
database.
