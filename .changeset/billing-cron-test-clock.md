---
"@musubi/billing-api": patch
"@shared/billing": patch
---

Tests only. `@musubi/billing-api`'s cron test now polls a busy lease on the Worker's own timings on a fake clock, so a slow runner can no longer change the poll count, and a new case checks that the budget allows no eighth poll. `@shared/billing`'s test harness gives the access and checkout waits 2 s instead of 150 ms, so three tests that wait on concurrent work no longer fail on a loaded runner.
