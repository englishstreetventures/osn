# @zap/api

## 0.17.8

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @shared/crypto@0.20.13
  - @shared/db-utils@0.16.6
  - @shared/observability@0.30.11
  - @shared/osn-auth-client@0.10.15
  - @zap/db@0.9.3

## 0.17.7

### Patch Changes

- @shared/crypto@0.20.12
  - @shared/osn-auth-client@0.10.14

## 0.17.6

### Patch Changes

- Updated dependencies [2abc668]
  - @shared/observability@0.30.10
  - @shared/crypto@0.20.11
  - @shared/osn-auth-client@0.10.13

## 0.17.5

### Patch Changes

- Updated dependencies [2af6a19]
  - @shared/osn-auth-client@0.10.12

## 0.17.4

### Patch Changes

- @shared/crypto@0.20.10
  - @shared/db-utils@0.16.5
  - @shared/observability@0.30.9
  - @shared/osn-auth-client@0.10.11
  - @shared/rate-limit@0.4.8
  - @zap/db@0.9.2

## 0.17.3

### Patch Changes

- Updated dependencies [7ea04fa]
  - @shared/db-utils@0.16.4
  - @zap/db@0.9.1
  - @shared/crypto@0.20.9
  - @shared/osn-auth-client@0.10.10

## 0.17.2

### Patch Changes

- @shared/crypto@0.20.8
  - @shared/osn-auth-client@0.10.9

## 0.17.1

### Patch Changes

- Updated dependencies [7de8190]
  - @shared/osn-auth-client@0.10.8

## 0.17.0

### Minor Changes

- 5d624f4: Anyone in a vendor's organisation can read a couple's enquiry, answer it and send a quote under their own name; only its admins can claim a listing or change it. An enquiry to a listing an organisation owns opens a conversation as it is sent, unless the organisation's plan sends enquiries by email. One the messaging service does not take is kept for a daily run to deliver.

  While a couple's first message waits, a line stands in place of the reply box: it says that we have emailed the message and they can write again once the vendor joins, when an email to an unclaimed listing went, and otherwise that the message has not reached the vendor yet. A vendor reads when an enquiry is still opening or goes out by email. The couple see the name of whoever writes for the vendor, and colleagues see each other's names; someone on the reader's own side with no name shows as "Your co-host" or "A colleague".

  A message sent again after a failure is kept once, and a quote replaces only the price its sender had seen. A message holds up to 8,000 characters. When the person who started a conversation deletes their account before anyone else has written in it, both sides see that it has ended.

  The claim page says what failed when a claim does not go through or the invite cannot be opened, and keeps the invite so it can be tried again. The email about a new enquiry to a listing an organisation owns links to the vendor's Enquiries page. The hosts' and vendors' privacy notices say who at a vendor sees and answers an enquiry.

### Patch Changes

- Updated dependencies [5d624f4]
  - @zap/db@0.9.0

## 0.16.7

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @shared/observability@0.30.9
  - @shared/crypto@0.20.7
  - @shared/osn-auth-client@0.10.7

## 0.16.6

### Patch Changes

- Updated dependencies [9081f85]
  - @shared/observability@0.30.8
  - @shared/crypto@0.20.6
  - @shared/osn-auth-client@0.10.6

## 0.16.5

### Patch Changes

- Updated dependencies [c2b3ae5]
  - @shared/observability@0.30.7
  - @shared/crypto@0.20.5
  - @shared/osn-auth-client@0.10.5

## 0.16.4

### Patch Changes

- Updated dependencies [9e04756]
- Updated dependencies [53e845b]
- Updated dependencies [d5ea041]
  - @shared/db-utils@0.16.3
  - @zap/db@0.8.6
  - @shared/crypto@0.20.4
  - @shared/osn-auth-client@0.10.4

## 0.16.3

### Patch Changes

- Updated dependencies [341325e]
  - @shared/db-utils@0.16.2
  - @shared/observability@0.30.6
  - @shared/osn-auth-client@0.10.3
  - @shared/rate-limit@0.4.7
  - @zap/db@0.8.5
  - @shared/crypto@0.20.3

## 0.16.2

### Patch Changes

- Updated dependencies [2c307d0]
  - @shared/observability@0.30.5
  - @shared/crypto@0.20.2
  - @shared/osn-auth-client@0.10.2

## 0.16.1

### Patch Changes

- @shared/crypto@0.20.1
  - @shared/db-utils@0.16.1
  - @shared/observability@0.30.4
  - @shared/osn-auth-client@0.10.1
  - @shared/rate-limit@0.4.6
  - @zap/db@0.8.4

## 0.16.0

### Minor Changes

- d5258a4: Add post-quantum algorithm agility (RFC 9964 `AKP` / `ML-DSA-44`, `ML-DSA-65`, `ML-DSA-87`) across `@shared/crypto`, `@shared/osn-auth-client`, `@osn/api`, and `@zap/api` while keeping the default verifier allowlist at `["ES256"]`; retire the unpaginated full-list fallback on `GET /.well-known/arc-jwks.json` (requiring `?kid=`); raise `EMAIL_VERIFICATION_TOKEN_MAX` to 20480 with `AKP` support; and make WebAuthn `supportedAlgorithmIDs` configurable via `OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS`.

### Patch Changes

- Updated dependencies [d5258a4]
  - @shared/crypto@0.20.0
  - @shared/osn-auth-client@0.10.0

## 0.15.8

### Patch Changes

- Updated dependencies [c231d41]
  - @shared/crypto@0.19.2
  - @shared/observability@0.30.4
  - @shared/osn-auth-client@0.9.5

## 0.15.7

### Patch Changes

- @shared/crypto@0.19.1
  - @shared/osn-auth-client@0.9.4

## 0.15.6

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- Updated dependencies [76d47c6]
  - @shared/crypto@0.19.0
  - @shared/db-utils@0.16.0
  - @shared/osn-auth-client@0.9.3
  - @shared/rate-limit@0.4.5
  - @shared/observability@0.30.3
  - @zap/db@0.8.3

## 0.15.5

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @shared/db-utils@0.15.4
  - @shared/observability@0.30.2
  - @shared/osn-auth-client@0.9.2
  - @zap/db@0.8.2
  - @shared/crypto@0.18.12

## 0.15.4

### Patch Changes

- bf774ad: Make Temporal available everywhere. New `@shared/temporal` exports `Temporal` and a matching `DateTimeFormat` on every runtime: workerd's own in a Worker, else the runtime's global or temporal-polyfill's side-effect-free build, writing no global. Every deployed Worker gains the `temporal` compatibility flag, with tests that boot each one as Alchemy uploads it, and the root `workerd` override moves every Miniflare and Alchemy copy to 1.20261117.1. Lint refuses the global `Temporal` outside the package, and the new `house/no-date` and `house/fake-temporal-with-date` rules run at error outside the paths that still use `Date`.

## 0.15.3

### Patch Changes

- Updated dependencies [6437210]
  - @shared/db-utils@0.15.3
  - @zap/db@0.8.1
  - @shared/crypto@0.18.11
  - @shared/osn-auth-client@0.9.1

## 0.15.2

### Patch Changes

- Updated dependencies [29ffbe2]
  - @shared/osn-auth-client@0.9.0

## 0.15.1

### Patch Changes

- Updated dependencies [cf828a6]
  - @shared/observability@0.30.1
  - @shared/crypto@0.18.10
  - @shared/osn-auth-client@0.8.28

## 0.15.0

### Minor Changes

- 8890164: Move every Elysia app to Elysia 2 (`elysia` 2.0.0-rc.7, `@elysia/cors`, `@elysia/openapi`, `@elysia/eden`, pinned exactly) and ship each API Worker with its routes compiled at build time by Elysia's AOT plugin, since Elysia 2's runtime compiler uses `new Function`, which workerd refuses. `@shared/infra` adds the plugin to every API Worker that declares an `aot` entry, refuses a Worker whose source imports `elysia` without one, refuses `ELYSIA_AOT_BUILD` as a var or secret name before it checks the secrets inventory, and gains the `bundle-worker.ts` helper the workerd tests and each API's `build` run. Each API Worker gains the `enable_weak_ref` compatibility flag, and builds its app, which claims the AOT manifest once per isolate, after every other step of its first build that can fail, so a failed build is retried by the next request. Unknown request properties are now dropped instead of answered with 422, and Elysia's own 404, 400 and 422 bodies are `problem+json`. pulse-api normalises responses with TypeBox; osn-api keeps the default normaliser, and its deletion-replay body is one object whose mixed or incomplete forms answer 422 from the handler. cire-api's error log `code` is now Elysia's lowercase error code or `unknown`. The `dev:wrangler` and pulse-api `deploy:*` scripts are removed: Wrangler's own build cannot serve these Workers.

### Patch Changes

- Updated dependencies [8890164]
  - @shared/observability@0.30.0
  - @shared/crypto@0.18.9
  - @shared/osn-auth-client@0.8.27

## 0.14.0

### Minor Changes

- 9c5eccf: Store Zap inbound ARC service keys in D1 (`service_accounts`, `service_account_keys`) with a bounded per-isolate LRU verification cache, cross-isolate revocation, per-IP rate limiting on internal service-key management endpoints, and constant-time secret verification with a 32-character minimum in non-local tiers. Require Turnstile verification on OSN recovery-code and authenticator recovery completion endpoints, forward `turnstileToken` from `@osn/client` and `@osn/auth-ui`, and update the Turnstile lab stories and browser tests.

### Patch Changes

- Updated dependencies [9c5eccf]
  - @zap/db@0.8.0

## 0.13.10

### Patch Changes

- cb2ff53: Enforce public-key-only JWK import for verification keys, require the `exp` claim on verified ID tokens, align passkey step-up `userVerification` to `required`, add `webauthn` step-up (`cross_device_approve`) to cross-device login approval, extend the 72-hour post-recovery provenance hold and recovery-disown cleanup, add per-IP rate limits and fixed error messages on auth token and handle routes, enforce conditional cooldown updates on recovery completion, filter expired sessions in session classification and passkey enrolment, mount Musubi's `/recovery/disown` confirmation page, keep `ChangeEmailForm` confirmed links retryable on step-up cancel or failure with current-email copy and matching lab stories, and declare Zap's production `OSN_ENV` and `ZAP_CORS_ORIGIN` vars.
- Updated dependencies [cb2ff53]
  - @shared/crypto@0.18.8
  - @shared/osn-auth-client@0.8.26
  - @shared/observability@0.29.1

## 0.13.9

### Patch Changes

- 4924f5b: Move drizzle-orm and drizzle-kit to 1.0.0-rc.6 and carry the query-error redaction patch forward. Integer `sql` select fields now decode with `.mapWith(Number)`, or drizzle's `count()`, so bun:sqlite returns numbers as D1 does.
- 4924f5b: When two erasures of one account overlap, only the call whose batch writes the `zap_account_purges` row answers `alreadyProcessed: false` and counts `ok` on `zap.account.erased`; the other answers `alreadyProcessed: true` and counts `repeat`. A first erasure reads what it kept from that row's insert and reads the ledger once, before its batch.
- Updated dependencies [4924f5b]
  - @shared/crypto@0.18.7
  - @shared/db-utils@0.15.2
  - @zap/db@0.7.16
  - @shared/osn-auth-client@0.8.25

## 0.13.8

### Patch Changes

- Updated dependencies [914df0d]
  - @shared/observability@0.29.0
  - @shared/crypto@0.18.6
  - @shared/osn-auth-client@0.8.24

## 0.13.7

### Patch Changes

- @shared/crypto@0.18.5
  - @shared/osn-auth-client@0.8.23

## 0.13.6

### Patch Changes

- @shared/crypto@0.18.4
  - @shared/osn-auth-client@0.8.22

## 0.13.5

### Patch Changes

- 358527e: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [358527e]
- Updated dependencies [b7848e3]
  - @zap/db@0.7.15
  - @shared/crypto@0.18.3
  - @shared/db-utils@0.15.1
  - @shared/observability@0.28.4
  - @shared/osn-auth-client@0.8.21
  - @shared/rate-limit@0.4.4

## 0.13.4

### Patch Changes

- @shared/crypto@0.18.2
  - @shared/osn-auth-client@0.8.20

## 0.13.3

### Patch Changes

- ff2d5cc: `@shared/db-utils` adds `@shared/db-utils/replay-engine` (`runReplayCall`, `checkReplayWindow`, `ReplayWindowChanged`), the one loop a product's deletion replay runs a call through. osn-api's and zap-api's replays run on it, and their routes answer the same.
- Updated dependencies [ff2d5cc]
  - @shared/db-utils@0.15.0
  - @zap/db@0.7.14
  - @shared/crypto@0.18.1
  - @shared/osn-auth-client@0.8.19

## 0.13.2

### Patch Changes

- b8fc677: osn-api's ARC key ids carry one MAC, keyed from `OSN_ARC_KID_SECRET` alone; `INTERNAL_SERVICE_SECRET` keys none. `ArcKidSecrets` holds only `kidSecret`. A deployed osn-api refuses to boot while the kid secret is unset or shorter than 32 characters, and every osn-api while it equals `INTERNAL_SERVICE_SECRET`. The secret inventory requires it on osn-api, zap-api and cire-api on both tiers. Apps still take a 4-part key id when either MAC part verifies. zap-api logs once per app build when its kid secret is too short to check a key id.
- Updated dependencies [b8fc677]
  - @shared/crypto@0.18.0
  - @shared/osn-auth-client@0.8.18

## 0.13.1

### Patch Changes

- Updated dependencies [bffe977]
  - @shared/db-utils@0.14.1
  - @zap/db@0.7.13
  - @shared/crypto@0.17.17
  - @shared/osn-auth-client@0.8.17

## 0.13.0

### Minor Changes

- 9c34059: After a D1 Time Travel restore, the operator can apply each product's deletion records again. osn-api and zap-api each gain `POST /internal/deletion-records/replay`, behind their own optional secrets `OSN_DELETION_REPLAY_SECRET` and `ZAP_DELETION_REPLAY_SECRET` (off while unset or under 32 characters). The replay reads the records from a minute before the restore point to the minute the restore finished and applies what each says was done, bounded to the ids it lists; anything it cannot settle goes to an operator list in the product's private bucket. Answers carry counts only.

  osn-api holds every deletion job that stood at the restore point: `deletion_jobs` gains `replay_hold` and `replay_since`, the fan-out and hard-delete sweeps skip a held job, and only the operator releases one, by its key. The cron also skips both deletion sweeps while `sweep/stop` sits in `osn-deletion-records`.

  `@shared/db-utils` adds `./deletion-replay`: the window, cursor, operator lists and sweep stop. A withdrawal's record that lands after its write timed out now stays, unless the database refused the withdrawal. `@shared/infra` lists the two secrets as optional production secrets; `@musubi/infra` and `@zap/infra` name them as unset on dev.

### Patch Changes

- Updated dependencies [9c34059]
  - @shared/db-utils@0.14.0
  - @zap/db@0.7.12
  - @shared/crypto@0.17.16
  - @shared/osn-auth-client@0.8.16

## 0.12.12

### Patch Changes

- Updated dependencies [8c83c61]
  - @shared/db-utils@0.13.0
  - @zap/db@0.7.11
  - @shared/crypto@0.17.15
  - @shared/osn-auth-client@0.8.15

## 0.12.11

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @shared/crypto@0.17.14
  - @shared/db-utils@0.12.1
  - @shared/observability@0.28.3
  - @shared/osn-auth-client@0.8.14
  - @shared/rate-limit@0.4.3
  - @zap/db@0.7.10

## 0.12.10

### Patch Changes

- 20d219a: zap-api refuses an `OSN_API_URL` that is not `https://` outside local development, before its connection-status or register-service request leaves and before registration makes a key. Local development means `ZAP_ENV ?? OSN_ENV` is unset or `local`, as `isNonLocalEnv` reads the tier, and `NODE_ENV` is not `production`, so either a deployed tier var or `NODE_ENV=production` alone turns the refusal on. The error reads `OSN_API_URL must use https:// outside local development`. Neither request follows a redirect: a 3xx answer fails the call, so consent fails closed and registration throws.

  `registerWithOsnApi` reads local development the same way when `INTERNAL_SERVICE_SECRET` is unset: outside it, the call throws, and a deployed Worker without the secret logs an error and retries registration on each request.

## 0.12.9

### Patch Changes

- Updated dependencies [c621f31]
  - @shared/crypto@0.17.13
  - @shared/osn-auth-client@0.8.13

## 0.12.8

### Patch Changes

- Updated dependencies [3615bbc]
  - @shared/db-utils@0.12.0
  - @zap/db@0.7.9
  - @shared/crypto@0.17.12
  - @shared/osn-auth-client@0.8.12

## 0.12.7

### Patch Changes

- @shared/crypto@0.17.11
  - @shared/osn-auth-client@0.8.11

## 0.12.6

### Patch Changes

- Updated dependencies [164012f]
  - @shared/db-utils@0.11.2
  - @zap/db@0.7.8
  - @shared/crypto@0.17.10
  - @shared/osn-auth-client@0.8.10

## 0.12.5

### Patch Changes

- Updated dependencies [1619320]
  - @shared/observability@0.28.2
  - @shared/crypto@0.17.9
  - @shared/osn-auth-client@0.8.9

## 0.12.4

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
  - @shared/crypto@0.17.8
  - @shared/db-utils@0.11.1
  - @shared/observability@0.28.1
  - @shared/osn-auth-client@0.8.8
  - @shared/rate-limit@0.4.2
  - @zap/db@0.7.7

## 0.12.3

### Patch Changes

- Updated dependencies [bb0450c]
  - @shared/observability@0.28.0
  - @shared/crypto@0.17.7
  - @shared/osn-auth-client@0.8.7

## 0.12.2

### Patch Changes

- Updated dependencies [6854ddf]
  - @shared/observability@0.27.1
  - @shared/crypto@0.17.6
  - @shared/osn-auth-client@0.8.6

## 0.12.1

### Patch Changes

- Updated dependencies [a4ca4f7]
  - @shared/observability@0.27.0
  - @shared/crypto@0.17.5
  - @shared/osn-auth-client@0.8.5

## 0.12.0

### Minor Changes

- 4b6fa55: Each accepted erasure request is recorded outside the database before it is written, so a D1 restore cannot lose it. `@shared/db-utils/deletion-records` holds the record (its kind, its time and ids only; the encoder refuses anything else), the R2, memory and missing stores, `withDeletionRecord`, which discards the record of a request refused after it was written, and `settleDeletionRecord`, which writes a request's outcome over its record or drops it, trying a failed store once more and logging a failure by kind, reason and key. osn-api records `DELETE /account`, `POST /account/restore` and `POST /profiles/delete`; zap-api records the account erasure osn-api's fan-out asks of it. A request whose record cannot be written answers 503 and writes nothing; a cancel goes ahead and logs the failure. The musubi and zap stacks declare `osn-deletion-records` and `zap-deletion-records`, private, each record deleted after 31 days, bound as `DELETION_RECORDS`, and production adopts them (`deletionRecordsBucket` in `@shared/infra`).

### Patch Changes

- Updated dependencies [4b6fa55]
  - @shared/db-utils@0.11.0
  - @zap/db@0.7.6
  - @shared/crypto@0.17.4
  - @shared/osn-auth-client@0.8.4

## 0.11.4

### Patch Changes

- Updated dependencies [a7432cd]
  - @shared/db-utils@0.10.1
  - @zap/db@0.7.5
  - @shared/crypto@0.17.3
  - @shared/osn-auth-client@0.8.3

## 0.11.3

### Patch Changes

- @shared/crypto@0.17.2
  - @shared/osn-auth-client@0.8.2

## 0.11.2

### Patch Changes

- @shared/crypto@0.17.1
  - @shared/osn-auth-client@0.8.1

## 0.11.1

### Patch Changes

- 8235ebd: Apps ask osn-api for the one ARC key a token names instead of the whole key list. `verifyOsnArcToken` (`@shared/osn-auth-client/arc`) fetches `<issuer>/.well-known/arc-jwks.json?kid=<ask>` and keeps an osn-api key four minutes from when its fetch started; it reads a whole-list answer the same way, so an osn-api on the earlier code still verifies. `resolvePublicKeyForKid`'s third argument is now a `KeyLookup` (`names`, the `from` URL, `ttlMs`), whose fetches share one flight per cache key apart from access-token fetches; two-argument calls are unchanged. `@shared/crypto/arc-kid` adds `ask` to `checkArcKid`'s lookup (the `<uuid>.<expiry>` and the parts shaped as MACs), `readArcKeyAsk`, which osn-api reads an ask with, and `holdsArcKidKey`.

  osn-api answers `?kid=`: an ask no osn-api could have minted a kid for gets no key and no read; a kid one of whose MACs verifies under a secret it holds is answered from the isolate's memory (a key found held a minute from its read's start, one not found 30 seconds; at most 1,024 keys and, apart, 128 absences; asks share a read for five seconds), with one primary-key read when not held; a kid it cannot verify is answered from memory when its key is held, and otherwise read under 30 a minute per app zone or address (per Cloudflare location), holding a key found and never an absence. An app's ask spends no other budget and calls no coordination store. The whole list keeps its minute budgets and per-zone hour budget; every address now shares one hour budget of 60. A failed key read answers 500. New counter `osn.arc.jwks.key_lookups`; `osn.arc.jwks.refused` gains reason `probe`. Zap's and Pulse's test stand-ins answer by kid.

- Updated dependencies [8235ebd]
  - @shared/crypto@0.17.0
  - @shared/osn-auth-client@0.8.0

## 0.11.0

### Minor Changes

- 1bf7502: osn-api's outbound ARC key ids can carry a MAC under `OSN_ARC_KID_SECRET`, a secret held for that alone, beside the one under `INTERNAL_SERVICE_SECRET`. `@shared/crypto/arc-kid` takes both secrets (`ArcKidSecrets`): `mintArcKid` puts one MAC in the kid for each secret of at least 32 characters, and `checkArcKid` admits a kid one of whose MACs verifies under a secret the app holds, answering what to look the key up by (`ArcKidLookup`), or `null`. A checked kid is looked up and cached by the `<uuid>.<expiry>` its verified MAC covers, through the new `names` argument of `resolvePublicKeyForKid` (`@shared/osn-auth-client/jwks-cache`), never by a part the app did not verify. `OsnArcVerification` takes `kidSecret` and `serviceSecret`. osn-api, Zap and Pulse read `OSN_ARC_KID_SECRET`; unset, each behaves as before. osn-api warns once per key, naming the secret, when either is too short to key a MAC. Every Worker ignores a kid secret equal to the service secret, and osn-api warns of it. The inventory lists the secret as optional for osn-api, zap-api and cire-api on dev and production, one value per tier; dev refuses one under 32 characters, or equal to `INTERNAL_SERVICE_SECRET` on a Worker holding both.

### Patch Changes

- Updated dependencies [1bf7502]
  - @shared/crypto@0.16.0
  - @shared/osn-auth-client@0.7.0

## 0.10.15

### Patch Changes

- Updated dependencies [c266b7f]
  - @shared/observability@0.26.6
  - @shared/crypto@0.15.14
  - @shared/osn-auth-client@0.6.1

## 0.10.14

### Patch Changes

- Updated dependencies [89d6af2]
  - @shared/db-utils@0.10.0
  - @shared/osn-auth-client@0.6.0
  - @zap/db@0.7.4
  - @shared/crypto@0.15.13

## 0.10.13

### Patch Changes

- @shared/crypto@0.15.12
  - @shared/osn-auth-client@0.5.12

## 0.10.12

### Patch Changes

- @shared/crypto@0.15.11
  - @shared/osn-auth-client@0.5.11

## 0.10.11

### Patch Changes

- Updated dependencies [9b7ecdc]
  - @shared/observability@0.26.5
  - @shared/crypto@0.15.10
  - @shared/osn-auth-client@0.5.10

## 0.10.10

### Patch Changes

- Updated dependencies [41c1a77]
  - @shared/crypto@0.15.9
  - @shared/osn-auth-client@0.5.9

## 0.10.9

### Patch Changes

- @shared/crypto@0.15.8
  - @shared/osn-auth-client@0.5.8

## 0.10.8

### Patch Changes

- Updated dependencies [5742a4e]
  - @shared/observability@0.26.4
  - @shared/crypto@0.15.7
  - @shared/osn-auth-client@0.5.7

## 0.10.7

### Patch Changes

- 6e266e1: Tests only: 12 cases and one assertion go, each against a remaining case seen failing with that case's behaviour broken; the non-numeric `limit` 422, the D1 non-member refusal and the erasure's parameter binding could not fail and now can, and the concurrent duplicate add reaches its unique-constraint catch on every run. The D1 tier gains a case that the consent gate fails closed and a check that a direct message lands exactly two members.

## 0.10.6

### Patch Changes

- Updated dependencies [db8c428]
  - @shared/observability@0.26.3
  - @shared/crypto@0.15.6
  - @shared/osn-auth-client@0.5.6

## 0.10.5

### Patch Changes

- Updated dependencies [adec70d]
  - @shared/crypto@0.15.5
  - @shared/observability@0.26.2
  - @shared/db-utils@0.9.5
  - @shared/osn-auth-client@0.5.5
  - @zap/db@0.7.3

## 0.10.4

### Patch Changes

- Updated dependencies [f040da3]
  - @zap/db@0.7.2
  - @shared/rate-limit@0.4.1
  - @shared/crypto@0.15.4
  - @shared/osn-auth-client@0.5.4

## 0.10.3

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
  - @shared/crypto@0.15.3
  - @shared/db-utils@0.9.4
  - @shared/observability@0.26.1
  - @shared/osn-auth-client@0.5.3
  - @zap/db@0.7.1

## 0.10.2

### Patch Changes

- Updated dependencies [05ca2d8]
  - @shared/observability@0.26.0
  - @shared/crypto@0.15.2
  - @shared/osn-auth-client@0.5.2

## 0.10.1

### Patch Changes

- @shared/crypto@0.15.1
  - @shared/osn-auth-client@0.5.1

## 0.10.0

### Minor Changes

- 582649a: Pulse and Zap take part in account deletion. Pulse's preview lists the upcoming events a person hosts, one action per series and per other event (one for all past 100), with the 14-day cancellation as the default; its erasure takes the answers and `deleteEverything`, keeps a cancelled event 14 days for its guests or deletes it, deletes the person's series and web sessions, and answers what it kept. `POST /internal/account-sessions/revoke` ends a person's Pulse web sessions. Zap's preview lists nothing; its erasure removes the person's memberships, deletes a chat left with no one, replaces their sender id on what stays with a deletion sentinel and wipes the body of a plain-text message they wrote, recording each account in `zap_account_purges`. Each erasure checks state as each write runs and answers a call that overlaps another with the same kept list; the preview and session-end bodies carry no account id, and the erasure body no email address. Both verify osn-api's ARC tokens against the keys osn-api publishes, treating an `INTERNAL_SERVICE_SECRET` under 32 characters as absent; Pulse's key registry and register-service routes are gone, and Zap's registry refuses keys for osn-api.

### Patch Changes

- Updated dependencies [582649a]
- Updated dependencies [582649a]
  - @zap/db@0.7.0
  - @shared/osn-auth-client@0.5.0
  - @shared/crypto@0.15.0
  - @shared/observability@0.25.1

## 0.9.58

### Patch Changes

- Updated dependencies [3437d4a]
  - @shared/observability@0.25.0
  - @shared/crypto@0.14.35
  - @shared/osn-auth-client@0.4.73

## 0.9.57

### Patch Changes

- @shared/crypto@0.14.34
  - @shared/osn-auth-client@0.4.72

## 0.9.56

### Patch Changes

- Updated dependencies [c34015f]
  - @shared/observability@0.24.2
  - @shared/crypto@0.14.33
  - @shared/osn-auth-client@0.4.71

## 0.9.55

### Patch Changes

- Updated dependencies [0d8f467]
  - @shared/observability@0.24.1
  - @shared/crypto@0.14.32
  - @shared/osn-auth-client@0.4.70

## 0.9.54

### Patch Changes

- 6e75a5f: Alchemy is the migrator of every production database. `flattenMigrations()` writes production's extra files (refusing placeholders for archived names, and the freeze of Wrangler's `d1_migrations`) and `migrationFiles()` lists them; `retainedD1Props()` names the `__alchemy_migrations` table; `read:live` reads each migrated database's ledger through D1's `/query`, keeping counts only, and the plan guard refuses a ledger Alchemy could not convert or would replay from, and a frozen ledger whose trigger is gone (`readLedger()`, `countLedger()`, `judgeLedger()`). The musubi and zap stacks declare `osn-db-prod` and `zap-db-prod` with their migrations, and `migrate:production` deploys each database alone before the release's deploy. The `[env.production]` D1 blocks of `osn/api` and `zap/api` name no `migrations_dir`, and `osn/db` and `zap/db` drop `db:migrate:prod`. `bun run --cwd shared/infra test:d1` proves the conversion on local copies of each database.
- Updated dependencies [6e75a5f]
  - @zap/db@0.6.19
  - @shared/crypto@0.14.31
  - @shared/osn-auth-client@0.4.69

## 0.9.53

### Patch Changes

- Updated dependencies [45c409b]
  - @shared/observability@0.24.0
  - @shared/rate-limit@0.4.0
  - @shared/crypto@0.14.30
  - @shared/osn-auth-client@0.4.68

## 0.9.52

### Patch Changes

- b5ff9b9: The production API Workers deploy through the Alchemy stacks. The musubi stack declares osn-api and its database on production, and the new zap production stack declares zap-api and its database; each adopts the existing Worker, database and Durable Object class by name, and a release migrates the database with Wrangler before the deploy.

  - `@shared/infra`: `apiWorker()` adopts a production Worker under its own name only; production secrets stay on the Worker (`source: "worker"` in the inventory), and the patched provider keeps every live secret an upload does not name. A new live read (`readProductionLive()`, `runReadLiveCli()`) gives the plan guard each adopted resource's live settings and secret names, and checks after a deploy that no secret went. The plan guard refuses creating a database or bucket, creating an API Worker that does not exist live, unbinding a Durable Object, and a release whose Worker lacks a required secret.
  - `@musubi/infra`, `@zap/infra`: `read:live` reads what the stack's adopted resources hold live; zap gains `plan:production`, `deploy:production` and `plan:guard`.
  - `@osn/api`, `@zap/api`: no hand-deploy script; production deploys only through the release workflow.

## 0.9.51

### Patch Changes

- Updated dependencies [f052448]
  - @shared/observability@0.23.0
  - @shared/crypto@0.14.29
  - @shared/osn-auth-client@0.4.67

## 0.9.50

### Patch Changes

- Updated dependencies [0821963]
  - @shared/observability@0.22.0
  - @shared/crypto@0.14.28
  - @shared/osn-auth-client@0.4.66

## 0.9.49

### Patch Changes

- Updated dependencies [cbd32bd]
- Updated dependencies [9d193fe]
  - @shared/observability@0.21.0
  - @shared/crypto@0.14.27
  - @shared/osn-auth-client@0.4.65

## 0.9.48

### Patch Changes

- Updated dependencies [64cb5fa]
  - @shared/observability@0.20.3
  - @shared/crypto@0.14.26
  - @shared/osn-auth-client@0.4.64

## 0.9.47

### Patch Changes

- @shared/crypto@0.14.25
  - @shared/osn-auth-client@0.4.63

## 0.9.46

### Patch Changes

- Updated dependencies [73043c4]
  - @zap/db@0.6.18
  - @shared/crypto@0.14.24
  - @shared/osn-auth-client@0.4.62

## 0.9.45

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
  - @shared/crypto@0.14.23
  - @shared/db-utils@0.9.3
  - @shared/observability@0.20.2
  - @zap/db@0.6.17
  - @shared/osn-auth-client@0.4.61

## 0.9.44

### Patch Changes

- f860728: Stop exporting symbols used only inside their own file, drop re-exports nothing imports, and delete declarations nothing reads. No behaviour changes.

## 0.9.43

### Patch Changes

- Updated dependencies [6dbdb99]
  - @shared/observability@0.20.1
  - @zap/db@0.6.16
  - @shared/crypto@0.14.22
  - @shared/osn-auth-client@0.4.60

## 0.9.42

### Patch Changes

- 08d9eaf: Workers tracing and logging move to Cloudflare's own observability. `@shared/observability/tracing` exports `WorkersTracingLive` and `installWorkersTracing`: a Worker installs its handler's `ctx.tracing`, and every sampled `Effect.withSpan` then joins the invocation's Workers trace as a custom span, beside Cloudflare's own handler, D1 and `fetch` spans. A mirrored span carries string, number and boolean attributes (a deny-listed key as `[REDACTED]`), marks a failure with `error.type` and error status, never an error message, and records no exception. On workerd the redacting logger now hands Workers Logs each entry as an object, through the console method of its level, so its keys are indexed, and lists no tracer logger there; elsewhere the tracer logger sees redacted input. Every logger scrubs a logged cause's failures and defects before rendering it, the mirror matches a deny-listed key on its last dotted segment too, and `loadConfig` parses `OTEL_EXPORTER_OTLP_HEADERS` only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.

  Removed, since nothing registered the global OpenTelemetry provider or propagator they needed: `instrumentedFetch` and the `./fetch` subpath (callers use `fetch`, which Cloudflare traces on a Worker), the workerd OTLP exporter `makeOtlpTracing`, the `traceparent` helpers, and the Elysia plugin's server span. `observabilityPlugin()` takes no options. No call between services carries trace context. osn-api installs `ctx.tracing` in `fetch` and `scheduled`, no longer flushes spans, and runs its cron sweeps on `runOsn`. `@shared/feature-flags` and `@shared/turnstile` drop their `@shared/observability` dependency.

- Updated dependencies [08d9eaf]
  - @shared/observability@0.20.0
  - @shared/crypto@0.14.21
  - @shared/osn-auth-client@0.4.59

## 0.9.41

### Patch Changes

- Updated dependencies [e6b19ae]
  - @shared/observability@0.19.5
  - @shared/crypto@0.14.20
  - @shared/osn-auth-client@0.4.58

## 0.9.40

### Patch Changes

- Updated dependencies [a56d73d]
  - @shared/observability@0.19.4
  - @shared/crypto@0.14.19
  - @shared/osn-auth-client@0.4.57

## 0.9.39

### Patch Changes

- Updated dependencies [ad20023]
  - @shared/observability@0.19.3
  - @shared/crypto@0.14.18
  - @shared/osn-auth-client@0.4.56

## 0.9.38

### Patch Changes

- Updated dependencies [432200d]
  - @shared/observability@0.19.2
  - @shared/crypto@0.14.17
  - @shared/osn-auth-client@0.4.55

## 0.9.37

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
  - @shared/crypto@0.14.16
  - @shared/db-utils@0.9.2
  - @shared/observability@0.19.1
  - @shared/osn-auth-client@0.4.54
  - @shared/rate-limit@0.3.10
  - @zap/db@0.6.15

## 0.9.36

### Patch Changes

- 66a7c30: `createChat` holds the member cap `addMember` holds: a chat starts with at most `MAX_CHAT_MEMBERS` (500) members, the creator included. A longer list, counted after duplicates and the creator are folded out, is refused with `MemberLimitReached` before any consent check or write, and `POST /chats` answers it with 422 `{ "error": "Member limit reached" }`. `MemberLimitReached.chatId` is null for a create.

  `removeMember` refuses to remove anyone from a DM, the member leaving included, with `InvalidDmMembership`, so a DM stays exactly two members after creation as well as at it. The refusal is held in the member delete's own condition, beside the last-admin rule, and `DELETE /chats/:id/members/:profileId` answers it with 422 `{ "message": "Cannot remove members from a DM" }`. A caller with no standing in the chat is answered as before, never told the chat is a DM.

  The public chat reads hold the class rule the writes hold: `GET /chats/:id` and `GET /chats/:id/members` answer a member of a c2b chat 409 `{ "message": "Not a c2c chat" }`, decided after the membership check so a caller with no standing still gets 404, and `GET /chats` lists c2c chats only and answers 422 to a c2b chat as its cursor. `assertMember` is now `assertC2cMember`, which checks both in one query.

- @shared/crypto@0.14.15
  - @shared/osn-auth-client@0.4.53

## 0.9.35

### Patch Changes

- 403cd83: Every write to a chat or its membership holds the requester's admin role as it runs, not only as an earlier read found it. Removing a chat member deletes the member only while the requester (when removing someone else) is still an admin, and an admin only while another admin stands: of two admins leaving at once one is refused with `LastAdmin`, a requester removed in the meantime is refused with `NotChatAdmin`, and a member who has already left answers `NotChatMember`. Adding a member inserts from the requester's own admin row, and renaming a chat updates only while that row stands, so a requester removed or demoted between the check and the write is refused with `NotChatAdmin` and nothing is written. The add's insert also holds the member cap: of two adds that both read the last free place, the second inserts nothing and is refused with `MemberLimitReached`.
- Updated dependencies [403cd83]
  - @shared/crypto@0.14.14
  - @shared/observability@0.19.0
  - @shared/rate-limit@0.3.9
  - @shared/osn-auth-client@0.4.52

## 0.9.34

### Patch Changes

- Updated dependencies [e54a834]
  - @shared/db-utils@0.9.1
  - @zap/db@0.6.14
  - @shared/crypto@0.14.13
  - @shared/osn-auth-client@0.4.51

## 0.9.33

### Patch Changes

- Updated dependencies [5bf9d31]
  - @shared/db-utils@0.9.0
  - @zap/db@0.6.13
  - @shared/crypto@0.14.12
  - @shared/osn-auth-client@0.4.50

## 0.9.32

### Patch Changes

- 75ebdfb: Move the monorepo's drizzle-orm from 1.0.0-rc.4 to 1.0.0-rc.5 and drizzle-kit to
  1.0.0-rc.5 in the db packages. The repository patch that keeps bound values out
  of drizzle's errors and logs is ported to rc.5 and now also drops `params` from
  the Effect query error's JSON.
- Updated dependencies [75ebdfb]
  - @shared/db-utils@0.8.3
  - @shared/crypto@0.14.11
  - @zap/db@0.6.12
  - @shared/osn-auth-client@0.4.49

## 0.9.31

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @shared/crypto@0.14.10
  - @shared/db-utils@0.8.2
  - @shared/observability@0.18.12
  - @shared/osn-auth-client@0.4.48
  - @shared/rate-limit@0.3.8
  - @zap/db@0.6.11

## 0.9.30

### Patch Changes

- Updated dependencies [a3364fb]
  - @shared/observability@0.18.11
  - @shared/crypto@0.14.9
  - @shared/osn-auth-client@0.4.47

## 0.9.29

### Patch Changes

- 961a09e: The dev tier is built in its own Cloudflare account by three new Alchemy stacks here and the cire stack, deployed from `deploy.yml`.

  - `@shared/infra`: every dev host derived from one `DEV_DOMAIN`, a guard that refuses a stack run against the wrong account or with a `.env` file Bun would load, a migrations flattener, prebuilt Workers with assets and sites with an entry module, seed imports, the stack-to-Worker map, `plainVars` for the names a tier holds as plain vars while another holds them as secrets, the `dev-hosts` and `plan-summary` commands, a check that refuses a prebuilt site not built for the stage's hosts, and on dev a `requireSecrets` refusal of a live Stripe key or a short dev sign-in secret. `secrets:check-github` also requires the secrets only workflows read (`WORKFLOW_SECRETS`: on dev `ASTRO_KEY` and the Access service token) and, on dev, the read-only account token. `token:check` takes `--tier`, and on dev also refuses a token that can act on another account's zone, a production zone, or no `DEV_DOMAIN` zone.
  - `@musubi/infra` (osn-api, its database and seed, musubi social, musubi landing), `@zap/infra` (zap-api and its first dev database) and `@pulse/infra` (pulse landing): the stacks, with version preview URLs off on every Worker.
  - `@pulse/landing`: `/api/geo` moves into one handler shared by the Pages Function and a new Worker entry, which serves it on dev beside the assets.
  - `@osn/api`, `@osn/db`, `@zap/api`, `@zap/db`: the old dev tier's Wrangler deploy and migration paths are gone (`[env.dev]` in `osn/api/wrangler.toml`, `db:migrate:dev`, zap-api's `deploy:dev`). Production configs are unchanged.

- Updated dependencies [961a09e]
  - @zap/db@0.6.10
  - @shared/crypto@0.14.8
  - @shared/osn-auth-client@0.4.46

## 0.9.28

### Patch Changes

- 569c73b: Dependency maintenance. The `effect` family moves from 4.0.3 to 4.0.5, a
  patch release. Audit fixes take `fast-uri` to 3.1.8, `http-cache-semantics` to
  4.3.0 and `smol-toml` to 1.9.0, and `valibot` is overridden to ^1.4.2 so the
  `@prisma/dev` tree stops pinning 1.2.0. No runtime API changes are expected
  from these bumps; the repo's typecheck and test suites pass, apart from three
  `cire/host` component tests that also fail on the base branch.
- Updated dependencies [569c73b]
  - @shared/crypto@0.14.7
  - @shared/db-utils@0.8.1
  - @shared/observability@0.18.10
  - @zap/db@0.6.9
  - @shared/osn-auth-client@0.4.45

## 0.9.27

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
  - @shared/crypto@0.14.6
  - @zap/db@0.6.8
  - @shared/osn-auth-client@0.4.44

## 0.9.26

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

- Updated dependencies [fa0f54a]
  - @shared/crypto@0.14.5
  - @shared/db-utils@0.7.6
  - @shared/observability@0.18.9
  - @shared/osn-auth-client@0.4.43
  - @shared/rate-limit@0.3.7
  - @zap/db@0.6.7

## 0.9.25

### Patch Changes

- ddece0f: Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.
- Updated dependencies [ddece0f]
  - @shared/crypto@0.14.4
  - @shared/db-utils@0.7.5
  - @shared/observability@0.18.8
  - @shared/rate-limit@0.3.6
  - @zap/db@0.6.6
  - @shared/osn-auth-client@0.4.42

## 0.9.24

### Patch Changes

- 7dc62af: Update Wrangler across Worker and D1 workspaces. Enable unredacted native traces in local and dev Worker tiers, and configure query-string redaction while production and staging trace rollout is gated on live URL checks.
- Updated dependencies [7dc62af]
  - @zap/db@0.6.5
  - @shared/crypto@0.14.3
  - @shared/osn-auth-client@0.4.41

## 0.9.23

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.
- Updated dependencies [6b5f538]
  - @shared/crypto@0.14.2
  - @shared/db-utils@0.7.4
  - @shared/observability@0.18.7
  - @shared/osn-auth-client@0.4.40
  - @shared/rate-limit@0.3.5
  - @zap/db@0.6.4

## 0.9.22

### Patch Changes

- Updated dependencies [02e80c7]
  - @shared/observability@0.18.6
  - @shared/crypto@0.14.1
  - @shared/osn-auth-client@0.4.39

## 0.9.21

### Patch Changes

- 0da7ae1: Queries that filter by a list of ids now bind the list as one JSON parameter (`jsonEachIn`) instead of one parameter per id, so their parameter count no longer grows with the list and cannot pass D1's limit of 100: in `@osn/api` the profile and organisation search probes, the graph list hydrations, the profile-display batch read, the account-email lookup and the erasure, export and passkey reads; in `@pulse/api` the data-subject export and the erasure batch; in `@zap/api` the export reads.

  `@pulse/api`: `/internal/account-export` accepts at most 50 profile ids, the same cap as `/internal/account-deleted`, and answers 422 above it.

## 0.9.20

### Patch Changes

- Updated dependencies [f2f244d]
  - @shared/crypto@0.14.0
  - @shared/observability@0.18.5
  - @shared/osn-auth-client@0.4.38

## 0.9.19

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.
- Updated dependencies [7f0b645]
  - @shared/crypto@0.13.11
  - @shared/db-utils@0.7.3
  - @shared/observability@0.18.4
  - @shared/osn-auth-client@0.4.37
  - @shared/rate-limit@0.3.4
  - @zap/db@0.6.3

## 0.9.18

### Patch Changes

- Updated dependencies [b02b9be]
  - @shared/osn-auth-client@0.4.36

## 0.9.17

### Patch Changes

- a575226: `drizzle-orm` is patched so a failed query's error message carries only the SQL
  text, and its bound values sit on a non-enumerable `params` field. A failed
  write no longer puts personal data into log lines, `String(e)` reasons or
  exported span exceptions. `@shared/dev-urls`: its test mirroring the cire
  `WEB_ORIGIN` rule follows the stricter exact-origin check.

## 0.9.16

### Patch Changes

- Updated dependencies [0a37a96]
  - @shared/db-utils@0.7.2
  - @zap/db@0.6.2
  - @shared/crypto@0.13.10
  - @shared/osn-auth-client@0.4.35

## 0.9.15

### Patch Changes

- b229bf5: Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner.
  Comments and test strings only; no behaviour changes.
- Updated dependencies [b229bf5]
  - @shared/crypto@0.13.9
  - @shared/osn-auth-client@0.4.34

## 0.9.14

### Patch Changes

- 76aa4f6: Point code comments at the wiki's new layout. The wiki now has one folder per
  product (`osn/`, `musubi/`, `pulse/`, `cire/`, `zap/`) and `shared/` for what
  applies to all of them, so references such as `wiki/systems/rate-limiting.md`
  now read `wiki/shared/rate-limiting.md`. Comments only; no behaviour changes.
- Updated dependencies [76aa4f6]
  - @shared/observability@0.18.3
  - @shared/crypto@0.13.8
  - @shared/osn-auth-client@0.4.33

## 0.9.13

### Patch Changes

- Updated dependencies [d326ae3]
  - @shared/observability@0.18.2
  - @shared/crypto@0.13.7
  - @shared/osn-auth-client@0.4.32

## 0.9.12

### Patch Changes

- 98fd9ee: Take the patch-tier dependency upgrades from the 2026-09-11 review: `jose`
  6.2.10 → 6.2.12 (refactors and performance work on the JWS/JWE cores and the
  JWKS key-import path, no semantic change to any acceptance check),
  `@elysiajs/openapi` 1.4.15 → 1.4.16 (additive — OpenAPI 3.1, regex path scopes,
  `withHeaders` headers), `@kobalte/core` 0.13.13 → 0.13.14 (three bug fixes,
  including `aria-hidden` preserved during modal handoff) and `@upstash/redis`
  1.38.3 → 1.38.4.

  The `@upstash/redis` release is a read-your-writes fix, not the CI-only change
  its commit range suggests: 1.38.3 wrote the `upstash-sync-token` header onto the
  client _after_ the request headers were merged, so the token only reached
  Upstash on the following call and every read was one request behind on replica
  consistency. `readYourWrites` defaults on and `shared/redis/src/upstash.ts` does
  not disable it, so this covers the rate-limit counters and the ceremony stores.

  `@elysiajs/openapi` 1.4.16 also changes what the generator emits, which the
  OpenAPI freshness job catches: nullable schemas now carry `nullable: true`
  beside a type array rather than beside an `anyOf`, and
  `stripRedundantNullable` only recognised the `anyOf` spelling. It now accepts
  either, so the shipped documents stay free of a keyword OpenAPI 3.1 does not
  have. `shared/openapi/*.json` are regenerated: 3.1.2 rather than 3.1.0 (the
  plugin sets the version itself now, so the hard-coded value in each app's
  `documentation` block is dropped), and one `anyOf` of consts is emitted as an
  `enum`. The Swift package builds against both regenerated documents.

- Updated dependencies [98fd9ee]
  - @shared/crypto@0.13.6
  - @shared/osn-auth-client@0.4.31

## 0.9.11

### Patch Changes

- Updated dependencies [73a8454]
  - @shared/observability@0.18.1
  - @shared/crypto@0.13.5
  - @shared/osn-auth-client@0.4.30

## 0.9.10

### Patch Changes

- Updated dependencies [f756993]
  - @shared/observability@0.18.0
  - @shared/crypto@0.13.4
  - @shared/osn-auth-client@0.4.29

## 0.9.9

### Patch Changes

- Updated dependencies [46023fa]
  - @shared/observability@0.17.0
  - @shared/crypto@0.13.3
  - @shared/osn-auth-client@0.4.28

## 0.9.8

### Patch Changes

- Updated dependencies [5e47301]
  - @shared/observability@0.16.0
  - @shared/crypto@0.13.2
  - @shared/osn-auth-client@0.4.27

## 0.9.7

### Patch Changes

- @shared/crypto@0.13.1
  - @shared/osn-auth-client@0.4.26

## 0.9.6

### Patch Changes

- Updated dependencies [d287d72]
  - @shared/crypto@0.13.0
  - @shared/observability@0.15.0
  - @shared/osn-auth-client@0.4.25

## 0.9.5

### Patch Changes

- 13d8ee3: Separate OSN, the system, from Musubi, our implementation of it.

  OSN is now the headless core — identity, the social graph, authorisation and
  the OpenID Connect issuer — with no user interface, runnable by anyone for
  their own private social graph. Musubi is our implementation and the product
  built on it: the social app, its marketing site, the brand, and the
  `musubi.social` instance we host.

  `@osn/social` becomes `@musubi/social` and `@osn/landing` becomes
  `@musubi/landing`, both moving to a new top-level `musubi/` workspace
  directory. The backend packages, `@osn/ui`, the shared packages and every
  wire-level identifier — the `osn-access` and `osn-step-up` token audiences,
  `/.well-known/jwks.json`, claim names, the pairwise subject derivation and the
  ARC token format — keep the OSN name, because an independent implementation has
  to match them to interoperate. That is the rule the split now runs on: if
  another implementation must use the same string, it is OSN; otherwise it is
  Musubi.

  The remaining packages change only in the references they carry. Two of them
  were resolving the moved package by filesystem path rather than by package name
  — `tools/lab/src/lab.css` and `tools/metrics/src/metrics.css` both `@import`
  the social app's stylesheet — and would have failed to build without the
  update.

  Two repository guards learned about the new directory: `fmt` and `fmt:check`
  hardcode the list of workspace directories oxfmt walks, and
  `scripts/validate-changesets.sh` builds its known-workspace-name set from a
  hardcoded `find`. Neither would have reported anything unusual; the format
  check would simply have stopped covering two packages.

  Cloudflare Pages project names (`osn-social`, `osn-social-dev`, `osn-landing`)
  are deliberately unchanged — renaming a Pages project attached to a live apex
  is a deploy operation, not a rename.

## 0.9.4

### Patch Changes

- Updated dependencies [3447d5b]
  - @shared/crypto@0.12.0
  - @shared/osn-auth-client@0.4.24

## 0.9.3

### Patch Changes

- b2b6b70: Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@osn/api` and `@pulse/api`, using the same treatment established there.

- Updated dependencies [b2b6b70]
  - @shared/crypto@0.11.3
  - @shared/observability@0.14.3
  - @shared/osn-auth-client@0.4.23

## 0.9.2

### Patch Changes

- Updated dependencies [b78deb7]
  - @shared/observability@0.14.2
  - @shared/crypto@0.11.2
  - @shared/osn-auth-client@0.4.22

## 0.9.1

### Patch Changes

- Updated dependencies [6474854]
  - @shared/crypto@0.11.1
  - @shared/db-utils@0.7.1
  - @shared/observability@0.14.1
  - @shared/osn-auth-client@0.4.21
  - @zap/db@0.6.1

## 0.9.0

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

- d3af349: Apply the Effect v4 combinator renames and the Cause/Runtime rework.

  Renames resolved from upstream's generated reference: `catchAllDefect` →
  `catchDefect`, `catchAllCause` → `catchCause`, `catchAll` → `catch`, `either` →
  `result`, `forkDaemon` → `forkDetach`, `zipRight` → `andThen`, `dieMessage` →
  `die(new Error(…))`, `Layer.scoped` → `Layer.effect`, `Cause.failureOption` →
  `Cause.findErrorOption`. The `Either` module became `Result`, whose variants are
  tagged `Success`/`Failure` and carry `success`/`failure` rather than
  `right`/`left`.

  `Runtime.isFiberFailure` and `FiberFailureCauseId` are gone: v4's runner rejects
  with `Cause.squash(cause)`, which is the typed failure itself, so the two
  osn-api error-shaping helpers no longer unwrap anything. That changes one thing
  on a security path — `Cause.squash` surfaces a _defect_ where v3's
  `Cause.failureOption` returned `None` — and both helpers now document it.

  Adds a test asserting the Redis layer's finalizer runs on scope close. The
  `Layer.scoped` → `Layer.effect` rewrite would have leaked connections silently
  if the scope had been dropped: it type-checks either way, and nothing covered it.

  Second phase of the Effect v4 migration; the tree does not type-check until the
  `Schema` work lands.

- d3af349: Rebuild the logger for Effect v4, and fix a secret leak in annotation redaction.

  `redact()` matches the deny-list against an object's **keys**, and the v3 logger
  mapped over each annotation **value** — so it only ever saw a bare scalar with no
  key attached and passed it through. `Effect.annotateLogs({ accessToken })`
  reached the sink in clear, along with every other deny-listed key, on every tier.
  The record is now passed whole.

  v4 moved annotations off the logger's `Options` and onto the fiber, so redaction
  moves to the output side, wrapping `Logger.formatStructured`. `Logger.layer`
  replaces the whole active set, so `Logger.tracerLogger` is listed explicitly —
  omitting it drops log-to-span correlation silently. `LogLevel` is now string
  literals (`"Warn"`, not v3's `"Warning"`), and the minimum level is a
  `References.MinimumLogLevel` service rather than `Logger.minimumLogLevel`.

  Adds `PrettyLoggerLive` for the dev-server entrypoints, replacing v3's
  `Logger.pretty`. It exists as one export rather than eleven inline
  `Logger.layer([…])` arrays so `tracerLogger` has a single place to be got right.

  Local output loses ANSI colour for an indented structured rendering:
  `consolePretty` is opaque, so there is no seam to redact through it, and one
  redaction point covering every tier is the better trade.

  **The JSON severity field is now `level`, not `logLevel`.** Grafana queries,
  panels and alerts filtering on the old name match nothing and must be updated in
  Grafana Cloud by hand.

- d3af349: Migrate the Effect Schema surface of the four service packages to v4.

  v3's constraint combinators are v4 _checks_, applied through a schema's
  `.check(...)` rather than `.pipe(...)`: `maxLength`/`minLength`/`minItems`/
  `maxItems` collapse onto `isMaxLength`/`isMinLength`, `int` becomes `isInt`, and
  `between(a, b)` becomes `isBetween({ minimum, maximum })` — still inclusive at
  both ends, so no range moved. `Schema.filter` becomes
  `Schema.check(Schema.makeFilter(…))`, and because a v4 filter carries its own
  failure message in its return value, the `{ message: () => "…" }` option becomes
  the predicate returning that string; every validator keeps its exact wording.
  `Schema.Literal` takes a single literal, so enums (and the spreads over
  `SUPPORTED_CURRENCIES`, `SHARE_SOURCES` and `INTEREST_CATEGORIES`) become
  `Schema.Literals([…])`. `Schema.decodeUnknown` becomes
  `Schema.decodeUnknownEffect`, and `Schema.Record` takes its key and value
  positionally.

  Three copies of a workaround are deleted rather than ported. `@pulse/api`'s
  events, series and discovery services each carried a hand-rolled "validate the
  string, then transform to a Date" pair because v3's `DateFromString` accepted a
  string that parses to an Invalid Date. v4's rejects it, so all three are now
  `Schema.DateFromString`.

  `@osn/client`'s `isAuthExpiredError` keeps all three of its arms, but the
  comments no longer claim a `FiberFailure` is what arrives: v4 removed the
  wrapper and `runPromise` rejects with the squashed error itself, so `instanceof`
  now carries the common path. The printout arm stays for a consumer bundle built
  against v3, and for any boundary that strips both the prototype and the `_tag`.

  Every migrated check was verified to still _reject_, not merely type-check.

- d3af349: Drop five `Logger` imports left dead by the v4 logger rework, and finish the
  Effect v4 migration: with `@cire/api` moved off v3 in the same change, the
  whole monorepo type-checks and passes its tests under Effect v4.

  The observability change is the test-only one: `Logger.layer` replaces the
  whole active logger set, so the default logger that used to emit a separate
  "Fiber terminated…" stack dump is gone, and a capture is now exactly the
  entry under test.

- d3af349: Redact the pretty logger, stop a deployed Worker from using it, and stop
  `redact` from killing the fiber that logged.

  `layer.ts` claimed `Logger.consolePretty()` was "opaque, so there is no seam to
  redact through", and the v4 migration gave up ANSI colour on the `local` tier on
  that basis. The claim was false. v4 exposes the entry on the **input** side:
  `Logger.Options` carries `message`, and the pretty logger reads annotations as
  `fiber.getRef(References.CurrentLogAnnotations)`. Shadowing both and delegating
  to an untouched `consolePretty` redacts it while Effect keeps ownership of
  colour, log spans, `LogToStderr`, `ConsoleRef` and the fiber id.

  So `PrettyLoggerLive` is redacted now, and `local` gets colour back — the
  colour-for-redaction trade was never a real trade. The unredacted-logger
  category is gone from the codebase entirely, which is the point: no call site
  can pick the wrong one.

  `redact` gained an `Error` branch returning a real `Error` with scrubbed own
  properties, so the stack traces the pretty logger exists for survive the scrub.
  Nothing changes on the JSON path, where `formatStructured` has already flattened
  values before `redact` sees them.

  `redact` also no longer **throws** on cyclic input; it returns `[Circular]`. It
  runs inside the logger on every deployed tier, so `Effect.logError("x", err)`
  with a looping `cause` chain was killing the fiber that logged. A logger must
  not be able to do that. The primitive fast path is untouched.

  `zap/api/src/index.ts` is a deployed Worker (`main = "src/index.ts"`, route
  `zap.cireweddings.com`) and was the only non-dev-server consumer of
  `PrettyLoggerLive` — so its two registration log lines had no redaction, no
  minimum log level, no span correlation, and emitted multi-line ANSI into Workers
  Logs, which is exactly what the `dev` tier is denied the pretty logger for. It
  now builds `makeLoggerLayer` from the workerd-safe subpaths, memoised per
  isolate. No secret was reaching those lines today — all four reachable throw
  sites in `registerWithOsnApi` are benign — the problem was the shape.

  shared/observability: 92 -> 101. zap/api: 179, unchanged.

- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
  - @zap/db@0.6.0
  - @shared/crypto@0.11.0
  - @shared/db-utils@0.7.0
  - @shared/observability@0.14.0
  - @shared/osn-auth-client@0.4.20

## 0.8.37

### Patch Changes

- Updated dependencies [8fca0c0]
  - @shared/observability@0.13.8
  - @shared/crypto@0.10.18
  - @shared/osn-auth-client@0.4.19

## 0.8.36

### Patch Changes

- Updated dependencies [613c916]
  - @shared/db-utils@0.6.6
  - @zap/db@0.5.14
  - @shared/crypto@0.10.17
  - @shared/osn-auth-client@0.4.18

## 0.8.35

### Patch Changes

- 0312c9e: Take @cloudflare/workers-types 5.20260830.1 (from 4.20260702.1). This also fixes a peer range nobody had noticed: wrangler 4.127.1 declares an optional peer on `@cloudflare/workers-types` `^5.20260722.1`, which the old `^4.20260702.1` pin did not satisfy. Types only, no runtime change.
- d96da64: Clear six new high advisories and refresh a lockfile that had drifted behind its own ranges.

  `fast-uri` 3.1.5 → 3.1.7. Four high advisories against 3.1.5 landed on 2026-09-02 (GHSA-5jgf-p345-68v8, GHSA-f65p-4m7j-42xc, GHSA-fph4-wmhf-6fwf, GHSA-jqff-g426-hqxp — two SSRF, two host confusion) and the pre-push `bun audit` gate went red. Taking 3.1.6, which is what those four advisories name as fixed, would have left two more: 3.1.7 also fixes GHSA-qw65-cvwx-89v3 (authority injection via an unvalidated port in `serialize()`) and GHSA-58mr-gqgx-xq4g (host confusion via unbalanced IP-literal brackets), neither of which is in the public advisory database yet, so no audit tool reports them. Reachability is the Astro language server only — `ajv` appears once in the lockfile, under `@astrojs/check`, and no deployed Worker or shipped bundle contains it. `smol-toml` 1.6.1 → 1.8.0 is the same shape: 1.7.1 carries the fix for GHSA-7w5x-hrqm-74c2, also absent from the database.

  The rest is lockfile lag. The dependency sweep in this stack raised every declared range, but `bun.lock` stayed behind versions those ranges already admitted: `esbuild` 0.28.2, `postcss` 8.5.26, `picomatch` 4.0.7, `sharp` 0.35.4 (libvips 1.3.3), `js-yaml` 4.3.2, `ws` 8.21.3, `devalue` 5.9.2, `happy-dom` 20.12.2, `@cloudflare/workers-types` 5.20260903.1. Two are worth knowing about rather than just taking: `ws` 8.21.1 **lowers the `maxBufferedChunks` and `maxFragments` defaults** and counts empty fragments toward the limit, which is a behaviour change inside a patch and touches Zap's WebSocket surface; `picomatch` 4.0.5–4.0.7 are all matching-semantics fixes, so glob-driven config can shift.

  `astro` 7.2.9 → 7.2.10 is the one with deployed consequences. It fixes an SSR manifest placeholder not being replaced when the server build is minified, which caused a runtime `Invalid URL` crash at server boot. It is pinned to 7.2.10 rather than left to float: 7.3.0 and 7.3.1 clear the three-day soak but not the fourteen-day rule for a minor, so they wait.

  Two overrides were correcting themselves in the wrong direction and are fixed here. `undici` was pinned `^7.29.0` while `jsdom` 30 declares `undici ^8.9.0` and `unifont` 0.7.5 declares `^8.0.0` — a floor being used as a ceiling, holding both consumers a whole major below what they were written for and cutting the tree off from undici 8 security fixes. Raised to `^8.9.0` (resolves 8.10.1). Because top-level `miniflare` 4 pins undici at exactly 7.28.0 and the wrangler-nested miniflare 5 alpha pins 7.29.0, this was verified rather than assumed: type check, the full test suite, the Miniflare D1 tier, all four Worker builds, and a real `wrangler dev --local` boot of `osn-api` on workerd, which serves 200 on `/health`, `/.well-known/jwks.json` and `/` with no errors. `postcss` and `picomatch` were likewise below what `vite` 8.2.2 asks for (`^8.5.26` and `^4.0.5`), a floor gap opened by raising vite earlier in this stack.

  Also: the `protobufjs` override matched nothing in the lockfile and is removed, and `bunfig.toml`'s note on the removed `fast-uri` soak exclusion claimed the package "parses URIs on the request path via ajv", which is not true of this tree and would have mispriced exactly the decision this changeset had to make.

  One source change, in `cire/api/tests/index.test.ts`: `@cloudflare/workers-types` 5.20260903.1 makes `recordException` a required member of `Span`, so the test's `StubSpan` gains it, typed off the interface rather than restated so the next daily types release cannot drift it.

- 00ed19f: Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to. Runtime: effect 3.22.1, elysia 1.4.30, @effect/platform 0.97.1, solid-js 1.9.15, @solidjs/router 0.16.3, @solidjs/start 2.0.4, @kobalte/core 0.13.13, motion 12.43.0, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, @simplewebauthn/server 13.3.3, @upstash/redis 1.38.3, @growthbook/growthbook 1.7.0, cropperjs 2.2.0. Tooling and types: vite 8.2.2, vitest 4.1.11 (with @vitest/browser, @vitest/browser-playwright and @vitest/coverage-istanbul), wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0, turbo 2.10.12, lefthook 2.1.12, portless 0.15.6, @types/leaflet 1.9.22, @types/three 0.185.4.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

  Two consequences of the wrangler bump that the version list does not show, recorded here so they are accepted rather than discovered. Wrangler 4.127.1 nests `miniflare@5.20260828.0-alpha` — an alpha build of the local Workers runtime — under both itself and `@cloudflare/vite-plugin`, so `wrangler dev` and the vite plugin now run on a prerelease. The top-level `miniflare` stays stable at 4.20260730.0, so the `test:d1` tier is untouched. The three-day `minimumReleaseAge` soak still applies to the alpha and `minimumReleaseAgeExcludes` is empty, so nothing here skips the gate. Separately, raising `vite` to 8.2.2 raises what vite requires: it now asks for `postcss ^8.5.26` and `picomatch ^4.0.5`, both above the floors the root overrides pin. Those floors are corrected in a later PR in this stack rather than here, because they need a lockfile refresh.

- Updated dependencies [0312c9e]
- Updated dependencies [d96da64]
- Updated dependencies [01437b3]
- Updated dependencies [00ed19f]
  - @shared/db-utils@0.6.5
  - @zap/db@0.5.13
  - @shared/crypto@0.10.16
  - @shared/observability@0.13.7
  - @shared/osn-auth-client@0.4.17
  - @shared/rate-limit@0.3.3

## 0.8.34

### Patch Changes

- 853367f: Take jose 6.2.10 (from 6.2.4). Releases 6.2.5 through 6.2.10 are all JOSE and JWT input-validation hardening: reject characters outside the Base64URL alphabet, reject invalid UTF-8 in JOSE headers and JWT claims sets, reject truncated ASN.1 key data, reject duplicate `crit` values, reject an unencoded payload in the JWS Compact Serialization, compare claim values correctly for falsy validation options, and enforce verification key metadata from a JWKS. jose sits under both the ARC service-to-service tokens and the five-minute osn-access JWTs, so this is parser hardening on the two token types where it matters most. No API change; the tightening only narrows what parses.
- Updated dependencies [853367f]
  - @shared/crypto@0.10.15
  - @shared/osn-auth-client@0.4.16

## 0.8.33

### Patch Changes

- 981ea54: Move every remaining colocated test file into its package's `tests/` tree, the
  layout `wiki/conventions/testing-patterns.md` has documented all along.

  `osn/landing` and `pulse/landing` kept their suites beside the source in `src/`
  (and `pulse/landing` a third under `functions/`); those now mirror `src/` under
  `tests/`. The three API packages' Miniflare-backed D1 suites move from
  `src/d1-integration.test.ts` to `tests/d1/d1-integration.test.ts` — they used to
  sit outside the vitest `include` glob by accident of living in `src/`, and are
  now excluded from it explicitly by path, so `bun run test:d1` stays the only
  thing that runs them. `tsconfig.json` gains `tests/**/*` wherever the tests were
  previously type-checked only because they lived under `src/`.

  No test bodies changed; only their location and the relative paths inside them.

  - @shared/crypto@0.10.14
  - @shared/osn-auth-client@0.4.15

## 0.8.32

### Patch Changes

- 350c4d7: Fold Zap's per-chat write and membership paths from several round trips into one.

  `sendMessage`, `listMessages` and `sendC2bMessage` each used to run a `SELECT`
  for the chat row and then a separate `assertMember` query for membership,
  paying two round trips before doing anything. All three now run a single
  `LEFT JOIN` between `chats` and `chat_members` scoped to the caller's
  `profileId`, reading chat existence and membership off one row (`memberId ===
  null` is the new non-member signal, in place of `assertMember`'s empty
  result set).

  `createChat`, `provisionC2bChat` and `sendC2bMessage` batch their multi-row
  writes (`commitBatch` from `@shared/db-utils`) instead of several sequential
  `Effect.tryPromise` awaits — atomic on D1's `db.batch`, sequential-but-safe on
  bun:sqlite. Member-row inserts are chunked at `MAX_MEMBER_ROWS_PER_INSERT` (20
  rows/statement, new in `zap/api/src/lib/limits.ts`) to stay under D1's
  ~100-bound-parameter ceiling per query on a chat created at the
  `MAX_CHAT_MEMBERS` (500) cap.

  `addMember`'s cap-plus-duplicate check is folded into one query
  (`count()` + a conditional `sum()` over `chat_members`, in place of a
  `COUNT(*)` followed by a separate indexed duplicate lookup), and the
  remaining concurrent-duplicate-add race — two adds of the same profile
  both passing the check before either inserts — is closed by catching the
  database's own unique-constraint failure on the follow-up INSERT and
  resolving it to `AlreadyMember` (409) instead of `DatabaseError` (500). The
  bounded `.cause`-chain walk this needs (`isUniqueConstraintFailure`, exported
  for its own unit tests) accounts for D1 wrapping every failure in
  `DrizzleQueryError` where bun:sqlite does not.

  `createChat` and `provisionC2bChat` now cap `memberProfileIds` at
  `MAX_CHAT_MEMBERS` — previously unbounded on `createChat`, so a caller could
  build a batched INSERT arbitrarily larger than D1 can execute in one
  invocation.

  The ARC-gated DSAR account-export route (`POST /internal/account-export`)
  gains an explicit cap: `profile_ids` over `MAX_EXPORT_PROFILE_IDS` (100, new
  limit) now returns 400 rather than letting the loaders' `IN (...)` clauses
  grow past D1's bound-parameter ceiling. Its c2b-message loader
  (`loadC2bMessages`) also replaces a two-query pair — c2b chat ids for the
  profiles, then messages by `inArray(messages.chatId, c2bChatIds)`, the second
  query's `IN` list unbounded in parameters — with a single three-table join
  scoped only by `profileIds`, and groups by `messages.id` rather than using
  `DISTINCT`: the join can duplicate a message row when two exported profiles
  share a chat, and the projection (`chatId`, `body`, `createdAt`) deliberately
  carries no `messages.id`, so a naive `DISTINCT` on the projected columns would
  collapse two genuinely different messages that share a body and the same
  second-resolution `createdAt` into one row and silently drop a message from a
  data subject's export.

  - @shared/crypto@0.10.13
  - @shared/osn-auth-client@0.4.14

## 0.8.31

### Patch Changes

- Updated dependencies [5c51a23]
  - @zap/db@0.5.12
  - @shared/crypto@0.10.12
  - @shared/osn-auth-client@0.4.13

## 0.8.30

### Patch Changes

- Updated dependencies [965c2ee]
  - @shared/observability@0.13.6
  - @shared/crypto@0.10.11
  - @shared/osn-auth-client@0.4.12

## 0.8.29

### Patch Changes

- 673ca2b: Enforce the chat class on every public chat operation, and finish the returned-row conversion.

  Four public operations never checked `chats.class`. `sendMessage` let a member of a `c2b` (consumer-to-business) chat write an encrypted message into it; `listMessages` served that chat's plaintext `body` column straight back, going round the ARC-gated reader that is supposed to be the only way to it; `removeMember` let a member leave a chat cire had authorised, which silently truncated their own DSAR export, because the export reaches c2b message bodies only through `chat_members`; and `updateChat`/`addMember` were closed to c2b chats only by accident, since such a chat has no admin for `assertAdmin` to reject. A `c2b` chat is defined as server-visible, moderatable and DSAR-exportable; a ciphertext row inside one is none of those — the account export filters on a non-null `body` so the row is dropped silently, and the internal reader renders it as an empty string with no signal that content was withheld. All of them now fail `NotC2cChat`, reported as 409, mirroring the check `sendC2bMessage` already made the other way round. On the two public message routes the class check runs _after_ the membership check — unlike its ARC-gated counterpart, because answering "not a c2c chat" to a stranger holding a chat id would tell them which ids are commercial.

  `addMember` and `updateChat` were the last two write paths still re-reading the row they had just written. They now return what they wrote, through `storedNow()` — and `updateChat` keeps the stored title when a request sends none, which is what Drizzle's omit-undefined `SET` does and what the read-back used to get right by accident.

  `zap/db`'s DDL lockstep test now also checks `drizzle/meta/`: `drizzle-kit generate` reads the journal and the latest snapshot rather than the `.sql` files, so a journal that has lost an entry makes the next generate re-emit a migration already applied to production.

- Updated dependencies [673ca2b]
  - @zap/db@0.5.11

## 0.8.28

### Patch Changes

- e382c40: Enforce the access-token `issuer` claim in every downstream verifier.

  `@shared/osn-auth-client` has always accepted an expected `iss`, but every consumer left it unset — deliberately, because a verifier that pins the issuer rejects every token minted before osn-api started stamping one, and the rollout had to be verifier-first. Access tokens live five minutes, so that window closed long ago: every live token carries `iss`, and leaving the check off means a token from any other OSN deployment verifies here as long as it is signed by a key that deployment's JWKS vouches for.

  `cire/api`, `pulse/api` and `zap/api` now pass the expected issuer on every `extractClaims` call. In pulse and zap the JWKS URL and the issuer travel as one `OsnTokenVerification` value rather than two loose strings, so a call site cannot supply one and silently forget the other — which is the failure mode that left this unenforced, since an unset expected issuer is not an error, it is simply no check.

  `OSN_ISSUER_URL` is now required in a deployed tier and must equal osn-api's own value byte for byte; a mismatch 401s every authenticated request, so the two flip in the same deploy. `zap/api` gains the var, which it did not read before. `@shared/crypto/testing`'s signer stamps the local issuer by default, so a suite that injects a test key mints tokens its routes accept; pass a different origin, or `null`, to exercise the rejection paths.

  Three things fell out of reviewing it. `extractClaims` now treats an expected issuer that is present but **empty** as a configuration failure rather than as "no issuer check" — an unset env var reaching the verifier was the one way this could look configured while checking nothing. The comparison normalises a trailing slash on both sides, since six hand-maintained `wrangler.toml` values feed it and `jose` compares byte for byte. And `zap/api` gains `OSN_ISSUER_URL`/`OSN_JWKS_URL` in the portless devloop, which it never had — every bearer-authenticated zap route was 401ing locally, and pinning the issuer is what made that visible.

- Updated dependencies [e382c40]
  - @shared/crypto@0.10.10
  - @shared/osn-auth-client@0.4.11

## 0.8.27

### Patch Changes

- 5d8417f: Drop a wasted read after every chat and message write, and stop `listC2bMessages` silently restarting at page 1 on an unknown cursor.

  The four write paths (`createChat`, `provisionC2bChat`, `sendMessage`, `sendC2bMessage`) re-read the row they had just inserted before returning it. Every column was already known, so that was one more sequential D1 round-trip per write for nothing — three to four on the enquiry hot path. They now return the values they wrote. Timestamps go through a new `storedNow()` helper because Drizzle stores `timestamp` columns as whole seconds: an untruncated `Date` would make a write's response disagree with every later read of the same row by up to 999ms.

  Both list paths now page with a composite `(createdAt, id)` keyset instead of a strict `createdAt <`. Second-resolution timestamps are not unique, so the old cursor silently skipped every message sharing the cursor's second — unreachable for ever once the page moved past it. `messages_chat_created_idx` gains `id` so the ordering stays index-satisfied. Within one second the display order is now unspecified rather than incidentally insertion-ordered; the fix for that needs millisecond storage and is tracked separately.

  `listC2bMessages` now fails with a validation error on a `before` cursor it cannot find, matching `listMessages`; the route answers 400 rather than 200-with-page-1, which used to send a paginating caller round the same page for ever. `chats_class_idx` is dropped — `EXPLAIN QUERY PLAN` gives an identical plan with and without it, so it was write amplification only.

- Updated dependencies [5d8417f]
  - @zap/db@0.5.10

## 0.8.26

### Patch Changes

- @zap/db@0.5.9
- @shared/crypto@0.10.9
- @shared/osn-auth-client@0.4.10

## 0.8.25

### Patch Changes

- Updated dependencies [8fac137]
  - @shared/crypto@0.10.8
  - @shared/osn-auth-client@0.4.9

## 0.8.24

### Patch Changes

- Updated dependencies [ee304e6]
  - @shared/osn-auth-client@0.4.8

## 0.8.23

### Patch Changes

- ee195a3: Add missing test coverage: the UNIQUE-constraint conflict branch in
  `completeEmailChange`, and route-level 401 coverage for an expired bearer
  access token on a protected Pulse and Zap route.

## 0.8.22

### Patch Changes

- Updated dependencies [b219759]
  - @shared/osn-auth-client@0.4.7
  - @zap/db@0.5.8
  - @shared/crypto@0.10.7

## 0.8.21

### Patch Changes

- Updated dependencies [7a75d6c]
  - @shared/crypto@0.10.6
  - @shared/osn-auth-client@0.4.6

## 0.8.20

### Patch Changes

- fe3ee5d: Run the devloop behind portless: named HTTPS hosts instead of ports, and one stack per worktree.

  Every app's `dev` script is now `portless`, which reads that package's own `"portless"` key and runs its real command (`dev:app`) behind the proxy. `@osn/api` answers on `https://id.musubi.localhost`, `@pulse/web` on `https://pulse.localhost`, and so on — twelve port numbers nobody has to remember, and no clash when two things want 4321. The names mirror production hostnames.

  The nesting under a shared parent is load-bearing rather than cosmetic. A WebAuthn RP ID has to be the origin's host or a registrable suffix of it, so passkeys created on `@osn/social` are only verifiable by `@osn/api` if both sit under one parent: `musubi.localhost` and `id.musubi.localhost`, RP ID `musubi.localhost`. Flat names would have put every local passkey out of reach of the API that checks it.

  In a linked worktree portless prepends the branch, so `bun run dev` in two worktrees gives two complete, independent stacks. That is also why no app can be told where its siblings live from a committed `.env` — the answer differs per worktree. The new `@shared/dev-urls` package derives it instead: its `dev-env` launcher fronts each `dev:app`, reads the app's own `PORTLESS_URL`, splits off the shared worktree prefix and TLD, and rebuilds every sibling's origin from them. It exports the same env vars the deployed tiers set (`OSN_ISSUER_URL`, `OSN_RP_ID`, `OSN_ORIGIN`, `PULSE_CORS_ORIGIN`, `PUBLIC_API_URL`, …), so no app source knows portless exists.

  Two posture changes worth naming. `OSN_RP_ID` was the bare `localhost`, which every app on the machine shares; it is now `musubi.localhost`, so a local passkey is scoped to the account family — existing `localhost` passkeys will not resolve and need re-enrolling. And `DEV_LOGIN_RETURN_ORIGINS`, which the Bun devloop left unset (closed: every `return_to` a 400), now carries the same four frontend origins `wrangler.toml` already set for `wrangler dev`. The route still only mounts when `DEV_LOGIN_SECRET` is set.

  `PORTLESS=0 bun run dev` still gives the old fixed-port devloop. The ports the frontends lost from their `dev` scripts moved into their configs behind `devPort()`, which prefers the `PORT` portless assigns and falls back to the old literal, so the bypass keeps working and the four Astro apps do not all land on 4321.

## 0.8.19

### Patch Changes

- Updated dependencies [2440ea9]
  - @shared/crypto@0.10.5
  - @shared/osn-auth-client@0.4.5

## 0.8.18

### Patch Changes

- Updated dependencies [60e9c51]
  - @shared/observability@0.13.5
  - @shared/crypto@0.10.4
  - @shared/osn-auth-client@0.4.4

## 0.8.17

### Patch Changes

- 9f1b272: Clear every `anti-slop/no-unknown-returns` hit in application source and raise
  the rule from `warn` to `error`. A function returning `unknown` hands its caller
  a value with no contract, so every site either had a shape worth naming or was
  returning a value nobody read.

  The three `arc-middleware.ts` copies (osn, pulse, zap) now decode a JWT segment
  to text and parse it through `parseArcHeader` / `parseArcPayload`, which narrow
  with `in` checks and contain no type assertions at all. `zap-bridge.ts` gains
  four named response types and a parser per endpoint, so a malformed zap-api
  reply throws at the bridge — naming the endpoint — instead of surfacing as an
  `undefined` field several layers up. `safe-error.ts` and `grant-failure.ts`
  share a `TaggedServiceError` guard in place of duck-typed shape checks.

  `shared/redis` exports a recursive `RedisReply` and narrows ioredis's `unknown`
  through `toRedisReply()` once, at the driver boundary. `shared/observability`'s
  redactor returns a `RedactedValue` union, and `shared/openapi-tools` normalises
  through a `JsonNode` union that throws on anything JSON cannot represent.
  `@osn/ui` exports `RunPasskeyCeremony` and `RunPasskeyRegistration` so the four
  step-up call sites name the ceremony callback instead of typing it
  `(options: unknown) => Promise<unknown>`, and `@osn/client`'s two registration
  begins return `PublicKeyCredentialCreationOptionsJSON`.

  Test files still hold 18 hits, all in fetch/JSON helpers, so the rule stays off
  in the test override.

- Updated dependencies [d4553ed]
- Updated dependencies [587f561]
- Updated dependencies [c87ea88]
- Updated dependencies [9f1b272]
- Updated dependencies [1ddf9bb]
  - @shared/observability@0.13.4
  - @shared/osn-auth-client@0.4.3
  - @shared/crypto@0.10.3
  - @zap/db@0.5.7

## 0.8.16

### Patch Changes

- Updated dependencies [d50c68e]
  - @shared/crypto@0.10.2
  - @shared/observability@0.13.3
  - @shared/rate-limit@0.3.2
  - @shared/osn-auth-client@0.4.2

## 0.8.15

### Patch Changes

- Updated dependencies [2e8e8ba]
  - @shared/observability@0.13.2
  - @shared/crypto@0.10.1
  - @shared/osn-auth-client@0.4.1

## 0.8.14

### Patch Changes

- Updated dependencies [1c19bae]
  - @shared/osn-auth-client@0.4.0
  - @shared/crypto@0.10.0

## 0.8.13

### Patch Changes

- @zap/db@0.5.6
- @shared/crypto@0.9.5
- @shared/osn-auth-client@0.3.5

## 0.8.12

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

- Updated dependencies [4d5f815]
  - @shared/crypto@0.9.4
  - @zap/db@0.5.5
  - @shared/osn-auth-client@0.3.4

## 0.8.11

### Patch Changes

- @zap/db@0.5.4
- @shared/crypto@0.9.3
- @shared/osn-auth-client@0.3.3

## 0.8.10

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
  - @shared/crypto@0.9.2
  - @shared/observability@0.13.1
  - @shared/osn-auth-client@0.3.2
  - @shared/rate-limit@0.3.1
  - @zap/db@0.5.3

## 0.8.9

### Patch Changes

- @shared/crypto@0.9.1
- @shared/osn-auth-client@0.3.1

## 0.8.8

### Patch Changes

- Updated dependencies [2b7a7f1]
  - @shared/osn-auth-client@0.3.0
  - @shared/crypto@0.9.0

## 0.8.7

### Patch Changes

- @zap/db@0.5.2
- @shared/crypto@0.8.11
- @shared/osn-auth-client@0.2.11

## 0.8.6

### Patch Changes

- Updated dependencies [0953024]
  - @shared/observability@0.13.0
  - @shared/crypto@0.8.10
  - @shared/osn-auth-client@0.2.10

## 0.8.5

### Patch Changes

- Updated dependencies [307a2c1]
  - @shared/observability@0.12.3
  - @shared/crypto@0.8.9
  - @shared/osn-auth-client@0.2.9

## 0.8.4

### Patch Changes

- Updated dependencies [f57a201]
  - @shared/observability@0.12.2
  - @shared/crypto@0.8.8
  - @shared/osn-auth-client@0.2.8

## 0.8.3

### Patch Changes

- Updated dependencies [f951187]
  - @shared/observability@0.12.1
  - @shared/crypto@0.8.7
  - @shared/osn-auth-client@0.2.7

## 0.8.2

### Patch Changes

- f45323d: Add the `nodejs_compat_populate_process_env` compatibility flag so `process.env.INTERNAL_SERVICE_SECRET` resolves in production (zap-api's `compatibility_date` predates the 2025-04-01 auto-populate cutoff). Fixes the `/internal/register-service` endpoint returning 501 "Service registration is disabled" and zap-api's own outbound ARC registration silently skipping — both of which read the secret via `process.env`.

## 0.8.1

### Patch Changes

- a10d4bb: Make zap-api actually deployable to Cloudflare Workers (first prod bring-up). Fix two workerd-hostile module-load patterns: `zap/db/src/service.ts` now passes the bun:sqlite path as a thunk so `fileURLToPath(import.meta.url)` is deferred into the lazy Layer (never runs on workerd, where `import.meta.url` is undefined at deploy-eval); `zapGraphBridge.ts` resolves + https-validates `OSN_API_URL` lazily (at call time) instead of at module load (workerd `[vars]` populate `process.env` only at runtime). Adds the `zap.cireweddings.com` custom-domain route + `OSN_API_URL` prod var to `zap/api/wrangler.toml`.
- Updated dependencies [a10d4bb]
  - @zap/db@0.5.1

## 0.8.0

### Minor Changes

- bce0fe4: Add a server-visible c2b (consumer-to-business) chat class to Zap: `chats.class`, plaintext `messages.body`, ARC-gated `/internal/chats` provisioning + message CRUD (scope `chat:c2b`), and c2b bodies in the DSAR export. Adds a dormant `deploy-zap-api` CI job (activates once the prod D1 is provisioned).

### Patch Changes

- Updated dependencies [bce0fe4]
  - @zap/db@0.5.0

## 0.7.1

### Patch Changes

- Updated dependencies [f569c7c]
- Updated dependencies [f569c7c]
  - @shared/crypto@0.8.6
  - @shared/osn-auth-client@0.2.6

## 0.7.0

### Minor Changes

- 6b14961: C-H1 — account data export (`GET /account/export`, DSAR Art. 15 / 20 + CCPA).

  Self-service, step-up gated (new `account_export` step-up purpose), rate-limited
  to 1 export / 24 h / account. Streams the locked NDJSON bundle
  (`{"version":1,...}` header → `{"section","record"}` lines → `{"end":true}`
  terminator) via a `ReadableStream`, so the response never materialises the full
  dataset. osn's own sections (account, profiles, passkeys, sessions,
  security_events, recovery_codes counts, email_changes, connections, blocks,
  organisations) are read with keyset pagination (`LIMIT 500 WHERE id > :cursor`,
  no OFFSET). The internal `accountId` is never emitted (P6 invariant).

  The `pulse.*` / `zap.*` sections are fetched over ARC (new `account:export`
  scope, registered downstream alongside `account:erase`) from a new
  `POST /internal/account-export` on each app and streamed through the outer
  envelope line-by-line; a failing bridge degrades to a `{"degraded":...}` line
  rather than breaking the stream. Pulse returns rsvps / events-hosted /
  close-friends; Zap returns chat memberships only (message ciphertext excluded).

  Also builds Zap's inbound-ARC infrastructure from scratch (it previously had
  none): `zap/api` gains an `arc-middleware` (`requireArc` + key registry +
  `register-service` bootstrap) mirroring Pulse's, closing the latent gap where
  osn's cross-service fan-out targeted a Zap `/internal` surface that did not
  exist.

  `@shared/observability` adds the `account_export` value to the `StepUpPurpose`
  metric-attribute union.

### Patch Changes

- Updated dependencies [6b14961]
  - @shared/observability@0.12.0
  - @shared/crypto@0.8.5
  - @shared/osn-auth-client@0.2.5

## 0.6.6

### Patch Changes

- Updated dependencies [630e98f]
  - @shared/crypto@0.8.4
  - @shared/observability@0.11.2
  - @shared/osn-auth-client@0.2.4

## 0.6.5

### Patch Changes

- f62784d: Code-quality sweep: lint-config repair + convention fixes monorepo-wide.

  - oxlint config: pin rules that leaked in via an upstream category re-shuffle
    (`no-underscore-dangle` off — Effect `_tag` is idiomatic;
    `unicorn/consistent-function-scoping` off — boot-time factory modules and
    Effect-context DI make it noise; `no-await-in-loop` off in tests), raise
    `jsx-a11y/control-has-associated-label` depth for Solid control-flow
    wrappers. 463 → 21 warnings; the survivors are the deliberate aspirational
    jsx-a11y set.
  - S-M5 (osn): `/account` erasure endpoints now thread `clientIpConfig` +
    socket peer into per-IP rate-limit keying (spoofable XFF no longer picks
    the bucket; unresolved IPs are denied, S-M34 posture) — with route tests.
  - pulse/api + zap/api route factories now build their Effect layer graph once
    per factory via `ManagedRuntime` instead of `Effect.provide(dbLayer)` inside
    every request (convention: `osn/api/src/lib/route-runtime.ts`); dead
    pre-instantiated route-group exports removed.
  - Dead exports removed: `decodeSession` (@osn/client), `getHandleFromToken`
    (@pulse/app).
  - Assorted lint fixes: variable shadowing renames, unused imports, promise
    handling in `TurnstileWidget`, `toSorted` in tests.

## 0.6.4

### Patch Changes

- 368e3e8: Performance audit sweep (versioned packages). No behavioural or security
  changes — fail-closed rate limiting, visibility gates, consent checks,
  single-use guarantees, and tenant scoping are preserved exactly.

  - `@zap/api`: `listChats` is cursor-paginated (default 50, max 100) with a
    composite `(createdAt, id)` keyset cursor (same-second creation bursts are
    never skipped) and caller-scoped cursors (unknown/foreign cursors
    rejected); `getChatMembers` is limit/offset-paginated (default 100, max 500) and skips its redundant existence load when the route has already
    asserted membership; both list responses carry `hasMore` (+ `nextCursor`
    for chats) continuation metadata; `addMember` checks the member cap with
    `COUNT(*)` instead of fetching every member row.
  - `@osn/api`: ceremony-store TTL sweep debounced to once per 30s (hard cap
    still enforced on every set); `beginRegistration`/`registerProfile`
    uniqueness probes collapsed to one round-trip via `UNION ALL` of two
    indexed single-table arms (an `OR` across the users-accounts join defeats
    SQLite's OR-optimization and plans as a full table scan);
    `sendConnectionRequest` reads run concurrently; `consumeRecoveryCode` is a
    single atomic conditional `UPDATE … RETURNING` (also closes the remaining
    check-then-act window); `countActiveRecoveryCodes` is a SQL aggregate that
    no longer fetches `code_hash` values; redundant accounts read moved out of
    the identified passkey-login path; per-call `TextEncoder` allocation and
    per-issuance `process.env` reads hoisted to module scope.
  - `@pulse/api`: status-transition persistence batched to one `UPDATE … WHERE
    id IN (…)` per (from → to) group across all five list surfaces (was up to
    500 writes per GET on series instances); `updateSeries`/`cancelSeries`
    collapsed to single race-free `UPDATE … RETURNING`; `listTodayEvents`
    capped at 200 rows; RSVP routes thread the already-loaded event row into
    `listRsvps`/`rsvpCounts`/`latestRsvps`; `createEvent` uses `INSERT …
    RETURNING`; `GET /events/:id/ics` sends `Cache-Control: private,
    no-cache` + a weak ETag and honours `If-None-Match` (including `*` and
    multi-value lists) with 304 — every reuse revalidates through the
    visibility gate.
  - `@pulse/db`: new `event_rsvps_event_status_idx (event_id, status)`
    composite index; the subsumed single-column `event_rsvps_event_idx` is
    dropped (migration 0008).
  - `@osn/client`: `RegistrationClient.checkHandle` accepts an optional
    `AbortSignal` so debounced callers can cancel stale availability probes.
  - `@osn/ui`: `Register` and `CreateProfileForm` abort the previous in-flight
    handle check before issuing a new one and on unmount.
  - `@pulse/app`: Explore map resize handling is debounced (100 ms), grid
    geometry is memoized per size, and theme detection is a reactive
    `MutationObserver`-driven signal instead of a per-access DOM read.

## 0.6.3

### Patch Changes

- Updated dependencies [f4b9c6b]
  - @zap/db@0.4.2
  - @shared/crypto@0.8.3
  - @shared/osn-auth-client@0.2.3

## 0.6.2

### Patch Changes

- Updated dependencies [5d6a97c]
  - @shared/observability@0.11.1
  - @shared/crypto@0.8.2
  - @shared/osn-auth-client@0.2.2

## 0.6.1

### Patch Changes

- @shared/crypto@0.8.1
- @shared/osn-auth-client@0.2.1

## 0.6.0

### Minor Changes

- 5055e1a: Harden Zap auth and authorization.

  W1 (token verification): replace the HS256 shared-secret JWT check with
  ES256/JWKS verification via `@shared/osn-auth-client` (audience `osn-access`,
  inline per-handler). `OSN_JWT_SECRET` is gone. A single chokepoint
  (AUDIT-Z2) rejects any verified `sub` that is not a `usr_` id so a non-user
  principal can never be written into `created_by_profile_id` /
  `sender_profile_id`. Boot fails fast if the JWKS URL is plaintext HTTP in a
  non-local environment.

  W2 (authorization & consent): pulling a profile into a chat now requires a
  permitted OSN social-graph relationship, checked over an ARC-authenticated
  Zap to OSN bridge (`/graph/internal/connection-status`, scope `graph:read`)
  and failing closed (reject + `blocked` denial metric) when the graph is
  unreachable. DMs are pinned to exactly two members; the last admin of a chat
  can no longer be removed; message-list cursors are scoped to their chat and
  unknown cursors are rejected instead of silently returning page 1. CORS is
  restricted to a known-origin allowlist (`ZAP_CORS_ORIGIN`, fail-closed in
  non-local envs) instead of reflecting any origin.

  NOTE: requires `zap-api` to be provisioned as an ARC issuer in the OSN
  `service_accounts` table (allowed scope `graph:read`); in local dev this is
  done via self-registration with `INTERNAL_SERVICE_SECRET`.

### Patch Changes

- Updated dependencies [5055e1a]
- Updated dependencies [dbed689]
- Updated dependencies [130e6c5]
- Updated dependencies [5055e1a]
- Updated dependencies [5e4c560]
- Updated dependencies [5055e1a]
  - @shared/observability@0.11.0
  - @shared/rate-limit@0.3.0
  - @shared/osn-auth-client@0.2.0
  - @shared/crypto@0.8.0
  - @zap/db@0.4.1

## 0.5.0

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
  - @zap/db@0.4.0

## 0.4.6

### Patch Changes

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

- Updated dependencies [d04dc20]
- Updated dependencies [77f91a4]
- Updated dependencies [04e0bf2]
  - @shared/observability@0.10.1
  - @zap/db@0.3.2
  - @shared/rate-limit@0.2.2

## 0.4.5

### Patch Changes

- Updated dependencies [c3cca40]
  - @shared/observability@0.10.0

## 0.4.4

### Patch Changes

- Updated dependencies [9f6874b]
  - @shared/observability@0.9.2

## 0.4.3

### Patch Changes

- Updated dependencies [073238d]
  - @shared/observability@0.9.1

## 0.4.2

### Patch Changes

- Updated dependencies [9de67a2]
  - @shared/observability@0.9.0

## 0.4.1

### Patch Changes

- Updated dependencies [ac7312b]
  - @shared/observability@0.8.1

## 0.4.0

### Minor Changes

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

### Patch Changes

- 31957b4: Bump `drizzle-orm` 0.45.0 → 0.45.2 (SQL injection fix in `sql.identifier()` / `sql.as()` escaping) and `astro` 6.1.5 → 6.1.9 (unsafe HTML insertion + prototype-key safeguards in error handling).
- 31957b4: In-range patch bumps: `drizzle-kit` 0.31.10, `vitest` + `@vitest/coverage-istanbul` 4.1.5, `@elysiajs/cors` 1.4.1, `@opentelemetry/api` 1.9.1, `solid-js` 1.9.12, `@solidjs/router` 0.16.1, `@tailwindcss/vite` + `tailwindcss` 4.2.4, `vite` 8.0.9, `vite-plugin-solid` 2.11.12, `@types/leaflet` 1.9.21. Adds `vite-plugin-solid` to `@osn/client` (the vitest 4.1.5 + vite 8.0.9 combo enforces stricter import-analysis on transitively imported `.tsx` files).
- Updated dependencies [31957b4]
- Updated dependencies [31957b4]
- Updated dependencies [31957b4]
  - @zap/db@0.3.1
  - @shared/observability@0.8.0
  - @shared/rate-limit@0.2.1

## 0.3.19

### Patch Changes

- Updated dependencies [6387b98]
  - @shared/observability@0.7.0

## 0.3.18

### Patch Changes

- Updated dependencies [b1d5980]
  - @shared/observability@0.6.1

## 0.3.17

### Patch Changes

- Updated dependencies [c04163d]
  - @shared/observability@0.6.0

## 0.3.16

### Patch Changes

- Updated dependencies [811eda4]
  - @shared/observability@0.5.2

## 0.3.15

### Patch Changes

- Updated dependencies [58e3e12]
  - @shared/observability@0.5.1

## 0.3.14

### Patch Changes

- Updated dependencies [dc8c384]
  - @shared/observability@0.5.0

## 0.3.13

### Patch Changes

- Updated dependencies [9459f5e]
  - @shared/observability@0.4.0

## 0.3.12

### Patch Changes

- Updated dependencies [2d5cce9]
  - @shared/observability@0.3.3

## 0.3.11

### Patch Changes

- Updated dependencies [2a7eb82]
  - @shared/observability@0.3.2

## 0.3.10

### Patch Changes

- Updated dependencies [0edef32]
  - @shared/observability@0.3.1

## 0.3.9

### Patch Changes

- 1d9be5a: Extract `createRateLimiter`, `getClientIp`, and `RateLimiterBackend` into a new `@shared/rate-limit` package. `@zap/api` now imports directly from `@shared/rate-limit` and no longer depends on `@osn/core`.
- Updated dependencies [1d9be5a]
  - @shared/rate-limit@0.2.0

## 0.3.8

### Patch Changes

- Updated dependencies [e2e010e]
  - @osn/core@0.17.0

## 0.3.7

### Patch Changes

- Updated dependencies [d691034]
  - @osn/core@0.16.4

## 0.3.6

### Patch Changes

- 09a2a60: Add four-tier environment model (local/dev/staging/production). Local env gets debug log level and OTP codes printed to terminal; all other environments default to info. Disable SO_REUSEPORT on all servers so stale processes cause EADDRINUSE errors instead of silently intercepting requests. Add email validation message to registration form. Remove Vite devtools plugin.
- Updated dependencies [09a2a60]
  - @shared/observability@0.3.0
  - @osn/core@0.16.3

## 0.3.5

### Patch Changes

- Updated dependencies [42589e2]
  - @shared/observability@0.2.10
  - @osn/core@0.16.2

## 0.3.4

### Patch Changes

- Updated dependencies [a723923]
  - @osn/core@0.16.1
  - @shared/observability@0.2.9

## 0.3.3

### Patch Changes

- Updated dependencies [8137051]
  - @osn/core@0.16.0
  - @shared/observability@0.2.8

## 0.3.2

### Patch Changes

- Updated dependencies [33e6513]
  - @osn/core@0.15.0
  - @shared/observability@0.2.7

## 0.3.1

### Patch Changes

- Updated dependencies [5520d90]
  - @osn/core@0.14.1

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

### Patch Changes

- Updated dependencies [f5c1780]
  - @osn/core@0.14.0
  - @zap/db@0.3.0
  - @shared/observability@0.2.6

## 0.2.2

### Patch Changes

- Updated dependencies [e2ef57b]
  - @osn/core@0.13.0
  - @shared/observability@0.2.5

## 0.2.1

### Patch Changes

- 8732b5a: Audit and update dependencies across all workspaces: align version drift (typescript, vitest, solid-js), bump minor versions (drizzle-orm, drizzle-kit, @effect/vitest, @effect/opentelemetry, OTel exporters, @solidjs/router), and apply patches (@astrojs/solid-js, @astrojs/check).
- Updated dependencies [8732b5a]
  - @osn/core@0.12.1
  - @shared/observability@0.2.4
  - @zap/db@0.2.1

## 0.2.0

### Minor Changes

- 7349512: Add Zap messaging backend with chat and message services for event chat integration

  - Create `@zap/db` package with chats, chat_members, and messages schema (Drizzle + SQLite)
  - Create `@zap/api` package with Elysia server (port 3002), chat/message REST routes, Effect services, and observability metrics
  - Add `chatId` column to Pulse events schema for event-chat linking
  - Add `zapBridge` service in Pulse for provisioning event chats and managing membership

### Patch Changes

- Updated dependencies [7349512]
  - @zap/db@0.2.0
