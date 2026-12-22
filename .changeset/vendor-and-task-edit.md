---
"@cire/host": minor
"@cire/landing": patch
"@shared/rp-auth": patch
"@tools/e2e": patch
---

An owner or editor can change a vendor's name, category, contact, email, phone, quote and notes from its row, and a checklist task's title and due date from the task's title. Only what changed is sent, so a new title leaves a starter task's date following the wedding's month and events. The form for adding a vendor takes a phone number and notes, and a vendor's notes show on its row.

Deleting a vendor can be undone for five seconds. The toast says that any enquiry goes with the vendor, and Undo brings back both.

Signing out sends any delete still waiting on its undo toast before the session ends, on every list that offers Undo. A page closed in the meantime signs out as it goes, and the sign-out request outlives the page. A delete the server refuses says so in a toast when the couple have moved to another screen, and a row someone else has already deleted counts as deleted. Changes to one vendor or one task reach the server one at a time, in the order they were made. The vendors' privacy notice lists the notes a couple write about a vendor.
