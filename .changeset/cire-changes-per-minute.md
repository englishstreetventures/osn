---
"@cire/api": patch
"@cire/host": patch
"@cire/infra": patch
"@shared/infra": patch
"@tools/e2e": patch
---

An organiser can preview ten changes a minute to a wedding's guest list or schedule, apply ten and revert ten, each counted apart. Past that the route answers 429 with `Retry-After: 60` and stores nothing. The host portal keeps the edits or the chosen sheet and says to wait a minute and try again. A preview's body is at most 1 MB, an apply's 64 KB and a revert's 1 KB.
