---
"@tools/e2e": patch
---

`musubi-org-detail` drives organisation invites, leaving and hand-over. The owner invites the member through `POST /organisations/:handle/invites/:profileHandle` and the suite checks the row and the email, which names the organisation by handle only; a written row stands in for the member's Join. The member's invites to the owner, written with the shared 30-day expiry, are declined and joined in Musubi; the owner leaves the joined organisation through its sheet, and offers a third organisation to the member, withdraws the offer, offers it again and, once a written row stands in for the member's Accept, reads as an admin and leaves. `seedOsn` adds a second organisation the member owns, `e2e_declined_org`, and `animationsSettled` is exported from the Musubi surface helpers.
