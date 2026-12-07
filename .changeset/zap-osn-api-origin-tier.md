---
"@zap/api": patch
---

zap-api refuses an `OSN_API_URL` that is not `https://` outside local development, before its connection-status or register-service request leaves and before registration makes a key. Local development means `ZAP_ENV ?? OSN_ENV` is unset or `local`, as `isNonLocalEnv` reads the tier, and `NODE_ENV` is not `production`, so either a deployed tier var or `NODE_ENV=production` alone turns the refusal on. The error reads `OSN_API_URL must use https:// outside local development`. Neither request follows a redirect: a 3xx answer fails the call, so consent fails closed and registration throws.

`registerWithOsnApi` reads local development the same way when `INTERNAL_SERVICE_SECRET` is unset: outside it, the call throws, and a deployed Worker without the secret logs an error and retries registration on each request.
