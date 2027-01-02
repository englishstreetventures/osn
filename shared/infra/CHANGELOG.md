# @shared/infra

## 0.22.1

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.

## 0.22.0

### Minor Changes

- 8f1d75f: `/api/support/open` takes a request for help from the invite and from cireweddings.com, which may call no other route of cire-api from a browser. Its read says whether the form may be offered, and its send opens a ticket with no profile on it, after a Turnstile check and at most 5 times a minute from one address. Without `SUPPORT_TURNSTILE_SECRET_KEY` the form stays shut on a deployed tier, and no tier opens it yet.

### Patch Changes

- 8f1d75f: A Turnstile secret Cloudflare does not know is now told apart from a bot: `verify` keeps Cloudflare's own codes when it answers outside 2xx, and cire-api logs `Turnstile refused our secret` with the gate's name.

  `createTurnstileVerifier` takes `refuseTestingSecret`, off by default, which refuses what Cloudflare answers under one of its published test secrets. cire-api sets it for the open support form wherever `OSN_ENV` is not `local`, and logs such a refusal the same way. A dev deploy refuses those secrets as `SUPPORT_TURNSTILE_SECRET_KEY`.

## 0.21.3

### Patch Changes

- f3a09a5: cire-api serves support requests from hosts and vendors under `/api/support`, over a service binding to the Musubi support Worker. The routes are closed unless `SUPPORT_OPEN` is `"true"`, which no deployed tier sets. On dev, a deleted account or profile, a removal of someone's Cire data and a purged wedding are queued in `support_forgets`, in osn-api's and cire's databases, until the Worker has twice confirmed that it forgot them. An account export holds the person's support tickets there. Production binds no support Worker, queues nothing for one and exports nothing from one. The Worker's `open` for Cire takes `begunAt`, and its `forgetPeople` a time for each person. `dev:cire` and `dev:osn` start the Worker locally.

## 0.21.2

### Patch Changes

- 2abc668: Adds the support inbox's host, the Musubi support Worker's secret inventory row and the MusubiSupport service target. A dev deploy refuses SUPPORT_ACCESS_TEAM unless it is a host alone, and SUPPORT_OPERATOR_EMAIL unless it is one address.

## 0.21.1

### Patch Changes

- e4550bc: An organiser can preview ten changes a minute to a wedding's guest list or schedule, apply ten and revert ten, each counted apart. Past that the route answers 429 with `Retry-After: 60` and stores nothing. The host portal keeps the edits or the chosen sheet and says to wait a minute and try again. A preview's body is at most 1 MB, an apply's 64 KB and a revert's 1 KB.

## 0.21.0

### Minor Changes

- 29f3a9b: Dev's cire-api now requires `RESEND_API_KEY`, the same value as osn-api's, and `CIRE_GUEST_LINK_SECRET`, and takes `CIRE_OPS_EMAIL` where it is set. Both tiers' cire-api gets an `OPS_EMAIL` email binding and an hourly cron trigger in place of the one at 04:30 UTC, which the hourly one covers.

## 0.20.7

### Patch Changes

- 55103a1: osn-api uses the Musubi AI Worker on dev, where its flag is now on. osn-api keeps a random wallet id for each account that opens one, adds the person's Musubi AI data to their export (2,000 calls a page, at most 40,000), and tells the Worker to forget every deleted wallet and profile, from a queue it sends until the Worker answers. An operator's route, on dev and local alone, opens a wallet and approves Cire to spend from it, and `musubi/ai/scripts/dev-ledger.ts` adds credits to it and reads what a call cost. The sweep of rotated sessions deletes at most 8 chunks a run where no limit is set, as on dev.

## 0.20.6

### Patch Changes

- 6c73a1d: Add `@shared/infra/no-alchemy`, an entry that loads without Alchemy, and import from it wherever a stack is not being built

## 0.20.5

### Patch Changes

- 9081f85: The Musubi AI Worker makes our products' AI model calls. It finds who pays for a call, holds the most the call can cost, asks Claude once and charges the real cost, within a cap for the day and limits on free use. It deploys to dev alone, with AI off, and no product calls it yet. osn-api checks its health at `GET /health/ai` and has it clear old ids in the six-hourly run.

## 0.20.4

### Patch Changes

- 9c163d5: Move to Bun 1.5.0 and bun-types 1.5.0. The shared tsconfig no longer asks for declaration output, which no package emits, and the guest site's test type check runs the Astro content mapper. The host portal writes event dates as "Sat, 14 Nov 2026" whatever locale data the browser has.

## 0.20.3

### Patch Changes

- c231d41: Use 128-bit recovery codes with peppered HMAC storage, 256-bit OSN session tokens, strict `__Host-` HTTPS cookies across Cire and Pulse, and prior-session revocation on OIDC callback.

## 0.20.2

### Patch Changes

- f0ef9f2: The cire D1 squash test applies the dev seed to databases that hold every migration after the baseline, since the seed fills the columns those migrations add.

## 0.20.1

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.

## 0.20.0

### Minor Changes

- b7e26d6: Retire Cire's own Stripe path for wedding upgrades; the billing Worker sells and settles every one. cire-api no longer mounts `POST /api/stripe/platform-webhook` whatever it holds, and `createApp` loses the `stripePlatformWebhookSecret` and `requireDistinctStripeSecrets` options and the `platform webhook not mounted: …` log. The daily cron no longer reconciles upgrades on Cire's own Stripe account and runs 13 sweeps with or without a Stripe key. The old upgrade service, its price catalogue (`upgrade-catalogue.ts`, `PURCHASABLE_TIERS`) and the six Stripe calls only it made go; the session body takes its tiers from `PAID_TIERS`. An upgrade start that finds an open purchase on Cire's own Stripe account answers 409 `processing` and logs `upgrade start held by a purchase on Cire's own Stripe account` at error, rather than closing it; the daily `upgrade refunds waiting for a person` count also counts such a refund still `refunding`. `cire.upgrade.purchase.settled` loses the `unpaid` and `failed` outcomes.

  `@cire/db` gives both `billing_shape` columns an app-side default of `billing_worker`; the SQL default and the CHECK are unchanged, so there is no migration. `@shared/infra` drops `STRIPE_PLATFORM_WEBHOOK_SECRET` from dev cire-api's secrets (production still forbids it) and `stripe_platform_webhook_url` from `dev-hosts`. `@cire/infra` and `@tools/e2e` stop setting the secret. `@cire/host` and `@cire/landing` change comments only.

## 0.19.0

### Minor Changes

- ca45152: Sell wedding upgrades through Cire's billing Worker. cire-api's upgrade routes mount wherever the `BILLING` binding is and sell only while `WEDDING_UPGRADES_ENABLED` is `"true"`: the catalogue lists the Worker's products (Gold 79.00, Crimson 149.00, Crimson from Gold 70.00), and the start opens, reuses or replaces a page through the Worker's `purchase`, settling the wedding's open purchase first when the Worker says its page cannot go out, all within one 20-second budget. The return poll settles a pending purchase before it answers and has its own limiter, 30 a minute per organiser. The `upgradePrices` option and the `STRIPE_UPGRADE_PRICE_*` vars are gone; the platform webhook mounts on its own condition and only settles purchases sold before, logging `platform webhook not mounted: …` when its secret equals the Connect one on a deployed tier. On the Bun server, `POST /` takes the local billing Worker's purchase changes as JSON from a loopback peer, under a `Host` that names the server.

  `@cire/infra` turns `BILLING_PURCHASE_ENABLED` and `WEDDING_UPGRADES_ENABLED` on for dev (off for an investigation stage). `@shared/infra` forbids `STRIPE_PLATFORM_WEBHOOK_SECRET` on production cire-api. `@shared/dev-urls` gives the local billing Worker `BILLING_EVENTS_URL` and cire-api the flag under portless with TLS. `@tools/local-billing` takes an `https://*.localhost` `BILLING_EVENTS_URL`. `@tools/e2e` buys and refunds Gold through the local billing Worker, opening each page where the portal spends none of the organiser's shared export allowance, and drops the Stripe stand-in's platform checkout.

## 0.18.2

### Patch Changes

- bf774ad: Make Temporal available everywhere. New `@shared/temporal` exports `Temporal` and a matching `DateTimeFormat` on every runtime: workerd's own in a Worker, else the runtime's global or temporal-polyfill's side-effect-free build, writing no global. Every deployed Worker gains the `temporal` compatibility flag, with tests that boot each one as Alchemy uploads it, and the root `workerd` override moves every Miniflare and Alchemy copy to 1.20261117.1. Lint refuses the global `Temporal` outside the package, and the new `house/no-date` and `house/fake-temporal-with-date` rules run at error outside the paths that still use `Date`.

## 0.18.1

### Patch Changes

- f083986: An API Worker bundled without the Elysia AOT plugin now fails at plan time, before any upload: `apiBundleOptions` aliases the capture import so that only the plugin's `resolveId` resolves it. `bundle-worker.ts` builds each stack-declared Worker through the provider's own `diff`, so the workerd tiers boot the bundle a deploy uploads.

## 0.18.0

### Minor Changes

- 0219166: Move the billing Worker into the cire stack. `@shared/billing-worker` holds the Worker for any product, built from a catalogue the product supplies, and names its metrics `osn.billing_worker.*`. `@cire/billing` holds Cire's vendor plans and the entry the cire stack deploys as `billing-api-cire-<stage>`, at `billing.cireweddings.com` on production and `billing.cire.<DEV_DOMAIN>` on dev, with `billing-db-dev` and `billing-db-prod` adopted by the cire stack. cire-api binds it inside the stack. The musubi stack declares neither the Worker nor its database, and osn-api's `BILLING` binding waits for englishstreetventures/osn#2773. The musubi, zap and pulse stacks' tests skip billing Worker changes.

### Patch Changes

- 070ee2a: Export `@shared/infra/production-sites`, the production hosts and names alone, for a package that type-checks without the stacks' build code.

## 0.17.1

### Patch Changes

- 6437210: The secret inventory forbids `CIRE_DELETION_REPLAY_SECRET` on cire-api production, so a release that ships cire-api refuses while an operator's replay of the deletion records has left it on the Worker. A new list, `PER_RUN_WORKFLOW_SECRETS`, names the production Environment secrets one operator run puts and deletes (`CIRE_DELETION_REPLAY_SECRET`): `secrets:check-github` allows each and requires none, and its new `githubAllowed(tier)` returns every name the Environment may hold but need not.

## 0.17.0

### Minor Changes

- 29ffbe2: Add cire's guest comms pipeline: one service that picks who a wedding's email reaches, asks each address to confirm before its first email, sends in keyed Resend batches, logs each guest's result with no address, and carries a sealed one-click unsubscribe and confirm link in every email. The log row is the claim on an email, so two sends at once mail nobody twice and a send cut off leaves nothing unlogged. Confirmation emails are limited per mailbox in each wedding and, each day, per mailbox over every wedding, per host profile, and per host profile and mailbox. A send tells the host that an address was asked to confirm, never what came of it; the log keeps that. The emails show the wedding's name only when it is a plain name.

  A guest who links their invite to a Musubi account after the link box's new notice is mailed at the account's address. A stop made there covers every seat of that account in the wedding, and stays with the seat when the guest unlinks. When a host takes the link off, or a linked guest is deleted and added again, the guest's own address is confirmed afresh before any other email. So is an address a linked guest had earlier, unless another guest still has it. `POST /api/account/link` links only the guest the account names, or on a confirmation (422 `other_guest_matches` or `confirmation_required`, then `confirmedGuestId`), and a new host route, `DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link`, takes an account off a seat.

  Adds the `guest_comms_log`, `email_confirmations` and `email_confirmation_asks` tables, `guests.email_confirm_after`, three `guest_account_links` columns, the `guest-address-confirmation` template, keyed batches' refused positions, an index on `owner_notice_budget.day`, and the optional `CIRE_GUEST_LINK_SECRET`. `@shared/osn-auth-client` reads `email_verified` and gives a relying party only a proven address. osn-api's session revoke to cire names the account as well as the profile. The guest and host privacy notices name Resend and say how guest email works.

  On the invitation, the musubi link box asks "Are you {guest}?" when the account's name is another guest's or nobody's, and switches the household to the guest it suggests on a yes. The "Wedding emails" box says when emails to the address are stopped, with "Start emails again", and when they go to the linked account instead. The API tells it with `member.delivery` on the claim, restore and member-choice answers, and `delivery` on a saved address and an unlink. The unsubscribe and confirm links each have their own pages, the limit included, and share a shell with the reply digest's stop page. The guest privacy notice has a section on emails about the wedding, every email document says its language, and paragraphs on the legal pages stand apart.

  A guest's email address may not start or end with a dot, or hold two together, in the part before the `@`, with or without a `+tag`. The invitation, the guest editor and a sheet refuse one; an address already stored stays as it is, and the guest editor checks only one the organiser changed.

## 0.16.1

### Patch Changes

- 024ec23: The Alchemy Cloudflare provider patch keeps a Worker's own `build` options in its `diff`, so the bundle the diff builds, and the deploy then uploads, carries the Elysia AOT plugin. A new test fails if the installed provider's `diff` drops them.

## 0.16.0

### Minor Changes

- 8890164: Move every Elysia app to Elysia 2 (`elysia` 2.0.0-rc.7, `@elysia/cors`, `@elysia/openapi`, `@elysia/eden`, pinned exactly) and ship each API Worker with its routes compiled at build time by Elysia's AOT plugin, since Elysia 2's runtime compiler uses `new Function`, which workerd refuses. `@shared/infra` adds the plugin to every API Worker that declares an `aot` entry, refuses a Worker whose source imports `elysia` without one, refuses `ELYSIA_AOT_BUILD` as a var or secret name before it checks the secrets inventory, and gains the `bundle-worker.ts` helper the workerd tests and each API's `build` run. Each API Worker gains the `enable_weak_ref` compatibility flag, and builds its app, which claims the AOT manifest once per isolate, after every other step of its first build that can fail, so a failed build is retried by the next request. Unknown request properties are now dropped instead of answered with 422, and Elysia's own 404, 400 and 422 bodies are `problem+json`. pulse-api normalises responses with TypeBox; osn-api keeps the default normaliser, and its deletion-replay body is one object whose mixed or incomplete forms answer 422 from the handler. cire-api's error log `code` is now Elysia's lowercase error code or `unknown`. The `dev:wrangler` and pulse-api `deploy:*` scripts are removed: Wrangler's own build cannot serve these Workers.

## 0.15.4

### Patch Changes

- fe07abc: Deleting an organisation now erases its billing. Every statement that deletes an organisation (the owner's delete, a decline with no one to pass to, and the owner's hard delete) queues the forget of its billing in the same batch, in the new `organisation_billing_forgets` table. osn-api then calls the billing Worker's `forget` for each queued organisation over a new `BILLING` service binding, in the background after the delete and on every cron run after the hard-delete sweep, and deletes the row only when the Worker answers `ok: true`; any other answer, a failure or a timeout leaves it for the next pass. A pass sends at most 8, 2 of them kept for rows that failed before; the cron makes another pass while the last was full and the Worker cleared at least one, up to `OSN_BILLING_FORGET_MAX_PASSES` (unset: 1; production sets 3). A deletion of an id still queued queues it again, and a pass clears and stamps only the rows it read, so a re-queue during a pass stays queued. An answer outside the contract is logged as `answer_outside_contract`, never the answer itself. The reference is `OSN_ISSUER_URL`'s origin and the organisation id, as cire-api builds it. The billing Worker serves `forget` alone on a new `BillingErasure` entrypoint, which the musubi stack binds to osn-api on dev and production; `BILLING_ERASURE` in `@shared/infra` names it, and the secret inventory forbids osn-api's `BILLING_HTTP_URL`, the Bun server's loopback stand-in, on both tiers. The account-deletion law set proves that a deleted organisation holds no billing at the Worker or has its forget queued, and the E2E suite's billing stand-in answers `forget`: the `musubi-org-detail` flow deletes an organisation that holds a subscription and checks the stand-in then refuses to bill it.

## 0.15.3

### Patch Changes

- b7848e3: Delete every comment `landmines-style/no-comments` reports in `shared/` and `musubi/infra`, keeping TSDoc on exports and one-line `// WARNING:` and `// DEFER:` notes. Happy-dom tests move to `*.dom.test.ts(x)` and a `unit-dom` Vitest project, and `notAHost(…)` from `@shared/infra` replaces the `// not a host` comment the literal-host scan read.

## 0.15.2

### Patch Changes

- d70c3d7: The secret inventory forbids `BILLING_HTTP_URL` and `CIRE_LOCAL_VENDOR_CHAT` on cire-api's dev and production tiers: both are read by the local dev server alone.

## 0.15.1

### Patch Changes

- b8fc677: osn-api's ARC key ids carry one MAC, keyed from `OSN_ARC_KID_SECRET` alone; `INTERNAL_SERVICE_SECRET` keys none. `ArcKidSecrets` holds only `kidSecret`. A deployed osn-api refuses to boot while the kid secret is unset or shorter than 32 characters, and every osn-api while it equals `INTERNAL_SERVICE_SECRET`. The secret inventory requires it on osn-api, zap-api and cire-api on both tiers. Apps still take a 4-part key id when either MAC part verifies. zap-api logs once per app build when its kid secret is too short to check a key id.

## 0.15.0

### Minor Changes

- b7099d7: The musubi stack declares the billing Worker and its database on production, `billing-api-production` (`BillingApi`) and `billing-db-prod` (`BillingDb`), and adopts both: checkout off, buyers sent back to `https://vendor.cireweddings.com`, native traces off, the `*/15 * * * *` cron, the custom domain `billing.musubi.social`, and the database migrated by Alchemy in the stack job's migrate step (`migrate:production` now takes `--include OsnDb --include BillingDb`). Each adopted database names the Workers that bind it (`boundBy`). `@shared/infra` adds both names to `PRODUCTION_ADOPTIONS`, `billing_api` to the API surfaces and their hosts, and the billing Worker's production row to the secret inventory (its two Stripe secrets on the Worker, `STRIPE_SECRET_KEY` forbidden). The live read counts the schema objects of a database with no ledger row, an empty `__alchemy_migrations` aside (`LedgerCounts.objects`), and the plan guard passes such a database, listing it, only while the release builds it, adopting it or every Worker in its `AdoptedDatabase.boundBy`, and it holds none of its own. The billing Worker refuses checkout on production unless its Stripe key is a live-mode one.

## 0.14.2

### Patch Changes

- 9c34059: After a D1 Time Travel restore, the operator can apply each product's deletion records again. osn-api and zap-api each gain `POST /internal/deletion-records/replay`, behind their own optional secrets `OSN_DELETION_REPLAY_SECRET` and `ZAP_DELETION_REPLAY_SECRET` (off while unset or under 32 characters). The replay reads the records from a minute before the restore point to the minute the restore finished and applies what each says was done, bounded to the ids it lists; anything it cannot settle goes to an operator list in the product's private bucket. Answers carry counts only.

  osn-api holds every deletion job that stood at the restore point: `deletion_jobs` gains `replay_hold` and `replay_since`, the fan-out and hard-delete sweeps skip a held job, and only the operator releases one, by its key. The cron also skips both deletion sweeps while `sweep/stop` sits in `osn-deletion-records`.

  `@shared/db-utils` adds `./deletion-replay`: the window, cursor, operator lists and sweep stop. A withdrawal's record that lands after its write timed out now stays, unless the database refused the withdrawal. `@shared/infra` lists the two secrets as optional production secrets; `@musubi/infra` and `@zap/infra` name them as unset on dev.

## 0.14.1

### Patch Changes

- 8c83c61: Deletion records gain the kind `cire_data_erased`: an operator's erasure of an account's Cire data that keeps each owner seat holding a live wedding's payout account, with the same fields as `organiser_data_removed`. The secret inventory forbids `CIRE_OPERATOR_ERASURE_SECRET` on cire-api production, so a release that ships cire-api refuses while an operator's run has left it on the Worker.

## 0.14.0

### Minor Changes

- 809dad7: Add the billing Worker, `@musubi/billing-api`: every product's Stripe subscriptions in one Worker and D1 database, with the vendor plans. Products ask it over a service binding to its `BillingService` entrypoint (`check`, `status`, `checkout`, `portal`, `catalogue`, `forget`), each answering a result union and never throwing. Its one public route is Stripe's webhook, and a 15-minute cron reconciles, sweeps and prunes within one Workers Free invocation. Checkout stays off until `BILLING_CHECKOUT_ENABLED` is `true`.

  The musubi stack deploys the Worker and its database on dev and investigation stages only, with the test-mode secrets `BILLING_STRIPE_SECRET_KEY` and `STRIPE_BILLING_WEBHOOK_SECRET`; the production stack is unchanged. `@shared/infra` adds `serviceBinding(BILLING_SERVICE)`, which binds any stack's Worker to `BillingService` by logical id, the `billingApi` host, the billing Worker's inventory row and the dev rules for its two secrets.

  `@shared/billing`: `forgetCustomer` now finishes the erasure itself. Under the customer's lease it deletes the Stripe customer, which ends its subscriptions, before it deletes the customer's rows, and answers `true` or `false` instead of a Stripe id; when Stripe refuses it fails with `BillingProviderError` and keeps every row, so calling again finishes. `BillingProvider` gains `deleteCustomer`, the Stripe client `DELETE`, and the storage port's `forgetCustomer` takes the provider customer id the batch must still find. Checkout reads the customer row before the subscriptions, so a completion webhook landing between them cannot open a second subscription. The schema holds a webhook event's `outcome` and a grant's `source` to their sets with CHECK constraints; a consumer's next generated migration carries them.

## 0.13.4

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.

## 0.13.3

### Patch Changes

- 89a664e: The secret inventory requires `CIRE_OWNER_NOTICE_MARK_SECRET` of cire-api on dev and production, and the dev rules refuse a value under 32 characters. It keys the HMAC cire-api's owner-notice marks keep per owner told; the dev stack refuses to deploy without it, and a production release refuses to deploy cire-api while its Worker lacks it.

## 0.13.2

### Patch Changes

- f38fae5: osn-api gains `POST /internal/display-names/normalise`, the operator's run that applies the display-name rule to names stored before it: it trims a name with spaces at either end and stores none for a name of spaces or one the rule refuses, one page of profiles a call, and answers counts alone. Its bearer is `OSN_CHANGE_NOTICE_SECRET`, and it keeps its place in the new `display_name_sweeps` table. The rule moves to `@osn/db/display-name`, which osn-api and both seeds apply, and a seed refuses a name the rule would change. The secret's descriptions in the inventory and the musubi stack's tests name the new route.

## 0.13.1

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

## 0.13.0

### Minor Changes

- 4b6fa55: Each accepted erasure request is recorded outside the database before it is written, so a D1 restore cannot lose it. `@shared/db-utils/deletion-records` holds the record (its kind, its time and ids only; the encoder refuses anything else), the R2, memory and missing stores, `withDeletionRecord`, which discards the record of a request refused after it was written, and `settleDeletionRecord`, which writes a request's outcome over its record or drops it, trying a failed store once more and logging a failure by kind, reason and key. osn-api records `DELETE /account`, `POST /account/restore` and `POST /profiles/delete`; zap-api records the account erasure osn-api's fan-out asks of it. A request whose record cannot be written answers 503 and writes nothing; a cancel goes ahead and logs the failure. The musubi and zap stacks declare `osn-deletion-records` and `zap-deletion-records`, private, each record deleted after 31 days, bound as `DELETION_RECORDS`, and production adopts them (`deletionRecordsBucket` in `@shared/infra`).

## 0.12.1

### Patch Changes

- c05552d: osn-api can mail a change notice — a privacy notice or the terms are changing, what changes, the day it takes effect, a link to the page — to every account that can still sign in or restore, when the operator runs `send-change-notice` in the production operator workflow.

  `@shared/email` adds the `change-notice` template, a legal notice with no unsubscribe link or header, and `sendKeyedBatch`: one batch of at most 100 in one Resend call, under an idempotency key and in permissive validation, answering how many addresses Resend accepted and refused. `EmailError` carries Resend's HTTP status and error name when Resend answered.

  `@osn/db` adds `change_notice_runs`: per notice, a cursor and the batch in hand, so a run that stops half way resumes without skipping or repeating anyone. It stores no address.

  `@osn/api` adds `POST /internal/change-notices/:noticeId/send`, behind its own optional secret, `OSN_CHANGE_NOTICE_SECRET` (off while unset or under 32 characters). It sends only notices in the reviewed registry `services/change-notices.json`, which ships empty, refuses unless the notice's words match the digest the approver saw, and answers counts only. Metrics `osn.change_notice.batches` and `osn.change_notice.emails`.

  `@shared/infra` lists `OSN_CHANGE_NOTICE_SECRET` as an optional osn-api production secret; `@musubi/infra`'s parity and read checks name it, and `OSN_CHANGE_NOTICES_FILE`, as unset on dev.

## 0.12.0

### Minor Changes

- 1bf7502: osn-api's outbound ARC key ids can carry a MAC under `OSN_ARC_KID_SECRET`, a secret held for that alone, beside the one under `INTERNAL_SERVICE_SECRET`. `@shared/crypto/arc-kid` takes both secrets (`ArcKidSecrets`): `mintArcKid` puts one MAC in the kid for each secret of at least 32 characters, and `checkArcKid` admits a kid one of whose MACs verifies under a secret the app holds, answering what to look the key up by (`ArcKidLookup`), or `null`. A checked kid is looked up and cached by the `<uuid>.<expiry>` its verified MAC covers, through the new `names` argument of `resolvePublicKeyForKid` (`@shared/osn-auth-client/jwks-cache`), never by a part the app did not verify. `OsnArcVerification` takes `kidSecret` and `serviceSecret`. osn-api, Zap and Pulse read `OSN_ARC_KID_SECRET`; unset, each behaves as before. osn-api warns once per key, naming the secret, when either is too short to key a MAC. Every Worker ignores a kid secret equal to the service secret, and osn-api warns of it. The inventory lists the secret as optional for osn-api, zap-api and cire-api on dev and production, one value per tier; dev refuses one under 32 characters, or equal to `INTERNAL_SERVICE_SECRET` on a Worker holding both.

## 0.11.1

### Patch Changes

- 6223317: The cire squash cases in the D1 ledger tests (S1 to S8) take the squash release's live directory as its baseline alone and apply every later migration as the release after it, over the repository's live directory and over it with one more migration, so they hold whatever migrations a later branch adds after the baseline.

## 0.11.0

### Minor Changes

- 1634eeb: `MigrationSources` takes `longLived`: a directory of migrations a squash moved
  out of `source`, handed over byte for byte, the first in place of `source`'s
  baseline. A name both directories hold other than that baseline is refused.

## 0.10.4

### Patch Changes

- 563aa4c: The test that holds the secrets Environment-bound jobs read knows Environments outside the tiers: `stripe-test-mode` may give its job `STRIPE_TEST_SECRET_KEY` and nothing else, and a read from any Environment that is neither a tier nor listed still fails.

## 0.10.3

### Patch Changes

- 731488c: Tests only. Removes 22 cases and the one-case `tests/index.test.ts` that another named test already checks, in this package or in the cire, musubi and zap stack tests, and two of `tests/dev-hosts.test.ts`'s spawned inputs that `tests/hosts.test.ts` already refuses. The `checkLive` ordering case in `tests/secrets/check.test.ts` runs on fake timers. Every refusal, redaction and drift guard keeps a test.

## 0.10.2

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

- 5347e06: The production plan guard refuses a release whose database has a timestamped migration that sorts before one its ledger already records, since Alchemy from `2.0.0-beta.86` refuses to apply it.

## 0.10.1

### Patch Changes

- 582649a: `@shared/osn-auth-client/arc` verifies an ARC token osn-api sent an app against the keys osn-api publishes, refusing a token from another issuer, for a scope the app does not let osn-api use, or whose kid fails its MAC, before fetching anything. `@shared/crypto/arc-kid` mints and checks those key ids under a MAC key derived from the secret with HKDF-SHA-256, never the secret itself, and derives none from a secret under 32 characters; a dev deploy refuses an `INTERNAL_SERVICE_SECRET` that short; `@shared/crypto/arc-metrics` is a Worker-safe export of the ARC metrics. `DeletionRequestResult` gains `could_not_check` and `stale_choices`. The musubi stack gives osn-api Zap's address on dev and production and declares Pulse absent.

## 0.10.0

### Minor Changes

- 6e75a5f: Alchemy is the migrator of every production database. `flattenMigrations()` writes production's extra files (refusing placeholders for archived names, and the freeze of Wrangler's `d1_migrations`) and `migrationFiles()` lists them; `retainedD1Props()` names the `__alchemy_migrations` table; `read:live` reads each migrated database's ledger through D1's `/query`, keeping counts only, and the plan guard refuses a ledger Alchemy could not convert or would replay from, and a frozen ledger whose trigger is gone (`readLedger()`, `countLedger()`, `judgeLedger()`). The musubi and zap stacks declare `osn-db-prod` and `zap-db-prod` with their migrations, and `migrate:production` deploys each database alone before the release's deploy. The `[env.production]` D1 blocks of `osn/api` and `zap/api` name no `migrations_dir`, and `osn/db` and `zap/db` drop `db:migrate:prod`. `bun run --cwd shared/infra test:d1` proves the conversion on local copies of each database.

## 0.9.0

### Minor Changes

- b5ff9b9: The production API Workers deploy through the Alchemy stacks. The musubi stack declares osn-api and its database on production, and the new zap production stack declares zap-api and its database; each adopts the existing Worker, database and Durable Object class by name, and a release migrates the database with Wrangler before the deploy.

  - `@shared/infra`: `apiWorker()` adopts a production Worker under its own name only; production secrets stay on the Worker (`source: "worker"` in the inventory), and the patched provider keeps every live secret an upload does not name. A new live read (`readProductionLive()`, `runReadLiveCli()`) gives the plan guard each adopted resource's live settings and secret names, and checks after a deploy that no secret went. The plan guard refuses creating a database or bucket, creating an API Worker that does not exist live, unbinding a Durable Object, and a release whose Worker lacks a required secret.
  - `@musubi/infra`, `@zap/infra`: `read:live` reads what the stack's adopted resources hold live; zap gains `plan:production`, `deploy:production` and `plan:guard`.
  - `@osn/api`, `@zap/api`: no hand-deploy script; production deploys only through the release workflow.

## 0.8.0

### Minor Changes

- 630cf31: A production host can be held off its site's Worker in code. `PRODUCTION_HOST_HOLDS` in `shared/infra/src/production-sites.ts` lists each held host with its site and a one-line reason; the stacks declare a held site's Worker with no custom domain, and the plan guard refuses any plan in which a site Worker would serve a held host, whether it gains the host or holds it already. The guard now reads the host each product's declaration gives its site Workers (`PRODUCTION_SITE_DOMAINS`, passed as `declared` to `runPlanGuardCli`, which no longer takes `sites` or `modes`), refuses every host a Worker would give up, and lists the stack's held hosts in its run summary. With `--scheduled`, which the production release passes when its schedule started it, the guard refuses every host a Worker would gain (`addedHostRefusals`), so only a release dispatched by hand adds a host.

  A site is `off` or `worker`: the `staged` mode goes with `PRODUCTION_STAGING_HOSTS`, `PAGES_PROJECTS`, `SiteModeError` and the spare-host allowance in `domainRefusals`. `cireProductionSites` and `musubiProductionSites` take `holds`, and `siteDomain` takes them as a third argument. `@musubi/social` drops its redirect off `osn-social.pages.dev`, which no host serving its bundle can reach, so its built CSP hashes one inline script.

## 0.7.6

### Patch Changes

- 0821963: The secret inventory forbids `OSN_EMAIL_VERIFICATION_EMULATOR_URL` on osn-api on both tiers, as the production deploy's preflight does, and the musubi stack's read check names it and `OSN_EMAIL_VERIFICATION_API` as deliberately unset on dev, each with its reason.

## 0.7.5

### Patch Changes

- 6c2f518: `CLOUDFLARE_PAGES_DNS_TOKEN` is retired: `RETIRED_CREDENTIALS` replaces `PAGES_DNS_CREDENTIALS`, the production Environment requires it no more, `forbiddenCredentials()` forbids it on both tiers, and `knownCredentials()` leaves it out, so no workflow may read it. The domain move rehearsal stack (`rehearsal/`, `rehearsal:deploy`, `rehearsal:destroy`) is removed with its tests.

## 0.7.4

### Patch Changes

- 6c209aa: The plan guard reads neither `--flip` nor `--unflip`, and its record carries no `flip` or `unflip` key. A Worker giving up its production host, another site's host, or one the code does not name is refused in every release; the refusal says to take the host off in the Cloudflare dashboard first. `GuardInput` loses `flip`, `sites` and `domains`, `domainRefusals()` its `unflip` argument, `planRecord()` its `flip` and `unflip` fields, and `DomainReading` its `read` list, which only the flip rules read. `@musubi/infra`'s `plan:guard` usage comment follows.

## 0.7.3

### Patch Changes

- ab6810e: Cire landing and musubi social serve from their Workers: `PRODUCTION_SITE_MODES.cire_landing` and `.osn_social` are `worker`, so the cire production stack declares the apex `cireweddings.com` on the `cire-landing` Worker and the musubi stack the apex `musubi.social` on the `osn-social` Worker, and the release workflow records each site with `record-cire-landing` and `record-osn-social` in place of its Pages job. No site is staged any more. Each domain moves in its own release, dispatched with `flip: cire_landing`, then `flip: osn_social`. Until a stack's flip has run, every release that ships that stack, the daily run included, fails its precheck, which stops every job of that release.

## 0.7.2

### Patch Changes

- df9b5d9: Cire host serves from its Worker: `PRODUCTION_SITE_MODES.cire_host` is `worker`, so the cire production stack declares `host.cireweddings.com` on the `cire-host` Worker and the release workflow records the site with `record-cire-host` in place of its Pages job. The domain moves in a release dispatched with `flip: cire_host`. Until then every release whose surfaces name a cire site or are empty, the daily run included, ships the cire stack and fails its precheck, which stops every job of that release.

## 0.7.1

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

## 0.7.0

### Minor Changes

- aeab4d4: The production plan guard lets a flip release update the stack's other site Workers, as long as their custom domains are read and do not change. Every cire site build bakes the release commit, so those Workers update in nearly every release, and the old rule (the flip site's own update, every other line a noop) refused every cire flip.

  In a flip release the guard now refuses: a flip site that does not update or whose Worker does not gain its production host; another site Worker updating while its custom domains were not read; any other site's custom-domain change, whatever its action; any other resource that is not a noop or a site Worker's update; and any binding change. `--flip` with `--unflip` is a usage error (exit 2). `DomainReading` gains `read`, the sites whose live hosts were read, and `GuardInput` gains `sites` and `domains`.

### Patch Changes

- d3b719a: Cire vendor serves from its Worker: `PRODUCTION_SITE_MODES.cire_vendor` is `worker`, so the cire production stack declares `vendor.cireweddings.com` on the `cire-vendor` Worker and the release workflow records the site with `record-cire-vendor` in place of its Pages job. The domain moves in a release dispatched with `flip: cire_vendor`. Until then every release whose surfaces name a cire site or are empty, the daily run included, ships the cire stack and fails its precheck, which stops every job of that release.

## 0.6.9

### Patch Changes

- a28e017: A stack for the domain move rehearsal (`rehearsal/alchemy.run.ts`): one marker Worker at the `domain-move` stage of the dev account, on the spare host `next.domain-move.<DEV_DOMAIN>` or the moved host `domain-move.<DEV_DOMAIN>` as `REHEARSAL_MODE` says, run by the new `rehearsal:deploy` and `rehearsal:destroy` scripts. `rehearsal/names.ts` holds the rehearsal's hosts, Worker and per-run Pages project names, and refuses a production zone. The rehearsal makes every Cloudflare call with the dev deploy token, so no credential is added.

## 0.6.8

### Patch Changes

- e87ed59: cire-api's dev secret inventory declares `STRIPE_CONNECT_CLIENT_ID` (the Stripe Connect OAuth client id) while it holds a value. Both tiers forbid `STRIPE_API_URL` and `STRIPE_CONNECT_URL`, which point Stripe calls at a local stand-in.

## 0.6.7

### Patch Changes

- 6dbdb99: Drop dependencies no file imports (`motion`, `jose`, `@solidjs/meta`, `@solidjs/testing-library`, `@shared/design-tokens`, `@effect/vitest`, `@opentelemetry/exporter-logs-otlp-http`, and the direct `@vitest/browser` that `@vitest/browser-playwright` already brings in), and stop exporting shared symbols used only inside their own file. No behaviour changes.

## 0.6.6

### Patch Changes

- 7af11c1: In each dev stack job, every step between the order check and the deploy that reads a secret runs only when the order check lets the commit deploy: the snapshot and the deploy, and in the musubi job the step that derives osn-api's cire seed values. `@shared/infra`'s workflow tests hold `deploy.yml` to that.

## 0.6.5

### Patch Changes

- 9661da5: The cire organiser and vendor portals stage on `next.host.cireweddings.com` and `next.vendor.cireweddings.com` (`PRODUCTION_STAGING_HOSTS`). `RETIRED_STAGING_HOSTS` lists the spare hosts a site served before its current one, and `domainRefusals()` lets a site's Worker give up one of its own without a `flip` or `unflip`, unless that host is a production host or any site's current spare host; another site's retired host is still refused. `domainRefusals()` takes the retired list as an optional third argument.

## 0.6.4

### Patch Changes

- 0eb887f: Alchemy moves to `2.0.0-beta.84`, with its Cloudflare provider and state backend from `@alchemy.run/cloudflare` at the same release, so `state:check` loads on Effect 4.0.7 again. Each stack imports the provider from `@alchemy.run/cloudflare`; the D1 import and asset upload patch moves onto it. `state:bootstrap` runs `alchemy state bootstrap --backend cloudflare`. Every Alchemy script, the state scripts and each stack's `plan:*` and `deploy:*`, sets `CI=true`, so a run by hand takes Cloudflare credentials from the environment alone and a plan never deploys a missing state store. `@shared/infra`'s tests check that the CLI imports exactly one provider package and that the lockfile holds none of the barred Alchemy packages, and the state CLI test runs as its own task, `test:alchemy`.

## 0.6.3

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

## 0.6.2

### Patch Changes

- 58761b7: Alchemy uploads every asset with the content type Wrangler gives it. The repository's alchemy patch now types a file by mime 4.0.7, as Wrangler and Miniflare do, adds `; charset=utf-8` to a text type without one, and uploads a name with no known extension as `application/null`, which Cloudflare serves with no Content-Type. `.ico` uploads as `image/vnd.microsoft.icon` and `.sql` as `application/sql`.

  The upload type is part of each file's manifest hash, so a file whose type changes uploads again. Every Alchemy asset Worker re-uploads its assets once on its next deploy, on both tiers.

  `tests/assets-content-type.test.ts` checks both of alchemy's copies against mime 4.0.7, now a dev dependency, for every extension the Alchemy sites serve, and checks that the wrangler the guest site deploys with still bundles that mime and the charset rule. It reads the sites from `SITE_BUILDS` and the cire declaration's guest-site assets, checks they are every asset directory a stack declaration uploads, and the stack declarations join `test:repo`'s turbo inputs. A file served with no Content-Type is safe only with `X-Content-Type-Options: nosniff`, so the test also reads each of those sites' `public/_headers` as Cloudflare does and fails unless it sends `nosniff` on every path.

## 0.6.1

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

## 0.6.0

### Minor Changes

- e8d8167: The musubi stack runs on production, declaring its sites alone: musubi landing on `www.musubi.social`, and musubi social staged on `next.musubi.social` while Pages keeps `musubi.social`. `@shared/infra` gains the production sites switch (`PRODUCTION_SITE_MODES`, `PRODUCTION_HOSTS`, `PRODUCTION_STAGING_HOSTS`, `hostsFor()`), the plan guard (`parsePlan()`, `planTextFaults()`, `guardPlan()`, `runPlanGuardCli()`, which requires `--domains`, the custom domains each site Worker holds now, writes each site's added and removed hosts to its record, and refuses a Worker giving up a host other than its spare one unless `--unflip` names the site: `domainChanges()`, `domainRefusals()`), `assertProductionScope()`, and the `production-hosts` command; `plan-summary` also warns, without failing, at each fault the guard would refuse in a plan's text. `assertDevDeployTarget()` is renamed `assertDeployTarget()` and accepts the production tier; `apiWorkerProps()`, `retainedD1Props()` and `retainedBucketProps()` refuse a production resource not in `PRODUCTION_ADOPTIONS`, which is empty. The pulse and zap stacks still refuse production. `CLOUDFLARE_PAGES_DNS_TOKEN` joins the production Environment's required credentials.

## 0.5.0

### Minor Changes

- b1e4140: A prebuilt Worker uploads with Alchemy's default module rules plus `**/*.map`, and `planPrebuiltStage()` / `writePrebuiltStage()` stage a prebuilt build for that upload: every module byte for byte, and each module's source map as Wrangler's `upload_source_maps` sends it, with a refusal before anything is written for a missing or inlined map. On production, `apiWorkerProps()` now lets the guest site's Worker (`GUEST_WORKER`, cire-invites) trace, and refuses invocation logs on cire-api and cire-invites (`WEDDING_PATH_WORKERS`), whose request paths name weddings.

## 0.4.0

### Minor Changes

- 0a77bba: Signing out everywhere else, and revoking cire's connection, now also end the account's cire organiser sessions. After the OSN side succeeds, osn-api asks cire-api's `POST /internal/revoke-organiser-sessions` to end the sessions of every profile on the account, in the background, so the response never waits for cire. Only an account that has signed in to cire (it holds a consent row for cire's client) is sent; revoking any other app's connection leaves cire alone. A refused, redirected or failed call is an error log and an `osn.auth.cire_session.revocations` count; nothing retries it. Signing out everywhere else also deletes the account's OIDC authorization codes in flight.

  osn-api reads three new settings: `CIRE_INTERNAL_REVOKE_URL` (cire-api's origin, HTTPS or HTTP to a loopback host), `CIRE_OIDC_CLIENT_ID` (`cid_cire`) and the optional secret `CIRE_INTERNAL_REVOKE_SECRET`, at least 32 characters, which cire-api must hold too. With any of them unset or unusable, each such request logs a warning and sends nothing. The secret inventory holds the secret as optional on osn-api and cire-api on both tiers, as one shared value, at least 32 characters on dev and production. The musubi dev stack sets the URL and client id, and `bun run dev` gives osn-api the local cire-api's URL.

### Patch Changes

- 7e414f3: Patch alchemy's D1 import so a failed seed import reports Cloudflare's error instead of `D1 import poll missing bookmark`.

  `patches/alchemy@2.0.0-beta.83.patch` changes `Cloudflare/D1/ImportDatabase` in both `src/` (what Bun loads in a deploy) and `lib/`. Every reply — init when it has no upload URL, ingest, and each poll — is now read as wrangler reads it: a failure dies with Cloudflare's error, or with the reply when it carries none; completion ends the import, with or without a result; a reply still in progress is polled again with its bookmark one second later. An envelope with no result, or one that is not JSON, dies with its content. When Cloudflare already holds a file with the same content, init returns no upload URL and the import it starts is polled, where alchemy as shipped fails. No message carries the presigned upload URL: a failed upload reports only R2's error code and message, or the kind of error when it cannot connect.

  `shared/infra/tests/d1-import.test.ts` runs both copies against a scripted Cloudflare API and fails if the patch stops applying.

## 0.3.2

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.

## 0.3.1

### Patch Changes

- 1222f6c: The workflow tests check, through `turbo run build --dry=json`, that turbo hashes `OSN_DEPLOY_TIER` into the build of the guest site, the organiser portal and the vendor portal. The `test:repo` task also reruns when a cire package's own `turbo.json` changes.

## 0.3.0

### Minor Changes

- e2eea11: `secrets:check-github -- --tier dev` now exits 1 when the `dev` Environment holds `CLOUDFLARE_ACCOUNT_ID` or `CLOUDFLARE_API_TOKEN_DEV`, the two names that point at the production account. `RETIRED_DEV_CREDENTIALS` replaces `RETIRING_DEV_CREDENTIALS`, `forbiddenCredentials()` forbids those names on every tier whose own account does not use them, and `allowedCredentials()` is gone. `knownCredentials()` leaves out `CLOUDFLARE_API_TOKEN_DEV`, so a workflow that reads it fails the package's tests.

## 0.2.0

### Minor Changes

- 961a09e: The dev tier is built in its own Cloudflare account by three new Alchemy stacks here and the cire stack, deployed from `deploy.yml`.

  - `@shared/infra`: every dev host derived from one `DEV_DOMAIN`, a guard that refuses a stack run against the wrong account or with a `.env` file Bun would load, a migrations flattener, prebuilt Workers with assets and sites with an entry module, seed imports, the stack-to-Worker map, `plainVars` for the names a tier holds as plain vars while another holds them as secrets, the `dev-hosts` and `plan-summary` commands, a check that refuses a prebuilt site not built for the stage's hosts, and on dev a `requireSecrets` refusal of a live Stripe key or a short dev sign-in secret. `secrets:check-github` also requires the secrets only workflows read (`WORKFLOW_SECRETS`: on dev `ASTRO_KEY` and the Access service token) and, on dev, the read-only account token. `token:check` takes `--tier`, and on dev also refuses a token that can act on another account's zone, a production zone, or no `DEV_DOMAIN` zone.
  - `@musubi/infra` (osn-api, its database and seed, musubi social, musubi landing), `@zap/infra` (zap-api and its first dev database) and `@pulse/infra` (pulse landing): the stacks, with version preview URLs off on every Worker.
  - `@pulse/landing`: `/api/geo` moves into one handler shared by the Pages Function and a new Worker entry, which serves it on dev beside the assets.
  - `@osn/api`, `@osn/db`, `@zap/api`, `@zap/db`: the old dev tier's Wrangler deploy and migration paths are gone (`[env.dev]` in `osn/api/wrangler.toml`, `db:migrate:dev`, zap-api's `deploy:dev`). Production configs are unchanged.

## 0.1.1

### Patch Changes

- 569c73b: Dependency maintenance. The `effect` family moves from 4.0.3 to 4.0.5, a
  patch release. Audit fixes take `fast-uri` to 3.1.8, `http-cache-semantics` to
  4.3.0 and `smol-toml` to 1.9.0, and `valibot` is overridden to ^1.4.2 so the
  `@prisma/dev` tree stops pinning 1.2.0. No runtime API changes are expected
  from these bumps; the repo's typecheck and test suites pass, apart from three
  `cire/host` component tests that also fail on the base branch.

## 0.1.0

### Minor Changes

- f7a4c9f: Add `@shared/infra`: Alchemy pinned at 2.0.0-beta.83 with one Effect copy, builders for API Workers, static-assets Workers and retained D1 databases and R2 buckets, stage and naming rules, the credential names for each tier's Cloudflare account, the secret inventory for every deployed Worker and tier with `requireSecrets()`, read-only checks of the inventory against live Workers and GitHub Environments, a check that a tier's token reaches only its own account, and scripts to bootstrap and check a tier's Alchemy state store. Nothing deploys through it yet.
