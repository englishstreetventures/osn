# @musubi/billing-api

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
