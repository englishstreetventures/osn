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
  - "[[testing-patterns]]"
last-reviewed: 2026-12-23
---

# The billing Worker

`@shared/billing-worker` is a Worker that holds a product's Stripe
subscriptions, and its one-off purchases, in one place: one Worker, one D1
database, one Stripe key. It runs [[billing|`@shared/billing`]] with a
catalogue the deploying product supplies. Products never hold a Stripe billing
key or a billing table; they ask the Worker over a Cloudflare service binding.

The package holds no plan. A product deploys it from a package of its own,
which holds the catalogue and the Worker's entry module. One deployment exists:
Cire's, `billing-api-cire`, in the cire stack ([[cire-billing]]).

| | |
|---|---|
| Factory | `createBillingWorker(catalogue)` in [`src/index.ts`](../../shared/billing-worker/src/index.ts): the fetch, cron and queue handler, and the service functions the entrypoints call |
| Entrypoints | `billingEntrypoints(worker)` in [`src/entrypoints.ts`](../../shared/billing-worker/src/entrypoints.ts): `BillingService`, every call, and `BillingErasure`, `forget` alone |
| Catalogue | `BillingCatalogue` in [`src/catalogue.ts`](../../shared/billing-worker/src/catalogue.ts): `serviceName`, `plans`, `currencies`, `tax`, and `purchases`, the one consumer the Worker sells to and its products, built from the purchase return origins ([[#Purchases]]) |
| Database | the five `billing_*` tables, `billing_purchases` among them, migrated from [`migrations/`](../../shared/billing-worker/migrations) |
| Calls | [`src/service.ts`](../../shared/billing-worker/src/service.ts), generic over the catalogue's plan, feature and product ids |
| Queues | [`src/purchase-queue.ts`](../../shared/billing-worker/src/purchase-queue.ts): the hook that sends each purchase change to the consumer's queue, and the tick that runs the purchase cron ([[#The tick]]) |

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
| `status(ref)` | D1 only | the package's `BillingStatus`, each time as ISO text with milliseconds (`2026-12-15T00:00:00.000Z`) |
| `checkout({ ref, plan, currency, successUrl, cancelUrl })` | D1 and Stripe | `{ url, reused }` |
| `portal({ ref, returnUrl })` | D1 and Stripe | `{ url }` |
| `catalogue()` | Stripe, cached five minutes per isolate | `{ plans }` with amounts as Stripe holds them |
| `forget(ref)` | Stripe, then D1 | `{ forgotten }`, false when the Worker held nothing for `ref`. See [[#Erasure]] |
| `purchase({ reference, product, successUrl, cancelUrl, replaces? })` | D1 and Stripe | `{ url, reused, sessionId, expiresAt }`: `sessionId` is the Stripe Checkout session's id, `expiresAt` in epoch ms |
| `products()` | Stripe, for the prices its five-minute cache lacks | `{ products }`: each product's id, name, currency, `unitAmount` in minor units, and `available`, false with a null amount where `purchase` would refuse its price or the price names no amount |
| `purchaseStatus({ reference })` | D1 only | the purchase's product, status, acknowledged status, currency, amounts and `expiresAt` in epoch ms |
| `completePurchase({ reference })` | D1 only | `{ status: "completed" }` |
| `refundPurchase({ reference })` | D1, then Stripe | `{ status }`: `refunding`, `refunded`, `refund_failed` or `refunded_by_person` |
| `acknowledgePurchase({ reference, status })` | D1 only | `{ status, acknowledged }` |

Every call answers `{ ok: true, ... }` or `{ ok: false, error }` and never
throws. `error` is one of `invalid_ref`, `unknown_feature`, `unknown_plan`,
`checkout_disabled`, `currency_refused`, `return_url_refused`,
`already_subscribed`, `checkout_in_flight`, `plan_unavailable`,
`no_billing_customer` and `unavailable`; a purchase call adds those in
[[#Purchases]]. A product never opens paid tools on
`unavailable`, or on a binding call that fails outright: an outage drops a
customer to free for them. Where "free" would cost a paying customer something
else, the product decides; Cire's enquiry routing treats it as a subscriber
([[cire-vendor-billing]]).

Every call that takes a reference decodes it first, so a malformed one is
refused before any read. `checkout` then refuses, before Stripe is called and
before any row is written: while `BILLING_CHECKOUT_ENABLED` is not exactly
`true`, or while the key is not live-mode (`sk_live_` or `rk_live_`) and
`OSN_ENV` is neither `dev` nor `local`: a test-mode key on production would let
Stripe's test cards buy a paid plan, so a missing or misspelt `OSN_ENV` turns
checkout off rather than skipping the check. It logs
`billing_api: checkout left off: no live-mode Stripe key outside dev and local`
at error once per isolate. Then for a currency
the catalogue's `currencies` does not list; for a return URL off
`BILLING_RETURN_ORIGINS`.

## Purchases

A catalogue that sells one-off products names one consumer in `purchases`,
and every purchase call acts for that consumer alone, whatever its input
holds: Cire's Worker sells to `cire` ([[cire-billing#Products]]). The package
does the work ([[billing#Products and purchases]]); `forgetPurchase` is not
served over the binding, and `BillingErasure` serves no purchase call.

The Worker sells only when the catalogue has products, `BILLING_EVENTS` and
`BILLING_TICK` are both bound and `BILLING_PURCHASE_RETURN_ORIGINS` names at
least one origin: without the tick queue no purchases run would retry a refund
or send a change again. Missing any, it logs
`billing_api: purchases off; selling nothing` once per isolate at info, with
`events`, `tick` and `returnOrigins` saying which, and builds without products:
every purchase call answers `purchases_off`, the cron and queue read no
purchase, and the vendor calls run as before. A product that fails to build,
such as one whose return origin is not `https`, one that names another
consumer, or one `createBilling` refuses (a lookup key a plan already uses), is
dropped the same way, logged at error as `billing_api: products refused;
selling nothing`; checkout, status and the webhook keep working.

Selling nothing, the webhook still reads `billing_purchases` once for each
purchase event, by its Checkout session or payment intent. No row there: 200
`ignored`, which is what production's empty table answers to a vendor
subscription's `charge.refunded`. A row there: 500 `selling_off` before any
claim, so Stripe delivers it again while it keeps retrying. Answering 200
would lose a person's refund or a bank return on a purchase already settled,
since the tick's run reads back only `open`, `refunding` and `refund_failed`
purchases ([[billing#The webhook]]).

Stripe retries for up to three days in live mode, and three times over a few
hours on a test key, which is all dev holds
([Stripe webhook retries](https://docs.stripe.com/webhooks#retries) —
re-verify). An event still refused when Stripe stops is lost. Each refusal
logs `billing: a purchase event arrived with no products configured; Stripe
will redeliver` at error and counts `selling_off` on the webhook metric. Once
the Worker sells again:

1. In the Stripe Dashboard for billing's account, list the events whose
   delivery to the Worker's endpoint failed since selling stopped (the API
   form is `GET /v1/events?delivery_success=false`).
2. Resend each `checkout.session.*`, `charge.refunded` and `refund.failed`
   event among them. The webhook applies each once and answers a repeat
   `duplicate`.

Each purchase call checks, in this order: the Worker sells (`purchases_off`);
`reference`, and `replaces` when given, match `^[A-Za-z0-9_-]{1,128}$`
(`invalid_reference`); for `acknowledgePurchase`, `status` is a purchase
status (`invalid_status`). `purchase` then refuses with `purchase_disabled`
while `BILLING_PURCHASE_ENABLED` is not exactly `true`, or with a key that is
not live-mode while `OSN_ENV` is neither `dev` nor `local`, as checkout does.
`products` refuses as `purchase` does, so a consumer never lists what it could
not sell. All of
these answer before Stripe or D1. The other purchase calls answer whatever
the flag says, so a purchase made while it was on can still be refunded and
acknowledged.

The package's own refusals map to `unknown_product`, `product_unavailable`,
`reference_used`, `retry_changed`, `purchase_unsettled`,
`purchase_not_found`, `purchase_state_refused`, `acknowledgement_refused` and
`return_url_refused`; a Stripe or D1 failure answers `unavailable`.

Each change goes to `BILLING_EVENTS` as `{ reference, status }` and nothing
else, at most 100 messages to a `sendBatch`. A send that throws fails the
package's hook, which never fails the call or the webhook: the purchase waits
unacknowledged, and the tick's run sends it again. The consumer must accept a
change it has seen before, and calls `acknowledgePurchase` once it has acted.
Cire's does both in its settle
([[cire-upgrades#Settling a purchase the billing Worker holds]]).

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
| `BILLING_PURCHASE_ENABLED` | var, optional | `"true"` turns `purchase` on; any other value, or none, leaves it off |
| `BILLING_PURCHASE_RETURN_ORIGINS` | var, optional | comma-separated origins a purchase may send a buyer back to; none sells nothing |
| `BILLING_EVENTS` | queue producer, optional | the consumer's queue, which each purchase change goes to; unbound sells nothing |
| `BILLING_TICK` | queue producer, optional | the queue the cron drops a tick on; the Worker consumes it ([[#The tick]]); unbound sells nothing |
| `OSN_ENV` | var | the tier. Only `dev` and `local` let checkout or `purchase` turn on with a test-mode key; any other value, or none, needs a live-mode one |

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

A Worker that sells adds a fourth step, `tick`, which sends no query.

## The tick

The purchase cron (`reconcilePurchases`) does not fit beside the three steps
in one invocation's 50 queries, so it runs in an invocation of its own. After
prune, the cron sends `{ kind: "tick", at }`, `at` its scheduled time in epoch
ms, to `BILLING_TICK`, when the Worker sells and the queue is bound. The
Worker consumes that queue: a batch holding at least one tick runs
`reconcilePurchases` once, with `PURCHASE_LIMITS` of 12 due purchases checked
and 20 waiting changes sent again. The run reads the clock when it starts,
which drifts a little past the cron's schedule from one tick to the next, so
the Worker builds billing with each purchase gap a minute short of the ticks
(`PURCHASE_TUNING`): a change waits 14 minutes before it is sent again in its
first two hours and 5 hours 59 minutes after that, and an open page or a refund
59 minutes before it is checked again. Each therefore falls due by the next
tick, every 15 minutes, every hour or every six hours, rather than one tick
later. Every message is acked whatever the run
does, so a failed run costs no queue read and the next tick runs it again. A
batch holding no tick is acked and logged at error. A failed tick send logs at
error and counts `tick` `error`; the three steps before it have run.

At its limits the run makes **26 D1 statements**, **36 Stripe calls** and
**13 queue sends**: one claim of due purchases, at most two writes for each
of the 12, one claim of waiting changes, at most three Stripe calls and one
send for each of the 12, and one send for the 20. That is inside Workers
Free's 50 queries and 50 external subrequests, and the sends count against
the separate 1,000 calls to Cloudflare services. What the queues cost a day is
in [[free-tier-limits#Cloudflare Queues]].

*Measured 2026-12-10 — `bunx --bun vitest run tests/purchase-queue.test.ts` in `shared/billing-worker`, on a database holding 13 due refunds and 21 waiting changes, every refund taking its longest path.*

Its CPU time is not measured. Workers Free allows 10 ms an invocation, and a
run that overruns it stops part way, after its claims have pushed back the
next check of every claimed purchase. After the first dev deploy, read the
queue invocations' `cpuTime` in Workers Logs and record it here; lower
`PURCHASE_LIMITS.check` only if it comes near 10 ms.

*Unverified — no tick run has been deployed; the figure comes from Workers Logs after the first dev deploy.*

## Running it locally

[`@tools/local-billing`](../../tools/local-billing/src/runner.ts) runs Cire's
billing Worker on a developer's machine. It bundles
[`cire/billing/src/entry.ts`](../../cire/billing/src/entry.ts) with the Alchemy
bundler the cire stack deploys with, under the same compatibility date, flags
and build options, and runs the bundle in workerd through Miniflare. The runner
reads those from `BILLING_WORKER_COMPATIBILITY` and `BILLING_WORKER_BUILD` in
[`cire/infra/src/billing-worker.ts`](../../cire/infra/src/billing-worker.ts),
and `KB5` in `cire/infra/tests/bundle.test.ts` fails when the stack's Worker
props carry other values. A local D1 and two local queues stand in for
Cloudflare's, and [`@tools/local-stripe`](../../tools/local-stripe/src/index.ts)
answers every Stripe call the Worker makes.

```bash
bun run --cwd tools/local-billing start   # alone
bun run dev:cire                          # with cire, on https://billing.cire.localhost
```

`dev:cire` starts it on its portless host ([[devloop-urls]]) and points cire-api and
osn-api at it through `BILLING_HTTP_URL`. Nothing in cire calls it until
`VENDOR_BILLING_CHECKOUT_ENABLED` or `VENDOR_BILLING_ENFORCED` is `true` in
`cire/api/.env` ([[cire-vendor-billing]]). A checkout's page is a `checkout.stripe.com`
address that does not exist: pay it with the `complete` route below and the
address's last segment. The E2E suite runs it too, on port 8790, and refuses to
start while another process holds that port.

| Part | What runs locally |
|---|---|
| HTTP | `http://127.0.0.1:8790`, a bridge Worker in front of the billing Worker. `POST /<call>` with the call's arguments as a JSON array reaches `BillingService`; `POST /forget` reaches `BillingErasure`, as deployed; `POST /webhook` reaches the Worker's fetch handler; `/__local/*` are the admin routes below |
| D1 | `.local-billing/d1` at the repository root, migrated at boot from [`migrations/`](../../shared/billing-worker/migrations). Each file goes in one D1 batch with its `d1_migrations` row, so a file lands whole or not at all, and a second boot applies none |
| Queues | `billing-tick-local`, which the Worker consumes as deployed ([[#The tick]]), and `billing-events-cire-local`, which a sink Worker consumes. The sink posts each purchase change to `BILLING_EVENTS_URL` as `{ id, attempts, body }`, retries it when the answer is not 2xx, and records each delivery at `/__local/events`. It follows no redirect: a 3xx is recorded as the answer and the change is retried |
| Stripe | The Worker's outbound `fetch` to `https://api.stripe.com` with the Worker's own key goes to local Stripe; without that key it answers 401, and to any other address 502. Local Stripe sells Cire's plans and products, each price `price_<plan or product id>`, signs each event under a webhook secret the runner draws at each boot and gives the Worker alone, and delivers it to `/webhook`. The events a Worker call or the clock sets off go out one at a time, in the order it made them; an admin route sends its own in order as it runs. It tries each event four times, 200 ms apart; one still refused is retried in the background for about 19 minutes, never holding up an answer, and given up with one line on stderr |
| Stripe's clock | Local Stripe runs on the real clock. An open session past its `expires_at` expires, with `checkout.session.expired`; a trial past its end turns `active`, and a period past its end renews, each with a paid invoice and `invoice.paid`. Each moves when a call reads it or the cron runs. Deleting a customer cancels its live subscriptions, with `customer.subscription.deleted` for each |
| Stripe's objects | Saved to `stripe.json` in the state directory after each change and loaded at boot, beside the D1 that names them, so a restart keeps both |
| Cron | Every 15 minutes, as the stack declares it. `BILLING_LOCAL_CRON=off` stops it; `POST /__local/scheduled` runs it once |

| Admin route | Does |
|---|---|
| `GET /__local/calls` | The calls the bridge passed on, `{ method, ref, feature }`, the last 10,000 |
| `GET /__local/events` | Each purchase change the sink delivered, with the answer it got |
| `POST /__local/scheduled` | Runs the cron once and answers `{ outcome }` |
| `GET /__local/stripe/sessions/<id>` | Where the session sends its buyer, `{ successUrl, cancelUrl }` |
| `POST /__local/stripe/sessions/<id>/complete` | The buyer pays: `checkout.session.completed`; for a subscription also `customer.subscription.created`, and `invoice.paid` when it starts without a trial |
| `POST /__local/stripe/sessions/<id>/expire` | The session runs out: `checkout.session.expired` |
| `POST /__local/stripe/sessions/<id>/expire-quietly` | The session runs out and its event is lost, so only the cron finds it |
| `POST /__local/stripe/subscriptions/<id>/cancel` | The subscription ends: `customer.subscription.deleted` |

Every `/__local/*` route answers 503 until the database is migrated, which the
E2E launcher waits out. The Stripe routes answer 404 for an id local Stripe does not hold, and 409 for
a session that is not open, a subscription session whose customer is
deleted, or a subscription already cancelled.

The runner refuses to start, naming the variable and never its value, when
`BILLING_LOCAL_HOST` is not `127.0.0.1`, `localhost` or `::1`, when
`BILLING_STRIPE_SECRET_KEY` is not an `sk_test_` or `rk_test_` key, or when
`BILLING_EVENTS_URL` is not a bare origin on loopback (`http` or `https` on
`localhost`, `127.0.0.1` or `[::1]`) or an `https` one on a `*.localhost` name
portless serves, whose certificate proves who answers. When it fails later, on saved
state from another version for one, it says why, names the state directory to
remove and exits 1; under `turbo dev` that stops the other dev servers with it.
The bridge answers 403 to a
request whose `Host` is not a loopback name (`localhost`, `127.0.0.1`, `[::1]`,
`*.localhost`), that a proxy passed on for another machine (an
`X-Forwarded-For` address that is not loopback, or an `X-Forwarded-Host` that is
not such a name, as in portless's LAN and tunnel modes), or that carries an
`Origin` header, which every browser `POST`
and every cross-origin request carries, and to `/__local/*` when a browser
marks it `Sec-Fetch-Site` other than `none`; 415 to a call without
`content-type: application/json`; 400 to a body that is not a JSON array; and
404 to any name that is not a call.

The bridge is not the only way in. Miniflare sends a request that carries its
`MF-Route-Override` header to the Worker that header names, past the bridge,
and nothing in front of Miniflare can strip it. So the billing Worker's webhook
holds by its signing secret, which no one outside the runner knows, as the
deployed Worker's holds by Stripe's. Miniflare also serves the admin routes'
function binding and the Worker's outbound function to any local process that
names them: the admin routes need a secret the runner draws at boot and only
its own Workers hold, and local Stripe needs the Worker's Stripe key.

| Variable | Default |
|---|---|
| `BILLING_LOCAL_HOST`, `BILLING_LOCAL_PORT` | `127.0.0.1`; the `PORT` portless sets, else `8790`; port `0` takes any free port |
| `BILLING_LOCAL_STATE` | `.local-billing/` at the repository root, which git ignores. It holds the D1, `stripe.json` and the bundle; to start again, remove the directory whole |
| `BILLING_LOCAL_CRON` | on; `off` stops it |
| `BILLING_STRIPE_SECRET_KEY` | unset: a new `sk_test_local_` key drawn at each boot, which never leaves the machine |
| `BILLING_EVENTS_URL` | unset: purchase changes are kept at `/__local/events` alone. `dev-env` sets it to cire-api's portless origin, and the E2E stack to cire-api's loopback port; cire-api settles each change it is sent ([[cire-upgrades#Local development]]) |
| `BILLING_RETURN_ORIGINS`, `BILLING_PURCHASE_RETURN_ORIGINS` | `https://vendor.cire.localhost`, `https://host.cire.localhost` |
| `BILLING_LOCAL_MIGRATIONS` | the Worker's own migrations |
| `BILLING_LOCAL_BUNDLE_DIR` | unset: a bundle built at boot into the state directory. A directory given must already hold a bundle's `bundle.json` |

`bun run --cwd tools/local-billing test` checks the boot refusals, the CLI's
refusal, the bundle directory's refusal, the outbound rule and key, and the
secret on the function binding. `test:d1` boots the Worker and checks the
bridge's refusals over a raw socket, a webhook event signed under another
secret and sent past the bridge, the sink's retry and its refusal to follow a
redirect, the migrations ledger, a restart on the same state directory, that
`test:d1`'s turbo inputs match every file the bundle is built from, one wedding
purchase opened, paid, refunded, and expired by its webhook and by the cron,
and one vendor subscription checked out on its trial, cancelled, checked out
again and paid, and cancelled. Those last two write their steps to
`e2e-artifacts/billing-local/purchase.json` and `subscription.json`, whether
they pass or fail, and CI's D1 job uploads them as `billing-local`
([[testing-patterns]]). workerd exports none of the Worker's spans, so a local
run records none; the runner writes its own lines to stderr.

## Observability

The catalogue's `serviceName` goes into the Worker's observability config, whose
tier and level alone its logger reads; Workers Logs and Cloudflare's traces name
the script (`billing-api-cire-dev`, `billing-api-cire-production`), which tells
deployments apart.
Spans `billing_api.<call>` for each binding call, `billing_api.cron` with
one child per step, and `billing_api.queue` with the child
`billing_api.cron.purchases`. Metrics `osn.billing_worker.calls` (`method`,
`outcome`) and `osn.billing_worker.cron.steps` (`step`: `reconcile`, `sweep`,
`prune`, `tick`, `purchases`; `outcome`), [[metrics]]. Refusals a buyer's own
state explains (`already_subscribed`, `checkout_in_flight`,
`no_billing_customer`, `reference_used`, `purchase_unsettled`,
`purchase_state_refused`, `acknowledgement_refused`, `purchase_disabled`) log
at info; every other refusal and failure logs an error naming the call and the
error's tag, never the reference. The package
logs and counts its own webhook outcomes ([[billing#Observability]]).
