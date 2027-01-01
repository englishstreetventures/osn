---
"@musubi/support": minor
"@tools/local-support": patch
"@tools/e2e": patch
---

The support Worker's `status` answers `signedOutFull` too: whether today's 200 guest and signed-out tickets have all arrived. The inbox says "Email accepted" once Cloudflare has taken an answer, since the mailbox can still refuse it. The owner hears that the day is full when its 200th ticket arrives, and at a refusal if that alert was not written or has been cleared. An alert that cannot be written is logged with its method.
