---
"@pulse/api": patch
"@pulse/db": patch
"@tools/e2e": patch
---

Restoring a Pulse leave now tells osn-api the account is back, so its Pulse enrolment opens again. Leaves, restores and onboarding write the account's one row in the new `pulse_enrollment_notices` table, in the batch of the change; the latest ask replaces the last, so a stale leave can no longer land after a restore's join. Each ask is sent at once, and every send reads the row just before calling osn-api; the enrolment calls abort their request after 10 seconds. An ask settles only when osn-api answers a call made 15 minutes or more after it, which the six-hourly sweep makes, so onboarding's join now gets retries too. When the row turns to the other state during a call, its ask is sent once more after that ask's own call has had its timeout. A leave ask goes with the account's last leave job, and one deleted before it settled counts as `abandoned` on the new `pulse.enrollment.notice.outcome` counter, which replaces `pulse.account.deletion.enrollment_notify` and `pulse.onboarding.enrollment_notify`. `pulse_deletion_jobs.enrollment_notify_done_at` is dropped. `POST /account/restore` still answers only `{ cancelled }`. The `pulse-event-rsvp` E2E flow checks that onboarding and a restore each open the account's enrolment at osn-api.
