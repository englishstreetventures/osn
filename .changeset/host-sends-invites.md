---
"@cire/api": minor
"@cire/guest-email": minor
"@shared/email": minor
"@cire/host": patch
"@cire/db": patch
---

The invitation can go to guests by email, and a wedding's owner or editor can see who it would reach. The email holds each household's own code and link, in the words a host copies by hand, which now live in `@cire/guest-email`. `POST /api/organiser/weddings/:weddingId/invite-email/preview` says how many addresses and linked accounts the email reaches, which households have no address, how many are left out and why, and which households had their code replaced after an earlier invite email. No route sends the email yet.

A guest email send treats a household whose code was replaced as not yet sent to, stops an invite email that holds a code replaced while the send ran, and judges an address the guest list shows as unsubscribed before the 10-minute repeat rule.
