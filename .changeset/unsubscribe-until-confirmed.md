---
"@cire/api": patch
"@cire/db": patch
"@cire/guest-email": patch
"@cire/invites": patch
"@cire/host": patch
"@shared/email": patch
"@tools/e2e": patch
---

The first guest email a wedding sends to an address is the email itself: no address is asked to confirm before it.

An unsubscribe from an email to an address deletes the address from every guest of that wedding who has it, and keeps only its hash. At Gmail it also takes the same address spelled with dots or a `+tag`, and at Outlook.com, Hotmail, Live.com, Fastmail and Proton the same with a `+tag`; anywhere else, only that exact address. `guestMailbox` in `@cire/guest-email` folds spellings at those providers alone, for the unsubscribe and for the limits on asking. Whoever adds the address again, the next thing it gets is an email that asks it to confirm, and nothing else until someone who reads that mailbox does. The invitation tells the guest that the address was unsubscribed and has to be confirmed, and the guest list, the guest editor and the spreadsheet import tell the hosts. A linked musubi account that keeps that address stops too, and the hosts are told nothing of it: the guest reads as linked, and gets nothing while the link stands.

An unsubscribe from an email to a linked musubi account deletes the address cire keeps from the account and stops every email about the wedding to that guest. It takes no address off the guest list, and the address the email went to gets nothing but a request to confirm, wherever it is. Signing in to cire does not start the emails again. Another address on the guest's invitation stays there and gets nothing until someone gives it again and it is confirmed; another guest who has it keeps their emails. The hosts are told that the guest stopped their emails, on the account's own guests alone, and never see the account's address: a host who finds it on a guest, or types it on one, gets no warning, and a preview and a send read for that guest as for any address. A send reads `linked_account` for a guest mailed at a linked account, whatever holds that address.

A confirmation lifts the stop of a guest's own address, made from an email to their linked account, only when it was asked for that guest. A guest's cap on opt-outs counts no row kept for a stopped link. A send reads each guest's suppression rows once, and the host guest list returns one row per guest.

Hosts cannot remove the link between a guest and their musubi account (`DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link` is gone). The guest still can.

Nothing reads or writes `guests.email_confirm_after` or the `email_confirmations` table, and a later release drops them.
