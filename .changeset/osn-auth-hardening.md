---
"@shared/crypto": patch
"@shared/osn-auth-client": patch
"@shared/observability": patch
"@osn/api": patch
"@osn/db": patch
"@osn/client": patch
"@osn/auth-ui": patch
"@musubi/social": patch
"@zap/api": patch
"@zap/infra": patch
"@tools/lab": patch
"@tools/e2e": patch
---

Enforce public-key-only JWK import for verification keys, require the `exp` claim on verified ID tokens, align passkey step-up `userVerification` to `required`, add `webauthn` step-up (`cross_device_approve`) to cross-device login approval, extend the 72-hour post-recovery provenance hold and recovery-disown cleanup, add per-IP rate limits and fixed error messages on auth token and handle routes, enforce conditional cooldown updates on recovery completion, filter expired sessions in session classification and passkey enrolment, mount Musubi's `/recovery/disown` confirmation page, keep `ChangeEmailForm` confirmed links retryable on step-up cancel or failure with current-email copy and matching lab stories, and declare Zap's production `OSN_ENV` and `ZAP_CORS_ORIGIN` vars.
