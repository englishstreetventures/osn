---
"@osn/auth-ui": patch
"@cire/vendor": patch
---

Make StepUpDialog's pairing-code sessionStorage assertion check parsed values rather than raw JSON substrings (which collided with matching digits in `expiresAt`), and give VendorApp's cold-import `beforeAll` hook a 30s timeout on busy CI runners.
