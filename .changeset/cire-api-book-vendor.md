---
"@cire/api": minor
---

`POST /vendors/:vendorId/book` books a vendor, writes their budget line and ticks the checklist's venue task in one batch, all or none, and answers a receipt. `POST /vendors/:vendorId/unbook` takes that receipt and puts all three back, leaving alone any part changed since, and the task while another vendor of the service is booked. Either answers 409 `booking_changed`, with nothing written, when what the page showed no longer holds.
