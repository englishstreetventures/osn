# @shared/realtime

## 0.4.1

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @shared/observability@0.30.11

## 0.4.0

### Minor Changes

- a181b16: A subscription says when its first socket opens (`opened`) and when it gives up with no socket ever open (`unreachable`).

## 0.3.16

### Patch Changes

- Updated dependencies [2abc668]
  - @shared/observability@0.30.10

## 0.3.15

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @shared/observability@0.30.9

## 0.3.14

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @shared/observability@0.30.9

## 0.3.13

### Patch Changes

- Updated dependencies [9081f85]
  - @shared/observability@0.30.8

## 0.3.12

### Patch Changes

- Updated dependencies [c2b3ae5]
  - @shared/observability@0.30.7

## 0.3.11

### Patch Changes

- Updated dependencies [341325e]
  - @shared/observability@0.30.6

## 0.3.10

### Patch Changes

- Updated dependencies [2c307d0]
  - @shared/observability@0.30.5

## 0.3.9

### Patch Changes

- Updated dependencies [44e82bf]
  - @shared/temporal@0.3.0
  - @shared/observability@0.30.4

## 0.3.8

### Patch Changes

- Updated dependencies [c231d41]
  - @shared/observability@0.30.4

## 0.3.7

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- Updated dependencies [76d47c6]
  - @shared/temporal@0.2.0
  - @shared/observability@0.30.3

## 0.3.6

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @shared/observability@0.30.2

## 0.3.5

### Patch Changes

- bf774ad: Make Temporal available everywhere. New `@shared/temporal` exports `Temporal` and a matching `DateTimeFormat` on every runtime: workerd's own in a Worker, else the runtime's global or temporal-polyfill's side-effect-free build, writing no global. Every deployed Worker gains the `temporal` compatibility flag, with tests that boot each one as Alchemy uploads it, and the root `workerd` override moves every Miniflare and Alchemy copy to 1.20261117.1. Lint refuses the global `Temporal` outside the package, and the new `house/no-date` and `house/fake-temporal-with-date` rules run at error outside the paths that still use `Date`.

## 0.3.4

### Patch Changes

- Updated dependencies [cf828a6]
  - @shared/observability@0.30.1

## 0.3.3

### Patch Changes

- Updated dependencies [8890164]
  - @shared/observability@0.30.0

## 0.3.2

### Patch Changes

- Updated dependencies [cb2ff53]
  - @shared/observability@0.29.1

## 0.3.1

### Patch Changes

- Updated dependencies [914df0d]
  - @shared/observability@0.29.0

## 0.3.0

### Minor Changes

- d2a9e58: On Solid 2 and Kobalte 2.1, with the same props and markup. `@shared/ui`'s `Dialog` and `Popover` are components rather than Kobalte's namespaces, and they, `DropdownMenu` and their panels keep their exit animations through the new `ui/exit-hold` module, which waits on the panels' own animations, not on one running inside them such as a countdown, and keeps a closed panel that still holds focus on the page until Kobalte gives focus back, so it never falls to `<body>`. `@osn/auth-ui`'s step-up sheet gives focus back to a button its host disabled while the sheet was open, once the host enables it again. `@shared/rp-auth`'s `session` is an accessor, not a resource: `undefined` until the probe answers, and it never suspends. `@cire/ui`'s sign-in press flushes its pending state before it starts the sign-in leg, so the button and its status line say "Connecting to musubi…" before the page leaves.

### Patch Changes

- @shared/observability@0.28.4

## 0.2.37

### Patch Changes

- b7848e3: Delete every comment `landmines-style/no-comments` reports in `shared/` and `musubi/infra`, keeping TSDoc on exports and one-line `// WARNING:` and `// DEFER:` notes. Happy-dom tests move to `*.dom.test.ts(x)` and a `unit-dom` Vitest project, and `notAHost(…)` from `@shared/infra` replaces the `// not a host` comment the literal-host scan read.
- Updated dependencies [b7848e3]
  - @shared/observability@0.28.4

## 0.2.36

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @shared/observability@0.28.3

## 0.2.35

### Patch Changes

- Updated dependencies [1619320]
  - @shared/observability@0.28.2

## 0.2.34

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
  - @shared/observability@0.28.1

## 0.2.33

### Patch Changes

- Updated dependencies [bb0450c]
  - @shared/observability@0.28.0

## 0.2.32

### Patch Changes

- Updated dependencies [6854ddf]
  - @shared/observability@0.27.1

## 0.2.31

### Patch Changes

- Updated dependencies [a4ca4f7]
  - @shared/observability@0.27.0

## 0.2.30

### Patch Changes

- Updated dependencies [c266b7f]
  - @shared/observability@0.26.6

## 0.2.29

### Patch Changes

- Updated dependencies [9b7ecdc]
  - @shared/observability@0.26.5

## 0.2.28

### Patch Changes

- Updated dependencies [5742a4e]
  - @shared/observability@0.26.4

## 0.2.27

### Patch Changes

- Updated dependencies [db8c428]
  - @shared/observability@0.26.3

## 0.2.26

### Patch Changes

- adec70d: Tests only: cases a kept sibling already fails on are removed, each checked by breaking the source and watching both fail, and the observability Worker import walk now follows multi-line exports. Tests that could not fail now can, and realtime and email tests that waited on the real clock run on the test clock.
- Updated dependencies [adec70d]
  - @shared/observability@0.26.2

## 0.2.25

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
  - @shared/observability@0.26.1

## 0.2.24

### Patch Changes

- Updated dependencies [05ca2d8]
  - @shared/observability@0.26.0

## 0.2.23

### Patch Changes

- Updated dependencies [582649a]
  - @shared/observability@0.25.1

## 0.2.22

### Patch Changes

- Updated dependencies [3437d4a]
  - @shared/observability@0.25.0

## 0.2.21

### Patch Changes

- Updated dependencies [c34015f]
  - @shared/observability@0.24.2

## 0.2.20

### Patch Changes

- Updated dependencies [0d8f467]
  - @shared/observability@0.24.1

## 0.2.19

### Patch Changes

- Updated dependencies [45c409b]
  - @shared/observability@0.24.0

## 0.2.18

### Patch Changes

- Updated dependencies [f052448]
  - @shared/observability@0.23.0

## 0.2.17

### Patch Changes

- Updated dependencies [0821963]
  - @shared/observability@0.22.0

## 0.2.16

### Patch Changes

- Updated dependencies [cbd32bd]
- Updated dependencies [9d193fe]
  - @shared/observability@0.21.0

## 0.2.15

### Patch Changes

- Updated dependencies [64cb5fa]
  - @shared/observability@0.20.3

## 0.2.14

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
  - @shared/observability@0.20.2

## 0.2.13

### Patch Changes

- Updated dependencies [6dbdb99]
  - @shared/observability@0.20.1

## 0.2.12

### Patch Changes

- Updated dependencies [08d9eaf]
  - @shared/observability@0.20.0

## 0.2.11

### Patch Changes

- Updated dependencies [e6b19ae]
  - @shared/observability@0.19.5

## 0.2.10

### Patch Changes

- Updated dependencies [a56d73d]
  - @shared/observability@0.19.4

## 0.2.9

### Patch Changes

- Updated dependencies [ad20023]
  - @shared/observability@0.19.3

## 0.2.8

### Patch Changes

- Updated dependencies [432200d]
  - @shared/observability@0.19.2

## 0.2.7

### Patch Changes

- a471666: Move `solid-js` from 1.9.15 to 1.9.18. In 1.9.18 a module-level `lazy()`
  keeps its loaded component across an unmount, so a remounted lazy panel
  renders at once instead of a microtask later. The Settings tab test now waits
  for the router to write the fragment, which lands when the navigation's
  transition settles rather than with the panel. `@solidjs/router` stays at
  1.0.0: 1.0.1 is newer than the install's minimum release age.

## 0.2.6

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
  - @shared/observability@0.19.1

## 0.2.5

### Patch Changes

- Updated dependencies [403cd83]
  - @shared/observability@0.19.0

## 0.2.4

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @shared/observability@0.18.12

## 0.2.3

### Patch Changes

- 18b1291: Dev dependency update: happy-dom 21.0.4, clearing a high advisory in its earlier release.

## 0.2.2

### Patch Changes

- Updated dependencies [a3364fb]
  - @shared/observability@0.18.11

## 0.2.1

### Patch Changes

- 569c73b: Dependency maintenance. The `effect` family moves from 4.0.3 to 4.0.5, a
  patch release. Audit fixes take `fast-uri` to 3.1.8, `http-cache-semantics` to
  4.3.0 and `smol-toml` to 1.9.0, and `valibot` is overridden to ^1.4.2 so the
  `@prisma/dev` tree stops pinning 1.2.0. No runtime API changes are expected
  from these bumps; the repo's typecheck and test suites pass, apart from three
  `cire/host` component tests that also fail on the base branch.
- Updated dependencies [569c73b]
  - @shared/observability@0.18.10

## 0.2.0

### Minor Changes

- 40fd895: `onFallback` now receives why the subscription gave up: `refused` (the hub closed
  the socket with 1008, which includes a revoked member) or `exhausted` (every
  attempt failed); `FALLBACK_OUTCOMES` and `isFallbackOutcome` name them.
  `sendFallbackBeacon` (`@shared/realtime/client`) posts that outcome to a
  product's API. On the server, `readFallbackOutcome` reads a beacon body of at
  most `MAX_FALLBACK_BEACON_BYTES`, and `recordClientFallback` counts the outcome
  as `realtime.client.fallbacks` by product and outcome and logs a warning.
  `subscribe()`'s doc now says the route must sit behind the product's per-IP
  limit.
- 40fd895: `publish()` tries the hub again when a call that revokes members fails: after
  each pause in the new `REVOKE_RETRY_DELAYS_MS` (250 ms, then 750 ms), inside the
  same effect, so inside the caller's `waitUntil`. When every try fails it logs
  `realtime revoke failed` instead of `realtime publish failed`. A publish that
  revokes nobody still tries once. `PublishOptions.revokeRetryDelaysMs` overrides
  the pauses.
- 40fd895: A second signal kind, `tasks-changed`, beside `members-changed`: an entity's
  tasks, or who holds them, changed. A client built before it drops a frame
  carrying it, as it drops any kind it does not know.

## 0.1.2

### Patch Changes

- 5ab88f0: Build with vite 8.3.3 (range `^8.3.3`), which clears the advisory on vite 8.2.0
  through 8.2.3.

## 0.1.1

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

- Updated dependencies [fa0f54a]
  - @shared/observability@0.18.9

## 0.1.0

### Minor Changes

- 2d9205f: Add `@shared/realtime`: invalidation signals over WebSocket. A signal says only
  that a topic (`<product>:<entity>:<id>`) changed; the tab re-reads through the
  product's own API, whose role check stays the only authorisation boundary.

  - `TopicHub` (`@shared/realtime/hub`) — a SQLite-backed Durable Object per topic
    that holds sockets through the hibernation API and answers `ping` with an
    auto-response, so an idle hub sleeps. It caps sockets per topic and per
    member, accepts only an opaque subject id, and closes a socket older than an
    hour at the next publish so it is checked again.
  - `publish()` and `subscribe()` (`@shared/realtime/server`) — publish never
    fails the write that calls it and can evict or revoke members; subscribe
    checks upgrade, origin, topic, session, a short-window and a daily rate limit,
    and membership, cheapest first, and never upgrades a refusal.
  - `createTopicSubscription()` (`@shared/realtime/client`) and `useTopic()`
    (`@shared/realtime/solid`) — a lost or re-opened socket counts as a signal;
    a hidden tab closes its socket and reopens it when shown; after six failed
    attempts the client stops, with one last signal if it had been open, and the
    product's own refetch triggers remain.

  No product uses it yet.
