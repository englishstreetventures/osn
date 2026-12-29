---
"@cire/db": patch
"@cire/api": patch
---

Squash the cire D1 chain into a fresh baseline. The 18 migrations after the baseline of 2026-12-18 move to `migrations-archive/long-lived/` under the same names and bytes, so dev and production take no extra write. `migrations/0001_initial.sql` now builds the whole schema in 210 schema writes, one per table, index and trigger, against 245 before; the cost line stays at 250. A local database built from the old chain still migrates once it holds every moved file (`CHAIN_STARTS` gains `20261218011039_seating_floor.sql`). The tests that replay a moved migration now read the long-lived chain.
