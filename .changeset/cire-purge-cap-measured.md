---
"@cire/api": patch
---

The daily purge still hard-deletes at most 3 deleted weddings a run, now on a measured basis: one purge of the dev sample wedding (495 guests) writes 2,096 D1 rows, and D1 counts each purge's batch as one query, so 3 purges spend at most 7 of the daily cron's 50 queries on Workers Free. The comment on the hand-back call now says it makes at most `PURGE_HAND_BACKS` × `MAX_PURGES_PER_RUN` Stripe subrequests. No behaviour changes.
