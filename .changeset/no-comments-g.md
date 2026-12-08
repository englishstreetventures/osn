---
"@musubi/infra": patch
"@shared/billing": patch
"@shared/color": patch
"@shared/coordination": patch
"@shared/crypto": patch
"@shared/db-utils": patch
"@shared/design-tokens": patch
"@shared/dev-urls": patch
"@shared/email": patch
"@shared/feature-flags": patch
"@shared/infra": patch
"@shared/legal": patch
"@shared/observability": patch
"@shared/openapi-tools": patch
"@shared/osn-auth-client": patch
"@shared/rate-limit": patch
"@shared/realtime": patch
"@shared/rp-auth": patch
"@shared/sortable": patch
"@shared/toast": patch
"@shared/turnstile": patch
"@shared/ui": patch
---

Delete every comment `landmines-style/no-comments` reports in `shared/` and `musubi/infra`, keeping TSDoc on exports and one-line `// WARNING:` and `// DEFER:` notes. Happy-dom tests move to `*.dom.test.ts(x)` and a `unit-dom` Vitest project, and `notAHost(…)` from `@shared/infra` replaces the `// not a host` comment the literal-host scan read.
