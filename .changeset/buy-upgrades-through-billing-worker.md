---
"@cire/api": minor
"@cire/infra": minor
"@shared/infra": minor
"@shared/dev-urls": minor
"@tools/local-billing": minor
"@tools/e2e": minor
---

Sell wedding upgrades through Cire's billing Worker. cire-api's upgrade routes mount wherever the `BILLING` binding is and sell only while `WEDDING_UPGRADES_ENABLED` is `"true"`: the catalogue lists the Worker's products (Gold 79.00, Crimson 149.00, Crimson from Gold 70.00), and the start opens, reuses or replaces a page through the Worker's `purchase`, settling the wedding's open purchase first when the Worker says its page cannot go out, all within one 20-second budget. The return poll settles a pending purchase before it answers and has its own limiter, 30 a minute per organiser. The `upgradePrices` option and the `STRIPE_UPGRADE_PRICE_*` vars are gone; the platform webhook mounts on its own condition and only settles purchases sold before, logging `platform webhook not mounted: …` when its secret equals the Connect one on a deployed tier. On the Bun server, `POST /` takes the local billing Worker's purchase changes as JSON from a loopback peer, under a `Host` that names the server.

`@cire/infra` turns `BILLING_PURCHASE_ENABLED` and `WEDDING_UPGRADES_ENABLED` on for dev (off for an investigation stage). `@shared/infra` forbids `STRIPE_PLATFORM_WEBHOOK_SECRET` on production cire-api. `@shared/dev-urls` gives the local billing Worker `BILLING_EVENTS_URL` and cire-api the flag under portless with TLS. `@tools/local-billing` takes an `https://*.localhost` `BILLING_EVENTS_URL`. `@tools/e2e` buys and refunds Gold through the local billing Worker, opening each page where the portal spends none of the organiser's shared export allowance, and drops the Stripe stand-in's platform checkout.
