---
"@shared/infra": patch
---

The secret inventory forbids `BILLING_HTTP_URL` and `CIRE_LOCAL_VENDOR_CHAT` on cire-api's dev and production tiers: both are read by the local dev server alone.
