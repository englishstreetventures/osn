---
"@musubi/support": minor
"@tools/local-support": patch
"@tools/e2e": patch
---

The support Worker's `status` answers `signedOutFull` too: whether today's 200 guest and signed-out tickets have all arrived. The inbox says "Email accepted" once Cloudflare has taken an answer, since the mailbox can still refuse it. The owner hears that the day is full when its 200th ticket arrives, and at a refusal if that alert was not written or has been cleared. A repeat of an earlier send writes an alert that was not written, and leaves one they have cleared. A ticket that fills the day again gives the open alert a new time, so a page drawn earlier cannot clear it. An alert that cannot be written is logged with its method.
