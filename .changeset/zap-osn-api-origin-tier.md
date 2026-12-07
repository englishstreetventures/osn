---
"@zap/api": patch
---

zap-api refuses an `OSN_API_URL` that is not `https://` outside local development, before its connection-status or register-service request leaves. Local means `ZAP_ENV ?? OSN_ENV` is unset or `local`, as `isNonLocalEnv` reads the tier, and `NODE_ENV` is not `production`; the refusal used to read `NODE_ENV` alone. A deployed Worker already met that test, since its bundle compiles `NODE_ENV` in as `production`; now the Bun host refuses as well when a tier var names a deployed tier. The error reads `OSN_API_URL must use https:// outside local development`, as pulse-api's does.

`registerWithOsnApi` reads local development the same way when `INTERNAL_SERVICE_SECRET` is unset: outside it, the call throws rather than returning `false`. On a deployed Worker without the secret, each request now logs an error and retries registration, where it logged one warning.
