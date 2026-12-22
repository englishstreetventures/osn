# @cire/invite-designs

## 0.3.0

### Minor Changes

- 4795c74: Rename Cire invitation designs to frames across the catalog, database, API, guest site, host portal, landing page and E2E flows, and add the free Atelier frame alongside Classic and Gala.

## 0.2.15

### Patch Changes

- 7434743: Delete prose comments, as `landmines-style/no-comments` requires. One-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and the `@license` header stay. No code changes.

## 0.2.14

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.

## 0.2.13

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.

## 0.2.12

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

## 0.2.11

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

## 0.2.10

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.2.9

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.2.8

### Patch Changes

- Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.

## 0.2.7

### Patch Changes

- Add Stryker mutation testing: a `test:mutation` script and a `stryker/` directory (its `config.mjs`, and for vitest packages a `vitest.config.ts`) in every cire package with tests, run from the repo root through `tools/stryker` so the sandbox keeps every relative path a test or config reaches outside the package.

## 0.2.6

### Patch Changes

- Refresh the eligible Effect 4.0.3, Vitest 5.0.3, and Three.js versions used by Cire.
  Enforce strict plus-one request decoding with the stable Effect Schema API.

## 0.2.5

### Patch Changes

- Type-check the packages the guest invite site imports at its browser floor.
  `@cire/dietary`, `@cire/invite-designs` and `@cire/theme` state `lib` ES2022
  in their own `tsconfig.json` and load no ambient types; `@cire/dietary` and
  `@cire/theme` move their tests to `tests/tsconfig.json` (ES2023 and
  `bun-types`), and `check` runs both. `@cire/invites` adds
  `tests/browser-floor.test.ts`, which pins the site's own `lib`, walks its
  workspace dependencies and fails when one states no `lib` of its own, type-checks
  with a library above the site's `lib` or with Bun globals, has a `check` that
  does not cover what it exports, or imports a workspace package the walk misses.
  No runtime change.

## 0.2.4

### Patch Changes

- Replace cire's per-module entitlement packs with three plan tiers per wedding
  (englishstreetventures/osn#1300). **Ivory** is free: the invite, events, guests,
  RSVPs and import, up to 100 guests. **Gold** adds the budget, the checklist and
  the gift registry, up to 500. **Crimson** adds vendors (the CRM, the directory
  and enquiries) and every premium invite design, up to 1,000.

  - **Schema (migration 0073).** `weddings.tier` (default `ivory`) with
    `tier_source` and `tier_granted_by`, and on `wedding_upgrade_purchases`
    `from_tier` plus the Price a purchase opened at (`price_id`,
    `price_amount_minor`, `price_currency`).
    The one-pending purchase index narrows to one per wedding; pending legacy
    purchases are expired between the index drop and create, and weddings are
    lifted from their legacy rows (`vendors`/`capacity_1000` to Crimson,
    `registry`/`capacity_500` to Gold). No entitlement row is deleted.
  - **API.** Every role gate reads the tier from the row it already selects, and
    `weddingTier(db, "gold" | "crimson")` answers 402
    `{ error: "payment_required", tier }` behind it with no query of its own.
    Gold now gates all of `/budget/*` and `/tasks/*`, reads included, as well as
    the registry; Crimson gates vendors, the directory and enquiries. Guest caps
    come from the tier, and the capacity 402 names the tier that would hold the
    change. Premium designs need Crimson or the one-off `premium_templates`
    entitlement. The wedding list returns `tier` plus the legacy keys the tier
    stands for. `grant-tier.ts` replaces `grant-entitlement.ts`.
  - **Selling tiers.** The catalogue offers only tiers above the wedding's own;
    `POST …/upgrade/session` takes `{ tier, module? }`, decoded whole at the
    boundary (anything else is 404 `not_purchasable`). A pending purchase for a
    different product, or a legacy per-module page 0073 expired only in D1, is
    expired at Stripe before a new page opens. Settle maps the stored product to
    a tier (legacy keys included), only ever raises it, and answers 500 on a paid
    purchase that names no tier so Stripe retries. It grants only for a payment
    of the recorded Price's amount and currency, adopts a session only onto a
    pending row, grants nothing for a purchase an operator refunded, and grants a
    purchase priced from Gold only while the wedding still holds Gold; each of
    those answers 200 (`mismatch` or `refunded`) and is logged and counted.
    `grant-tier.ts --lower` marks the purchases above the new tier `refunded`
    before it lowers the tier.
  - **Portal.** Locks by tier: Checklist, Budget and Registry need Gold, Vendors
    Crimson. A locked row says which tier includes it; Overview neither reads nor
    shows a locked module, so an Ivory wedding's counts no longer blank on a 402.
    The dialog sells the lock's tier and reads "Upgrade from Gold" for the
    from-Gold price. A list with no `tier` (an older API) falls back to its
    legacy keys.

  **New vars** on `cire-api` (ordinary vars, commented out in every environment
  until the Stripe Prices exist; unset means not for sale):
  `STRIPE_UPGRADE_PRICE_GOLD`, `STRIPE_UPGRADE_PRICE_CRIMSON` and
  `STRIPE_UPGRADE_PRICE_CRIMSON_FROM_GOLD`. `STRIPE_UPGRADE_PRICE_VENDORS` and
  `STRIPE_UPGRADE_PRICE_REGISTRY` are no longer read.

  **Deploy order.** Approve `deploy-cire-host` before `deploy-cire-api`, in
  separate reviews: the old portal on the new API would request `/tasks` for an
  Ivory wedding and blank its Overview. Run the pre-flight queries in
  `wiki/shared/production-deploy.md` §5.6 first, and expire at Stripe any legacy
  session they show still pending.

  **Follow-up.** englishstreetventures/osn#1315 deletes the legacy entitlement rows
  (in a later migration), narrows the enums, and drops the list's legacy keys, the
  capacity 402's `entitlement` field and the portal's fallback, once this release
  is live.

## 0.2.3

### Patch Changes

- Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to — effect 3.22.1, elysia 1.4.30, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, solid-js 1.9.15, @kobalte/core 0.13.13, motion 12.43.0, cropperjs 2.2.0, vite 8.2.2, vitest 4.1.11, wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0 and the rest.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

## 0.2.2

### Patch Changes

- Move cire's tests out of `src/` and into each package's `tests/` tree, mirroring
  the `src/` layout — the convention `wiki/conventions/testing-patterns.md` already
  described and cire alone had never followed.

  Test-only support code moves with them: `cire/host/src/test-support/` and
  `cire/invites/src/test-support/` become `tests/test-support/`, and
  `cire/api/src/test-helpers{.ts,/}` becomes `cire/api/tests/test-helpers{.ts,/}`,
  so nothing test-shaped is left in the shipped source tree. `cire/db`'s seed test
  moves from `seed/` to `tests/seed/`, and `cire/api`'s D1 suite from
  `src/db/d1-integration.test.ts` to `tests/db/d1-integration.test.ts`.

  The vitest `include`/`exclude` globs in `cire/host`, `cire/invites`,
  `cire/vendor` and `cire/invite-designs` follow the move, as does the
  `test-support/browser-commands.ts` import in the two browser-tier configs. Each
  package's `tsconfig.json` gains `tests/**/*` so the suites stay type-checked.

  No test bodies changed; only their location and the relative paths inside them.

## 0.2.1

### Patch Changes

- Refresh dependencies across the cire stack as part of the monorepo-wide
  maintenance audit — `astro` 7.1.1 → 7.1.3, `@astrojs/cloudflare` 14.1.3 → 14.1.4
  (fixes an Actions dev-server crash and an over-ridden `cache: { enabled: false }`
  in wrangler config), `tailwindcss` 4.3.0 → 4.3.3, `wrangler` 4.100 → 4.114,
  `miniflare` → 4.20260722.0, `vitest` → 4.1.10, `solid-js` 1.9.13 → 1.9.14, and
  `effect` 3.21.2 → 3.22.0.

  All patch/minor bumps; no breaking changes or migration steps.

## 0.2.0

### Minor Changes

- Add the Gala design to the invite design catalog.

## 0.1.0

### Minor Changes

- New package: the invite design catalog (ids, display names, free/premium tiers) owned by the cire stack (api, web, organiser); pulse invite designs would live under pulse/.
