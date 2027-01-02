# @musubi/infra

## 0.14.2

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @osn/db@0.38.1
  - @shared/crypto@0.20.13
  - @shared/infra@0.22.1

## 0.14.1

### Patch Changes

- Updated dependencies [8f1d75f]
- Updated dependencies [8f1d75f]
  - @shared/infra@0.22.0

## 0.14.0

### Minor Changes

- f3a09a5: cire-api serves support requests from hosts and vendors under `/api/support`, over a service binding to the Musubi support Worker. The routes are closed unless `SUPPORT_OPEN` is `"true"`, which no deployed tier sets. On dev, a deleted account or profile, a removal of someone's Cire data and a purged wedding are queued in `support_forgets`, in osn-api's and cire's databases, until the Worker has twice confirmed that it forgot them. An account export holds the person's support tickets there. Production binds no support Worker, queues nothing for one and exports nothing from one. The Worker's `open` for Cire takes `begunAt`, and its `forgetPeople` a time for each person. `dev:cire` and `dev:osn` start the Worker locally.

### Patch Changes

- Updated dependencies [f3a09a5]
  - @osn/db@0.38.0
  - @shared/infra@0.21.3
  - @shared/crypto@0.20.12

## 0.13.5

### Patch Changes

- 2abc668: The musubi stack declares the Musubi support Worker and its database on dev, and binds it to osn-api as SUPPORT. It keeps no invocation log, since its paths hold a ticket's id. Production declares none.
- Updated dependencies [2abc668]
  - @shared/infra@0.21.2
  - @shared/crypto@0.20.11

## 0.13.4

### Patch Changes

- Updated dependencies [e4550bc]
  - @shared/infra@0.21.1

## 0.13.3

### Patch Changes

- Updated dependencies [29f3a9b]
  - @shared/infra@0.21.0

## 0.13.2

### Patch Changes

- @shared/crypto@0.20.10
  - @shared/infra@0.20.7
  - @osn/db@0.37.2

## 0.13.1

### Patch Changes

- @osn/db@0.37.1
  - @shared/crypto@0.20.9

## 0.13.0

### Minor Changes

- 55103a1: osn-api uses the Musubi AI Worker on dev, where its flag is now on. osn-api keeps a random wallet id for each account that opens one, adds the person's Musubi AI data to their export (2,000 calls a page, at most 40,000), and tells the Worker to forget every deleted wallet and profile, from a queue it sends until the Worker answers. An operator's route, on dev and local alone, opens a wallet and approves Cire to spend from it, and `musubi/ai/scripts/dev-ledger.ts` adds credits to it and reads what a call cost. The sweep of rotated sessions deletes at most 8 chunks a run where no limit is set, as on dev.

### Patch Changes

- Updated dependencies [55103a1]
  - @osn/db@0.37.0
  - @shared/infra@0.20.7
  - @shared/crypto@0.20.8

## 0.12.20

### Patch Changes

- 6c73a1d: Add `@shared/infra/no-alchemy`, an entry that loads without Alchemy, and import from it wherever a stack is not being built
- Updated dependencies [6c73a1d]
  - @shared/infra@0.20.6

## 0.12.19

### Patch Changes

- a8ad9e8: An app is on for one profile, not for a whole account. osn-api keeps one record for each profile and app, `profile_apps`, and a migration fills it from the consents and app enrolments people already have. `GET /authorize` signs a person in as the one profile that has the app on. It shows the profile picker when several have it on, and for one of our own apps when none does and the account has more than one profile; `prompt=none` then answers `account_selection_required`. `GET /authorize/context` answers `linkedProfileIds`, every profile the app is on for, and the sign-in page says what the app will know for none, one, and two or more. Connected apps in Musubi lists each profile's apps, shows the profile's handle, whole and on a line of its own, on an app two profiles have on, names each Revoke by its app and profile, and revokes an app for that profile alone: `DELETE /oidc/connections/:clientId` now needs `profileId`. The data export gains `profile_apps`, and its `oidc_consents` keeps only the consents no profile has an app record for.

  A person signs in to Cire as their account's main profile, with no picker. Cire's co-host search suggests main profiles, and adding a co-host by the handle of another profile answers that no such handle exists. Where a page sent a person to another of their profiles for a seat, it now asks them to write to us, says what for, and that it comes before they remove their data. When the list of weddings a host can open fails to load, Remove my Cire data says so and offers it again. The vendor portal sends a person with no organisation to Musubi's Organisations page and says to create one as their main profile. When an operator's replay after a database restore deletes a profile again, Cire hears of that profile and no other.

- Updated dependencies [a8ad9e8]
  - @osn/db@0.36.0
  - @shared/crypto@0.20.7

## 0.12.18

### Patch Changes

- 9081f85: The Musubi AI Worker makes our products' AI model calls. It finds who pays for a call, holds the most the call can cost, asks Claude once and charges the real cost, within a cap for the day and limits on free use. It deploys to dev alone, with AI off, and no product calls it yet. osn-api checks its health at `GET /health/ai` and has it clear old ids in the six-hourly run.
- Updated dependencies [9081f85]
  - @shared/infra@0.20.5
  - @shared/crypto@0.20.6

## 0.12.17

### Patch Changes

- @shared/crypto@0.20.5

## 0.12.16

### Patch Changes

- @osn/db@0.35.2
  - @shared/crypto@0.20.4

## 0.12.15

### Patch Changes

- Updated dependencies [341325e]
  - @osn/db@0.35.1
  - @shared/crypto@0.20.3

## 0.12.14

### Patch Changes

- Updated dependencies [2c307d0]
  - @osn/db@0.35.0
  - @shared/crypto@0.20.2

## 0.12.13

### Patch Changes

- 9c163d5: Move to Bun 1.5.0 and bun-types 1.5.0. The shared tsconfig no longer asks for declaration output, which no package emits, and the guest site's test type check runs the Astro content mapper. The host portal writes event dates as "Sat, 14 Nov 2026" whatever locale data the browser has.
- Updated dependencies [9c163d5]
  - @shared/infra@0.20.4
  - @osn/db@0.34.8
  - @shared/crypto@0.20.1

## 0.12.12

### Patch Changes

- @shared/crypto@0.20.1
  - @shared/infra@0.20.3
  - @osn/db@0.34.8

## 0.12.11

### Patch Changes

- e8f462c: K9 lists `OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS` as unset on dev, so `main`'s CI passes again.

## 0.12.10

### Patch Changes

- d5258a4: Add post-quantum algorithm agility (RFC 9964 `AKP` / `ML-DSA-44`, `ML-DSA-65`, `ML-DSA-87`) across `@shared/crypto`, `@shared/osn-auth-client`, `@osn/api`, and `@zap/api` while keeping the default verifier allowlist at `["ES256"]`; retire the unpaginated full-list fallback on `GET /.well-known/arc-jwks.json` (requiring `?kid=`); raise `EMAIL_VERIFICATION_TOKEN_MAX` to 20480 with `AKP` support; and make WebAuthn `supportedAlgorithmIDs` configurable via `OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS`.
- Updated dependencies [d5258a4]
  - @shared/crypto@0.20.0

## 0.12.9

### Patch Changes

- Updated dependencies [c231d41]
  - @osn/db@0.34.7
  - @shared/crypto@0.19.2
  - @shared/infra@0.20.3

## 0.12.8

### Patch Changes

- Updated dependencies [805e158]
  - @osn/db@0.34.6
  - @shared/crypto@0.19.1

## 0.12.7

### Patch Changes

- Updated dependencies [f0ef9f2]
  - @shared/infra@0.20.2

## 0.12.6

### Patch Changes

- Updated dependencies [76d47c6]
  - @shared/crypto@0.19.0
  - @shared/infra@0.20.1
  - @osn/db@0.34.5

## 0.12.5

### Patch Changes

- Updated dependencies [b7e26d6]
  - @shared/infra@0.20.0

## 0.12.4

### Patch Changes

- Updated dependencies [48ff5a6]
  - @osn/db@0.34.4
  - @shared/crypto@0.18.12

## 0.12.3

### Patch Changes

- Updated dependencies [ca45152]
  - @shared/infra@0.19.0

## 0.12.2

### Patch Changes

- bf774ad: Make Temporal available everywhere. New `@shared/temporal` exports `Temporal` and a matching `DateTimeFormat` on every runtime: workerd's own in a Worker, else the runtime's global or temporal-polyfill's side-effect-free build, writing no global. Every deployed Worker gains the `temporal` compatibility flag, with tests that boot each one as Alchemy uploads it, and the root `workerd` override moves every Miniflare and Alchemy copy to 1.20261117.1. Lint refuses the global `Temporal` outside the package, and the new `house/no-date` and `house/fake-temporal-with-date` rules run at error outside the paths that still use `Date`.
- Updated dependencies [bf774ad]
  - @shared/infra@0.18.2

## 0.12.1

### Patch Changes

- f083986: An API Worker bundled without the Elysia AOT plugin now fails at plan time, before any upload: `apiBundleOptions` aliases the capture import so that only the plugin's `resolveId` resolves it. `bundle-worker.ts` builds each stack-declared Worker through the provider's own `diff`, so the workerd tiers boot the bundle a deploy uploads.
- Updated dependencies [f083986]
  - @shared/infra@0.18.1

## 0.12.0

### Minor Changes

- 0219166: Move the billing Worker into the cire stack. `@shared/billing-worker` holds the Worker for any product, built from a catalogue the product supplies, and names its metrics `osn.billing_worker.*`. `@cire/billing` holds Cire's vendor plans and the entry the cire stack deploys as `billing-api-cire-<stage>`, at `billing.cireweddings.com` on production and `billing.cire.<DEV_DOMAIN>` on dev, with `billing-db-dev` and `billing-db-prod` adopted by the cire stack. cire-api binds it inside the stack. The musubi stack declares neither the Worker nor its database, and osn-api's `BILLING` binding waits for englishstreetventures/osn#2773. The musubi, zap and pulse stacks' tests skip billing Worker changes.

### Patch Changes

- Updated dependencies [0219166]
- Updated dependencies [070ee2a]
  - @shared/infra@0.18.0

## 0.11.4

### Patch Changes

- Updated dependencies [6437210]
  - @shared/infra@0.17.1
  - @osn/db@0.34.3
  - @shared/crypto@0.18.11

## 0.11.3

### Patch Changes

- Updated dependencies [29ffbe2]
  - @shared/infra@0.17.0

## 0.11.2

### Patch Changes

- @shared/crypto@0.18.10

## 0.11.1

### Patch Changes

- Updated dependencies [024ec23]
  - @shared/infra@0.16.1

## 0.11.0

### Minor Changes

- 8890164: Move every Elysia app to Elysia 2 (`elysia` 2.0.0-rc.7, `@elysia/cors`, `@elysia/openapi`, `@elysia/eden`, pinned exactly) and ship each API Worker with its routes compiled at build time by Elysia's AOT plugin, since Elysia 2's runtime compiler uses `new Function`, which workerd refuses. `@shared/infra` adds the plugin to every API Worker that declares an `aot` entry, refuses a Worker whose source imports `elysia` without one, refuses `ELYSIA_AOT_BUILD` as a var or secret name before it checks the secrets inventory, and gains the `bundle-worker.ts` helper the workerd tests and each API's `build` run. Each API Worker gains the `enable_weak_ref` compatibility flag, and builds its app, which claims the AOT manifest once per isolate, after every other step of its first build that can fail, so a failed build is retried by the next request. Unknown request properties are now dropped instead of answered with 422, and Elysia's own 404, 400 and 422 bodies are `problem+json`. pulse-api normalises responses with TypeBox; osn-api keeps the default normaliser, and its deletion-replay body is one object whose mixed or incomplete forms answer 422 from the handler. cire-api's error log `code` is now Elysia's lowercase error code or `unknown`. The `dev:wrangler` and pulse-api `deploy:*` scripts are removed: Wrangler's own build cannot serve these Workers.

### Patch Changes

- Updated dependencies [8890164]
  - @shared/infra@0.16.0
  - @shared/crypto@0.18.9

## 0.10.4

### Patch Changes

- fe07abc: Deleting an organisation now erases its billing. Every statement that deletes an organisation (the owner's delete, a decline with no one to pass to, and the owner's hard delete) queues the forget of its billing in the same batch, in the new `organisation_billing_forgets` table. osn-api then calls the billing Worker's `forget` for each queued organisation over a new `BILLING` service binding, in the background after the delete and on every cron run after the hard-delete sweep, and deletes the row only when the Worker answers `ok: true`; any other answer, a failure or a timeout leaves it for the next pass. A pass sends at most 8, 2 of them kept for rows that failed before; the cron makes another pass while the last was full and the Worker cleared at least one, up to `OSN_BILLING_FORGET_MAX_PASSES` (unset: 1; production sets 3). A deletion of an id still queued queues it again, and a pass clears and stamps only the rows it read, so a re-queue during a pass stays queued. An answer outside the contract is logged as `answer_outside_contract`, never the answer itself. The reference is `OSN_ISSUER_URL`'s origin and the organisation id, as cire-api builds it. The billing Worker serves `forget` alone on a new `BillingErasure` entrypoint, which the musubi stack binds to osn-api on dev and production; `BILLING_ERASURE` in `@shared/infra` names it, and the secret inventory forbids osn-api's `BILLING_HTTP_URL`, the Bun server's loopback stand-in, on both tiers. The account-deletion law set proves that a deleted organisation holds no billing at the Worker or has its forget queued, and the E2E suite's billing stand-in answers `forget`: the `musubi-org-detail` flow deletes an organisation that holds a subscription and checks the stand-in then refuses to bill it.
- Updated dependencies [fe07abc]
  - @shared/infra@0.15.4

## 0.10.3

### Patch Changes

- b7848e3: Delete every comment `landmines-style/no-comments` reports in `shared/` and `musubi/infra`, keeping TSDoc on exports and one-line `// WARNING:` and `// DEFER:` notes. Happy-dom tests move to `*.dom.test.ts(x)` and a `unit-dom` Vitest project, and `notAHost(…)` from `@shared/infra` replaces the `// not a host` comment the literal-host scan read.
- Updated dependencies [b7848e3]
  - @shared/infra@0.15.3

## 0.10.2

### Patch Changes

- Updated dependencies [d70c3d7]
  - @shared/infra@0.15.2

## 0.10.1

### Patch Changes

- Updated dependencies [b8fc677]
  - @shared/infra@0.15.1

## 0.10.0

### Minor Changes

- b7099d7: The musubi stack declares the billing Worker and its database on production, `billing-api-production` (`BillingApi`) and `billing-db-prod` (`BillingDb`), and adopts both: checkout off, buyers sent back to `https://vendor.cireweddings.com`, native traces off, the `*/15 * * * *` cron, the custom domain `billing.musubi.social`, and the database migrated by Alchemy in the stack job's migrate step (`migrate:production` now takes `--include OsnDb --include BillingDb`). Each adopted database names the Workers that bind it (`boundBy`). `@shared/infra` adds both names to `PRODUCTION_ADOPTIONS`, `billing_api` to the API surfaces and their hosts, and the billing Worker's production row to the secret inventory (its two Stripe secrets on the Worker, `STRIPE_SECRET_KEY` forbidden). The live read counts the schema objects of a database with no ledger row, an empty `__alchemy_migrations` aside (`LedgerCounts.objects`), and the plan guard passes such a database, listing it, only while the release builds it, adopting it or every Worker in its `AdoptedDatabase.boundBy`, and it holds none of its own. The billing Worker refuses checkout on production unless its Stripe key is a live-mode one.

### Patch Changes

- Updated dependencies [b7099d7]
  - @shared/infra@0.15.0

## 0.9.2

### Patch Changes

- 9c34059: After a D1 Time Travel restore, the operator can apply each product's deletion records again. osn-api and zap-api each gain `POST /internal/deletion-records/replay`, behind their own optional secrets `OSN_DELETION_REPLAY_SECRET` and `ZAP_DELETION_REPLAY_SECRET` (off while unset or under 32 characters). The replay reads the records from a minute before the restore point to the minute the restore finished and applies what each says was done, bounded to the ids it lists; anything it cannot settle goes to an operator list in the product's private bucket. Answers carry counts only.

  osn-api holds every deletion job that stood at the restore point: `deletion_jobs` gains `replay_hold` and `replay_since`, the fan-out and hard-delete sweeps skip a held job, and only the operator releases one, by its key. The cron also skips both deletion sweeps while `sweep/stop` sits in `osn-deletion-records`.

  `@shared/db-utils` adds `./deletion-replay`: the window, cursor, operator lists and sweep stop. A withdrawal's record that lands after its write timed out now stays, unless the database refused the withdrawal. `@shared/infra` lists the two secrets as optional production secrets; `@musubi/infra` and `@zap/infra` name them as unset on dev.

- Updated dependencies [9c34059]
  - @shared/infra@0.14.2

## 0.9.1

### Patch Changes

- Updated dependencies [8c83c61]
  - @shared/infra@0.14.1

## 0.9.0

### Minor Changes

- 809dad7: Add the billing Worker, `@musubi/billing-api`: every product's Stripe subscriptions in one Worker and D1 database, with the vendor plans. Products ask it over a service binding to its `BillingService` entrypoint (`check`, `status`, `checkout`, `portal`, `catalogue`, `forget`), each answering a result union and never throwing. Its one public route is Stripe's webhook, and a 15-minute cron reconciles, sweeps and prunes within one Workers Free invocation. Checkout stays off until `BILLING_CHECKOUT_ENABLED` is `true`.

  The musubi stack deploys the Worker and its database on dev and investigation stages only, with the test-mode secrets `BILLING_STRIPE_SECRET_KEY` and `STRIPE_BILLING_WEBHOOK_SECRET`; the production stack is unchanged. `@shared/infra` adds `serviceBinding(BILLING_SERVICE)`, which binds any stack's Worker to `BillingService` by logical id, the `billingApi` host, the billing Worker's inventory row and the dev rules for its two secrets.

  `@shared/billing`: `forgetCustomer` now finishes the erasure itself. Under the customer's lease it deletes the Stripe customer, which ends its subscriptions, before it deletes the customer's rows, and answers `true` or `false` instead of a Stripe id; when Stripe refuses it fails with `BillingProviderError` and keeps every row, so calling again finishes. `BillingProvider` gains `deleteCustomer`, the Stripe client `DELETE`, and the storage port's `forgetCustomer` takes the provider customer id the batch must still find. Checkout reads the customer row before the subscriptions, so a completion webhook landing between them cannot open a second subscription. The schema holds a webhook event's `outcome` and a grant's `source` to their sets with CHECK constraints; a consumer's next generated migration carries them.

### Patch Changes

- Updated dependencies [809dad7]
  - @shared/infra@0.14.0

## 0.8.5

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @shared/infra@0.13.4

## 0.8.4

### Patch Changes

- Updated dependencies [89a664e]
  - @shared/infra@0.13.3

## 0.8.3

### Patch Changes

- f38fae5: osn-api gains `POST /internal/display-names/normalise`, the operator's run that applies the display-name rule to names stored before it: it trims a name with spaces at either end and stores none for a name of spaces or one the rule refuses, one page of profiles a call, and answers counts alone. Its bearer is `OSN_CHANGE_NOTICE_SECRET`, and it keeps its place in the new `display_name_sweeps` table. The rule moves to `@osn/db/display-name`, which osn-api and both seeds apply, and a seed refuses a name the rule would change. The secret's descriptions in the inventory and the musubi stack's tests name the new route.
- Updated dependencies [f38fae5]
  - @shared/infra@0.13.2

## 0.8.2

### Patch Changes

- 0ca7310: `cireManageDataUrl` moves to `src/manage-data-links.ts`, a file that imports nothing, so the production operator script, which runs with no install, builds cire's production manage-your-data link by the same rule the dev seed uses. The seed imports it from there and writes the same SQL as before.

## 0.8.1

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

## 0.8.0

### Minor Changes

- 4b6fa55: Each accepted erasure request is recorded outside the database before it is written, so a D1 restore cannot lose it. `@shared/db-utils/deletion-records` holds the record (its kind, its time and ids only; the encoder refuses anything else), the R2, memory and missing stores, `withDeletionRecord`, which discards the record of a request refused after it was written, and `settleDeletionRecord`, which writes a request's outcome over its record or drops it, trying a failed store once more and logging a failure by kind, reason and key. osn-api records `DELETE /account`, `POST /account/restore` and `POST /profiles/delete`; zap-api records the account erasure osn-api's fan-out asks of it. A request whose record cannot be written answers 503 and writes nothing; a cancel goes ahead and logs the failure. The musubi and zap stacks declare `osn-deletion-records` and `zap-deletion-records`, private, each record deleted after 31 days, bound as `DELETION_RECORDS`, and production adopts them (`deletionRecordsBucket` in `@shared/infra`).

### Patch Changes

- Updated dependencies [4b6fa55]
  - @shared/infra@0.13.0

## 0.7.3

### Patch Changes

- 25b17c5: The dev tier's osn-api sends account email as `Musubi (dev) <dev@musubi.social>`, so a dev test email no longer reads as a real one and its bounces stay off production's `Musubi <hello@musubi.social>`.

## 0.7.2

### Patch Changes

- c05552d: osn-api can mail a change notice — a privacy notice or the terms are changing, what changes, the day it takes effect, a link to the page — to every account that can still sign in or restore, when the operator runs `send-change-notice` in the production operator workflow.

  `@shared/email` adds the `change-notice` template, a legal notice with no unsubscribe link or header, and `sendKeyedBatch`: one batch of at most 100 in one Resend call, under an idempotency key and in permissive validation, answering how many addresses Resend accepted and refused. `EmailError` carries Resend's HTTP status and error name when Resend answered.

  `@osn/db` adds `change_notice_runs`: per notice, a cursor and the batch in hand, so a run that stops half way resumes without skipping or repeating anyone. It stores no address.

  `@osn/api` adds `POST /internal/change-notices/:noticeId/send`, behind its own optional secret, `OSN_CHANGE_NOTICE_SECRET` (off while unset or under 32 characters). It sends only notices in the reviewed registry `services/change-notices.json`, which ships empty, refuses unless the notice's words match the digest the approver saw, and answers counts only. Metrics `osn.change_notice.batches` and `osn.change_notice.emails`.

  `@shared/infra` lists `OSN_CHANGE_NOTICE_SECRET` as an optional osn-api production secret; `@musubi/infra`'s parity and read checks name it, and `OSN_CHANGE_NOTICES_FILE`, as unset on dev.

- Updated dependencies [c05552d]
  - @shared/infra@0.12.1

## 0.7.1

### Patch Changes

- 1bf7502: osn-api's outbound ARC key ids can carry a MAC under `OSN_ARC_KID_SECRET`, a secret held for that alone, beside the one under `INTERNAL_SERVICE_SECRET`. `@shared/crypto/arc-kid` takes both secrets (`ArcKidSecrets`): `mintArcKid` puts one MAC in the kid for each secret of at least 32 characters, and `checkArcKid` admits a kid one of whose MACs verifies under a secret the app holds, answering what to look the key up by (`ArcKidLookup`), or `null`. A checked kid is looked up and cached by the `<uuid>.<expiry>` its verified MAC covers, through the new `names` argument of `resolvePublicKeyForKid` (`@shared/osn-auth-client/jwks-cache`), never by a part the app did not verify. `OsnArcVerification` takes `kidSecret` and `serviceSecret`. osn-api, Zap and Pulse read `OSN_ARC_KID_SECRET`; unset, each behaves as before. osn-api warns once per key, naming the secret, when either is too short to key a MAC. Every Worker ignores a kid secret equal to the service secret, and osn-api warns of it. The inventory lists the secret as optional for osn-api, zap-api and cire-api on dev and production, one value per tier; dev refuses one under 32 characters, or equal to `INTERNAL_SERVICE_SECRET` on a Worker holding both.
- Updated dependencies [1bf7502]
  - @shared/infra@0.12.0

## 0.7.0

### Minor Changes

- 91b32ae: Musubi's Settings › Connected apps links an app's own screen for removing a person's data from it, as "Remove my data from <app>". `oauth_clients` gains a nullable `manage_data_url` that only an operator sets (migration `20261119150713_oauth_clients_manage_data_url`). `GET /oidc/connections` answers it as `manageDataUrl` only while it passes a read rule in `osn/api/src/services/auth/client-links.ts`: at most 512 characters, canonical, no user name or password, `https:` (or `http:` to localhost), on the origin of a registered redirect URI or of the app origin osn-api's deployment pins to the client (`CIRE_ORGANISER_ORIGIN` for `CIRE_OIDC_CLIENT_ID`), and never for a disabled client; a refused value counts on the new `osn.oidc.manage_data_link.refused`, and a client whose stored `redirect_uris` is no JSON list refuses only its own link. `@osn/client`'s `OidcConnection` carries `manageDataUrl`. Musubi draws the link on its own line in the app's row, through `followableLink`, in a new tab; the page cache records each Connected apps row's kind so the placeholder keeps each row's height. The musubi stack's dev seed sets cire's link to the organiser portal's `/#/remove-data`. Account erasure keeps the time an owner disabled their client, where it had one.

## 0.6.12

### Patch Changes

- Updated dependencies [6223317]
  - @shared/infra@0.11.1

## 0.6.11

### Patch Changes

- 0bdcb05: Production osn-api sends account email as `Musubi <hello@musubi.social>` instead of `hello@cireweddings.com`, so sign-up, recovery and step-up links and security notices come from Musubi's own verified domain and no longer share cire's sending reputation. `OSN_EMAIL_FROM` in `osn/api/wrangler.toml` matches it.

## 0.6.10

### Patch Changes

- Updated dependencies [1634eeb]
  - @shared/infra@0.11.0

## 0.6.9

### Patch Changes

- Updated dependencies [563aa4c]
  - @shared/infra@0.10.4

## 0.6.8

### Patch Changes

- 5742a4e: An app whose own pages cannot run a step-up asks for one through Musubi: an app step-up request. osn-api adds the purpose `cire_app_delete` (spent by `cire-api` alone), `POST /internal/step-up/requests` to begin a request bound to the hash of a secret the app's cookie holds in the asking browser, `GET /step-up/requests/:id` and `POST /step-up/requests/:id/confirm` for Musubi's confirm page, and a request form of `/internal/step-up/verify` that spends nothing and answers the account and every profile of it. The return address is pinned to `CIRE_ORGANISER_ORIGIN`, which the musubi stack sets. `@osn/client` adds `createAppStepUpClient`; `@osn/auth-ui`'s step-up sheet offers its three factors for the new purpose. Musubi adds `/confirm/:requestId`, and follows an app's `http:` link to this machine, which osn-api forwards from a local run only. New counter `osn.auth.app_step_up.requests`; two step-up limiters join the rate-limit endpoint list. The musubi stack registers cire-api's dev key with `step-up:verify`.

## 0.6.7

### Patch Changes

- 2aca4d6: The local Bun servers listen on the address their own variable names: `OSN_LOCAL_HOSTNAME` for `@osn/api`, `PULSE_LOCAL_HOSTNAME` for `@pulse/api`. Unset, as under `bun run dev`, each listens on every interface. `@musubi/infra`'s check of what osn-api reads on dev lists `OSN_LOCAL_HOSTNAME` among the names the dev stack leaves unset.

## 0.6.6

### Patch Changes

- db8c428: Account deletion gets its emails and the calls its screens need.

  - `@shared/email`: five templates — `account-deletion-scheduled`, `account-deletion-cancelled`, `account-deleted`, `organisation-ownership-received` and `account-data-link`. Text another party wrote is escaped and never in a subject; every one names an organisation by its handle only. Every template draws its button through one helper, `emailButton`: the recovery, step-up and email-change links' buttons take 6px corners at the text's own weight, as every other button already did.
  - `@osn/api`: `DELETE /account` mails the scheduled notice (the date, how to keep the account and download the data, and what each answer does, from the request's own preview); `POST /account/restore` mails the cancelled one. The hard delete reads the address, the held handles and what each app kept before its batch, and once the batch has removed the account mails the old address and each organisation's new owner, side by side, each send giving up after 10 seconds (at most 10 ownership notices one by one on a transport with no batch send); a pass whose batch removed nothing mails nothing. The cron and the local sweeper provide the email transport to it; local sweeps run on the app's runtime and skip a tick while a pass runs. New `POST /account/data-link` mails the account a link to its download page (per IP, then three a day per account). New `POST /organisations/:handle/decline-ownership`: a member who received an organisation by succession may hand it back within 30 days; it passes on as the hard delete would pass it, or is deleted, and the decliner leaves it in the same batch, the next owner mailed. `GET` on the same path answers whether the caller may decline it, and until when, with the same refusals, and writes nothing. `removeMember` and `deleteOrganisation` write only while the caller still owns the organisation. The deletion preview's organisation actions carry `candidates`, the members a successor answer may name, read beside the organisations at most 50 an organisation. CORS exposes `Content-Disposition` and `Retry-After`. The local Bun server keys its per-address limiters on a sent `cf-connecting-ip` when `OSN_E2E_CLIENT_ADDRESS=1`, which only the E2E stack sets.
  - `@osn/db`: `organisations.owner_inherited_at` (migration `20261116094005_organisation_owner_inherited_at`), NULL for every existing row.
  - `@osn/client`: a 401 after a renewal that minted a pending-deletion token reaches the caller and ends nothing; `onSessionChange` gains `pending-deletion`; `isPendingDeletionToken`. The Solid provider gains `pendingDeletion` and `renewSession`, and lists no profiles for a pending-deletion session. `deleteAccount` throws `AccountDeletionRefusedError` with the open actions, fresh preview or refused action; new `exportAccount`, `sendDataLink`, `declineOwnership` and `declineOwnershipStatus`.
  - `@shared/observability`: `OrgAction` gains `decline_ownership`; the auth rate-limit endpoint union gains `account_data_link`.
  - `@tools/lab`: the auth-ui stories' hand-built auth contexts carry `pendingDeletion` and `renewSession`.
  - `@shared/design-tokens`: a contract colour, `--ui-choice-edge`, for the edge of an unchosen radio, checkbox or switch track, owing 3:1. It falls back to `--ui-hairline-strong`, so an app that does not map it looks as before, and the conformance check measures it unmapped as that token, under that token's waiver (`COLOR_FALLBACKS`, `colorFallback`).
  - `@shared/ui`: `RadioGroup`'s circle, `Checkbox`'s box, `Switch`'s track and the unticked native box draw their edge in `--ui-choice-edge`.
  - `@osn/auth-ui`: `InlineAction`, the underlined button that ends an error line, is exported as `@osn/auth-ui/InlineAction`.
  - `@musubi/infra`: the dev stack's env check lists `OSN_E2E_CLIENT_ADDRESS` as left unset on dev: only the Bun dev server reads it, for the E2E suite.

## 0.6.5

### Patch Changes

- adec70d: Tests only: cases a kept sibling already fails on are removed, each checked by breaking the source and watching both fail, and the observability Worker import walk now follows multi-line exports. Tests that could not fail now can, and realtime and email tests that waited on the real clock run on the test clock.

## 0.6.4

### Patch Changes

- 048a636: Production sign-up accepts a browser Email Verification API token: a person on Chrome signed in to Gmail joins with no emailed link. Dev already did.

## 0.6.3

### Patch Changes

- Updated dependencies [731488c]
  - @shared/infra@0.10.3

## 0.6.2

### Patch Changes

- d9a12fc: Musubi's dev tier can try the browser Email Verification API with a real Chrome: musubi social serves a second Chrome origin-trial token, for the dev zone and its subdomains, beside the production one, and the musubi stack turns `OSN_EMAIL_VERIFICATION_API` on for osn-api on stage `dev` only. Production stays off. The origin-trial test checks every token in `_headers` and fails 14 days before one expires, and the verifier sets its outcome on the `auth.email_verification.verify` span, where the dev tier's traces show it.

## 0.6.1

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

## 0.6.0

### Minor Changes

- 05ca2d8: The account deletion reaches cire: cire is the third app in `DELETION_APPS` (audience `cire-api`), with `deletion_jobs.cire_done_at`, which reads as pending on a row written before the column. osn-api reads cire-api's origin from `CIRE_API_URL`, renamed from `CIRE_INTERNAL_REVOKE_URL`, for both the deletion and the organiser-session revoke; on a deployed tier a value that is not `https:` now refuses the boot. The musubi stack sets it on dev and production, and the dev URLs set it locally. `DELETE /account` ends the person's cire organiser sessions through that revoke (trigger `account_deletion`) when it schedules a deletion. No app is sent the person's email address any more: `receivesEmail` and the `email` field of `POST /internal/account-deleted` are gone. `DeletionFanoutService` gains `cire`.

## 0.5.1

### Patch Changes

- 582649a: `@shared/osn-auth-client/arc` verifies an ARC token osn-api sent an app against the keys osn-api publishes, refusing a token from another issuer, for a scope the app does not let osn-api use, or whose kid fails its MAC, before fetching anything. `@shared/crypto/arc-kid` mints and checks those key ids under a MAC key derived from the secret with HKDF-SHA-256, never the secret itself, and derives none from a secret under 32 characters; a dev deploy refuses an `INTERNAL_SERVICE_SECRET` that short; `@shared/crypto/arc-metrics` is a Worker-safe export of the ARC metrics. `DeletionRequestResult` gains `could_not_check` and `stale_choices`. The musubi stack gives osn-api Zap's address on dev and production and declares Pulse absent.
- Updated dependencies [582649a]
  - @shared/infra@0.10.1

## 0.5.0

### Minor Changes

- 6e75a5f: Alchemy is the migrator of every production database. `flattenMigrations()` writes production's extra files (refusing placeholders for archived names, and the freeze of Wrangler's `d1_migrations`) and `migrationFiles()` lists them; `retainedD1Props()` names the `__alchemy_migrations` table; `read:live` reads each migrated database's ledger through D1's `/query`, keeping counts only, and the plan guard refuses a ledger Alchemy could not convert or would replay from, and a frozen ledger whose trigger is gone (`readLedger()`, `countLedger()`, `judgeLedger()`). The musubi and zap stacks declare `osn-db-prod` and `zap-db-prod` with their migrations, and `migrate:production` deploys each database alone before the release's deploy. The `[env.production]` D1 blocks of `osn/api` and `zap/api` name no `migrations_dir`, and `osn/db` and `zap/db` drop `db:migrate:prod`. `bun run --cwd shared/infra test:d1` proves the conversion on local copies of each database.

### Patch Changes

- Updated dependencies [6e75a5f]
  - @shared/infra@0.10.0

## 0.4.0

### Minor Changes

- b5ff9b9: The production API Workers deploy through the Alchemy stacks. The musubi stack declares osn-api and its database on production, and the new zap production stack declares zap-api and its database; each adopts the existing Worker, database and Durable Object class by name, and a release migrates the database with Wrangler before the deploy.

  - `@shared/infra`: `apiWorker()` adopts a production Worker under its own name only; production secrets stay on the Worker (`source: "worker"` in the inventory), and the patched provider keeps every live secret an upload does not name. A new live read (`readProductionLive()`, `runReadLiveCli()`) gives the plan guard each adopted resource's live settings and secret names, and checks after a deploy that no secret went. The plan guard refuses creating a database or bucket, creating an API Worker that does not exist live, unbinding a Durable Object, and a release whose Worker lacks a required secret.
  - `@musubi/infra`, `@zap/infra`: `read:live` reads what the stack's adopted resources hold live; zap gains `plan:production`, `deploy:production` and `plan:guard`.
  - `@osn/api`, `@zap/api`: no hand-deploy script; production deploys only through the release workflow.

### Patch Changes

- Updated dependencies [b5ff9b9]
  - @shared/infra@0.9.0

## 0.3.0

### Minor Changes

- 630cf31: A production host can be held off its site's Worker in code. `PRODUCTION_HOST_HOLDS` in `shared/infra/src/production-sites.ts` lists each held host with its site and a one-line reason; the stacks declare a held site's Worker with no custom domain, and the plan guard refuses any plan in which a site Worker would serve a held host, whether it gains the host or holds it already. The guard now reads the host each product's declaration gives its site Workers (`PRODUCTION_SITE_DOMAINS`, passed as `declared` to `runPlanGuardCli`, which no longer takes `sites` or `modes`), refuses every host a Worker would give up, and lists the stack's held hosts in its run summary. With `--scheduled`, which the production release passes when its schedule started it, the guard refuses every host a Worker would gain (`addedHostRefusals`), so only a release dispatched by hand adds a host.

  A site is `off` or `worker`: the `staged` mode goes with `PRODUCTION_STAGING_HOSTS`, `PAGES_PROJECTS`, `SiteModeError` and the spare-host allowance in `domainRefusals`. `cireProductionSites` and `musubiProductionSites` take `holds`, and `siteDomain` takes them as a third argument. `@musubi/social` drops its redirect off `osn-social.pages.dev`, which no host serving its bundle can reach, so its built CSP hashes one inline script.

### Patch Changes

- Updated dependencies [630cf31]
  - @shared/infra@0.8.0

## 0.2.17

### Patch Changes

- 0821963: The secret inventory forbids `OSN_EMAIL_VERIFICATION_EMULATOR_URL` on osn-api on both tiers, as the production deploy's preflight does, and the musubi stack's read check names it and `OSN_EMAIL_VERIFICATION_API` as deliberately unset on dev, each with its reason.
- Updated dependencies [0821963]
  - @shared/infra@0.7.6

## 0.2.16

### Patch Changes

- Updated dependencies [6c2f518]
  - @shared/infra@0.7.5

## 0.2.15

### Patch Changes

- 6c209aa: The plan guard reads neither `--flip` nor `--unflip`, and its record carries no `flip` or `unflip` key. A Worker giving up its production host, another site's host, or one the code does not name is refused in every release; the refusal says to take the host off in the Cloudflare dashboard first. `GuardInput` loses `flip`, `sites` and `domains`, `domainRefusals()` its `unflip` argument, `planRecord()` its `flip` and `unflip` fields, and `DomainReading` its `read` list, which only the flip rules read. `@musubi/infra`'s `plan:guard` usage comment follows.
- Updated dependencies [6c209aa]
  - @shared/infra@0.7.4

## 0.2.14

### Patch Changes

- ab6810e: The musubi stack's tests follow musubi social serving from its Worker: the production declaration puts the apex `musubi.social` on the `osn-social` Worker, and the guard tests read that Worker at the apex. The app's `_headers` comment says the static-asset layer, not Pages, would guess the Apple app-site association file's type.
- Updated dependencies [ab6810e]
  - @shared/infra@0.7.3

## 0.2.13

### Patch Changes

- Updated dependencies [df9b5d9]
  - @shared/infra@0.7.2

## 0.2.12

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

## 0.2.11

### Patch Changes

- Updated dependencies [d3b719a]
- Updated dependencies [aeab4d4]
  - @shared/infra@0.7.0

## 0.2.10

### Patch Changes

- Updated dependencies [a28e017]
  - @shared/infra@0.6.9

## 0.2.9

### Patch Changes

- a85cca2: Stop exporting symbols used only inside their own file, drop re-exports nothing imports, and delete declarations nothing reads. No behaviour changes.

## 0.2.8

### Patch Changes

- Updated dependencies [e87ed59]
  - @shared/infra@0.6.8

## 0.2.7

### Patch Changes

- Updated dependencies [6dbdb99]
  - @shared/infra@0.6.7

## 0.2.6

### Patch Changes

- Updated dependencies [7af11c1]
  - @shared/infra@0.6.6

## 0.2.5

### Patch Changes

- Updated dependencies [9661da5]
  - @shared/infra@0.6.5

## 0.2.4

### Patch Changes

- 0eb887f: Alchemy moves to `2.0.0-beta.84`, with its Cloudflare provider and state backend from `@alchemy.run/cloudflare` at the same release, so `state:check` loads on Effect 4.0.7 again. Each stack imports the provider from `@alchemy.run/cloudflare`; the D1 import and asset upload patch moves onto it. `state:bootstrap` runs `alchemy state bootstrap --backend cloudflare`. Every Alchemy script, the state scripts and each stack's `plan:*` and `deploy:*`, sets `CI=true`, so a run by hand takes Cloudflare credentials from the environment alone and a plan never deploys a missing state store. `@shared/infra`'s tests check that the CLI imports exactly one provider package and that the lockfile holds none of the barred Alchemy packages, and the state CLI test runs as its own task, `test:alchemy`.
- Updated dependencies [0eb887f]
  - @shared/infra@0.6.4

## 0.2.3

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

## 0.2.2

### Patch Changes

- Updated dependencies [58761b7]
  - @shared/infra@0.6.2

## 0.2.1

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
  - @shared/infra@0.6.1

## 0.2.0

### Minor Changes

- e8d8167: The musubi stack runs on production, declaring its sites alone: musubi landing on `www.musubi.social`, and musubi social staged on `next.musubi.social` while Pages keeps `musubi.social`. `@shared/infra` gains the production sites switch (`PRODUCTION_SITE_MODES`, `PRODUCTION_HOSTS`, `PRODUCTION_STAGING_HOSTS`, `hostsFor()`), the plan guard (`parsePlan()`, `planTextFaults()`, `guardPlan()`, `runPlanGuardCli()`, which requires `--domains`, the custom domains each site Worker holds now, writes each site's added and removed hosts to its record, and refuses a Worker giving up a host other than its spare one unless `--unflip` names the site: `domainChanges()`, `domainRefusals()`), `assertProductionScope()`, and the `production-hosts` command; `plan-summary` also warns, without failing, at each fault the guard would refuse in a plan's text. `assertDevDeployTarget()` is renamed `assertDeployTarget()` and accepts the production tier; `apiWorkerProps()`, `retainedD1Props()` and `retainedBucketProps()` refuse a production resource not in `PRODUCTION_ADOPTIONS`, which is empty. The pulse and zap stacks still refuse production. `CLOUDFLARE_PAGES_DNS_TOKEN` joins the production Environment's required credentials.

### Patch Changes

- Updated dependencies [e8d8167]
  - @shared/infra@0.6.0

## 0.1.6

### Patch Changes

- Updated dependencies [b1e4140]
  - @shared/infra@0.5.0

## 0.1.5

### Patch Changes

- 0a77bba: Signing out everywhere else, and revoking cire's connection, now also end the account's cire organiser sessions. After the OSN side succeeds, osn-api asks cire-api's `POST /internal/revoke-organiser-sessions` to end the sessions of every profile on the account, in the background, so the response never waits for cire. Only an account that has signed in to cire (it holds a consent row for cire's client) is sent; revoking any other app's connection leaves cire alone. A refused, redirected or failed call is an error log and an `osn.auth.cire_session.revocations` count; nothing retries it. Signing out everywhere else also deletes the account's OIDC authorization codes in flight.

  osn-api reads three new settings: `CIRE_INTERNAL_REVOKE_URL` (cire-api's origin, HTTPS or HTTP to a loopback host), `CIRE_OIDC_CLIENT_ID` (`cid_cire`) and the optional secret `CIRE_INTERNAL_REVOKE_SECRET`, at least 32 characters, which cire-api must hold too. With any of them unset or unusable, each such request logs a warning and sends nothing. The secret inventory holds the secret as optional on osn-api and cire-api on both tiers, as one shared value, at least 32 characters on dev and production. The musubi dev stack sets the URL and client id, and `bun run dev` gives osn-api the local cire-api's URL.

- Updated dependencies [7e414f3]
- Updated dependencies [0a77bba]
  - @shared/infra@0.4.0

## 0.1.4

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @shared/infra@0.3.2

## 0.1.3

### Patch Changes

- Updated dependencies [1222f6c]
  - @shared/infra@0.3.1

## 0.1.2

### Patch Changes

- Updated dependencies [e2eea11]
  - @shared/infra@0.3.0

## 0.1.1

### Patch Changes

- cfe1171: The consent page's context read allows 60 requests a minute per IP on every stage.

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
