---
title: Cire self-serve upgrades
tags: [systems, cire, entitlements, tiers, payments, stripe]
related:
  - "[[cire-entitlements]]"
  - "[[stripe-webhooks]]"
  - "[[cire-billing]]"
  - "[[billing-worker]]"
  - "[[cire-registry]]"
  - "[[cire-vendors]]"
  - "[[cire-auth]]"
  - "[[cire-host-portal-layout]]"
  - "[[cire-development]]"
last-reviewed: 2026-12-17
---

# Self-serve upgrades — buying a plan tier

An owner of the wedding presses **Upgrade** on a locked module's nav row, pays on a
Stripe-hosted page that Cire's billing Worker opens, and the wedding moves up a plan tier — every module that
tier includes opens at once. The tiers themselves, and what each one opens,
are [[cire-entitlements]].

Two tiers are sold: **Gold** and **Crimson**. A wedding on Ivory can buy
either; a wedding on Gold can buy Crimson at an upgrade-from-Gold price; a
wedding on Crimson has nothing to buy. The one-off `premium_templates`
entitlement is comp-only.

A wedding can also reach a paid tier without paying: an operator's comp, or an
unlock code an owner redeems ([[cire-entitlements#Unlock codes]]). A code is
refused (409 `purchase_in_flight`) while a checkout for the wedding can still be
paid. A checkout paid after a code had raised the wedding anyway — once the
checkout's 24 hours had passed with its webhook still failing — is refunded
automatically (`already_held`, below), never kept for a tier the wedding
already held.

---

## The one rule everything else follows

**Only Stripe's own word raises a wedding's tier for a purchase**: a
signature-verified webhook, or the daily reconciliation's read of the session
with the platform's secret key. For a purchase the billing Worker holds it is
that Worker's `purchaseStatus`, which Stripe's webhook to the Worker set
([[#Settling a purchase the billing Worker holds]]). The browser's return from
Stripe polls; it never asserts. A hand-typed `?upgrade=…` therefore buys nobody anything.

---

## Who holds the payment

A purchase row and a refund record each say who holds the money, in
`billing_shape` (`paymentHolder` in `cire/db/src/schema.ts`):

| `billing_shape` | Holder | Moved by |
| --- | --- | --- |
| `stripe_platform`, the default | Cire's own Stripe account | the platform webhook and the daily reconciliation, in `cire/api/src/services/upgrades.ts` |
| `billing_worker` | Cire's billing Worker, on its own Stripe account ([[cire-billing#Products]]) | `cire/api/src/services/upgrade-settle.ts`, from the Worker's purchase-change queue |

Each path names its own value in every write, so neither can move the other's
records. Every purchase an owner starts is `billing_worker`: cire-api asks the
Worker for its products and opens each page through the Worker's `purchase`
([[#Buying through the billing Worker]]). A `stripe_platform` row is one cire
sold on its own Stripe account before that, on dev alone; the platform webhook
and the daily reconciliation still settle those, and nothing starts a new one.
From [[#Two Stripe relationships, deliberately kept apart]] to
[[#Settling a purchase the billing Worker holds]], this page describes the
`stripe_platform` path.

---

## Buying through the billing Worker

The upgrade routes mount wherever cire-api has the `BILLING` binding, which is
dev alone: production binds no billing Worker, so its bundle holds no upgrade
route at all (`cire/infra/tests/workerd/routes.test.ts`). The routes sell only
while `WEDDING_UPGRADES_ENABLED` is `"true"`: off, the catalogue lists nothing
and the start answers 404 `not_purchasable`, while the return poll and the
queue keep settling what was already paid. The dev stack sets it to `"true"`,
an investigation stage (whose Worker sells nothing) to `"false"`, and
`dev-env` and the E2E stack set it beside a local billing Worker. The service is
`createUpgradeShop` in `cire/api/src/services/upgrade-shop.ts`;
`createBillingUpgradeShop` beside it builds it over the binding as `createApp`
mounts it.

**What is for sale** comes from the Worker's `products()`, never from cire-api:
the products and their prices live in `cire/billing/src/products.ts`
([[cire-billing#Products]]). Each move maps to one product:

| Move | Product | Price (AUD, tax included) |
| --- | --- | --- |
| Ivory to Gold | `wedding_gold` | 79.00 |
| Ivory to Crimson | `wedding_crimson` | 149.00 |
| Gold to Crimson | `wedding_crimson_from_gold` | 70.00 |

A product the Worker does not list, lists as unavailable, or lists with no
amount is not for sale. A Gold wedding is never offered `wedding_crimson`. The
catalogue calls `products()` with a 3-second budget and answers 502
`payment_provider_unavailable` when the Worker cannot be reached, which the
portal shows as its failed state; any refusal (`purchases_off`,
`purchase_disabled` and the rest) answers an empty list.

**The start** (`startPurchase`) reads, in one statement, the wedding's tier and
its pending row with that row's holder, product, from-tier and session. A tier
already held answers 409 `already_held`, and a `stripe_platform` row that is not
stale answers 409 `processing`, both before any call to the Worker; then it asks
`products()`, with 10 seconds. Then:

| The pending row | Call to the Worker |
| --- | --- |
| None | `purchase({ reference: <new id> })` |
| A `billing_worker` row for the same product and from-tier | `purchase({ reference: <that row> })`: the Worker hands back the open page (`reused: true`) |
| Any other `billing_worker` row | `purchase({ reference: <new id>, replaces: <that row> })`: the Worker closes the old page first |
| A `stripe_platform` row with no session, older than `STALE_PENDING_MS` | closed as `failed`, then a new purchase |
| Any other `stripe_platform` row | 409 `processing` |

Where the Worker says the old page cannot go out — `reference_used` or
`purchase_unsettled` to a reuse, `purchase_unsettled` to a replace — the start
settles that row once from `purchaseStatus` (the same settle the queue runs),
then reads again from the primary and decides once more. That second pass never
settles and calls `purchase` at most once, so a start makes at most two
`purchase` calls. If the row is still `pending` on the second pass, a
`purchase_unsettled` answers 409 `processing`, and a `reference_used` (a page
past its expiry that the Worker's cron has not closed) replaces it. Every other
refusal maps in one exhaustive `switch`: `unavailable` is 502;
`purchases_off` and `purchase_disabled` are 404 `not_purchasable`;
`unknown_product`, `product_unavailable`, `invalid_reference` and the like are
404, logged at error, and `return_url_refused` logs
`BILLING_PURCHASE_RETURN_ORIGINS does not hold the portal origin`.

The new row is written in one batch with the closes it needs: the replaced
`billing_worker` row goes to `expired`, but only when the Worker's replace
succeeded, and a stale old-shape row goes to `failed`. The insert is an
`INSERT … SELECT` from `weddings` that lands only while the wedding is live and
still on the tier the start read; nothing landed, or the one-pending index
refusing it, answers 409 `processing`.

The whole start has one budget, `START_BUDGET`, 20 seconds. With less left than
a `purchase` call's 10 seconds it answers 409 `processing` rather than call; with
less left than one 3-second settle call it answers the same rather than settle;
and it cuts a settle short where the budget ends. The Worker's calls are safe to
make again, and the queue settles whatever a start leaves, so a cut start loses
neither a payment nor a grant.

**The return poll** (`GET /purchases/:id`) settles a `billing_worker` row still
`pending` before it answers, with a 3-second budget per Worker call. When the
settle's last round wrote nothing, the poll answers the row that round read from
the primary; after a write, it reads the row again from the primary. It has its
own per-organiser limiter, 30
a minute, so a return that polls does not spend the start's ten. The start's
and the poll's inline settles count in `cire.upgrade.inline_settles`.

The Worker's purchase changes reach cire-api through the queue on dev
([[#Settling a purchase the billing Worker holds]]). Locally there is no queue:
the local billing Worker POSTs each change to cire-api's Bun server
([[#Local development]]).

---

## Two Stripe relationships, deliberately kept apart

This is the fact that shapes the whole design.

|                    | Gifts                              | Upgrades                            |
| ------------------ | ---------------------------------- | ----------------------------------- |
| Merchant of record | The couple                         | **cire**                            |
| Charge type        | Direct, on their connected account | Platform                            |
| Endpoint           | `POST /api/stripe/webhook`         | `POST /api/stripe/platform-webhook` |
| Signing secret     | `STRIPE_WEBHOOK_SECRET`            | `STRIPE_PLATFORM_WEBHOOK_SECRET`    |
| `event.account`    | Always present                     | Must be **absent**                  |

> [!important]
> A Stripe endpoint is scoped either to the platform or to connected accounts, and each carries its own signing secret while a verifier holds exactly one. So an upgrade branch inside the Connect route would be a branch **no event could reach** — unreachable in production and green in every test, because a test signs with whatever secret it is handed. That is why there are two endpoints rather than one route with a branch.

The separate secret is the security boundary; the absent-`account` check is
belt and braces behind it, so a connected account naming itself still grants
nothing.

**Both endpoints are exempt from the CSRF origin guard** by exact path
(`cire/api/src/lib/origin-guard.ts`). Stripe sends no `Origin`, so without the
exemption the guard 403s every delivery before its signature is checked and
Stripe retries the 403 for days. Both are mounted after `createApp`'s route
chain, and so after the guard; no type limit keeps them there
([[cire-development#Mounting a route]]).

---

## Flow

The flow of a `stripe_platform` purchase, which nothing starts now:

```mermaid
sequenceDiagram
    participant H as Host (portal)
    participant A as cire-api
    participant S as Stripe
    H->>A: POST /upgrade/session {tier, module}
    A->>A: wedding already on tier or above? → 409 already_held
    A->>A: no Price for this move? → 404 not_purchasable
    A->>S: read the Price's amount (cached)
    A->>S: close any legacy page still payable
    A->>A: pending purchase? → reuse / expire it / 409 processing
    A->>A: INSERT purchase (pending, from_tier, Price + amount)
    A->>S: create platform Checkout Session
    A->>A: store session id (conditional)
    A-->>H: {purchaseId, url, reused}
    H->>S: pay
    S-->>H: return to /?w=&m=&upgrade=
    S->>A: checkout.session.completed (platform webhook)
    A->>A: not the session the row holds? → nothing (not ours)
    A->>A: can grant? one batch: flip status → raise tier → platform_sales
    A->>S: cannot grant? mark refunding → POST /v1/refunds
    H->>A: GET /upgrade/purchases/:id (poll)
    A-->>H: {status, tier} → granted: refetch weddings → modules unlock; refunded: say so
```

---

## Routes

All under `/api/organiser/weddings/:weddingId/upgrade`, in
`cire/api/src/routes/upgrade.ts`.

| Route                | Gate      | Answers |
| -------------------- | --------- | ------- |
| `GET /catalogue`     | member    | `{ tier, upgrades: [{ tier, fromTier, title, blurb, amountMinor, currency }] }` — the wedding's tier and only the tiers above it, each priced for the move from where the wedding is |
| `POST /session`      | **owner** | Body `{ tier: "gold" \| "crimson", module? }` → `{ purchaseId, url, reused }`. 404 `not_purchasable` · 409 `already_held` · 409 `processing` · 502 `payment_provider_unavailable` |
| `GET /purchases/:id` | member    | `{ purchase: { status, tier } }`. Wedding-scoped, so another wedding's id is not found. `tier` is `null` only for a legacy product that names no tier |

Owner-only on the write, matching the Connect onboarding route: it names a
card. The session route reads its body by hand and decodes it whole against
`StartUpgradeSessionBody` (`cire/api/src/schemas/upgrade.ts`) before the
service sees any of it, the same sentinel-parse idiom as every cire write
route ([[cire-development]]): `tier` must be one of `PURCHASABLE_TIERS` and
`module` a string of at most 32 characters. Any other body, including one that
is not JSON, answers 404 `not_purchasable`. `module` is then checked against
the portal's module list and anything else lands on `overview`, so a request
body can never put an arbitrary string into a URL Stripe redirects to. Stripe
returns the organiser to
`<organiser origin>/?w=<weddingId>&m=<module>&upgrade=<purchaseId>`, and to the
same URL without `upgrade` on cancel.

> [!warning]
> These routes carry **no** tier gate. Gating the route that sells a tier on
> that tier is a 402 loop. The role gates still read the wedding's tier in the
> query that finds the caller's seat, and that is what the catalogue prices
> from, so it costs no query of its own. See [[cire-entitlements]].

They are mounted after `createApp`'s route chain, wherever the `BILLING`
binding is ([[#Buying through the billing Worker]]). The platform webhook mounts
on its own condition: a Stripe client and a `STRIPE_PLATFORM_WEBHOOK_SECRET`
that, on a deployed tier, differs from `STRIPE_WEBHOOK_SECRET`
([[cire-development#Mounting a route]]). The catalogue and the start share one
per-organiser limiter, ten a minute; the poll has its own, thirty a minute.

---

## Pricing

cire-api stores no price. What each move costs is the billing Worker's product
(`cire/billing/src/products.ts`, [[#Buying through the billing Worker]]), and
the amount a person paid is what the Worker reports once the page is paid. The
marketing site publishes the offer as text in `cire/landing/src/lib/plans.ts`
(Gold A$79, Crimson A$149, A$70 from Gold to Crimson), checked by hand against
those products before a release: change a product, change that file
([[cire-landing#Pricing]]). The title and blurb for each tier are product copy
that ships with the release (`UPGRADE_COPY` in
`cire/api/src/services/upgrade-shop.ts`).

A `stripe_platform` row records the Stripe Price it charged (`price_id`,
`price_amount_minor`, `price_currency`). Those rows settle as before; no tier
holds a Price var any more.

---

## The two failures this is built against

### Charging twice for one tier

A webhook can lag — seconds normally, days if the Worker answered 500 and
Stripe is retrying. An organiser who paid, saw nothing unlock and pressed
Upgrade again must not get a second payment page.

A wedding has **at most one pending purchase, whatever it buys**: the partial
unique index `wedding_upgrade_purchases_one_pending_uniq` is on `(wedding_id)
WHERE status = 'pending'`, whoever holds the payment.

The start through the billing Worker leaves the Worker to close and reuse
pages ([[#Buying through the billing Worker]]). What follows is how the old
start, which sold `stripe_platform` rows, did it.

First it closed every **legacy page** that may still take money. The tier
migration marked each pending per-module purchase `expired` in D1, but a
database write cannot close a Stripe session, which stays payable for a day
after it opened (sessions are created with no `expires_at`). So the opening
read also returns rows that are `expired`, hold a session, buy a product that
is not a tier, and opened less than a day ago (`CHECKOUT_SESSION_LIFETIME_MS`).
Each is probed: an open one is expired at Stripe; one that is `complete`, that
Stripe will not expire, or that cannot be probed answers **409 `processing`**.
englishstreetventures/osn#1315 removes this with the legacy rows.

For a `stripe_platform` row, the old start resolved the pending purchase **before** it ever reached an insert:

| Pending purchase | Action |
| --- | --- |
| Its session is `open`, same tier and same from-tier | Return that URL (`reused: true`) — the double-press fix |
| Its session is `open`, a different product | Expire it at Stripe (`POST /v1/checkout/sessions/{id}/expire`), close the row, insert. A refused expire answers **409 `processing`** — it may have been paid meanwhile |
| Its session is `complete` | **409 `processing`**. Never insert: the money has very likely moved, and the wedding's tier with it |
| Its session is `expired` | Close the row, then insert |
| The probe failed | 409 `processing` — failing to reach Stripe is not evidence a session is dead |
| No session yet, younger than `STALE_PENDING_MS` | 409 `processing` — another request's Stripe call is in flight |
| No session yet, older | Close it as `failed`, then insert |

So a Crimson click is never handed a Gold payment page, and two pages for the
same wedding can never both be paid.

`retrievePlatformCheckoutSession` returns a **state** rather than the nullable
URL the gift reader returns, because here `complete` and `expired` need
opposite answers.

The index is the backstop behind all of this, never the control flow. The
insert goes through `Effect.tryPromise`, and `upgradeConflictReason` turns a
violation naming `wedding_upgrade_purchases.wedding_id` into the 409
`processing` (SQLite names the columns a conflict was on, never the index);
`dbQuery` alone would make it a defect, a 500.

### Taking money and granting nothing

**A paid checkout of ours upgrades the wedding, or is refunded.** When it
cannot grant, cire gives the money back through Stripe on its own. Nobody is
charged for nothing.

#### Which payments are ours

The purchase id comes from `client_reference_id`, which any payment on this
Stripe account can carry: a Payment Link lets the payer set it. So the id proves
nothing. **The session the purchase row holds** does. Only `startPurchase`
writes `checkout_session_id`, from Stripe's answer to cire's own create call,
and it hands the payment page out only after that write lands. That session
sold exactly the Price the row recorded (`price_id`, `quantity: 1`, no
promotion codes), for the row's tier. So settle needs no amount check and no
Stripe read to know the payment bought this tier.

A payment for any other session, a purchase id cire never wrote, or a row that
holds no session yet grants nothing and is not refunded: it is not cire's to
keep or to give back. Each is `unknown`, and the wrong-session case is logged at
error (`upgrade settle for a session the purchase does not hold`).

#### What a paid session of ours settles to

Settle grants whatever amount Checkout charged (tax, a discount or a converted
currency included), and a Price changed in Stripe while the page was open still
grants. What arrived is recorded on the row and in `platform_sales`.

It refunds instead, in this order of reasons, logged at error as
`upgrade settle refunding a payment it cannot grant`:

| `reason` | When |
| --- | --- |
| `no_tier` | The product maps to no tier (a legacy row) |
| `wedding_not_live` | The wedding is soft-deleted, or gone |
| `unknown_tier` | The wedding's tier is a value no build knows (only hand-written SQL makes one), which the grant cannot raise from |
| `not_from_tier` | The purchase was priced as an upgrade from a tier (the from-Gold Crimson Price, the difference between the tiers) and an operator has since lowered the wedding below it. Granting would sell the whole tier at the difference's price. The owner's call |
| `already_held` | The wedding already holds the tier or above, raised by something other than this purchase (an operator's comp, or an unlock code once the checkout's 24 hours had passed). A wedding this purchase raised itself (`tier_granted_by = 'stripe:<id>'`) is a grant whose status flip never landed, and settles as a grant |

Statuses a payment for the row's own session settles from: `pending`, and
`expired`, `failed` and `mismatch`, since a session can be paid in the moment
before its row is closed. `mismatch` is a row an earlier release refused for a
payment of another amount; nothing writes it now, and a resend of its own
session's `checkout.session.completed` from the dashboard settles it.

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> succeeded: paid, can grant
    pending --> refunding: paid, cannot grant
    refunding --> auto_refunded: Stripe accepts the refund
    refunding --> refunded: already refunded by hand
    refunding --> refund_failed: disputed, no payment, or given up
    auto_refunded --> refund_failed: refund.failed from the bank
    succeeded --> refunded: grant-tier.ts --lower
    pending --> expired: session expired
```

#### One payment, one outcome

The grant and the refund claim are each a write guarded on the row still being
open and the session being its own, and each reads the row back in the same D1
batch. Whichever lands first decides; the other follows what it reads.

- **The grant** is one batch: flip the row to `succeeded`, raise the tier, write
  the sales row, read the status back. The raise and the sale run only while
  the row reads `succeeded` (`tierGrantStatement`'s `onlyIf`, and an
  `INSERT … SELECT` from the row), and the flip itself carries the read's
  decision — the wedding live, below the tier and still on the tier the
  purchase was priced from, or raised by this purchase. So a delete, a comp, a
  lowering or a refund claim landing between the read and the batch grants
  nothing; a fresh read then refunds it. The raise carries the from-tier
  condition on a replay too.
- **A row already `succeeded`** is a replay. The grant and the sale run again,
  both idempotent, and it never refunds, whatever has happened to the wedding
  since: the money bought the tier when it arrived.

> [!important]
> **Nothing may short-circuit on "this row already reads succeeded".** Every delivery for a granted purchase re-runs the grant and the sales insert. A test pins this, and it fails the moment an early return on a replayed delivery is added.

#### The refund

The row moves to `refunding` **before** Stripe is asked, recording the payment
intent and what arrived, so no later delivery can grant it. The same batch
writes the refund's record, `platform_refunds`: the purchase id, product,
payment intent, amount, reason and status, with no foreign key, no wedding id
and no profile id, so it outlives the purge; it is pseudonymous, not anonymous,
since its PaymentIntent and refund ids open the charge in Stripe. Cire keeps it
for 7 years from its `created_at` ([[retention]]). Every later move of the refund
(`auto_refunded`, `refunded`, `refund_failed`) changes the record and, while it
exists, the purchase row, in one batch; the record decides. Then
`POST /v1/refunds` with the payment intent and `metadata[purchaseId]`, a full
refund, under one idempotency key per purchase, `cire-upgrade-refund-<id>`:

| Stripe answers | Row | Outcome |
| --- | --- | --- |
| A refund (`succeeded`, `pending`, `requires_action`) | `auto_refunded`, `refund_id` = `re_…` | `auto_refunded` |
| `charge_already_refunded`, and a refund of the PaymentIntent names this purchase | `auto_refunded` with that refund's id (cire's own refund, whose answer was lost) | `auto_refunded` |
| `charge_already_refunded`, no refund names it | `refunded` (a person did it) | `refunded` |
| `charge_disputed`, or no payment intent to refund | `refund_failed`: the dispute decides the money, or there is none to find | `refund_failed` |
| An in-progress idempotency `409` | stays `refunding`, warning (`upgrade refund in progress elsewhere`) | `refunding` |
| No answer: Stripe unreachable, a timeout, a body nobody could read | stays `refunding`, `upgrade refund failed` at error; a refund may exist at Stripe, so this never counts towards the give-up | `refunding` |
| Any other refusal Stripe answered | stays `refunding`, `upgrade refund failed` at error with Stripe's code | `refund_failed` |

The webhook answers **200** to a refused refund. Stripe keeps a refusal under
its idempotency key for at least a day and replays it, so a redelivery would
only repeat it and count against the endpoint until Stripe disabled it. The
next fresh attempt comes from the daily reconciliation, a day or two later.

Once Stripe accepts a refund cire made, every owner of the wedding gets an
email (`upgrade-refund`, through the owner-notice sender in
`cire/api/src/lib/owner-notice-email.ts`): the wedding, the tier, the amount
refunded and cire's contact address, and no reason, since a reason can be
another owner's act. It is sent once per refund: only the call whose write
moved the record to `auto_refunded` sends, and `owners_notified_at` is written
once the notice has gone out, so an empty one means the owners were not
mailed. A replay, the reconciliation's
retry, a refund a person made and a payment that is not cire's mail nobody,
and nobody is mailed when the purge has taken the wedding. The webhook sends
the mail after it has answered Stripe (the Worker's `waitUntil`), so a slow
osn-api or Resend never holds a delivery open; the daily run sends it in the
run. Either way the send has 20 seconds, and spends a refund budget of the
wedding's own (`refund:<wedding id>`, 30 emails a UTC day), apart from the
owner-change notices'.

A refund Stripe accepted can still fail at the bank — a closed card. Stripe
sends `refund.failed`; when its refund id is the one the row recorded, or the
row is still `refunding` with none recorded (cire's call timed out after Stripe
took it), the row moves to `refund_failed` with that id, and the refund's own
late success never overwrites it. Either way, and also when no row holds
it any more (the purge took a deleted wedding), it is logged at error as
`upgrade refund failed at the bank` and counted. The money is back in cire's
balance, and a person has to return it.

#### The daily reconciliation

Cron job 13 (`reconcile` in `cire/api/src/services/upgrades.ts`) finishes what
a webhook could not. It runs wherever there is a `STRIPE_SECRET_KEY`, without
the platform webhook's secret: a refund cire owes is asked for even where
upgrades are not sold any more. Each run works at most `RECONCILE_PER_RUN` (2)
rows from one queue across both kinds below, least recently moved first
(indexes on `(status, updated_at)` of each table), so refunds Stripe keeps
refusing cannot keep a paid checkout waiting:

- a **`refunding`** refund, read from its record, so it completes after the
  purge has taken the purchase row: the refund is tried again. One Stripe still refuses
  13 days after cire decided to refund (`REFUND_GIVE_UP_MS`, from the record's
  creation) moves to `refund_failed`,
  logged `upgrade refund given up; a person must return the money`, and the
  daily asking stops. One whose call went unanswered, or that another
  delivery is still making, is never given up on. A refund Stripe accepted
  after a give-up still lands as `auto_refunded`;
- a **`pending`** row whose session is older than a day: its session is read
  from Stripe, with the charge. A paid one is settled exactly as the webhook
  would (grant, or refund). One paid and already refunded in full in the
  dashboard is marked `refunded`, never granted; a part refund still grants.
  Stripe's own `expired` closes it `expired`. Anything else stays.

A row whose step fails is moved to the back (`updated_at`), so one that keeps
failing cannot hold every run's places; a row read but not worked keeps its
place. This is what makes a storage error that
outlasts Stripe's retries end in a grant rather than a payment for nothing.

A cron job of its own (`reportRefundsWaiting`) counts the `refund_failed`
refunds each day, whoever holds the payment, and while there are any logs
`upgrade refunds waiting for a person` at error with the count. It runs on
every tier, with or without a `STRIPE_SECRET_KEY`, since a refund the billing
Worker gave up on needs a person whether or not cire holds a key.

Another (`reportTiersStillHeld`), on the same terms, counts the `refunded`
purchases whose wedding still has what they paid for, and while there are any
logs `refunded upgrades still hold their tier` at error with the count. It
counts a purchase when cire recorded its sale, the wedding is live, its tier
came from a purchase (`tier_source = 'purchase'`) and is the product's or
higher, and no other `succeeded` purchase of that product or a higher one pays
for it. Such a purchase pays for the tier when it started from Ivory or was
bought after the refund: Crimson bought as an upgrade from Gold does not pay
for the Gold under it.

#### For a person

These steps are for a `stripe_platform` purchase. For one the billing Worker
holds, refund the whole payment in billing's Stripe dashboard and write nothing:
the Worker reports `refunded_by_person`, and settle marks the row and the
record.

**Before refunding an upgrade by hand that has not settled** (`pending`,
`expired`, `failed` or `mismatch` — its webhook kept failing, say), mark the row
first, so no later delivery or resend grants a tier for money already given
back: `UPDATE wedding_upgrade_purchases SET status = 'refunded', updated_at =
unixepoch() WHERE id = '<purchase id>' AND status IN ('pending', 'expired',
'failed', 'mismatch');`, then refund it in the dashboard. Settle grants
nothing for a `refunded` purchase.

A `refund_failed` refund is money cire owes. Return it from the Stripe
dashboard (the refund or the PaymentIntent names the purchase in its metadata),
then mark its record, and the purchase row while it exists, so nothing asks
again: an operator-authorised production D1 write, both statements in one
`--command`, the record's first: `UPDATE platform_refunds SET
status = 'refunded', updated_at = unixepoch() WHERE purchase_id = '<purchase id>'
AND status = 'refund_failed';` and `UPDATE wedding_upgrade_purchases SET status = 'refunded', updated_at =
unixepoch() WHERE id = '<purchase id>' AND status = 'refund_failed' AND EXISTS
(SELECT 1 FROM platform_refunds WHERE purchase_id = '<purchase id>' AND status =
'refunded');`. Never
on a `refunding` row: cire is still asking Stripe for that refund, and one
that lands after a refund by hand pays the buyer twice.

**When the log says `refunded upgrades still hold their tier`**, a person has
refunded an upgrade and the wedding still has it. This holds whoever took the
payment. An operator finds the weddings with

```sql
SELECT p.id, p.wedding_id, p.entitlement, p.from_tier, w.tier
FROM wedding_upgrade_purchases p
JOIN weddings w ON w.id = p.wedding_id
JOIN platform_sales s ON s.purchase_id = p.id
WHERE p.status = 'refunded' AND w.tier_source = 'purchase' AND w.deleted_at IS NULL;
```

which also lists a wedding whose tier another purchase still pays for; leave
that one alone. For each of the others, run `grant-tier.ts`
([[cire-entitlements#Changing a wedding's tier by hand]]), which prints the SQL:

- to take the tier back, with `--lower` and the tier the wedding has still paid
  for: `from_tier`, unless that was refunded too;
- to let the wedding keep it, with `--lower` and the tier it has now. That
  records the tier as a comp, with the operator's name, and lowers nothing.

Either one sets `tier_source` to `comp`, which ends the daily line.

Card-only sessions (`payment_method_types=[card]`) mean none can complete
unpaid, so `async_payment_succeeded` is deliberately not handled. The unpaid
check stays anyway — granting on an unpaid session is the one mistake a retry
cannot undo.

A purchase records `from_tier` (`ivory` or `gold`), which is what tells a
Crimson bought outright from one bought as an upgrade from Gold; the grant
records `tier_source = 'purchase'` and `tier_granted_by = 'stripe:<purchase
id>'` on the wedding.

---

## Settling a purchase the billing Worker holds

The Worker tells cire that a purchase changed, and cire reads the rest. On dev,
cire-api consumes `billing-events-cire-dev` ([[cire-billing#Queues]]): its
`queue` handler (`cire/api/src/index.ts`) takes a batch of at most four
messages, one at a time, and gives each reference to `createPurchaseSettler`
(`cire/api/src/services/upgrade-settle.ts`). The message's own `status` is not
used, so a message that comes twice, late or out of order does no harm. No
other tier has the queue.

A settle goes round at most three times. Each round does three things, in this
order:

1. It reads cire's row, sale and refund record in one query, from the primary
   and not from a replica ([[d1-read-replication]]).
2. It reads `purchaseStatus`.
3. It takes one step from the table.

A step that writes sends one batch. Every write in it names the status the round
read for the row and for the refund record, or that there was none, so it
changes nothing when another settle moved either one first. A batch that changed
nothing sends the settle round again, to read both sides afresh. One that landed
is followed at once by its call to the Worker, so the Worker hears about a sale
or a refund only after cire has its record. A settle that reaches no end in
three rounds logs `upgrade settle could not decide` and goes back to the queue.

### The settle table

"Open" is a row in `pending`, `expired`, `failed` or `mismatch`.

| The Worker says | Cire holds | Step |
| --- | --- | --- |
| `open`, `refunding` | anything | Nothing: the Worker sends another change when it moves |
| `expired` | an open row | The row moves to `expired` |
| `expired` | no row | Nothing; logged at info |
| `paid` | a sale | `completePurchase`: the sale was recorded and the call lost |
| `paid` | a refund record in `refunding` | `refundPurchase` |
| `paid` | a refund record in `refund_failed` | The record and the row go back to `refunding`, then another round, which calls `refundPurchase` |
| `paid` | an open row the payment can upgrade | One batch: the row to `succeeded`, the tier raised, the `platform_sales` row. Then `completePurchase` |
| `paid` | an open row it cannot upgrade, for a reason in [[#What a paid session of ours settles to]] | One batch: the row to `refunding` and the refund record. Then another round, which calls `refundPurchase` |
| `paid` | nothing: no row, sale or record | The refund record alone, reason `wedding_not_live`. Then another round, which calls `refundPurchase` |
| `refunded` | a refund record in any state | The record and the row move to `auto_refunded`, then acknowledge, then the owners' email where it has not gone |
| `refund_failed` | a refund record in `refunding`, `auto_refunded` or `refund_failed` | The record and the row move to `refund_failed`, logged at error, then acknowledge |
| `refunded_by_person` | anything | The row and the record, where they exist, move to `refunded`, then acknowledge |
| `completed` | a sale | Nothing |
| `completed` | no sale | Nothing is written; logged at error as `upgrade settle for a completed purchase with no sale`. A restore of `cire-db` is how it comes about ([[backup-dr]]) |
| anything else | | Records it cannot place, below |

A step writes only where the records differ from what it would write, so a
change delivered again costs one read, `purchaseStatus` and at most one more
call.

**Records it cannot place.** Settle writes nothing. The first round to find them
goes round again, since a grant or a refund that lands between the two reads of
one round can look like this. When the next round finds the same, settle logs
`upgrade settle found records it cannot place` at error and counts `unknown`. A
`completed` purchase with no sale takes the same two looks. Besides a pair the
table does not hold, these are a row or record that says `stripe_platform`, a `paid`
purchase whose product or amount is missing or unknown, and one whose product
is not what the row bought: `wedding_gold` is Gold, `wedding_crimson` is Crimson
from Ivory, `wedding_crimson_from_gold` is Crimson from Gold. A `paid` one is not
acknowledged, so the Worker sends it again and, after 48 hours, logs it as stuck
([[billing#Telling the consumer]]): the money is held and nobody has been given
anything for it. A refund state is acknowledged, so it is logged once: cire has
no record to correct, and the Worker keeps its own.

**Answers from the Worker.**

| Answer | What settle does |
| --- | --- |
| `unavailable`, `purchases_off`, or cire's own database fails | The message goes back to the queue: five retries, a minute apart, and after those the Worker's re-send |
| `refundPurchase` answers `refunding` or `refunded` | Done: the Worker sends a change when that refund lands, and the record moves then |
| `refundPurchase` answers `refund_failed`, or refuses with `purchase_state_refused` | Another round, which records what the purchase has become |
| `purchase_state_refused` from any other call | Done, at info: the purchase moved on, and the Worker sends that change too |
| `acknowledged: false` | Another round, which settles the new status |
| Any other refusal, `purchase_not_found` among them | Done, at error as `upgrade settle refused by the billing Worker` |

**The owners' email** says what [[#The refund]] describes and goes at most once,
after the Worker has accepted the acknowledgement of `refunded`. The settle that
sends it first sets `owners_notified_at`, in a write that matches only while the
record is `auto_refunded` and the column is empty, so two settles at once send
one email. What the sender answers decides whether the column stays set:

| The sender answers | `owners_notified_at` |
| --- | --- |
| `sent` | Stays |
| `not_sent`: nothing went out, for want of an address, of budget or of a key, say | Set back to null |
| `unknown`: a send began and its end was not seen, or it took over 20 seconds | Stays, and settle warns `upgrade refund notice failed`. A second email about the same money is worse than none |

Null on an `auto_refunded` record, while its purchase row exists, therefore
finds the owners nobody mailed; another settle of that purchase mails them. A
settle whose third round is the one that would send leaves the email to the next
delivery, so that no run passes its query limit.

**A refund by a person after a grant** leaves the tier where it is. The settle
that moves the row logs at error, once, that the wedding may still hold it, with
the purchase's id, and a daily count finds the wedding until somebody acts
([[#For a person]]).

> [!warning]
> The Worker sends an `expired` change once, and `expired` is not one of the
> states it sends again. A row whose message was lost stays `pending`. The start
> therefore settles the wedding's open row from `purchaseStatus` whenever the
> Worker says its page cannot go out ([[#Buying through the billing Worker]]);
> without that, the wedding could never buy again.

The proof is `cire/api/tests/workerd/upgrade-queue.test.ts` (in `test:d1`): the
deployed cire-api bundle, a real D1 and the local billing Worker
([[billing-worker#Running it locally]]), with a grant, a refund, an expiry and a
purged wedding, and one wedding that starts Gold, replaces it with Crimson,
pays and polls. What a batch costs in queries is in
[[free-tier-limits#Cloudflare D1]].

---

## The portal

`UpgradeDialog` (`cire/host/src/components/UpgradeDialog.tsx`) is mounted
**once** for the whole nav, not once per locked row, and afresh for each offer.
It sells the tier the row's lock names ([[cire-host-portal-layout]]). The
co-host panel mounts its own, afresh for each offer too, selling the tier the
people limit names and returning the owner to Settings
([[cire-entitlements#People limit]]):

- It is a `Modal`, the platform `<dialog>` ([[native-dialog-over-kobalte]]):
  Tab stays inside, Escape and the backdrop close it, and the page behind is
  inert. Focus opens on **Cancel**, so an Enter held from the nav card never
  carries on into a checkout. Closed, focus goes back to the locked row, or to
  the sheet's trigger when the offer came from the sheet. `ModuleSidebar`
  portals it to `<body>`: the sheet marks the app root `aria-hidden` while it
  is open and lifts that a frame after it closes, so a dialog opened from the
  sheet in place would take focus inside a hidden subtree.
- A checkout that could not start is said inside the dialog, not in a toast:
  the toaster sits behind the modal, inert, so its message would be painted and
  never announced. A refusal that closes the dialog (`processing`,
  `already_held`) closes it before it raises its toast.
- It prices from the cached catalogue (`lib/upgrade-store.ts`), fetched the
  first time a dialog opens.
  A failed fetch does not loop: the dialog keeps an "already tried" flag
  apart from its loading and failed state, which a failure resets, so only
  reopening the dialog tries again.
- The eyebrow reads **Upgrade from Gold** when the entry's `fromTier` is Gold,
  so the smaller figure is not read as Crimson's full price.
- A catalogue `tier` at or above the one on offer reads as already held, and
  offers no button; so does a tier the catalogue does not list ("not available
  on this site yet").
- It posts `{ tier, module }`, so Stripe returns the organiser to the module
  they asked for.
- A `processing` refusal tells the organiser to wait. Inviting a second payment
  there is the client half of the double-charge guard.

The return from Stripe carries its receipt in the **query**, not the fragment
— the portal is hash-routed, so the hash is the route:

```
https://host.cireweddings.com/?w=<weddingId>&m=<module>&upgrade=<purchaseId>
```

`readUpgradeReturn` (`cire/host/src/lib/upgrade-return.ts`) validates it, and
`OrganiserApp` strips those params the moment it reads them: `setRoute`
rebuilds the URL as `pathname + search + hash` on every hash write and the
login bounce carries `search` through, so anything left behind would re-run
the poll on every later navigation. It then polls with a bounded backoff, and
each status the purchase reaches ends the poll its own way:

| Status | What the portal does |
| --- | --- |
| `succeeded` | Drops the cached catalogue, refetches the wedding list — which is what the nav locks by, so that is what unlocks the modules — and names the tier bought in a success toast |
| `failed`, `expired` | Error toast: "That payment did not go through. Nothing was charged." |
| `refunding`, `auto_refunded`, `refund_failed` | Error toast, pinned until closed: "Your payment could not upgrade this wedding, so we are refunding it in full. Questions? Write to us at <address>.", the address being `LEGAL_ENTITY.supportEmail` from `@shared/legal`, as a `mailto:` link (`proseLinkClass()`). Pinned because the receipt is gone from the URL and nothing else in the portal says it again, and held until no modal dialog is open, since a toast over one is never announced |
| `refunded` | Info toast: "That purchase was refunded, so it no longer applies to this wedding." A person refunded it, so the poll meets it on a return URL opened again |
| Still `pending` (or a legacy `mismatch`), not found, or unreadable at the last attempt | Info toast: "Your payment is still being confirmed. This page will show it once it is." |

After any refund status the portal reads nothing again: nothing was granted.
A soft-deleted wedding's poll is refused like every organiser read of it, so
its owners are not told in the portal; Stripe's own refund receipt reaches the
payer when the dashboard's customer email for refunds is on.

---

## Retention and compliance

`wedding_upgrade_purchases` (migration 0061) cascades from `weddings.id` like
every other cire table. `platform_sales` deliberately does **not**: no foreign
key, no wedding id, no profile id. cire is the merchant of record for an
upgrade, so the record of money cire took must not die with the wedding row.
Its `entitlement` column holds the product sold (`gold` or `crimson`); the
amount tells a Crimson-from-Gold sale apart, and `from_tier` is on the purchase
row it names.

It is written at **settle**, not at deletion: a sale must exist whether or not the wedding is ever deleted. `purchase_id` is UNIQUE, which is what makes the insert idempotent across redeliveries.

> [!caution]
> The row is **pseudonymous, not anonymous**. `settled_at` is the same moment the purchase row settles and the tier is raised, and the amount and product repeat the purchase row, so while that row exists the join is exact — and afterwards it stays linkable through Stripe's own retained session. See `wiki/compliance/data-map.md` and `wiki/compliance/retention.md`.

A purchase row goes with the wedding when the daily purge hard-deletes one its owners deleted, 7–8 days after the delete ([[cire-auth#Soft-deleted weddings]]). The purge waits while a purchase is still `pending`, up to 14 days from its creation (`PURGE_PENDING_HOLD_S`). A refund cire owes does not hold it: the refund's record, `platform_refunds`, is outside the cascade like `platform_sales`, and the reconciliation and `refund.failed` work from it after the purchase row has gone. Two triggers (`wedding_upgrade_purchases_status_known`) refuse any `status` outside the set, so a hand-written typo cannot slip past the purge or the reconciliation. An upgrade paid for a soft-deleted wedding is refunded, never granted.

Refunds do not lower a tier on their own; an operator lowers it with
`grant-tier.ts --lower` ([[cire-entitlements]]), whose printed SQL first marks
the wedding's paid purchases of anything above the new tier `refunded`, then
lowers the tier. Stripe redelivers a completed session after a failed delivery
and an operator can resend one from the dashboard; settle grants nothing for a
`refunded` purchase, so the refund holds. The customer-facing wording is
englishstreetventures/osn#1317.

The purchase row's statuses: `pending`, `succeeded`, `failed`, `expired`,
`refunded` (a person refunded it), `refunding` (cire is refunding a payment it
could not grant), `auto_refunded` (Stripe accepted that refund; `refund_id`
holds it), `refund_failed` (a person has to return the money) and `mismatch`
(left by an earlier release; nothing writes it now).

> [!warning]
> Rolling the cire-api Worker back past the release that refunds automatically lets a redelivered payment for a `refunding`, `auto_refunded` or `refund_failed` purchase grant the tier: the older settle refuses only `refunded`. Before such a rollback, mark those rows `refunded`, or do not roll back.

---

## Local development

`bun run dev` and `dev:cire` start the local billing Worker
([[billing-worker#Running it locally]]), and `dev-env` gives cire-api
`BILLING_HTTP_URL` and `WEDDING_UPGRADES_ENABLED=true`, and the Worker
`BILLING_EVENTS_URL` naming cire-api, under portless with TLS
([[devloop-urls]]). An owner then buys through local Stripe with no Stripe
account: pay a page with
`POST /__local/stripe/sessions/<id>/complete` on the Worker's origin, or close
it unpaid with `…/expire` (or `…/expire-quietly`, which tells the Worker
nothing).

The Worker POSTs each purchase change to cire-api's Bun server as
`{ id, attempts, body }`. `cire/api/src/lib/local-billing-events.ts` takes it on
`POST /` only while a local Worker is bound, and only when three checks hold. The
body is `application/json`, which a page on another site cannot send without a
preflight. The raw socket peer is loopback, which keeps out the rest of the
network. The `Host` names this server: `localhost`, `127.0.0.1` or `[::1]` with
the server's own port, or the portless name `CIRE_API_ORIGIN` gives when it is
`https` on a `.localhost` name. A page whose own name resolves to this machine
sends its own name as `Host`, so it falls through. A delivery that passes is
settled as the queue would settle it: 204 once settled or unreadable, 503 when
another try may finish it. Anything else falls through to the app. No bundle and
no tier has the route.

The old platform path still runs locally for its own tests: one `stripe listen`
forwards to both webhooks and prints **one** signing secret, so locally both
secrets carry the same value.

```bash
stripe listen --forward-connect-to localhost:8787/api/stripe/webhook \
              --forward-to         localhost:8787/api/stripe/platform-webhook
```

Deployed tiers have two dashboard endpoints and two different secrets — that
difference is a deployed property, and it is what the wrong-secret test pins
([[stripe-webhooks]]).

The E2E suite buys Gold through the local billing Worker:
`cire-checklist-starter` opens a page, has it close quietly, opens a second,
pays with the tab closed and is granted Gold; it pays for a deleted wedding's
page, which the Worker refunds and whose owner is mailed once; and its Gold
wedding is offered Crimson at 70.00 ([[testing-patterns]] §An upgrade bought and
refunded).

---

## Observability

| Instrument                      | Attributes |
| ------------------------------- | ---------- |
| `cire.upgrade.checkout.started` | `tier` (`gold`/`crimson`), `from_tier` (`ivory`/`gold`/`crimson`), `result` (`ok`/`reused`/`processing`/`already_held`/`unconfigured` — not for sale, or a refusal logged at error/`error` — the billing Worker could not be reached) |
| `cire.upgrade.purchase.settled` | `tier` (`gold`/`crimson`/`unmapped`), `outcome` (`granted`/`replayed`/`unpaid`/`failed`/`expired`/`unknown`/`refunded`/`auto_refunded`/`refund_failed`) |
| `cire.upgrade.queue.messages`   | `outcome`: `settled`, `retried` (handed back to the queue), `malformed` (no reference in it; acknowledged and logged). The local route counts here too |
| `cire.upgrade.inline_settles`   | `caller` (`start`/`poll`), `answer` (`done`/`retry`): a settle the start or the return poll ran while a person waited |

Spans: `cire.upgrade.catalogue`, `cire.upgrade.startPurchase`,
`cire.upgrade.settlePurchase`, `cire.upgrade.refund`,
`cire.upgrade.refundFailed`, `cire.upgrade.failPurchase`,
`cire.upgrade.reconcile`, `cire.upgrade.reportRefundsWaiting`,
`cire.upgrade.reportTiersStillHeld`, `cire.upgrade.purchaseStatus`,
`cire.upgrade.start.settle` and `cire.upgrade.poll.settle` for an inline settle,
and `cire.upgrade.queue.settle` for each queue message, with a
`cire.billing.<method>` span under it for each call to the Worker.

Closed unions only; no wedding, purchase or profile id ever becomes an
attribute. The gap between the first two counters is the health signal: money taken
with no tier raised shows as `started` without a matching `settled`. A
sustained rise in `processing` means deliveries are lagging. `unpaid` should
stay at zero while sessions are card-only. Every `auto_refunded` is a payment
cire gave back; a run of them with reason `already_held` means comps or codes
are landing on weddings with an open checkout. Every `refund_failed` is a
customer owed money until a retry or a person returns it: the
`upgrade refund failed` and `upgrade refund given up` logs name the purchase.

---

## Related

- [[cire-entitlements]] — the tiers, the tier gate, and changing a tier by hand
- [[stripe-webhooks]] — the platform endpoint the old rows settle through
- [[cire-billing]] — the products the billing Worker sells
- [[cire-host-portal-layout]] — the locked nav row that opens the dialog
- [[cire-registry]], [[cire-vendors]] — modules a tier opens
- [[cire-auth]] — role gate ordering
