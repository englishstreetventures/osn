---
"@cire/api": minor
"@cire/db": minor
"@shared/email": minor
"@shared/infra": minor
"@cire/guest-email": minor
"@cire/invites": patch
"@cire/ui": patch
"@cire/landing": patch
"@osn/api": patch
---

Add cire's guest comms pipeline: one service that picks who a wedding's email reaches, asks each address to confirm before its first email, sends in keyed Resend batches, logs each guest's result with no address, and carries a sealed one-click unsubscribe and confirm link in every email. A guest who links their invite to a Musubi account after the link box's new notice is mailed at the account's address. Adds the `guest_comms_log` and `email_confirmations` tables, three `guest_account_links` columns, the `guest-address-confirmation` template, keyed batches' refused positions, and the optional `CIRE_GUEST_LINK_SECRET`. The guest and host privacy notices name Resend and say how guest email works.
