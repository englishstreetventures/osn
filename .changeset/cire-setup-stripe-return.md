---
"@cire/api": minor
"@cire/host": patch
---

An owner who buys a Cire plan in setup comes back from Stripe to setup, whether they paid or cancelled: `POST …/upgrade/session` takes `"setup"` as `module`.
