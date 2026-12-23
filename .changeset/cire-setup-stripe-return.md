---
"@cire/api": minor
"@cire/host": patch
---

An owner who buys a Cire plan can be sent back from Stripe to the wedding's setup, whether they paid or cancelled. Every message the dashboard shows after a payment stays as it is.

For API callers: `POST …/upgrade/session` takes `"setup"` as `module`, and both of Stripe's links then carry `m=setup`.
