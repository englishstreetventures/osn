---
"@cire/api": patch
---

Turn `declaration` off in cire-api's type-check config, so `bun check` prints no exported route factory's inferred Elysia type. With it on, that printing ran Bun's checker out of stack in some task orders and failed the check.
