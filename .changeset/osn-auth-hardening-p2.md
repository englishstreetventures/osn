---
"@zap/db": minor
"@zap/api": minor
"@osn/api": minor
"@osn/client": minor
"@osn/auth-ui": patch
"@musubi/social": patch
"@tools/lab": patch
---

Store Zap inbound ARC service keys in D1 (`service_accounts`, `service_account_keys`) with a bounded per-isolate LRU verification cache, cross-isolate revocation, per-IP rate limiting on internal service-key management endpoints, and constant-time secret verification with a 32-character minimum in non-local tiers. Require Turnstile verification on OSN recovery-code and authenticator recovery completion endpoints, forward `turnstileToken` from `@osn/client` and `@osn/auth-ui`, and update the Turnstile lab stories and browser tests.
