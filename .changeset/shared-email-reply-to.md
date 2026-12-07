---
"@shared/email": minor
---

`SendEmailInput` takes an optional `replyTo`: Resend and Cloudflare send it as `reply_to`, and the log transport records it. A value that is not one bare address fails `render_failed` before any request. `enquiry-new` gains an email-only form, `{ emailOnly: true, vendorName, weddingName, message, coupleEmail }`, for a vendor who receives the whole enquiry by email and replies to the couple directly.
