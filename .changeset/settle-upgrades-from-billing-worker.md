---
"@shared/billing": minor
"@shared/billing-worker": minor
"@cire/billing": minor
"@cire/db": minor
"@cire/api": minor
"@cire/infra": minor
"@tools/local-billing": minor
---

Cire settles a wedding upgrade the billing Worker holds the payment for. On dev, cire-api consumes the Worker's purchase changes and grants the tier, or claims the refund, and tells the Worker what it recorded. Each purchase and refund record says who holds its payment. A daily count logs the refunded upgrades whose wedding still holds the tier, so a person can lower it. The billing package and Worker answer the Checkout session's id when a purchase starts, and list the products on sale with their prices; one whose price names no amount is listed as not available. Nothing starts a purchase through the Worker yet.
