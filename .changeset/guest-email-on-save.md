---
"@cire/api": minor
"@cire/db": minor
"@cire/guest-email": patch
"@cire/invites": minor
"@shared/email": minor
---

A guest who saves their email address on a wedding invitation now gets an email at it, usually within minutes, and the page says that it is coming. An address that was unsubscribed gets the request to confirm instead, at most once a day. An email that Resend does not take waits and goes later, for up to 72 hours, and the operator is told through Cloudflare the first time a day that guest email fails for a reason.

Every guest email now counts against the day's limits: 1,000 from one host, 5 to one mailbox over every wedding, and 2 from one host to one mailbox. Emails that follow a guest's own save count on the wedding and its creator instead of a host, and take at most 3 of a mailbox's 5. A mailbox is counted without its `+tag` at every domain. On a deployed tier the sample wedding sends no email of this kind, and a Resend key sends guest email alone: every other cire-api email also needs `CIRE_OTHER_EMAIL_ENABLED`.
