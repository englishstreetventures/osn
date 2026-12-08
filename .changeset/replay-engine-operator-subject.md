---
"@shared/db-utils": patch
---

The replay engine keeps one operator entry per record key, kind and subject within a call, so two entries of one record about different subjects both stay.
