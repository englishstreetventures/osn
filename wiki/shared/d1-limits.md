---
title: D1 Limits
aliases:
  - D1 bound parameters
  - too many SQL variables
  - SQLITE_LIMIT_COMPOUND_SELECT
  - json_each
tags:
  - systems
  - infrastructure
  - database
status: current
related:
  - "[[platform-limits]]"
  - "[[schema-layers]]"
  - "[[backend-patterns]]"
  - "[[social-graph]]"
  - "[[d1-read-replication]]"
  - "[[house-lint-rules]]"
packages:
  - "@shared/db-utils"
  - "@osn/api"
  - "@pulse/api"
  - "@cire/api"
  - "@zap/api"
last-reviewed: 2026-12-30
---

# D1 Limits

**D1 is not SQLite, and the difference is where our bugs come from.** Nine
production defects were filed in one day because a limit was checked against
SQLite's ceiling instead of D1's. Every one of them passed the whole test suite,
because `bun:sqlite` — which every tier except the `d1-integration.test.ts`
files runs on — enforces none of these.

## The numbers that bite

| What | SQLite | **D1 / workerd** | Source |
|---|---|---|---|
| Bound parameters per query | 999 | **100** | [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) |
| Terms in a compound SELECT (`UNION`, `UNION ALL`) | 500 | **5** | workerd source, `sqlite3_limit(db, SQLITE_LIMIT_COMPOUND_SELECT, 5)` |
| Subrequests to CF services per invocation | — | 1,000 | [[free-tier-limits]] |
| Bytes in a `LIKE` or `GLOB` pattern | 50,000 | **50** | [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) |

**The compound-select limit is documented nowhere by Cloudflare.** It is
compiled into workerd — raised from 3 to 5 in a workerd PR, still 5 at HEAD,
asserted by workerd's own `sql-test.js`. Miniflare reproduces it exactly, so
`bun run test:d1` can see it and nothing else can.

**The pattern cap is on the pattern's value**, bound or inline, so a pattern
built from user input can pass every `bun:sqlite` test and fail on D1 with
`LIKE or GLOB pattern too complex`. Miniflare enforces it, so a D1-tier test
proves a fixed pattern fits: the cire retention sweep's date-first `GLOB` is 44
bytes, and its D1 test runs it.

*Measured 2026-11-17 — a scratch script against Miniflare 4.20260730.0's D1: a 50-byte `GLOB` pattern ran, a 52-byte one failed `D1_ERROR: LIKE or GLOB pattern too complex: SQLITE_ERROR`.*

## How the bind cap is reached, and why the second way is missed

Two shapes, and the second is the one that keeps getting overlooked:

- **A `SELECT` binding an id list** — `inArray(col, ids)` binds one parameter
  per element. Cliff around 100 items, or **50** when the same list is bound
  twice (once per branch of an `OR`, which is easy to do accidentally).
- **A multi-row `INSERT`** — `db.insert(t).values(rows)` binds one parameter
  **per column per row**, so it breaks an order of magnitude sooner. A
  31-column table dies at **4 rows**. A 6-column one at 17.

An audit that greps only for `inArray` finds the first and misses the second.
That is exactly what happened: the two worst instances in `pulse/api` — every
recurring series failing at four occurrences, and a GDPR erasure that could
never complete for an account with more than a hundred hosted events — were
both multi-row inserts, and both were missed by an `inArray`-only sweep.

Also count the *whole* statement, not just the list. A literal in a `WHERE`, a
join predicate and a `.limit()` each cost one parameter. `zap/api`'s export cap
is set to exactly 100 ids and one of its two loaders binds **102**.

## The fix: `json_each`

`@shared/db-utils` provides `jsonEachIn` and `insertManyViaJsonEach`. Both bind
the whole array as **one** JSON parameter and unpack it inside SQLite:

```ts
inArray(events.id, jsonEachIn(ids))              // 2 params for 1,000 ids
db.run(insertManyViaJsonEach(events, rows))      // 1 param for 200 rows
```

`insertManyViaJsonEach` takes two options for an insert that depends on what is
stored: `where`, one condition the whole insert runs under, and
`onConflictDoNothing`, the columns of the unique index whose clashes it skips.
`rowsChanged` on the result says how many rows it wrote. A condition binds its
own parameters beside the one for the rows.

On `bun:sqlite`, `db.run(...)` runs when it is called, not when it is awaited,
so a list of statements handed to `commitBatch` must not hold one there.

SQLite flattens `col IN (SELECT value FROM json_each(?))` into a
`LIST SUBQUERY` with a Bloom filter, so the outer query keeps its index seek —
verified with `EXPLAIN QUERY PLAN` at every converted site, against the same
statement with the list bound per element. It also beat chunked `.values()` by
7–29× at the two insert sites measured.

*Measured 2026-10-08 — each converted statement's plan read from the drizzle `logger` capture in the bind-count tests, on bun:sqlite, and on Miniflare for the `ORDER BY … LIMIT` shapes (the `@osn/api` export pages, the `@zap/api` export reads, the `@cire/api` vendor inbox): the same driving index in every one*

Two costs the plan does not show:

- **Rows read.** D1 counts every element `json_each` yields as a row read, so a
  list of n ids adds n rows read to the statement, and 2n where the plan also
  builds a Bloom filter from it. A users-by-id read of 50 ids goes from 100
  rows read to 150. Rows written do not change.
- **Statistics.** The plans above were compared with no `sqlite_stat1` table,
  which is D1's state while nothing runs `ANALYZE` or `PRAGMA optimize`. With
  statistics, SQLite costs `IN (SELECT …)` at a fixed 25 rows and a literal
  list at its real length, and the two forms can plan differently: `ANALYZE`
  turned the `@cire/api` vendor inbox's `json_each` form into a scan of
  `weddings` when a few listings held most enquiries. Before running either
  on a D1 database, re-check the `ORDER BY … LIMIT` statements, the inbox
  first.

*Measured 2026-10-09 — `meta.rows_read` and `EXPLAIN QUERY PLAN` on Miniflare D1 with synthetic data, before and after `ANALYZE`*

Three things it cannot carry, all of which **throw** rather than write wrong
data:

- rows whose key sets differ from the first row's — unlike `.values(rows)`,
  which applies each column's schema default per row;
- an integer outside ±2^53 — JSON numbers are IEEE-754 doubles, so
  `9007199254740993` reads back as `9007199254740992`;
- a blob column — its `Buffer` stringifies to an object `json_extract` cannot
  return to a BLOB.

`json_each` does **not** fit every shape. It cannot carry a per-group `LIMIT`,
because this SQLite build has no implicit `LATERAL` — the organisation
co-member fan-out in `osn/api` needed chunked `UNION ALL` batches instead. And
a correlated `EXISTS` is not an equivalent substitute: on `osn/api` it turned an
index seek into `SCAN c` and read twice the rows for an identical result.

## Rules

1. **A limit justified in a comment must name the engine and say where it was
   measured.** `closeFriends.ts` carried "to stay within SQLite's variable
   limit" — the wrong ceiling, written down as the reason, which is why the bug
   survived every reading of that file.
2. **Never bind per element.** A constant that happens to sit under the cap
   today is not a fix; it is the next bug. Lowering a cap to make a query legal
   usually swaps an error for silent truncation, which is worse.
   `house/no-unbounded-in-array` fails lint on an `inArray` or `notInArray`
   whose list the source does not fix; a list that a cap the code enforces
   holds under 100 carries a suppression naming that cap. See
   [[house-lint-rules]]. The multi-row `.values(rows)` shape waits on englishstreetventures/osn#1450.
3. **Verify on `bun run test:d1`.** No other tier enforces any of this. A
   regression test that seeds a realistic fixture is slow and imprecise —
   assert the emitted bound-parameter count with `.toSQL()` instead, with the
   expected figure **derived** from the column list rather than written by hand.
4. **`EXPLAIN QUERY PLAN` works on D1**, but the authorizer blocks some
   builtins: `SELECT sqlite_version()` throws `not authorized to use function`.

## Not a limit, but the same "D1 is not SQLite" trap

Every query also pays the round trip to the single primary in Oceania — 35.7 ms
measured from Sydney, more from anywhere else — which `bun:sqlite` likewise never
shows you. Cutting the count is one half; [[d1-read-replication]] is the other.

## Other ways D1 and `bun:sqlite` differ

None of these raises a limit error. Each passes the `bun:sqlite` tests and goes wrong on D1, or the other way round.

- **`batch()` is the only transaction.** D1 has no `BEGIN`/`COMMIT`. A batch commits or fails as one, holds at most 50 statements (`MAX_STATEMENTS_PER_BATCH`), and D1 rejects an empty one, so callers skip the empty case. A write set that grows with a list (a reorder of up to 500 ids, an import, a code re-mint) goes through `commitGroupedBatches`, or `commitGroupedBatchResults` where the caller needs each write's result (the re-mint), in `cire/api/src/db/index.ts`, which chunk it under 50 and keep each group that must commit together in one chunk. A group bigger than the cap becomes one oversized chunk that D1 rejects loudly; it is never split. D1 is not atomic across chunks, so each statement must be safe to land alone, or the flow must reconcile a partial write, as the import does through revert. On `bun:sqlite`, which has no batch, cire's helpers prepare a chunk's statements and then run them in order in one synchronous transaction, so there too a chunk lands whole or not at all; `commitBatch` in `@shared/db-utils`, which the other APIs use, runs them one after another with no transaction. Neither uses `Promise.all`, so a parent row is written before its child.
- **Read a changed-row count with `.returning()`.** `bun:sqlite` reports it on `.changes` and D1 under `meta.changes`. The tests run on `bun:sqlite`, so code that reads one shape passes every test and fails closed in production. A guarded write reads its rows back with `.returning().all()` and treats none as no match. Take a delete's count from `RETURNING` too, since change counts include cascaded rows.
- **D1's error text is not SQLite's.** Tell a unique conflict apart with `driverErrorText` ([[cire-development]]) or by a fresh read, never by SQLite's wording. A conflict a query can foresee goes in its `WHERE`: `dbQuery` turns a violation into a defect, a 500, which a Stripe webhook then retries for days.
- **`integer({ mode: "timestamp" })` holds epoch seconds, and so does the `instant` column in `cire/db` and `pulse/db`** ([[dates-and-times#The shared time column]]). A raw SQL write, or a raw `min`/`max` over such a column, must use seconds too; milliseconds date a row to the year 58000. The few columns that hold milliseconds say so in the schema.
- **D1's batch path keys a row by column name.** In a `UNION` read sent through `batch()`, give every `NULL` literal its own alias, or two result columns share a name and one is lost. Drizzle types the union from its first branch.
- **SQLite checks `NOT NULL` before it looks for a conflict**, and an upsert does not step in. A statement can refuse itself by writing `NULL` into a `NOT NULL` column when its condition fails, which on D1 rolls back the whole batch; the import's guest cap and the plus-one reply use this.
- **`IS NOT 1`, not `NOT IN`, when a list may hold `NULL`.** A `NULL` entry turns `NOT IN` into `NULL`, which a `WHERE` treats as false.
- **Drizzle writes a column bare inside a `sql` fragment.** In a correlated subquery a bare name binds to the subquery's own table first, with no error. Bind the outer value (the wedding id) as a parameter, or render the outer column with `outerColumn()`.
- **A partial index needs literals.** SQLite uses one only when the query's `WHERE` visibly implies the index's own condition, so write that condition with literals, not bound values (`vendor_enquiries_buffered_idx`).
- **D1 keeps no planner statistics.** Make an index lead with exactly the equalities the read uses. A full index on a mostly-`NULL` column looks like a near-unique lookup, so the planner took it for `IS NULL` and walked every tenant's rows; make such an index partial.
- **Wrap a nested JSON list in `json()`.** In `json_object('events', (SELECT json_group_array(…) …))`, SQLite 3.54.1 returns the inner list as text, `"[1]"`, where 3.54.0 returns a list. `json((SELECT …))` is a list on both, as `account-erasure.ts` and `rsvp-answers.ts` write it.

  *Measured 2026-12-29 — `select json_object('a', (select json_group_array(value) from json_each('[1]')))` in `node:sqlite` on Node 24.24.0 (3.54.1) and in `bun:sqlite` (3.54.0)*
- **`RETURNING` fills row by row.** Inside `DELETE … RETURNING`, a subquery that reads the table being deleted from sees it half done.
- **`bun:sqlite` enforces foreign keys only when asked.** `cire/api/src/db/setup.ts` turns them on, because D1 always enforces them, and gives a file-backed database a busy timeout, because other processes hold locks on it.

## History

| Where | Cliff |
| --- | --- |
| `osn/api` FOF fan-out, list bound twice | 51 connections |
| `pulse/api` series materialisation, 31-col insert | 4 instances |
| `pulse/api` GDPR erasure, atomic batch | 101 hosted events |
| `pulse/api` guest invite, insert | ~17 guests |
| `pulse/api` RSVP list, two queries | 101 attendees |
| `pulse/api` friends-only discovery, bound twice | ~50 connections |
| `osn/api` graph-internal batch route | 101 ids (schema says 200) |
| `zap`/`pulse` export caps | 100 ids binds 102 |
| `osn/api` co-member fan-out, `UNION ALL` arms | 6 organisations |
| `cire/api` guest-data retention sweep, ten `IN` lists | 101 weddings or households |
| `osn/api` profile search probes, list bound twice; organisation search | a page limit of 17 on a common handle prefix; 101 candidates |
| `cire/api` premium-template read, invite events, import carried codes | 101 weddings, events or households |
