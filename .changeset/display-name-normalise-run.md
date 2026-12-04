---
"@osn/api": minor
"@osn/db": minor
"@shared/infra": patch
"@musubi/infra": patch
---

osn-api gains `POST /internal/display-names/normalise`, the operator's run that applies the display-name rule to names stored before it: it trims a name with spaces at either end and stores none for a name of spaces or one the rule refuses, one page of profiles a call, and answers counts alone. Its bearer is `OSN_CHANGE_NOTICE_SECRET`, and it keeps its place in the new `display_name_sweeps` table. The rule moves to `@osn/db/display-name`, which osn-api and both seeds apply, and a seed refuses a name the rule would change. The secret's descriptions in the inventory and the musubi stack's tests name the new route.
