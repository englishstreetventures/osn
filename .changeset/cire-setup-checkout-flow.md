---
"@tools/e2e": patch
"@tools/local-stripe": patch
"@tools/local-billing": patch
"@cire/waves": patch
"@cire/landing": patch
---

The `cire-setup-checkout` flow sets a wedding up with a partner, leaves and comes back, turns back from a payment and then pays; local Stripe says where a session sends its buyer at `GET /__local/stripe/sessions/:id`.
