---
"@cire/api": patch
"@cire/db": patch
---

The vendor, enquiry, claim, session, account link and guest email tables hold their times as `Temporal.Instant`, through the `instant` column. A stored time keeps its value, and so do the answers, links and exports made from it.

- A household's or an organiser's session whose stored expiry cannot be read counts as expired. It used to be accepted.
- These columns take a `Temporal.Instant` or null, and throw for anything else.
