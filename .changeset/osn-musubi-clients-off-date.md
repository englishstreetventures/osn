---
"@shared/temporal": minor
"@osn/auth-ui": patch
"@osn/client": patch
"@musubi/social": patch
"@tools/e2e": patch
---

The OSN client, the auth UI and Musubi read time through `@shared/temporal` instead of `Date`. Every label, stored value and expiry reads the same as before. The sign-up form, now a chunk of its own that signing in does not download, the security settings and the account deletion window load the Temporal polyfill, about 19 KB gzip; no other screen does. `@shared/temporal` gains `localTimeZone()`, which answers `UTC` where a browser cannot name its zone, and `@shared/temporal/iso`, which turns ISO text into epoch milliseconds and back without the polyfill.
