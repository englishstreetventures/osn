# @shared/osn-auth-client

## 0.10.15

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @shared/crypto@0.20.13

## 0.10.14

### Patch Changes

- @shared/crypto@0.20.12

## 0.10.13

### Patch Changes

- @shared/crypto@0.20.11

## 0.10.12

### Patch Changes

- 2af6a19: Every sign-in to Cire, from the host portal, the vendor portal or an invitation, asks for a musubi sign-in made in the last 12 hours. Someone whose sign-in is older signs in to musubi again. `beginLogin` takes a `maxAge`, and `completeLogin` checks the ID token's `auth_time` against it.

## 0.10.11

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @shared/crypto@0.20.10

## 0.10.10

### Patch Changes

- @shared/crypto@0.20.9

## 0.10.9

### Patch Changes

- @shared/crypto@0.20.8

## 0.10.8

### Patch Changes

- 7de8190: Signing in to one of our own apps through Musubi goes straight to the app when there is no profile to choose. The passkey, the sign-up or "Keep my account" is the last thing to press. The app's name stays on screen until it opens. Other companies' apps still show "Allow". The Privacy Notice and the terms say which apps ask, what our own receive and what turning one off does. Once a person refuses an app, nothing is approved without a new press.

## 0.10.7

### Patch Changes

- @shared/crypto@0.20.7

## 0.10.6

### Patch Changes

- @shared/crypto@0.20.6

## 0.10.5

### Patch Changes

- @shared/crypto@0.20.5

## 0.10.4

### Patch Changes

- @shared/crypto@0.20.4

## 0.10.3

### Patch Changes

- 341325e: Run the unit tests of these packages with `bun test` instead of Vitest. A lint rule reports a test file or a `describe` that holds no test, which `bun test` passes.
- @shared/crypto@0.20.3

## 0.10.2

### Patch Changes

- @shared/crypto@0.20.2

## 0.10.1

### Patch Changes

- Updated dependencies [44e82bf]
  - @shared/temporal@0.3.0
  - @shared/crypto@0.20.1

## 0.10.0

### Minor Changes

- d5258a4: Add post-quantum algorithm agility (RFC 9964 `AKP` / `ML-DSA-44`, `ML-DSA-65`, `ML-DSA-87`) across `@shared/crypto`, `@shared/osn-auth-client`, `@osn/api`, and `@zap/api` while keeping the default verifier allowlist at `["ES256"]`; retire the unpaginated full-list fallback on `GET /.well-known/arc-jwks.json` (requiring `?kid=`); raise `EMAIL_VERIFICATION_TOKEN_MAX` to 20480 with `AKP` support; and make WebAuthn `supportedAlgorithmIDs` configurable via `OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS`.

### Patch Changes

- Updated dependencies [d5258a4]
  - @shared/crypto@0.20.0

## 0.9.5

### Patch Changes

- c231d41: Use 128-bit recovery codes with peppered HMAC storage, 256-bit OSN session tokens, strict `__Host-` HTTPS cookies across Cire and Pulse, and prior-session revocation on OIDC callback.
- Updated dependencies [c231d41]
  - @shared/crypto@0.19.2

## 0.9.4

### Patch Changes

- @shared/crypto@0.19.1

## 0.9.3

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- Updated dependencies [76d47c6]
  - @shared/temporal@0.2.0
  - @shared/crypto@0.19.0

## 0.9.2

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- @shared/crypto@0.18.12

## 0.9.1

### Patch Changes

- @shared/crypto@0.18.11

## 0.9.0

### Minor Changes

- 29ffbe2: Add cire's guest comms pipeline: one service that picks who a wedding's email reaches, asks each address to confirm before its first email, sends in keyed Resend batches, logs each guest's result with no address, and carries a sealed one-click unsubscribe and confirm link in every email. The log row is the claim on an email, so two sends at once mail nobody twice and a send cut off leaves nothing unlogged. Confirmation emails are limited per mailbox in each wedding and, each day, per mailbox over every wedding, per host profile, and per host profile and mailbox. A send tells the host that an address was asked to confirm, never what came of it; the log keeps that. The emails show the wedding's name only when it is a plain name.

  A guest who links their invite to a Musubi account after the link box's new notice is mailed at the account's address. A stop made there covers every seat of that account in the wedding, and stays with the seat when the guest unlinks. When a host takes the link off, or a linked guest is deleted and added again, the guest's own address is confirmed afresh before any other email. So is an address a linked guest had earlier, unless another guest still has it. `POST /api/account/link` links only the guest the account names, or on a confirmation (422 `other_guest_matches` or `confirmation_required`, then `confirmedGuestId`), and a new host route, `DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link`, takes an account off a seat.

  Adds the `guest_comms_log`, `email_confirmations` and `email_confirmation_asks` tables, `guests.email_confirm_after`, three `guest_account_links` columns, the `guest-address-confirmation` template, keyed batches' refused positions, an index on `owner_notice_budget.day`, and the optional `CIRE_GUEST_LINK_SECRET`. `@shared/osn-auth-client` reads `email_verified` and gives a relying party only a proven address. osn-api's session revoke to cire names the account as well as the profile. The guest and host privacy notices name Resend and say how guest email works.

  On the invitation, the musubi link box asks "Are you {guest}?" when the account's name is another guest's or nobody's, and switches the household to the guest it suggests on a yes. The "Wedding emails" box says when emails to the address are stopped, with "Start emails again", and when they go to the linked account instead. The API tells it with `member.delivery` on the claim, restore and member-choice answers, and `delivery` on a saved address and an unlink. The unsubscribe and confirm links each have their own pages, the limit included, and share a shell with the reply digest's stop page. The guest privacy notice has a section on emails about the wedding, every email document says its language, and paragraphs on the legal pages stand apart.

  A guest's email address may not start or end with a dot, or hold two together, in the part before the `@`, with or without a `+tag`. The invitation, the guest editor and a sheet refuse one; an address already stored stays as it is, and the guest editor checks only one the organiser changed.

## 0.8.28

### Patch Changes

- @shared/crypto@0.18.10

## 0.8.27

### Patch Changes

- @shared/crypto@0.18.9

## 0.8.26

### Patch Changes

- cb2ff53: Enforce public-key-only JWK import for verification keys, require the `exp` claim on verified ID tokens, align passkey step-up `userVerification` to `required`, add `webauthn` step-up (`cross_device_approve`) to cross-device login approval, extend the 72-hour post-recovery provenance hold and recovery-disown cleanup, add per-IP rate limits and fixed error messages on auth token and handle routes, enforce conditional cooldown updates on recovery completion, filter expired sessions in session classification and passkey enrolment, mount Musubi's `/recovery/disown` confirmation page, keep `ChangeEmailForm` confirmed links retryable on step-up cancel or failure with current-email copy and matching lab stories, and declare Zap's production `OSN_ENV` and `ZAP_CORS_ORIGIN` vars.
- Updated dependencies [cb2ff53]
  - @shared/crypto@0.18.8

## 0.8.25

### Patch Changes

- Updated dependencies [4924f5b]
  - @shared/crypto@0.18.7

## 0.8.24

### Patch Changes

- @shared/crypto@0.18.6

## 0.8.23

### Patch Changes

- @shared/crypto@0.18.5

## 0.8.22

### Patch Changes

- @shared/crypto@0.18.4

## 0.8.21

### Patch Changes

- b7848e3: Delete every comment `landmines-style/no-comments` reports in `shared/` and `musubi/infra`, keeping TSDoc on exports and one-line `// WARNING:` and `// DEFER:` notes. Happy-dom tests move to `*.dom.test.ts(x)` and a `unit-dom` Vitest project, and `notAHost(…)` from `@shared/infra` replaces the `// not a host` comment the literal-host scan read.
- Updated dependencies [b7848e3]
  - @shared/crypto@0.18.3

## 0.8.20

### Patch Changes

- @shared/crypto@0.18.2

## 0.8.19

### Patch Changes

- @shared/crypto@0.18.1

## 0.8.18

### Patch Changes

- b8fc677: osn-api's ARC key ids carry one MAC, keyed from `OSN_ARC_KID_SECRET` alone; `INTERNAL_SERVICE_SECRET` keys none. `ArcKidSecrets` holds only `kidSecret`. A deployed osn-api refuses to boot while the kid secret is unset or shorter than 32 characters, and every osn-api while it equals `INTERNAL_SERVICE_SECRET`. The secret inventory requires it on osn-api, zap-api and cire-api on both tiers. Apps still take a 4-part key id when either MAC part verifies. zap-api logs once per app build when its kid secret is too short to check a key id.
- Updated dependencies [b8fc677]
  - @shared/crypto@0.18.0

## 0.8.17

### Patch Changes

- @shared/crypto@0.17.17

## 0.8.16

### Patch Changes

- @shared/crypto@0.17.16

## 0.8.15

### Patch Changes

- @shared/crypto@0.17.15

## 0.8.14

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @shared/crypto@0.17.14

## 0.8.13

### Patch Changes

- Updated dependencies [c621f31]
  - @shared/crypto@0.17.13

## 0.8.12

### Patch Changes

- @shared/crypto@0.17.12

## 0.8.11

### Patch Changes

- @shared/crypto@0.17.11

## 0.8.10

### Patch Changes

- @shared/crypto@0.17.10

## 0.8.9

### Patch Changes

- @shared/crypto@0.17.9

## 0.8.8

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

## 0.8.7

### Patch Changes

- @shared/crypto@0.17.7

## 0.8.6

### Patch Changes

- @shared/crypto@0.17.6

## 0.8.5

### Patch Changes

- @shared/crypto@0.17.5

## 0.8.4

### Patch Changes

- @shared/crypto@0.17.4

## 0.8.3

### Patch Changes

- @shared/crypto@0.17.3

## 0.8.2

### Patch Changes

- @shared/crypto@0.17.2

## 0.8.1

### Patch Changes

- @shared/crypto@0.17.1

## 0.8.0

### Minor Changes

- 8235ebd: Apps ask osn-api for the one ARC key a token names instead of the whole key list. `verifyOsnArcToken` (`@shared/osn-auth-client/arc`) fetches `<issuer>/.well-known/arc-jwks.json?kid=<ask>` and keeps an osn-api key four minutes from when its fetch started; it reads a whole-list answer the same way, so an osn-api on the earlier code still verifies. `resolvePublicKeyForKid`'s third argument is now a `KeyLookup` (`names`, the `from` URL, `ttlMs`), whose fetches share one flight per cache key apart from access-token fetches; two-argument calls are unchanged. `@shared/crypto/arc-kid` adds `ask` to `checkArcKid`'s lookup (the `<uuid>.<expiry>` and the parts shaped as MACs), `readArcKeyAsk`, which osn-api reads an ask with, and `holdsArcKidKey`.

  osn-api answers `?kid=`: an ask no osn-api could have minted a kid for gets no key and no read; a kid one of whose MACs verifies under a secret it holds is answered from the isolate's memory (a key found held a minute from its read's start, one not found 30 seconds; at most 1,024 keys and, apart, 128 absences; asks share a read for five seconds), with one primary-key read when not held; a kid it cannot verify is answered from memory when its key is held, and otherwise read under 30 a minute per app zone or address (per Cloudflare location), holding a key found and never an absence. An app's ask spends no other budget and calls no coordination store. The whole list keeps its minute budgets and per-zone hour budget; every address now shares one hour budget of 60. A failed key read answers 500. New counter `osn.arc.jwks.key_lookups`; `osn.arc.jwks.refused` gains reason `probe`. Zap's and Pulse's test stand-ins answer by kid.

### Patch Changes

- Updated dependencies [8235ebd]
  - @shared/crypto@0.17.0

## 0.7.0

### Minor Changes

- 1bf7502: osn-api's outbound ARC key ids can carry a MAC under `OSN_ARC_KID_SECRET`, a secret held for that alone, beside the one under `INTERNAL_SERVICE_SECRET`. `@shared/crypto/arc-kid` takes both secrets (`ArcKidSecrets`): `mintArcKid` puts one MAC in the kid for each secret of at least 32 characters, and `checkArcKid` admits a kid one of whose MACs verifies under a secret the app holds, answering what to look the key up by (`ArcKidLookup`), or `null`. A checked kid is looked up and cached by the `<uuid>.<expiry>` its verified MAC covers, through the new `names` argument of `resolvePublicKeyForKid` (`@shared/osn-auth-client/jwks-cache`), never by a part the app did not verify. `OsnArcVerification` takes `kidSecret` and `serviceSecret`. osn-api, Zap and Pulse read `OSN_ARC_KID_SECRET`; unset, each behaves as before. osn-api warns once per key, naming the secret, when either is too short to key a MAC. Every Worker ignores a kid secret equal to the service secret, and osn-api warns of it. The inventory lists the secret as optional for osn-api, zap-api and cire-api on dev and production, one value per tier; dev refuses one under 32 characters, or equal to `INTERNAL_SERVICE_SECRET` on a Worker holding both.

### Patch Changes

- Updated dependencies [1bf7502]
  - @shared/crypto@0.16.0

## 0.6.1

### Patch Changes

- @shared/crypto@0.15.14

## 0.6.0

### Minor Changes

- 89d6af2: Delete three pieces of code that nothing called.

  `@shared/db-utils` drops `./effect/batch` and its `commitEffectWrites`; no package imported either.

  `@shared/osn-auth-client` drops `./middleware/elysia`, the Elysia middleware no service used, and its `elysia` peer and dev dependency. `OsnAuthOptions`, the options shape a service's own middleware takes, is exported from the package root, and its README example sets every option, the issuer included.

  `@pulse/landing` drops its Cloudflare Pages Function for `GET /api/geo`. The pulse stack's Worker entry (`worker/index.ts`) serves that route from the same handler, and its tests hold the one case the Pages Function's test held: the count's place is the region, then the city, then the country.

### Patch Changes

- @shared/crypto@0.15.13

## 0.5.12

### Patch Changes

- @shared/crypto@0.15.12

## 0.5.11

### Patch Changes

- @shared/crypto@0.15.11

## 0.5.10

### Patch Changes

- @shared/crypto@0.15.10

## 0.5.9

### Patch Changes

- Updated dependencies [41c1a77]
  - @shared/crypto@0.15.9

## 0.5.8

### Patch Changes

- @shared/crypto@0.15.8

## 0.5.7

### Patch Changes

- @shared/crypto@0.15.7

## 0.5.6

### Patch Changes

- @shared/crypto@0.15.6

## 0.5.5

### Patch Changes

- adec70d: Tests only: cases a kept sibling already fails on are removed, each checked by breaking the source and watching both fail, and the observability Worker import walk now follows multi-line exports. Tests that could not fail now can, and realtime and email tests that waited on the real clock run on the test clock.
- Updated dependencies [adec70d]
  - @shared/crypto@0.15.5

## 0.5.4

### Patch Changes

- @shared/crypto@0.15.4

## 0.5.3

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

## 0.5.2

### Patch Changes

- @shared/crypto@0.15.2

## 0.5.1

### Patch Changes

- @shared/crypto@0.15.1

## 0.5.0

### Minor Changes

- 582649a: `@shared/osn-auth-client/arc` verifies an ARC token osn-api sent an app against the keys osn-api publishes, refusing a token from another issuer, for a scope the app does not let osn-api use, or whose kid fails its MAC, before fetching anything. `@shared/crypto/arc-kid` mints and checks those key ids under a MAC key derived from the secret with HKDF-SHA-256, never the secret itself, and derives none from a secret under 32 characters; a dev deploy refuses an `INTERNAL_SERVICE_SECRET` that short; `@shared/crypto/arc-metrics` is a Worker-safe export of the ARC metrics. `DeletionRequestResult` gains `could_not_check` and `stale_choices`. The musubi stack gives osn-api Zap's address on dev and production and declares Pulse absent.

### Patch Changes

- Updated dependencies [582649a]
  - @shared/crypto@0.15.0

## 0.4.73

### Patch Changes

- @shared/crypto@0.14.35

## 0.4.72

### Patch Changes

- @shared/crypto@0.14.34

## 0.4.71

### Patch Changes

- @shared/crypto@0.14.33

## 0.4.70

### Patch Changes

- @shared/crypto@0.14.32

## 0.4.69

### Patch Changes

- @shared/crypto@0.14.31

## 0.4.68

### Patch Changes

- @shared/crypto@0.14.30

## 0.4.67

### Patch Changes

- @shared/crypto@0.14.29

## 0.4.66

### Patch Changes

- @shared/crypto@0.14.28

## 0.4.65

### Patch Changes

- @shared/crypto@0.14.27

## 0.4.64

### Patch Changes

- @shared/crypto@0.14.26

## 0.4.63

### Patch Changes

- @shared/crypto@0.14.25

## 0.4.62

### Patch Changes

- @shared/crypto@0.14.24

## 0.4.61

### Patch Changes

- Updated dependencies [c687234]
  - @shared/crypto@0.14.23

## 0.4.60

### Patch Changes

- @shared/crypto@0.14.22

## 0.4.59

### Patch Changes

- @shared/crypto@0.14.21

## 0.4.58

### Patch Changes

- @shared/crypto@0.14.20

## 0.4.57

### Patch Changes

- @shared/crypto@0.14.19

## 0.4.56

### Patch Changes

- @shared/crypto@0.14.18

## 0.4.55

### Patch Changes

- @shared/crypto@0.14.17

## 0.4.54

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

## 0.4.53

### Patch Changes

- @shared/crypto@0.14.15

## 0.4.52

### Patch Changes

- Updated dependencies [403cd83]
  - @shared/crypto@0.14.14

## 0.4.51

### Patch Changes

- @shared/crypto@0.14.13

## 0.4.50

### Patch Changes

- @shared/crypto@0.14.12

## 0.4.49

### Patch Changes

- Updated dependencies [75ebdfb]
  - @shared/crypto@0.14.11

## 0.4.48

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @shared/crypto@0.14.10

## 0.4.47

### Patch Changes

- @shared/crypto@0.14.9

## 0.4.46

### Patch Changes

- @shared/crypto@0.14.8

## 0.4.45

### Patch Changes

- Updated dependencies [569c73b]
  - @shared/crypto@0.14.7

## 0.4.44

### Patch Changes

- Updated dependencies [130d873]
  - @shared/crypto@0.14.6

## 0.4.43

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

- Updated dependencies [fa0f54a]
  - @shared/crypto@0.14.5

## 0.4.42

### Patch Changes

- Updated dependencies [ddece0f]
  - @shared/crypto@0.14.4

## 0.4.41

### Patch Changes

- @shared/crypto@0.14.3

## 0.4.40

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.
- Updated dependencies [6b5f538]
  - @shared/crypto@0.14.2

## 0.4.39

### Patch Changes

- @shared/crypto@0.14.1

## 0.4.38

### Patch Changes

- Updated dependencies [f2f244d]
  - @shared/crypto@0.14.0

## 0.4.37

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.
- Updated dependencies [7f0b645]
  - @shared/crypto@0.13.11

## 0.4.36

### Patch Changes

- b02b9be: `startSignIn` / `signInUrl` and `beginLogin` accept `prompt: "select_account"`, which asks the issuer to always show which account is signed in, with a way to use another.

## 0.4.35

### Patch Changes

- @shared/crypto@0.13.10

## 0.4.34

### Patch Changes

- Updated dependencies [b229bf5]
  - @shared/crypto@0.13.9

## 0.4.33

### Patch Changes

- @shared/crypto@0.13.8

## 0.4.32

### Patch Changes

- @shared/crypto@0.13.7

## 0.4.31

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

## 0.4.30

### Patch Changes

- @shared/crypto@0.13.5

## 0.4.29

### Patch Changes

- @shared/crypto@0.13.4

## 0.4.28

### Patch Changes

- @shared/crypto@0.13.3

## 0.4.27

### Patch Changes

- @shared/crypto@0.13.2

## 0.4.26

### Patch Changes

- @shared/crypto@0.13.1

## 0.4.25

### Patch Changes

- Updated dependencies [d287d72]
  - @shared/crypto@0.13.0

## 0.4.24

### Patch Changes

- Updated dependencies [3447d5b]
  - @shared/crypto@0.12.0

## 0.4.23

### Patch Changes

- b2b6b70: Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@osn/api` and `@pulse/api`, using the same treatment established there.

- Updated dependencies [b2b6b70]
  - @shared/crypto@0.11.3

## 0.4.22

### Patch Changes

- @shared/crypto@0.11.2

## 0.4.21

### Patch Changes

- 6474854: Fix every `house/no-stacked-doc-block` site in these packages (englishstreetventures/osn#926).

  A declaration with two or more leading doc blocks only has its last block attached — the earlier one silently documents nothing, and an editor hovering the declaration never shows it. Two shapes accounted for all 26 sites across these packages: a genuine module doc that had been placed after the file's `import` line rather than at line 1, which the rule's module-block exemption checks literally, and so read as stacked in front of whatever the doc block happened to precede — moved to line 1, restoring both blocks to their correct attachment; and two doc blocks that were both actually describing the same declaration, split apart for no good reason — merged into one, with content preserved and no duplication.

  No prose was rewritten and no behavior changed. Every fix was spot-checked by an independent adversarial pass against the real diff before being applied, confirming no content was lost and every surviving block attaches to the declaration it actually describes.

- Updated dependencies [6474854]
  - @shared/crypto@0.11.1

## 0.4.20

### Patch Changes

- Updated dependencies [d3af349]
- Updated dependencies [d3af349]
  - @shared/crypto@0.11.0

## 0.4.19

### Patch Changes

- @shared/crypto@0.10.18

## 0.4.18

### Patch Changes

- @shared/crypto@0.10.17

## 0.4.17

### Patch Changes

- 00ed19f: Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to. Runtime: effect 3.22.1, elysia 1.4.30, @effect/platform 0.97.1, solid-js 1.9.15, @solidjs/router 0.16.3, @solidjs/start 2.0.4, @kobalte/core 0.13.13, motion 12.43.0, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, @simplewebauthn/server 13.3.3, @upstash/redis 1.38.3, @growthbook/growthbook 1.7.0, cropperjs 2.2.0. Tooling and types: vite 8.2.2, vitest 4.1.11 (with @vitest/browser, @vitest/browser-playwright and @vitest/coverage-istanbul), wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0, turbo 2.10.12, lefthook 2.1.12, portless 0.15.6, @types/leaflet 1.9.22, @types/three 0.185.4.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

  Two consequences of the wrangler bump that the version list does not show, recorded here so they are accepted rather than discovered. Wrangler 4.127.1 nests `miniflare@5.20260828.0-alpha` — an alpha build of the local Workers runtime — under both itself and `@cloudflare/vite-plugin`, so `wrangler dev` and the vite plugin now run on a prerelease. The top-level `miniflare` stays stable at 4.20260730.0, so the `test:d1` tier is untouched. The three-day `minimumReleaseAge` soak still applies to the alpha and `minimumReleaseAgeExcludes` is empty, so nothing here skips the gate. Separately, raising `vite` to 8.2.2 raises what vite requires: it now asks for `postcss ^8.5.26` and `picomatch ^4.0.5`, both above the floors the root overrides pin. Those floors are corrected in a later PR in this stack rather than here, because they need a lockfile refresh.

- Updated dependencies [00ed19f]
  - @shared/crypto@0.10.16

## 0.4.16

### Patch Changes

- 853367f: Take jose 6.2.10 (from 6.2.4). Releases 6.2.5 through 6.2.10 are all JOSE and JWT input-validation hardening: reject characters outside the Base64URL alphabet, reject invalid UTF-8 in JOSE headers and JWT claims sets, reject truncated ASN.1 key data, reject duplicate `crit` values, reject an unencoded payload in the JWS Compact Serialization, compare claim values correctly for falsy validation options, and enforce verification key metadata from a JWKS. jose sits under both the ARC service-to-service tokens and the five-minute osn-access JWTs, so this is parser hardening on the two token types where it matters most. No API change; the tightening only narrows what parses.
- Updated dependencies [853367f]
  - @shared/crypto@0.10.15

## 0.4.15

### Patch Changes

- @shared/crypto@0.10.14

## 0.4.14

### Patch Changes

- @shared/crypto@0.10.13

## 0.4.13

### Patch Changes

- @shared/crypto@0.10.12

## 0.4.12

### Patch Changes

- @shared/crypto@0.10.11

## 0.4.11

### Patch Changes

- e382c40: Enforce the access-token `issuer` claim in every downstream verifier.

  `@shared/osn-auth-client` has always accepted an expected `iss`, but every consumer left it unset — deliberately, because a verifier that pins the issuer rejects every token minted before osn-api started stamping one, and the rollout had to be verifier-first. Access tokens live five minutes, so that window closed long ago: every live token carries `iss`, and leaving the check off means a token from any other OSN deployment verifies here as long as it is signed by a key that deployment's JWKS vouches for.

  `cire/api`, `pulse/api` and `zap/api` now pass the expected issuer on every `extractClaims` call. In pulse and zap the JWKS URL and the issuer travel as one `OsnTokenVerification` value rather than two loose strings, so a call site cannot supply one and silently forget the other — which is the failure mode that left this unenforced, since an unset expected issuer is not an error, it is simply no check.

  `OSN_ISSUER_URL` is now required in a deployed tier and must equal osn-api's own value byte for byte; a mismatch 401s every authenticated request, so the two flip in the same deploy. `zap/api` gains the var, which it did not read before. `@shared/crypto/testing`'s signer stamps the local issuer by default, so a suite that injects a test key mints tokens its routes accept; pass a different origin, or `null`, to exercise the rejection paths.

  Three things fell out of reviewing it. `extractClaims` now treats an expected issuer that is present but **empty** as a configuration failure rather than as "no issuer check" — an unset env var reaching the verifier was the one way this could look configured while checking nothing. The comparison normalises a trailing slash on both sides, since six hand-maintained `wrangler.toml` values feed it and `jose` compares byte for byte. And `zap/api` gains `OSN_ISSUER_URL`/`OSN_JWKS_URL` in the portless devloop, which it never had — every bearer-authenticated zap route was 401ing locally, and pinning the issuer is what made that visible.

- Updated dependencies [e382c40]
  - @shared/crypto@0.10.10

## 0.4.10

### Patch Changes

- @shared/crypto@0.10.9

## 0.4.9

### Patch Changes

- Updated dependencies [8fac137]
  - @shared/crypto@0.10.8

## 0.4.8

### Patch Changes

- ee304e6: Require an `exp` claim when verifying an access or step-up token. `jose`
  validates expiry only when the claim is present, so a token minted without one
  verified for as long as the signing key lived — no expiry, and neither verifier
  looks at token age by any other route. The issuer always sets `exp` (5 minutes
  for access tokens), so requiring it rejects nothing that was ever meant to work.

## 0.4.7

### Patch Changes

- b219759: Dependency review: drop unused `better-sqlite3`, align stale peer ranges, bump oxfmt

  - `@shared/db-utils` no longer declares `better-sqlite3` or `@types/better-sqlite3`.
    Neither was imported by `src/` or `tests/` — the package has no drizzle-kit and no
    `db:*` scripts, so nothing there ever loaded the native module. The three `*/db`
    workspaces that do run drizzle-kit against a local SQLite file — `osn/db`,
    `pulse/db`, `zap/db` — keep theirs.
  - `@shared/osn-auth-client` peer `elysia` `^1.4.28` → `^1.4.29`, matching the range
    every other workspace declares.
  - `@shared/rp-auth` peer `solid-js` `^1.9.13` → `^1.9.14`, likewise. Both peers already
    resolved to the same version; this only stops the ranges drifting further apart.
  - Root `oxfmt` `^0.59.0` → `^0.62.0`. 0.62.0 changes how a type-annotated arrow return
    is wrapped, which reformats one file in `@pulse/api`
    (`src/services/events.ts`) — whitespace only, no behaviour change.
  - `fast-uri` dropped from `minimumReleaseAgeExcludes` in `bunfig.toml`. It was added
    for the GHSA-v2hh-gcrm-f6hx fix in 3.1.4, which shipped inside the 3-day install
    gate. The override now pins `^3.1.5` and 3.1.5 shipped 2026-07-31, so the entry
    had stopped protecting anything and was exempting every future 3.x publish.
  - @shared/crypto@0.10.7

## 0.4.6

### Patch Changes

- Updated dependencies [7a75d6c]
  - @shared/crypto@0.10.6

## 0.4.5

### Patch Changes

- Updated dependencies [2440ea9]
  - @shared/crypto@0.10.5

## 0.4.4

### Patch Changes

- @shared/crypto@0.10.4

## 0.4.3

### Patch Changes

- d4553ed: Clear every `anti-slop/no-chained-type-assertions` hit in application source and
  raise the rule from `warn` to `error`. A double assertion — `x as unknown as T` —
  tells the compiler to stop checking, so each of the 32 sites was either a type
  that could be stated honestly or a claim that was no longer true.

  Most were the second kind. `buildAppDeps` and `selectEmailLayer` now name the
  env vars they read instead of taking a loose string record, so the Workers `env`
  binding passes structurally with no cast at all. `UpstashLike` mirrors the
  `@upstash/redis` mutable array signature and the wrapper copies on the way in.
  `FLAGS` is widened once on the way out of the registry, which removes three
  casts and a `Widen` round-trip at every call site. `commitBatch` probes for
  `.batch()` with a type guard rather than asserting the driver has one.

  One was a live bug: `pulse/web`'s create-event form cast a `Date` to `string`
  and relied on `JSON.stringify` to serialise it on the way out. It now calls
  `toISOString()` where the conversion happens.

  Test files still hold 161 hits — mostly a fixture cast to the shape under test —
  so the rule stays off in the test override.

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

- Updated dependencies [587f561]
- Updated dependencies [c87ea88]
- Updated dependencies [1ddf9bb]
  - @shared/crypto@0.10.3

## 0.4.2

### Patch Changes

- Updated dependencies [d50c68e]
  - @shared/crypto@0.10.2

## 0.4.1

### Patch Changes

- @shared/crypto@0.10.1

## 0.4.0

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

### Patch Changes

- Updated dependencies [1c19bae]
  - @shared/crypto@0.10.0

## 0.3.5

### Patch Changes

- @shared/crypto@0.9.5

## 0.3.4

### Patch Changes

- Updated dependencies [4d5f815]
  - @shared/crypto@0.9.4

## 0.3.3

### Patch Changes

- @shared/crypto@0.9.3

## 0.3.2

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

## 0.3.1

### Patch Changes

- @shared/crypto@0.9.1

## 0.3.0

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

### Patch Changes

- Updated dependencies [2b7a7f1]
  - @shared/crypto@0.9.0

## 0.2.11

### Patch Changes

- @shared/crypto@0.8.11

## 0.2.10

### Patch Changes

- @shared/crypto@0.8.10

## 0.2.9

### Patch Changes

- @shared/crypto@0.8.9

## 0.2.8

### Patch Changes

- @shared/crypto@0.8.8

## 0.2.7

### Patch Changes

- @shared/crypto@0.8.7

## 0.2.6

### Patch Changes

- f569c7c: Bound the JWKS negative cache and throttle forced refetches (amplification DoS).

  Two amplification vectors in the downstream token verifier:

  - The negative cache had no size cap, so an unauthenticated flood of tokens with
    random `kid`s grew the map without bound (heap-exhaustion DoS). It is now
    FIFO-bounded to NEGATIVE_CACHE_MAX_SIZE.
  - A valid-`kid`/bad-signature token forced an unconditional JWKS refetch, and
    because kids are public an attacker could drive one upstream fetch per
    request against the issuer's JWKS endpoint. Forced refetches are now throttled
    to at most once per kid per cooldown window; a genuine key rotation is still
    picked up by the first refetch in the window.

- Updated dependencies [f569c7c]
  - @shared/crypto@0.8.6

## 0.2.5

### Patch Changes

- @shared/crypto@0.8.5

## 0.2.4

### Patch Changes

- Updated dependencies [630e98f]
  - @shared/crypto@0.8.4

## 0.2.3

### Patch Changes

- Updated dependencies [f4b9c6b]
  - @shared/crypto@0.8.3

## 0.2.2

### Patch Changes

- @shared/crypto@0.8.2

## 0.2.1

### Patch Changes

- @shared/crypto@0.8.1

## 0.2.0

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

- 5e4c560: Remove the unused Hono middleware adapter and its `hono` devDependency. Every OSN consumer (osn, pulse, cire) uses the Elysia adapter; the Hono adapter was a type-only shim with no runtime user, and `hono` only existed in the dependency tree as a devDependency. Dropping it also clears the hono CORS advisory (GHSA-88fw-hqm2-52qc) from `bun audit`. A Hono adapter can be re-added if/when an external Hono consumer needs one.
- Updated dependencies [5055e1a]
  - @shared/crypto@0.8.0

## 0.1.3

### Patch Changes

- @shared/crypto@0.7.1

## 0.1.2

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
- Updated dependencies [04e0bf2]
- Updated dependencies [940561f]
  - @shared/crypto@0.7.0

## 0.1.1

### Patch Changes

- @shared/crypto@0.6.12

## 0.1.0

### Minor Changes

- 1a4e9d5: Harden the shared OSN access-token verifier: treat expired/invalid
  tokens as terminal (no JWKS refetch), negative-cache unknown kids,
  coalesce concurrent JWKS fetches, and add a fetch timeout — removing a
  per-request upstream-fetch amplifier on every consumer. Fold the
  audience check into the single jwtVerify pass. Pulse routes now enforce
  aud=osn-access (previously any OSN-issued token authenticated).
- 051daa8: Extract OSN access-token verification + JWKS cache into a new shared
  package, `@shared/osn-auth-client`, with per-framework middleware
  adapters (Hono + Elysia). Pulse switches to consuming the shared
  verifier; cire will follow in a later phase.

### Patch Changes

- @shared/crypto@0.6.11
