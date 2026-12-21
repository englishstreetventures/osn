---
"@cire/api": minor
"@cire/infra": patch
---

Bind Cloudflare Workers native rate limiters for OIDC, internal revoke, vendor portal, account removal, and unlock-code routes (failing closed on deployed tiers when absent), require organisation admin role on vendor portal claim consumption and listing updates, and remove the unused `vendorOrgMember` middleware.
