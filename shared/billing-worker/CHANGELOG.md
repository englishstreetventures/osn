# @shared/billing-worker

## 0.5.10

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @shared/billing@0.7.10
  - @shared/db-utils@0.16.6
  - @shared/observability@0.30.11

## 0.5.9

### Patch Changes

- Updated dependencies [2abc668]
  - @shared/observability@0.30.10
  - @shared/billing@0.7.9

## 0.5.8

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @shared/billing@0.7.8
  - @shared/db-utils@0.16.5
  - @shared/observability@0.30.9

## 0.5.7

### Patch Changes

- Updated dependencies [7ea04fa]
  - @shared/db-utils@0.16.4
  - @shared/billing@0.7.7

## 0.5.6

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @shared/observability@0.30.9
  - @shared/billing@0.7.6

## 0.5.5

### Patch Changes

- Updated dependencies [9081f85]
  - @shared/observability@0.30.8
  - @shared/billing@0.7.5

## 0.5.4

### Patch Changes

- Updated dependencies [c2b3ae5]
  - @shared/observability@0.30.7
  - @shared/billing@0.7.4

## 0.5.3

### Patch Changes

- Updated dependencies [9e04756]
- Updated dependencies [53e845b]
- Updated dependencies [d5ea041]
  - @shared/db-utils@0.16.3
  - @shared/billing@0.7.3

## 0.5.2

### Patch Changes

- Updated dependencies [341325e]
  - @shared/db-utils@0.16.2
  - @shared/observability@0.30.6
  - @shared/billing@0.7.2

## 0.5.1

### Patch Changes

- Updated dependencies [2c307d0]
  - @shared/observability@0.30.5
  - @shared/billing@0.7.1

## 0.5.0

### Minor Changes

- 3c215cb: Billing holds every time as a `Temporal.Instant` from `@shared/temporal` instead of a `Date`: the `now` option, a grant's `expiresAt`, and the times in `BillingStatus`. The columns, the Stripe calls and cire-api's answers keep their bytes. The billing Worker's `status` answers its times as ISO text with milliseconds, since an `Instant` cannot cross a service binding.

### Patch Changes

- Updated dependencies [3c215cb]
  - @shared/billing@0.7.0

## 0.4.4

### Patch Changes

- @shared/db-utils@0.16.1
  - @shared/observability@0.30.4
  - @shared/billing@0.6.4

## 0.4.3

### Patch Changes

- Updated dependencies [c231d41]
  - @shared/observability@0.30.4
  - @shared/billing@0.6.3

## 0.4.2

### Patch Changes

- Updated dependencies [76d47c6]
  - @shared/db-utils@0.16.0
  - @shared/observability@0.30.3
  - @shared/billing@0.6.2

## 0.4.1

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @shared/billing@0.6.1
  - @shared/db-utils@0.15.4
  - @shared/observability@0.30.2

## 0.4.0

### Minor Changes

- 99ff893: Cire settles a wedding upgrade the billing Worker holds the payment for. On dev, cire-api consumes the Worker's purchase changes and grants the tier, or claims the refund, and tells the Worker what it recorded. Each purchase and refund record says who holds its payment. A daily count logs the refunded upgrades whose wedding still holds the tier, so a person can lower it. The billing package and Worker answer the Checkout session's id when a purchase starts, and list the products on sale with their prices; one whose price names no amount is listed as not available. Nothing starts a purchase through the Worker yet.

### Patch Changes

- Updated dependencies [99ff893]
  - @shared/billing@0.6.0

## 0.3.0

### Minor Changes

- 070ee2a: Sell one-off products from the billing Worker. A catalogue names one consumer and its products; the Worker sells them only when `BILLING_EVENTS` and `BILLING_TICK` are bound and `BILLING_PURCHASE_RETURN_ORIGINS` names an origin, and otherwise answers every purchase call `purchases_off`. `BillingService` gains `purchase`, `purchaseStatus`, `completePurchase`, `refundPurchase` and `acknowledgePurchase`; `purchase` stays off until `BILLING_PURCHASE_ENABLED` is `true`. Checkout and `purchase` accept a test-mode Stripe key only when `OSN_ENV` is `dev` or `local`; any other value, or none, needs a live-mode key. Each change goes to `BILLING_EVENTS` as its reference and status, and the cron drops a tick on `BILLING_TICK`, which the Worker consumes to run the purchase cron, with each purchase gap a minute short of the 15-minute ticks. A migration adds `billing_purchases`. `@shared/billing`: an instance with no products over a storage that has the purchases table answers a purchase event for a purchase it holds 500 `selling_off` before any claim, so Stripe delivers it again, and still answers 200 `ignored` when it holds none. `@cire/billing` sells the three wedding upgrades to `cire`, and the cire stack gives the dev billing Worker its two queues and the tick consumer; production and investigation stages sell nothing.
- 0219166: Move the billing Worker into the cire stack. `@shared/billing-worker` holds the Worker for any product, built from a catalogue the product supplies, and names its metrics `osn.billing_worker.*`. `@cire/billing` holds Cire's vendor plans and the entry the cire stack deploys as `billing-api-cire-<stage>`, at `billing.cireweddings.com` on production and `billing.cire.<DEV_DOMAIN>` on dev, with `billing-db-dev` and `billing-db-prod` adopted by the cire stack. cire-api binds it inside the stack. The musubi stack declares neither the Worker nor its database, and osn-api's `BILLING` binding waits for englishstreetventures/osn#2773. The musubi, zap and pulse stacks' tests skip billing Worker changes.

### Patch Changes

- Updated dependencies [070ee2a]
  - @shared/billing@0.5.0

## 0.2.2

### Patch Changes

- Updated dependencies [6437210]
  - @shared/db-utils@0.15.3
  - @shared/billing@0.4.2

## 0.2.1

### Patch Changes

- Updated dependencies [cf828a6]
  - @shared/observability@0.30.1
  - @shared/billing@0.4.1

## 0.2.0

### Minor Changes

- 8890164: The billing webhook runs without Elysia: `@shared/billing/webhook` exports `billingWebhookHandler(billing, { run })`, a plain handler from `Request` to `Promise<Response>`, and the `@shared/billing/elysia` export is removed. billing-api routes `POST /webhook` to it and answers 404 to anything else.

### Patch Changes

- Updated dependencies [8890164]
- Updated dependencies [8890164]
  - @shared/billing@0.4.0
  - @shared/observability@0.30.0

## 0.1.12

### Patch Changes

- Updated dependencies [cb2ff53]
  - @shared/observability@0.29.1
  - @shared/billing@0.3.3

## 0.1.11

### Patch Changes

- 4924f5b: Move drizzle-orm and drizzle-kit to 1.0.0-rc.6 and carry the query-error redaction patch forward. Integer `sql` select fields now decode with `.mapWith(Number)`, or drizzle's `count()`, so bun:sqlite returns numbers as D1 does.
- Updated dependencies [4924f5b]
  - @shared/billing@0.3.2
  - @shared/db-utils@0.15.2

## 0.1.10

### Patch Changes

- Updated dependencies [914df0d]
  - @shared/observability@0.29.0
  - @shared/billing@0.3.1

## 0.1.9

### Patch Changes

- Updated dependencies [fc9b8b3]
  - @shared/billing@0.3.0

## 0.1.8

### Patch Changes

- fe07abc: Deleting an organisation now erases its billing. Every statement that deletes an organisation (the owner's delete, a decline with no one to pass to, and the owner's hard delete) queues the forget of its billing in the same batch, in the new `organisation_billing_forgets` table. osn-api then calls the billing Worker's `forget` for each queued organisation over a new `BILLING` service binding, in the background after the delete and on every cron run after the hard-delete sweep, and deletes the row only when the Worker answers `ok: true`; any other answer, a failure or a timeout leaves it for the next pass. A pass sends at most 8, 2 of them kept for rows that failed before; the cron makes another pass while the last was full and the Worker cleared at least one, up to `OSN_BILLING_FORGET_MAX_PASSES` (unset: 1; production sets 3). A deletion of an id still queued queues it again, and a pass clears and stamps only the rows it read, so a re-queue during a pass stays queued. An answer outside the contract is logged as `answer_outside_contract`, never the answer itself. The reference is `OSN_ISSUER_URL`'s origin and the organisation id, as cire-api builds it. The billing Worker serves `forget` alone on a new `BillingErasure` entrypoint, which the musubi stack binds to osn-api on dev and production; `BILLING_ERASURE` in `@shared/infra` names it, and the secret inventory forbids osn-api's `BILLING_HTTP_URL`, the Bun server's loopback stand-in, on both tiers. The account-deletion law set proves that a deleted organisation holds no billing at the Worker or has its forget queued, and the E2E suite's billing stand-in answers `forget`: the `musubi-org-detail` flow deletes an organisation that holds a subscription and checks the stand-in then refuses to bill it.

## 0.1.7

### Patch Changes

- 358527e: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [b7848e3]
  - @shared/billing@0.2.6
  - @shared/db-utils@0.15.1
  - @shared/observability@0.28.4

## 0.1.6

### Patch Changes

- Updated dependencies [ff2d5cc]
  - @shared/db-utils@0.15.0
  - @shared/billing@0.2.5

## 0.1.5

### Patch Changes

- Updated dependencies [bffe977]
  - @shared/db-utils@0.14.1
  - @shared/billing@0.2.4

## 0.1.4

### Patch Changes

- b7099d7: The musubi stack declares the billing Worker and its database on production, `billing-api-production` (`BillingApi`) and `billing-db-prod` (`BillingDb`), and adopts both: checkout off, buyers sent back to `https://vendor.cireweddings.com`, native traces off, the `*/15 * * * *` cron, the custom domain `billing.musubi.social`, and the database migrated by Alchemy in the stack job's migrate step (`migrate:production` now takes `--include OsnDb --include BillingDb`). Each adopted database names the Workers that bind it (`boundBy`). `@shared/infra` adds both names to `PRODUCTION_ADOPTIONS`, `billing_api` to the API surfaces and their hosts, and the billing Worker's production row to the secret inventory (its two Stripe secrets on the Worker, `STRIPE_SECRET_KEY` forbidden). The live read counts the schema objects of a database with no ledger row, an empty `__alchemy_migrations` aside (`LedgerCounts.objects`), and the plan guard passes such a database, listing it, only while the release builds it, adopting it or every Worker in its `AdoptedDatabase.boundBy`, and it holds none of its own. The billing Worker refuses checkout on production unless its Stripe key is a live-mode one.

## 0.1.3

### Patch Changes

- Updated dependencies [9c34059]
  - @shared/db-utils@0.14.0
  - @shared/billing@0.2.3

## 0.1.2

### Patch Changes

- 83128a7: Tests only. `@musubi/billing-api`'s cron test now polls a busy lease on the Worker's own timings on a fake clock, so a slow runner can no longer change the poll count, and a new case checks that the budget allows no eighth poll. `@shared/billing`'s test harness gives the access and checkout waits 2 s instead of 150 ms, so three tests that wait on concurrent work no longer fail on a loaded runner.
- Updated dependencies [83128a7]
  - @shared/billing@0.2.2

## 0.1.1

### Patch Changes

- Updated dependencies [8c83c61]
  - @shared/db-utils@0.13.0
  - @shared/billing@0.2.1

## 0.1.0

### Minor Changes

- 809dad7: Add the billing Worker, `@musubi/billing-api`: every product's Stripe subscriptions in one Worker and D1 database, with the vendor plans. Products ask it over a service binding to its `BillingService` entrypoint (`check`, `status`, `checkout`, `portal`, `catalogue`, `forget`), each answering a result union and never throwing. Its one public route is Stripe's webhook, and a 15-minute cron reconciles, sweeps and prunes within one Workers Free invocation. Checkout stays off until `BILLING_CHECKOUT_ENABLED` is `true`.

  The musubi stack deploys the Worker and its database on dev and investigation stages only, with the test-mode secrets `BILLING_STRIPE_SECRET_KEY` and `STRIPE_BILLING_WEBHOOK_SECRET`; the production stack is unchanged. `@shared/infra` adds `serviceBinding(BILLING_SERVICE)`, which binds any stack's Worker to `BillingService` by logical id, the `billingApi` host, the billing Worker's inventory row and the dev rules for its two secrets.

  `@shared/billing`: `forgetCustomer` now finishes the erasure itself. Under the customer's lease it deletes the Stripe customer, which ends its subscriptions, before it deletes the customer's rows, and answers `true` or `false` instead of a Stripe id; when Stripe refuses it fails with `BillingProviderError` and keeps every row, so calling again finishes. `BillingProvider` gains `deleteCustomer`, the Stripe client `DELETE`, and the storage port's `forgetCustomer` takes the provider customer id the batch must still find. Checkout reads the customer row before the subscriptions, so a completion webhook landing between them cannot open a second subscription. The schema holds a webhook event's `outcome` and a grant's `source` to their sets with CHECK constraints; a consumer's next generated migration carries them.

### Patch Changes

- Updated dependencies [809dad7]
  - @shared/billing@0.2.0
