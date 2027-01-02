---
title: Cire development guide
description: Cire's own build conventions — backend patterns, the test tiers, and the commands that differ from the platform defaults
tags: [app, weddings, cire, conventions, development]
status: active
packages:
  - "@cire/invites"
  - "@cire/host"
  - "@cire/vendor"
  - "@cire/api"
  - "@cire/db"
  - "@cire/build-tools"
  - "@cire/dietary"
  - "@cire/places"
  - "@cire/theme"
related:
  - "[[cire]]"
  - "[[cire-auth]]"
  - "[[backend-patterns]]"
  - "[[frontend-patterns]]"
  - "[[testing-patterns]]"
  - "[[browser-tests]]"
  - "[[d1-read-replication]]"
  - "[[commands]]"
  - "[[bundle-size-guards]]"
  - "[[cire-registry]]"
last-reviewed: 2027-01-01
---

# Cire development guide

What is true of cire and not of the rest of the monorepo. Everything else — branch
strategy, changesets, commit signing, hooks, the issue workflow, the wiki rules —
comes from the root `AGENTS.md` and the platform pages, which are authoritative.

> **This page is the per-product pattern.** A product with enough of its own build
> conventions to be worth writing down gets `wiki/<product>/<product>-development.md`,
> and its overview page links to it. Cire is the only one so far; pulse, zap and
> social still fit inside the platform pages. Put a fact here only when it is
> genuinely cire-only — if it applies to any other Solid or Workers package, it
> belongs in [[frontend-patterns]], [[backend-patterns]] or [[testing-patterns]]
> instead, where the person who needs it will actually find it.

Start at [[cire]] for what cire *is*, and [[cire-auth]] for the two-system auth
contract every route sits behind.

## Backend — Elysia on Workers, Effect in the service layer

The platform shape is in [[backend-patterns]]. Cire's departures:

- **The Worker ships a precompiled Elysia app.** Elysia 2 compiles routes with
  `new Function` at runtime, which Cloudflare Workers forbids, so the cire stack
  builds cire-api through Elysia's AOT plugin from `src/aot-capture.ts`, and
  `bun run --cwd cire/api build` does the same through the shared bundle helper.
  Wrangler's own build cannot serve this Worker. The rules and tests:
  [[backend-patterns#Elysia AOT build on Workers]].
- **POST routes pass a sentinel `parse` hook** (`{ parse: () => ({}) }`) and read
  `request.json()` by hand, so malformed JSON degrades to the schema's own 400
  rather than a framework parse error.
- **Routes live in `cire/api/src/routes/`**, one route factory per domain (claim,
  rsvp, organiser, import), composed by `createApp` in `src/app.ts`. Handlers
  delegate to `cire/api/src/services/` and hold no logic.
- **Services return `Effect.Effect<A, E>`**; route handlers unwrap with
  `runCire` / `runCireSync`, never bare `Effect.runPromise` — the wrappers install
  the redacting logger ([[cire-workerd]]).
- **Errors are tagged classes** extending `Data.TaggedError`. Nothing in the
  service layer throws.
- **Tell one constraint failure from another by `driverErrorText(e)`**
  (`cire/api/src/db/index.ts`), never `String(e)`. Drizzle wraps a failed
  single statement in `DrizzleQueryError`, whose message names only the
  statement, on D1 and bun:sqlite alike; the database's reason sits down its
  `cause` chain, one level deeper on D1 (`D1_ERROR: UNIQUE constraint failed:
  …`) than on bun:sqlite. A failed D1 `batch()` puts it on the error itself.
  `driverErrorText` walks the whole chain; a sniffer reading `String(e)` misses
  every conflict, and one reading a fixed depth of `cause` can pass every
  bun:sqlite test and miss on D1. Match the database's own `table.column`
  wording (`guest_account_links.guest_id`), never a bare column or table name:
  on D1 the text also holds the statement, and drizzle's INSERT names every
  column of the table whatever the conflict was on. Drizzle quotes each name,
  so the unquoted `table.column` appears only in the database's reason. A
  bun:sqlite test fails the way D1 does under `failLikeD1` — see
  [[testing-patterns#D1's error shape in a bun test]].
- **D1 access is Drizzle only** — no raw SQL string construction.
- **The Drizzle handle is built over the session-routing shim**, never over
  `env.DB` directly, and each Worker invocation opens exactly one D1 session at
  the entry point — see [[d1-read-replication]].
- **Effect is backend and DB only.** Never import it in `cire/invites`,
  `cire/host` or `cire/vendor`.
- **Cloudflare bindings are typed from `wrangler types`** output
  (`worker-configuration.d.ts`); regenerate after any schema or binding change.
- **Elysia hooks are local by default.** An auth or gate plugin declares its
  `derive` and `onBeforeHandle` with the `"plugin"` scope
  (`.derive("plugin", …)`). Without it they never run in the parent app, and
  every request passes unauthenticated (`cire/api/src/middleware/osn-auth.ts`).
- **The error handler maps `NotFound` to `{ error: "Not found" }` 404** and
  everything else to a 500. The log's `code` is the Elysia `HTTPError`'s own
  lowercase code (`parse`, …) or `unknown`.
- **The error handler in `createApp` answers with a generic body** and logs only
  the error's code, name and `_tag`, never `error.message`: `redact()` scrubs by
  object key, not inside a string, so a message could carry guest data past it.
- **Decode a webhook body with `stream: true`** (`cire/api/src/lib/webhook-body.ts`),
  so a multi-byte character split across two chunks decodes as one character;
  the signature covers the exact text.
- **R2 `delete` takes one key or an array.** `services/r2-cleanup.ts` sends the
  array and falls back to one key at a time only when the call throws
  synchronously; an async rejection is a real failure. A test stub of the bucket
  must accept an array, or the per-key fallback is never exercised.

### Middleware

Elysia plugins in `cire/api/src/middleware/`. The credential checks and role
gates are each a scoped `resolve` + `onBeforeHandle`, so every one runs in the
before-handle phase in `.use` order. **Mount a per-IP `rateLimitMiddleware`
first**, before `sessionAuth`, `osnAuth` and any role gate, so a refused
request costs no session lookup, token verify or gate query. The one
exception is `POST /api/invite/:slug/registry/contribute`, which mounts
`sessionAuth` first so only requests carrying a live guest session spend its
per-IP budget: venue wifi is one address for the whole room, and every call
the route admits is an outbound Stripe request that a caller with no session
never reaches. Its reasons and cost are in [[cire-auth]] §Guest path. A per-user
`rateLimitMiddlewareByUser` keys on `osnProfileId`, so it mounts after
`osnAuth`. Most routes mount it after the role gate, and after a tier gate
where there is one, so a wedding below the tier is answered 402 first. The
organiser RSVP write, the RSVP digest switch, the RSVP questions, the seating
writes and `regenerate-code` mount it before their role gate, so a refused
request costs no gate query; the budget is the caller's own either way.
`cire/api/tests/app.test.ts` holds a table of every per-IP limited route that
checks a credential, with the contribute route's reversed order pinned in its
own block beside it; add a row for a new one.

| File | Gate |
|---|---|
| `auth.ts` | `sessionAuth` — the guest claim-code cookie |
| `osn-auth.ts` | `osnAuth` — the organiser session cookie, else an OSN access token |
| `wedding-owner.ts` | any owner (the `manage` capability) — codes, settings, billing, the payout account, the CSV exports and the whole-wedding archive, adding, changing or removing any seat, delete. `weddingOwnerIncludingDeleted()` is the same check for the restore route alone, the only organiser route that reaches a soft-deleted wedding |
| `wedding-editor.ts` | owner or `editor` — module writes, the RSVP-by date, marking a household's code sent |
| `wedding-member.ts` | reads + invite preview — every role carrying the `member` capability (`editor`, `viewer`; **not** `helper`) |
| `wedding-run-sheet.ts` | the day-of run sheet — every role including `helper`. Standalone: mount it INSTEAD OF `wedding-member.ts`, never after it |
| `wedding-role.ts` | not a gate — the policy every role gate asks. Exhaustive over the role enum, so a new role fails `check` until decided |
| `rate-limit.ts`, `turnstile.ts` | abuse gates |

Pick the gate from the roles matrix in [[cire-auth]], not by guessing from the
route name. Never add a role check inside a route handler: the roles live in
`wedding-role.ts` so that adding one to the column is a compile error at every
place that decides, and a check written in a handler is invisible to that.

### Mounting a route

`createApp` ([`cire/api/src/app.ts`](../../cire/api/src/app.ts)) builds the API
on one fluent Elysia chain. Where a new route goes:

| Where | What goes there |
|---|---|
| Before `originGuard` | A route no browser session authenticates, whose callers do not all send an allowed `Origin`: the CSP collector, the internal revoke back-channel, osn-api's two account-deletion calls and its account-export call (ARC, [[cire-auth#osn-api's ARC calls (account deletion)]]), the RSVP digest's stop link, guest email's unsubscribe and confirm links ([[cire-guest-comms#Links]]), the invite lookup, and the open support form, which checks `Origin` itself ([[support#The open form]]). A global `onBeforeHandle` covers only what is mounted after it, so these skip the guard with no entry in `EXEMPT_PATHS` |
| After the chain | The Stripe Connect webhook and the upgrade routes. The upgrade routes mount wherever the `BILLING` binding is, and sell only with `WEDDING_UPGRADES_ENABLED` ([[cire-upgrades#Buying through the billing Worker]]). No type limit keeps the webhook here |
| Anywhere else | Inside the chain, after the guard. A route that exists only under a setting mounts as `setting ? routes : new Elysia()`, as Connect onboarding does |

The Stripe webhook sits after the guard and skips it by exact path instead —
[[cire-auth#CSRF origin guard]].

**Every response the app builds carries `X-Content-Type-Options: nosniff`.**
`createApp` sets it once with Elysia's `.headers()`, which starts each
request's `set.headers` from it. So it reaches a handler's return, a gate's or
limiter's refusal, the origin guard's 403, the CORS preflight and the error
handler's 404 and 500. A `Response` a handler builds gets it too: Elysia copies
the defaults onto it and keeps any value the `Response` already sets. A new
route needs nothing for it. The Worker's own 503 (`misconfigured()` in
`cire/api/src/index.ts`) is built before the app exists and sets the header
itself. The realtime route answers before the app; its refusals have no body.
`cire/api/tests/app.test.ts` checks one response of each kind.

`createApp` returns `AnyElysia`. Nothing reads its route types, so
`ReturnType<typeof createApp>` (in `worker-app.ts` and the tests) carries none
of them.

Two type limits apply to the chain:

- **A conditional between two of the chain's types fails `typecheck`.**
  `secret ? app.use(routes) : app` makes TypeScript compare the chain's type
  with that type plus one `.use()`, and both `bun check` and `tsc` report TS2589
  once the chain passes **33 calls**. Put the condition on the plugin,
  `app.use(secret ? routes : new Elysia())`, or widen to `AnyElysia` first, as
  `createApp` does before the Stripe mounts.
- **The chain's length has a limit that `typecheck` does not catch.**
  TypeScript 7.1's `tsc` reports TS2589 once the chain reaches **99 calls**,
  counting `.decorate` and `.onError`, and puts the error on `new Elysia(...)`,
  not on the call that crossed the limit. `bun check`, which `typecheck` runs in
  CI and before a push, reported no error at **1,075**. Editors and the agents'
  `LSP` tool run `tsc` ([[agent-tooling#Code search]]), so they show the error
  while `typecheck` passes.

*Measured 2026-10-27 on TypeScript 7.1.0-beta and Bun 1.4.4 — the chain's own mounts repeated or cut in a scratch copy of `createApp`, checked with `node_modules/.bin/tsc -p cire/api --noEmit` and `bun run --cwd cire/api typecheck`*

`createApp` makes **78** chained calls, counting `.headers`.

*Measured 2026-12-16 — the calls on the chain in `cire/api/src/app.ts` counted; `node_modules/.bin/tsc -p cire/api --noEmit` on 7.1.0-beta reports no TS2589*

### Soft-deleted weddings

A wedding with `weddings.deleted_at` set must be unreachable from every guest,
vendor and co-host path. The four gates get this for free from
`hostsService.authorize()`. Anything else that starts from a slug, a claim
code, a guest session, a wedding id, or a row that belongs to a wedding — a
public route, a vendor route, a cron like the claim hand-off
(`claimReviewService.sweep`), a mail, a service fan-out — must carry the
predicate from `cire/api/src/db/live-wedding.ts` in the statement it already
runs:
`weddingIsLive` when the query reads `weddings`, `weddingIdIsLive(column)` when
it holds only an id (it renders the column through `outerColumn()`, so the
correlated `EXISTS` binds to the outer row). Answer a deleted wedding exactly as
an unknown one — never say it was deleted.

`tests/routes/soft-deleted-wedding.test.ts` walks every mounted route: a new
route outside `/api/organiser/weddings/:weddingId` fails it until it is listed
as reaching a wedding (and then must refuse a deleted one, with a live control)
or as not wedding-scoped, with a reason. It cannot see crons, webhooks or
service code; those need their own test against a deleted wedding. Stripe's
webhooks deliberately settle into a deleted wedding — see [[cire-auth]].

### CSV exports

Every organiser CSV export (`createOrganiserExportRoutes` in
`cire/api/src/routes/organiser-weddings.ts`) is owner-only, rate-limited per
user, and built with `serialiseCsv` (`cire/api/src/lib/csv.ts`). One file is not:
`run-sheet.csv` (`cire/api/src/routes/run-sheet.ts`) goes to everyone who can
read the run sheet, narrowed to what each of them reads, and spends the same
limiter ([[cire-run-sheet#`GET /run-sheet.csv`]]). The exports
share one per-user limiter (`exportLimiter`, 10 a minute). `gifts.csv`, the
heaviest, sits in its own instance (`createOrganiserGiftExportRoutes`), where a
tighter limiter (`giftExportLimiter`, 3 a minute) answers before the shared
one: a gift download it refuses spends nothing from the shared allowance, and
one it admits spends one of each, so an owner's exports stay at 10 a minute in
all. `GET …/module-rows` spends the shared allowance too. `GET …/rsvps`, the
dashboard's reply view, answers to a per-user read limiter of its own
(`rsvpsReadLimiter`, 60 a minute, the size of `rsvpQuestionReadLimiter`): the
portal reads it again while a host is watching replies arrive
([[cire-host-portal-layout#View caches: one factory, one minute]]), and that
must not spend their downloads. Every one of these counts in memory, per Worker isolate. A new export joins the shared
limiter; one that reads far more than the others adds a tighter limiter in
front of it, the same way. A new one
also needs a **row ceiling enforced in the read**, not after it: order in SQL
and `LIMIT` at the ceiling plus one, then cut and log a warning when that extra
row arrives. Workers Free allows 10 ms of CPU, and a ceiling applied to rows
already read, sorted and built bounds the file but not the Worker. A display
order that is not the stored key's text order goes into the `ORDER BY` with
`displayRank` (`cire/api/src/lib/display-rank.ts`). `giftsCsv`
(`services/gift-export.ts`), `budgetCsv`/`tasksCsv`
(`services/planning-export.ts`), `seatingCsv` (`services/seating-export.ts`),
`answersCsv` (`services/rsvp-answers-view.ts`), `cateringCsv`
(`services/catering-export.ts`) and `runSheetExportService.csv`
(`services/run-sheet-export.ts`) are the patterns, and their tests read the statements back to pin the row
count each read returns. A file a locked module's card offers also needs its
count in `GET …/module-rows` and an entry in the portal's `LOCKED_EXPORTS`.

**The whole-wedding archive** (`POST /api/organiser/weddings/:weddingId/archive`,
`routes/wedding-archive.ts`, `services/wedding-archive.ts`) puts every export
in one ZIP, the RSVP answers and catering files among them ([[cire-rsvp-questions#The files]]), with households, vendors, the gift list, every seating plan, the
wedding's settings, the invitation and the R2 files the wedding holds, and a
`manifest.json` written last. The host portal's page for it is
`#/w/<weddingId>/settings/export`; osn-api's account export links there. Owner
only, no tier gate, a POST behind the origin guard so a same-site page cannot
start one. Its own limiter answers first (`archiveLimiter`, 10 a day per
owner, in memory), then the shared one, which it spends too. What it keeps to:

- **Every D1 read before the first byte.** `read()` runs each exporter and the
  file list (36 statements for a wedding with every module filled, the gates
  included, under D1's 50 a request on Workers Free, and one more when the RSVP
  answers, the catering file or the run sheet reached its ceiling, to count what
  it holds uncut, and one more when a task's notes mention a co-host, to read the seats); a failure is the route's 500. R2 objects are read while the archive streams, one per pull
  (`highWaterMark: 0`), each whole before its entry is written; one that is
  missing or fails is left out and named in the manifest.

  *Measured 2026-12-22 — `recordStatements` (`cire/api/tests/test-helpers.ts`) over one `POST …/archive` for a `fullWeddingStatements` wedding, signed in with an organiser-session cookie, on bun:sqlite*

- **R2 limits.** At most 900 objects (each read is one of the 1,000 calls to
  Cloudflare services an invocation may make) and 256 MiB of them (the portal
  holds the archive as one Blob; fflate writes no ZIP64). The count is checked
  before a read; the byte total before a picture's body is read when R2
  reports its size, and after every read. A picture's key must lie under
  `assets/<weddingId>/`, and the uploaded sheets are parsed and written again
  through `serialiseCsv`, so no cell reaches a spreadsheet unguarded.
- **Stored entries, native CRC-32.** `lib/stored-zip.ts` hands each entry to
  fflate's `Zip` with its CRC from `node:zlib`, which workerd and Bun implement
  natively, so the per-byte cost is a copy. `tests/workerd/entry.test.ts` runs
  an archive on workerd under production's compatibility flags.
- **CPU.** The archive serialises what every CSV download serialises, in one
  request. Workers Paid (production) allows 30 s; on Workers Free (dev) a
  wedding with much in it can pass 10 ms and be stopped, mid-stream if it
  happens while R2 objects are read. The archive then has no
  end-of-central-directory record, and the portal saves nothing.
- **Data descriptors.** fflate writes a data descriptor after every entry
  (`lib/stored-zip.ts`), which Java's `ZipInputStream` cannot read for a stored
  entry.

## Tests

Platform conventions are in [[testing-patterns]]; the real-Chromium tier is in
[[browser-tests]]. Cire specifics:

- Test files live in `tests/` at the package root, mirroring `src/` — never
  beside their source. `cire/api/src/services/import.ts` pairs with
  `cire/api/tests/services/import.test.ts`, and test-only support code sits
  there too (`cire/api/tests/test-helpers/`, `cire/host/tests/test-support/`).
  Cire's Miniflare-backed D1 tier is the files `test:d1` names under
  `cire/api/tests/db/`, among them `d1-integration.test.ts`,
  `d1-event-order.test.ts`, `d1-household-codes.test.ts` and
  `migrate-wrapper.test.ts`, and the Worker entry and guest email send tests under `cire/api/tests/workerd/`, run on their own
  with `bun run --cwd cire/api test:d1`. The package's ordinary `test` script
  leaves out the slow ones and the `workerd` folder with
  `--path-ignore-patterns`, as the other packages leave out theirs, but workerd
  still boots there for the index, D1 session, query error and R2 reconcile
  tests.
- **Exercising the upgrade checkout locally** needs no Stripe account: `bun run
  dev` starts the local billing Worker, which sells the upgrades through local
  Stripe and posts each purchase change to cire-api's Bun server
  ([[cire-upgrades#Local development]]). The gift webhook takes
  `stripe listen --forward-connect-to`, whose signing secret goes in
  `STRIPE_WEBHOOK_SECRET` ([[stripe-webhooks#Local development]]).
- **Integration tests run against a local D1 in Miniflare (`bun run test:d1`) —
  do not mock the database.**
- **`*.ssr.test.tsx` renders an island through Solid's server build**, the way
  the guest site's Worker does before hydration (`@cire/invites` only, its `ssr`
  Vitest project: Node environment,
  `solidPlugin({ ssr: true, solid: { hydratable: true } })`, rendering through
  Astro's own Solid renderer). Use it for anything the island does during the
  server render, above all a request: the `unit` project compiles Solid for
  the browser and cannot see one. It
  runs in `bun run --cwd cire/invites test` beside `unit`. Why it matters:
  [[frontend-patterns#Server-rendered islands]].
- **`*.hydrate.test.tsx` starts an island on the HTML the server compile
  rendered** (`@cire/invites` only, its `unit-hydrate` project, jsdom). Use it
  for a value the browser knows and the server does not. It runs in the same
  command. How it is built: [[testing-patterns#Test environments]].
- **`*.browser.test.tsx` runs in real Chromium**, not jsdom, for anything needing
  computed CSS, layout, paint or stacking order, sticky behaviour, or media
  emulation. Opt-in, with its own CI step. `@cire/host` has a browser tier too
  (added 2026-08-06): its ink tokens are translucent and it ships two ramps, so
  what a token measures as authored and what it measures as painted are different
  numbers. jsdom parses no stylesheet and reports zeroed rects — a class-contract
  assertion in the fast tier and a measurement in the browser tier are
  complements, not duplicates.
- The animation and layout bug classes that make the browser tier necessary are
  written up in [[frontend-patterns]] § Rendering and animation gotchas.
- **Cire does not yet use the platform `it.effect` + `createTestLayer()` idiom.**
  Aligning it is an open issue in `englishstreetventures/osn`.

## Type-check configs

Five cire packages check their shipped source under a narrower config than their
tests, so the compiler rejects what the runtime lacks. Each package's `typecheck`
script runs every config it has with `bun check` (`@cire/invites` checks its source
through `scripts/astro-typecheck.ts`), and the test config sits at `tests/tsconfig.json` so
the editor finds it for test files (see [[testing-patterns#Rules]]).

| Package | `tsconfig.json` (shipped source) | `tests/tsconfig.json` |
|---|---|---|
| `@cire/api` | The Worker: Workers types and `node` types (the `node:` modules `nodejs_compat` serves), never Bun's; `lib` ES2023 plus `ES2024.Collection` and `ESNext.TypedArrays`. Leaves out `src/local.ts`, `src/db/setup.ts` and `src/db/local-d1.ts`, which only run under Bun. `declaration` off ([[#Declaration output is off]]) | Swaps `node` for `bun-types`; includes the tests, `src/local.ts`, `src/db/setup.ts` and `src/aot-globals.d.ts`; inherits `declaration` off |
| `@cire/invites` | `lib` ES2022 + DOM, set in the file rather than inherited, which the browser floor in the root `.browserslistrc` implements (see [[frontend-patterns#Supported browsers]]) | `lib` ES2023, for `toSorted` and `toReversed` in tests; also includes `scripts/`, whose scripts (such as `scripts/favicon.ts` and `scripts/link-preview.ts`, `bun run link-preview`) are run by hand under Bun, never in the Worker |
| `@cire/dietary`, `@cire/theme` | `lib` ES2022 and no ambient types, the guest site's floor (see [[#The guest site's packages]]) | `lib` ES2023 and `bun-types`, for `bun:test`, `node:fs` and `toSorted` in tests |
| `@cire/places` | `lib` ES2022 and no ambient types, the floor in the root `.browserslistrc` and the guest site's, which ships `/amount` and `/gift-amount` (see [[#The guest site's packages]]) | `lib` ES2023 and `bun-types`, for `bun:test` and `toSorted` in tests; `scripts/tsconfig.json` gives `make-cities.ts`, run by hand under Bun, the same |

No config adds `ESNext`, `ESNext.Date`, `ESNext.Intl` or `ESNext.Temporal` to `lib`: `Temporal` and its types come from `@shared/temporal`, and with no global type a `Temporal` used without the import fails type-check ([[dates-and-times#Types]]).

### Declaration output is off

`shared/typescript-config/base.json` leaves `declaration` and `declarationMap`
off, and `@cire/api` inherits that. No script in the repository emits
declarations and `noEmit` is on in `base.json`, so `declaration` would only add
diagnostics: TS2883 on an export whose inferred type names a package the
importing project cannot name, most often `temporal-spec`. Leave it off.

CI's Type Check job runs both of its steps through
[`scripts/surface-out-of-stack.sh`](../../scripts/surface-out-of-stack.sh):
when Bun does not finish a file, for running out of stack or for code nested
too deeply, the step fails with Bun's line in an annotation and in the job
summary.

### The guest site's packages

The guest site's shipped source is checked as one `bun check` program
([[frontend-patterns#Type-checking .astro files]]) that loads the source of every workspace package the site imports, `.astro`
files included, and checks it at the site's `lib`. Each package also checks
itself with `bun check` under its own tsconfig, which states the site's `lib`
rather than inheriting it from a preset and loads no ambient types: `bun-types`
declares `Promise.withResolvers`, `Array.fromAsync` and other built-ins newer
than the floor whatever `lib` says.

| Packages | Shipped-source `tsconfig.json` |
|---|---|
| `@cire/dietary`, `@cire/invite-designs`, `@cire/places`, `@cire/theme`, `@shared/color`, `@shared/design-tokens`, `@shared/legal` | Extends `base.json`; `lib` ES2022, `types: []` |
| `@cire/ui`, `@shared/ui`, `@shared/rp-auth`, `@shared/toast` | Extends `solid.json`; `lib` ES2022 + DOM, restated |
| `@cire/envelope` | Extends `base.json`; `lib` ES2022 + DOM, `types: []`. Its catalog entry (`.`) uses no DOM name, which cire-api's own `typecheck` holds, since cire-api has no DOM |

The Worker, the organiser and vendor portals, musubi and pulse load the same
source into their own programs and check it under their own `lib` too.

Where a package's tests reach `@types/node` (through Vitest's browser provider,
or a `node:` import), they move to `tests/tsconfig.json`, so the shipped-source
program stays at the floor: `@cire/dietary`, `@cire/places`, `@cire/theme`, `@shared/color`,
`@shared/design-tokens` and `@shared/ui` do this.

`cire/invites/tests/browser-floor.node.test.ts` lists the files of the site's
program and of each package's own program with `tsc --listFilesOnly`, walks the
site's workspace dependencies (its `dependencies` and `devDependencies`, then
each package's `dependencies`), and fails when:

- the site's own `lib` is not ES2022 + DOM, so raising the floor means editing
  that test and `cire/invites/tsconfig.json` together;
- the site program loads a library above the floor, from `lib`, a
  `/// <reference lib>` or a type package, or loads any `bun-types` file, or
  leaves out an `.astro` file under `src/`;
- a package states no `lib` of its own, or one wider than the site's;
- a package's own program loads a library above the floor, or any `bun-types`
  or `@types/node` file;
- a package's `typecheck` script does not run `bun check`, or the package has a
  `check` script, which would shadow `bun check`;
- a package reaches the site program as anything but its `src` (a built `.d.ts`
  would bring its types in without its code);
- the site's source, `.astro` files included, or a package's `src` imports a
  `@cire/` or `@shared/` package the walk did not reach.

The site program itself loads `@types/node`, because Astro's and Vite's types
reference it, so `Float16Array`, `DisposableStack` and `Buffer` type-check in
the site's own source though the floor browsers lack them; the test allows the
two libraries that brings (`es2025.float16`, `esnext.disposable`) by name. Each
package's own `bun check`, under a config that loads no type package, is what
holds shared source to the floor.

It lists the packages it expects, so a new dependency fails it until it meets
the floor and joins the list. It exempts three build-only packages by name, and
fails if any of them moves from `devDependencies` to `dependencies`:
`@cire/build-tools` (an Astro integration that reads the filesystem, plus a pure
module the guest Worker bundles for its response headers; neither reaches a
browser, and it states ES2022 but keeps `bun-types`), `@shared/dev-urls` and
`@shared/typescript-config`.

What this does and does not catch:

- A `Bun.*` call or a `bun:*` import in `cire/api` Worker source fails `check`.
  `process` and the Node globals do not: `@cloudflare/workers-types` declares
  `process` as `any`, and the tsconfig lists `node` in `types` for the
  `node:` modules `nodejs_compat` provides. So a `process.env` read at module load — empty on workerd at
  deploy-time evaluation, see [[backend-patterns]] — is still a review rule, not a
  compiler one.
- `node:crypto` imports type-check and run (`nodejs_compat`), but `Buffer` is
  typed by `@cloudflare/workers-types` here, where `toString` takes no
  encoding: `buf.toString("hex")` in Worker source, or in a shared file the
  Worker imports, fails `check` with TS2554. Build hex from the bytes instead
  (`generateRecoveryCode` in `shared/crypto/src/recovery.ts` does).
- An ES2023 method such as `toSorted` fails `check` in `cire/invites/src` (a
  `.ts`, `.tsx` or `.astro` file) and in every package the guest site imports.
- `lib` does not cover everything above the floor, and these stay review rules:
  Astro builds the client bundle at `esnext`, so nothing lowers or rejects newer
  syntax; the site's own program loads `@types/node` through Vite's and
  `undici-types`' declarations, which brings in `Float16Array` and the disposable
  built-ins; ES2022's `Intl.Segmenter` arrived in Firefox 125, above the floor's
  114; and the DOM library has no versions at all.
- **Mutation testing runs on every cire package with tests**, scoped to the
  lines a branch changes: `bun run --cwd cire/<pkg> test:mutation --changed`. `@cire/api` also needs `STRYKER_TESTS` naming the covering tests.
  Runners, gotchas and what to do with a survivor:
  [[testing-patterns#Mutation testing]].
- In the editor, `cire/api/src/local.ts` and `src/db/setup.ts` belong to neither
  package config and fall back to the repo-root `tsconfig.json`. `typecheck` is still
  right for them.

## Commands

Run from the OSN repo root. General commands are in [[commands]]; dev servers
answer on portless hostnames rather than ports ([[devloop-urls]]).

```bash
# Dev — cire API + guest + organiser, plus @osn/api (organiser sign-in needs the issuer)
# and the billing Worker on local Stripe (https://billing.cire.localhost)
bun run dev:cire
bun run --cwd cire/invites dev       # guest site only    → https://invite.cire.localhost
bun run --cwd cire/host dev          # organiser portal   → https://host.cire.localhost
bun run --cwd cire/api dev           # API only (Bun.serve entry)

# Test
bun run --cwd cire/api test
bun run --cwd cire/invites test:browser   # real-Chromium tier
bun run --cwd cire/host test:browser
bun run test:browser                      # every package with a browser tier (turbo)
bun run --cwd cire/host test:mutation --changed   # Stryker, on the lines this branch changed

# Database — wrangler.toml lives in cire/api
bun run --cwd cire/db db:migrate:local    # checks the ledger, then applies
bun run --cwd cire/db db:reset            # wipe the local D1, migrate, seed
cd cire/api && bunx wrangler types
```

Apply cire migrations to a local database through the `cire/db` scripts, never a
bare `wrangler d1 migrations apply`. `0001_initial.sql` is a baseline standing for
the archived chains in `cire/db/migrations-archive/` and its `long-lived/`, and
`scripts/cire-db-migrate.ts` refuses a database that stopped part-way through
one, where wrangler would skip the rest without a word. It refuses
`--remote`: the cire stack migrates the dev and production databases with
Alchemy, handing both the long-lived chain they recorded rather than the
baseline, and production's release refuses the same gap in production's ledger
before anything writes ([[production-deploy#4.1 How a production database is migrated]]).
Why, and how to squash the chain: `cire/db/README.md`.

Organiser sign-in needs five values, read by `oidcConfigFromEnv`
(`cire/api/src/lib/oidc.ts`) in the Worker and the Bun server alike:
`OSN_ISSUER_URL`, `OSN_JWKS_URL`, `CIRE_API_ORIGIN`, `CIRE_OIDC_CLIENT_ID` and
`CIRE_OIDC_CLIENT_SECRET`. `bun run dev:cire`
gets the issuer, the JWKS URL and `CIRE_API_ORIGIN` from `dev-env` (the
worktree's own portless host), and the client id and secret from
`cire/api/.env`; the Bun server (`src/local.ts`) takes the issuer's own JWKS
path when `OSN_JWKS_URL` is unset. Either way the local OSN database needs an
`oauth_clients` row for that client whose redirect URI is exactly
`<CIRE_API_ORIGIN>/api/auth/oidc/callback` and whose `client_secret_hash` is the
secret's SHA-256, with `app` set to `cire` by the statement that inserts it
([[oidc-provider#Data]]); only the E2E suite seeds one (`tools/e2e/src/seed.ts`), and
its stack sets every value, against its own osn-api
([[testing-patterns#The end-to-end suite]]). With any of it missing,
`/api/auth/oidc/*` sends the browser back to `/login` with
`?auth_error=sign_in_unavailable`, and the rest of cire works as normal.

Local mail goes to the in-memory recorder. To read it in an inbox instead, run
the Resend emulator and set `RESEND_API_KEY` and `RESEND_API_URL` in
`cire/api/.env`: [[email#Local emulation]].

### Picturing the signed-in portal

Only the E2E stack can sign an organiser in locally (above), so a screenshot of
the portal on real, seeded weddings comes from a flow run on it. Write a
throwaway flow under `tools/e2e/tests/flows/`, outside git, that calls
`signInToCireHost`, goes to `${ORIGINS.cireHost}/#/w/<wedding>/<module>` for
each view, and shoots it at the widths wanted, then run it alone:
`bun run --cwd tools/e2e e2e <flow name>`. The seeded weddings are in
`tools/e2e/src/config.ts` (`wed_bootstrap` is the sample wedding; the Gold
ones are named for what they hold, such as `wed_e2e_money` and
`wed_e2e_seating`). Delete the file before committing: a flow that waits on a
timer or adds a sign-in breaks `tools/e2e/tests/flows.test.ts`.

Four things catch a first attempt:

- **Every run clears `e2e-artifacts/`**, screenshots included. Copy a run's
  shots out of the repository before the next run, or a before-and-after
  comparison loses its before.
- **The host runs `astro dev`** on the stack, so a source edit made while the
  run is under way shows up in its later shots. Do not edit while capturing a
  baseline.
- **`astro dev` draws its own toolbar** at the foot of the page, over anything
  fixed there; production has none. Hide it in the flow with
  `page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" })`,
  and do the same in a committed flow that presses something at the foot.
- **A full-page screenshot draws a `fixed` element where the page's height
  puts it**, mid-page on a long view. Shoot the viewport as well to see what is
  fixed to the screen.

### Adding a column

Generating a migration here is `db:generate`, not `db:migrate` — cire is the one
`*/db` package where `db:migrate:local|prod` *applies* a migration to a tier
rather than emitting one:

```bash
bun run --cwd cire/db db:generate --name rsvp_dietary_presets
```

`--name` is required, in snake_case. The file it writes is
`cire/db/migrations/<YYYYMMDDHHMMSS>_<name>.sql`, stamped in UTC, and it is the
whole migration: no journal and no snapshot go with it, so two branches that
each add a migration never conflict. How it is generated, and what it refuses,
is in `cire/db/README.md` §How a migration is made; the same workflow serves
osn, pulse and zap ([[commands#Migrations]]).

**A boolean default is written `1` or `0`.** `db:generate` corrects drizzle-kit's
`DEFAULT true` to `DEFAULT 1` (SQLite would read `true` back as text, where the
lockstep test renders Drizzle's boolean default as `1`). Use the same literal in
`setup.ts`. `0063_invite_section_visibility.sql` in the archive is the example.

**A cire column has three DDL surfaces, not two.** The migration and
`cire/db/src/schema.ts` are the two an agent reaches for; the third is the test
DDL in `cire/api/src/db/setup.ts`, which the whole `@cire/api` suite boots
against. Miss it and `bun test cire/api/tests/` fails in the lockstep test with
the column's own name, after every other gate has passed. Full contract for the
mirror is in [[cire-platform-plan]] §Code map.

**A new table needs a seed change only when the dev seed should hold its
rows.** Every tier but production imports `cire/db/seed/dev-seed.sql` after the
migrations (`cire/infra/src/declaration.ts`). `bun run --cwd cire/db
seed:generate` writes that file from `cire/db/seed/data`, and
`cire/db/tests/seed/seed-applies.test.ts` applies it to the migrated chain, so
a seed column list the schema no longer matches fails there.

**The dev seed lands on a database that already holds rows.** Nothing resets
`cire-db-dev`: a deploy applies new migrations, then imports the seed again
whenever the file changes. `INSERT OR IGNORE` skips a row whose primary key or
unique index is taken, and nothing else — a foreign-key failure or a trigger's
`RAISE(ABORT)` still fails the import and the deploy with it. So a seed row that
references a row the database may hold under another id (a migration backfilled
it, a tester made it, a unique index skipped the seed's own) finds it by query,
as the seating tables find their plan in `cire/db/seed/generate.ts`. When a
migration backfills rows the seed also writes, add a case to
`seed-applies.test.ts` that migrates up to it, inserts the old rows, runs the
migration, then the seed.

**Dropping a column is `ALTER TABLE … DROP COLUMN`, never a copy-and-swap.**
`db:generate` refuses a `__new_<table>` rebuild, which drops the table, and D1
enforces foreign keys, so the drop cascades into every child table. Write such a
change by hand with `--custom`. SQLite refuses to drop an indexed column, so `DROP INDEX` comes first,
and so does `DROP TRIGGER` for a trigger that names the column. While one does, D1
refuses the column drop; `bun:sqlite` lets it through where `PRAGMA legacy_alter_table`
is on, as it is on macOS, and then every write that fires the trigger fails. If the
trigger also guards other columns, the same migration creates it again for those
columns alone. Each statement needs its own `--> statement-breakpoint`, because
`d1-integration.test.ts` and D1's `prepare` take one statement at a time. A data
step that has to run before the drop goes at the top of the same file.
`0076_wedding_owners.sql` is the example, and `migration-0076.test.ts` is the
shape of its test: seed rows before the migration, then prove nothing cascaded.

**A column the serving Worker uses is dropped a release later.** Every deploy
migrates before the new Worker serves, and a rollback leaves the migration in
place ([[production-deploy#4. Database migrations]]). So the release that stops
using a column keeps it in the database, and a later one drops it. Stopping
means taking it out of `cire/db/src/schema.ts`, not only out of the reads:
Drizzle names every declared column in each insert, select and `returning`, so
a declared column is still in the Worker's statements. In that first release,
`db:generate` writes a drop or a `__new_<table>` rebuild for the column. Delete
that from the migration by hand, and the file with it if no statement is left.
Keep the column in `setup.ts`, and list it in `UNDECLARED_COLUMNS` in
`ddl-lockstep.test.ts`, which excuses it from the Drizzle comparison only while
the chain still has it. This works only for a nullable column or one with a
`DEFAULT`: every insert the Worker sends leaves the column out, and SQLite fills
it with NULL or the default. A `NOT NULL` column with no default cannot be
retired this way, since each insert would fail, and needs its own plan; the same
test fails on one. A whole table goes the same way, listed in `UNDECLARED_TABLES`
there; no insert names it, so its columns need no default. The drop comes once the first release is in production:
`db:generate --custom`, then `DROP INDEX` and `DROP COLUMN` as above, or `DROP
TABLE`. In the same change the column or table leaves `setup.ts`, and its entry
leaves `UNDECLARED_COLUMNS` or `UNDECLARED_TABLES`.
`migration-drop-task-assigned-host.test.ts` is the shape of the drop's test.

**A column the serving Worker does not name is filled by a trigger.** A release
that adds a column every new row needs, where the Worker before it inserts rows
without it, adds the column nullable and an `AFTER INSERT … WHEN NEW.<column>
IS NULL` trigger that fills it, so a rolled-back Worker still writes rows the
new code reads. A foreign key with a NULL column is not checked, so the
trigger's UPDATE is what the keys check. A later release, once no Worker before
the migration can serve, drops the trigger and makes the column refuse NULL.
`20261026040620_seating_plans.sql` is the example (`seating_tables_adopt_plan`,
`seating_assignments_adopt_plan`), `migration-20261026040620.test.ts` replays
the old Worker's statements against it, and englishstreetventures/osn#1658
drops the triggers. A rebuild of `seating_tables` or `seating_assignments`
then carries every column `20261218011039_seating_floor.sql` added (`kind`,
`x_cm`, `y_cm`, `rotation`, `seats_a`, `renumber_token`, `seat`, with their
named CHECKs) and re-creates its triggers: the `layout_known` pair, the two
`one_per_chair` guards and `move_drops_chair`. Dropping a table drops its
triggers, and nothing else holds one chair to one guest.

**A table nothing cascades from may be rebuilt by hand.** The rule against a
copy-and-swap guards the tables whose `DROP` would cascade. A leaf table, one
no foreign key points at, can be rebuilt in a `--custom` migration: create
`__new_<table>`, copy its rows, drop the old table, rename the new one and
create its indexes, each a statement of its own. `guard-migration-history.ts`
refuses the rebuild in CI unless the pull request carries the
`migrations:rewrite` label, so add it. `20261026040620_seating_plans.sql`
rebuilds `seating_assignments` this way.

**A field the guest site reads is optional there.** The cire stack job in
`production-release.yml` uploads the guest site and cire-api in one Alchemy run, in
no set order, and the guest side of a change can merge, and ship, before its API
side, so the site can reach production before the API that serves a new field. `isValidClaimResponse`
(`cire/invites/src/components/utils.ts`) is read as "no session" by both its
callers when it returns `false`, so a field it requires sends every signed-in
household back to the code form for that window. Give the field `?` in the type
(`cire/invites/src/components/types.ts`), check its type in the guard only when
it is present, and let the reader supply a default that fails closed — as the two
dietary fields on `RsvpSummary` do. If the page also writes the field back, an
API older than the column accepts the write and drops the field, so a value
entered in that window is not stored.

**The organiser portal reads both shapes of a field the API changes.**
The same cire stack job uploads the portal and cire-api in no set order
([[production-deploy#5.6 Approval order when a cire release changes what a plan tier opens]]),
so the portal can serve against the API before the one it ships with. A portal
that reads only the new shape throws, or shows nothing, for that window. Read the
old shape as well, at the one place every answer passes through, until the old
API is gone.

### Deploying

Nothing deploys a cire Worker by hand. Production deploys in a release, through
the cire stack job ([[production-deploy]] §5.2, §5.5), and dev on every push
through the same stack. Alchemy plans against its own state, so a Worker
uploaded or rolled back by hand stays as it is until a release that changes
its code or declaration, or a release dispatched with `force` for it, which
passes `--force` to Alchemy ([[production-deploy]] §5.1). **Never a bare `wrangler deploy`** — the
config blocks it, deliberately.

The **guest site is a Worker, not Pages.** The adapter emits `dist/server` +
`dist/client` and a generated `dist/server/wrangler.json` extending
`cire/invites/wrangler.jsonc`; the cire stack stages `dist/server` and uploads
it with `dist/client` as its assets ([[infrastructure-as-code#Bundling and the module registry]]).
To make the production build locally:

```bash
# The values the sites job's guest-site build step sets in
# production-release.yml; with OSN_DEPLOY_TIER=production the build fails
# unless PUBLIC_API_URL is https://api.cireweddings.com.
PUBLIC_API_URL=https://api.cireweddings.com \
PUBLIC_SITE_URL=https://invite.cireweddings.com \
PUBLIC_MARKETING_URL=https://cireweddings.com \
OSN_DEPLOY_TIER=production \
  bun run --cwd cire/invites build
```

## Organiser API paths

Every organiser-portal call to `/api/organiser/weddings/<id>/…` builds its path
with `weddingPath(weddingId, rest)` from `cire/host/src/lib/api.ts`, wrapped in
`apiUrl(...)` (not a helper that calls `apiUrl` itself, so a test's `apiUrl`
override still applies). It percent-encodes the id, so an id holding `/`, `?` or
`#` stays inside its own segment. Encoding leaves `.` and `..` alone and the URL
parser resolves them as dot segments, so where a wedding id is read from a URL —
the dashboard hash (`dashboard-route.ts`) and the upgrade return query
(`upgrade-return.ts`) — `isDotSegment` refuses it. `parseRoute` drops the RSVP page's event id, also
read from the hash, the same way, though that id only ever selects among the
events the API returned and never reaches a request path. A query after the path
(`#/remove-data?code=…`, where Musubi sends a person back after they confirm
removing their Cire data) is read before the path is split, by the
`remove-data` view alone: a code that is not base64url is dropped, and
`serializeRoute` leaves it out, so the canonical rewrite on load takes it out of
the address once the screen has kept it. Ids further along the path
(an item, a task, a payment) are encoded at the call site with
`encodeURIComponent`. `tests/lib/wedding-path.contract.test.ts` fails on any
hand-built `/api/organiser/weddings/${…}` outside `api.ts`.

## Portal security headers

The organiser portal (`@cire/host`) and the vendor portal (`@cire/vendor`) are
static Astro builds served from static assets by their Workers, on dev and on
production. Every response header they send comes from
`public/_headers`, which the Workers and Pages alike apply to every path
([[infrastructure-as-code#Production sites]]). `astro dev` does
not read that file, so the devloop runs with no CSP at all.

**The organiser portal's fonts are self-hosted.** `cire/host/astro.config.mjs` downloads the faces at build time rather than linking `fonts.googleapis.com`, which cost a DNS lookup, a TLS handshake and a render-blocking round trip, and told Google about every host who opened the portal. Astro emits the preloads and fallback font metrics, so the swap does not shift the layout. A build therefore needs the network.

**The committed file is the production policy.** Its `connect-src`, `img-src`,
`report-uri` and `Reporting-Endpoints` name `https://api.cireweddings.com` and
nothing else, except that the organiser portal's `connect-src` also names
`wss://api.cireweddings.com` for its realtime socket, since an `https:` source
does not admit a `wss:` URL. After `astro build`, an Astro integration rewrites
the copy in `dist/`: every production cire-api origin becomes the origin of the
`PUBLIC_CIRE_API_URL` the bundle was built with, and the socket origin its
`ws:`/`wss:` twin. So:

| Build | The policy in `dist/_headers` names |
|---|---|
| Production (`production-release.yml` sets `https://api.cireweddings.com`) | The committed file, byte for byte |
| Dev (`deploy.yml`'s cire stack job sets the dev cire-api origin its `dev-hosts` step derives) | The dev API and the dev API's CSP report collector |
| Local, env unset | `http://localhost:8787`, for `wrangler pages dev dist` |
| A deploy (`OSN_DEPLOY_TIER` set) whose API URL is unset or loopback, or a production one naming any other API | Nothing: the build fails |

All three cire Astro apps share that integration: `tierHeaders` in
[`cire/build-tools/src/tier-headers.ts`](../../cire/build-tools/src/tier-headers.ts),
imported as `@cire/build-tools/tier-headers`. It holds the rewrite, the URL
checks and the bundle check, and its tests cover both kinds of build. Each
app's `src/lib/tier-headers.ts` holds only that app's part: the env chain it
reads and which build output must name the API. The integration reads the
filesystem, so only an app's `astro.config.mjs` (through that file) imports
`tier-headers`; never import it from app code. `origin-trial` is the one module
app code imports: it is pure, and the guest Worker uses it for its response
headers ([[cire-development#Chrome origin trials]]).

The integration reads the env from Vite's resolved config, the same object that
fills `import.meta.env.PUBLIC_*` in the bundle. A portal resolves it through
`resolveApiUrl` in `src/lib/api-origin.ts`, the same chain `src/lib/osn.ts`
uses. It fails the build in these cases, so a mismatch surfaces in CI rather
than as a blocked API on a deployed tier:

- `dist/` holds no `_headers`, or it no longer names the production origin
- `PUBLIC_CIRE_API_URL` does not parse as a URL, or is neither https nor http
  on a loopback host (`localhost`, `*.localhost`, `127.0.0.1`). An empty value
  counts.
- Its host is not a plain DNS name, so writing it would add a wildcard or a
  directive to the policy
- No `.js` or `.mjs` file in `dist/` contains the origin the header now names
- The build deploys and the origin is on a loopback host, over https as well
  as http. A deploy build is one whose own environment sets `OSN_DEPLOY_TIER`
  at all, an empty value included, which the integration reads from
  `process.env`: each deploy job's build step for the three apps sets it to
  `dev` or `production`, and turbo hashes it, so a deploy build never replays a
  cached test build made without it. The cire stack's site check also refuses
  a build that does not name the stage's API, before upload, on dev and on
  production ([[infrastructure-as-code#Sites]]).
- The build deploys with a tier other than `dev` or `production`
- The tier is `production` and the origin is not `https://api.cireweddings.com`

So write only the production origin in `public/_headers`, never a dev or
loopback one; `tests/lib/headers.node.test.ts` in each portal fails on either.

**Both portals enforce their policy.** Each file's `/*` rule sends one
`Content-Security-Policy`. The browser blocks whatever it does not allow and
reports each block to cire-api's collector (`POST /api/csp-report`). Neither
sends a `Content-Security-Policy-Report-Only` header: every directive is
enforced and reports already, so one would file each violation twice. The two
policies match except for `img-src`, and the organiser portal's `wss:` source in
`connect-src`:

| Portal | Enforced `img-src` |
|---|---|
| `@cire/host` | `'self' data: blob:`, cire-api |
| `@cire/vendor` | `'self' data:`, cire-api |

Neither lists any other https origin, so injected markup cannot load an image
from a host it chose. The organiser portal needs `blob:` because it reads every
registry picture through `authFetch` into an object URL, the shop link picker's
candidates included: cire-api fetches and re-encodes each one (see
[[cire-registry]], "Thumbnails"), so the browser never loads a shop's host.
`tests/lib/headers.node.test.ts` pins the whole policy and fails if a report-only
header comes back.

A profile avatar can come from any https host, and both portals block and
report it until englishstreetventures/osn#1207 lists the avatar host. Both avatar
components show the account's initial when the image fails to load.

The guest site (`cire/invites`) is an SSR Worker, so it carries its policy in
two places, and both name the API of the build. The middleware in
`src/lib/security-headers.ts` builds the CSP for every Worker-rendered page from
the origin of `PUBLIC_API_URL`, read through `resolveApiUrl` in
`src/lib/api-origin.ts`, the same chain `src/lib/invite.ts` uses.
`public/_headers` covers the static assets and the prerendered legal pages, and
the shared integration rewrites its copy in `dist/client/` the way it does the
portals'. The guest site's `src/lib/tier-headers.ts` points the bundle check at
the server bundle (`bundle: "server"`), because the pages read the API URL on
the server and hand it to the islands as a prop. The
committed file names only the production API and no loopback origin:

| Run | The guest-site policy names |
|---|---|
| Production build | The committed file, byte for byte |
| Dev build | The dev API and its collector |
| Local build, env unset | `http://localhost:8787` |
| A deploy (`OSN_DEPLOY_TIER` set) whose `PUBLIC_API_URL` is unset or loopback, or a production one naming any other API | Nothing: the build fails |
| `astro dev` (portless or not) | The middleware's policy for the devloop's `PUBLIC_API_URL`; no `_headers` applies |

The guest site needs the middleware because Workers Static Assets applies `public/_headers` only to responses the asset layer serves: an SSR route such as `/<slug>` never gets them. Prerendered routes skip the middleware, so a change to the policy goes in both places.

The guest-site policy ships as `Content-Security-Policy-Report-Only` while the enforce flag in `src/lib/security-headers.ts` is `false`. Flip it once a walk in a real browser on the deployed site logs no violations. The header sends both `report-uri` and `report-to`, aimed at cire-api's collector. `connect-src` names no OSN issuer: the Pulse account link signs in by a top-level redirect to musubi, cire-api does the code exchange, and a top-level navigation is not a `connect-src` subject.

`src/middleware.ts` also sets the charset in `Content-Type`. The palette `<style>` comes before `<meta charset>` and can push it past the first 1,024 bytes, the most the HTML standard lets a browser scan for it.

### Checking a policy change

`astro dev` applies no `_headers`, so check a policy change in two places:

1. **Locally, before the pull request.** Build the portal, serve `dist/` with
   `wrangler pages dev dist`, which applies `_headers`, and load the pages with
   DevTools open. The console names every blocked load. Without a local
   cire-api only the signed-out pages render. A local cire-api logs these
   reports with `site: "other"`, because `wrangler pages dev` serves on its own
   port, which `WEB_ORIGIN` does not list.
2. **On the dev tier, after the merge deploys it.** Sign in through Cloudflare
   Access, then walk:
   - `@cire/host`: sign-in, the invite builder, image cropping, the registry's
     shop link picker and a saved registry thumbnail, the CSV import and
     export, the invite preview window, and the Stripe Connect and upgrade
     buttons as far as their redirect.
   - `@cire/vendor`: sign-in, the claim link, the enquiry list, the listing
     editor and the organisation picker.

   Watch the dev collector while you walk: `bunx wrangler tail cire-api-dev
   --search "csp violation report"` with the dev account's credentials
   ([[dev-environment]] §7), or Workers Logs for `cire-api-dev`. Each line carries the directive, the blocked origin, the
   document's origin and path, the site and the disposition.

The walk passes when no line names anything but an avatar origin under
`img-src`; every line has `disposition: "enforce"`, since neither portal sends
a report-only policy. The log is harder to read than it looks:

- `site` is `invites`, `host` or `vendor` when the document's origin is that
  entry of cire-api's `WEB_ORIGIN`, and `other` for anything else: a document on
  a host outside cire-api's `WEB_ORIGIN`, or a blank document such as the invite
  preview window before it loads (its `documentOrigin` is empty).
- `disposition` is `unknown` when the browser left the field out. `site` still
  tells the modes apart: the guest site reports only, and the portals enforce.
- A line records what a report claims. The collector cannot tell a browser
  from a script, and anyone can POST a report naming a cire origin and
  `enforce`, so confirm a block in DevTools before changing a policy.
- Chrome queues `report-to` reports and sends them in batches, so a report
  arrives some time after the load. Wait a minute or two before calling a
  step clean.
- The collector drops reports past 60 a minute from one IP address and still
  answers 204. Walk at a normal pace. From one request it logs at most 20
  reports, then one `csp report batch truncated` line with the number dropped.
- The collector (`cire/api/src/routes/csp-report.ts`) is public by design:
  browsers send reports without credentials and from other origins, so it has
  no `Origin`, auth or Turnstile gate. It reads at most 16 KB of a body, writes
  nothing to D1, always answers 204, and logs origins and paths with the query
  string cut off.
- The `cire.csp.report` counter is keyed by directive, site and disposition,
  never by blocked origin, and records nothing on workerd until metric export
  is wired ([[cire-workerd]]). Read the logs.

Two kinds of report come from the dev tier only, and neither is a policy gap: a
Cloudflare Web Analytics beacon on the marketing site or a portal (`script-src`,
`static.cloudflareinsights.com`) if Web Analytics is on for a dev host (the guest
site's policy allows that script, [[cire-consent#The visit count]]), and
`script-src-elem` reports for
same-origin chunks once the Access session expires.

Hold production until the walk passes. A merge deploys the dev tier at once;
production waits for a release ([[production-deploy]] §5.5). Do not approve a
release that ships the portal (`cire_host` or `cire_vendor` in its plan, or the cire
stack, which deploys both portals at the release commit) until the
walk passes. On a failed walk, reject that release — or dispatch one with
`surfaces` set to leave the portal out, if the other surfaces must ship — and
revert. Leaving the release waiting instead holds every surface in it, not only
the portal, and holds back the next release behind it.

## Chrome origin trials

Cire uses two Chrome features that are not on by default yet. Each runs on a
token that Chrome checks against the page's origin, sent in an `Origin-Trial`
response header. The tokens are public and first-party, and each feature has
two, both with subdomain matching: one for `cireweddings.com`, which works on
`invite.`, `host.`, `vendor.` and `api.` there, and one for the dev zone
(`DEV_DOMAIN`, `esv.tools`), which works on `invite.cire.` and `host.cire.`
there. Every tier sends both tokens of a feature in one header, separated by a
comma; Chrome uses the one whose origin matches the page and ignores the other.
A new dev zone needs new dev tokens ([[dev-environment#What dev turns on that production does not]]).

| Feature | Used by | Served from | Tokens lapse |
|---|---|---|---|
| `HTMLInCanvas` | the invite envelope ([[cire-envelope]]) | every guest-site SSR response | 2 Mar 2027, both |
| `WebMCP` | the organiser portal's agent tools ([[cire-agent-tools]]) | every organiser-portal path | 30 Mar 2027, both |

**The autofill event is not used.** Chrome's `autofill` event (`AutofillEvent`
trial) fires at `document` just before the browser fills a field, with the
values in `event.autofillValues`. A real autofill gives the guest email box
nothing the browser does not already give it without a token: `input` and
`change` fire on the field after the fill, with the value in place, and
`input.matches(":autofill")` is already true inside the `input` handler. A page
can read that in every Chrome, with no trial and no token.

*Measured 2026-11-12 — headed Chromium 156.0.8078.4 under Playwright, a real fill through the DevTools `Autofill.trigger` command on a lone `<input type="email" autocomplete="email">`, with and without `--enable-blink-features=AutofillEvent`; with the flag, the `autofill` event fired once at `document` with an empty `field.value`; in both runs `input` and `change` then fired on the field with the value set and `:autofill` true.*

The strings, a decoder and the renewal window are in
`cire/build-tools/src/origin-trial.ts` (`@cire/build-tools/origin-trial`, pure,
so the guest Worker imports it), as `htmlInCanvas`, `htmlInCanvasDev`, `webmcp`
and `webmcpDev`. The guest site adds its two tokens in `securityHeaders()`
(`cire/invites/src/lib/security-headers.ts`), as one comma-separated header,
SSR-only like `X-Robots-Tag`, so the prerendered legal pages do not enable it.
The portal is a static build, so its tokens are two `Origin-Trial` lines in
`cire/host/public/_headers`, which Cloudflare joins into one header with a comma;
they are second copies of the strings, and its test compares them with the
module's. The vendor portal and the marketing site carry none.

**Renewal.** `cire/build-tools/tests/origin-trial.test.ts` fails once a token is
within 14 days of its expiry, so a pull request goes red with time to act; it
also checks each token's Chrome signature, origin and feature, and that none is
third-party. Register the origin again for the feature on the Chrome
origin-trials site (Match subdomains on, third-party off), replace the string in
`origin-trial.ts` (and, for a WebMCP token, its line in the host `_headers`), and
move the expiry date in that test and in the table above. A trial can also end before its token
does, so a page tests for a feature before it uses it. The envelope does:
`"requestPaint" in HTMLCanvasElement.prototype`
(`cire/envelope/src/boot.ts`). The WebMCP code must do the same.

**What a token cannot prove.** Chrome checks the token against the page's
origin, so no local test shows a feature turned on. The check is in stable
Chrome with no flags, from the console of the page that uses it: on the dev
tier after the merge deploys it, and on production after a release. On a guest
invite, `"requestPaint" in HTMLCanvasElement.prototype` is `true`. On any page,
DevTools → Application → Frames → `top` lists the page's origin trials and
whether Chrome accepted each token.

## Links to a site's own pages

Link every page of a cire site by the address it is served at, with its
trailing slash: `/privacy/`, `/privacy/guests/`, `/terms/`, `/login/?returnTo=…`,
`${vendorPortalOrigin}/claim/?token=…`. Astro builds each page as
`<dir>/index.html` (its default `build.format: "directory"`), and the sites'
Workers serve their assets with `htmlHandling: "auto-trailing-slash"`
(`cire/infra/src/declaration.ts`), which answers the slash-less address with a
307 to the slash form; Pages answers it with a 308. A slash-less link therefore
costs every click a redirect, and tells a search engine the address is a
temporary one. The owner accepted the 307 for addresses typed or linked from
elsewhere, on the condition that cire's own links use the slash form
(englishstreetventures/osn#1988).

The rule covers every link cire's code writes: an `href` on a site, a
`location.href` or `history.replaceState` in a portal, a URL cire-api puts in an
email or a sign-in redirect. A comparison against a page's path takes the
page with any trailing slashes, since the dev server answers both forms, as a
start-anchored pattern: `/^\/login\/*$/.test(pathname)`. The anchor reads a
run of slashes in the address once, however long, and the bundle holds no
quoted slash-less path for the guard below to flag. Text a person reads, such as
"cireweddings.com/privacy", stays as it is.

[`scripts/check-directory-links.ts`](../../scripts/check-directory-links.ts)
holds the sites to it. After the build, it lists every directory page of
cire landing, host, vendor and the guest site, then reads each site's HTML and
JavaScript (the guest site's server chunks too) for a link that names one
without its slash, in any form the minified output takes: a quoted or unquoted
`href`, a template literal opening on an origin variable, an absolute URL on a
cire host. It fails on a site whose scan finds no slash-form link at all, so a
scan that stops reading the build cannot pass. CI's Build & Test job runs it
after the build; locally, `bun run scripts/check-directory-links.ts` after
`bun run build`.

## Guest-site SSR bundle size

This guard is `scripts/guard-bundle-size.sh` (repo root, `worker` mode for
this app), shared with a `static`-mode measurement for the five non-SSR Astro
apps. The
cross-app mechanism — where it runs, why it runs twice, every app's current
threshold — lives in [[bundle-size-guards]]. What stays here is what is
genuinely cire/invites-only: WHY its bundle is shaped the way it is.

This is the size of the Worker, which no guest downloads. What a guest's phone
fetches is held by `scripts/guard-first-load.ts`, and a basic invite over 14 KB
to first paint or 150 KB of first load fails CI
([[bundle-size-guards#`scripts/guard-first-load.ts` — what a page downloads first]]).
The two pull apart: an invite's first-paint CSS is written into its HTML
([[cire-invite-designs#First paint]]), which makes the Worker bigger so the
guest's first screen can come sooner.

In `worker` mode the script sums the gzip size of each file under
`cire/invites/dist/server` on its own, because `no_bundle: true` ships each
chunk as its own module. It leaves out only the adapter's top-level
`wrangler.json` and real source maps — a `.map` beside the chunk it is named
after that parses as a source map. Any other `.map`-named file is counted, so
the total can run above what wrangler uploads but never below it. A total
over the app's budget is a warning, not a failure ([[bundle-size-guards]]).
The budget is in two parts, the code every frame shares and one frame's own
chunks, and a frame with no chunk of its own fails the build
([[bundle-size-guards#`cire/invites` is counted by frame]]).
It prints the source maps' own total beside it, and fails when modules and
maps together pass Workers Free's 3 MiB, since both uploads send the maps. It
fails if a source map turns up under `dist/client`, which is served publicly
as Static Assets: a `.map` file, or a script or stylesheet carrying an inline
`sourceMappingURL=data:` map. See the source-map warning below.

`cire/invites/package.json`'s `build` script chains it on
(`… && ../../scripts/guard-bundle-size.sh .`), so it fires wherever the build
actually executes: the by-hand deploy above, and any local build. `ci.yml` and
both deploy workflows (dev in `deploy.yml`'s cire stack job, production in `production-release.yml`) also invoke it as their own step ([[bundle-size-guards]]
has the reason — a Turborepo cache replay of `build` never runs the chained
script). The mode and threshold are no longer arguments anywhere — every
caller looks its app up by name in `scripts/bundle-size-budgets.txt`, the one
place a re-baseline touches. See that file's own comment for the exact steps.

The headroom is deliberately smaller than the mistake the guard exists to
catch, and that is the part worth getting right. `motion`, the library that
first set it, cost **21261 bytes gzip in the minified build**
([[bundle-size-guards]] has how that was measured and a check you can
re-run). A threshold set to "measured plus
one motion" would put a fresh library of exactly that class *under* the line,
which is how the first version of this number went wrong: it carried 47657
bytes, motion's cost back when the build was unminified. The arithmetic is
spelled out in the comment above `threshold=` so the next reader can check it
without rebuilding.

Four choices keep the bundle small. The first three took it from 285 KB to
163 KB gzip; the fourth keeps 47028 B of Solid 2's server runtime out:

- **Sessions off.** Astro's session config accepts `session: false`
  (`astro/dist/core/session/config.js`), and `@astrojs/cloudflare`'s
  KV-binding auto-provisioning is gated on that same literal
  (`@astrojs/cloudflare/dist/index.js`, `if (session !== false && ...)`), so
  turning sessions off entirely — rather than pinning the in-memory driver —
  drops the session runtime and `unstorage` from `dist/server` with no KV
  binding required. Safe here because the guest site never reads or writes
  `Astro.session`.
- **SSR minification.** `vite: { build: { minify: true } }` in
  `astro.config.mjs` does nothing for the server build: Astro's
  `createViteBuildConfig` (`astro/dist/core/build/vite-build-config.js`)
  spreads the user's `vite.build` and then hard-sets `minify: false`
  afterward for build-performance reasons, and separately replaces the `ssr`
  environment's whole `build` key, dropping any environment-scoped
  `minify` too. The fix is a small inline Astro integration hooking
  `astro:build:setup`, which Astro runs once (`target: "server"`) after that
  config exists, and whose `updateConfig` merges on top of it — the `prerender`
  and `ssr` environments inherit the resulting top-level `minify: true`; the
  `client` environment doesn't, because its own `minify` is set independently,
  so the client bundle is unaffected. The minifier under this Astro (Vite 8 /
  rolldown-vite) is OXC — pass `minify: true`, not `"esbuild"`.
- **Source maps, server-side only.** Minifying the server build means a
  production Worker exception no longer names a real source line, so this ships
  with `sourcemap: true` set **through the same `astro:build:setup` hook** as
  `minify`, plus `upload_source_maps: true` in `cire/invites/wrangler.jsonc` —
  the adapter never sets that key itself, so it has to come from the checked-in
  config the generated `dist/server/wrangler.json` extends. No deploy reads that
  file: on both tiers the cire stack stages `dist/server` and uploads each
  module's map as Wrangler's `upload_source_maps` sends it
  ([[infrastructure-as-code#Bundling and the module registry]]).

  > [!warning] Never set `sourcemap` as a plain `vite.build` value here.
  > Unlike `minify`, it is not overridden — it reaches the top level *and* the
  > client environment reads it
  > (`astro/dist/core/build/vite-build-config.js:135`), so the client build
  > emits `dist/client/_astro/*.js.map` too. `dist/client` is this Worker's
  > Static Assets directory (the adapter writes
  > `"assets": { "directory": "../client" }` into the generated wrangler
  > config) and Cloudflare serves everything in it verbatim, so those maps
  > publish the guest site's unminified source at `/_astro/<chunk>.js.map` to
  > anyone who asks. `guard-bundle-size.sh` fails the build if a source map
  > appears under `dist/client`, as a `.map` file or inlined into a script or
  > stylesheet.
- **Solid's server-component runtime stubbed.** `@astrojs/solid-js-renderer`'s
  server entry imports `@solidjs/web/frames` and
  `@solidjs/web/server-functions` with `import()` behind a flag it reads at
  run time, off here because `solidJs()` is given no `serverFunctions`. The
  bundler cannot see the flag, so both, and the `seroval` chunks they load,
  would ship in `dist/server` and never run. `stubSolidServerComponents`, a
  Vite plugin in
  [`src/lib/stub-solid-server-components.ts`](../../cire/invites/src/lib/stub-solid-server-components.ts)
  that `astro.config.mjs` adds to `vite.plugins`, resolves the renderer's
  import of either to a module that throws; the renderer catches that and
  renders without server components. Any other importer gets the real
  module. The client build is the same byte for byte. `build` then runs
  [`scripts/guard-no-server-components-in-server.sh`](../../cire/invites/scripts/guard-no-server-components-in-server.sh),
  which fails when `dist/server` lacks the stub's message or holds
  `solid.frames.shell` or `Cannot call server function outside of a
  request`, strings only the two real modules carry. Remove the plugin and
  the guard together before turning server components on, or when a
  renderer upgrade stops importing the two modules, which the guard reports
  as a missing stub.

  *Measured 2026-12-09 — `bun run --cwd cire/invites build` with and without
  the plugin, reading the total `guard-bundle-size.sh` prints: 279892 B
  without, 232864 B with ([[bundle-size-guards#Every Astro app raised for Solid 2]]).*
- **`zod` stays.** Traced to Astro's own actions request handler
  (`actions/handler.js` → `actions/runtime/server.js`, top-level
  `import * as z from "zod/v4/core"`), which `core/routing/handler.js` calls
  on every non-prerendered request whether or not the app defines any
  actions (`src/actions` doesn't exist here). There's no app-level config to
  skip that code path, so it is not stubbed — it's a real, reachable Astro core
  dependency, not dead weight from an unreachable path.

Two other settings in `cire/invites/astro.config.mjs` matter. The image service is `passthrough`: cire-api transforms invite images through its Cloudflare Images binding, so Astro's image handling stays inert and this Worker needs no Images binding. `vite.optimizeDeps` lists the SSR dev dependencies and the envelope scene's: a dependency Vite finds on the first request makes it re-optimise and reload, the runner then imports a chunk the optimiser has just deleted, and `astro dev` exits, or the envelope reloads half-open.

## Related

- [[cire]] — what cire is, its packages, data model and deployment
- [[cire-auth]] — the two-system auth contract and the role matrix
- [[cire-workerd]] — what cire's observability does differently on workerd
- [[cire-platform-plan]] — where the product is going
- [[frontend-patterns]] — the Solid/Motion/Tailwind gotchas cire found the hard way
