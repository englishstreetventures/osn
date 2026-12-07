---
"@cire/api": patch
---

cire-api sends `Stripe-Version: 2026-08-26.dahlia` on every Stripe call, in place of `2025-03-31.basil`. No response field, request parameter or refusal code cire-api uses changes between the two versions, so no request, schema or handler changes with it. Webhook events still arrive in the API version of the endpoint Stripe delivers them to, which this header does not set; the handlers read the same fields in basil, clover and dahlia.
