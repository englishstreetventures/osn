# @shared/billing

## 0.7.10

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @shared/db-utils@0.16.6
  - @shared/observability@0.30.11

## 0.7.9

### Patch Changes

- Updated dependencies [2abc668]
  - @shared/observability@0.30.10

## 0.7.8

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @shared/db-utils@0.16.5
  - @shared/observability@0.30.9

## 0.7.7

### Patch Changes

- Updated dependencies [7ea04fa]
  - @shared/db-utils@0.16.4

## 0.7.6

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @shared/observability@0.30.9

## 0.7.5

### Patch Changes

- Updated dependencies [9081f85]
  - @shared/observability@0.30.8

## 0.7.4

### Patch Changes

- Updated dependencies [c2b3ae5]
  - @shared/observability@0.30.7

## 0.7.3

### Patch Changes

- Updated dependencies [9e04756]
- Updated dependencies [53e845b]
- Updated dependencies [d5ea041]
  - @shared/db-utils@0.16.3

## 0.7.2

### Patch Changes

- Updated dependencies [341325e]
  - @shared/db-utils@0.16.2
  - @shared/observability@0.30.6

## 0.7.1

### Patch Changes

- Updated dependencies [2c307d0]
  - @shared/observability@0.30.5

## 0.7.0

### Minor Changes

- 3c215cb: Billing holds every time as a `Temporal.Instant` from `@shared/temporal` instead of a `Date`: the `now` option, a grant's `expiresAt`, and the times in `BillingStatus`. The columns, the Stripe calls and cire-api's answers keep their bytes. The billing Worker's `status` answers its times as ISO text with milliseconds, since an `Instant` cannot cross a service binding.

## 0.6.4

### Patch Changes

- @shared/db-utils@0.16.1
  - @shared/observability@0.30.4

## 0.6.3

### Patch Changes

- Updated dependencies [c231d41]
  - @shared/observability@0.30.4

## 0.6.2

### Patch Changes

- Updated dependencies [76d47c6]
  - @shared/db-utils@0.16.0
  - @shared/observability@0.30.3

## 0.6.1

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @shared/db-utils@0.15.4
  - @shared/observability@0.30.2

## 0.6.0

### Minor Changes

- 99ff893: Cire settles a wedding upgrade the billing Worker holds the payment for. On dev, cire-api consumes the Worker's purchase changes and grants the tier, or claims the refund, and tells the Worker what it recorded. Each purchase and refund record says who holds its payment. A daily count logs the refunded upgrades whose wedding still holds the tier, so a person can lower it. The billing package and Worker answer the Checkout session's id when a purchase starts, and list the products on sale with their prices; one whose price names no amount is listed as not available. Nothing starts a purchase through the Worker yet.

## 0.5.0

### Minor Changes

- 070ee2a: Sell one-off products from the billing Worker. A catalogue names one consumer and its products; the Worker sells them only when `BILLING_EVENTS` and `BILLING_TICK` are bound and `BILLING_PURCHASE_RETURN_ORIGINS` names an origin, and otherwise answers every purchase call `purchases_off`. `BillingService` gains `purchase`, `purchaseStatus`, `completePurchase`, `refundPurchase` and `acknowledgePurchase`; `purchase` stays off until `BILLING_PURCHASE_ENABLED` is `true`. Checkout and `purchase` accept a test-mode Stripe key only when `OSN_ENV` is `dev` or `local`; any other value, or none, needs a live-mode key. Each change goes to `BILLING_EVENTS` as its reference and status, and the cron drops a tick on `BILLING_TICK`, which the Worker consumes to run the purchase cron, with each purchase gap a minute short of the 15-minute ticks. A migration adds `billing_purchases`. `@shared/billing`: an instance with no products over a storage that has the purchases table answers a purchase event for a purchase it holds 500 `selling_off` before any claim, so Stripe delivers it again, and still answers 200 `ignored` when it holds none. `@cire/billing` sells the three wedding upgrades to `cire`, and the cire stack gives the dev billing Worker its two queues and the tick consumer; production and investigation stages sell nothing.

## 0.4.2

### Patch Changes

- Updated dependencies [6437210]
  - @shared/db-utils@0.15.3

## 0.4.1

### Patch Changes

- Updated dependencies [cf828a6]
  - @shared/observability@0.30.1

## 0.4.0

### Minor Changes

- 8890164: The billing webhook runs without Elysia: `@shared/billing/webhook` exports `billingWebhookHandler(billing, { run })`, a plain handler from `Request` to `Promise<Response>`, and the `@shared/billing/elysia` export is removed. billing-api routes `POST /webhook` to it and answers 404 to anything else.

### Patch Changes

- Updated dependencies [8890164]
  - @shared/observability@0.30.0

## 0.3.3

### Patch Changes

- Updated dependencies [cb2ff53]
  - @shared/observability@0.29.1

## 0.3.2

### Patch Changes

- 4924f5b: Move drizzle-orm and drizzle-kit to 1.0.0-rc.6 and carry the query-error redaction patch forward. Integer `sql` select fields now decode with `.mapWith(Number)`, or drizzle's `count()`, so bun:sqlite returns numbers as D1 does.
- Updated dependencies [4924f5b]
  - @shared/db-utils@0.15.2

## 0.3.1

### Patch Changes

- Updated dependencies [914df0d]
  - @shared/observability@0.29.0

## 0.3.0

### Minor Changes

- fc9b8b3: Sell one-off products. `defineProduct` declares a product for one consumer; `createBilling` takes `products` and an `onPurchaseChanges` hook, and gains `forConsumer(consumer)` and `reconcilePurchases`, in the Effect API and through `./promise`. `forConsumer` answers that consumer's `purchase`, `purchaseStatus`, `completePurchase`, `refundPurchase`, `acknowledgePurchase` and `forgetPurchase`, none of which takes a consumer; the consumer is typed to the ones the products name, and a product id to that consumer's products. A purchase is one row per consumer reference on an optional fifth table, `billingPurchases`: a Checkout page in payment mode under one idempotency key, settled by `checkout.session.completed` and `.expired`, `charge.refunded` and `refund.failed`, with one refund per purchase retried by the cron for 13 days. Each consumer is told of its own changes, one hook call per consumer, and told again until it acknowledges them. `forgetPurchase` deletes a purchase's row, refusing one still `open` or `refunding`. `syncPlans` and its script sync products as one-time prices tagged `metadata.product_id`. A consumer with no products sees no change: purchase events are ignored before the claim and the purchase cron touches nothing.

  Return URLs for checkout, the portal and a purchase must be `https:` (plain `http:` only on `localhost` and `127.0.0.1`), and so must every configured return origin; each URL is sent to Stripe as it parsed.

## 0.2.6

### Patch Changes

- b7848e3: Delete every comment `landmines-style/no-comments` reports in `shared/` and `musubi/infra`, keeping TSDoc on exports and one-line `// WARNING:` and `// DEFER:` notes. Happy-dom tests move to `*.dom.test.ts(x)` and a `unit-dom` Vitest project, and `notAHost(…)` from `@shared/infra` replaces the `// not a host` comment the literal-host scan read.
- Updated dependencies [b7848e3]
  - @shared/db-utils@0.15.1
  - @shared/observability@0.28.4

## 0.2.5

### Patch Changes

- Updated dependencies [ff2d5cc]
  - @shared/db-utils@0.15.0

## 0.2.4

### Patch Changes

- Updated dependencies [bffe977]
  - @shared/db-utils@0.14.1

## 0.2.3

### Patch Changes

- Updated dependencies [9c34059]
  - @shared/db-utils@0.14.0

## 0.2.2

### Patch Changes

- 83128a7: Tests only. `@musubi/billing-api`'s cron test now polls a busy lease on the Worker's own timings on a fake clock, so a slow runner can no longer change the poll count, and a new case checks that the budget allows no eighth poll. `@shared/billing`'s test harness gives the access and checkout waits 2 s instead of 150 ms, so three tests that wait on concurrent work no longer fail on a loaded runner.

## 0.2.1

### Patch Changes

- Updated dependencies [8c83c61]
  - @shared/db-utils@0.13.0

## 0.2.0

### Minor Changes

- 809dad7: Add the billing Worker, `@musubi/billing-api`: every product's Stripe subscriptions in one Worker and D1 database, with the vendor plans. Products ask it over a service binding to its `BillingService` entrypoint (`check`, `status`, `checkout`, `portal`, `catalogue`, `forget`), each answering a result union and never throwing. Its one public route is Stripe's webhook, and a 15-minute cron reconciles, sweeps and prunes within one Workers Free invocation. Checkout stays off until `BILLING_CHECKOUT_ENABLED` is `true`.

  The musubi stack deploys the Worker and its database on dev and investigation stages only, with the test-mode secrets `BILLING_STRIPE_SECRET_KEY` and `STRIPE_BILLING_WEBHOOK_SECRET`; the production stack is unchanged. `@shared/infra` adds `serviceBinding(BILLING_SERVICE)`, which binds any stack's Worker to `BillingService` by logical id, the `billingApi` host, the billing Worker's inventory row and the dev rules for its two secrets.

  `@shared/billing`: `forgetCustomer` now finishes the erasure itself. Under the customer's lease it deletes the Stripe customer, which ends its subscriptions, before it deletes the customer's rows, and answers `true` or `false` instead of a Stripe id; when Stripe refuses it fails with `BillingProviderError` and keeps every row, so calling again finishes. `BillingProvider` gains `deleteCustomer`, the Stripe client `DELETE`, and the storage port's `forgetCustomer` takes the provider customer id the batch must still find. Checkout reads the customer row before the subscriptions, so a completion webhook landing between them cannot open a second subscription. The schema holds a webhook event's `outcome` and a grant's `source` to their sets with CHECK constraints; a consumer's next generated migration carries them.

## 0.1.34

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @shared/db-utils@0.12.1
  - @shared/observability@0.28.3

## 0.1.33

### Patch Changes

- Updated dependencies [3615bbc]
  - @shared/db-utils@0.12.0

## 0.1.32

### Patch Changes

- Updated dependencies [164012f]
  - @shared/db-utils@0.11.2

## 0.1.31

### Patch Changes

- Updated dependencies [1619320]
  - @shared/observability@0.28.2

## 0.1.30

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
  - @shared/db-utils@0.11.1
  - @shared/observability@0.28.1

## 0.1.29

### Patch Changes

- Updated dependencies [bb0450c]
  - @shared/observability@0.28.0

## 0.1.28

### Patch Changes

- Updated dependencies [6854ddf]
  - @shared/observability@0.27.1

## 0.1.27

### Patch Changes

- Updated dependencies [a4ca4f7]
  - @shared/observability@0.27.0

## 0.1.26

### Patch Changes

- Updated dependencies [4b6fa55]
  - @shared/db-utils@0.11.0

## 0.1.25

### Patch Changes

- Updated dependencies [a7432cd]
  - @shared/db-utils@0.10.1

## 0.1.24

### Patch Changes

- Updated dependencies [c266b7f]
  - @shared/observability@0.26.6

## 0.1.23

### Patch Changes

- Updated dependencies [89d6af2]
  - @shared/db-utils@0.10.0

## 0.1.22

### Patch Changes

- Updated dependencies [9b7ecdc]
  - @shared/observability@0.26.5

## 0.1.21

### Patch Changes

- Updated dependencies [5742a4e]
  - @shared/observability@0.26.4

## 0.1.20

### Patch Changes

- Updated dependencies [db8c428]
  - @shared/observability@0.26.3

## 0.1.19

### Patch Changes

- Updated dependencies [adec70d]
  - @shared/observability@0.26.2
  - @shared/db-utils@0.9.5

## 0.1.18

### Patch Changes

- 4426307: The package's tests drop five cases other tests already cover, shorten four waits on the real clock, and make the 64 KB webhook body test check the refusal reason.

## 0.1.17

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
  - @shared/db-utils@0.9.4
  - @shared/observability@0.26.1

## 0.1.16

### Patch Changes

- Updated dependencies [05ca2d8]
  - @shared/observability@0.26.0

## 0.1.15

### Patch Changes

- Updated dependencies [582649a]
  - @shared/observability@0.25.1

## 0.1.14

### Patch Changes

- Updated dependencies [3437d4a]
  - @shared/observability@0.25.0

## 0.1.13

### Patch Changes

- Updated dependencies [c34015f]
  - @shared/observability@0.24.2

## 0.1.12

### Patch Changes

- Updated dependencies [0d8f467]
  - @shared/observability@0.24.1

## 0.1.11

### Patch Changes

- Updated dependencies [45c409b]
  - @shared/observability@0.24.0

## 0.1.10

### Patch Changes

- Updated dependencies [f052448]
  - @shared/observability@0.23.0

## 0.1.9

### Patch Changes

- Updated dependencies [0821963]
  - @shared/observability@0.22.0

## 0.1.8

### Patch Changes

- Updated dependencies [cbd32bd]
- Updated dependencies [9d193fe]
  - @shared/observability@0.21.0

## 0.1.7

### Patch Changes

- Updated dependencies [64cb5fa]
  - @shared/observability@0.20.3

## 0.1.6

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
  - @shared/db-utils@0.9.3
  - @shared/observability@0.20.2

## 0.1.5

### Patch Changes

- 6dbdb99: Drop dependencies no file imports (`motion`, `jose`, `@solidjs/meta`, `@solidjs/testing-library`, `@shared/design-tokens`, `@effect/vitest`, `@opentelemetry/exporter-logs-otlp-http`, and the direct `@vitest/browser` that `@vitest/browser-playwright` already brings in), and stop exporting shared symbols used only inside their own file. No behaviour changes.
- Updated dependencies [6dbdb99]
  - @shared/observability@0.20.1

## 0.1.4

### Patch Changes

- 08d9eaf: Workers tracing and logging move to Cloudflare's own observability. `@shared/observability/tracing` exports `WorkersTracingLive` and `installWorkersTracing`: a Worker installs its handler's `ctx.tracing`, and every sampled `Effect.withSpan` then joins the invocation's Workers trace as a custom span, beside Cloudflare's own handler, D1 and `fetch` spans. A mirrored span carries string, number and boolean attributes (a deny-listed key as `[REDACTED]`), marks a failure with `error.type` and error status, never an error message, and records no exception. On workerd the redacting logger now hands Workers Logs each entry as an object, through the console method of its level, so its keys are indexed, and lists no tracer logger there; elsewhere the tracer logger sees redacted input. Every logger scrubs a logged cause's failures and defects before rendering it, the mirror matches a deny-listed key on its last dotted segment too, and `loadConfig` parses `OTEL_EXPORTER_OTLP_HEADERS` only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.

  Removed, since nothing registered the global OpenTelemetry provider or propagator they needed: `instrumentedFetch` and the `./fetch` subpath (callers use `fetch`, which Cloudflare traces on a Worker), the workerd OTLP exporter `makeOtlpTracing`, the `traceparent` helpers, and the Elysia plugin's server span. `observabilityPlugin()` takes no options. No call between services carries trace context. osn-api installs `ctx.tracing` in `fetch` and `scheduled`, no longer flushes spans, and runs its cron sweeps on `runOsn`. `@shared/feature-flags` and `@shared/turnstile` drop their `@shared/observability` dependency.

- Updated dependencies [08d9eaf]
  - @shared/observability@0.20.0

## 0.1.3

### Patch Changes

- Updated dependencies [e6b19ae]
  - @shared/observability@0.19.5

## 0.1.2

### Patch Changes

- Updated dependencies [a56d73d]
  - @shared/observability@0.19.4

## 0.1.1

### Patch Changes

- Updated dependencies [ad20023]
  - @shared/observability@0.19.3

## 0.1.0

### Minor Changes

- 432200d: Add `@shared/billing`: code-defined plans and features, Stripe subscriptions over `fetch` (API version `2025-03-31.basil`, no SDK), feature access from the database, and a webhook that verifies, claims, re-fetches and applies access under a per-customer lease. `status()` exposes the paid period an invoice confirmed, so a trial or an unpaid renewal never counts as paid. `syncPlans` writes the plans to Stripe and is a dry run unless told to apply. Tables come from `createBillingSqliteSchema({ prefix })` for D1 and bun:sqlite; the consumer owns the migrations.

  `@shared/observability` redacts the billing provider's `secretKey` and `webhookSecret`, and the Stripe customer fields that invoices, Checkout sessions and customer objects carry: `customer_details`, `customer_address`, `customer_email`, `customer_name`, `customer_phone`, `customer_shipping`, `customer_tax_ids`, `address` and `tax_ids`.

### Patch Changes

- Updated dependencies [432200d]
  - @shared/observability@0.19.2
