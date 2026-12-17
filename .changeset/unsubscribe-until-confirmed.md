---
"@cire/api": patch
"@cire/db": patch
"@cire/guest-email": patch
"@cire/invites": patch
"@cire/host": patch
"@shared/email": patch
"@tools/e2e": patch
---

Guest emails for a wedding no longer start with a request to confirm the address: the first email to an address is the email itself.

Unsubscribing now deletes the address from every guest of that wedding who has it, and keeps only its hash. At Gmail it also takes the same address spelled with dots or a `+tag`, and at Outlook.com, Hotmail, Live.com, Fastmail and Proton the same with a `+tag`; anywhere else, only that exact address. `guestMailbox` in `@cire/guest-email` folds spellings at those providers alone, for the unsubscribe and for the limits on asking. Whoever adds the address again, the next thing it gets is an email that asks it to confirm, and nothing else until someone who reads that mailbox does. The invitation tells the guest that the address was unsubscribed and has to be confirmed, and the guest list, the guest editor and the spreadsheet import tell the hosts.

An unsubscribe from an email to a linked musubi account deletes the account's address and stops every email about the wedding to that guest. Only the address the email went to leaves the rest of the guest list: one sent before the account changed its address leaves the new address on every other guest who has it. Signing in to cire does not start them again. Another address on the guest's invitation stays there and gets nothing until someone gives it again and it is confirmed; another guest who has it keeps their emails. The hosts are told that the guest stopped their emails, on the guest list, and in a preview and a send where the seat has an address of its own, and never see the account's address: a host who types it on a seat gets no warning, and a preview and a send read for that seat as for any address, while the address still gets nothing but a request to confirm. A send no longer says an email went to a linked account whose emails were stopped.

Hosts can no longer remove the link between a guest and their musubi account (`DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link`). The guest still can.

`guests.email_confirm_after` and the `email_confirmations` table are no longer read or written, and a later release drops them.
