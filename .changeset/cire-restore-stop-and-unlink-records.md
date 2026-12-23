---
"@shared/db-utils": patch
---

Adds two deletion records, `rsvp_digest_stopped` (a wedding and a profile) and `guest_unlinked` (a wedding, a guest and an account). Like a withdrawal, a put of either that answers too late is kept once it lands. An erasure outcome and a `guest_links_removed` record can also say when the call finished (`doneAt`); a record without it still reads.
