---
"@tools/e2e": patch
---

The Stripe test-mode run calls Stripe in `2026-08-26.dahlia`, cire-api's new pin, and its check `stripe: the event is in the API version cire-api pins` expects that version, the default of the sandbox the nightly job runs against.
