---
"@tools/local-billing": minor
"@tools/local-stripe": minor
"@cire/infra": patch
---

Run Cire's billing Worker locally. `@tools/local-billing` bundles `cire/billing`'s entry as the cire stack does and runs it in workerd through Miniflare, with a local D1 migrated at boot, the tick and purchase-change queues, and a loopback-only bridge for the webhook, the `BillingService` calls, `forget` and the `/__local/*` admin routes (`bun run --cwd tools/local-billing start`). It refuses a Stripe key that is not test-mode, a listen host that is not loopback, and a `BILLING_EVENTS_URL` that is not a loopback origin. `@tools/local-stripe` answers the Stripe calls the Worker makes, in process, and signs and delivers its events with retries. `@cire/infra` exports the billing Worker's compatibility as `BILLING_WORKER_COMPATIBILITY` from `@cire/infra/billing-worker`, which the stack and the local runner both read; the deployed Worker's date and flags do not change.
