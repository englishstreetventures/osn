---
title: Database Environments (local / dev / staging / prod)
aliases:
  - D1 local D1
  - four environments
  - bun:sqlite to D1
tags:
  - systems
  - infrastructure
  - database
status: current
related:
  - "[[testing-patterns]]"
  - "[[backend-patterns]]"
  - "[[schema-layers]]"
  - "[[monorepo-structure]]"
  - "[[dev-environment]]"
  - "[[d1-read-replication]]"
  - "[[cire-development]]"
  - "[[infrastructure-as-code]]"
  - "[[support]]"
last-reviewed: 2026-12-30
---

# Database Environments

OSN runs each service's database across **four environments**, with **two
drivers** behind a single driver-agnostic Drizzle type:

| Environment | Driver | Where it runs | How |
|---|---|---|---|
| `local` | **bun:sqlite** | Dev machine | `bun run dev` (Bun.serve) + in-memory unit tests |
| `dev` | **Cloudflare D1** | Deployed, in the dev account | the Alchemy stacks, from `deploy.yml` ([[infrastructure-as-code]]) |
| `staging` | **Cloudflare D1** | Deployed | `wrangler deploy --env staging` |
| `production` | **Cloudflare D1** | Deployed | the Alchemy stacks, from `production-release.yml`, which adopt each production database by name and apply its migrations ([[production-deploy#4. Database migrations]]) |

`local` stays on bun:sqlite because it is the cheapest, fastest way to create a
fresh database per test (`new Database(":memory:")` resolves in microseconds and
needs no network or daemon). D1 cannot match that for unit tests — a D1 binding
only exists inside workerd/miniflare. So unit tests keep bun:sqlite, and one
Miniflare integration test per service covers the D1 path.

This mirrors how [[cire-auth|Cire]] already works (D1 at runtime, bun:sqlite for
dev + tests) and generalises it to the rest of the monorepo.

## The driver-agnostic seam (`@shared/db-utils`)

A single broadened Drizzle type lets the *same* query code run on both drivers:

```ts
// drizzle handle broadened over bun:sqlite (sync) AND D1 (async) result kinds
export type Db = SQLiteAsyncDatabase<"sync" | "async", unknown>;
```

Because the result kind is `"sync" | "async"`, every `.all()` / `.get()` /
`.run()` resolves to `T | Promise<T>` — so service code **must `await`** (in
practice via `Effect.tryPromise` or the `dbQuery` bridge). Awaiting a synchronous
bun:sqlite result is a harmless no-op; D1 returns a real Promise.

`@shared/db-utils` exports:

- `createDrizzleClient(path)` / `makeDbLive(tag, path)` — bun:sqlite handle
  and layer (the `local` env), with foreign keys on (SQLite turns them off by
  default and D1 enforces them, so with them off a suite passes and the deploy
  fails with `FOREIGN KEY constraint failed`) and a busy timeout of
  `LOCAL_SQLITE_BUSY_TIMEOUT_MS` (5 s). Local files use the rollback journal,
  so a commit that meets another process's read lock (the E2E launcher, a
  fixture, a seed) waits for it rather than failing at once with `database is
  locked`; bun:sqlite is synchronous, so the wait blocks the server's event
  loop while it lasts. cire-api's `createDb` sets the same timeout.
- `createD1Db(binding)` / `makeD1DbLive(tag, binding)` — D1 layer, built
  per-isolate from `env.DB` inside the Workers entry.
- `dbQuery(() => …)` — normalises a sync-or-Promise Drizzle result into an
  `Effect` (use `Effect.tryPromise` instead when you need a typed error).
- `rowsChanged(result)` — how many rows a write touched. The drivers disagree
  here too: bun:sqlite and better-sqlite3 answer `{ changes }`, libsql
  `{ rowsAffected }`, D1 `{ success, meta: { changes } }`. Every rows-affected
  check must go through this. Reading the top-level fields alone passes on the
  bun:sqlite the tests run against and returns 0 for every write on D1, which
  inverted two of `@osn/api`'s compare-and-swap gates in production — see
  [[sessions]].
  [`no-raw-rows-affected.test.ts`](../../shared/db-utils/tests/no-raw-rows-affected.test.ts)
  fails on a direct `changes` or `rowsAffected` read in the source trees it
  lists: a member (`result.changes`), a bracket (`result["changes"]`), or a
  destructuring of anything but a plain name (`const { changes } = await
  stmt.run()`). It also fails when a Worker whose Wrangler config binds D1 is
  not in its `SCANNED` list. It runs as `@shared/db-utils`'s `test:repo` task,
  which turbo reruns when one of those trees or a Wrangler config changes; a
  new tree goes in both `SCANNED` and the `test:repo` inputs of
  `shared/db-utils/turbo.json`, and the test fails when a tree it lists is not
  one of those inputs.
- `canBatch(db)` (`osn/api/src/lib/batch.ts`) — true on D1, whose `db.batch`
  answers each statement's result in order. A write set whose results matter
  (the email change commit reads its insert's change count) runs as
  `canBatch(db) ? db.batch([...]) : [await a, await b, …]`; `commitBatch`
  answers nothing.

## Per-service wiring

Each migrated API is factored into a `createApp({ dbLayer })` factory plus two
entry points (the Worker ships an Elysia bundle compiled at build time:
[[backend-patterns#Elysia AOT build on Workers]]):

- `src/local.ts` — long-lived `Bun.serve` over the bun:sqlite `DbLive` layer.
- `src/index.ts` — Workers `fetch` handler that builds the app once per isolate
  over `makeDbD1Live(env.DB)`, failing closed with a 503 when `DB` is missing.

`wrangler.toml` declares one `[[env.<name>.d1_databases]]` binding per
Wrangler environment: the local one and production (and staging, unused). The db
package's `db:migrate:*` scripts apply Drizzle-generated migrations to the local
and staging databases:

```bash
bun run --cwd zap/db db:migrate:local     # miniflare local D1 (`zap/api/.wrangler/state`)
bun run --cwd zap/db db:migrate:staging
```

Production's databases are migrated by their stacks, with Alchemy, never by a
package script: the `[env.production]` blocks name no `migrations_dir`, so
Wrangler's migrator stops before it reads one ([[production-deploy#4.1 How a production database is migrated]]).

The **dev tier's** databases are not in any `wrangler.toml` and no package
script migrates them. They live in the dev Cloudflare account, and each product's
Alchemy stack creates its database, applies on each dev deploy any migration
it has not recorded, through the D1 resource's `migrations` prop, and imports
each seed after them on the first dev deploy and again whenever the seed's file
changes: `osn-db-dev` (musubi stack, seeded with the cire OIDC client and
cire-api's ARC key), `cire-db-dev` (cire stack, seeded with the sample wedding)
and `zap-db-dev` (zap stack, no seed). Alchemy is their only migrator, as it is
production's, and it keeps its own ledger, `__alchemy_migrations`. See [[infrastructure-as-code#Migrations]].

## ⚠️ D1 has no interactive transactions

The one real incompatibility: **D1 does not support `db.transaction(async tx =>
…)`** (interactive read-then-conditional-write). It offers only `db.batch([…])`
— an atomic list of pre-built statements with no intermediate reads.

The fix is the shared `commitBatch(db, statements)` helper in `@shared/db-utils`:
it feature-detects the driver and runs the write set as a single atomic
`db.batch([...])` on D1, or sequentially (awaited, in FK order) on bun:sqlite.
Service code builds its statements up front instead of opening a transaction.
Three rewrite shapes recur:

1. **Pure write sets** (cascade deletes, swap-then-write) → drop straight into
   `commitBatch`.
2. **Read-then-write** (e.g. "pick the default-promotion target", "list hosted
   events") → run the read first, then `commitBatch` the writes. Safe as is only
   where the subject (a profile/account being deleted) can't change between read
   and batch. Where another request can change what was read, the write carries
   it as a condition — the row's id and the state read (`status = 'pending'`, a
   role), or `EXISTS` on the row that authorised it — and checks `rowsChanged`;
   zero means what was read has changed, and the request is refused as the read
   would refuse it now. The graph writes and the organisation membership writes
   in `@osn/api` do this ([[social-graph]], [[identity-model]]).
3. **Check-then-insert under a constraint** (handle/email uniqueness) → pre-check
   for a friendly error, then rely on the **UNIQUE constraint** as the
   authoritative race-safe guard, mapping the violation to
   a clean error. Count caps with no backing constraint (maxProfiles, passkey
   cap) become best-effort with a documented benign over-by-one race. A cap or
   invariant that must hold puts the count inside the write, which SQLite runs
   as one statement whether or not D1 keeps batches apart: the last-passkey
   invariant with a **count-guarded conditional DELETE**
   (`… WHERE (SELECT COUNT(*) …) > 1`), email change's 2-per-7-days cap with a
   count-guarded `INSERT … SELECT` whose change count the commit checks.

## Migration status

| Service | bun:sqlite (`local`) | D1 (`dev`/`staging`/`prod`) | Transactions |
|---|---|---|---|
| `@zap/api` | ✅ | ✅ (Miniflare-tested) | 0 |
| `@pulse/api` | ✅ | ✅ (Miniflare-tested) | 5 → `commitBatch` |
| `@osn/api` | ✅ | ✅ (Miniflare-tested) · **deployed** on Workers | 17 → `commitBatch` |
| `@cire/api` | ✅ (dev/tests) | ✅ (always was) | n/a (async from day 1) |

**`@osn/api` on Workers — done.** Nothing in it needs what workerd lacks: JWT
keys load in request scope rather than at module top level, and its shared state
is on the `COORDINATION` Durable Object, not a socket ([[coordination-store]]). osn-api has been a deployed Worker since
2026-07-27 — `id.musubi.social` in production, `id.musubi.<DEV_DOMAIN>` on dev — and
CI deploys it. See [[musubi-identity-migration]] and [[dev-environment]].

**Databases and region.** All D1 databases are in **`oc` (Oceania / Sydney)** —
co-located for low AU latency (the project is AU-centric). One region means one **primary**: a
request served from a colo outside Oceania pays a round trip to Sydney for every
query it makes, which is what read replication and the D1 Sessions API address —
see [[d1-read-replication]].

Production account:

| Database | Environment | Id |
|---|---|---|
| `cire-db` | cire prod | `6e835474-e0a7-4db9-8883-3247c3c891cd` |
| `osn-db-prod` | osn prod | `767a9ac1-129b-4efa-9fcf-f68ed7a48c38` |
| `osn-db-staging` | unused | `eb71428e-8540-4a30-815f-fb9cd4ae97ea` |
| `osn-db` | unused (pre-split) | `a1dfceb8-2e7a-48eb-a161-ad428f3ddff5` |
| `zap-db-prod` | zap prod | `9b75f81a-7439-412a-9aad-cf47836bca07` |
| `billing-db-prod` | billing prod ([[cire-billing#Production]]) | none in a file: the owner made it, and the cire stack adopts it by name |

Dev account: `cire-db-dev`, `osn-db-dev`, `zap-db-dev`, `billing-db-dev`,
`musubi-ai-db-dev` and `musubi-support-db-dev`, created by the stacks. No file holds their ids; Alchemy
binds each by resource. Each is
declared with its production database's settings, but `musubi-ai-db-dev` and
`musubi-support-db-dev`, which have no production database yet ([[ai-worker]],
[[support]]): in `oc`, with read replication `auto` for `cire-db-dev` and
`disabled` for the other five. No stack sets or checks
a production database's region; the owner makes each in `oc`.

The two accounts have separate free plans, each with its own 10-database limit
and daily row budgets. `staging` is declared in wrangler but not part of any
pipeline — the dev tier is the only step before production. See [[free-tier-limits]].

The dev databases are a **deployed, isolated tier**, not the "run it locally"
sense of the word used in the table at the top of this page. zap and pulse keep
an `[env.dev]` block in their `wrangler.toml`; it names no deployed database.

## Worker bundling: keep `bun:sqlite` out of the Worker

`bun:sqlite` is Bun-only — wrangler/esbuild cannot resolve it, so **any** static
import that reaches a Worker entry breaks `wrangler deploy`. Both the Bun host
and the Worker import the service → `@shared/db-utils` chain, so
`db-utils` must not statically import `bun:sqlite` (or `drizzle-orm/bun-sqlite`,
which pulls it transitively). `createDrizzleClient` therefore imports
`drizzle-orm/bun-sqlite` **dynamically via an indirect specifier**
(`const m = "drizzle-orm/bun-sqlite"; await import(m)`), so esbuild leaves it as
a runtime import and bundles neither module, and drizzle opens the database from
the path itself. The code runs only on Bun (the dev servers and seeds, through
`makeDbLive`) and never executes on Workers, so `makeDbLive` builds its layer
asynchronously, and takes its path as a function called only on Bun, because
`import.meta.url` is undefined on workerd. Guard this with the Worker build: `bun run --cwd <pkg> build`
(= `wrangler deploy --dry-run`).

Alchemy's bundler, rolldown, which builds the dev tier's API Workers, does resolve
the indirect specifier and would fold `drizzle-orm/bun-sqlite` into a chunk that
imports `bun:sqlite`. So `apiWorker()` marks it external (`BUN_ONLY_MODULES` in
`shared/infra/src/worker-bundle.ts`), and each stack's tests bundle its API Worker
offline and fail when a module names `bun:sqlite`
([[infrastructure-as-code#The building blocks]]).

The same file must not name `bun:sqlite` in a **type** either, for a second
reason: `cire/api` type-checks its Worker source with Workers types only (see
[[cire-development]]), and that program includes `@shared/db-utils/src/index.ts`
because the Worker imports `rowsChanged` from it. A `typeof import("bun:sqlite")`
there fails the cire Worker check, and `@shared/db-utils`' own `check` fails
first: its `tsconfig.json` carries Workers types only, and its tests get
`bun-types` from `tests/tsconfig.json`. The `drizzle-orm/bun-sqlite` type import
at the top of the file is fine only because `skipLibCheck` skips that package's
`.d.ts`.

## Testing

Unit tests use `createTestLayer()` / bun:sqlite `:memory:` exactly as before —
see [[testing-patterns]]. The async D1 driver path gets one Miniflare-backed
integration test per service, at `tests/d1/d1-integration.test.ts` (cire's at
`tests/db/d1-integration.test.ts`). The vitest configs exclude that path, and
cire's `test` script ignores it with `--path-ignore-patterns`, so the unit run
skips it; run it explicitly:

```bash
bun run --cwd zap/api test:d1     # bun test tests/d1/d1-integration.test.ts
```

`@shared/db-utils` has direct unit tests for the `commitBatch` driver split
(empty no-op / D1 `batch` / sequential bun:sqlite fallback), and for
`createDrizzleClient` and `makeDbLive` (foreign keys on, writes land in the file
at the given path, a write waits out another process's read lock) — no test
layer goes through those two.
