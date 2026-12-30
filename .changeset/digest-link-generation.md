---
"@cire/api": patch
"@cire/db": patch
---

The stop link in the daily RSVP summary email works until its recipient turns the summary off and on again, or is given a new seat on the wedding. `host_rsvp_notices.digest_generation` goes up each time the summary is turned back on, and each link is signed with it and with the recipient's seat. A link that no longer matches gets the "This link is not recognised" page, which says it may be from an old email. Links do not expire, and a link that holds no generation reads as generation 0.
