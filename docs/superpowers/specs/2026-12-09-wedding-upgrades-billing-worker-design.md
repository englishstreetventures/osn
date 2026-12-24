# Wedding upgrades on the billing Worker — design

Date: 2026-12-09 · Status: every decision below is the owner's unless marked "plan"; awaiting the owner's read · Issue: englishstreetventures/osn#1180 · Epic: englishstreetventures/osn#1173 · Follows: `2026-12-05-vendor-billing-design.md`

This note designs; it builds nothing. Each phase below gets its own plan and plan review before code.

## Goal

Couples buy a wedding upgrade (Gold A$79, Crimson A$149, Crimson from Gold A$70) through the billing Worker, `billing-api-cire` in the cire stack (the shared Worker `@shared/billing-worker` run with Cire's catalogue, `@cire/billing`), as a one-off payment. Cire keeps deciding whether a payment can raise a wedding's tier, and keeps its money records. Cire's own Stripe code for upgrades, and its platform webhook, go.

## Why

- Today Cire has two billing paths: vendor subscriptions through the Worker, and upgrades through its own Stripe code on its Connect platform account. One path gives one place for webhook handling, refunds, plan sync and observability.
- Upgrades have never been on sale on any deployed tier. Production cire-api holds no Stripe secret (`shared/infra/src/secrets/inventory.ts:213-222`), the upgrade routes mount only with one (`cire/api/src/app.ts:1815`), and every upgrade Price variable is unset (`cire/api/wrangler.toml:475-477`). Moving now strands no charge and no row.

## Decisions

### Owner, 2026-12-09

- Upgrades charge on **billing's own Stripe account**, the account vendor subscriptions use. Receipts and the card statement name it.
- Tax: **Stripe Tax, tax-inclusive**. The listed prices include GST. Couples are never asked for a tax id. Stripe Tax and the AU registration on billing's account come before upgrades go on sale.
- A couple who pays and never returns sees the tier **within minutes**: the Worker pushes each purchase change to Cire through a Cloudflare Queue.
- The work ships as **this spec and then separate pull requests**, one phase per session.
- Local development and the E2E suite run **a real billing Worker** locally, not a hand-written stand-in.
- The Worker's purchases work runs in **its own run, started by a tick message** the cron drops on a small queue the Worker consumes, not inside the cron run, which is at 49 of its 50 queries. No cron trigger is spent and vendor billing is not slowed.

### Plan (from four plan reviews; the owner may overrule any)

- The Worker stores no wedding id. A purchase is keyed on its consumer (`"cire"`) and Cire's own purchase id (`upg_…`), its *reference*. Cire can then reach a purchase after its wedding is purged, and no erasure path needs to call the Worker.
- Purchases make no Stripe customer and do not touch `billing_customers` or its checkout slot, which cannot serve a payment with no customer.
- Starting a purchase has its own flag on the Worker, `BILLING_PURCHASE_ENABLED`, apart from vendor checkout's. It copies vendor checkout's live-key guard, so production waits on #1177's key swap either way.
- The Worker, not Cire, finds work Cire has not finished. Its cron sends the message again for every purchase still waiting on Cire. No dead-letter queue and no cursor in Cire.
- Each product names the return origins its Checkout may send a buyer back to. Wedding products allow the host app; vendor plans keep the vendor portal only.

## How the issue changed

#1180 was written before the Worker existed. Where it no longer holds:

| The issue says | True now | This design |
|---|---|---|
| Products call `@shared/billing` | Products call the Worker over a service binding; only the Worker runs the package (`cire/billing/src/entry.ts`, `shared/billing-worker/src/entrypoints.ts`) | The package gains one-off purchases; the Worker exposes them on its binding; Cire calls the binding |
| Grants come from the package's access hook on `wedding_entitlements` | A purchase raises `weddings.tier` (`wiki/cire/cire-entitlements.md`); the Worker sets no `onAccess` and cannot write Cire's database (`shared/billing-worker/src/billing.ts`) | The Worker records the money; Cire grants |
| The wedding id is the customer ref | A ref keys `billing_customers` | Purchases are keyed on Cire's `upg_` reference |
| The bespoke settle path is retired | Only Cire can judge a grant (wedding live, tier, from-tier) | Cire's Stripe calls and platform webhook go; its grant and refund-claim batches stay |

## Design

### Parts

- **`@shared/billing`** gains `defineProduct({ kind: "one_time" })` and five calls: `purchase`, `purchaseStatus`, `completePurchase`, `refundPurchase`, `acknowledgePurchase`. A purchase row holds its consumer, reference (unique per consumer), product, money, Stripe ids, status and the last status its consumer acknowledged. It holds no name, email or wedding id.
- **The Worker** sells three products, `wedding_gold`, `wedding_crimson` and `wedding_crimson_from_gold`, each declaring its consumer, `"cire"`. It sends each purchase change to that consumer's Queue, `billing-events-cire`.
- **Cire** starts purchases, consumes the Queue, and settles.

### Buying

1. The couple's owner presses Buy. If Cire's open row is for the same product and the Worker answers it `open`, Cire returns that page again. Otherwise Cire mints `upg_new` and calls `purchase({ reference: upg_new, product, replaces: upg_old? })` before it writes anything. A reference whose session Stripe has expired is never reused.
2. With `replaces`, the Worker first closes the old Checkout page at Stripe. If that page was already paid, it refuses with `purchase_unsettled` and Cire answers 409 `processing`, as today.
3. The Worker opens a `mode=payment` Checkout session on billing's account and answers its URL. A retry with the same reference answers the same session.
4. Only then does Cire, in one batch, close its old row and insert the new one under its one-pending index.

### Paying and settling

1. Stripe tells the Worker the session completed. The Worker reads the session back, requires `payment_status=paid` and that the session is the purchase's own, marks it `paid`, and sends `{ reference, status }` to the Queue. A Stripe event that finds the purchase already in that state sends the message again.
2. Cire's Queue consumer and the return poll each run one function, *settle*, which reads the Worker's state and Cire's records for the reference, and takes the next step from the table below. Settle is idempotent, so a message delivered twice or out of order does no harm.
3. **One order of reads, and writes that name what was read.** Settle goes round at most three times. Each round reads Cire's three records first, from the primary, then `purchaseStatus`, then takes one step. Every write names the exact status the round read for the row and for the refund record, or that there was none, so a write that another settle overtook changes nothing, and the next round reads both sides again. **The Worker call follows the write that landed**: a grant's `completePurchase` and a refund state's `acknowledgePurchase` come in the same round; a refund claim goes round once more, and `refundPurchase` follows the read that shows its record. All of them are idempotent on the Worker, so a lost call is made again by the next settle.
4. The Worker owns refunds: the Stripe call (with `metadata[billing_purchase]` set), its retries, and giving up after 13 days. It reports the outcome as a change. A failed send to the Queue never fails the webhook; the re-send covers it.
5. Cire tells the Worker it has recorded an outcome with `acknowledgePurchase(reference, status)`. `completePurchase` and `refundPurchase` count as acknowledging `paid`.

### The settle table

Cire's records for a reference: the purchase row (`wedding_upgrade_purchases`, gone after a purge), and the sale and refund records (`platform_sales`, `platform_refunds`, keyed on the same `upg_` id and kept through a purge).

| Worker purchase | Cire records | Next step |
|---|---|---|
| `open` | any | nothing |
| `expired` | row open (`pending`, `failed`, `mismatch`) | row `expired`; a row already `expired` is settled and writes nothing |
| `expired` | no row | nothing (a double press or a purged wedding); logged at info |
| `paid` | a `platform_sales` record | `completePurchase` (a lost call) |
| `paid` | a `platform_refunds` record in `refunding` | `refundPurchase`: done when it answers `refunding` or `refunded`, since the Worker sends that change; another round when it answers `refund_failed` or that the purchase has moved |
| `paid` | a `platform_refunds` record in `refund_failed` | record (and row) back to `refunding`, then another round |
| `paid` | row open, can grant | grant batch (row `succeeded`, tier raised, `platform_sales`), then `completePurchase` |
| `paid` | row open, cannot grant | refund-claim batch (row and `platform_refunds` `refunding`), then another round |
| `paid` | no row, no sale, no refund record | refund-claim batch (`platform_refunds` `refunding`, `wedding_not_live`), then another round |
| `refunding` | any | nothing; the Worker is retrying |
| `refunded` | `platform_refunds` `refunding`, `refund_failed` or `refunded` | record (and row, if present) `auto_refunded` (a late success outranks a give-up or a hand mark); acknowledge; then the owners mailed at most once, if the wedding lives |
| `refund_failed` | `platform_refunds` `refunding` or `auto_refunded` | record (and row) `refund_failed`; counted in the daily "waiting for a person" line; acknowledge |
| `refunded_by_person` | any | row (if present) `refunded`; a `platform_refunds` record in `refunding`, `refund_failed` or `auto_refunded` moves to `refunded` (the bank returned the Worker's own refund, then a person refunded by hand); tier unchanged until a person runs `grant-tier --lower`; a settle that moves the row of a recorded sale logs that once at error, and a daily count repeats it while the wedding holds the tier; acknowledge |
| `completed` | a `platform_sales` record | nothing |
| `completed` | no sale | no write; logged at error and counted when a second round finds the same (a restore of Cire's database lost the sale) |
| any other pair | — | no write; logged at error and counted when a second round finds the same |

Settled pairs (`refunded` with record `auto_refunded`, `refund_failed` with record `refund_failed`, `refunded_by_person` with whatever row and record exist already `refunded`) are acknowledged and write nothing more. A step writes only when the records differ from its target.

"Any other pair" also covers records of the old shape under a reference the Worker holds, a `paid` purchase with no amount or a product Cire does not know, and one whose product is not what the row bought. In a refund state the row is acknowledged, so it alarms once rather than looping. `paid` is not (the owner's choice, 2026-12-16): the Worker keeps sending it, and its 48-hour alarm keeps the held money in view.

An acknowledgement the Worker answers `acknowledged: false` means the purchase moved meanwhile: settle goes round again, inside the same three rounds. The owners are mailed only after the acknowledgement of `refunded` lands, by the settle that claims the mail: it sets `owners_notified_at` where that is null and the record is `auto_refunded`, sends only if that write landed, and sets it back to null only when the sender says nothing went out. An outcome nobody saw leaves it set, since a second mail about the same money is worse than none. A settle that reaches this in its third round leaves the mail to the next delivery.

### Purchase statuses (Worker)

- `open → paid → completed`; `open → expired`; `open → refunded_by_person` when people refunded the whole payment before its completion was written (the paid write never lands, so Cire never reads `paid`).
- `paid → refunding → refunded | refund_failed`; `refund_failed → refunded` when the Worker's own refund succeeds late; `refunded → refund_failed` (the bank returned it).
- On `charge.refunded` the Worker lists the payment's refunds at Stripe (events on the pinned API version carry no refund list). A refund is the Worker's own when its metadata names the purchase. A **full** refund that is not its own moves `paid | refunding | refund_failed | completed → refunded_by_person`. A **partial** one records the amount refunded and changes no status; it is logged at error and counted for a person. A `charge.refunded` whose payment matches no purchase (a vendor subscription's) is ignored. With no products configured, the Worker reads the purchase table once for a purchase event, by session or payment intent: no purchase there is ignored, and a purchase there answers 500 before any claim, so Stripe delivers it again once the Worker sells.
- `purchaseStatus` answers `expired` for an `open` purchase past its session's `expires_at`, so a page Stripe has closed is never handed back.
- `paid → refunded_by_person` means Cire never grants: settle sees no `paid`.
- Every status write names the prior status in its WHERE.

### The Queue and the re-send

- The cire stack declares `billing-events-cire`, binds it to the billing Worker as a producer, and attaches cire-api as its consumer. The Worker, the queue and cire-api are all in the one stack, so every binding is made inside it, as cire-api's service binding to the Worker is, and no cross-stack reference is needed.
- Consumer batch 4, 5 retries, 60 seconds between retries, no dead-letter queue. A settle costs 2 to 4 D1 statements, 7 with a refund mail and at most 12, when no write of its three rounds lands, so a batch of four makes at most 48 of Workers Free's 50 a run. It makes at most 6 calls to the Worker, so a batch makes at most 25 of the 32 Worker invocations one run may, on every plan.
- **The tick.** The Worker's cron (every 15 minutes) drops one message on `billing-tick`, a queue the Worker itself consumes. That run, with its own 50 queries, does the purchases work: the re-send, reading open sessions past their lifetime, and retrying refunds. The cron run itself gains no query.
- **The re-send.** The tick run finds purchases waiting on their consumer — `paid`, or `refunded`, `refund_failed` or `refunded_by_person` not yet acknowledged — and sends each one's message again, at most 20 a run, oldest first by last send, in one `UPDATE … RETURNING` that stamps the send. A purchase waits 15 minutes between sends for its first 2 hours, then 6 hours. One re-sent for 48 hours is logged at error and counted. Phase 2 checks the Queues operation limits against this before any code.
- Cire's daily cron gains two queries, each a job of its own on every tier, over both shapes, with or without Cire's own Stripe key: the count of refunds waiting for a person, and the count of refunded upgrades whose wedding still holds the tier.
- A message carries only a reference and a status.

### Gates

| Flag | Where | Effect |
|---|---|---|
| `BILLING_PURCHASE_ENABLED` | Worker | `purchase` refuses when off, or on a test key in production |
| `WEDDING_UPGRADES_ENABLED` | cire-api | starting a purchase only. With it off, the consumer and the poll keep settling. The upgrade routes and the consumer mount on the `BILLING` binding |

Turning `WEDDING_UPGRADES_ENABLED` off is the way to stop sales. Rolling Cire's code back past the switch-over while a new-shape purchase is open is not: the old code would refund on Cire's platform account, which does not hold the payment.

### Data held

- The Worker's purchase table holds the consumer, the `upg_` reference, product, amounts, tax, Stripe session, payment and refund ids, status, and the acknowledged status. It is kept as a money record.
- Stripe keeps the guest's `customer_details` on billing's account under Stripe's own retention, as it does on Cire's today.
- Cire's `wedding_upgrade_purchases` and `platform_refunds` each gain `billing_shape` (`stripe_platform` for old records, `billing_worker` for new). The row stores the Worker's session id in `checkout_session_id`, so the delete and purge holds keep working. The old daily reconcile reads only `stripe_platform` rows and records, so it never probes or rewrites new-shape work at Cire's own Stripe account. `platform_sales` is unchanged.

## Phases

Each is one pull request, planned and reviewed in its own session.

1. **One-off purchases in `@shared/billing`, with no consumer.** Products (with consumer, tax config, return origins, card only), the purchase table, the five calls, payment-mode Checkout, refunds, the webhook for payment-mode completion and expiry, `refund.failed` and `charge.refunded`, the purchases cron step with the re-send, one-time prices in plan sync. With no products configured, the webhook and cron check that first and never touch the purchase table, so the dev Worker, which has no such table until phase 2, is unaffected when this merges. Done when the package tests prove: one session per reference, `replaces` closes or refuses, one refund per purchase, the refusals, every status transition above (full and partial person refunds included), `purchaseStatus` answering `expired` past `expires_at`, the re-send picking exactly the purchases waiting on their consumer, and a `charge.refunded` with no products configured reading no purchase.
2. **The Worker sells wedding products, off by default.** Products (return origin: the host app), `notify` to the Queue, the tick queue and its consumer, the binding methods, `BILLING_PURCHASE_ENABLED`, the queue and its producer on dev, a `queue` binding kind in the cire stack. Before code: Queues' free-tier limits and the purchases cron step's query budget written to `wiki/shared/free-tier-limits.md` (the Worker's cron is at 49 of 50); with no Queues free tier, the owner is asked again. **Do not merge** until the dev deploy token has `Queues: Edit`: a merge is the dev deploy. Done when its tests pass and the dev deploy creates the queue.
3. **A local billing Worker for development and E2E.** The bundle the cire stack deploys, built under the stack's compatibility and run in workerd through Miniflare (`@tools/local-billing`), with a local D1 and the two queues. A bridge Worker serves the webhook and the `POST /<method>` calls `cire/api/src/lib/local-billing.ts` speaks, on a loopback-only port, and a sink Worker consumes the purchase-change queue and posts each message to a loopback URL, so cire-api needs no route of its own. The Worker's outbound `fetch` to `api.stripe.com` goes to `@tools/local-stripe` and to nothing else, so no Stripe base-URL override exists for a deployed Worker to read. Local Stripe lists prices by lookup key, reads and expires sessions, lists and makes refunds, serves subscriptions and signs `customer.subscription.*` events, and signs the Worker's webhooks. Two pull requests: the runner and local Stripe first, then the E2E and dev wiring. The E2E stand-in goes; the vendor flow's call-count checks read the runner's call ledger; every launcher that reads `tools/e2e/src/stack.ts`'s billing URL boots the Worker; `dev:cire` starts the Worker, local Stripe inside it. Done when the vendor-billing E2E flows pass on the local Worker and a tools test opens, pays, expires and refunds a purchase through it.
4. **Cire switches over**, in two stacked pull requests (the owner's choice, 2026-12-16).
   - **4a. Settle from the Worker.** Nothing starts a purchase. `purchase` answers the Checkout session's id and the Worker lists its products with their prices (`products()`), both for 4b; `billing_shape` goes on both tables, with the old reconcile and webhook scoped to `stripe_platform`; settle by the table above; cire-api consumes the queue on dev. Done when cire-api's deployed bundle, run in workerd with a real D1 against the local billing Worker, settles a grant, a refund, an expiry and a purged wedding, and writes the same result twice; after the dev deploy, one message with an unknown reference shows the consumer runs.
   - **4b. Buy through the Worker.** Start through the Worker, which first settles the wedding's open row from `purchaseStatus`, since an `expired` change is sent once and may be lost; the poll and its own limiter; routes mounted on `BILLING` rather than the platform secret; prices from the Worker; `WEDDING_UPGRADES_ENABLED`; `BILLING_PURCHASE_ENABLED` on for dev; cire-api's local queue route. `STRIPE_PLATFORM_WEBHOOK_SECRET` goes on production cire-api's `forbidden` list, so every release proves production cannot hold old-shape upgrades. The old platform webhook stays to settle old rows. Owner step first: Stripe Tax in test mode on billing's account. Done when the E2E upgrade flow passes against the local Worker and an owner-run dev check shows a test-mode Gold purchase, tab closed, raising the tier within minutes through the real Queue. **Built** (englishstreetventures/osn#1180, `feat/cire-upgrades-buy-through-billing`): the E2E upgrade flow passes against the local Worker; the owner-run dev check follows the dev deploy.
5. **Retire the old path.** Delete Cire's platform webhook, its upgrade Stripe calls, the old-shape branches, and `STRIPE_PLATFORM_WEBHOOK_SECRET` everywhere it is read. Gate: dev holds no `stripe_platform` row in `pending` or `refunding`, and no `stripe_platform` `platform_refunds` record in `refunding` (dev may be read; the shape column survives a purge); `expired` and `failed` rows may stay; a `refund_failed` one goes to a person first. Production holds none: the inventory has never declared the platform secret for production, and from phase 4b every release refuses one. **Built** (englishstreetventures/osn#1180, `feat/cire-retire-platform-webhook`): the gate read dev on 2026-12-18 and found no upgrade row or refund record of either shape. Cire-api mounts no platform webhook and runs no upgrade reconciliation; a start that meets a `stripe_platform` row answers 409 `processing` and logs it at error, and the daily count of refunds waiting for a person also counts a `stripe_platform` record still `refunding`. A purchase or refund written through Drizzle without a holder is `billing_worker`, by an app-side default, with no migration.

## Going live

Not a phase; it ships with vendor billing's go-live once #1177 closes: the Worker's live key, Stripe Tax and the AU registration on billing's account, the production queues, producer and consumers, the plan guard's queue and consumer kinds (`shared/infra/src/plan-guard.ts`), the production `BILLING` binding on cire-api, the plan sync with `--apply`, and the two flags on.

## Owner steps

- Before phase 2 merges: `Queues: Edit` on the dev deploy token.
- Before phase 2's dev deploy: on the dev Worker's restricted key (`wiki/shared/billing-worker.md` §Configuration), Checkout Sessions write, PaymentIntents read, Charges read, Refunds read and write; on its webhook endpoint, `checkout.session.expired`, `refund.failed` and `charge.refunded`.
- Before phase 4b's dev check: Stripe Tax in test mode on billing's account.
- At go-live: the same key permissions and webhook events on live, `Queues: Edit` on the production token, Stripe Tax and the AU registration.

## Non-goals

- Stripe Connect. Gift payments stay in Cire, and the package never handles Connect.
- Changing the couple's upgrade screens. The routes' contract stays the same.
- Selling upgrades in INR or any currency but AUD.
- The planner (#2018).

## Observability

- Package: spans `billing.purchase`, `billing.purchase_status`, `billing.complete_purchase`, `billing.refund_purchase`, `billing.purchase_changes`, `billing.reconcile_purchases`; metrics `osn.billing.purchase.started`, `osn.billing.purchase.transitions`, `osn.billing.refund.outcomes`, `osn.billing.purchase.notify`, `osn.billing.purchase.resend`, `osn.billing.purchase.stuck`, each with closed attribute sets and no ids.
- Worker: `billing_api.<method>` spans and `osn.billing_worker.calls` come from its existing call wrapper.
- Cire: `cire.upgrade.checkout.started` and `cire.upgrade.purchase.settled` stay; new `cire.upgrade.queue.messages` and span `cire.upgrade.queue.settle`. The health signal stays "started without settled".
