---
"@cire/api": patch
"@cire/db": patch
---

The stop link in the daily RSVP summary email works until its recipient turns the summary off and on again. `host_rsvp_notices.digest_generation` goes up each time the summary is turned back on, and each link is signed with it and with the recipient's seat on the wedding, so it stops nothing for a seat given later. A `v1` link holds neither: it reads as generation 0 of whichever seat the person holds. A link says "Done" only when it turned a summary off; when there was none to turn off it says so, on one page. Links do not expire.
