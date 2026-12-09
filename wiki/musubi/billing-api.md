---
title: "@musubi/billing-api — the billing Worker"
aliases:
  - billing-api
  - billing Worker
tags:
  - musubi
  - billing
  - stripe
  - worker
status: current
packages:
  - "@musubi/billing-api"
related:
  - "[[billing]]"
  - "[[dev-environment]]"
  - "[[free-tier-limits]]"
  - "[[data-map]]"
  - "[[retention]]"
  - "[[subprocessors]]"
  - "[[metrics]]"
  - "[[cire-vendors]]"
  - "[[cire-vendor-billing]]"
  - "[[backup-dr]]"
  - "[[production-deploy]]"
last-reviewed: 2026-12-09
---

# The billing Worker

`@musubi/billing-api` holds every product's Stripe subscriptions in one place:
one Worker, one D1 database, one Stripe key. It runs [[billing|`@shared/billing`]]
with the vendor plans. Products never hold a Stripe billing key or a billing
table; they ask the Worker over a Cloudflare service binding.

| | |
|---|---|
| Worker | `billing-api-dev` on dev, `billing-api-<stage>` on an investigation stage, `billing-api-production` on production ([[#Production]]) |
| Host | `billing.musubi.<DEV_DOMAIN>` on dev, `billing.musubi.social` on production (`hosts.billingApi`) |
| Database | `billing-db-dev`, `billing-db-prod` on production; logical id `BillingDb`, the four `billing_*` tables |
| Stack | `musubi/infra`, logical id `BillingApi` on every stage |
| Entry | [`src/entry.ts`](../../musubi/billing-api/src/entry.ts): the handler, `BillingService`, and `BillingErasure`, which serves `forget` alone |

`src/entry.ts` stays apart from `src/index.ts` because it imports `cloudflare:workers`, which exists only on workerd. Tests import `index.ts` and `service.ts`; the `BillingService` class only forwards to `service.ts`. `BillingService` is the entrypoint name every product binds to.

## The calls

A product binds `BillingService` with `serviceBinding(BILLING_SERVICE)` from
`@shared/infra`. osn-api binds `BillingErasure`, which serves `forget` and
nothing else ([[#Consumers]]). Every call takes the customer reference the
caller derived itself; the Worker does no user authentication. The product
checks the person first (OSN sign-in, admin of the organisation).

| Call | Reads or writes | Answers |
|---|---|---|
| `check(ref, "vendor_pro")` | D1 only | `{ allowed, reason, status, until }`, `until` in epoch ms |
| `status(ref)` | D1 only | the package's `BillingStatus` |
| `checkout({ ref, plan, currency, successUrl, cancelUrl })` | D1 and Stripe | `{ url, reused }` |
| `portal({ ref, returnUrl })` | D1 and Stripe | `{ url }` |
| `catalogue()` | Stripe, cached five minutes per isolate | `{ plans }` with amounts as Stripe holds them |
| `forget(ref)` | Stripe, then D1 | `{ forgotten }`, false when the Worker held nothing for `ref`. See [[#Erasure]] |

Every call answers `{ ok: true, ... }` or `{ ok: false, error }` and never
throws. `error` is one of `invalid_ref`, `unknown_feature`, `unknown_plan`,
`checkout_disabled`, `currency_refused`, `return_url_refused`,
`already_subscribed`, `checkout_in_flight`, `plan_unavailable`,
`no_billing_customer` and `unavailable`. A product never opens paid tools on
`unavailable`, or on a binding call that fails outright: an outage drops a
vendor to free for them. Where "free" would cost a paying vendor something
else, the product decides; Cire's enquiry routing treats it as a subscriber
([[#Consumers]]).

Every call that takes a reference decodes it first, so a malformed one is
refused before any read. `checkout` then refuses, before Stripe is called and before any row is
written: while `BILLING_CHECKOUT_ENABLED` is not exactly `true`, or while the
Worker runs with `OSN_ENV=production` and a key that is not live-mode (`sk_live_`
or `rk_live_`): a test-mode key there would let Stripe's test cards buy a paid
plan, and any other value fails closed; for any currency but AUD or INR; for a
return URL off `BILLING_RETURN_ORIGINS`.

## Consumers

**Cire.** cire-api binds `BillingService` as `BILLING` on dev and on every
investigation stage (`cireDeclaration` in
[`cire/infra/src/declaration.ts`](../../cire/infra/src/declaration.ts)); no
production cire stack binds it. The binding names the Worker by its logical id
in the musubi stack, so a cire plan on a stage the musubi stack has not
deployed fails: an investigation stage of cire needs musubi deployed on the
same stage first, and the dev binding needs the musubi dev stack to have
deployed `BillingApi`. cire-api builds each reference from its
`OSN_ISSUER_URL`'s origin and a listing's `owner_org_id`, calls `check`,
`status`, `checkout`, `portal` and `catalogue`, and bounds each call at
3 seconds. It does not call `forget`. What it does with the answers — the
vendor billing routes and the enquiry gate — is in
[[cire-vendor-billing]].

**OSN.** osn-api binds `BillingErasure` as `BILLING` on dev and on production,
in the musubi stack itself (`BILLING_ERASURE` in
[`shared/infra/src/service-binding.ts`](../../shared/infra/src/service-binding.ts)),
and calls `forget` alone, for each organisation it deletes
([[account-deletion#Organisation billing]]). It builds the reference the way
cire-api does, from its own `OSN_ISSUER_URL`'s origin, which must be the one
cire-api reads, and bounds each call at 10 seconds.

## Erasure

`forget(ref)` finishes the erasure on both sides, since only this Worker holds
billing's Stripe key. Under the customer's access lease it deletes the Stripe
customer (`DELETE /v1/customers/{id}`), which ends its subscriptions at once,
and only then deletes the organisation's customer row, subscriptions and grants
in one D1 batch ([[billing#Wiring a consumer]]). A customer Stripe does not
hold counts as deleted. When Stripe fails, `forget` answers `unavailable` and
every row stays, so the product's retry finds the Stripe customer again and
finishes. A checkout that records a Stripe customer while the erasure runs
makes the batch delete nothing, and the erasure goes round to delete that
customer too. osn-api calls `forget` for every organisation it deletes and
calls again until it answers `ok: true`
([[account-deletion#Organisation billing]]); it holds no Stripe id and deletes
nothing at Stripe itself.

## Customer references

`<issuer>:<organisation id>`, such as `https://id.musubi.social:org_123`. The
issuer is the OSN network's issuer origin, so two networks' organisations stay
apart in one database. A reference splits at its last `:`; the issuer must be a
bare `http` or `https` origin, and the organisation id is non-empty with no `:`
and no padding ([`src/refs.ts`](../../musubi/billing-api/src/refs.ts)).

## Plans

Two plans in one group, `vendor`, both granting `vendor_pro`, each with a
30-day trial, tax-exclusive, AUD by default
([`src/plans.ts`](../../musubi/billing-api/src/plans.ts)):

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
read -s -x -P "Stripe key: " STRIPE_SECRET_KEY; and bun run --cwd shared/billing sync-plans -- --plans ../../musubi/billing-api/src/plans.ts; set -e STRIPE_SECRET_KEY
```

Without `--apply` it is a dry run and changes nothing; the owner runs it.

Plan amounts reach Stripe only through this sync. At run time Stripe holds the truth, and `checkout` names a price by its lookup key. A changed amount takes a new versioned lookup key (`_v2`, as `src/plans.ts` asks). A plan id names its Stripe product, `billing_<id>`, so a plan id never changes once synced.

## The public route

`POST /webhook` is the only route; every other path answers 404. It is Stripe's
endpoint for this tier: the package verifies the signature over the unread
body, caps it at 64 KB, answers Connect events 200 `refused_connect`, ignores a
Stripe customer it never made, and stores no payload. The smoke check on each
tier posts `{}` with no signature and wants 400 `invalid_signature`, which the
Worker gives only once it holds its secrets and database; it reads no D1 row and
calls no Stripe API, so it passes whichever key the Worker holds.

A Worker missing its database, either secret or its return origins builds
nothing: the webhook answers 503, so Stripe retries until the secret is set, and
every binding call answers `unavailable`.

## Configuration

| Name | Kind | Value on dev | Value on production |
|---|---|---|---|
| `BILLING_STRIPE_SECRET_KEY` | secret | in the `dev` Environment, which the stack uploads: a test-mode key, `sk_test_` or `rk_test_`; the stack refuses any other. A restricted key needs Checkout Sessions: write, Customer portal: write, Customers: write (`forget` deletes the Stripe customer), and Prices, Subscriptions and Invoices: read, the calls in [`provider.ts`](../../shared/billing/src/stripe/provider.ts). Once the Worker sells products it also needs Refunds: write, and PaymentIntents and Charges: read ([[billing#Products and purchases]]) | on the Worker alone, set by the owner; no rule reads its value. A test-mode key until the swap in [[#Test-mode values until the owner swaps them]] |
| `STRIPE_BILLING_WEBHOOK_SECRET` | secret | in the `dev` Environment: the signing secret of the Stripe endpoint below, `whsec_` | on the Worker alone: a test-mode endpoint's signing secret until the swap |
| `BILLING_CHECKOUT_ENABLED` | var | `"false"` until the launch checklist (englishstreetventures/osn#1177) turns it on | `"false"`, the same |
| `BILLING_RETURN_ORIGINS` | var | Cire's vendor portal origin, `https://vendor.cire.<DEV_DOMAIN>` | `https://vendor.cireweddings.com` |
| `BILLING_PORTAL_CONFIGURATION` | var, unset | the portal configuration id the plan sync prints; Stripe's default while unset | unset |
| `OSN_ENV` | var | `dev` | `production` |

The Stripe webhook endpoint for dev is
`https://billing.musubi.<DEV_DOMAIN>/webhook`, on "Your account", subscribed to
the events [[billing#Wiring a consumer]] lists. Billing's key is its own, never
cire-api's `STRIPE_SECRET_KEY`: cire-api's moves money on connected accounts,
which `@shared/billing` never handles, and the inventory forbids that name on
this Worker.

## Cron

`*/15 * * * *`: reconcile, then sweep, then prune webhook event claims older
than 30 days ([`src/cron.ts`](../../musubi/billing-api/src/cron.ts)). Each step
runs whatever the one before it did, and logs and counts its own failure. The
limits fit one Workers Free invocation, 50 D1 queries, from the per-row costs in
[[billing#Cron costs]]: reconcile 2 rows (at most 9 queries each, plus its
selection), sweep 3 (4 each, plus its listing), prune 100 claims in one query.
That is **33 queries** at most, and **49** when both reconciled customers' leases
are busy through every poll. A webhook write that lands on a customer while its
row decides adds 5 for a second pass; a query past the 50th fails, and that step
logs it and leaves the rest to the next run. Production runs the same limits;
on Workers Paid's 1,000 queries it could take larger ones.

*Measured 2026-12-05 — `bunx --bun vitest run tests/cron.test.ts` in `musubi/billing-api`, which counts every statement on a database that fills each limit, with no lease busy, one and two.*

## Observability

Spans `billing_api.<call>` for each binding call and `billing_api.cron` with one
child per step. Metrics `musubi.billing_api.calls` (`method`, `outcome`) and
`musubi.billing_api.cron.steps` (`step`, `outcome`), [[metrics]]. Refusals a
buyer's own state explains (`already_subscribed`, `checkout_in_flight`,
`no_billing_customer`) log at info; every other refusal and failure logs an
error naming the call and the error's tag, never the reference. The package
logs and counts its own webhook outcomes ([[billing#Observability]]).

## Launch order

1. Before the merge, the owner creates the Stripe test-mode endpoint above and
   puts both secrets in the `dev` Environment. Without them the musubi dev
   deploy stops at its secret check, osn-api's included.
2. The merge: the dev stack creates `billing-db-dev` and `billing-api-dev`.
3. The owner runs the plan sync dry run, then the sync.
4. englishstreetventures/osn#1175 binds Cire's API to `BillingService` and adds
   the first flow over it.
5. englishstreetventures/osn#1177 closes; `BILLING_CHECKOUT_ENABLED` turns on.
   Its list includes filling the DPA cell of this Worker's Stripe row in
   [[subprocessors]], which reads TODO until Stripe's DPA is on file, and, on
   production, the swap to live Stripe values ([[#Production]]). On production
   checkout also stays off until this Worker refuses to create a customer again
   under a reference it has forgotten (in `checkout`, and in `grant`,
   `revokeGrant` and `reapplyAll` in `@shared/billing`, each of which makes a
   customer row). Until then, a checkout cire-api allowed just before an
   organisation's deletion can reach the Worker after osn-api's `forget` has
   answered, and make a Stripe customer and a payable session that nothing
   forgets ([[account-deletion-laws#What the proofs and the tests do not show]]).

## Production

The production musubi stack declares `billing-api-production` and
`billing-db-prod`, and adopts both: the owner made them, empty, in the
production account, and `PRODUCTION_ADOPTIONS` names them
([[infrastructure-as-code#Production API Workers and storage]]). The Worker is
`BillingApi` in stack `musubi`, with entrypoint `BillingService`, on every
stage: the id `BILLING_SERVICE` names, so a product's production stack binds it
with the same `serviceBinding(BILLING_SERVICE)` it uses on dev. osn-api's
`BILLING` binds its other entrypoint, `BillingErasure`, from inside the same
stack, which deploys `BillingApi` before osn-api. That binding
resolves from the musubi stack's production state, which the deploy writes, so
a product's production stack cannot bind the Worker before a release has
deployed it; until then its plan stops. It does not wait for the
`record-billing-api` job: a deploy whose smoke check fails rolls the Worker back
and keeps its state, so a product's release that follows binds the placeholder
the owner made, which serves no `BillingService`, until a release ships billing
again.

- **Vars** as [[#Configuration]] gives them: checkout off, buyers sent back to
  `https://vendor.cireweddings.com` alone.
- **Secrets** stay on the Worker. The stack uploads none and reads none; the
  plan guard refuses a release while either name is missing or while
  `STRIPE_SECRET_KEY`, cire-api's Connect key, is set, and reads names only.
- **Database**: the stack job's migrate step (`--include OsnDb --include
  BillingDb`) builds `billing-db-prod` from the Worker's migrations. The first
  release finds no migration ledger and no table, which the plan guard passes,
  and lists, only while that release builds the database: while the plan adopts
  it, or adopts `BillingApi`, the one Worker that binds it (`boundBy`). So a
  first migrate step that fails, leaving an empty `__alchemy_migrations` and a
  database Alchemy now plans as an update, is built by the next release, since
  the deploy that would put `BillingApi` in state never ran
  ([[production-deploy#4.1 How a production database is migrated]]).
- **Cron** `*/15 * * * *`, as on dev. The guard refuses the first release while
  the Worker the owner made runs another schedule, since adopting it would
  replace it.
- **Smoke check**: the unsigned `POST https://billing.musubi.social/webhook`
  above; its record job is `record-billing-api`.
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
off: no live-mode Stripe key on production` without the key. With checkout off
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
   endpoint `https://billing.musubi.social/webhook`, subscribed to the ten
   events: `checkout.session.completed`, `checkout.session.expired`,
   `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted`, `customer.subscription.paused`,
   `customer.subscription.resumed`, `customer.subscription.trial_will_end`,
   `invoice.paid` and `invoice.payment_failed`. Copy its signing secret.
3. With your own Cloudflare login on the production account, put the endpoint's
   secret, then the live key, on the Worker. `wrangler secret put` prompts for
   each value without echoing it, so neither reaches fish's history. In fish:

   ```fish
   cd musubi/billing-api
   bunx wrangler secret put STRIPE_BILLING_WEBHOOK_SECRET --name billing-api-production
   bunx wrangler secret put BILLING_STRIPE_SECRET_KEY --name billing-api-production
   ```

   The key is `sk_live_`, or a restricted `rk_live_` with the permissions
   [[#Configuration]] lists. Keep your own copy of each: Cloudflare never
   returns a value.
4. Delete the test-mode endpoint that points at `billing.musubi.social`: its
   deliveries now fail the signature check, and Stripe retries them for days.
5. `env CLOUDFLARE_ACCOUNT_ID=<production account id> bun run --cwd
   shared/infra secrets:check-live -- --tier production` shows both names on
   `billing-api-production` and no `STRIPE_SECRET_KEY`.

### Restoring `billing-db-prod`

A D1 Time Travel restore undoes every `forget` made after the restore point, and
nothing outside the database records one, so no step applies them again
([[backup-dr]]): osn-api deletes its queued forget once the Worker answers
`ok: true`, so it holds nothing to send again. englishstreetventures/osn#2733
adds the record and its replay; production checkout waits for it.
