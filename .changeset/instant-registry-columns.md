---
"@cire/api": patch
"@cire/db": patch
"@tools/oxlint-house": patch
---

The registry, gift, payout, upgrade and unlock code tables hold their times as `Temporal.Instant`, through a new `instant` column type in `@cire/db/instant`. What is stored, answered and exported does not change.

A gift whose stored time is no time no longer fails the whole gift export: that time prints as 1970.
