---
"@shared/crypto": minor
"@shared/osn-auth-client": minor
"@osn/api": minor
"@zap/api": minor
"@musubi/infra": patch
---

Add post-quantum algorithm agility (RFC 9964 `AKP` / `ML-DSA-44`, `ML-DSA-65`, `ML-DSA-87`) across `@shared/crypto`, `@shared/osn-auth-client`, `@osn/api`, and `@zap/api` while keeping the default verifier allowlist at `["ES256"]`; retire the unpaginated full-list fallback on `GET /.well-known/arc-jwks.json` (requiring `?kid=`); raise `EMAIL_VERIFICATION_TOKEN_MAX` to 20480 with `AKP` support; and make WebAuthn `supportedAlgorithmIDs` configurable via `OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS`.
