---
"@cire/api": patch
"@cire/db": patch
"@musubi/billing-api": patch
"@osn/api": patch
"@osn/db": patch
"@pulse/api": patch
"@pulse/db": patch
"@shared/billing": patch
"@shared/crypto": patch
"@shared/db-utils": patch
"@tools/e2e": patch
"@zap/api": patch
"@zap/db": patch
---

Move drizzle-orm and drizzle-kit to 1.0.0-rc.6 and carry the query-error redaction patch forward. Integer `sql` select fields now decode with `.mapWith(Number)`, or drizzle's `count()`, so bun:sqlite returns numbers as D1 does.
