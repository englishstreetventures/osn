---
title: "@shared/billing-worker — the billing Worker"
aliases:
  - billing Worker
tags:
  - shared
  - billing
  - stripe
  - worker
status: current
packages:
  - "@shared/billing-worker"
related:
  - "[[billing]]"
  - "[[cire-billing]]"
  - "[[cire-vendor-billing]]"
  - "[[account-deletion]]"
  - "[[free-tier-limits]]"
  - "[[metrics]]"
  - "[[infrastructure-as-code]]"
last-reviewed: 2026-12-10
---

# The billing Worker

`@shared/billing-worker` is a Worker that holds a product's Stripe
subscriptions in one place: one Worker, one D1 database, one Stripe key. It
runs [[billing|`@shared/billing`]] with a catalogue the deploying product
supplies. Products never hold a Stripe billing key or a billing table; they ask
the Worker over a Cloudflare service binding.

The package holds no plan. A product deploys it from a package of its own,
which holds the catalogue and the Worker's entry module. One deployment exists:
Cire's, `billing-api-cire`, in the cire stack ([[cire-billing]]).

| | |
|---|---|
| Factory | `createBillingWorker(catalogue)` in [`src/index.ts`](../../shared/billing-worker/src/index.ts): the fetch and cron handler, and the service functions the entrypoints call |
| Entrypoints | `billingEntrypoints(worker)` in [`src/entrypoints.ts`](../../shared/billing-worker/src/entrypoints.ts): `BillingService`, every call, and `BillingErasure`, `forget` alone |
| Catalogue | `BillingCatalogue` in [`src/catalogue.ts`](../../shared/billing-worker/src/catalogue.ts): `serviceName`, `plans`, `currencies`, `tax`, and `products`, which the factory hands to `createBilling` as they are. `createBilling` refuses a product while no purchase hook (`hooks.onPurchaseChanges`) is given, and the factory gives none, so a catalogue with a product builds no Worker |
| Database | the four `billing_*` tables, migrated from [`migrations/`](../../shared/billing-worker/migrations) |
| Calls | [`src/service.ts`](../../shared/billing-worker/src/service.ts), generic over the catalogue's plan and feature ids |

A product's entry module builds the Worker once, extends both entrypoint
classes under the names the stack binds, and default-exports the handler;
[`cire/billing/src/entry.ts`](../../cire/billing/src/entry.ts) is the one there
is. The entry module stays apart from `src/index.ts` because
`src/entrypoints.ts` imports `cloudflare:workers`, which exists only on workerd.
The package's tests import `index.ts` and `service.ts` with a test catalogue
(`tests/support/catalogue.ts`), and alias `cloudflare:workers` to a stub. A
second catalogue there, unlike Cire's in its currency, tax settings and service
name, checks that the factory reads each input: `tests/index.test.ts`, and
`tests/d1/index.test.ts` for the checkout that reaches Stripe.

## The calls

A product binds `BillingService`; osn-api binds `BillingErasure`, which serves
`forget` and nothing else ([[cire-billing#Consumers]]). Every call takes the
customer reference the caller derived itself; the Worker does no user
authentication. The product checks the person first (OSN sign-in, admin of the
organisation).

| Call | Reads or writes | Answers |
|---|---|---|
| `check(ref, feature)` | D1 only | `{ allowed, reason, status, until }`, `until` in epoch ms |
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
customer to free for them. Where "free" would cost a paying customer something
else, the product decides; Cire's enquiry routing treats it as a subscriber
([[cire-vendor-billing]]).

Every call that takes a reference decodes it first, so a malformed one is
refused before any read. `checkout` then refuses, before Stripe is called and
before any row is written: while `BILLING_CHECKOUT_ENABLED` is not exactly
`true`, or while the Worker runs with `OSN_ENV=production` and a key that is not
live-mode (`sk_live_` or `rk_live_`): a test-mode key there would let Stripe's
test cards buy a paid plan, and any other value fails closed; for a currency
the catalogue's `currencies` does not list; for a return URL off
`BILLING_RETURN_ORIGINS`.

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
customer too. osn-api queues a `forget` for every organisation it deletes;
once englishstreetventures/osn#2773 binds its `BILLING`, it calls `forget` and
calls again until it answers `ok: true`, and until then each forget stays
queued ([[account-deletion#Organisation billing]]). It holds no Stripe id and
deletes nothing at Stripe itself.

## Customer references

`<issuer>:<organisation id>`, such as `https://id.musubi.social:org_123`. The
issuer is the OSN network's issuer origin, so two networks' organisations stay
apart in one database. A reference splits at its last `:`; the issuer must be a
bare `http` or `https` origin, and the organisation id is non-empty with no `:`
and no padding ([`src/refs.ts`](../../shared/billing-worker/src/refs.ts)).

## The public route

`POST /webhook` is the only route; every other path answers 404. It is Stripe's
endpoint for the deployment: the package verifies the signature over the unread
body, caps it at 64 KB, answers Connect events 200 `refused_connect`, ignores a
Stripe customer it never made, and stores no payload. The smoke check on each
tier posts `{}` with no signature and wants 400 `invalid_signature`, which the
Worker gives only once it holds its secrets and database; it reads no D1 row and
calls no Stripe API, so it passes whichever key the Worker holds.

A Worker missing its database, either secret or its return origins builds
nothing: the webhook answers 503, so Stripe retries until the secret is set, and
every binding call answers `unavailable`.

## Configuration

What the Worker reads (`Env` in `src/index.ts`). Each deployment's values are on
its own page ([[cire-billing#Configuration]]).

| Name | Kind | What it is |
|---|---|---|
| `DB` | D1 binding | the Worker's own database |
| `BILLING_STRIPE_SECRET_KEY` | secret | the Worker's own Stripe key, `sk_` or a restricted `rk_`. A restricted key needs Checkout Sessions: write, Customer portal: write, Customers: write (`forget` deletes the Stripe customer), and Prices, Subscriptions and Invoices: read, the calls in [`provider.ts`](../../shared/billing/src/stripe/provider.ts). Once the Worker sells products it also needs Refunds: write, and PaymentIntents and Charges: read ([[billing#Products and purchases]]) |
| `STRIPE_BILLING_WEBHOOK_SECRET` | secret | the signing secret of the deployment's Stripe endpoint, `whsec_` |
| `BILLING_CHECKOUT_ENABLED` | var | `"true"` turns checkout on; any other value leaves it off |
| `BILLING_RETURN_ORIGINS` | var | comma-separated origins Checkout and the portal may send a buyer back to |
| `BILLING_PORTAL_CONFIGURATION` | var, optional | the portal configuration id the plan sync prints; Stripe's default while unset |
| `OSN_ENV` | var | `production` turns on the live-mode key check above |

Billing's key is its own, never cire-api's `STRIPE_SECRET_KEY`: cire-api's
moves money on connected accounts, which `@shared/billing` never handles, and
the secret inventory forbids that name on the Worker.

## Cron

`*/15 * * * *`, as each deployment declares it: reconcile, then sweep, then
prune webhook event claims older than 30 days
([`src/cron.ts`](../../shared/billing-worker/src/cron.ts)). Each step runs
whatever the one before it did, and logs and counts its own failure. The limits
fit one Workers Free invocation, 50 D1 queries, from the per-row costs in
[[billing#Cron costs]]: reconcile 2 rows (at most 9 queries each, plus its
selection), sweep 3 (4 each, plus its listing), prune 100 claims in one query.
That is **33 queries** at most, and **49** when both reconciled customers' leases
are busy through every poll. A webhook write that lands on a customer while its
row decides adds 5 for a second pass; a query past the 50th fails, and that step
logs it and leaves the rest to the next run. Production runs the same limits;
on Workers Paid's 1,000 queries it could take larger ones.

*Measured 2026-12-05 — `bunx --bun vitest run tests/cron.test.ts` in `shared/billing-worker`, which counts every statement on a database that fills each limit, with no lease busy, one and two.*

## Observability

The catalogue's `serviceName` goes into the Worker's observability config, whose
tier and level alone its logger reads; Workers Logs and Cloudflare's traces name
the script (`billing-api-cire-dev`, `billing-api-cire-production`), which tells
deployments apart.
Spans `billing_api.<call>` for each binding call and `billing_api.cron` with
one child per step. Metrics `osn.billing_worker.calls` (`method`, `outcome`) and
`osn.billing_worker.cron.steps` (`step`, `outcome`), [[metrics]]. Refusals a
buyer's own state explains (`already_subscribed`, `checkout_in_flight`,
`no_billing_customer`) log at info; every other refusal and failure logs an
error naming the call and the error's tag, never the reference. The package
logs and counts its own webhook outcomes ([[billing#Observability]]).
