# @cire/billing

## 0.3.4

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @shared/billing-worker@0.5.10
  - @shared/billing@0.7.10

## 0.3.3

### Patch Changes

- @shared/billing@0.7.9
  - @shared/billing-worker@0.5.9

## 0.3.2

### Patch Changes

- @shared/billing@0.7.8
  - @shared/billing-worker@0.5.8

## 0.3.1

### Patch Changes

- @shared/billing@0.7.7
  - @shared/billing-worker@0.5.7

## 0.3.0

### Minor Changes

- 4374bb1: Gold costs A$99 and moving from Gold to Crimson costs A$50; Crimson stays A$149. The two changed prices take new lookup keys, `gold_v2` and `crimson_from_gold_v2`, so the plan sync has to run before a Worker with this version can sell them.

## 0.2.11

### Patch Changes

- @shared/billing@0.7.6
  - @shared/billing-worker@0.5.6

## 0.2.10

### Patch Changes

- @shared/billing@0.7.5
  - @shared/billing-worker@0.5.5

## 0.2.9

### Patch Changes

- @shared/billing@0.7.4
  - @shared/billing-worker@0.5.4

## 0.2.8

### Patch Changes

- @shared/billing@0.7.3
  - @shared/billing-worker@0.5.3

## 0.2.7

### Patch Changes

- @shared/billing@0.7.2
  - @shared/billing-worker@0.5.2

## 0.2.6

### Patch Changes

- @shared/billing@0.7.1
  - @shared/billing-worker@0.5.1

## 0.2.5

### Patch Changes

- Updated dependencies [3c215cb]
  - @shared/billing@0.7.0
  - @shared/billing-worker@0.5.0

## 0.2.4

### Patch Changes

- @shared/billing@0.6.4
  - @shared/billing-worker@0.4.4

## 0.2.3

### Patch Changes

- @shared/billing@0.6.3
  - @shared/billing-worker@0.4.3

## 0.2.2

### Patch Changes

- @shared/billing@0.6.2
  - @shared/billing-worker@0.4.2

## 0.2.1

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @shared/billing@0.6.1
  - @shared/billing-worker@0.4.1

## 0.2.0

### Minor Changes

- 99ff893: Cire settles a wedding upgrade the billing Worker holds the payment for. On dev, cire-api consumes the Worker's purchase changes and grants the tier, or claims the refund, and tells the Worker what it recorded. Each purchase and refund record says who holds its payment. A daily count logs the refunded upgrades whose wedding still holds the tier, so a person can lower it. The billing package and Worker answer the Checkout session's id when a purchase starts, and list the products on sale with their prices; one whose price names no amount is listed as not available. Nothing starts a purchase through the Worker yet.

### Patch Changes

- Updated dependencies [99ff893]
  - @shared/billing@0.6.0
  - @shared/billing-worker@0.4.0

## 0.1.0

### Minor Changes

- 070ee2a: Sell one-off products from the billing Worker. A catalogue names one consumer and its products; the Worker sells them only when `BILLING_EVENTS` and `BILLING_TICK` are bound and `BILLING_PURCHASE_RETURN_ORIGINS` names an origin, and otherwise answers every purchase call `purchases_off`. `BillingService` gains `purchase`, `purchaseStatus`, `completePurchase`, `refundPurchase` and `acknowledgePurchase`; `purchase` stays off until `BILLING_PURCHASE_ENABLED` is `true`. Checkout and `purchase` accept a test-mode Stripe key only when `OSN_ENV` is `dev` or `local`; any other value, or none, needs a live-mode key. Each change goes to `BILLING_EVENTS` as its reference and status, and the cron drops a tick on `BILLING_TICK`, which the Worker consumes to run the purchase cron, with each purchase gap a minute short of the 15-minute ticks. A migration adds `billing_purchases`. `@shared/billing`: an instance with no products over a storage that has the purchases table answers a purchase event for a purchase it holds 500 `selling_off` before any claim, so Stripe delivers it again, and still answers 200 `ignored` when it holds none. `@cire/billing` sells the three wedding upgrades to `cire`, and the cire stack gives the dev billing Worker its two queues and the tick consumer; production and investigation stages sell nothing.
- 0219166: Move the billing Worker into the cire stack. `@shared/billing-worker` holds the Worker for any product, built from a catalogue the product supplies, and names its metrics `osn.billing_worker.*`. `@cire/billing` holds Cire's vendor plans and the entry the cire stack deploys as `billing-api-cire-<stage>`, at `billing.cireweddings.com` on production and `billing.cire.<DEV_DOMAIN>` on dev, with `billing-db-dev` and `billing-db-prod` adopted by the cire stack. cire-api binds it inside the stack. The musubi stack declares neither the Worker nor its database, and osn-api's `BILLING` binding waits for englishstreetventures/osn#2773. The musubi, zap and pulse stacks' tests skip billing Worker changes.

### Patch Changes

- Updated dependencies [070ee2a]
- Updated dependencies [0219166]
  - @shared/billing-worker@0.3.0
  - @shared/billing@0.5.0
