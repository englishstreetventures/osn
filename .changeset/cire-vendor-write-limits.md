---
"@cire/api": patch
---

An organiser can make 120 My vendors changes a minute and list 10 vendors in the directory a minute; past either, the answer is 429. A vendor is listed in the directory once: a second `list-in-directory` for it answers 409 `vendor_has_listing`, with nothing written or sent.

An organisation keeps one directory listing when two people save its first one at the same moment, or when a save and a claim for it land together: the later save updates the listing, or answers 409 while a claim waits, and a claim for an organisation that has just gained a listing answers 409 `org_has_listing`. A listing's details and its categories are saved together or not at all, and a category named twice in one save is stored once.
