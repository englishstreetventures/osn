---
"@cire/db": patch
"@cire/api": patch
---

Squash the cire D1 chain into a fresh baseline. The nine migrations after the November baseline move to `migrations-archive/long-lived/` under the same names and bytes, so dev and production take no extra write. `migrations/0001_initial.sql` now builds the whole schema in 182 schema writes, one per table, index and trigger. The cost line rises from 200 to 250 schema writes, 50 above the new baseline. A local database built from the old chain still migrates (`CHAIN_STARTS` gains `20261119132712_registry_retired_accounts.sql`). Three data-migration tests now replay the long-lived chain.
