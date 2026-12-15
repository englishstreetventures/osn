---
"@shared/billing": minor
"@musubi/billing-api": minor
---

The billing webhook runs without Elysia: `@shared/billing/webhook` exports `billingWebhookHandler(billing, { run })`, a plain handler from `Request` to `Promise<Response>`, and the `@shared/billing/elysia` export is removed. billing-api routes `POST /webhook` to it and answers 404 to anything else.
