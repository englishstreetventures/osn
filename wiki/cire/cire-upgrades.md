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
last-reviewed: 2026-12-30
---

# Self-serve upgrades — buying a plan tier

An owner of the wedding presses **Upgrade** wherever the portal offers a plan
([[#The portal]]), pays on a Stripe-hosted page that Cire's billing Worker
opens, and the wedding moves up a plan tier — every module that tier includes
opens at once. The tiers themselves, and what each one opens,
are [[cire-entitlements]].

Two tiers are sold: **Gold** and **Crimson**. A wedding on Ivory can buy
either; a wedding on Gold can buy Crimson at an upgrade-from-Gold price; a
wedding on Crimson has nothing to buy. The one-off `premium_templates`
entitlement is comp-only.

A wedding can also reach a paid tier without paying: an operator's comp, or an
unlock code an owner redeems ([[cire-entitlements#Unlock codes]]). A code is
refused (409 `purchase_in_flight`) while a checkout for the wedding can still be
paid. A checkout paid after a code had raised the wedding anyway — once the
checkout's 24 hours had passed with it still unsettled — is refunded
automatically (`already_held`, below), never kept for a tier the wedding
already held.

---

## The one rule everything else follows

**Only Stripe's own word raises a wedding's tier for a purchase**: the billing
Worker's `purchaseStatus`, which Stripe's signed webhook to the Worker set
([[#Settling a purchase the billing Worker holds]]). The browser's return from
Stripe polls; it never asserts. A hand-typed `?upgrade=…` therefore buys nobody anything.

---

## Who holds the payment

A purchase row and a refund record each say who holds the money, in
`billing_shape` (`paymentHolder` in `cire/db/src/schema.ts`):

| `billing_shape` | Holder | Moved by |
| --- | --- | --- |
| `billing_worker` | Cire's billing Worker, on its own Stripe account ([[cire-billing#Products]]) | `cire/api/src/services/upgrade-settle.ts`, from the Worker's purchase-change queue |
| `stripe_platform` | Cire's own Stripe account, which sold upgrades on dev alone before the billing Worker did | nothing: Cire no longer reads, closes, grants or refunds one ([[#Old rows]]) |

Every purchase an owner starts is `billing_worker`: cire-api asks the Worker
for its products and opens each page through the Worker's `purchase`
([[#Buying through the billing Worker]]), and every write names the holder it
expects, so nothing moves the other holder's records. A row written through
Drizzle without a holder is `billing_worker` too (an app-side default). The
column's SQL default stays `stripe_platform`, which rows written before the
column existed hold; a raw SQL insert that leaves the column out gets it too,
so hand-written SQL names the holder.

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
| Ivory to Gold | `wedding_gold` | 99.00 |
| Ivory to Crimson | `wedding_crimson` | 149.00 |
| Gold to Crimson | `wedding_crimson_from_gold` | 50.00 |

A product the Worker does not list, lists as unavailable, or lists with no
amount is not for sale. A Gold wedding is never offered `wedding_crimson`. The
catalogue calls `products()` with a 3-second budget and answers 502
`payment_provider_unavailable` when the Worker cannot be reached, which the
portal shows as its failed state; any refusal (`purchases_off`,
`purchase_disabled` and the rest) answers an empty list.

**The start** (`startPurchase`) reads, in one statement, the wedding's tier and
its pending row with that row's holder, product, from-tier and session. A tier
already held answers 409 `already_held`, and any `stripe_platform` row answers
409 `processing` and logs `upgrade start held by a purchase on Cire's own Stripe
account` at error with the wedding and purchase ids ([[#Old rows]]), both
before any call to the Worker; then it asks `products()`, with 10 seconds.
Then:

| The pending row | Call to the Worker |
| --- | --- |
| None | `purchase({ reference: <new id> })` |
| A `billing_worker` row for the same product and from-tier | `purchase({ reference: <that row> })`: the Worker hands back the open page (`reused: true`) |
| Any other `billing_worker` row | `purchase({ reference: <new id>, replaces: <that row> })`: the Worker closes the old page first |
| A `stripe_platform` row | 409 `processing`, logged at error; nothing is closed |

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

The new row is written in one batch with the close it needs: the replaced
`billing_worker` row goes to `expired`, but only when the Worker's replace
succeeded. The insert is an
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
route ([[cire-development]]): `tier` must be one of `PAID_TIERS`
(`cire/api/src/services/tiers.ts`) and
`module` a string of at most 32 characters. Any other body, including one that
is not JSON, answers 404 `not_purchasable`. `module` is then checked against
`RETURN_MODULES` (`cire/api/src/routes/upgrade.ts`), which holds the portal's
modules and `setup`, the wedding's setup pages. Anything else lands on
`overview`, so a request body can never put an arbitrary string into a URL
Stripe redirects to. Stripe returns the organiser to
`<organiser origin>/?w=<weddingId>&m=<module>&upgrade=<purchaseId>`, and to the
same URL without `upgrade` on cancel.

> [!warning]
> These routes carry **no** tier gate. Gating the route that sells a tier on
> that tier is a 402 loop. The role gates still read the wedding's tier in the
> query that finds the caller's seat, and that is what the catalogue prices
> from, so it costs no query of its own. See [[cire-entitlements]].

They are mounted after `createApp`'s route chain, wherever the `BILLING`
binding is ([[#Buying through the billing Worker]],
[[cire-development#Mounting a route]]). The catalogue and the start share one
per-organiser limiter, ten a minute; the poll has its own, thirty a minute.
Nothing mounts `POST /api/stripe/platform-webhook`: Cire's own Stripe account
sells nothing.

---

## Pricing

cire-api stores no price. What each move costs is the billing Worker's product
(`cire/billing/src/products.ts`, [[#Buying through the billing Worker]]), and
the amount a person paid is what the Worker reports once the page is paid. The
marketing site publishes the offer as text in `cire/landing/src/lib/plans.ts`
(Gold A$99, Crimson A$149, A$50 from Gold to Crimson), and
`cire/landing/tests/lib/plans.test.ts` fails when the two differ: change a
product, change that file
([[cire-landing#Pricing]]). The title and blurb for each tier are product copy
that ships with the release (`UPGRADE_COPY` in
`cire/api/src/services/upgrade-shop.ts`).

A purchase row records the price it opened at (`price_amount_minor`,
`price_currency`) and, once settled, the amount the Worker took (`amount_minor`,
`currency`); settle grants on the second and never compares the two. An old
`stripe_platform` row also holds the Stripe Price it charged (`price_id`),
which nothing reads.

---

## The two failures this is built against

### Charging twice for one tier

A settle can lag — seconds normally, longer while the billing Worker's queue is
retrying. An organiser who paid, saw nothing unlock and pressed Upgrade again
must not get a second payment page.

A wedding has **at most one pending purchase, whatever it buys**: the partial
unique index `wedding_upgrade_purchases_one_pending_uniq` is on `(wedding_id)
WHERE status = 'pending'`, whoever holds the payment. The start resolves that
purchase before it inserts: the Worker reuses its page, replaces it, or says it
cannot go out, and the start settles it or answers 409 `processing`
([[#Buying through the billing Worker]]). So a Crimson click is never handed a
Gold payment page, and two pages for the same wedding can never both be paid.

The index is the backstop behind all of this, never the control flow. The
insert goes through `Effect.tryPromise`, and `upgradeConflictReason` turns a
violation naming `wedding_upgrade_purchases.wedding_id` into the 409
`processing` (SQLite names the columns a conflict was on, never the index);
`dbQuery` alone would make it a defect, a 500.

### Taking money and granting nothing

**A paid purchase of ours upgrades the wedding, or is refunded.** When it
cannot grant, cire has the billing Worker give the money back on its own.
Nobody is charged for nothing.

#### Which payments are ours

The settle reads the purchase by cire's own id, the reference cire gave the
Worker's `purchase`, and the Worker answers what that purchase sold. A payment
whose product is not what the row bought — `wedding_gold` is Gold,
`wedding_crimson` is Crimson from Ivory, `wedding_crimson_from_gold` is Crimson
from Gold — or whose amount is missing grants nothing and is refunded by
nobody: settle logs it as records it cannot place ([[#The settle table]]).

#### What a paid purchase settles to

Settle grants whatever amount the Worker took (tax, or a price changed while the
page was open, included); it never compares it with the price the row opened
at. What arrived is recorded on the row and in `platform_sales`.

It refunds instead, in this order of reasons, logged at error as
`upgrade settle refunding a payment it cannot grant`:

| `reason` | When |
| --- | --- |
| `wedding_not_live` | The wedding is soft-deleted, or gone |
| `unknown_tier` | The wedding's tier is a value no build knows (only hand-written SQL makes one), which the grant cannot raise from |
| `not_from_tier` | The purchase was priced as an upgrade from a tier (Crimson from Gold, the difference between the tiers) and an operator has since lowered the wedding below it. Granting would sell the whole tier at the difference's price. The owner's call |
| `already_held` | The wedding already holds the tier or above, raised by something other than this purchase (an operator's comp, or an unlock code once the checkout's 24 hours had passed). A wedding this purchase raised itself (`tier_granted_by = 'stripe:<id>'`) is a grant whose status flip never landed, and settles as a grant |

`no_tier` and `unrecorded` are reasons only old `stripe_platform` records hold.

Statuses a payment settles from: `pending`, and `expired`, `failed` and
`mismatch`, since a page can be paid in the moment before its row is closed.
`mismatch` is a row an earlier release refused for a payment of another amount;
nothing writes it now.

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> succeeded: paid, can grant
    pending --> refunding: paid, cannot grant
    refunding --> auto_refunded: the Worker reports it refunded
    refunding --> refund_failed: the Worker gives the refund up
    auto_refunded --> refund_failed: the bank returns it
    pending --> refunded: a person refunds it
    succeeded --> refunded: a person refunds it, or grant-tier.ts --lower
    pending --> expired: page closed unpaid
```

#### One payment, one outcome

The grant and the refund claim are each a write guarded on the status the
settle read, and each is one D1 batch. Whichever lands first decides; the other
changes nothing, and the settle reads again.

- **The grant** is one batch: flip the row to `succeeded`, raise the tier, write
  the sales row. The raise and the sale run only while the row reads
  `succeeded` (`tierGrantStatement`'s `onlyIf`, and an `INSERT … SELECT` from
  the row), and the flip itself carries the read's decision — the wedding live,
  below the tier and still on the tier the purchase was priced from, or raised
  by this purchase. So a delete, a comp, a lowering or a refund claim landing
  between the read and the batch grants nothing; a fresh read then refunds it.
- **A purchase with a sale** is settled: the Worker is told it completed, and
  nothing is granted or refunded again, whatever has happened to the wedding
  since. The money bought the tier when it arrived.

#### The refund

The row moves to `refunding` **before** the Worker is asked, and the same batch
writes the refund's record, `platform_refunds`: the purchase id, product, amount,
reason and status, with no foreign key, no wedding id and no profile id, so it
outlives the purge; it is pseudonymous, not anonymous, since the Worker's
purchase opens the charge in Stripe. Cire deletes a finished one seven years
after its last change ([[#Records after seven years]]). Every later move of the refund (`auto_refunded`,
`refunded`, `refund_failed`) changes the record and, while it exists, the
purchase row, in one batch; the record decides. Then the settle calls the
Worker's `refundPurchase`, and the Worker's next purchase change moves the
record ([[#The settle table]]).

Once the Worker reports the refund made, every owner of the wedding gets an
email (`upgrade-refund`, through the owner-notice sender in
`cire/api/src/lib/owner-notice-email.ts`): the wedding, the tier, the amount
refunded and cire's contact address, and no reason, since a reason can be
another owner's act. It goes once per refund ([[#Settling a purchase the billing Worker holds]]);
a refund a person made and a payment that is not cire's mail nobody, and nobody
is mailed when the purge has taken the wedding. The send has 20 seconds, and
spends a refund budget of the wedding's own (`refund:<wedding id>`, 30 emails a
UTC day), apart from the owner-change notices'.

A refund the Worker made can still fail at the bank, or the Worker can give one
up. While the record exists, it and the row move to `refund_failed`, logged at
error as `upgrade refund failed; a person must return the money`: cire still
owes the money, and a person returns it ([[#For a person]]).

#### The daily counts

A cron job (`reportRefundsWaiting` in `cire/api/src/services/upgrades.ts`)
counts the refunds waiting for a person each day: every `refund_failed` record,
whoever holds the payment, and every `stripe_platform` record still
`refunding`, which nothing in cire can finish ([[#Old rows]]). While there are
any it logs `upgrade refunds waiting for a person` at error with the count. It
runs on every tier, with or without a `STRIPE_SECRET_KEY`.

Another (`reportTiersStillHeld`), on the same terms, counts the `refunded`
purchases whose wedding still has what they paid for, and while there are any
logs `refunded upgrades still hold their tier` at error with the count. It
counts a purchase when cire recorded its sale, the wedding is live, its tier
came from a purchase (`tier_source = 'purchase'`) and is the product's or
higher, and no other `succeeded` purchase of that product or a higher one pays
for it. Such a purchase pays for the tier when it started from Ivory or was
bought after the refund: Crimson bought as an upgrade from Gold does not pay
for the Gold under it.

#### Records after seven years

The same cron deletes a `refunded` or `auto_refunded` refund record last changed
(`updated_at`) more than seven years ago (`refundRecordSweep` in
`cire/api/src/services/refund-record-sweep.ts`, [[retention]]). Every write that
moves a record's status sets `updated_at`, so a refund finished late is kept
seven years from then. One statement deletes at most 500 a run; a full run logs
`scheduled sweep hit its per-run cap`, and the next takes the rest. A
`refunding` or `refund_failed` record is kept at any age. The sweep leaves
`platform_sales` alone.

Finished is what the record reads, not proof that the buyer has the money.
Settle writes `refunded` when the billing Worker reports `refunded_by_person`,
which it can while a person's refund is still pending at Stripe. If that refund
then fails, the billing Worker logs it and tells cire nothing.

A change the billing Worker sends after a record has gone moves no money, writes
no sale and raises no tier. Settle starts a refund only for a `paid` purchase,
and the Worker never returns a purchase to `paid`. A `refunded` or
`refund_failed` change is logged as records settle cannot place, and
acknowledged. Such a `refund_failed` is money owed that the daily count does not
hold: the log lines are the only notice.

#### For a person

**To refund a purchase the billing Worker holds**, refund the whole payment in
billing's Stripe dashboard and write nothing: the Worker reports
`refunded_by_person`, and settle marks the row and the record `refunded`.

A `refund_failed` refund is money cire owes. Return it from billing's Stripe
dashboard; the Worker then reports the purchase `refunded_by_person`, and settle
moves the record and the row to `refunded`.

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

#### Old rows

A `stripe_platform` row is a purchase cire sold on its own Stripe account
before the billing Worker, on dev alone; production never sold one. Cire no
longer holds the Stripe calls that could learn what became of its payment, so
it never closes, grants or refunds one: closing it could hide money taken.

- A start for its wedding answers 409 `processing` and logs `upgrade start held
  by a purchase on Cire's own Stripe account` at error, with the wedding and
  purchase ids.
- The return poll answers the stored status and tier and asks nobody.
- A settle that meets one writes nothing and logs it as records it cannot
  place ([[#The settle table]]).
- A `stripe_platform` refund record still `refunding` counts in the daily
  `upgrade refunds waiting for a person`.
- A pending one holds its wedding's delete and purge like any other.

**When the log names one**, a person reads the payment in Cire's own Stripe
dashboard (the purchase id is the session's `client_reference_id`) and closes
the row by hand, with a D1 write an operator authorises that names its status:

- Unpaid, or the page expired: `UPDATE wedding_upgrade_purchases SET status =
  'expired', updated_at = unixepoch() WHERE id = '<purchase id>' AND status =
  'pending' AND billing_shape = 'stripe_platform';`.
- Paid: refund it in that dashboard, then the same write with `'refunded'`.
  Settle grants nothing for a `refunded` purchase.
- A record still `refunding`: once the dashboard shows the refund made,
  `UPDATE platform_refunds SET status = 'auto_refunded', updated_at =
  unixepoch() WHERE purchase_id = '<purchase id>' AND status = 'refunding' AND
  billing_shape = 'stripe_platform';`, and the row to match while it exists.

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
| `paid` | an open row it cannot upgrade, for a reason in [[#What a paid purchase settles to]] | One batch: the row to `refunding` and the refund record. Then another round, which calls `refundPurchase` |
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
([[cire-entitlements#People limit]]). So does Guests → Questions below Gold,
returning the owner to Guests ([[cire-rsvp-questions#The page that writes them]]),
and Vendors › My vendors below Crimson, returning the owner to Vendors
([[cire-entitlements#The portal]]). Settings › Profile keeps one mounted for all
its offers, any plan above the wedding's, and returns the owner to Settings
([[cire-entitlements#The portal]]):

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
  A failed fetch does not loop: the dialog reads when it opens with no price
  held, or when the price it held is dropped while it is open, and a failure is
  neither. It is announced as an alert, with "Try again" in the line, which reads
  once more in place and hands the focus to Cancel; reopening the dialog reads
  again too. Reopened, it shows no failure from the last time, of the price or
  of the checkout.
- The eyebrow reads **Upgrade from Gold** when the entry's `fromTier` is Gold,
  so the smaller figure is not read as Crimson's full price.
- With a price to show, it says "One payment for this wedding. No
  subscription." above the payment button.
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

`readUpgradeReturn` (`cire/host/src/lib/upgrade-return.ts`) validates it. A
link with no `upgrade` is a cancelled checkout, and only `m=setup` reads as one,
with a `null` purchase; a link to a module with no purchase reads as nothing.
Setup's plan page passes `setup` as `startUpgrade`'s last argument
([[cire-organiser#Setup]]).

Stripe may answer with a checkout that is open already, begun from the dashboard,
and that one comes back with its own module in `m`. So `startUpgrade` also keeps
the wedding's id in `sessionStorage` (`cire.setup.checkout`) for a checkout begun
in setup, and forgets it for any other. A return for that wedding in that tab is
setup's whatever `m` says, cancels included. In another browser the toasts below
say the outcome.

`createSetupHost` (`cire/host/src/components/setup/setup-host.tsx`) reads the
receipt. It takes those params off the address at once and holds the receipt in
the `history.state` of that one entry (`cire/host/src/lib/entry-state.ts`). They
cannot stay in the address: `setRoute` rebuilds the URL as
`pathname + search + hash` on every hash write, so each entry pushed after would
carry them, and a browser fires no `hashchange` between two entries whose queries
differ. The portal reads the route on `popstate` as well for that reason.

For setup it also replaces the hash with `#/w/<id>/setup/plan`, where the plan
page says the outcome. Everywhere else a toast does: a return to a module, one
whose wedding is not the one setup opens at, and one setup closed on before the
answer. A cancel then says nothing.

- **The entry holds the receipt until the outcome is said**, so a reload before
  then polls again. A payment still being confirmed is held until setup closes.
- **Each outcome is said once in a tab.** `sessionStorage` (`cire.upgrades.said`)
  keeps the purchases already said, across a reload and a sign-in, and an entry
  come to that holds one of them lets go of it. A cancel names no purchase, so it
  is kept only for the page load.
- **Replacing that entry's address keeps the receipt; pushing one never copies
  it.** `stateFor` decides, so write a new address through `setRoute`.
- **A sign-in puts it back in the address** (`addressToResume`), since coming
  back from the sign-in page makes a new entry.

`watchPurchase` (`cire/host/src/lib/purchase-outcome.ts`) does the polling. It
reads the purchase up to eight times (`POLL_ATTEMPTS`), waiting longer after
each read (`pollDelayMs`), and answers one outcome. It shows nothing itself, so
each caller says the outcome in its own way. Aborting the signal it takes stops
the wait at once and rejects with the signal's reason; it rejects for nothing
else. Setup says each outcome on its plan page, and aborts the poll when it
closes. `OrganiserApp` aborts its own when the portal goes away, and says each
outcome in a toast:

| Status | Outcome | What `OrganiserApp` does |
| --- | --- | --- |
| `succeeded` | `paid`, with the tier | Drops the cached catalogue, refetches the wedding list — which is what the nav locks by, so that is what unlocks the modules — and names the tier bought in a success toast |
| `failed`, `expired` | `failed` | Error toast: "That payment did not go through. Nothing was charged." |
| `refunding`, `auto_refunded`, `refund_failed` | `refunding` | Error toast, pinned until closed: "Your payment could not upgrade this wedding, so we are refunding it in full. Questions? Write to us at <address>.", the address being `LEGAL_ENTITY.supportEmail` from `@shared/legal`, as a `mailto:` link (`proseLinkClass()`). Pinned because the receipt is let go of once it shows and nothing else in the portal says it again, and held until no modal dialog is open, since a toast over one is never announced |
| `refunded` | `refunded` | Info toast: "That purchase was refunded, so it no longer applies to this wedding." A person refunded it, so the poll meets it on a return URL opened again |
| Still `pending` (or a legacy `mismatch`), not found, or unreadable at the last attempt | `pending` | Info toast: "Your payment is still being confirmed. This page will show it once it is." |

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

A purchase row goes with the wedding when the daily purge hard-deletes one its owners deleted, 7–8 days after the delete ([[cire-auth#Soft-deleted weddings]]). The purge waits while a purchase is still `pending`, up to 14 days from its creation (`PURGE_PENDING_HOLD_S`). A refund cire owes does not hold it: the refund's record, `platform_refunds`, is outside the cascade like `platform_sales`, and the settle of the Worker's next change works from it after the purchase row has gone. Two triggers (`wedding_upgrade_purchases_status_known`) refuse any `status` outside the set, so a hand-written typo cannot slip past the purge or the settle. An upgrade paid for a soft-deleted wedding is refunded, never granted.

Refunds do not lower a tier on their own; an operator lowers it with
`grant-tier.ts --lower` ([[cire-entitlements]]), whose printed SQL first marks
the wedding's paid purchases of anything above the new tier `refunded`, then
lowers the tier. The Worker can send a purchase's change again, and settle
grants nothing for a `refunded` purchase, so the refund holds. The customer-facing wording is
englishstreetventures/osn#1317.

The purchase row's statuses: `pending`, `succeeded`, `failed`, `expired`,
`refunded` (a person refunded it), `refunding` (cire is refunding a payment it
could not grant), `auto_refunded` (the Worker made that refund),
`refund_failed` (a person has to return the money) and `mismatch`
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

The E2E suite buys Gold through the local billing Worker:
`cire-checklist-starter` opens a page, has it close quietly, opens a second,
pays with the tab closed and is granted Gold; it pays for a deleted wedding's
page, which the Worker refunds and whose owner is mailed once; and its Gold
wedding is offered Crimson at 50.00 ([[testing-patterns]] §An upgrade bought and
refunded).

---

## Observability

| Instrument                      | Attributes |
| ------------------------------- | ---------- |
| `cire.upgrade.checkout.started` | `tier` (`gold`/`crimson`), `from_tier` (`ivory`/`gold`/`crimson`), `result` (`ok`/`reused`/`processing`/`already_held`/`unconfigured` — not for sale, or a refusal logged at error/`error` — the billing Worker could not be reached) |
| `cire.upgrade.purchase.settled` | `tier` (`gold`/`crimson`/`unmapped`), `outcome` (`granted`/`replayed`/`expired`/`unknown`/`refunded`/`auto_refunded`/`refund_failed`) |
| `cire.upgrade.queue.messages`   | `outcome`: `settled`, `retried` (handed back to the queue), `malformed` (no reference in it; acknowledged and logged). The local route counts here too |
| `cire.upgrade.inline_settles`   | `caller` (`start`/`poll`), `answer` (`done`/`retry`): a settle the start or the return poll ran while a person waited |
| `cire.upgrade.refund_records.swept` | `result` (`ok`: counts the records deleted; `error`: one for a failed run) |

Spans: `cire.upgrade.catalogue`, `cire.upgrade.startPurchase`,
`cire.upgrade.purchaseStatus`, `cire.upgrade.reportRefundsWaiting`,
`cire.upgrade.reportTiersStillHeld`, `cire.upgrade.sweepExpiredRefundRecords`,
`cire.upgrade.start.settle` and `cire.upgrade.poll.settle` for an inline settle,
and `cire.upgrade.queue.settle` for each queue message, with a
`cire.billing.<method>` span under it for each call to the Worker.

Closed unions only; no wedding, purchase or profile id ever becomes an
attribute. The gap between the first two counters is the health signal: money taken
with no tier raised shows as `started` without a matching `settled`. A
sustained rise in `processing` means settles are lagging. Every
`auto_refunded` is a payment cire gave back; a run of them with reason
`already_held` means comps or codes are landing on weddings with an open
checkout. Every `refund_failed` is a customer owed money until a person
returns it: the `upgrade refund failed; a person must return the money` log
names the purchase. `upgrade start held by a purchase on Cire's own Stripe
account` names a wedding an old row holds ([[#Old rows]]).

---

## Related

- [[cire-entitlements]] — the tiers, the tier gate, and changing a tier by hand
- [[stripe-webhooks]] — the Connect endpoint gifts settle through, and Cire's Stripe keys
- [[cire-billing]] — the products the billing Worker sells
- [[cire-host-portal-layout]] — the locked nav row that opens the dialog
- [[cire-registry]], [[cire-vendors]] — what a tier opens
- [[cire-auth]] — role gate ordering
