---
"@cire/api": patch
"@cire/db": patch
---

The vendor, enquiry, claim, session, account link and guest email tables hold their times as `Temporal.Instant`, through the `instant` column. A stored time keeps its value, and so do the answers, links and exports made from it.

- A household's or an organiser's session, and a vendor claim link's preview, count a stored expiry that cannot be read as expired.
- These columns take a `Temporal.Instant` or null, and throw for anything else.
- Two first saves of one organisation's listing at the same moment both succeed, on one listing. A first save that meets a claim the organisation has just redeemed answers 409 `listing_awaiting_confirmation`.
- A slow hand-off to Zap that fails after its claim ran out leaves the next attempt's claim and chat alone.
- An owed vendor email stays owed when the listing gains an address while the daily sweep runs.
