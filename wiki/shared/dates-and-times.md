---
title: Dates and times — Temporal from @shared/temporal
aliases:
  - Temporal
  - "@shared/temporal"
  - dates and times
tags:
  - shared
  - temporal
  - dates
status: current
packages:
  - "@shared/temporal"
related:
  - "[[frontend-patterns]]"
  - "[[backend-patterns]]"
  - "[[house-lint-rules]]"
  - "[[infrastructure-as-code]]"
  - "[[testing-patterns]]"
  - "[[monorepo-structure]]"
last-reviewed: 2026-12-17
---

# Dates and times

Code takes its dates and times from `Temporal`, imported from `@shared/temporal`, on every runtime: a Worker, a browser, Bun, Node and every test.

```ts
import { DateTimeFormat, Temporal } from "@shared/temporal";

const now: Temporal.Instant = Temporal.Now.instant();
const label = new DateTimeFormat("en-GB", { dateStyle: "long" }).format(
  Temporal.PlainDate.from("2026-12-17"),
);
```

Never the global `Temporal`, and never `Date` in a path that has moved off it. The global differs by runtime, so code that names it passes every unit test and fails where it ships:

| Runtime                                                                            | `globalThis.Temporal`                                                            |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Bun 1.4 (every unit test, through `bunx --bun vitest`)                             | always                                                                           |
| Node 24                                                                            | never                                                                            |
| workerd at our compatibility dates                                                 | only with the `temporal` compatibility flag ([[#Workers and the temporal flag]]) |
| Browsers at the `.browserslistrc` floor ([[frontend-patterns#Supported browsers]]) | none; Chrome 144 and Firefox 139 ship it, Safari does not                        |

The package gives each runtime the same `Temporal`: the runtime's own where it has one, otherwise [temporal-polyfill](https://github.com/fullcalendar/temporal-polyfill)'s side-effect-free build. It writes no global and leaves `Intl` alone. The migration off `Date` runs in phases under englishstreetventures/osn#2889; until a path's phase reaches it, that path's existing `Date` code stays ([[#Lint]]).

## Which type for which value

| Value                                                                  | Type                     | Make it with                                                                                         |
| ---------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------- |
| A moment: a row's `created_at`, a token's expiry, a log time           | `Temporal.Instant`       | `Temporal.Now.instant()`, `Temporal.Instant.fromEpochMilliseconds(ms)`, `Temporal.Instant.from(iso)` |
| A wall-clock time in a named place: an event's start and its IANA zone | `Temporal.ZonedDateTime` | `Temporal.PlainDateTime.from(wall).toZonedDateTime(zone)`                                            |
| A calendar date with no time or zone: a wedding date, a birthday       | `Temporal.PlainDate`     | `Temporal.PlainDate.from("2026-12-17")`                                                              |
| A time of day with no date                                             | `Temporal.PlainTime`     | `Temporal.PlainTime.from("15:00")`                                                                   |
| A length of time: a TTL, a rate-limit window                           | `Temporal.Duration`      | `Temporal.Duration.from({ minutes: 15 })`                                                            |

Every type is a type member of the export too: `Temporal.Instant`, `Temporal.ZonedDateTimeLike` and the rest of temporal-spec's namespace, so a signature needs no second import. Zones are IANA names (`Australia/Sydney`), never an abbreviation or a fixed offset.

**Storage formats do not change.** A database column, a JSON body or a JWT claim keeps what it holds today: epoch seconds or milliseconds as integers, ISO 8601 strings. Code converts at the edge: `Temporal.Instant.fromEpochMilliseconds(row.createdAt)` on the way in, `.epochMilliseconds` or `.toString()` on the way out.

## Formatting

Format a Temporal value with the package's `DateTimeFormat`, never `Intl.DateTimeFormat`. Where `Temporal` is the polyfill, `DateTimeFormat` is the polyfill's `Intl.DateTimeFormat`; native `Intl.DateTimeFormat` refuses a polyfill object with `TypeError: Cannot use valueOf`. Where `Temporal` is native, `DateTimeFormat` is the runtime's own. Under the `development` entry, `x instanceof DateTimeFormat` holds only for the polyfill's instances; nothing should test it.

## Values that cross a `structuredClone` boundary

Pass a Temporal value as its ISO string across `postMessage`, `history.state` and IndexedDB, and parse it on the other side. A native Temporal object refuses to clone; a polyfill object clones to `{}` without an error and arrives empty.

## How the package picks an implementation

`@shared/temporal` has one entry, `src/index.ts`, which imports `#implementation`. The package's `imports` field routes that by export condition, in this order (`tests/index.test.ts` holds the order):

| Condition     | Who resolves it                                       | Module                              | Behaviour                                                                                                                                                                                                                                        |
| ------------- | ----------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `workerd`     | Alchemy's rolldown bundles, `@cloudflare/vite-plugin` | `src/implementation/workerd.ts`     | workerd's own `Temporal` and `Intl.DateTimeFormat`; imports no polyfill. Throws while the module loads when `globalThis.Temporal` is missing, so Cloudflare refuses the upload of a Worker without the flag instead of its first request failing |
| `development` | Vitest, Vite's dev server                             | `src/implementation/development.ts` | reads `globalThis.Temporal` on every access, else the polyfill, so Vitest's fake timers are followed ([[#Fake timers]])                                                                                                                          |
| `default`     | browser builds, Bun, Node, `tsc` and `bun check`      | `src/implementation/default.ts`     | the global when the module loads, else the polyfill, exported as plain values with no lookup per access; that choice is kept for the life of the module                                                                                          |

The conditions sit in `imports`, not `exports`, because the type namespace (`export declare namespace Temporal`) merges with the value only inside one module. Three `exports` entries would need three copies of every type alias.

The package takes `globalThis.Temporal` only when its `Now.instant` is a function; any other value gets the polyfill. A page script that defines a partial `globalThis.Temporal` with a callable `Now.instant` before `@shared/temporal` loads would be used. That is accepted.

Vitest caches transformed modules on disk (`node_modules/.vitest-cache`). After a change to the `imports` field alone, run `vitest run --no-fsModuleCache` to see it; CI starts with no cache.

### What a bundle costs

An app that imports `@shared/temporal` ships the polyfill, also to browsers that have Temporal natively. A Worker bundle carries none of it.

| Bundle                                             | Minified | gzip     |
| -------------------------------------------------- | -------- | -------- |
| Browser (`browser`, `production` conditions)       | 58,612 B | 20,262 B |
| Worker (`workerd`, `worker`, `browser` conditions) | 358 B    | 273 B    |

_Measured 2026-12-17 — `Bun.build` with `target: "browser"`, `minify: true` and the conditions shown, over a two-line entry that imports `Temporal` and `DateTimeFormat` from `@shared/temporal` and calls each once; gzip at level 9._

Import it only in code that uses Temporal, so a bundle grows only when it holds Temporal code.

## Types

No `tsconfig.json` may add `ESNext`, `ESNext.Date`, `ESNext.Intl` or `ESNext.Temporal` to `lib`. With no global `Temporal` type, `let at: Temporal.Instant` without the import fails type-check with `TS2503: Cannot find namespace 'Temporal'`, which is the type half of the global ban in [[#Lint]]. `bun-types`, `@types/node` and `@cloudflare/workers-types` declare no global `Temporal` today.

## Workers and the temporal flag

workerd turns `Temporal` on by default only from compatibility date 2026-12-01. Every Worker that runs code carries the `temporal` compatibility flag instead of a later date:

| Worker           | Declared in                                                         | Local config                                      |
| ---------------- | ------------------------------------------------------------------- | ------------------------------------------------- |
| osn-api          | `musubi/infra/src/declaration.ts`                                   | `osn/api/wrangler.toml`                           |
| cire-api         | `cire/infra/src/declaration.ts`                                     | `cire/api/wrangler.toml`                          |
| cire-invites     | `cire/infra/src/declaration.ts`                                     | `cire/invites/wrangler.jsonc`                     |
| billing-api-cire | `cire/infra/src/billing-worker.ts` (`BILLING_WORKER_COMPATIBILITY`) | none                                              |
| zap-api          | `zap/infra/src/declaration.ts`                                      | `zap/api/wrangler.toml`                           |
| pulse-landing    | `pulse/infra/src/declaration.ts`                                    | none                                              |
| pulse-api        | no stack deploys it                                                 | `pulse/api/wrangler.toml`; no test holds its flag |

Workers that serve assets alone run no code and carry no flag. The D1 tiers that boot Workers in Miniflare (`osn/api`, `shared/coordination`, `shared/realtime`) pass the flag too.

**Drop the flag from a Worker when its compatibility date reaches 2026-12-01.** The locked workerd, 1.20261117.1, supports dates up to 2026-11-17, so moving a date past that needs a workerd upgrade first.

What holds it, in each infra package's `bun run test:d1` (`pulse/infra` included):

- **KT1** (`tests/workerd/temporal.test.ts`) evaluates the stack's dev and production props whole (pulse: dev), takes each Worker's compatibility as Alchemy uploads it, boots each as a named Worker with that date and those flags, all in one Miniflare per stage, and expects `typeof Temporal` to be `"object"`.
- **KT2**, beside it, boots the same Workers without the flag and expects `"undefined"`, so KT1 can fail.
- **KT3** (`cire/infra/tests/workerd/shared-temporal.test.ts`) bundles a Worker that imports `@shared/temporal` through Alchemy's `WorkerBundle`, under cire-api's compatibility and the stacks' `WORKER_BUNDLE_EXTERNAL`, checks the bundle took the `workerd` module and holds no polyfill, runs it under the flag and checks it refuses to load without it.

The helpers they share are in `shared/infra/tests/support/worker-compatibility.ts`.

### The workerd override

The root `package.json` `overrides` pins `workerd` to 1.20261117.1, which knows the `temporal` flag, so Miniflare 4 (which asks for 1.20260730.1) and `@alchemy.run/cloudflare-runtime` (1.20261026.1) boot the same binary. Remove the override once both ask for 1.20261117.1 or later themselves, then check that `bun.lock` names one `workerd`.

## Fake timers

Vitest fakes `Temporal` beside `Date`. A `toFake` list that names `"Date"` names `"Temporal"` too, or `Temporal.Now` keeps reading the real clock:

```ts
vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: 1_767_225_600_000 });
```

`vi.setSystemTime` called without `vi.useFakeTimers` fakes both. Whether Playwright's `page.clock` moves `Temporal.Now` in a browser is unchecked; the phase that first puts Temporal code in a browser finds out.

_Unverified — no end-to-end flow runs Temporal code in a browser yet._

## Lint

Three rules hold this, all at `error` ([[house-lint-rules]]):

| Rule                                                | Refuses                                                                                                                                                                                                    | Where                                   |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `no-restricted-globals`, `no-restricted-properties` | `Temporal`, `globalThis.Temporal`, `window.Temporal` and `self.Temporal`                                                                                                                                   | everywhere but `shared/temporal/src/**` |
| `house/no-date`                                     | `new Date(…)`, `Date(…)`, `Date.now`, `Date.parse`, `Date.UTC`, also through `globalThis`, `window` and `self`, destructured (`const { now } = Date`), or passed to `Reflect.construct` or `Reflect.apply` | every path not on the off-list          |
| `house/fake-temporal-with-date`                     | a `toFake` list holding `"Date"` without `"Temporal"`                                                                                                                                                      | every path not on the off-list          |

The off-list is one `overrides` entry in `oxlintrc.json` that names every path still calling `Date`: each package not yet moved, `scripts/` and `.claude/mods/branch-gates/`. A path leaves the list when its code moves to Temporal; none joins it, so a new package gets both rules from its first commit. The `Date` type, `instanceof Date` and a `Date`'s own methods stay allowed: a value from a library is still a `Date`.

`.astro` files are outside oxlint (`ignorePatterns`), so no rule sees a `Date` call in one; none has one today.
