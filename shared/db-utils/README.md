# @shared/db-utils

Database helpers every Drizzle-backed service shares, so the same query code
runs on bun:sqlite locally and on Cloudflare D1 when deployed. The full
picture is in `wiki/shared/database-environments.md`.

## Exports

From `@shared/db-utils`:

- `Db`: the Drizzle handle type, broadened over both drivers' result kinds,
  so every query is awaited.
- `createDrizzleClient(path)` / `makeDbLive(tag, path)`: a bun:sqlite handle
  and the layer that builds it, for dev servers and seeds. Foreign keys are on,
  and a write waits up to `LOCAL_SQLITE_BUSY_TIMEOUT_MS` (5 s) for another
  process's lock rather than failing with `database is locked`.
- `createD1Db(binding)` / `makeD1DbLive(tag, binding)`: the same over a D1
  binding, for Workers.
- `dbQuery`, `commitBatch`, `rowsChanged`, `driverErrorText`: where the two
  drivers disagree on results, batches, change counts and error text.
- `jsonEachIn`, `insertManyViaJsonEach`: bind a list as one JSON parameter,
  under D1's bound-parameter cap.
- The search helpers, re-exported.

Subpaths: `@shared/db-utils/search` (query normalisation, `LIKE` escaping,
handle prefix ranges), `@shared/db-utils/effect/d1` (a Drizzle Effect layer
over a D1 binding), `@shared/db-utils/deletion-records` (the records kept
outside the database: erasure requests and withdrawals, and cire's guest
unsubscribes, guest unlinks and stopped RSVP digests),
`@shared/db-utils/deletion-replay`
(reading those records back after a restore: the window of records, the
cursor that pages it, the operator lists and the stop the deletion sweeps wait
on) and `@shared/db-utils/replay-engine` (one replay call, run the same way
for every product, and the bounds each replay route checks before a call).

## Consumed by

`@osn/db`, `@pulse/db`, `@zap/db`, `@osn/api`, `@pulse/api`, `@zap/api`,
`@cire/api`, `@cire/host` and `@shared/billing`.
