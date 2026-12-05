---
"@shared/infra": patch
---

The secret inventory requires `CIRE_OWNER_NOTICE_MARK_SECRET` of cire-api on dev and production, and the dev rules refuse a value under 32 characters. It keys the HMAC cire-api's owner-notice marks keep per owner told; the dev stack refuses to deploy without it, and a production release refuses to deploy cire-api while its Worker lacks it.
