---
"@cire/api": minor
"@cire/db": minor
"@cire/infra": minor
---

cire-api asks the billing Worker about vendor organisations over the `BILLING` service binding, which the cire stack declares on dev and investigation stages only. With `VENDOR_BILLING_CHECKOUT_ENABLED` on, `GET /api/vendor/orgs/:orgId/billing` answers an organisation's billing state and plans to any member, and `POST …/billing/checkout` and `…/billing/portal` answer a Stripe URL to an admin. The currency must be exactly `AUD` or `INR`, the return URLs come from the vendor portal's origin, and a Worker refusal keeps its own code. `VENDOR_BILLING_INR_ENABLED` lists INR prices.

With `VENDOR_BILLING_ENFORCED` on, an enquiry to a listing whose organisation does not hold `vendor_pro` is sent as an email, with Reply going to the couple's address and no thread in Cire; `vendor_enquiries` gains `routing` (`thread` or `email`) for it. When billing cannot answer, the enquiry opens as for a subscriber. Opening an email enquiry again once its organisation subscribes turns it into a thread, and the daily hand-off asks the gate too. The email path refuses with 409 `vendor_cannot_receive`, 503 `couple_email_unavailable` or 409 `couple_email_missing` before any write. Dev turns the routes on and leaves the gate and INR off; production declares none of it.
