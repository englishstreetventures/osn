---
"@cire/api": minor
---

The daily wedding purge now skips a wedding a deletion-record replay holds after a restore, and waits while `sweep/stop` stands in the deletion-record bucket or the bucket cannot answer; the hold's place, hold, read and release helpers are in `services/deletion-replay-holds.ts`.
