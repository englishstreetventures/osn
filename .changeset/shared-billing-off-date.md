---
"@shared/billing": minor
"@shared/billing-worker": minor
---

Billing holds every time as a `Temporal.Instant` from `@shared/temporal` instead of a `Date`: the `now` option, a grant's `expiresAt`, and the times in `BillingStatus`. The columns, the Stripe calls and cire-api's answers keep their bytes. The billing Worker's `status` answers its times as ISO text with milliseconds, since an `Instant` cannot cross a service binding.
