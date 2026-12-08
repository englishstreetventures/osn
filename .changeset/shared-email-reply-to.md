---
"@shared/email": minor
---

`SendEmailInput` takes an optional `replyTo`: Resend and Cloudflare send it as `reply_to`, and the log transport records it. A value that is not one bare address fails `render_failed` before any request. `enquiry-new` gains an email-only form, `{ emailOnly: true, vendorName, weddingName, message, coupleEmail? }`, for a vendor who receives the whole enquiry by email. With `coupleEmail` the vendor replies to the couple directly; without it the email says the couple's contact details are not included and asks the vendor to subscribe to reply in Cire.
