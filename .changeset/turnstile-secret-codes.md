---
"@shared/turnstile": patch
"@cire/api": patch
---

A Turnstile secret Cloudflare does not know is now told apart from a bot: `verify` keeps Cloudflare's own codes when it answers outside 2xx, and cire-api logs `Turnstile refused our secret` with the gate's name.
