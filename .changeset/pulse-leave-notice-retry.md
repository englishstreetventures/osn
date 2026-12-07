---
"@pulse/api": patch
"@pulse/db": patch
---

Leaving Pulse: the leave job records that osn-api has the leave only once osn-api answers, and `runEnrollmentNotifyRetrySweep` sends the notice again on each sweep for every job not yet recorded, before the hard-delete sweep runs. `pulse_deletion_jobs` doc comments state what each column and step does.
