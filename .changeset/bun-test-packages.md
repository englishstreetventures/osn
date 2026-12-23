---
"@osn/db": patch
"@pulse/api": patch
"@pulse/db": patch
"@shared/color": patch
"@shared/coordination": patch
"@shared/crypto": patch
"@shared/db-utils": patch
"@shared/design-tokens": patch
"@shared/dev-urls": patch
"@shared/email": patch
"@shared/feature-flags": patch
"@shared/observability": patch
"@shared/openapi-tools": patch
"@shared/osn-auth-client": patch
"@shared/rate-limit": patch
"@shared/turnstile": patch
"@tools/metrics": patch
"@zap/api": patch
"@zap/db": patch
"@tools/oxlint-house": patch
---

Run the unit tests of these packages with `bun test` instead of Vitest. A lint rule reports a test file or a `describe` that holds no test, which `bun test` passes.
