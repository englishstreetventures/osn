---
"@cire/api": patch
"@cire/db": patch
"@tools/oxlint-house": patch
---

The registry, gift, payout, upgrade and unlock code tables hold their times as `Temporal.Instant`, through a new `instant` column type in `@cire/db/instant`. A stored time keeps its value, and so do the answers and exports made from it.

- A stored time that cannot be read counts as 1970, so one bad row leaves the rest of the gift export whole. So does a Stripe event's time that cannot be read.
- An `instant` column takes a `Temporal.Instant` or null, and throws for anything else.
- A lost Stripe dispute refunds its gift even when the notice that opened the dispute arrives at the same moment.
- Marking a failed contribution as thanked answers 404, as hiding its note does.
