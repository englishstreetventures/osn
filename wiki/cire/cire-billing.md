---
title: "@cire/billing — Cire's billing Worker"
aliases:
  - billing-api-cire
tags:
  - cire
  - billing
  - stripe
  - worker
status: current
packages:
  - "@cire/billing"
related:
  - "[[billing-worker]]"
  - "[[billing]]"
  - "[[cire-vendor-billing]]"
  - "[[cire-vendors]]"
  - "[[account-deletion]]"
  - "[[dev-environment]]"
  - "[[free-tier-limits]]"
  - "[[production-deploy]]"
  - "[[infrastructure-as-code]]"
  - "[[backup-dr]]"
  - "[[subprocessors]]"
last-reviewed: 2026-12-24
---

# Cire's billing Worker

`billing-api-cire` is Cire's deployment of the billing Worker
([[billing-worker]]): the shared Worker run with Cire's catalogue, the vendor
plans and the wedding upgrades. The cire stack declares it, its database, its
queues on dev and cire-api's binding to it.
What cire-api does with its answers — the vendor billing routes and the enquiry
gate — is in [[cire-vendor-billing]].

| | |
|---|---|
| Package | `@cire/billing` ([`cire/billing`](../../cire/billing)): the plans, the products, the catalogue and the Worker's entry module |
| Catalogue | `CIRE_BILLING` in [`src/catalogue.ts`](../../cire/billing/src/catalogue.ts): the vendor plans, AUD and INR, Stripe Tax on, service name `billing-api-cire`, and the wedding products, sold to the consumer `cire` |
| Entry | [`src/entry.ts`](../../cire/billing/src/entry.ts): the handler, `BillingService` and `BillingErasure` |
| Worker | `billing-api-cire-dev` on dev, `billing-api-cire-<stage>` on an investigation stage, `billing-api-cire-production` on production ([[#Production]]) |
| Host | `billing.cire.<DEV_DOMAIN>` on dev (`hosts.cireBilling`), `billing.cireweddings.com` on production |
| Database | `billing-db-dev`, `billing-db-<stage>`, `billing-db-prod` on production; logical id `BillingDb`, migrated from `shared/billing-worker/migrations` (`BILLING_DB_MIGRATIONS`) |
| Stack | `cire/infra`, logical id `BillingApiCire` on every stage, declared before cire-api |
| Queues | dev only: `billing-events-cire-dev` and `billing-tick-dev` ([[#Queues]]) |

## Consumers

**cire-api** binds `BillingService` as `BILLING` on dev and on every
investigation stage (`CIRE_BILLING_SERVICE` in
[`shared/infra/src/service-binding.ts`](../../shared/infra/src/service-binding.ts),
bound by `cireDeclaration` in
[`cire/infra/src/declaration.ts`](../../cire/infra/src/declaration.ts)). The
binding is made inside the cire stack, which declares the billing Worker before
cire-api, so it needs no other stack's state. No production cire-api binds it.
cire-api builds each reference from its `OSN_ISSUER_URL`'s origin and a
listing's `owner_org_id`, calls `check`, `status`, `checkout`, `portal` and
`catalogue`, and bounds each call at 3 seconds. It does not call `forget`.
It sells wedding upgrades through `products` and `purchase`: `products` at 3
seconds for the catalogue and 10 for a start, `purchase` at 10
([[cire-upgrades#Buying through the billing Worker]]), while
`WEDDING_UPGRADES_ENABLED` is `"true"` on cire-api. It settles each one: on dev
it consumes `billing-events-cire-dev` and calls `purchaseStatus`,
`completePurchase`, `refundPurchase` and `acknowledgePurchase`, at 10 seconds
each, 25 for a refund, and 3 each when a start or a return poll settles while a
person waits ([[cire-upgrades#Settling a purchase the billing Worker holds]]).

**osn-api** calls `forget` alone, over `BillingErasure` (`CIRE_BILLING_ERASURE`),
for each organisation it deletes ([[account-deletion#Organisation billing]]).
It builds the reference the way cire-api does, from its own `OSN_ISSUER_URL`'s
origin, which must be the one cire-api reads, and bounds each call at 10
seconds. The binding crosses stacks, from musubi to cire, and
englishstreetventures/osn#2773 makes it; until then osn-api holds no `BILLING`
binding on any tier, so each deleted organisation's forget stays queued and
each cron pass logs `org.billing forget not configured`.

## Plans

Two plans in one group, `vendor`, both granting `vendor_pro`, each with a
30-day trial, tax-exclusive, AUD by default
([`src/plans.ts`](../../cire/billing/src/plans.ts)):

| Plan | Lookup key | AUD | INR |
|---|---|---|---|
| `vendor_pro_monthly` | `vendor_pro_monthly_v1` | 49.00 a month | 1,999.00 a month |
| `vendor_pro_annual` | `vendor_pro_annual_v1` | 490.00 a year | 19,990.00 a year |

Checkout runs Stripe Tax and collects a business's tax id without requiring one.
No `taxCode` is set: Stripe Tax uses the account's preset until
englishstreetventures/osn#1177 settles it. The amounts reach Stripe only through
the plan sync ([[billing#syncPlans]]), which reads its key as
`STRIPE_SECRET_KEY`. Give it a restricted key on billing's Stripe account,
limited to Products, Prices and Customer portal (read for the dry run, write
for `--apply`), and keep it off the command line, which fish's history keeps
whole: `read -s` takes it without echo, `-x` exports it, and `set -e` drops it
after. In fish:

```fish
read -s -x -P "Stripe key: " STRIPE_SECRET_KEY; and bun run --cwd shared/billing sync-plans -- --plans ../../cire/billing/src/plans.ts; set -e STRIPE_SECRET_KEY
```

Without `--apply` it is a dry run and changes nothing; the owner runs it.

At run time Stripe holds the truth, and `checkout` names a price by its lookup
key. A changed amount takes a new versioned lookup key (`_v2`, as
`src/plans.ts` asks). A plan id names its Stripe product, `billing_<id>`, so a
plan id never changes once synced.

## Products

Three wedding upgrades a host buys once, sold to the consumer `cire` alone,
each in AUD with tax included, by card, with Stripe Tax on under the tax code
`txcd_10103000`, software as a service for personal use
([`src/products.ts`](../../cire/billing/src/products.ts)):

| Product | Lookup key | AUD |
|---|---|---|
| `wedding_gold` | `gold_v2` | 99.00 |
| `wedding_crimson` | `crimson_v1` | 149.00 |
| `wedding_crimson_from_gold` | `crimson_from_gold_v2` | 50.00 |

`weddingProducts(returnOrigins)` builds them for the origins the Worker reads
from `BILLING_PURCHASE_RETURN_ORIGINS`. `src/plans.ts` also exports them as
`products`, built for production's host site, `https://host.cireweddings.com`;
the plan sync reads that export beside `plans`, so the command above creates
their one-time prices and the `billing_<id>` products with the tax code too.
A changed amount takes a new lookup key, as a plan's does. Run the plan sync
before a Worker that names the new key deploys: until Stripe holds the price,
the Worker lists that product as unavailable.

## Configuration

The names are the billing Worker's ([[billing-worker#Configuration]]).

| Name | Value on dev | Value on production |
|---|---|---|
| `BILLING_STRIPE_SECRET_KEY` | in the `dev` Environment, which the cire stack uploads: a test-mode key, `sk_test_` or `rk_test_`; the stack refuses any other | on the Worker alone, set by the owner; no rule reads its value. A test-mode key until the swap in [[#Test-mode values until the owner swaps them]] |
| `STRIPE_BILLING_WEBHOOK_SECRET` | in the `dev` Environment: the signing secret of the Stripe endpoint below | on the Worker alone: a test-mode endpoint's signing secret until the swap |
| `BILLING_CHECKOUT_ENABLED` | `"false"` until the launch checklist (englishstreetventures/osn#1177) turns it on | `"false"`, the same |
| `BILLING_RETURN_ORIGINS` | Cire's vendor portal origin, `https://vendor.cire.<DEV_DOMAIN>` | `https://vendor.cireweddings.com` |
| `BILLING_PORTAL_CONFIGURATION` | unset | unset |
| `BILLING_PURCHASE_ENABLED` | `"true"`, with the test-mode key alone | unset |
| `BILLING_PURCHASE_RETURN_ORIGINS` | Cire's host site origin, `https://host.cire.<DEV_DOMAIN>` | unset |
| `BILLING_EVENTS` | `billing-events-cire-dev` | unbound |
| `BILLING_TICK` | `billing-tick-dev` | unbound |
| `OSN_ENV` | `dev` | `production` |

With no queue bound, production's Worker sells nothing and every purchase
call answers `purchases_off` ([[billing-worker#Purchases]]). Its webhook reads
the empty `billing_purchases` once for each purchase event, finds nothing and
answers 200, so a vendor subscription's `charge.refunded` is never sent
again. An investigation stage declares neither queue nor the purchase vars,
and sells nothing either; its cire-api sets `WEDDING_UPGRADES_ENABLED` to
`"false"`. Dev sells with a test-mode key, which takes no real money; a tier
that would take real money waits for the Stripe DPA ([[subprocessors]]).

## Queues

The dev stage alone declares two queues in the cire stack, each with its name
and no other setting: Workers Free fixes retention at 24 hours and refuses a
change ([[free-tier-limits#Cloudflare Queues]]).

| Queue | Logical id | Producer | Consumer |
|---|---|---|---|
| `billing-events-cire-dev` | `BillingEvents` | the billing Worker, `BILLING_EVENTS`: one message per purchase change | cire-api (`BillingEventsConsumer`): 4 to a batch, 5 retries a minute apart, 5 seconds' wait. A message whose retries run out is dropped, with no dead-letter queue, and the Worker sends a waiting change again ([[cire-upgrades#Settling a purchase the billing Worker holds]]). Locally there is no queue: the local Worker POSTs each change to cire-api's Bun server ([[cire-upgrades#Local development]]) |
| `billing-tick-dev` | `BillingTick` | the billing Worker's cron, `BILLING_TICK`: one tick every 15 minutes | the billing Worker itself (`BillingTickConsumer`): 10 to a batch, no retry, 5 seconds' wait ([[billing-worker#The tick]]) |

Neither queue nor either consumer is retained on destroy or replacement: a lost
change is sent again by the next tick's run, and a lost tick waits for the
next cron. The dev deploy token needs `Queues: Edit` to make them
([[dev-environment#Two accounts, two Environments]]). Production declares no queue until the upgrades go
live there.

The Stripe webhook endpoint for dev is
`https://billing.cire.<DEV_DOMAIN>/webhook`, on "Your account", subscribed to
the events [[billing#Wiring a consumer]] lists. The host stays outside
Cloudflare Access, as every API Worker's does: Stripe cannot pass Access, and
the dev smoke check expects no Access in front of it.

## Launch order

1. The owner runs the plan sync dry run, then the sync, on each Stripe mode the
   Worker uses.
2. englishstreetventures/osn#2773 binds osn-api's `BILLING` to `BillingErasure`
   across stacks ([[#Consumers]]).
3. englishstreetventures/osn#1177 closes; `BILLING_CHECKOUT_ENABLED` turns on.
   Its list includes filling the DPA cell of this Worker's Stripe row in
   [[subprocessors]], which reads TODO until Stripe's DPA is on file, and, on
   production, the swap to live Stripe values ([[#Production]]). On production
   checkout also stays off until the billing Worker refuses to create a
   customer again under a reference it has forgotten (in `checkout`, and in
   `grant`, `revokeGrant` and `reapplyAll` in `@shared/billing`, each of which
   makes a customer row). Until then, a checkout cire-api allowed just before
   an organisation's deletion can reach the Worker after osn-api's `forget`
   has answered, and make a Stripe customer and a payable session that nothing
   forgets ([[account-deletion-laws#What the proofs and the tests do not show]]).

A musubi dev job re-run from a commit older than the cire stack's billing
Worker would declare the billing Worker in the musubi stack again and adopt
`billing-db-dev` back into its state. The order check refuses such a commit
once a newer musubi run has passed (`scripts/dev-deploy-order.ts`), and both
stacks retain the database, so neither deletes it.

## Retiring the old billing Workers

Two Workers made for the musubi stack run until the owner deletes them:
`billing-api-dev` on `billing.musubi.<DEV_DOMAIN>`, which serves
`billing-db-dev` with the same two secrets and its own `*/15` cron, and the
production placeholder `billing-api-production`, with whatever secrets and
domain (`billing.musubi.social`) the owner gave it. No stack declares either and
the secret inventory names neither, so `secrets:check-live` and the plan guard
never read them: a Stripe key or signing secret left on either is one no check
watches. The owner takes these steps in this order.

**Dev**

1. Wait for the cire stack's dev job to deploy `billing-api-cire-dev` and pass
   its smoke check.
2. In Stripe's test mode, edit the dev endpoint's URL from
   `https://billing.musubi.<DEV_DOMAIN>/webhook` to
   `https://billing.cire.<DEV_DOMAIN>/webhook`. Editing keeps the signing
   secret. Until step 3 both Workers serve `billing-db-dev` with that secret,
   and the webhook's event claim applies each event once, whichever Worker
   receives it, so no delivery is lost.
3. With your own Cloudflare login on the dev account, delete the old Worker.
   **This cannot be undone.** In fish:

   ```fish
   env CLOUDFLARE_ACCOUNT_ID=<dev account id> bunx wrangler delete --name billing-api-dev
   ```

   Then check that the dev zone holds no DNS record for
   `billing.musubi.<DEV_DOMAIN>`.

If the cire stack's dev job fails to create `billing-api-cire-dev` because the
dev account already holds its five cron triggers ([[free-tier-limits]]), do
step 3 first, rerun the job, then do step 2 once it passes. If Wrangler says
`cire-api-dev` still binds the old Worker, confirm: the rerun binds cire-api to
the new one. Deliveries in between fail and Stripe retries them; dev checkout is
off, so none should come.

**Production**

1. Wait for the release's `record-cire-billing` job, which runs once the smoke
   check of `billing.cireweddings.com` passes.
2. If a test-mode endpoint points at `https://billing.musubi.social/webhook`,
   edit its URL to `https://billing.cireweddings.com/webhook`.
3. With your own Cloudflare login on the production account, delete the
   placeholder. **This cannot be undone.** In fish:

   ```fish
   env CLOUDFLARE_ACCOUNT_ID=<production account id> bunx wrangler delete --name billing-api-production
   ```

   Then check that the `musubi.social` zone holds no DNS record for
   `billing.musubi.social`.

## Production

The production cire stack declares `billing-api-cire-production` and
`billing-db-prod`, and adopts both: the owner made both in the production
account, and `PRODUCTION_ADOPTIONS` names them
([[infrastructure-as-code#Production API Workers and storage]]). The Worker is
`BillingApiCire` in stack `cire`, with entrypoints `BillingService` and
`BillingErasure`, on every stage. No production cire-api binds it yet.

- **Vars** as [[#Configuration]] gives them: checkout off, buyers sent back to
  `https://vendor.cireweddings.com` alone.
- **Secrets** stay on the Worker. The stack uploads none and reads none; the
  plan guard refuses a release while either name is missing or while
  `STRIPE_SECRET_KEY`, cire-api's Connect key, is set, and reads names only.
- **Database**: the stack job's migrate step (`--include CireDb --include
  BillingDb`) applies the Worker's migrations to `billing-db-prod`. Alchemy's
  ledger keys each migration by file name and content, so a database already
  built from the same chain finds every one applied and nothing runs
  (`shared/infra/tests/d1/ledger-conversion.test.ts`, B4). An empty database
  with no migration ledger and no table passes the plan guard, which lists it,
  only while that release builds it: while the plan adopts it, or adopts
  `BillingApiCire`, the one Worker that binds it (`boundBy`). So a first
  migrate step that fails, leaving an empty `__alchemy_migrations` and a
  database Alchemy now plans as an update, is built by the next release
  ([[production-deploy#4.1 How a production database is migrated]]).
- **Cron** `*/15 * * * *`, as on dev. The guard refuses the first release while
  the Worker the owner made runs another schedule, since adopting it would
  replace it.
- **Smoke check**: the unsigned `POST https://billing.cireweddings.com/webhook`
  ([[billing-worker#The public route]]); its record job is
  `record-cire-billing`.
- Native traces off, as on every production Worker but the guest site; logs,
  invocation logs and redacted query strings on.

While checkout is off, `billing-db-prod` holds no customer, subscription or
grant row: only `checkout` creates a customer row, and the webhook ignores a
Stripe customer the Worker never made. The cron finds nothing to reconcile or
sweep, and `portal` and `forget` find no customer.

### Test-mode values until the owner swaps them

The Worker holds a test-mode key (`sk_test_`) and the signing secret of a
test-mode Stripe endpoint. No release check reads a value or its shape: the
inventory and the plan guard read secret names, and the smoke check never
reaches Stripe. The Worker reads its key's prefix for one thing: on production
it refuses checkout while the key is not live-mode (`sk_live_` or `rk_live_`),
even with `BILLING_CHECKOUT_ENABLED` on, logging `billing_api: checkout left
off: no live-mode Stripe key outside dev and local` without the key. With checkout off
as well, no buyer reaches Stripe. `catalogue` still answers, from the test-mode
prices, for any product that asks.

The swap is on the launch checklist (englishstreetventures/osn#1177, and
englishstreetventures/osn#2731 for INR) and happens before checkout turns on:

1. Run the plan sync ([[#Plans]]) against billing's account in live mode, with
   a live-mode restricted key limited to Products, Prices and Customer portal:
   the dry run, then `--apply`. Until it has run, the live account holds no
   `vendor_pro_monthly_v1` or `vendor_pro_annual_v1` price, and every checkout
   answers `plan_unavailable`.
2. In Stripe's live mode, on billing's account ("Your account"), create the
   endpoint `https://billing.cireweddings.com/webhook`, subscribed to the ten
   events: `checkout.session.completed`, `checkout.session.expired`,
   `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted`, `customer.subscription.paused`,
   `customer.subscription.resumed`, `customer.subscription.trial_will_end`,
   `invoice.paid` and `invoice.payment_failed`. Copy its signing secret.
3. With your own Cloudflare login on the production account, put the endpoint's
   secret, then the live key, on the Worker. `wrangler secret put` prompts for
   each value without echoing it, so neither reaches fish's history. In fish:

   ```fish
   bunx wrangler secret put STRIPE_BILLING_WEBHOOK_SECRET --name billing-api-cire-production
   bunx wrangler secret put BILLING_STRIPE_SECRET_KEY --name billing-api-cire-production
   ```

   The key is `sk_live_`, or a restricted `rk_live_` with the permissions
   [[billing-worker#Configuration]] lists. Keep your own copy of each:
   Cloudflare never returns a value.
4. Delete the test-mode endpoint that points at `billing.cireweddings.com`: its
   deliveries now fail the signature check, and Stripe retries them for days.
5. `env CLOUDFLARE_ACCOUNT_ID=<production account id> bun run --cwd
   shared/infra secrets:check-live -- --tier production` shows both names on
   `billing-api-cire-production` and no `STRIPE_SECRET_KEY`.

### Restoring `billing-db-prod`

A D1 Time Travel restore undoes every `forget` made after the restore point, and
nothing outside the database records one, so no step applies them again
([[backup-dr]]): osn-api deletes its queued forget once the Worker answers
`ok: true`, so it holds nothing to send again. englishstreetventures/osn#2733
adds the record and its replay; production checkout waits for it.
