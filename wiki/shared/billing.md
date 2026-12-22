---
title: "@shared/billing — plans, subscriptions, feature access and one-off purchases"
aliases:
  - billing
  - subscriptions
  - shared billing
tags:
  - shared
  - billing
  - stripe
  - payments
status: current
related:
  - "[[backend-patterns]]"
  - "[[d1-limits]]"
  - "[[free-tier-limits]]"
  - "[[stripe-webhooks]]"
  - "[[cire-upgrades]]"
  - "[[shared/observability/overview]]"
  - "[[testing-patterns]]"
  - "[[billing-worker]]"
  - "[[cire-billing]]"
  - "[[dates-and-times]]"
packages:
  - "@shared/billing"
last-reviewed: 2026-12-23
---

# @shared/billing

Recurring billing for a Worker: plans and features declared in code, Stripe
subscriptions over `fetch` (no `stripe` SDK, API version `2025-03-31.basil`),
feature access answered from our own database, and a webhook that keeps that
database in step. It also sells one-off products (Checkout `mode=payment`):
a purchase per consumer reference, its refunds, and a hook that tells the
consumer each change until it says it has acted. The core is Effect v4;
`./promise` serves an app that does not use Effect. Storage is Drizzle on
SQLite: Cloudflare D1 deployed, `bun:sqlite` locally.

**Consumers.** One: the billing Worker, `@shared/billing-worker`
([[billing-worker]]), which runs the package with a product's catalogue and
answers products over a service binding. Its one deployment is Cire's,
`billing-api-cire`, with the vendor plans ([[cire-billing]]). Cire is the first planned product to ask it:
vendor subscriptions, epic englishstreetventures/osn#1173, wired in
englishstreetventures/osn#1175. The Worker also sells Cire's wedding upgrades
as one-off products, on dev only until they go live
([[billing-worker#Purchases]], englishstreetventures/osn#1180). The introductions allowance ledger that reads
`status()` is englishstreetventures/osn#1485.

**What it does not hold.** No wedding, vendor, listing or introduction
concept. A consumer's own states — a directory listing's moderation status, a
lead's qualification, a usage counter — stay in the consumer's tables and are
never written into billing tables or read by `check()`. Connect (money moving
on someone else's Stripe account) never goes through it: the billing core never
sets `Stripe-Account` (the request helper's `stripeAccount` option is there for
Cire's own Connect calls), and the webhook refuses any event naming an account.

## Entry points

| Import | Holds | Worker-safe |
|---|---|---|
| `@shared/billing` | `defineFeature`, `definePlan`, `defineProduct`, `createBilling` (Effect), errors, types | yes |
| `@shared/billing/promise` | `createBilling` returning Promises; `run` required | yes |
| `@shared/billing/stripe` | `createStripeProvider`, `createStripeRequest`, `encodeStripeForm`, `verifyStripeWebhook`, `StripeError`, `StripeSignatureError`, constants | yes |
| `@shared/billing/storage/sqlite-schema` | `createBillingSqliteSchema({ prefix })` — imports drizzle, `@shared/temporal` and the purchase statuses alone, so drizzle-kit can load it | yes |
| `@shared/billing/storage/sqlite` | `createSqliteBillingStorage({ db, schema })` | yes |
| `@shared/billing/webhook-body` | `readBoundedText`, `MAX_EVENT_BYTES` (64 KB) | yes |
| `@shared/billing/webhook` | `billingWebhookHandler(billing, { run })`, a plain handler from `Request` to `Promise<Response>` | yes |
| `@shared/billing/sync` | `syncPlans` — script only, never at request time | yes (unused there) |

Every time the package takes or gives is a `Temporal.Instant` from
`@shared/temporal`: the `now` option, a grant's `expiresAt`, the times in
`BillingStatus`. The columns hold epoch milliseconds as integers; text there, or
a number out of range, reads as the epoch, so a grant holding one gives no access.
Stripe's epoch seconds are converted in `stripe/`
([[dates-and-times#In shared billing]]).
An `Instant` does not survive `structuredClone`, so a consumer that answers
over a service binding sends text or a number, as the billing Worker does.

The Stripe request helper, the verifier and `readBoundedText` are copies of
Cire's (`cire/api/src/services/stripe.ts`, `cire/api/src/lib/webhook-body.ts`),
with these differences: GET parameters go in the query string, arrays encode
as `key[0]=` (the form stripe-node sends), the default fetch reads the global
`fetch` on each call rather than when the client is built, and the one timeout
over the fetch and the body read is an option (`timeoutMs`, default 10 s). englishstreetventures/osn#1175
moves Cire onto them.

## Plans and features

```ts
const workspace = defineFeature({ id: "workspace" });

export const plans = [
  definePlan({
    id: "monthly",               // names the Stripe product billing_monthly
    name: "Monthly",
    group: "workspace",          // at most one live subscription per group
    lookupKey: "workspace_monthly_v1",
    trialDays: 30,
    taxCode: "txcd_10103001",    // optional; omitted, Stripe Tax uses the account preset
    features: [workspace],
    price: {
      interval: "month",
      defaultCurrency: "AUD",
      amounts: { AUD: 4900, USD: 3500 },   // minor units; read only by syncPlans
      taxBehavior: "exclusive",            // read only by syncPlans; fixed at Stripe once set
    },
  }),
] as const;
```

Plan and feature ids are inferred as literal types, so `checkout({ planId })`
and `check(ref, featureId)` reject a misspelt id at compile time. Plan ids are
unique per Stripe account (they name products), as are lookup keys.

At run time Stripe is the source of truth for prices: `catalogue()` reads every
plan's price back by lookup key, with each currency's amount and the price's
`tax_behavior`, and caches it for five minutes.

## Wiring a consumer

1. **Tables.** Re-export them as named top-level exports of the consumer's
   schema module — drizzle-kit and any DDL lockstep test only find top-level
   tables — and generate the migration with the consumer's own `db:generate`:

   ```ts
   export const { billingCustomers, billingSubscriptions, billingWebhookEvents, billingGrants } =
     createBillingSqliteSchema({ prefix: "billing_" });
   ```

   A consumer that sells products also exports `billingPurchases` from the
   same call and passes it in the storage's `schema`. The storage holds
   `purchases` only when that table is given, so a consumer that sells
   nothing migrates four tables and the purchase code never names the fifth.

   The consumer also adds the tables to its data map ([[data-map]]) and a
   retention row ([[retention]]). Into the four subscription tables the package
   writes no address, tax id, email or amount: customer refs, Stripe ids,
   statuses, plan ids and period times, and `customer_ref` and `granted_by` hold
   whatever the consumer passes. `billing_purchases` holds more, so it takes its
   own data-map and retention rows: the consumer's reference, the Stripe
   session, payment-intent and refund ids, and the amounts total, tax and
   refunded by a person ([[#Storage]]). A purchase row is deleted by
   `forConsumer(consumer).forgetPurchase({ reference })`
   ([[#Products and purchases]]). The consumer's
   account-deletion path calls `forgetCustomer({ customerRef })` until it
   succeeds. Under the customer's access lease, that hands `onAccess` a final
   decision denying every feature, deletes the customer at Stripe (which ends
   its subscriptions at once; a customer Stripe does not hold counts as
   deleted), and only then deletes the customer's grants, subscriptions and row
   in one batch. The batch holds only while the lease does and the row still
   names the Stripe customer just deleted, so a checkout that records one
   meanwhile sends the erasure round to delete that one too. It answers `true`
   when the ref held a row and now holds none, `false` when it held none. While
   the lease stays busy or the hook fails it deletes nothing and fails as
   `grant` does; when Stripe refuses the delete it fails with
   `BillingProviderError` and keeps every row, so the next call finds the
   Stripe customer again. The consumer holds no Stripe id and deletes nothing
   at Stripe itself.

2. **One instance per isolate**, built where the app graph is built:

   ```ts
   const billing = createBilling({
     plans,
     storage: createSqliteBillingStorage({ db, schema }),
     provider: createStripeProvider({ secretKey, webhookSecret }),
     returnOrigins: ["https://app.example.com"], // where Checkout and the portal may send the buyer back
     tax: { automatic: true, collectTaxIds: true, requireTaxId: false },
     portalConfiguration,             // the id syncPlans printed
     products,                        // optional: defineProduct(...) list
     hooks: {
       onAccess: (decision, { signal }) => applyListing(decision, signal),
       onPurchaseChanges: (changes, { signal }) => tellConsumers(changes, signal), // with products
     },
   });
   ```

   Every method returns an Effect with no requirements, so it runs on the
   consumer's `ManagedRuntime`. With `./promise`, pass that runtime's
   `runPromise` as `run`: it carries the logger that redacts.

   `createBilling` throws at boot on a configuration that would weaken a
   check: a `policy` number that is not finite or is below zero; a `tuning`
   number that is not finite or not above zero; an access lease that does not
   outlast the hook timeout plus the budget; an event lease that does not
   outlast that plus one provider call; an empty `returnOrigins`, or an entry
   that is not a bare `https:` origin (plain `http:` passes only on
   `localhost` and `127.0.0.1`); `tax.requireTaxId` without `tax.collectTaxIds`;
   and an id or a lookup key used twice across plans and products. With
   `products` it also throws without `hooks.onPurchaseChanges` or a storage
   holding `purchases`, unless `purchaseSessionMs` is between 60 minutes and
   23 h 50 min, unless `eventLeaseMs` exceeds `webhookBudgetMs`, and unless
   `webhookBudgetMs` exceeds `purchaseHookTimeoutMs`. A key passed as
   `undefined` keeps its default.

3. **The webhook** on its own endpoint with its own signing secret, mounted only
   when the secret is set: route `POST <path>` to
   `billingWebhookHandler(billing, { run })`. The handler passes the request to
   verification unread: Stripe signs the exact bytes. Exempt
   the path from any CSRF origin guard (Stripe sends no `Origin`). Subscribe the
   Stripe endpoint ("Your account", not connected accounts) to:
   `checkout.session.completed`, `checkout.session.expired`,
   `customer.subscription.created`, `.updated`, `.deleted`, `.paused`,
   `.resumed`, `.trial_will_end`, `invoice.paid`, `invoice.payment_failed`.
   A consumer that sells products adds `charge.refunded` and `refund.failed`.
   Anything else is acknowledged and ignored.

4. **Cron**, in this order, in one handler: `reconcile({ limit })`, then
   `sweepAccess({ limit })`, then `pruneWebhookEvents({ before, limit })` —
   reconcile first, so a lost renewal webhook is repaired before anyone is
   lapsed. A prune that answers `limit` left older claims for the next run.
   A consumer that sells products also runs
   `reconcilePurchases({ checkLimit, resendLimit })` ([[#The purchase cron]]);
   with no products it touches nothing.

5. **At the enforcement flip**, `reapplyAll({ customerRefs })` over every
   customer the consumer gates, so a customer with no billing row is told it has
   no access.

## Access

`check(ref, featureId)` and `status(ref)` read the database only. The rule is
a pure function (`src/policy.ts`):

| Status | Access |
|---|---|
| `trialing` | until `trial_end` + leeway |
| `active` | until the current period's end + leeway |
| `past_due` | until first seen past due + grace |
| any other, or unknown | none (an unknown status is logged) |

Defaults: grace 7 days, leeway 48 hours, one trial per customer. A grant
(`grant({ customerRef, featureId, source: "comp", grantedBy, expiresAt })`)
overrides the table until it expires; `expiresAt: null` never expires.

### Applying access

`onAccess(decision, { signal })` is the consumer's write — Cire's will set a
listing live or lapsed. It is idempotent and always given the **current**
decision for every feature, never a delta, from every webhook delivery, every
sweep visit, reconcile, `grant`, `revokeGrant` and `reapplyAll`.

It runs under a per-customer lease (`access_lock_until`, whose expiry is its
token). Every write access depends on raises the customer's `access_version` in
the same D1 batch, and so does taking the lease. The holder keeps the version
the lease gave it and completes only if it has not moved; otherwise it reads
again and calls the hook again, so a write that lands while a decision is being
applied is never left behind it.

```mermaid
flowchart TD
    A[Take the lease] ==>|taken| B[Read subscriptions and grants, decide]
    A ==>|held by another| W{How does the caller wait?}
    W ==>|sweep| X[AccessBusy: skip, the row stays due]
    W ==>|after a write, or reapplyAll| P[Poll the row: 100 ms, doubling to 800 ms]
    P ==>|a completed application covers the write| C[Done: covered]
    P ==>|the row shows the lease free| A
    P ==>|3 s budget spent| X2[AccessBusy: the row stays due]
    B ==> H[onAccess, under a 3 s timeout]
    H ==>|fails| R[Release; the row is due now, or in 15 min from the sweep]
    H ==>|times out| K[Keep the lease until it expires; the row is due]
    H ==>|done| D{Version unchanged?}
    D ==>|yes| E[Complete: free the lease, write the next boundary]
    D ==>|no, a write landed| A
```

| Timing | Default (`DEFAULT_TUNING`, `src/billing/types.ts`) |
|---|---|
| Lease | 30 s, longer than the hook timeout plus the budget |
| Hook timeout | 3 s; past it the signal aborts and the lease is kept until it expires |
| Budget for one call | 3 s |
| Poll of a busy lease | 100 ms, doubling up to 800 ms; one row read per poll |
| Sweep retry after a failed hook | 15 min, only while no write landed during the attempt |

Every timing is a `tuning` option, sized so a webhook fits inside Stripe's 20 s.
The sweep never waits on a lease: `listDueCustomers` skips a held one. Keeping a
timed-out hook's lease means a write it is still making cannot land after a
newer holder's.

`decision.version` is a fencing token. For one customer row every call to the
hook carries a larger one than the call before, including a call that only
time changed — a grant expiring or grace running out, which the sweep applies
with no write. A hook whose write must never be overtaken by an older one
stores it and writes only a larger one (`WHERE applied_version < :version`).
Each version is the larger of one more than the last and the clock (1,000 per
millisecond), so a ref created again after `forgetCustomer` starts above the
erased row's versions when its first lease comes at least a millisecond later
by the same clock. A consumer that deletes its own fenced copy when it calls
`forgetCustomer` needs nothing more.

When a call cannot apply — the lease stayed busy, the hook failed or timed
out — the customer's `next_access_boundary_at` is left due: the webhook answers
500 so Stripe redelivers, and the next sweep visits the row in any case.
`grant`, `revokeGrant`, `reapplyAll` (per ref) and `forgetCustomer` fail with
`AccessBusy`, `AccessHookError` or `BillingStorageError`; `grant` and
`revokeGrant` also with `UnknownFeature`, and `forgetCustomer` with
`BillingProviderError` (its `ForgetError`).

### Paid periods

For an allowance that mints units per paid period, `status()` gives each
subscription its `paidPeriod` (`{ id, start, end }`, id
`<subscription id>:<period start, unix seconds>`) and `currentPeriodPaid`.
A period is confirmed only by an invoice that:

- is `paid`, with `total` (after discounts and tax) above zero;
- has `billing_reason` `subscription_create`, `subscription_cycle` or
  `subscription_update`;
- holds a line for this subscription with `parent.type =
  subscription_item_details`, `proration = false` and `amount > 0`
  (several: the latest `period.end`).

So a trial (its line is 0, even beside a paid one-off item), a 100%-off coupon
(total 0), a mid-period upgrade (proration lines) and a renewal whose invoice is
not paid yet all leave `currentPeriodPaid` false. An early trial end or a
billing-anchor reset bills a full non-proration period and is confirmed. The
period comes from the signed `invoice.paid` body, which is final for an invoice;
reconcile reads `latest_invoice` when a period is still unconfirmed. Nothing
from the invoice is stored beyond the period. A refund does not unconfirm a
period: the consumer's ledger owns refunds.

## The webhook

1. A `content-length` over 64 KB answers 400; the body is read with the same
   cap as it streams.
2. HMAC verified: v1 signatures, 300 s tolerance, every candidate compared with
   no early exit. A failure answers 400, with the reason.
3. An event with `account` set (Connect) answers 200 `refused_connect`; nothing
   is read or written.
4. A type outside the list above answers 200 `ignored`. With products, a
   Checkout session whose `mode` is `payment`, `charge.refunded` and
   `refund.failed` go through the same claim to the purchase handlers
   ([[#Purchase events]]); any other session whose `mode` is not
   `subscription` is ignored. With no products, those four are answered
   before any claim or Stripe call. Over a storage with no purchases table
   they answer 200 `ignored` and read nothing. Over one with the table they
   read it once, by session or payment intent: no purchase answers 200
   `ignored`; a purchase answers 500 `selling_off`, logged at error, so
   Stripe delivers the event again once products are back rather than
   losing a refund on a purchase already settled.
5. The event id is claimed under a 60 s lease: one already done answers 200
   `duplicate`; one whose lease is held answers 500 so Stripe retries; one
   whose lease has expired is taken over. The lease's expiry is the claim's
   token: a delivery that overran its lease cannot release or finish the event
   under the one that took it over.
6. The subscription is re-fetched from Stripe; the event body is never trusted
   for state. A price maps to a plan by `price.metadata.plan_id`, else the product
   `billing_<planId>`, never by lookup key (a new price takes the key over and
   would strand existing subscribers). A subscription already stored that moves
   onto a price no plan names is still stored, its status and period kept, on
   no plan (`planId: null` in `status()`), so it grants nothing; a new one on
   such a price is ignored. Reconcile does the same, never keeping the old plan.
7. The row is upserted with `WHERE excluded.fetch_started_at >= stored`, the
   timestamp taken before the request goes out, so a slow fetch of older state
   never overwrites a newer one. `>=` lets two fetches started in the same
   millisecond both land. The status before is read in the same D1 batch, and
   `.subscription.transitions` counts from it, so two deliveries of one change
   count once. The cron writes without that read, to stay inside its 50 queries.
8. Access is applied; the event is marked done and answers 200.

Any storage, provider, lease or hook failure in steps 6–8, recording the event
done included, releases the claim, is logged and answers 500. A subscription whose Stripe customer is not one this package made
(another product on the account, a reset test account) is ignored with a 200:
checkout stores the Stripe customer id before any session exists, so only those
are unknown.

## Checkout and the portal

`checkout({ customerRef, planId, currency, successUrl, cancelUrl })` answers
`{ url, reused }`. Both URLs, and the portal's `returnUrl`, must be `https:`
(plain `http:` only on `localhost` and `127.0.0.1`) and on one of
`returnOrigins`, or the call fails `ReturnUrlRefused` before any write or Stripe
call: build them on the server, never from the request. Each URL is parsed
once, and Stripe gets it as it parsed, never the string the call sent. It refuses `AlreadySubscribed` while the customer holds a non-ended
subscription in the plan's group, or on a plan this instance does not know
(selling another could bill the customer twice), `CurrencyNotOffered` when the price has no
amount in that currency, and `PlanUnavailable` when Stripe has no active price
under the lookup key (not synced) or that price names another plan. The form:

| Parameter | When |
|---|---|
| `mode=subscription`, `customer`, `client_reference_id`, `line_items[0][price]` (from the lookup key), `line_items[0][quantity]=1`, `currency` (always explicit, lower case), `success_url`, `cancel_url` | always |
| `subscription_data[trial_period_days]` | only when the customer is trial-eligible: Stripe's minimum is 1 |
| `automatic_tax[enabled]=true`, `customer_update[address]=auto` | `tax.automatic` |
| `tax_id_collection[enabled]=true`, `customer_update[name]=auto` | `tax.collectTaxIds` |
| `tax_id_collection[required]=if_supported` | `tax.requireTaxId` (needs `collectTaxIds`) |

`billing_address_collection` is not sent: its default, `auto`, collects the
fields Stripe Tax needs.

One checkout is pending per customer. Its plan, currency and a nonce sit on the
customer row, and the nonce is in the idempotency key
(`billing-checkout-<bcus id>-<nonce>`), so concurrent requests for the same plan
and currency reach the same session and get the same URL. An open session for
the same plan and currency is reused; a different one is expired and replaced
under a new nonce; a completed one whose webhook has not landed answers
`CheckoutInFlight`. The Stripe customer is created once, keyed
`billing-customer-<bcus id>`, with only `metadata[billing_customer]`; a 409 on
that key is replayed.

`checkout` reads the customer row before the subscriptions. The completion webhook stores the subscription before it clears the pending checkout, so in this order a finished checkout is never missed.

`portal({ customerRef, returnUrl })` opens a portal session on the
configuration `syncPlans` manages; `NoBillingCustomer` before any checkout,
`ReturnUrlRefused` for a `returnUrl` off `returnOrigins`.

## Products and purchases

```ts
export const products = [
  defineProduct({
    kind: "one_time",
    id: "wedding_gold",            // names the Stripe product billing_wedding_gold
    name: "Gold",
    consumer: "cire",              // the one app that may buy it, and see its purchases
    lookupKey: "wedding_gold_v1",
    price: { currency: "AUD", amount: 7900, taxBehavior: "inclusive" }, // read only by syncPlans
    returnOrigins: ["https://host.cireweddings.com"], // where its pages may send the buyer back
    tax: { automatic: true },      // Stripe Tax on the page
    paymentMethods: ["card"],
  }),
] as const;
```

A product sells in one currency, by card, on billing's own Stripe account,
with no Stripe customer and no tax id. `defineProduct` throws on an id or
consumer outside its pattern, a currency that is not upper-case ISO 4217, an
amount that is not a positive whole number, an empty lookup key, an empty
`returnOrigins` or one that is not a bare `https:` origin (plain `http:` only
on `localhost` and `127.0.0.1`), and any `paymentMethods` but `["card"]`.
Product ids share the `billing_<id>` namespace with plans, so no id or lookup
key appears in both.

`billing.forConsumer(consumer)` answers one consumer's purchase calls, and
none of them takes a consumer: another consumer's purchase does not exist for
them. `consumer` is typed to the consumers the configured products name, and
`productId` to that consumer's products. The handle exists in the Effect API
and through `./promise`. On a billing that sells nothing, `purchase` fails
`UnknownProduct`, the next four `PurchaseNotFound`, `forgetPurchase`
answers `false` and `products` an empty list, with no Stripe call and no
purchase read.

`products` prices each product through the check and the per-instance cache
`purchase` uses ([[#Starting a purchase]]), reading every price the cache lacks
in one Stripe call, so a product it lists as `available` is one `purchase`
sells. One whose price `purchase` would refuse as `ProductUnavailable` is
`available: false` with a null `unitAmount`, and so is one whose price names no
amount in the product's currency.

| Call | Answers | Refuses |
|---|---|---|
| `products()` | this consumer's products: `productId`, `name`, `currency`, `unitAmount`, `available` | provider errors |
| `purchase({ reference, productId, successUrl, cancelUrl, replaces? })` | `{ url, reused, sessionId, expiresAt }`, `sessionId` being the Checkout session's id | `UnknownProduct`, `ReturnUrlRefused`, `ProductUnavailable` (`missing`, `mismatched`, `recurring`, `tax_behavior`, `currency`), `ReferenceUsed`, `ReferenceRetryChanged`, `PurchaseUnsettled`, provider and storage errors |
| `purchaseStatus({ reference })` | status, acknowledged status, currency, amounts, `expiresAt`; an `open` purchase past `expiresAt` reads `expired` | `PurchaseNotFound` |
| `completePurchase({ reference })` | `{ status: "completed" }`; a repeat writes nothing | `PurchaseNotFound`, `PurchaseStateRefused` |
| `refundPurchase({ reference })` | `{ status }`: `refunding`, `refunded`, `refund_failed` or `refunded_by_person`; a repeat calls no Stripe | `PurchaseNotFound`, `PurchaseStateRefused` |
| `acknowledgePurchase({ reference, status })` | `{ status, acknowledged }` | `PurchaseNotFound`, `AcknowledgementRefused` |
| `forgetPurchase({ reference })` | `true` when the reference held a purchase and now holds none, `false` when it held none; the row is deleted | `PurchaseStateRefused` for an `open` or `refunding` purchase, which may still take or return money; storage errors |

`reconcilePurchases({ checkLimit, resendLimit })` is on `billing` itself and
covers every consumer. It answers counts — checked, expired, paid, refunded,
refund failed, refunded by a person, refunds retried, re-sent, stuck, failed —
and refuses only with storage errors.

### Starting a purchase

`purchase` holds one row per (`consumer`, `reference`), the reference being
the consumer's own id for the thing bought. In order it checks the product
(another consumer's is `UnknownProduct`), both URLs against the product's
`returnOrigins` (never the instance's) under the scheme rule of
[[#Checkout and the portal]], and that `replaces` is not the reference itself;
then reads the reference, and `replaces` with it in the same statement:

- **A new reference** whose `replaces` is in any status but `open` or
  `expired` is `PurchaseUnsettled`, with no Stripe call. Otherwise it looks
  the price up by lookup key — through a per-instance cache that holds each
  product's checked price, or why it is unavailable, for `catalogueTtlMs`
  (5 min) — and refuses `ProductUnavailable` when Stripe has none, it names
  another plan or product, it recurs, its tax behaviour is not the product's,
  or it lacks the product's currency. Then it closes `replaces` (below), and
  inserts the row `open` with the price, currency, `automatic_tax`, a hash of
  the two URLs as parsed and `expires_at` — now plus `purchaseSessionMs`
  (23 h), in whole seconds.
- **A known reference** for another product, `expired`, or `open` past
  `expires_at` is `ReferenceUsed`; any other status but `open` is
  `PurchaseUnsettled`. An `open` row with a session reads it back from Stripe:
  still open answers its URL with `reused: true`, whatever URLs this call
  sent; complete is `PurchaseUnsettled`; expired moves the row to `expired`
  and answers `ReferenceUsed`; a status Stripe does not document fails
  `BillingProviderError` (`unexpected_payload`) and writes nothing. With no
  session yet, other URLs are
  `ReferenceRetryChanged`, and under 31 minutes left expires the row and
  answers `ReferenceUsed`; otherwise it creates.

Every create for a row sends the same body under one key,
`billing-purchase-<bpur id>`: the stored price, currency, `automatic_tax`
and `expires_at`, and URLs whose hash matches. So concurrent calls reach one
session, and a retry after a lost answer gets the first one back. A 409 (the
key still in flight) polls the row from `checkoutPollMs`, doubling to
`checkoutPollMaxMs`, until `checkoutWaitMs`, applying the same rules on each
pass. The URL leaves the package only once `setPurchaseSession` has stored
the session; a create that finds its row closed meanwhile expires its own
session and answers by the row's status.

`replaces` names the consumer's earlier reference for the same buyer: an
unknown or `expired` one is skipped; an `open` one with a session is expired
at Stripe (key `billing-checkout-expire-<cs id>`) and moved to `expired`; one
with no session is moved with no call; any other status, or a page Stripe
reads back as paid, is `PurchaseUnsettled` and nothing new opens. When the
expire fails, the page is read back: still open, or a status Stripe does not
document, fails the call and closes nothing.

| Parameter | Value |
|---|---|
| `mode`, `submit_type` | `payment`, `pay` |
| `line_items[0][price]`, `line_items[0][quantity]` | the stored price, `1` |
| `currency` | the stored currency, lower case |
| `success_url`, `cancel_url` | the call's as parsed, on the product's origins |
| `client_reference_id`, `metadata[billing_purchase]`, `payment_intent_data[metadata][billing_purchase]` | the `bpur_` id |
| `payment_method_types[0]` | `card` |
| `automatic_tax[enabled]=true` | when the row's `automatic_tax` is set |
| `expires_at` | the stored time, in unix seconds |

No `customer`, `customer_update` or `tax_id_collection`; `customer_creation`
stays at Stripe's default. The price's `tax_behavior=inclusive` makes the
amount tax-inclusive.

### Statuses

```mermaid
stateDiagram-v2
  [*] --> open: purchase
  open --> expired: page expired, replaced, or never made
  open --> paid: page paid
  open --> refunded_by_person: page paid, already refunded in full
  paid --> completed: completePurchase
  paid --> refunding: refundPurchase
  refunding --> refunded
  refunding --> refund_failed
  refund_failed --> refunded: own refund succeeds late
  refunded --> refund_failed: bank returns the refund
  paid --> refunded_by_person
  completed --> refunded_by_person
  refunding --> refunded_by_person
  refund_failed --> refunded_by_person
```

`refunded_by_person` means someone refunded the payment from the Stripe
dashboard, in full. A partial refund by a person raises
`amountRefundedByPerson`, logs an error and leaves the status. Every status
write names the statuses it moves from, and a write a Stripe session drove
names the stored session too, so a stale event changes nothing. Every write
to `expired` clears the cron's due time in the same statement. `paid`,
`refunded`, `refund_failed` and `refunded_by_person` are the waiting
statuses ([[#Telling the consumer]]).

### Refunds

`refundPurchase` moves a `paid` purchase to `refunding` and creates billing's
one refund for it: `payment_intent`, `reason=requested_by_customer`,
`metadata[billing_purchase]`, no amount, key `billing-refund-<bpur id>`.
Stripe's answer settles it: succeeded is `refunded`, failed or canceled is
`refund_failed`, pending or needing action waits for the webhook or the
cron. `charge_already_refunded` reads the payment's refunds and settles by
them. Any other failure is logged at warning and left `refunding` for the
cron an hour later; the call still answers `refunding`.

The refunds a payment holds are read from one page of
`GET /v1/refunds?payment_intent=` (100). "Own" is the refund whose
`metadata.billing_purchase` is this purchase; everything else pending or
succeeded counts as a person's. A longer list is logged and counted, and the
page read decides.

### Telling the consumer

`hooks.onPurchaseChanges(changes, { signal })` receives
`{ consumer, reference, status }` for each change, after the write commits,
with `purchaseHookTimeoutMs` (3 s) before it is aborted. One call carries one
consumer's changes: a batch that spans consumers is one call per consumer, in
turn, each counted sent or failed on its own. It is never told of
a change the consumer caused itself: `completePurchase`, `refundPurchase`'s
move to `refunding`, or `purchase` and `replaces` expiring a row. A failed or
timed-out hook is logged with the purchase id and changes nothing.

A purchase in a waiting status is sent again by the cron until the consumer
calls `acknowledgePurchase` with that status: every 15 minutes for two hours
after the status changed, then every 6 hours, and from 48 hours on each
re-send also logs an error and counts it stuck. Acknowledging a status other
than the current one answers `acknowledged: false` and changes nothing; any
later status change clears the acknowledgement. `expired` is not re-sent:
the consumer reads it with `purchaseStatus` before reusing a row.

### Purchase events

With products, the webhook claims each purchase event as in [[#The webhook]]
and runs it inside `webhookBudgetMs` (18 s) from receipt. Each Stripe call is
cut to what remains; the hook runs only while a whole hook timeout remains,
else it is counted `deferred` and the re-send delivers it. A failure releases
the claim and answers 500.

| Event | Finds the purchase by | Does |
|---|---|---|
| `checkout.session.completed`, `mode=payment` | stored session | Reads the session back with `payment_intent.latest_charge`. Unless it is complete, paid, names this purchase and carries a payment intent and a total, it logs and writes nothing. An `open` purchase moves to `paid` with the payment intent and amounts in one write — or to `refunded_by_person` when people refunded it all already, listing refunds only when the charge shows some. A `paid` or `completed` one redelivered lists refunds if the charge shows more than recorded, settles by them, and tells the consumer again if the purchase is waiting; an `expired` one logs an error |
| `checkout.session.expired`, `mode=payment` | stored session | Moves an `open` purchase to `expired`. No Stripe call |
| `charge.refunded` | payment intent | Lists refunds and settles: a person's full refund (some of a person's money, covering the total), then its own refund succeeded, then a person's partial refund. A purchase already `refunded` is told to the consumer again with no listing: nothing can move it. When no purchase holds the payment intent, it reads the intent once: if its `metadata.billing_purchase` names a purchase still `open`, the paid write has not landed, so the handler fails and Stripe delivers again; otherwise the event is ignored |
| `refund.failed` | payment intent | Reads the refund. Its own, failed or canceled, moves `refunding` or `refunded` to `refund_failed`, and on a purchase already `refund_failed` tells the consumer again; its own read back as anything else is ignored. Another's, or one Stripe no longer has, is ignored with a warning, or logged as an error when the purchase is `refunded_by_person` |

### The purchase cron

`reconcilePurchases` claims up to `checkLimit` due purchases in one
statement, moving each one's next check (an hour) before any is acted on, so
a failing purchase cannot hold the head of the queue:

- **`open` past `expires_at`.** With no session it expires, no Stripe call.
  Otherwise the session is read back: expired expires it; complete, paid and
  its own settles it as the completion webhook would; a status Stripe does
  not document counts the purchase failed and writes nothing. Complete but
  not its own paid purchase (logged as an error), or still open, writes
  nothing but the next check, until a week after `expires_at`: then the
  checks stop, guarded on the purchase still being `open`, with one error log.
- **`refunding`.** Lists refunds and settles as `charge.refunded` does. If
  that settles nothing: 13 days after the refund was asked for it moves to
  `refund_failed`, logged and counted `gave_up`; before then, an own refund
  pending or needing action waits, and with none the refund is created
  again under its key. An own refund the purchase does not record yet (its
  create answer was lost) is recorded and counted `adopted`, once.
- **`refund_failed` still watched** (given up with its own refund pending).
  Its refund succeeding moves it to `refunded`; failing ends the watch, and so
  do 30 days from the request, with an error log.

Then it re-sends up to `resendLimit` waiting changes, selected and stamped
in one statement, oldest send first, in one hook call per consumer.

## Cron costs

Size `limit` against the invocation's budget — on the Workers Free plan 50 D1
queries and 50 external subrequests ([[free-tier-limits]]), shared with
whatever else the cron runs.

| Call | Per item |
|---|---|
| `reconcile` | 1 selection query per run; per row 1 Stripe call, 2 when the current period is unconfirmed (the latest invoice), at most **9 queries** and the hook's own. A busy lease adds the refused lease and 1 read per poll, at most 7 in its 3 s: 8 more. A write that lands on the customer while the row decides adds 5 for a second pass |
| `sweepAccess` | **4 queries**, plus one listing per run; the hook's own. A lease taken under it costs 1 query and no wait |
| `reapplyAll` | about 6 queries per ref; the hook's own. The list is the bound. A busy lease adds about 6 reads |
| `pruneWebhookEvents` | 1 query per run, writing up to 3 rows per claim deleted (the row and two indexes), so up to 3 × `limit` |

*Measured 2026-12-05 — `bunx --bun vitest run tests/cron.test.ts` in `shared/billing-worker`, which counts every statement one cron run makes over a database that fills each limit, with no hook; the reconcile and sweep figures, and the busy lease's 8.*

`reconcilePurchases` makes at most **2 + 2 × `checkLimit` queries** a run:
one claim for the due purchases, one for the re-send (whatever
`resendLimit` is), and per checked purchase at most a partial person refund
recorded and one other write: a status, a refund attempt, or the end of its
checks. Per checked purchase it makes at most 3 Stripe calls (a session
read-back and a refund listing; or a listing and a create, and a second
listing when the create finds the charge already refunded) and one hook call
when its status moves; the re-send is one hook call per consumer. So the
worst checked purchase spends 4 subrequests.

*Measured 2026-12-09 — `bunx --bun vitest run tests/billing/purchase-cron.test.ts` in `shared/billing`, "run at most two per checked purchase plus one for each claim, with both limits full", which counts every statement over two refunding purchases that each record a person's partial refund and then settle, with both limits full; and "are at most three for a refund a person makes between the listing and the create", which counts the Stripe calls on that path.*

The reconcile selection reads only due rows: each of its three branches (a
trial past its end, a live period past its end, an unconfirmed recent period)
seeks its own index, and a test reads the real query's plan.

`reconcile` picks non-ended subscriptions whose period (trial end while
trialing) has passed, and active ones whose current period started 2 hours to 7
days ago and is unconfirmed. Each pick is stamped `reconciled_at` before its
call and skipped for an hour, so failing rows cannot hold the head of the queue.
A subscription missing at Stripe is marked `canceled`.

## Storage

`BillingStorage` (`src/storage/port.ts`) is an interface of Effect-returning
methods, so a Postgres adapter can sit beside the SQLite one. The SQLite
adapter takes `@shared/db-utils`'s schema-less `Db`, which both drivers'
handles are, and uses that package's `commitBatch` and `rowsChanged`: a data
write and its version bump go out as one batch, atomic on D1 and in that order
on bun:sqlite. Every adapter keeps two promises, which `tests/storage/contract.ts`
checks: a write that changes access commits together with the customer's dirty
mark, the data first; and a compare-and-set method never overwrites a newer
value.

| Table | Key | Holds |
|---|---|---|
| `<prefix>customers` | `id` (`bcus_…`); `customer_ref` and `provider_customer_id` unique | trial used, the pending checkout, access lease, version, applied version, next boundary |
| `<prefix>subscriptions` | `provider_subscription_id` | customer ref, plan (`NULL` when its price maps to none), price, interval, status, currency (from the subscription), period, trial end, past due since, cancel at period end, paid period, `fetch_started_at`, `reconciled_at` |
| `<prefix>webhook_events` | `event_id` | type, outcome (a CHECK holds it to `processing`, `processed` or `ignored`), the claim's lease, received at. No payload |
| `<prefix>grants` | (`customer_ref`, `feature_id`) | source (a CHECK holds it to `comp`), granted by, expiry |
| `<prefix>purchases` (optional) | `id` (`bpur_…`); (`consumer`, `reference`), `provider_session_id` and `provider_payment_intent_id` unique | product, currency, price id, a hash of the return URLs (no URL), `automatic_tax`, amounts total, tax and refunded by a person, Stripe refund id, status and acknowledged status (CHECKs hold both to the eight statuses), `expires_at`, `status_changed_at`, `last_notified_at`, `next_check_at`, `refund_requested_at`, refund attempts |

A subscription's `status` has no CHECK: Stripe adds statuses, and the package
stores a new one and denies access on it rather than fail the webhook.
A purchase's statuses are the package's own, so they have one.

The purchases table has no foreign key and no name, email or URL.
`forgetPurchase` deletes one row by consumer and reference, in one statement
that refuses `open` and `refunding`; when it refuses, one read tells a
missing row from a refused one, and a row that settled in between is deleted
on a second pass. Two
partial indexes serve the cron: waiting rows by `last_notified_at`, and due
rows (`open`, `refunding`, and a watched `refund_failed`) by `next_check_at`;
a test reads both claims' query plans.

`forgetCustomer` deletes a customer's grants, subscriptions and row in one
batch, children first, since both child tables reference the customer row and
D1 enforces foreign keys; each delete holds only while the erasure's lease
does and the row's `provider_customer_id` is still the one the erasure deleted
at Stripe. The same foreign keys refuse a subscription or grant written for a
customer already erased, so an in-flight webhook or reconcile cannot bring the
rows back. A revoked grant and its version bump also go out as one batch.

The same contract suite (`tests/storage/contract.ts`) runs on bun:sqlite under
vitest and on Miniflare D1 under `bun test` (`test:d1`), with DDL from
drizzle-kit's own generator.

## syncPlans

The key never goes on the command line, where the shell's history keeps it.
In fish, `read -s` takes it without echo, `-x` exports it, and `set -e` drops
it after:

```fish
read -s -x -P "Stripe key: " STRIPE_SECRET_KEY; and bun run --cwd shared/billing sync-plans -- --plans <module exporting `plans`, and `products` if it sells any>; set -e STRIPE_SECRET_KEY
```

Use a restricted key (`rk_test_`, `rk_live_`) limited to what the sync touches:
Products, Prices and Customer portal, read for a dry run and write for
`--apply`.

A dry run: it reads Stripe and prints each plan's product and price changes —
per currency, such as an NZD amount the price lacks or a GBP one the plan dropped — and the
portal configuration's. Add `--apply` to write; any key that is not a test key
(`sk_test_`, `rk_test_`) also needs `--live`, so a key of a shape the script
does not know is treated as live.
`--plans` resolves from `shared/billing`. Per plan it keeps:

- a product `billing_<planId>` with `metadata.plan_id` and the plan's
  `tax_code`;
- one price under the lookup key with every non-default currency in
  `currency_options`, `tax_behavior` on the price and each option, and
  `metadata.plan_id`. A changed amount, currency set, interval or tax behaviour
  makes a new price with `transfer_lookup_key=true`; existing subscribers keep
  the old one, which still maps by its metadata. Every create sends
  `transfer_lookup_key=true`, since an archived price can still hold the key.

When the module also exports `products`, it keeps, per product, a product
`billing_<productId>` with `metadata.product_id` and the product's
`tax_code`, and one one-time price under the lookup key: no `recurring`, the
product's one currency and amount, its `tax_behavior`, and
`metadata.product_id`. A recurring price under a product's key, or any other
change, makes a new price as above. A module without `products` syncs as it
did. The restricted key needs no more permissions for products.

An id or lookup key used twice across plans and products, or a product or
price it would touch whose metadata names another plan or product, is a
conflict, and a conflict stops every write. It also keeps one portal configuration, found by
`metadata.managed_by=billing-sync` and updated in place: customer updates of
address and tax id, invoice history, payment-method updates, cancellation at
period end, plan switching off (it would offer a stale price list). It prints
the configuration's id for the consumer's `portalConfiguration` setting.

## Stripe parameters, checked

Checked against docs.stripe.com on 2026-11-04. The basil-versioned pages were
read for subscriptions, invoices and invoice lines; the Checkout, Price, Product
and portal pages were read at their current version.

| Question | Finding | Source |
|---|---|---|
| `currency` on a subscription Checkout with a `currency_options` price | the parameter exists; the reference ties no rule to subscription mode. **Confirm on the first test-mode checkout** | [Checkout create](https://docs.stripe.com/api/checkout/sessions/create) |
| `subscription_data[trial_period_days]` | "Has to be at least 1", so it is sent only to an eligible customer | same |
| `customer_update[address]` / `[name]` with an existing customer | documented as the way to write Checkout's address and name back, not stated as required | [Tax ids in Checkout](https://docs.stripe.com/tax/checkout/tax-ids) |
| `tax_id_collection[required]` | `if_supported` or `never` | Checkout create |
| `billing_address_collection` | default `auto` collects the minimum Stripe Tax needs | Checkout create |
| `lookup_keys` on a price list | at most 10 per call; the package chunks | [List prices](https://docs.stripe.com/api/prices/list) |
| `currency_options` in a list | includable: absent unless `expand[]=data.currency_options` | [Price object](https://docs.stripe.com/api/prices/object) |
| `tax_behavior` | "Once specified as either inclusive or exclusive, it cannot be changed" | [Create price](https://docs.stripe.com/api/prices/create) |
| Product custom `id`, `tax_code` | both allowed; no `tax_code` means the account's preset | [Create product](https://docs.stripe.com/api/products/create), [tax codes](https://docs.stripe.com/tax/tax-codes) |
| SaaS tax code | `txcd_10103001` "Software as a service (SaaS) - business use". The package sets no default; the consumer picks | tax codes |
| Portal configuration | `features` required; list filters only `active`/`is_default`, so the managed one is found by metadata client-side; updated at `POST /v1/billing_portal/configurations/:id`; cancel `mode` defaults to `at_period_end` | [Create portal configuration](https://docs.stripe.com/api/customer_portal/configurations/create) |
| Basil subscription period | on `items.data[].current_period_start/end`; statuses include `paused` | [basil changelog](https://docs.stripe.com/changelog/basil/2025-03-31/deprecate-subscription-current-period-start-and-end) |
| Basil invoice | subscription at `parent.subscription_details.subscription`; lines at `parent.subscription_item_details.{subscription, proration}`; `amount` is before discounts | [Invoice line item](https://docs.stripe.com/api/invoice-line-item/object) |
| A second currency for one customer | no error code distinguishes it on the error-codes page | [Error codes](https://docs.stripe.com/error-codes) |
| Array encoding | stripe-node sends `key[0]=` | [stripe-node `src/utils.ts`](https://github.com/stripe/stripe-node/blob/master/src/utils.ts) |

Purchases were checked on 2026-12-09, at each page's current version:

| Question | Finding | Source |
|---|---|---|
| `expires_at` on a Checkout session | 30 minutes to 24 hours after creation; `purchaseSessionMs` is held to 60 minutes to 23 h 50 min for clock skew | [Checkout create](https://docs.stripe.com/api/checkout/sessions/create) |
| `submit_type=pay`, `client_reference_id` | both valid in payment mode; `client_reference_id` up to 200 characters | Checkout create |
| `customer_creation` | defaults to `if_required`, so a card payment makes no Stripe customer | Checkout create |
| `automatic_tax` with no customer | the page collects the billing address Stripe Tax needs | Checkout create, [customer locations](https://docs.stripe.com/tax/customer-locations) |
| An idempotency key reused with other parameters | refused with `idempotency_error`; keys are kept at least 24 hours, and a 500 answer is saved and replayed | [Idempotent requests](https://docs.stripe.com/api/idempotent_requests), [low-level errors](https://docs.stripe.com/error-low-level#idempotency) |
| A concurrent request with a key in flight | 409 `idempotency_key_in_use` | [Error codes](https://docs.stripe.com/error-codes) |
| Refund statuses | `pending`, `requires_action`, `succeeded`, `failed`, `canceled` | [Refund object](https://docs.stripe.com/api/refunds/object) |
| Refunding a charge already refunded | `charge_already_refunded` | Error codes |
| `refund.failed` | sent when a refund fails, including one that had succeeded and the bank returned | [Refunds](https://docs.stripe.com/refunds#failed-refunds) |
| `charge.refunded` | sent when a charge is refunded, "including partial refunds"; its event object carries no refund list, since a charge's `refunds` is not returned by default — so the package always lists refunds | [Refunds](https://docs.stripe.com/refunds#refund-events), [Charge object](https://docs.stripe.com/api/charges/object) |
| Does `charge.refunded` fire again when a pending refund succeeds? | **Unverified**: no page says. The cron reads a pending own refund each hour, so the design does not rest on it | — |
| Does a charge's `amount_refunded` count pending refunds? | **Unverified**: the charge object does not say. Only the completion read-back uses it, to decide whether to list refunds; `charge.refunded` and the cron always list | Charge object |

## Decisions

- **No `CurrencyLocked` error.** englishstreetventures/osn#1174 asked for one
  mapped from Stripe's refusal of a second currency, or none if Stripe names no
  distinguishing code. It names none, and no test-mode key was available to
  capture the real refusal; `AlreadySubscribed` covers the usual path. If a
  test-mode checkout in a second currency is refused, it surfaces as a
  `BillingProviderError` carrying Stripe's code — map that code then.
- **`taxBehavior` lives on the plan**, read only by `syncPlans`, beside the
  amounts. Runtime reads it back from Stripe.
- **No `stripe` package.** Billing calls Stripe over `fetch`
  (`src/stripe/http.ts`): the package is built around Node's http stack, and a
  Worker ships inside a compressed size budget. Its errors never carry the
  secret key or Stripe's raw error bodies, which can echo request parameters
  back.
- **The price caches are per instance** — the catalogue's and each
  product's, both held `catalogueTtlMs` — plain values with a TTL, not
  module-level: two instances with different keys can never read each other's
  prices. A product price cached stale costs at most one Checkout create that
  Stripe refuses, for at most that long after a sync. It is never an `Effect.cached`, `Deferred` or `Semaphore`: a request
  woken from another request's fiber would ride that request's D1 session
  (`cire/api/src/db/d1-session.ts`).
- **`commitBatch` from `@shared/db-utils`, no private batch helper.** It takes
  the schema-less `Db` that Cire's handle already is, so nothing rejects a
  consumer's schema.
- **Invoices are read, never stored.** Confirming a paid period needs the
  invoice; its customer fields reach the Worker in the `invoice.paid` body and
  are on the redaction list ([[logging]]).
- **The purchases table is optional.** With no products and no table,
  purchase events are ignored before any claim and the purchase cron returns
  at once, so a consumer that sells nothing never needs the fifth table. The
  billing Worker passes all five, since one catalogue may sell on one stage
  and not another.
- **No products over a table holding purchases refuses their events.** A
  deployment that sold and then stops (a queue unbound, a product refused)
  answers 500 to an event for a purchase it holds, so Stripe keeps it while
  it retries: up to three days in live mode, three times over a few hours in
  test mode. An event refused past that is lost unless someone resends it
  ([[billing-worker#Purchases]]). The purchase cron reads back only `open`, `refunding` and
  `refund_failed` purchases, so a 200 would lose a person's refund on a
  `paid` or `completed` one, or a bank return on a `refunded` one, for good.
  An event no purchase holds, such as a subscription's `charge.refunded`,
  still answers 200 after one indexed read.
- **Products need the table and the hook.** `createBilling` throws without
  either: a purchase whose change reaches no one leaves its consumer waiting
  with no signal.
- **One key per purchase, one session per row.** Every create for a row
  sends the same body under `billing-purchase-<bpur id>`, and other return
  URLs before the first session are refused (`ReferenceRetryChanged`). A
  second session per row is what would let a stray expiry close a paid
  purchase.
- **`open → refunded_by_person`** (owner, 2026-12-09): a payment a person
  refunded in full before the completion arrived never reads `paid`.
- **`acknowledgePurchase` accepts `paid`** (owner, 2026-12-09): it stops the
  re-send and leaves the purchase `paid`, so a consumer that has nothing to do
  on `paid` alarms once.
- **The consumer's own calls notify nothing**: `completePurchase`,
  `refundPurchase`'s move to `refunding`, `purchase` and `replaces` expiring a
  row. The consumer already knows.
- **A status write stamps the send.** The hook's first try and the re-send's
  gap share `last_notified_at`; a failed first try goes again after 15
  minutes.
- **Every refund retry lists refunds before it creates.** An idempotency key
  lasts 24 hours and retries run 13 days; the listing keeps one refund per
  purchase.
- **Logs name the `bpur_` id, never the reference**, payment intent, refund
  id, URL or amount: a person needs the purchase to act, and the reference is
  the consumer's.
- **A completion that does not read back paid answers 200** with an error
  log: card only, so a redelivery would not change Stripe's answer.
- **The consumer comes from the handle, not each call.** `forConsumer` fixes
  it once, the types keep a consumer to its own products, and the hook never
  hands one consumer another's changes.
- **`charge.refunded` on a `refunded` purchase tells the consumer again**,
  with no refund listing: a redelivery repeats a lost first tell sooner than
  the 15-minute re-send would.
- **A refund event for an open purchase's payment answers 500.** The paid
  write may not have landed; a 200 would drop a person's refund for good,
  since Stripe does not resend an acknowledged event.
- **`catalogue()` lists plans only**, so the vendor catalogue a consumer
  reads does not change with products.

## Observability

- **Spans:** `billing.checkout`, `.portal`, `.catalogue`, `.check`, `.status`,
  `.grant`, `.revoke_grant`, `.webhook.handle` with `.verify` and `.apply`,
  `.access.apply`, `.reconcile`, `.sweep`, `.reapply`, `.prune_webhook_events`,
  `.forget_customer`, `.sync`, `.purchase`, `.purchase_status`,
  `.complete_purchase`, `.refund_purchase`, `.acknowledge_purchase`,
  `.forget_purchase`, `.products`, `.purchase_changes` (each hook call),
  `.reconcile_purchases`,
  `billing.stripe.<op>`, `billing.storage.<operation>`. On a Worker,
  Cloudflare traces each outbound call as a `fetch` span.
- **Metrics** (`src/metrics.ts`, [[shared/observability/metrics|metrics]]):
  `osn.billing.checkout.started`, `.portal.opened`, `.webhook.received`,
  `.subscription.transitions`, `.access.checked`, `.access.applied`,
  `.provider.request.duration`, `.reconcile.subscriptions`,
  `.purchase.started` (by outcome), `.purchase.transitions` (from, to,
  trigger), `.refund.outcomes`, `.purchase.notify` (source, outcome:
  `sent`, `failed`, `timeout`, `deferred`), `.purchase.resend` and
  `.purchase.stuck` (by waiting status). Every attribute is
  a closed union; an event type or status outside the known set is `other`.
  No id is ever an attribute. On Workers the meter records nothing, so every
  failure is also logged.
- **Never logged:** the secret key, the webhook secret, the `stripe-signature`
  header, the body. Errors carry Stripe's `code`, never its message; a storage
  error carries the SQLite error code (or the error's class name) and a fixed
  message, never the database's text, which can quote SQL and bound values.
  A purchase log carries the `bpur_` id at most. Errors: a hook that failed or
  timed out, a read-back not paid, not this purchase's or with no total, a
  completion on an `expired` purchase, a person's partial refund, an own
  refund failed, a refund given up or no longer watched, an `open` purchase
  no longer checked, a re-send past 48 hours, a cron check that failed, a
  refund listing longer than one page. Warnings: a refund
  create that failed and will be tried again, a failed refund that is not the
  purchase's.

## Known limits

These fail closed — no access or no paid period where one might be due — and
are repaired by the next delivery, reconcile or sweep, or not at all:

- An `invoice.paid` lost while the subscription is `past_due`, paid more than
  7 days into the period, is never read; that period stays unconfirmed.
- A paused subscription whose period does not move is re-fetched once per
  reconcile run that reaches it.
- A webhook whose access application could not finish answers 500; in a
  Stripe sandbox, retries stop after three attempts over a few hours
  ([[stripe-webhooks]]), and then only the sweep repairs the row.

For purchases, these are left to a person, each with an error log:

- An own refund still pending 30 days after it was asked for is no longer
  watched; the purchase stays `refund_failed`.
- An `open` purchase whose page reads back complete but not as its own paid
  purchase, or still open, is no longer checked a week after `expires_at`;
  it stays `open`.
- A refund by a person that fails on a `refunded_by_person` purchase leaves
  that status: no status leads back from it.
- A payment holding more than 100 refunds is judged on the first page.
