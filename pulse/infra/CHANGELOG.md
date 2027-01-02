# @pulse/infra

## 0.2.21

### Patch Changes

- Updated dependencies [46f6ff1]
  - @shared/infra@0.22.1

## 0.2.20

### Patch Changes

- Updated dependencies [8f1d75f]
- Updated dependencies [8f1d75f]
  - @shared/infra@0.22.0

## 0.2.19

### Patch Changes

- Updated dependencies [f3a09a5]
  - @shared/infra@0.21.3

## 0.2.18

### Patch Changes

- Updated dependencies [2abc668]
  - @shared/infra@0.21.2

## 0.2.17

### Patch Changes

- Updated dependencies [e4550bc]
  - @shared/infra@0.21.1

## 0.2.16

### Patch Changes

- Updated dependencies [29f3a9b]
  - @shared/infra@0.21.0

## 0.2.15

### Patch Changes

- Updated dependencies [55103a1]
  - @shared/infra@0.20.7

## 0.2.14

### Patch Changes

- 6c73a1d: Add `@shared/infra/no-alchemy`, an entry that loads without Alchemy, and import from it wherever a stack is not being built
- Updated dependencies [6c73a1d]
  - @shared/infra@0.20.6

## 0.2.13

### Patch Changes

- Updated dependencies [9081f85]
  - @shared/infra@0.20.5

## 0.2.12

### Patch Changes

- Updated dependencies [9c163d5]
  - @shared/infra@0.20.4

## 0.2.11

### Patch Changes

- Updated dependencies [c231d41]
  - @shared/infra@0.20.3

## 0.2.10

### Patch Changes

- Updated dependencies [f0ef9f2]
  - @shared/infra@0.20.2

## 0.2.9

### Patch Changes

- Updated dependencies [76d47c6]
  - @shared/infra@0.20.1

## 0.2.8

### Patch Changes

- Updated dependencies [b7e26d6]
  - @shared/infra@0.20.0

## 0.2.7

### Patch Changes

- Updated dependencies [ca45152]
  - @shared/infra@0.19.0

## 0.2.6

### Patch Changes

- bf774ad: Make Temporal available everywhere. New `@shared/temporal` exports `Temporal` and a matching `DateTimeFormat` on every runtime: workerd's own in a Worker, else the runtime's global or temporal-polyfill's side-effect-free build, writing no global. Every deployed Worker gains the `temporal` compatibility flag, with tests that boot each one as Alchemy uploads it, and the root `workerd` override moves every Miniflare and Alchemy copy to 1.20261117.1. Lint refuses the global `Temporal` outside the package, and the new `house/no-date` and `house/fake-temporal-with-date` rules run at error outside the paths that still use `Date`.
- Updated dependencies [bf774ad]
  - @shared/infra@0.18.2

## 0.2.5

### Patch Changes

- Updated dependencies [f083986]
  - @shared/infra@0.18.1

## 0.2.4

### Patch Changes

- 0219166: Move the billing Worker into the cire stack. `@shared/billing-worker` holds the Worker for any product, built from a catalogue the product supplies, and names its metrics `osn.billing_worker.*`. `@cire/billing` holds Cire's vendor plans and the entry the cire stack deploys as `billing-api-cire-<stage>`, at `billing.cireweddings.com` on production and `billing.cire.<DEV_DOMAIN>` on dev, with `billing-db-dev` and `billing-db-prod` adopted by the cire stack. cire-api binds it inside the stack. The musubi stack declares neither the Worker nor its database, and osn-api's `BILLING` binding waits for englishstreetventures/osn#2773. The musubi, zap and pulse stacks' tests skip billing Worker changes.
- Updated dependencies [0219166]
- Updated dependencies [070ee2a]
  - @shared/infra@0.18.0

## 0.2.3

### Patch Changes

- Updated dependencies [6437210]
  - @shared/infra@0.17.1

## 0.2.2

### Patch Changes

- Updated dependencies [29ffbe2]
  - @shared/infra@0.17.0

## 0.2.1

### Patch Changes

- Updated dependencies [024ec23]
  - @shared/infra@0.16.1

## 0.2.0

### Minor Changes

- 8890164: Move every Elysia app to Elysia 2 (`elysia` 2.0.0-rc.7, `@elysia/cors`, `@elysia/openapi`, `@elysia/eden`, pinned exactly) and ship each API Worker with its routes compiled at build time by Elysia's AOT plugin, since Elysia 2's runtime compiler uses `new Function`, which workerd refuses. `@shared/infra` adds the plugin to every API Worker that declares an `aot` entry, refuses a Worker whose source imports `elysia` without one, refuses `ELYSIA_AOT_BUILD` as a var or secret name before it checks the secrets inventory, and gains the `bundle-worker.ts` helper the workerd tests and each API's `build` run. Each API Worker gains the `enable_weak_ref` compatibility flag, and builds its app, which claims the AOT manifest once per isolate, after every other step of its first build that can fail, so a failed build is retried by the next request. Unknown request properties are now dropped instead of answered with 422, and Elysia's own 404, 400 and 422 bodies are `problem+json`. pulse-api normalises responses with TypeBox; osn-api keeps the default normaliser, and its deletion-replay body is one object whose mixed or incomplete forms answer 422 from the handler. cire-api's error log `code` is now Elysia's lowercase error code or `unknown`. The `dev:wrangler` and pulse-api `deploy:*` scripts are removed: Wrangler's own build cannot serve these Workers.

### Patch Changes

- Updated dependencies [8890164]
  - @shared/infra@0.16.0

## 0.1.47

### Patch Changes

- Updated dependencies [fe07abc]
  - @shared/infra@0.15.4

## 0.1.46

### Patch Changes

- 358527e: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [b7848e3]
  - @shared/infra@0.15.3

## 0.1.45

### Patch Changes

- Updated dependencies [d70c3d7]
  - @shared/infra@0.15.2

## 0.1.44

### Patch Changes

- Updated dependencies [b8fc677]
  - @shared/infra@0.15.1

## 0.1.43

### Patch Changes

- Updated dependencies [b7099d7]
  - @shared/infra@0.15.0

## 0.1.42

### Patch Changes

- Updated dependencies [9c34059]
  - @shared/infra@0.14.2

## 0.1.41

### Patch Changes

- Updated dependencies [8c83c61]
  - @shared/infra@0.14.1

## 0.1.40

### Patch Changes

- Updated dependencies [809dad7]
  - @shared/infra@0.14.0

## 0.1.39

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @shared/infra@0.13.4

## 0.1.38

### Patch Changes

- Updated dependencies [89a664e]
  - @shared/infra@0.13.3

## 0.1.37

### Patch Changes

- Updated dependencies [f38fae5]
  - @shared/infra@0.13.2

## 0.1.36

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
  - @shared/infra@0.13.1

## 0.1.35

### Patch Changes

- Updated dependencies [4b6fa55]
  - @shared/infra@0.13.0

## 0.1.34

### Patch Changes

- Updated dependencies [c05552d]
  - @shared/infra@0.12.1

## 0.1.33

### Patch Changes

- Updated dependencies [1bf7502]
  - @shared/infra@0.12.0

## 0.1.32

### Patch Changes

- Updated dependencies [6223317]
  - @shared/infra@0.11.1

## 0.1.31

### Patch Changes

- Updated dependencies [1634eeb]
  - @shared/infra@0.11.0

## 0.1.30

### Patch Changes

- Updated dependencies [563aa4c]
  - @shared/infra@0.10.4

## 0.1.29

### Patch Changes

- Updated dependencies [731488c]
  - @shared/infra@0.10.3

## 0.1.28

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
- Updated dependencies [5347e06]
  - @shared/infra@0.10.2

## 0.1.27

### Patch Changes

- Updated dependencies [582649a]
  - @shared/infra@0.10.1

## 0.1.26

### Patch Changes

- Updated dependencies [6e75a5f]
  - @shared/infra@0.10.0

## 0.1.25

### Patch Changes

- Updated dependencies [b5ff9b9]
  - @shared/infra@0.9.0

## 0.1.24

### Patch Changes

- Updated dependencies [630cf31]
  - @shared/infra@0.8.0

## 0.1.23

### Patch Changes

- Updated dependencies [0821963]
  - @shared/infra@0.7.6

## 0.1.22

### Patch Changes

- Updated dependencies [6c2f518]
  - @shared/infra@0.7.5

## 0.1.21

### Patch Changes

- Updated dependencies [6c209aa]
  - @shared/infra@0.7.4

## 0.1.20

### Patch Changes

- Updated dependencies [ab6810e]
  - @shared/infra@0.7.3

## 0.1.19

### Patch Changes

- Updated dependencies [df9b5d9]
  - @shared/infra@0.7.2

## 0.1.18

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
  - @shared/infra@0.7.1

## 0.1.17

### Patch Changes

- Updated dependencies [d3b719a]
- Updated dependencies [aeab4d4]
  - @shared/infra@0.7.0

## 0.1.16

### Patch Changes

- Updated dependencies [a28e017]
  - @shared/infra@0.6.9

## 0.1.15

### Patch Changes

- f860728: Stop exporting symbols used only inside their own file, drop re-exports nothing imports, and delete declarations nothing reads. No behaviour changes.

## 0.1.14

### Patch Changes

- Updated dependencies [e87ed59]
  - @shared/infra@0.6.8

## 0.1.13

### Patch Changes

- Updated dependencies [6dbdb99]
  - @shared/infra@0.6.7

## 0.1.12

### Patch Changes

- Updated dependencies [7af11c1]
  - @shared/infra@0.6.6

## 0.1.11

### Patch Changes

- Updated dependencies [9661da5]
  - @shared/infra@0.6.5

## 0.1.10

### Patch Changes

- 0eb887f: Alchemy moves to `2.0.0-beta.84`, with its Cloudflare provider and state backend from `@alchemy.run/cloudflare` at the same release, so `state:check` loads on Effect 4.0.7 again. Each stack imports the provider from `@alchemy.run/cloudflare`; the D1 import and asset upload patch moves onto it. `state:bootstrap` runs `alchemy state bootstrap --backend cloudflare`. Every Alchemy script, the state scripts and each stack's `plan:*` and `deploy:*`, sets `CI=true`, so a run by hand takes Cloudflare credentials from the environment alone and a plan never deploys a missing state store. `@shared/infra`'s tests check that the CLI imports exactly one provider package and that the lockfile holds none of the barred Alchemy packages, and the state CLI test runs as its own task, `test:alchemy`.
- Updated dependencies [0eb887f]
  - @shared/infra@0.6.4

## 0.1.9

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
  - @shared/infra@0.6.3

## 0.1.8

### Patch Changes

- Updated dependencies [58761b7]
  - @shared/infra@0.6.2

## 0.1.7

### Patch Changes

- Updated dependencies [403cd83]
  - @shared/infra@0.6.1

## 0.1.6

### Patch Changes

- e8d8167: The musubi stack runs on production, declaring its sites alone: musubi landing on `www.musubi.social`, and musubi social staged on `next.musubi.social` while Pages keeps `musubi.social`. `@shared/infra` gains the production sites switch (`PRODUCTION_SITE_MODES`, `PRODUCTION_HOSTS`, `PRODUCTION_STAGING_HOSTS`, `hostsFor()`), the plan guard (`parsePlan()`, `planTextFaults()`, `guardPlan()`, `runPlanGuardCli()`, which requires `--domains`, the custom domains each site Worker holds now, writes each site's added and removed hosts to its record, and refuses a Worker giving up a host other than its spare one unless `--unflip` names the site: `domainChanges()`, `domainRefusals()`), `assertProductionScope()`, and the `production-hosts` command; `plan-summary` also warns, without failing, at each fault the guard would refuse in a plan's text. `assertDevDeployTarget()` is renamed `assertDeployTarget()` and accepts the production tier; `apiWorkerProps()`, `retainedD1Props()` and `retainedBucketProps()` refuse a production resource not in `PRODUCTION_ADOPTIONS`, which is empty. The pulse and zap stacks still refuse production. `CLOUDFLARE_PAGES_DNS_TOKEN` joins the production Environment's required credentials.
- Updated dependencies [e8d8167]
  - @shared/infra@0.6.0

## 0.1.5

### Patch Changes

- Updated dependencies [b1e4140]
  - @shared/infra@0.5.0

## 0.1.4

### Patch Changes

- Updated dependencies [7e414f3]
- Updated dependencies [0a77bba]
  - @shared/infra@0.4.0

## 0.1.3

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @shared/infra@0.3.2

## 0.1.2

### Patch Changes

- Updated dependencies [1222f6c]
  - @shared/infra@0.3.1

## 0.1.1

### Patch Changes

- Updated dependencies [e2eea11]
  - @shared/infra@0.3.0

## 0.1.0

### Minor Changes

- 961a09e: The dev tier is built in its own Cloudflare account by three new Alchemy stacks here and the cire stack, deployed from `deploy.yml`.

  - `@shared/infra`: every dev host derived from one `DEV_DOMAIN`, a guard that refuses a stack run against the wrong account or with a `.env` file Bun would load, a migrations flattener, prebuilt Workers with assets and sites with an entry module, seed imports, the stack-to-Worker map, `plainVars` for the names a tier holds as plain vars while another holds them as secrets, the `dev-hosts` and `plan-summary` commands, a check that refuses a prebuilt site not built for the stage's hosts, and on dev a `requireSecrets` refusal of a live Stripe key or a short dev sign-in secret. `secrets:check-github` also requires the secrets only workflows read (`WORKFLOW_SECRETS`: on dev `ASTRO_KEY` and the Access service token) and, on dev, the read-only account token. `token:check` takes `--tier`, and on dev also refuses a token that can act on another account's zone, a production zone, or no `DEV_DOMAIN` zone.
  - `@musubi/infra` (osn-api, its database and seed, musubi social, musubi landing), `@zap/infra` (zap-api and its first dev database) and `@pulse/infra` (pulse landing): the stacks, with version preview URLs off on every Worker.
  - `@pulse/landing`: `/api/geo` moves into one handler shared by the Pages Function and a new Worker entry, which serves it on dev beside the assets.
  - `@osn/api`, `@osn/db`, `@zap/api`, `@zap/db`: the old dev tier's Wrangler deploy and migration paths are gone (`[env.dev]` in `osn/api/wrangler.toml`, `db:migrate:dev`, zap-api's `deploy:dev`). Production configs are unchanged.

### Patch Changes

- Updated dependencies [961a09e]
  - @shared/infra@0.2.0
