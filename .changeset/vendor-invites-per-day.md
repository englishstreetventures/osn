---
"@cire/api": patch
"@cire/db": patch
"@cire/host": patch
"@shared/email": patch
---

Listing a vendor and sending its invite again share two limits per UTC day, counted in the database over every wedding: 3 invites to one mailbox and 20 from one organiser. Past either, both routes answer 429 `invite_day_limit`, and My vendors says to try again tomorrow. Both routes take only a valid email address and store it trimmed and in lower case. The claim email greets a vendor by name only where the name is a plain one. Both routes need `CIRE_OWNER_NOTICE_MARK_SECRET`, which every deployed tier holds.
