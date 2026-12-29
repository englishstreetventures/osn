---
"@shared/db-utils": patch
---

Test only: the test of how many people the deletion record store remembers fills its memory without a full request for each one, so it stays inside its time limit on a busy machine.
