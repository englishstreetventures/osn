---
"@cire/api": patch
---

cire-api sends `Stripe-Version: 2026-08-26.dahlia` on every Stripe call, in place of `2025-03-31.basil`. No response field, request parameter or refusal code cire-api uses changes between the two versions, so no request, schema or handler changes with it. Webhook events do not follow this header: each arrives in its endpoint's version, or the account's default for an endpoint created without one, and the handlers read the same fields in basil, clover and dahlia.
