# @shared/coordination

## 0.1.15

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.

## 0.1.14

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0

## 0.1.13

### Patch Changes

- 341325e: Run the unit tests of these packages with `bun test` instead of Vitest. A lint rule reports a test file or a `describe` that holds no test, which `bun test` passes.

## 0.1.12

### Patch Changes

- Updated dependencies [44e82bf]
  - @shared/temporal@0.3.0

## 0.1.11

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- Updated dependencies [76d47c6]
  - @shared/temporal@0.2.0

## 0.1.10

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.

## 0.1.9

### Patch Changes

- bf774ad: Make Temporal available everywhere. New `@shared/temporal` exports `Temporal` and a matching `DateTimeFormat` on every runtime: workerd's own in a Worker, else the runtime's global or temporal-polyfill's side-effect-free build, writing no global. Every deployed Worker gains the `temporal` compatibility flag, with tests that boot each one as Alchemy uploads it, and the root `workerd` override moves every Miniflare and Alchemy copy to 1.20261117.1. Lint refuses the global `Temporal` outside the package, and the new `house/no-date` and `house/fake-temporal-with-date` rules run at error outside the paths that still use `Date`.

## 0.1.8

### Patch Changes

- b7848e3: Delete every comment `landmines-style/no-comments` reports in `shared/` and `musubi/infra`, keeping TSDoc on exports and one-line `// WARNING:` and `// DEFER:` notes. Happy-dom tests move to `*.dom.test.ts(x)` and a `unit-dom` Vitest project, and `notAHost(…)` from `@shared/infra` replaces the `// not a host` comment the literal-host scan read.

## 0.1.7

### Patch Changes

- 97a6ea2: Widen the D1 store test's timer margins to 300 ms.

## 0.1.6

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.

## 0.1.5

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

## 0.1.4

### Patch Changes

- adec70d: Tests only: cases a kept sibling already fails on are removed, each checked by breaking the source and watching both fail, and the observability Worker import walk now follows multi-line exports. Tests that could not fail now can, and realtime and email tests that waited on the real clock run on the test clock.

## 0.1.3

### Patch Changes

- 1eda358: Run independent awaits concurrently on hot paths: OIDC consent context, event status transitions and coordination store clear.

## 0.1.2

### Patch Changes

- dfae4a2: Give the CoordinationStore workerd test's two checks that must land before a TTL ends a 1 s TTL instead of 300 ms: the read before expiry, and the three alarms still set after first calls to three new objects. A first call to a new object on a fresh CI runner has taken over 300 ms.

## 0.1.1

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

## 0.1.0

### Minor Changes

- 403cd83: osn-api keeps its short-lived shared state on a Cloudflare Durable Object instead of Upstash Redis, and the `@shared/redis` package is deleted.

  - `@shared/coordination` (new): `CoordinationStore`, a SQLite-backed Durable Object class with one object per key — `increment`, `count`, `read`, `write`, `remove` (given `{ value }`, only while that is the live value; given `{ hits }`, only that many hits off the count), `claim`, `guess` (read the value and count one guess on the same record), `take` (read the value and remove it) and `swap` (replace the value only while it is the expected one, `null` for none), each atomic on its object, with expiry checked on read and an alarm that empties the object — and a typed client with a fail-closed fixed-window limiter. The client gets every object with `locationHint: "oc"`, so objects are created in Cloudflare's Oceania region. Only `read` and `count` are retried, once. A failed call reports its kind (`overloaded`, `reset`, `retryable`, `invalid_input` or `other`) to `onError`, never its message.
  - `@osn/api`: the hour- and day-window limiters, the per-account caps, the per-account export limiter, the per-IP deletion and restore limiters, the ceremony stores, the step-up token guard and the three lockout counters run on the `COORDINATION` binding. Every one fails closed; a failed ceremony call answers 503, and the log line for a failed store call carries its kind. The graph, organisation and recommendation limiters run on two new native bindings, `RL_USER_20_60` and `RL_USER_60_60`, and the account export's per-IP guard and `GET /account/deletion-status` on `RL_AUTH_IP_30_60`. Every route factory gets the bundle's stores. A code ceremony reads its entry and counts the guess in one call, keeping the count on the entry; passkey sign-in, passkey registration and step-up by passkey read and remove their challenge in one call. A discoverable passkey sign-in's challenge carries a MAC and an expiry, so `begin` stores nothing; `challengeId` is now `options.challenge`, and a used challenge's nonce stays claimed for a minute past the challenge's life. Registration `begin` makes one `swap` on every branch, so of two begins for one address at once only one sends a code, and it sends that code after it answers, so no branch waits on the mail. Cross-device approval stores no token: it reserves a session row for device B, which counts against the session cap, and records the account and profile; the poll takes the approved entry and, in one D1 batch with the profile read, turns that row into device B's session only while the row, the account and the profile still stand, so a revocation between approval and poll holds; the poll evicts nothing. Approve and reject each replace the pending entry in one `swap`, so one decision lands. At the session cap, only the approval that lands evicts the least recently used session, after its `swap`, so a lost race or a failed store call signs no device out; every other insert of a session row evicts at the cap first. The approval that lands writes its security event beside that eviction, each run to its end, and sends its notice either way; it reads the request and the approver's default profile side by side. A poll or approval that finds the request rejected or past its expiry deletes the entry after it answers. Independent store calls on the recovery and TOTP routes run side by side, and a refused recovery code records its failure while the read that classifies the refusal runs. A TOTP check counts the attempt before it compares the code, so attempts sent at once compare at most the threshold's worth of codes in a window, and a right code takes back its own count after the answer. A recovery-code or emailed-code lockout lookup answers the failures it counted with its verdict; a success skips the reset when none were counted, and otherwise takes back those failures, a recovery code after the answer and an emailed code beside its claim. A failure or attempt counted after the success's own read stands. A used step-up token's id stays claimed for the token's life, the verifier's 30-second clock tolerance and a minute, so a token verifies once. A right code's claim and a wrong code's delete at the cap remove only the entry that code's guess read, so a code begun meanwhile keeps its entry and the old code wins nothing. Email change complete claims its entry beside its D1 preflight, before it commits, so of two right codes, each with its own step-up token, one commits; a commit that fails after the claim has spent the code. Registration complete deletes its spent entry after the answer. A registration whose code could not be sent settles the entry its `begin` wrote in one call naming it: removed when nothing was sent, held a minute when the code may still arrive. Passkey sign-in `begin`, registration `begin` and recovery-code sign-in make the same store calls on every branch, and a lockout's audit row is written after the answer. An identifier or registration address over 255 characters is refused with 400. Rotated-session records move to D1, written in the same batch as the session that replaces them; the 6-hourly sweep deletes expired ones in chunks of 500 with a 75 ms pause between two chunks, at most `OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS` chunks a run (10 when unset; staging and production set 100), and logs a warning when a run ends on a full chunk. `GET /health/coordination` writes, reads and removes a key through the store for a caller holding the `INTERNAL_SERVICE_SECRET` bearer (401 without it, 501 where it is unset), and the post-deploy smoke check asks it with that secret. The Worker's module is now `src/entry.ts`, which exports the handler and the `CoordinationStore` class. A deployed Worker without `COORDINATION`, or outside `local` without the `RL_USER_*` bindings, answers 503 on every route; a malformed `OSN_REFRESH_TOKEN_TTL` fails the boot. The Worker reads none of `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `REDIS_URL` or `REDIS_REQUIRED`, and does not depend on `@shared/redis`. The `osn.coordination.store.operations` counter is new, and so are `osn.retention.rows_deleted` and `osn.retention.cycle.duration`, one of each per sweep pass under `table`; `osn.auth.ceremony_store.entries` and `osn.auth.session.rotated_store.*` are removed.
  - `@osn/db`: a `rotated_sessions` table (migration `20261026102423_rotated_sessions`), indexed on `expires_at` and on `(account_id, family_id)`.
  - `@pulse/api`: every rate limiter is in memory, built from one budget table (`PULSE_WRITE_LIMITS`, `PULSE_IP_LIMITS` in `src/lib/rate-limit.ts`). It reads neither `REDIS_URL` nor `REDIS_REQUIRED`, and does not depend on `@shared/redis`.
  - `@shared/observability`: the `RotatedStoreAction`, `RotatedStoreResult` and `RotatedStoreBackend` metric attribute types are removed.
  - `@musubi/infra`: osn-api's dev Worker binds `COORDINATION` and the two per-user rate limits, and is bundled from `osn/api/src/entry.ts`. Dev leaves `OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS` unset, as the parity and reads checks record.
  - `@shared/infra`: osn-api's secret inventory lists no Upstash secrets, and the workflow check lets osn-api's dev smoke check read `INTERNAL_SERVICE_SECRET`.
  - `@musubi/social`, `@pulse/web`: the privacy page names Cloudflare, not Upstash, for rate-limit state. Musubi's says Cloudflare hosts the databases in its Oceania region and keeps sign-in and rate-limit state there where it can, counting per-minute rate limits where a request arrives.
  - `@shared/crypto`, `@shared/rate-limit`: comments only.
