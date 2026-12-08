---
"@shared/db-utils": minor
"@osn/api": patch
"@zap/api": patch
---

`@shared/db-utils` adds `@shared/db-utils/replay-engine` (`runReplayCall`, `checkReplayWindow`, `ReplayWindowChanged`), the one loop a product's deletion replay runs a call through. osn-api's and zap-api's replays now run on it, and their routes answer exactly as before.
