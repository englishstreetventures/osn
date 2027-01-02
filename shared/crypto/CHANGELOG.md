# @osn/crypto

## 0.20.13

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @osn/db@0.38.1
  - @shared/observability@0.30.11

## 0.20.12

### Patch Changes

- Updated dependencies [f3a09a5]
  - @osn/db@0.38.0

## 0.20.11

### Patch Changes

- Updated dependencies [2abc668]
  - @shared/observability@0.30.10

## 0.20.10

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @shared/observability@0.30.9
  - @osn/db@0.37.2

## 0.20.9

### Patch Changes

- @osn/db@0.37.1

## 0.20.8

### Patch Changes

- Updated dependencies [55103a1]
  - @osn/db@0.37.0

## 0.20.7

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @osn/db@0.36.0
  - @shared/observability@0.30.9

## 0.20.6

### Patch Changes

- Updated dependencies [9081f85]
  - @shared/observability@0.30.8

## 0.20.5

### Patch Changes

- Updated dependencies [c2b3ae5]
  - @shared/observability@0.30.7

## 0.20.4

### Patch Changes

- @osn/db@0.35.2

## 0.20.3

### Patch Changes

- Updated dependencies [341325e]
  - @osn/db@0.35.1
  - @shared/observability@0.30.6

## 0.20.2

### Patch Changes

- Updated dependencies [2c307d0]
  - @osn/db@0.35.0
  - @shared/observability@0.30.5

## 0.20.1

### Patch Changes

- Updated dependencies [44e82bf]
  - @shared/temporal@0.3.0
  - @shared/observability@0.30.4
  - @osn/db@0.34.8

## 0.20.0

### Minor Changes

- d5258a4: Add post-quantum algorithm agility (RFC 9964 `AKP` / `ML-DSA-44`, `ML-DSA-65`, `ML-DSA-87`) across `@shared/crypto`, `@shared/osn-auth-client`, `@osn/api`, and `@zap/api` while keeping the default verifier allowlist at `["ES256"]`; retire the unpaginated full-list fallback on `GET /.well-known/arc-jwks.json` (requiring `?kid=`); raise `EMAIL_VERIFICATION_TOKEN_MAX` to 20480 with `AKP` support; and make WebAuthn `supportedAlgorithmIDs` configurable via `OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS`.

## 0.19.2

### Patch Changes

- c231d41: Use 128-bit recovery codes with peppered HMAC storage, 256-bit OSN session tokens, strict `__Host-` HTTPS cookies across Cire and Pulse, and prior-session revocation on OIDC callback.
- Updated dependencies [c231d41]
  - @osn/db@0.34.7
  - @shared/observability@0.30.4

## 0.19.1

### Patch Changes

- Updated dependencies [805e158]
  - @osn/db@0.34.6

## 0.19.0

### Minor Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.

### Patch Changes

- Updated dependencies [76d47c6]
  - @shared/temporal@0.2.0
  - @shared/observability@0.30.3
  - @osn/db@0.34.5

## 0.18.12

### Patch Changes

- Updated dependencies [48ff5a6]
  - @osn/db@0.34.4
  - @shared/observability@0.30.2

## 0.18.11

### Patch Changes

- @osn/db@0.34.3

## 0.18.10

### Patch Changes

- Updated dependencies [cf828a6]
  - @shared/observability@0.30.1

## 0.18.9

### Patch Changes

- Updated dependencies [8890164]
  - @shared/observability@0.30.0

## 0.18.8

### Patch Changes

- cb2ff53: Enforce public-key-only JWK import for verification keys, require the `exp` claim on verified ID tokens, align passkey step-up `userVerification` to `required`, add `webauthn` step-up (`cross_device_approve`) to cross-device login approval, extend the 72-hour post-recovery provenance hold and recovery-disown cleanup, add per-IP rate limits and fixed error messages on auth token and handle routes, enforce conditional cooldown updates on recovery completion, filter expired sessions in session classification and passkey enrolment, mount Musubi's `/recovery/disown` confirmation page, keep `ChangeEmailForm` confirmed links retryable on step-up cancel or failure with current-email copy and matching lab stories, and declare Zap's production `OSN_ENV` and `ZAP_CORS_ORIGIN` vars.
- Updated dependencies [cb2ff53]
  - @shared/observability@0.29.1
  - @osn/db@0.34.2

## 0.18.7

### Patch Changes

- 4924f5b: Move drizzle-orm and drizzle-kit to 1.0.0-rc.6 and carry the query-error redaction patch forward. Integer `sql` select fields now decode with `.mapWith(Number)`, or drizzle's `count()`, so bun:sqlite returns numbers as D1 does.
- Updated dependencies [4924f5b]
  - @osn/db@0.34.1

## 0.18.6

### Patch Changes

- Updated dependencies [914df0d]
- Updated dependencies [914df0d]
  - @osn/db@0.34.0
  - @shared/observability@0.29.0

## 0.18.5

### Patch Changes

- Updated dependencies [0c23f92]
  - @osn/db@0.33.7

## 0.18.4

### Patch Changes

- Updated dependencies [fe07abc]
  - @osn/db@0.33.6

## 0.18.3

### Patch Changes

- b7848e3: Delete every comment `landmines-style/no-comments` reports in `shared/` and `musubi/infra`, keeping TSDoc on exports and one-line `// WARNING:` and `// DEFER:` notes. Happy-dom tests move to `*.dom.test.ts(x)` and a `unit-dom` Vitest project, and `notAHost(…)` from `@shared/infra` replaces the `// not a host` comment the literal-host scan read.
- Updated dependencies [b7848e3]
  - @shared/observability@0.28.4
  - @osn/db@0.33.5

## 0.18.2

### Patch Changes

- Updated dependencies [df6ab6c]
  - @osn/db@0.33.4

## 0.18.1

### Patch Changes

- @osn/db@0.33.3

## 0.18.0

### Minor Changes

- b8fc677: osn-api's ARC key ids carry one MAC, keyed from `OSN_ARC_KID_SECRET` alone; `INTERNAL_SERVICE_SECRET` keys none. `ArcKidSecrets` holds only `kidSecret`. A deployed osn-api refuses to boot while the kid secret is unset or shorter than 32 characters, and every osn-api while it equals `INTERNAL_SERVICE_SECRET`. The secret inventory requires it on osn-api, zap-api and cire-api on both tiers. Apps still take a 4-part key id when either MAC part verifies. zap-api logs once per app build when its kid secret is too short to check a key id.

### Patch Changes

- Updated dependencies [b8fc677]
  - @osn/db@0.33.2

## 0.17.17

### Patch Changes

- @osn/db@0.33.1

## 0.17.16

### Patch Changes

- Updated dependencies [9c34059]
  - @osn/db@0.33.0

## 0.17.15

### Patch Changes

- @osn/db@0.32.4

## 0.17.14

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @osn/db@0.32.3
  - @shared/observability@0.28.3

## 0.17.13

### Patch Changes

- c621f31: A new Pulse event or series stores its creator's name only after the display-name rule from `@osn/db/display-name` accepts it, the rule osn-api applies to its own column. Whether the name comes from osn-api or, when osn-api does not answer, from the caller's token, a refused name gives way to the next one the caller has (osn-api's display name, then `@handle`; or the token's display name, `@handle`, then the email's local part), the stored name is trimmed, and a row holds no name when none is left. `@pulse/api` now depends on `@osn/db` for that one module, which imports nothing; an oxlint override refuses every other `@osn/api` or `@osn/db` import in `pulse/api/src`.

  pulse-api reads `OSN_API_URL` at each call through `osnApiUrl()` (`lib/osn-api-url.ts`), in the graph bridge, the leave-Pulse bridge and the leave-app key registration, instead of once at module load, where workerd's `process.env` is empty. Outside local development — `OSN_ENV` set to anything but `local`, or `NODE_ENV=production` — an origin that is not `https:` fails the call. `@shared/crypto/testing`'s `makeAccessTokenSigner` takes optional `handle` and `displayName` claims, as osn-api mints them.

- Updated dependencies [c621f31]
  - @osn/db@0.32.2

## 0.17.12

### Patch Changes

- @osn/db@0.32.1

## 0.17.11

### Patch Changes

- Updated dependencies [f38fae5]
  - @osn/db@0.32.0

## 0.17.10

### Patch Changes

- @osn/db@0.31.5

## 0.17.9

### Patch Changes

- Updated dependencies [1619320]
  - @shared/observability@0.28.2

## 0.17.8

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
  - @osn/db@0.31.4
  - @shared/observability@0.28.1

## 0.17.7

### Patch Changes

- Updated dependencies [bb0450c]
  - @shared/observability@0.28.0

## 0.17.6

### Patch Changes

- Updated dependencies [6854ddf]
  - @osn/db@0.31.3
  - @shared/observability@0.27.1

## 0.17.5

### Patch Changes

- Updated dependencies [a4ca4f7]
  - @shared/observability@0.27.0

## 0.17.4

### Patch Changes

- @osn/db@0.31.2

## 0.17.3

### Patch Changes

- @osn/db@0.31.1

## 0.17.2

### Patch Changes

- Updated dependencies [c05552d]
  - @osn/db@0.31.0

## 0.17.1

### Patch Changes

- Updated dependencies [e393eb0]
  - @osn/db@0.30.4

## 0.17.0

### Minor Changes

- 8235ebd: Apps ask osn-api for the one ARC key a token names instead of the whole key list. `verifyOsnArcToken` (`@shared/osn-auth-client/arc`) fetches `<issuer>/.well-known/arc-jwks.json?kid=<ask>` and keeps an osn-api key four minutes from when its fetch started; it reads a whole-list answer the same way, so an osn-api on the earlier code still verifies. `resolvePublicKeyForKid`'s third argument is now a `KeyLookup` (`names`, the `from` URL, `ttlMs`), whose fetches share one flight per cache key apart from access-token fetches; two-argument calls are unchanged. `@shared/crypto/arc-kid` adds `ask` to `checkArcKid`'s lookup (the `<uuid>.<expiry>` and the parts shaped as MACs), `readArcKeyAsk`, which osn-api reads an ask with, and `holdsArcKidKey`.

  osn-api answers `?kid=`: an ask no osn-api could have minted a kid for gets no key and no read; a kid one of whose MACs verifies under a secret it holds is answered from the isolate's memory (a key found held a minute from its read's start, one not found 30 seconds; at most 1,024 keys and, apart, 128 absences; asks share a read for five seconds), with one primary-key read when not held; a kid it cannot verify is answered from memory when its key is held, and otherwise read under 30 a minute per app zone or address (per Cloudflare location), holding a key found and never an absence. An app's ask spends no other budget and calls no coordination store. The whole list keeps its minute budgets and per-zone hour budget; every address now shares one hour budget of 60. A failed key read answers 500. New counter `osn.arc.jwks.key_lookups`; `osn.arc.jwks.refused` gains reason `probe`. Zap's and Pulse's test stand-ins answer by kid.

## 0.16.0

### Minor Changes

- 1bf7502: osn-api's outbound ARC key ids can carry a MAC under `OSN_ARC_KID_SECRET`, a secret held for that alone, beside the one under `INTERNAL_SERVICE_SECRET`. `@shared/crypto/arc-kid` takes both secrets (`ArcKidSecrets`): `mintArcKid` puts one MAC in the kid for each secret of at least 32 characters, and `checkArcKid` admits a kid one of whose MACs verifies under a secret the app holds, answering what to look the key up by (`ArcKidLookup`), or `null`. A checked kid is looked up and cached by the `<uuid>.<expiry>` its verified MAC covers, through the new `names` argument of `resolvePublicKeyForKid` (`@shared/osn-auth-client/jwks-cache`), never by a part the app did not verify. `OsnArcVerification` takes `kidSecret` and `serviceSecret`. osn-api, Zap and Pulse read `OSN_ARC_KID_SECRET`; unset, each behaves as before. osn-api warns once per key, naming the secret, when either is too short to key a MAC. Every Worker ignores a kid secret equal to the service secret, and osn-api warns of it. The inventory lists the secret as optional for osn-api, zap-api and cire-api on dev and production, one value per tier; dev refuses one under 32 characters, or equal to `INTERNAL_SERVICE_SECRET` on a Worker holding both.

### Patch Changes

- Updated dependencies [1bf7502]
  - @osn/db@0.30.3

## 0.15.14

### Patch Changes

- Updated dependencies [c266b7f]
  - @shared/observability@0.26.6

## 0.15.13

### Patch Changes

- @osn/db@0.30.2

## 0.15.12

### Patch Changes

- Updated dependencies [78d8f1f]
  - @osn/db@0.30.1

## 0.15.11

### Patch Changes

- Updated dependencies [91b32ae]
  - @osn/db@0.30.0

## 0.15.10

### Patch Changes

- Updated dependencies [9b7ecdc]
  - @shared/observability@0.26.5

## 0.15.9

### Patch Changes

- 41c1a77: Exports `PUBLIC_KEY_CACHE_TTL_SECONDS`, the seconds a resolved ARC public key and its scopes stay cached (300 unless `ARC_PUBLIC_KEY_CACHE_TTL_SECONDS` says otherwise). Caching does not change.

## 0.15.8

### Patch Changes

- Updated dependencies [4e00cbe]
  - @osn/db@0.29.1

## 0.15.7

### Patch Changes

- Updated dependencies [5742a4e]
  - @shared/observability@0.26.4

## 0.15.6

### Patch Changes

- Updated dependencies [db8c428]
  - @osn/db@0.29.0
  - @shared/observability@0.26.3

## 0.15.5

### Patch Changes

- adec70d: Tests only: cases a kept sibling already fails on are removed, each checked by breaking the source and watching both fail, and the observability Worker import walk now follows multi-line exports. Tests that could not fail now can, and realtime and email tests that waited on the real clock run on the test clock.
- Updated dependencies [adec70d]
  - @shared/observability@0.26.2
  - @osn/db@0.28.3

## 0.15.4

### Patch Changes

- Updated dependencies [f040da3]
  - @osn/db@0.28.2

## 0.15.3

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
  - @osn/db@0.28.1
  - @shared/observability@0.26.1

## 0.15.2

### Patch Changes

- Updated dependencies [05ca2d8]
  - @osn/db@0.28.0
  - @shared/observability@0.26.0

## 0.15.1

### Patch Changes

- Updated dependencies [4deee2c]
  - @osn/db@0.27.1

## 0.15.0

### Minor Changes

- 582649a: `@shared/osn-auth-client/arc` verifies an ARC token osn-api sent an app against the keys osn-api publishes, refusing a token from another issuer, for a scope the app does not let osn-api use, or whose kid fails its MAC, before fetching anything. `@shared/crypto/arc-kid` mints and checks those key ids under a MAC key derived from the secret with HKDF-SHA-256, never the secret itself, and derives none from a secret under 32 characters; a dev deploy refuses an `INTERNAL_SERVICE_SECRET` that short; `@shared/crypto/arc-metrics` is a Worker-safe export of the ARC metrics. `DeletionRequestResult` gains `could_not_check` and `stale_choices`. The musubi stack gives osn-api Zap's address on dev and production and declares Pulse absent.

### Patch Changes

- Updated dependencies [582649a]
- Updated dependencies [582649a]
  - @osn/db@0.27.0
  - @shared/observability@0.25.1

## 0.14.35

### Patch Changes

- Updated dependencies [3437d4a]
- Updated dependencies [3437d4a]
  - @osn/db@0.26.0
  - @shared/observability@0.25.0

## 0.14.34

### Patch Changes

- Updated dependencies [2dc810a]
  - @osn/db@0.25.9

## 0.14.33

### Patch Changes

- Updated dependencies [c34015f]
  - @shared/observability@0.24.2

## 0.14.32

### Patch Changes

- Updated dependencies [0d8f467]
  - @shared/observability@0.24.1

## 0.14.31

### Patch Changes

- Updated dependencies [6e75a5f]
  - @osn/db@0.25.8

## 0.14.30

### Patch Changes

- Updated dependencies [45c409b]
  - @shared/observability@0.24.0

## 0.14.29

### Patch Changes

- Updated dependencies [f052448]
  - @shared/observability@0.23.0
  - @osn/db@0.25.7

## 0.14.28

### Patch Changes

- Updated dependencies [0821963]
  - @shared/observability@0.22.0

## 0.14.27

### Patch Changes

- Updated dependencies [cbd32bd]
- Updated dependencies [9d193fe]
  - @shared/observability@0.21.0

## 0.14.26

### Patch Changes

- Updated dependencies [64cb5fa]
  - @shared/observability@0.20.3

## 0.14.25

### Patch Changes

- Updated dependencies [12b4731]
  - @osn/db@0.25.6

## 0.14.24

### Patch Changes

- Updated dependencies [73043c4]
  - @osn/db@0.25.5

## 0.14.23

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
  - @osn/db@0.25.4
  - @shared/observability@0.20.2

## 0.14.22

### Patch Changes

- Updated dependencies [6dbdb99]
  - @osn/db@0.25.3
  - @shared/observability@0.20.1

## 0.14.21

### Patch Changes

- Updated dependencies [08d9eaf]
  - @shared/observability@0.20.0

## 0.14.20

### Patch Changes

- Updated dependencies [e6b19ae]
  - @shared/observability@0.19.5

## 0.14.19

### Patch Changes

- Updated dependencies [a56d73d]
  - @shared/observability@0.19.4

## 0.14.18

### Patch Changes

- Updated dependencies [ad20023]
  - @shared/observability@0.19.3

## 0.14.17

### Patch Changes

- Updated dependencies [432200d]
  - @shared/observability@0.19.2

## 0.14.16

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
  - @osn/db@0.25.2
  - @shared/observability@0.19.1

## 0.14.15

### Patch Changes

- Updated dependencies [66a7c30]
  - @osn/db@0.25.1

## 0.14.14

### Patch Changes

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

- Updated dependencies [403cd83]
- Updated dependencies [403cd83]
  - @osn/db@0.25.0
  - @shared/observability@0.19.0

## 0.14.13

### Patch Changes

- @osn/db@0.24.15

## 0.14.12

### Patch Changes

- @osn/db@0.24.14

## 0.14.11

### Patch Changes

- 75ebdfb: Move the monorepo's drizzle-orm from 1.0.0-rc.4 to 1.0.0-rc.5 and drizzle-kit to
  1.0.0-rc.5 in the db packages. The repository patch that keeps bound values out
  of drizzle's errors and logs is ported to rc.5 and now also drops `params` from
  the Effect query error's JSON.
- Updated dependencies [75ebdfb]
  - @osn/db@0.24.13

## 0.14.10

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @osn/db@0.24.12
  - @shared/observability@0.18.12

## 0.14.9

### Patch Changes

- Updated dependencies [a3364fb]
  - @shared/observability@0.18.11

## 0.14.8

### Patch Changes

- Updated dependencies [961a09e]
  - @osn/db@0.24.11

## 0.14.7

### Patch Changes

- 569c73b: Dependency maintenance. The `effect` family moves from 4.0.3 to 4.0.5, a
  patch release. Audit fixes take `fast-uri` to 3.1.8, `http-cache-semantics` to
  4.3.0 and `smol-toml` to 1.9.0, and `valibot` is overridden to ^1.4.2 so the
  `@prisma/dev` tree stops pinning 1.2.0. No runtime API changes are expected
  from these bumps; the repo's typecheck and test suites pass, apart from three
  `cire/host` component tests that also fail on the base branch.
- Updated dependencies [569c73b]
  - @osn/db@0.24.10
  - @shared/observability@0.18.10

## 0.14.6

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
  - @osn/db@0.24.9

## 0.14.5

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

- Updated dependencies [fa0f54a]
  - @osn/db@0.24.8
  - @shared/observability@0.18.9

## 0.14.4

### Patch Changes

- ddece0f: Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.
- Updated dependencies [ddece0f]
  - @osn/db@0.24.7
  - @shared/observability@0.18.8

## 0.14.3

### Patch Changes

- Updated dependencies [7dc62af]
  - @osn/db@0.24.6

## 0.14.2

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.
- Updated dependencies [6b5f538]
  - @osn/db@0.24.5
  - @shared/observability@0.18.7

## 0.14.1

### Patch Changes

- Updated dependencies [02e80c7]
  - @shared/observability@0.18.6

## 0.14.0

### Minor Changes

- f2f244d: `@shared/crypto/recovery` exports the recovery-code helpers on their own, so a Worker can use them without the package index, which pulls in `@osn/db`. `generateRecoveryCode` builds its hex from the bytes directly, which type-checks under `@cloudflare/workers-types`; its output is unchanged.

  The log redaction list gains `unlockCode`, the body field a cire owner redeems an unlock code with.

### Patch Changes

- Updated dependencies [f2f244d]
  - @shared/observability@0.18.5

## 0.13.11

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.
- Updated dependencies [7f0b645]
  - @osn/db@0.24.4
  - @shared/observability@0.18.4

## 0.13.10

### Patch Changes

- @osn/db@0.24.3

## 0.13.9

### Patch Changes

- b229bf5: Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner.
  Comments and test strings only; no behaviour changes.

## 0.13.8

### Patch Changes

- Updated dependencies [76aa4f6]
  - @osn/db@0.24.2
  - @shared/observability@0.18.3

## 0.13.7

### Patch Changes

- Updated dependencies [d326ae3]
  - @shared/observability@0.18.2

## 0.13.6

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

## 0.13.5

### Patch Changes

- Updated dependencies [73a8454]
  - @shared/observability@0.18.1
  - @osn/db@0.24.1

## 0.13.4

### Patch Changes

- Updated dependencies [f756993]
  - @shared/observability@0.18.0

## 0.13.3

### Patch Changes

- Updated dependencies [46023fa]
  - @osn/db@0.24.0
  - @shared/observability@0.17.0

## 0.13.2

### Patch Changes

- Updated dependencies [5e47301]
  - @shared/observability@0.16.0

## 0.13.1

### Patch Changes

- Updated dependencies [2aedc02]
  - @osn/db@0.23.0

## 0.13.0

### Minor Changes

- d287d72: TOTP enrolment, verification and disable on osn-api

  An account can now enrol an authenticator app, use it to satisfy a step-up
  ceremony, and remove it. TOTP is a step-up factor only — it is not a login
  factor, and passkeys remain the sole primary one.

  The shared secret is the one credential in the schema that cannot be hashed,
  because RFC 6238 verification needs the raw HMAC key back. It is AES-256-GCM
  encrypted under a new `OSN_TOTP_ENCRYPTION_KEY` Worker secret, with the account
  id as additional authenticated data. **osn-api refuses to boot in a deployed
  tier without that secret**, so it has to be provisioned before this ships;
  local dev generates an ephemeral key, exactly as the JWT signing pair does.
  That key **cannot be rotated**: rows carry a `key_version` and the service holds
  exactly one key, so installing a new one makes every enrolled credential
  unverifiable. The column is there so adding rotation later needs no migration.

  `verifyTotpCode` in `@shared/crypto/totp` now returns the step it matched
  (`{ step } | null`) rather than a boolean. RFC 6238 §5.2 single use is not
  enforceable without it, and the alternative — refusing every code for the rest
  of the drift window after a success — would fail a legitimate second ceremony
  ninety seconds later. Breaking, and free: nothing outside its own test consumed
  it.

  Also: a `totp` AMR value, `totp_enroll` and `totp_disable` step-up purposes,
  `totp_enrolled` / `totp_disabled` security events and notification emails, five
  new rate-limiter slots, a `TotpClient` in `@osn/client`, and a `totp` section in
  the DSAR export.

  `passkeyDeleteAllowedAmr` stays WebAuthn-only and the email-change gate keeps an
  allow-list of its own, so neither admits a `totp` AMR **directly**. Neither is a
  boundary against a TOTP seed, and neither was one before this branch: any factor
  those gates' sibling `passkeyRegisterAllowedAmr` admits can register a passkey
  and assert it, arriving with the `webauthn` AMR both lists accept. Closing that
  needs credential provenance and is tracked separately.

### Patch Changes

- Updated dependencies [d287d72]
  - @shared/observability@0.15.0
  - @osn/db@0.22.0

## 0.12.0

### Minor Changes

- 3447d5b: RFC 6238 TOTP primitives on a new `@shared/crypto/totp` subpath: secret
  generation, RFC 4648 base32 both ways, `parseTotpSecret` for the base32 a user
  types back, the `otpauth://` URI an authenticator app scans, code derivation
  and verification. No new dependency — base32 is forty lines and HMAC-SHA-1 is
  in WebCrypto, which Bun, Node and workerd all carry.

  The subpath is the point. `src/index.ts` does not re-export any of it, because
  the barrel reaches `@osn/db` and `drizzle-orm` through the ARC helpers, and a
  caller deriving six digits should not load a database driver to do it. The
  module imports `./timing-safe` and nothing else, and a test resolves
  `@shared/crypto/totp` through the package's own `exports` map so a typo in that
  map fails the suite rather than the first consumer.

  Correctness rests on published vectors rather than on ones we chose: RFC 4226
  Appendix D counters 0 to 9, all six SHA-1 rows of RFC 6238 Appendix B, and the
  RFC 4648 §10 base32 strings in both directions. The base32 vectors earn their
  place — a codec that is self-consistent but wrong, bits regrouped the wrong way
  or the alphabet permuted, passes every round-trip test and is first noticed by
  an authenticator app at enrolment.

  `verifyTotpCode` derives every candidate in the drift window and compares all
  of them with `timingSafeEqualString`, with no early return, so a valid and an
  invalid six-digit code do the same work. It never throws: a malformed code, a
  secret under RFC 4226's 128-bit floor, and an unusable date are all `false`,
  and the drift window is clamped at both ends so a caller cannot choose how much
  CPU one verification spends. A secret under the floor is run against a fixed
  dummy secret rather than returned on, so `false` costs the same whether the
  account has TOTP enrolled or not — "not enrolled" is an absent or empty secret
  in every schema shape this sits behind, and the fast path would have answered
  that question to anyone who could reach the route.

  `base32Decode` validates before it case-folds — uppercasing maps `ß` to `SS`
  and `ſ` to `S`, so the other order would admit characters that are not in the
  alphabet — and its error message names no part of its input, which is a secret.
  It refuses input over 512 characters before scanning it, since the length is an
  unauthenticated caller's choice and decoding is linear in it. It stays a
  general codec, returning whatever bytes the input carries: the 128-bit floor
  lives in `parseTotpSecret`, which is what an enrolment route wants, because a
  one-character input decodes to zero bytes without error. `totpUri` enforces the
  same floor rather than committing an unusable secret to a QR code, and its
  return value is documented as secret material — the shape most likely to be
  logged carries the whole secret.

## 0.11.3

### Patch Changes

- b2b6b70: Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@osn/api` and `@pulse/api`, using the same treatment established there.

- Updated dependencies [b2b6b70]
  - @osn/db@0.21.2
  - @shared/observability@0.14.3

## 0.11.2

### Patch Changes

- Updated dependencies [b78deb7]
  - @shared/observability@0.14.2

## 0.11.1

### Patch Changes

- 6474854: Fix every `house/no-stacked-doc-block` site in these packages (englishstreetventures/osn#926).

  A declaration with two or more leading doc blocks only has its last block attached — the earlier one silently documents nothing, and an editor hovering the declaration never shows it. Two shapes accounted for all 26 sites across these packages: a genuine module doc that had been placed after the file's `import` line rather than at line 1, which the rule's module-block exemption checks literally, and so read as stacked in front of whatever the doc block happened to precede — moved to line 1, restoring both blocks to their correct attachment; and two doc blocks that were both actually describing the same declaration, split apart for no good reason — merged into one, with content preserved and no duplication.

  No prose was rewritten and no behavior changed. Every fix was spot-checked by an independent adversarial pass against the real diff before being applied, confirming no content was lost and every surviving block attaches to the declaration it actually describes.

- Updated dependencies [6474854]
  - @shared/observability@0.14.1
  - @osn/db@0.21.1

## 0.11.0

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

- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
  - @osn/db@0.21.0
  - @shared/observability@0.14.0

## 0.10.18

### Patch Changes

- Updated dependencies [8fca0c0]
  - @shared/observability@0.13.8

## 0.10.17

### Patch Changes

- @osn/db@0.20.13

## 0.10.16

### Patch Changes

- 00ed19f: Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to. Runtime: effect 3.22.1, elysia 1.4.30, @effect/platform 0.97.1, solid-js 1.9.15, @solidjs/router 0.16.3, @solidjs/start 2.0.4, @kobalte/core 0.13.13, motion 12.43.0, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, @simplewebauthn/server 13.3.3, @upstash/redis 1.38.3, @growthbook/growthbook 1.7.0, cropperjs 2.2.0. Tooling and types: vite 8.2.2, vitest 4.1.11 (with @vitest/browser, @vitest/browser-playwright and @vitest/coverage-istanbul), wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0, turbo 2.10.12, lefthook 2.1.12, portless 0.15.6, @types/leaflet 1.9.22, @types/three 0.185.4.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

  Two consequences of the wrangler bump that the version list does not show, recorded here so they are accepted rather than discovered. Wrangler 4.127.1 nests `miniflare@5.20260828.0-alpha` — an alpha build of the local Workers runtime — under both itself and `@cloudflare/vite-plugin`, so `wrangler dev` and the vite plugin now run on a prerelease. The top-level `miniflare` stays stable at 4.20260730.0, so the `test:d1` tier is untouched. The three-day `minimumReleaseAge` soak still applies to the alpha and `minimumReleaseAgeExcludes` is empty, so nothing here skips the gate. Separately, raising `vite` to 8.2.2 raises what vite requires: it now asks for `postcss ^8.5.26` and `picomatch ^4.0.5`, both above the floors the root overrides pin. Those floors are corrected in a later PR in this stack rather than here, because they need a lockfile refresh.

- Updated dependencies [0312c9e]
- Updated dependencies [d96da64]
- Updated dependencies [01437b3]
- Updated dependencies [00ed19f]
  - @osn/db@0.20.12
  - @shared/observability@0.13.7

## 0.10.15

### Patch Changes

- 853367f: Take jose 6.2.10 (from 6.2.4). Releases 6.2.5 through 6.2.10 are all JOSE and JWT input-validation hardening: reject characters outside the Base64URL alphabet, reject invalid UTF-8 in JOSE headers and JWT claims sets, reject truncated ASN.1 key data, reject duplicate `crit` values, reject an unencoded payload in the JWS Compact Serialization, compare claim values correctly for falsy validation options, and enforce verification key metadata from a JWKS. jose sits under both the ARC service-to-service tokens and the five-minute osn-access JWTs, so this is parser hardening on the two token types where it matters most. No API change; the tightening only narrows what parses.

## 0.10.14

### Patch Changes

- Updated dependencies [981ea54]
  - @osn/db@0.20.11

## 0.10.13

### Patch Changes

- Updated dependencies [e38d6de]
  - @osn/db@0.20.10

## 0.10.12

### Patch Changes

- Updated dependencies [5c51a23]
  - @osn/db@0.20.9

## 0.10.11

### Patch Changes

- Updated dependencies [965c2ee]
  - @shared/observability@0.13.6

## 0.10.10

### Patch Changes

- e382c40: Enforce the access-token `issuer` claim in every downstream verifier.

  `@shared/osn-auth-client` has always accepted an expected `iss`, but every consumer left it unset — deliberately, because a verifier that pins the issuer rejects every token minted before osn-api started stamping one, and the rollout had to be verifier-first. Access tokens live five minutes, so that window closed long ago: every live token carries `iss`, and leaving the check off means a token from any other OSN deployment verifies here as long as it is signed by a key that deployment's JWKS vouches for.

  `cire/api`, `pulse/api` and `zap/api` now pass the expected issuer on every `extractClaims` call. In pulse and zap the JWKS URL and the issuer travel as one `OsnTokenVerification` value rather than two loose strings, so a call site cannot supply one and silently forget the other — which is the failure mode that left this unenforced, since an unset expected issuer is not an error, it is simply no check.

  `OSN_ISSUER_URL` is now required in a deployed tier and must equal osn-api's own value byte for byte; a mismatch 401s every authenticated request, so the two flip in the same deploy. `zap/api` gains the var, which it did not read before. `@shared/crypto/testing`'s signer stamps the local issuer by default, so a suite that injects a test key mints tokens its routes accept; pass a different origin, or `null`, to exercise the rejection paths.

  Three things fell out of reviewing it. `extractClaims` now treats an expected issuer that is present but **empty** as a configuration failure rather than as "no issuer check" — an unset env var reaching the verifier was the one way this could look configured while checking nothing. The comparison normalises a trailing slash on both sides, since six hand-maintained `wrangler.toml` values feed it and `jose` compares byte for byte. And `zap/api` gains `OSN_ISSUER_URL`/`OSN_JWKS_URL` in the portless devloop, which it never had — every bearer-authenticated zap route was 401ing locally, and pinning the issuer is what made that visible.

## 0.10.9

### Patch Changes

- @osn/db@0.20.8

## 0.10.8

### Patch Changes

- 8fac137: Narrow `generateArcKeyPair`'s return instead of leaning on the caller's
  tsconfig. `crypto.subtle.generateKey` is typed `CryptoKey | CryptoKeyPair`
  because it serves symmetric algorithms too; ECDSA always yields the pair, so
  the function now checks for `privateKey` and returns the narrowed value.

## 0.10.7

### Patch Changes

- @osn/db@0.20.7

## 0.10.6

### Patch Changes

- 7a75d6c: Order the ARC public-key cache by an access counter instead of `Date.now()`. Back-to-back cache accesses land in the same millisecond, so the eviction scan saw a tie, kept whichever key it iterated first, and could throw away a just-used entry instead of the least recently used one. The counter gives a total order and costs less than a clock read on the hot path. Also fixes the LRU test that failed about three runs in ten because of it.

## 0.10.5

### Patch Changes

- 2440ea9: Derive a signed token's `exp` from the same clock read as its `iat`.

  Both ARC tokens (`signArcToken`) and OSN access/step-up tokens (`signToken`)
  called `setIssuedAt()` — which takes its own `Date.now()` — and then computed
  the expiry from a second, later read. A token minted across a second boundary
  therefore carried `exp - iat = ttl + 1`, a lifetime nobody configured, and made
  `@shared/crypto`'s TTL assertion fail intermittently in CI.

## 0.10.4

### Patch Changes

- Updated dependencies [60e9c51]
  - @shared/observability@0.13.5

## 0.10.3

### Patch Changes

- 587f561: Clear every `anti-slop/no-conditional-empty-object-spread` hit in application
  source and raise the rule from `warn` to `error`. A `...(cond ? { k: v } : {})`
  inside an object literal hides an omitted property in the middle of a shape, so
  the reader has to run the condition in their head to know what the object
  actually holds. Each of the 56 sites is now a named binding built in statements,
  with the optional field added after.

  Most were option bags handed to a constructor: `cire/api/src/index.ts` and both
  Pulse entrypoints (`index.ts`, `local.ts`) now build a typed `AppOptions` and
  set the origin, limiter and login-URL fields conditionally, which also makes the
  comment explaining each one sit next to the assignment instead of inside a
  ternary. `shared/crypto/src/arc.ts` and `shared/osn-auth-client/src/verify.ts`
  build a `JWTVerifyOptions` the same way, so the "unset issuer means jose does
  not enforce `iss`" rule (X2) is a single readable line.

  The rest are wire payloads and drizzle update sets. `pulse/api`'s series
  instance update was thirteen consecutive conditional spreads; it is now thirteen
  `if` statements over a `Partial<typeof events.$inferInsert>`, same thirteen keys.
  `guest-event-draft.ts`, `spreadsheet.ts`, `import.ts` and `zap-bridge.ts` follow
  the same shape. `organiser-hosts.ts` gains `HostPersonDto` and `HostSeatDto`, so
  the co-host panel's response is a named type rather than an inline literal with
  four conditional keys.

  Two fixes in `osn/api/src/services/auth/step-up.ts` beyond the rule: the claims
  object reuses the exported `StepUpTokenClaims` instead of redeclaring it, and it
  is built inside the `Effect.tryPromise` thunk so a throw still maps to
  `AuthError`.

  Test files still hold 25 hits, all fixture builders folding an optional argument
  into a request body, so the rule stays off in the test override.

- c87ea88: Clear every `anti-slop/no-known-value-widening` hit in application source and
  raise the rule from `warn` to `error`. The rule fires when a value the compiler
  already knows the shape of — an object literal, an arrow function, a `new` —
  is annotated with something broad enough to throw that knowledge away:
  `unknown`, `object`, an inline type literal, or any `Record<K, V>`.

  Nearly all 116 hits were lookup tables annotated `Record<string, T>`. They split
  two ways, and the split is the whole substance of this change:

  **Closed-key tables** now carry a trailing `satisfies Record<ClosedUnion, T>`
  instead of a leading annotation. The table keeps its literal type, so a missing
  key is a compile error rather than a silent `undefined` at the read site — the
  opposite of what the `Record` annotation gave.

  **Genuinely open-key tables** — the ones read with a runtime string and a `??`
  fallback — now declare a named `interface` with an index signature. This states
  the real contract (any key may miss) where `Record<string, T>` claimed every key
  is present. It also avoids the alternative the first pass reached for, a
  `key as keyof typeof TABLE` assertion, which is unsound and would have added to
  the `require-safety-comment-for-type-assertion` backlog.

  Two of these were latent bugs. `selectAuthRateLimiters` assembled its bundle in
  a `Record<string, RateLimiterBackend>` and cast the result to
  `AuthRateLimiters`, so a missing limiter slot typechecked; it now builds into a
  mapped type with the `readonly` stripped and returns without a cast. `Icon`'s
  glyph table was annotated `Record<string, () => JSX.Element>`, which let a new
  `IconName` be added to the union with no glyph behind it; the `satisfies` now
  forces coverage while `name` stays a plain `string`, since an unrecognised name
  rendering nothing is the documented behaviour its tests assert.

  Return-type hits were handled by naming the shape. `satisfies` does not silence
  those — the rule unwraps it — so `initObservability` and friends now return an
  exported interface instead of an inline type literal.

  Test files still hold 62 hits, nearly all a fixture table or a stub response
  annotated `Record<string, …>` so the test can index it with a computed key, so
  the rule stays off in the test override.

- 1ddf9bb: Clear every `anti-slop/no-unsafe-dictionary-type` hit in application source and
  raise the rule from `warn` to `error`. `Record<string, unknown>` says only "an
  object with string keys" — it accepts any key, guarantees no field, and hides
  whichever shape the code actually meant. Each of the 67 hits was one of four
  things, and each got a different fix.

  **A shape that was always known.** `@shared/crypto` exports an `Es256Jwk`
  interface and `validateEs256Jwk` asserts against it, so `importKeyFromJwk` takes
  `unknown` and does the checking itself instead of trusting a caller's cast —
  `@osn/api`'s boot path now hands it the raw string. `@osn/api`'s auth helpers
  name the four claim sets it signs (`AccessTokenClaims`, `StepUpTokenClaims`,
  `IdTokenClaims`, `OidcAccessTokenClaims`), and `verifyJwt` returns a
  `VerifiedJwtClaims` whose every field stays `unknown` on purpose: one key signs
  all four sets, so callers must still narrow on `aud`. `@pulse/api`'s account
  export becomes a discriminated union on `section`, so a reader that switches on
  the tag knows exactly which record fields it has.

  **A drizzle update set.** `@osn/api`'s organisation update and both `@cire/api`
  registry updates are typed `Partial<typeof table.$inferInsert>`, so a key that
  isn't a column fails at the assignment rather than at the D1 boundary.
  `@shared/db-utils` replaces seven `S extends Record<string, unknown>` schema
  constraints with a real `DrizzleSchema`.

  **An untrusted payload.** The CSP report normaliser, the osn-bridge org
  decoder, the crop validator and the guest claim-response guard now name the
  wire shape with every field left `unknown`, or narrow with `in` and drop the
  stand-in type entirely. Nothing gains a guarantee the wire never made.

  **A cast that was hiding a working type.** `@shared/feature-flags` uses
  GrowthBook's own `FeatureDefinitions` / `SavedGroupsValues`, which removes the
  `payload as never` at `initSync`. `@shared/observability`'s redactor and
  `@shared/openapi-tools`' normaliser drop casts their narrowing had already
  earned; `generate.ts` now throws on a non-object OpenAPI document instead of
  asserting one. `@osn/api`'s public-error walker reads through
  `Object.getOwnPropertyDescriptor` rather than indexing a widened object.

  Test files still hold 102 hits — nearly all a stub request body or a drizzle row
  the test then asserts on field by field — so the rule stays off in the test
  override.

- Updated dependencies [d4553ed]
- Updated dependencies [c87ea88]
- Updated dependencies [9f1b272]
- Updated dependencies [1ddf9bb]
  - @shared/observability@0.13.4
  - @osn/db@0.20.6

## 0.10.2

### Patch Changes

- d50c68e: Comments only: repoint every "tracked in wiki/TODO.md" reference at GitHub
  Issues. Findings keep their IDs and now name the private `englishstreetventures/osn-tracker`;
  planned work points at open issues in `englishstreetventures/osn`. No behaviour change.
- Updated dependencies [d50c68e]
  - @shared/observability@0.13.3

## 0.10.1

### Patch Changes

- Updated dependencies [2e8e8ba]
  - @osn/db@0.20.5
  - @shared/observability@0.13.2

## 0.10.0

### Minor Changes

- 1c19bae: Move the OIDC relying-party server half out of cire and into the shared
  packages, so a second product can sign users in with an OSN account without
  copying four files.

  Three new entry points, all lifted verbatim from `cire/api` with the
  product-specific parts turned into parameters:

  - `@shared/crypto/tokens` — opaque token minting plus the SHA-256 hash stored
    at rest, the primitive behind every server-side session in the monorepo.
  - `@shared/osn-auth-client/cookie` — the `Set-Cookie` builder and request-cookie
    parser. Host-scoped by construction: no `Domain=` attribute, so the cookie
    never widens to sibling subdomains. `SameSite=Lax` is required rather than
    merely tolerated — the OIDC callback arrives as a top-level cross-site GET,
    which `Strict` would strip the transaction cookie from.
  - `@shared/osn-auth-client/oidc-rp` — `beginLogin` / `completeLogin` /
    `readReturnTo`, the PKCE transaction cookie, and the ID-token checks. A token
    without an `osn_profile_id` claim is refused outright; client authentication
    is `client_secret_post`, never Basic.
  - `@shared/osn-auth-client/testing/oidc-issuer` — the fake issuer the flow is
    tested against, now product-neutral, with the return origin passed in.

  `OidcConfig` gains a required `txHmacInfo`: the HKDF `info` the transaction
  cookie's MAC key is derived under. It is required, not defaulted, because two
  products sharing an OIDC client secret would otherwise derive the same key, and
  one product's transaction cookie would verify at the other.

  No behaviour change for cire, which now imports all of the above.

## 0.9.5

### Patch Changes

- @osn/db@0.20.4

## 0.9.4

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
  - @osn/db@0.20.3

## 0.9.3

### Patch Changes

- @osn/db@0.20.2

## 0.9.2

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
  - @osn/db@0.20.1
  - @shared/observability@0.13.1

## 0.9.1

### Patch Changes

- Updated dependencies [55a8ea8]
  - @osn/db@0.20.0

## 0.9.0

### Minor Changes

- 2b7a7f1: Support relying parties that sign people in through the OSN OIDC issuer.

  - `@shared/rp-auth` (new): the browser half of a relying party — `signInUrl`,
    `startSignIn`, `fetchSession`, `signOut`, `createAuthFetch`, `readAuthError`,
    `clearAuthError`, `isAuthExpired` and `AuthExpiredError`, plus an
    `AuthProvider`/`useAuth` pair on the `/solid` sub-path. Every request carries
    `credentials: "include"`, because the RP holds its own session cookie and the
    browser never sees an OSN token.
  - `@shared/osn-auth-client`: new `verifyIdToken` — signature over the issuer's
    JWKS, `iss`/`aud`/`exp`/`nonce` checks, and the claims a relying party reads.
  - `@shared/crypto`: `timingSafeEqual` moved here from `@osn/api`, so both sides
    of a code exchange can compare secrets without one importing the other.
  - `@osn/api`: ID tokens for first-party clients now carry an `osn_profile_id`
    claim holding the real `usr_*` profile id, so a first-party app can address a
    person by the same id the ARC routes use instead of the pairwise `sub`. The
    internal profile-organisations route returns full organisation summaries
    (`organisations`) rather than bare `organisationIds` — the public
    `/organisations` projection still has no id, which is why the caller needs
    this one.
  - `@osn/social`: the settings page reads and writes the URL fragment, so other
    apps can deep-link to `/settings#security`. Passkeys are bound to this
    origin's RP ID and can only be managed here.

## 0.8.11

### Patch Changes

- @osn/db@0.19.1

## 0.8.10

### Patch Changes

- Updated dependencies [0953024]
  - @shared/observability@0.13.0

## 0.8.9

### Patch Changes

- Updated dependencies [307a2c1]
  - @osn/db@0.19.0
  - @shared/observability@0.12.3

## 0.8.8

### Patch Changes

- Updated dependencies [f57a201]
  - @osn/db@0.18.0
  - @shared/observability@0.12.2

## 0.8.7

### Patch Changes

- Updated dependencies [f951187]
  - @shared/observability@0.12.1

## 0.8.6

### Patch Changes

- f569c7c: Harden ARC S2S auth: bind the public-key cache to `(issuer, kid)` and fix Origin-guard S2S drift.

  The ARC public-key cache was keyed by `kid` alone, so a cache hit returned the
  key for whatever `issuer` the caller passed — silently skipping the
  `serviceId == issuer` DB binding that only runs on the miss path. The same
  forged-`iss` token was therefore rejected on a cold cache but accepted on a warm
  one. The cache is now keyed by `(issuer, kid)` so the binding holds on both
  paths; `evictPublicKeyCacheEntry` scans the composite keys. `verifyArcToken` now
  requires `exp`/`iat`/`iss`/`aud` via jose `requiredClaims` so a token minted
  without `exp` can never be treated as non-expiring.

  The Origin-guard's hardcoded S2S exemption list had drifted from the real
  internal route prefixes (`/internal/*` was unlisted and `/organisation-internal`
  matched no route), so in production every ARC POST to `/internal/*` was 403'd
  before ARC verification ran. The guard now exempts on the `Authorization: ARC`
  header (immune to route renames) with segment-boundary path matching as a
  secondary signal.

## 0.8.5

### Patch Changes

- Updated dependencies [6b14961]
  - @shared/observability@0.12.0

## 0.8.4

### Patch Changes

- 630e98f: TODO-backlog hardening sweep:

  - **S-H (arc-scope-pattern)** — `@shared/crypto` `SCOPE_PATTERN` rejected hyphens, so every ARC token minted with the deployed hyphenated scopes (`step-up:verify`, `app-enrollment:write`) threw `Invalid scope format` at sign time — the Flow B leave-Pulse fan-out was broken end-to-end. Pattern now admits `-`; regression-tested round-trip.
  - **S-H1 (arc-key-scopes, prep-pr review) — mitigation** — osn-api stores `allowedScopes` per SERVICE (upsert = full replace) while pulse-api registers TWO keys under one serviceId; disjoint scope sets clobbered each other on every boot race / 24h rotation, randomly fail-closing either the graph bridge or Flow B. Both pulse registrations (graphBridge + outbound-arc) and the seed now carry the identical four-scope union, and the false "per-key isolation" comment is corrected. Real per-key scope storage is tracked in wiki/TODO.md.
  - **S-L1 (prep-pr review)** — osn-api's `requireArc` early exits (malformed token, unknown/revoked kid, registry scope denial) now record the shared `arc.token.verification` counter, mirroring the pulse receiver; infra (DB-query) failures are excluded from the counter.
  - **S-M1 (pulse-onboarding)** — dedicated `graph:resolve-account` ARC scope gates `GET /graph/internal/profile-account` (least privilege on the profileId → accountId lookup). Granted to pulse-api (self-registration + seed) and cire-api (runbook); a `graph:read`-only token now gets 401 on that endpoint.
  - **S-L6 (account-deletion)** — Pulse `requireArc` now records the shared `arc.token.verification` counter on its early-exit branches (malformed / kid-unknown / kid-revoked / registry-scope-denied); new bounded `revoked_key` result value in `@shared/observability`.
  - **S-M4 (auth)** — `loadJwtKeyPair` asserts the imported `OSN_JWT_PRIVATE_KEY` carries the `sign` usage, failing at boot when the public JWK is pasted into the private slot.
  - **S-L5 (auth)** — boot-time assertion that `OSN_ORIGIN` is set in non-local envs (mirrors the CORS fail-closed guard) instead of silently falling back to the localhost WebAuthn origin.
  - **M3 (Copenhagen)** — `EmailSchema` caps emails at 255 chars.
  - **Dead metric cleanup (pulse)** — `pulse.auth.jwks_cache.lookups` deleted (cache moved to `@shared/osn-auth-client`, uninstrumented); `pulse.events.create.duration` wired around `createEvent` via `withEventCreateDuration`; `pulse.events.host_cancelled.hard_delete` wired into `runEventCancellationSweep`.

- Updated dependencies [630e98f]
  - @osn/db@0.17.3
  - @shared/observability@0.11.2

## 0.8.3

### Patch Changes

- f4b9c6b: Upgrade oxlint to 1.70; satisfy tightened vitest rules — add toThrow messages and fix standalone-expect in test suites
- Updated dependencies [f4b9c6b]
  - @osn/db@0.17.2

## 0.8.2

### Patch Changes

- Updated dependencies [5d6a97c]
  - @shared/observability@0.11.1

## 0.8.1

### Patch Changes

- Updated dependencies [5add635]
  - @osn/db@0.17.1

## 0.8.0

### Minor Changes

- 5055e1a: Harden shared crypto / auth-client issuer handling (W7).

  - `@shared/crypto` `verifyArcToken` gains an optional `expectedIssuer` argument
    (X1). When set, jose enforces the signed `iss`, cryptographically binding the
    token issuer to the `kid`→issuer DB mapping. The OSN ARC middleware now passes
    the peeked issuer so a token whose `iss` differs from its `kid`'s registered
    service is rejected at verification time. Pulse's in-memory ARC receiver
    passes the registered issuer too (its explicit post-verify `iss` check is kept
    as defence-in-depth). Backward compatible — omitting the argument leaves `iss`
    unenforced.
  - ARC token cache key now includes the requested `ttl` and a canonicalised
    scope (X3), so a token requested with a shorter TTL never reuses a
    longer-lived cached entry and formatting-only scope differences collapse onto
    one entry. Scope is not sorted (differing scope order stays distinct, matching
    the signed claim).
  - The ARC public-key cache TTL is now overridable via
    `ARC_PUBLIC_KEY_CACHE_TTL_SECONDS` (default 300), bounding the cross-process
    key-revocation window (X4).
  - `@shared/osn-auth-client` `extractClaims` / `osnAuth` adapters gain an optional
    `issuer` option and apply a 30s `clockTolerance` (X2). Issuer is optional and
    unset by default for rollout safety — when unset, `iss` is not enforced so
    pre-issuer-stamping access tokens still verify. An issuer mismatch is terminal
    (no JWKS refetch).
  - `@shared/redis` in-memory client `eval` now asserts it is only ever handed the
    rate-limit Lua script (X5), so a future, semantically-different script cannot
    silently inherit fixed-window rate-limit behaviour.

### Patch Changes

- Updated dependencies [5055e1a]
- Updated dependencies [dd2dad3]
- Updated dependencies [5aa1594]
- Updated dependencies [130e6c5]
  - @shared/observability@0.11.0
  - @osn/db@0.17.0

## 0.7.1

### Patch Changes

- Updated dependencies [f466a65]
  - @osn/db@0.16.0

## 0.7.0

### Minor Changes

- d04dc20: Cire: optional guest → OSN/Pulse account linking (backend).

  An invitee can now optionally attach their seat to a real OSN/Pulse account so
  they can see the invitation in Pulse and — within a family group — see other
  invitees' RSVPs. New `guest_account_links` table (per invitee) and
  `/api/account/link` routes: `POST` is the one deliberate dual-credential route
  (guest `cire_session` cookie binds the household, OSN access token names the
  account), `GET`/`DELETE` are guest-only. The POST resolves the OSN profile to
  its account id server-to-server over ARC; account id is S2S-only and never
  returned to clients. Linking is additive and opt-in — when no ARC key is
  configured the endpoint answers 503.

  `@shared/crypto` gains `signArcToken`, a DB-free, metric-free ES256 ARC signer
  on the Worker-safe `/jwk` subpath, so cire/api (Cloudflare Workers) can mint ARC
  tokens without bundling `@osn/db`/`bun:sqlite` or the node OpenTelemetry SDK.
  `createArcToken` now wraps it plus the issuance metric for bun/node services.

  `@shared/observability` adds `osn_account_id` to the log redaction deny-list (the
  new cross-database OSN account principal cire stores).

  Frontend (the guest-site "link my Pulse account" affordance) is deferred.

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

- 940561f: Split the pure ES256 key/JWK helpers into a DB-free entry point so the
  JWKS-verification path no longer drags in `bun:sqlite`.

  - `@shared/crypto`: pure ES256 key/JWK helpers (`importKeyFromJwk`,
    `generateArcKeyPair`, `exportKeyToJwk`, `thumbprintKid`, `ArcTokenError`)
    moved into a new DB-free `@shared/crypto/jwk` entry point. `arc.ts` and
    the barrel re-export them, so existing call sites are unchanged.
  - `@shared/osn-auth-client` imports `importKeyFromJwk` from
    `@shared/crypto/jwk` instead of the barrel — this severs the
    `arc.ts → @osn/db → bun:sqlite` chain from the JWKS-verification path so
    the cire Worker (which runs `osnAuth`) bundles without `bun:sqlite`.

- Updated dependencies [d04dc20]
- Updated dependencies [77f91a4]
- Updated dependencies [04e0bf2]
  - @shared/observability@0.10.1
  - @osn/db@0.15.1

## 0.6.12

### Patch Changes

- Updated dependencies [c3cca40]
  - @osn/db@0.15.0
  - @shared/observability@0.10.0

## 0.6.11

### Patch Changes

- Updated dependencies [9f6874b]
  - @shared/observability@0.9.2

## 0.6.10

### Patch Changes

- Updated dependencies [073238d]
  - @osn/db@0.14.2
  - @shared/observability@0.9.1

## 0.6.9

### Patch Changes

- Updated dependencies [9de67a2]
  - @shared/observability@0.9.0

## 0.6.8

### Patch Changes

- Updated dependencies [ac7312b]
  - @shared/observability@0.8.1

## 0.6.7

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
- Updated dependencies [31957b4]
  - @osn/db@0.14.1
  - @shared/observability@0.8.0

## 0.6.6

### Patch Changes

- Updated dependencies [6387b98]
  - @shared/observability@0.7.0

## 0.6.5

### Patch Changes

- Updated dependencies [b1d5980]
  - @osn/db@0.14.0
  - @shared/observability@0.6.1

## 0.6.4

### Patch Changes

- Updated dependencies [c04163d]
  - @shared/observability@0.6.0

## 0.6.3

### Patch Changes

- Updated dependencies [811eda4]
  - @osn/db@0.13.0
  - @shared/observability@0.5.2

## 0.6.2

### Patch Changes

- Updated dependencies [58e3e12]
  - @shared/observability@0.5.1

## 0.6.1

### Patch Changes

- Updated dependencies [dc8c384]
  - @osn/db@0.12.0
  - @shared/observability@0.5.0

## 0.6.0

### Minor Changes

- 9459f5e: feat(auth): recovery codes (Copenhagen Book M2) + short-lived access tokens

  **Recovery codes (M2)**

  - 10 × 64-bit single-use codes per generation (`xxxx-xxxx-xxxx-xxxx`), SHA-256 hashed at rest in the new `recovery_codes` table.
  - `POST /recovery/generate` (Bearer-auth, 3/hr/IP) returns the raw codes exactly once; regenerating atomically invalidates the prior set.
  - `POST /login/recovery/complete` (5/hr/IP) consumes a code, revokes every session on the account, and establishes a fresh session + cookie.
  - `@shared/crypto` exports `generateRecoveryCodes`, `hashRecoveryCode`, `verifyRecoveryCode`.
  - `@osn/client` exposes `createRecoveryClient`; `@osn/ui` ships `RecoveryCodesView` and `RecoveryLoginForm`.
  - Observability: `osn.auth.recovery.codes_generated`, `osn.auth.recovery.code_consumed{result}`, `osn.auth.recovery.duration`; spans `auth.recovery.{generate,consume}`; redaction deny-list additions for recovery fields.

  **Short-lived access tokens**

  - Default access-token TTL cut from 3600s to 300s (breaking for third-party consumers that cached past `expires_in`).
  - New `OsnAuthService.authFetch(input, init)` (also exposed via the SolidJS `useAuth()` context) silent-refreshes on 401 via the HttpOnly session cookie and retries once; surfaces `AuthExpiredError` when refresh fails.

  **Migration**

  - New Drizzle migration `osn/db/drizzle/0004_add_recovery_codes.sql`.
  - `AuthRateLimiters` gains `recoveryGenerate` and `recoveryComplete` (Redis bundle auto-populated).

  Mitigates prior backlog items: `S-M20` (refresh tokens in localStorage — now paired with a 5-min access-token ceiling) and unblocks M-PK (passkey-primary migration).

### Patch Changes

- Updated dependencies [9459f5e]
  - @osn/db@0.11.0
  - @shared/observability@0.4.0

## 0.5.3

### Patch Changes

- Updated dependencies [2d5cce9]
  - @shared/observability@0.3.3

## 0.5.2

### Patch Changes

- Updated dependencies [2a7eb82]
  - @osn/db@0.10.0
  - @shared/observability@0.3.2

## 0.5.1

### Patch Changes

- Updated dependencies [ac6a86c]
  - @osn/db@0.9.0

## 0.5.0

### Minor Changes

- 0edef32: Switch OSN access token signing from HS256 to ES256 and expose a JWKS endpoint.

  - `@shared/crypto`: add `thumbprintKid(publicKey)` helper (RFC 7638 SHA-256 thumbprint)
  - `@shared/observability`: add `JwksCacheResult` metric attribute type
  - `@osn/api`: replace `AuthConfig.jwtSecret` with `jwtPrivateKey`, `jwtPublicKey`, `jwtKid`, `jwtPublicKeyJwk`; add `GET /.well-known/jwks.json`; update OIDC discovery with `jwks_uri`; ephemeral key pair in local dev when env vars are unset
  - `@pulse/api`: replace symmetric JWT verification with JWKS-backed ES256 verification; add in-process JWKS key cache with 5-minute TTL and rotation-aware refresh; remove `OSN_JWT_SECRET` dependency

### Patch Changes

- Updated dependencies [0edef32]
  - @shared/observability@0.3.1

## 0.4.1

### Patch Changes

- 1f14c6a: Upgrade `publicKeyCache` from FIFO to LRU eviction. On every cache hit the entry is re-inserted at the tail of the Map so the least-recently-used key is evicted under key-rotation churn rather than the oldest-inserted one (P-W25).

## 0.4.0

### Minor Changes

- 177eeea: Merge `@osn/core` into `@osn/api` and move `@osn/crypto` to `@shared/crypto`.

  - `@osn/api` now owns all auth, graph, org, profile, and recommendations routes and services directly — no longer delegates to `@osn/core`
  - `@shared/crypto` is the new home for ARC token crypto (was `@osn/crypto`); available to all workspace packages
  - ARC audience claim updated from `"osn-core"` to `"osn-api"` for consistency with the merged service identity
  - `@pulse/api` updated to import from `@shared/crypto` and target `aud: "osn-api"` on outbound ARC tokens

## 0.3.0

### Minor Changes

- fe55da8: Implement kid-based ARC key auto-rotation. Adds service_account_keys table (per-key rows, zero-downtime rotation). ArcTokenClaims now requires a kid field (JWT header). resolvePublicKey now takes (kid, issuer, scopes). pulse/api auto-rotates ephemeral keys via startKeyRotation(). Migrates pulse/api graph bridge from in-process imports to ARC-token authenticated HTTP calls against /graph/internal/\* endpoints.

### Patch Changes

- Updated dependencies [fe55da8]
  - @osn/db@0.8.0

## 0.2.12

### Patch Changes

- Updated dependencies [09a2a60]
  - @shared/observability@0.3.0

## 0.2.11

### Patch Changes

- Updated dependencies [42589e2]
  - @shared/observability@0.2.10

## 0.2.10

### Patch Changes

- Updated dependencies [a723923]
  - @osn/db@0.7.2
  - @shared/observability@0.2.9

## 0.2.9

### Patch Changes

- Updated dependencies [8137051]
  - @shared/observability@0.2.8

## 0.2.8

### Patch Changes

- Updated dependencies [33e6513]
  - @shared/observability@0.2.7

## 0.2.7

### Patch Changes

- Updated dependencies [5520d90]
  - @osn/db@0.7.1

## 0.2.6

### Patch Changes

- Updated dependencies [f5c1780]
  - @osn/db@0.7.0
  - @shared/observability@0.2.6

## 0.2.5

### Patch Changes

- Updated dependencies [e2ef57b]
  - @osn/db@0.6.0
  - @shared/observability@0.2.5

## 0.2.4

### Patch Changes

- 8732b5a: Audit and update dependencies across all workspaces: align version drift (typescript, vitest, solid-js), bump minor versions (drizzle-orm, drizzle-kit, @effect/vitest, @effect/opentelemetry, OTel exporters, @solidjs/router), and apply patches (@astrojs/solid-js, @astrojs/check).
- Updated dependencies [8732b5a]
  - @osn/db@0.5.3
  - @shared/observability@0.2.4

## 0.2.3

### Patch Changes

- Updated dependencies [e8b4f93]
  - @osn/db@0.5.2
  - @shared/observability@0.2.3

## 0.2.2

### Patch Changes

- Updated dependencies [f87d7d2]
  - @shared/observability@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies [1cc3aa5]
  - @shared/observability@0.2.1

## 0.2.0

### Minor Changes

- cab97ca: Scaffold `@shared/observability` — OSN's single source of truth for logs,
  metrics, and tracing.

  **New package `@shared/observability`** exports:

  - `initObservability(overrides)` — one-shot bootstrap that loads config
    from env vars (`OSN_SERVICE_NAME`, `OSN_ENV`, `OTEL_EXPORTER_OTLP_ENDPOINT`,
    …) and returns a combined Effect Layer wiring up the logger, OTel tracer,
    and metric exporter.
  - **Logger** — Effect `Logger.jsonLogger` in prod, `Logger.prettyLogger()` in
    dev, both wrapped with a deny-list redaction pass that scrubs ~30 known
    secret-bearing keys (`password`, `email`, `token`, `ciphertext`, `ratchetKey`,
    …) from log annotations and errors before serialization. Add new keys to
    `src/logger/redact.ts`; never remove.
  - **Metrics factory** — typed `createCounter<Attrs>`, `createHistogram<Attrs>`,
    `createUpDownCounter<Attrs>`. The `<Attrs>` generic pins allowed attribute
    keys at declaration so TypeScript rejects unbounded values (userId,
    requestId, …) at compile time. Standard latency buckets
    (`LATENCY_BUCKETS_SECONDS`) and byte buckets (`BYTE_BUCKETS`) exported
    for consistency.
  - **HTTP RED metrics** — `http.server.requests`, `http.server.request.duration`,
    `http.server.active_requests` following OTel semantic conventions. Emitted
    automatically by the Elysia plugin; handlers never call these directly.
  - **Tracing layer** — `@effect/opentelemetry` NodeSdk with OTLP trace +
    metric exporters, parent-based trace-id-ratio sampler (1.0 in dev, 0.1
    in prod by default, overridable via `OSN_TRACE_SAMPLE_RATIO`).
  - **W3C propagation helpers** — `injectTraceContext(headers)` and
    `extractTraceContext(headers)` so outbound fetches participate in the
    same trace.
  - **`instrumentedFetch`** — drop-in replacement for `globalThis.fetch` that
    creates a client span, injects `traceparent`, and records status/errors.
    Use for all S2S HTTP calls.
  - **Elysia plugin** `observabilityPlugin({ serviceName })` — wires up per-
    request spans, request ID propagation (`x-request-id`), OTel HTTP semconv
    attributes, and RED metric emission via `onRequest` / `onAfterHandle` /
    `onError` / `onAfterResponse` hooks.
  - **Health routes** — `/health` (liveness; always 200 if the process is up)
    and `/ready` (readiness; takes an optional `probe` function that runs a
    trivial dep check like `SELECT 1`).

  **Metrics conventions** (see `CLAUDE.md` "Observability" section for the
  full rules):

  - Naming: `{namespace}.{domain}.{subject}.{measurement}` (e.g.
    `pulse.events.created`, `osn.auth.login.attempts`, `arc.token.issued`).
  - Every metric declared exactly once in a co-located `metrics.ts` file
    (`pulse/api/src/metrics.ts`, `osn/crypto/src/arc-metrics.ts`, …) via
    typed helpers — raw OTel meter calls are banned.
  - Default resource attributes (`service.name`, `service.namespace`,
    `service.version`, `service.instance.id`, `deployment.environment`) are
    applied automatically by the SDK init; never set per-metric.
  - Per-metric attribute values must be bounded string-literal unions
    (`"ok" | "error" | "rate_limited"`), never `string`.

  **Wired into `@pulse/api`**:

  - Elysia plugin and health routes active in `src/index.ts`.
  - `src/metrics.ts` defines Pulse domain metrics (`pulse.events.created`,
    `pulse.events.updated`, `pulse.events.deleted`, `pulse.events.listed`,
    `pulse.events.create.duration`, `pulse.events.status_transitions`,
    `pulse.events.validation.failures`) via typed counters.
  - `src/services/events.ts` is instrumented: every service function is
    wrapped in `Effect.withSpan("events.<op>")`, and domain counters fire
    on success/error paths.

  **Wired into `@osn/crypto`**:

  - New `src/arc-metrics.ts` with typed ARC counters (`arc.token.issued`,
    `arc.token.verification`, `arc.token.cache.hits`/`misses`,
    `arc.token.public_key.cache.hits`/`misses`).
  - `createArcToken`, `verifyArcToken`, `getOrCreateArcToken`, and
    `resolvePublicKey` now emit metrics on the happy path and classify
    verification failures into the bounded `ArcVerifyResult` union
    (`ok | expired | bad_signature | unknown_issuer | scope_denied |
    audience_mismatch | malformed`).

  **Out of scope for this PR** (deliberately): wiring into `@osn/app` and
  `@osn/core` (tracked as follow-ups), WebSocket instrumentation, dashboards
  and alert rules, migration of stray `console.*` calls in auth routes
  (tracked separately as S-L8).

  30 new tests across redaction, config parsing, trace propagation, health
  routes, and the metrics factory. Full monorepo test suite passes (390+
  tests).

### Patch Changes

- Updated dependencies [cab97ca]
  - @shared/observability@0.2.0

## 0.1.1

### Patch Changes

- 97f35e5: Restructure the monorepo by domain. Top-level directories are now `osn/`, `pulse/`, and `shared/`, with matching workspace prefixes (`@osn/*`, `@pulse/*`, `@shared/*`). Key renames:

  - `@osn/osn` (apps/osn) → `@osn/app` (osn/app)
  - `@osn/pulse` (apps/pulse) → `@pulse/app` (pulse/app)
  - `@osn/api` (packages/api) → `@pulse/api` (pulse/api) — this package has always been Pulse's events server, the `@osn/` prefix was misleading
  - `@utils/db` → `@shared/db-utils`
  - `@osn/typescript-config` → `@shared/typescript-config`

  `@osn/core` remains unchanged as the OSN identity library consumed by `@osn/app`. The prefix rule going forward: `@osn/*` = identity stack, `@pulse/*` = events stack, `@shared/*` = cross-cutting utilities.

- Updated dependencies [97f35e5]
  - @osn/db@0.5.1

## 0.1.0

### Minor Changes

- 45248b2: feat(crypto): ARC token system for service-to-service authentication

  - ES256 key pair generation (`generateArcKeyPair`)
  - JWT creation and verification (`createArcToken`, `verifyArcToken`)
  - Scope validation and audience enforcement
  - Public key resolution from `service_accounts` DB table (`resolvePublicKey`)
  - In-memory token cache with 30s-before-expiry eviction (`getOrCreateArcToken`)
  - JWK import/export utilities
  - `service_accounts` table added to `@osn/db` schema
  - 16 tests covering all functions

### Patch Changes

- Updated dependencies [45248b2]
- Updated dependencies [45248b2]
  - @osn/db@0.5.0
