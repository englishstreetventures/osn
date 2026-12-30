---
"@cire/api": patch
"@cire/db": patch
"@cire/host": patch
"@shared/email": patch
---

Listing a vendor and sending its invite again share four limits per UTC day, counted in the database: 3 invites to one mailbox, 2 from one organiser to one mailbox, 20 from one organiser and 20 for one wedding. Past any of them, both routes answer 429 `invite_day_limit`, and My vendors says to try again tomorrow. Both routes take only a valid email address and store it trimmed and in lower case. The claim email opens "Hi," and shows nothing an organiser typed. Both routes need `CIRE_OWNER_NOTICE_MARK_SECRET`, which every deployed tier holds.
