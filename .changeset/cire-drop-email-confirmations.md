---
"@cire/db": patch
"@cire/api": patch
---

Drop the `email_confirmations` table and the `guests.email_confirm_after` column, which nothing has read or written since guest emails stopped waiting for a confirmation.
