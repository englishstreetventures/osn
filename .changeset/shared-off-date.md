---
"@shared/crypto": minor
"@shared/db-utils": minor
"@shared/email": patch
"@shared/coordination": patch
"@shared/osn-auth-client": patch
"@shared/rp-auth": patch
"@shared/rate-limit": patch
"@shared/realtime": patch
"@shared/feature-flags": patch
"@shared/observability": patch
"@shared/infra": patch
"@shared/ui": patch
"@osn/api": patch
"@cire/api": patch
"@zap/api": patch
"@cire/host": patch
"@cire/vendor": patch
"@cire/invites": patch
"@musubi/social": patch
"@osn/auth-ui": patch
"@osn/client": patch
"@pulse/api": patch
"@pulse/web": patch
"@tools/e2e": patch
---

Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes `Temporal.Now.instant().epochMilliseconds`, the integer `Date.now()` gave, so stored and sent values keep their bytes. `verifyTotpCode` takes `at?: Temporal.Instant`. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. cire/host, cire/vendor, cire/invites and pulse/web now ship temporal-polyfill through `@shared/rp-auth`, about 19 KB gzip each, and cire/host, cire/vendor and cire/invites' bundle budgets rise with it. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks it.
