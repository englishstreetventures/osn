---
"@cire/api": patch
---

Turn `declaration` off in cire-api's type-check config, so `bun check` no longer prints each exported route factory's inferred Elysia type, which in some task orders ran out of stack and failed the check.
