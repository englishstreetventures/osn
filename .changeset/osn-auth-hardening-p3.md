---
"@cire/api": patch
"@cire/host": patch
"@cire/infra": patch
"@musubi/social": patch
"@osn/api": patch
"@osn/auth-ui": patch
"@osn/db": patch
"@pulse/api": patch
"@shared/crypto": patch
"@shared/infra": patch
"@shared/observability": patch
"@shared/osn-auth-client": patch
"@tools/e2e": patch
---

Use 128-bit recovery codes with peppered HMAC storage, 256-bit OSN session tokens, strict `__Host-` HTTPS cookies across Cire and Pulse, and prior-session revocation on OIDC callback.
