---
"@osn/api": patch
---

An account deletion request that lands while a cancel, a hard delete or another deletion request of the same account is still running on bun:sqlite now writes nothing and is refused, instead of recording the redacted profiles as what a cancel puts back, or failing with a database error and keeping its deletion record. Its job is written only while the account has no tombstone and no job, every later statement only while that job stands, and the answer comes from the tombstone it wrote. A cancel deletes the job only while the account is tombstoned, so it never takes the job of a deletion request still part way. A cancel reopens at most one app enrolment per app, the earliest its restore record names, where two closed at the deletion's time would both have reopened.
