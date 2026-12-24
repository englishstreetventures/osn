---
"@cire/api": patch
"@cire/host": patch
"@cire/landing": patch
"@shared/email": patch
"@tools/e2e": patch
---

An organiser can make 120 My vendors changes a minute, 10 of them listing a vendor or sending its invite again; past either, the answer is 429. A vendor is listed in the directory once: a second `list-in-directory` for it answers 409 `vendor_has_listing`, with nothing written or sent.

An organiser can send a vendor's invite again from My vendors, to the same address or another, for as long as nobody has claimed the listing. The new link lasts 7 days and carries the vendor's current name. A link sent to a different address stops working. While a listing holds 5 links made in the last 24 hours, `POST …/vendors/:vendorId/invite` answers 429 `invite_limit`, and My vendors says so; a link whose email did not send counts. A different address is saved all the same and stops the links sent to the old one: the answer adds `addressChanged: true`, and My vendors says the old link has stopped working. `GET …/vendors` names the address an invite can go to again as `inviteEmail`. A vendor that is already listed no longer offers "List in directory", and the form asks for an address before it lists one. When an invite fails after its form has closed, a toast names the vendor and says why. When no answer comes within 30 seconds, My vendors says the invite may have gone and reads the list again.

The claim email links the vendors' privacy notice and gives the address for questions. The notice says that a claim link stops sooner when the couple changes the address the invite goes to, and that the couple see the address the invite goes to until the listing is claimed.

An organisation keeps one directory listing when two people save its first one at the same moment, or when a save and a claim for it land together: the later save updates the listing, or answers 409 while a claim waits, and a claim for an organisation that has just gained a listing answers 409 `org_has_listing`. A listing's details and its categories are saved together or not at all, and a category named twice in one save is stored once.
