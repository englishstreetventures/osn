---
"@tools/e2e": minor
"@tools/local-billing": minor
"@shared/dev-urls": minor
"@cire/api": patch
"@osn/api": patch
---

The E2E suite and `bun run dev:cire` run Cire's real billing Worker against a local Stripe in place of a hand-written stand-in. The local cire-api and osn-api take a `*.localhost` origin for `BILLING_HTTP_URL`.
