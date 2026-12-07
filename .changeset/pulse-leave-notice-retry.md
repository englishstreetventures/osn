---
"@pulse/api": patch
"@pulse/db": patch
---

Leaving Pulse: the leave job records that osn-api has the leave only once osn-api answers 2xx, and each pass of `runLeaveSweeps` sends the notice again for jobs not yet recorded, each call bounded to 10 seconds, before the hard delete runs. The hard delete purges a job only while it still stands as read, and counts a job purged before osn-api confirmed it as `abandoned` on `pulse.account.deletion.enrollment_notify`. A restore is refused from the job's hard-delete date on. A second leave request that loses the insert to another answers that the leave is already pending. `pulse_deletion_jobs` doc comments state what each column and step does. An event or series whose creator has no display name and no handle records no creator name; the name never comes from the email address.
