---
"@shared/billing": minor
"@musubi/billing-api": minor
---

The billing webhook no longer needs Elysia: `@shared/billing/webhook` exports `billingWebhookHandler(billing, { run })`, a plain `Request → Promise<Response>` handler, and the `@shared/billing/elysia` export is removed. billing-api routes `POST /webhook` to it and answers 404 to anything else.
