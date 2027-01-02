# @tools/local-billing

## 0.4.33

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @cire/billing@0.3.4
  - @cire/infra@0.14.1
  - @shared/infra@0.22.1
  - @tools/local-stripe@0.1.3

## 0.4.32

### Patch Changes

- Updated dependencies [8f1d75f]
- Updated dependencies [8f1d75f]
  - @cire/infra@0.14.0
  - @shared/infra@0.22.0
  - @cire/billing@0.3.3

## 0.4.31

### Patch Changes

- Updated dependencies [cac1044]
  - @cire/infra@0.13.1

## 0.4.30

### Patch Changes

- Updated dependencies [f3a09a5]
  - @cire/infra@0.13.0
  - @shared/infra@0.21.3
  - @cire/billing@0.3.3

## 0.4.29

### Patch Changes

- Updated dependencies [2abc668]
  - @shared/infra@0.21.2
  - @cire/billing@0.3.3
  - @cire/infra@0.12.3

## 0.4.28

### Patch Changes

- Updated dependencies [1ebd7a9]
  - @cire/infra@0.12.2

## 0.4.27

### Patch Changes

- Updated dependencies [e4550bc]
  - @cire/infra@0.12.1
  - @shared/infra@0.21.1
  - @cire/billing@0.3.2

## 0.4.26

### Patch Changes

- Updated dependencies [29f3a9b]
  - @cire/infra@0.12.0
  - @shared/infra@0.21.0
  - @cire/billing@0.3.2

## 0.4.25

### Patch Changes

- @cire/infra@0.11.1
  - @shared/infra@0.20.7
  - @cire/billing@0.3.2

## 0.4.24

### Patch Changes

- Updated dependencies [0742c8e]
  - @cire/infra@0.11.1

## 0.4.23

### Patch Changes

- @cire/billing@0.3.1
  - @cire/infra@0.11.0

## 0.4.22

### Patch Changes

- Updated dependencies [55103a1]
- Updated dependencies [55103a1]
  - @cire/infra@0.11.0
  - @shared/infra@0.20.7
  - @cire/billing@0.3.0

## 0.4.21

### Patch Changes

- 4374bb1: Gold costs A$99 and moving from Gold to Crimson costs A$50; Crimson stays A$149. The two changed prices take new lookup keys, `gold_v2` and `crimson_from_gold_v2`, so the plan sync has to run before a Worker with this version can sell them.
- Updated dependencies [4374bb1]
  - @cire/billing@0.3.0

## 0.4.20

### Patch Changes

- Updated dependencies [c0655ac]
  - @cire/infra@0.10.11

## 0.4.19

### Patch Changes

- Updated dependencies [6c73a1d]
  - @shared/infra@0.20.6
  - @cire/infra@0.10.10
  - @cire/billing@0.2.11

## 0.4.18

### Patch Changes

- c9d6fcc: The `cire-setup-checkout` flow sets a wedding up with a partner, leaves and comes back, turns back from a payment and then pays; local Stripe says where a session sends its buyer at `GET /__local/stripe/sessions/:id`.
- Updated dependencies [c9d6fcc]
- Updated dependencies [c9d6fcc]
  - @cire/infra@0.10.9
  - @tools/local-stripe@0.1.2

## 0.4.17

### Patch Changes

- @cire/billing@0.2.11
  - @cire/infra@0.10.8

## 0.4.16

### Patch Changes

- Updated dependencies [9081f85]
  - @shared/infra@0.20.5
  - @cire/billing@0.2.10
  - @cire/infra@0.10.8

## 0.4.15

### Patch Changes

- Updated dependencies [14f7643]
  - @cire/infra@0.10.7

## 0.4.14

### Patch Changes

- @cire/billing@0.2.9
  - @cire/infra@0.10.6

## 0.4.13

### Patch Changes

- @cire/billing@0.2.8
  - @cire/infra@0.10.6

## 0.4.12

### Patch Changes

- @cire/billing@0.2.7
  - @cire/infra@0.10.6

## 0.4.11

### Patch Changes

- @cire/billing@0.2.6
  - @cire/infra@0.10.6

## 0.4.10

### Patch Changes

- Updated dependencies [9c163d5]
  - @shared/infra@0.20.4
  - @cire/billing@0.2.5
  - @cire/infra@0.10.6
  - @tools/local-stripe@0.1.1

## 0.4.9

### Patch Changes

- @cire/billing@0.2.5

## 0.4.8

### Patch Changes

- Updated dependencies [4795c74]
  - @cire/infra@0.10.5

## 0.4.7

### Patch Changes

- @cire/infra@0.10.4
  - @shared/infra@0.20.3
  - @cire/billing@0.2.4

## 0.4.6

### Patch Changes

- Updated dependencies [c231d41]
  - @cire/infra@0.10.4
  - @shared/infra@0.20.3
  - @cire/billing@0.2.3

## 0.4.5

### Patch Changes

- Updated dependencies [f0ef9f2]
  - @shared/infra@0.20.2
  - @cire/billing@0.2.2
  - @cire/infra@0.10.3

## 0.4.4

### Patch Changes

- Updated dependencies [76d47c6]
  - @shared/infra@0.20.1
  - @cire/infra@0.10.2
  - @cire/billing@0.2.2

## 0.4.3

### Patch Changes

- Updated dependencies [b7e26d6]
  - @shared/infra@0.20.0
  - @cire/infra@0.10.1
  - @cire/billing@0.2.1

## 0.4.2

### Patch Changes

- Updated dependencies [f4ff675]
  - @tools/local-stripe@0.1.1

## 0.4.1

### Patch Changes

- Updated dependencies [48ff5a6]
  - @cire/billing@0.2.1
  - @cire/infra@0.10.0

## 0.4.0

### Minor Changes

- ca45152: Sell wedding upgrades through Cire's billing Worker. cire-api's upgrade routes mount wherever the `BILLING` binding is and sell only while `WEDDING_UPGRADES_ENABLED` is `"true"`: the catalogue lists the Worker's products (Gold 79.00, Crimson 149.00, Crimson from Gold 70.00), and the start opens, reuses or replaces a page through the Worker's `purchase`, settling the wedding's open purchase first when the Worker says its page cannot go out, all within one 20-second budget. The return poll settles a pending purchase before it answers and has its own limiter, 30 a minute per organiser. The `upgradePrices` option and the `STRIPE_UPGRADE_PRICE_*` vars are gone; the platform webhook mounts on its own condition and only settles purchases sold before, logging `platform webhook not mounted: …` when its secret equals the Connect one on a deployed tier. On the Bun server, `POST /` takes the local billing Worker's purchase changes as JSON from a loopback peer, under a `Host` that names the server.

  `@cire/infra` turns `BILLING_PURCHASE_ENABLED` and `WEDDING_UPGRADES_ENABLED` on for dev (off for an investigation stage). `@shared/infra` forbids `STRIPE_PLATFORM_WEBHOOK_SECRET` on production cire-api. `@shared/dev-urls` gives the local billing Worker `BILLING_EVENTS_URL` and cire-api the flag under portless with TLS. `@tools/local-billing` takes an `https://*.localhost` `BILLING_EVENTS_URL`. `@tools/e2e` buys and refunds Gold through the local billing Worker, opening each page where the portal spends none of the organiser's shared export allowance, and drops the Stripe stand-in's platform checkout.

### Patch Changes

- Updated dependencies [ca45152]
  - @cire/infra@0.10.0
  - @shared/infra@0.19.0
  - @cire/billing@0.2.0

## 0.3.1

### Patch Changes

- Updated dependencies [bf774ad]
  - @shared/infra@0.18.2
  - @cire/infra@0.9.1
  - @cire/billing@0.2.0

## 0.3.0

### Minor Changes

- 99ff893: Cire settles a wedding upgrade the billing Worker holds the payment for. On dev, cire-api consumes the Worker's purchase changes and grants the tier, or claims the refund, and tells the Worker what it recorded. Each purchase and refund record says who holds its payment. A daily count logs the refunded upgrades whose wedding still holds the tier, so a person can lower it. The billing package and Worker answer the Checkout session's id when a purchase starts, and list the products on sale with their prices; one whose price names no amount is listed as not available. Nothing starts a purchase through the Worker yet.

### Patch Changes

- Updated dependencies [99ff893]
  - @cire/billing@0.2.0
  - @cire/infra@0.9.0

## 0.2.1

### Patch Changes

- Updated dependencies [f083986]
  - @shared/infra@0.18.1
  - @cire/infra@0.8.2
  - @cire/billing@0.1.0

## 0.2.0

### Minor Changes

- deaf98f: The E2E suite and `bun run dev:cire` run Cire's real billing Worker against a local Stripe in place of a hand-written stand-in. The local cire-api and osn-api take a `*.localhost` origin for `BILLING_HTTP_URL`.

## 0.1.0

### Minor Changes

- d736c13: Run Cire's billing Worker locally. `@tools/local-billing` bundles `cire/billing`'s entry as the cire stack does and runs it in workerd through Miniflare, with a local D1 migrated at boot, the tick and purchase-change queues, and a loopback-only bridge for the webhook, the `BillingService` calls, `forget` and the `/__local/*` admin routes (`bun run --cwd tools/local-billing start`). It refuses a Stripe key that is not test-mode, a listen host that is not loopback, and a `BILLING_EVENTS_URL` that is not a loopback origin, and follows no redirect from that URL. The webhook signing secret, and the Stripe key when none is set, are drawn at each boot; local Stripe answers only requests that carry the Worker's key. Local Stripe's objects are saved beside the D1, so a restart keeps both. `@tools/local-stripe` answers the Stripe calls the Worker makes, in process: it expires sessions, ends trials and renews periods by its clock, pays a subscription's invoices with `invoice.paid`, cancels a deleted customer's subscriptions, answers 409 to a second request under an idempotency key in flight, and signs and delivers its events, retrying a refused one in the background. `@cire/infra` exports the billing Worker's compatibility and build options as `BILLING_WORKER_COMPATIBILITY` and `BILLING_WORKER_BUILD` from `@cire/infra/billing-worker`, which the stack's Worker props match and the local runner reads; the deployed Worker does not change.

### Patch Changes

- Updated dependencies [d736c13]
  - @tools/local-stripe@0.1.0
  - @cire/infra@0.8.1
