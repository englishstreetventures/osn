# @zap/db

## 0.9.3

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @shared/db-utils@0.16.6

## 0.9.2

### Patch Changes

- @shared/db-utils@0.16.5

## 0.9.1

### Patch Changes

- Updated dependencies [7ea04fa]
  - @shared/db-utils@0.16.4

## 0.9.0

### Minor Changes

- 5d624f4: Anyone in a vendor's organisation can read a couple's enquiry, answer it and send a quote under their own name; only its admins can claim a listing or change it. An enquiry to a listing an organisation owns opens a conversation as it is sent, unless the organisation's plan sends enquiries by email. One the messaging service does not take is kept for a daily run to deliver.

  While a couple's first message waits, a line stands in place of the reply box: it says that we have emailed the message and they can write again once the vendor joins, when an email to an unclaimed listing went, and otherwise that the message has not reached the vendor yet. A vendor reads when an enquiry is still opening or goes out by email. The couple see the name of whoever writes for the vendor, and colleagues see each other's names; someone on the reader's own side with no name shows as "Your co-host" or "A colleague".

  A message sent again after a failure is kept once, and a quote replaces only the price its sender had seen. A message holds up to 8,000 characters. When the person who started a conversation deletes their account before anyone else has written in it, both sides see that it has ended.

  The claim page says what failed when a claim does not go through or the invite cannot be opened, and keeps the invite so it can be tried again. The email about a new enquiry to a listing an organisation owns links to the vendor's Enquiries page. The hosts' and vendors' privacy notices say who at a vendor sees and answers an enquiry.

## 0.8.6

### Patch Changes

- Updated dependencies [9e04756]
- Updated dependencies [53e845b]
- Updated dependencies [d5ea041]
  - @shared/db-utils@0.16.3

## 0.8.5

### Patch Changes

- 341325e: Run the unit tests of these packages with `bun test` instead of Vitest. A lint rule reports a test file or a `describe` that holds no test, which `bun test` passes.
- Updated dependencies [341325e]
  - @shared/db-utils@0.16.2

## 0.8.4

### Patch Changes

- @shared/db-utils@0.16.1

## 0.8.3

### Patch Changes

- Updated dependencies [76d47c6]
  - @shared/db-utils@0.16.0

## 0.8.2

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @shared/db-utils@0.15.4

## 0.8.1

### Patch Changes

- Updated dependencies [6437210]
  - @shared/db-utils@0.15.3

## 0.8.0

### Minor Changes

- 9c5eccf: Store Zap inbound ARC service keys in D1 (`service_accounts`, `service_account_keys`) with a bounded per-isolate LRU verification cache, cross-isolate revocation, per-IP rate limiting on internal service-key management endpoints, and constant-time secret verification with a 32-character minimum in non-local tiers. Require Turnstile verification on OSN recovery-code and authenticator recovery completion endpoints, forward `turnstileToken` from `@osn/client` and `@osn/auth-ui`, and update the Turnstile lab stories and browser tests.

## 0.7.16

### Patch Changes

- 4924f5b: Move drizzle-orm and drizzle-kit to 1.0.0-rc.6 and carry the query-error redaction patch forward. Integer `sql` select fields now decode with `.mapWith(Number)`, or drizzle's `count()`, so bun:sqlite returns numbers as D1 does.
- Updated dependencies [4924f5b]
  - @shared/db-utils@0.15.2

## 0.7.15

### Patch Changes

- 358527e: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [b7848e3]
  - @shared/db-utils@0.15.1

## 0.7.14

### Patch Changes

- Updated dependencies [ff2d5cc]
  - @shared/db-utils@0.15.0

## 0.7.13

### Patch Changes

- Updated dependencies [bffe977]
  - @shared/db-utils@0.14.1

## 0.7.12

### Patch Changes

- Updated dependencies [9c34059]
  - @shared/db-utils@0.14.0

## 0.7.11

### Patch Changes

- Updated dependencies [8c83c61]
  - @shared/db-utils@0.13.0

## 0.7.10

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @shared/db-utils@0.12.1

## 0.7.9

### Patch Changes

- Updated dependencies [3615bbc]
  - @shared/db-utils@0.12.0

## 0.7.8

### Patch Changes

- Updated dependencies [164012f]
  - @shared/db-utils@0.11.2

## 0.7.7

### Patch Changes

- 632d717: Dependency bumps past their waiting period: `effect` and the `@effect/*`
  packages 4.1.7, `astro` 7.4.12, `@astrojs/cloudflare` 14.4.9,
  `@astrojs/solid-js` 7.1.6, `vite` 8.3.8, `vitest` and the `@vitest/*` packages 5.1.0, `wrangler` 4.160.0,
  `@cloudflare/vite-plugin` 1.69.1, `@cloudflare/workers-types` 5.20261128.1,
  `oxlint` and `@oxlint/plugins` 1.94.0, `@growthbook/growthbook` 2.0.0,
  `@shadcn/lint` 0.2.5, `lefthook` 2.2.4, `turbo` 2.11.13, `lucide-solid` 1.73.0, `portless` 0.18.0 and `jose` 6.2.18.

  `vite`, `@cloudflare/vite-plugin`, `@cloudflare/workers-types`,
  `@effect/platform-node-shared` and `@effect/sql-d1` are now declared by the
  workspaces that use them, not pinned by root `overrides`. Each still resolves
  to a single copy.

  `@solidjs/start` stays on 2.1.0. 2.2 depends on `seroval ^1.8.0`, while
  `solid-js` 1.9 depends on `~1.6.11`, so the root `seroval` override still keeps
  one copy.

  `astro` stops at 7.4.12: 7.4.13's dev toolbar calls
  `performance.addEventListener` as it loads, which throws under Playwright's
  fake clock in the E2E flows. `playwright` and `@playwright/test` stay on
  1.64.1: the Chromium 159 that 1.65 drives loses the page in the `cire/host`
  profile-menu cross-fade browser test.

  `mime` stays on 4.0.7 in `@shared/infra`: the asset-upload patch must type
  files exactly as the `mime` 4.0.7 bundled into Wrangler does.

  `cross-spawn` moves to 7.1.0 in the lockfile, which fixes a critical command
  injection advisory on Windows. It is reached only through Stryker (`execa`),
  and `execa`'s `^7.0.6` range already admits 7.1.0.

- Updated dependencies [632d717]
  - @shared/db-utils@0.11.1

## 0.7.6

### Patch Changes

- Updated dependencies [4b6fa55]
  - @shared/db-utils@0.11.0

## 0.7.5

### Patch Changes

- Updated dependencies [a7432cd]
  - @shared/db-utils@0.10.1

## 0.7.4

### Patch Changes

- Updated dependencies [89d6af2]
  - @shared/db-utils@0.10.0

## 0.7.3

### Patch Changes

- Updated dependencies [adec70d]
  - @shared/db-utils@0.9.5

## 0.7.2

### Patch Changes

- f040da3: Tests only: cases that a kept sibling already fails on are removed, each checked by breaking the source and watching both fail. Toast and dev-urls gain one case each, and four Toaster cases move to fake timers so they can fail on what they name.

## 0.7.1

### Patch Changes

- 5347e06: Dependency bumps that cleared the waiting rules on 2026-11-15: `effect` and the
  `@effect/*` packages 4.1.4 (with the root overrides for `@effect/sql-d1` and
  `@effect/platform-node-shared`), `astro` 7.4.11, `@astrojs/solid-js` 7.1.5,
  `@astrojs/cloudflare` 14.4.7, `@elysiajs/openapi` 1.4.17 (escapes OpenAPI
  values in the Swagger UI and Scalar pages), `@opentelemetry/*` 2.12.1 and
  0.223.1, `jose` 6.2.17, `turbo` 2.11.11, `portless` 0.15.13, `nitro`
  3.0.261103-rc, `@solidjs/start` 2.1.0, `wrangler` 4.156.1 (with the root override of `@cloudflare/vite-plugin` raised to 1.67.0, the release that pins that Wrangler, so the tree carries one Wrangler), `oxlint` and
  `@oxlint/plugins` 1.90.0, `lucide-solid` 1.66.0, `@shadcn/lint` 0.2.3, and
  `three` and `@types/three` 0.187.0.

  Effect's tracers now leave a successful span's status Unset rather than Ok.

  `mime` stays on 4.0.7 in `@shared/infra`: Wrangler 4.156.1 still bundles 4.0.7,
  and the asset upload types every file the way that copy does.

  `@shared/db-utils`: `@effect/sql-d1` 4.1.3 stopped making a D1 client a subtype of `SqlClient`, so `commitEffectWrites` takes a handle whose `$client` is either.

- Updated dependencies [5347e06]
  - @shared/db-utils@0.9.4

## 0.7.0

### Minor Changes

- 582649a: Pulse and Zap take part in account deletion. Pulse's preview lists the upcoming events a person hosts, one action per series and per other event (one for all past 100), with the 14-day cancellation as the default; its erasure takes the answers and `deleteEverything`, keeps a cancelled event 14 days for its guests or deletes it, deletes the person's series and web sessions, and answers what it kept. `POST /internal/account-sessions/revoke` ends a person's Pulse web sessions. Zap's preview lists nothing; its erasure removes the person's memberships, deletes a chat left with no one, replaces their sender id on what stays with a deletion sentinel and wipes the body of a plain-text message they wrote, recording each account in `zap_account_purges`. Each erasure checks state as each write runs and answers a call that overlaps another with the same kept list; the preview and session-end bodies carry no account id, and the erasure body no email address. Both verify osn-api's ARC tokens against the keys osn-api publishes, treating an `INTERNAL_SERVICE_SECRET` under 32 characters as absent; Pulse's key registry and register-service routes are gone, and Zap's registry refuses keys for osn-api.

## 0.6.19

### Patch Changes

- 6e75a5f: Alchemy is the migrator of every production database. `flattenMigrations()` writes production's extra files (refusing placeholders for archived names, and the freeze of Wrangler's `d1_migrations`) and `migrationFiles()` lists them; `retainedD1Props()` names the `__alchemy_migrations` table; `read:live` reads each migrated database's ledger through D1's `/query`, keeping counts only, and the plan guard refuses a ledger Alchemy could not convert or would replay from, and a frozen ledger whose trigger is gone (`readLedger()`, `countLedger()`, `judgeLedger()`). The musubi and zap stacks declare `osn-db-prod` and `zap-db-prod` with their migrations, and `migrate:production` deploys each database alone before the release's deploy. The `[env.production]` D1 blocks of `osn/api` and `zap/api` name no `migrations_dir`, and `osn/db` and `zap/db` drop `db:migrate:prod`. `bun run --cwd shared/infra test:d1` proves the conversion on local copies of each database.

## 0.6.18

### Patch Changes

- 73043c4: The identity database refuses an organisation member role other than `admin` or `member`. A migration adds two triggers, one on insert and one on update, and stops without changing anything if a stored row already holds another role; its header gives the recovery. `@osn/db/testing` adds the same triggers to every test database, and `db:push` adds them to the local database after `drizzle-kit push`. `@osn/api` gains a Miniflare D1 test of the refusals over the real migration chain. The pulse and zap lockstep tests name their own package in a comment.

## 0.6.17

### Patch Changes

- c687234: Every workspace that uses Effect runs `effect` 4.1.2, with `@effect/platform-bun`,
  `@effect/platform-node`, `@effect/sql-d1`, `@effect/opentelemetry` and
  `@effect/vitest` at 4.1.2 and the root overrides for
  `@effect/platform-node-shared` and `@effect/sql-d1` with them. The stacks run
  `alchemy` and `@alchemy.run/cloudflare` 2.0.0-beta.85, which loads on Effect
  4.1 unpatched; the provider's patch, carried to beta.85, keeps the D1 import
  the stacks ran on beta.84 and the content types Wrangler uploads assets with.
  beta.85 deploys state store version 8, which beta.84 cannot use, so a tier's
  store cannot go back once it is upgraded.

  The production plan guard reads beta.85's console lines
  (`[hh:mm:ss.mmm] INFO: …`), and `messageOf()` reads no logfmt record.
  `@shared/infra`'s tests hold the AWS SDK the provider installs,
  `@distilled.cloud/aws`, to listing and aborting an R2 bucket's multipart
  uploads, and run both under Bun. `RETIRED_STAGING_HOSTS` is gone from
  `@shared/infra`, and `domainRefusals()` takes `(changes, unflip)`: a site's
  Worker gives up only its current spare host without an `unflip` naming the
  site.

- Updated dependencies [c687234]
  - @shared/db-utils@0.9.3

## 0.6.16

### Patch Changes

- 6dbdb99: Drop dependencies no file imports (`motion`, `jose`, `@solidjs/meta`, `@solidjs/testing-library`, `@shared/design-tokens`, `@effect/vitest`, `@opentelemetry/exporter-logs-otlp-http`, and the direct `@vitest/browser` that `@vitest/browser-playwright` already brings in), and stop exporting shared symbols used only inside their own file. No behaviour changes.

## 0.6.15

### Patch Changes

- ef3d36d: Dependency bumps within the caution window: `effect`, `@effect/platform-bun`,
  `@effect/platform-node`, `@effect/sql-d1` and `@effect/opentelemetry` 4.0.7
  (with the matching root overrides for `@effect/platform-node-shared`,
  `@effect/sql-d1` and `@effect/sql-sqlite-do`), `jose` 6.2.14, `astro` 7.4.4,
  `@astrojs/solid-js` 7.1.0, `@opentelemetry/*` 0.223.0 and 2.12.0,
  `@growthbook/growthbook` 1.8.0, `@solidjs/start` 2.0.6, `cropperjs` 2.3.1,
  `lucide-solid` 1.59.0, `motion` 13.5.1, `vitest` and the `@vitest/*` packages
  5.0.5 (which clears the moderate dev-server file-read advisory). The root
  overrides for `@opentelemetry/core` (`^2.12.0`) and `seroval` (`~1.6.11`, which
  clears two moderate serialisation advisories) rise with them. `wrangler` stays on 4.149.0, which
  `@cloudflare/vite-plugin` pins exactly. `solid-js` stays on 1.9.15 (see the cire
  changeset for why).
- Updated dependencies [ef3d36d]
  - @shared/db-utils@0.9.2

## 0.6.14

### Patch Changes

- Updated dependencies [e54a834]
  - @shared/db-utils@0.9.1

## 0.6.13

### Patch Changes

- Updated dependencies [5bf9d31]
  - @shared/db-utils@0.9.0

## 0.6.12

### Patch Changes

- 75ebdfb: Move the monorepo's drizzle-orm from 1.0.0-rc.4 to 1.0.0-rc.5 and drizzle-kit to
  1.0.0-rc.5 in the db packages. The repository patch that keeps bound values out
  of drizzle's errors and logs is ported to rc.5 and now also drops `params` from
  the Effect query error's JSON.
- Updated dependencies [75ebdfb]
  - @shared/db-utils@0.8.3

## 0.6.11

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @shared/db-utils@0.8.2

## 0.6.10

### Patch Changes

- 961a09e: The dev tier is built in its own Cloudflare account by three new Alchemy stacks here and the cire stack, deployed from `deploy.yml`.

  - `@shared/infra`: every dev host derived from one `DEV_DOMAIN`, a guard that refuses a stack run against the wrong account or with a `.env` file Bun would load, a migrations flattener, prebuilt Workers with assets and sites with an entry module, seed imports, the stack-to-Worker map, `plainVars` for the names a tier holds as plain vars while another holds them as secrets, the `dev-hosts` and `plan-summary` commands, a check that refuses a prebuilt site not built for the stage's hosts, and on dev a `requireSecrets` refusal of a live Stripe key or a short dev sign-in secret. `secrets:check-github` also requires the secrets only workflows read (`WORKFLOW_SECRETS`: on dev `ASTRO_KEY` and the Access service token) and, on dev, the read-only account token. `token:check` takes `--tier`, and on dev also refuses a token that can act on another account's zone, a production zone, or no `DEV_DOMAIN` zone.
  - `@musubi/infra` (osn-api, its database and seed, musubi social, musubi landing), `@zap/infra` (zap-api and its first dev database) and `@pulse/infra` (pulse landing): the stacks, with version preview URLs off on every Worker.
  - `@pulse/landing`: `/api/geo` moves into one handler shared by the Pages Function and a new Worker entry, which serves it on dev beside the assets.
  - `@osn/api`, `@osn/db`, `@zap/api`, `@zap/db`: the old dev tier's Wrangler deploy and migration paths are gone (`[env.dev]` in `osn/api/wrangler.toml`, `db:migrate:dev`, zap-api's `deploy:dev`). Production configs are unchanged.

## 0.6.9

### Patch Changes

- 569c73b: Dependency maintenance. The `effect` family moves from 4.0.3 to 4.0.5, a
  patch release. Audit fixes take `fast-uri` to 3.1.8, `http-cache-semantics` to
  4.3.0 and `smol-toml` to 1.9.0, and `valibot` is overridden to ^1.4.2 so the
  `@prisma/dev` tree stops pinning 1.2.0. No runtime API changes are expected
  from these bumps; the repo's typecheck and test suites pass, apart from three
  `cire/host` component tests that also fail on the base branch.
- Updated dependencies [569c73b]
  - @shared/db-utils@0.8.1

## 0.6.8

### Patch Changes

- 130d873: Move to drizzle-orm and drizzle-kit 1.0.0-rc.4, and make a database migration
  one flat timestamped file.

  `@shared/db-utils`: `Db` is `SQLiteAsyncDatabase<"sync" | "async", unknown>` and
  takes no schema type; `createDrizzleClient`, `createD1Db`, `makeDbLive` and
  `makeD1DbLive` no longer take a schema. `driverErrorText` reads a failed
  query's reason through its whole `cause` chain, since drizzle 1.0 wraps a
  failed statement in `DrizzleQueryError` on bun:sqlite as on D1.

  `@osn/api`: the handle and email races read the database's reason through
  `driverErrorText`, so a handle taken in a race answers "Handle already taken"
  on D1 instead of a database error.

  `@osn/db`, `@pulse/db`, `@zap/db`: `db:generate --name <snake_case>` writes the
  next migration as `drizzle/<YYYYMMDDHHMMSS>_<name>.sql`; `db:migrate` runs it
  too. `drizzle/meta/` is gone. `@osn/db` declares `users.handle` unique through
  the `users_handle_unique` index the database already holds.

- Updated dependencies [130d873]
  - @shared/db-utils@0.8.0

## 0.6.7

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

- Updated dependencies [fa0f54a]
  - @shared/db-utils@0.7.6

## 0.6.6

### Patch Changes

- ddece0f: Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.
- Updated dependencies [ddece0f]
  - @shared/db-utils@0.7.5

## 0.6.5

### Patch Changes

- 7dc62af: Update Wrangler across Worker and D1 workspaces. Enable unredacted native traces in local and dev Worker tiers, and configure query-string redaction while production and staging trace rollout is gated on live URL checks.

## 0.6.4

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.
- Updated dependencies [6b5f538]
  - @shared/db-utils@0.7.4

## 0.6.3

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.
- Updated dependencies [7f0b645]
  - @shared/db-utils@0.7.3

## 0.6.2

### Patch Changes

- Updated dependencies [0a37a96]
  - @shared/db-utils@0.7.2

## 0.6.1

### Patch Changes

- Updated dependencies [6474854]
  - @shared/db-utils@0.7.1

## 0.6.0

### Minor Changes

- d3af349: Move every Effect dependency to 4.0.0-rc.112 and convert the service keys.

  `effect`, `@effect/vitest` and `@effect/opentelemetry` are pinned to one exact
  version, because v4 releases the ecosystem under a single version number and is
  still pre-GA — a caret range would let an install move the target mid-migration.
  `@effect/platform` is dropped: v4 merged it into core, and nothing here imported
  it.

  `Context.Tag` no longer exists. Class declarations become
  `Context.Service<Self, Shape>()(id)` — note the argument order flips — and the
  `Context.Tag<any, A>` parameter types in `@shared/db-utils` become
  `Context.Key<any, A>`. Every service identifier string is unchanged, since those
  are the runtime lookup keys. Call sites are untouched: a v4 service key still
  extends `Effect`, so `yield* Db` works as before.

  This is the first phase of the Effect v4 migration and does not stand alone —
  the tree does not type-check until the `Schema` work lands.

### Patch Changes

- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
  - @shared/db-utils@0.7.0

## 0.5.14

### Patch Changes

- Updated dependencies [613c916]
  - @shared/db-utils@0.6.6

## 0.5.13

### Patch Changes

- 0312c9e: Take @cloudflare/workers-types 5.20260830.1 (from 4.20260702.1). This also fixes a peer range nobody had noticed: wrangler 4.127.1 declares an optional peer on `@cloudflare/workers-types` `^5.20260722.1`, which the old `^4.20260702.1` pin did not satisfy. Types only, no runtime change.
- d96da64: Clear six new high advisories and refresh a lockfile that had drifted behind its own ranges.

  `fast-uri` 3.1.5 → 3.1.7. Four high advisories against 3.1.5 landed on 2026-09-02 (GHSA-5jgf-p345-68v8, GHSA-f65p-4m7j-42xc, GHSA-fph4-wmhf-6fwf, GHSA-jqff-g426-hqxp — two SSRF, two host confusion) and the pre-push `bun audit` gate went red. Taking 3.1.6, which is what those four advisories name as fixed, would have left two more: 3.1.7 also fixes GHSA-qw65-cvwx-89v3 (authority injection via an unvalidated port in `serialize()`) and GHSA-58mr-gqgx-xq4g (host confusion via unbalanced IP-literal brackets), neither of which is in the public advisory database yet, so no audit tool reports them. Reachability is the Astro language server only — `ajv` appears once in the lockfile, under `@astrojs/check`, and no deployed Worker or shipped bundle contains it. `smol-toml` 1.6.1 → 1.8.0 is the same shape: 1.7.1 carries the fix for GHSA-7w5x-hrqm-74c2, also absent from the database.

  The rest is lockfile lag. The dependency sweep in this stack raised every declared range, but `bun.lock` stayed behind versions those ranges already admitted: `esbuild` 0.28.2, `postcss` 8.5.26, `picomatch` 4.0.7, `sharp` 0.35.4 (libvips 1.3.3), `js-yaml` 4.3.2, `ws` 8.21.3, `devalue` 5.9.2, `happy-dom` 20.12.2, `@cloudflare/workers-types` 5.20260903.1. Two are worth knowing about rather than just taking: `ws` 8.21.1 **lowers the `maxBufferedChunks` and `maxFragments` defaults** and counts empty fragments toward the limit, which is a behaviour change inside a patch and touches Zap's WebSocket surface; `picomatch` 4.0.5–4.0.7 are all matching-semantics fixes, so glob-driven config can shift.

  `astro` 7.2.9 → 7.2.10 is the one with deployed consequences. It fixes an SSR manifest placeholder not being replaced when the server build is minified, which caused a runtime `Invalid URL` crash at server boot. It is pinned to 7.2.10 rather than left to float: 7.3.0 and 7.3.1 clear the three-day soak but not the fourteen-day rule for a minor, so they wait.

  Two overrides were correcting themselves in the wrong direction and are fixed here. `undici` was pinned `^7.29.0` while `jsdom` 30 declares `undici ^8.9.0` and `unifont` 0.7.5 declares `^8.0.0` — a floor being used as a ceiling, holding both consumers a whole major below what they were written for and cutting the tree off from undici 8 security fixes. Raised to `^8.9.0` (resolves 8.10.1). Because top-level `miniflare` 4 pins undici at exactly 7.28.0 and the wrangler-nested miniflare 5 alpha pins 7.29.0, this was verified rather than assumed: type check, the full test suite, the Miniflare D1 tier, all four Worker builds, and a real `wrangler dev --local` boot of `osn-api` on workerd, which serves 200 on `/health`, `/.well-known/jwks.json` and `/` with no errors. `postcss` and `picomatch` were likewise below what `vite` 8.2.2 asks for (`^8.5.26` and `^4.0.5`), a floor gap opened by raising vite earlier in this stack.

  Also: the `protobufjs` override matched nothing in the lockfile and is removed, and `bunfig.toml`'s note on the removed `fast-uri` soak exclusion claimed the package "parses URIs on the request path via ajv", which is not true of this tree and would have mispriced exactly the decision this changeset had to make.

  One source change, in `cire/api/tests/index.test.ts`: `@cloudflare/workers-types` 5.20260903.1 makes `recordException` a required member of `Span`, so the test's `StubSpan` gains it, typed off the interface rather than restated so the next daily types release cannot drift it.

- 01437b3: Take better-sqlite3 13.0.3 (from 12.11.1) and @types/better-sqlite3 9.6.0 (from 7.6.13). Nothing in `src/` imports either — the real consumer is drizzle-kit, which resolves better-sqlite3 dynamically to back `db:migrate`, `db:push`, `db:studio` and `db:reset`. Verified by running `drizzle-kit generate` against 13.0.3 in all three packages. The two packages move together because the type definitions had drifted two majors behind the runtime.
- 00ed19f: Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to. Runtime: effect 3.22.1, elysia 1.4.30, @effect/platform 0.97.1, solid-js 1.9.15, @solidjs/router 0.16.3, @solidjs/start 2.0.4, @kobalte/core 0.13.13, motion 12.43.0, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, @simplewebauthn/server 13.3.3, @upstash/redis 1.38.3, @growthbook/growthbook 1.7.0, cropperjs 2.2.0. Tooling and types: vite 8.2.2, vitest 4.1.11 (with @vitest/browser, @vitest/browser-playwright and @vitest/coverage-istanbul), wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0, turbo 2.10.12, lefthook 2.1.12, portless 0.15.6, @types/leaflet 1.9.22, @types/three 0.185.4.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

  Two consequences of the wrangler bump that the version list does not show, recorded here so they are accepted rather than discovered. Wrangler 4.127.1 nests `miniflare@5.20260828.0-alpha` — an alpha build of the local Workers runtime — under both itself and `@cloudflare/vite-plugin`, so `wrangler dev` and the vite plugin now run on a prerelease. The top-level `miniflare` stays stable at 4.20260730.0, so the `test:d1` tier is untouched. The three-day `minimumReleaseAge` soak still applies to the alpha and `minimumReleaseAgeExcludes` is empty, so nothing here skips the gate. Separately, raising `vite` to 8.2.2 raises what vite requires: it now asks for `postcss ^8.5.26` and `picomatch ^4.0.5`, both above the floors the root overrides pin. Those floors are corrected in a later PR in this stack rather than here, because they need a lockfile refresh.

- Updated dependencies [0312c9e]
- Updated dependencies [d96da64]
- Updated dependencies [00ed19f]
  - @shared/db-utils@0.6.5

## 0.5.12

### Patch Changes

- 5c51a23: Enforce foreign keys on `bun:sqlite`, and fix the two erasure bugs that were hiding behind it.

  SQLite defaults `PRAGMA foreign_keys` to **OFF** while D1 enforces them, so every local run and every test accepted writes production rejects. The cheap, fast environment was the permissive one, which is the worst way round: a statement that orphans a row, or deletes a parent before its children, passed the whole suite and would have failed on deploy.

  Turning it on found `hardDeleteAccount` broken in two ways, both of which would make GDPR Art. 17 erasure throw rather than complete. It deletes the `accounts` row while deliberately keeping `security_events` and `email_changes` under Art. 6(1)(c) — but both declared a foreign key to `accounts`, so a column documented to outlive its parent referenced it. Those two constraints are dropped. It also deleted `users` before the `oauth_consents` and `oauth_authorization_codes` rows that carry a `profile_id` referencing them; those deletes now run first.

  `dev-login`'s provisioning batch declared itself infallible through `Effect.promise` while being a chain of inserts that reference rows an earlier `onConflictDoNothing` may have skipped. With foreign keys on, that arrived as a defect and escaped the route's own error handling, answering 400 where the contract says 500 `provisioning_failed`.

- Updated dependencies [5c51a23]
  - @shared/db-utils@0.6.4

## 0.5.11

### Patch Changes

- 673ca2b: Enforce the chat class on every public chat operation, and finish the returned-row conversion.

  Four public operations never checked `chats.class`. `sendMessage` let a member of a `c2b` (consumer-to-business) chat write an encrypted message into it; `listMessages` served that chat's plaintext `body` column straight back, going round the ARC-gated reader that is supposed to be the only way to it; `removeMember` let a member leave a chat cire had authorised, which silently truncated their own DSAR export, because the export reaches c2b message bodies only through `chat_members`; and `updateChat`/`addMember` were closed to c2b chats only by accident, since such a chat has no admin for `assertAdmin` to reject. A `c2b` chat is defined as server-visible, moderatable and DSAR-exportable; a ciphertext row inside one is none of those — the account export filters on a non-null `body` so the row is dropped silently, and the internal reader renders it as an empty string with no signal that content was withheld. All of them now fail `NotC2cChat`, reported as 409, mirroring the check `sendC2bMessage` already made the other way round. On the two public message routes the class check runs _after_ the membership check — unlike its ARC-gated counterpart, because answering "not a c2c chat" to a stranger holding a chat id would tell them which ids are commercial.

  `addMember` and `updateChat` were the last two write paths still re-reading the row they had just written. They now return what they wrote, through `storedNow()` — and `updateChat` keeps the stored title when a request sends none, which is what Drizzle's omit-undefined `SET` does and what the read-back used to get right by accident.

  `zap/db`'s DDL lockstep test now also checks `drizzle/meta/`: `drizzle-kit generate` reads the journal and the latest snapshot rather than the `.sql` files, so a journal that has lost an entry makes the next generate re-emit a migration already applied to production.

## 0.5.10

### Patch Changes

- 5d8417f: Drop a wasted read after every chat and message write, and stop `listC2bMessages` silently restarting at page 1 on an unknown cursor.

  The four write paths (`createChat`, `provisionC2bChat`, `sendMessage`, `sendC2bMessage`) re-read the row they had just inserted before returning it. Every column was already known, so that was one more sequential D1 round-trip per write for nothing — three to four on the enquiry hot path. They now return the values they wrote. Timestamps go through a new `storedNow()` helper because Drizzle stores `timestamp` columns as whole seconds: an untruncated `Date` would make a write's response disagree with every later read of the same row by up to 999ms.

  Both list paths now page with a composite `(createdAt, id)` keyset instead of a strict `createdAt <`. Second-resolution timestamps are not unique, so the old cursor silently skipped every message sharing the cursor's second — unreachable for ever once the page moved past it. `messages_chat_created_idx` gains `id` so the ordering stays index-satisfied. Within one second the display order is now unspecified rather than incidentally insertion-ordered; the fix for that needs millisecond storage and is tracked separately.

  `listC2bMessages` now fails with a validation error on a `before` cursor it cannot find, matching `listMessages`; the route answers 400 rather than 200-with-page-1, which used to send a paginating caller round the same page for ever. `chats_class_idx` is dropped — `EXPLAIN QUERY PLAN` gives an identical plan with and without it, so it was write amplification only.

## 0.5.9

### Patch Changes

- Updated dependencies [518bc7d]
  - @shared/db-utils@0.6.3

## 0.5.8

### Patch Changes

- Updated dependencies [b219759]
  - @shared/db-utils@0.6.2

## 0.5.7

### Patch Changes

- Updated dependencies [d4553ed]
- Updated dependencies [9f1b272]
- Updated dependencies [1ddf9bb]
  - @shared/db-utils@0.6.1

## 0.5.6

### Patch Changes

- Updated dependencies [dea594b]
  - @shared/db-utils@0.6.0

## 0.5.5

### Patch Changes

- 4d5f815: Fix two silent DDL-emitter defects and consolidate test harnesses

  The schema-reflection emitters in `@osn/db/testing`, `@pulse/db/testing` and
  `@zap/db/testing` dropped two kinds of constraint when building test databases:

  - **Column-level `UNIQUE`.** `emitColumn()` read only the table config's
    `uniqueConstraints` (table-level `unique()`), never `col.isUnique`, where
    Drizzle records column-level `.unique()`. Seven OSN constraints were dropped —
    `accounts.email`, `accounts.passkey_user_id`, `users.handle`,
    `passkeys.credential_id`, `recovery_codes.code_hash`, `organisations.handle`,
    `oauth_clients.client_id`.
  - **Partial-index `WHERE` clauses.** Four OSN partial indexes were emitted as
    full indexes, and `deletion_jobs`' pulse/zap pending pair collapsed into a
    single duplicate.

  The blast radius was narrower than it first appears, and worth stating
  precisely: `osn/api`'s unit lane used a hand-written DDL block that already
  carried all seven UNIQUEs, so replacing it with `applySchema()` is drift-proofing
  rather than new coverage. The lane that genuinely ran without them is the
  Miniflare D1 in `osn/api/src/d1-integration.test.ts`, which builds from
  `createSchemaSql()` directly — the only test proving OSN core runs on real D1 was
  doing so against a schema that accepted duplicates and had four indexes widened.

  `osn/db/tests/ddl-lockstep.test.ts` (new) diffs a normalised structural
  snapshot of the emitted schema against the full `osn/db/drizzle/*.sql`
  migration chain — columns, defaults, indexes (including column order within an
  index), partial predicates, foreign keys and their referential actions — and
  fails on any divergence. `zap/db` gets the same test. Both emitter fixes are
  applied to all three copies; pulse and zap were unaffected in practice (neither
  schema uses column-level `.unique()` or partial indexes today) but carried the
  same latent trap.

  The emitter also now emits `ON DELETE`/`ON UPDATE` actions, which it previously
  dropped — harmless while every OSN foreign key is `no action`, but the first
  `onDelete: "cascade"` would otherwise have cascaded in production and restricted
  in every test.

  Two performance fixes to the emitters, both measured: the reflected DDL is
  memoised (it was ~24% of per-test database setup, recomputed for a schema that
  cannot change within a process) and the `SQLiteSyncDialect` is hoisted out of
  the per-index loop.

  Also in this change:

  - `osn/db/tests/schema.test.ts` builds its fixture with `applySchema()` instead
    of a hand-written `CREATE TABLE` block. Its three "enforces unique …
    constraint" tests previously asserted against DDL typed in the same file, so
    removing every `.unique()` from `osn/db/src/schema` left all 50 tests green;
    they now fail as intended.
  - `osn/api/tests/helpers/db.ts` drops 239 lines of hand-maintained DDL for the
    same `applySchema()` call.
  - New `@shared/crypto/testing` export with `makeAccessTokenSigner()`, replacing
    the duplicated ES256 key-pair + `makeToken` block in 12 pulse/zap route
    suites; `@cire/api`'s `makeOsnTestAuth()` becomes a thin adapter over it.
  - `pulse/api/tests/services/rsvps.test.ts` — the test named "upsertRsvp ensures
    pulse_users row is created" asserted `expect(true).toBe(true)`; it now queries
    `pulse_users`.
  - `zap/api/src/d1-integration.test.ts` — repaired a stale fixture that had been
    failing unnoticed: it created a DM as a bare `{ type: "dm" }`, predating the
    Z3 "a DM is exactly two people" guard and the Z4 consent gate. Nothing caught
    it because the D1 integration lane runs outside the default vitest include and
    no CI workflow invokes `test:d1` — tracked as T-C1 in `wiki/TODO.md`.

## 0.5.4

### Patch Changes

- Updated dependencies [2a98413]
  - @shared/db-utils@0.5.0

## 0.5.3

### Patch Changes

- 8226487: Refresh dependencies across the monorepo (routine maintenance audit).

  Security-relevant: `@simplewebauthn/server` 13.3.0 → 13.3.2 closes
  GHSA-6hxq-p678-4hr2 (CVSS v4 Low 2.0), where a maliciously-crafted attestation
  `x5c` could present a self-signed "root certificate" rather than chaining to an
  RP-specified trust anchor. Reached through `verifyRegistrationResponse()` on the
  passkey registration path. Exposure was nil rather than merely limited: we
  configure no trust anchors anywhere, so `validateCertificatePath` short-circuits
  on `trustAnchorsPEM.length === 0` and no chain decision was ever made — in
  13.3.0 as much as in 13.3.2. Tracked as S-L102, which also records why
  `attestationType: "none"` is _not_ the control here.

  `jose` moves 6.2.3 → 6.2.4 only, which is a docs update plus an `exportJWK`
  refactor that drops `undefined`-valued properties. That change is inert for us:
  `exportKeyToJwk` immediately `JSON.stringify`s its result, and `thumbprintKid`
  feeds RFC 7638 canonicalisation over `kty`/`crv`/`x`/`y`, so existing `kid`s and
  stored JWKs are byte-identical. The JOSE input-validation hardening (Base64URL
  alphabet, UTF-8 in headers and claims, truncated ASN.1 key data, duplicate
  `crit`) is in **6.2.5**, which this branch does _not_ take — it published
  2026-07-29 and is inside the 3-day quarantine. That upgrade is tracked
  separately and matters, since `jose` sits under both ARC S2S tokens and the
  5-minute `osn-access` JWTs.

  `effect` 3.21.2 → 3.22.0 (deprecates `Graph.neighborsDirected`, unused here),
  with `@effect/vitest` 0.29 → 0.30 and `@effect/opentelemetry` 0.63 → 0.64
  following its `^3.22.0` peer. `@effect/platform` is now an explicit
  `@shared/observability` dependency at `^0.97.0`: it was previously auto-installed
  at 0.94.5 purely to satisfy `@effect/opentelemetry`'s peer and did not actually
  meet it.

  `oxlint` 1.70 → 1.76 makes `vitest/expect-expect` effective inside `it.effect`
  bodies for the first time — the rule was already configured with
  `additionalTestBlockFunctions`, but earlier versions never walked those blocks.
  Ten `@osn/api` tests (of 644) were relying on "the Effect didn't fail" as their
  only assertion; each now asserts the behaviour its name claims, with no change
  to what is under test.

  The `@opentelemetry/*` SDK packages are held at `~2.9.0` rather than moved to
  2.10.0. The exporters and `sdk-logs` cannot follow yet — 0.221.0 is inside the
  14-day minor window — and the 0.220.0 exporters pin `core`/`resources`/
  `sdk-metrics`/`sdk-trace` to exactly 2.9.0, so taking only the SDK half splits
  the tree across two lines and links 2.10.0 packages against `core@2.9.0`. The
  tilde is deliberate: `^2.9.0` still admits 2.10.0. The whole line moves together
  once the exporters are eligible (2026-08-04).

  The root `esbuild` override rises `^0.27.0` → `^0.28.1`, closing
  GHSA-g7r4-m6w7-qqqr. The override had inverted from protective to harmful:
  wrangler 4.114 pins `esbuild 0.28.1` — the fixed version — and the `^0.27.0`
  floor was clamping the whole tree back down to the vulnerable 0.27.7. astro
  already declares `^0.28.0`, so `^0.28.1` now agrees with both consumers instead
  of fighting either. `bun audit` reports no vulnerabilities.

  `oxfmt` 0.44 → 0.59 spans four breaking formatter changes, but produces no
  output change here: the `fmt` script already excludes CSS, astro and markdown,
  and the `sort_imports` reclassification of subpath imports matches nothing in
  the tree. `bun run fmt` is a no-op on the current sources and `fmt:check` is
  clean. 0.60/0.61 stay out until they clear the 14-day minor window.

  Everything else is a patch/minor bugfix bump with no migration steps.

- Updated dependencies [8226487]
  - @shared/db-utils@0.4.1

## 0.5.2

### Patch Changes

- Updated dependencies [43a88ae]
  - @shared/db-utils@0.4.0

## 0.5.1

### Patch Changes

- a10d4bb: Make zap-api actually deployable to Cloudflare Workers (first prod bring-up). Fix two workerd-hostile module-load patterns: `zap/db/src/service.ts` now passes the bun:sqlite path as a thunk so `fileURLToPath(import.meta.url)` is deferred into the lazy Layer (never runs on workerd, where `import.meta.url` is undefined at deploy-eval); `zapGraphBridge.ts` resolves + https-validates `OSN_API_URL` lazily (at call time) instead of at module load (workerd `[vars]` populate `process.env` only at runtime). Adds the `zap.cireweddings.com` custom-domain route + `OSN_API_URL` prod var to `zap/api/wrangler.toml`.

## 0.5.0

### Minor Changes

- bce0fe4: Add a server-visible c2b (consumer-to-business) chat class to Zap: `chats.class`, plaintext `messages.body`, ARC-gated `/internal/chats` provisioning + message CRUD (scope `chat:c2b`), and c2b bodies in the DSAR export. Adds a dormant `deploy-zap-api` CI job (activates once the prod D1 is provisioned).

## 0.4.2

### Patch Changes

- f4b9c6b: Upgrade oxlint to 1.70; satisfy tightened vitest rules — add toThrow messages and fix standalone-expect in test suites

## 0.4.1

### Patch Changes

- Updated dependencies [5aa1594]
  - @shared/db-utils@0.3.1

## 0.4.0

### Minor Changes

- f466a65: Add a four-environment database story (local / dev / staging / prod) and
  migrate Zap onto it. `local` keeps bun:sqlite (fast, free, in-memory unit
  tests + dev); `dev` / `staging` / `prod` run on Cloudflare D1 via Workers.

  `@shared/db-utils` gains a driver-agnostic `Db<S>` type (broadened over
  bun:sqlite's sync and D1's async result kinds), a `createD1Db` /
  `makeD1DbLive` pair mirroring `makeDbLive`, and a `dbQuery` sync/async
  bridge. `makeDbLive` now accepts both the broadened and the existing
  bun:sqlite-only tag shapes.

  `@zap/api` is refactored into a `createApp({ dbLayer, jwtSecret })` factory
  (`aot: false`): `local.ts` runs it on Bun.serve + bun:sqlite, `index.ts` is
  a Workers entry that builds the app over `makeDbD1Live(env.DB)`. Adds
  `wrangler.toml` with `dev` / `staging` / `production` D1 bindings and a
  Miniflare-backed integration test (`bun run test:d1`) covering the async D1
  driver path. `@zap/db` adds a schema-reflection `./testing` export and its
  first generated D1 migration.

### Patch Changes

- Updated dependencies [f466a65]
  - @shared/db-utils@0.3.0

## 0.3.2

### Patch Changes

- 77f91a4: Local DB dev tooling — `db:reset` across the monorepo:

  - Root `bun run db:reset` resets every app DB; `osn/db`, `pulse/db`, `zap/db`
    each wipe their sqlite file → `db:push` → seed (seed skipped where no seed
    file exists, without swallowing real seed failures).
  - `cire/db` `db:seed` now runs `scripts/cire-db-seed.sh`, which seeds the local
    D1 and re-points the bootstrap wedding owner from `CIRE_DEV_OWNER_PROFILE_ID`
    (dev convenience — migration 0006 seeds the `usr_REPLACE_BEFORE_PROD`
    placeholder); `db:reset` = wipe D1 + push + seed.
  - `cire/db` drizzle.config points `db:studio` at the local miniflare D1 sqlite.
  - `cire/api` local dev server (`local.ts`) re-points the bootstrap wedding owner
    from `CIRE_DEV_OWNER_PROFILE_ID` so the signed-in account owns it (the dev
    server uses an in-memory seeded DB, not the persistent D1).

- 04e0bf2: Audit + align cross-workspace dependency ranges and adopt TypeScript 6.0.

  - Resolve declared-range drift: `solid-js` → `^1.9.13` and `vitest` → `^4.1.8`
    everywhere they were behind; `@osn/landing` switched from pinned
    `astro@6.1.10` / `@astrojs/solid-js@6.0.1` to the caret ranges (`^6.4.2` /
    `^6.0.1`) used by the cire Astro apps.
  - Bump `typescript` `^5.9.3` → `^6.0.3` across the repo. The shared tsconfig was
    already TS 6.0-clean (`strict: true`, `target` ≥ ES2015, ESNext modules, no
    removed flags), so no `ignoreDeprecations` shim was needed. Three call sites
    surfaced by the stricter compiler were fixed:
    - `@osn/social`: added the missing `src/vite-env.d.ts`
      (`/// <reference types="vite/client" />`) so side-effect CSS imports type
      again (TS2882).
    - `@pulse/api`: dropped the now-deprecated `baseUrl` from `tsconfig.json`
      (the `#db` / `#routes` `paths` are already tsconfig-relative; TS5101).
    - `@pulse/api`: annotated `createClient`'s return type as
      `Treaty.Create<App>` to satisfy the tightened declaration-portability check
      (TS2883).

## 0.3.1

### Patch Changes

- 31957b4: Bump `drizzle-orm` 0.45.0 → 0.45.2 (SQL injection fix in `sql.identifier()` / `sql.as()` escaping) and `astro` 6.1.5 → 6.1.9 (unsafe HTML insertion + prototype-key safeguards in error handling).
- 31957b4: In-range patch bumps: `drizzle-kit` 0.31.10, `vitest` + `@vitest/coverage-istanbul` 4.1.5, `@elysiajs/cors` 1.4.1, `@opentelemetry/api` 1.9.1, `solid-js` 1.9.12, `@solidjs/router` 0.16.1, `@tailwindcss/vite` + `tailwindcss` 4.2.4, `vite` 8.0.9, `vite-plugin-solid` 2.11.12, `@types/leaflet` 1.9.21. Adds `vite-plugin-solid` to `@osn/client` (the vitest 4.1.5 + vite 8.0.9 combo enforces stricter import-analysis on transitively imported `.tsx` files).
- 31957b4: In-range minor bumps:

  - `effect` 3.19.19 → 3.21.2 (11 workspaces)
  - `elysia` 1.2.0 → 1.4.28 + `@elysiajs/eden` 1.2.0 → 1.4.9
  - `@simplewebauthn/server` 13.1.1 → 13.3.0
  - `ioredis` 5.6.0 → 5.10.1
  - `happy-dom` 20.8.4 → 20.9.0
  - `better-sqlite3` 12.5.0 → 12.9.0 (SQLite 3.51.1 → 3.53.0)
  - OpenTelemetry stable cluster 2.0.0 → 2.7.0 (`resources`, `sdk-metrics`, `sdk-trace-base`, `sdk-trace-node`) — note: `OTEL_RESOURCE_ATTRIBUTES` parsing tightened in 2.6.0 (the entire env var is dropped on any invalid entry; whitespace must be percent-encoded). Audit deployment configs.
  - `@opentelemetry/semantic-conventions` 1.34.0 → 1.40.0
  - Root tooling: `turbo` 2.9.6, `oxlint` 1.61.0, `lefthook` 2.1.6, `@changesets/cli` 2.31.0

- Updated dependencies [31957b4]
- Updated dependencies [31957b4]
  - @shared/db-utils@0.2.3

## 0.3.0

### Minor Changes

- f5c1780: feat: add multi-account schema foundation (accounts table, userId → profileId rename)

  Introduces the `accounts` table as the authentication principal (login entity) and renames
  `userId` to `profileId` across all packages to establish the many-profiles-per-account model.

  Key changes:

  - New `accounts` table with `id`, `email`, `maxProfiles`
  - `users` table gains `accountId` (FK → accounts) and `isDefault` fields
  - `passkeys` re-parented from users to accounts (`accountId` FK)
  - All `userId` columns/fields renamed to `profileId` across schemas, services, routes, and tests
  - Seed data expanded: 21 accounts, 23 profiles (including 3 multi-account profiles), 2 orgs
  - Registration flow creates account + first profile atomically

## 0.2.1

### Patch Changes

- 8732b5a: Audit and update dependencies across all workspaces: align version drift (typescript, vitest, solid-js), bump minor versions (drizzle-orm, drizzle-kit, @effect/vitest, @effect/opentelemetry, OTel exporters, @solidjs/router), and apply patches (@astrojs/solid-js, @astrojs/check).
- Updated dependencies [8732b5a]
  - @shared/db-utils@0.2.2

## 0.2.0

### Minor Changes

- 7349512: Add Zap messaging backend with chat and message services for event chat integration

  - Create `@zap/db` package with chats, chat_members, and messages schema (Drizzle + SQLite)
  - Create `@zap/api` package with Elysia server (port 3002), chat/message REST routes, Effect services, and observability metrics
  - Add `chatId` column to Pulse events schema for event-chat linking
  - Add `zapBridge` service in Pulse for provisioning event chats and managing membership
