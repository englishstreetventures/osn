---
"@shared/db-utils": minor
"@shared/infra": patch
---

Deletion records gain the kind `cire_data_erased`: an operator's erasure of an account's Cire data that keeps each owner seat holding a live wedding's payout account, with the same fields as `organiser_data_removed`. The secret inventory lets cire-api production hold `CIRE_OPERATOR_ERASURE_SECRET`, required on neither tier.
