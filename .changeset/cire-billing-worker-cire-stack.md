---
"@shared/billing-worker": minor
"@cire/billing": minor
"@cire/infra": minor
"@musubi/infra": minor
"@shared/infra": minor
"@cire/api": patch
"@osn/api": patch
---

Move the billing Worker into the cire stack. `@shared/billing-worker` holds the Worker for any product, built from a catalogue the product supplies, and names its metrics `osn.billing_worker.*`. `@cire/billing` holds Cire's vendor plans and the entry the cire stack deploys as `billing-api-cire-<stage>`, at `billing.cireweddings.com` on production and `billing.cire.<DEV_DOMAIN>` on dev, with `billing-db-dev` and `billing-db-prod` adopted by the cire stack. cire-api binds it inside the stack. The musubi stack no longer declares the Worker or its database, and osn-api's `BILLING` binding waits for englishstreetventures/osn#2773.
