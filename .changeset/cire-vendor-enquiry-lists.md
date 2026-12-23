---
"@cire/host": patch
---

An enquiry or an add from Browse to a vendor the couple has just deleted waits for the delete to finish, so the vendor and the enquiry both stay. Before, the delete could take the enquiry with it after the portal had said "Enquiry sent".

After an enquiry, Browse shows its vendor as added, and the count of vendors to book in the side rail includes them at once. An enquiry sent while the Enquiries list is still loading is no longer missing from it.
