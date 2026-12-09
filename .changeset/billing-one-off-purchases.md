---
"@shared/billing": minor
---

Sell one-off products. `defineProduct` declares a product for one consumer; `createBilling` takes `products` and an `onPurchaseChanges` hook, and gains `purchase`, `purchaseStatus`, `completePurchase`, `refundPurchase`, `acknowledgePurchase` and `reconcilePurchases`, in the Effect API and through `./promise`. A purchase is one row per consumer reference on an optional fifth table, `billingPurchases`: a Checkout page in payment mode under one idempotency key, settled by `checkout.session.completed` and `.expired`, `charge.refunded` and `refund.failed`, with one refund per purchase retried by the cron for 13 days. The consumer is told of each change and told again until it acknowledges it. `syncPlans` and its script sync products as one-time prices tagged `metadata.product_id`. A consumer with no products sees no change: purchase events are ignored before the claim and the purchase cron touches nothing.
