---
"@cire/infra": minor
"@shared/infra": minor
---

Dev's cire-api now requires `RESEND_API_KEY`, the same value as osn-api's, and `CIRE_GUEST_LINK_SECRET`, and takes `CIRE_OPS_EMAIL` where it is set. Both tiers' cire-api gets an `OPS_EMAIL` email binding and an hourly cron trigger in place of the one at 04:30 UTC, which the hourly one covers.
