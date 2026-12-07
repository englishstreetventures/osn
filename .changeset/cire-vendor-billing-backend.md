---
"@cire/api": minor
"@cire/db": minor
"@cire/infra": minor
---

cire-api asks the billing Worker about vendor organisations over the `BILLING` service binding, which the cire stack declares on dev and investigation stages only. With `VENDOR_BILLING_CHECKOUT_ENABLED` on, `GET /api/vendor/orgs/:orgId/billing` answers an organisation's billing state and plans to any member, and `POST …/billing/checkout` and `…/billing/portal` answer a Stripe URL to an admin. The currency must be exactly `AUD` or `INR`, the return URLs come from the vendor portal's origin, and a Worker refusal keeps its own code. `VENDOR_BILLING_INR_ENABLED` lists INR prices.

With `VENDOR_BILLING_ENFORCED` on, an enquiry to a listing whose organisation does not hold `vendor_pro` is sent as an email, with the couple's address and Reply going to them, and no thread in Cire; `vendor_enquiries` gains `routing` (`thread` or `email`) for it. When billing cannot answer, after a second try inside the first call's 3 seconds, the enquiry opens as for a subscriber. Opening an email enquiry again once its organisation subscribes turns it into a thread. The daily hand-off asks the gate too, and sends a buffered enquiry to an organisation without `vendor_pro` as an email without the couple's address or a reply-to, asking the vendor to subscribe. The email path refuses with 409 `vendor_cannot_receive`, 503 `couple_email_unavailable` or 409 `couple_email_missing` before any write. Two opens of one listing at once answer the same enquiry. Dev turns the routes on and leaves the gate and INR off; production declares none of it.

A refused email stays owed (`email_due_at`) and the daily run tries it again, up to five a run, least recently tried first; it is given up (`email_failed_at`) after five refused sends, or at once when its listing has no address. A retry carries the couple's address only for an email routed at open whose creator still holds a seat on the wedding. `vendor_enquiries` also gains `email_carries_address`, `emailed_at` (so an email is sent once), `email_attempts` and `handoff_until` (so one writer at a time hands an enquiry to Zap).
