---
"@shared/billing-worker": minor
"@shared/billing": minor
"@cire/billing": minor
"@cire/infra": minor
---

Sell one-off products from the billing Worker. A catalogue names one consumer and its products; the Worker sells them only when `BILLING_EVENTS` and `BILLING_TICK` are bound and `BILLING_PURCHASE_RETURN_ORIGINS` names an origin, and otherwise answers every purchase call `purchases_off`. `BillingService` gains `purchase`, `purchaseStatus`, `completePurchase`, `refundPurchase` and `acknowledgePurchase`; `purchase` stays off until `BILLING_PURCHASE_ENABLED` is `true`. Checkout and `purchase` accept a test-mode Stripe key only when `OSN_ENV` is `dev` or `local`; any other value, or none, needs a live-mode key. Each change goes to `BILLING_EVENTS` as its reference and status, and the cron drops a tick on `BILLING_TICK`, which the Worker consumes to run the purchase cron, with each purchase gap a minute short of the 15-minute ticks. A migration adds `billing_purchases`. `@shared/billing`: an instance with no products over a storage that has the purchases table answers a purchase event for a purchase it holds 500 `selling_off` before any claim, so Stripe delivers it again, and still answers 200 `ignored` when it holds none. `@cire/billing` sells the three wedding upgrades to `cire`, and the cire stack gives the dev billing Worker its two queues and the tick consumer; production and investigation stages sell nothing.
