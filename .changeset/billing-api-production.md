---
"@shared/infra": minor
"@musubi/infra": minor
"@musubi/billing-api": patch
---

The musubi stack declares the billing Worker and its database on production, `billing-api-production` (`BillingApi`) and `billing-db-prod` (`BillingDb`), and adopts both: checkout off, buyers sent back to `https://vendor.cireweddings.com`, native traces off, the `*/15 * * * *` cron, the custom domain `billing.musubi.social`, and the database migrated by Alchemy in the stack job's migrate step (`migrate:production` now takes `--include OsnDb --include BillingDb`). Each adopted database names the Workers that bind it (`boundBy`). `@shared/infra` adds both names to `PRODUCTION_ADOPTIONS`, `billing_api` to the API surfaces and their hosts, and the billing Worker's production row to the secret inventory (its two Stripe secrets on the Worker, `STRIPE_SECRET_KEY` forbidden). The live read counts the schema objects of a database with no ledger row, an empty `__alchemy_migrations` aside (`LedgerCounts.objects`), and the plan guard passes such a database, listing it, only while the release builds it, adopting it or every Worker in its `AdoptedDatabase.boundBy`, and it holds none of its own. The billing Worker refuses checkout on production unless its Stripe key is a live-mode one.
