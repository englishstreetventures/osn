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
last-reviewed: 2026-12-08
---

# The billing Worker

`@musubi/billing-api` holds every product's Stripe subscriptions in one place:
one Worker, one D1 database, one Stripe key. It runs [[billing|`@shared/billing`]]
with the vendor plans. Products never hold a Stripe billing key or a billing
table; they ask the Worker over a Cloudflare service binding.

| | |
|---|---|
| Worker | `billing-api-dev` on dev, `billing-api-<stage>` on an investigation stage; none on production yet ([[#Production]]) |
| Host | `billing.musubi.<DEV_DOMAIN>` (`hosts.billingApi`) |
| Database | `billing-db-dev`, logical id `BillingDb`, the four `billing_*` tables |
| Stack | `musubi/infra`, logical id `BillingApi` |
| Entry | [`src/entry.ts`](../../musubi/billing-api/src/entry.ts): the handler and `BillingService` |

## The calls

A product binds `BillingService` with `serviceBinding(BILLING_SERVICE)` from
`@shared/infra`. Every call takes the customer reference the product derived
itself; the Worker does no user authentication. The product checks the person
first (OSN sign-in, admin of the organisation).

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
written: while `BILLING_CHECKOUT_ENABLED` is not exactly `true`; for any
currency but AUD or INR; for a return URL off `BILLING_RETURN_ORIGINS`.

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
customer too. The product calls `forget` from its organisation-deletion path
and retries until it answers `ok: true`; it holds no Stripe id and deletes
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

## The public route

`POST /webhook` is the only route; every other path answers 404. It is Stripe's
endpoint for this tier: the package verifies the signature over the unread
body, caps it at 64 KB, answers Connect events 200 `refused_connect`, ignores a
Stripe customer it never made, and stores no payload. The dev smoke check posts
`{}` with no signature and wants 400 `invalid_signature`, which the Worker gives
only once it holds its secrets and database.

A Worker missing its database, either secret or its return origins builds
nothing: the webhook answers 503, so Stripe retries until the secret is set, and
every binding call answers `unavailable`.

## Configuration

| Name | Kind | Value on dev |
|---|---|---|
| `BILLING_STRIPE_SECRET_KEY` | secret, `dev` Environment | a test-mode key, `sk_test_` or `rk_test_`; the stack refuses any other. A restricted key needs Customers: write, since `forget` deletes the Stripe customer |
| `STRIPE_BILLING_WEBHOOK_SECRET` | secret, `dev` Environment | the signing secret of the Stripe endpoint below, `whsec_` |
| `BILLING_CHECKOUT_ENABLED` | var | `"false"` until the launch checklist (englishstreetventures/osn#1177) turns it on |
| `BILLING_RETURN_ORIGINS` | var | Cire's vendor portal origin, `https://vendor.cire.<DEV_DOMAIN>` |
| `BILLING_PORTAL_CONFIGURATION` | var, unset | the portal configuration id the plan sync prints; Stripe's default while unset |
| `OSN_ENV` | var | `dev` |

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
logs it and leaves the rest to the next run. Production, on Workers Paid's
1,000, can take larger limits once it runs the Worker.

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
   [[subprocessors]], which reads TODO until Stripe's DPA is on file.

## Production

No production stack declares the Worker. Before one does, the owner:

1. Creates the Worker `billing-api-production` and the database
   `billing-db-prod` in the production account.
2. Sets `BILLING_STRIPE_SECRET_KEY` and `STRIPE_BILLING_WEBHOOK_SECRET` on the
   Worker (`wrangler secret put <name> --name billing-api-production`), the
   second from a live-mode endpoint at `https://billing.musubi.social/webhook`.
3. Has a follow-up pull request declare both in the production musubi stack,
   adopt them (`PRODUCTION_ADOPTIONS`, the plan guard's resource kinds), give the
   inventory's production row its script name and secrets, and add the
   production surface and smoke target.

That pull request also adds `billing-db-prod` to [[backup-dr]]'s production
databases. A D1 Time Travel restore undoes every `forget` made after the restore
point, and nothing outside the database records one, so it says how a restore
applies them again.
