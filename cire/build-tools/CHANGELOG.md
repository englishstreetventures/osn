# @cire/build-tools

## 0.2.4

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.

## 0.2.3

### Patch Changes

- c37631b: Raise the `ws` override to 8.23.4, which fixes four high advisories.

## 0.2.2

### Patch Changes

- 0742c8e: The guest site, the vendor portal and `@cire/ui` read time through `@shared/temporal/now` and `@shared/temporal/iso` instead of `Date`, and neither site ships the Temporal polyfill. An event whose end time cannot be read keeps its "Add to calendar" menu, with the end on the start, and a vendor's billing screen leaves out a date it cannot read. With no end date to show, a trial or a cancelled subscription words its next step without one.

## 0.2.1

### Patch Changes

- 3276e10: Raise `css-select` to 7 and `domutils` to 4.1.2 under `svgo`, past two high advisories in `domutils`.

## 0.2.0

### Minor Changes

- d2a9e58: For Solid 2. `@shared/typescript-config`'s `solid.json` sets `jsxImportSource` to `@solidjs/web`, the package that holds Solid 2's JSX types. `@cire/build-tools` develops against `astro` 7.4.14, the version every Astro app in the repository now builds with.

## 0.1.14

### Patch Changes

- 7434743: Delete prose comments, as `landmines-style/no-comments` requires. One-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and the `@license` header stay. No code changes.

## 0.1.13

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.

## 0.1.12

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.

## 0.1.11

### Patch Changes

- Bump `ws` to 8.23.0.

## 0.1.10

### Patch Changes

- Dependency bumps past their waiting period: `effect` and the `@effect/*`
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

  `cire/api`'s boot test stubs the `Span`, `Tracing` and `ExecutionContext` members that the new `@cloudflare/workers-types` require.

  `cross-spawn` moves to 7.1.0 in the lockfile, which fixes a critical command
  injection advisory on Windows. It is reached only through Stryker (`execa`),
  and `execa`'s `^7.0.6` range already admits 7.1.0.

## 0.1.9

### Patch Changes

- Tests only: 20 test cases that another test in the repository already checks are gone from seven small cire packages. Each remaining cover was seen failing with the deleted case's behaviour broken. `@cire/landing`'s mutation run now completes: its Stryker-only Vitest config lets the sandbox read `@cire/ui`.

## 0.1.8

### Patch Changes

- Cire's dev tier gets its own Chrome origin-trial tokens: `@cire/build-tools/origin-trial` holds an `HTMLInCanvas` and a `WebMCP` token for the dev zone and its subdomains beside the production ones. The guest site sends both `HTMLInCanvas` tokens in its `Origin-Trial` header and the organiser portal's `_headers` both `WebMCP` tokens, so the envelope opening and the portal's agent tools work on the dev hosts as on production. The token test checks each token's Chrome signature and that none is third-party.

## 0.1.7

### Patch Changes

- Dependency bumps that cleared the waiting rules on 2026-11-15: `effect` and the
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

## 0.1.6

### Patch Changes

- Chrome origin-trial tokens for `cireweddings.com`. Every server-rendered
  guest-site response carries the `HTMLInCanvas` token, so the invite envelope
  runs in stable Chrome without a flag; the organiser portal carries the `WebMCP`
  token on every path. `@cire/build-tools/origin-trial` holds the tokens and a
  decoder, and its tests fail within 14 days of a token's expiry. The notes that
  said Chrome 157 turns HTML-in-Canvas on now say the date is not confirmed.

## 0.1.5

### Patch Changes

- Dependency bumps within the caution window: `astro` 7.4.4, `@astrojs/solid-js`
  7.1.0, `@astrojs/cloudflare` 14.4.3, `motion` 13.5.1, `cropperjs` 2.3.1,
  `lucide-solid` 1.59.0, `effect` 4.0.7, `jose` 6.2.14, `oxlint` and
  `@oxlint/plugins` 1.88.0, `oxfmt` 0.73.0,
  `lefthook` 2.2.2, `turbo` 2.11.9, `bun-types` 1.4.4, `portless` 0.15.12,
  `@opentelemetry/*` 0.223.0 and 2.12.0, `vitest` and the `@vitest/*` packages
  5.0.5. `@shadcn/lint` stays on 0.1.0: 0.2.3 flags the `AccountMenu` trigger
  classes in `musubi/social`.

  `cropperjs` 2.3.1 adds a named `Cropper` export beside the default, so
  `ImageCropModal` imports the named one.

  `bun-types` 1.4.4 widens `Subprocess.signalCode` to `number | Signals | null`.
  The dev-urls test now normalises the signal to a string before comparing.

  `solid-js` stays on 1.9.15: 1.9.18 changes effect timing that two component
  suites assume (the URL fragment write and a list count).

## 0.1.4

### Patch Changes

- Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The cire Astro sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which also checks the shared `@cire/ui` privacy notice that `astro check` never reached; `astro` moves to 7.4.2 and `@astrojs/cloudflare` to 14.4.2, the adapter release built for it; the Astro builds in CI and deploy jobs now run on Node 24, since astro 7.4 needs Node 22.23.4 or later. The tests that used TypeScript 6's compiler API use TypeScript 7.1's API, and Stryker runs without it.

## 0.1.3

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.1.2

### Patch Changes

- A deploy build of the guest site, the organiser portal or the vendor portal fails when the cire-api URL it resolves is on a loopback host (`localhost`, `*.localhost`, `127.0.0.1`), over https as well as http, when its tier is neither `dev` nor `production`, and, on `production`, when the URL is not `https://api.cireweddings.com`. A deploy build is one whose environment sets `OSN_DEPLOY_TIER` at all, an empty value included; the three sites' build steps in `deploy.yml` set `dev` and those in `production-release.yml` set `production`, and turbo hashes it into every build, so a deploy build never replays a cached build made without it. Local builds and CI's test builds set no tier and still fall back to the local cire-api. Each tier-headers test suite clears the tier first, so a shell that exports it changes no result.

## 0.1.1

### Patch Changes

- The cire stack builds cire's dev tier in its own Cloudflare account: cire-api with its database, seeds, buckets and realtime hub (its `TopicHub` Durable Object), cire-invites from its Astro build, and the host, vendor and landing sites as static-assets Workers, each with version preview URLs off. cire-api's `[env.dev]` Wrangler block and cire/db's `db:migrate:dev`, `db:seed:dev` and `db:reset:dev` are gone with the nightly rebuild; the D1 latency probe takes its origin from the dev hosts. Production configs are unchanged.

## 0.1.0

### Minor Changes

- Push seat and checklist changes to every open organiser tab, a helper's
  included. cire-api binds the `@shared/realtime` hub as `REALTIME_HUB` (the
  `TopicHub` class is exported from the new Worker entry `src/entry.ts`), answers
  `GET /realtime/:topic` before the Elysia app for every seat that reads the run
  sheet, and publishes on `cire:wedding:<id>`: `members-changed` after a seat is
  added, re-roled, removed or left, after a helper's run-sheet scope moves, and
  after the wedding is deleted; `tasks-changed` after every checklist write that
  changed something — create, edit, tick, untick, delete, a reorder that moved a
  task, a starter apply that added a task, a holder put on or taken off, and a
  settings save that re-dated a seeded task. The checklist's writes are limited to
  120 a minute per organiser. A member who was removed or left, and every member of a
  deleted wedding, is revoked: their sockets close with 1008 and their tab stops
  listening; a member narrowed to helper keeps listening. The subscribe route
  limits each client address (from the portal's origin) and each organiser per
  minute, and each organiser to 300 subscribes a UTC day, counted in the new
  `realtime_subscribe_budget` table (migration
  `20261021141814_realtime_subscribe_budget.sql`), which the daily cron also
  clears of earlier days. The host portal listens on the open wedding for every
  role: `members-changed` re-reads the wedding list, so a removed or narrowed
  member's idle tab drops the wedding's rows within seconds, and has an open
  co-host panel read the seats again; `tasks-changed` has the checklist and
  Overview read the tasks again, one read for however many signals land while a
  read is out. A re-read never undoes the tab's own write, and a re-read a signal
  asks for during that write goes once it ends. The portal's CSP allows
  the `wss:` API origin, which the shared build integration retargets per tier.
  The portal reports a push fallback, and why, to a new rate-limited
  `POST /api/realtime/fallback` beacon. The beacon and the CSP report collector
  read their bodies bounded as they arrive. With no hub bound, `/realtime/*`
  answers 503, publishes send nothing, and every other route behaves as before.

## 0.0.5

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.0.4

### Patch Changes

- Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.

## 0.0.3

### Patch Changes

- Add Stryker mutation testing: a `test:mutation` script and a `stryker/` directory (its `config.mjs`, and for vitest packages a `vitest.config.ts`) in every cire package with tests, run from the repo root through `tools/stryker` so the sandbox keeps every relative path a test or config reaches outside the package.

## 0.0.2

### Patch Changes

- Refresh the eligible Effect 4.0.3, Vitest 5.0.3, and Three.js versions used by Cire.
  Enforce strict plus-one request decoding with the stable Effect Schema API.

## 0.0.1

### Patch Changes

- The Astro integration that points each build's `_headers` CSP at its own
  cire-api now lives once, in the new build-only package `@cire/build-tools`
  (`@cire/build-tools/tier-headers`). The organiser portal, the vendor portal and
  the guest site each keep only their part in `src/lib/tier-headers.ts`: the env
  chain they read and which build output must name the API. The built `_headers`
  are unchanged on every tier. The guest site's build log now tags the line with
  `cire-tier-headers`, like the portals'.
