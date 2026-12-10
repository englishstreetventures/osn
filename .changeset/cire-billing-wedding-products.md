---
"@shared/billing-worker": minor
"@cire/billing": minor
"@cire/infra": minor
---

Sell one-off products from the billing Worker. A catalogue names one consumer and its products; the Worker sells them only when `BILLING_EVENTS` is bound and `BILLING_PURCHASE_RETURN_ORIGINS` names an origin, and otherwise answers every purchase call `purchases_off`. `BillingService` gains `purchase`, `purchaseStatus`, `completePurchase`, `refundPurchase` and `acknowledgePurchase`; `purchase` stays off until `BILLING_PURCHASE_ENABLED` is `true`. Each change goes to `BILLING_EVENTS` as its reference and status, and the cron drops a tick on `BILLING_TICK`, which the Worker consumes to run the purchase cron. A migration adds `billing_purchases`. `@cire/billing` sells the three wedding upgrades to `cire`, and the cire stack gives the dev billing Worker its two queues and the tick consumer; production and investigation stages sell nothing.
