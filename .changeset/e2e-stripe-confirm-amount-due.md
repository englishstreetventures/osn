---
"@tools/e2e": patch
---

The Stripe test-mode flow waits for the Checkout page to load its session from Stripe, then confirms the amount due that Stripe's answer names, which Adaptive Pricing sets in the currency of where the browser runs. A refused confirm reaches the check as Stripe's code, parameter and message, secrets redacted. The flow checks that the paid event carries the gift's amount in the wedding's currency, and refunds whenever Stripe reads the session as paid.
