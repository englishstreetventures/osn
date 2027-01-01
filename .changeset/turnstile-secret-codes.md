---
"@shared/turnstile": minor
"@cire/api": patch
"@shared/infra": patch
---

A Turnstile secret Cloudflare does not know is now told apart from a bot: `verify` keeps Cloudflare's own codes when it answers outside 2xx, and cire-api logs `Turnstile refused our secret` with the gate's name.

`createTurnstileVerifier` takes `refuseTestingSecret`, off by default, which refuses what Cloudflare answers under one of its published test secrets. cire-api sets it for the open support form wherever `OSN_ENV` is not `local`, and logs such a refusal the same way. A dev deploy refuses those secrets as `SUPPORT_TURNSTILE_SECRET_KEY`.
